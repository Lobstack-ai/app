import { FILE_PIECE } from '@harness/core';
import type { Actions } from '../../state/app.js';
import { toBase64 } from '../../lib/preview/escape.js';
import { filesChanged } from '../filesAt.js';
import { openFile } from '../openFile.js';

export const nameOf = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** The system's own file picker. Nothing is uploaded anywhere: the files are copied into a folder here. */
export function pickOwn(then: (files: File[]) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.onchange = () => then([...(input.files ?? [])]);
  input.click();
}

/** The person's own files into a folder of this computer, a piece at a time. */
export async function addOwn(actions: Actions, files: readonly File[], folder: string): Promise<void> {
  const out: string[] = [];
  try {
    for (const f of files) {
      let id: string | undefined;
      let path: string | null = null;
      for (let at = 0; path === null; at += FILE_PIECE) {
        const base64 = toBase64(new Uint8Array(await f.slice(at, at + FILE_PIECE).arrayBuffer()));
        const got = await actions.transport.request('files.add', { folder, name: f.name, base64, done: at + FILE_PIECE >= f.size, ...(id ? { id } : {}) });
        ({ id, path } = got);
        if (at + FILE_PIECE >= f.size) break;
      }
      if (path) out.push(path);
    }
  } catch (err) {
    actions.store.toast('warn', err instanceof Error ? err.message : String(err));
  }
  if (out.length === 0) return;
  filesChanged();
  actions.store.toast('info', `${out.length === 1 ? nameOf(out[0]!) : `${out.length} files`} added to ${nameOf(folder)}. No agent can see ${out.length === 1 ? 'it' : 'them'} yet`, { label: 'Open', run: () => openFile(out[0]!, { list: out }) });
}
