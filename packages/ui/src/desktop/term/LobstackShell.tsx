import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useActions } from '../../state/app.js';
import { copyText } from '../../lib/clipboard.js';
import { p } from '../p.js';
import { words } from './run.js';
import type { LobstackShell } from './useShell.js';
import type { Cell, Reply } from './words.js';

const TONES = { ok: p('ok'), gold: p('gold'), dim: p('dim') } as const;
function CellOf({ c }: { c: Cell | undefined }): JSX.Element {
  if (c === undefined || typeof c === 'string') return <>{c ?? ''}</>;
  if (c.dot) {
    return (
      <>
        <span style={{ color: c.dot }}>●</span> {c.text}
      </>
    );
  }
  return c.tone ? <span className={TONES[c.tone]}>{c.text}</span> : <>{c.text}</>;
}

const LINE = { ok: p('sl ok'), err: p('sl err'), dim: p('sl dim') } as const;
export function ReplyOf({ r }: { r: Reply }): JSX.Element | null {
  if ('rows' in r) {
    if (!r.rows.length) return <div className={LINE.dim}>Nothing matches.</div>;
    const cols = r.cols ?? Object.keys(r.rows[0]!);
    return (
      <table className={p('st')}>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {r.rows.map((x, i) => (
            <tr key={i}>
              {cols.map((c) => (
                <td key={c}>
                  <CellOf c={x[c]} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  if ('pre' in r) return <pre className={p('sl')}>{r.pre}</pre>;
  if ('lines' in r) {
    return (
      <>
        {r.lines.map((l, i) => (
          <div key={i} className={p('sl', l.dim && 'dim')}>
            {l.parts.map((x, k) =>
              typeof x === 'string' ? (
                x
              ) : 'kw' in x ? (
                <span key={k} className={p('kw')}>
                  {x.kw}
                </span>
              ) : 'b' in x ? (
                <b key={k}>{x.b}</b>
              ) : (
                <span key={k} className={p('dim')}>
                  {x.dim}
                </span>
              ),
            )}
          </div>
        ))}
      </>
    );
  }
  return r.text ? <div className={r.tone ? LINE[r.tone] : p('sl')}>{r.text}</div> : null;
}

/** Typing in it: what comes next in gray, Tab to take it, the arrows for what was typed before. */
export function useLine(sh: LobstackShell): { text: string; ghost: string; box: React.RefObject<HTMLInputElement>; props: React.InputHTMLAttributes<HTMLInputElement>; submit: (e: React.FormEvent) => void } {
  const box = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [atEnd, setAtEnd] = useState(true);
  /** Where in what was typed before. Its length: the line being typed now, which is kept. */
  const at = useRef<number | null>(null);
  const draft = useRef('');
  const ghost = atEnd ? sh.suggest(text) : '';
  const put = (v: string, caret = v.length): void => {
    setText(v);
    setAtEnd(caret === v.length);
    requestAnimationFrame(() => box.current?.setSelectionRange(caret, caret));
  };
  const look = (e: React.SyntheticEvent<HTMLInputElement>): void => setAtEnd(e.currentTarget.selectionStart === e.currentTarget.value.length);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    const el = e.currentTarget;
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? start;
    const k = e.key.toLowerCase();
    const ctl = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
    const mine = (): void => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (k === 'tab' && !e.shiftKey) {
      // With nothing typed, Tab goes on to the next thing in the window, as it does everywhere.
      if (!text) return;
      mine();
      if (ghost) return put(text + ghost);
      const list = sh.matches(text);
      if (list.length > 1) sh.say({ text: list.join('   '), tone: 'dim' });
      else if (list.length === 1 && list[0] === text.split(' ').at(-1)) put(`${text} `);
    } else if (k === 'arrowright' && ghost && start === text.length) {
      mine();
      put(text + ghost);
    } else if (ctl && k === 'c' && start === end && !globalThis.getSelection()?.toString()) {
      mine();
      sh.drop(text);
      at.current = null;
      put('');
    } else if (ctl && k === 'u') {
      mine();
      put(text.slice(start), 0);
    } else if (ctl && k === 'k') {
      mine();
      put(text.slice(0, start));
    } else if (ctl && k === 'l') {
      mine();
      sh.clear();
    } else if (k === 'escape' && text) {
      mine();
      put('');
    } else if (k === 'arrowup' || k === 'arrowdown') {
      mine();
      const h = sh.history;
      const now = at.current ?? h.length;
      if (now === h.length) draft.current = text;
      const next = Math.max(0, Math.min(h.length, now + (k === 'arrowup' ? -1 : 1)));
      if (next === now) return;
      at.current = next === h.length ? null : next;
      put(next === h.length ? draft.current : h[next]!);
    }
  };
  return {
    text,
    ghost,
    box,
    submit: (e) => {
      e.preventDefault();
      const v = text;
      setText('');
      setAtEnd(true);
      at.current = null;
      draft.current = '';
      void sh.run(v);
    },
    props: { value: text, autoComplete: 'off', autoCapitalize: 'off', spellCheck: false, onChange: (e) => (setText(e.target.value), look(e)), onSelect: look, onKeyDown },
  };
}

/** Lobstack Shell in the Terminal window. */
export function ShellPage({ sh, model, space, front, on }: { sh: LobstackShell; model: string; space: string; front: boolean; on: boolean }): JSX.Element {
  const actions = useActions();
  const out = useRef<HTMLDivElement>(null);
  const { ghost, text, box, props, submit } = useLine(sh);
  const [copied, setCopied] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (out.current) out.current.scrollTop = out.current.scrollHeight;
  }, [sh.said, on]);
  useEffect(() => {
    if (front && on) box.current?.focus({ preventScroll: true });
  }, [front, on, box]);
  useEffect(() => {
    const el = out.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const copy = async (id: number, r: Reply): Promise<void> => {
    if (!(await copyText(words(r)))) return actions.store.toast('warn', 'It couldn’t be copied');
    setCopied(id);
    setTimeout(() => setCopied((x) => (x === id ? null : x)), 1400);
  };
  return (
    <div
      className={p('tbody', !on && 'hidden')}
      onClick={(e) => {
        // Picking words to copy is not asking to type.
        if (!globalThis.getSelection()?.toString() && !(e.target as HTMLElement).closest('button')) box.current?.focus({ preventScroll: true });
      }}
    >
      <div ref={out} className={p('tout')} id="tout" role="log" aria-label="Lobstack Shell">
        <div className={p('sl dim')}>
          Lobstack Shell 0.1{space ? ` · ${space}` : ''}
          {model ? ` · ${model}` : ''} · type help, or try: agents | where status == working
        </div>
        {sh.said.map((x) => (
          <div key={x.id}>
            {x.line === null ? null : (
              <div className={p('sl', x.line && x.reply && 'tcmd')}>
                <span className={p('pr')}>{x.prompt}</span> {x.line}
                {x.line && x.reply && words(x.reply) ? (
                  <button type="button" className={p('tcopy')} aria-label="Copy the result" onClick={() => void copy(x.id, x.reply!)}>
                    {copied === x.id ? 'Copied' : 'Copy'}
                  </button>
                ) : null}
              </div>
            )}
            {x.reply ? <ReplyOf r={x.reply} /> : <div className={p('sl dim')}>…</div>}
            {x.line ? <div style={{ height: 6 }} /> : null}
          </div>
        ))}
      </div>
      <form className={p('tline')} id="tform" onSubmit={submit}>
        <span className={p('pr')}>{sh.prompt}</span>
        <span className={p('tin')}>
          <input ref={box} id="term-in" aria-label="Lobstack Shell command" {...props} />
          {ghost ? (
            <span id="ghost" aria-hidden="true">
              <span style={{ visibility: 'hidden' }}>{text}</span>
              {ghost}
            </span>
          ) : null}
        </span>
      </form>
    </div>
  );
}
