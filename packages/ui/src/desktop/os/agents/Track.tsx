import { useState } from 'react';
import type { Bot } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { G, p } from '../../p.js';
import { compare, HOW, spans, summary, type Mark, type MarkKind, type Piece } from './trackMarks.js';

const CALENDAR = 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4';
const KINDS: ReadonlyArray<readonly [MarkKind, string, JSX.Element]> = [
  ['pay', 'Payments', <G key="p" i="coin" s={18} />],
  ['mail', 'Emails', <G key="m" i="mail" s={18} />],
  ['ev', 'Bookings and invites', <G key="e" d={CALENDAR} s={18} />],
  ['push', 'Code', <G key="c" i="code" s={18} />],
  ['work', 'Other work', <G key="w" i="doc" s={18} />],
];
const day = (iso: string): string => (new Date(iso).toDateString() === new Date().toDateString() ? 'Today' : new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
const said = (list: Piece[], Tag: 'del' | 'ins'): JSX.Element[] => list.map((x, i) => (x.changed ? <Tag key={i}>{x.words} </Tag> : <span key={i}>{x.words} </span>));

const SHOWN = 5;
const HOWS = ['same', 'edit', 'no'] as const;

/**
 * What you did with what it asked: when, how it went, and each one to open.
 * A bar is as wide a stretch of time as there is to show. Pressing a count, a
 * kind or a bar leaves only those in the list under it.
 */
export function Track({ bot, marks }: { bot: Bot; marks: readonly Mark[] | null }): JSX.Element {
  const actions = useActions();
  const [how, setHow] = useState<Mark['how'] | null>(null);
  const [kind, setKind] = useState<MarkKind | null>(null);
  const [week, setWeek] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const list = marks ?? [];
  if (list.length === 0)
    return (
      <section className={p('trk')}>
        <h3 className={p('gl-h')}>Track Record</h3>
        <div className={p('gl')}>
          <div className={p('gl-r muted')}>{marks === null ? 'Reading…' : `Nothing yet. Each time you answer ${bot.name}, it shows up here`}</div>
        </div>
      </section>
    );
  const s = summary(list);
  const cols = spans(list);
  const most = Math.max(1, ...cols.map((c) => c.marks.length));
  const lit = (m: Mark): boolean => (how === null || m.how === how) && (kind === null || m.kind === kind);
  const kinds = KINDS.map(([k, name, icon]) => ({ k, name, icon, n: list.filter((m) => m.kind === k).length })).filter((x) => x.n > 0);
  const fits = (m: Mark): boolean => (how === null || m.how === how) && (kind === null || m.kind === kind) && (week === null || cols[week]!.marks.includes(m));
  /* The same thing said yes to again and again is one line. */
  const found: Array<Mark & { times: number }> = [];
  for (const m of list.filter(fits).reverse()) {
    const last = found.at(-1);
    if (last && m.was === undefined && last.was === undefined && last.words === m.words && last.how === m.how && day(last.at) === day(m.at)) last.times += 1;
    else found.push({ ...m, times: 1 });
  }
  const only = how !== null || kind !== null || week !== null;
  const from = (f: () => void): void => {
    f();
    setAll(false);
    setOpen(null);
  };
  const iconOf = (k: MarkKind): JSX.Element => KINDS.find(([x]) => x === k)![2];
  return (
    <section className={p('trk')}>
      <h3 className={p('gl-h')}>
        Track Record
        <small className={p('muted')}>Last 90 days</small>
      </h3>
      <div className={p('gl')}>
        <div className="trk2-top">
          <b>{s.title}</b>
          <small className={p('muted')}>{s.rest}</small>
          <div className="trk2-hows" role="group" aria-label="How it went">
            {HOWS.map((h) => {
              const n = list.filter((m) => m.how === h).length;
              return (
                <button key={h} type="button" disabled={n === 0} aria-pressed={how === h} onClick={() => from(() => setHow(how === h ? null : h))}>
                  <b className={p('num')}>{n}</b>
                  <span>
                    <i data-how={h} />
                    {HOW[h]}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="trk2-bars" role="group" aria-label="When" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
            {cols.map((c, i) => (
              <button
                key={c.from}
                type="button"
                disabled={c.marks.length === 0}
                aria-pressed={week === i}
                aria-label={`${c.label}, ${c.marks.length} ${c.marks.length === 1 ? 'answer' : 'answers'}`}
                title={c.marks.length ? `${c.label}: ${c.marks.length}` : undefined}
                data-off={(week !== null && week !== i) || undefined}
                onClick={() => from(() => setWeek(week === i ? null : i))}
              >
                <span className="trk2-bar">
                  {c.marks.length ? <small className={p('num')}>{c.marks.length}</small> : null}
                  {c.marks.length ? (
                    <span style={{ height: `${Math.max(6, (c.marks.length / most) * 100)}%` }}>
                      {[...HOWS].reverse().map((h) => {
                        const n = c.marks.filter((m) => m.how === h).length;
                        const on = c.marks.filter((m) => m.how === h && lit(m)).length;
                        return n ? <i key={h} data-how={h} style={{ flexGrow: n, opacity: 0.25 + 0.75 * (on / n) }} /> : null;
                      })}
                    </span>
                  ) : null}
                </span>
                <small className={p('muted')}>{c.tick ?? ''}</small>
              </button>
            ))}
          </div>
        </div>
        {kinds.length > 1 || only ? (
          <div className="trk2-kinds" role="group" aria-label="What it was">
            <button type="button" aria-pressed={!only} onClick={() => from(() => (setHow(null), setKind(null), setWeek(null)))}>
              All
            </button>
            {kinds.map((x) => (
              <button key={x.k} type="button" aria-pressed={kind === x.k} onClick={() => from(() => setKind(kind === x.k ? null : x.k))}>
                {x.name}
                <span className={p('num')}>{x.n}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="trk2-list" data-line={kinds.length > 1 || only ? undefined : ''}>
          {found.slice(0, all ? 200 : SHOWN).map((m) => {
            const d = open === m.id && m.was !== undefined ? compare(m.was, m.now ?? '') : null;
            const go = m.was !== undefined ? () => setOpen(d ? null : m.id) : m.runId ? () => actions.setView({ kind: 'run', runId: m.runId! }) : undefined;
            return (
              <div key={m.id}>
                <button type="button" className="trk2-row" disabled={!go} onClick={go} aria-expanded={m.was !== undefined ? d !== null : undefined} title={m.words}>
                  <span className={p('muted')}>{iconOf(m.kind)}</span>
                  <span className={p('two grow')}>
                    <span className={p('clip')}>{m.words}</span>
                    <small className={p('muted')}>
                      <i data-how={m.how} />
                      {HOW[m.how]} · {day(m.at)}
                      {m.times > 1 ? ` · ${m.times} times` : ''}
                    </small>
                  </span>
                  {go ? <G d={m.was !== undefined ? (d ? 'M8 14l4-4 4 4' : 'M8 10l4 4 4-4') : 'M10 7l5 5-5 5'} s={14} /> : null}
                </button>
                {d ? (
                  <div className={p('trk-df')}>
                    <p>
                      <small>{bot.name} wrote</small>
                      {said(d.was, 'del')}
                    </p>
                    <p>
                      <small>You kept</small>
                      {said(d.now, 'ins')}
                    </p>
                  </div>
                ) : null}
              </div>
            );
          })}
          {found.length === 0 ? <div className={p('gl-r muted')}>None like that</div> : null}
          {found.length > SHOWN && !all ? (
            <button type="button" className={p('link')} onClick={() => setAll(true)}>
              See All {found.length}
            </button>
          ) : null}
        </div>
      </div>
      {list.some((m) => m.kind === 'mail') ? <small className={p('muted gl-n')}>Sending as you always asks, however good the record is</small> : null}
    </section>
  );
}
