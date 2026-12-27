import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { MoveFrom } from '@harness/core';
import { useActions } from '../../state/app.js';
import type { Glyph } from '../glyphs.js';
import { bringThings, FROM, fromSaid, isMoving, moveDo, timeLeft, useBringing, useMove } from '../bring.js';
import { askApp } from '../askApp.js';
import { filesAt } from '../filesAt.js';
import { G, p } from '../p.js';
import { Btn, stage, Toggle } from '../parts.js';
import { goSettings } from './goSettings.js';
import { errorText, Field } from '../os/settings/rows.js';

/** Bring your things from the computer you had, over your own network or from files you saved. */

type Kind = 'files' | 'agents' | 'mail' | 'pw' | 'bm' | 'wifi' | 'apps';
const MARK = 'M7 4h10v16l-5-4-5 4z';
const KINDS: ReadonlyArray<readonly [Kind, string, string, Glyph | null]> = [
  ['files', 'Documents and pictures', 'You choose the folders there', 'folder'],
  ['agents', 'Agents and their rules', 'From a backup that computer made', 'people'],
  ['mail', 'Mail and calendar', 'You log in to each one again', 'mail'],
  ['pw', 'Passwords', 'From a file your old browser saves', 'key'],
  ['bm', 'Bookmarks', 'From a file your old browser saves', null],
  ['wifi', 'Wi-Fi networks', 'You type each password once more', 'wifi'],
  ['apps', 'Apps', 'The Store shows what there is here', 'apps'],
];
type Page = 'from' | 'code' | 'pick' | 'run' | 'done' | 'file' | 'backup';

export function BringThings(): JSX.Element | null {
  const on = useBringing();
  const s = useMove();
  const actions = useActions();
  /* It goes on while nobody looks, and says so when it is over. */
  const was = useRef(s.step);
  useEffect(() => {
    if (s.step === 'done' && was.current !== 'done' && was.current !== 'idle' && !on) actions.store.toast('info', 'Your things are here', { label: 'Show', run: () => bringThings(true) });
    was.current = s.step;
  }, [s.step, on, actions]);
  return on ? createPortal(<Sheet />, stage()) : null;
}

