import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { shortcutsSheet } from '../../lib/shortcutsSheet.js';
import { KEYS } from '../menus.js';
import { G, p } from '../p.js';
import { stage } from '../parts.js';

/** Help › Keyboard Shortcuts. */
export function Keys(): JSX.Element | null {
  const open = useSyncExternalStore(shortcutsSheet.subscribe, shortcutsSheet.isOpen, shortcutsSheet.isOpen);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const before = document.activeElement as HTMLElement | null;
    box.current?.querySelector('button')?.focus();
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      shortcutsSheet.close();
    };
    const away = (e: PointerEvent): void => {
      if (!box.current?.contains(e.target as Node)) shortcutsSheet.close();
    };
    globalThis.addEventListener('keydown', esc, true);
    globalThis.addEventListener('pointerdown', away, true);
    return () => {
      globalThis.removeEventListener('keydown', esc, true);
      globalThis.removeEventListener('pointerdown', away, true);
      before?.focus?.({ preventScroll: true });
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div id="keys" ref={box} role="dialog" aria-label="Keyboard shortcuts">
      <div className={p('row')} style={{ marginBottom: 8 }}>
        <b className={p('grow')} style={{ fontSize: 15 }}>
          Keyboard shortcuts
        </b>
        <button type="button" className={p('tbtn')} aria-label="Close" onClick={() => shortcutsSheet.close()}>
          <G i="x" s={16} />
        </button>
      </div>
      {KEYS.map(([keys, words]) => (
        <div key={words} className={p('krow')}>
          {keys.map((k) => (
            <span key={k} className={p('kc')}>
              {k}
            </span>
          ))}
          <span className={p('grow muted r')}>{words}</span>
        </div>
      ))}
      <div className={p('sm muted')} style={{ marginTop: 10 }}>
        Every button works from the keyboard. Nothing needs a mouse
      </div>
    </div>,
    stage(),
  );
}
