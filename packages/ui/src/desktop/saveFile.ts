import { FILE_PIECE, type FilePlace } from '@harness/core';
import type { Actions } from '../state/app.js';
import { filesAt, filesChanged } from './filesAt.js';
import { openFile } from './openFile.js';
import { here } from './spaces.js';
import { putInTrash } from './trash.js';

/** Put something the person made into one of their folders on this computer. Never over a file that is there. */

export const base64 = (bytes: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
export const plainFileName = (name: string): string => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/[. ]+$/, '').trim() || 'Untitled';

/** The workspace's own folder, else the first of these places the computer has. */
export async function placeFor(actions: Actions, first: FilePlace['id'], own = false): Promise<{ path: string; name: string } | null> {
  const folder = own ? here().folder : null;
  if (folder) return { path: folder, name: folder.split(/[\\/]/).filter(Boolean).pop() ?? folder };
  const { places } = await actions.transport.request('files.places', {});
  const at = places.find((x) => x.id === first) ?? places.find((x) => x.id === 'documents') ?? places.find((x) => x.id === 'home');
  return at ? { path: at.path, name: at.name } : null;
}
export async function writeFile(actions: Actions, folder: string, name: string, bytes: Uint8Array): Promise<string> {
  let id: string | undefined;
  for (let from = 0; ; from += FILE_PIECE) {
    const done = from + FILE_PIECE >= bytes.length;
    const got = await actions.transport.request('files.add', { folder, name: plainFileName(name), base64: base64(bytes.subarray(from, from + FILE_PIECE)), done, ...(id ? { id } : {}) });
    id = got.id;
    if (done) {
      filesChanged();
      return got.path!;
    }
  }
}
export const nameOfPath = (path: string): string => path.split(/[\\/]/).pop() ?? path;

/** Save it, say where, and offer to look or take it back. */
export async function saveAndSay(actions: Actions, to: { path: string; name: string } | null, name: string, bytes: Uint8Array, look: 'Open' | 'Watch' | 'Show' = 'Open'): Promise<string | null> {
  try {
    if (!to) throw new Error('This window can’t reach your folders. Open LobstackOS on your computer to save files');
    const path = await writeFile(actions, to.path, name, bytes);
    const saved = nameOfPath(path);
    actions.store.toast('info', `${saved} saved in ${to.name}`, { label: look, run: () => (look === 'Show' ? filesAt.folder(to.path) : openFile(path)) });
    return path;
  } catch (err) {
    actions.store.toast('warn', err instanceof Error ? err.message : String(err));
    return null;
  }
}
export const takeBack = (actions: Actions, path: string): Promise<boolean> => putInTrash(actions, [{ path, name: nameOfPath(path) }]);
