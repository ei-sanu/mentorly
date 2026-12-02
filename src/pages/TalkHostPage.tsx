'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Mic, CalendarDays, Users, ChevronRight, AlertCircle, CheckCircle2 } from 'lucide-react';
import { talksService } from '@/services/api';
import { useUser } from '@/lib/mock-auth';
import { PageHeader, PageLoader, PageEmptyState } from '@/components/dashboard/page-primitives';

// ─── Host a talk (Programme Slice 5, 2026-11-30) ────────────────────────
// The create form for talks, mirroring the backend CreateTalkDto
// exactly: a title (≤120), an optional description (≤2000), a
// start and an end (end after start), a capacity (a whole number
// of seats, 1–1000), and the meeting link — a REAL link the host
// pastes, validated http/https here with the same message the
// backend uses, and re-validated there. Mentorly never generates
// a meeting link. Below the form, the talks the caller already
// hosts (GET /talks/hosted) link to their detail pages, where
// attendees, the waitlist, and cancelling live. Times are entered
// and shown in IST (Asia/Kolkata).

function asArray(res: any): any[] {
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.data)) return res.data;
  return [];
}

function formatWhen(value: any): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return (
    d.toLocaleString('en-GB', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }) + ' IST'
  );
}

function roleBaseFor(role: string | undefined): string {
  switch (role) {
    case 'MENTOR':
      return '/app/mentor/talks';
    case 'PLACEMENT_OFFICER':
      return '/app/placement-officer/talks';
    case 'ADMIN':
      return '/app/admin/talks';
    default:
      return '/app/student/talks';
  }
}

/** The same link rule as the backend: a pasted http(s) URL, nothing generated. */
function linkError(link: string): string | null {
  const v = link.trim();
  if (!v) return 'Paste the real meeting link for this talk (for example, your Google Meet link).';
  if (v.length > 500) return 'That link is too long — paste the meeting link on its own.';
  let parsed: URL;
  try {
    parsed = new URL(v);
  } catch {
    return 'Meeting link must be a valid http(s) URL';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'Meeting link must be a valid http(s) URL';
  }
  return null;
}

export default function TalkHostPage() {
  const { user } = useUser();
  const router = useRouter();
  const roleBase = roleBaseFor(user?.role);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [capacity, setCapacity] = useState('30');
  const [meetingUrl, setMeetingUrl] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [hosted, setHosted] = useState<any[]>([]);
  const [loadingHosted, setLoadingHosted] = useState(true);

  const loadHosted = async () => {
    try {
      setLoadingHosted(true);
      const res: any = await talksService.getHosted();
      setHosted(asArray(res));
    } catch {
      setHosted([]);
    } finally {
      setLoadingHosted(false);
    }
  };

  useEffect(() => {
    loadHosted();
  }, []);

  const handleSubmit = async () => {
    // Client-side mirror of the DTO + service rules; the backend
    // re-checks every one of them.
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return setFormError('Give the talk a title.');
    if (trimmedTitle.length > 120) return setFormError('The title can be at most 120 characters.');
    if (description.length > 2000) return setFormError('The description can be at most 2000 characters.');
    if (!startsAt || !endsAt) return setFormError('Set both the start and the end time.');
    const start = new Date(startsAt);
    const end = new Date(endsAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return setFormError('Those dates don’t look right — pick the start and end again.');
    }
    if (end.getTime() <= start.getTime()) {
      return setFormError("The talk's end time must be after the start time");
    }
    const seats = parseInt(capacity, 10);
    if (!Number.isInteger(seats) || seats < 1 || seats > 1000) {
      return setFormError('Capacity must be a whole number of seats between 1 and 1000.');
    }
    const badLink = linkError(meetingUrl);
    if (badLink) return setFormError(badLink);

    try {
      setSubmitting(true);
      setFormError(null);
      const created: any = await talksService.create({
        title: trimmedTitle,
        ...(description.trim() ? { description: description.trim() } : {}),
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        capacity: seats,
        meetingUrl: meetingUrl.trim(),
      });
      const talk = created?.data ?? created;
      if (talk?.id) {
        router.push(`${roleBase}/${talk.id}`);
      } else {
        await loadHosted();
      }
    } catch (err: any) {
      setFormError(err?.message || 'Could not create the talk. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const inputCls =
    'w-full h-11 px-4 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none';

  return (
    <div className="space-y-8 pb-10">
      <PageHeader
        title="Host a talk"
        description="Schedule a group session for students. The meeting link is the real one you paste — Mentorly never generates one."
        icon={Mic}
      />

      <Card>
        <CardHeader>
          <CardTitle>New talk</CardTitle>
          <CardDescription>Students can RSVP as soon as it is created; RSVPs close when it starts.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700">Title</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value.slice(0, 120))}
              placeholder="e.g. Breaking into Product Management"
              className={inputCls}
            />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700">Description (optional)</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value.slice(0, 2000))}
              placeholder="What will students take away from this talk?"
              className="w-full min-h-[90px] p-3 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none resize-y"
            />
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700">Starts (IST)</label>
              <input
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                className={inputCls}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700">Ends (IST)</label>
              <input
                type="datetime-local"
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
                className={inputCls}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700">Seats (capacity)</label>
              <input
                type="number"
                min={1}
                max={1000}
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700">Meeting link</label>
            <input
              value={meetingUrl}
              onChange={(e) => setMeetingUrl(e.target.value.slice(0, 500))}
              placeholder="https://meet.google.com/…"
              className={inputCls}
            />
            <p className="text-xs text-neutral-500">
              Paste the real link for this talk. It is shown only to you, admins, and students whose seat is confirmed.
            </p>
          </div>

          {formError && (
            <p role="alert" className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {formError}
            </p>
          )}

          <div className="pt-2 text-right">
            <Button
              onClick={handleSubmit}
              disabled={submitting}
              className="rounded-xl bg-neutral-900 text-white hover:bg-neutral-800"
            >
              {submitting ? 'Creating…' : 'Create talk'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Talks you host</CardTitle>
          <CardDescription>{hosted.length} talk{hosted.length === 1 ? '' : 's'}</CardDescription>
        </CardHeader>
        <CardContent>
          {loadingHosted ? (
            <PageLoader message="Loading your talks…" />
          ) : hosted.length === 0 ? (
            <PageEmptyState message="You aren't hosting any talks yet — your first one will appear here." />
          ) : (
            <div className="space-y-3">
              {hosted.map((t) => (
                <Link
                  key={t.id}
                  href={`${roleBase}/${t.id}`}
                  className="block rounded-xl border border-gray-100 p-4 transition-colors hover:bg-neutral-50"
                >
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <p className="text-sm font-semibold text-neutral-900">{t.title}</p>
                      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500">
                        <span className="flex items-center gap-1">
                          <CalendarDays className="h-3 w-3" />
                          {formatWhen(t.startsAt)}
                        </span>
                        <span className="flex items-center gap-1">
                          <Users className="h-3 w-3" />
                          {t.confirmedCount} attending
                          {t.waitlistCount > 0 ? ` · ${t.waitlistCount} waitlisted` : ''}
                        </span>
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-2">
                      {t.status === 'CANCELLED' ? (
                        <Badge variant="outline" className="bg-gray-100 text-gray-600 border-gray-200">
                          Cancelled
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                          <CheckCircle2 className="h-3 w-3 mr-1" />
                          Scheduled
                        </Badge>
                      )}
                      <ChevronRight className="h-4 w-4 text-neutral-300" />
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
