import { MentorPublicProfile, MentorMatch, MentorshipRequest, Mentorship, Session, Goal, AvailabilitySlot, MentorLeave, CalendarNote } from '@/types';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000/api/v1';

/**
 * Wait up to `maxMs` for window.Clerk.session to be ready, then return a JWT.
 * Clerk sets window.Clerk synchronously when its script loads, but session
 * is populated asynchronously after the OAuth redirect completes.
 */
async function getClerkToken(maxMs = 3000): Promise<string | null> {
  if (typeof window === 'undefined') return null;

  // Mock login: mock-auth treats mock_user_token as the signed-in flag, so
  // the API layer must do the same — checking only mock_user_email left
  // mock-signed-in users sending no token at all (backend 401 on /me).
  const mockToken = localStorage.getItem('mock_user_token');
  const mockEmail = localStorage.getItem('mock_user_email');
  if (mockToken || mockEmail) {
    const email = mockEmail || 'someshranjanbiswal13678@gmail.com';
    const activeRole = localStorage.getItem('active_role') || 'ADMIN';
    return `mock_token_${email}_role${activeRole}`;
  }

  // Tracked so a failed token fetch can say WHY /me is about to 401:
  // a session that exists but yields no token is a real bug, while no
  // session at all just means signed out.
  let sessionSeen = false;
  const poll = async (elapsed = 0): Promise<string | null> => {
    const clerk = (window as any).Clerk;
    // Clerk finished loading with no session: signed out — stop polling
    // instead of waiting the full 3s on every call and then hitting the
    // backend unauthenticated.
    if (clerk?.loaded && !clerk.session) return null;
    if (clerk?.session) {
      sessionSeen = true;
      try {
        const token = await clerk.session.getToken();
        if (token) return token;
      } catch {
        // session exists but token not ready yet — fall through to retry
      }
    }
    if (elapsed >= maxMs) return null;
    await new Promise(r => setTimeout(r, 150));
    return poll(elapsed + 150);
  };

  const token = await poll();
  if (!token && sessionSeen) {
    console.warn(
      '[api] Clerk session exists but getToken() returned no token — the next /me call goes out with no Authorization header and will 401.'
    );
  }
  return token;
}

// API Fetch helper — resolves the auth token, then delegates.
async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  // Always try to attach the Clerk JWT — wait briefly for session on first load
  const token = await getClerkToken();
  return apiFetchWithToken<T>(path, options, token);
}

// ─────────────────────────────────────────────────
// HUMAN-FRIENDLY ERROR MESSAGES (2026-11-12)
// ─────────────────────────────────────────────────
// Every service call in this file funnels through apiFetch, and several
// surfaces show the thrown message verbatim (e.g. the Request
// Mentorship dialog). The backend now guards malformed ids and converts
// CastError/BSONError to plain wording, but this is the last line of
// defence: if a raw technical message ever slips through — a Mongoose
// cast failure ("input must be a 24 character hex string..."), a
// BSON/ObjectId leak, a duplicate-key dump, a JS runtime error — the
// user sees a plain sentence instead, and the raw text goes to the
// console for debugging. The backend's own human messages (capacity,
// duplicate request, 3-pending limit, "complete your career profile",
// auth diagnostics) do not match these patterns and pass through
// untouched.
const TECHNICAL_ERROR_PATTERNS = [
  /hex string/i, // BSON ObjectId constructor error
  /objectid/i,
  /cast to/i, // Mongoose CastError ("Cast to ObjectId failed...")
  /\bbson\b/i,
  /mongoose/i,
  /validation failed/i, // Mongoose ValidationError dumps
  /duplicate key/i,
  /E11000/,
  /cannot read propert/i, // JS runtime leaks
  /is not a function/i,
  /undefined is not/i,
  /^http error! status:/i, // the fallback itself — word it by status
  /internal server error/i,
  /an unexpected error occurred/i,
];

function toUserFriendlyErrorMessage(rawMessage: string, status: number): string {
  const technical = TECHNICAL_ERROR_PATTERNS.some((pattern) => pattern.test(rawMessage));
  if (!technical) return rawMessage;
  console.error('[api] backend error, sanitized for display:', rawMessage);
  if (status === 404) {
    return "We couldn't find what you were looking for. It may have been removed.";
  }
  if (status === 400) {
    return 'That didn’t look right. Please check and try again.';
  }
  return 'Something went wrong on our end. Please try again in a moment.';
}

// Same fetch, with a pre-resolved token: lets getMe() resolve the token
// once and reuse it as both cache key and Authorization header, instead
// of polling for the Clerk session twice per call.
async function apiFetchWithToken<T>(path: string, options: RequestInit, token: string | null): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as any),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await (async () => {
    try {
      return await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        headers,
      });
    } catch {
      // The backend is down (or unreachable): fail with a clear message
      // instead of a raw TypeError, so the page stays usable.
      throw new Error(
        `Could not reach the Mentorly server at ${API_BASE_URL}. Start the backend first (Terminal 1: npm run server in alumninetwork/backend) and try again.`
      );
    }
  })();

  // Some error responses have an empty body — never let JSON parsing
  // throw a second, confusing error on top of the real one.
  const json = await response.json().catch(() => ({}));

  if (!response.ok) {
    const rawMessage = json?.error?.message || json?.message || `HTTP error! status: ${response.status}`;
    throw new Error(toUserFriendlyErrorMessage(rawMessage, response.status));
  }

  // Handle standard response wrapper { success: true, data: T }.
  // `data` may legitimately be null (e.g. "no roadmap yet", "no
  // brief yet") and must resolve to null — test for the key's
  // presence, NOT `??`: `null ?? json` handed the caller the whole
  // envelope, and pages trusting the typed shape then crashed on
  // its missing fields ("roadmap.items is not iterable",
  // 2026-11-30). Payloads with no wrapper keep passing through.
  return (json && typeof json === 'object' && 'data' in json ? json.data : json) as T;
}

// ─────────────────────────────────────────────────
// GET /me DEDUPE + SHORT CACHE (2026-11-12, /me spam fix)
// ─────────────────────────────────────────────────
// Several pages call userService.getMe() from effects whose deps are
// fresh objects on every render (the useRouter shim returns a new
// object per render; mock-auth's `user` is rebuilt per render), so one
// logical "load the user" could fire GET /me over and over — 11 calls
// in ~7s were observed on /onboarding/status. Each /me costs the
// backend a full Clerk JWKS verify + Clerk API lookup + 3 Mongo
// queries, so the service layer now collapses repeats:
//
// - In-flight dedupe: concurrent getMe() calls for the same session
//   share one network request and one promise.
// - 30s cache: a fresh getMe() result is reused for 30 seconds.
// - The cache is keyed by the auth token, so a different signed-in
//   user never sees another user's cached profile, and a token
//   refresh naturally misses. Failed (null) results are never cached.
// - invalidateGetMeCache() clears both. It is called on sign-out
//   (mock-auth handleSignOut — the single sign-out choke point) and
//   after every write that changes what /me returns (updateMe,
//   submitOnboarding, profile/career updates below), so the next
//   getMe() after a mutation always hits the network.
// - getMe({ forceRefresh: true }) skips the cache read (manual
//   Refresh buttons); it still joins an in-flight request.
const GET_ME_CACHE_TTL_MS = 30_000;

type GetMeCacheEntry = { key: string; data: any; fetchedAt: number };
type GetMeInflightEntry = { key: string | null; promise: Promise<any> };

let getMeCache: GetMeCacheEntry | null = null;
let getMeInflight: GetMeInflightEntry | null = null;
let getMeCacheGeneration = 0;

export function invalidateGetMeCache(): void {
  getMeCache = null;
  getMeInflight = null;
  // Bumps the generation so a request that was already in flight when
  // this ran does not repopulate the cache with pre-invalidation data.
  getMeCacheGeneration++;
}

