import type { useActions } from '../../../state/app.js';
import { attachmentBytes } from '../../../lib/attachmentUrl.js';
import { isDisk, type DiskFile, type KeptFile } from '../../openFile.js';

type Actions = ReturnType<typeof useActions>;

/** Past this a file opens in the program made for it: the window would have to hold all of it. */
export const MOST = 1024 * 1024 * 1024;
export class TooBig extends Error {}

export interface Read {
  bytes: Uint8Array;
  /** When it had last changed, as read. Null for a file the app keeps, which never changes. */
  modifiedAt: string | null;
}

const kept = new Map<string, Read>();
const KEEP = 60 * 1024 * 1024;
function remember(key: string, r: Read): void {
  kept.set(key, r);
  let total = [...kept.values()].reduce((n, x) => n + x.bytes.length, 0);
  for (const [k, x] of kept) {
    if (total <= KEEP || k === key) break;
    kept.delete(k);
    total -= x.bytes.length;
  }
}
const pieceOf = (base64: string): Uint8Array => {
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
};

/** The whole of a file, over the same line everything else goes over, so it is the same in a browser, the app and another device of yours. */
export async function readFile(actions: Actions, file: DiskFile | KeptFile, o: { most?: number; fresh?: boolean; onPart?: (share: number) => void; live?: () => boolean } = {}): Promise<Read> {
  if (!isDisk(file)) return { bytes: await attachmentBytes(file.sha256), modifiedAt: null };
  const known = file.modifiedAt && !o.fresh ? kept.get(`${file.path}\0${file.modifiedAt}`) : undefined;
  if (known) return known;
  const ask = { path: file.path, ...(file.trash ? { trash: file.trash } : {}) };
  let first = await actions.transport.request('files.read', ask);
  if (first.size > (o.most ?? MOST)) throw new TooBig();
  let bytes = new Uint8Array(first.size);
  let at = 0;
  for (let part = first; ; ) {
    const piece = pieceOf(part.base64);
    if (part.modifiedAt !== first.modifiedAt || at + piece.length > bytes.length) {
      /* It changed while it was being read: from the start. */
      first = part = await actions.transport.request('files.read', ask);
      bytes = new Uint8Array(first.size);
      at = 0;
      continue;
    }
    bytes.set(piece, at);
    at += piece.length;
    if (part.next === null || o.live?.() === false) break;
    o.onPart?.(at / first.size);
    part = await actions.transport.request('files.read', { ...ask, offset: part.next });
  }
  const got = { bytes, modifiedAt: first.modifiedAt };
  remember(`${file.path}\0${first.modifiedAt}`, got);
  return got;
}
