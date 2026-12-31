import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Run, Step, ToolCall } from '@harness/core';
import { useActions, type Actions } from '../../state/app.js';
import { openPage } from '../../lib/openUrl.js';
import { foldLine, liveSteps } from '../../lib/stepsFold.js';
import { calendarAt } from '../agenda.js';
import { filesAt } from '../filesAt.js';
import { G, p } from '../p.js';
import { tellFold } from './Fold.js';
import { ReadingHere } from './ReadingHere.js';
import { clockOf, took, whatRead, type ReadThing } from './whatRead.js';

/** What an agent does while it works: a live clock, each step as it happens, and the things it read. */

const LIVE = new Set<Run['status']>(['queued', 'running']);
export const isWorking = (run: Pick<Run, 'status'> | undefined): boolean => run !== undefined && LIVE.has(run.status);

const PATHS = { web: undefined, file: undefined, mail: undefined, event: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4' } as const;
const ICON = { web: 'globe', file: 'doc', mail: 'mail' } as const;

function open(t: ReadThing, actions: Actions): void {
  if (t.url) void openPage(t.url, 'lobstack').catch(() => actions.store.toast('error', 'That page didn’t open'));
  else if (t.kind === 'event') calendarAt.open();
  else if (t.path) filesAt.folder(t.path.replace(/[\\/][^\\/]*$/, '') || t.path);
}

export function Chip({ kind, text, tip, onClick, more = false }: { kind?: ReadThing['kind'] | 'receipt' | 'cpu'; text: string; tip?: string; onClick?: () => void; more?: boolean }): JSX.Element {
  return (
    <button type="button" className={p('th-c', more && 'more')} title={tip} data-tip={tip} onClick={onClick}>
      {kind ? kind === 'event' ? <G d={PATHS.event} s={13} /> : <G i={kind === 'receipt' || kind === 'cpu' ? kind : ICON[kind]} s={13} /> : null}
      <span>{text}</span>
    </button>
  );
}

function Chips({ calls }: { calls: ReadonlyArray<ToolCall | undefined> }): JSX.Element | null {
  const actions = useActions();
  const [all, setAll] = useState(false);
  const seen = new Set<string>();
  const things = calls.flatMap((c) => whatRead(c)).filter((t) => !seen.has(`${t.kind}${t.full}`) && seen.add(`${t.kind}${t.full}`));
  if (things.length === 0) return null;
  const shown = all ? things : things.slice(0, 4);
  return (
    <div className={p('th-cs')}>
      {shown.map((t, i) => (
        <Chip key={i} kind={t.kind} text={t.text} tip={t.full} {...(t.kind === 'mail' ? {} : { onClick: () => open(t, actions) })} />
      ))}
      {things.length > shown.length ? <Chip more text={`+${things.length - shown.length} more`} onClick={() => setAll(true)} /> : null}
    </div>
  );
}

const MARK = [0, 1, 2].map((i) => ({
  y: i * 5.4 - 0.6,
  d: `M${1 + i * 0.6} 8.6C${4 + i} 5.4 ${9 + i} 4.2 ${20 - i * 2.6} 1.4C${18 - i * 2.4} 5 ${13 - i} 6 ${8 - i * 0.4} 6.7C5 7.2 3 7.8 ${1 + i * 0.6} 8.6Z`,
}));

function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return undefined;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** The same thing done again and again is one line that says how often, and how often it didn't work. What is happening now keeps its own. */
export function together<T extends { title: string; state: string }>(list: readonly T[]): T[][] {
  const out: T[][] = [];
  for (const s of list) {
    const last = out.at(-1);
    if (last && last[0]!.title === s.title && last[0]!.state !== 'now' && s.state !== 'now') last.push(s);
    else out.push([s]);
  }
  return out;
}

const bad = (s: { state: string }, more: ReadonlyArray<{ state: string }>): number => [s, ...more].filter((x) => x.state === 'failed').length;

const NO_STEPS: readonly Step[] = [];
const NO_CALLS: readonly ToolCall[] = [];

export const Steps = memo(function Steps({ run, steps = NO_STEPS, calls = NO_CALLS, onStop, end, watch }: { run: Run; steps?: readonly Step[] | undefined; calls?: readonly ToolCall[] | undefined; onStop?: () => void; /** Under the last line, once it is done: its receipt, the model that answered. */ end?: React.ReactNode; /** While it browses: the way to see it. */ watch?: React.ReactNode }): JSX.Element | null {
  const live = isWorking(run);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const now = useNow(live);
  const byStep = new Map(calls.map((c) => [c.stepId, c] as const));
  const all = liveSteps(steps, calls);
  /* "Working…" is the header's to say. */
  const list = (live ? all : all.map((s) => (s.state === 'now' ? { ...s, state: 'done' as const } : s))).filter((s) => s.id !== 'working');
  const reasons = steps.filter((s) => s.kind === 'think' && s.reasoning?.trim());
  const began = Date.parse(run.startedAt);
  /* Waiting on a yes isn't work: the clock stops at its last step. */
  const spent = (run.endedAt ? Date.parse(run.endedAt) : live ? now : Date.parse(steps.at(-1)?.createdAt ?? run.startedAt)) - began;
  if (!live && list.length === 0 && reasons.length === 0 && spent < 5000 && !end) return null;
  if (run.status === 'awaiting_approval' && list.length === 0) return null;
  const can = list.length > 0 || reasons.length > 0 || Boolean(end);
  /* One line, working or done: what it is on now, or what it did. The rest is there for whoever wants it. */
  const shown = can && chosen === true;
  const lines = together(list);
  const last = live ? lines.length - 1 : -1;
  const says = live ? list.at(-1)?.title.replace(/…$/, '') : foldLine(steps, calls);
  const box = useRef<HTMLDivElement>(null);
  const roll = useRef<HTMLOListElement>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    if (shown && live && atEnd.current && roll.current) roll.current.scrollTop = roll.current.scrollHeight;
  }, [shown, live, list.length]);
  return (
    <div className={p('th', live && 'live', shown && 'open')} ref={box}>
      <div className={p('th-hr')}>
        <button type="button" className={p('th-h')} aria-expanded={shown} data-none={can ? undefined : ''} onClick={() => can && (tellFold(box.current), setChosen(!shown))}>
          <svg className={p('th-m')} viewBox="0 0 22 20" width="22" height="20" aria-hidden="true">
            {MARK.map((m) => (
              <path key={m.y} transform={`translate(0 ${m.y})`} d={m.d} />
            ))}
          </svg>
          <span className={p('th-w')}>{live ? (list.length > 0 ? 'Working' : 'Thinking') : `Worked for ${took(spent)}`}</span>
          {live ? <span className={p('th-s num')}>{clockOf(now - began)}</span> : null}
          {says ? <span className="lob-says">{says}</span> : null}
          <G i="chev_r" s={14} />
        </button>
        {live && onStop ? (
          <button type="button" className={p('link th-x')} onClick={onStop}>
            Stop
          </button>
        ) : null}
      </div>
      {live && list.length === 0 && run.botId ? <ReadingHere botId={run.botId} since={run.startedAt} /> : null}
      <div className={p('th-f')}>
        <ol
          className={p('th-l')}
          ref={roll}
          onScroll={(e) => {
            const el = e.currentTarget;
            atEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40;
          }}
          aria-live={live ? 'polite' : undefined}
        >
          {reasons.length > 0 ? <Reason steps={reasons} /> : null}
          {lines.map(([s, ...more], i) => (
            <li key={s!.id} className={bad(s!, more) === more.length + 1 ? p('no') : p(i === last && 'on')}>
              <div className={p('th-t')}>
                {i === last ? s!.title.replace(/…$/, '') : s!.title}
                {more.length ? <small className="lob-times">{more.length + 1} times</small> : null}
                {bad(s!, more) > 0 ? <small>{more.length === 0 ? 'Didn’t work' : bad(s!, more) === more.length + 1 ? 'None worked' : `${bad(s!, more)} didn’t work`}</small> : null}
              </div>
              <Chips calls={[s!, ...more].map((x) => byStep.get(x.id))} />
              {i === last && watch ? <div className={p('th-cs')}>{watch}</div> : null}
            </li>
          ))}
          {live ? null : (
            <li className={p('end')}>
              <div className={p('th-t')}>{run.status === 'cancelled' ? 'Stopped' : run.status === 'awaiting_approval' ? 'Waiting for your yes' : run.status === 'failed' ? 'It ran into a problem' : 'Finished thinking'}</div>
              {end ? <div className={p('th-cs')}>{end}</div> : null}
            </li>
          )}
        </ol>
      </div>
    </div>
  );
});

/** What it thought, when the model shows it: the first lines, and the rest on a press. */
function Reason({ steps }: { steps: readonly Step[] }): JSX.Element {
  const [all, setAll] = useState(false);
  const text = steps.map((s) => s.reasoning!.trim()).join('\n\n');
  const long = text.length > 180;
  return (
    <li>
      <div className={p('th-t')}>Thought it through</div>
      <p className={`${p('muted')} lob-why`}>{all || !long ? text : `${text.slice(0, 170).replace(/\s\S*$/, '')}…`}</p>
      {long ? (
        <div className={p('th-cs')}>
          <Chip more text={all ? 'Show less' : 'Show all of it'} onClick={() => setAll(!all)} />
        </div>
      ) : null}
    </li>
  );
}
