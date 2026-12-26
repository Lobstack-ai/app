import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Sheet } from '../sheet.js';
import { p } from '../p.js';

/** A sheet over the whole Lobstack window, from wherever in it was pressed: a card in a long conversation, or a row on Home. */
export function Over({ children }: { children: ReactNode }): JSX.Element | null {
  const [at, setAt] = useState<Element | null>(null);
  useEffect(() => setAt(document.querySelector('.p-win.p-focus > .p-inner') ?? document.querySelector('#win-lob > .p-inner')), []);
  return at ? createPortal(<div className="lob-over">{children}</div>, at) : null;
}

export interface Field {
  key: string;
  label: string;
  value?: string;
  placeholder?: string | undefined;
  hint?: ReactNode;
  secret?: boolean;
  numeric?: boolean;
  /** Beside the one before it. */
  half?: boolean;
  optional?: boolean;
  /** How it is shown while it is typed: a card number in fours. */
  shape?: (v: string) => string;
}

/** A few boxes and one button, on the design's own sheet. Secrets leave this window's memory once they are sent. */
export function FormSheet({ title, lede, fields, ready, save = 'Save', onSave, onClose, children }: { title: string; lede?: ReactNode; fields: readonly Field[]; ready?: (v: Record<string, string>) => boolean; save?: string; onSave: (v: Record<string, string>) => Promise<{ ok: true } | { ok: false; message: string }>; onClose: () => void; children?: ReactNode }): JSX.Element {
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, f.value ?? ''])));
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const full = fields.every((f) => f.optional || (v[f.key] ?? '').trim() !== '') && (ready?.(v) ?? true);
  const go = async (): Promise<void> => {
    if (!full || busy) return;
    setBusy(true);
    setSaid(null);
    const got = await onSave(v);
    setBusy(false);
    if (got.ok) setV((was) => Object.fromEntries(Object.entries(was).map(([k, x]) => [k, fields.find((f) => f.key === k)?.secret ? '' : x])));
    else setSaid(got.message.replace(/\.$/, ''));
  };
  const first = fields.findIndex((f) => !f.value);
  const box = (f: Field, i: number): JSX.Element => (
    <label key={f.key} className={p('fld')}>
      <span>{f.label}</span>
      <input
        value={f.shape ? f.shape(v[f.key] ?? '') : (v[f.key] ?? '')}
        type={f.secret && shown !== f.key ? 'password' : 'text'}
        placeholder={f.placeholder}
        autoFocus={i === first}
        inputMode={f.numeric ? 'numeric' : undefined}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        onChange={(e) => setV({ ...v, [f.key]: e.target.value })}
      />
      {f.secret && (v[f.key] ?? '') ? (
        <button type="button" className={`${p('link')} lob-show`} onClick={() => setShown(shown === f.key ? null : f.key)}>
          {shown === f.key ? 'Hide' : 'Show'}
        </button>
      ) : f.hint ? (
        <small className={p('muted')}>{f.hint}</small>
      ) : null}
    </label>
  );
  const rows: Field[][] = [];
  for (const f of fields) if (f.half && rows.at(-1)?.length === 1) rows.at(-1)!.push(f);
    else rows.push([f]);
  return (
    <Over>
      <Sheet
        title={title}
        className="ws-sh"
        onClose={onClose}
        foot={
          <>
            {said ? (
              <small className={p('amb grow')} role="alert">
                {said}
              </small>
            ) : (
              <span className={p('grow')} />
            )}
            <button type="button" className={p('btn')} onClick={onClose}>
              Cancel
            </button>
            <button type="button" className={p('btn white')} disabled={!full || busy} onClick={() => void go()}>
              {busy ? 'Saving…' : save}
            </button>
          </>
        }
      >
        {lede ? <p className={p('muted')}>{lede}</p> : null}
        <form
          className="lob-form"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void go();
          }}
        >
          {rows.map((r) => (r.length === 1 ? box(r[0]!, fields.indexOf(r[0]!)) : (
            <div key={r[0]!.key} className="lob-half">
              {r.map((f) => box(f, fields.indexOf(f)))}
            </div>
          )))}
          {children}
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>
      </Sheet>
    </Over>
  );
}
