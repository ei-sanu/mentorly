'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ThemedRefreshButton } from '@/components/ui/themed-refresh-button';
import { Badge } from '@/components/ui/badge';
import {
  Layers,
  CalendarDays,
  Users,
  AlertCircle,
  Milestone,
  UserCheck,
  ArrowLeft,
} from 'lucide-react';
import { programmesService } from '@/services/api';
import { useThemedDialogs } from '@/components/ui/themed-alert';
import { useUser } from '@/lib/mock-auth';
import { PageHeader, PageLoader, PageEmptyState } from '@/components/dashboard/page-primitives';

// ─── Programme detail (Programme Slice 4, 2026-11-30) ───────────────────
// One programme in full, from GET /programmes/:id: about, dates,
// status, the shared milestone timeline, and the member mentors.
// Join/Leave act on the caller's own enrolment, and the button
// state comes from the detail's viewerEnrolment — the server's
// record — re-read after every action, never a local flag.
// Mentorship inside a programme runs through the existing
// requests flow: a programme mentor's name links to their mentor
// profile, where a student sends a request the normal way. The
// member STUDENT list is only in the payload for the programme's
// organiser (or an admin) — the backend scopes it, this page just
// renders what it is given.

const STATUS_COLORS: Record<string, string> = {
  UPCOMING: 'bg-blue-50 text-blue-700 border-blue-200',
  ACTIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  CLOSED: 'bg-gray-100 text-gray-600 border-gray-200',
};

