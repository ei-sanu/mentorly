'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  AlertCircle,
  Check,
  Flag,
  Map as MapIcon,
  RefreshCw,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import {
  mentorshipService,
  roadmapsService,
  sessionAiService,
  type RoadmapItem,
  type SkillRoadmap,
} from '@/services/api';
import { useThemedDialogs } from '@/components/ui/themed-alert';
import { PageHeader, PageLoader } from '@/components/dashboard/page-primitives';

// ─── Skill Roadmap (Programme Slice 7, 2026-11-30; flow-map
// redesign 2026-12-02) ─────────────────────────────────────────────
// A student's personal roadmap: Mentorly AI proposes an ordered
// list of skill milestones from the student's REAL career record
// (current skills, target role, target industry, career goals —
// the backend stores that snapshot with the roadmap and the page
// shows it). Everything on screen comes from GET
// /students/me/roadmap and is re-read after every write:
// generate/regenerate (regenerating replaces the roadmap — the
// page says so before it happens), mark done/not-done, convert-
// to-goal into one of the student's own mentorships with a chosen
// target date, and delete (DELETE /students/me/roadmap, behind a
// themed confirmation; the backend resolves the roadmap from the
// caller's own profile, so only their own can ever be deleted).
// The milestones render as a FLOW MAP: numbered nodes on a
// connected path that runs down to a destination node carrying
// the real target role + industry. A finished step shows a green
// check in a white circle; the path behind the finished steps is
// green too. The student's mock-interview scorecard trend sits at
// the bottom — real rows from GET /scorecards/me, averages
// computed by the backend. Engine-down answers surface as
// information (amber), never a crash, and a failed generation
// leaves the old roadmap in place.

function formatDate(value: any): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

const INPUT_CLS =
  'mt-1.5 h-10 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm text-neutral-900 outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20';

