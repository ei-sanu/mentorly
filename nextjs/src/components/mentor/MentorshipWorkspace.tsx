'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Progress } from '@/components/ui/progress';
import { mentorshipService, messagingService, userService, sessionAiService, roadmapsService, type MentorshipFeedback, type SessionBrief, type SessionWrapUp, type SessionScorecard, type SkillRoadmap } from '@/services/api';
import { useThemedDialogs } from '@/components/ui/themed-alert';
import { Mentorship, Session, Goal } from '@/types';
import { Calendar, Target, CheckCircle2, MessageSquare, Video, X, AlertCircle, Star, Trash2, Sparkles, ListChecks, Award } from 'lucide-react';

// ─── Shared mentorship workspace (2026-11-20, workspace slice Item 1) ─────
// One component for BOTH roles — the student page
// (src/pages/MentorshipDetail.tsx) and the mentor page
// (src/pages/MentorMentorshipDetail.tsx) are thin wrappers passing
// role="student" | "mentor". Same activities on both sides: overview,
// sessions, goals, feedback, Message + Schedule actions, Next Session
// + Current Goal cards. What differs by role:
// - Header person: the student sees the MENTOR (name, title at
//   company); the mentor sees the STUDENT (name, programme · school ·
//   class). Both come from the flat display objects the backend now
//   attaches on findOne (Item 2) — never a bare " at ".
// - Message / Back navigate to the role's own routes.
// - Schedule: a student SENDS a session request (REQUESTED, Item 3);
//   a mentor schedules directly (SCHEDULED) and decides on requests
//   (Accept / Decline) in the sessions tab.
// Sessions render from the real startTime/endTime + status enum. A
// "Join meeting" link renders ONLY when meetingUrl is a non-empty
// http(s) URL the mentor/student pasted; when absent the honest text
// "No meeting link yet" shows (with an "Add link" action for the
// session, via the same edit dialog). Meeting links are NEVER
// generated or placeholder — the backend used to store a fake
// meet.google.com/mock-link-* URL, which is removed backend-side.

// A meeting link is real only when it is a non-empty http(s) URL.
function isMeetingUrl(u?: string | null): boolean {
  return !!u && /^https?:\/\//i.test(u.trim());
}

// Optional meeting-link field: empty = no link; otherwise a valid URL.
function getMeetingLinkError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? null
      : 'Meeting link must start with http:// or https://.';
  } catch {
    return 'That meeting link doesn’t look like a valid URL.';
  }
}