function statusLabel(status: string | undefined): string {
  return String(status || '')
    .toLowerCase()
    .split('_')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

function formatDate(value: any): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function ProgrammeDetailPage() {
  const params = useParams();
  const programmeId = String((params as any)?.programmeId || '');
  const { user } = useUser();
  const [programme, setProgramme] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const { showConfirm, dialogs } = useThemedDialogs();

  const roleBase = user?.role === 'MENTOR' ? '/app/mentor/programmes' : '/app/student/programmes';
  const canEnrol = user?.role === 'STUDENT' || user?.role === 'MENTOR';

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const res: any = await programmesService.get(programmeId);
      setProgramme(res?.data ?? res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load this programme. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (programmeId) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [programmeId]);

  const handleJoin = async () => {
    if (!programme) return;
    const confirmed = await showConfirm({
      title: `Join ${programme.title}?`,
      message: `You will join as a ${user?.role === 'MENTOR' ? 'mentor' : 'student'} in this programme, and the organiser will be notified. You can leave at any time.`,
      confirmLabel: 'Join programme',
    });
    if (!confirmed) return;
    setActing(true);
    setActionError(null);
    try {
      await programmesService.join(programmeId);
      // Re-read the detail so the membership state comes from
      // the server's record, exactly like a fresh page load.
      const res: any = await programmesService.get(programmeId);
      setProgramme(res?.data ?? res);
    } catch (err: any) {
      // The backend's own human message (e.g. the duplicate
      // refusal or the closed-programme refusal).
      setActionError(err?.message || 'Could not join this programme. Please try again.');
    } finally {
      setActing(false);
    }
  };

  const handleLeave = async () => {
    if (!programme) return;
    const confirmed = await showConfirm({
      title: `Leave ${programme.title}?`,
      message: 'You will be removed from this programme. You can join again while it is open.',
      confirmLabel: 'Leave programme',
    });
    if (!confirmed) return;
    setActing(true);
    setActionError(null);
    try {
      await programmesService.leave(programmeId);
      const res: any = await programmesService.get(programmeId);
      setProgramme(res?.data ?? res);
    } catch (err: any) {
      setActionError(err?.message || 'Could not leave this programme. Please try again.');
    } finally {
      setActing(false);
    }
  };

  if (loading) return <PageLoader message="Loading programme…" />;

  if (error || !programme) {
    return (
      <Card className="flex flex-col items-center justify-center py-12 text-center">
        <p className="text-red-500 mb-4">{error || 'Programme not found.'}</p>
        <Button onClick={load} variant="outline">
          Retry
        </Button>
      </Card>
    );
  }

  const counts = programme.memberCounts || { students: 0, mentors: 0 };
  const enrolled = !!programme.viewerEnrolment;
  const milestones: any[] = Array.isArray(programme.milestones) ? programme.milestones : [];
  const mentors: any[] = Array.isArray(programme.mentors) ? programme.mentors : [];
  const students: any[] | undefined = Array.isArray(programme.students) ? programme.students : undefined;

  return (
    <div className="space-y-8 pb-10">
      {dialogs}
      <PageHeader
        title={programme.title}
        description={programme.theme || 'A Mentorly programme'}
        icon={Layers}
        actions={
          <div className="flex items-center gap-2">
            <Link href={roleBase}>
              <Button variant="outline" size="sm" className="rounded-xl">
                <ArrowLeft className="h-4 w-4 mr-2" /> All programmes
              </Button>
            </Link>
            <ThemedRefreshButton onClick={load} refreshing={loading} />
          </div>
        }
      />

      {actionError && (
        <div
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          role="alert"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{actionError}</span>
        </div>
      )}

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className={STATUS_COLORS[programme.status] || 'bg-gray-50'}>
              {statusLabel(programme.status)}
            </Badge>
            <span className="flex items-center gap-1 text-sm text-neutral-500">
              <CalendarDays className="h-4 w-4" />
              {formatDate(programme.startDate)} – {formatDate(programme.endDate)}
            </span>
            <span className="flex items-center gap-1 text-sm text-neutral-500">
              <Users className="h-4 w-4" />
              {counts.students} students · {counts.mentors} mentors
            </span>
            {programme.organiser?.name && (
              <span className="text-sm text-neutral-500">
                Run by {programme.organiser.name}
              </span>
            )}
          </div>

          {programme.description ? (
            <p className="text-sm leading-relaxed text-neutral-700">{programme.description}</p>
          ) : (
            <p className="text-sm text-neutral-500">No description has been added for this programme yet.</p>
          )}

          {canEnrol && (
            <div className="flex items-center gap-3 pt-1">
              {enrolled ? (
                <>
                  <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                    You are a member — joined as a{' '}
                    {programme.viewerEnrolment.role === 'MENTOR' ? 'mentor' : 'student'}
                  </Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-full"
                    onClick={handleLeave}
                    disabled={acting}
                  >
                    {acting ? 'Leaving…' : 'Leave programme'}
                  </Button>
                </>
              ) : programme.status === 'CLOSED' ? (
                <p className="text-sm text-neutral-500">
                  This programme is closed, so it isn't taking new members.
                </p>
              ) : (
                <Button
                  size="sm"
                  className="rounded-full bg-neutral-900 px-5 text-white hover:bg-neutral-800"
                  onClick={handleJoin}
                  disabled={acting}
                >
                  {acting ? 'Joining…' : `Join as a ${user?.role === 'MENTOR' ? 'mentor' : 'student'}`}
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Milestone className="h-5 w-5" /> Milestones
          </CardTitle>
          <CardDescription>The shared checkpoints for everyone in this programme</CardDescription>
        </CardHeader>
        <CardContent>
          {milestones.length === 0 ? (
            <PageEmptyState message="No milestones have been set for this programme yet." />
          ) : (
            <ol className="space-y-0">
              {milestones.map((m: any, i: number) => (
                <li key={m.id} className="relative flex gap-4 pb-6 last:pb-0">
                  {i < milestones.length - 1 && (
                    <span className="absolute left-[11px] top-6 h-full w-px bg-neutral-200" aria-hidden="true" />
                  )}
                  <span className="z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-[11px] font-semibold text-white">
                    {i + 1}
                  </span>
                  <div className="min-w-0 pt-0.5">
                    <p className="text-sm font-semibold text-neutral-900">{m.title}</p>
                    <p className="text-xs text-neutral-500">Due {formatDate(m.dueDate)}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserCheck className="h-5 w-5" /> Programme mentors
          </CardTitle>
          <CardDescription>
            {user?.role === 'STUDENT'
              ? 'Open a mentor\'s profile to send them a mentorship request — the usual way.'
              : 'The mentors guiding this programme.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {mentors.length === 0 ? (
            <PageEmptyState message="No mentors have joined this programme yet." />
          ) : (
            <div className="space-y-2">
              {mentors.map((m: any) => (
                <div
                  key={m.userId}
                  className="flex items-center gap-3 rounded-xl border border-gray-100 p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-neutral-900">{m.name}</p>
                    <p className="text-xs text-neutral-500">Programme mentor</p>
                  </div>
                  {user?.role === 'STUDENT' && m.mentorProfileId && (
                    <Link href={`/app/student/mentors/${m.mentorProfileId}`}>
                      <Button size="sm" variant="outline" className="rounded-full">
                        View profile
                      </Button>
                    </Link>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {students && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-5 w-5" /> Member students
            </CardTitle>
            <CardDescription>Visible to you as this programme's organiser</CardDescription>
          </CardHeader>
          <CardContent>
            {students.length === 0 ? (
              <PageEmptyState message="No students have joined this programme yet." />
            ) : (
              <div className="space-y-2">
                {students.map((s: any) => (
                  <div
                    key={s.userId}
                    className="flex items-center gap-3 rounded-xl border border-gray-100 p-3"
                  >
                    <p className="truncate text-sm font-semibold text-neutral-900">{s.name}</p>
                    <span className="text-xs text-neutral-500">Student</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
