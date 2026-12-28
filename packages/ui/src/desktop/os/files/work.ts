import { accessAt, FILE_PIECE, type FileEntry, type FileLevel, type FolderGrant } from '@harness/core';
import { toBase64 } from '../../../lib/preview/escape.js';
import { copyText } from '../../../lib/clipboard.js';
import { botById } from '../../../state/store.js';
import type { useActions } from '../../../state/app.js';
import { filesChanged } from '../../filesAt.js';
import { openFile } from '../../openFile.js';
import { nameOf } from './look.js';

/** What Files, the desktop and the Viewer do to files, each saying what it did in the design's words. */
type Actions = ReturnType<typeof useActions>;
const said = (err: unknown): string => (err instanceof Error ? err.message : String(err));
export const problem = (actions: Actions, err: unknown): void => actions.store.toast('warn', said(err));

const list = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** Who can still see a file by its own yes, wherever it goes. */
async function sharedWith(actions: Actions, path: string): Promise<string> {
  const grants = await actions.transport.request('folders.list', {}).catch(() => [] as FolderGrant[]);
  const state = actions.store.getSnapshot();
  return list([...new Set(grants.filter((g) => g.path === path).flatMap((g) => botById(state, g.botId)?.name ?? []))]);
}

/** Into another folder, with Undo. The new path, or null when it stayed. */
export async function moveFile(actions: Actions, from: { path: string; name: string }, to: string, toName = nameOf(to)): Promise<string | null> {
  try {
    const was = from.path.slice(0, from.path.length - from.name.length).replace(/(?!^)[\\/]$/, '');
    const { path } = await actions.transport.request('files.move', { path: from.path, to });
    if (path === from.path) return path;
    filesChanged();
    const who = await sharedWith(actions, path);
    actions.store.toast('info', `Moved ${from.name} to ${toName}${who ? `. ${who} can still see it` : ''}`, {
      label: 'Undo',
      run: () => void actions.transport.request('files.move', { path, to: /^[A-Za-z]:$/.test(was) ? `${was}\\` : was || '/' }).then(filesChanged, (err: unknown) => problem(actions, err)),
    });
    return path;
  } catch (err) {
    problem(actions, err);
    return null;
  }
}

export async function copyFile(actions: Actions, from: { path: string; name: string }, to: string, toName = nameOf(to)): Promise<string | null> {
  try {
    const { path } = await actions.transport.request('files.copy', { path: from.path, to });
    filesChanged();
    const seen = await canSee(actions, path);
    actions.store.toast('info', `Copied ${from.name} to ${toName}. ${seen ? `${seen} can see the copy` : 'No agent can see the copy yet'}`, { label: 'Undo', run: () => void actions.transport.request('files.trash', { path }).then(filesChanged, (err: unknown) => problem(actions, err)) });
    return path;
  } catch (err) {
    problem(actions, err);
    return null;
  }
}

/** The agents a path is open to, in words, by any yes over it. */
async function canSee(actions: Actions, path: string): Promise<string> {
  const grants = await actions.transport.request('folders.list', { blocks: true }).catch(() => [] as FolderGrant[]);
  const state = actions.store.getSnapshot();
  return list(state.bots.filter((b) => !b.archived && levelOf(grants, b.id, path) !== 'none').map((b) => b.name));
}

/** The nearest yes or no over a path, for one agent: what the service goes by (core `accessAt`). */
export const levelOf = (grants: readonly FolderGrant[], botId: string, path: string): FileLevel => accessAt(grants.filter((g) => g.botId === botId), path).level;

const pieces = async function* (file: Blob): AsyncGenerator<[string, boolean]> {
  if (file.size === 0) yield ['', true];
  for (let at = 0; at < file.size; at += FILE_PIECE) yield [toBase64(new Uint8Array(await file.slice(at, at + FILE_PIECE).arrayBuffer())), at + FILE_PIECE >= file.size];
};
/** One file into a folder of this computer, a piece at a time. Nothing goes anywhere else. */
export async function putFile(actions: Actions, folder: string, name: string, data: Blob): Promise<string> {
  let id: string | undefined;
  let path: string | null = null;
  for await (const [base64, done] of pieces(data)) {
    const got = await actions.transport.request('files.add', { folder, name, base64, done, ...(id ? { id } : {}) });
    id = got.id;
    path = got.path;
  }
  return path!;
}

/** Your own files, from a drop or the file picker. */
export async function addFiles(actions: Actions, files: readonly File[], folder: string, folderName = nameOf(folder)): Promise<string[]> {
  const out: string[] = [];
  for (const f of files) {
    try {
      out.push(await putFile(actions, folder, f.name, f));
    } catch (err) {
      problem(actions, err);
      break;
    }
  }
  if (out.length === 0) return out;
  filesChanged();
  const what = out.length === 1 ? nameOf(out[0]!) : `${out.length} files`;
  const seen = await canSee(actions, out[0]!);
  actions.store.toast('info', `${what} added to ${folderName}. ${seen ? `${seen} can see ${out.length === 1 ? 'it' : 'them'}` : `No agent can see ${out.length === 1 ? 'it' : 'them'} yet`}`, { label: 'Open', run: () => openFile(out[0]!, { list: out }) });
  return out;
}

export async function copyPath(actions: Actions, path: string): Promise<void> {
  const ok = await copyText(path);
  actions.store.toast(ok ? 'info' : 'warn', ok ? 'Path copied' : 'Couldn’t copy the path');
}

export async function compress(actions: Actions, e: Pick<FileEntry, 'path'>): Promise<string | null> {
  try {
    const { path } = await actions.transport.request('files.compress', { path: e.path });
    filesChanged();
    actions.store.toast('info', `${nameOf(path)} is ready`, { label: 'Undo', run: () => void actions.transport.request('files.trash', { path }).then(filesChanged, (err: unknown) => problem(actions, err)) });
    return path;
  } catch (err) {
    problem(actions, err);
    return null;
  }
}

export async function extract(actions: Actions, e: Pick<FileEntry, 'path'>): Promise<string | null> {
  try {
    const { path } = await actions.transport.request('files.extract', { path: e.path });
    filesChanged();
    const parts = path.split(/[\\/]/);
    actions.store.toast('info', `Extracted to ${parts.slice(-2).join('/')}`, { label: 'Undo', run: () => void actions.transport.request('files.trash', { path }).then(filesChanged, (err: unknown) => problem(actions, err)) });
    return path;
  } catch (err) {
    problem(actions, err);
    return null;
  }
}

export async function openOutside(actions: Actions, path: string, run = false): Promise<boolean> {
  try {
    await actions.transport.request('files.openOutside', { path, ...(run ? { run } : {}) });
    return true;
  } catch (err) {
    problem(actions, err);
    return false;
  }
}

export const LEVEL_WORDS: Record<FileLevel, string> = { none: 'No Access', read: 'Read', save: 'Read and Save' };
export const NEXT: Record<FileLevel, FileLevel> = { none: 'read', read: 'save', save: 'none' };
/** What one agent may do with a file, or with a folder and everything in it. The service keeps it and goes by it. */
export async function setAccess(actions: Actions, bot: { id: string; name: string }, path: string, level: FileLevel, folder: boolean): Promise<void> {
  try {
    await actions.transport.request('folders.set', { botId: bot.id, path, level });
    actions.store.toast('info', `${bot.name} · ${LEVEL_WORDS[level]} · ${folder ? 'everything in ' : ''}${nameOf(path)}`);
  } catch (err) {
    problem(actions, err);
  }
}
