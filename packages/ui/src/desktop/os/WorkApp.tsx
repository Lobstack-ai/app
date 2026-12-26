import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LedgerSummary } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById, totalPending } from '../../state/store.js';
import { ChevronRight } from '../../components/Icon.js';
import { BotSigil } from '../../components/Sigil.js';
import { useDelegatedWaiting } from '../../lib/delegatedWaiting.js';
import { workName } from '../../lib/runtimes.js';
import { useOwnRuntime } from '../../components/WhoDoesTheWork.js';
import { botRuntime } from '@harness/core';
import { formatCents, formatRelative } from '../../lib/format.js';
import { agentCardLine } from '../../views/Agents.js';
import { useOverview } from '../agentsNow.js';
import { Nothing, Pane, Tabs } from '../frame.js';

/** Work: what is running now, and what it has cost. */
export function WorkApp({ front, page }: { front: boolean; page: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const costs = state.view.kind === 'spend';
  return (
    <Pane
      front={front}
      bare
      title="Work"
      sub={costs ? 'What agents did, and what it cost' : 'What agents are doing on this computer'}
      actions={
        <Tabs
          label="Work"
          tabs={[
            ['work', 'Now'],
            ['spend', 'Costs'],
          ]}
          value={costs ? 'spend' : 'work'}
          onPick={(kind) => actions.setView({ kind })}
        />
      }
    >
      {costs ? page : <Now />}
    </Pane>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }): JSX.Element {
  return (
    <div className="os-stat">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}

export function Now(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const own = useOwnRuntime();
  const overview = useOverview();
  const [today, setToday] = useState<LedgerSummary | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  const bots = state.bots.filter((b) => !b.archived);
  const running = overview?.working ?? [];
  const busy = useMemo(() => new Set(running.map((r) => r.run.botId)), [running]);
  const idle = bots.filter((b) => !busy.has(b.id));
  const waiting = totalPending(state) + useDelegatedWaiting().length;

  useEffect(() => {
    let live = true;
    void actions.ask('runs.ledger', { from: new Date(new Date().setHours(0, 0, 0, 0)).toISOString(), limit: 1 }).then((l) => live && l && setToday(l));
    return () => {
      live = false;
    };
  }, [actions, overview]);

  if (bots.length === 0) return <Nothing title="No Agents Yet">Work shows what each agent is doing. Make one in Agents first.</Nothing>;

  const models = (botId: string): string => {
    const bot = botById(state, botId);
    return workName(bot ? botRuntime(bot) : null, state.models, own);
  };

  return (
    <>
      <div className="os-stats">
        <Stat label="Working" value={String(busy.size)} note={`of ${bots.length} ${bots.length === 1 ? 'agent' : 'agents'}`} />
        <Stat label="Approvals" value={String(waiting)} note={waiting === 0 ? 'Nothing needs you' : 'Waiting on you'} />
        <Stat label="Cost Today" value={overview ? formatCents(overview.spendTodayUsd) : '—'} note="Across every agent" />
        <Stat label="Jobs Today" value={today ? String(today.totalRuns) : '—'} note="Each one keeps a receipt" />
      </div>
      <div className="os-table-wrap os-table-wrap--flush">
        <table className="os-table">
          <thead>
            <tr>
              <th scope="col">Agent</th>
              <th scope="col">Doing Now</th>
              <th scope="col">Runs On</th>
              <th scope="col" className="os-num">
                Cost So Far
              </th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {running.map((r) => (
              <tr key={r.run.id}>
                <td>
                  <span className="os-who">
                    <BotSigil id={r.run.botId} name={botById(state, r.run.botId)?.name} size={28} />
                    <span>{botById(state, r.run.botId)?.name ?? 'An agent'}</span>
                  </span>
                </td>
                <td>
                  <span className="os-two">
                    <span>{r.threadTitle.trim() || r.run.prompt || 'A conversation'}</span>
                    <small>
                      {r.run.status === 'awaiting_approval' ? 'Waiting on you · ' : ''}started {formatRelative(r.run.startedAt)}
                    </small>
                  </span>
                </td>
                <td>{models(r.run.botId)}</td>
                <td className="os-num">{formatCents(r.run.costUsd)}</td>
                <td className="os-acts">
                  <button
                    type="button"
                    className="btn btn--sm"
                    disabled={stopping === r.run.id}
                    onClick={() => {
                      setStopping(r.run.id);
                      void actions.interrupt(r.run.id).finally(() => setStopping(null));
                    }}
                  >
                    {stopping === r.run.id ? 'Stopping…' : 'Stop'}
                  </button>
                  <button type="button" className="os-go" aria-label="Open the conversation" onClick={() => void actions.openThread(r.run.threadId)}>
                    <ChevronRight size={14} />
                  </button>
                </td>
              </tr>
            ))}
            {idle.map((b) => (
              <tr key={b.id} className="is-idle">
                <td>
                  <span className="os-who">
                    <BotSigil id={b.id} name={b.name} size={28} />
                    <span>{b.name}</span>
                  </span>
                </td>
                <td>{agentCardLine(state, b).text}</td>
                <td>{models(b.id)}</td>
                <td className="os-num" />
                <td className="os-acts">
                  <button type="button" className="os-go" aria-label={`Talk to ${b.name}`} onClick={() => void actions.openBot(b.id)}>
                    <ChevronRight size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