// ─────────────────────────────────────────────────
// GENERIC DEDUPED + SHORT-CACHED FETCH (2026-11-20, Item 2)
// ─────────────────────────────────────────────────
// The getMe dedupe above fixed the /me spam, but the mentor dashboard
// trio (/mentors/me, /mentorships, /requests) kept firing once per
// render — its load effect depends on a `user` object that mock-auth
// rebuilds on every render. This is the same machinery factored out
// into one small generic helper so the three sibling calls get the
// same treatment without three copies of the getMe code:
//
// - In-flight dedupe: concurrent calls for the same key share one
//   network request and one promise.
// - 30s cache: a fresh result is reused for 30 seconds (same window
//   as getMe / request-status).
// - The cache is keyed by the auth token, so a different signed-in
//   user never sees another user's cached data, and a token refresh
//   naturally misses. No token (signed out) skips the cache entirely.
// - Generation guard: a result invalidated mid-flight does not
//   repopulate the cache with pre-invalidation data.
// - Failures and nulls are never cached.
// - invalidateDedupedCache(key) clears one entry. Named wrappers
//   below are the call sites' invalidation points.
const DEDUPED_CACHE_TTL_MS = 30_000;

type DedupedCacheEntry = { key: string; data: any; fetchedAt: number };
type DedupedInflightEntry = { key: string | null; promise: Promise<any> };

const dedupedCache = new Map<string, DedupedCacheEntry>();
const dedupedInflight = new Map<string, DedupedInflightEntry>();
let dedupedCacheGeneration = 0;

function invalidateDedupedCache(key: string): void {
  dedupedCache.delete(key);
  dedupedInflight.delete(key);
  // Bumps the generation so a request that was already in flight when
  // this ran does not repopulate the cache with pre-invalidation data.
  dedupedCacheGeneration++;
}

/** Drop the cached mentor-profile entry (mentorService.getMyProfile). */
export function invalidateMentorProfileCache(): void {
  invalidateDedupedCache('mentor-profile');
}

/** Drop the cached mentor-requests entry (requestService.getMentorRequests). */
export function invalidateMentorRequestsCache(): void {
  invalidateDedupedCache('mentor-requests');
}

async function dedupedCached<T>(key: string, fetcher: (token: string | null) => Promise<T>): Promise<T> {
  const token = await getClerkToken();
  // Signed out: no cache, same as getMe — just run the fetch.
  if (!token) return fetcher(token);
  const now = Date.now();
  const cached = dedupedCache.get(key);
  if (cached && cached.key === token && now - cached.fetchedAt < DEDUPED_CACHE_TTL_MS) {
    return cached.data as T;
  }
  // `return await` on purpose: a rejected shared promise must land in
  // the caller's catch instead of throwing at an un-awaited promise.
  const inflight = dedupedInflight.get(key);
  if (inflight && inflight.key === token) {
    return (await inflight.promise) as T;
  }
  const generation = dedupedCacheGeneration;
  const entry: DedupedInflightEntry = {
    key: token,
    promise: (async () => {
      try {
        const data = await fetcher(token);
        // Cache only successful, non-null results, and only if nothing
        // invalidated the cache while we were in flight.
        if (data != null && generation === dedupedCacheGeneration) {
          dedupedCache.set(key, { key: token, data, fetchedAt: Date.now() });
        }
        return data;
      } finally {
        if (dedupedInflight.get(key) === entry) dedupedInflight.delete(key);
      }
    })(),
  };
  dedupedInflight.set(key, entry);
  return (await entry.promise) as T;
}

