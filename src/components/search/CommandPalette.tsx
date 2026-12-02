'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  ArrowUp,
  ArrowUpRight,
  BarChart3,
  Bell,
  Briefcase,
  Calendar,
  CheckCircle,
  CheckSquare,
  ClipboardList,
  FileText,
  GraduationCap,
  HelpCircle,
  Layers,
  LayoutDashboard,
  Map as MapIcon,
  MessageSquare,
  Mic,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Target,
  UserCheck,
  UserCircle,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useUser } from '@/lib/mock-auth';
import {
  mentorshipService,
  mentorService,
  placementOfficerService,
  programmesService,
  qaService,
  studentPlacementsService,
  talksService,
  chatbotService,
} from '@/services/api';
import {
  GROUP_CAPS,
  OPEN_COMMAND_PALETTE_EVENT,
  aiItem,
  asArray,
  assembleGroups,
  dataGroupsForRole,
  flattenGroups,
  isCommandSearchShortcut,
  matchesQuery,
  mentorshipItem,
  mentorItem,
  moveActiveIndex,
  opportunityItem,
  pageItemsForRole,
  personName,
  programmeItem,
  questionItem,
  splitAiReplyBlocks,
  strongPageMatch,
  talkItem,
  type PaletteItem,
} from '@/lib/command-search';
import {
  DEFAULT_TYPING_SPEED_WPM,
  isTypingComplete,
  nextTypedLength,
  sanitizeTypingSpeedWpm,
  typingIntervalMs,
  visibleReplyText,
} from '@/lib/typewriter';

// ────────────────────────────────────────────────────────────────
// SPOTLIGHT COMMAND SEARCH — LIQUID GLASS (2026-12-02)
// The Cmd+K / Ctrl+K command space, re-presented to Somesh's
// macOS Siri / Spotlight "Liquid Glass" spec. Mounted once in
// AppLayout beside the ChatbotWidget — in-app, signed-in users
// only, same discipline as before. ALL behaviour from the Siri
// rebuild is preserved (role-scoped groups from the same reads,
// no-leak rules, the shortcut, the header pill, the AI via
// POST /chatbot/chat, the strongPageMatch redirect, the WPM
// word-by-word reveal); what changed is the presentation and
// animation layer, now a clean state machine:
//
//   closed → search → working → looking → answer → closing → closed
//
//  - SEARCH: the liquid-glass pill (520×60, radius 30) animates
//    in from blur(14px) / translateY(-10px) / scale(0.94). The
//    glass is the spec's: rgba(20,22,26,0.62), blur(32px)
//    saturate(180%), 1px rgba(255,255,255,0.16) border, inset
//    top highlight, deep ambient shadow (`.lg-surface` in
//    globals.css); every morph rides cubic-bezier(0.32,0.72,0,1).
//    Opening shows ONLY the bar + one quiet hint line — results
//    appear once the user types, in a SEPARATE liquid-glass
//    dropdown card (520 wide, radius 24) that unblurs and slides
//    down beneath the bar, topped by a [Search | Ask AI]
//    segmented control. The mic is REAL: where the browser
//    exposes the Web Speech API it dictates into the query (and
//    shows a listening state); where it doesn't, no mic renders
//    — never a dead icon.
//  - WORKING → LOOKING → ANSWER: submitting an AI ask collapses
//    the dropdown (blur-out, upward) while the shell morphs to a
//    compact pill (148×46, radius 23) with a glowing Siri orb +
//    "Working"; after ~1.2s it widens to 196×46 and the label
//    crossfades to a shimmering "Looking into it"; then the
//    shell morphs into the answer card (390×460, radius 28) and
//    the content fades/unblurs in after the expansion. The beats
//    are the sequence's own: a fast reply still waits for the
//    looking beat, a slow request holds in looking until it
//    resolves, and an error resolves into the answer card with
//    its honest text. Navigation results never enter this
//    sequence — Enter / double-click navigates and closes.
//  - CLOSING: Esc, an outside click, or the shortcut again runs
//    the exit (opacity 0, blur(14px), translateY(-10px),
//    scale(0.93)) and resets cleanly to the initial state.
//  - Follow-ups continue inside the answer card (history like
//    the ChatbotWidget: last 6 turns × 500 chars) and re-enter
//    working → looking → answer per ask. The newest answer
//    reveals word by word at the platform typing speed (WPM
//    from GET /chatbot/status, default 500); clicking it
//    completes it. Under prefers-reduced-motion every state
//    change is instant — no blur, scale, or shimmer — and the
//    sequence beats collapse to the request's real timing.
// ────────────────────────────────────────────────────────────────

