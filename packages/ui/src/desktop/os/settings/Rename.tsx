import { useState } from 'react';
import { COMPUTER_NAME_MAX } from '@harness/core';
import { filesChanged } from '../../filesAt.js';
import { useActions, useAppState } from '../../../state/app.js';
import { p } from '../../p.js';
import { Btn } from '../../parts.js';
import { useDo } from './rows.js';

/** Naming this computer, from About and from Settings › Home. */
export function useRename(name: string | undefined, onName: (name: string) => void): { form: JSX.Element | null; start: () => void } {
  const state = useAppState();
  const actions = useActions();
  const run = useDo();
  const [typed, setTyped] = useState<string | null>(null);
  /* Files and the desktop say it too. */
  const named = (n: string): void => {
    onName(n);
    filesChanged();
  };
  const save = async (): Promise<void> => {
    const was = name;
    const done = typed && was && typed !== was ? await run('machine.rename', { name: typed }) : null;
    setTyped(null);
    if (!done || !was) return;
    named(done.name);
    /* The same name on the phone and on lobstack.ai, when there is an account. */
    const mine = state.account?.status === 'ready' ? state.account.account?.deviceId : null;
    if (mine) void actions.renameDevice(mine, done.name);
    actions.store.toast('info', `This computer is now ${done.name}`, { label: 'Undo', run: () => void run('machine.rename', { name: was }).then((r) => r && named(r.name)) });
  };
  return {
    start: () => setTyped(name ?? ''),
    form:
      typed === null ? null : (
        <>
          <form
            className={p('s-ren')}
            id="s-renf"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.stopPropagation();
              setTyped(null);
            }}
          >
            <input id="s-ren" value={typed} maxLength={COMPUTER_NAME_MAX} aria-label="Computer name" autoComplete="off" spellCheck={false} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setTyped(e.target.value)} />
            <button className={p('btn white')}>Save</button>
            <Btn kind="ghost" onClick={() => setTyped(null)}>
              Cancel
            </Btn>
          </form>
          <small className={p('muted')}>Your phone and your Console pick up the new name by themselves</small>
        </>
      ),
  };
}
