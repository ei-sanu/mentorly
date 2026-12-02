'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { requestService, messagingService } from '@/services/api';
import { MentorshipRequest, MentorPublicProfile, MentorshipStatus } from '@/types';
import { Clock, CheckCircle2, XCircle, AlertCircle, Ban, MessageSquare } from 'lucide-react';
import { InitialsAvatar } from '@/components/ui/initials-avatar';
import { useThemedDialogs } from '@/components/ui/themed-alert';
import { clearRequestState, requestMentorProfileId } from '@/lib/request-status';
import { onDashboardUpdate } from '@/lib/dashboard-socket';
import { AiRefinedSummary } from '@/components/mentor/AiRefinedSummary';

// ─── My Requests (visibility + cancel, 2026-11-12) ─────────────────────────
// The mentor identity on these cards used to render empty — a blank
// avatar circle and a dangling "at" — because GET /requests returned the
// raw mentor profile document (currentDesignation/currentCompany, names
// nested under `user`) while this page read MentorPublicProfile fields
// (firstName/title/company/imageUrl). The backend now maps the mentor
// through the same mapToPublicProfile as GET /mentors/:id, and this page
// still degrades gracefully: no name → "Mentor", no title/company → the
// subtitle line is omitted entirely (never a bare "at"), no photo or a
// failed photo load → the shared InitialsAvatar, never a blank circle.

// ─── Page redesign (2026-12-02) ────────────────────────────────────────────
// Layout only — every read, handler and status semantic is the one this
// page already had. What changed:
// - The old card was a flex ROW: content column + a side column holding
//   the single action button. Cards with an action rendered their
//   message box narrower than cards without one, and the button floated
//   in a tall empty gutter. The card is now one stacked column with a
//   fixed anatomy (identity row → AI summary → goal → message → footer),
//   so the message block is the same full width on every card, and the
//   actions live in a bottom footer row beside the meta line.
// - Header carries a count summary computed from the loaded list
//   ("5 requests · 2 awaiting reply") and a row of status filter chips
//   (All + each status actually present, with counts) that filters the
//   loaded list client-side. Nothing is fetched per filter.
// - Real-time: the page now also refetches silently on the same
//   MENTORSHIP_REQUEST_* dashboard events the shared request-status
//   store listens to, so a mentor's decision flips the card — and the
//   counts and chips, which are all derived from the list — live,
//   without the loading skeleton flashing.
// - Meta line: "Sent {date}" as before, plus "· Updated {date}" for a
//   decided request when the payload's own updatedAt (the schema runs
//   timestamps:true and the student list branch spreads the document,
//   so the field is already in the response) falls on a LATER calendar
//   day than the send date. Same-day updates are the AI refinement
//   landing, not a decision, so they are not shown; a PENDING request
//   never shows it. No timestamp is ever invented.
// - No View Profile action was added: this page never had one (the
//   mentor profile lives on Find Mentors), and the action set per
//   status is exactly the one the page already had — Cancel on
//   PENDING, Message mentor on ACCEPTED, nothing on the rest.

const STATUS_ORDER: MentorshipStatus[] = ['PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED'];

const STATUS_LABELS: Record<MentorshipStatus, string> = {
  PENDING: 'Pending',
  ACCEPTED: 'Accepted',
  DECLINED: 'Declined',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
};

// The same event set the shared request-status store treats as
// request-relevant (see lib/request-status.ts).
const REQUEST_EVENT_TYPES = new Set([
  'MENTORSHIP_REQUEST_CREATED',
  'MENTORSHIP_REQUEST_ACCEPTED',
  'MENTORSHIP_REQUEST_DECLINED',
  'MENTORSHIP_REQUEST_CANCELLED',
]);

type StatusFilter = 'ALL' | MentorshipStatus;

function mentorDisplayName(mentor: MentorPublicProfile | null | undefined): string {
  const name = [mentor?.firstName, mentor?.lastName].filter(Boolean).join(' ').trim();
  return name || 'Mentor';
}

function mentorSubtitle(mentor: MentorPublicProfile | null | undefined): string {
  return [mentor?.title, mentor?.company].filter(Boolean).join(' at ');
}