const ICONS: Record<string, LucideIcon> = {
  LayoutDashboard,
  Users,
  Briefcase,
  GraduationCap,
  Target,
  Layers,
  Mic,
  HelpCircle,
  Map: MapIcon,
  MessageSquare,
  Bell,
  Calendar,
  UserCircle,
  Settings,
  CheckSquare,
  ShieldAlert,
  FileText,
  BarChart3,
  ClipboardList,
  UserCheck,
  CheckCircle,
  Sparkles,
  Search,
};

const CLIENT_LIST_GROUPS = ['programmes', 'talks', 'opportunities', 'mentorships'] as const;
type ClientListGroup = (typeof CLIENT_LIST_GROUPS)[number];

type Phase = 'closed' | 'search' | 'working' | 'looking' | 'answer' | 'closing';
type PaletteMode = 'search' | 'ask';

// The spec's shell geometry per state (px). The shell's width,
// height and border-radius are set from this table and morph on
// the spring curve (.lg-shell in globals.css).
const SHELL_GEOMETRY: Record<'search' | 'working' | 'looking' | 'answer', { width: number; height: number; radius: number }> = {
  search: { width: 520, height: 60, radius: 30 },
  working: { width: 148, height: 46, radius: 23 },
  looking: { width: 196, height: 46, radius: 23 },
  answer: { width: 390, height: 460, radius: 28 },
};

// The sequence's beats (ms): working shows for ~1.2s before the
// pill widens to looking; once looking has been seen, a waiting
// reply still lets it register for a beat before the answer.
const WORKING_BEAT_MS = 1200;
const LOOKING_MIN_MS = 350;
const CLOSE_MS = 280;
const DROPDOWN_OUT_MS = 220;

interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

type AskOutcome = { ok: true; reply: string } | { ok: false; message: string };

// Render one inline-formatted run: **bold** and `code` become
// React elements; everything else stays plain text.
function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={`${keyPrefix}-${i}`} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={`${keyPrefix}-${i}`}
          className="rounded bg-white/10 px-1 py-0.5 font-mono text-[0.85em] text-neutral-100"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={`${keyPrefix}-${i}`}>{part}</span>;
  });
}

