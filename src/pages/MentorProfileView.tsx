'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Briefcase, CheckCircle2, GraduationCap, Heart, Trash2, Users } from 'lucide-react';
import { kudosService, mentorService, userService } from '@/services/api';
import { MentorPublicProfile } from '@/types';
import { useUser } from '@/lib/mock-auth';
import { RequestMentorshipDialog } from '@/components/mentor/RequestMentorshipDialog';
import { useMentorRequestStatus, markRequestSent } from '@/lib/request-status';
import { useThemedDialogs } from '@/components/ui/themed-alert';

// ─── Mentor profile view (2026-11-12) ──────────────────────────────────────
// The "View Profile" buttons on the student dashboard and Find Mentors page
// were no-ops, and no mentor profile route or page existed at all —
// App.tsx only had the student/mentors list. This page is the missing
// target: GET /mentors/:id through mentorService.getMentorById (the id is
// the mentor profile id, the same id the recommendation cards carry), with
// loading, not-found, and backend-unreachable states, and the shared
// Request Mentorship dialog. Only fields the backend actually returns are
// shown — no invented bio, ratings, or stats.

export default function MentorProfileView() {
  const params = useParams();
  const router = useRouter();
  const { user } = useUser();
  const mentorId = typeof params.mentorId === 'string' ? params.mentorId : '';

  const [mentor, setMentor] = useState<MentorPublicProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [requestOpen, setRequestOpen] = useState(false);
  // "On leave until <date>" badge (Item 5): a current leave covering today,
  // from GET /mentors/:id/leaves. Null when no leave covers today.
  const [onLeaveUntil, setOnLeaveUntil] = useState<string | null>(null);
  // Shared request state (see src/lib/request-status.ts): a request sent
  // in an earlier visit — or decided by the mentor in another session —
  // shows here without a refresh, not just sends from this page load.
  const requestStatus = useMentorRequestStatus(user?.role === 'STUDENT');
  const state = mentorId ? requestStatus[mentorId] : undefined;
  const requested = state !== undefined;

  // Kudos (Programme Slice 5, 2026-11-30): the mentor's visible
  // kudos + this viewer's state, from GET /mentors/:id/kudos. The
  // give/delete affordances follow the read's viewerState — the
  // server's own mentorship check — never a local guess, and the
  // list is re-read after every change.
  const [kudosData, setKudosData] = useState<any | null>(null);
  const [kudosText, setKudosText] = useState('');
  const [kudosBusy, setKudosBusy] = useState(false);
  const [kudosError, setKudosError] = useState<string | null>(null);
  const { showConfirm, dialogs } = useThemedDialogs();

  const loadKudos = async () => {
    if (!mentorId) return;
    try {
      const res: any = await kudosService.listForMentor(mentorId);
      setKudosData(res?.data ?? res);
    } catch {
      setKudosData(null);
    }
  };

  useEffect(() => {
    loadKudos();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mentorId]);

  const handleGiveKudos = async () => {
    const text = kudosText.trim();
    if (!text) {
      setKudosError('Write a line or two first — kudos shows on the profile exactly as written.');
      return;
    }
    try {
      setKudosBusy(true);
      setKudosError(null);
      await kudosService.give(mentorId, text);
      setKudosText('');
      await loadKudos();
    } catch (err: any) {
      setKudosError(err?.message || 'Could not leave kudos. Please try again.');
    } finally {
      setKudosBusy(false);
    }
  };

  const handleDeleteKudos = async () => {
    const kudosId = kudosData?.viewerState?.kudosId;
    if (!kudosId) return;
    const confirmed = await showConfirm({
      title: 'Delete your kudos?',
      message: 'It will be removed from this mentor’s profile. You can leave a new one afterwards.',
      confirmLabel: 'Delete kudos',
    });
    if (!confirmed) return;
    try {
      setKudosBusy(true);
      setKudosError(null);
      await kudosService.remove(kudosId);
      await loadKudos();
    } catch (err: any) {
      setKudosError(err?.message || 'Could not delete that kudos. Please try again.');
    } finally {
      setKudosBusy(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    async function loadMentor() {
      setLoading(true);
      setError(null);
      if (!mentorId) {
        if (!cancelled) {
          setError('No mentor was selected.');
          setLoading(false);
        }
        return;
      }
      // getMentorById returns null on any failure (404, backend down) —
      // tell the two apart so the message is accurate.
      const profile = await mentorService.getMentorById(mentorId);
      if (cancelled) return;
      if (profile) {
        setMentor(profile);
        // Leave badge: only a leave covering today counts. Date strings
        // compare lexicographically (YYYY-MM-DD); a leaves failure must
        // never block the profile.
        try {
          const leaves = await mentorService.getMentorLeaves(mentorId);
          const today = new Date();
          const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
          const current = (Array.isArray(leaves) ? leaves : []).find(
            (l) => String(l.startDate).slice(0, 10) <= todayStr && todayStr <= String(l.endDate).slice(0, 10),
          );
          if (!cancelled) {
            setOnLeaveUntil(
              current
                ? new Date(String(current.endDate).slice(0, 10)).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
                : null,
            );
          }
        } catch {
          if (!cancelled) setOnLeaveUntil(null);
        }
      } else {
        const reachable = await userService.isBackendReachable();
        if (cancelled) return;
        setError(
          reachable
            ? 'This mentor’s profile couldn’t be found. They may no longer be on Mentorly.'
            : 'Could not reach the Mentorly server. Start the backend first and try again.'
        );
      }
      setLoading(false);
    }

    loadMentor();
    return () => {
      cancelled = true;
    };
  }, [mentorId]);

  const backToMentors = () => router.push('/app/student/mentors');

  if (loading) {
    return (
      <div className="space-y-8">
        <div className="h-5 w-40 animate-pulse rounded bg-gray-100" />
        <Card className="animate-pulse bg-gray-50">
          <CardContent className="h-72" />
        </Card>
      </div>
    );
  }

  if (error || !mentor) {
    return (
      <div className="space-y-8">
        <button
          type="button"
          onClick={backToMentors}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-neutral-600 hover:text-neutral-900"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Find Mentors
        </button>
        <Card className="flex flex-col items-center justify-center py-12 text-center">
          <h3 className="text-lg font-medium">Mentor not found</h3>
          <p className="mt-1 max-w-sm text-sm text-lpu-text-secondary">{error}</p>
          <div className="mt-6 flex gap-2">
            <Button variant="outline" onClick={backToMentors}>
              Back to Find Mentors
            </Button>
            <Button onClick={() => window.location.reload()}>Retry</Button>
          </div>
        </Card>
      </div>
    );
  }

  const expertise = mentor.expertise || [];
  const slotsLeft = Math.max(0, (mentor.capacity?.max ?? 0) - (mentor.capacity?.current ?? 0));
  const metaParts = [
    mentor.experienceYears > 0 ? `${mentor.experienceYears}y experience` : null,
    mentor.programme || null,
    mentor.graduationYear ? `Class of ${mentor.graduationYear}` : null,
  ].filter(Boolean);

  return (
    <div className="space-y-8">
      {dialogs}
      <RequestMentorshipDialog
        open={requestOpen}
        mentor={mentor}
        onClose={() => setRequestOpen(false)}
        onSent={markRequestSent}
      />

      <button
        type="button"
        onClick={backToMentors}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-neutral-600 hover:text-neutral-900"
      >
        <ArrowLeft className="h-4 w-4" /> Back to Find Mentors
      </button>

      <Card className="overflow-hidden">
        <CardContent className="p-6 sm:p-8">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
            <img
              src={mentor.imageUrl}
              alt={`${mentor.firstName} ${mentor.lastName}`}
              className="h-24 w-24 shrink-0 rounded-full border border-gray-100 object-cover"
            />
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl font-bold tracking-tight text-lpu-text-primary">
                {mentor.firstName} {mentor.lastName}
              </h1>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-lpu-text-secondary">
                <Briefcase className="h-4 w-4 shrink-0" />
                {mentor.title} at {mentor.company}
              </p>
              {metaParts.length > 0 && (
                <p className="mt-1 flex items-center gap-1.5 text-sm text-lpu-text-muted">
                  <GraduationCap className="h-4 w-4 shrink-0" />
                  {metaParts.join(' • ')}
                </p>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-2">
                {mentor.industry && (
                  <Badge variant="secondary">{mentor.industry}</Badge>
                )}
                {mentor.acceptingMentees ? (
                  <Badge variant="outline" className="flex items-center gap-1 border-emerald-200 bg-emerald-50 text-emerald-700">
                    <CheckCircle2 className="h-3 w-3" /> Accepting mentees
                  </Badge>
                ) : (
                  <Badge variant="outline">Not accepting new mentees</Badge>
                )}
                {onLeaveUntil && (
                  <Badge variant="outline" className="flex items-center gap-1 border-amber-200 bg-amber-50 text-amber-700">
                    On leave until {onLeaveUntil}
                  </Badge>
                )}
                <Badge variant="outline" className="flex items-center gap-1 bg-white">
                  <Users className="h-3 w-3" /> {slotsLeft} {slotsLeft === 1 ? 'slot' : 'slots'} left
                </Badge>
              </div>
            </div>
          </div>

          {expertise.length > 0 && (
            <div className="mt-8">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-lpu-text-muted">
                Expertise
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {expertise.map((skill) => (
                  <Badge key={skill} variant="secondary">
                    {skill}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          <div className="mt-8 flex flex-col gap-3 border-t border-lpu-border pt-6 sm:flex-row sm:items-center">
            <Button
              onClick={() => setRequestOpen(true)}
              disabled={requested || !mentor.acceptingMentees}
              className={state === 'pending' ? 'w-full sm:w-auto border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-50 disabled:opacity-100' : 'w-full sm:w-auto'}
            >
              {state === 'pending' ? (
                <><CheckCircle2 className="mr-2 h-4 w-4" /> Request Sent</>
              ) : state === 'accepted' ? 'Mentorship Active' : 'Request Mentorship'}
            </Button>
            {state === 'pending' && (
              <Button
                variant="outline"
                onClick={() => router.push('/app/student/requests')}
                className="w-full sm:w-auto"
              >
                View my requests
              </Button>
            )}
            {!requested && !mentor.acceptingMentees && (
              <p className="text-sm text-lpu-text-muted">
                This mentor isn’t accepting new mentees right now.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Kudos (Programme Slice 5): visible kudos from
          GET /mentors/:id/kudos; the give/delete affordances
          follow the read's viewerState. */}
      {kudosData && (
        <Card>
          <CardContent className="p-6 sm:p-8">
            <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-lpu-text-muted">
              <Heart className="h-4 w-4" /> Kudos from students
            </h2>
            {Array.isArray(kudosData.kudos) && kudosData.kudos.length > 0 ? (
              <ul className="mt-4 space-y-4">
                {kudosData.kudos.map((k: any) => (
                  <li key={k.id} className="border-l-2 border-neutral-200 pl-4">
                    <p className="text-sm leading-relaxed text-neutral-700">“{k.text}”</p>
                    <p className="mt-1 text-xs text-lpu-text-muted">— {k.studentName}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-lpu-text-muted">
                No kudos yet — students who have worked with {mentor.firstName} can leave the first one.
              </p>
            )}

            {user?.role === 'STUDENT' && kudosData.viewerState && (
              <div className="mt-6 border-t border-lpu-border pt-5">
                {kudosData.viewerState.alreadyGiven ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <p className="text-sm text-neutral-600">You’ve left kudos for {mentor.firstName} — thank you.</p>
                    <Button variant="outline" size="sm" onClick={handleDeleteKudos} disabled={kudosBusy} className="rounded-xl">
                      <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete my kudos
                    </Button>
                  </div>
                ) : kudosData.viewerState.canGive ? (
                  <div className="space-y-3">
                    <label className="text-sm font-medium text-gray-700">
                      Leave kudos for {mentor.firstName}
                    </label>
                    <textarea
                      rows={3}
                      value={kudosText}
                      onChange={(e) => setKudosText(e.target.value.slice(0, 500))}
                      placeholder="A short thank-you — it shows on their public profile exactly as written…"
                      className="w-full min-h-[80px] resize-y rounded-xl border border-lpu-border p-3 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
                    />
                    {kudosError && <p className="text-sm text-red-600">{kudosError}</p>}
                    <Button onClick={handleGiveKudos} disabled={kudosBusy} className="rounded-xl">
                      {kudosBusy ? 'Posting…' : 'Leave kudos'}
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm text-lpu-text-muted">
                    Kudos can be left by students who have a mentorship with this mentor.
                  </p>
                )}
                {kudosData.viewerState.alreadyGiven && kudosError && (
                  <p className="mt-2 text-sm text-red-600">{kudosError}</p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
