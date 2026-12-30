import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../lib/presence.js';
import type { LiveState } from '../lib/liveRuns.js';

/** How long finished work's words stay, fading, before they are gone. tokens.css --dur-settle. */
export const SETTLE_MS = 1400;

/**
 * True for `SETTLE_MS` after `state` goes from live to nothing.
 *
 * For the one live mark that goes away when the work ends: the team's
 * activity chip ("2 agents working", ChannelActivity). Everything else that
 * shows live work is an agent's own face, which just comes to rest -- the
 * eyes ease back to the middle -- and needs no settling of its own.
 *
 * Only work that was seen live settles: a reply that finished before the
 * thread was opened never shows anything. Under reduced motion nothing settles.
 */
export function useSettling(state: LiveState | null): boolean {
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
