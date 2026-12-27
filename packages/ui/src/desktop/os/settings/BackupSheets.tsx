import { useEffect, useRef, useState } from 'react';
import type { BackupDiff, BackupFile, BackupLook, BackupRow } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { filesAt, filesChanged } from '../../filesAt.js';
import { useLock } from '../../machine.js';
import { G, p } from '../../p.js';
import { Btn } from '../../parts.js';
import { bytes, dayAndTime, errorText } from './rows.js';

/** The two sheets over a backup: what was in it, and going back to it. */

const whenOf = (b: BackupRow): string => dayAndTime(b.at);
const PICTURE = /\.(png|jpe?g|gif|webp|avif|bmp|heic)$/i;
const NOW: Record<BackupFile['now'], string> = { same: '', gone: 'Not there now', changed: 'Changed since' };

function useEsc(close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      latest.current();
    };
    globalThis.addEventListener('keydown', esc, true);
    return () => globalThis.removeEventListener('keydown', esc, true);
  }, []);
}
const Shut = ({ onClose }: { onClose: () => void }): JSX.Element => (
  <Btn kind="ghost icon" aria-label="Close" onClick={onClose}>
    <G i="x" s={16} />
  </Btn>
);

export function LookInside({ list, id, onPick, onAll, onClose }: { list: readonly BackupRow[]; id: string; onPick: (id: string) => void; onAll: (id: string) => void; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const row = list.find((b) => b.id === id)!;
  const [folder, setFolder] = useState<string | null>(null);
  const [got, setGot] = useState<BackupLook | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEsc(onClose);
  useEffect(() => {
    let live = true;
    actions.transport.request('backup.look', { id, ...(folder ? { path: folder } : {}) }).then(
      (r) => {
        if (!live) return;
        /* It opens at the first folder that is different now, with its files. */
        const first = r.folders.find((f) => f.differ > 0) ?? r.folders[0];
        if (!folder && first) return setFolder(first.path);
        setGot(r);
        setProblem(null);
      },
      (err: unknown) => live && setProblem(errorText(err)),
    );
    return () => {
      live = false;
    };
  }, [actions, id, folder]);
  const see = async (f: BackupFile): Promise<void> => {
    try {
      const { path } = await actions.transport.request('backup.open', { id, path: f.path });
      onClose();
      filesAt.folder(path.replace(/[\\/][^\\/]+$/, ''));
      actions.store.toast('info', 'This is the copy from the backup');
    } catch (err) {
      actions.store.toast('warn', errorText(err));
    }
  };
  const put = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await actions.transport.request('backup.put', { id, paths: [...picked] });
      filesChanged();
      onClose();
      actions.store.toast('info', `Put back ${r.put === 1 ? '1 file' : `${r.put} files`}${r.renamed ? '. The ones there now were kept, so these have the day in their names' : ''}`);
    } catch (err) {
      actions.store.toast('warn', errorText(err));
      setBusy(false);
    }
  };
  return (
    <div id="bk-sheet">
      <div className={p('st-scrim')} onClick={onClose} />
      <div className={p('bk-box')} role="dialog" aria-modal="true" aria-label="Look inside a backup">
        <div className={p('bk-tl')}>
          <b className={p('wl-st')}>Backups</b>
          {list.map((b) => (
            <button
              key={b.id}
              type="button"
              className={p(b.id === id && 'on')}
              onClick={() => {
                setPicked(new Set());
                onPick(b.id);
              }}
            >
              <span>{whenOf(b)}</span>
              <small className={p('muted')}>{b.why ?? b.place}</small>
            </button>
          ))}
        </div>
        <div className={p('bk-m')}>
          <div className={p('row bk-h')}>
            <span className={p('two grow')}>
              <b className={p('wl-st')}>{whenOf(row)}</b>
              <small className={p('muted')}>How your files looked then. Nothing changes until you put something back</small>
            </span>
            <Shut onClose={onClose} />
          </div>
          <div className={p('bk-c')}>
            <div className={p('bk-d')}>
              {got?.folders.map((d) => (
                <button key={d.path} type="button" className={p('nav', d.path === folder && 'on')} onClick={() => setFolder(d.path)}>
                  <G i="folder" s={15} />
                  <span className={p('grow clip')}>{d.name}</span>
                  {d.differ > 0 ? <small className={p('num amb')}>{d.differ}</small> : null}
                </button>
              ))}
            </div>
            <div className={p('bk-l')}>
              {problem ? <p className={p('muted pad20')}>{problem}</p> : !got ? <p className={p('muted pad20')}>Opening it…</p> : got.files.length === 0 ? <p className={p('muted pad20')}>This folder was empty then</p> : null}
              {got?.files.map((f) => (
                <div key={f.path} className={p('bk-f')}>
                  <label>
                    <input
                      type="checkbox"
                      checked={picked.has(f.path)}
                      aria-label={f.name}
                      onChange={(e) => {
                        const next = new Set(picked);
                        if (e.target.checked) next.add(f.path);
                        else next.delete(f.path);
                        setPicked(next);
                      }}
                    />
                    <span className={p('att-i')}>
                      <G i={PICTURE.test(f.name) ? 'image' : 'doc'} s={16} />
                    </span>
                    <span className={p('two grow')}>
                      <span className={p('clip')}>{f.name}</span>
                      <small className={p('muted')}>
                        {dayAndTime(f.modified)} · {bytes(f.size)}
                      </small>
                    </span>
                  </label>
                  {f.now === 'same' ? null : <small className={p(f.now === 'gone' ? 'amb' : 'muted')}>{NOW[f.now]}</small>}
                  <Btn kind="ghost sm" onClick={() => void see(f)}>
                    Look
                  </Btn>
                </div>
              ))}
            </div>
          </div>
          <div className={p('bk-ft')}>
            <Btn onClick={() => onAll(id)}>Go Back Completely…</Btn>
            <span className={p('grow')} />
            <span className={p('muted sm')}>{picked.size > 0 ? `${picked.size} picked` : 'Pick files to put back'}</span>
            <Btn kind="white" disabled={busy || picked.size === 0} onClick={() => void put()}>
              Put Back
            </Btn>
          </div>
        </div>
      </div>
    </div>
  );
}

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;