// ─────────────────────────────────────────────────
// MENTOR SERVICE
// ─────────────────────────────────────────────────
export const mentorService = {
  getRecommendedMentors: async (): Promise<MentorMatch[]> => {
    return apiFetch<MentorMatch[]>('/recommendations/mentors');
  },

  // ── Refresh recommendations (2026-11-20, workspace slice Item 5) ───
  // Busts the 1h recommendations cache (POST /recommendations/
  // recalculate invalidates ALL cached lists server-side) so the next
  // getRecommendedMentors() recomputes fresh — a re-render of the
  // stale list is not a refresh. Returns the backend's acknowledgement.
  recalculateRecommendations: async (): Promise<{ success: boolean; message?: string }> => {
    return apiFetch<{ success: boolean; message?: string }>('/recommendations/recalculate', {
      method: 'POST',
    });
  },

  searchMentors: async (query: string): Promise<MentorPublicProfile[]> => {
    return apiFetch<MentorPublicProfile[]>(`/mentors?search=${encodeURIComponent(query)}`);
  },

  getMentorById: async (id: string): Promise<MentorPublicProfile | null> => {
    try {
      return await apiFetch<MentorPublicProfile>(`/mentors/${id}`);
    } catch {
      return null;
    }
  },

  // Get mentor's own profile — deduped + 30s cached (Item 2): the
  // mentor dashboard's load effect re-fires per render, and this was
  // one of the three calls spamming the backend log every second.
  getMyProfile: async (): Promise<any | null> => {
    try {
      return await dedupedCached<any | null>('mentor-profile', (token) =>
        apiFetchWithToken<any>('/mentors/me', {}, token)
      );
    } catch {
      return null;
    }
  },

  updateMyProfile: async (data: Record<string, any>): Promise<any> => {
    const updated = await apiFetch('/mentors/me', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    // /me embeds the mentor profile — drop the cached copy.
    invalidateGetMeCache();
    // The mentor-profile entry is stale for the same reason.
    invalidateMentorProfileCache();
    return updated;
  },

  // ── Availability + leave (2026-11-20, Item 5) ─────────────────────
  // Thin wrappers over the mentor-own routes. The mentor's profile id
  // is resolved backend-side from auth — never client-passed.
  getMyAvailability: async (): Promise<AvailabilitySlot[]> => {
    return apiFetch<AvailabilitySlot[]>('/mentors/me/availability');
  },

  addAvailability: async (slot: {
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    timezone?: string;
  }): Promise<AvailabilitySlot> => {
    return apiFetch<AvailabilitySlot>('/mentors/me/availability', {
      method: 'POST',
      body: JSON.stringify(slot),
    });
  },

  deleteAvailability: async (id: string): Promise<void> => {
    await apiFetch(`/mentors/me/availability/${id}`, { method: 'DELETE' });
  },

  getMyLeaves: async (): Promise<MentorLeave[]> => {
    return apiFetch<MentorLeave[]>('/mentors/me/leaves');
  },

  addLeave: async (leave: {
    startDate: string;
    endDate: string;
    reason?: string;
  }): Promise<MentorLeave> => {
    return apiFetch<MentorLeave>('/mentors/me/leaves', {
      method: 'POST',
      body: JSON.stringify(leave),
    });
  },

  deleteLeave: async (id: string): Promise<void> => {
    await apiFetch(`/mentors/me/leaves/${id}`, { method: 'DELETE' });
  },

  // Public: upcoming leaves for one mentor (student-facing display).
  getMentorLeaves: async (mentorId: string): Promise<MentorLeave[]> => {
    return apiFetch<MentorLeave[]>(`/mentors/${mentorId}/leaves`);
  },
};

// ─────────────────────────────────────────────────
// REQUEST SERVICE
// ─────────────────────────────────────────────────
export const requestService = {
  createRequest: async (mentorId: string, message: string, goal: string): Promise<MentorshipRequest> => {
    return apiFetch<MentorshipRequest>('/requests', {
      method: 'POST',
      body: JSON.stringify({ mentorId, message, goal }),
    });
  },

  getStudentRequests: async (): Promise<MentorshipRequest[]> => {
    return apiFetch<MentorshipRequest[]>('/requests');
  },

  // Mentor: get incoming requests — deduped + 30s cached (Item 2):
  // one of the three calls spamming the backend log from the mentor
  // dashboard. Shared with the MentorRequests page for free.
  getMentorRequests: async (): Promise<MentorshipRequest[]> => {
    return dedupedCached<MentorshipRequest[]>('mentor-requests', (token) =>
      apiFetchWithToken<MentorshipRequest[]>('/requests', {}, token)
    );
  },

  // Single request with its studentProfile (Item 3). Route already
  // exists and is ownership-checked; the dialog opens from the
  // already-loaded list item and refreshes through this in the
  // background (a refinement lands ~10s after the request is created).
  getRequestById: async (id: string): Promise<MentorshipRequest> => {
    return apiFetch<MentorshipRequest>(`/requests/${id}`);
  },

  // Returns the created mentorship (2026-11-20, Item 4): the backend
  // accept() now returns the mentorship plus the conversationId of
  // the conversation it created, so the mentor can jump straight to
  // Messages after accepting. Was Promise<void> (response discarded).
  acceptRequest: async (id: string): Promise<{ id: string; conversationId?: string }> => {
    const result = await apiFetch<{ id: string; conversationId?: string }>(`/requests/${id}/accept`, {
      method: 'POST',
    });
    // The list changed — the cached mentor-requests entry is stale.
    invalidateMentorRequestsCache();
    return result;
  },

  declineRequest: async (id: string): Promise<void> => {
    await apiFetch(`/requests/${id}/decline`, { method: 'POST' });
    // The list changed — the cached mentor-requests entry is stale.
    invalidateMentorRequestsCache();
  },

  cancelRequest: async (id: string): Promise<void> => {
    await apiFetch(`/requests/${id}/cancel`, { method: 'POST' });
  },
};

// ─────────────────────────────────────────────────
// MENTORSHIP FEEDBACK (Programme Slice 2, 2026-11-30)
// ─────────────────────────────────────────────────
// The frontend shape of backend/src/feedback/feedback.service.ts
// getFeedback(): each row carries the populated submitter under
// `submitter` (with its backend `id`); `submitterId` may still be the
// raw populated user object, so consumers should prefer
// `submitter.id`. Optional scores are role-specific in the real
// CreateFeedbackDto: students may send usefulness + learningOutcome,
// mentors may send preparedness + progressScore + engagement. Every
// score is an integer 1–5 when present; rating is required, 1–5.
export interface MentorshipFeedback {
  id: string;
  mentorshipId: string;
  submitterId?: string | { id?: string; _id?: string };
  submitter?: {
    id?: string;
    firstName?: string;
    lastName?: string;
  } | null;
  rating: number;
  comments?: string;
  usefulness?: number;
  learningOutcome?: string;
  preparedness?: number;
  progressScore?: number;
  engagement?: number;
  createdAt?: string;
}

// ─────────────────────────────────────────────────
// MENTORSHIP SERVICE
// ─────────────────────────────────────────────────
export const mentorshipService = {
  // Deduped + 30s cached (Item 2): one of the three calls spamming
  // the backend log from the mentor dashboard.
  getActiveMentorships: async (): Promise<Mentorship[]> => {
    return dedupedCached<Mentorship[]>('active-mentorships', (token) =>
      apiFetchWithToken<Mentorship[]>('/mentorships', {}, token)
    );
  },

  getMentorshipById: async (id: string): Promise<Mentorship | null> => {
    try {
      return await apiFetch<Mentorship>(`/mentorships/${id}`);
    } catch {
      return null;
    }
  },

  getSessions: async (mentorshipId: string): Promise<Session[]> => {
    return apiFetch<Session[]>(`/mentorships/${mentorshipId}/sessions`);
  },

  // ── Sessions (2026-11-20, Item 6) ──────────────────────────────────
  // meetingUrl is optional and user-supplied only (a mentor/student
  // pastes their own link). The backend no longer generates one.
  createSession: async (
    mentorshipId: string,
    dto: {
      title: string;
      startTime: string;
      endTime: string;
      timezone?: string;
      notes?: string;
      meetingUrl?: string;
    }
  ): Promise<Session> => {
    return apiFetch<Session>(`/mentorships/${mentorshipId}/sessions`, {
      method: 'POST',
      body: JSON.stringify(dto),
    });
  },

  updateSession: async (
    id: string,
    patch: {
      title?: string;
      startTime?: string;
      endTime?: string;
      timezone?: string;
      notes?: string;
      meetingUrl?: string;
      status?: string;
    }
  ): Promise<Session> => {
    return apiFetch<Session>(`/sessions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  cancelSession: async (id: string): Promise<void> => {
    await apiFetch(`/sessions/${id}`, { method: 'DELETE' });
  },

  // ── Session requests (2026-11-20, workspace slice Item 3) ─────────
  // Mentor decision on a student's schedule request. The backend
  // enforces mentor-only + REQUESTED-only; approve confirms the
  // session (SCHEDULED, calendar sync, student notified), decline
  // cancels it. Both return the updated session.
  approveSession: async (id: string): Promise<Session> => {
    return apiFetch<Session>(`/sessions/${id}/approve`, { method: 'POST' });
  },

  declineSession: async (id: string): Promise<Session> => {
    return apiFetch<Session>(`/sessions/${id}/decline`, { method: 'POST' });
  },

  getGoals: async (mentorshipId: string): Promise<Goal[]> => {
    return apiFetch<Goal[]>(`/mentorships/${mentorshipId}/goals`);
  },

  // ── Goals (Programme Slice 2, 2026-11-30) ─────────────────────────
  // The workspace Goals tab finally calls these: the backend has
  // served goals CRUD all along (POST /mentorships/:id/goals with
  // CreateGoalDto — title, description AND targetDate all required;
  // PATCH /goals/:id; DELETE /goals/:id). Updates from the UI send
  // only { progress } or { status } — the same two fields the chat
  // action layer uses; the service stamps completedAt + progress 100
  // itself when status becomes COMPLETED.
  createGoal: async (
    mentorshipId: string,
    dto: { title: string; description: string; targetDate: string }
  ): Promise<Goal> => {
    return apiFetch<Goal>(`/mentorships/${mentorshipId}/goals`, {
      method: 'POST',
      body: JSON.stringify(dto),
    });
  },

  updateGoal: async (
    goalId: string,
    patch: { progress?: number; status?: string }
  ): Promise<Goal> => {
    return apiFetch<Goal>(`/goals/${goalId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  deleteGoal: async (goalId: string): Promise<void> => {
    await apiFetch(`/goals/${goalId}`, { method: 'DELETE' });
  },

  // ── Feedback (Programme Slice 2, 2026-11-30) ──────────────────────
  // GET /mentorships/:id/feedback lists BOTH participants' feedback
  // for the mentorship (participant-scoped in the service). POST
  // creates the caller's own — the backend refuses a second
  // submission per participant ("Feedback has already been submitted
  // for this mentorship."), and the workspace UI hides the form once
  // the caller's feedback exists in the list.
  getFeedback: async (mentorshipId: string): Promise<MentorshipFeedback[]> => {
    return apiFetch<MentorshipFeedback[]>(`/mentorships/${mentorshipId}/feedback`);
  },

  createFeedback: async (
    mentorshipId: string,
    dto: {
      rating: number;
      comments?: string;
      usefulness?: number;
      learningOutcome?: string;
      preparedness?: number;
      progressScore?: number;
      engagement?: number;
    }
  ): Promise<MentorshipFeedback> => {
    return apiFetch<MentorshipFeedback>(`/mentorships/${mentorshipId}/feedback`, {
      method: 'POST',
      body: JSON.stringify(dto),
    });
  },

  updateStatus: async (id: string, status: string): Promise<Mentorship> => {
    return apiFetch<Mentorship>(`/mentorships/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },
};

// ─────────────────────────────────────────────────
// STUDENT SERVICE
// ─────────────────────────────────────────────────
export const studentService = {
  getMyProfile: async (): Promise<any | null> => {
    try {
      return await apiFetch<any>('/students/me');
    } catch {
      return null;
    }
  },

  updateProfile: async (data: Record<string, any>): Promise<any> => {
    const updated = await apiFetch('/students/me', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    // /me embeds the student profile — drop the cached copy.
    invalidateGetMeCache();
    return updated;
  },

  updateCareer: async (data: Record<string, any>): Promise<any> => {
    const updated = await apiFetch('/students/me/career', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    // /me embeds the student profile — drop the cached copy.
    invalidateGetMeCache();
    return updated;
  },
};

// ─────────────────────────────────────────────────
// USER SERVICE
// ─────────────────────────────────────────────────
export const userService = {
  getMe: async (options?: { forceRefresh?: boolean }): Promise<any> => {
    try {
      // Resolve the token once: it is both the cache key and the
      // Authorization header (passed through so apiFetch does not poll
      // for the Clerk session a second time).
      const key = await getClerkToken();
      const now = Date.now();
      if (
        !options?.forceRefresh &&
        key &&
        getMeCache &&
        getMeCache.key === key &&
        now - getMeCache.fetchedAt < GET_ME_CACHE_TTL_MS
      ) {
        return getMeCache.data;
      }
      // `return await` on purpose: a rejected shared promise must land
      // in this catch (log + null) instead of throwing at the caller.
      if (getMeInflight && getMeInflight.key === key) {
        return await getMeInflight.promise;
      }
      const generation = getMeCacheGeneration;
      const entry: GetMeInflightEntry = {
        key,
        promise: (async () => {
          try {
            const data = await apiFetchWithToken<any>('/me', {}, key);
            // Cache only successful, signed-in results, and only if
            // nothing invalidated the cache while we were in flight.
            if (data != null && key && generation === getMeCacheGeneration) {
              getMeCache = { key, data, fetchedAt: Date.now() };
              // Remember the backend-confirmed role per Clerk user, so
              // the auth layer (mock-auth) can tell a long-standing
              // account that predates role metadata from a brand-new
              // account that never chose a role. Same generation guard:
              // a result invalidated mid-flight must not overwrite the
              // key with a stale role. PENDING is never written — it
              // means "no role yet", which is the absence of a signal.
              try {
                if (
                  typeof window !== 'undefined' &&
                  data.clerkUserId &&
                  data.role &&
                  data.role !== 'PENDING'
                ) {
                  localStorage.setItem(`mentorly_backend_role_${data.clerkUserId}`, data.role);
                }
              } catch {
                // Storage unavailable (private mode, quota): the
                // in-memory cache above still works; this is only a hint.
              }
              // Same treatment for the name the user PROVIDED: /me
              // returns the backend User doc's firstName/lastName
              // (onboarding / profile edits), while the shell reads
              // the Clerk/Google name — see mock-auth.tsx. Persisting
              // it per Clerk user lets useUser() prefer the profile
              // name with the Google name as fallback. Only a
              // non-empty first name is stored: an empty profile name
              // means "no name provided yet", not a name.
              try {
                if (
                  typeof window !== 'undefined' &&
                  data.clerkUserId &&
                  typeof data.firstName === 'string' &&
                  data.firstName.trim()
                ) {
                  localStorage.setItem(
                    `mentorly_profile_name_${data.clerkUserId}`,
                    JSON.stringify({
                      firstName: data.firstName.trim(),
                      lastName: typeof data.lastName === 'string' ? data.lastName.trim() : '',
                    }),
                  );
                }
              } catch {
                // Storage unavailable: the in-memory cache above still works.
              }
            }
            return data;
          } finally {
            if (getMeInflight === entry) getMeInflight = null;
          }
        })(),
      };
      getMeInflight = entry;
      return await entry.promise;
    } catch (err) {
      // Surface the backend's own reason instead of swallowing it: /me
      // returning null is otherwise undiagnosable (the 401 body names the
      // cause — e.g. "Clerk JWKS Client not configured" vs "Missing or
      // invalid Authorization header" vs "Authentication failed: ...").
      console.error('[getMe] /me failed:', (err as Error)?.message || err);
      return null;
    }
  },

  /**
   * True when the backend answers at all (GET /health always responds
   * JSON 200). Used to tell "backend is down" apart from "signed out":
   * getMe() returns null for both, but only a signed-out user should be
   * bounced back to the home page.
   */
  isBackendReachable: async (): Promise<boolean> => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(`${API_BASE_URL}/health`, { signal: controller.signal });
      clearTimeout(timer);
      return res.ok;
    } catch {
      return false;
    }
  },

  updateMe: async (data: Record<string, any>): Promise<any> => {
    const updated = await apiFetch('/me', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    // Names changed — the cached /me result is stale.
    invalidateGetMeCache();
    return updated;
  },

  submitOnboarding: async (data: Record<string, any>): Promise<any> => {
    const result = await apiFetch('/me/onboard', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    // Role + onboardingStatus changed — the cached /me result would
    // bounce the user back to /onboarding. Force a fresh read.
    invalidateGetMeCache();
    return result;
  },
};

// ─────────────────────────────────────────────────
// CALENDAR NOTES SERVICE (Item 5, 2026-11-20)
// ─────────────────────────────────────────────────
// Personal day notes, private to the signed-in user — the backend
// scopes every call to the authenticated user, so no note is ever
// shared. `month` is "YYYY-MM"; dates are plain "YYYY-MM-DD" strings.
export const calendarNotesService = {
  getNotes: async (month: string): Promise<CalendarNote[]> => {
    const notes = await apiFetch<CalendarNote[]>(`/calendar-notes?month=${encodeURIComponent(month)}`);
    return Array.isArray(notes) ? notes : [];
  },

  createNote: async (data: { date: string; title?: string; text: string }): Promise<CalendarNote> => {
    return apiFetch<CalendarNote>('/calendar-notes', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  updateNote: async (
    id: string,
    data: { date?: string; title?: string; text?: string },
  ): Promise<CalendarNote> => {
    return apiFetch<CalendarNote>(`/calendar-notes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  deleteNote: async (id: string): Promise<{ success: boolean; message?: string }> => {
    return apiFetch<{ success: boolean; message?: string }>(`/calendar-notes/${id}`, {
      method: 'DELETE',
    });
  },
};

// ─────────────────────────────────────────────────
// NOTIFICATION SERVICE
// ─────────────────────────────────────────────────
export const notificationService = {
  getNotifications: async (): Promise<{
    id: string;
    type: string;
    title: string;
    body: string;
    message: string;
    read: boolean;
    createdAt: string;
    actorName?: string;
    entityType?: string;
    entityId?: string;
    link?: string;
    metadata?: Record<string, unknown>;
  }[]> => {
    return apiFetch('/notifications');
  },

  markRead: async (id: string): Promise<void> => {
    await apiFetch(`/notifications/${id}/read`, { method: 'PATCH' });
  },

  markAllRead: async (): Promise<void> => {
    await apiFetch('/notifications/read-all', { method: 'POST' });
  },
};

// ─────────────────────────────────────────────────
// ANALYTICS / ADMIN SERVICE
// ─────────────────────────────────────────────────
export const adminService = {
  getDashboardMetrics: async (): Promise<{
    totalStudents: number;
    totalMentors: number;
    activeMentorships: number;
    acceptanceRate: number;
    pendingVerifications: number;
    recentRequests: MentorshipRequest[];
  }> => {
    return apiFetch('/analytics/dashboard');
  },

  getUsers: async (): Promise<{
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    role: string;
    status: string;
  }[]> => {
    // (2026-12-01) GET /admin/users now returns a paginated envelope
    // ({ items, total, page, limit, totalPages }) from
    // adminUsersService.listUsers. Unwrap it so the existing list
    // views keep receiving the plain array they map over.
    const data: any = await apiFetch('/admin/users?limit=100');
    return Array.isArray(data) ? data : (data?.items ?? []);
  },

  // ── Admin user management (2026-12-01) ──────────────────────
  // Backed by the ADMIN-only /admin/users/* routes
  // (adminUsersService). Every action is a server write; callers
  // re-read the list from the server afterwards — nothing here is
  // local-only state.
  listUsers: async (
    params: {
      q?: string;
      role?: string;
      onboardingStatus?: string;
      banned?: string;
      page?: number;
      limit?: number;
    } = {},
  ): Promise<{
    items: {
      id: string;
      firstName: string;
      lastName: string;
      name: string;
      email: string;
      role: string;
      status: string;
      onboardingStatus: string;
      verificationStatus: string;
      banned: boolean;
      banReason: string | null;
      bannedAt: string | null;
      phone: string | null;
      createdAt: string;
      updatedAt: string;
    }[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.role) qs.set('role', params.role);
    if (params.onboardingStatus) qs.set('onboardingStatus', params.onboardingStatus);
    if (params.banned) qs.set('banned', params.banned);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString();
    return apiFetch(`/admin/users${suffix ? `?${suffix}` : ''}`);
  },

  getUserDetail: async (id: string): Promise<any> => {
    return apiFetch(`/admin/users/${id}`);
  },

  updateUser: async (id: string, body: Record<string, any>): Promise<any> => {
    return apiFetch(`/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  changeUserRole: async (id: string, role: string): Promise<any> => {
    return apiFetch(`/admin/users/${id}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
  },

  banUser: async (id: string, reason?: string): Promise<any> => {
    return apiFetch(`/admin/users/${id}/ban`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    });
  },

  unbanUser: async (id: string): Promise<any> => {
    return apiFetch(`/admin/users/${id}/unban`, { method: 'POST' });
  },

  deleteUser: async (id: string): Promise<any> => {
    return apiFetch(`/admin/users/${id}`, { method: 'DELETE' });
  },

  getPendingVerifications: async (): Promise<{
    id: string;
    userId: string;
    status: string;
    submittedAt: string;
    user?: { firstName: string; lastName: string; email: string };
  }[]> => {
    return apiFetch('/verification');
  },

  approveVerification: async (id: string): Promise<void> => {
    await apiFetch(`/verification/${id}/approve`, { method: 'PATCH' });
  },

  rejectVerification: async (id: string, reason: string): Promise<void> => {
    await apiFetch(`/verification/${id}/reject`, {
      method: 'PATCH',
      body: JSON.stringify({ rejectionReason: reason }),
    });
  },

  requestChangesVerification: async (id: string, explanation: string): Promise<void> => {
    await apiFetch(`/verification/${id}/request-changes`, {
      method: 'PATCH',
      body: JSON.stringify({ explanation }),
    });
  },

  getAdminDashboard: async (): Promise<any> => {
    return apiFetch('/admin/dashboard');
  },

  getMatchingConfig: async (): Promise<any> => {
    return apiFetch('/admin/matching/config');
  },

  updateMatchingConfig: async (weights: Record<string, number>): Promise<any> => {
    return apiFetch('/admin/matching/config', {
      method: 'PATCH',
      body: JSON.stringify(weights),
    });
  },

  // Mentorly AI typing speed (2026-12-02): words per minute for the
  // word-by-word answer reveal. Admin-only write; the value is
  // validated + persisted by the backend (SystemConfig) and rides
  // back to every client on GET /chatbot/status.
  updateTypingSpeed: async (typingSpeedWpm: number): Promise<any> => {
    return apiFetch('/admin/chatbot/typing-speed', {
      method: 'PATCH',
      body: JSON.stringify({ typingSpeedWpm }),
    });
  },

  // LLM ranking status (2026-11-19): model, enabled flag, Ollama reachability.
  getLlmStatus: async (): Promise<any> => {
    return apiFetch('/admin/matching/llm-status');
  },

  getUserGrowth: async (days: number): Promise<any> => {
    return apiFetch(`/admin/user-growth?days=${days}`);
  },

  getVerificationOverview: async (): Promise<any> => {
    return apiFetch('/admin/verification-overview');
  },

  getMentorshipOverview: async (): Promise<any> => {
    return apiFetch('/admin/mentorship-overview');
  },

  getMentorUtilization: async (): Promise<any> => {
    return apiFetch('/admin/mentor-utilization');
  },

  getMatchingOverview: async (): Promise<any> => {
    return apiFetch('/admin/matching-overview');
  },

  getTopSkills: async (): Promise<any> => {
    return apiFetch('/admin/top-skills');
  },

  getTopIndustries: async (): Promise<any> => {
    return apiFetch('/admin/top-industries');
  },

  getAuditLogs: async (limit = 50): Promise<any> => {
    return apiFetch(`/admin/audit-logs?limit=${limit}`);
  },

  getSystemHealth: async (): Promise<any> => {
    return apiFetch('/health');
  },
};

// ─────────────────────────────────────────────────
// MESSAGING SERVICE
// ─────────────────────────────────────────────────
export interface Conversation {
  id: string;
  mentorshipId?: string;
  participants: Array<{ id: string; firstName: string; lastName: string; avatar?: string }>;
  /**
   * The other participant, as the backend actually returns it
   * (2026-11-20, Item 4). getConversations never sent `participants`
   * — only `otherUser` + `lastMessage` — so the Messages page threw
   * `Cannot read properties of undefined (reading 'find')` on the
   * first real conversation. `participants` stays for compatibility;
   * read the other person from `otherUser ?? participants.find(...)`.
   */
  otherUser?: { id: string; firstName: string; lastName: string; avatar?: string; role?: string };
  lastMessage?: { id?: string; content: string; senderId: string; createdAt: string };
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  /** Sender's display name — the backend sends it; the UI renders it on incoming bubbles. */
  senderName?: string;
  content: string;
  createdAt: string;
}

export const messagingService = {
  getConversations: async (): Promise<Conversation[]> => {
    return apiFetch<Conversation[]>('/conversations');
  },

  getMessages: async (conversationId: string, limit = 50, before?: string): Promise<ChatMessage[]> => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before) params.set('before', before);
    return apiFetch<ChatMessage[]>(`/conversations/${conversationId}/messages?${params.toString()}`);
  },

  sendMessage: async (conversationId: string, content: string): Promise<ChatMessage> => {
    return apiFetch<ChatMessage>(`/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
  },

  // The single conversation for a mentorship (2026-11-20, Item 4).
  // One conversation exists per mentorship (created on accept), so the
  // workspace "Message" button can jump straight to it without
  // listing every conversation first. 404s when none exists yet.
  getConversationByMentorship: async (mentorshipId: string): Promise<Conversation> => {
    return apiFetch<Conversation>(`/conversations/by-mentorship/${mentorshipId}`);
  },
};

// ─────────────────────────────────────────────────
// ALUMNI OFFICER SERVICE
// ─────────────────────────────────────────────────
export const alumniOfficerService = {
  getDashboard: async (): Promise<any> => {
    return apiFetch('/alumni-officer/dashboard');
  },

  getVerifications: async (
    page = 1,
    limit = 10,
    status?: string,
    q?: string
  ): Promise<any> => {
    const query = new URLSearchParams({
      page: String(page),
      limit: String(limit),
      ...(status ? { status } : {}),
      ...(q ? { q } : {}),
    });
    return apiFetch(`/alumni-officer/verifications?${query.toString()}`);
  },

  getMentors: async (
    page = 1,
    limit = 10,
    q?: string
  ): Promise<any> => {
    const query = new URLSearchParams({
      page: String(page),
      limit: String(limit),
      ...(q ? { q } : {}),
    });
    return apiFetch(`/alumni-officer/mentors?${query.toString()}`);
  },

  getVerificationById: async (id: string): Promise<any> => {
    return apiFetch(`/verification/${id}`);
  },

  approveVerification: async (id: string): Promise<any> => {
    return apiFetch(`/verification/${id}/approve`, { method: 'PATCH' });
  },

  rejectVerification: async (id: string, reason: string): Promise<any> => {
    return apiFetch(`/verification/${id}/reject`, {
      method: 'PATCH',
      body: JSON.stringify({ rejectionReason: reason }),
    });
  },

  requestChangesVerification: async (id: string, explanation: string): Promise<any> => {
    return apiFetch(`/verification/${id}/request-changes`, {
      method: 'PATCH',
      body: JSON.stringify({ explanation }),
    });
  },
};

// ─────────────────────────────────────────────────
// PLACEMENT OFFICER SERVICE
// ─────────────────────────────────────────────────
export const placementOfficerService = {
  getDashboard: async (): Promise<any> => {
    return apiFetch('/placement-officer/dashboard');
  },

  getStudents: async (
    page = 1,
    limit = 10,
    q?: string,
    industry?: string
  ): Promise<any> => {
    const query = new URLSearchParams({
      page: String(page),
      limit: String(limit),
      ...(q ? { q } : {}),
      ...(industry ? { industry } : {}),
    });
    return apiFetch(`/placement-officer/students?${query.toString()}`);
  },

  getStudentById: async (id: string): Promise<any> => {
    return apiFetch(`/placement-officer/students/${id}`);
  },

  getOpportunities: async (
    page = 1,
    limit = 10,
    status?: string
  ): Promise<any> => {
    const query = new URLSearchParams({
      page: String(page),
      limit: String(limit),
      ...(status ? { status } : {}),
    });
    return apiFetch(`/placement-officer/opportunities?${query.toString()}`);
  },

  createOpportunity: async (body: any): Promise<any> => {
    return apiFetch('/placement-officer/opportunities', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  getApplications: async (
    page = 1,
    limit = 10
  ): Promise<any> => {
    const query = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    return apiFetch(`/placement-officer/applications?${query.toString()}`);
  },

  updateApplicationStatus: async (id: string, body: any): Promise<any> => {
    return apiFetch(`/placement-officer/applications/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },
};

// ─────────────────────────────────────────────────
// STUDENT PLACEMENTS SERVICE (Programme Slice 1, 2026-11-30)
// The student side of the placement loop: the ACTIVE opportunities,
// applying to one, and the student's own applications — the
// endpoints in the backend's placement-student.routes.ts. The
// applied state on the Placements page is driven by
// getMyApplications (the server's own record), never by a
// local-only flag.
// ─────────────────────────────────────────────────
export const studentPlacementsService = {
  getOpportunities: async (): Promise<any> => {
    return apiFetch('/students/me/opportunities');
  },

  getMyApplications: async (): Promise<any> => {
    return apiFetch('/students/me/applications');
  },

  apply: async (opportunityId: string, notes?: string): Promise<any> => {
    return apiFetch(`/students/me/opportunities/${opportunityId}/apply`, {
      method: 'POST',
      body: JSON.stringify(notes ? { notes } : {}),
    });
  },
};

// ─────────────────────────────────────────────────
// PROGRAMMES SERVICE (Programme Slice 4, 2026-11-30)
// Themed cohorts run by the placement cell / admins: browse and
// detail for every signed-in role, join/leave for students and
// mentors, and the organiser surface (create, edit, milestones,
// member lists) — the endpoints in the backend's
// programmes.routes.ts. The joined state on the programme pages
// is driven by getMyProgrammes + the detail's viewerEnrolment
// (the server's own record), never by a local-only flag.
// ─────────────────────────────────────────────────
export const programmesService = {
  list: async (): Promise<any> => {
    return apiFetch('/programmes');
  },

  get: async (id: string): Promise<any> => {
    return apiFetch(`/programmes/${id}`);
  },

  getMyProgrammes: async (): Promise<any> => {
    return apiFetch('/programmes/me');
  },

  getOrganised: async (): Promise<any> => {
    return apiFetch('/programmes/organised');
  },

  create: async (body: any): Promise<any> => {
    return apiFetch('/programmes', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  update: async (id: string, body: any): Promise<any> => {
    return apiFetch(`/programmes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  join: async (id: string): Promise<any> => {
    return apiFetch(`/programmes/${id}/join`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  leave: async (id: string): Promise<any> => {
    return apiFetch(`/programmes/${id}/leave`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  addMilestone: async (id: string, body: any): Promise<any> => {
    return apiFetch(`/programmes/${id}/milestones`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  removeMilestone: async (id: string, milestoneId: string): Promise<any> => {
    return apiFetch(`/programmes/${id}/milestones/${milestoneId}`, {
      method: 'DELETE',
    });
  },
};

// ─────────────────────────────────────────────────
// TALKS SERVICE (Programme Slice 5, 2026-11-30)
// Group sessions hosted by a mentor, a placement officer, or an
// admin — browse + detail for every signed-in role, RSVP /
// cancel-RSVP / my-talks for students, and the host surface
// (create with a real pasted meeting link, hosted list, cancel)
// — the endpoints in the backend's talks.routes.ts. Every RSVP
// state on the talk pages comes from the reads' viewerRsvp (the
// server's own record), never from a local flag.
// ─────────────────────────────────────────────────
export const talksService = {
  list: async (): Promise<any> => {
    return apiFetch('/talks');
  },

  get: async (id: string): Promise<any> => {
    return apiFetch(`/talks/${id}`);
  },

  getMyTalks: async (): Promise<any> => {
    return apiFetch('/talks/me');
  },

  getHosted: async (): Promise<any> => {
    return apiFetch('/talks/hosted');
  },

  create: async (body: any): Promise<any> => {
    return apiFetch('/talks', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  rsvp: async (id: string): Promise<any> => {
    return apiFetch(`/talks/${id}/rsvp`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  cancelRsvp: async (id: string): Promise<any> => {
    return apiFetch(`/talks/${id}/cancel-rsvp`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  cancel: async (id: string, reason?: string): Promise<any> => {
    return apiFetch(`/talks/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    });
  },

  // ── Live room (Live Talks Room, 2026-12-01) ──────────────────
  // The room lifecycle + the REST reads around the socket: the
  // host (or an admin) starts/ends the room, the stored
  // conversation and the attendance read through the same
  // host/admin/confirmed-attendee gate as the room itself, and
  // the host can regenerate the AI summary after an unavailable
  // end. Joining, presence, and sending are socket-only (see
  // src/lib/talk-socket.ts) — there is no REST send to fall back
  // to, by design.
  startRoom: async (id: string): Promise<any> => {
    return apiFetch(`/talks/${id}/room/start`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  endRoom: async (id: string): Promise<any> => {
    return apiFetch(`/talks/${id}/room/end`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  regenerateSummary: async (id: string): Promise<any> => {
    return apiFetch(`/talks/${id}/room/regenerate-summary`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  getMessages: async (id: string): Promise<any> => {
    return apiFetch(`/talks/${id}/messages`);
  },

  getAttendance: async (id: string): Promise<any> => {
    return apiFetch(`/talks/${id}/attendance`);
  },
};

// ─────────────────────────────────────────────────
// KUDOS SERVICE (Programme Slice 5, 2026-11-30)
// A student's public thank-you on a mentor's profile — list for
// any viewer (with the caller's viewerState), give (the backend
// enforces a real mentorship + one kudos per mentorship),
// delete-your-own, the mentor's received list, and the mentor's
// hide/unhide moderation switch — the endpoints in the backend's
// kudos.routes.ts.
// ─────────────────────────────────────────────────
export const kudosService = {
  listForMentor: async (mentorId: string): Promise<any> => {
    return apiFetch(`/mentors/${mentorId}/kudos`);
  },

  give: async (mentorId: string, text: string): Promise<any> => {
    return apiFetch(`/mentors/${mentorId}/kudos`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  },

  getMine: async (): Promise<any> => {
    return apiFetch('/mentors/me/kudos');
  },

  remove: async (id: string): Promise<any> => {
    return apiFetch(`/kudos/${id}`, {
      method: 'DELETE',
    });
  },

  setHidden: async (id: string, hidden: boolean): Promise<any> => {
    return apiFetch(`/kudos/${id}/hidden`, {
      method: 'PATCH',
      body: JSON.stringify({ hidden }),
    });
  },
};

// ─────────────────────────────────────────────────
// Q&A BOARD SERVICE (Programme Slice 6, 2026-11-30)
// The community question board — the endpoints in the backend's
// qa.routes.ts. Reads carry authors as name + role only; the
// question read carries the answers in the board's own order
// (accepted first, then helpful count, then time) with each
// answer's real helpfulCount and the viewer's own vote state
// (viewerHasVoted) — the pages render exactly what the reads
// report, never a local guess.
// ─────────────────────────────────────────────────
export const qaService = {
  listQuestions: async (params?: {
    search?: string;
    tag?: string;
    unanswered?: boolean;
  }): Promise<any> => {
    const query = new URLSearchParams();
    if (params?.search) query.set('search', params.search);
    if (params?.tag) query.set('tag', params.tag);
    if (params?.unanswered) query.set('unanswered', 'true');
    const qs = query.toString();
    return apiFetch(`/qa/questions${qs ? `?${qs}` : ''}`);
  },

  getQuestion: async (id: string): Promise<any> => {
    return apiFetch(`/qa/questions/${id}`);
  },

  createQuestion: async (body: any): Promise<any> => {
    return apiFetch('/qa/questions', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  createAnswer: async (questionId: string, body: any): Promise<any> => {
    return apiFetch(`/qa/questions/${questionId}/answers`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  acceptAnswer: async (questionId: string, answerId: string): Promise<any> => {
    return apiFetch(`/qa/questions/${questionId}/answers/${answerId}/accept`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  unacceptAnswer: async (questionId: string, answerId: string): Promise<any> => {
    return apiFetch(`/qa/questions/${questionId}/answers/${answerId}/unaccept`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  toggleHelpful: async (answerId: string): Promise<any> => {
    return apiFetch(`/qa/answers/${answerId}/helpful`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  myQuestions: async (): Promise<any> => {
    return apiFetch('/qa/questions/me');
  },

  myAnswers: async (): Promise<any> => {
    return apiFetch('/qa/answers/me');
  },

  deleteQuestion: async (id: string): Promise<any> => {
    return apiFetch(`/qa/questions/${id}`, {
      method: 'DELETE',
    });
  },

  deleteAnswer: async (id: string): Promise<any> => {
    return apiFetch(`/qa/answers/${id}`, {
      method: 'DELETE',
    });
  },
};

// ─────────────────────────────────────────────────
// PUBLIC PROFILES SERVICE (Programme Slice 5, 2026-11-30)
// The shareable, no-login mentor profile — GET /public/mentors/:id
// returns a strict whitelist payload (profile fields the mentor
// already shows in-app + real aggregates + visible kudos), or
// { id, isPublic: false } when the mentor's profile visibility
// is off. Nothing private is ever in this payload.
// ─────────────────────────────────────────────────
export const publicProfilesService = {
  getMentor: async (id: string): Promise<any> => {
    return apiFetch(`/public/mentors/${id}`);
  },
};

// ─────────────────────────────────────────────────
// SESSION AI SERVICE (Programme Slice 7, 2026-11-30)
// ─────────────────────────────────────────────────
// Mentorly AI session briefs, post-session wrap-ups, and
// mock-interview scorecards — the client for the backend
// session-ai module. Everything is read back from the server
// after every write; nothing here keeps a local copy. When the
// AI engine is unavailable the backend answers with an honest
// error message (and stores nothing), which callers surface
// as-is — it reads as information, not a crash.
export interface SessionBrief {
  id: string;
  sessionId: string;
  mentorshipId: string;
  mentorBrief: string;
  studentBrief: string;
  generatedBy: string;
  generatedAt: string;
}

export interface SessionWrapUp {
  id: string;
  sessionId: string;
  mentorshipId: string;
  coveredText: string;
  actionItemsText: string;
  writtenBy: string;
  summary: string | null;
  proposedItems: Array<{ title: string; description: string }>;
  summaryGeneratedAt: string | null;
  confirmedAt: string | null;
  confirmedBy: string | null;
  confirmedGoalIds: string[];
}

export interface SessionScorecard {
  id: string;
  sessionId: string;
  mentorshipId: string;
  scoredBy: string;
  isMockInterview: boolean;
  communication: number;
  problemSolving: number;
  technicalDepth: number;
  confidence: number;
  comment: string | null;
  sessionTitle?: string;
  sessionStartTime?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ScorecardTrend {
  scorecards: SessionScorecard[];
  averages: {
    communication: number;
    problemSolving: number;
    technicalDepth: number;
    confidence: number;
  } | null;
  count: number;
}

export const sessionAiService = {
  getBrief: async (sessionId: string): Promise<SessionBrief | null> => {
    return apiFetch(`/sessions/${sessionId}/brief`);
  },

  generateBrief: async (sessionId: string): Promise<SessionBrief> => {
    return apiFetch(`/sessions/${sessionId}/brief/generate`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  getWrapUp: async (sessionId: string): Promise<SessionWrapUp | null> => {
    return apiFetch(`/sessions/${sessionId}/wrapup`);
  },

  saveWrapUp: async (
    sessionId: string,
    body: { covered: string; actionItems: string },
  ): Promise<SessionWrapUp> => {
    return apiFetch(`/sessions/${sessionId}/wrapup`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  organiseWrapUp: async (sessionId: string): Promise<SessionWrapUp> => {
    return apiFetch(`/sessions/${sessionId}/wrapup/organise`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  confirmWrapUp: async (
    sessionId: string,
    body: { targetDate: string },
  ): Promise<SessionWrapUp> => {
    return apiFetch(`/sessions/${sessionId}/wrapup/confirm`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  getScorecard: async (sessionId: string): Promise<SessionScorecard | null> => {
    return apiFetch(`/sessions/${sessionId}/scorecard`);
  },

  saveScorecard: async (
    sessionId: string,
    body: {
      communication: number;
      problemSolving: number;
      technicalDepth: number;
      confidence: number;
      comment?: string;
    },
  ): Promise<SessionScorecard> => {
    return apiFetch(`/sessions/${sessionId}/scorecard`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  getMyScorecards: async (): Promise<ScorecardTrend> => {
    return apiFetch('/scorecards/me');
  },
};

// ─────────────────────────────────────────────────
// SKILL ROADMAP SERVICE (Programme Slice 7, 2026-11-30)
// ─────────────────────────────────────────────────
// The student's personal skill roadmap — generated by Mentorly
// AI from their real career record, stored server-side, and
// re-read after every change (generate / mark done / convert).
// A mentor's read-only view of a mentee's roadmap goes through
// getMentorshipRoadmap; the backend enforces the ACTIVE
// mentorship + mentor-only rule.
export interface RoadmapItem {
  itemId: string;
  title: string;
  why: string;
  order: number;
  done: boolean;
  goalId: string | null;
  mentorshipId: string | null;
}

export interface SkillRoadmap {
  id: string;
  studentUserId: string;
  items: RoadmapItem[];
  basedOn: {
    currentSkills: string[];
    targetRole: string;
    targetIndustry: string;
    careerGoals: string[];
  };
  generatedAt: string;
}

export const roadmapsService = {
  getMyRoadmap: async (): Promise<SkillRoadmap | null> => {
    return apiFetch('/students/me/roadmap');
  },

  generateMyRoadmap: async (): Promise<SkillRoadmap> => {
    return apiFetch('/students/me/roadmap/generate', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  // Deletes the student's own roadmap outright (2026-12-02) —
  // the backend resolves it from the caller's own profile and
  // 404s when none exists. The page re-reads afterwards and
  // lands on the honest no-roadmap state.
  deleteMyRoadmap: async (): Promise<{ deleted: boolean }> => {
    return apiFetch('/students/me/roadmap', {
      method: 'DELETE',
    });
  },

  setItemDone: async (itemId: string, done: boolean): Promise<SkillRoadmap> => {
    return apiFetch(`/students/me/roadmap/items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify({ done }),
    });
  },

  convertItem: async (
    itemId: string,
    body: { mentorshipId: string; targetDate: string },
  ): Promise<{ roadmap: SkillRoadmap; goal: any }> => {
    return apiFetch(`/students/me/roadmap/items/${itemId}/convert`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  getMentorshipRoadmap: async (mentorshipId: string): Promise<SkillRoadmap | null> => {
    return apiFetch(`/mentorships/${mentorshipId}/roadmap`);
  },
};

// ─────────────────────────────────────────────────
// CHATBOT SERVICE (2026-11-20, chatbot + RAG slice, frontend half)
// ─────────────────────────────────────────────────
// POST /chatbot/chat answers from the signed-in user's account data
// plus Mentorly platform info (RAG, backend-side). History is the
// prior turns only — the new message travels as `message`. When the
// AI engine is down or disabled the backend still answers 200 with
// aiAvailable: false and an honest "AI engine unavailable" reply;
// the widget renders that reply with an amber treatment, never a
// crash. GET /chatbot/status is called once when the chat panel
// first opens, never polled.
export interface ChatbotHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatbotChatResponse {
  reply: string;
  sources: ('account' | 'platform')[];
  aiAvailable: boolean;
  // Present only when the message attempted a profile change
  // (2026-11-30): the final outcome of the action. Streamed replies
  // also deliver it as an `action` SSE event (see below).
  action?: ChatbotAction;
}

export interface ChatbotStatusResponse {
  available: boolean;
  enabled: boolean;
  model: string;
  // AI typing speed in words per minute (2026-12-02). Optional:
  // a backend that has not been restarted since the deploy does
  // not send it yet — clients fall back to the default speed.
  typingSpeedWpm?: number;
}

// Profile actions (2026-11-30): when the user asks the chat to
// change their own profile, the backend reports the action state.
// 'applying' arrives as a stream event before the update runs (the
// widget shows its "Updating your profile…" loader); the final
// status — 'done', 'failed', or 'clarify' — arrives as a last
// action event and again on the done line / JSON reply.
//
// Platform actions (2026-11-30, Slice 1) — calendar notes, mentor
// leave, weekly availability — report through the same shape with
// their own `type`, and their 'applying' events carry a `label`:
// the loader text for that action ("Adding your calendar note…"),
// which the widget shows instead of the profile-specific line.
//
// Slice 3 (2026-11-30) adds the officer/admin action types —
// 'verification', 'matching', 'placement' — through the same shape.
//
// Programme Slice 4 (2026-11-30) adds 'programme' — the chatbot's
// programme list/detail/join/leave actions report through the same
// shape, with loader labels like "Joining the programme…".
//
// Programme Slice 5 (2026-11-30) adds 'talk' and 'kudos' — the
// chatbot's talk RSVP actions ("Reserving your seat…") and the
// kudos give report through the same shape.
//
// Programme Slice 6 (2026-11-30) adds 'qa' — the chatbot's board
// posts, board lists, and the "Ask the alumni network" grounded
// answers report through the same shape.
//
// Programme Slice 7 (2026-11-30) adds 'session_ai' and 'roadmap' —
// the chatbot's session-brief / scorecard reads and its roadmap
// reads + the mark-done write report through the same shape.
export interface ChatbotActionChange {
  field: string;
  label: string;
  value: string;
}

export interface ChatbotAction {
  type: 'profile_update' | 'calendar_note' | 'leave' | 'availability' | 'session' | 'mentorship_request' | 'notification' | 'goal' | 'feedback' | 'verification' | 'matching' | 'placement' | 'programme' | 'talk' | 'kudos' | 'qa' | 'session_ai' | 'roadmap';
  status: 'applying' | 'done' | 'failed' | 'clarify';
  changes: ChatbotActionChange[];
  /** Loader text for the 'applying' event; absent for profile actions. */
  label?: string;
}

// Streaming reply (2026-11-21, chatbot access + lag slice, frontend
// half). POST /chatbot/chat/stream is the same auth + body as
// POST /chatbot/chat but answers as SSE: one
// `data: {"token": "..."}` line per token, then a final
// `data: {"done": true, "reply": "...", "sources": [...],
// "aiAvailable": true}` line. When the AI engine is down before the
// first token the stream instead ends with a done line carrying the
// honest unavailable reply and `aiAvailable: false`. Validation /
// rate-limit / auth failures (400/429/401) return a normal JSON error
// BEFORE any stream starts, so they surface here as a thrown error
// and the widget falls back to the non-streaming sendMessage path.
// The token is resolved with the same getClerkToken() helper as
// apiFetch, and errors go through the same user-friendly mapping.
//
// Profile actions (2026-11-30) add `data: {"action": {...}}` lines:
// an "applying" event before the profile update runs, then the
// final outcome event; the done line repeats the final action, and
// it is also returned on the resolved ChatbotChatResponse.
export interface ChatbotStreamCallbacks {
  onToken: (token: string) => void;
  onAction?: (action: ChatbotAction) => void;
}

export const chatbotService = {
  sendMessage: async (
    message: string,
    history?: ChatbotHistoryItem[],
  ): Promise<ChatbotChatResponse> => {
    return apiFetch<ChatbotChatResponse>('/chatbot/chat', {
      method: 'POST',
      body: JSON.stringify({ message, ...(history ? { history } : {}) }),
    });
  },

  sendMessageStream: async (
    message: string,
    history: ChatbotHistoryItem[] | undefined,
    callbacks: ChatbotStreamCallbacks,
  ): Promise<ChatbotChatResponse> => {
    const token = await getClerkToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}/chatbot/chat/stream`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ message, ...(history ? { history } : {}) }),
      });
    } catch {
      // Same wording as apiFetchWithToken: the backend is down (or
      // unreachable), not a stream problem.
      throw new Error(
        `Could not reach the Mentorly server at ${API_BASE_URL}. Start the backend first (Terminal 1: npm run server in alumninetwork/backend) and try again.`,
      );
    }

    // A JSON error before the stream starts (400/401/429/500): throw
    // it like apiFetch does, so the caller can fall back.
    if (!response.ok) {
      const json = await response.json().catch(() => ({}));
      const rawMessage =
        json?.error?.message || json?.message || `HTTP error! status: ${response.status}`;
      throw new Error(toUserFriendlyErrorMessage(rawMessage, response.status));
    }

    if (!response.body) {
      throw new Error('The Mentorly AI reply ended unexpectedly. Please try again.');
    }

    // SSE parsing: lines arrive in arbitrary chunk boundaries, so
    // accumulate a text buffer and split on newlines as they complete.
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newlineIndex = buffer.indexOf('\n');
        while (newlineIndex !== -1) {
          const line = buffer.slice(0, newlineIndex).trim();
          buffer = buffer.slice(newlineIndex + 1);
          if (line.startsWith('data:')) {
            const payload = line.slice('data:'.length).trim();
            if (payload && payload !== '[DONE]') {
              const event = JSON.parse(payload);
              if (event.action && typeof event.action === 'object') {
                callbacks.onAction?.(event.action as ChatbotAction);
              }
              if (typeof event.token === 'string' && event.token.length > 0) {
                callbacks.onToken(event.token);
              }
              if (event.done === true) {
                return {
                  reply: typeof event.reply === 'string' ? event.reply : '',
                  sources: Array.isArray(event.sources) ? event.sources : [],
                  aiAvailable: event.aiAvailable !== false,
                  action:
                    event.action && typeof event.action === 'object'
                      ? (event.action as ChatbotAction)
                      : undefined,
                };
              }
            }
          }
          newlineIndex = buffer.indexOf('\n');
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // The reader may already be released after an error — ignore.
      }
    }
    // Stream ended without a done line: the reply is incomplete.
    throw new Error('The Mentorly AI reply ended unexpectedly. Please try again.');
  },

  getStatus: async (): Promise<ChatbotStatusResponse> => {
    return apiFetch<ChatbotStatusResponse>('/chatbot/status');
  },
};