function MentorAvatar({ mentor }: { mentor: MentorPublicProfile | null | undefined }) {
  const [imgFailed, setImgFailed] = useState(false);
  const imageUrl = mentor?.imageUrl;
  if (!imageUrl || imgFailed) {
    return (
      <InitialsAvatar
        firstName={mentor?.firstName}
        lastName={mentor?.lastName}
        className="h-12 w-12 text-base"
      />
    );
  }
  return (
    <img
      src={imageUrl}
      alt={mentorDisplayName(mentor)}
      onError={() => setImgFailed(true)}
      className="h-12 w-12 rounded-full object-cover border border-gray-100"
    />
  );
}

// The badge set is byte-for-byte the one this page already rendered —
// same variants, icons and labels per status.
function statusBadge(status: MentorshipStatus) {
  switch (status) {
    case 'PENDING':
      return <Badge variant="warning" className="flex shrink-0 items-center gap-1"><Clock className="w-3 h-3" /> Pending</Badge>;
    case 'ACCEPTED':
      return <Badge variant="success" className="flex shrink-0 items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Accepted</Badge>;
    case 'DECLINED':
      return <Badge variant="destructive" className="flex shrink-0 items-center gap-1"><XCircle className="w-3 h-3" /> Declined</Badge>;
    case 'CANCELLED':
      return <Badge variant="outline" className="flex shrink-0 items-center gap-1"><Ban className="w-3 h-3" /> Cancelled</Badge>;
    case 'EXPIRED':
      return <Badge variant="outline" className="flex shrink-0 items-center gap-1"><Clock className="w-3 h-3" /> Expired</Badge>;
  }
}

// "Updated {date}" for a decided request — only from the payload's own
// updatedAt, only when it lands on a later calendar day than the send
// (see the redesign note above). Null otherwise: the meta line then
// shows the sent date alone, exactly as before.
function updatedLabelFor(request: MentorshipRequest): string | null {
  if (request.status === 'PENDING') return null;
  const updatedRaw = (request as MentorshipRequest & { updatedAt?: string }).updatedAt;
  if (!updatedRaw) return null;
  const created = new Date(request.createdAt);
  const updated = new Date(updatedRaw);
  if (Number.isNaN(created.getTime()) || Number.isNaN(updated.getTime())) return null;
  if (updated.getTime() <= created.getTime()) return null;
  const sameDay =
    created.getFullYear() === updated.getFullYear() &&
    created.getMonth() === updated.getMonth() &&
    created.getDate() === updated.getDate();
  if (sameDay) return null;
  return `Updated ${updated.toLocaleDateString()}`;
}

function FilterChip({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      data-filter-chip={label}
      className={
        active
          ? 'rounded-full border border-neutral-900 bg-neutral-900 px-3.5 py-1.5 text-sm font-medium text-white'
          : 'rounded-full border border-neutral-200 bg-white px-3.5 py-1.5 text-sm font-medium text-lpu-text-secondary transition-colors hover:border-neutral-400 hover:text-lpu-text-primary'
      }
    >
      {label}{' '}
      <span className={active ? 'text-white/60' : 'text-lpu-text-muted'}>{count}</span>
    </button>
  );
}

