'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ThemedRefreshButton } from '@/components/ui/themed-refresh-button';
import { Badge } from '@/components/ui/badge';
import {
  Mic,
  CalendarDays,
  Users,
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Play,
  Radio,
  Send,
  Sparkles,
  Video,
  XCircle,
} from 'lucide-react';
import { talksService, userService } from '@/services/api';
import {
  talkRoomSocket,
  type TalkRoomMessage,
  type TalkRoomRosterEntry,
} from '@/lib/talk-socket';
import { useThemedDialogs } from '@/components/ui/themed-alert';
import { useUser } from '@/lib/mock-auth';
import { PageLoader, PageEmptyState } from '@/components/dashboard/page-primitives';

// ─── Talk detail (Programme Slice 5, 2026-11-30) ────────────────────────
// One talk in full, from GET /talks/:id. Everything on this page
// comes from that read: the RSVP button state is the read's
// viewerRsvp, the attendee/waitlist name lists are present only
// when the backend scoped them to this viewer (the host or an
// admin), and the meeting link renders only when the payload
// carries it (host, admin, or a confirmed attendee) — the page
// never constructs a link itself. After every action the talk is
// re-read, so what is shown is always the server's state. Times
// are IST (Asia/Kolkata).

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

function formatTime(value: any): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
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

