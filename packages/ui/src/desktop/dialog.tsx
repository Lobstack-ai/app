import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { G, p } from './p.js';
import { Btn, stage } from './parts.js';

/** The design's dialog over the whole desktop: a title and what it means, what scrolls, and its buttons. */
export function Dialog({ id = 'nab', title, sub, label = title, className, onClose, foot, children }: { id?: 'nab' | 'trp'; title: string; sub?: string; label?: string; /** Through p(). */ className?: string; onClose: () => void; foot?: ReactNode; children: ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = box.current!;
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>('textarea, input:not([type=file]):not([type=hidden]), select') ?? el).focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  /* A step that changes can take the focused button with it, and then no key reaches the box. */
  useEffect(() => {
    const lost = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented && document.activeElement === document.body) close.current();
    };
    window.addEventListener('keydown', lost);
    return () => window.removeEventListener('keydown', lost);
  }, []);
  return createPortal(
    <div
      id={id}
      className={p('nabx')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close.current();
        } else if (e.key === 'Tab') {
          const all = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled):not([hidden]), textarea, a[href]')];
          const at = all.indexOf(document.activeElement as HTMLElement);
          if (all.length > 0 && (e.shiftKey ? at <= 0 : at === all.length - 1)) {
            e.preventDefault();
            all[e.shiftKey ? all.length - 1 : 0]!.focus();
          }
        }
      }}
    >
      <div className={p('nab-bg')} onClick={onClose} />
      <div ref={box} className={`${p('nab dg')} ${className ?? ''}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        <header className={p('dg-h')}>
          <span className={p('two grow')}>
            <b>{title}</b>
            {sub ? <small className={p('muted')}>{sub}</small> : null}
          </span>
          <Btn kind="ghost icon" aria-label="Close" onClick={onClose}>
            <G i="x" s={16} />
          </Btn>
        </header>
        <div className={p('dg-b')}>{children}</div>
        {foot ? <footer className={p('dg-f')}>{foot}</footer> : null}
      </div>
    </div>,
    stage(),
  );
}
