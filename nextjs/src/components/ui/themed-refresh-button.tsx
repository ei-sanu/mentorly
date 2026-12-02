'use client';

import { useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';

// ─── Themed refresh button (2026-12-02, refresh-button slice) ──────
// The ONE refresh button for the whole platform, replacing the plain
// outline <Button> + RefreshCw pattern that used to be copy-pasted
// into every page header. Design, in the platform's settled language:
// a fully-rounded glass pill (.glass-thin — the iOS thin material
// with its stone-deep hairline, inner highlight, warm shadow and the
// solid fallbacks for no-blur / reduced-transparency), the refresh
// glyph in Coral (the single accent, in its settled role), the label
// in platform ink, a gentle lift on hover and a soft press on click.
// While a refresh runs, the glyph spins and a tiny coral dot beside
// the label pings softly — the signature "it's working" moment.
// Reduced motion: no spin, no ping, no lift — the label swaps to the
// refreshing label instead, so the state is still obvious.
//
// Spin wiring: pass `refreshing` when the page has a loading state
// (every current call site does) and the spin follows it exactly.
// Without `refreshing`, the button spins for the duration of the
// click handler (awaiting it if it returns a promise), with a short
// minimum display so even an instant local re-read gives feedback.

const TAP_SPIN_MIN_MS = 500;

export function ThemedRefreshButton({
  onClick,
  refreshing,
  disabled,
  label = 'Refresh',
  refreshingLabel = 'Refreshing…',
  iconOnly = false,
  className = '',
  title,
  ariaLabel,
}: {
  onClick: () => void | Promise<unknown>;
  refreshing?: boolean;
  disabled?: boolean;
  label?: string;
  refreshingLabel?: string;
  iconOnly?: boolean;
  className?: string;
  title?: string;
  ariaLabel?: string;
}) {
  const [tapSpin, setTapSpin] = useState(false);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const controlled = refreshing !== undefined;
  const spinning = controlled ? !!refreshing : tapSpin;

  const handleClick = async () => {
    if (controlled) {
      onClick();
      return;
    }
    if (tapSpin) return;
    setTapSpin(true);
    const startedAt = Date.now();
    try {
      await onClick();
    } finally {
      const remaining = TAP_SPIN_MIN_MS - (Date.now() - startedAt);
      if (tapTimer.current) clearTimeout(tapTimer.current);
      if (remaining > 0) {
        tapTimer.current = setTimeout(() => setTapSpin(false), remaining);
      } else {
        setTapSpin(false);
      }
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel || (iconOnly ? label : undefined)}
      aria-busy={spinning}
      className={`glass-thin group inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-full text-sm font-medium text-neutral-900 transition-all duration-200 hover:-translate-y-px hover:brightness-[1.03] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-coral/60 disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100 ${
        iconOnly ? 'w-9 px-0' : 'px-4'
      } ${spinning ? 'ring-2 ring-coral/25' : ''} ${className}`}
    >
      <RefreshCw
        className={`h-4 w-4 shrink-0 text-coral ${spinning ? 'motion-safe:animate-spin' : ''}`}
      />
      {!iconOnly && (
        <>
          {spinning && (
            <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full rounded-full bg-coral opacity-60 motion-safe:animate-ping" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-coral" />
            </span>
          )}
          <span>
            {spinning ? (
              <>
                <span className="motion-reduce:hidden">{label}</span>
                <span className="hidden motion-reduce:inline">{refreshingLabel}</span>
              </>
            ) : (
              label
            )}
          </span>
        </>
      )}
    </button>
  );
}
