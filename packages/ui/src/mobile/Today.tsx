import { asCards } from '../lib/programAsk.js';
import { useState } from 'react';
import type { DevicesList, HomeOverview } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { groupWorking } from '../lib/homeNumbers.js';
import { useOpenJobThreads } from '../lib/delegatedWaiting.js';
import { formatClock } from '../lib/format.js';
import { useDevices, useOverview } from '../phone/hooks.js';
import { decidedToday, shortAgo, waitingOrder } from '../phone/words.js';
import { computersOf, onlineLine, plainUsd, usd, usdOf, useWallets, whenShort } from './data.js';
import { useExtras, useNav } from './nav.js';
import { Btn, Dot, Li, More, Screen, Sec, Unreachable, WaitCard } from './parts.js';
import { deviceIcon, deviceSays } from './Computers.js';
import { Av, Ic, m } from './m.js';

/** Today: what needs a yes, what your agents can spend, what is going on, and what got done. */
export function Today(): JSX.Element {
  return <TodayView data={useOverview()} devices={useDevices()} />;
}

/** How many finished jobs Since You Last Looked shows. */
const SINCE = 5;

export function TodayView({ data, devices }: { data: HomeOverview | null; devices: DevicesList | null }): JSX.Element {
  const state = useAppState();
  const nav = useNav();
  const { phone } = useExtras();
  const wallets = useWallets();
  const computers = computersOf(devices, phone);
  const waiting = waitingOrder(state.pendingApprovals);
  const answered = state.recentDecisions.filter((a) => a.decidedBy === 'person' && (a.state === 'granted' || a.state === 'denied'));
  const today = answered.filter((a) => decidedToday(a)).slice(0, 4);
  const up = state.status === 'open';
  const nameOf = (id: string): string | undefined => botById(state, id)?.name;
  const open = useOpenJobThreads();
  const done = (data?.recent ?? []).filter((r) => r.run.status !== 'running' && r.run.status !== 'queued' && !open.has(r.run.threadId)).slice(0, SINCE);
  const oldest = done.at(-1)?.run.endedAt ?? null;
  const known = (wallets ?? []).map(usdOf);
  const money = known.reduce<number>((n, v) => n + (v ?? 0), 0);
  const left = (wallets ?? []).reduce((n, w) => n + Math.max(0, (w.wallet?.rules.dailyUsd ?? 0) - w.spent.todayUsd), 0);

  return (
    <Screen id="today">
      <div className={m('comp')}>
        <Dot color={up && (!computers.known || computers.online > 0) ? 'var(--ok)' : 'var(--t3)'} />
        <span className={m('muted')} style={{ fontSize: 13 }}>
          {onlineLine(computers, up)}
        </span>
      </div>
      <h1 className={m('h1')}>Today</h1>
      <Unreachable line="This is what was here before" />

      <Sec title="Approvals" end={waiting.length > 0 ? <span className={m('num')}>{waiting.length}</span> : undefined} />
      {asCards(waiting).map((c) => (
        <WaitCard key={c[0]!.id} approval={c[0]!} list={c} />
      ))}
      {waiting.length === 0 ? (
        <div className={m('card')}>
          <div className={m('li')}>
            <span className={m('pok')}>
              <Ic i="check" s={18} />
            </span>
            <span className={m('grow two')}>
              <b style={{ fontWeight: 500 }}>Nothing needs you</b>
              <small>When an agent needs a yes, it shows here</small>
            </span>
          </div>
          {answered
            .filter((a) => a.state === 'granted')
            .slice(0, 2)
            .map((a) => (
              <button key={a.id} type="button" className={m('li')} onClick={() => nav.open({ name: 'receipt', id: a.runId })}>
                <Av id={a.botId} name={nameOf(a.botId)} s={28} />
                <span className={m('grow two')}>
                  <span className={m('clip')} style={{ fontSize: 14 }}>
                    {a.intention}
                  </span>
                  <small>
                    <span className={m('st ap')}>You approved</span> · <span className={m('num')}>{whenShort(a.decidedAt)}</span>
                  </small>
                </span>
                <Ic i="chev" s={16} />
              </button>
            ))}
        </div>
      ) : null}

      {waiting.length > 0 && today.length > 0 ? (
        <>
          <Sec title="You Answered" />
          <div className={m('card')}>
            {today.map((a) => (
              <button key={a.id} type="button" className={m('li')} onClick={() => nav.open({ name: 'receipt', id: a.runId })}>
                <Av id={a.botId} name={nameOf(a.botId)} s={28} />
                <span className={m('grow two')}>
                  <span className={m('clip')} style={{ fontSize: 14 }}>
                    {a.intention}
                  </span>
                  <small className={m('st', a.state === 'granted' ? 'ap' : 'no')}>
                    {a.state === 'granted' ? 'You approved' : 'You declined'} · {whenShort(a.decidedAt)}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </>
      ) : null}

      {wallets && wallets.length > 0 ? (
        <>
          <Sec title="Wallet" />
          <div className={m('card')}>
            <Li icon="wallet" title={<span className={m('num')}>{known.every((v) => v === null) ? 'Your agents’ wallets' : usd(money)}</span>} note={`Agents have ${plainUsd(left)} left today`} onClick={() => nav.go({ name: 'wallet' })} />
          </div>
        </>
      ) : null}

      <Jobs data={data} />

      {done.length > 0 ? (
        <>
          <Sec title="Since You Last Looked" end={oldest ? <span>{whenShort(oldest)} to now</span> : undefined} />
          <div className={m('card')}>
            {done.map((r) => (
              <button key={r.run.id} type="button" className={`${m('act')} mob-act`} onClick={() => nav.open({ name: 'receipt', id: r.run.id })}>
                <Av id={r.run.botId} name={nameOf(r.run.botId)} s={28} />
                <span className={m('grow')}>
                  <p>
                    {r.run.status === 'done' ? 'Finished' : r.run.status === 'failed' ? 'Couldn’t finish' : 'Stopped on'} “{r.threadTitle.trim() || r.run.prompt.trim()}”
                  </p>
                  <small className={m('num')}>
                    {formatClock(r.run.endedAt)} · {nameOf(r.run.botId) ?? 'An agent'}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </>
      ) : null}

      <Sec title="Your Computers" end={<More onClick={() => nav.go({ name: 'computers' })}>See All</More>} />
      <div className={m('card')}>
        {computers.known ? (
          computers.list.slice(0, 3).map((d) => <Li key={d.id} icon={deviceIcon(d)} title={d.name} note={deviceSays(d)} clip end={<Dot color={d.current || deviceSays(d).startsWith('Online') ? 'var(--ok)' : 'var(--t3)'} />} />)
        ) : (
          <Li icon="laptop" title={computers.here} note={up ? 'Online · runs your agents' : 'Not answering'} end={<Dot color={up ? 'var(--ok)' : 'var(--t3)'} />} />
        )}
      </div>
    </Screen>
  );
}

/** How many of the jobs going on show before the rest are asked for. */
const JOBS = 3;

/** What is being worked on now, one agent's at a time, each opening onto who is on it and a way to stop it. */
function Jobs({ data }: { data: HomeOverview | null }): JSX.Element | null {
  const [all, setAll] = useState(false);
  const working = data ? groupWorking(data.working, 24) : null;
  if (!working || working.total === 0) return null;
  const jobs = working.groups;
  return (
    <>
      <Sec title="Jobs" end={<span className={m('num')}>{working.total}</span>} />
      <div className={m('two')} style={{ gap: 10 }}>
        {(all ? jobs : jobs.slice(0, JOBS)).map((g) => (
          <JobCard key={g.botId} botId={g.botId} runs={g.runs} />
        ))}
        {!all && jobs.length > JOBS ? <Btn onClick={() => setAll(true)}>See All Jobs</Btn> : null}
      </div>
    </>
  );
}

function JobCard({ botId, runs }: { botId: string; runs: HomeOverview['working'] }): JSX.Element {
  const state = useAppState();
  const nav = useNav();
  const [open, setOpen] = useState(false);
  const first = runs[0]!;
  const name = botById(state, botId)?.name ?? 'An agent';
  const titleOf = (r: HomeOverview['working'][number]): string => r.threadTitle.trim() || r.run.prompt.trim() || 'A job';
  return (
    <div className={m('card jobc')}>
      <button type="button" className={m('job-h')} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={m('grow two')}>
          <b className={m('clip')}>{titleOf(first)}</b>
          <small className={m('clip')}>
            {name} is on it{runs.length > 1 ? ` · and ${runs.length - 1} more` : ''}
          </small>
        </span>
        <span className={m('job-ch', open && 'up')}>
          <Ic i="chev" s={18} />
        </span>
      </button>
      {open ? (
        <>
          <div className={m('job-l')}>
            {runs.map((r) => (
              <div key={r.run.id} className={m('job-s')}>
                <i className={m('job-i work')} />
                <span className={m('grow two')}>
                  <span className={m('clip')}>{titleOf(r)}</span>
                  <small>Started {shortAgo(r.run.startedAt)} ago</small>
                </span>
              </div>
            ))}
          </div>
          <JobButtons runs={runs} open={() => nav.go({ name: 'chat', id: first.run.threadId })} />
        </>
      ) : null}
    </div>
  );
}

function JobButtons({ runs, open }: { runs: HomeOverview['working']; open: () => void }): JSX.Element {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  return (
    <div className={m('job-b')}>
      <Btn onClick={open}>Open</Btn>
      <Btn
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void Promise.all(runs.map((r) => actions.interrupt(r.run.id))).finally(() => setBusy(false));
        }}
      >
        {busy ? 'Stopping…' : 'Stop'}
      </Btn>
    </div>
  );
}
