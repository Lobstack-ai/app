import { useEffect, useMemo, useState } from 'react';
import type { MachineLoad, MailRow } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { formatRelative } from '../../lib/format.js';
import { startsAt, useAgenda } from '../agenda.js';
import { useOverview } from '../agentsNow.js';
import { agentFor, handTo } from '../ask.js';
import { badgeFile, levelOf, QUESTS, useShelf } from '../custom/shelf.js';
import { goApp } from '../goApp.js';
import { useMachine } from '../machine.js';
import { firstDay } from '../os/calendarTime.js';
import { both, cost } from '../os/settings/Spending.js';
import { G, p } from '../p.js';
import { clockOf, holdTimer, leftOf, startTimer, stopTimer, useTimers } from '../timers.js';
import { useMinute } from './Bar.js';
import { None, TICK, Top } from './Widgets.js';

const CLOCK = 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2';
const LETTER = 'M4 6h16v12H4zM4 7l8 6 8-6';

/** The widgets from the Store. Each shows what is really here, and says so when there is nothing. */

export function Month(): JSX.Element {
  const now = useMinute();
  const events = useAgenda(42);
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const busy = new Set(events.map((e) => startsAt(e)).filter((d) => d.getMonth() === now.getMonth()).map((d) => d.getDate()));
  const start = useMemo(firstDay, []);
  const names = Array.from({ length: 7 }, (_, i) => new Date(2026, 1, 1 + start + i).toLocaleDateString(undefined, { weekday: 'narrow' }));
  return (
    <>
      <Top>{now.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</Top>
      <div className="os-w-month">
        {names.map((n, i) => (
          <small key={i}>{n}</small>
        ))}
        {Array.from({ length: (first.getDay() - start + 7) % 7 }, (_, i) => (
          <span key={`b${i}`} />
        ))}
        {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
          <span key={d} data-now={d === now.getDate() || undefined} data-busy={busy.has(d) || undefined}>
            {d}
          </span>
        ))}
      </div>
    </>
  );
}

export function Ask(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const bots = state.bots.filter((b) => !b.archived);
  const bot = agentFor(words, bots);
  const send = async (): Promise<void> => {
    if (!bot || !words.trim() || busy) return;
    setBusy(true);
    const ok = await handTo(actions, bot.id, words.trim());
    setBusy(false);
    if (!ok) return;
    setWords('');
    goApp('lobstack');
  };
  return (
    <form
      className="os-w-ask"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <input value={words} aria-label="Ask an agent" placeholder={bots.length ? 'What do you need done?' : 'Make an agent first'} disabled={!bots.length || busy} autoComplete="off" onChange={(e) => setWords(e.target.value)} />
      <div>
        {bot ? <BotSigil id={bot.id} name={bot.name} avatar={bot.avatar} size={22} /> : null}
        <small className={p('muted clip')}>{bot ? `${bot.name} will take it` : ''}</small>
        <button type="submit" aria-label="Send" disabled={!words.trim() || busy}>
          <G d="M12 19V5M6 11l6-6 6 6" s={16} w={2.2} />
        </button>
      </div>
    </form>
  );
}

export function Spend(): JSX.Element {
  const actions = useActions();
  const { spend } = useAppState();
  const minute = useMinute();
  const [sent, setSent] = useState<{ monthUsd: number; days: Array<{ day: string; usd: number }> } | null>(null);
  useEffect(() => {
    let live = true;
    void actions.refreshSpend();
    void actions.ask('money.spending', {}).then((s) => live && s && setSent(s));
    return () => {
      live = false;
    };
  }, [actions, minute]);
  const days = both(spend?.days ?? [], sent?.days ?? []).slice(-14);
  const top = Math.max(0.01, ...days.map((d) => d.models + d.sent));
  return (
    <>
      <Top>Spent in {new Date().toLocaleDateString(undefined, { month: 'long' })}</Top>
      <b className={p('dw-m num')}>{cost((spend?.totalUsd ?? 0) + (sent?.monthUsd ?? 0))}</b>
      <div className="os-w-bars" aria-hidden="true">
        {days.map((d) => (
          <i key={d.day} style={{ height: `${Math.max(4, ((d.models + d.sent) / top) * 100)}%` }} />
        ))}
      </div>
      <small className={p('muted num')}>
        {cost(days.at(-1)?.models ?? 0)} on models today, {cost(days.at(-1)?.sent ?? 0)} sent
      </small>
    </>
  );
}

