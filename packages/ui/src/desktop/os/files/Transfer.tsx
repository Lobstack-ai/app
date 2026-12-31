import { useMemo, useRef, useState } from 'react';
import { useActions, type Actions } from '../../../state/app.js';
import { saveBytesAs } from '../../../lib/attachmentUrl.js';
import { isDesktopShell } from '../../../lib/platform.js';
import { G, p } from '../../p.js';
import { Btn } from '../../parts.js';
import type { DiskFile, KeptFile } from '../../openFile.js';
import { readFile } from './bytes.js';
import { sizeWord } from './look.js';
import { askFolder } from './Pick.js';
import { saveKept } from './out.js';
import { copyFile } from './work.js';

/** Files out of this computer: onto the one you are looking at it from, or, at the computer itself, into another folder. */

/** In a browser the files land on whatever device that browser is on. */
export const away = (): boolean => !isDesktopShell();
export const OUT = (): string => (away() ? 'Download' : 'Save Copies');

export interface Out {
  id: string;
  name: string;
  size: number | null;
  folder: boolean;
  file: DiskFile | KeptFile;
}
/** Held in memory while it is packed, so there is an end to it. */
export const MOST_OUT = 1024 * 1024 * 1024;

/** Two things of one name in a .zip: the second is "name 2.txt". */
export function freeName(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf('.');
  const [stem, end] = dot > name.lastIndexOf('/') + 1 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let out = name;
  for (let i = 2; taken.has(out.toLowerCase()); i += 1) out = `${stem} ${i}${end}`;
  taken.add(out.toLowerCase());
  return out;
}

/** Everything in a folder, as deep as it goes. */
async function inside(actions: Actions, folder: string, under: string, live: () => boolean): Promise<Array<{ name: string; size: number; file: DiskFile }>> {
  const { entries } = await actions.transport.request('files.list', { path: folder });
  const out: Array<{ name: string; size: number; file: DiskFile }> = [];
  for (const e of entries) {
    if (!live()) return out;
    const name = `${under}/${e.name}`;
    if (e.kind === 'folder') out.push(...(await inside(actions, e.path, name, live)));
    else out.push({ name, size: e.size ?? 0, file: e });
  }
  return out;
}

/** One file as itself, anything more as one .zip. True once the browser has it. */
export async function download(actions: Actions, list: readonly Out[], o: { onPart?: (share: number) => void; live?: () => boolean } = {}): Promise<boolean> {
  const live = o.live ?? ((): boolean => true);
  const one = list.length === 1 && !list[0]!.folder ? list[0]! : null;
  if (one) {
    const { bytes } = await readFile(actions, one.file, { most: MOST_OUT, live, ...(o.onPart ? { onPart: o.onPart } : {}) });
    return live() && saveBytesAs(one.name, bytes, 'application/octet-stream');
  }
  const taken = new Set<string>();
  const all: Array<{ name: string; size: number; file: Out['file'] }> = [];
  for (const x of list) {
    const name = freeName(x.name, taken);
    if (x.folder) all.push(...(await inside(actions, (x.file as DiskFile).path, name, live)));
    else all.push({ name, size: x.size ?? 0, file: x.file });
  }
  const total = all.reduce((n, x) => n + x.size, 0);
  if (total > MOST_OUT) throw new Error(`That is ${sizeWord(total)}. Download up to ${sizeWord(MOST_OUT)} at a time`);
  const { zip } = await import('fflate');
  const parts: Record<string, Uint8Array> = {};
  let done = 0;
  for (const x of all) {
    const { bytes } = await readFile(actions, x.file, { live, onPart: (share) => o.onPart?.((done + share * x.size) / Math.max(1, total)) });
    if (!live()) return false;
    parts[x.name] = bytes;
    done += x.size;
    o.onPart?.(done / Math.max(1, total));
  }
  const bytes = await new Promise<Uint8Array>((ok, no) => zip(parts, { level: 6 }, (err, data) => (err ? no(err) : ok(data))));
  return live() && saveBytesAs(`${list.length === 1 ? list[0]!.name : `LobstackOS files ${new Date().toISOString().slice(0, 10)}`}.zip`, bytes, 'application/zip');
}

