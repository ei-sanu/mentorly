// ────────────────────────────────────────────────────────────────
// SPOTLIGHT COMMAND SEARCH (2026-12-02)
// The data + rules behind the Cmd+K / Ctrl+K command palette
// (components/search/CommandPalette.tsx). Everything here is pure
// and framework-free so the check suite can exercise it directly.
//
// Honesty rules, same as the rest of the platform:
//  - Results come ONLY from the list reads the signed-in role
//    already has (the component calls the existing services; this
//    module only shapes what they return). A role never sees a
//    group its endpoints don't serve — see dataGroupsForRole.
//  - Every record result navigates to a route that already exists
//    (the same hrefs the list pages themselves build).
//  - The PAGES group mirrors sidebar.tsx's per-role nav lists
//    (title + href, in sidebar order); the check suite diffs the
//    two so they cannot drift apart silently.
// ────────────────────────────────────────────────────────────────

export const OPEN_COMMAND_PALETTE_EVENT = 'mentorly:open-command-palette';

/** Ask the mounted palette to open (the header search button). */
export function openCommandPalette(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(OPEN_COMMAND_PALETTE_EVENT));
  }
}

/**
 * The one shortcut rule: Cmd+K or Ctrl+K, with no Alt and no Shift
 * (Shift+Cmd+K and friends belong to the browser / other tools and
 * are left alone). Works from anywhere — including while typing in
 * an input — because the palette is the platform's search.
 */
export function isCommandSearchShortcut(e: {
  key?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}): boolean {
  if (!e || typeof e.key !== 'string') return false;
  if (!e.metaKey && !e.ctrlKey) return false;
  if (e.altKey || e.shiftKey) return false;
  return e.key.toLowerCase() === 'k';
}

export const ROLE_SEGMENTS: Record<string, string> = {
  STUDENT: 'student',
  MENTOR: 'mentor',
  ADMIN: 'admin',
  ALUMNI_OFFICER: 'alumni-officer',
  PLACEMENT_OFFICER: 'placement-officer',
};

export function roleSegment(role: string | undefined): string | null {
  if (!role) return null;
  return ROLE_SEGMENTS[role] ?? null;
}

// ── Pages group ─────────────────────────────────────────────────
// Mirrors sidebar.tsx exactly (title, href, sidebar order). The
// icon is the sidebar's lucide icon name; the component maps names
// to components.

export interface PageEntry {
  title: string;
  href: string;
  icon: string;
}