export default function StudentRequests() {
  const router = useRouter();
  const [requests, setRequests] = useState<MentorshipRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  // Which ACCEPTED card is resolving its conversation (Item 4).
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<StatusFilter>('ALL');
  const { showConfirm, dialogs } = useThemedDialogs();

  async function loadRequests() {
    try {
      setLoading(true);
      setLoadError(null);
      const data = await requestService.getStudentRequests();
      setRequests(data);
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to load requests. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadRequests();
  }, []);

  // Real-time status: a mentor accepting or declining in another
  // session fires a MENTORSHIP_REQUEST_* dashboard event; refetch the
  // list silently (no skeleton, no error banner — the last good list
  // stays on screen if the refetch fails) so the card, the counts and
  // the chips update in place.
  useEffect(() => {
    const unsubscribe = onDashboardUpdate((event) => {
      if (!REQUEST_EVENT_TYPES.has(event.type)) return;
      void (async () => {
        try {
          const data = await requestService.getStudentRequests();
          setRequests(data);
        } catch {
          // Silent by design — same contract as the shared store's
          // refetch: the next focus or visit retries.
        }
      })();
    });
    return unsubscribe;
  }, []);

  // Item 4 — "Message mentor" on ACCEPTED cards. The conversation id is
  // NOT stored on the request: resolve it from the conversations list by
  // matching the conversation whose other participant is that mentor
  // (mentor.userId is the mentor's User id; participants are User ids).
  // No conversation found → the messages list, never a failure.
  const handleMessageMentor = async (request: MentorshipRequest) => {
    setResolvingId(request.id);
    try {
      const convos = await messagingService.getConversations();
      const mentorUserId = request.mentor?.userId;
      const match = (convos || []).find((c) => {
        if (!mentorUserId) return false;
        if (c.otherUser) return c.otherUser.id === mentorUserId;
        return c.participants.some((p) => p.id === mentorUserId);
      });
      router.push(match ? `/app/student/messages?conversation=${match.id}` : '/app/student/messages');
    } catch {
      router.push('/app/student/messages');
    } finally {
      setResolvingId(null);
    }
  };

  const handleCancel = async (request: MentorshipRequest) => {
    const mentorName = mentorDisplayName(request.mentor);
    const confirmed = await showConfirm({
      title: 'Cancel this request?',
      message: `Your mentorship request to ${mentorName} will be withdrawn. You can send a new request to this mentor later.`,
      confirmLabel: 'Cancel request',
      danger: true,
    });
    if (!confirmed) return;

    setCancellingId(request.id);
    setCancelError(null);
    try {
      await requestService.cancelRequest(request.id);
      setRequests((prev) =>
        prev.map((r) => (r.id === request.id ? { ...r, status: 'CANCELLED' as const } : r)),
      );
      // The mentor cards must clear their "Request Sent" state at once —
      // no refresh, no waiting for the next refetch.
      const mentorId = requestMentorProfileId(request);
      if (mentorId) clearRequestState(mentorId);
    } catch (err: any) {
      // The backend's own human message (e.g. only pending requests can
      // be cancelled); raw technical text is already sanitized by
      // apiFetch before it reaches this banner.
      setCancelError(err?.message || 'Could not cancel the request. Please try again.');
    } finally {
      setCancellingId(null);
    }
  };

  // Everything in the header, the chips and the list is derived from
  // the one loaded list — no second read, no stored counts.
  const countFor = (status: MentorshipStatus) =>
    requests.filter((r) => r.status === status).length;
  const pendingCount = countFor('PENDING');
  const presentStatuses = STATUS_ORDER.filter((s) => countFor(s) > 0);
  const visibleRequests =
    activeFilter === 'ALL' ? requests : requests.filter((r) => r.status === activeFilter);

  return (
    <div className="space-y-6">
      {dialogs}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-lpu-text-primary">
            My Requests
          </h1>
          <p className="text-lpu-text-secondary mt-1">
            Track the status of your mentorship applications.
          </p>
        </div>
        {!loading && !loadError && requests.length > 0 && (
          <p className="text-sm text-lpu-text-secondary" data-request-summary>
            {requests.length} {requests.length === 1 ? 'request' : 'requests'}
            {pendingCount > 0 && <> · {pendingCount} awaiting reply</>}
          </p>
        )}
      </div>

      {cancelError && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 max-w-4xl" role="alert">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{cancelError}</span>
        </div>
      )}

      {!loading && !loadError && requests.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter requests by status">
          <FilterChip
            label="All"
            count={requests.length}
            active={activeFilter === 'ALL'}
            onClick={() => setActiveFilter('ALL')}
          />
          {presentStatuses.map((status) => (
            <FilterChip
              key={status}
              label={STATUS_LABELS[status]}
              count={countFor(status)}
              active={activeFilter === status}
              onClick={() => setActiveFilter(status)}
            />
          ))}
        </div>
      )}

      <div className="flex max-w-4xl flex-col gap-4">
        {loading ? (
          <>
            {[0, 1].map((i) => (
              <Card key={i} className="animate-pulse p-5 sm:p-6" aria-hidden="true">
                <div className="flex items-center gap-4">
                  <div className="h-12 w-12 shrink-0 rounded-full bg-neutral-200/70" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-40 rounded bg-neutral-200/70" />
                    <div className="h-3 w-56 rounded bg-neutral-200/50" />
                  </div>
                </div>
                <div className="mt-5 space-y-2">
                  <div className="h-3 w-full rounded bg-neutral-200/50" />
                  <div className="h-3 w-2/3 rounded bg-neutral-200/50" />
                </div>
              </Card>
            ))}
          </>
        ) : loadError ? (
          <Card className="flex flex-col items-center justify-center py-12 text-center">
            <p className="text-red-500 mb-4">{loadError}</p>
            <Button onClick={loadRequests} variant="outline">Retry</Button>
          </Card>
        ) : requests.length === 0 ? (
          <Card className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <h3 className="text-lg font-medium">No requests yet</h3>
            <p className="text-lpu-text-secondary mt-1">You haven&apos;t sent any mentorship requests yet.</p>
            <Button className="mt-5 rounded-full" onClick={() => router.push('/app/student/mentors')}>
              Find a mentor
            </Button>
          </Card>
        ) : visibleRequests.length === 0 ? (
          <Card className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <h3 className="text-lg font-medium">
              No {activeFilter !== 'ALL' ? STATUS_LABELS[activeFilter].toLowerCase() : ''} requests
            </h3>
            <p className="text-lpu-text-secondary mt-1">You don&apos;t have any requests with this status right now.</p>
            <Button variant="outline" className="mt-5 rounded-full" onClick={() => setActiveFilter('ALL')}>
              Clear filter
            </Button>
          </Card>
        ) : (
          visibleRequests.map((request) => {
            const subtitle = mentorSubtitle(request.mentor);
            const updatedLabel = updatedLabelFor(request);
            return (
              <Card key={request.id} className="overflow-hidden" data-request-card={request.id} data-status={request.status}>
                <div className="p-5 sm:p-6">
                  {/* Identity row: avatar + name + subtitle, badge fixed top-right */}
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-4">
                      <MentorAvatar mentor={request.mentor} />
                      <div className="min-w-0">
                        <h3 className="font-semibold text-lg leading-snug">{mentorDisplayName(request.mentor)}</h3>
                        {subtitle && (
                          <p className="text-sm text-lpu-text-secondary">{subtitle}</p>
                        )}
                      </div>
                    </div>
                    {statusBadge(request.status)}
                  </div>

                  {/* Body: one stacked column, same anatomy on every card */}
                  <div className="mt-5 space-y-4">
                    <AiRefinedSummary request={request} />

                    <div>
                      <h4 className="text-xs font-semibold text-lpu-text-muted uppercase tracking-wider mb-1">Goal Focus</h4>
                      <p className="text-sm font-medium">{request.goal}</p>
                    </div>

                    <div>
                      <h4 className="text-xs font-semibold text-lpu-text-muted uppercase tracking-wider mb-1">Your Message</h4>
                      <p className="rounded-xl border border-neutral-100 bg-neutral-50 px-4 py-3 text-sm leading-relaxed text-lpu-text-secondary" data-request-message>
                        &quot;{request.message}&quot;
                      </p>
                    </div>
                  </div>

                  {/* Footer: meta left, the status's actions right — anchored
                      to the card's bottom edge, never a side gutter */}
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 pt-4">
                    <p className="flex items-center gap-1.5 text-xs text-lpu-text-muted">
                      <Clock className="h-3 w-3" />
                      <span>Sent {new Date(request.createdAt).toLocaleDateString()}</span>
                      {updatedLabel && <span>· {updatedLabel}</span>}
                    </p>

                    {request.status === 'PENDING' && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-red-500 hover:text-red-600 hover:bg-red-50"
                          onClick={() => handleCancel(request)}
                          disabled={cancellingId === request.id}
                        >
                          {cancellingId === request.id ? 'Cancelling…' : 'Cancel Request'}
                        </Button>
                      </div>
                    )}

                    {request.status === 'ACCEPTED' && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleMessageMentor(request)}
                          disabled={resolvingId === request.id}
                        >
                          <MessageSquare className="mr-2 h-4 w-4" /> {resolvingId === request.id ? 'Opening…' : 'Message mentor'}
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            );
          })
        )}
      </div>
    </div>
  );
}
