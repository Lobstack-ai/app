import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ComputerHolds, Id } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { DeleteAsk, listed, n } from '../os/agents/DeleteAsk.js';
import { p } from '../p.js';
import { Btn, stage } from '../parts.js';
import { spacesNow } from '../spaces.js';

/** Deleting a workspace, or a whole computer with its own agents. Asked over the desk, from wherever it is listed. */
export type PlaceAsk = { space: Id } | { computer: Id };

export function DeletePlace({ ask, onClose, onSpaceGone }: { ask: PlaceAsk; onClose: () => void; /** Its windows and the desk it was on go too. */ onSpaceGone: (id: Id) => void }): JSX.Element | null {
  const actions = useActions();
  const state = useAppState();
  const [name] = useState(() => {
    if ('computer' in ask) return state.workspaces.find((w) => w.id === ask.computer)?.name ?? '';
    const { spaces, closed } = spacesNow();
    return [...spaces, ...closed].find((s) => s.id === ask.space)?.name ?? '';
  });
  return createPortal(
    <div id="gone">
      <div className={p('st-scrim')} onClick={onClose} />
      <div className={`${p('st-sheet')} gone-sh`}>
        {'space' in ask ? (
          <DeleteAsk
            target={{ spaceId: ask.space }}
            name={name}
            onClose={onClose}
            onDone={() => {
              onClose();
              onSpaceGone(ask.space);
              actions.store.toast('info', `${name} is deleted. Its agents and its folder are still here`);
            }}
          />
        ) : (
          <DeleteComputer id={ask.computer} name={name} onClose={onClose} />
        )}
      </div>
    </div>,
    stage(),
  );
}

/** Everything in it goes, so its name is typed: one click too many can't do this. */
function DeleteComputer({ id, name, onClose }: { id: Id; name: string; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const { workspaces, activeWorkspaceId } = useAppState();
  const [holds, setHolds] = useState<ComputerHolds | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const shared = workspaces.find((w) => w.id === id)?.shared;
  const next = workspaces.find((w) => w.id !== id && !w.problem)?.name;
  const words = (err: unknown): string => (err instanceof Error ? err.message : String(err)).replace(/\.$/, '');
  useEffect(() => {
    let live = true;
    actions.transport.request('workspace.holds', { workspaceId: id }).then(
      (h) => live && setHolds(h),
      (err: unknown) => live && setWrong(words(err)),
    );
    return () => void (live = false);
  }, [actions, id]);
  const same = typed.trim() === name.trim();
  const go = async (): Promise<void> => {
    if (!same || busy || !holds || holds.stuck) return;
    setBusy(true);
    setWrong(null);
    const done = await actions.removeWorkspace(id, typed.trim());
    if (done.ok) {
      onClose();
      actions.store.toast('info', `${name} is deleted, with everything in it`);
    } else {
      setWrong(done.message.replace(/\.$/, ''));
      setBusy(false);
    }
  };
  const goes = holds ? listed([n(holds.agents, 'agent'), n(holds.conversations, 'conversation'), n(holds.receipts, 'receipt'), n(holds.files, 'file')].filter((x): x is string => x !== null)) : '';
  return (
    <form
      className={p('pp-box in')}
      role="alertdialog"
      aria-label={`Delete ${name}?`}
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || busy) return;
        e.stopPropagation();
        onClose();
      }}
    >
      <b>Delete {name} for good?</b>
      {holds?.stuck ? (
        <p className={p('muted')}>{holds.stuck}</p>
      ) : (
        <>
          <p className={p('muted')}>
            {holds === null ? (wrong ? 'Nothing was deleted' : 'Counting what is in it…') : `This deletes ${goes || 'everything in it'}. There’s no undo.`}
            {holds && holds.running > 0 ? ` ${holds.running === 1 ? 'The job going on in it stops.' : `The ${holds.running} jobs going on in it stop.`}` : ''}
          </p>
          <p className={p('muted')}>
            {shared ? `It’s shared with ${shared.team}. This deletes your copy, and the team keeps theirs. ` : ''}
            Your own files and projects aren’t touched, and your other computers stay{id === activeWorkspaceId && next ? `, and you go to ${next}` : ''}
          </p>
          <label className={p('fld')}>
            Type {name} to delete it
            <input autoFocus value={typed} autoComplete="off" spellCheck={false} disabled={busy} onChange={(e) => setTyped(e.target.value)} />
          </label>
        </>
      )}
      {wrong ? (
        <p className={p('errt')} role="alert">
          {wrong}
        </p>
      ) : null}
      <div className={p('pp-btns')}>
        <Btn kind="ghost" disabled={busy} onClick={onClose}>
          {holds?.stuck ? 'Close' : 'Cancel'}
        </Btn>
        {holds?.stuck ? null : (
          <button type="submit" className={p('btn')} disabled={busy || !same || holds === null}>
            {busy ? 'Deleting…' : `Delete ${name}`}
          </button>
        )}
      </div>
    </form>
  );
}