export const PAGE_ITEMS_BY_ROLE: Record<string, PageEntry[]> = {
  STUDENT: [
    { title: 'Dashboard', href: '/app/student/dashboard', icon: 'LayoutDashboard' },
    { title: 'Find Mentors', href: '/app/student/mentors', icon: 'Users' },
    { title: 'My Requests', href: '/app/student/requests', icon: 'Briefcase' },
    { title: 'My Mentorships', href: '/app/student/mentorships', icon: 'GraduationCap' },
    { title: 'Placements', href: '/app/student/placements', icon: 'Target' },
    { title: 'Programmes', href: '/app/student/programmes', icon: 'Layers' },
    { title: 'Talks', href: '/app/student/talks', icon: 'Mic' },
    { title: 'Q&A Board', href: '/app/student/qa', icon: 'HelpCircle' },
    { title: 'Roadmap', href: '/app/student/roadmap', icon: 'Map' },
    { title: 'Messages', href: '/app/student/messages', icon: 'MessageSquare' },
    { title: 'Notifications', href: '/app/student/notifications', icon: 'Bell' },
    { title: 'Calendar', href: '/app/student/calendar', icon: 'Calendar' },
    { title: 'Profile', href: '/app/student/profile', icon: 'UserCircle' },
    { title: 'Settings', href: '/app/student/settings', icon: 'Settings' },
  ],
  MENTOR: [
    { title: 'Dashboard', href: '/app/mentor/dashboard', icon: 'LayoutDashboard' },
    { title: 'Requests', href: '/app/mentor/requests', icon: 'Briefcase' },
    { title: 'My Mentees', href: '/app/mentor/mentees', icon: 'Users' },
    { title: 'Programmes', href: '/app/mentor/programmes', icon: 'Layers' },
    { title: 'Talks', href: '/app/mentor/talks', icon: 'Mic' },
    { title: 'Q&A Board', href: '/app/mentor/qa', icon: 'HelpCircle' },
    { title: 'Availability', href: '/app/mentor/availability', icon: 'Calendar' },
    { title: 'Capacity', href: '/app/mentor/capacity', icon: 'CheckSquare' },
    { title: 'Messages', href: '/app/mentor/messages', icon: 'MessageSquare' },
    { title: 'Notifications', href: '/app/mentor/notifications', icon: 'Bell' },
    { title: 'Calendar', href: '/app/mentor/calendar', icon: 'Calendar' },
    { title: 'Profile', href: '/app/mentor/profile', icon: 'UserCircle' },
    { title: 'Settings', href: '/app/mentor/settings', icon: 'Settings' },
  ],
  ADMIN: [
    { title: 'Dashboard', href: '/app/admin/dashboard', icon: 'LayoutDashboard' },
    { title: 'Users', href: '/app/admin/users', icon: 'Users' },
    { title: 'Verification', href: '/app/admin/verification', icon: 'ShieldAlert' },
    { title: 'Mentorship', href: '/app/admin/mentorships', icon: 'FileText' },
    { title: 'AI Matching', href: '/app/admin/matching', icon: 'Target' },
    { title: 'Programmes', href: '/app/admin/programmes', icon: 'Layers' },
    { title: 'Talks', href: '/app/admin/talks', icon: 'Mic' },
    { title: 'Q&A Board', href: '/app/admin/qa', icon: 'HelpCircle' },
    { title: 'Analytics', href: '/app/admin/analytics', icon: 'BarChart3' },
    { title: 'Notifications', href: '/app/admin/notifications', icon: 'Bell' },
    { title: 'Audit Logs', href: '/app/admin/audit-logs', icon: 'ClipboardList' },
    { title: 'System Settings', href: '/app/admin/settings', icon: 'Settings' },
  ],
  ALUMNI_OFFICER: [
    { title: 'Dashboard', href: '/app/alumni-officer/dashboard', icon: 'LayoutDashboard' },
    { title: 'Alumni', href: '/app/alumni-officer/alumni', icon: 'Users' },
    { title: 'Mentors', href: '/app/alumni-officer/mentors', icon: 'UserCheck' },
    { title: 'Mentorship', href: '/app/alumni-officer/mentorships', icon: 'CheckCircle' },
    { title: 'Notifications', href: '/app/alumni-officer/notifications', icon: 'Bell' },
  ],
  PLACEMENT_OFFICER: [
    { title: 'Dashboard', href: '/app/placement-officer/dashboard', icon: 'LayoutDashboard' },
    { title: 'Students', href: '/app/placement-officer/students', icon: 'Users' },
    { title: 'Opportunities', href: '/app/placement-officer/opportunities', icon: 'Briefcase' },
    { title: 'Placements', href: '/app/placement-officer/placements', icon: 'FileText' },
    { title: 'Programmes', href: '/app/placement-officer/programmes', icon: 'Layers' },
    { title: 'Talks', href: '/app/placement-officer/talks', icon: 'Mic' },
    { title: 'Q&A Board', href: '/app/placement-officer/qa', icon: 'HelpCircle' },
    { title: 'AI Insights', href: '/app/placement-officer/ai-insights', icon: 'Sparkles' },
    { title: 'Analytics', href: '/app/placement-officer/analytics', icon: 'BarChart3' },
    { title: 'Notifications', href: '/app/placement-officer/notifications', icon: 'Bell' },
  ],
};

// ── Groups ──────────────────────────────────────────────────────

export type SearchGroupId =
  | 'pages'
  | 'mentors'
  | 'programmes'
  | 'talks'
  | 'qa'
  | 'opportunities'
  | 'mentorships'
  | 'ai';

export const GROUP_LABELS: Record<SearchGroupId, string> = {
  pages: 'Pages',
  mentors: 'Mentors',
  programmes: 'Programmes',
  talks: 'Talks',
  qa: 'Q&A',
  opportunities: 'Opportunities',
  mentorships: 'My Mentorships',
  ai: 'Mentorly AI',
};

/** Fixed on-screen order of the groups (Pages first, AI last). */
export const GROUP_ORDER: SearchGroupId[] = [
  'pages',
  'mentors',
  'programmes',
  'talks',
  'qa',
  'opportunities',
  'mentorships',
  'ai',
];

export const GROUP_CAPS: Record<SearchGroupId, number> = {
  pages: 6,
  mentors: 5,
  programmes: 5,
  talks: 5,
  qa: 5,
  opportunities: 5,
  mentorships: 5,
  ai: 1,
};

/**
 * Which DATA groups a role may see — each entry is an existing
 * list read plus an existing page to land on:
 *  - mentors:       mentorService.searchMentors (student discovery)
 *  - programmes:    programmesService.list (all four roles below
 *                   have programme pages; alumni officers do not)
 *  - talks:         talksService.list (same four; alumni officers
 *                   have no talks pages)
 *  - qa:            qaService.listQuestions({search}) (same four;
 *                   alumni officers have no Q&A pages)
 *  - opportunities: studentPlacementsService.getOpportunities for
 *                   students, placementOfficerService
 *                   .getOpportunities for placement officers
 *  - mentorships:   mentorshipService.getActiveMentorships (the
 *                   caller's own — students and mentors only)
 * Any other role (PENDING, unknown) gets no data groups at all.
 */