// datetime-local input value (local time) for a stored ISO timestamp.
function toInputValue(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const SESSION_STATUS_LABEL: Record<string, string> = {
  SCHEDULED: 'Scheduled',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  RESCHEDULED: 'Rescheduled',
  NO_SHOW: 'No show',
  // (2026-11-20, workspace slice Item 3) A student-proposed session
  // awaiting the mentor's decision — never a confirmed session.
  REQUESTED: 'Requested',
};

function sessionStatusLabel(status: string): string {
  return SESSION_STATUS_LABEL[status] ?? status;
}

// ─── Goals + Feedback (Programme Slice 2, 2026-11-30) ────────────────
// The workspace's last two placeholder surfaces, finished against the
// backend that has served them all along: goals CRUD under
// /mentorships/:id/goals + /goals/:id, feedback under
// /mentorships/:id/feedback. Rules the UI mirrors from the real
// contracts (never looser):
// - CreateGoalDto requires title, description AND targetDate.
// - Goal updates send only { progress } or { status } — completing a
//   goal is { status: 'COMPLETED' } and the service stamps progress
//   100 + completedAt itself; a progress save never flips the status.
// - CreateFeedbackDto: rating is a required integer 1–5; comments and
//   the role-specific scores are optional (students: usefulness,
//   learningOutcome; mentors: preparedness, progressScore,
//   engagement — each an integer 1–5 when given).
// - One feedback per participant per mentorship: once the caller's
//   own feedback is in the list read, the form is replaced by their
//   submitted feedback — a duplicate can never be sent from here.

const GOAL_STATUS_LABEL: Record<string, string> = {
  NOT_STARTED: 'Not started',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

function goalStatusLabel(status: string): string {
  return GOAL_STATUS_LABEL[status] ?? status;
}

// Who submitted a feedback row: the service maps the populated
// submitter to `submitter` (with `id`); fall back to the raw
// submitterId (string or populated object) so older shapes still work.
function feedbackSubmitterId(f: MentorshipFeedback): string {
  if (f.submitter?.id) return String(f.submitter.id);
  const raw: any = f.submitterId as any;
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') return String(raw.id || raw._id || '');
  return '';
}

function feedbackSubmitterName(f: MentorshipFeedback): string {
  const first = f.submitter?.firstName || '';
  const last = f.submitter?.lastName || '';
  return [first, last].filter(Boolean).join(' ').trim();
}

// Read-only star row for a submitted rating (1–5 filled stars).
function RatingStars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`Rated ${rating} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={n <= rating ? 'h-4 w-4 fill-amber-400 text-amber-400' : 'h-4 w-4 text-neutral-300'}
        />
      ))}
    </span>
  );
}

// The optional 1–5 scores a feedback row actually carries — rendered
// only when present, never padded with invented values.
const FEEDBACK_SCORE_LABELS: Array<{ key: 'usefulness' | 'preparedness' | 'progressScore' | 'engagement'; label: string }> = [
  { key: 'usefulness', label: 'Usefulness' },
  { key: 'preparedness', label: 'Preparedness' },
  { key: 'progressScore', label: 'Progress' },
  { key: 'engagement', label: 'Engagement' },
];

// One submitted feedback row (Slice 2): who wrote it, their real
// rating, their own words, and only the optional scores they
// actually gave — nothing is padded or invented.
function FeedbackCard({ feedback, authorLabel }: { feedback: MentorshipFeedback; authorLabel: string }) {
  const scores = FEEDBACK_SCORE_LABELS.filter(({ key }) => typeof feedback[key] === 'number');
  return (
    <Card>
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold text-sm">{authorLabel}</p>
          <RatingStars rating={feedback.rating} />
        </div>
        {feedback.comments && (
          <p className="text-sm text-lpu-text-secondary">{feedback.comments}</p>
        )}
        {scores.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {scores.map(({ key, label }) => (
              <Badge key={key} variant="secondary" className="bg-blue-50 text-neutral-900">
                {label}: {feedback[key]}/5
              </Badge>
            ))}
          </div>
        )}
        {feedback.learningOutcome && (
          <p className="text-sm text-lpu-text-secondary">
            <span className="font-medium text-neutral-900">Learning outcome:</span> {feedback.learningOutcome}
          </p>
        )}
        {feedback.createdAt && (
          <p className="text-xs text-lpu-text-muted">
            {new Date(feedback.createdAt).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

// One goal row in the Goals tab (Slice 2): real status, target date,
// and the three writes the backend supports — a progress save
// ({ progress } only), mark complete ({ status: 'COMPLETED' }), and
// delete (the parent confirms first, themed). The slider edits a
// local draft; nothing is written until "Save progress" is pressed,
// and the parent re-reads the list from the server after every write.
function GoalCard({
  goal,
  busy,
  onSaveProgress,
  onComplete,
  onDelete,
}: {
  goal: Goal;
  busy: boolean;
  onSaveProgress: (goal: Goal, progress: number) => void;
  onComplete: (goal: Goal) => void;
  onDelete: (goal: Goal) => void;
}) {
  const [draft, setDraft] = useState(goal.progress);
  useEffect(() => {
    setDraft(goal.progress);
  }, [goal.progress]);
  const completed = goal.status === 'COMPLETED';
  const dirty = draft !== goal.progress;
  return (
    <Card>
      <CardContent className="p-4 space-y-4">
        <div className="flex justify-between items-start gap-3">
          <div className="min-w-0">
            <p className="font-semibold">{goal.title}</p>
            <p className="text-sm text-lpu-text-secondary mt-1">{goal.description}</p>
            <p className="text-xs text-lpu-text-muted mt-2">
              Target date: {new Date(goal.targetDate).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}
            </p>
          </div>
          {completed ? (
            <Badge variant="success" className="bg-emerald-50 text-emerald-700 shrink-0"><CheckCircle2 className="w-3 h-3 mr-1" /> Done</Badge>
          ) : (
            <Badge variant="secondary" className="bg-blue-50 text-neutral-900 shrink-0">{goalStatusLabel(goal.status)}</Badge>
          )}
        </div>
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs text-lpu-text-muted">
            <span>Progress</span>
            <span>{draft}%</span>
          </div>
          <Progress value={draft} className="h-2" />
          {!completed && (
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={draft}
              disabled={busy}
              onChange={(e) => setDraft(Number(e.target.value))}
              aria-label={`Progress for ${goal.title}`}
              className="w-full accent-neutral-900"
            />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!completed && dirty && (
            <Button size="sm" onClick={() => onSaveProgress(goal, draft)} disabled={busy}>
              {busy ? 'Saving…' : 'Save progress'}
            </Button>
          )}
          {!completed && (
            <Button size="sm" variant="outline" onClick={() => onComplete(goal)} disabled={busy}>
              Mark complete
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => onDelete(goal)}
            disabled={busy}
            className="text-red-600 hover:text-red-700"
          >
            <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Session AI (Programme Slice 7, 2026-11-30) ─────────────────────
// Brief / wrap-up / scorecard tools for ONE session, inside the
// workspace Sessions tab. Everything renders from server reads
// (GET /sessions/:id/brief | /wrapup | /scorecard) and re-reads
// after every write — there is no local-only state. The honest
// states are part of the design: no brief generated yet, the
// wrap-up locked until the session has actually ended, an
// engine-down answer shown as information (amber, not a crash),
// the scorecard form only for the mentor, and confirm-as-goals
// only for the student (the goals are the student's).

const SCORECARD_FIELDS = [
  { key: 'communication', label: 'Communication' },
  { key: 'problemSolving', label: 'Problem-solving' },
  { key: 'technicalDepth', label: 'Technical depth' },
  { key: 'confidence', label: 'Confidence' },
] as const;

type ScorecardKey = (typeof SCORECARD_FIELDS)[number]['key'];

const PANEL_INPUT_CLS =
  'mt-1.5 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20';

function SessionAiPanel({ session, isMentor }: { session: Session; isMentor: boolean }) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [brief, setBrief] = useState<SessionBrief | null>(null);
  const [wrapUp, setWrapUp] = useState<SessionWrapUp | null>(null);
  const [scorecard, setScorecard] = useState<SessionScorecard | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [covered, setCovered] = useState('');
  const [actionItems, setActionItems] = useState('');
  const [confirmDate, setConfirmDate] = useState('');
  const [scores, setScores] = useState<Record<ScorecardKey, number>>({
    communication: 0,
    problemSolving: 0,
    technicalDepth: 0,
    confidence: 0,
  });
  const [scoreComment, setScoreComment] = useState('');

  const ended = new Date(session.endTime).getTime() <= Date.now();
  const cancelled = session.status === 'CANCELLED';

  async function loadAll() {
    const [b, w, sc] = await Promise.all([
      sessionAiService.getBrief(session.id).catch(() => null),
      sessionAiService.getWrapUp(session.id).catch(() => null),
      sessionAiService.getScorecard(session.id).catch(() => null),
    ]);
    setBrief(b);
    setWrapUp(w);
    if (w) {
      setCovered(w.coveredText || '');
      setActionItems(w.actionItemsText || '');
    }
    setScorecard(sc);
    if (sc) {
      setScores({
        communication: sc.communication,
        problemSolving: sc.problemSolving,
        technicalDepth: sc.technicalDepth,
        confidence: sc.confidence,
      });
      setScoreComment(sc.comment || '');
    }
    setLoaded(true);
  }

  useEffect(() => {
    if (open && !loaded) {
      loadAll().catch(() => setLoaded(true));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loaded]);

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setInfo(null);
    try {
      await fn();
    } catch (err: any) {
      setInfo(err?.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  const handleGenerateBrief = () =>
    run('brief', async () => {
      const b = await sessionAiService.generateBrief(session.id);
      setBrief(b);
    });

  const handleSaveWrapUp = () =>
    run('wrapup-save', async () => {
      if (!covered.trim() || !actionItems.trim()) {
        setInfo('Write both what was covered and the action items first.');
        return;
      }
      const w = await sessionAiService.saveWrapUp(session.id, {
        covered: covered.trim(),
        actionItems: actionItems.trim(),
      });
      setWrapUp(w);
    });

  const handleOrganise = () =>
    run('wrapup-organise', async () => {
      const w = await sessionAiService.organiseWrapUp(session.id);
      setWrapUp(w);
    });

  const handleConfirm = () =>
    run('wrapup-confirm', async () => {
      if (!confirmDate) {
        setInfo('Choose a target date for the goals first.');
        return;
      }
      const w = await sessionAiService.confirmWrapUp(session.id, { targetDate: confirmDate });
      setWrapUp(w);
    });

  const handleSaveScorecard = () =>
    run('scorecard-save', async () => {
      if (SCORECARD_FIELDS.some((f) => !scores[f.key])) {
        setInfo('Score all four categories (1 to 5) first.');
        return;
      }
      const sc = await sessionAiService.saveScorecard(session.id, {
        ...scores,
        comment: scoreComment.trim() || undefined,
      });
      setScorecard(sc);
    });

  const myBriefText = brief ? (isMentor ? brief.mentorBrief : brief.studentBrief) : '';

  return (
    <div className="border-t border-neutral-100 px-4 py-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-900 underline underline-offset-2"
        aria-expanded={open}
      >
        <Sparkles className="h-3.5 w-3.5" />
        {open ? 'Hide session tools' : 'Session tools — brief, wrap-up, scorecard'}
      </button>

      {open && !loaded && <p className="mt-3 text-sm text-lpu-text-muted">Loading…</p>}

      {open && loaded && (
        <div className="mt-3 space-y-5">
          {info && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800" role="status">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{info}</span>
            </div>
          )}

          {/* ── Brief ── */}
          <div>
            <p className="flex items-center gap-1.5 text-sm font-semibold text-neutral-900">
              <Sparkles className="h-4 w-4" /> Session brief
            </p>
            {cancelled ? (
              <p className="mt-1.5 text-sm text-lpu-text-muted">This session was cancelled, so it has no brief.</p>
            ) : brief ? (
              <div className="mt-2 space-y-2">
                <p className="whitespace-pre-wrap rounded-xl bg-neutral-50 border border-neutral-100 px-4 py-3 text-sm text-neutral-800">{myBriefText}</p>
                <p className="text-xs text-lpu-text-muted">
                  Prepared by Mentorly AI on{' '}
                  {new Date(brief.generatedAt).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}{' '}
                  from this mentorship&apos;s real goals, sessions, and profiles.
                </p>
                <Button size="sm" variant="outline" onClick={handleGenerateBrief} disabled={busy === 'brief'}>
                  {busy === 'brief' ? 'Preparing…' : 'Regenerate brief'}
                </Button>
              </div>
            ) : (
              <div className="mt-1.5 space-y-2">
                <p className="text-sm text-lpu-text-muted">
                  No brief yet. Mentorly AI can prepare one from this mentorship&apos;s real goals, past sessions, and{' '}
                  {isMentor ? 'your student’s target role, skills, and latest feedback' : 'your mentor’s expertise'}.
                </p>
                <Button size="sm" onClick={handleGenerateBrief} disabled={busy === 'brief'}>
                  {busy === 'brief' ? 'Preparing…' : 'Generate brief'}
                </Button>
              </div>
            )}
          </div>

          {/* ── Wrap-up ── */}
          <div>
            <p className="flex items-center gap-1.5 text-sm font-semibold text-neutral-900">
              <ListChecks className="h-4 w-4" /> Post-session wrap-up
            </p>
            {cancelled ? (
              <p className="mt-1.5 text-sm text-lpu-text-muted">This session was cancelled, so it has no wrap-up.</p>
            ) : !ended && !wrapUp ? (
              <p className="mt-1.5 text-sm text-lpu-text-muted">
                The wrap-up opens once this session has ended — that&apos;s where you&apos;ll write what was covered and the action items.
              </p>
            ) : (
              <div className="mt-2 space-y-3">
                <div>
                  <label className="block text-sm font-medium text-neutral-900" htmlFor={`wrapup-covered-${session.id}`}>
                    What was covered
                  </label>
                  <textarea
                    id={`wrapup-covered-${session.id}`}
                    value={covered}
                    onChange={(e) => setCovered(e.target.value)}
                    rows={3}
                    maxLength={3000}
                    placeholder="What did you work through in this session?"
                    className={`${PANEL_INPUT_CLS} py-2`}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-neutral-900" htmlFor={`wrapup-items-${session.id}`}>
                    Action items
                  </label>
                  <textarea
                    id={`wrapup-items-${session.id}`}
                    value={actionItems}
                    onChange={(e) => setActionItems(e.target.value)}
                    rows={3}
                    maxLength={3000}
                    placeholder="One action item per line — what happens next, and who owns it?"
                    className={`${PANEL_INPUT_CLS} py-2`}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" onClick={handleSaveWrapUp} disabled={busy === 'wrapup-save'}>
                    {busy === 'wrapup-save' ? 'Saving…' : wrapUp ? 'Save wrap-up changes' : 'Save wrap-up'}
                  </Button>
                  {wrapUp && !wrapUp.confirmedAt && (
                    <Button size="sm" variant="outline" onClick={handleOrganise} disabled={busy === 'wrapup-organise'}>
                      {busy === 'wrapup-organise'
                        ? 'Organising…'
                        : wrapUp.summary
                          ? 'Re-organise with Mentorly AI'
                          : 'Organise with Mentorly AI'}
                    </Button>
                  )}
                </div>

                {wrapUp?.summary && (
                  <div className="space-y-2 rounded-xl bg-neutral-50 border border-neutral-100 px-4 py-3">
                    <p className="text-sm font-medium text-neutral-900">Summary</p>
                    <p className="whitespace-pre-wrap text-sm text-neutral-800">{wrapUp.summary}</p>
                    {wrapUp.proposedItems.length > 0 && (
                      <>
                        <p className="text-sm font-medium text-neutral-900">Proposed action items</p>
                        <ul className="list-disc space-y-1 pl-5 text-sm text-neutral-800">
                          {wrapUp.proposedItems.map((item, i) => (
                            <li key={i}>
                              <span className="font-medium">{item.title}</span> — {item.description}
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                    {wrapUp.confirmedAt ? (
                      <p className="flex items-center gap-1.5 text-sm text-emerald-700">
                        <CheckCircle2 className="h-4 w-4" />
                        Confirmed as goals on{' '}
                        {new Date(wrapUp.confirmedAt).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}{' '}
                        — {wrapUp.confirmedGoalIds.length} {wrapUp.confirmedGoalIds.length === 1 ? 'goal' : 'goals'} created in this
                        mentorship.
                      </p>
                    ) : !isMentor ? (
                      <div className="flex flex-wrap items-end gap-2 pt-1">
                        <div>
                          <label className="block text-sm font-medium text-neutral-900" htmlFor={`wrapup-date-${session.id}`}>
                            Target date for these goals
                          </label>
                          <input
                            id={`wrapup-date-${session.id}`}
                            type="date"
                            value={confirmDate}
                            onChange={(e) => setConfirmDate(e.target.value)}
                            className={`${PANEL_INPUT_CLS} h-10`}
                          />
                        </div>
                        <Button size="sm" onClick={handleConfirm} disabled={busy === 'wrapup-confirm'}>
                          {busy === 'wrapup-confirm' ? 'Creating goals…' : 'Confirm as goals'}
                        </Button>
                      </div>
                    ) : (
                      <p className="text-sm text-lpu-text-muted">
                        These become goals only when your student reviews and confirms them — the goals are theirs.
                      </p>
                    )}
                  </div>
                )}
                {wrapUp && !wrapUp.summary && (
                  <p className="text-sm text-lpu-text-muted">
                    No summary yet — “Organise with Mentorly AI” turns the wrap-up above into a summary and proposed action items.
                    Nothing becomes a goal until {isMentor ? 'your student confirms it' : 'you confirm it'}.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* ── Scorecard ── */}
          <div>
            <p className="flex items-center gap-1.5 text-sm font-semibold text-neutral-900">
              <Award className="h-4 w-4" /> Mock-interview scorecard
            </p>
            {cancelled ? (
              <p className="mt-1.5 text-sm text-lpu-text-muted">This session was cancelled, so it has no scorecard.</p>
            ) : isMentor ? (
              <div className="mt-2 space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  {SCORECARD_FIELDS.map((f) => (
                    <div key={f.key}>
                      <label className="block text-sm font-medium text-neutral-900" htmlFor={`score-${session.id}-${f.key}`}>
                        {f.label}
                      </label>
                      <select
                        id={`score-${session.id}-${f.key}`}
                        value={scores[f.key] || ''}
                        onChange={(e) =>
                          setScores((prev) => ({ ...prev, [f.key]: Number(e.target.value) || 0 }))
                        }
                        className={`${PANEL_INPUT_CLS} h-10`}
                      >
                        <option value="">Not scored</option>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n} / 5
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
                <div>
                  <label className="block text-sm font-medium text-neutral-900" htmlFor={`score-comment-${session.id}`}>
                    Comment <span className="font-normal text-neutral-400">(optional)</span>
                  </label>
                  <textarea
                    id={`score-comment-${session.id}`}
                    value={scoreComment}
                    onChange={(e) => setScoreComment(e.target.value)}
                    rows={2}
                    maxLength={1000}
                    placeholder="What stood out? What should they practise next?"
                    className={`${PANEL_INPUT_CLS} py-2`}
                  />
                </div>
                <Button size="sm" onClick={handleSaveScorecard} disabled={busy === 'scorecard-save'}>
                  {busy === 'scorecard-save' ? 'Saving…' : scorecard ? 'Update scorecard' : 'Save scorecard'}
                </Button>
                <p className="text-xs text-lpu-text-muted">
                  Scoring this session marks it as a mock interview. Your student can read the scorecard here.
                </p>
              </div>
            ) : scorecard ? (
              <div className="mt-2 space-y-1.5">
                <div className="flex flex-wrap gap-2">
                  {SCORECARD_FIELDS.map((f) => (
                    <Badge key={f.key} variant="secondary">
                      {f.label}: {scorecard[f.key]} / 5
                    </Badge>
                  ))}
                </div>
                {scorecard.comment && <p className="text-sm text-neutral-800">“{scorecard.comment}”</p>}
              </div>
            ) : (
              <p className="mt-1.5 text-sm text-lpu-text-muted">
                No scorecard for this session yet. If this was a mock interview, your mentor can score it here.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function MentorshipWorkspace({ role }: { role: 'student' | 'mentor' }) {
  const params = useParams();
  const router = useRouter();
  const id = typeof params.mentorshipId === 'string' ? params.mentorshipId : '';

  // Role wiring (Item 1): the mentor side shows the student, routes to
  // the mentor paths, and decides on session requests; the student side
  // shows the mentor and can only SEND a session request (Item 3).
  const isMentor = role === 'mentor';
  const messagesBase = isMentor ? '/app/mentor/messages' : '/app/student/messages';
  const listBase = isMentor ? '/app/mentor/mentees' : '/app/student/mentorships';

  const [mentorship, setMentorship] = useState<Mentorship | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // "Message" in flight (Item 4).
  const [messageLoading, setMessageLoading] = useState(false);
  // Create/edit session dialog (Item 6): null = closed.
  const [sessionDialog, setSessionDialog] = useState<
    { mode: 'create' } | { mode: 'edit'; session: Session } | null
  >(null);
  const [formTitle, setFormTitle] = useState('');
  const [formStart, setFormStart] = useState('');
  const [formEnd, setFormEnd] = useState('');
  const [formTimezone, setFormTimezone] = useState('Asia/Kolkata');
  const [formNotes, setFormNotes] = useState('');
  const [formMeetingUrl, setFormMeetingUrl] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formSaving, setFormSaving] = useState(false);
  // Mentor decision on a session request (Item 3): which row is acting,
  // and the last decision error (rendered above the sessions list).
  const [sessionActionId, setSessionActionId] = useState<string | null>(null);
  const [sessionActionError, setSessionActionError] = useState<string | null>(null);
  // Themed confirm dialogs (Slice 2 — goal delete). Rendered once via
  // {dialogs} in the main return.
  const { showConfirm, dialogs } = useThemedDialogs();
  // Goals (Slice 2): create-dialog fields + per-goal busy + tab error.
  const [goalDialogOpen, setGoalDialogOpen] = useState(false);
  const [goalTitle, setGoalTitle] = useState('');
  const [goalDescription, setGoalDescription] = useState('');
  const [goalTargetDate, setGoalTargetDate] = useState('');
  const [goalFormError, setGoalFormError] = useState<string | null>(null);
  const [goalSaving, setGoalSaving] = useState(false);
  const [goalActionId, setGoalActionId] = useState<string | null>(null);
  const [goalError, setGoalError] = useState<string | null>(null);
  // Feedback (Slice 2): the mentorship's feedback list, the caller's
  // own backend user id (from /me — splits given vs received), and
  // the form. Rating 0 = not chosen yet.
  const [feedbackList, setFeedbackList] = useState<MentorshipFeedback[]>([]);
  const [myUserId, setMyUserId] = useState<string>('');
  const [fbLoadError, setFbLoadError] = useState<string | null>(null);
  const [fbRating, setFbRating] = useState(0);
  const [fbComments, setFbComments] = useState('');
  const [fbUsefulness, setFbUsefulness] = useState('');
  const [fbLearningOutcome, setFbLearningOutcome] = useState('');
  const [fbPreparedness, setFbPreparedness] = useState('');
  const [fbProgressScore, setFbProgressScore] = useState('');
  const [fbEngagement, setFbEngagement] = useState('');
  const [fbError, setFbError] = useState<string | null>(null);
  const [fbSaving, setFbSaving] = useState(false);
  // Session AI (Slice 7): a mentor's read-only view of their
  // mentee's skill roadmap (GET /mentorships/:id/roadmap). Loaded
  // alongside the workspace for mentors only; a failed read leaves
  // the card saying so rather than sinking the workspace.
  const [mentorRoadmap, setMentorRoadmap] = useState<SkillRoadmap | null>(null);
  const [mentorRoadmapState, setMentorRoadmapState] = useState<'loading' | 'ready' | 'error'>('loading');

  async function loadSessions() {
    const sess = await mentorshipService.getSessions(id);
    setSessions(sess || []);
  }

  // Slice 2: goals and feedback are re-read from the server after
  // every write — the lists on screen are always the backend's
  // record, never a locally edited copy.
  async function loadGoals() {
    const g = await mentorshipService.getGoals(id);
    setGoals(g || []);
  }

  async function loadFeedback() {
    const list = await mentorshipService.getFeedback(id);
    setFeedbackList(list || []);
  }

  useEffect(() => {
    async function loadData() {
      if (!id) return;
      try {
        // Item 6: fetch this mentorship directly. The old code fetched ALL
        // mentorships and fell back to allMentorships[0] — the wrong
        // mentorship whenever the id was not found.
        const [found, sess, g] = await Promise.all([
          mentorshipService.getMentorshipById(id),
          mentorshipService.getSessions(id),
          mentorshipService.getGoals(id),
        ]);
        setMentorship(found);
        setSessions(sess || []);
        setGoals(g || []);
        // Slice 2: feedback + the caller's own backend id (for the
        // given/received split). A feedback read failure must not
        // sink the whole workspace — it surfaces inside its own tab.
        try {
          const [list, me] = await Promise.all([
            mentorshipService.getFeedback(id),
            userService.getMe(),
          ]);
          setFeedbackList(list || []);
          if (me?.id) setMyUserId(String(me.id));
        } catch (err: any) {
          setFbLoadError(err?.message || 'Could not load feedback for this mentorship.');
        }
        // Slice 7: the mentee's roadmap, for the mentor's
        // read-only overview card. Its own try/catch — a roadmap
        // read failure never sinks the workspace.
        if (isMentor) {
          try {
            const rm = await roadmapsService.getMentorshipRoadmap(id);
            setMentorRoadmap(rm);
            setMentorRoadmapState('ready');
          } catch {
            setMentorRoadmapState('error');
          }
        }
        if (!found) setLoadError('This mentorship couldn’t be found.');
      } catch (err: any) {
        setLoadError(err?.message || 'Could not load this mentorship.');
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, [id]);

  // Open the conversation for this mentorship (the 2026-11-20 mentor
  // bundle wired the dead "Message" button). Role-aware: the mentor
  // side opens the mentor messages path.
  const handleMessage = async () => {
    setMessageLoading(true);
    try {
      const convo = await messagingService.getConversationByMentorship(id);
      router.push(convo ? `${messagesBase}?conversation=${convo.id}` : messagesBase);
    } catch {
      router.push(messagesBase);
    } finally {
      setMessageLoading(false);
    }
  };

  // Item 3 — mentor decision on a student's schedule request. Approve
  // confirms the session (SCHEDULED); decline cancels it. The list is
  // re-read from the server after either, never optimistically edited.
  const handleDecideSession = async (sessionId: string, decision: 'approve' | 'decline') => {
    setSessionActionId(sessionId);
    setSessionActionError(null);
    try {
      if (decision === 'approve') await mentorshipService.approveSession(sessionId);
      else await mentorshipService.declineSession(sessionId);
      await loadSessions();
    } catch (err: any) {
      setSessionActionError(err?.message || 'Could not save that decision. Please try again.');
    } finally {
      setSessionActionId(null);
    }
  };

  // ── Goals (Slice 2) ──────────────────────────────────────────────
  const openCreateGoal = () => {
    setGoalTitle('');
    setGoalDescription('');
    setGoalTargetDate('');
    setGoalFormError(null);
    setGoalDialogOpen(true);
  };

  // CreateGoalDto: title, description and targetDate are ALL
  // required — the same three checks here, with honest messages,
  // before anything is sent.
  const handleCreateGoal = async () => {
    const title = goalTitle.trim();
    const description = goalDescription.trim();
    if (!title) {
      setGoalFormError('Give the goal a title.');
      return;
    }
    if (!description) {
      setGoalFormError('Describe the goal — a sentence or two on what done looks like.');
      return;
    }
    if (!goalTargetDate) {
      setGoalFormError('Choose a target date for the goal.');
      return;
    }
    setGoalSaving(true);
    setGoalFormError(null);
    setGoalError(null);
    try {
      await mentorshipService.createGoal(id, { title, description, targetDate: goalTargetDate });
      await loadGoals();
      setGoalDialogOpen(false);
    } catch (err: any) {
      setGoalFormError(err?.message || 'Could not save the goal. Please try again.');
    } finally {
      setGoalSaving(false);
    }
  };

  // Progress save: { progress } ONLY — a percentage never flips the
  // goal's status (mirrors the chat action layer exactly).
  const handleSaveGoalProgress = async (goal: Goal, progress: number) => {
    setGoalActionId(goal.id);
    setGoalError(null);
    try {
      await mentorshipService.updateGoal(goal.id, { progress });
      await loadGoals();
    } catch (err: any) {
      setGoalError(err?.message || 'Could not save that progress. Please try again.');
    } finally {
      setGoalActionId(null);
    }
  };

  const handleCompleteGoal = async (goal: Goal) => {
    setGoalActionId(goal.id);
    setGoalError(null);
    try {
      await mentorshipService.updateGoal(goal.id, { status: 'COMPLETED' });
      await loadGoals();
    } catch (err: any) {
      setGoalError(err?.message || 'Could not mark that goal complete. Please try again.');
    } finally {
      setGoalActionId(null);
    }
  };

  // Delete asks first (themed confirm naming the exact goal) — the
  // DELETE only runs on an explicit yes.
  const handleDeleteGoal = async (goal: Goal) => {
    const confirmed = await showConfirm({
      title: 'Delete this goal?',
      message: `“${goal.title}” will be permanently deleted from this mentorship. This cannot be undone.`,
      confirmLabel: 'Delete goal',
    });
    if (!confirmed) return;
    setGoalActionId(goal.id);
    setGoalError(null);
    try {
      await mentorshipService.deleteGoal(goal.id);
      await loadGoals();
    } catch (err: any) {
      setGoalError(err?.message || 'Could not delete that goal. Please try again.');
    } finally {
      setGoalActionId(null);
    }
  };

  // ── Feedback (Slice 2) ───────────────────────────────────────────
  // Rating is validated exactly as CreateFeedbackDto validates it —
  // a whole number from 1 to 5 — before anything is sent. Optional
  // fields are sent only when the user actually set them.
  const retryFeedbackLoad = async () => {
    setFbLoadError(null);
    try {
      const [list, me] = await Promise.all([
        mentorshipService.getFeedback(id),
        userService.getMe(),
      ]);
      setFeedbackList(list || []);
      if (me?.id) setMyUserId(String(me.id));
    } catch (err: any) {
      setFbLoadError(err?.message || 'Could not load feedback for this mentorship.');
    }
  };

  const handleSubmitFeedback = async () => {
    if (!Number.isInteger(fbRating) || fbRating < 1 || fbRating > 5) {
      setFbError('Choose a rating from 1 to 5 stars.');
      return;
    }
    const dto: Parameters<typeof mentorshipService.createFeedback>[1] = { rating: fbRating };
    const comments = fbComments.trim();
    if (comments) dto.comments = comments;
    if (isMentor) {
      if (fbPreparedness) dto.preparedness = Number(fbPreparedness);
      if (fbProgressScore) dto.progressScore = Number(fbProgressScore);
      if (fbEngagement) dto.engagement = Number(fbEngagement);
    } else {
      if (fbUsefulness) dto.usefulness = Number(fbUsefulness);
      const outcome = fbLearningOutcome.trim();
      if (outcome) dto.learningOutcome = outcome;
    }
    setFbSaving(true);
    setFbError(null);
    try {
      await mentorshipService.createFeedback(id, dto);
      // Re-read: the form is replaced by the submitted feedback
      // because the server's list now contains it — the duplicate
      // guard in the UI is the list itself, not a local flag.
      await loadFeedback();
    } catch (err: any) {
      setFbError(err?.message || 'Could not save your feedback. Please try again.');
    } finally {
      setFbSaving(false);
    }
  };

  const openCreateSession = () => {
    setFormTitle('');
    setFormStart('');
    setFormEnd('');
    setFormTimezone('Asia/Kolkata');
    setFormNotes('');
    setFormMeetingUrl('');
    setFormError(null);
    setSessionDialog({ mode: 'create' });
  };

  const openEditSession = (session: Session) => {
    setFormTitle(session.title);
    setFormStart(toInputValue(session.startTime));
    setFormEnd(toInputValue(session.endTime));
    setFormTimezone(session.timezone || 'Asia/Kolkata');
    setFormNotes(session.notes || '');
    setFormMeetingUrl(session.meetingUrl || '');
    setFormError(null);
    setSessionDialog({ mode: 'edit', session });
  };

  const handleSaveSession = async () => {
    const title = formTitle.trim();
    if (!title) {
      setFormError('Give the session a title.');
      return;
    }
    if (!formStart || !formEnd) {
      setFormError('Choose a start and end time.');
      return;
    }
    const start = new Date(formStart);
    const end = new Date(formEnd);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      setFormError('End time must be after start time.');
      return;
    }
    const linkError = getMeetingLinkError(formMeetingUrl);
    if (linkError) {
      setFormError(linkError);
      return;
    }
    setFormSaving(true);
    setFormError(null);
    try {
      const meetingUrl = formMeetingUrl.trim();
      if (sessionDialog?.mode === 'edit') {
        const patch: Record<string, unknown> = {
          title,
          startTime: start.toISOString(),
          endTime: end.toISOString(),
          timezone: formTimezone.trim() || 'Asia/Kolkata',
          notes: formNotes.trim(),
        };
        // Meeting link editable here too; only send it when it changed,
        // so an untouched PATCH never wipes a stored link.
        if (meetingUrl !== (sessionDialog.session.meetingUrl || '')) {
          patch.meetingUrl = meetingUrl;
        }
        await mentorshipService.updateSession(sessionDialog.session.id, patch);
      } else {
        await mentorshipService.createSession(id, {
          title,
          startTime: start.toISOString(),
          endTime: end.toISOString(),
          timezone: formTimezone.trim() || 'Asia/Kolkata',
          notes: formNotes.trim(),
          ...(meetingUrl ? { meetingUrl } : {}),
        });
      }
      await loadSessions();
      setSessionDialog(null);
    } catch (err: any) {
      setFormError(err?.message || 'Could not save the session. Please try again.');
    } finally {
      setFormSaving(false);
    }
  };

  // Escape closes the session dialog, except while saving.
  useEffect(() => {
    if (!sessionDialog || formSaving) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSessionDialog(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sessionDialog, formSaving]);

  // Escape closes the goal dialog, except while saving.
  useEffect(() => {
    if (!goalDialogOpen || goalSaving) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGoalDialogOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goalDialogOpen, goalSaving]);

  if (loading) {
    return <div className="animate-pulse space-y-8">
      <div className="h-32 bg-gray-50 rounded-xl" />
      <div className="h-64 bg-gray-50 rounded-xl" />
    </div>;
  }

  if (!mentorship) {
    return (
      <Card className="flex flex-col items-center justify-center py-12 text-center">
        <CardContent className="pt-6">
          <h3 className="text-lg font-medium">Mentorship not found</h3>
          <p className="mt-1 max-w-sm text-sm text-lpu-text-secondary">{loadError || 'This mentorship couldn’t be found.'}</p>
          <div className="mt-6">
            <Button variant="outline" onClick={() => router.push(listBase)}>
              Back to {isMentor ? 'My Mentees' : 'My Mentorships'}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  // Header person (Item 2): the OTHER party of the mentorship. The
  // backend now attaches both flat display objects on findOne; the
  // fallbacks below mean a genuinely missing field can never render a
  // bare " at " or an empty name again — "Mentor" / "Student" /
  // "Not provided" instead. The subtitle joins only non-empty parts,
  // so a missing company never leaves a dangling " at ".
  const mentorName = [mentorship.mentor?.firstName, mentorship.mentor?.lastName].filter(Boolean).join(' ').trim();
  const mentorSubtitle = [mentorship.mentor?.title, mentorship.mentor?.company].filter(Boolean).join(' at ');
  const studentName = [mentorship.student?.firstName, mentorship.student?.lastName].filter(Boolean).join(' ').trim();
  const studentSubtitle = [
    mentorship.student?.programme,
    mentorship.student?.school,
    mentorship.student?.graduationYear ? `Class of ${mentorship.student.graduationYear}` : null,
  ].filter(Boolean).join(' · ');
  const headerName = isMentor ? studentName || 'Student' : mentorName || 'Mentor';
  const headerSubtitle = isMentor ? studentSubtitle || 'Not provided' : mentorSubtitle || 'Not provided';
  const headerImageUrl = isMentor ? mentorship.student?.imageUrl : mentorship.mentor?.imageUrl;
  const headerInitial = headerName.charAt(0).toUpperCase();

  const nextSession =
    sessions
      .filter((s) => s.status === 'SCHEDULED' && new Date(s.startTime) > new Date())
      .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())[0] ?? null;

  // Feedback split (Slice 2): mine vs received, by matching each
  // row's submitter id against my own backend id from /me. When my
  // id is unknown (the /me read failed), nothing is labelled given
  // or received — the tab shows one combined list and still offers
  // the form; the backend's duplicate refusal stays the last word.
  const myFeedback = myUserId
    ? feedbackList.find((f) => feedbackSubmitterId(f) === myUserId) ?? null
    : null;
  const receivedFeedback = myUserId
    ? feedbackList.filter((f) => feedbackSubmitterId(f) !== myUserId)
    : [];

  return (
    <div className="space-y-6">
      {dialogs}
      {/* Header Profile Card — the other party of this mentorship (Item 2) */}
      <div className="bg-white border border-lpu-border rounded-xl p-6 flex flex-col md:flex-row items-center md:items-start gap-6 shadow-sm">
        {headerImageUrl ? (
          <img
            src={headerImageUrl}
            alt={headerName}
            className="w-24 h-24 rounded-full object-cover border-4 border-blue-50"
          />
        ) : (
          <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-full border-4 border-blue-50 bg-blue-50 text-3xl font-bold text-blue-600" aria-hidden="true">
            {headerInitial}
          </div>
        )}
        <div className="flex-1 text-center md:text-left space-y-2">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-lpu-text-primary">
                {headerName}
              </h1>
              <p className="text-lpu-text-secondary">{headerSubtitle}</p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" className="gap-2" onClick={handleMessage} disabled={messageLoading}>
                <MessageSquare className="w-4 h-4" /> {messageLoading ? 'Opening…' : 'Message'}
              </Button>
              <Button size="sm" className="gap-2" onClick={openCreateSession}>
                <Calendar className="w-4 h-4" /> {isMentor ? 'Schedule' : 'Request session'}
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-center md:justify-start gap-4 text-sm text-lpu-text-muted">
            <span className="flex items-center gap-1.5">
              <Badge variant="success" className="bg-emerald-50 text-emerald-700">Active</Badge>
            </span>
            <span>Started {new Date(mentorship.startDate).toLocaleDateString()}</span>
          </div>
        </div>
      </div>

      <Tabs defaultValue="overview" className="w-full">
        <TabsList className="grid w-full grid-cols-4 lg:w-[400px]">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="sessions">Sessions</TabsTrigger>
          <TabsTrigger value="goals">Goals</TabsTrigger>
          <TabsTrigger value="feedback">Feedback</TabsTrigger>
        </TabsList>
        
        <TabsContent value="overview" className="space-y-6 mt-6">
          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Video className="w-5 h-5 text-neutral-900" /> Next Session
                </CardTitle>
              </CardHeader>
              <CardContent>
                {nextSession ? (
                  <div className="space-y-4">
                    <div className="p-4 rounded-lg bg-gray-50 border border-gray-100 flex justify-between items-center gap-3">
                      <div>
                        <p className="font-semibold text-sm">{nextSession.title}</p>
                        <p className="text-xs text-lpu-text-secondary mt-1">
                          {new Date(nextSession.startTime).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}
                          {' · '}
                          {new Date(nextSession.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          {' – '}
                          {new Date(nextSession.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                      {isMeetingUrl(nextSession.meetingUrl) ? (
                        <a
                          href={nextSession.meetingUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-9 shrink-0 items-center rounded-md bg-neutral-900 px-3 text-sm font-medium text-white hover:bg-neutral-800"
                        >
                          Join meeting
                        </a>
                      ) : (
                        <span className="shrink-0 text-xs text-lpu-text-muted">No meeting link yet</span>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-lpu-text-muted">No upcoming sessions.</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Target className="w-5 h-5 text-neutral-900" /> Current Goal
                </CardTitle>
              </CardHeader>
              <CardContent>
                 {goals.filter(g => g.status === 'IN_PROGRESS').length > 0 ? (
                  <div className="space-y-4">
                    {goals.filter(g => g.status === 'IN_PROGRESS').slice(0,1).map(goal => (
                      <div key={goal.id} className="space-y-2">
                        <div className="flex justify-between">
                          <p className="font-medium text-sm">{goal.title}</p>
                          <span className="text-xs font-semibold text-neutral-900">{goal.progress}%</span>
                        </div>
                        <Progress value={goal.progress} className="h-2" />
                        <p className="text-xs text-lpu-text-secondary mt-2">{goal.description}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-lpu-text-muted">No goals in progress.</p>
                )}
              </CardContent>
            </Card>
          </div>

          {isMentor && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Target className="w-5 h-5 text-neutral-900" /> Student’s skill roadmap
                </CardTitle>
                <CardDescription>
                  Read-only — your mentee’s roadmap, generated by Mentorly AI from their real skills and target role.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {mentorRoadmapState === 'loading' ? (
                  <p className="text-sm text-lpu-text-muted">Loading…</p>
                ) : mentorRoadmapState === 'error' ? (
                  <p className="text-sm text-lpu-text-muted">Couldn’t load the roadmap right now.</p>
                ) : mentorRoadmap ? (
                  <div className="space-y-2">
                    <p className="text-xs text-lpu-text-muted">
                      Generated{' '}
                      {new Date(mentorRoadmap.generatedAt).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}
                      {' · '}
                      {mentorRoadmap.items.filter((i) => i.done).length} of {mentorRoadmap.items.length} done
                    </p>
                    <ul className="space-y-1.5">
                      {[...mentorRoadmap.items]
                        .sort((a, b) => a.order - b.order)
                        .map((item) => (
                          <li key={item.itemId} className="flex items-start gap-2 text-sm">
                            {item.done ? (
                              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                            ) : (
                              <span className="mt-0.5 h-4 w-4 shrink-0 rounded-full border border-neutral-300" />
                            )}
                            <span>
                              <span className="font-medium text-neutral-900">{item.title}</span>
                              <span className="text-lpu-text-secondary"> — {item.why}</span>
                            </span>
                          </li>
                        ))}
                    </ul>
                  </div>
                ) : (
                  <p className="text-sm text-lpu-text-muted">Your mentee hasn’t generated a skill roadmap yet.</p>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="sessions" className="mt-6 space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="font-semibold text-lg">Session History</h3>
            <Button size="sm" onClick={openCreateSession}>{isMentor ? 'Schedule New' : 'Request session'}</Button>
          </div>
          {sessionActionError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{sessionActionError}</span>
            </div>
          )}
          <div className="grid gap-4">
            {sessions.length === 0 && (
              <p className="text-sm text-lpu-text-muted">No sessions yet.</p>
            )}
            {sessions.map(session => (
              <Card key={session.id}>
                <CardContent className="p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="h-12 w-12 rounded bg-blue-50 text-neutral-900 flex flex-col items-center justify-center shrink-0">
                      <span className="text-xs uppercase font-semibold">
                        {new Date(session.startTime).toLocaleDateString('en-US', { month: 'short' })}
                      </span>
                      <span className="font-bold leading-none">
                        {new Date(session.startTime).getDate()}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <p className="font-semibold">{session.title}</p>
                      <p className="text-sm text-lpu-text-secondary">
                        {new Date(session.startTime).toLocaleDateString([], { day: 'numeric', month: 'short' })}
                        {' · '}
                        {new Date(session.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        {' – '}
                        {new Date(session.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </p>
                      {session.status === 'SCHEDULED' && (
                        <p className="mt-1 text-xs">
                          {isMeetingUrl(session.meetingUrl) ? (
                            <a href={session.meetingUrl} target="_blank" rel="noreferrer" className="font-medium text-neutral-900 underline underline-offset-2">
                              Join meeting
                            </a>
                          ) : (
                            <span className="text-lpu-text-muted">
                              No meeting link yet{' '}
                              <button type="button" onClick={() => openEditSession(session)} className="font-medium text-neutral-900 underline underline-offset-2">
                                Add link
                              </button>
                            </span>
                          )}
                        </p>
                      )}
                      {session.status === 'REQUESTED' && (
                        <p className="mt-1 text-xs text-amber-700">
                          {isMentor
                            ? 'Session request — awaiting your decision.'
                            : 'Awaiting mentor approval — this is not a confirmed session yet.'}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge variant={session.status === 'COMPLETED' ? 'success' : 'secondary'} className={session.status === 'COMPLETED' ? 'bg-emerald-50 text-emerald-700' : ''}>
                      {sessionStatusLabel(session.status)}
                    </Badge>
                    {session.status === 'REQUESTED' && isMentor && (
                      <>
                        <Button size="sm" onClick={() => handleDecideSession(session.id, 'approve')} disabled={sessionActionId === session.id}>
                          {sessionActionId === session.id ? 'Saving…' : 'Accept'}
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => handleDecideSession(session.id, 'decline')} disabled={sessionActionId === session.id}>
                          Decline
                        </Button>
                      </>
                    )}
                    {session.status !== 'COMPLETED' && session.status !== 'CANCELLED' && (
                      <Button size="sm" variant="outline" onClick={() => openEditSession(session)}>Reschedule</Button>
                    )}
                  </div>
                </CardContent>
                <SessionAiPanel session={session} isMentor={isMentor} />
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="goals" className="mt-6 space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="font-semibold text-lg">Action Plan</h3>
            <Button size="sm" onClick={openCreateGoal}>Add Goal</Button>
          </div>
          {goalError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{goalError}</span>
            </div>
          )}
          <div className="grid gap-4">
            {goals.length === 0 && (
              <p className="text-sm text-lpu-text-muted">No goals yet — add the first one.</p>
            )}
            {goals.map((goal) => (
              <GoalCard
                key={goal.id}
                goal={goal}
                busy={goalActionId === goal.id}
                onSaveProgress={handleSaveGoalProgress}
                onComplete={handleCompleteGoal}
                onDelete={handleDeleteGoal}
              />
            ))}
          </div>
        </TabsContent>

        <TabsContent value="feedback" className="mt-6 space-y-6">
          <div className="flex justify-between items-center">
            <h3 className="font-semibold text-lg">Mentorship Feedback</h3>
          </div>

          {fbLoadError ? (
            <Card className="flex flex-col items-center justify-center py-12 text-center">
              <CardContent className="pt-6">
                <p className="text-sm text-red-600">{fbLoadError}</p>
                <div className="mt-4">
                  <Button variant="outline" size="sm" onClick={retryFeedbackLoad}>Retry</Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            <>
              {myUserId ? (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-neutral-900">Feedback you received</h4>
                  {receivedFeedback.length === 0 ? (
                    <p className="text-sm text-lpu-text-muted">No feedback received yet.</p>
                  ) : (
                    receivedFeedback.map((f) => (
                      <FeedbackCard
                        key={f.id}
                        feedback={f}
                        authorLabel={feedbackSubmitterName(f) || headerName}
                      />
                    ))
                  )}
                </div>
              ) : (
                feedbackList.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="text-sm font-semibold text-neutral-900">Feedback on this mentorship</h4>
                    {feedbackList.map((f) => (
                      <FeedbackCard
                        key={f.id}
                        feedback={f}
                        authorLabel={feedbackSubmitterName(f) || 'Mentorship participant'}
                      />
                    ))}
                  </div>
                )
              )}

              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-neutral-900">Your feedback</h4>
                {myFeedback ? (
                  <FeedbackCard feedback={myFeedback} authorLabel="You" />
                ) : (
                  <Card>
                    <CardContent className="p-4 space-y-4">
                      <p className="text-sm text-lpu-text-secondary">
                        Share feedback on this mentorship with {headerName}. You can submit feedback once.
                      </p>
                      {fbError && (
                        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
                          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                          <span>{fbError}</span>
                        </div>
                      )}
                      <div>
                        <span className="block text-sm font-medium text-neutral-900" id="feedback-rating-label">Your rating</span>
                        <div className="mt-1.5 flex items-center gap-1" role="radiogroup" aria-labelledby="feedback-rating-label">
                          {[1, 2, 3, 4, 5].map((n) => (
                            <button
                              key={n}
                              type="button"
                              role="radio"
                              aria-checked={fbRating === n}
                              aria-label={`Rate ${n} star${n === 1 ? '' : 's'}`}
                              onClick={() => setFbRating(n)}
                              className="rounded-full p-1 hover:bg-neutral-100"
                            >
                              <Star className={n <= fbRating ? 'h-6 w-6 fill-amber-400 text-amber-400' : 'h-6 w-6 text-neutral-300'} />
                            </button>
                          ))}
                          {fbRating > 0 && <span className="ml-2 text-sm text-lpu-text-secondary">{fbRating} / 5</span>}
                        </div>
                      </div>
                      {isMentor ? (
                        <div className="grid gap-3 sm:grid-cols-3">
                          <div>
                    <label className="block text-sm font-medium text-neutral-900" htmlFor="feedback-preparedness">Preparedness <span className="font-normal text-neutral-400">(optional)</span></label>
                    <select
                      id="feedback-preparedness"
                      value={fbPreparedness}
                      onChange={(e) => setFbPreparedness(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm text-neutral-900 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
                    >
                      <option value="">Not scored</option>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>{n} / 5</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-neutral-900" htmlFor="feedback-progress">Progress so far <span className="font-normal text-neutral-400">(optional)</span></label>
                    <select
                      id="feedback-progress"
                      value={fbProgressScore}
                      onChange={(e) => setFbProgressScore(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm text-neutral-900 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
                    >
                      <option value="">Not scored</option>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>{n} / 5</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-neutral-900" htmlFor="feedback-engagement">Engagement <span className="font-normal text-neutral-400">(optional)</span></label>
                    <select
                      id="feedback-engagement"
                      value={fbEngagement}
                      onChange={(e) => setFbEngagement(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm text-neutral-900 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
                    >
                      <option value="">Not scored</option>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>{n} / 5</option>
                      ))}
                    </select>
                  </div>
                        </div>
                      ) : (
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                    <label className="block text-sm font-medium text-neutral-900" htmlFor="feedback-usefulness">Usefulness <span className="font-normal text-neutral-400">(optional)</span></label>
                    <select
                      id="feedback-usefulness"
                      value={fbUsefulness}
                      onChange={(e) => setFbUsefulness(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm text-neutral-900 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
                    >
                      <option value="">Not scored</option>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>{n} / 5</option>
                      ))}
                    </select>
                  </div>
                          <div>
                            <label className="block text-sm font-medium text-neutral-900" htmlFor="feedback-learning-outcome">Learning outcome <span className="font-normal text-neutral-400">(optional)</span></label>
                            <input
                              id="feedback-learning-outcome"
                              type="text"
                              value={fbLearningOutcome}
                              onChange={(e) => setFbLearningOutcome(e.target.value)}
                              placeholder="What did you take away?"
                              className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-4 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
                            />
                          </div>
                        </div>
                      )}
                      <div>
                        <label className="block text-sm font-medium text-neutral-900" htmlFor="feedback-comments">Comments <span className="font-normal text-neutral-400">(optional)</span></label>
                        <textarea
                          id="feedback-comments"
                          value={fbComments}
                          rows={3}
                          onChange={(e) => setFbComments(e.target.value)}
                          placeholder="Anything you'd like to add?"
                          className="mt-1.5 w-full resize-none rounded-xl border border-neutral-300 bg-white px-4 py-3 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
                        />
                      </div>
                      <div className="flex justify-end">
                        <Button
                          onClick={handleSubmitFeedback}
                          disabled={fbSaving}
                          className="rounded-full bg-neutral-900 px-6 text-white hover:bg-neutral-800 disabled:opacity-50"
                        >
                          {fbSaving ? 'Saving…' : 'Submit feedback'}
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )}
              </div>
            </>
          )}
        </TabsContent>
      </Tabs>

      {sessionDialog && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="session-dialog-title"
        >
          <div aria-hidden="true" className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => { if (!formSaving) setSessionDialog(null); }} />
          <div className="relative w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-5 shadow-xl outline-none">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="session-dialog-title" className="text-base font-bold text-neutral-900">
                  {sessionDialog.mode === 'edit' ? 'Reschedule session' : isMentor ? 'Schedule a session' : 'Request a session'}
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-neutral-600">
                  {headerName}
                </p>
                {sessionDialog.mode === 'create' && !isMentor && (
                  <p className="mt-1 text-sm leading-relaxed text-neutral-600">
                    Your mentor will confirm this session — it only appears as confirmed once they accept it.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSessionDialog(null)}
                disabled={formSaving}
                aria-label="Close"
                className="shrink-0 rounded-full p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <label className="mt-4 block text-sm font-medium text-neutral-900" htmlFor="session-title">
              Title
            </label>
            <input
              id="session-title"
              type="text"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              placeholder="e.g. Resume Review"
              className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-4 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
            />

            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-neutral-900" htmlFor="session-start">
                  Starts
                </label>
                <input
                  id="session-start"
                  type="datetime-local"
                  value={formStart}
                  onChange={(e) => setFormStart(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm text-neutral-900 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-neutral-900" htmlFor="session-end">
                  Ends
                </label>
                <input
                  id="session-end"
                  type="datetime-local"
                  value={formEnd}
                  onChange={(e) => setFormEnd(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm text-neutral-900 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
                />
              </div>
            </div>

            <label className="mt-3 block text-sm font-medium text-neutral-900" htmlFor="session-timezone">
              Timezone
            </label>
            <input
              id="session-timezone"
              type="text"
              value={formTimezone}
              onChange={(e) => setFormTimezone(e.target.value)}
              placeholder="Asia/Kolkata"
              className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-4 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
            />

            <label className="mt-3 block text-sm font-medium text-neutral-900" htmlFor="session-notes">
              Notes <span className="font-normal text-neutral-400">(optional)</span>
            </label>
            <textarea
              id="session-notes"
              value={formNotes}
              rows={2}
              onChange={(e) => setFormNotes(e.target.value)}
              placeholder="What will this session cover?"
              className="mt-1.5 w-full resize-none rounded-xl border border-neutral-300 bg-white px-4 py-3 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
            />

            <label className="mt-3 block text-sm font-medium text-neutral-900" htmlFor="session-meeting-url">
              Meeting link <span className="font-normal text-neutral-400">(optional — paste your own Meet/Zoom link)</span>
            </label>
            <input
              id="session-meeting-url"
              type="url"
              value={formMeetingUrl}
              onChange={(e) => setFormMeetingUrl(e.target.value)}
              placeholder="https://meet.google.com/…"
              className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-4 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
            />

            <div className="mt-5 flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => setSessionDialog(null)}
                disabled={formSaving}
                className="rounded-full border-neutral-300 bg-white px-5 text-neutral-900 hover:bg-neutral-100"
              >
                Cancel
              </Button>
              <Button
                onClick={handleSaveSession}
                disabled={formSaving}
                className="rounded-full bg-neutral-900 px-6 text-white hover:bg-neutral-800 disabled:opacity-50"
              >
                {formSaving ? 'Saving…' : sessionDialog.mode === 'edit' ? 'Save changes' : isMentor ? 'Schedule session' : 'Send request'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {goalDialogOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="goal-dialog-title"
        >
          <div aria-hidden="true" className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => { if (!goalSaving) setGoalDialogOpen(false); }} />
          <div className="relative w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-5 shadow-xl outline-none">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="goal-dialog-title" className="text-base font-bold text-neutral-900">
                  Add a goal
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-neutral-600">
                  For your mentorship with {headerName}. Title, description and target date are all required.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGoalDialogOpen(false)}
                disabled={goalSaving}
                aria-label="Close"
                className="shrink-0 rounded-full p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {goalFormError && (
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{goalFormError}</span>
              </div>
            )}

            <label className="mt-4 block text-sm font-medium text-neutral-900" htmlFor="goal-title">
              Title
            </label>
            <input
              id="goal-title"
              type="text"
              value={goalTitle}
              onChange={(e) => setGoalTitle(e.target.value)}
              placeholder="e.g. Crack the DSA interview round"
              className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-4 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
            />

            <label className="mt-3 block text-sm font-medium text-neutral-900" htmlFor="goal-description">
              Description
            </label>
            <textarea
              id="goal-description"
              value={goalDescription}
              rows={3}
              onChange={(e) => setGoalDescription(e.target.value)}
              placeholder="What does done look like for this goal?"
              className="mt-1.5 w-full resize-none rounded-xl border border-neutral-300 bg-white px-4 py-3 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
            />

            <label className="mt-3 block text-sm font-medium text-neutral-900" htmlFor="goal-target-date">
              Target date
            </label>
            <input
              id="goal-target-date"
              type="date"
              value={goalTargetDate}
              onChange={(e) => setGoalTargetDate(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm text-neutral-900 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
            />

            <div className="mt-5 flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => setGoalDialogOpen(false)}
                disabled={goalSaving}
                className="rounded-full border-neutral-300 bg-white px-5 text-neutral-900 hover:bg-neutral-100"
              >
                Cancel
              </Button>
              <Button
                onClick={handleCreateGoal}
                disabled={goalSaving}
                className="rounded-full bg-neutral-900 px-6 text-white hover:bg-neutral-800 disabled:opacity-50"
              >
                {goalSaving ? 'Saving…' : 'Add goal'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
