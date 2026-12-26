import { useEffect, useMemo, useRef, useState } from 'react';
import type { Bot, Routine } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { nextRun } from '../../lib/cron.js';
import { BotSigil } from '../../components/Sigil.js';
import { G, p } from '../p.js';
import { Btn, Side } from '../parts.js';
import { useMinute } from '../shell/Bar.js';

/**
 * Calendar: real days, and what your agents are set to do on them. Your own
 * events join when a calendar is connected to the app itself; until then
 * nothing here is made up.
 */

const DAY = 86_400_000;
const HOUR = 48;
export const dayStart = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const weekOf = (d: Date): Date[] => Array.from({ length: 7 }, (_, i) => addDays(d, i - d.getDay()));
/** Six rows at most: the month, with blanks before its first day. */
export const monthOf = (d: Date): Array<Date | null> => {
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return [...Array.from({ length: first.getDay() }, () => null), ...Array.from({ length: days }, (_, i) => new Date(d.getFullYear(), d.getMonth(), i + 1))];
};

export interface Planned {
  id: string;
  at: Date;
  routine: Routine;
}

/** When each automation runs between two moments. One that runs every few minutes counts once an hour. */
export function plannedIn(routines: readonly Routine[], from: Date, to: Date, max = 200): Planned[] {
  const out: Planned[] = [];
  for (const routine of routines) {
    if (!routine.enabled || !routine.scheduleCron) continue;
    let at = nextRun(routine.scheduleCron, new Date(from.getTime() - 60_000));
    let hour = '';
    for (let i = 0; at && at < to && i < 2000 && out.length < max; i += 1) {
      const key = `${at.toDateString()} ${at.getHours()}`;
      if (key !== hour) out.push({ id: `${routine.id}:${at.toISOString()}`, at, routine });
      hour = key;
      at = nextRun(routine.scheduleCron, at);
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Side by side when two would cover each other: which lane, of how many. */
export function lanes(events: readonly Planned[]): Map<string, { lane: number; of: number }> {
  const out = new Map<string, { lane: number; of: number }>();
  let group: Planned[] = [];
  const close = (): void => {
    group.forEach((e, i) => out.set(e.id, { lane: i, of: group.length }));
    group = [];
  };
  for (const e of events) {
    const last = group.at(-1);
    if (last && (e.at.toDateString() !== last.at.toDateString() || e.at.getTime() - last.at.getTime() >= 32 * 60_000)) close();
    group.push(e);
  }
  close();
  return out;
}

const time = (d: Date): string => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
type Look = 'day' | 'week' | 'month';

export function CalendarApp(_: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const now = useMinute();
  const [look, setLook] = useState<Look>('week');
  const [at, setAt] = useState(() => dayStart(new Date()));
  const [mini, setMini] = useState(() => dayStart(new Date()));
  const [show, setShow] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);
  const days = look === 'day' ? [at] : weekOf(at);
  const month = monthOf(at);
  const from = look === 'month' ? new Date(at.getFullYear(), at.getMonth(), 1) : days[0]!;
  const to = look === 'month' ? new Date(at.getFullYear(), at.getMonth() + 1, 1) : addDays(days.at(-1)!, 1);
  const planned = useMemo(() => (show ? plannedIn(state.routines, from, to) : []), [show, state.routines, from.getTime(), to.getTime()]);
  const lane = useMemo(() => lanes(planned), [planned]);
  const botOf = (r: Routine): Bot | undefined => state.bots.find((b) => b.id === r.botId);
  const today = (d: Date): boolean => d.toDateString() === now.toDateString();

  useEffect(() => {
    // The working day, not midnight.
    if (scroller.current) scroller.current.scrollTop = HOUR * 7.5;
  }, [look]);

  const step = (by: 1 | -1): void => {
    const to = look === 'month' ? new Date(at.getFullYear(), at.getMonth() + by, 1) : addDays(at, by * (look === 'day' ? 1 : 7));
    setAt(to);
    setMini(to);
  };
  const last = days.at(-1)!;
  const title =
    look === 'month'
      ? at.toLocaleDateString(undefined, { month: 'long' })
      : look === 'day'
        ? at.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
        : `${days[0]!.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })} to ${last.getMonth() === days[0]!.getMonth() ? last.getDate() : last.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`;
  const block = (e: Planned): JSX.Element => (
    <button key={e.id} type="button" className="os-event" style={look === 'month' ? undefined : { top: (e.at.getHours() + e.at.getMinutes() / 60) * HOUR + 1, left: `calc(${days.findIndex((d) => d.toDateString() === e.at.toDateString()) + (lane.get(e.id)?.lane ?? 0) / (lane.get(e.id)?.of ?? 1)} * 100% / ${days.length} + 3px)`, width: `calc(100% / ${days.length * (lane.get(e.id)?.of ?? 1)} - 6px)` }} title={`${botOf(e.routine)?.name ?? 'An agent'}: ${e.routine.name}, ${time(e.at)}`} onClick={() => actions.setView({ kind: 'routines' })}>
      <BotSigil id={e.routine.botId} name={botOf(e.routine)?.name} size={16} />
      <span className={p('clip')}>{e.routine.name}</span>
      {look !== 'month' && (lane.get(e.id)?.of ?? 1) > 1 ? null : <small className={p('num')}>{time(e.at)}</small>}
    </button>
  );
  const cols = { gridTemplateColumns: `repeat(${days.length},minmax(0,1fr))` };

  return (
    <>
      <Side label="Calendar" className="cx-side">
        <div className={p('cx-mt')}>
          <span>{mini.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
          <button type="button" className={p('cx-ib sm')} aria-label="Month before" onClick={() => setMini(new Date(mini.getFullYear(), mini.getMonth() - 1, 1))}>
            <G i="chev_l" s={14} />
          </button>
          <button type="button" className={p('cx-ib sm')} aria-label="Month after" onClick={() => setMini(new Date(mini.getFullYear(), mini.getMonth() + 1, 1))}>
            <G i="chev_r" s={14} />
          </button>
        </div>
        <div className={p('cx-mini')}>
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
            <span key={i} className={p('cx-mh')}>
              {d}
            </span>
          ))}
          {monthOf(mini).map((d, i) => {
            if (!d) return <span key={i} />;
            const on = look !== 'month' && days.some((x) => x.toDateString() === d.toDateString());
            return (
              <button
                key={i}
                type="button"
                className={p('cx-md', today(d) && 'today', on && 'on', on && d.toDateString() === days[0]!.toDateString() && 's', on && d.toDateString() === last.toDateString() && 'e')}
                aria-label={d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
                onClick={() => setAt(d)}
              >
                <span>{d.getDate()}</span>
              </button>
            );
          })}
        </div>
        <div className={p('cx-cap')}>Calendars</div>
        <button type="button" className={p('cx-li')} role="checkbox" aria-checked={show} onClick={() => setShow(!show)}>
          <i className={p('cx-ck', show && 'on')} style={{ '--c': '#8E8E93' } as React.CSSProperties}>
            {show ? <G i="check" s={10} w={3} /> : null}
          </i>
          <span>Agents’ Automations</span>
        </button>
        <button type="button" className={p('cx-li')} onClick={() => actions.store.openApps({ filter: 'all', sheet: { kind: 'add', connectorKind: 'google-calendar' } })}>
          <G i="plus" s={14} />
          <span>Connect a Calendar for Agents</span>
        </button>
        <p className={p('muted sm')} style={{ padding: '10px 8px' }}>
          Your own events aren’t shown here yet. That part is still being built
        </p>
      </Side>
      <div className={p('wfull cx')} style={{ position: 'relative' }}>
        <div className={p('cx-head')}>
          <h2>
            {title} <span>{at.getFullYear()}</span>
          </h2>
          <span className={p('cx-nav')}>
            <button type="button" className={p('cx-ib')} aria-label="Before" onClick={() => step(-1)}>
              <G i="chev_l" s={18} />
            </button>
            <button
              type="button"
              className={p('cx-td')}
              onClick={() => {
                setAt(dayStart(new Date()));
                setMini(dayStart(new Date()));
              }}
            >
              Today
            </button>
            <button type="button" className={p('cx-ib')} aria-label="After" onClick={() => step(1)}>
              <G i="chev_r" s={18} />
            </button>
          </span>
          <span className={p('cx-seg')}>
            {(
              [
                ['day', 'D', 'ay'],
                ['week', 'W', 'eek'],
                ['month', 'M', 'onth'],
              ] as const
            ).map(([id, a, b]) => (
              <button key={id} type="button" className={p(look === id && 'on')} aria-pressed={look === id} onClick={() => setLook(id)}>
                {a}
                <span>{b}</span>
              </button>
            ))}
          </span>
          <Btn kind="white" className="cx-new" onClick={() => actions.setView({ kind: 'routines' })}>
            <G i="plus" s={16} />
            <span>New Automation</span>
          </Btn>
        </div>
        {look === 'month' ? (
          <div className="os-month">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <small key={d}>{d}</small>
            ))}
            {month.map((d, i) => (
              <div key={i} className={d && today(d) ? 'is-today' : undefined} onDoubleClick={() => d && (setAt(d), setLook('day'))}>
                {d ? <span className={p('num')}>{d.getDate()}</span> : null}
                {d ? planned.filter((e) => e.at.toDateString() === d.toDateString()).slice(0, 3).map(block) : null}
              </div>
            ))}
          </div>
        ) : (
          <div className={p('cal-body cx-body')} ref={scroller}>
            <div className={p('cx-top')}>
              <div className={p('cx-hdr')} style={cols}>
                {days.map((d) => (
                  <button
                    key={d.toISOString()}
                    type="button"
                    className={p('cx-dh', (d.getDay() === 0 || d.getDay() === 6) && 'we', today(d) && 'today')}
                    onClick={() => {
                      setAt(d);
                      setLook('day');
                    }}
                  >
                    <small>{d.toLocaleDateString(undefined, { weekday: 'short' })}</small>
                    <span className={p('num')}>{d.getDate()}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className={p('cx-in')} style={{ height: 24 * HOUR + 12 }}>
              {days.map((d, i) => (
                <div key={i} className={p('cx-vl', (d.getDay() === 0 || d.getDay() === 6) && 'we', today(d) && 'td')} style={{ left: `calc(${i} * 100% / ${days.length})`, width: `calc(100% / ${days.length})` }} />
              ))}
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className={p('cx-hl')} style={{ top: h * HOUR }}>
                  {h > 1 ? <small className={p('num')}>{new Date(2026, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' })}</small> : null}
                </div>
              ))}
              {planned.map(block)}
              {days.some(today) ? <div className="os-now" style={{ top: ((now.getTime() - dayStart(now).getTime()) / DAY) * 24 * HOUR, left: `calc(${days.findIndex(today)} * 100% / ${days.length})`, width: `calc(100% / ${days.length})` }} /> : null}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
