import { useEffect, useRef, useState } from 'react';
import { MAIL_FILES_MAX, type MailFile, type MailOutgoing } from '@harness/core';
import { formatBytes } from '../../lib/format.js';
import { G, p } from '../p.js';
import { Btn } from '../parts.js';

/** Writing an email. Sending is one press, and the press is the person's own. */

/** A file on this computer, picked to go with it. */
export interface Picked {
  path: string;
  name: string;
  size: number;
}

export interface Letter {
  /** A new one starts over; the same one goes on. */
  key: number;
  /** The account it was begun in, and goes from, whichever one is looked at since. */
  accountId: string;
  to: string;
  cc: string;
  subject: string;
  text: string;
  answers?: string;
  draftId?: string;
  carry: Array<{ id: string; part: string; name: string; size: number }>;
  /** Have it written as it opens. */
  ask?: boolean;
}

const base64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(new Error(`${file.name} couldn’t be read`));
    r.readAsDataURL(file);
  });

export function Compose({ letter, writer, onWrite, onPick, onSend, onClose, onTrouble }: { letter: Letter; /** The agent who can write it, by name. */ writer: string | null; onWrite: (m: MailOutgoing) => Promise<string | null>; onPick: () => Promise<Picked[] | null>; /** Null when it went; otherwise why it didn't. */ onSend: (m: MailOutgoing) => Promise<string | null>; /** What to keep as a draft, or null when nothing was written. */ onClose: (keep: MailOutgoing | null) => void; onTrouble: (why: string) => void }): JSX.Element {
  const [to, setTo] = useState(letter.to);
  const [cc, setCc] = useState(letter.cc);
  const [showCc, setShowCc] = useState(Boolean(letter.cc));
  const [subject, setSubject] = useState(letter.subject);
  const [text, setText] = useState(letter.text);
  const [files, setFiles] = useState<Array<MailFile & { size: number }>>([]);
  const [carry, setCarry] = useState(letter.carry);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [local, setLocal] = useState<Picked[]>([]);
  const [writing, setWriting] = useState(false);
  const asked = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = letter.to ? body.current : first.current;
    el?.focus();
    if (el === body.current) body.current?.setSelectionRange(0, 0);
  }, []);
  const edit = (set: (v: string) => void) => (e: { target: { value: string } }): void => {
    set(e.target.value);
  };
  const made = (): MailOutgoing => ({
    to,
    cc,
    subject,
    text,
    files: files.map(({ name, type, base64: b }) => ({ name, type, base64: b })),
    ...(local.length ? { local: local.map((f) => f.path) } : {}),
    carry: carry.map(({ id, part }) => ({ id, part })),
    ...(letter.answers ? { answers: letter.answers } : {}),
    ...(letter.draftId ? { draftId: letter.draftId } : {}),
  });
  /* The words go in the box for the person to read. Pressing again stops it, and what they had is still there. */
  const write = async (): Promise<void> => {
    if (writing) {
      asked.current += 1;
      setWriting(false);
      return;
    }
    const mine = ++asked.current;
    setWriting(true);
    const words = await onWrite(made());
    if (mine !== asked.current) return;
    setWriting(false);
    if (words !== null) setText(words);
    body.current?.focus();
  };
  useEffect(() => {
    if (letter.ask) void write();
    return () => void (asked.current += 1);
  }, []);
  const pick = async (): Promise<void> => {
    const got = await onPick();
    if (!got) return void picker.current?.click();
    let total = [...files, ...carry, ...local].reduce((n, f) => n + f.size, 0);
    const fresh = got.filter((f) => !local.some((x) => x.path === f.path));
    for (const f of fresh) total += f.size;
    if (total > MAIL_FILES_MAX) return onTrouble('Most mail servers refuse more than 18 MB of files. Send a link instead');
    setLocal([...local, ...fresh]);
    body.current?.focus();
  };
  const add = async (list: FileList | null): Promise<void> => {
    let total = [...files, ...carry, ...local].reduce((n, f) => n + f.size, 0);
    for (const file of list ?? []) {
      total += file.size;
      if (total > MAIL_FILES_MAX) {
        onTrouble('Most mail servers refuse more than 18 MB of files. Send a link instead');
        return;
      }
      try {
        const b = await base64(file);
        setFiles((had) => [...had, { name: file.name, type: file.type || 'application/octet-stream', base64: b, size: file.size }]);
      } catch (err) {
        onTrouble(err instanceof Error ? err.message : String(err));
      }
    }
  };
  const send = async (): Promise<void> => {
    if (busy) return;
    if (!(to + cc).trim()) {
      onTrouble('Add who it goes to');
      return void first.current?.focus();
    }
    setBusy(true);
    setProblem(null);
    const why = await onSend(made());
    if (why === null) return;
    setProblem(why);
    setBusy(false);
  };
  const close = (): void => onClose(!busy && (to.trim() || text.trim() || files.length + carry.length + local.length > 0) ? made() : null);
  const tile = (key: string, name: string, size: number, drop: () => void): JSX.Element => (
    <span key={key} className={p('att')}>
      <span className={p('att-i')}>
        <G i="doc" s={16} />
      </span>
      <span className={p('two')}>
        <span className={p('clip')}>{name}</span>
        <small className={p('muted')}>{formatBytes(size)}</small>
      </span>
      <button
        type="button"
        className={p('att-x')}
        aria-label={`Remove ${name}`}
        onClick={() => {
            drop();
        }}
      >
        <G i="x" s={12} />
      </button>
    </span>
  );
  return (
    <form
      className={p('mcomp m2c')}
      role="dialog"
      aria-label={subject || 'New email'}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          void send();
        } else if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault();
      }}
    >
      <div className={p('row')} style={{ marginBottom: 8 }}>
        <b className={p('grow')}>{subject || 'New Email'}</b>
        <button type="button" className={p('tbtn')} aria-label="Close" title="Close and keep in Drafts" onClick={close}>
          <G i="x" s={16} />
        </button>
      </div>
      <label className={p('mfl')}>
        <span>To</span>
        <input ref={first} value={to} onChange={edit(setTo)} autoComplete="off" spellCheck={false} aria-label="To" />
        <button
          type="button"
          className={p('link sm')}
          onClick={(e) => {
            e.preventDefault();
            setShowCc(!showCc);
          }}
        >
          {showCc ? 'Hide Cc' : 'Cc'}
        </button>
      </label>
      {showCc ? (
        <label className={p('mfl')}>
          <span>Cc</span>
          <input value={cc} onChange={edit(setCc)} autoComplete="off" spellCheck={false} aria-label="Cc" />
        </label>
      ) : null}
      <label className={p('mfl')}>
        <span>Subject</span>
        <input value={subject} onChange={edit(setSubject)} autoComplete="off" aria-label="Subject" />
      </label>
      <textarea ref={body} value={text} onChange={edit(setText)} placeholder={writer ? `Write, or ask ${writer} to draft it` : 'Write your email'} aria-label="Message" />
      {files.length + carry.length + local.length > 0 ? (
        <div className={p('matts')}>
          {carry.map((f, i) => tile(`c${i}`, f.name, f.size, () => setCarry(carry.filter((x) => x !== f))))}
          {local.map((f) => tile(f.path, f.name, f.size, () => setLocal(local.filter((x) => x !== f))))}
          {files.map((f, i) => tile(`f${i}`, f.name, f.size, () => setFiles(files.filter((x) => x !== f))))}
        </div>
      ) : null}
      {problem ? (
        <small role="alert" style={{ color: 'var(--danger)' }}>
          {problem}
        </small>
      ) : null}
      <div className={p('row g8')}>
        <button type="submit" className={p('btn white')} aria-disabled={busy}>
          {busy ? 'Sending…' : 'Send'}
        </button>
        {writer ? <Btn onClick={() => void write()}>{writing ? `${writer} Is Writing…` : `Ask ${writer} to Draft It`}</Btn> : null}
        <button type="button" className={p('tbtn')} aria-label="Attach a file" title="Attach a file" onClick={() => void pick()}>
          <G i="clip" s={16} />
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            void add(e.target.files);
            e.target.value = '';
          }}
        />
        <small className={p('muted')} style={{ marginLeft: 'auto' }}>
          You’re sending this yourself
        </small>
      </div>
    </form>
  );
}
