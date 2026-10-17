import { useEffect, useRef } from 'react';
import { mountOrb, type OrbHandle, type OrbState } from './orb/orbRenderer.js';
import './orb.css';

export type { OrbState } from './orb/orbRenderer.js';

/**
 * The Lobstack Orb, the brand mark (2026-10-16): dark glass with live smoke
 * inside. `state` changes the smoke, never the glass. The same component as
 * the website's (see orb/orbRenderer.ts), so the orb on lobstack.ai is the orb
 * in the app.
 *
 * WHERE IT GOES
 *
 * It is a mark, not decoration, and it means one thing per state:
 *
 *   working   your account is opening, the app is starting
 *   waiting   something is waiting for a person's yes (small, beside the ask)
 *   approved  a person just said yes -- briefly; the one place gold appears
 *   idle      nothing needs you: an empty state, or a screen that failed
 *
 * Decorative: it says nothing a sighted reader needs, so it is aria-hidden and
 * whatever it stands beside carries the words ("Connecting…", "Nothing needs
 * you."). Without WebGL it is a still CSS sphere (orb.css, `.orb.no-gl`).
 */
export function Orb({
  size,
  state = 'idle',
  shadow,
  still = false,
  seed,
  className = '',
}: {
  /** CSS pixels, or any CSS length. The brand sizes: 16, 24, 40, 64, 132. */
  size: number | string;
  state?: OrbState;
  /** The contact shadow under the glass. Default: on from 48px, as the site. */
  shadow?: boolean;
  still?: boolean;
  /** Where the smoke starts, so two orbs side by side are not twins. */
  seed?: number;
  className?: string;
}): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const handle = useRef<OrbHandle | null>(null);
  const initial = useRef(state);
  const withShadow = shadow ?? (typeof size === 'number' ? size >= 48 : true);

  useEffect(() => {
    if (!canvas.current) return undefined;
    const h = mountOrb(canvas.current, { state: initial.current, shadow: withShadow, still, seed });
    wrap.current?.classList.toggle('no-gl', !h);
    handle.current = h;
    return () => {
      h?.destroy();
      handle.current = null;
    };
  }, [withShadow, still, seed]);

  useEffect(() => {
    initial.current = state;
    handle.current?.set(state);
  }, [state]);

  const dim = typeof size === 'number' ? `${size}px` : size;
  return (
    <span
      ref={wrap}
      className={`orb orb--${state} ${className}`.trim()}
      style={{ width: dim, height: dim }}
      aria-hidden="true"
    >
      <canvas ref={canvas} />
    </span>
  );
}

/** A stable seed from an id, so a card's orb keeps its smoke across renders. */
export function orbSeed(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) h = (h * 31 + id.charCodeAt(i)) % 9973;
  return 3 + (h % 997) / 37;
}
