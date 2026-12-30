import { useCallback, useEffect, useRef, useState } from 'react';
import type { AstacReceipt, TerminalInfo } from '@harness/core';
import { useActions } from '../../state/app.js';
import { G, p } from '../p.js';
import { Btn, Pick } from '../parts.js';
import { Shell } from '../term/Shell.js';
import { useLine } from '../term/LobstackShell.js';
import { words } from '../term/run.js';
import { useShell } from '../term/useShell.js';
import { plain, type Reply } from '../term/words.js';
import { BAD, CARE, DOWN } from './parts.js';
import { askWindow } from '../windowAsk.js';
import type { Run } from './bench.js';
import { doing } from './Debug.js';
import { baseName, type CodeSession } from './session.js';

/** The panel under the editor: Problems, Output, Terminal and Receipts. */

export type Pane = 'problems' | 'output' | 'terminal' | 'receipts';

const STATUS: Record<string, string> = { 'You approved': p('goldt'), Blocked: p('errt'), Failed: p('errt'), 'Not known': p('errt') };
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

/**
 * What programs print. One that runs for real has a terminal of its own here,
 * so what it asks for can be typed; an Astac try-out has its asks, waiting
 * for a yes. Several stand side by side when several run.
 */
export function Output({ session: s, on }: { session: CodeSession; on: boolean }): JSX.Element {
  const pr = s.programs;
  const { run } = s.bench;
  const { current } = pr;
  if (!run && !pr.all.length) return <div className={p('muted iempty')} hidden={!on}>{pr.starting ? 'Starting…' : 'Press Run. What your program prints shows here, and any ask waiting for your yes'}</div>;
  const show = (id: string | null) => (): void => ((pr.shown = id), s.changed());
  const state = current ? doing(current) : null;
  return (
    <div className="code-out" hidden={!on}>
      <div className="code-outh">
        {(run ? 1 : 0) + pr.all.length > 1 ? (
          <div className="code-which" role="tablist" aria-label="Programs">
            {run ? (
              <button type="button" role="tab" aria-selected={!current} onClick={show(null)}>
                {baseName(run.path)}
              </button>
            ) : null}
            {pr.all.map((r) => (
              <button key={r.info.terminalId} type="button" role="tab" aria-selected={r === current} onClick={show(r.info.terminalId)}>
                <i className={`code-dot ${doing(r).state}`} />
                {r.info.run!.label.replace(/^Run /, '')}
              </button>
            ))}
          </div>
        ) : (
          <b className={p('clip')}>{current ? current.info.run!.label.replace(/^Run /, '') : baseName(run!.path)}</b>
        )}
        {state ? (
          <span className={`code-state ${state.state}`} role="status">
            {state.words}
          </span>
        ) : null}
        <span className={p('grow')} />
        {current ? (
          <>
            {current.exit === null ? (
              <Btn kind="subtle sm" onClick={() => void pr.stop(current)}>
                Stop
              </Btn>
            ) : (
              <Btn kind="ghost sm" onClick={() => void pr.close(current)}>
                Clear
              </Btn>
            )}
            <Btn kind="subtle sm" disabled={pr.starting} onClick={() => void pr.again(current)}>
              {current.exit === null ? 'Restart' : 'Run Again'}
            </Btn>
          </>
        ) : (
          <>
            <small className={p('muted')}>When it asks</small>
            <Pick label="How to answer asks" value={s.bench.answering} options={[['ask', 'Ask Me'], ['yes', 'Say Yes to All'], ['no', 'Say No to All']]} onPick={(v) => void s.bench.set(v)} />
          </>
        )}
      </div>
      {pr.all.map((r) => (
        <div key={r.info.terminalId} className="code-term" hidden={r !== current}>
          <Shell info={r.info} said={() => r.text} ended={() => r.exit !== null} on={on && r === current} />
        </div>
      ))}
      {!current && run ? <TryOut session={s} run={run} /> : null}
    </div>
  );
}

