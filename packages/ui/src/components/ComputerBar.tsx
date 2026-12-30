import { useEffect, useState } from 'react';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import './computerbar.css';

/*
 * The bar across the top of the window while a bot has the computer (E8.2),
 * and the kill switch's two ways in: Ctrl+Alt+Esc here, and the same keys
 * anywhere when the desktop shell's global shortcut sends
 * `lobstack:computer-stop` to this window.
 */
export function ComputerBar(): JSX.Element | null {
  const actions = useActions();
  const state = useAppState();
  const [using, setUsing] = useState<{ botId?: string; app?: string } | null>(null);

  useEffect(() => {
    const stop = (): void => void actions.ask('computer.stop', {});
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && e.ctrlKey && e.altKey) {
        e.preventDefault();
        stop();
      }
    };
    globalThis.addEventListener('keydown', onKey);
    globalThis.addEventListener('lobstack:computer-stop', stop);
    const off = actions.listen('computer.state', (s) => setUsing(s.active && !s.halted ? { ...(s.botId ? { botId: s.botId } : {}), ...(s.app ? { app: s.app } : {}) } : null));
    return () => {
      globalThis.removeEventListener('keydown', onKey);
      globalThis.removeEventListener('lobstack:computer-stop', stop);
      off();
    };
  }, [actions]);

  if (!using) return null;
  const who = botById(state, using.botId)?.name ?? 'An agent';
  return (
    <div className="computerbar" role="status">
      <span className="computerbar__dot" aria-hidden="true" />
      <span className="computerbar__text">
        {who} is using {using.app || 'your computer'}. Every action asks you first.
      </span>
      <button type="button" className="btn btn--sm" onClick={() => void actions.ask('computer.stop', {})}>
        Stop · Ctrl+Alt+Esc
      </button>
    </div>
  );
}
