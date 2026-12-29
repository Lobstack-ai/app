import { useEffect, useState } from 'react';
import type { CodeVar } from '@harness/core';
import { G, p } from '../p.js';
import { Btn, Pick } from '../parts.js';
import { DOWN, FileMark, RIGHT } from './parts.js';
import type { Halt, Program } from './programs.js';
import { baseName, dirName, isAstac, type CodeSession } from './session.js';

/** Run and Debug: what to run, what is running, and what a program holds where it stopped. */

const PLAY = 'M7 5v14l11-7z';
const BUG = 'M8 6V4M16 6V4M5 10h14M6 10v6a6 6 0 0 0 12 0v-6M3 14h3M18 14h3';
const STOP = 'M7 7h10v10H7z';

/** How a program is doing, in two words. */
export const doing = (r: Program): { words: string; state: 'on' | 'ok' | 'no' | 'off' } =>
  r.exit === null ? { words: 'Running', state: 'on' } : r.stopped ? { words: 'Stopped', state: 'off' } : r.exit === 0 ? { words: 'Finished', state: 'ok' } : { words: `Ended with code ${r.exit}`, state: 'no' };

const GROUPS: ReadonlyArray<readonly [CodeVar['group'], string]> = [['here', 'Here'], ['around', 'Around it'], ['file', 'The whole file']];