export function dataGroupsForRole(role: string | undefined): SearchGroupId[] {
  switch (role) {
    case 'STUDENT':
      return ['mentors', 'programmes', 'talks', 'qa', 'opportunities', 'mentorships'];
    case 'MENTOR':
      return ['programmes', 'talks', 'qa', 'mentorships'];
    case 'PLACEMENT_OFFICER':
      return ['programmes', 'talks', 'qa', 'opportunities'];
    case 'ADMIN':
      return ['programmes', 'talks', 'qa'];
    default:
      return [];
  }
}

// ── Items ───────────────────────────────────────────────────────

export interface PaletteItem {
  key: string;
  group: SearchGroupId;
  title: string;
  subtitle?: string;
  href?: string;
  icon: string;
}

export interface PaletteGroup {
  id: SearchGroupId;
  label: string;
  items: PaletteItem[];
}

/** List reads come back as bare arrays or {data|items|results} envelopes. */
export function asArray(res: any): any[] {
  if (Array.isArray(res)) return res;
  if (res && Array.isArray(res.data)) return res.data;
  if (res && Array.isArray(res.items)) return res.items;
  if (res && Array.isArray(res.results)) return res.results;
  return [];
}

export function matchesQuery(query: string, ...fields: any[]): boolean {
  const q = (query || '').trim().toLowerCase();
  if (!q) return false;
  return fields.some(
    (f) => typeof f === 'string' && f.toLowerCase().includes(q),
  );
}

export function personName(p: any): string {
  if (!p) return '';
  const joined = [p.firstName, p.lastName]
    .filter((x) => typeof x === 'string' && x.trim())
    .join(' ')
    .trim();
  if (joined) return joined;
  return typeof p.name === 'string' ? p.name : '';
}

function statusWord(status: any): string | undefined {
  if (typeof status !== 'string' || !status) return undefined;
  const w = status.toLowerCase().replace(/_/g, ' ');
  return w.charAt(0).toUpperCase() + w.slice(1);
}

export function pageItemsForRole(
  role: string | undefined,
  query: string,
): PaletteItem[] {
  const entries = (role && PAGE_ITEMS_BY_ROLE[role]) || [];
  const q = (query || '').trim().toLowerCase();
  const matched = q
    ? entries.filter((e) => e.title.toLowerCase().includes(q))
    : entries;
  return matched.slice(0, GROUP_CAPS.pages).map((e) => ({
    key: `page:${e.href}`,
    group: 'pages' as SearchGroupId,
    title: e.title,
    href: e.href,
    icon: e.icon,
  }));
}

export function mentorItem(m: any): PaletteItem {
  const name = personName(m) || 'Mentor';
  const subtitle =
    [m?.title, m?.company].filter((x) => typeof x === 'string' && x.trim()).join(' · ') ||
    (typeof m?.industry === 'string' ? m.industry : undefined);
  return {
    key: `mentor:${m?.id}`,
    group: 'mentors',
    title: name,
    subtitle,
    href: `/app/student/mentors/${m?.id}`,
    icon: 'Users',
  };
}

export function programmeItem(role: string, p: any): PaletteItem {
  const seg = roleSegment(role);
  return {
    key: `programme:${p?.id}`,
    group: 'programmes',
    title: typeof p?.title === 'string' && p.title ? p.title : 'Programme',
    subtitle: statusWord(p?.status),
    href: seg ? `/app/${seg}/programmes/${p?.id}` : undefined,
    icon: 'Layers',
  };
}

export function talkItem(role: string, t: any): PaletteItem {
  const seg = roleSegment(role);
  const host = t?.host?.name;
  return {
    key: `talk:${t?.id}`,
    group: 'talks',
    title: typeof t?.title === 'string' && t.title ? t.title : 'Talk',
    subtitle: typeof host === 'string' && host ? `Hosted by ${host}` : undefined,
    href: seg ? `/app/${seg}/talks/${t?.id}` : undefined,
    icon: 'Mic',
  };
}

export function questionItem(role: string, q: any): PaletteItem {
  const seg = roleSegment(role);
  const author = q?.author?.name;
  return {
    key: `qa:${q?.id}`,
    group: 'qa',
    title: typeof q?.title === 'string' && q.title ? q.title : 'Question',
    subtitle: typeof author === 'string' && author ? `Asked by ${author}` : undefined,
    href: seg ? `/app/${seg}/qa/${q?.id}` : undefined,
    icon: 'HelpCircle',
  };
}

export function opportunityItem(role: string, o: any): PaletteItem {
  return {
    key: `opportunity:${o?.id}`,
    group: 'opportunities',
    title: typeof o?.title === 'string' && o.title ? o.title : 'Opportunity',
    subtitle: typeof o?.company === 'string' && o.company ? o.company : undefined,
    href:
      role === 'PLACEMENT_OFFICER'
        ? '/app/placement-officer/opportunities'
        : '/app/student/placements',
    icon: 'Briefcase',
  };
}

