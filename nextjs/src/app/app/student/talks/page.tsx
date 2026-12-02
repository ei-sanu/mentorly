'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ThemedRefreshButton } from '@/components/ui/themed-refresh-button';
import { Badge } from '@/components/ui/badge';
import {
  Mic,
  CalendarDays,
  Users,
  CheckCircle2,
  Clock3,
  ChevronRight,
  Plus,
} from 'lucide-react';
import { talksService } from '@/services/api';
import { useUser } from '@/lib/mock-auth';
import { PageHeader, PageLoader, PageEmptyState } from '@/components/dashboard/page-primitives';

// ─── Talks (Programme Slice 5, 2026-11-30) ───────────────────────────────
// Group sessions hosted by a mentor, a placement officer, or an
// admin — one host, many students — separate from 1:1 mentorship
// sessions. The list comes from GET /talks; a student's own talks
// from GET /talks/me; a host's from GET /talks/hosted. Every RSVP
// badge on every card is derived from the reads' viewerRsvp — the
// server's own record — never from a local flag, so it is still
// correct after a reload, on the other frontend, and after
// RSVPing through Mentorly AI chat. Times are shown in IST
// (Asia/Kolkata), the platform's timezone.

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

function talkStatusBadge(t: any) {
  if (t?.status === 'CANCELLED') {
    return (
      <Badge variant="outline" className="bg-gray-100 text-gray-600 border-gray-200">
        Cancelled
      </Badge>
    );
  }
  if (t?.viewerRsvp?.status === 'CONFIRMED') {
    return (
      <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
        <CheckCircle2 className="h-3 w-3 mr-1" />
        You&rsquo;re in
      </Badge>
    );
  }
  if (t?.viewerRsvp?.status === 'WAITLISTED') {
    return (
      <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200">
        <Clock3 className="h-3 w-3 mr-1" />
        Waitlist #{t.viewerRsvp.waitlistPosition ?? '—'}
      </Badge>
    );
  }
  return null;
}

function TalkCard({ t, roleBase }: { t: any; roleBase: string }) {
  const seatsText =
    t?.status === 'CANCELLED'
      ? 'Cancelled'
      : typeof t?.seatsLeft === 'number'
        ? t.seatsLeft > 0
          ? `${t.seatsLeft} of ${t.capacity} seats left`
          : `Full — ${t.waitlistCount || 0} on the waitlist`
        : '';
  return (
    <Link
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
              Hosted by {t.host?.name || 'a Mentorly host'}
            </span>
            {seatsText && <span>{seatsText}</span>}
          </p>
          {t.description && (
            <p className="text-sm text-neutral-600 line-clamp-2">{t.description}</p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          {talkStatusBadge(t)}
          <ChevronRight className="h-4 w-4 text-neutral-300" />
        </div>
      </div>
    </Link>
  );
}

export default function TalksPage() {
  const { user } = useUser();
  const [talks, setTalks] = useState<any[]>([]);
  const [mine, setMine] = useState<any[]>([]);
  const [hosted, setHosted] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const role = user?.role;
  const roleBase = roleBaseFor(role);
  const isStudent = role === 'STUDENT';
  const canHost = role === 'MENTOR' || role === 'PLACEMENT_OFFICER' || role === 'ADMIN';

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const [all, my, host] = await Promise.all([
        talksService.list(),
        isStudent ? talksService.getMyTalks() : Promise.resolve([]),
        canHost ? talksService.getHosted() : Promise.resolve([]),
      ]);
      setTalks(asArray(all));
      setMine(asArray(my));
      setHosted(asArray(host));
    } catch (err: any) {
      setError(err?.message || 'Failed to load talks. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.role]);

  return (
    <div className="space-y-8 pb-10">
      <PageHeader
        title="Talks"
        description="Group sessions hosted by mentors, placement officers and admins — reserve a seat, or join the waitlist when one fills up."
        icon={Mic}
        actions={
          <div className="flex items-center gap-2">
            {canHost && (
              <Link href={`${roleBase}/host`}>
                <Button size="sm" className="rounded-xl bg-neutral-900 text-white hover:bg-neutral-800">
                  <Plus className="h-4 w-4 mr-2" /> Host a talk
                </Button>
              </Link>
            )}
            <ThemedRefreshButton onClick={load} refreshing={loading} />
          </div>
        }
      />

      {error ? (
        <Card className="flex flex-col items-center justify-center py-12 text-center">
          <p className="text-red-500 mb-4">{error}</p>
          <Button onClick={load} variant="outline">
            Retry
          </Button>
        </Card>
      ) : loading ? (
        <PageLoader message="Loading talks…" />
      ) : (
        <>
          {isStudent && (
            <Card>
              <CardHeader>
                <CardTitle>My talks</CardTitle>
                <CardDescription>{mine.length} you&rsquo;re attending or waitlisted for</CardDescription>
              </CardHeader>
              <CardContent>
                {mine.length === 0 ? (
                  <PageEmptyState message="You haven't RSVP'd to a talk yet — pick one from the list below." />
                ) : (
                  <div className="space-y-3">
                    {mine.map((t) => (
                      <TalkCard key={t.id} t={t} roleBase={roleBase} />
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {canHost && (
            <Card>
              <CardHeader>
                <CardTitle>Hosted by me</CardTitle>
                <CardDescription>{hosted.length} talk{hosted.length === 1 ? '' : 's'} you host</CardDescription>
              </CardHeader>
              <CardContent>
                {hosted.length === 0 ? (
                  <PageEmptyState message="You aren't hosting any talks yet — use “Host a talk” to schedule the first one." />
                ) : (
                  <div className="space-y-3">
                    {hosted.map((t) => (
                      <TalkCard key={t.id} t={t} roleBase={roleBase} />
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Upcoming talks</CardTitle>
              <CardDescription>{talks.length} on Mentorly</CardDescription>
            </CardHeader>
            <CardContent>
              {talks.length === 0 ? (
                <PageEmptyState message="No upcoming talks right now — when a mentor, placement officer or admin schedules one, it will appear here." />
              ) : (
                <div className="space-y-3">
                  {talks.map((t) => (
                    <TalkCard key={t.id} t={t} roleBase={roleBase} />
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
