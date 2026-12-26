import { useCallback, useRef, useState } from 'react';
import { useActions } from '../../../state/app.js';
import { eventsIn, loginsIn, marksIn } from '../../../lib/bring.js';
import type { Glyph } from '../../glyphs.js';
import { G, p } from '../../p.js';
import { Btn } from '../../parts.js';
import { Sheet } from '../../sheet.js';
import { errorText, Field } from './rows.js';

/** Move your things here: a backup from another LobstackOS computer, or files saved from any browser or calendar. */

type From = 'win' | 'mac' | 'los' | 'file';
const FROM: ReadonlyArray<readonly [From, string, string, Glyph | string]> = [
  ['win', 'A Windows PC', 'Copy your files with a drive, and bring the rest as files', 'desk'],
  ['mac', 'A Mac', 'Copy your files with a drive, and bring the rest as files', 'M5 5h14v10H5zM3 19h18'],
  ['los', 'Another LobstackOS Computer', 'Its files and its agents, from its backup', 'box'],
  ['file', 'Files You Saved', 'Passwords, bookmarks or a calendar from any browser', 'doc'],
];
const icon = (i: string): { i: Glyph } | { d: string } => (i.startsWith('M') ? { d: i } : { i: i as Glyph });

export function Move({ onClose, onBackups }: { onClose: () => void; onBackups: () => void }): JSX.Element {
  const actions = useActions();
  const [step, setStep] = useState<'from' | 'file' | 'los'>('from');
  const [came, setCame] = useState<From>('file');
  const [got, setGot] = useState<Array<{ name: string; said: string; ok: boolean }>>([]);
  const [busy, setBusy] = useState(false);
  const [folder, setFolder] = useState('');
  const [words, setWords] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const close = useCallback(() => onClose(), [onClose]);

  const read = async (f: File): Promise<string> => {
    if (f.size > 20_000_000) throw new Error('This file is too big');
    const text = await f.text();
    const t = actions.transport;
    if (/\.csv$/i.test(f.name)) {
      const all = loginsIn(text);
      for (const login of all) await t.request('login.save', login);
      return all.length ? `${all.length === 1 ? '1 password' : `${all.length} passwords`}, now in Passwords and Cards. Delete this file, because anyone can read it` : 'No passwords in this file';
    }
    if (/\.ics$/i.test(f.name)) {
      const { calendars } = await t.request('calendar.list', {});
      const to = calendars.find((c) => !c.readOnly);
      if (!to) throw new Error('Make a calendar first, in Calendar');
      const all = eventsIn(text, to.id);
      for (const event of all) await t.request('calendar.save', { event });
      return all.length ? `${all.length === 1 ? '1 event' : `${all.length} events`}, now in Calendar` : 'No events in this file';
    }
    const all = marksIn(text);
    for (const mark of all) await t.request('web.mark', { do: 'add', ...mark });
    return all.length ? `${all.length === 1 ? '1 bookmark' : `${all.length} bookmarks`}, now in Browser` : 'No bookmarks in this file';
  };
  const take = async (files: readonly File[]): Promise<void> => {
    setBusy(true);
    for (const f of files) {
      let row: { name: string; said: string; ok: boolean };
      try {
        row = { name: f.name, said: await read(f), ok: true };
      } catch (err) {
        row = { name: f.name, said: errorText(err), ok: false };
      }
      setGot((l) => [...l, row]);
    }
    setBusy(false);
  };
  const adopt = async (): Promise<void> => {
    setBusy(true);
    setSaid(null);
    try {
      await actions.transport.request('backup.adopt', { folder: folder.trim(), words });
      onBackups();
      onClose();
      actions.store.toast('info', 'Its backups are in your list now. Look inside one, or go back to it to bring everything');
    } catch (err) {
      setSaid(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const Back = (
    <Btn kind="ghost" disabled={busy} onClick={() => setStep('from')}>
      Back
    </Btn>
  );
  const grow = <span className={p('grow')} />;
  if (step === 'from') {
    return (
      <Holder>
        <Sheet
          title="Move Your Things Here"
          className="ws-sh rx"
          onClose={close}
          foot={
            <>
              {grow}
              <Btn kind="ghost" onClick={onClose}>
                Cancel
              </Btn>
            </>
          }
        >
          <small className={p('muted')}>Nothing is removed from the other computer</small>
          <div className={p('gl')}>
            {FROM.map(([id, name, note, i]) => (
              <button
                key={id}
                type="button"
                className={p('gl-r')}
                onClick={() => {
                  setCame(id);
                  setStep(id === 'los' ? 'los' : 'file');
                }}
              >
                <G {...icon(i)} s={20} />
                <span className={p('two grow')}>
                  <span>{name}</span>
                  <small className={p('muted')}>{note}</small>
                </span>
                <G i="chev_r" s={14} />
              </button>
            ))}
          </div>
        </Sheet>
      </Holder>
    );
  }
  if (step === 'los') {
    return (
      <Holder>
        <Sheet
          title="Connect Its Backup"
          className="ws-sh rx"
          onClose={close}
          foot={
            <>
              {Back}
              {grow}
              <Btn kind="white" disabled={busy || !folder.trim() || words.trim().split(/\s+/).length < 24} onClick={() => void adopt()}>
                {busy ? 'Checking…' : 'Connect'}
              </Btn>
            </>
          }
        >
          <ol className={p('mv-ol')}>
            <li>On the other computer, back up to a drive in Settings, under Backup</li>
            <li>Plug that drive in here, and type where it is</li>
            <li>Type its 24 recovery words, from Settings, under Accounts</li>
          </ol>
          <Field label="Where it is" value={folder} placeholder="D:\ or /Volumes/Backup" spellCheck={false} onChange={(e) => setFolder(e.target.value)} />
          <label className={p('pp-f')}>
            <span>Its recovery words</span>
            <textarea className="os-area" rows={3} data-secret spellCheck={false} autoComplete="off" value={words} onChange={(e) => setWords(e.target.value)} />
          </label>
          {said ? (
            <small className={p('pp-err')} role="alert">
              {said}
            </small>
          ) : null}
        </Sheet>
      </Holder>
    );
  }
  return (
    <Holder>
      <Sheet
        title="Files You Saved"
        className="ws-sh rx"
        onClose={close}
        foot={
          <>
            {Back}
            {grow}
            <Btn kind={got.length > 0 ? '' : 'white'} disabled={busy} onClick={() => file.current?.click()}>
              {busy ? 'Reading…' : 'Choose Files…'}
            </Btn>
            {got.length > 0 ? (
              <Btn kind="white" disabled={busy} onClick={onClose}>
                Done
              </Btn>
            ) : null}
          </>
        }
      >
        <small className={p('muted')}>They’re read on this computer and sent nowhere</small>
        {came === 'win' || came === 'mac' ? <p className={p('muted')}>Copy your documents and pictures onto a drive, plug it in here, and drag them in Files. Moving straight from one computer to the other isn’t ready yet</p> : null}
        <p className={p('muted')}>In your old browser, export your passwords or bookmarks to a file, or save your calendar as an .ics file. Then choose them here</p>
        {got.length > 0 ? (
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
          ref={file}
          type="file"
          multiple
          accept=".csv,.html,.htm,.ics"
          className="os-file"
          tabIndex={-1}
          onChange={(e) => {
            void take([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
      </Sheet>
    </Holder>
  );
}
const Holder = ({ children }: { children: React.ReactNode }): JSX.Element => <div id="mv-sh">{children}</div>;
