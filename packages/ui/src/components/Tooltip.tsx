import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import './tooltip.css';

/**
 * A tooltip for the few places where the tip is the point.
 *
 * The app has a hundred native `title`s and most should stay that way: a
 * browser tooltip is slow, unstyled and invisible to the keyboard, which is
 * exactly right for a truncated name. It is wrong for a reason -- why a model
 * picker is disabled, what kind of step a dot is, what an icon-only button in
 * the rail does -- because a reason you can only get with a mouse held still
 * for a second and a half is a reason most people never read.
 *
 * So this one opens on hover after a short delay and at once on keyboard
 * focus, closes on leave, blur and Escape, sits in a portal so no overflow
 * clips it, and describes its anchor through `aria-describedby`. Once one tip
 * has been shown, the next opens without the delay, so running the pointer
 * along a row of dots reads them in turn instead of waiting at each.
 */

type Side = 'top' | 'bottom' | 'right';

const OPEN_DELAY_MS = 450;
/** How recently a tip must have closed for the next to skip the delay. */
const WARM_MS = 400;
const GAP = 6;
const EDGE = 8;

let lastClosedAt = 0;

interface Pos {
  left: number;
  top: number;
  side: Side;
}

function place(anchor: DOMRect, tip: DOMRect, want: Side): Pos {
  const vw = globalThis.innerWidth;
  const vh = globalThis.innerHeight;
  let side = want;
  if (side === 'top' && anchor.top - tip.height - GAP < EDGE) side = 'bottom';
  else if (side === 'bottom' && anchor.bottom + tip.height + GAP > vh - EDGE) side = 'top';
  else if (side === 'right' && anchor.right + tip.width + GAP > vw - EDGE) side = 'top';

  let left: number;
  let top: number;
  if (side === 'right') {
    left = anchor.right + GAP;
    top = anchor.top + anchor.height / 2 - tip.height / 2;
  } else {
    left = anchor.left + anchor.width / 2 - tip.width / 2;
    top = side === 'top' ? anchor.top - tip.height - GAP : anchor.bottom + GAP;
  }
  left = Math.max(EDGE, Math.min(left, vw - tip.width - EDGE));
  top = Math.max(EDGE, Math.min(top, vh - tip.height - EDGE));
  return { left, top, side };
}

type AnyProps = Record<string, unknown> & {
  'aria-label'?: string;
  'aria-describedby'?: string;
};

export function Tooltip({
  tip,
  children,
  side = 'top',
}: {
  tip: ReactNode;
  /** One element. It keeps its own handlers; these are chained after them. */
  children: ReactElement<AnyProps>;
  side?: Side;
}): JSX.Element {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<Pos | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = (): void => {
    if (timer.current) globalThis.clearTimeout(timer.current);
    timer.current = null;
  };

  const show = useCallback((now: boolean) => {
    clear();
    if (now || Date.now() - lastClosedAt < WARM_MS) setOpen(true);
    else timer.current = globalThis.setTimeout(() => setOpen(true), OPEN_DELAY_MS);
  }, []);

  const hide = useCallback(() => {
    clear();
    setOpen((was) => {
      if (was) lastClosedAt = Date.now();
      return false;
    });
    setPos(null);
  }, []);

  useEffect(() => clear, []);

  // Measure after the bubble exists, before it is painted.
  useLayoutEffect(() => {
    if (!open) return;
    const target = anchor.current?.firstElementChild ?? anchor.current;
    const b = bubble.current;
    if (!target || !b) return;
    setPos(place(target.getBoundingClientRect(), b.getBoundingClientRect(), side));
  }, [open, side, tip]);

  // A tip that stays put while the page scrolls under it points at nothing.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') hide();
    };
    globalThis.addEventListener('scroll', hide, true);
    globalThis.addEventListener('keydown', onKey);
    return () => {
      globalThis.removeEventListener('scroll', hide, true);
      globalThis.removeEventListener('keydown', onKey);
    };
  }, [open, hide]);

  // When the tip says exactly what the anchor's name already says (an icon
  // button labelled "New bot" with the tip "New bot"), describing it as well
  // would have a screen reader say it twice.
  const describe = typeof tip !== 'string' || children.props['aria-label'] !== tip;
  const child = describe
    ? cloneElement(children, {
        'aria-describedby': [children.props['aria-describedby'], id].filter(Boolean).join(' '),
      })
    : children;

  return (
    <span
      className="tip-anchor"
      ref={anchor}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'touch') show(false);
      }}
      onPointerLeave={hide}
      onPointerDown={hide}
      onFocus={(e) => {
        // Keyboard focus only: a click also focuses, and a tip that pops up
        // under the pointer the moment you press is noise.
        if ((e.target as HTMLElement).matches?.(':focus-visible')) show(true);
      }}
      onBlur={hide}
    >
      {child}
      {describe ? (
        <span id={id} hidden>
          {tip}
        </span>
      ) : null}
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={bubble}
              className="tip"
              role="tooltip"
              data-side={pos?.side ?? side}
              data-ready={pos ? '' : undefined}
              style={pos ? { left: pos.left, top: pos.top } : undefined}
            >
              {tip}
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}