export function GoBack({ row, onClose, onDone }: { row: BackupRow; onClose: () => void; onDone: () => void }): JSX.Element {
  const actions = useActions();
  const lock = useLock();
  const [diff, setDiff] = useState<BackupDiff | null>(null);
  const [files, setFiles] = useState(true);
  const [agents, setAgents] = useState(false);
  const [pin, setPin] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEsc(() => !busy && onClose());
  useEffect(() => void actions.transport.request('backup.diff', { id: row.id }).then(setDiff, (err: unknown) => setSaid(errorText(err))), [actions, row.id]);
  const go = async (): Promise<void> => {
    setBusy(true);
    setSaid(null);
    try {
      await actions.transport.request('backup.back', { id: row.id, files, agents, ...(lock?.hasPin ? { pin } : {}) });
      const next = await actions.transport.request('backup.state', {});
      filesChanged();
      onDone();
      onClose();
      const before = next.list[0];
      actions.store.toast('info', `This is how things were ${whenOf(row).replace(/^[TY]/, (c) => c.toLowerCase())}${before && before.id !== row.id ? '. How they were just now is a backup too' : ''}`);
      if (agents) await actions.boot();
    } catch (err) {
      setSaid(errorText(err));
      setPin('');
      setBusy(false);
    }
  };
  if (busy) {
    return (
      <div id="bk-run" role="status">
        <div>
          <span className={p('spin')} />
          <b>Going back to {whenOf(row)}</b>
          <span className={p('muted')}>Keep the computer plugged in. Agents wait until it’s done</span>
        </div>
      </div>
    );
  }
  const words = !diff
    ? 'Looking at what is different…'
    : [diff.gone && `${many(diff.gone, 'file comes', 'files come')} back`, diff.changed && `${many(diff.changed, 'goes', 'go')} back to how ${diff.changed === 1 ? 'it was' : 'they were'}`, diff.newer && `${many(diff.newer, 'newer file moves', 'newer files move')} to Trash`].filter(Boolean).join(', ') || 'Nothing is different';
  return (
    <div id="bk-sheet">
      <div className={p('st-scrim')} onClick={onClose} />
      <div className={p('bk-box sm')} role="dialog" aria-modal="true" aria-label="Go back to a backup">
        <form
          className={p('bk-m')}
          onSubmit={(e) => {
            e.preventDefault();
            void go();
          }}
        >
          <div className={p('row bk-h')}>
            <span className={p('two grow')}>
              <b className={p('wl-st')}>Go back to {whenOf(row)}?</b>
              <small className={p('muted')}>A copy of how things are now is made first, so you can change your mind</small>
            </span>
            <Shut onClose={onClose} />
          </div>
          <div className={p('bk-w')}>
            <label className={p('bk-o')}>
              <input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} />
              <span className={p('two grow')}>
                <span>Files</span>
                <small className={p('muted')}>{words}</small>
              </span>
            </label>
            <label className={p('bk-o')}>
              <input type="checkbox" checked={agents} onChange={(e) => setAgents(e.target.checked)} />
              <span className={p('two grow')}>
                <span>Agents and their rules</span>
                <small className={p('muted')}>{diff ? (diff.agents > 0 ? `${many(diff.agents, 'agent goes', 'agents go')} back to how ${diff.agents === 1 ? 'it was' : 'they were'}, with ${diff.agents === 1 ? 'its' : 'their'} access and automations` : 'Nothing is different') : 'Their access, limits and automations'}</small>
              </span>
            </label>
          </div>
          <ul className={p('bk-n')}>
            <li>Receipts stay. Nothing an agent did is ever hidden</li>
            <li>Approvals from then don’t come back, so nothing old gets sent or paid</li>
          </ul>
          {said ? (
            <small className={p('errt')} role="alert" style={{ padding: '0 20px' }}>
              {said}
            </small>
          ) : null}
          <div className={p('bk-ft')}>
            {lock?.hasPin ? (
              <label className={p('fld bk-pin')}>
                Your PIN
                <input id="bk-p" type="password" inputMode="numeric" maxLength={6} autoComplete="off" autoFocus value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
              </label>
            ) : null}
            <span className={p('grow')} />
            <Btn onClick={onClose}>Cancel</Btn>
            <button className={p('btn white')} disabled={!diff || (!files && !agents) || (lock?.hasPin === true && pin.length < 6)}>
              Go Back
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
