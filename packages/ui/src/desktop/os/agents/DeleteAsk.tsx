import { useEffect, useState } from 'react';
import type { DataHolds, DataLeftovers, DataTarget } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { G, p } from '../../p.js';
import { Btn, Two } from '../../parts.js';

/**
 * Deleting an agent, a team or a workspace: exactly what goes, what stays, and one yes.
 * There is no undo, so it is counted before it is asked.
 */

export const n = (count: number, one: string, many = `${one}s`): string | null => (count === 0 ? null : `${count.toLocaleString()} ${count === 1 ? one : many}`);
export const listed = (parts: string[]): string => (parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);

/** "12 conversations, 48 receipts and 6 files", in the order they matter. */
export function whatGoes(h: DataHolds): string {
  return listed([n(h.conversations, 'conversation'), n(h.receipts, 'receipt'), n(h.files, 'file'), n(h.notes, 'thing it remembers', 'things it remembers'), n(h.automations, 'automation')].filter((x): x is string => x !== null));
}

export function DeleteAsk({ target, name, onClose, onDone }: { target: DataTarget; name: string; onClose: () => void; onDone: () => void }): JSX.Element {
  const actions = useActions();
  const [holds, setHolds] = useState<DataHolds | null>(null);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const team = target.channelId !== undefined;
  const place = target.spaceId !== undefined;
  const key = target.channelId ?? target.botId ?? target.spaceId;
  useEffect(() => {
    let live = true;
    actions.transport.request('data.holds', target).then(
      (h) => live && setHolds(h),
      (err: unknown) => live && setWrong(err instanceof Error ? err.message : String(err)),
    );
    return () => void (live = false);
    // The target is one thing, by its id.
  }, [actions, key]);
  const go = async (): Promise<void> => {
    setBusy(true);
    setWrong(null);
    if (await actions.deleteData(target).then((why) => (setWrong(why), why === null))) onDone();
    else setBusy(false);
  };
  const goes = holds ? whatGoes(holds) : '';
  const stuck = holds && holds.money !== 'none' ? (holds.money === 'has' ? `${name}’s wallet has money in it. Move it out in Wallet first, because the wallet is deleted too` : `Lobstack couldn’t check whether ${name}’s wallet has money in it. Try again in a moment`) : null;
  return (
    <div
      className={p('pp-box in')}
      role="alertdialog"
      aria-label={`Delete ${name}?`}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || busy) return;
        e.stopPropagation();
        onClose();
      }}
    >
      <b>Delete {name} for good?</b>
      {stuck ? (
        <p className={p('muted')}>{stuck}</p>
      ) : (
        <>
          <p className={p('muted')}>
            {holds === null ? 'Counting what it holds…' : goes ? `This deletes ${goes}. There’s no undo.` : 'It holds nothing yet. There’s no undo.'}
            {holds && holds.running > 0 ? ` ${holds.running === 1 ? 'The job it’s doing now stops.' : `The ${holds.running} jobs it’s doing now stop.`}` : ''}
          </p>
          <p className={p('muted')}>
            {team
              ? 'Its agents stay, with their own conversations. '
              : place
                ? 'Its agents stay, and so do its folder and the files in it. What they said and did in this workspace goes. '
              : holds?.teams.length
                ? `What it said in ${listed(holds.teams.map((t) => `#${t.replace(/^#/, '')}`))} goes too. The rest of ${holds.teams.length === 1 ? 'that team’s' : 'those teams’'} conversations stay. `
                : ''}
            Payments and costs stay in your books, and code it wrote stays on its branch in your project. Backups you already made keep their copy
          </p>
        </>
      )}
      {wrong ? (
        <p className={p('errt')} role="alert">
          {wrong}
        </p>
      ) : null}
      <div className={p('pp-btns')}>
        <button type="button" className={p('btn ghost')} onClick={onClose} disabled={busy} autoFocus>
          Cancel
        </button>
        <button type="button" className={p('btn')} onClick={() => void go()} disabled={busy || holds === null || stuck !== null}>
          {busy ? 'Deleting…' : `Delete ${name}`}
        </button>
      </div>
    </div>
  );
}

/** Removed before this version: hidden, with everything they held still on this computer. */
export function Leftovers({ of }: { of: 'agents' | 'teams' }): JSX.Element | null {
  const actions = useActions();
  const [left, setLeft] = useState<DataLeftovers | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = (): void => void actions.transport.request('data.leftovers', {}).then(setLeft, () => undefined);
  useEffect(load, [actions]);
  const list = left?.[of] ?? [];
  if (list.length === 0) return null;
  const what = list.length === 1 ? `1 ${of === 'agents' ? 'agent' : 'team'}` : `${list.length} ${of}`;
  const names = listed(list.slice(0, 6).map((x) => x.name).concat(list.length > 6 ? [`${list.length - 6} more`] : []));
  const go = async (): Promise<void> => {
    setBusy(true);
    for (const x of list) {
      const why = await actions.deleteData(of === 'agents' ? { botId: x.id } : { channelId: x.id });
      if (why) {
        actions.store.toast('warn', `${x.name}: ${why}`);
        break;
      }
    }
    setBusy(false);
    setAsking(false);
    load();
  };
  return (
    <div className={p('gl')}>
      <div className={p('gl-r')}>
        <G i="trash" s={18} />
        <Two grow note={asking ? `${names}. Their conversations, receipts, files and memory go. There’s no undo` : 'Removing used to hide them. Everything they held is still on this computer'}>
          {asking ? `Delete ${what} for good?` : `${what} you removed before`}
        </Two>
        {asking ? (
          <>
            <Btn kind="ghost" disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </Btn>
            <Btn disabled={busy} onClick={() => void go()}>
              {busy ? 'Deleting…' : 'Delete Them'}
            </Btn>
          </>
        ) : (
          <Btn onClick={() => setAsking(true)}>Delete…</Btn>
        )}
      </div>
    </div>
  );
}
