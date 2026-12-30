import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';
import { useExitThen } from '../lib/presence.js';
import './sharedui.css';

/**
 * The layer the sharing dialogs sit in: share this workspace, a conflict, an
 * item's history. Built like the report dialog -- a click-away scrim, one
 * scrolling body, a footer that stays on screen -- with Escape to close.
 */
export function SharedModal({
  title,
  lede,
  children,
  footer,
  onClose,
  labelId,
  width = 'normal',
}: {
  title: string;
  lede?: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
  labelId: string;
  width?: 'normal' | 'narrow';
}): JSX.Element {
  const exit = useExitThen(onClose);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const first = panel.current?.querySelector<HTMLElement>('[data-autofocus], input, button.btn--primary');
    first?.focus();
  }, []);

  return (
    <div
      className="shm"
      data-state={exit.state}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelId}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          exit.close();
        }
      }}
    >
      <button type="button" className="shm__scrim" onClick={exit.close} aria-label="Close" tabIndex={-1} />
      <div
        className={`shm__panel${width === 'narrow' ? ' shm__panel--narrow' : ''}`}
        ref={panel}
        onAnimationEnd={exit.onAnimationEnd}
      >
        <header className="shm__head">
          <h2 className="shm__title" id={labelId}>
            {title}
          </h2>
          {lede ? <p className="shm__lede">{lede}</p> : null}
        </header>
        <div className="shm__body">{children}</div>
        <footer className="shm__foot">{footer}</footer>
      </div>
    </div>
  );
}