export function mentorshipItem(role: string, m: any): PaletteItem {
  const seg = roleSegment(role);
  const other = role === 'MENTOR' ? m?.student : m?.mentor;
  const name = personName(other);
  return {
    key: `mentorship:${m?.id}`,
    group: 'mentorships',
    title: name || 'Mentorship',
    subtitle: statusWord(m?.status),
    href: seg ? `/app/${seg}/mentorships/${m?.id}` : undefined,
    icon: 'GraduationCap',
  };
}

/** The "Ask Mentorly AI" row — offered whenever there is a query. */
export function aiItem(query: string): PaletteItem {
  return {
    key: 'ai:ask',
    group: 'ai',
    title: 'Ask Mentorly AI',
    subtitle: `“${query.trim()}”`,
    icon: 'Sparkles',
  };
}

/** Assemble the visible groups in GROUP_ORDER, dropping empties. */
export function assembleGroups(
  byGroup: Partial<Record<SearchGroupId, PaletteItem[]>>,
): PaletteGroup[] {
  const groups: PaletteGroup[] = [];
  for (const id of GROUP_ORDER) {
    const items = byGroup[id];
    if (items && items.length > 0) {
      groups.push({ id, label: GROUP_LABELS[id], items });
    }
  }
  return groups;
}

/** Keyboard order = the on-screen order, flattened across groups. */
export function flattenGroups(groups: PaletteGroup[]): PaletteItem[] {
  const out: PaletteItem[] = [];
  for (const g of groups) for (const item of g.items) out.push(item);
  return out;
}

/** Arrow-key movement wraps around the ends (Spotlight behaviour). */
export function moveActiveIndex(
  current: number,
  delta: number,
  count: number,
): number {
  if (count <= 0) return 0;
  const next = (current + delta) % count;
  return next < 0 ? next + count : next;
}

// ─── Siri spotlight slice additions (2026-12-02) ────────────────

// The AI redirect rule. A query "strongly matches" a page when,
// against the signed-in role's pages list (PAGE_ITEMS_BY_ROLE —
// the same list the Pages group shows), there is EXACTLY ONE
// strong candidate: an exact title match always wins; otherwise
// the titles that start with the query — exactly one of them means
// a redirect, more than one is ambiguous (no redirect), none is no
// match. Substring-only matches (e.g. "board" inside "Dashboard")
// are search results, not redirects. Pure: callers pass the role
// so tests can drive every role's list.
export function strongPageMatch(
  role: string | undefined,
  rawQuery: string,
): PageEntry | null {
  const q = (rawQuery || '').trim().toLowerCase();
  if (!q || !role) return null;
  const pages = PAGE_ITEMS_BY_ROLE[role] || [];
  const exact = pages.filter((p) => p.title.toLowerCase() === q);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const starts = pages.filter((p) => p.title.toLowerCase().startsWith(q));
  if (starts.length === 1) return starts[0];
  return null;
}

export type AiReplyBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'code'; text: string };

// Split an AI reply into renderable blocks for the answer sheet:
// markdown-ish headings (#, ##, ###), bullet lists (-, •, *),
// fenced code blocks (```), and paragraphs of consecutive plain
// lines. Pure string work — the sheet renders these with React
// elements only (no raw HTML anywhere), and inline **bold** /
// `code` spans are handled by the renderer, not here.
export function splitAiReplyBlocks(reply: string): AiReplyBlock[] {
  const blocks: AiReplyBlock[] = [];
  const lines = (reply ?? '').split('\n');
  let paragraph: string[] = [];
  let list: string[] | null = null;
  let code: string[] | null = null;

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ kind: 'paragraph', text: paragraph.join('\n') });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list && list.length > 0) {
      blocks.push({ kind: 'list', items: list });
    }
    list = null;
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (code !== null) {
      if (trimmed.startsWith('```')) {
        blocks.push({ kind: 'code', text: code.join('\n') });
        code = null;
      } else {
        code.push(line);
      }
      continue;
    }
    if (trimmed.startsWith('```')) {
      flushParagraph();
      flushList();
      code = [];
      continue;
    }
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = trimmed.match(/^#{1,3}\s+(.*)$/);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ kind: 'heading', text: heading[1] });
      continue;
    }
    const bullet = trimmed.match(/^[-•*]\s+(.*)$/);
    if (bullet) {
      flushParagraph();
      if (!list) list = [];
      list.push(bullet[1]);
      continue;
    }
    flushList();
    paragraph.push(trimmed);
  }
  if (code !== null) blocks.push({ kind: 'code', text: code.join('\n') });
  flushParagraph();
  flushList();
  return blocks;
}
