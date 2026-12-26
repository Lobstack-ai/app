import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BackupEvery, BackupRow, BackupState } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { p } from '../../p.js';
import { Btn, Pick, stage } from '../../parts.js';
import { GoBack, LookInside } from './BackupSheets.js';
import { Move } from './Move.js';
import { bytes, dayAndTime, Scard, Srow, Trow, useAsk, useDo, useGo, Waiting } from './rows.js';

/** System › Backup: copies made by themselves, locked with the recovery words. Look inside one, take back a file, or go back completely. */

const EVERY: ReadonlyArray<readonly [BackupEvery, string]> = [
  ['hour', 'Every Hour'],
  ['day', 'Every Day at 3:00 AM'],
  ['week', 'Every Monday'],
];
const SHOWN = 8;
export const whenOf = (b: BackupRow): string => dayAndTime(b.at);

export function Backup(): JSX.Element {
  const actions = useActions();
  const go = useGo();
  const run = useDo();
  const { got: s, problem, put, again } = useAsk('backup.state', {});
  const [open, setOpen] = useState<{ id: string; as: 'look' | 'back' } | null>(null);
  const [moving, setMoving] = useState(false);
  const [all, setAll] = useState(false);
  useEffect(() => actions.listen('backup.changed', (next) => put(next)), [actions, put]);
  if (!s) return <Waiting problem={problem} again={again} />;
  const change = async (to: { on?: boolean; every?: BackupEvery; place?: string }): Promise<void> => {
    const next = await run('backup.set', to);
    if (next) put(next);
  };
  const now = async (): Promise<void> => {
    const before = s.list[0]?.id;
    const next = await run('backup.now', {});
    if (!next) return;
    put(next);
    const first = next.list[0];
    if (first && first.id !== before) actions.store.toast('info', 'Backed up. You can go back to this moment any time', { label: 'Look Inside', run: () => setOpen({ id: first.id, as: 'look' }) });
  };
  const last = s.list[0];
  const place = s.places.find((x) => x.id === s.place);
  const { title, note } = head(s, place?.name ?? 'that drive');
  const share = s.running ? Math.round((s.running.done / Math.max(1, s.running.total)) * 100) : 0;
  return (
    <>
      <div className={p('sc-list bk-top')}>
        <div className={p('sc-row static')}>
          <span className={p('two grow')}>
            <b>{title}</b>
            <small className={p('muted')}>{note}</small>
          </span>
          {s.running ? (
            <span className={p('num muted bk-pc')}>{share}%</span>
          ) : (
            <Btn kind="white" disabled={s.missing} onClick={() => void now()}>
              Back Up Now
            </Btn>
          )}
        </div>
        {s.running ? (
          <i className={p('bk-bar')}>
            <i style={{ width: `${share}%` }} />
          </i>
        ) : null}
      </div>
      <Scard>
        <Trow
          name="Back up on its own"
          note={s.on || last ? 'It waits while you’re on battery' : 'Off until you turn it on. Look at your recovery words first'}
          on={s.on}
          onChange={(on) =>
            void change({ on }).then(() =>
              on
                ? actions.store.toast('info', 'Backups are on. Your recovery words open them, so write those down', { label: 'Show Them', run: () => go('accounts') })
                : actions.store.toast('info', 'Backups are off. The ones you have stay', { label: 'Undo', run: () => void change({ on: true }) }),
            )
          }
        />
        <Srow end={<Pick label="How often" value={s.every} options={EVERY} disabled={!s.on} onPick={(every) => void change({ every })} />}>How often</Srow>
        <Srow note={place ? [place.note, place.free === null ? '' : `${bytes(place.free)} free`].filter(Boolean).join(' · ') : 'It isn’t plugged in'} end={<Pick label="Keep copies on" value={s.place} options={s.places.map((x) => [x.id, x.name] as const)} onPick={(id) => void change({ place: id })} />}>
          Keep copies on
        </Srow>
        <Srow end={<span className={p('muted')}>{s.folders.join(', ')} and your agents</span>}>What is copied</Srow>
      </Scard>
      <div className={p('s-h3')}>Your Backups</div>
      <div className={p('sc-list')}>
        {s.list.length === 0 ? (
          <div className={p('sc-row static')}>
            <span className={p('two grow')}>
              <span>None yet</span>
              <small className={p('muted')}>Press Back Up Now, and the first one shows up here</small>
            </span>
          </div>
        ) : null}
        {(all ? s.list : s.list.slice(0, SHOWN)).map((b) => (
          <div key={b.id} className={p('sc-row static')}>
            <span className={p('two grow')}>
              <span>{whenOf(b)}</span>
              <small className={p('muted')}>
                {b.why ?? b.place} · {b.files === 1 ? '1 file' : `${b.files.toLocaleString()} files`} · {bytes(b.bytes)}
              </small>
            </span>
            <Btn onClick={() => setOpen({ id: b.id, as: 'look' })}>Look Inside</Btn>
            <Btn kind="ghost" onClick={() => setOpen({ id: b.id, as: 'back' })}>
              Go Back…
            </Btn>
          </div>
        ))}
        {!all && s.list.length > SHOWN ? (
          <button type="button" className={p('sc-row')} onClick={() => setAll(true)}>
            <span className={p('grow')}>Show All {s.list.length}</span>
          </button>
        ) : null}
      </div>
      <p className={p('muted bk-p')}>Hourly copies are kept for a day, daily ones for a month, and weekly ones until the drive is full</p>
      <div className={p('s-h3')}>From Another Computer</div>
      <div className={p('sc-list')}>
        <div className={p('sc-row static')}>
          <span className={p('two grow')}>
            <span>Move your things here</span>
            <small className={p('muted')}>Files, passwords, bookmarks and calendars, from Windows, a Mac or another LobstackOS computer</small>
          </span>
          <Btn onClick={() => setMoving(true)}>Start…</Btn>
        </div>
      </div>
      {open
        ? createPortal(
            open.as === 'look' ? <LookInside list={s.list} id={open.id} onPick={(id) => setOpen({ id, as: 'look' })} onAll={(id) => setOpen({ id, as: 'back' })} onClose={() => setOpen(null)} /> : <GoBack row={s.list.find((x) => x.id === open.id)!} onClose={() => setOpen(null)} onDone={() => void again()} />,
            stage(),
          )
        : null}
      {moving ? createPortal(<Move onClose={() => setMoving(false)} onBackups={() => void again()} />, stage()) : null}
    </>
  );
}

function head(s: BackupState, place: string): { title: string; note: string } {
  if (s.running) return { title: `Backing up to ${place}`, note: 'You can keep working' };
  if (s.missing) return { title: `${place} isn’t plugged in`, note: 'Plug it in and the next backup runs by itself' };
  if (s.problem) return { title: 'The last backup didn’t finish', note: s.problem };
  const locked = 'Encrypted with your recovery words. Not even Lobstack can open them';
  if (!s.on && !s.list[0]) return { title: 'Backups are off', note: locked };
  const last = s.list[0];
  return { title: last ? `${s.on ? 'Last backup' : 'Backups are off. Last one'}: ${whenOf(last).replace(/^T/, 't').replace(/^Y/, 'y')}` : 'Backups are on. The first one runs soon', note: locked };
}
