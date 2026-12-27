import { useEffect, useRef, useState, type ReactNode } from 'react';
import { WEB_UPLOAD_MAX, type MethodParams, type WebAsk } from '@harness/core';
import { isDesktopShell, pickFiles } from '../../lib/platform.js';
import { p } from '../p.js';
import { Btn } from '../parts.js';
import type { Web } from './useWeb.js';

/** A question over the page, in the design's sheet. */
export function Sheet({ label, title, children, foot, onClose, onSubmit }: { label: string; title: string; children?: ReactNode; foot: ReactNode; onClose: () => void; onSubmit?: () => void }): JSX.Element {
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => {
    (box.current?.querySelector<HTMLElement>('input, textarea') ?? box.current?.querySelector<HTMLElement>('[data-first]'))?.focus();
  }, []);
  return (
    <>
      <div className={p('st-scrim')} onMouseDown={onClose} />
      <form
        ref={box}
        className={p('st-sheet gt-sh')}
        role="dialog"
        aria-label={label}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit?.();
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onClose();
        }}
      >
        <b className={p('gt-ti')}>{title}</b>
        {children}
        <div className={p('gt-ft')}>{foot}</div>
      </form>
    </>
  );
}

const Grow = (): JSX.Element => <span className={p('grow')} />;

export function AskSheet({ web, ask, after }: { web: Web; ask: Exclude<WebAsk, { kind: 'choose' | 'permit' }>; after: () => void }): JSX.Element {
  const [value, setValue] = useState(ask.kind === 'prompt' ? ask.value : '');
  const [problem, setProblem] = useState<string | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const answer = (a: Omit<MethodParams['web.answer'], 'askId'>): void => void web.ask('web.answer', { askId: ask.id, ...a }).then(after);
  const no = (): void => answer({ ok: false });

  if (ask.kind === 'files') {
    const native = isDesktopShell();
    const send = async (list: FileList | null): Promise<void> => {
      const picked = [...(list ?? [])];
      if (!picked.length) return;
      if (picked.reduce((n, f) => n + f.size, 0) > WEB_UPLOAD_MAX) return setProblem('Those files are too big to send from here. Up to 18 MB at a time');
      const out = await Promise.all(
        picked.map(
          (f) =>
            new Promise<{ name: string; type: string; base64: string }>((resolve, reject) => {
              const r = new FileReader();
              r.onload = () => resolve({ name: f.name, type: f.type, base64: String(r.result).split(',')[1] ?? '' });
              r.onerror = () => reject(r.error);
              r.readAsDataURL(f);
            }),
        ),
      ).catch(() => null);
      if (!out) return setProblem('That file couldn’t be read');
      answer({ ok: true, files: out });
    };
    return (
      <Sheet
        label="Choose a file"
        title={ask.many ? 'Choose Files to Send' : 'Choose a File to Send'}
        onClose={no}
        foot={
          <>
            <Grow />
            <Btn kind="ghost" onClick={no}>
              Cancel
            </Btn>
            <Btn
              kind="white"
              data-first
              onClick={() => {
                if (!native) return files.current?.click();
                void pickFiles(ask.many).then((paths) => (paths?.length ? answer({ ok: true, paths }) : undefined));
              }}
            >
              {ask.many ? 'Choose Files…' : 'Choose a File…'}
            </Btn>
          </>
        }
      >
        <p className={p('muted')}>{ask.from || 'This page'} gets a copy of what you pick, and nothing else</p>
        {problem ? <p role="alert" className="os-webwarn">{problem}</p> : null}
        <input ref={files} type="file" hidden multiple={ask.many} accept={ask.accept || undefined} onChange={(e) => void send(e.currentTarget.files)} />
      </Sheet>
    );
  }
  if (ask.kind === 'leave') {
    return (
      <Sheet
        label="Leave this page"
        title="Leave This Page?"
        onClose={no}
        onSubmit={() => answer({ ok: true })}
        foot={
          <>
            <Grow />
            <Btn kind="ghost" onClick={no}>
              Stay
            </Btn>
            <Btn kind="white" type="submit" data-first>
              Leave
            </Btn>
          </>
        }
      >
        <p className={p('muted')}>What you typed on {ask.from || 'this page'} may not be saved</p>
      </Sheet>
    );
  }
  return (
    <Sheet
      label={`Message from ${ask.from}`}
      title={`${ask.from || 'This page'} Says`}
      onClose={no}
      onSubmit={() => answer({ ok: true, value })}
      foot={
        <>
          <Grow />
          {ask.kind === 'alert' ? null : (
            <Btn kind="ghost" onClick={no}>
              Cancel
            </Btn>
          )}
          <Btn kind="white" type="submit" data-first>
            OK
          </Btn>
        </>
      }
    >
      <p className="os-websays">{ask.text}</p>
      {ask.kind === 'prompt' ? (
        <label className={p('fld')}>
          <span>Your answer</span>
          <input value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
      ) : null}
    </Sheet>
  );
}

export function ClearSheet({ web, onClose }: { web: Web; onClose: () => void }): JSX.Element {
  const [what, setWhat] = useState({ history: true, cookies: false, cache: true });
  const [busy, setBusy] = useState(false);
  const rows = [
    ['history', 'History', 'The pages you opened, and closed tabs that could come back'],
    ['cookies', 'Cookies and Site Data', 'Logs you out of every site'],
    ['cache', 'Saved Copies of Pages', 'Sites load a little slower the next time'],
  ] as const;
  const go = (): void => {
    setBusy(true);
    void web.ask('web.forget', what).then(onClose);
  };
  return (
    <Sheet
      label="Clear browsing data"
      title="Clear Browsing Data?"
      onClose={onClose}
      onSubmit={go}
      foot={
        <>
          <Grow />
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="white" type="submit" data-first disabled={busy || !Object.values(what).some(Boolean)}>
            Clear
          </Btn>
        </>
      }
    >
      <div className={p('gt-op')}>
        {rows.map(([k, name, note]) => (
          <button key={k} type="button" role="checkbox" aria-checked={what[k]} className={p(what[k] && 'on')} onClick={() => setWhat({ ...what, [k]: !what[k] })}>
            <span className={p('two')}>
              <b>{name}</b>
              <small className={p('muted')}>{note}</small>
            </span>
          </button>
        ))}
      </div>
      <p className={p('muted')}>This can’t be undone. Bookmarks, open tabs and files you downloaded stay</p>
    </Sheet>
  );
}

export function NameSheet({ title, name, onSave, onClose }: { title: string; name: string; onSave: (name: string) => void; onClose: () => void }): JSX.Element {
  const [value, setValue] = useState(name);
  return (
    <Sheet
      label={title}
      title={title}
      onClose={onClose}
      onSubmit={() => value.trim() && onSave(value.trim())}
      foot={
        <>
          <Grow />
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="white" type="submit" disabled={!value.trim()}>
            Save
          </Btn>
        </>
      }
    >
      <label className={p('fld')}>
        <span>Name</span>
        <input value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} />
      </label>
    </Sheet>
  );
}