/** Download these, saying how it went. */
export async function downloadAndSay(actions: Actions, list: readonly Out[]): Promise<void> {
  try {
    if (await download(actions, list)) actions.store.toast('info', `${list.length === 1 ? list[0]!.name : `${list.length} files`} downloaded to this device`);
  } catch (err) {
    actions.store.toast('warn', err instanceof Error ? err.message : String(err));
  }
}

/** Which of what is here to take. */
export function TransferSheet({ from, list, start, onClose }: { from: string; list: readonly Out[]; start: string | null; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const [on, setOn] = useState<ReadonlySet<string>>(new Set(start && list.some((x) => x.id === start) ? [start] : []));
  const [share, setShare] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const live = useRef(true);
  const chosen = useMemo(() => list.filter((x) => on.has(x.id)), [list, on]);
  const size = chosen.reduce((n, x) => n + (x.size ?? 0), 0);
  const every = list.length > 0 && chosen.length === list.length;
  const flip = (id: string): void => setOn((was) => new Set(was.has(id) ? [...was].filter((x) => x !== id) : [...was, id]));
  const close = (): void => {
    live.current = false;
    onClose();
  };
  const go = async (): Promise<void> => {
    setProblem(null);
    if (!away()) {
      const to = await askFolder({ title: `Save ${chosen.length === 1 ? chosen[0]!.name : `${chosen.length} files`}`, ok: 'Save Here' });
      if (!to) return;
      for (const x of chosen) await ('path' in x.file ? copyFile(actions, { path: x.file.path, name: x.name }, to) : saveKept(actions, x.file, to));
      return close();
    }
    setShare(0);
    try {
      if (await download(actions, chosen, { onPart: setShare, live: () => live.current })) {
        actions.store.toast('info', `${chosen.length === 1 ? chosen[0]!.name : `${chosen.length} files`} downloaded to this device`);
        close();
      }
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setShare(null);
    }
  };
  return (
    <div className={p('mr-w')} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), close())}>
      <div className={p('st-scrim')} onClick={close} />
      <div className={`${p('st-sheet')} os-xfer`} role="dialog" aria-modal="true" aria-label={OUT()}>
        <div className="os-xfer-h">
          <span className={p('two grow')}>
            <b className={p('cx-t')}>{OUT()}</b>
            <small className={p('muted clip')}>{away() ? `From ${from} to the device you’re on now` : `From ${from} to another folder`}</small>
          </span>
          <button type="button" className={p('cx-ib')} aria-label="Close" onClick={close}>
            <G i="x" s={16} />
          </button>
        </div>
        {list.length === 0 ? (
          <p className={p('muted')}>There are no files here</p>
        ) : (
          <div className="os-xfer-l">
            <label>
              <input type="checkbox" checked={every} ref={(el) => el && (el.indeterminate = !every && chosen.length > 0)} disabled={share !== null} onChange={() => setOn(new Set(every ? [] : list.map((x) => x.id)))} />
              <span className={p('grow')}>Select All</span>
            </label>
            {list.map((x, i) => (
              <label key={x.id}>
                <input type="checkbox" autoFocus={i === 0} checked={on.has(x.id)} disabled={share !== null} onChange={() => flip(x.id)} />
                <G i={x.folder ? 'folder' : 'doc'} s={16} />
                <span className={p('grow clip')}>{x.name}</span>
                <small className={p('muted num')}>{x.folder ? 'Folder' : x.size === null ? '' : sizeWord(x.size)}</small>
              </label>
            ))}
          </div>
        )}
        {problem ? (
          <div className={p('apr-n')} role="alert">
            <span>{problem}</span>
          </div>
        ) : null}
        <div className="os-xfer-f">
          {share !== null ? (
            <span className={p('pbar')} role="progressbar" aria-valuenow={Math.round(share * 100)}>
              <i style={{ width: `${Math.max(3, Math.round(share * 100))}%` }} />
            </span>
          ) : (
            <small className={p('muted grow')}>{chosen.length === 0 ? 'Choose what to take' : `${chosen.length} chosen${size > 0 ? ` · ${sizeWord(size)}` : ''}${away() && (chosen.length > 1 || chosen[0]!.folder) ? ' · one .zip' : ''}`}</small>
          )}
          <Btn onClick={close}>Cancel</Btn>
          <Btn kind="white" disabled={chosen.length === 0 || share !== null} onClick={() => void go()}>
            {share !== null ? `${Math.round(share * 100)}%` : OUT()}
          </Btn>
        </div>
      </div>
    </div>
  );
}