function Sheet(): JSX.Element {
  const actions = useActions();
  const s = useMove();
  const [from, setFrom] = useState<MoveFrom | null>(s.from);
  const [page, setPage] = useState<Page>(() => (s.step === 'done' ? 'done' : isMoving(s) ? 'run' : s.step === 'idle' ? 'from' : 'code'));
  const [off, setOff] = useState<ReadonlySet<Kind>>(new Set());
  const kinds = KINDS.filter(([k]) => k !== 'agents' || from === 'los');
  const wanted = kinds.filter(([k]) => !off.has(k));
  const there = fromSaid(from);

  const close = (): void => {
    bringThings(false);
    if (page === 'done') void moveDo(actions, 'move.stop');
    else if (page === 'run' && isMoving(s)) actions.store.toast('info', 'Still moving. You’ll hear when it’s done');
    else if (s.step !== 'idle') void moveDo(actions, 'move.stop');
  };
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      latest.current();
    };
    globalThis.addEventListener('keydown', esc, true);
    return () => globalThis.removeEventListener('keydown', esc, true);
  }, []);
  const began = useRef(false);
  useEffect(() => {
    if (s.step !== 'idle') began.current = true;
    else if (!began.current) return;
    else began.current = false;
    if (page === 'run' && s.step === 'done') setPage('done');
    /* The other computer's page was closed for good, or this one lost its network. */
    if ((page === 'code' || page === 'pick' || page === 'run') && s.step === 'idle' && !s.problem) setPage('from');
  }, [page, s.step, s.problem]);

  /* How fast, since the bytes began. */
  const start = useRef<{ at: number; bytes: number } | null>(null);
  if (s.step === 'moving' && !start.current) start.current = { at: Date.now(), bytes: s.bytes };
  const left = start.current ? timeLeft(s, Date.now() - start.current.at, start.current.bytes) : null;

  const grow = <span className={p('grow')} />;
  const back = (
    <Btn
      kind="ghost"
      onClick={() => {
        void moveDo(actions, 'move.stop');
        setPage('from');
      }}
    >
      Back
    </Btn>
  );
  const box = (title: string, sub: string, body: ReactNode, foot: ReactNode): JSX.Element => (
    <Box title={title} sub={sub} foot={foot} onClose={close} {...(page === 'run' ? {} : { onAway: close })}>
      {body}
    </Box>
  );

  switch (page) {
    case 'from':
      return box(
        'Move Your Things Here',
        'Nothing is removed from the other computer',
        <div className={p('gl')}>
          {([['win', { i: 'desk' }], ['mac', { d: 'M5 5h14v10H5zM3 19h18' }], ['los', { i: 'box' }], ['file', { i: 'doc' }]] as const).map(([k, icon]) => (
            <button
              key={k}
              type="button"
              className={p('gl-r')}
              onClick={() => {
                if (k === 'file') return setPage('file');
                setFrom(k);
                setPage('code');
                void moveDo(actions, k);
              }}
            >
              <G {...icon} s={20} />
              <span className={p('two grow')}>
                <span>{k === 'file' ? 'Files You Saved' : FROM[k][0]}</span>
                <small className={p('muted')}>{k === 'file' ? 'Passwords, bookmarks or a calendar from any browser' : FROM[k][1]}</small>
              </span>
              <G i="chev_r" s={14} />
            </button>
          ))}
        </div>,
        <>
          {grow}
          <Btn kind="ghost" onClick={close}>
            Cancel
          </Btn>
        </>,
      );
    case 'code':
      return box(
        'Connect the Two',
        'Both need to be on the same Wi-Fi',
        s.problem ? (
          <small className={p('pp-err')} role="alert">
            {s.problem}
          </small>
        ) : (
          <>
            <ol className={p('mv-ol')}>
              <li>
                On {there}, open <b>{s.address ?? '…'}</b> in its browser
              </li>
              <li>Press Start. There’s nothing to install, and it only reads</li>
              <li>Check that it shows this code</li>
            </ol>
            <div className={p('mv-c num')} role="status">
              {s.code ?? <span className={p('muted')}>Waiting for it</span>}
            </div>
          </>
        ),
        <>
          {back}
          {grow}
          <Btn
            kind="white"
            disabled={s.step !== 'code'}
            onClick={() => {
              void moveDo(actions, 'move.agree');
              setPage('pick');
            }}
          >
            The Codes Match
          </Btn>
        </>,
      );
    case 'pick':
      return box(
        'What to Bring',
        `Connected to ${there}`,
        <div className={p('gl')}>
          {kinds.map(([k, name, note, i]) => (
            <div key={k} className={p('gl-r')}>
              <G {...(i ? { i } : { d: MARK })} s={18} />
              <span className={p('two grow')}>
                <span>{name}</span>
                <small className={p('muted')}>{note}</small>
              </span>
              <Toggle
                on={!off.has(k)}
                label={name}
                onChange={(to) =>
                  setOff((o) => {
                    const next = new Set(o);
                    if (to) next.delete(k);
                    else next.add(k);
                    return next;
                  })
                }
              />
            </div>
          ))}
        </div>,
        <>
          {back}
          {grow}
          <Btn
            kind="white"
            disabled={wanted.length === 0}
            onClick={() => {
              if (!off.has('files')) return setPage('run');
              void moveDo(actions, 'move.stop');
              setPage('done');
            }}
          >
            Start Moving
          </Btn>
        </>,
      );
    case 'run': {
      const share = s.totalBytes > 0 ? Math.min(1, s.bytes / s.totalBytes) : 0;
      return box(
        'Moving Your Things',
        'You can keep working. Leave both computers on',
        <div>
          <div className={p('mv-b')} role="progressbar" aria-label="Moved" aria-valuenow={Math.round(share * 100)} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${share * 100}%` }} />
          </div>
          <small className={p('muted num')} role="status">
            {s.step === 'choosing' ? `Choose the folders on ${there}. They start as soon as you press Send there` : `${s.files.toLocaleString()} of ${s.totalFiles.toLocaleString()} files${left ? `. ${left}` : ''}`}
          </small>
        </div>,
        <>
          <Btn
            kind="ghost"
            onClick={() => {
              bringThings(false);
              void moveDo(actions, 'move.stop');
              actions.store.toast('info', s.files > 0 ? 'Stopped. What had already copied stays' : 'Stopped. Nothing had moved yet');
            }}
          >
            Stop
          </Btn>
          {grow}
          <Btn onClick={close}>Hide</Btn>
        </>,
      );
    }
    case 'done': {
      const go = (then: () => void) => (): void => {
        close();
        then();
      };
      const row: Record<Kind, readonly [string, string, () => void]> = {
        files: [`${s.files === 1 ? '1 file' : `${s.files.toLocaleString()} files`}, in the same folders${s.skipped ? `. ${s.skipped === 1 ? '1 didn’t copy. Look for it' : `${s.skipped.toLocaleString()} didn’t copy. Look for them`} on ${there}` : ''}`, 'Show', go(() => s.folder && filesAt.folder(s.folder))],
        agents: ['Its backup, and its 24 recovery words', 'Connect…', () => setPage('backup')],
        mail: ['Log in to your accounts to finish', 'Log In', go(() => askApp('mail'))],
        pw: ['Export them in your old browser, then choose the file here', 'Choose…', () => setPage('file')],
        bm: ['Export them in your old browser, then choose the file here', 'Choose…', () => setPage('file')],
        wifi: ['Join the ones near you', 'Join', go(() => goSettings(actions, 'network'))],
        apps: ['Look for the ones you use', 'Open the Store', go(() => actions.store.openApps({ filter: 'all' }))],
      };
      return box(
        s.files > 0 || off.has('files') ? 'Your Things Are Here' : 'Nothing Moved',
        `From ${there}`,
        <div className={p('gl')}>
          {wanted.map(([k, name, , i]) => (
            <div key={k} className={p('gl-r')}>
              <G {...(i ? { i } : { d: MARK })} s={18} />
              <span className={p('two grow')}>
                <span>{name}</span>
                <small className={p('muted')}>{row[k][0]}</small>
              </span>
              {k === 'files' && s.files === 0 ? null : <Btn onClick={row[k][2]}>{row[k][1]}</Btn>}
            </div>
          ))}
        </div>,
        <>
          {grow}
          <Btn kind="white" onClick={close}>
            Done
          </Btn>
        </>,
      );
    }
    case 'backup':
      return <Backup onBack={() => setPage(s.step === 'done' ? 'done' : 'from')} onClose={close} />;
    default:
      return <Saved onBack={() => setPage(s.step === 'done' ? 'done' : 'from')} onClose={close} />;
  }
}

function Box({ title, sub, foot, onClose, onAway, children }: { title: string; sub: string; foot: ReactNode; onClose: () => void; onAway?: () => void; children: ReactNode }): JSX.Element {
  return (
    <div id="mv-sh">
      <div className={p('st-scrim')} onClick={onAway} />
      <div className={p('st-sheet wl-sh ws-sh rx')} role="dialog" aria-modal="true" aria-label={title}>
        <div className={p('row')}>
          <span className={p('two grow')}>
            <b className={p('wl-st')}>{title}</b>
            <small className={p('muted')}>{sub}</small>
          </span>
          <button type="button" className={p('btn ghost icon')} aria-label="Close" onClick={onClose}>
            <G i="x" s={16} />
          </button>
        </div>
        {children}
        <div className={p('row g8 wl-ft')}>{foot}</div>
      </div>
    </div>
  );
}

/** Files another browser or calendar saved. */
function Saved({ onBack, onClose }: { onBack: () => void; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const [got, setGot] = useState<Array<{ name: string; said: string; ok: boolean }>>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const take = async (files: readonly File[]): Promise<void> => {
    setBusy(true);
    for (const f of files) {
      let row = { name: f.name, said: 'This file is too big', ok: false };
      if (f.size <= 20_000_000) {
        try {
          const r = await actions.transport.request('move.file', { name: f.name, text: await f.text() });
          row = { name: f.name, said: r.said, ok: r.count > 0 };
        } catch (err) {
          row = { name: f.name, said: errorText(err), ok: false };
        }
      }
      setGot((l) => [...l, row]);
    }
    setBusy(false);
  };
  return (
    <Box
      title="Files You Saved"
      sub="They’re read on this computer and sent nowhere"
      onClose={onClose}
      onAway={onClose}
      foot={
        <>
          <Btn kind="ghost" disabled={busy} onClick={onBack}>
            Back
          </Btn>
          <span className={p('grow')} />
          <Btn kind={got.length ? '' : 'white'} disabled={busy} onClick={() => input.current?.click()}>
            {busy ? 'Reading…' : 'Choose Files…'}
          </Btn>
          {got.length ? (
            <Btn kind="white" disabled={busy} onClick={onClose}>
              Done
            </Btn>
          ) : null}
        </>
      }
    >
      <p className={p('muted')}>In your old browser, export your passwords or bookmarks to a file, or save your calendar as an .ics file. Then choose them here</p>
      {got.length ? (
        <div className={p('gl')}>
          {got.map((g, i) => (
            <div key={i} className={p('gl-r')}>
              <G i={g.ok ? 'check' : 'warn'} s={16} />
              <span className={p('two grow')}>
                <span className={p('clip')}>{g.name}</span>
                <small className={p('muted')}>{g.said}</small>
              </span>
            </div>
          ))}
        </div>
      ) : null}
      <input
        ref={input}
        type="file"
        multiple
        accept=".csv,.html,.htm,.ics"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          void take([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
    </Box>
  );
}

/** Another LobstackOS computer's agents: its backup, opened with its words. */
function Backup({ onBack, onClose }: { onBack: () => void; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const [folder, setFolder] = useState('');
  const [words, setWords] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const adopt = async (): Promise<void> => {
    setBusy(true);
    setSaid(null);
    try {
      await actions.transport.request('backup.adopt', { folder: folder.trim(), words });
      onClose();
      actions.store.toast('info', 'Its backups are in your list now. Go back to one to bring its agents', { label: 'Show', run: () => goSettings(actions, 'backup') });
    } catch (err) {
      setSaid(errorText(err));
      setBusy(false);
    }
  };
  return (
    <Box
      title="Connect Its Backup"
      sub="Nothing here changes until you go back to one"
      onClose={onClose}
      onAway={onClose}
      foot={
        <>
          <Btn kind="ghost" disabled={busy} onClick={onBack}>
            Back
          </Btn>
          <span className={p('grow')} />
          <Btn kind="white" disabled={busy || !folder.trim() || words.trim().split(/\s+/).length < 24} onClick={() => void adopt()}>
            {busy ? 'Checking…' : 'Connect'}
          </Btn>
        </>
      }
    >
      <ol className={p('mv-ol')}>
        <li>On the other computer, back up to a drive in Settings, under Backup</li>
        <li>Plug that drive in here, and type where it is</li>
        <li>Type its 24 recovery words</li>
      </ol>
      <Field label="Where it is" value={folder} placeholder="D:\ or /Volumes/Backup" spellCheck={false} onChange={(e) => setFolder(e.target.value)} />
      <label className={p('pp-f')}>
        <span>Its recovery words</span>
        <textarea className="os-mvwords" rows={3} data-secret spellCheck={false} autoComplete="off" value={words} onChange={(e) => setWords(e.target.value)} />
      </label>
      {said ? (
        <small className={p('pp-err')} role="alert">
          {said}
        </small>
      ) : null}
    </Box>
  );
}
