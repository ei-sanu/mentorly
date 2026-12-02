'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { MentorMatch } from '@/types';

// ─── Match score tooltip (2026-11-20, Item 1 + match-fix Item 2) ───────────
// The match percentage on a recommendation card is a single number with no
// explanation — both mentors on the dashboard showed 23% and there was no
// way to tell why. Hovering (or focusing) the percentage opens this
// tooltip, which explains the number from real data only:
//
// - The score breakdown from the item's `scoreBreakdown` field
//   ({ semantic, careerGoal, expertise, industry, targetRole, availability,
//   llmAdjustment? } — points contributed, max = weight 35/20/15/10/10/10).
//   When `scoreBreakdown` is absent (old cached shape) the tooltip says
//   the breakdown is unavailable instead of inventing numbers.
// - The student side it was measured against: the student's own career
//   profile (target role, skills, goals, industry) fetched by the page
//   via studentService.getMyProfile(). No career profile → an honest
//   "based on limited profile information" line, never invented goals.
// - The mentor side it matched: the mentor's real expertise, industry
//   and mentoringAreas from the item itself.
// - The LLM adjustment is its own row, only when llmUsed is true. When
//   the LLM did not run, the tooltip says so honestly instead of
//   showing an adjustment.
//
// Restyled 2026-11-20 (match-fix Item 2): a real header ("Why {score}%?" +
// score pill + X close button), each component as label + value + a thin
// progress bar, the AI row in emerald, and divider-separated sections with
// small-caps labels. No data point changed — presentation only; the props
// interface is untouched, so the StudentDashboard / FindMentors wiring
// stays as it is.
//
// Rebuilt 2026-12-02 (match-cards): two changes, one diagnosis.
// (1) DISPLAY FIX — the panel now renders through a portal to
// document.body. It used to render inside the mentor card and rely on
// `position: fixed` to escape the card's `overflow-hidden` and the Find
// Mentors `overflow-auto` list. That worked until the 2026-12-01 iOS
// glass slice gave every card `backdrop-filter` (ui/card → glass-thin):
// a backdrop-filtered ancestor becomes the containing block for fixed
// descendants, so the panel was re-anchored to the CARD box and clipped
// by the card and the scroll container — the popover "not showing
// properly". Portaling to <body> removes every card ancestor from the
// chain, so fixed positioning is viewport-relative again and nothing
// can clip it. Because the panel is no longer a DOM child of the
// wrapper, the wrapper's mouseleave now checks `relatedTarget` (moving
// trigger → panel does not close the preview) and the panel has its own
// mouseleave for the trip back out; every other handler is unchanged.
// (2) 3-CARD CAROUSEL — the old single scrolling column (max-h 80vh +
// internal scrollbar) is gone; there is no scrollbar anywhere in the
// panel. The same data is distributed over exactly 3 cards, one visible
// at a time, navigated with prev/next arrow buttons (NO wrap-around:
// prev is disabled on card 1, next on card 3) plus a dot + "n of 3"
// indicator; ArrowLeft/ArrowRight keys navigate too, Escape still
// closes. Card 1 "Strongest factors": the three breakdown components
// with the highest earned share of their weight (ties keep the
// canonical order). Card 2 "Also counted": the remaining three, the AI
// adjustment row when present, and the Total. Card 3 "The match in
// words": how it was ranked (matchType, when the item carries one), the
// honest AI-ran / AI-did-not-run line, the item's match reasons when it
// carries any, then the student-profile and matched-mentor sections,
// all verbatim from the pre-carousel panel. With no breakdown, card 1
// carries the unavailable line and card 2 the Total alone — no filler
// is invented for any card. Card changes slide (transform transition)
// and snap instantly under prefers-reduced-motion.
//
// Fixed 2026-12-02 (match-cards-fix), two reports from the live site:
// (1) DEAD SPACE — the carousel track originally stretched every card
// to the tallest card's height (flex stretch), so cards 1–2 showed
// their three rows at the top of a tall panel with a large empty area
// beneath and the arrow footer stranded at the bottom. The track now
// top-aligns its cards (items-start — each card keeps its own height)
// and the clipped viewport's height is set to the ACTIVE card's
// measured height, so the panel hugs the visible card on all three
// cards; the height animates alongside the slide under motion-safe
// and snaps under prefers-reduced-motion. Placement stays valid
// across cards: the open correction still measures the natural
// (tallest-card) height, and a per-card correction then re-anchors a
// flipped panel to the trigger / re-clamps an unflipped one using
// the active card's exact final height.
// (2) TRAFFIC-LIGHT PERCENTAGES — the percentages are colour-coded by
// the share earned: ≥70% green, 40–69% amber (yellow), below 40% red.
// That covers the headline % in the header pill (400-shade figures on
// the black pill), every factor row's value + bar on cards 1–2
// (600-shade value, 500-shade bar; labels stay ink), and the Total on
// card 2 (same bands, taken from the score itself). The AI adjustment
// row is a signed ± value, not a percentage share, and keeps its
// emerald treatment. The trigger figure on the mentor cards carries
// no colour treatment of its own (plain ink at both mount sites) and
// is unchanged. Coral keeps its other roles (dots, focus, hovers).
//
// The panel is `position: fixed` (measured from the trigger's bounding
// rect, portaled — see above) so it is never clipped by the card's
// `overflow-hidden` or the Find Mentors scroll container. It flips
// ABOVE the trigger when there is no room below and clamps horizontally
// and vertically to the viewport. Small screens: width
// min(340px, calc(100vw − 32px)).
// Plain React state only — no new dependency, no popover primitive
// exists in src/components/ui/.
//
// Open / close: hover opens (leaving closes), focus opens, click toggles
// and PINS the panel open (so the mouse can travel to the X button —
// hover alone would close the panel the moment the pointer left the
// trigger), Escape closes, click-outside closes, and an outside scroll
// closes only the unpinned preview — scrolling inside the panel never
// closes it, and a pinned panel ignores scroll entirely (2026-11-30).
// The X button is a real focusable button; tabbing from the trigger into
// the panel does not close it (blur checks where focus is going).