export function CommandPalette() {
  const { user } = useUser();
  const router = useRouter();
  const role = user?.role;

  const [phase, setPhase] = useState<Phase>('closed');
  const [closingFrom, setClosingFrom] = useState<'search' | 'working' | 'looking' | 'answer'>('search');
  const [mode, setMode] = useState<PaletteMode>('search');
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [lists, setLists] = useState<Partial<Record<ClientListGroup, any[]>>>({});
  const [serverItems, setServerItems] = useState<{ mentors: PaletteItem[]; qa: PaletteItem[] }>({
    mentors: [],
    qa: [],
  });
  const [searching, setSearching] = useState(false);
  // The answer-card conversation (this palette open only).
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [followUp, setFollowUp] = useState('');
  const [askPending, setAskPending] = useState(false);
  // Whether the dropdown is playing its collapse-out animation
  // (it unmounts when the animation ends).
  const [dropdownOut, setDropdownOut] = useState(false);
  // Word-by-word reveal of the newest assistant turn.
  const [revealTurn, setRevealTurn] = useState<number | null>(null);
  const [revealedLength, setRevealedLength] = useState(0);
  // Typing speed (WPM) from the status read on open.
  const [typingWpm, setTypingWpm] = useState(DEFAULT_TYPING_SPEED_WPM);
  const [reducedMotion, setReducedMotion] = useState(false);
  // Dictation (Web Speech API): support is probed on open; the
  // mic renders only when the browser can actually listen.
  const [speechSupported, setSpeechSupported] = useState(false);
  const [listening, setListening] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const followUpRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const sheetBodyRef = useRef<HTMLDivElement>(null);
  const searchSeq = useRef(0);
  const phaseRef = useRef<Phase>('closed');
  phaseRef.current = phase;
  // Latest turns, for building follow-up history without stale
  // closures.
  const turnsRef = useRef<ChatTurn[]>([]);
  turnsRef.current = turns;
  const reducedMotionRef = useRef(false);
  reducedMotionRef.current = reducedMotion;
  // The ask sequence: a generation counter (closing or a newer
  // ask invalidates an in-flight one), its timers, the outcome
  // waiting on the beats, and when "looking" was first shown.
  const askSeqRef = useRef(0);
  const askTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const pendingOutcomeRef = useRef<AskOutcome | null>(null);
  const lookingAtRef = useRef<number | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recognitionRef = useRef<any>(null);

  const mounted = phase !== 'closed';
  // During closing, the shell keeps the geometry + content of
  // the state it is leaving.
  const visualPhase: 'search' | 'working' | 'looking' | 'answer' =
    phase === 'closing' ? closingFrom : phase === 'closed' ? 'search' : phase;

  const dataGroups = useMemo(() => dataGroupsForRole(role), [role]);

  const clearAskTimers = useCallback(() => {
    askTimersRef.current.forEach((t) => clearTimeout(t));
    askTimersRef.current = [];
  }, []);

  const stopDictation = useCallback(() => {
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.onresult = null;
        rec.onend = null;
        rec.onerror = null;
        rec.stop();
      } catch {
        /* already stopped */
      }
      recognitionRef.current = null;
    }
    setListening(false);
  }, []);

  // ── Opening: a clean reset, the client-side lists, the WPM ──
  const openPalette = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setQuery('');
    setActiveIndex(0);
    setMode('search');
    setServerItems({ mentors: [], qa: [] });
    setLists({});
    setTurns([]);
    setFollowUp('');
    setAskPending(false);
    setDropdownOut(false);
    setRevealTurn(null);
    setRevealedLength(0);
    const rm =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
        : false;
    setReducedMotion(rm);
    setSpeechSupported(
      typeof window !== 'undefined' &&
        (!!(window as any).SpeechRecognition || !!(window as any).webkitSpeechRecognition),
    );
    setPhase('search');
    // The typing speed rides on the status read the clients
    // already make; a failed read keeps the default.
    chatbotService
      .getStatus()
      .then((status) => {
        setTypingWpm(sanitizeTypingSpeedWpm((status as any)?.typingSpeedWpm));
      })
      .catch(() => {
        /* keep the default speed */
      });
    setTimeout(() => inputRef.current?.focus(), 40);
    if (!role) return;

    let cancelled = false;
    const load = async (group: ClientListGroup, fn: () => Promise<any>) => {
      try {
        const res = await fn();
        if (!cancelled) {
          setLists((prev) => ({ ...prev, [group]: asArray(res) }));
        }
      } catch {
        // A failed list read simply yields no rows for that group —
        // the group's own page surfaces the error, like the bell.
      }
    };
    if (dataGroups.includes('programmes')) void load('programmes', () => programmesService.list());
    if (dataGroups.includes('talks')) void load('talks', () => talksService.list());
    if (dataGroups.includes('mentorships'))
      void load('mentorships', () => mentorshipService.getActiveMentorships());
    if (dataGroups.includes('opportunities')) {
      if (role === 'PLACEMENT_OFFICER') {
        void load('opportunities', () => placementOfficerService.getOpportunities(1, 50));
      } else {
        void load('opportunities', () => studentPlacementsService.getOpportunities());
      }
    }
    return () => {
      cancelled = true;
    };
  }, [role, dataGroups]);

  // ── Closing: the exit move, then a clean reset ───────────────
  const requestClose = useCallback(() => {
    const current = phaseRef.current;
    if (current === 'closed' || current === 'closing') return;
    // An in-flight ask must not land after the palette closes.
    askSeqRef.current += 1;
    clearAskTimers();
    pendingOutcomeRef.current = null;
    stopDictation();
    setClosingFrom(current);
    setPhase('closing');
    closeTimerRef.current = setTimeout(
      () => {
        closeTimerRef.current = null;
        setPhase('closed');
        setAskPending(false);
        setDropdownOut(false);
      },
      reducedMotionRef.current ? 30 : CLOSE_MS,
    );
  }, [clearAskTimers, stopDictation]);

  // ── The shortcut: Cmd+K / Ctrl+K toggles, from anywhere ──────
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!isCommandSearchShortcut(e)) return;
      if (e.repeat) return;
      e.preventDefault();
      if (phaseRef.current === 'closed') {
        openPalette();
      } else {
        requestClose();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [openPalette, requestClose]);

  // ── The header search button asks us to open ─────────────────
  useEffect(() => {
    const handler = () => {
      if (phaseRef.current === 'closed') openPalette();
    };
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, handler);
    return () => window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, handler);
  }, [openPalette]);

  // Never leave dictation running after unmount.
  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      clearAskTimers();
      const rec = recognitionRef.current;
      if (rec) {
        try {
          rec.stop();
        } catch {
          /* already stopped */
        }
      }
    };
  }, [clearAskTimers]);

  // Focus the follow-up input once the answer content is in.
  useEffect(() => {
    if (phase === 'answer' && !askPending) {
      const t = setTimeout(() => followUpRef.current?.focus(), 380);
      return () => clearTimeout(t);
    }
  }, [phase, askPending]);

  // Returning to search (the answer card's X) refocuses the bar.
  const prevPhaseRef = useRef<Phase>('closed');
  useEffect(() => {
    const prev = prevPhaseRef.current;
    prevPhaseRef.current = phase;
    if (phase === 'search' && prev === 'answer') {
      const t = setTimeout(() => inputRef.current?.focus(), 60);
      return () => clearTimeout(t);
    }
    if (phase === 'working') {
      inputRef.current?.blur();
    }
  }, [phase]);

  // ── Server-searched groups (mentors, Q&A), debounced ─────────
  useEffect(() => {
    if (!mounted || !role) return;
    const q = query.trim();
    if (!q) {
      setServerItems({ mentors: [], qa: [] });
      setSearching(false);
      return;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    const t = setTimeout(async () => {
      const next: { mentors: PaletteItem[]; qa: PaletteItem[] } = { mentors: [], qa: [] };
      if (dataGroups.includes('mentors')) {
        try {
          const res = await mentorService.searchMentors(q);
          next.mentors = asArray(res).slice(0, GROUP_CAPS.mentors).map(mentorItem);
        } catch {
          next.mentors = [];
        }
      }
      if (dataGroups.includes('qa')) {
        try {
          const res = await qaService.listQuestions({ search: q });
          next.qa = asArray(res)
            .slice(0, GROUP_CAPS.qa)
            .map((row) => questionItem(role, row));
        } catch {
          next.qa = [];
        }
      }
      if (searchSeq.current === seq) {
        setServerItems(next);
        setSearching(false);
      }
    }, 220);
    return () => clearTimeout(t);
  }, [mounted, role, query, dataGroups]);

  // ── Assemble the visible groups ──────────────────────────────
  // NEW DEFAULT: with no query there are NO groups at all — the
  // palette shows just the bar and one hint line. In Ask AI mode
  // the dropdown's only row is the ask itself.
  const groups = useMemo(() => {
    if (!role || !query.trim()) return [];
    const q = query;
    if (mode === 'ask') return assembleGroups({ ai: [aiItem(q)] });
    const byGroup: Partial<Record<string, PaletteItem[]>> = {
      pages: pageItemsForRole(role, q),
    };
    if (dataGroups.includes('mentors')) byGroup.mentors = serverItems.mentors;
    if (dataGroups.includes('qa')) byGroup.qa = serverItems.qa;
    if (dataGroups.includes('programmes')) {
      byGroup.programmes = (lists.programmes || [])
        .filter((p) => matchesQuery(q, p?.title, p?.description))
        .slice(0, GROUP_CAPS.programmes)
        .map((p) => programmeItem(role, p));
    }
    if (dataGroups.includes('talks')) {
      byGroup.talks = (lists.talks || [])
        .filter((t) => matchesQuery(q, t?.title, t?.host?.name))
        .slice(0, GROUP_CAPS.talks)
        .map((t) => talkItem(role, t));
    }
    if (dataGroups.includes('opportunities')) {
      byGroup.opportunities = (lists.opportunities || [])
        .filter((o) => matchesQuery(q, o?.title, o?.company))
        .slice(0, GROUP_CAPS.opportunities)
        .map((o) => opportunityItem(role, o));
    }
    if (dataGroups.includes('mentorships')) {
      byGroup.mentorships = (lists.mentorships || [])
        .filter((m) =>
          matchesQuery(q, personName(role === 'MENTOR' ? m?.student : m?.mentor)),
        )
        .slice(0, GROUP_CAPS.mentorships)
        .map((m) => mentorshipItem(role, m));
    }
    byGroup.ai = [aiItem(q)];
    return assembleGroups(byGroup as any);
  }, [role, query, mode, dataGroups, lists, serverItems]);

  const flat = useMemo(() => flattenGroups(groups), [groups]);
  const indexByKey = useMemo(() => {
    const map = new Map<string, number>();
    flat.forEach((item, i) => map.set(item.key, i));
    return map;
  }, [flat]);

  // The AI redirect candidates: for the typed query (panel) and
  // for the latest question asked in the answer card.
  const redirectPage = useMemo(
    () => (query.trim() ? strongPageMatch(role, query) : null),
    [role, query],
  );
  const latestQuestion = useMemo(() => {
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i].role === 'user') return turns[i].content;
    }
    return '';
  }, [turns]);
  const sheetRedirectPage = useMemo(
    () => (latestQuestion ? strongPageMatch(role, latestQuestion) : null),
    [role, latestQuestion],
  );

  // Keep the highlight in range and in view.
  useEffect(() => {
    if (activeIndex > flat.length - 1) setActiveIndex(0);
  }, [flat, activeIndex]);
  useEffect(() => {
    if (!mounted || visualPhase !== 'search') return;
    const item = flat[activeIndex];
    if (!item || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-palette-key="${CSS.escape(item.key)}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [mounted, visualPhase, flat, activeIndex]);

  // ── Word-by-word reveal (answer card) ────────────────────────
  const revealContent =
    revealTurn !== null && turns[revealTurn]?.role === 'assistant'
      ? turns[revealTurn].content
      : null;

  useEffect(() => {
    if (revealTurn === null || revealContent === null) return;
    if (isTypingComplete(revealedLength, revealContent.length)) {
      setRevealTurn(null);
      return;
    }
    const timer = setTimeout(() => {
      setRevealedLength((n) => nextTypedLength(n, revealContent));
    }, typingIntervalMs(typingWpm));
    return () => clearTimeout(timer);
  }, [revealTurn, revealContent, revealedLength, typingWpm]);

  const completeReveal = useCallback(() => {
    if (revealTurn !== null && revealContent !== null) {
      setRevealedLength(revealContent.length);
      setRevealTurn(null);
    }
  }, [revealTurn, revealContent]);

  // Keep the answer body scrolled to the newest content.
  useEffect(() => {
    const el = sheetBodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, revealedLength, askPending, phase]);

  const goToPage = useCallback(
    (href: string) => {
      // Navigation never enters the working sequence: the
      // palette closes (through the closing move) and the
      // router moves.
      requestClose();
      router.push(href);
    },
    [requestClose, router],
  );

  // ── The ask sequence: working → looking → answer ─────────────
  // Applies the waiting outcome once "looking" has been seen
  // (and, for a fast reply, has registered for a beat). Errors
  // land in the answer card too, with their honest text, in
  // full, immediately.
  const finishAskRef = useRef<(seq: number) => void>(() => {});
  finishAskRef.current = (seq: number) => {
    if (askSeqRef.current !== seq) return;
    const outcome = pendingOutcomeRef.current;
    if (!outcome) return;
    if (lookingAtRef.current === null) return; // the looking beat comes first
    const apply = () => {
      if (askSeqRef.current !== seq) return;
      pendingOutcomeRef.current = null;
      if (outcome.ok) {
        setTurns((prev) => {
          const next = [...prev, { role: 'assistant' as const, content: outcome.reply }];
          if (!reducedMotionRef.current) {
            setRevealTurn(next.length - 1);
            setRevealedLength(0);
          } else {
            setRevealTurn(null);
          }
          return next;
        });
      } else {
        setTurns((prev) => [...prev, { role: 'assistant', content: outcome.message }]);
        setRevealTurn(null);
      }
      setAskPending(false);
      setPhase('answer');
    };
    const elapsed = Date.now() - lookingAtRef.current;
    const minLooking = reducedMotionRef.current ? 0 : LOOKING_MIN_MS;
    if (elapsed >= minLooking) {
      apply();
    } else {
      askTimersRef.current.push(setTimeout(apply, minLooking - elapsed));
    }
  };

  const runAsk = useCallback(
    async (rawText: string) => {
      const text = (rawText || '').trim();
      if (!text || askPending) return;
      const seq = ++askSeqRef.current;
      clearAskTimers();
      pendingOutcomeRef.current = null;
      lookingAtRef.current = null;
      stopDictation();
      // History from the turns BEFORE this question, widget-style:
      // the last 6 turns, each capped at 500 chars. The first ask
      // of a palette open passes no history, like the first build.
      const history = turnsRef.current
        .slice(-6)
        .map((turn) => ({ role: turn.role, content: turn.content.slice(0, 500) }));
      setTurns((prev) => [...prev, { role: 'user', content: text }]);
      setAskPending(true);
      // From search, the dropdown blurs out and collapses upward
      // while the shell morphs to the Working pill.
      if (phaseRef.current === 'search') {
        setDropdownOut(true);
        askTimersRef.current.push(
          setTimeout(() => setDropdownOut(false), DROPDOWN_OUT_MS + 40),
        );
      }
      setPhase('working');
      // Beat 1 → 2: after ~1.2s the pill widens to "Looking into
      // it" (instantly, under reduced motion — the beats collapse
      // to the request's real timing).
      askTimersRef.current.push(
        setTimeout(
          () => {
            if (askSeqRef.current !== seq) return;
            if (phaseRef.current === 'working') setPhase('looking');
            if (lookingAtRef.current === null) lookingAtRef.current = Date.now();
            finishAskRef.current(seq);
          },
          reducedMotionRef.current ? 0 : WORKING_BEAT_MS,
        ),
      );
      try {
        const res = await chatbotService.sendMessage(
          text,
          history.length > 0 ? history : undefined,
        );
        if (askSeqRef.current !== seq) return;
        const reply =
          typeof (res as any)?.reply === 'string' && (res as any).reply
            ? (res as any).reply
            : 'Mentorly AI did not return a reply. Please try again.';
        pendingOutcomeRef.current = { ok: true, reply };
      } catch (err: any) {
        if (askSeqRef.current !== seq) return;
        pendingOutcomeRef.current = {
          ok: false,
          message: err?.message || 'Mentorly AI could not be reached. Please try again.',
        };
      }
      finishAskRef.current(seq);
    },
    [askPending, clearAskTimers, stopDictation],
  );

  const submitFollowUp = useCallback(() => {
    const text = followUp;
    setFollowUp('');
    void runAsk(text);
  }, [followUp, runAsk]);

  const activate = useCallback(
    (item: PaletteItem | undefined) => {
      if (!item) return;
      if (item.group === 'ai') {
        void runAsk(query);
        return;
      }
      if (item.href) goToPage(item.href);
    },
    [goToPage, query, runAsk],
  );

  const switchMode = useCallback((next: PaletteMode) => {
    setMode(next);
    setActiveIndex(0);
  }, []);

  // ── Dictation: the mic is real (Web Speech API) ──────────────
  const toggleDictation = useCallback(() => {
    if (listening) {
      stopDictation();
      return;
    }
    const Ctor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.lang = (navigator as any)?.language || 'en-US';
      rec.interimResults = true;
      rec.continuous = false;
      rec.onresult = (event: any) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0]?.transcript || '';
        }
        setQuery(transcript);
        setActiveIndex(0);
      };
      rec.onend = () => {
        if (recognitionRef.current === rec) {
          recognitionRef.current = null;
          setListening(false);
        }
      };
      rec.onerror = () => {
        if (recognitionRef.current === rec) {
          recognitionRef.current = null;
          setListening(false);
        }
      };
      recognitionRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  }, [listening, stopDictation]);

  // ── Keyboard while open: arrows move, Enter opens, Esc closes ─
  useEffect(() => {
    if (!mounted) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        requestClose();
        return;
      }
      if (phaseRef.current !== 'search') return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => moveActiveIndex(i, 1, flat.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => moveActiveIndex(i, -1, flat.length));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        activate(flat[activeIndex]);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  if (!user || phase === 'closed') return null;

  const hasQuery = !!query.trim();
  const hasNonAiResults = flat.some((i) => i.group !== 'ai');
  const showNoResults =
    mode === 'search' && hasQuery && !searching && !hasNonAiResults;
  const geo = SHELL_GEOMETRY[visualPhase];
  const showDropdown =
    (visualPhase === 'search' && hasQuery) || dropdownOut;

  const renderRow = (item: PaletteItem) => {
    const idx = indexByKey.get(item.key) ?? 0;
    const active = idx === activeIndex;
    const Icon = ICONS[item.icon] || Search;
    return (
      <button
        key={item.key}
        type="button"
        data-palette-key={item.key}
        aria-selected={active}
        onMouseEnter={() => setActiveIndex(idx)}
        onClick={() => setActiveIndex(idx)}
        onDoubleClick={() => activate(item)}
        className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors ${
          active ? 'bg-white/[0.08]' : ''
        }`}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-white/[0.08] text-neutral-200 ring-1 ring-white/10">
          <Icon className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-white">
            {item.title}
          </span>
          {item.subtitle && (
            <span className="block truncate text-[13px] text-white/45">
              {item.subtitle}
            </span>
          )}
        </span>
        {active && (
          <span className="shrink-0 text-[11px] font-medium text-white/40">
            {item.group === 'ai' ? 'Ask' : 'Open'}
          </span>
        )}
      </button>
    );
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100]"
      role="dialog"
      aria-modal="true"
      aria-label="Search or ask Mentorly AI"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/45 backdrop-blur-[6px]"
        onClick={requestClose}
      />
      <div className="pointer-events-none absolute inset-x-0 top-[14vh] flex flex-col items-center px-4">
        <div
          className={`pointer-events-auto flex flex-col items-center ${
            phase === 'closing' ? 'lg-close' : ''
          }`}
        >
          {/* ── The morphing shell ─────────────────────────── */}
          <div
            data-phase={phase}
            className="lg-shell lg-surface lg-open relative overflow-hidden"
            style={{
              width: geo.width,
              height: geo.height,
              borderRadius: geo.radius,
              maxWidth: 'calc(100vw - 2rem)',
            }}
          >
            {/* Search layer: the pill bar's input row. */}
            <div
              className="lg-layer absolute inset-0 flex items-center gap-2 pl-6 pr-3"
              style={{
                opacity: visualPhase === 'search' ? 1 : 0,
                pointerEvents: visualPhase === 'search' ? 'auto' : 'none',
              }}
              aria-hidden={visualPhase !== 'search'}
            >
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                placeholder="Search or Ask"
                aria-label="Search or ask"
                autoComplete="off"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent text-[17px] text-white placeholder:text-white/40 focus:outline-none"
              />
              {hasQuery && (
                <button
                  type="button"
                  onClick={() => void runAsk(query)}
                  className="hidden shrink-0 items-center text-[15px] text-white/45 transition-colors hover:text-white/75 sm:block"
                  aria-label="Ask Mentorly AI"
                >
                  — Ask Mentorly AI
                </button>
              )}
              {speechSupported && (
                <button
                  type="button"
                  onClick={toggleDictation}
                  aria-label={listening ? 'Stop dictation' : 'Dictate search'}
                  aria-pressed={listening}
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/60 transition-colors hover:bg-white/10 hover:text-white ${
                    listening ? 'lg-mic-live' : ''
                  }`}
                >
                  <Mic className="h-[18px] w-[18px]" />
                </button>
              )}
              {hasQuery && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/50 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Status layer: the Siri orb + Working / Looking
                into it, crossfading inside the compact pill. */}
            <div
              className="lg-layer absolute inset-0 flex items-center justify-center gap-2.5"
              style={{
                opacity: visualPhase === 'working' || visualPhase === 'looking' ? 1 : 0,
                pointerEvents: 'none',
              }}
              role="status"
              aria-hidden={visualPhase !== 'working' && visualPhase !== 'looking'}
            >
              <span className="lg-orb-wrap flex shrink-0 items-center justify-center">
                <span className="lg-orb block h-[18px] w-[18px] rounded-full" aria-hidden="true" />
              </span>
              <span className="relative text-[13.5px] font-medium leading-none">
                <span
                  className="lg-layer inline-block"
                  style={{ opacity: visualPhase === 'working' ? 1 : 0 }}
                >
                  Working
                </span>
                <span
                  className="lg-layer lg-shimmer absolute inset-0 flex items-center justify-center whitespace-nowrap"
                  style={{ opacity: visualPhase === 'looking' ? 1 : 0 }}
                  aria-hidden={visualPhase !== 'looking'}
                >
                  Looking into it
                </span>
              </span>
            </div>

            {/* Answer layer: header, conversation, follow-up
                footer — fades/unblurs in after the shell has
                expanded (`.lg-answer-in` carries the delay). */}
            <div
              className={`lg-layer absolute inset-0 flex flex-col ${
                phase === 'answer' ? 'lg-answer-in' : ''
              }`}
              style={{
                opacity: visualPhase === 'answer' ? 1 : 0,
                pointerEvents: visualPhase === 'answer' ? 'auto' : 'none',
              }}
              aria-hidden={visualPhase !== 'answer'}
            >
              <div className="flex items-start justify-between gap-3 px-5 pt-4">
                <button
                  type="button"
                  onClick={() => setPhase('search')}
                  aria-label="Back to search"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-neutral-300 transition-colors hover:bg-white/[0.14] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
                {latestQuestion && (
                  <span className="max-w-[70%] truncate rounded-full bg-white/[0.08] px-3 py-1.5 text-[12px] text-neutral-300 ring-1 ring-white/10">
                    {latestQuestion}
                  </span>
                )}
              </div>

              <div ref={sheetBodyRef} className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
                <div className="space-y-5">
                  {turns.map((turn, i) => {
                    if (turn.role === 'user') {
                      return (
                        <div key={i} className="flex justify-end">
                          <p className="max-w-[85%] rounded-3xl rounded-br-lg bg-white/[0.09] px-4 py-2.5 text-[15px] text-white">
                            {turn.content}
                          </p>
                        </div>
                      );
                    }
                    const isRevealing = revealTurn === i;
                    const shown = isRevealing
                      ? visibleReplyText(turn.content, revealedLength, true)
                      : turn.content;
                    const blocks = splitAiReplyBlocks(shown);
                    const isLatestAssistant = i === turns.length - 1;
                    return (
                      <div key={i}>
                        <div
                          onClick={isRevealing ? completeReveal : undefined}
                          className={isRevealing ? 'cursor-pointer' : undefined}
                          title={isRevealing ? 'Click to show the full answer' : undefined}
                        >
                          {blocks.map((block, bi) => {
                            if (block.kind === 'heading') {
                              return (
                                <h3
                                  key={bi}
                                  className="mb-2 mt-4 text-[16px] font-semibold text-white first:mt-0"
                                >
                                  {renderInline(block.text, `h${i}-${bi}`)}
                                </h3>
                              );
                            }
                            if (block.kind === 'list') {
                              return (
                                <ul
                                  key={bi}
                                  className="mb-3 list-disc space-y-1 pl-5 text-[15px] leading-relaxed text-neutral-200"
                                >
                                  {block.items.map((itemText, ii) => (
                                    <li key={ii}>{renderInline(itemText, `l${i}-${bi}-${ii}`)}</li>
                                  ))}
                                </ul>
                              );
                            }
                            if (block.kind === 'code') {
                              return (
                                <pre
                                  key={bi}
                                  className="mb-3 overflow-x-auto rounded-2xl bg-black/60 p-4 font-mono text-[13px] leading-relaxed text-neutral-100 ring-1 ring-white/10"
                                >
                                  {block.text}
                                </pre>
                              );
                            }
                            return (
                              <p
                                key={bi}
                                className="mb-3 whitespace-pre-wrap text-[15px] leading-relaxed text-neutral-200"
                              >
                                {renderInline(block.text, `p${i}-${bi}`)}
                              </p>
                            );
                          })}
                          {isRevealing && (
                            <span className="text-[12px] text-white/40">Tap to show all</span>
                          )}
                        </div>
                        {isLatestAssistant && sheetRedirectPage && (
                          <button
                            type="button"
                            onClick={() => goToPage(sheetRedirectPage.href)}
                            className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-[13px] font-semibold text-black transition-colors hover:bg-neutral-200"
                          >
                            Go to {sheetRedirectPage.title}
                            <ArrowUpRight className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <form
                className="px-5 pb-5 pt-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitFollowUp();
                }}
              >
                <div className="flex h-12 items-center gap-2 rounded-full bg-white/[0.07] pl-5 pr-1.5 ring-1 ring-white/12">
                  <input
                    ref={followUpRef}
                    value={followUp}
                    onChange={(e) => setFollowUp(e.target.value)}
                    placeholder="Ask Mentorly AI"
                    aria-label="Ask Mentorly AI a follow-up"
                    className="min-w-0 flex-1 bg-transparent text-[15px] text-white placeholder:text-white/40 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!followUp.trim() || askPending}
                    aria-label="Send follow-up"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-black transition-opacity disabled:opacity-30"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* Default state: one quiet hint line, nothing else. */}
          {visualPhase === 'search' && !hasQuery && (
            <p className="mt-4 text-center text-[13px] text-white/50">
              Search pages and people, or ask Mentorly AI anything.
            </p>
          )}

          {/* ── The suggestions dropdown: a separate card ── */}
          {showDropdown && (
            <div
              className={`lg-surface mt-3 w-[520px] max-w-full overflow-hidden ${
                dropdownOut ? 'lg-dropdown-out' : 'lg-dropdown-in'
              }`}
              style={{ borderRadius: 24 }}
            >
              {/* [Search | Ask AI] segmented control */}
              <div className="px-4 pt-3">
                <div className="lg-segmented flex rounded-full p-1" role="tablist" aria-label="Palette mode">
                  <button
                    type="button"
                    role="tab"
                    data-mode="search"
                    data-active={mode === 'search'}
                    aria-selected={mode === 'search'}
                    onClick={() => switchMode('search')}
                    className="flex-1 rounded-full py-1.5 text-[13px] font-medium"
                  >
                    Search
                  </button>
                  <button
                    type="button"
                    role="tab"
                    data-mode="ask"
                    data-active={mode === 'ask'}
                    aria-selected={mode === 'ask'}
                    onClick={() => switchMode('ask')}
                    className="flex-1 rounded-full py-1.5 text-[13px] font-medium"
                  >
                    Ask AI
                  </button>
                </div>
              </div>

              {mode === 'ask' ? (
                <div className="px-2 py-2">
                  {flat.map((item) => renderRow(item))}
                  <p className="px-3 pb-2 pt-1 text-[12px] text-white/40">
                    Mentorly AI answers from your own Mentorly data — press Enter to ask.
                  </p>
                </div>
              ) : (
                <>
                  {redirectPage && (
                    <button
                      type="button"
                      onClick={() => goToPage(redirectPage.href)}
                      className="mt-2 flex w-full items-center gap-3 border-b border-white/[0.07] px-5 py-3 text-left transition-colors hover:bg-white/[0.06]"
                    >
                      <Sparkles className="h-4 w-4 shrink-0 text-neutral-300" />
                      <span className="min-w-0 flex-1 truncate text-sm text-neutral-300">
                        Looking for the{' '}
                        <span className="font-semibold text-white">{redirectPage.title}</span>{' '}
                        page?
                      </span>
                      <span className="flex shrink-0 items-center gap-1 rounded-full bg-white px-3 py-1 text-[12px] font-semibold text-black">
                        Go to {redirectPage.title}
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </span>
                    </button>
                  )}
                  <div ref={listRef} className="max-h-[46vh] overflow-y-auto py-2">
                    {showNoResults && (
                      <p className="px-5 pb-1 pt-2 text-sm text-white/50">
                        No results for “{query.trim()}” — you can still ask Mentorly AI below.
                      </p>
                    )}
                    {searching && !hasNonAiResults && !showNoResults && (
                      <p className="px-5 pb-1 pt-2 text-sm text-white/40" role="status">
                        Searching…
                      </p>
                    )}
                    {groups.map((group) => (
                      <div key={group.id} className="px-2 py-1">
                        <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/40">
                          {group.label}
                        </p>
                        {group.items.map((item) => renderRow(item))}
                      </div>
                    ))}
                  </div>
                  <p className="border-t border-white/[0.07] px-5 py-2.5 text-[11px] text-white/40">
                    Click selects · Enter or double-click opens · Esc closes
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
