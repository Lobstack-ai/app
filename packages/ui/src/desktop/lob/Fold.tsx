import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { G } from '../p.js';

/** Said by anything in a conversation that opens or closes, so the page stays where the reader is and doesn't run to the end. */
export const FOLDED = 'lob-fold';
export const tellFold = (el: Element | null): void => void el?.dispatchEvent(new CustomEvent(FOLDED, { bubbles: true }));

/** Less than this over the line isn't worth a button. */
const SPARE = 120;

/** Something long, cut short with a way to the rest. What fits shows whole, with nothing added. */
export function Fold({ max, off = false, open: from = false, children }: { /** In px, and never more than most of the window. */ max: number; /** Never cut: it is still being written, or typed in. */ off?: boolean; /** Starts whole. */ open?: boolean; children: ReactNode }): JSX.Element {
  const inner = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? from;
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el || off) return setLong(false);
    const measure = (): void => setLong(el.offsetHeight > Math.min(max, innerHeight * 0.6) + SPARE);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [max, off]);
  const shut = long && !open;
  return (
    <div className="lob-fold" ref={box} data-shut={shut || undefined} style={{ '--fold': `${max}px` } as React.CSSProperties}>
      <div className="lob-fold-in">
        <div ref={inner}>{children}</div>
      </div>
      {long ? (
        <button
          type="button"
          className="lob-fold-b"
          aria-expanded={open}
          onClick={() => {
            tellFold(box.current);
            setChosen(!open);
            /* Closing something long would leave the reader far below it. */
            if (open) requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'nearest' }));
          }}
        >
          <span>{open ? 'Show Less' : 'Show All'}</span>
          <G i="chev_r" s={12} />
        </button>
      ) : null}
    </div>
  );
}
