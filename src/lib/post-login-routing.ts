/**
 * Post-login routing — the ONE place that decides where a freshly
 * signed-in user goes.
 *
 * WHY THIS EXISTS (2026-11-30): AuthForm used to navigate EVERY
 * completed sign-in straight to /onboarding and let the onboarding
 * page's own gate bounce people onward. A user who had already
 * finished onboarding therefore landed on the onboarding page on
 * every login — its form skeleton while /me loaded, and the full
 * form (with the "server unreachable" banner) whenever /me failed,
 * e.g. the backend being down or CORS rejecting the origin. Sign-in
 * now lands on /auth/continue, which asks this module where the
 * user belongs based on the REAL backend state (GET /me: role +
 * onboardingStatus) and only then navigates — the onboarding page
 * is never rendered for someone who does not belong there.
 *
 * The decision itself is pure (resolvePostLoginRoute) so it can be
 * unit-checked without a browser; fetchPostLoginDestination wires
 * it to the real services. The dashboard path mapping mirrors
 * dashboardPathFor() in use-role-guard.ts.
 */

export interface PostLoginMe {
  role?: string | null;
  onboardingStatus?: string | null;
  [key: string]: unknown;
}

export type PostLoginDestination =
  | { kind: 'route'; path: string }
  | { kind: 'backend-down' };

export function resolvePostLoginRoute(
  me: PostLoginMe | null,
  backendReachable: boolean,
): PostLoginDestination {
  if (!me) {
    // /me produced no user. Two very different causes, told apart
    // the same way the onboarding gate and the app layout already
    // tell them apart: the backend ANSWERING means a genuine 401
    // (signed out) — the login page is correct; silence means the
    // backend is down and the user gets the retry state, never the
    // onboarding form.
    return backendReachable
      ? { kind: 'route', path: '/login' }
      : { kind: 'backend-down' };
  }

  const status = me.onboardingStatus;
  if (status === 'UNDER_REVIEW' || status === 'SUBMITTED') {
    return { kind: 'route', path: '/onboarding/status' };
  }
  if (status === 'REJECTED' || status === 'CHANGES_REQUESTED') {
    return { kind: 'route', path: '/onboarding/review' };
  }
  if (status === 'APPROVED' && me.role && me.role !== 'PENDING') {
    return {
      kind: 'route',
      path: `/app/${me.role.toLowerCase().replace('_', '-')}/dashboard`,
    };
  }
  if (
    status === 'NOT_STARTED' ||
    status === 'IN_PROGRESS' ||
    !status ||
    me.role === 'PENDING'
  ) {
    // Includes APPROVED + PENDING as a defensive case: a role-
    // pending user has no dashboard path segment, and the backend
    // fence makes the combination impossible in practice — but the
    // onboarding role gate is the only safe landing if it ever
    // occurred.
    return { kind: 'route', path: '/onboarding' };
  }
  // Any other status for a user with a real role: their dashboard.
  // The app layout's /me check re-runs on landing and re-routes if
  // the state demands it.
  return {
    kind: 'route',
    path: `/app/${(me.role as string).toLowerCase().replace('_', '-')}/dashboard`,
  };
}

export async function fetchPostLoginDestination(deps: {
  getMe: (options?: { forceRefresh?: boolean }) => Promise<PostLoginMe | null>;
  isBackendReachable: () => Promise<boolean>;
}): Promise<PostLoginDestination> {
  // forceRefresh: the routing decision must use the CURRENT backend
  // state. The 30-second getMe cache may hold a pre-completion
  // snapshot (e.g. onboarding finished in another tab moments ago);
  // a stale NOT_STARTED must never win over a fresh APPROVED at the
  // moment of sign-in.
  let me: PostLoginMe | null = null;
  try {
    me = await deps.getMe({ forceRefresh: true });
  } catch {
    // A throwing getMe is treated exactly like a null result: the
    // reachability probe below decides between /login and the
    // backend-down state. No unhandled rejection escapes from here.
    me = null;
  }
  if (me) return resolvePostLoginRoute(me, true);
  let reachable = false;
  try {
    reachable = await deps.isBackendReachable();
  } catch {
    reachable = false;
  }
  return resolvePostLoginRoute(null, reachable);
}