const soon = (at: string, now: Date): string => {
  const d = new Date(at);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
};
export function Next(): JSX.Element {
  const state = useAppState();
  const now = useMinute();
  const next = state.routines.filter((r) => r.enabled && r.nextRunAt && Date.parse(r.nextRunAt) > now.getTime() - 60_000).sort((a, b) => a.nextRunAt!.localeCompare(b.nextRunAt!)).slice(0, 3);
  return (
    <>
      <Top>Up Next</Top>
      {next.length === 0 ? <None i={CLOCK}>No agent has a schedule yet</None> : null}
      {next.map((r) => (
        <div key={r.id} className={p('dw-r')}>
          <BotSigil id={r.botId} name={state.bots.find((b) => b.id === r.botId)?.name ?? ''} size={24} />
          <span className={p('clip grow')}>{r.name}</span>
          <small className={p('muted num')}>{soon(r.nextRunAt!, now)}</small>
        </div>
      ))}
    </>
  );
}

export function Done(): JSX.Element {
  const now = useOverview();
  const done = now?.recent.filter((r) => r.run.status === 'done' && new Date(r.run.endedAt ?? r.run.startedAt).toDateString() === new Date().toDateString()) ?? [];
  return (
    <>
      <Top end={done.length ? <span className={p('muted num')}>{done.length}</span> : null}>Done Today</Top>
      {done.length === 0 ? <None i={TICK}>{now ? 'Nothing finished yet today' : 'Reading…'}</None> : null}
      {done.slice(0, 3).map((r) => (
        <div key={r.run.id} className={p('dw-r')}>
          <G d={TICK} s={16} />
          <span className={p('clip grow')}>{r.threadTitle.trim() || r.run.prompt.trim()}</span>
          <small className={p('muted')}>{formatRelative(r.run.endedAt ?? r.run.startedAt)}</small>
        </div>
      ))}
    </>
  );
}

export function Mail(): JSX.Element {
  const actions = useActions();
  const [now, setNow] = useState<{ rows: MailRow[]; on: boolean } | null>(null);
  const minute = useMinute();
  useEffect(() => {
    let live = true;
    const read = async (): Promise<void> => {
      const { accounts } = await actions.transport.request('mail.accounts', {});
      const pages = await Promise.all(accounts.map((a) => actions.transport.request('mail.list', { accountId: a.id, box: 'inbox', unread: true }).catch(() => null)));
      const rows = pages.flatMap((x) => x?.rows ?? []).sort((a, b) => b.at.localeCompare(a.at));
      if (live) setNow({ rows, on: accounts.length > 0 });
    };
    const again = (): void => void read().catch(() => live && setNow({ rows: [], on: false }));
    again();
    const off = actions.listen('mail.changed', again);
    return () => {
      live = false;
      off();
    };
    // Every five minutes is often enough for what hasn't said it changed.
  }, [actions, Math.floor(minute.getTime() / 300_000)]);
  return (
    <>
      <Top end={now?.rows.length ? <span className={p('muted num')}>{now.rows.length} new</span> : null}>Mail</Top>
      {!now?.rows.length ? <None i={LETTER}>{!now ? 'Reading…' : now.on ? 'Everything is read' : 'Add an account in Mail first'}</None> : null}
      {now?.rows.slice(0, 3).map((m) => (
        <div key={m.id} className={p('dw-r')}>
          <span className="os-w-mail">
            <b className={p('clip')}>{m.from.name || m.from.address}</b>
            <span className={p('clip muted')}>{m.subject || 'No subject'}</span>
          </span>
          <small className={p('muted')}>{formatRelative(m.at)}</small>
        </div>
      ))}
    </>
  );
}