function TryOut({ session: s, run }: { session: CodeSession; run: Run }): JSX.Element {
  const b = s.bench;
  const [give, setGive] = useState<Record<string, string>>({});
  const r = run.result;
  const a = b.agentIn(run.path);
  const ask = b.far ? null : (r?.ask ?? null);
  if (run.needs) {
    return (
      <form
        className="code-give"
        onSubmit={(e) => {
          e.preventDefault();
          void b.start(run.path, run.debug, give).then(() => run.debug && s.programs.pickFrame(0));
        }}
      >
        <div>
          <b>{a?.name ?? 'It'} needs {run.needs.length === 1 ? 'one thing' : `${run.needs.length} things`} to start</b>
          <small className={p('muted')}>Its main takes {run.needs.length === 1 ? 'this' : 'these'}. An installed agent is given {run.needs.length === 1 ? 'it' : 'them'} by whoever starts it</small>
        </div>
        {run.needs.map((n, i) => (
          <label key={n}>
            <span>{up(n.replace(/_/g, ' '))}</span>
            <input value={give[n] ?? ''} autoFocus={i === 0} autoComplete="off" spellCheck={false} onChange={(e) => setGive({ ...give, [n]: e.target.value })} />
          </label>
        ))}
        <Btn kind="white" type="submit" disabled={run.needs.some((n) => !give[n]?.trim())}>
          {run.debug ? 'Debug' : 'Run'}
        </Btn>
      </form>
    );
  }
  if (!r) return <div className={p('muted iempty')}>Running…</div>;
  if (!r.ok) return <div className={p('muted iempty')}>Fix the problems first. Nothing ran</div>;
  const out = b.far ? r.out.slice(0, b.far.out) : r.out;
  const receipts = b.far ? r.receipts.slice(0, b.far.receipts) : r.receipts;
  const does = ask
    ? ask.acts.length
      ? `A yes does ${ask.acts.length === 1 && ask.all ? 'exactly this, and nothing else permanent' : ask.all ? `these ${ask.acts.length} things, and nothing else permanent` : 'this'}`
      : ask.allows.length && !ask.stops
        ? `A yes lets it ${ask.allows.join(', ')}. It can’t say exactly what yet`
        : null
    : null;
  return (
    <div className="code-try">
      {out.length ? (
        <pre>{out.join('\n')}</pre>
      ) : (
        <p className={p('muted')}>{b.far ? 'Nothing printed yet' : 'It printed nothing'}</p>
      )}
      {ask ? (
        <div className="code-asks">
          <b>{ask.who || r.who} needs your yes</b>
          <p>{ask.question}</p>
          {does ? (
            <ul>
              <li>
                <small className={p('muted')}>{does}</small>
              </li>
              {ask.acts.map((x, i) => (
                <li key={i}>
                  <G i="warn" s={15} />
                  <span>{up(x)}</span>
                </li>
              ))}
              {ask.acts.length && !ask.all ? (
                <li>
                  <small className={p('muted')}>It may do more, depending on what happens. Each one asks you again</small>
                </li>
              ) : null}
            </ul>
          ) : null}
          {ask.stops ? <p className={p('errt')}>Even with a yes it would stop. {ask.stops}</p> : null}
          <div className="code-two">
            <Btn kind="gold" disabled={b.busy} onClick={() => void b.answer(true).then(() => run.debug && s.programs.pickFrame(0))}>
              Approve
            </Btn>
            <Btn kind="subtle" disabled={b.busy} onClick={() => void b.answer(false).then(() => run.debug && s.programs.pickFrame(0))}>
              Decline
            </Btn>
          </div>
        </div>
      ) : null}
      {r.stopped && !b.far ? (
        <p className={p('errt')}>
          Stopped. {r.stopped.msg}
          {r.stopped.line ? ` Line ${r.stopped.line}` : ''}
        </p>
      ) : null}
      {!ask && !r.stopped && !b.far ? <p className={p('muted')}>Finished. Nothing real was paid or sent</p> : null}
      {receipts.length ? (
        <section>
          <h3>Receipts</h3>
          <Receipts list={receipts} />
        </section>
      ) : null}
      {a && !b.far ? (
        <section>
          <h3>What a person sees before they install {a.name}</h3>
          <dl>
            <dt>Can use</dt>
            <dd>{a.uses.length ? a.uses.join(', ') : 'Nothing outside itself'}</dd>
            {a.limit ? (
              <>
                <dt>Spending limit</dt>
                <dd className={p('num')}>{a.limit} per run</dd>
              </>
            ) : null}
            {a.runs ? (
              <>
                <dt>Runs</dt>
                <dd>{a.runs}</dd>
              </>
            ) : null}
          </dl>
        </section>
      ) : null}
    </div>
  );
}

export function Bottom({ session: s, pane, setPane, max, onMax, onClose }: { session: CodeSession; pane: Pane; setPane: (p: Pane) => void; max: boolean; onMax: () => void; onClose: () => void }): JSX.Element {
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
        <Btn kind="ghost icon" title={max ? 'Restore Panel' : 'Maximize Panel'} aria-label={max ? 'Restore Panel' : 'Maximize Panel'} onClick={onMax}>
          <G d={max ? 'M6 15l6-6 6 6' : DOWN} s={17} />
        </Btn>
        <Btn kind="ghost icon" title="Close Panel (Ctrl `)" aria-label="Close Panel" onClick={onClose}>
          <G i="x" s={16} />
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
        <Output session={s} on={pane === 'output'} />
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
          const had = terminals.find((t) => t.cwd === at && !t.exited && !t.run);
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