/** The career-profile fields the tooltip reads, as returned flat by GET /students/me. */
export interface TooltipStudentProfile {
  targetRole?: string;
  targetIndustry?: string;
  currentSkills?: string[];
  careerGoals?: string[];
  mentoringNeeds?: string;
}

const BREAKDOWN_ROWS: Array<{
  key: 'semantic' | 'careerGoal' | 'expertise' | 'industry' | 'targetRole' | 'availability';
  label: string;
  max: number;
}> = [
  { key: 'semantic', label: 'Semantic match', max: 35 },
  { key: 'careerGoal', label: 'Career-goal match', max: 20 },
  { key: 'expertise', label: 'Expertise match', max: 15 },
  { key: 'industry', label: 'Industry match', max: 10 },
  { key: 'targetRole', label: 'Target-role match', max: 10 },
  { key: 'availability', label: 'Availability', max: 10 },
];

// The LLM's influence band is ±30 points (llm-ranking.service.ts
// LLM_SCORE_ADJUST_BAND), so an adjustment's bar is scaled against 30.
const LLM_ADJUST_MAX = 30;

// How the item says it was ranked (MentorMatch.matchType), in words.
// Only rendered when the item actually carries a matchType.
const MATCH_TYPE_LABELS: Record<'LLM' | 'HYBRID' | 'FALLBACK', string> = {
  LLM: 'AI re-ranking',
  HYBRID: 'Deterministic scorer',
  FALLBACK: 'Fallback scoring',
};

const CARD_COUNT = 3;

