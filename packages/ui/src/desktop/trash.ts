import { useEffect, useState } from 'react';
import type { TrashItem } from '@harness/core';
import { useActions } from '../state/app.js';
import { filesChanged, useFilesChanged } from './filesAt.js';

type Actions = ReturnType<typeof useActions>;
const said = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** What is in LobstackOS's Trash, newest first. Null until it is read, or where these files aren't ours. */
export function useTrash(): TrashItem[] | null {
  const actions = useActions();
  const changed = useFilesChanged();
  const [items, setItems] = useState<TrashItem[] | null>(null);
  useEffect(() => {
    let live = true;
    actions.transport.request('trash.list', {}).then(
      (r) => live && setItems(r.items),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [actions, changed]);
  return items;
}

/** Into the Trash, with an Undo. True when all of it went. */
export async function putInTrash(actions: Actions, things: ReadonlyArray<{ path: string; name: string }>): Promise<boolean> {
  const ids: string[] = [];
  let problem: string | null = null;
  for (const t of things) {
    try {
      ids.push((await actions.transport.request('files.trash', { path: t.path })).id);
    } catch (err) {
      problem = said(err);
    }
  }
  if (ids.length > 0) {
    filesChanged();
    actions.store.toast('info', ids.length === 1 && things.length === 1 ? `${things[0]!.name} moved to Trash` : `${ids.length} files moved to Trash`, { label: 'Undo', run: () => void putBack(actions, ids) });
  }
  if (problem) actions.store.toast('warn', problem);
  return problem === null;
}

export async function putBack(actions: Actions, ids: readonly string[], words = ids.length === 1 ? 'It’s back where it was' : `${ids.length} files are back where they were`): Promise<void> {
  try {
    const { restored, failed } = await actions.transport.request('trash.restore', { ids: [...ids] });
    filesChanged();
    if (failed[0]) actions.store.toast('warn', failed[0].why);
    else if (restored.length > 0) actions.store.toast('info', words);
  } catch (err) {
    actions.store.toast('warn', said(err));
  }
}

/** For good. Only after it was asked. */
export async function deleteForGood(actions: Actions, ids: readonly string[] | null): Promise<boolean> {
  let done = true;
  try {
    await actions.transport.request('trash.empty', ids ? { ids: [...ids] } : {});
  } catch (err) {
    actions.store.toast('warn', said(err));
    done = false;
  }
  filesChanged();
  return done;
}
