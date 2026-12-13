import { formatUsd, type Id, type WorkspacePerformance } from '@harness/core';
import { endedRuns } from '../components/Performance.js';

/*
 * How each agent performs, as a table: the same numbers as an agent's own
 * profile, over every agent, so the one costing the most or being denied the
 * most is easy to find. In Spend › Details (it was the Performance page).
 * Worked out on this computer; nothing is sent anywhere.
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
