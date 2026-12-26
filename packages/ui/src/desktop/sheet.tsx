import { useEffect, type ReactNode } from 'react';
import { G, p } from './p.js';

/** A question over one window, on the design's own sheet. Put it inside something that is `position: relative`. */
export function Sheet({ title, className, onClose, foot, children }: { title: string; className?: string; onClose: () => void; foot: ReactNode; children: ReactNode }): JSX.Element {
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
      <div className={p('st-sheet wl-sh', className)} role="dialog" aria-modal="true" aria-label={title}>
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
