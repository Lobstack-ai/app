import { useEffect } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { G, p } from '../p.js';
import { Btn } from '../parts.js';
import { SettingsApp } from './SettingsApp.js';

/** Settings where there is no desktop to put its window on: a narrow window, or one page at a time. The same Settings, filling it. */
export function SettingsPage(): JSX.Element | null {
  const { settings } = useAppState();
  const actions = useActions();
  const open = settings !== null;
  useEffect(() => {
    if (!open) return undefined;
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented) actions.store.closeSettings();
    };
    globalThis.addEventListener('keydown', esc);
    return () => globalThis.removeEventListener('keydown', esc);
  }, [open, actions]);
  if (!open) return null;
  return (
    <div className="lobos os-setpage" role="dialog" aria-modal="true" aria-label="Settings">
      <div className={p('stage')}>
        <Btn kind="ghost" autoFocus onClick={() => actions.store.closeSettings()}>
          <G d="M15 5l-7 7 7 7" s={14} />
          Done
        </Btn>
        <section id="win-settings" className={p('win focus')}>
          <div className={p('inner')}>
            <SettingsApp front />
          </div>
        </section>
      </div>
    </div>
  );
}