function formatSigned(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

// Traffic-light bands for percentages (2026-12-02 fix, Somesh's ask:
// "red, green and yellow colours to the percentage"). A percentage —
// the headline score, or a factor's earned share of its weight — is
// GREEN when strong (≥70% of the max), AMBER/yellow when middling
// (40–69%), RED when weak (below 40%). Exported so the test suite can
// pin the boundaries directly.
export type MatchBand = 'strong' | 'mid' | 'weak';

export function matchBandForShare(share: number): MatchBand {
  if (!Number.isFinite(share) || share < 0.4) return 'weak';
  if (share >= 0.7) return 'strong';
  return 'mid';
}

// Value text + bar fill on the panel's light glass surface.
const BAND_TEXT_CLASS: Record<MatchBand, string> = {
  strong: 'text-emerald-600',
  mid: 'text-amber-600',
  weak: 'text-red-600',
};
const BAND_BAR_CLASS: Record<MatchBand, string> = {
  strong: 'bg-emerald-500',
  mid: 'bg-amber-500',
  weak: 'bg-red-500',
};
// The headline figure sits on the black header pill, so it takes the
// lighter 400 shades to stay readable against the dark background.
const BAND_TEXT_ON_DARK_CLASS: Record<MatchBand, string> = {
  strong: 'text-emerald-400',
  mid: 'text-amber-400',
  weak: 'text-red-400',
};

export function MatchScoreTooltip({
  mentor,
  studentProfile,
  profileLoaded,
  children,
}: {
  mentor: MentorMatch;
  studentProfile: TooltipStudentProfile | null;
  profileLoaded: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Pinned = opened by click/tap: hover-leave and trigger blur must not
  // close it, or the X button could never be reached.
  const [pinned, setPinned] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  // Which of the 3 cards is showing. Reset to the first card on every
  // open so the popover always starts at "Strongest factors".
  const [cardIndex, setCardIndex] = useState(0);
  // Height of the carousel viewport (the clipped region around the
  // track). Undefined = natural height (the tallest card's) — the
  // state the panel mounts in, which the open correction measures.
  // The per-card height effect then sets it to the ACTIVE card's
  // measured height so the panel hugs the visible card (2026-12-02).
  const [viewportHeight, setViewportHeight] = useState<number | undefined>(undefined);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Array<HTMLElement | null>>([null, null, null]);
  const cardIndexRef = useRef(0);
  // True when the open correction flipped the panel ABOVE the
  // trigger; the per-card height effect re-anchors a flipped panel's
  // bottom edge to the trigger as the height changes, instead of
  // clamping its top edge.
  const flippedRef = useRef(false);
  const triggerRectRef = useRef<DOMRect | null>(null);

  const panelWidth = () =>
    Math.min(340, typeof window !== 'undefined' ? window.innerWidth - 32 : 340);

  const show = () => {
    const el = triggerRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      triggerRectRef.current = rect;
      const width = panelWidth();
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      setPosition({ top: rect.bottom + 8, left });
    }
    setCardIndex(0);
    setViewportHeight(undefined);
    setOpen(true);
  };
  const hide = () => {
    setOpen(false);
    setPinned(false);
    setViewportHeight(undefined);
  };

  // After the panel mounts, measure its real height and correct the
  // position: flip ABOVE the trigger when there is no room below, and
  // clamp vertically so it never runs off the top or bottom of the
  // viewport. A plain useEffect (not useLayoutEffect — the codebase uses
  // no useLayoutEffect, and this is a client component rendered by Next
  // on the server too): the correction lands one frame after the panel
  // appears. Runs once per open (dep is `open` only) so the setPosition
  // below cannot loop. At this moment the carousel viewport still has
  // its natural height — the tallest card's — so this measurement is
  // the worst case and stays valid for every card; the per-card
  // height effect below then hugs the panel to the active card and
  // refines the anchor with that card's exact height. Whether the
  // panel ended up flipped above the trigger is recorded in
  // flippedRef for that refinement.
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    const triggerRect = triggerRectRef.current;
    let top = position.top;
    let flipped = false;
    if (rect.bottom > window.innerHeight - 8) {
      const above = triggerRect ? triggerRect.top - 8 - rect.height : -1;
      if (above >= 8) {
        top = above;
        flipped = true;
      } else {
        top = Math.max(8, window.innerHeight - rect.height - 8);
      }
    }
    flippedRef.current = flipped;
    if (top < 8) top = 8;
    const width = panelWidth();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    if (top !== position.top || left !== position.left) {
      setPosition({ top, left });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Per-card height (2026-12-02 fix): hug the panel to the ACTIVE
  // card. Runs on open, on every card change, and when the student
  // profile lands (card 3's content grows then). Each card section
  // keeps its natural height (the track is items-start), so a
  // section's offsetHeight is that card's exact height. The panel's
  // own height is always chrome (header + footer + padding) plus the
  // viewport's current height, so chrome = panel − viewport is exact
  // at any moment — even mid-transition — and the active card's final
  // panel height is chrome + its measured height. With that, a
  // flipped panel is re-anchored by its bottom edge to the trigger
  // and an unflipped one is re-clamped into the viewport, so the
  // flip/clamp contract holds on every card, not just the tallest.
  useEffect(() => {
    cardIndexRef.current = cardIndex;
    if (!open) return;
    const panel = panelRef.current;
    const viewport = viewportRef.current;
    const active = cardRefs.current[cardIndex];
    if (!panel || !viewport || !active) return;
    const cardHeight = active.offsetHeight;
    if (cardHeight > 0) setViewportHeight(cardHeight);
    const chrome = panel.offsetHeight - viewport.offsetHeight;
    const finalHeight = chrome + cardHeight;
    const triggerRect = triggerRectRef.current;
    setPosition((prev) => {
      let top = prev.top;
      if (flippedRef.current && triggerRect) {
        top = triggerRect.top - 8 - finalHeight;
      } else if (top + finalHeight > window.innerHeight - 8) {
        top = Math.max(8, window.innerHeight - finalHeight - 8);
      }
      if (top < 8) top = 8;
      return top === prev.top ? prev : { top, left: prev.left };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, cardIndex, profileLoaded]);

  // Card heights can also change with no card change and no profile
  // landing — text reflows when the window resizes (the panel width
  // is viewport-relative). A ResizeObserver on the active card
  // (guarded: not every environment provides one) re-hugs the panel
  // when that card's height moves.
  useEffect(() => {
    if (!open) return;
    if (typeof ResizeObserver === 'undefined') return;
    const active = cardRefs.current[cardIndexRef.current];
    if (!active) return;
    const observer = new ResizeObserver(() => {
      const h = active.offsetHeight;
      if (h > 0) setViewportHeight((prev) => (prev === h ? prev : h));
    });
    observer.observe(active);
    return () => observer.disconnect();
  }, [open, cardIndex]);

  // Close on scroll — the fixed panel would otherwise float away from
  // its trigger. Two exceptions, both load-bearing:
  // - Scrolling INSIDE the panel never closes it. This listener is
  //   capture-phase on window, so it also receives any scroll event
  //   originating inside the panel — without the target check, the
  //   first wheel or touch movement inside the breakdown closed the
  //   panel before any of it could be read (2026-11-30 report: trying
  //   to scroll inside the popover made it disappear). The carousel
  //   panel no longer scrolls internally, but the guard is kept
  //   verbatim so the 2026-11-30 behaviour holds by construction.
  // - A pinned panel (opened by click/tap) never closes on scroll at
  //   all — not on its own scroll, not on the page behind it. It stays
  //   until an explicit close: X, Escape, click-outside, trigger toggle.
  useEffect(() => {
    if (!open) return;
    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && panelRef.current?.contains(target)) return;
      if (pinned) return;
      hide();
    };
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [open, pinned ]);

  // Escape closes from anywhere while the panel is open (trigger keydown
  // alone would miss focus sitting on the X button inside the panel).
  // ArrowLeft / ArrowRight move between the 3 cards (2026-12-02).
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
      else if (e.key === 'ArrowRight') setCardIndex((i) => Math.min(CARD_COUNT - 1, i + 1));
      else if (e.key === 'ArrowLeft') setCardIndex((i) => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open ]);

  // Click-outside closes. Clicks inside the wrapper (trigger) or the
  // panel itself are ignored — the trigger's own click toggles instead.
  // The panel is portaled to <body>, but panelRef still points at its
  // real DOM node, so the contains() checks work exactly as before.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (wrapperRef.current?.contains(target)) return;
      hide();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open ]);

  const breakdown = mentor.scoreBreakdown;
  const llmUsed = mentor.llmUsed === true;
  const hasBreakdown =
    !!breakdown && BREAKDOWN_ROWS.some((row) => typeof breakdown[row.key] === 'number');

  // Card order for the breakdown: strongest first, by the share of the
  // component's weight actually earned (value / max), so a 9/10 counts
  // for more than a 20/35. Array sort is stable, so ties keep the
  // canonical BREAKDOWN_ROWS order; a missing value sinks to the end.
  // Cards 1 and 2 split the six rows 3 + 3 in this order.
  const earnedShare = (row: (typeof BREAKDOWN_ROWS)[number]): number => {
    const value = breakdown?.[row.key];
    return typeof value === 'number' ? value / row.max : -1;
  };
  const orderedRows =
    hasBreakdown && breakdown
      ? [...BREAKDOWN_ROWS].sort((a, b) => earnedShare(b) - earnedShare(a))
      : BREAKDOWN_ROWS;
  const strongestRows = orderedRows.slice(0, 3);
  const remainingRows = orderedRows.slice(3);

  const matchTypeLabel =
    mentor.matchType && MATCH_TYPE_LABELS[mentor.matchType]
      ? MATCH_TYPE_LABELS[mentor.matchType]
      : null;
  const matchReasons = Array.isArray(mentor.matchReasons)
    ? mentor.matchReasons.filter((r) => typeof r === 'string' && r.trim().length > 0)
    : [];

  // Traffic-light band of the headline score itself (2026-12-02
  // fix): drives the header pill figure and the Total row on card 2.
  const scoreBand = matchBandForShare(mentor.matchScore / 100);

  // Student side: only real profile fields, never invented goals/skills.
  const studentBits: string[] = [];
  if (studentProfile?.targetRole) studentBits.push(`Target role: ${studentProfile.targetRole}`);
  if (studentProfile?.targetIndustry) studentBits.push(`Industry: ${studentProfile.targetIndustry}`);
  if (Array.isArray(studentProfile?.currentSkills) && studentProfile.currentSkills.length > 0) {
    studentBits.push(`Your skills: ${studentProfile.currentSkills.join(', ')}`);
  }
  if (Array.isArray(studentProfile?.careerGoals) && studentProfile.careerGoals.length > 0) {
    studentBits.push(`Your career goals: ${studentProfile.careerGoals.join(', ')}`);
  }
  if (studentProfile?.mentoringNeeds) {
    studentBits.push(`What you asked for help with: ${studentProfile.mentoringNeeds}`);
  }
  const hasStudentProfile = studentBits.length > 0;

  const mentorBits: string[] = [];
  if (mentor.industry) mentorBits.push(`Industry: ${mentor.industry}`);
  if (Array.isArray(mentor.expertise) && mentor.expertise.length > 0) {
    mentorBits.push(`Expertise: ${mentor.expertise.join(', ')}`);
  }
  if (Array.isArray(mentor.mentoringAreas) && mentor.mentoringAreas.length > 0) {
    mentorBits.push(`Mentoring areas: ${mentor.mentoringAreas.join(', ')}`);
  }

  // One breakdown row (label + value + thin bar) — used by cards 1
  // and 2. Since the 2026-12-02 fix, the value and the bar are
  // coloured by the traffic-light band of the share this factor
  // earned of its weight; the label stays ink.
  const renderBreakdownRow = (row: (typeof BREAKDOWN_ROWS)[number]) => {
    const value = breakdown?.[row.key];
    const pct = typeof value === 'number' ? clampPct((value / row.max) * 100) : 0;
    const band = typeof value === 'number' ? matchBandForShare(value / row.max) : null;
    return (
      <div key={row.key}>
        <div className="flex items-center justify-between text-xs">
          <span className="text-neutral-600">{row.label}</span>
          <span
            className={`font-medium tabular-nums ${
              band ? BAND_TEXT_CLASS[band] : 'text-neutral-900'
            }`}
          >
            {typeof value === 'number' ? `${value}/${row.max}` : `—/${row.max}`}
          </span>
        </div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-neutral-100">
          <div
            className={`h-full rounded-full ${band ? BAND_BAR_CLASS[band] : 'bg-neutral-900'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    );
  };

  const cardTitleClass =
    'text-[11px] font-semibold uppercase tracking-wider text-neutral-400';

  return (
    <span
      ref={wrapperRef}
      className="relative inline-flex"
      onMouseEnter={show}
      onMouseLeave={(e) => {
        if (pinned) return;
        // The panel is portaled to <body>, so it is not inside this
        // wrapper in the DOM: moving the pointer from the trigger INTO
        // the panel would otherwise read as "left the tooltip" and
        // close the preview before it could be read. (The instanceof
        // guard is because a synthetic event's relatedTarget is not
        // guaranteed to be a Node in every environment.)
        const next = e.relatedTarget;
        if (next instanceof Node && panelRef.current?.contains(next)) return;
        hide();
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Why ${mentor.matchScore}%? Show score breakdown`}
        aria-expanded={open}
        onFocus={show}
        onBlur={(e) => {
          // Tabbing into the panel (e.g. onto the X button) must not
          // close it; focus leaving the tooltip entirely does.
          const next = e.relatedTarget as Node | null;
          if (!pinned && !(next && panelRef.current?.contains(next))) hide();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') hide();
        }}
        onClick={(e) => {
          // Touch / click toggles — hover alone never fires on touch screens.
          // A click also pins the panel open so the X button is reachable.
          e.preventDefault();
          if (open && pinned) hide();
          else {
            show();
            setPinned(true);
          }
        }}
        className="inline-flex cursor-help items-center gap-2 rounded outline-none focus-visible:ring-2 focus-visible:ring-coral/50"
      >
        {children}
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={`Why ${mentor.matchScore}%? Score breakdown`}
            style={{
              top: position.top,
              left: position.left,
              width: 'min(340px, calc(100vw - 32px))',
            }}
            className="glass-thick fixed z-50 rounded-2xl p-4 text-left"
            onMouseLeave={(e) => {
              if (pinned) return;
              // Leaving the panel back INTO the trigger keeps the
              // preview open (the wrapper's own hover takes over);
              // leaving it anywhere else closes the unpinned preview,
              // exactly as leaving the trigger always did.
              const next = e.relatedTarget;
              if (next instanceof Node && wrapperRef.current?.contains(next)) return;
              hide();
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <p className="truncate text-sm font-semibold text-neutral-900">
                  Why {mentor.matchScore}%?
                </p>
                <span
                  className={`shrink-0 rounded-full bg-neutral-900 px-2 py-0.5 text-[11px] font-semibold tabular-nums ${BAND_TEXT_ON_DARK_CLASS[scoreBand]}`}
                >
                  {mentor.matchScore}%
                </span>
              </div>
              <button
                type="button"
                aria-label="Close score breakdown"
                // mousedown preventDefault keeps focus on the trigger so the
                // trigger's blur handler cannot unmount the panel before
                // this click lands.
                onMouseDown={(e) => e.preventDefault()}
                onClick={hide}
                className="shrink-0 rounded-md p-1 text-neutral-400 outline-none hover:bg-neutral-100 hover:text-neutral-900 focus-visible:ring-2 focus-visible:ring-coral/50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* The 3 cards. The viewport clips the track (overflow
                hidden — a clip, not a scroller: there is no scrollbar
                anywhere in this panel) and its height is set to the
                active card's measured height, so the panel hugs the
                visible card with no dead space; the track slides by
                whole cards, top-aligned (items-start) so each card
                keeps its own height, and each card is exactly the
                viewport's width. */}
            <div
              ref={viewportRef}
              className="mt-3 overflow-hidden motion-safe:transition-[height] motion-safe:duration-300 motion-safe:ease-out"
              style={viewportHeight !== undefined ? { height: viewportHeight } : undefined}
            >
              <div
                className="flex items-start motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out"
                style={{ transform: `translateX(-${cardIndex * 100}%)` }}
              >
                <section
                  ref={(el) => {
                    cardRefs.current[0] = el;
                  }}
                  aria-label={`Card 1 of 3: ${hasBreakdown ? 'Strongest factors' : 'Score breakdown'}`}
                  className="w-full shrink-0"
                >
                  <p className={cardTitleClass}>
                    {hasBreakdown ? 'Strongest factors' : 'Score breakdown'}
                  </p>
                  {hasBreakdown && breakdown ? (
                    <div className="mt-2 space-y-2.5">
                      {strongestRows.map(renderBreakdownRow)}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs leading-relaxed text-neutral-600">
                      A score breakdown is unavailable for this recommendation.
                    </p>
                  )}
                </section>

                <section
                  ref={(el) => {
                    cardRefs.current[1] = el;
                  }}
                  aria-label={`Card 2 of 3: ${hasBreakdown ? 'Also counted' : 'Total score'}`}
                  className="w-full shrink-0"
                >
                  <p className={cardTitleClass}>
                    {hasBreakdown ? 'Also counted' : 'Total score'}
                  </p>
                  {hasBreakdown && breakdown && (
                    <div className="mt-2 space-y-2.5">
                      {remainingRows.map(renderBreakdownRow)}
                      {llmUsed && typeof breakdown.llmAdjustment === 'number' && (
                        <div className="rounded-lg bg-emerald-50 px-2 py-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-emerald-700">AI adjustment</span>
                            <span className="font-semibold tabular-nums text-emerald-700">
                              {formatSigned(breakdown.llmAdjustment)}
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-emerald-100">
                            <div
                              className="h-full rounded-full bg-emerald-500"
                              style={{
                                width: `${clampPct(
                                  (Math.abs(breakdown.llmAdjustment) / LLM_ADJUST_MAX) * 100,
                                )}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  <div
                    className={
                      hasBreakdown
                        ? 'mt-2.5 border-t border-neutral-100 pt-2.5'
                        : 'mt-2'
                    }
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-neutral-900">Total</span>
                      <span className={`font-semibold tabular-nums ${BAND_TEXT_CLASS[scoreBand]}`}>
                        {mentor.matchScore}/100
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-neutral-100">
                      <div
                        className={`h-full rounded-full ${BAND_BAR_CLASS[scoreBand]}`}
                        style={{ width: `${clampPct(mentor.matchScore)}%` }}
                      />
                    </div>
                  </div>
                </section>

                <section
                  ref={(el) => {
                    cardRefs.current[2] = el;
                  }}
                  aria-label="Card 3 of 3: The match in words"
                  className="w-full shrink-0"
                >
                  <p className={cardTitleClass}>The match in words</p>
                  {matchTypeLabel && (
                    <p className="mt-2 text-xs leading-relaxed text-neutral-600">
                      How this was ranked: {matchTypeLabel}
                    </p>
                  )}
                  {llmUsed ? (
                    <p className="mt-2 flex items-center gap-1.5 text-xs leading-relaxed text-emerald-700">
                      <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                      Ranked by AI for your profile.
                    </p>
                  ) : (
                    <p className="mt-2 text-xs leading-relaxed text-neutral-600">
                      AI re-ranking did not run for this recommendation.
                    </p>
                  )}

                  {matchReasons.length > 0 && (
                    <div className="mt-3 border-t border-neutral-100 pt-2.5">
                      <p className={cardTitleClass}>Match reasons</p>
                      <ul className="mt-1 space-y-1 text-xs leading-relaxed text-neutral-600">
                        {matchReasons.map((reason) => (
                          <li key={reason}>{reason}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="mt-3 border-t border-neutral-100 pt-2.5">
                    <p className={cardTitleClass}>Measured against your profile</p>
                    {!profileLoaded ? (
                      <p className="mt-1 text-xs leading-relaxed text-neutral-600">
                        Loading your profile…
                      </p>
                    ) : hasStudentProfile ? (
                      <ul className="mt-1 space-y-1 text-xs leading-relaxed text-neutral-600">
                        {studentBits.map((bit) => (
                          <li key={bit}>{bit}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-xs leading-relaxed text-neutral-600">
                        Based on limited profile information — your career profile is
                        empty, so this match could not be measured against your goals,
                        skills, or target role.
                      </p>
                    )}
                  </div>

                  {mentorBits.length > 0 && (
                    <div className="mt-3 border-t border-neutral-100 pt-2.5">
                      <p className={cardTitleClass}>Matched mentor</p>
                      <ul className="mt-1 space-y-1 text-xs leading-relaxed text-neutral-600">
                        {mentorBits.map((bit) => (
                          <li key={bit}>{bit}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between border-t border-neutral-100 pt-2.5">
              <button
                type="button"
                aria-label="Previous card"
                disabled={cardIndex === 0}
                // mousedown preventDefault, same as the X: keeps focus
                // where it is so the trigger's blur handler cannot
                // unmount the panel before this click lands.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setCardIndex((i) => Math.max(0, i - 1))}
                className="glass-thick rounded-full p-1.5 text-neutral-600 outline-none transition-colors hover:text-coral focus-visible:ring-2 focus-visible:ring-coral/50 disabled:pointer-events-none disabled:opacity-35"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="flex items-center gap-2" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className={`h-1.5 rounded-full transition-all ${
                      i === cardIndex ? 'w-4 bg-coral' : 'w-1.5 bg-neutral-300'
                    }`}
                  />
                ))}
                <span className="ml-1 text-[11px] tabular-nums text-neutral-500">
                  {cardIndex + 1} of 3
                </span>
              </div>
              <button
                type="button"
                aria-label="Next card"
                disabled={cardIndex === CARD_COUNT - 1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setCardIndex((i) => Math.min(CARD_COUNT - 1, i + 1))}
                className="glass-thick rounded-full p-1.5 text-neutral-600 outline-none transition-colors hover:text-coral focus-visible:ring-2 focus-visible:ring-coral/50 disabled:pointer-events-none disabled:opacity-35"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>,
          document.body,
        )}
    </span>
  );
}
