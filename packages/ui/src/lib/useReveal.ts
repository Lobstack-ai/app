import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './presence.js';
import { stepReveal, wordCut, type RevealState } from './streamReveal.js';

/**
 * How much of `full` to show, revealed at an even rate (UX 4).
 *
 * Text that was already there when the row mounted -- an old reply, a thread
 * opened mid-run -- shows at once; only what arrives afterwards is revealed.
 * Under reduced motion everything shows at once. `live` is whether more is
 * still coming; once it is not, the rest is shown quickly.
 */
export function useReveal(full: string, live: boolean): string {
  const [shown, setShown] = useState(full.length);
  const st = useRef<RevealState>({ pos: full.length, cps: 0 });
  const fullRef = useRef(full);
  const liveRef = useRef(live);
  fullRef.current = full;
  liveRef.current = live;
  const frame = useRef<number | null>(null);

  // A body that shrank or was replaced (an edit, a redaction): start from it.
  if (full.length < st.current.pos) st.current = { pos: full.length, cps: 0 };

  const behind = Math.floor(st.current.pos) < full.length;

  useEffect(() => {
    if (!behind || frame.current !== null) return undefined;
    if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
      st.current = { pos: fullRef.current.length, cps: 0 };
      setShown(fullRef.current.length);
      return undefined;
    }
    let last = performance.now();
    const tick = (now: number): void => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const text = fullRef.current;
      st.current = stepReveal(st.current, text.length, dt, liveRef.current);
      const cut = st.current.pos >= text.length ? text.length : wordCut(text, st.current.pos);
      setShown((v) => (v === cut ? v : cut));
      if (st.current.pos < text.length) frame.current = requestAnimationFrame(tick);
      else frame.current = null;
    };
    frame.current = requestAnimationFrame(tick);
    return undefined;
  }, [behind, full]);

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    },
    [],
  );

  return full.slice(0, Math.min(shown, full.length));
}