const Meter = ({ name, value, share }: { name: string; value: string; share: number }): JSX.Element => (
  <div className="os-w-meter">
    <span>{name}</span>
    <small className={p('muted num')}>{value}</small>
    <span className={p('pbar')}>
      <i style={{ width: `${Math.round(Math.max(0, Math.min(1, share)) * 100)}%` }} />
    </span>
  </div>
);
const gb = (n: number): string => `${Math.round(n / 1e9).toLocaleString()} GB`;
export function Computer(): JSX.Element {
  const actions = useActions();
  const machine = useMachine();
  const [load, setLoad] = useState<MachineLoad | null>(null);
  const [away, setAway] = useState(false);
  useEffect(() => {
    let live = true;
    const read = (): void => {
      if (document.hidden) return;
      actions.transport.request('machine.load', {}).then(
        (l) => live && (setLoad(l), setAway(false)),
        () => live && setAway(true),
      );
    };
    read();
    const t = setInterval(read, 10_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [actions]);
  return (
    <>
      <Top end={machine?.wifi?.ssid ? <small className={p('muted clip')}>{machine.wifi.ssid}</small> : null}>{useAppState().inCloud ? 'Cloud Computer' : 'This Computer'}</Top>
      {load ? (
        <>
          <Meter name="Processor" value={`${Math.round(load.cpu.percent)}%`} share={load.cpu.percent / 100} />
          <Meter name="Memory" value={`${gb(load.memory.used)} of ${gb(load.memory.total)}`} share={load.memory.used / load.memory.total} />
          {load.disk ? <Meter name="Storage" value={`${gb(load.disk.free)} free`} share={1 - load.disk.free / load.disk.total} /> : null}
        </>
      ) : (
        <p className={p('muted')}>{away ? 'It isn’t saying how it’s doing' : 'Reading…'}</p>
      )}
    </>
  );
}

export function Focus(): JSX.Element {
  const [t] = useTimers();
  const [, tick] = useState(0);
  const going = t !== undefined && t.held === null;
  useEffect(() => {
    if (!going) return undefined;
    const i = setInterval(() => tick((n) => n + 1), 1_000);
    return () => clearInterval(i);
  }, [going]);
  return t ? (
    <>
      <Top>{t.name}</Top>
      <b className={p('dw-t num')}>{clockOf(leftOf(t))}</b>
      <div className="os-w-keys">
        <button type="button" onClick={() => holdTimer(t.id)}>
          {going ? 'Pause' : 'Go On'}
        </button>
        <button type="button" onClick={() => stopTimer(t.id)}>
          Stop
        </button>
      </div>
    </>
  ) : (
    <>
      <Top>Timer</Top>
      <p className={p('muted')}>How long for?</p>
      <div className="os-w-keys">
        {[5, 15, 25, 50].map((m) => (
          <button key={m} type="button" className={p('num')} onClick={() => startTimer(m * 60, m >= 25 ? 'Focus' : 'Timer')}>
            {m} min
          </button>
        ))}
      </div>
    </>
  );
}

export function Shelf(): JSX.Element {
  const earned = useShelf();
  const next = QUESTS.find((q) => !earned.includes(q.id));
  return (
    <>
      <Top end={<small className={p('muted num')}>{earned.length} of {QUESTS.length}</small>}>{levelOf(earned.length).name}</Top>
      <div className="os-w-shelf">
        {QUESTS.map((q) => (
          <img key={q.id} src={badgeFile(q.id)} alt="" data-on={earned.includes(q.id) || undefined} draggable={false} />
        ))}
      </div>
      <small className={p('muted clip')}>{next ? `Next: ${next.task}` : 'You have all nine'}</small>
    </>
  );
}
