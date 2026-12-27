import { useEffect, useRef, type ReactNode } from 'react';
import { G, p } from './p.js';

/** A question over one window, on the design's own sheet. Put it inside something that is `position: relative`. */
export function Sheet({ title, className, onClose, foot, children }: { title: string; className?: string; onClose: () => void; foot: ReactNode; children: ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  /* The keyboard goes into the sheet while it is up, and back to where it was after. */
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = box.current!;
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>('input:not([type=file]):not([type=hidden]), textarea') ?? el).focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    globalThis.addEventListener('keydown', esc, true);
    return () => globalThis.removeEventListener('keydown', esc, true);
  }, [onClose]);
  return (
    <>
      <div className={p('st-scrim')} onClick={onClose} />
      <div className={p('st-sheet wl-sh', className)} role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1} onKeyDown={(e) => {
          if (e.key !== 'Tab') return;
          const all = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled):not([hidden]), textarea, a[href]')];
          const at = all.indexOf(document.activeElement as HTMLElement);
          if (all.length > 0 && (e.shiftKey ? at <= 0 : at === all.length - 1)) {
            e.preventDefault();
            all[e.shiftKey ? all.length - 1 : 0]!.focus();
          }
        }}>
        <div className={p('row')}>
          <b className={p('grow wl-st')}>{title}</b>
          <button type="button" className={p('btn ghost icon')} aria-label="Close" onClick={onClose}>
            <G i="x" s={16} />
          </button>
        </div>
        {children}
        <div className={p('row g8 wl-ft')}>{foot}</div>
      </div>
    </>
  );
}
