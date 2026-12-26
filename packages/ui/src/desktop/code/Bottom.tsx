import { useEffect, useRef, useState } from 'react';
import type { AstacReceipt, TerminalInfo } from '@harness/core';
import { useActions } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { G, p } from '../p.js';
import { Btn, Pick } from '../parts.js';
import { Shell } from '../term/Shell.js';
import { BAD, CARE, DOWN } from './parts.js';
import { isAstac, type CodeSession } from './session.js';

/** The panel under the editor: Problems, Output, Terminal and Receipts. */

export type Pane = 'problems' | 'output' | 'terminal' | 'receipts';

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
            <td className={p(r.status === 'You approved' ? 'goldt' : r.status === 'Blocked' ? 'errt' : 'muted')}>{r.status}</td>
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
            {n ? <span className={p('ibadge', k === 'receipts' && 'g')}>{n}</span> : null}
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

/** A shell in the project's folder: one of the Terminal's own, so it is there too. */
function ProjectShell({ session: s, on }: { session: CodeSession; on: boolean }): JSX.Element | null {
  const actions = useActions();
  const [info, setInfo] = useState<(TerminalInfo & { scrollback?: string }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const asked = useRef(-1);
  const at = s.root?.root;
  useEffect(() => {
    if (!on || !at || asked.current === again) return;
    asked.current = again;
    void (async () => {
      try {
        const list = await actions.transport.request('terminal.list', {});
        const had = list.terminals.find((t) => t.cwd === at && !t.exited);
        setInfo(had ?? (await actions.transport.request('terminal.open', { ...s.place!, cols: 100, rows: 12 })));
        setProblem(null);
      } catch (err) {
        setProblem(err instanceof Error ? err.message : String(err));
      }
    })();
  }, [on, at, again, actions, s]);
  useEffect(() => {
    if (!info) return undefined;
    const offs = [
      actions.listen('terminal.closed', ({ terminalId }) => terminalId === info.terminalId && setInfo(null)),
      actions.listen('terminal.exit', ({ terminalId }) => terminalId === info.terminalId && setInfo({ ...info, exited: true })),
    ];
    return () => offs.forEach((off) => off());
  }, [info, actions]);
  if (!at) return on ? <div className={p('muted iempty')}>Open a project, and a shell starts in its folder</div> : null;
  if (problem) return on ? <div className={p('muted iempty')}>{problem}</div> : null;
  const ended = !info || info.exited;
  return (
    <div className={p('iterm')} hidden={!on}>
      {info ? <Shell key={info.terminalId} info={info} on={on} focus={false} /> : null}
      {on && ended && asked.current === again ? (
        <Btn kind="sm" onClick={() => (setInfo(null), setAgain((n) => n + 1))}>
          New Terminal
        </Btn>
      ) : null}
    </div>
  );
}
