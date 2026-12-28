import { useCallback, useEffect, useRef, useState } from 'react';
import type { AstacReceipt, TerminalInfo } from '@harness/core';
import { useActions } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { G, p } from '../p.js';
import { Btn, Pick } from '../parts.js';
import { Shell } from '../term/Shell.js';
import { useLine } from '../term/LobstackShell.js';
import { words } from '../term/run.js';
import { useShell } from '../term/useShell.js';
import { plain, type Reply } from '../term/words.js';
import { BAD, CARE, DOWN } from './parts.js';
import { askWindow } from '../windowAsk.js';
import { isAstac, type CodeSession } from './session.js';

/** The panel under the editor: Problems, Output, Terminal and Receipts. */

export type Pane = 'problems' | 'output' | 'terminal' | 'receipts';

const STATUS: Record<string, string> = { 'You approved': p('goldt'), Blocked: p('errt') };
export function Receipts({ list }: { list: readonly AstacReceipt[] }): JSX.Element {
  return (
    <table className={p('ltab')}>
      <tbody>
        {list.map((r, i) => (
          <tr key={i}>
            <td className={p('num muted')}>{r.time}</td>
            <td>
              <code>{r.action}</code>
            </td>
            <td className={p('clip')} title={r.detail}>
              {r.detail}
            </td>
            <td className={STATUS[r.status] ?? p('muted')}>{r.status}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const up = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** What a try-out printed, and any ask waiting for a yes. */
export function Output({ session: s, path }: { session: CodeSession; path: string | null }): JSX.Element {
  const b = s.bench;
  const [give, setGive] = useState<Record<string, string>>({});
  const run = path && b.run?.path === path ? b.run : null;
  if (!path || !isAstac(path) || !run) return <div className={p('muted iempty')}>Press Run on a .astc file. What the agent prints, and any ask waiting for your yes, shows here</div>;
  const r = run.result;
  const a = b.agentIn(path);
  const about = (
    <div className={p('lcap')}>
      {a ? (
        <>
          <div className={p('row g12')}>
            <BotSigil id={`astac:${a.name}`} name={a.name} size={36} />
            <div className={p('two grow')}>
              <b>{a.name}</b>
              <small className={p('muted')}>What a person sees before they install it</small>
            </div>
          </div>
          <div className={p('frow wide')}>
            <span className={p('muted')}>Can use</span>
            <span>
              {a.uses.length
                ? a.uses.map((u) => (
                    <span key={u}>
                      <span className={p('tag')}>{u}</span>{' '}
                    </span>
                  ))
                : 'Nothing outside itself'}
            </span>
          </div>
          {a.limit ? (
            <div className={p('frow wide')}>
              <span className={p('muted')}>Spending limit</span>
              <span className={p('num')}>{a.limit} per run</span>
            </div>
          ) : null}
          {a.runs ? (
            <div className={p('frow wide')}>
              <span className={p('muted')}>Runs</span>
              <span>{a.runs}</span>
            </div>
          ) : null}
        </>
      ) : (
        <div className={p('two')}>
          <b>A plain program</b>
          <small className={p('muted')}>No agent here, so it can’t reach files, mail or money</small>
        </div>
      )}
    </div>
  );
  const ask = r?.ask;
  const does = ask
    ? ask.acts.length
      ? `A yes does ${ask.acts.length === 1 && ask.all ? 'exactly this, and nothing else permanent' : ask.all ? `these ${ask.acts.length} things, and nothing else permanent` : 'this'}`
      : ask.allows.length && !ask.stops
        ? `A yes lets it ${ask.allows.join(', ')}. It can’t say exactly what yet`
        : null
    : null;
  let body: JSX.Element;
  if (run.needs) {
    body = (
      <form
        className={p('card lask')}
        onSubmit={(e) => {
          e.preventDefault();
          void b.start(path, run.debug, give);
        }}
      >
        <b>{a?.name ?? 'It'} needs something to start</b>
        {run.needs.map((n) => (
          <label key={n} className={p('fld')} style={{ margin: '10px 0' }}>
            <span>{up(n.replace(/_/g, ' '))}</span>
            <input value={give[n] ?? ''} autoComplete="off" onChange={(e) => setGive({ ...give, [n]: e.target.value })} />
          </label>
        ))}
        <Btn kind="gold" type="submit">
          Run
        </Btn>
      </form>
    );
  } else if (!r) body = <div className={p('lempty muted')}>Running…</div>;
  else if (!r.ok) body = <div className={p('lempty muted')}>Fix the problems first. Nothing ran</div>;
  else
    body = (
      <>
        <div className={p('lout')}>{r.out.length ? r.out.map((l, i) => <div key={i}>{l}</div>) : <div className={p('muted')}>No output</div>}</div>
        {ask ? (
          <div className={p('card lask')}>
            <div className={p('row g8')}>
              <span className={p('pip')} style={{ background: 'var(--amber)' }} />
              <b>{ask.who || r.who} needs your yes</b>
            </div>
            <div className={p('lask-q')}>{ask.question}</div>
            {does ? (
              <div className={p('lask-l')}>
                <small className={p('muted')}>{does}</small>
                {ask.acts.map((x, i) => (
                  <div key={i} className={p('lask-a')}>
                    <G i="warn" s={14} />
                    <span>{up(x)}</span>
                  </div>
                ))}
                {ask.acts.length && !ask.all ? <small className={p('muted')}>It may do more, depending on what happens. Each one asks you again</small> : null}
              </div>
            ) : null}
            {ask.stops ? (
              <div className={p('lask-s')}>
                <G i="x" s={14} />
                <span>Even with a yes it would stop. {ask.stops}</span>
              </div>
            ) : null}
            <div className={p('row g8')}>
              <Btn kind="gold grow" disabled={b.busy} onClick={() => void b.answer(true)}>
                Approve
              </Btn>
              <Btn kind="subtle grow" disabled={b.busy} onClick={() => void b.answer(false)}>
                Decline
              </Btn>
            </div>
          </div>
        ) : null}
        {r.stopped ? (
          <div className={p('lstop')}>
            <b>Stopped</b>
            <span>
              {r.stopped.msg}
              {r.stopped.line ? ` · line ${r.stopped.line}` : ''}
            </span>
          </div>
        ) : null}
        {!ask && !r.stopped ? <div className={p('ldone muted')}>Finished. Nothing real was paid or sent</div> : null}
        {r.receipts.length ? (
          <>
            <div className={p('lsh')}>Receipts</div>
            <Receipts list={r.receipts} />
          </>
        ) : null}
      </>
    );
  return (
    <div className={p('vout')}>
      <div className={p('lmode')}>
        <span className={p('muted')}>Answer asks</span>
        <Pick kind="" label="How to answer asks" value={b.answering} options={[['ask', 'Ask Me Each Time'], ['yes', 'Test: Say Yes to All'], ['no', 'Test: Say No to All']]} onPick={(v) => void b.set(v)} />
      </div>
      {ask || run.needs ? (
        <>
          {body}
          {about}
        </>
      ) : (
        <>
          {about}
          {body}
        </>
      )}
    </div>
  );
}

export function Bottom({ session: s, pane, setPane, path, max, onMax, onClose }: { session: CodeSession; pane: Pane; setPane: (p: Pane) => void; path: string | null; max: boolean; onMax: () => void; onClose: () => void }): JSX.Element {
  const receipts = s.bench.run?.result?.receipts ?? [];
  const problems = [...s.problems, ...s.far.filter((x) => !s.docs.has(x.path))];
  const tabs: ReadonlyArray<readonly [Pane, string, number]> = [
    ['problems', 'Problems', problems.length],
    ['output', 'Output', 0],
    ['terminal', 'Terminal', 0],
    ['receipts', 'Receipts', receipts.length],
  ];
  return (
    <>
      <div className={p('ibh')} role="tablist" aria-label="Panel">
        {tabs.map(([k, label, n]) => (
          <button key={k} type="button" role="tab" aria-selected={pane === k} className={p(pane === k && 'on')} onClick={() => setPane(k)}>
            {label}
            {n ? <span className={k === 'receipts' ? p('ibadge g') : p('ibadge')}>{n}</span> : null}
          </button>
        ))}
        <span className={p('grow')} />
        <Btn kind="ghost icon sm" title={max ? 'Restore Panel' : 'Maximize Panel'} aria-label={max ? 'Restore Panel' : 'Maximize Panel'} onClick={onMax}>
          <G d={max ? 'M6 15l6-6 6 6' : DOWN} s={13} />
        </Btn>
        <Btn kind="ghost icon sm" title="Close Panel (Ctrl `)" aria-label="Close Panel" onClick={onClose}>
          <G i="x" s={13} />
        </Btn>
      </div>
      <div className={p('ibb')} data-pane={pane}>
        {pane === 'problems' ? (
          problems.length ? (
            problems.map((x, i) => (
              <button key={i} type="button" className={p('iprob')} onClick={() => void s.openFile(x.path, { line: x.line, col: x.col })}>
                <G d={x.bad ? BAD : CARE} s={14} c={x.bad ? 'var(--err)' : 'var(--amber)'} />
                <span className={p('grow')}>{x.text}</span>
                <small className={p('muted')}>
                  {x.path} · line {x.line}
                </small>
              </button>
            ))
          ) : (
            <div className={p('muted iempty')}>No problems in the project. Every Astac file is checked, and JavaScript, TypeScript, JSON, CSS and HTML while they are open</div>
          )
        ) : null}
        {pane === 'output' ? <Output session={s} path={path} /> : null}
        {pane === 'receipts' ? receipts.length ? <Receipts list={receipts} /> : <div className={p('muted iempty')}>Receipts from the last run show here</div> : null}
        <ProjectShell session={s} on={pane === 'terminal'} />
      </div>
    </>
  );
}

/** The words Lobstack Shell keeps for itself here. Anything else is for this computer's own shell. */
const MINE = new Set(['help', 'astac', 'lob', 'ask', 'agents', 'receipts', 'waiting', 'approve', 'decline', 'pause', 'resume', 'rules', 'models', 'use', 'pay', 'theme', 'store', 'watch', 'phone']);
const HERE = `astac check <file> · astac run <file> --yes|--no · astac test <file> · astac ls
git status · git log · git push
agents · receipts today · waiting · approve 1 · ask "job" · clear
Anything else runs in this computer’s own shell, in this project’s folder`;

/**
 * Lobstack Shell in this project. A word it doesn't know (git, npm, python)
 * goes to a real shell in the project's folder, which then has the panel
 * until it ends: one of the Terminal's own, so it is there too.
 */
function ProjectShell({ session: s, on }: { session: CodeSession; on: boolean }): JSX.Element | null {
  const actions = useActions();
  const [info, setInfo] = useState<(TerminalInfo & { scrollback?: string }) | null>(null);
  const [real, setReal] = useState(false);
  const opening = useRef(false);
  const at = s.root?.root;
  const say = useRef<(line: string, reply: Reply) => void>(() => undefined);
  const other = useCallback(
    (line: string): boolean => {
      const [word = ''] = line.split(/\s+/);
      if (word === 'help') return say.current(line, { pre: HERE }), true;
      if (word === 'watch') return askWindow('terminal', 'watch'), true;
      if (MINE.has(word)) return false;
      if (!at || opening.current) return true;
      opening.current = true;
      void (async () => {
        try {
          const { terminals } = await actions.transport.request('terminal.list', {});
          const had = terminals.find((t) => t.cwd === at && !t.exited);
          const it = info && !info.exited ? info : (had ?? (await actions.transport.request('terminal.open', { ...s.place!, cols: 100, rows: 12 })));
          setInfo(it);
          setReal(true);
          await actions.transport.request('terminal.input', { terminalId: it.terminalId, data: `${line}\r` });
        } catch (err) {
          say.current(line, { text: err instanceof Error ? err.message : String(err), tone: 'err' });
        } finally {
          opening.current = false;
        }
      })();
      return true;
    },
    [actions, at, info, s],
  );
  const sh = useShell(`code:${s.place?.repoId ?? ''}`, { place: s.place, watch: () => askWindow('terminal', 'watch'), other });
  say.current = sh.answer;
  const { ghost, text, box, props, submit } = useLine(sh);
  const end = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (on && sh.said.length) end.current?.scrollIntoView({ block: 'nearest' });
  }, [on, sh.said]);
  /* It ends with `exit`, or when its tab is closed in Terminal. */
  useEffect(() => {
    if (!info) return undefined;
    const gone = ({ terminalId }: { terminalId: string }): void => {
      if (terminalId !== info.terminalId) return;
      setInfo(null);
      setReal(false);
    };
    const offs = [
      actions.listen('terminal.closed', gone),
      actions.listen('terminal.exit', (e) => {
        gone(e);
        if (e.terminalId === info.terminalId) void actions.transport.request('terminal.close', { terminalId: e.terminalId }).catch(() => undefined);
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [info, actions]);
  if (!at) return on ? <div className={p('muted iempty')}>Open a project, and Lobstack Shell starts in its folder</div> : null;
  return (
    <>
      <div className={p('iterm')} hidden={!on || real} onClick={() => !globalThis.getSelection()?.toString() && box.current?.focus({ preventScroll: true })}>
        {sh.said.length ? null : <div className={p('muted')}>Lobstack Shell in this project · type help</div>}
        {sh.said.map((x) => (
          <div key={x.id}>
            {x.line === null ? null : (
              <div className={p('itl')}>
                <span className={p('ipr')}>{x.prompt}</span> {x.line}
              </div>
            )}
            {x.reply ? <Said r={x.reply} /> : <pre>…</pre>}
          </div>
        ))}
        <form ref={end} id="ide-term" className={p('itf')} onSubmit={submit}>
          <span className={p('ipr')}>{sh.prompt}</span>
          <span className="os-itin">
            <input ref={box} id="ide-tin" aria-label="Terminal" {...props} />
            {ghost ? (
              <span aria-hidden="true">
                <span>{text}</span>
                {ghost}
              </span>
            ) : null}
          </span>
        </form>
      </div>
      {info ? (
        <div className={p('iterm')} hidden={!on || !real}>
          <button type="button" className={`${p('btn ghost sm')} os-itback`} title="This shell keeps running. It’s in Terminal too" onClick={() => setReal(false)}>
            Lobstack Shell
          </button>
          <Shell key={info.terminalId} info={info} on={on && real} />
        </div>
      ) : null}
    </>
  );
}

/** What it answered, as this panel writes it: lines of letters, columns lined up. */
function Said({ r }: { r: Reply }): JSX.Element | null {
  if ('rows' in r) {
    if (!r.rows.length) return <pre>Nothing matches.</pre>;
    const cols = r.cols ?? Object.keys(r.rows[0]!);
    const wide = cols.map((c) => Math.max(c.length, ...r.rows.map((x) => plain(x[c]).length)));
    const line = (cells: string[]): string => cells.map((x, i) => x.padEnd(wide[i]!)).join('  ').trimEnd();
    return <pre>{[line(cols), ...r.rows.map((x) => line(cols.map((c) => plain(x[c]))))].join('\n')}</pre>;
  }
  const text = words(r);
  const bad = 'tone' in r && r.tone === 'err';
  return text ? <pre className={p(bad && 'errt')}>{text}</pre> : null;
}