export default function RoadmapPage() {
  const [roadmap, setRoadmap] = useState<SkillRoadmap | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [mentorships, setMentorships] = useState<any[]>([]);
  // Convert-to-goal: which item is being converted, into which
  // mentorship, by which date.
  const [convertItem, setConvertItem] = useState<RoadmapItem | null>(null);
  const [convertMentorshipId, setConvertMentorshipId] = useState('');
  const [convertDate, setConvertDate] = useState('');
  const [converting, setConverting] = useState(false);
  // Scorecard trend (real rows only).
  const [trend, setTrend] = useState<any>(null);
  const { showConfirm, dialogs } = useThemedDialogs();

  async function loadRoadmap() {
    const rm = await roadmapsService.getMyRoadmap();
    setRoadmap(rm);
  }

  useEffect(() => {
    async function load() {
      try {
        const [rm, ms, tr] = await Promise.all([
          roadmapsService.getMyRoadmap(),
          mentorshipService.getActiveMentorships().catch(() => []),
          sessionAiService.getMyScorecards().catch(() => null),
        ]);
        setRoadmap(rm);
        setMentorships(Array.isArray(ms) ? ms : []);
        setTrend(tr);
      } catch (err: any) {
        setLoadError(err?.message || 'Could not load your roadmap.');
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  const activeMentorships = mentorships.filter((m: any) => m.status === 'ACTIVE');

  async function handleGenerate() {
    setGenerating(true);
    setInfo(null);
    try {
      const rm = await roadmapsService.generateMyRoadmap();
      setRoadmap(rm);
    } catch (err: any) {
      // The backend stores nothing when the engine is down, so the
      // roadmap on screen (if any) is still the real one.
      setInfo(err?.message || 'Mentorly AI could not generate a roadmap right now.');
    } finally {
      setGenerating(false);
    }
  }

  async function handleDelete() {
    const confirmed = await showConfirm({
      title: 'Delete your roadmap?',
      message:
        'Your roadmap and all its done marks will be removed. This cannot be undone — but you can generate a fresh roadmap whenever you like.',
      confirmLabel: 'Delete roadmap',
    });
    if (!confirmed) return;
    setDeleting(true);
    setInfo(null);
    try {
      await roadmapsService.deleteMyRoadmap();
      // Re-read: the server's state is the truth. After a delete
      // the read returns null and the page lands on the empty
      // state below.
      const rm = await roadmapsService.getMyRoadmap();
      setRoadmap(rm);
      setConvertItem(null);
      setInfo('Your roadmap has been deleted. Generate a new one whenever you are ready.');
    } catch (err: any) {
      setInfo(err?.message || 'Could not delete your roadmap.');
    } finally {
      setDeleting(false);
    }
  }

  async function handleToggleDone(item: RoadmapItem) {
    setBusyItemId(item.itemId);
    setInfo(null);
    try {
      const rm = await roadmapsService.setItemDone(item.itemId, !item.done);
      setRoadmap(rm);
    } catch (err: any) {
      setInfo(err?.message || 'Could not update that item.');
    } finally {
      setBusyItemId(null);
    }
  }

  function openConvert(item: RoadmapItem) {
    setConvertItem(item);
    setConvertMentorshipId(activeMentorships[0]?.id || '');
    setConvertDate('');
    setInfo(null);
  }

  async function handleConvert() {
    if (!convertItem) return;
    if (!convertMentorshipId) {
      setInfo('Choose which mentorship this goal belongs to.');
      return;
    }
    if (!convertDate) {
      setInfo('Choose a target date for the goal.');
      return;
    }
    setConverting(true);
    setInfo(null);
    try {
      const res = await roadmapsService.convertItem(convertItem.itemId, {
        mentorshipId: convertMentorshipId,
        targetDate: convertDate,
      });
      setRoadmap(res.roadmap);
      setConvertItem(null);
    } catch (err: any) {
      setInfo(err?.message || 'Could not convert that item into a goal.');
    } finally {
      setConverting(false);
    }
  }

  if (loading) return <PageLoader />;

  const items = roadmap ? [...roadmap.items].sort((a, b) => a.order - b.order) : [];
  const doneCount = items.filter((i) => i.done).length;
  const progressPct = items.length ? Math.round((doneCount / items.length) * 100) : 0;
  // The first unfinished step is where the student currently is;
  // -1 once every step is done.
  const currentIndex = items.findIndex((i) => !i.done);
  const allDone = items.length > 0 && currentIndex === -1;
  // The path segment below step i is "walked" (green) once every
  // step up to and including i is done.
  const segmentWalked = (i: number) => items.slice(0, i + 1).every((it) => it.done);

  return (
    <div className="space-y-6">
      {dialogs}
      <PageHeader
        title="My Skill Roadmap"
        description="An ordered path from the skills you have to the role you want — proposed by Mentorly AI from your real career profile."
      />

      {loadError && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{loadError}</span>
        </div>
      )}
      {info && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800" role="status">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{info}</span>
        </div>
      )}

      {!roadmap ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 px-6 py-12 text-center">
            <MapIcon className="h-8 w-8 text-neutral-400" />
            <p className="font-medium text-neutral-900">No roadmap yet</p>
            <p className="max-w-md text-sm text-lpu-text-muted">
              Generate your roadmap and Mentorly AI will lay out the skill milestones between your current skills and
              your target role, in the order to take them.
            </p>
            <Button onClick={handleGenerate} disabled={generating}>
              <Sparkles className="mr-1.5 h-4 w-4" />
              {generating ? 'Building your roadmap…' : 'Generate my roadmap'}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* ── Manage space: destination, progress, the record the
              roadmap was built from, and its actions (regenerate /
              delete) — all from the stored roadmap itself. ── */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <MapIcon className="w-5 h-5 text-neutral-900" /> Your roadmap
                  </CardTitle>
                  <CardDescription>
                    Generated {formatDate(roadmap.generatedAt)} by Mentorly AI · {doneCount} of {items.length} done
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={handleGenerate} disabled={generating || deleting}>
                    <RefreshCw className="mr-1.5 h-4 w-4" />
                    {generating ? 'Regenerating…' : 'Regenerate'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleDelete}
                    disabled={deleting || generating}
                    className="border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800"
                  >
                    <Trash2 className="mr-1.5 h-4 w-4" />
                    {deleting ? 'Deleting…' : 'Delete roadmap'}
                  </Button>
                </div>
              </div>
              <p className="text-xs text-lpu-text-muted">
                Regenerating replaces this roadmap with a fresh one — the current items and their done marks are not
                kept. Deleting removes it entirely; a new one can be generated afterwards.
              </p>
            </CardHeader>
            <CardContent className="space-y-5">
              {/* Destination — the domain this roadmap was built for. */}
              <div className="rounded-2xl bg-stone-soft px-5 py-4">
                <p className="text-[11px] font-semibold uppercase tracking-widest text-lpu-text-muted">
                  Built for this destination
                </p>
                <p className="mt-1 text-lg font-semibold text-neutral-900">
                  {roadmap.basedOn?.targetRole || 'Your target role'}
                  {roadmap.basedOn?.targetIndustry && (
                    <span className="font-normal text-lpu-text-secondary"> · {roadmap.basedOn.targetIndustry}</span>
                  )}
                </p>
              </div>

              {/* Progress, computed from the items themselves. */}
              <div>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-sm font-medium text-neutral-900">
                    {doneCount} of {items.length} milestones done
                  </p>
                  <p className="text-sm text-lpu-text-muted">{progressPct}%</p>
                </div>
                <div
                  className="mt-2 h-2 overflow-hidden rounded-full bg-stone-soft"
                  role="progressbar"
                  aria-valuenow={progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Roadmap progress"
                >
                  <div
                    className="h-full rounded-full bg-neutral-900 motion-safe:transition-all motion-safe:duration-500"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              {/* The record it was built from — labelled details,
                  not a run-on sentence. */}
              <div className="grid gap-4 border-t border-lpu-border pt-4 sm:grid-cols-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-widest text-lpu-text-muted">
                    Built from your skills
                  </p>
                  {roadmap.basedOn?.currentSkills?.length ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {roadmap.basedOn.currentSkills.map((skill) => (
                        <span
                          key={skill}
                          className="rounded-full border border-lpu-border bg-white px-2.5 py-1 text-xs text-neutral-800"
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1.5 text-sm text-lpu-text-muted">None recorded</p>
                  )}
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-widest text-lpu-text-muted">
                    And your career goals
                  </p>
                  {roadmap.basedOn?.careerGoals?.length ? (
                    <ul className="mt-1.5 space-y-1">
                      {roadmap.basedOn.careerGoals.map((goal) => (
                        <li key={goal} className="flex items-start gap-2 text-sm text-neutral-800">
                          <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-neutral-400" />
                          <span>{goal}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1.5 text-sm text-lpu-text-muted">None recorded</p>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* ── The flow map: the milestones as connected nodes on
              one path, running down to the destination. ── */}
          <section aria-label="Your roadmap path">
            <div className="flex flex-wrap items-end justify-between gap-3 px-1">
              <div>
                <h2 className="text-base font-semibold text-neutral-900">Your path</h2>
                <p className="text-sm text-lpu-text-muted">
                  Follow it in order — tap a step&apos;s circle to mark it done.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs text-lpu-text-muted" aria-hidden="true">
                <span className="flex items-center gap-1.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full border-2 border-emerald-500 bg-white">
                    <Check className="h-3 w-3 text-emerald-600" strokeWidth={3.5} />
                  </span>
                  Done
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-neutral-900 text-[10px] font-semibold text-white">
                    2
                  </span>
                  Current step
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full border-2 border-neutral-300 bg-white text-[10px] font-semibold text-neutral-500">
                    3
                  </span>
                  Coming up
                </span>
              </div>
            </div>

            <div className="mt-5">
              {items.map((item, index) => {
                const isCurrent = index === currentIndex;
                return (
                  <div key={item.itemId} className="relative flex gap-4 pb-5 sm:gap-5">
                    {/* Spine: the path segment below this node, and
                        the node's marker on it. */}
                    <div className="relative flex w-11 shrink-0 justify-center">
                      <span
                        aria-hidden="true"
                        className={`absolute bottom-0 left-1/2 top-11 w-[3px] -translate-x-1/2 rounded-full motion-safe:transition-colors ${
                          segmentWalked(index) ? 'bg-emerald-500' : 'bg-neutral-200'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => handleToggleDone(item)}
                        disabled={busyItemId === item.itemId}
                        aria-pressed={item.done}
                        aria-label={
                          item.done ? `Mark "${item.title}" as not done` : `Mark "${item.title}" as done`
                        }
                        title={item.done ? 'Mark as not done' : 'Mark as done'}
                        className={`relative z-10 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 text-sm font-semibold motion-safe:transition-colors ${
                          item.done
                            ? 'border-emerald-500 bg-white shadow-[0_0_0_5px_rgba(16,185,129,0.14)]'
                            : isCurrent
                              ? 'border-neutral-900 bg-neutral-900 text-white shadow-[0_0_0_5px_rgba(23,20,16,0.08)]'
                              : 'border-neutral-300 bg-white text-neutral-500 hover:border-neutral-400'
                        }`}
                      >
                        {item.done ? (
                          <Check className="h-5 w-5 text-emerald-600" strokeWidth={3} />
                        ) : (
                          item.order
                        )}
                      </button>
                    </div>

                    {/* The node card. */}
                    <div
                      className={`min-w-0 flex-1 rounded-2xl border bg-white px-5 py-4 shadow-sm motion-safe:transition-colors ${
                        item.done ? 'border-emerald-300 bg-emerald-50/30' : 'border-lpu-border'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="text-[11px] font-semibold uppercase tracking-widest text-lpu-text-muted">
                          Step {item.order}
                        </p>
                        {item.done ? (
                          <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700">
                            <Check className="mr-1 h-3 w-3" strokeWidth={3} /> Completed
                          </Badge>
                        ) : isCurrent ? (
                          <Badge variant="outline" className="border-neutral-900 bg-neutral-900 text-white">
                            Current step
                          </Badge>
                        ) : null}
                      </div>
                      <p
                        className={`mt-1 text-base font-semibold ${item.done ? 'text-neutral-700' : 'text-neutral-900'}`}
                      >
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-sm leading-relaxed text-lpu-text-secondary">{item.why}</p>

                      {item.goalId ? (
                        <Badge variant="secondary" className="mt-2.5">
                          Already a goal in one of your mentorships
                        </Badge>
                      ) : convertItem?.itemId === item.itemId ? (
                        <div className="mt-3 space-y-3 rounded-xl border border-lpu-border bg-stone-soft/70 px-4 py-3">
                          {activeMentorships.length === 0 ? (
                            <p className="text-sm text-lpu-text-muted">
                              You don&apos;t have an active mentorship yet, so there&apos;s nowhere for this goal to
                              live. Once a mentor accepts your request, you can convert roadmap items into goals in
                              that mentorship.
                            </p>
                          ) : (
                            <>
                              <div className="grid gap-3 sm:grid-cols-2">
                                <div>
                                  <label
                                    className="block text-sm font-medium text-neutral-900"
                                    htmlFor="convert-mentorship"
                                  >
                                    Mentorship
                                  </label>
                                  <select
                                    id="convert-mentorship"
                                    value={convertMentorshipId}
                                    onChange={(e) => setConvertMentorshipId(e.target.value)}
                                    className={INPUT_CLS}
                                  >
                                    {activeMentorships.map((m: any) => (
                                      <option key={m.id} value={m.id}>
                                        With {m.mentor?.firstName || 'your mentor'} {m.mentor?.lastName || ''}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-sm font-medium text-neutral-900" htmlFor="convert-date">
                                    Target date
                                  </label>
                                  <input
                                    id="convert-date"
                                    type="date"
                                    value={convertDate}
                                    onChange={(e) => setConvertDate(e.target.value)}
                                    className={INPUT_CLS}
                                  />
                                </div>
                              </div>
                              <div className="flex gap-2">
                                <Button size="sm" onClick={handleConvert} disabled={converting}>
                                  {converting ? 'Creating goal…' : 'Create goal'}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setConvertItem(null)}
                                  disabled={converting}
                                >
                                  Cancel
                                </Button>
                              </div>
                            </>
                          )}
                          {activeMentorships.length === 0 && (
                            <Button size="sm" variant="outline" onClick={() => setConvertItem(null)}>
                              Close
                            </Button>
                          )}
                        </div>
                      ) : (
                        <Button size="sm" variant="outline" className="mt-3" onClick={() => openConvert(item)}>
                          <Target className="mr-1.5 h-3.5 w-3.5" /> Make this a goal
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Destination node — the role the whole path leads to. */}
              <div className="relative flex gap-4 sm:gap-5">
                <div className="relative flex w-11 shrink-0 justify-center">
                  <span
                    aria-hidden="true"
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-white ${
                      allDone ? 'shadow-[0_0_0_5px_rgba(16,185,129,0.18)]' : ''
                    }`}
                  >
                    <Flag className="h-5 w-5" />
                  </span>
                </div>
                <div className="min-w-0 flex-1 rounded-2xl bg-neutral-900 px-5 py-4 text-white shadow-sm">
                  <p className="text-[11px] font-semibold uppercase tracking-widest text-neutral-400">Destination</p>
                  <p className="mt-1 text-base font-semibold">
                    {roadmap.basedOn?.targetRole || 'Your target role'}
                    {roadmap.basedOn?.targetIndustry && (
                      <span className="font-normal text-neutral-300"> · {roadmap.basedOn.targetIndustry}</span>
                    )}
                  </p>
                  <p className="mt-0.5 text-sm text-neutral-300">
                    {allDone
                      ? 'You have completed every step on this path — nicely done.'
                      : `${items.length - doneCount} ${items.length - doneCount === 1 ? 'step' : 'steps'} to go on this path.`}
                  </p>
                </div>
              </div>
            </div>
          </section>
        </>
      )}

      {/* Mock-interview trend — real scorecard rows only. */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Mock-interview trend</CardTitle>
          <CardDescription>Scorecards your mentors have given your sessions, oldest first.</CardDescription>
        </CardHeader>
        <CardContent>
          {!trend || !trend.count ? (
            <p className="text-sm text-lpu-text-muted">
              No scorecards yet. When a mentor scores one of your sessions as a mock interview, it will appear here.
            </p>
          ) : (
            <div className="space-y-3">
              {trend.averages && (
                <div className="flex flex-wrap gap-2">
                  <Badge variant="secondary">Communication: {trend.averages.communication} / 5</Badge>
                  <Badge variant="secondary">Problem-solving: {trend.averages.problemSolving} / 5</Badge>
                  <Badge variant="secondary">Technical depth: {trend.averages.technicalDepth} / 5</Badge>
                  <Badge variant="secondary">Confidence: {trend.averages.confidence} / 5</Badge>
                </div>
              )}
              <ul className="space-y-2">
                {trend.scorecards.map((c: any) => (
                  <li key={c.id} className="rounded-xl border border-neutral-100 px-4 py-3 text-sm">
                    <span className="font-medium text-neutral-900">{c.sessionTitle || 'Mock interview'}</span>
                    <span className="text-lpu-text-secondary">
                      {' '}
                      — {formatDate(c.sessionStartTime || c.createdAt)} · Communication {c.communication}/5 ·
                      Problem-solving {c.problemSolving}/5 · Technical depth {c.technicalDepth}/5 · Confidence{' '}
                      {c.confidence}/5
                    </span>
                    {c.comment && <p className="mt-1 text-neutral-800">“{c.comment}”</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
