import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { botRuntime, type LedgerSummary } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { totalPending } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { useOwnRuntime } from '../../components/WhoDoesTheWork.js';
import { useDelegatedWaiting } from '../../lib/delegatedWaiting.js';
import { formatCents } from '../../lib/format.js';
import { workName } from '../../lib/runtimes.js';
import { doing, jobsNow, stopEveryone, useOverview } from '../agentsNow.js';
import { G, p } from '../p.js';
import { Body, Btn, Head, Nothing, Older } from '../parts.js';

/** Work: what is running now, and what it has cost. */
export function WorkApp({ front, page }: { front: boolean; page: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const own = useOwnRuntime();
  const overview = useOverview();
  const [today, setToday] = useState<LedgerSummary | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  const bots = state.bots.filter((b) => !b.archived);
  const running = overview?.working ?? [];
  const jobs = useMemo(() => jobsNow(running), [running]);
  const waiting = totalPending(state) + useDelegatedWaiting().length;
  const costs = state.view.kind !== 'work' && state.view.kind !== 'home';

  useEffect(() => {
    let live = true;
    void actions.ask('runs.ledger', { from: new Date(new Date().setHours(0, 0, 0, 0)).toISOString(), limit: 500 }).then((l) => live && l && setToday(l));
    return () => {
      live = false;
    };
  }, [actions, overview]);

  const costToday = (botId: string): number => (today?.runs ?? []).filter((r) => r.botId === botId).reduce((n, r) => n + r.costUsd, 0);
  const seg = (
    <div className={p('seg')} style={{ marginLeft: 'auto', width: 180 }} role="group" aria-label="Work">
      <button type="button" className={p(!costs && 'on')} aria-pressed={!costs} onClick={() => actions.setView({ kind: 'work' })}>
        Now
      </button>
      <button type="button" className={p(costs && 'on')} aria-pressed={costs} onClick={() => actions.setView({ kind: 'spend' })}>
        Costs
      </button>
    </div>
  );

  return (
    <div className={p('wfull')}>
      <Head bare title="Work" sub={costs ? 'What agents did, and what it cost' : 'Everything agents are doing on this computer'}>
        {seg}
        <Btn id="w-pause" disabled={running.length === 0} onClick={() => void stopEveryone(actions)}>
          Stop All Agents
        </Btn>
      </Head>
      {costs ? (
        <Body front={front}>
          <Older className="centre__view">{page}</Older>
        </Body>
      ) : bots.length === 0 ? (
        <Body front={front}>
          <Nothing i="bolt" title="No Agents Yet">
            Work shows what each agent is doing. Make one in Agents first
          </Nothing>
        </Body>
      ) : (
        <>
          <div className={p('wstats')}>
            <div>
              <small>Agents</small>
              <b className={p('num')}>{bots.length}</b>
              <small>{waiting === 0 ? 'Nothing needs you' : waiting === 1 ? '1 approval' : `${waiting} approvals`}</small>
            </div>
            <div>
              <small>Cost today</small>
              <b className={p('num')}>{overview ? formatCents(overview.spendTodayUsd) : '…'}</b>
              <small>Across every agent</small>
            </div>
            <div>
              <small>Working now</small>
              <b className={p('num')}>{running.length}</b>
              <small>{running.length === 1 ? 'job' : 'jobs'}</small>
            </div>
            <div>
              <small>Jobs today</small>
              <b className={p('num')}>{today?.totalRuns ?? '…'}</b>
              <small>Each keeps a receipt here</small>
            </div>
          </div>
          <Body front={front}>
            <table className={p('wt')}>
              <thead>
                <tr>
                  <th scope="col">Agent</th>
                  <th scope="col">Doing Now</th>
                  <th scope="col">Model</th>
                  <th scope="col" className={p('r')}>
                    Cost Today
                  </th>
                  <th scope="col">
                    <span className="sr-only">Stop or open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {bots.map((b) => {
                  const now = doing(state, b, jobs.get(b.id));
                  const run = running.find((r) => r.run.botId === b.id);
                  return (
                    <tr key={b.id}>
                      <td>
                        <span className={p('row g8')}>
                          <BotSigil id={b.id} name={b.name} size={26} state={now.dot} />
                          {b.name}
                        </span>
                      </td>
                      <td className={p('muted clip')}>{now.words === 'Ready' ? 'Nothing right now' : now.words}</td>
                      <td className={p('muted')}>{workName(botRuntime(b), state.models, own)}</td>
                      <td className={p('r num')}>{today ? formatCents(costToday(b.id)) : '…'}</td>
                      <td className={p('r')}>
                        {run ? (
                          <Btn
                            kind="ghost icon"
                            title="Stop"
                            aria-label={`Stop ${b.name}`}
                            disabled={stopping === run.run.id}
                            onClick={() => {
                              setStopping(run.run.id);
                              void actions.interrupt(run.run.id).finally(() => setStopping(null));
                            }}
                          >
                            <G d="M7 7h10v10H7z" s={16} />
                          </Btn>
                        ) : null}
                        <Btn kind="ghost icon" title="Open" aria-label={`Open ${b.name}`} onClick={() => (run ? void actions.openThread(run.run.threadId) : void actions.openBot(b.id))}>
                          <G i="chev_r" s={16} />
                        </Btn>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Body>
        </>
      )}
    </div>
  );
}