export function RunSide({ session: s, path, onRun, onDebug, onOutput }: { session: CodeSession; path: string | null; onRun: () => void; onDebug: () => void; onOutput: (r: Program) => void }): JSX.Element {
  const pr = s.programs;
  const astac = path !== null && isAstac(path);
  const way = pr.wayFor(path);
  const { halt } = pr;
  const options: Array<[string, string]> = [...(astac ? ([['', `Run ${baseName(path)}`]] as Array<[string, string]>) : []), ...pr.ways.map((w): [string, string] => [w.id, w.label])];
  const busy = pr.starting || s.bench.busy;
  const can = way ? way.debug : astac;
  if (!options.length) {
    return (
      <div className="code-side">
        <p className="code-hint">Open a file to run it. Astac, JavaScript, TypeScript, Python, Go, Ruby, PHP, Java and shell files run from here, and so do the scripts in a package.json</p>
        <Stops session={s} />
      </div>
    );
  }
  return (
    <div className="code-side">
      <div className="code-run">
        <Pick label="What to run" value={way?.id ?? ''} options={options} onPick={(id) => ((pr.picked = id === '' || id === 'file' ? null : id), s.changed())} />
        <small className={p(way?.missing ? 'errt' : 'muted')} title={way?.note}>
          {way ? (way.missing ?? way.note) : 'On a copy of this project. Nothing real is paid or sent'}
        </small>
        <div className="code-two">
          <Btn kind="white" disabled={busy || Boolean(way?.missing)} title="Run (F5)" onClick={onRun}>
            <G d={PLAY} s={14} />
            <span>{pr.starting ? 'Starting…' : 'Run'}</span>
          </Btn>
          <Btn kind="subtle" disabled={busy || !can} title={can ? 'Debug (Shift F5)' : 'Debug works for Astac, JavaScript, TypeScript and Python files'} onClick={onDebug}>
            <G d={BUG} s={14} />
            <span>Debug</span>
          </Btn>
        </div>
      </div>
      {halt ? <Inside session={s} halt={halt} /> : null}
      {pr.all.length ? (
        <section>
          <h3>Programs</h3>
          <ul className="code-ways">
            {pr.all.map((r) => {
              const { words, state } = doing(r);
              return (
                <li key={r.info.terminalId}>
                  <i className={`code-dot ${state}`} />
                  <button type="button" className="code-name" title="Show what it prints" onClick={() => onOutput(r)}>
                    <b>{r.info.run!.label.replace(/^Run /, '')}</b>
                    <small>{r.info.terminalId === pr.debugging ? (halt ? 'Standing still' : 'Being debugged') : words}</small>
                  </button>
                  {r.exit === null ? (
                    <Btn kind="ghost icon" title="Stop" aria-label={`Stop ${r.info.run!.label}`} onClick={() => void pr.stop(r)}>
                      <G d={STOP} s={16} />
                    </Btn>
                  ) : (
                    <Btn kind="ghost icon" title="Clear" aria-label={`Clear ${r.info.run!.label}`} onClick={() => void pr.close(r)}>
                      <G i="x" s={15} />
                    </Btn>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <Stops session={s} />
    </div>
  );
}

/** Where it stands: what every name holds, and how it got there. */
function Inside({ session: s, halt }: { session: CodeSession; halt: Halt }): JSX.Element {
  const pr = s.programs;
  const [text, setText] = useState('');
  const vars = pr.vars();
  const real = pr.debugging !== null;
  return (
    <>
      <section>
        <h3>Variables</h3>
        {vars === null ? (
          <p className="code-hint">Reading…</p>
        ) : vars.length ? (
          GROUPS.map(([g, name]) => {
            const list = vars.filter((v) => v.group === g);
            if (!list.length) return null;
            return (
              <div key={g} className="code-vars">
                {vars.some((v) => v.group !== 'here') ? <h4>{name}</h4> : null}
                <ul>
                  {list.map((v) => (
                    <Var key={v.name} session={s} v={v} deep={0} />
                  ))}
                </ul>
              </div>
            );
          })
        ) : (
          <p className="code-hint">Nothing has a name yet</p>
        )}
      </section>
      {real ? (
        <section>
          <h3>Evaluate</h3>
          {pr.said.map((x, i) => (
            <div key={i} className="code-said">
              <code>{x.text}</code>
              <code className={p(x.bad && 'errt')}>{x.value}</code>
            </div>
          ))}
          <form
            className="code-ask"
            onSubmit={(e) => {
              e.preventDefault();
              if (!text.trim()) return;
              void pr.say(text.trim());
              setText('');
            }}
          >
            <input value={text} aria-label="Evaluate an expression here" placeholder="sum + 1" autoComplete="off" spellCheck={false} onChange={(e) => setText(e.target.value)} />
          </form>
        </section>
      ) : null}
      <section>
        <h3>Call Stack</h3>
        <ul className="code-stack">
          {halt.frames.map((f, i) => (
            <li key={f.id}>
              <button type="button" aria-current={i === pr.frame} disabled={!f.path} onClick={() => pr.pickFrame(i)}>
                <code>{f.name}</code>
                <small className={p('num')}>{f.path ? `${baseName(f.path)}:${f.line}` : ''}</small>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function Var({ session: s, v, deep }: { session: CodeSession; v: CodeVar; deep: number }): JSX.Element {
  const [open, setOpen] = useState(false);
  const inside = open && v.ref ? s.programs.vars(v.ref) : [];
  return (
    <li>
      <button type="button" className="code-var" disabled={!v.ref} aria-expanded={v.ref ? open : undefined} title={`${v.name} = ${v.value}`} style={{ paddingLeft: deep * 14 }} onClick={() => setOpen(!open)}>
        <span className="code-tw">{v.ref ? <G d={open ? DOWN : RIGHT} s={12} /> : null}</span>
        <code>{v.name}</code>
        <code>{v.value}</code>
      </button>
      {open && inside?.length ? (
        <ul>
          {inside.map((x) => (
            <Var key={x.name} session={s} v={x} deep={deep + 1} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function Stops({ session: s }: { session: CodeSession }): JSX.Element {
  const pr = s.programs;
  const { stops } = pr;
  return (
    <section>
      <h3>
        <span>Breakpoints</span>
        {stops.length ? (
          <button type="button" className={p('link')} onClick={() => pr.clearStops()}>
            Clear All
          </button>
        ) : null}
      </h3>
      {stops.length ? (
        <ul className="code-stops">
          {stops.map((x) => (
            <li key={`${x.path}:${x.line}`}>
              <i className="code-dot stop" />
              <button type="button" className="code-name" title={x.path} onClick={() => void s.openFile(x.path, { line: x.line, col: 1 })}>
                <FileMark path={x.path} />
                <span>{baseName(x.path)}</span>
                <small className={p('clip')}>{dirName(x.path)}</small>
                <small className={p('num')}>{x.line}</small>
              </button>
              <Btn kind="ghost icon" title="Remove" aria-label={`Don’t stop at line ${x.line} of ${baseName(x.path)}`} onClick={() => pr.toggle(x.path, x.line)}>
                <G i="x" s={14} />
              </Btn>
            </li>
          ))}
        </ul>
      ) : (
        <p className="code-hint">Press a line’s number to stop there, then press Debug. With none, Debug starts at the first line</p>
      )}
    </section>
  );
}

const WHY: Readonly<Record<Halt['why'], string>> = { start: 'Ready at the first line', line: 'Stopped at your breakpoint', step: 'Stopped', asked: 'Paused', error: 'It ran into a problem', ask: 'It needs your yes' };

/** Over the code while something is being debugged: where it stands, and what to do next. */
export function DebugBar({ session: s, onOutput }: { session: CodeSession; onOutput: () => void }): JSX.Element | null {
  const pr = s.programs;
  const { halt, spot } = pr;
  const why = halt?.why;
  /* A yes is given where what it does is written out. */
  useEffect(() => {
    if (why === 'ask') onOutput();
  }, [why]);
  if (!pr.busy) return null;
  const astac = s.bench.debugging;
  const key = (d: string, label: string, k: string, press: () => void, off = false): JSX.Element => (
    <Btn kind="ghost icon" title={k ? `${label} (${k})` : label} aria-label={label} disabled={off} onClick={press}>
      <G d={d} s={17} w={1.7} />
    </Btn>
  );
  const ended = why === 'ask' || (why === 'error' && astac);
  return (
    <div className={`code-bar ${why === 'error' ? 'no' : ''}`} role="toolbar" aria-label="Debug">
      <i className={`code-dot ${halt ? (why === 'error' ? 'no' : 'wait') : 'on'}`} />
      <span className="code-where" role="status">
        <b>{halt ? WHY[halt.why] : 'Running'}</b>
        <span>{halt?.text ? halt.text : spot ? `${baseName(spot.path)}, line ${spot.line}` : ''}</span>
      </span>
      <div className="code-keys">
        {halt ? key('M5 5v14M9 5l10 7-10 7z', 'Continue', 'F5', () => void pr.step('go'), ended) : key('M8 5v14M16 5v14', 'Pause', 'F6', () => void pr.step('pause'), astac)}
        {key('M4 13a8 8 0 0 1 15-3M19 5v5h-5M12 18h.01', 'Step Over', 'F10', () => void pr.step('over'), !halt || ended)}
        {key('M12 4v10M8 10l4 4 4-4M12 19h.01', 'Step Into', 'F11', () => void pr.step('into'), !halt || ended)}
        {key('M12 14V4M8 8l4-4 4 4M12 19h.01', 'Step Out', 'Shift F11', () => void pr.step('out'), !halt || ended)}
        {astac ? key('M20 11a8 8 0 0 0-15-3M5 3v5h5M12 18h.01', 'Step Back', 'Alt F10', () => void pr.step('back')) : null}
        {key('M4 12a8 8 0 1 0 3-6.2L4 9M4 4v5h5', 'Restart', '', () => (astac ? void s.bench.start(s.bench.run!.path, true, s.bench.run!.give).then(() => pr.pickFrame(0)) : pr.current && void pr.again(pr.all.find((r) => r.info.terminalId === pr.debugging) ?? pr.current)))}
        {key(STOP, 'Stop', 'Shift F5', () => void pr.endDebug())}
      </div>
    </div>
  );
}
