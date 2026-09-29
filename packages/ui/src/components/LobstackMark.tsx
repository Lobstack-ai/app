import { useId } from 'react';
import './lobstackmark.css';

/**
 * The Lobstack mark, drawn.
 *
 * It was two PNGs, a light cut and a dark one, with CSS showing the one for
 * the theme. At 24 CSS pixels that is a 128px bitmap resampled by the browser
 * at whatever the zoom and the display's scale happen to be -- soft at 125%,
 * softer at 150%. Paths are sharp at every zoom, and one element can take the
 * theme's colours instead of shipping two.
 *
 * The paths are the ones in apps/desktop/src-tauri/icons/source/
 * lobstack-mark.svg, which every app icon is generated from;
 * LobstackMark.test.tsx fails if this copy drifts. The shading is two
 * gradients whose colours are tokens (--mark-*), so the light and dark cuts
 * are the same drawing.
 *
 * The viewBox is the mark's ink, so `size` is the height of the L itself --
 * the same box the trimmed PNG filled.
 */

export const MARK_SILHOUETTE =
  'M189 54C205 45 242 50 242 82L242 280C242 305 225 330 194 338L396 339C414 339 422 358 410 372L330 479C318 495 300 506 275 506L77 506C35 506 5 476 5 435L5 198C5 172 22 148 50 133Z';
export const MARK_FRONT =
  'M194 338L396 339C414 339 422 358 410 372L330 479C318 495 300 506 275 506L77 506C45 506 28 478 42 452C62 416 130 368 194 338Z';

export function LobstackMark({
  size = 24,
  title,
  className = '',
}: {
  size?: number;
  /** The accessible name. Leave empty only where the mark is decoration. */
  title?: string;
  className?: string;
}): JSX.Element {
  // Two marks on one page must not share gradient ids: the second would paint
  // with the first's, which is invisible until one of them is display: none.
  const id = `lm${useId().replace(/[^a-z0-9]/gi, '')}`;
  return (
    <svg
      className={`lmark ${className}`.trim()}
      width={size}
      height={size}
      viewBox="5 51 413 455"
      role={title ? 'img' : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <defs>
        <linearGradient id={`${id}b`} gradientUnits="userSpaceOnUse" x1="200" y1="55" x2="110" y2="330">
          <stop offset="0" className="lmark__back-a" />
          <stop offset="1" className="lmark__back-b" />
        </linearGradient>
        <linearGradient id={`${id}f`} gradientUnits="userSpaceOnUse" x1="110" y1="440" x2="400" y2="360">
          <stop offset="0" className="lmark__front-a" />
          <stop offset="1" className="lmark__front-b" />
        </linearGradient>
      </defs>
      <path d={MARK_SILHOUETTE} fill={`url(#${id}b)`} />
      <path d={MARK_FRONT} fill={`url(#${id}f)`} />
    </svg>
  );
}
