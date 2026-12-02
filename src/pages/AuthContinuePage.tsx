'use client';

/**
 * /auth/continue — the neutral landing after ANY completed sign-in
 * (email + password, sign-up verification, OAuth return, password-
 * reset completion). AuthForm and the OAuth redirect URLs point
 * here instead of /onboarding (2026-11-30 fix).
 *
 * This page renders NO product UI of its own — only a neutral
 * "checking" state (and, if the backend cannot be reached, the
 * amber server-unreachable banner with Retry). It fetches the real
 * backend state once (GET /me, force-refreshed, via
 * fetchPostLoginDestination in src/lib/post-login-routing.ts) and
 * replaces the route with the correct destination:
 *   APPROVED              → the role's dashboard
 *   UNDER_REVIEW/SUBMITTED → /onboarding/status
 *   REJECTED/CHANGES_REQ.  → /onboarding/review
 *   NOT_STARTED/PENDING    → /onboarding (role gate lives there)
 *   genuine 401            → /login
 *   backend unreachable    → banner + Retry, here — never the
 *                            onboarding form.
 * A user who already finished onboarding therefore never sees the
 * onboarding page, not even its loading skeleton.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/mock-auth';
import { userService } from '@/services/api';
import { Button } from '@/components/ui/button';
import { fetchPostLoginDestination } from '@/lib/post-login-routing';

export default function AuthContinuePage() {
  const router = useRouter();
  const { isLoaded, isSignedIn } = useAuth();
  const [backendDown, setBackendDown] = useState(false);
  const startedRef = useRef(false);

  const runCheck = useCallback(async () => {
    const dest = await fetchPostLoginDestination({
      getMe: (options) => userService.getMe(options),
      isBackendReachable: () => userService.isBackendReachable(),
    });
    if (dest.kind === 'backend-down') {
      setBackendDown(true);
    } else {
      router.replace(dest.path);
    }
  }, [router]);

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      router.replace('/login');
      return;
    }
    // One-shot per mount. `router` is intentionally NOT a dep: the
    // router object gets a fresh identity on every render (the React
    // app's navigation shim does this by construction), so keying
    // the effect on it would re-run the check — and its navigation —
    // on every render. Same pattern as the app layout's guard.
    if (startedRef.current) return;
    startedRef.current = true;
    void runCheck();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, isSignedIn]);

  const handleRetry = () => {
    setBackendDown(false);
    void runCheck();
  };

  if (backendDown) {
    return (
      <div className="glass-theme flex min-h-screen items-center justify-center bg-[#f2f2f2] px-4">
        <div className="w-full max-w-md rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="alert">
          <p className="font-bold">Mentorly server is unreachable</p>
          <p className="mt-1">You are signed in, but your profile could not be loaded because the backend (localhost:3000) is not responding. Start the backend, then retry — do not sign in again.</p>
          <Button type="button" className="mt-2" onClick={handleRetry}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="glass-theme flex min-h-screen flex-col items-center justify-center gap-4 bg-[#f2f2f2] px-4" role="status" aria-busy="true">
      <div className="glass-panel flex w-fit items-center gap-2.5 rounded-full px-4 py-2 text-xs text-neutral-500">
        <span className="flex items-center gap-1" aria-hidden="true">
          <span className="glass-thinking-dot h-1.5 w-1.5 rounded-full bg-current" />
          <span className="glass-thinking-dot h-1.5 w-1.5 rounded-full bg-current" />
          <span className="glass-thinking-dot h-1.5 w-1.5 rounded-full bg-current" />
        </span>
        Checking authorization status…
      </div>
    </div>
  );
}
