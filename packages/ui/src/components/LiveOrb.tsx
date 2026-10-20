import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Orb, orbSeed } from './Orb.js';
import { prefersReducedMotion } from '../lib/presence.js';
import type { LiveOrb as LiveOrbState } from '../lib/liveRuns.js';

/** How long a finished orb stays, calming to idle, before it is gone. */
export const SETTLE_MS = 1400;

/**
 * True for `SETTLE_MS` after `state` goes from live to nothing.
 *
 * Only an orb that was seen live settles: a reply that finished before the
 * thread was opened never shows one. Under reduced motion nothing settles.
 */
export function useSettling(state: LiveOrbState | null): boolean {
  const [settling, setSettling] = useState(false);
  const was = useRef(state);
  useEffect(() => {
    const before = was.current;
    was.current = state;
    if (state || !before || prefersReducedMotion()) {
      setSettling(false);
      return undefined;
    }
    setSettling(true);
    const t = setTimeout(() => setSettling(false), SETTLE_MS);
    return () => clearTimeout(t);
  }, [state]);
  return settling;
}

/**
 * The orb beside live work: `working` while an agent is at it, `waiting` while
 * it is stopped on a person's yes, and gone once it is done.
 *
 * Not gone in a frame, though. When the work ends the smoke slows to idle and
 * the orb fades out over `SETTLE_MS` (orb.css, `.liveorb.is-settling`), so
 * finishing reads as the agent coming to rest rather than an icon blinking
 * off.
 *
 * Decorative like every orb (aria-hidden); `label`, or whatever stands beside
 * it, carries the words.
 */
export function LiveOrb({
  state,
  size,
  seedId,
  className = '',
  label,
  children,
}: {
  state: LiveOrbState | null;
  size: number;
  /** An id to seed the smoke from, so neighbouring orbs are not twins. */
  seedId?: string;
  className?: string;
  /** Words for assistive tech and the tooltip where nothing beside the orb says them. */
  label?: string;
  /** What shows instead once the orb is at rest and gone: the idle pip, say. */
  children?: ReactNode;
}): JSX.Element | null {
  const settling = useSettling(state);
  if (!state && !settling) return children ? <>{children}</> : null;
  return <LiveOrbMark state={state} size={size} seedId={seedId} className={className} label={label} />;
}

/** The orb itself, live or settling; LiveOrb decides whether it is there. */
export function LiveOrbMark({
  state,
  size,
  seedId,
  className = '',
  label,
}: {
  state: LiveOrbState | null;
  size: number;
  seedId?: string;
  className?: string;
  label?: string;
}): JSX.Element {
  const orb = (
    <Orb
      size={size}
      state={state ?? 'idle'}
      seed={seedId ? orbSeed(seedId) : undefined}
      className={`liveorb${state ? '' : ' is-settling'}${label ? '' : ` ${className}`}`.trim()}
    />
  );
  if (!label) return orb;
  return (
    <span className={`liveorb-label ${className}`.trim()} role="img" aria-label={label} title={label}>
      {orb}
    </span>
  );
}
