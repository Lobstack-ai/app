import { useCallback, useEffect, useState } from 'react';
import { formatUsd, type Id, type WorkspacePerformance } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { endedRuns, PerformanceView } from '../components/Performance.js';
import '../components/performance.css';
import './views.css';

/*
 * Performance for the whole workspace: the same numbers as an agent's own
 * (its profile › Performance), over every agent, and a line per agent so the
 * one costing the most or being denied the most is easy to find. Worked out
 * on this computer; nothing is sent anywhere.
 */

const percent = (v: number | null): string => (v === null ? '—' : `${Math.round(v * 100)}%`);

/** The workspace overview's per-agent table, from data. */
export function AgentsTable({
  perf,
  nameOf,
  onOpen,
}: {
  perf: WorkspacePerformance;
  nameOf: (botId: Id) => string;
  onOpen: (botId: Id) => void;
}): JSX.Element | null {
  if (perf.agents.length === 0) return null;
  return (
    <table className="perf-table perf-agents">
      <thead>
        <tr>
          <th scope="col">Agent</th>
          <th scope="col">Runs ended</th>
          <th scope="col">Median per finished run</th>
          <th scope="col">90th percentile</th>
          <th scope="col">Denied</th>
          <th scope="col">Worth a look</th>
        </tr>
      </thead>
      <tbody>
        {perf.agents.map((a) => (
          <tr key={a.botId}>
            <td>
              <button type="button" onClick={() => onOpen(a.botId)} title={`Open ${nameOf(a.botId)}’s profile at Performance`}>
                {nameOf(a.botId)}
              </button>
            </td>
            <td>
              {endedRuns(a)} ({a.cost.done} done)
            </td>
            <td>{a.cost.medianUsd === null ? '—' : formatUsd(a.cost.medianUsd)}</td>
            <td>{a.cost.p90Usd === null ? '—' : formatUsd(a.cost.p90Usd)}</td>
            <td>{a.approvals.total ? `${percent(a.deniedRate)} of ${a.approvals.total}` : '—'}</td>
            <td className="perf-agents__note">{a.notes.map((n) => n.text).join(' ')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Performance(): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [perf, setPerf] = useState<WorkspacePerformance | null>(null);
  const reload = useCallback(() => {
    void actions.ask('metrics.workspace', {}).then((p) => p && setPerf(p));
  }, [actions]);
  useEffect(() => {
    reload();
    const offRun = actions.listen('run.updated', (p) => {
      if (p.run.endedAt) reload();
    });
    const offApproval = actions.listen('approval.resolved', () => reload());
    return () => {
      offRun();
      offApproval();
    };
  }, [actions, reload]);

  const nameOf = (botId: Id): string => state.bots.find((b) => b.id === botId)?.name ?? 'A deleted agent';

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Performance</h1>
        <p className="page__sub">The last eight weeks, across every agent.</p>
      </header>
      <div className="page__body">
        {!perf ? (
          <p className="empty__note">Working it out…</p>
        ) : (
          <>
            {perf.agents.length > 0 ? (
              <section className="block">
                <h2 className="sect-title block__title">By agent</h2>
                <AgentsTable
                  perf={perf}
                  nameOf={nameOf}
                  onOpen={(botId) => actions.setDrawer({ kind: 'bot', botId, focus: 'performance' })}
                />
              </section>
            ) : null}
            <section className="block">
              <h2 className="sect-title block__title">All agents</h2>
              <PerformanceView
                perf={perf}
                who="your agents"
                botName={nameOf}
                onOpenRun={(runId) => actions.setView({ kind: 'run', runId })}
              />
            </section>
          </>
        )}
      </div>
    </div>
  );
}
