import { useState } from 'react';
import type { Bot } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { G, p } from '../../p.js';
import { Link } from '../../parts.js';
import { compare, HOW, kept, summary, type Mark, type MarkKind, type Piece } from './trackMarks.js';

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

/** One mark for each thing you decided. Full height: as it was. Half: you changed it first. A dot: you said no. */
export function Track({ bot, marks }: { bot: Bot; marks: readonly Mark[] | null }): JSX.Element {
  const actions = useActions();
  const [kind, setKind] = useState<MarkKind | null>(null);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const s = summary(marks ?? []);
  const pick = (k: MarkKind | null): void => {
    setKind(k);
    setAll(false);
    setOpen(null);
  };
  const count = (how: Mark['how']): number => (marks ?? []).filter((m) => m.how === how).length;
  return (
    <section className={p('trk')}>
      <h3 className={p('gl-h')}>
        Track Record
        <small className={p('muted')}>{marks && marks.length > 0 ? 'Last 90 days' : ''}</small>
      </h3>
      <div className={p('gl')}>
        {marks && marks.length > 0 ? (
          <>
            <div className={p('trk-t')}>
              <b>{s.title}</b>
              <small className={p('muted')}>{s.rest}</small>
              <div className={p('trk-m')} role="img" aria-label={`${count('same')} as they were, ${count('edit')} changed, ${count('no')} refused`}>
                {marks.slice(-90).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    tabIndex={-1}
                    className={p(m.how, kind === m.kind ? 'hi' : kind && 'lo')}
                    title={`${day(m.at)}: ${m.words}. ${HOW[m.how]}`}
                    onClick={() => {
                      pick(m.kind);
                      setAll(marks.filter((x) => x.kind === m.kind).reverse().indexOf(m) > 5);
                      setOpen(m.was !== undefined ? m.id : null);
                    }}
                  >
                    <i />
                  </button>
                ))}
              </div>
              <div className={p('trk-k')}>
                {(['same', 'edit', 'no'] as const).map((h) => (
                  <span key={h}>
                    <span className={p('trk-i', h)}>
                      <i />
                    </span>
                    {HOW[h]}
                  </span>
                ))}
              </div>
            </div>
            {KINDS.map(([k, name, icon]) => {
              const mine = marks.filter((m) => m.kind === k);
              if (mine.length === 0) return null;
              const on = kind === k;
              const list = [...mine].reverse();
              return (
                <div key={k} style={{ display: 'contents' }}>
                  <button type="button" className={p('gl-r trk-r')} aria-expanded={on} onClick={() => pick(on ? null : k)}>
                    {icon}
                    <span className={p('grow')}>{name}</span>
                    <span className={p('muted num')}>{kept(mine)}</span>
                    <G d={on ? 'M8 14l4-4 4 4' : 'M8 10l4 4 4-4'} s={14} />
                  </button>
                  {on ? (
                    <div className={p('trk-l')}>
                      {list.slice(0, all ? 99 : 6).map((m) => {
                        const d = open === m.id && m.was !== undefined ? compare(m.was, m.now ?? '') : null;
                        return (
                          <div key={m.id} style={{ display: 'contents' }}>
                            <div className={p('trk-e')}>
                              <span className={p('trk-i', m.how)}>
                                <i />
                              </span>
                              {m.runId ? (
                                <button type="button" className={p('grow clip')} style={{ textAlign: 'left' }} onClick={() => actions.setView({ kind: 'run', runId: m.runId! })}>
                                  {m.words}
                                </button>
                              ) : (
                                <span className={p('grow clip')}>{m.words}</span>
                              )}
                              {m.was !== undefined ? (
                                <Link aria-expanded={d !== null} onClick={() => setOpen(d ? null : m.id)}>
                                  {d ? 'Hide' : 'See What You Changed'}
                                </Link>
                              ) : (
                                <small className={p('muted')}>{HOW[m.how]}</small>
                              )}
                              <small className={p('muted num trk-d')}>{day(m.at)}</small>
                            </div>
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
                      {mine.length > 6 && !all ? (
                        <button type="button" className={p('link trk-a')} onClick={() => setAll(true)}>
                          See All {mine.length}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </>
        ) : (
          <div className={p('gl-r muted')}>{marks === null ? 'Reading…' : `Nothing yet. Each time you answer ${bot.name}, it shows up here`}</div>
        )}
      </div>
      {(marks ?? []).some((m) => m.kind === 'mail') ? <small className={p('muted gl-n')}>Sending as you always asks, however good the record is</small> : null}
    </section>
  );
}