export default function TalkDetailPage() {
  const params = useParams();
  const talkId = String((params as any)?.talkId || '');
  const { user } = useUser();
  const [talk, setTalk] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const { showConfirm, dialogs } = useThemedDialogs();

  const roleBase = roleBaseFor(user?.role);
  const isStudent = user?.role === 'STUDENT';

  // The host check compares BACKEND user ids: useUser().id is the
  // Clerk id, so "is this my talk?" is answered from GET /me (the
  // same pattern as the mentor profile page), never from the
  // Clerk id. The backend enforces host-or-admin on cancel
  // regardless — this only gates the controls' visibility.
  const [myBackendId, setMyBackendId] = useState<string>('');
  useEffect(() => {
    let cancelled = false;
    userService
      .getMe()
      .then((me: any) => {
        if (!cancelled && me) setMyBackendId(String(me.id || me._id || ''));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const res: any = await talksService.get(talkId);
      setTalk(res?.data ?? res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load this talk. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (talkId) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [talkId]);

  const runAction = async (fn: () => Promise<any>): Promise<boolean> => {
    try {
      setActing(true);
      setActionError(null);
      await fn();
      // Re-read: the state after an action is the server's, never
      // a locally flipped flag.
      const res: any = await talksService.get(talkId);
      setTalk(res?.data ?? res);
      return true;
    } catch (err: any) {
      setActionError(err?.message || 'Something went wrong. Please try again.');
      return false;
    } finally {
      setActing(false);
    }
  };

  // ── Live room (Live Talks Room, 2026-12-01) ───────────────────
  // Every piece of room state comes from the server: roomStatus
  // from the talk read, history + attendance from the gated REST
  // reads, presence + new messages from the /talks socket. The
  // access derivations below mirror the backend gate (host,
  // admin, or a confirmed RSVP) so the card can explain itself —
  // the backend re-checks on every route and socket event
  // regardless.
  const roomStatus: string = talk?.roomStatus || 'NOT_OPEN';
  const viewerIsHost =
    !!myBackendId && !!talk && String(talk.host?.userId || '') === myBackendId;
  const viewerCanManage = viewerIsHost || user?.role === 'ADMIN';
  const viewerConfirmed = talk?.viewerRsvp?.status === 'CONFIRMED';
  const canEnterRoom = viewerCanManage || viewerConfirmed;

  const [roomMessages, setRoomMessages] = useState<TalkRoomMessage[]>([]);
  const [roster, setRoster] = useState<TalkRoomRosterEntry[]>([]);
  const [inRoom, setInRoom] = useState(false);
  const [roomBusy, setRoomBusy] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [attendance, setAttendance] = useState<any[] | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const activeTalkRef = useRef<string>('');
  const reloadRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    activeTalkRef.current = talkId;
  }, [talkId]);

  useEffect(() => {
    reloadRef.current = load;
  });

  const appendRoomMessage = (message: TalkRoomMessage) => {
    setRoomMessages((prev) =>
      prev.some((m) => m.id === message.id) ? prev : [...prev, message],
    );
  };

  // Socket subscriptions live for the page's lifetime; leaving the
  // page disconnects (the server records the leave from the
  // disconnect itself).
  useEffect(() => {
    const offMessage = talkRoomSocket.onMessage((message) => {
      if (message.talkId !== activeTalkRef.current) return;
      appendRoomMessage(message);
    });
    const offRoster = talkRoomSocket.onRoster((next) => setRoster(next));
    const offState = talkRoomSocket.onRoomState((payload) => {
      if (payload.talkId !== activeTalkRef.current) return;
      if (payload.roomStatus === 'ENDED') {
        setInRoom(false);
        setRoster([]);
        talkRoomSocket.disconnect();
        reloadRef.current();
      }
    });
    return () => {
      offMessage();
      offRoster();
      offState();
      talkRoomSocket.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadRoomData = async (status: string, enterable: boolean, manage: boolean) => {
    if (!talkId || !enterable) return;
    try {
      const res: any = await talksService.getMessages(talkId);
      const list = res?.data ?? res;
      if (Array.isArray(list)) setRoomMessages(list);
    } catch {
      // A failed read leaves the last known list; the socket (when
      // joined) keeps it live, and Refresh re-reads.
    }
    if (status === 'ENDED' || manage) {
      try {
        const res: any = await talksService.getAttendance(talkId);
        const list = res?.data ?? res;
        if (Array.isArray(list)) setAttendance(list);
      } catch {
        // Attendance stays hidden rather than guessed.
      }
    }
  };

  useEffect(() => {
    loadRoomData(roomStatus, canEnterRoom, viewerCanManage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [talk?.id, roomStatus, canEnterRoom, viewerCanManage]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [roomMessages.length, inRoom]);

  const handleJoinRoom = async () => {
    setRoomBusy(true);
    setRoomError(null);
    const ack = await talkRoomSocket.join(talkId);
    if (ack.ok) {
      setInRoom(true);
      if (ack.roster) setRoster(ack.roster);
      // Late joiners get the conversation so far from the read.
      loadRoomData('LIVE', true, viewerCanManage);
    } else {
      setRoomError(ack.error || 'Could not join the live room.');
    }
    setRoomBusy(false);
  };

  const handleLeaveRoom = () => {
    talkRoomSocket.leave(talkId);
    setInRoom(false);
    setRoster([]);
  };

  const handleStartRoom = async () => {
    const ok = await runAction(() => talksService.startRoom(talkId));
    if (ok) await handleJoinRoom();
  };

  const handleEndRoom = async () => {
    const confirmed = await showConfirm({
      title: 'End the live room?',
      message:
        'Everyone in the room will be disconnected, and Mentorly AI will write a summary with action items from the conversation. The summary appears on this page and is sent to you and the confirmed attendees.',
      confirmLabel: 'End room',
    });
    if (!confirmed) return;
    const ok = await runAction(() => talksService.endRoom(talkId));
    if (ok) {
      setInRoom(false);
      setRoster([]);
      talkRoomSocket.disconnect();
    }
  };

  const handleRegenerateSummary = () =>
    runAction(() => talksService.regenerateSummary(talkId));

  const handleSendMessage = async (e: any) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || roomBusy) return;
    setRoomBusy(true);
    setRoomError(null);
    const ack = await talkRoomSocket.send(talkId, text);
    if (ack.ok) {
      setDraft('');
      // The broadcast carries the same row; appendRoomMessage
      // dedupes by id, so appending the ack is safe.
      if (ack.message) appendRoomMessage(ack.message);
    } else {
      setRoomError(ack.error || 'Your message could not be sent.');
    }
    setRoomBusy(false);
  };

  const handleRsvp = () => runAction(() => talksService.rsvp(talkId));

  const handleCancelRsvp = async () => {
    const confirmed = await showConfirm({
      title: 'Cancel your RSVP?',
      message:
        'Your place will be released — if you hold a seat, it goes to the first student on the waitlist. You can RSVP again while the talk is upcoming.',
      confirmLabel: 'Cancel RSVP',
    });
    if (!confirmed) return;
    await runAction(() => talksService.cancelRsvp(talkId));
  };

  const handleCancelTalk = async () => {
    await runAction(() => talksService.cancel(talkId, cancelReason.trim() || undefined));
    setCancelOpen(false);
    setCancelReason('');
  };

  if (loading) {
    return <PageLoader message="Loading talk…" />;
  }

  if (error || !talk) {
    return (
      <div className="space-y-6 pb-10">
        <Link
          href={roleBase}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-neutral-600 hover:text-neutral-900"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Talks
        </Link>
        <Card className="flex flex-col items-center justify-center py-12 text-center">
          <p className="text-red-500 mb-4">{error || 'This talk could not be found.'}</p>
          <Button onClick={load} variant="outline">
            Retry
          </Button>
        </Card>
      </div>
    );
  }

  const cancelled = talk.status === 'CANCELLED';
  const started = new Date(talk.startsAt).getTime() <= Date.now();
  const myRsvp = talk.viewerRsvp;
  const isHost = !!myBackendId && String(talk.host?.userId || '') === myBackendId;
  const canManage = isHost || user?.role === 'ADMIN';

  // The stored conversation, shared by the live view and the
  // after-the-talk view. Mentorly AI's rows are visually distinct
  // (coral accent + sparkle + its name) — an AI message is never
  // dressed up as a person's.
  const messageStream = roomMessages.length > 0 && (
    <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
      {roomMessages.map((m) =>
        m.senderType === 'AI' ? (
          <div
            key={m.id}
            className="rounded-xl border border-lpu-orange/40 bg-lpu-orange/5 px-3 py-2"
          >
            <p className="flex items-center gap-1.5 text-xs font-semibold text-neutral-900">
              <Sparkles className="h-3.5 w-3.5 text-lpu-orange" />
              Mentorly AI
              <span className="font-normal text-neutral-400">{formatTime(m.createdAt)}</span>
            </p>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-neutral-800">
              {m.text}
            </p>
          </div>
        ) : (
          <div key={m.id} className="px-1">
            <p className="text-xs text-neutral-500">
              <span className="font-semibold text-neutral-800">{m.senderName}</span>
              {' · '}
              {formatTime(m.createdAt)}
            </p>
            <p className="mt-0.5 whitespace-pre-wrap text-sm leading-relaxed text-neutral-800">
              {m.text}
            </p>
          </div>
        ),
      )}
      <div ref={messagesEndRef} />
    </div>
  );

  return (
    <div className="space-y-8 pb-10">
      {dialogs}
      <Link
        href={roleBase}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-neutral-600 hover:text-neutral-900"
      >
        <ArrowLeft className="h-4 w-4" /> Back to Talks
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-neutral-900">
            <Mic className="h-6 w-6 shrink-0" />
            {talk.title}
          </h1>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-neutral-500">
            <span className="flex items-center gap-1.5">
              <CalendarDays className="h-4 w-4" />
              {formatWhen(talk.startsAt)} – {formatWhen(talk.endsAt)}
            </span>
            <span className="flex items-center gap-1.5">
              <Users className="h-4 w-4" />
              Hosted by {talk.host?.name || 'a Mentorly host'}
            </span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {cancelled ? (
            <Badge variant="outline" className="bg-gray-100 text-gray-600 border-gray-200">
              Cancelled
            </Badge>
          ) : typeof talk.seatsLeft === 'number' ? (
            <Badge
              variant="outline"
              className={
                talk.seatsLeft > 0
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200'
              }
            >
              {talk.seatsLeft > 0
                ? `${talk.seatsLeft} of ${talk.capacity} seats left`
                : `Full — ${talk.waitlistCount || 0} on the waitlist`}
            </Badge>
          ) : null}
          <ThemedRefreshButton onClick={load} refreshing={loading} />
        </div>
      </div>

      {actionError && (
        <p role="alert" className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {actionError}
        </p>
      )}

      {cancelled && (
        <p className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-neutral-600">
          This talk has been cancelled by the host.
          {talk.cancelReason ? ` Reason given: “${talk.cancelReason}”` : ''}
        </p>
      )}

      {talk.description && (
        <Card>
          <CardHeader>
            <CardTitle>About this talk</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-700">{talk.description}</p>
          </CardContent>
        </Card>
      )}

      {/* The join link renders only when the payload carries it:
          the backend sends it to the host, admins, and confirmed
          attendees only. */}
      {talk.meetingUrl && !cancelled && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
            <p className="flex items-center gap-2 text-sm text-neutral-700">
              <Video className="h-4 w-4" />
              {myRsvp?.status === 'CONFIRMED' || canManage
                ? 'Your seat is confirmed — join with this link when the talk starts.'
                : 'Meeting link'}
            </p>
            <a href={talk.meetingUrl} target="_blank" rel="noreferrer">
              <Button size="sm" className="rounded-xl bg-neutral-900 text-white hover:bg-neutral-800">
                Join talk
              </Button>
            </a>
          </CardContent>
        </Card>
      )}

      {/* ── Live room ───────────────────────────────────────────
          State-driven from the talk read: NOT_OPEN explains the
          window (and gives the host the Start button), LIVE is
          the joinable room (roster, stream, composer), ENDED
          shows the stored conversation, attendance, and the AI
          summary. The host's video link above stays separate —
          the room is the in-platform text space, not a call. */}
      {!cancelled && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Radio className="h-5 w-5" />
              Live room
              {roomStatus === 'LIVE' && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
                  LIVE
                </span>
              )}
              {roomStatus === 'ENDED' && (
                <Badge variant="outline" className="bg-gray-100 text-gray-600 border-gray-200">
                  Ended
                </Badge>
              )}
            </CardTitle>
            <CardDescription>
              {roomStatus === 'LIVE'
                ? 'The room is open. Confirmed attendees, the host, and admins can join; Mentorly AI is in the room too — mention @Mentorly AI to ask it something.'
                : roomStatus === 'ENDED'
                  ? 'This talk’s live room has ended. The conversation, attendance, and Mentorly AI’s summary stay on this page for the host and confirmed attendees.'
                  : 'A live text room on this page — presence, the conversation, and Mentorly AI answering questions. Video still happens on the host’s meeting link above.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {roomError && (
              <p role="alert" className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {roomError}
              </p>
            )}

            {roomStatus === 'NOT_OPEN' &&
              (viewerCanManage ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-neutral-600">
                    The room opens 15 minutes before the talk starts
                    {talk.startsAt ? ` (${formatWhen(talk.startsAt)})` : ''} and stays
                    open until the talk ends.
                  </p>
                  <Button
                    onClick={handleStartRoom}
                    disabled={acting || roomBusy}
                    className="rounded-xl bg-neutral-900 text-white hover:bg-neutral-800"
                  >
                    <Play className="h-4 w-4 mr-2" /> Start the live room
                  </Button>
                </div>
              ) : canEnterRoom ? (
                <p className="text-sm text-neutral-600">
                  The host hasn’t opened the live room yet. It opens from 15 minutes
                  before the talk starts — you’ll be able to join from here.
                </p>
              ) : (
                <p className="text-sm text-neutral-600">
                  The live room is for the host and students with a confirmed seat.
                </p>
              ))}

            {roomStatus === 'LIVE' && !inRoom &&
              (canEnterRoom ? (
                <div className="space-y-4">
                  {messageStream}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-neutral-600">The room is live now.</p>
                    <div className="flex gap-2">
                      {viewerCanManage && (
                        <Button
                          variant="outline"
                          onClick={handleEndRoom}
                          disabled={acting}
                          className="rounded-xl border-red-200 text-red-700 hover:bg-red-50"
                        >
                          End room
                        </Button>
                      )}
                      <Button
                        onClick={handleJoinRoom}
                        disabled={roomBusy}
                        className="rounded-xl bg-neutral-900 text-white hover:bg-neutral-800"
                      >
                        Join the room
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-neutral-600">
                  {myRsvp?.status === 'WAITLISTED'
                    ? 'The room is live, but it is for confirmed seats — you’re on the waitlist for this talk. If a seat frees up and you’re promoted, you can join.'
                    : 'The room is live, but it is for the host and confirmed attendees only.'}
                </p>
              ))}

            {roomStatus === 'LIVE' && inRoom && (
              <div className="space-y-4">
                {roster.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-neutral-500">
                      In the room ({roster.length}):
                    </span>
                    {roster.map((p) => (
                      <span
                        key={p.userId}
                        className="inline-flex items-center gap-1.5 rounded-full border border-lpu-border bg-white px-2.5 py-1 text-xs text-neutral-700"
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        {p.name}
                        {p.isHost && (
                          <span className="font-semibold text-neutral-900">· Host</span>
                        )}
                      </span>
                    ))}
                  </div>
                )}
                {messageStream || (
                  <p className="text-sm text-neutral-500">
                    No messages yet — say hello, or ask Mentorly AI something.
                  </p>
                )}
                <form onSubmit={handleSendMessage} className="flex gap-2">
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value.slice(0, 2000))}
                    placeholder="Message the room — mention @Mentorly AI to ask it something"
                    className="h-11 flex-1 rounded-xl border border-lpu-border px-4 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900"
                  />
                  <Button
                    type="submit"
                    disabled={roomBusy || !draft.trim()}
                    className="rounded-xl bg-lpu-orange text-black hover:opacity-90"
                  >
                    <Send className="h-4 w-4 mr-2" /> Send
                  </Button>
                </form>
                <div className="flex justify-end gap-2">
                  {viewerCanManage && (
                    <Button
                      variant="outline"
                      onClick={handleEndRoom}
                      disabled={acting}
                      className="rounded-xl border-red-200 text-red-700 hover:bg-red-50"
                    >
                      End room
                    </Button>
                  )}
                  <Button variant="outline" onClick={handleLeaveRoom} className="rounded-xl">
                    Leave room
                  </Button>
                </div>
              </div>
            )}

            {roomStatus === 'ENDED' && (
              <div className="space-y-5">
                {canEnterRoom ? (
                  <>
                    {messageStream || (
                      <p className="text-sm text-neutral-500">
                        No messages were exchanged in the room.
                      </p>
                    )}

                    <div className="space-y-3 border-t border-lpu-border pt-4">
                      <p className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                        <Sparkles className="h-4 w-4 text-lpu-orange" />
                        Mentorly AI summary
                      </p>
                      {talk.aiSummary ? (
                        <>
                          <p className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-700">
                            {talk.aiSummary}
                          </p>
                          {Array.isArray(talk.aiActionItems) &&
                            talk.aiActionItems.length > 0 && (
                              <div className="space-y-1.5">
                                <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                                  Action items
                                </p>
                                <ul className="list-disc space-y-1 pl-5 text-sm text-neutral-700">
                                  {talk.aiActionItems.map((item: string, i: number) => (
                                    <li key={i}>{item}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          {talk.summaryGeneratedAt && (
                            <p className="text-xs text-neutral-400">
                              Generated {formatWhen(talk.summaryGeneratedAt)}
                            </p>
                          )}
                        </>
                      ) : talk.summaryStatus === 'GENERATED' ? (
                        <p className="text-sm text-neutral-500">
                          The summary is ready — it is shared with the host and
                          confirmed attendees.
                        </p>
                      ) : talk.summaryStatus === 'NO_CONTENT' ? (
                        <p className="text-sm text-neutral-500">
                          There was no conversation in the room, so there is nothing
                          to summarise.
                        </p>
                      ) : talk.summaryStatus === 'PENDING' ? (
                        <p className="text-sm text-neutral-500">
                          The summary is being written — refresh in a moment.
                        </p>
                      ) : (
                        <div className="space-y-3">
                          <p className="text-sm text-neutral-500">
                            Mentorly AI couldn’t write the summary this time — nothing
                            has been made up in its place.
                          </p>
                          {viewerCanManage && (
                            <Button
                              variant="outline"
                              onClick={handleRegenerateSummary}
                              disabled={acting}
                              className="rounded-xl"
                            >
                              <RefreshCw className="h-4 w-4 mr-2" /> Regenerate summary
                            </Button>
                          )}
                        </div>
                      )}
                    </div>

                    {attendance && (
                      <div className="space-y-2 border-t border-lpu-border pt-4">
                        <p className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                          <ClipboardList className="h-4 w-4" />
                          Attendance
                        </p>
                        {attendance.length === 0 ? (
                          <p className="text-sm text-neutral-500">
                            No confirmed attendees for this talk.
                          </p>
                        ) : (
                          <ul className="space-y-1.5">
                            {attendance.map((row: any) => (
                              <li
                                key={row.userId}
                                className="flex flex-wrap items-center justify-between gap-2 text-sm"
                              >
                                <span className="text-neutral-700">{row.name}</span>
                                {row.attended ? (
                                  <span className="text-neutral-500">
                                    Attended
                                    {row.firstJoinedAt
                                      ? ` · joined ${formatTime(row.firstJoinedAt)}`
                                      : ''}
                                    {row.lastLeftAt
                                      ? ` · left ${formatTime(row.lastLeftAt)}`
                                      : ''}
                                  </span>
                                ) : (
                                  <span className="text-neutral-400">
                                    Didn’t join the room
                                  </span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-neutral-600">
                    The room has ended. Its conversation and summary are for the host
                    and confirmed attendees.
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {isStudent && !cancelled && (
        <Card>
          <CardHeader>
            <CardTitle>Your seat</CardTitle>
            <CardDescription>
              {myRsvp?.status === 'CONFIRMED'
                ? 'You have a confirmed seat for this talk.'
                : myRsvp?.status === 'WAITLISTED'
                  ? `You're on the waitlist at position ${myRsvp.waitlistPosition}. If a seat frees up, you'll be moved in and notified.`
                  : started
                    ? 'This talk has already started, so RSVPs are closed.'
                    : typeof talk.seatsLeft === 'number' && talk.seatsLeft > 0
                      ? 'Seats are still open — reserve yours now.'
                      : 'This talk is full — join the waitlist and you will be promoted automatically if a seat frees up.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3">
            {myRsvp ? (
              <>
                {myRsvp.status === 'CONFIRMED' ? (
                  <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                    <CheckCircle2 className="h-3 w-3 mr-1" /> Confirmed
                  </Badge>
                ) : (
                  <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200">
                    <Clock3 className="h-3 w-3 mr-1" /> Waitlist #{myRsvp.waitlistPosition ?? '—'}
                  </Badge>
                )}
                <Button variant="outline" onClick={handleCancelRsvp} disabled={acting} className="rounded-xl">
                  Cancel RSVP
                </Button>
              </>
            ) : (
              <Button
                onClick={handleRsvp}
                disabled={acting || started}
                className="rounded-xl bg-neutral-900 text-white hover:bg-neutral-800"
              >
                {typeof talk.seatsLeft === 'number' && talk.seatsLeft > 0 ? 'RSVP — reserve my seat' : 'Join the waitlist'}
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {Array.isArray(talk.attendees) && (
        <Card>
          <CardHeader>
            <CardTitle>Attending</CardTitle>
            <CardDescription>{talk.attendees.length} confirmed</CardDescription>
          </CardHeader>
          <CardContent>
            {talk.attendees.length === 0 ? (
              <PageEmptyState message="No students have RSVP'd yet." />
            ) : (
              <ul className="space-y-2">
                {talk.attendees.map((a: any) => (
                  <li key={a.userId} className="text-sm text-neutral-700">
                    {a.name}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {Array.isArray(talk.waitlist) && talk.waitlist.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Waitlist</CardTitle>
            <CardDescription>In order — the first name is promoted when a seat frees up</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="list-decimal space-y-2 pl-5">
              {talk.waitlist.map((a: any) => (
                <li key={a.userId} className="text-sm text-neutral-700">
                  {a.name}
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}

      {canManage && !cancelled && (
        <Card>
          <CardHeader>
            <CardTitle>Host controls</CardTitle>
            <CardDescription>Cancelling notifies everyone attending or waitlisted.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {!cancelOpen ? (
              <Button
                variant="outline"
                onClick={() => setCancelOpen(true)}
                className="rounded-xl border-red-200 text-red-700 hover:bg-red-50"
              >
                <XCircle className="h-4 w-4 mr-2" /> Cancel this talk
              </Button>
            ) : (
              <div className="space-y-3">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">Reason (optional, shown to attendees)</label>
                  <input
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value.slice(0, 200))}
                    placeholder="e.g. Caught the flu — will reschedule"
                    className="w-full h-11 px-4 rounded-xl border border-lpu-border text-sm focus:ring-2 focus:ring-neutral-900 focus:outline-none"
                  />
                </div>
                <div className="flex gap-2">
                  <Button
                    onClick={handleCancelTalk}
                    disabled={acting}
                    className="rounded-xl bg-red-600 text-white hover:bg-red-500"
                  >
                    Cancel the talk
                  </Button>
                  <Button variant="outline" onClick={() => setCancelOpen(false)} className="rounded-xl">
                    Keep it
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
