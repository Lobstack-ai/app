import { useEffect, useState } from 'react';
import type { LedgerRun } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { ChevronRight } from '../../components/Icon.js';
import { BotSigil } from '../../components/Sigil.js';
import { formatCents } from '../../lib/format.js';
import { Nothing } from '../frame.js';

/** Lobstack › Receipts: every job that finished, by day. One opens its whole record. */

const PAGE = 60;

export function byDay(runs: readonly LedgerRun[], now = new Date()): Array<{ day: string; runs: LedgerRun[] }> {
  const label = (iso: string): string => {
    const d = new Date(iso);
    const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  };
  const out: Array<{ day: string; runs: LedgerRun[] }> = [];
  for (const run of runs) {
    const day = label(run.endedAt ?? run.startedAt);
    if (out.at(-1)?.day === day) out.at(-1)!.runs.push(run);
    else out.push({ day, runs: [run] });
  }
  return out;
}

export const costOf = (run: Pick<LedgerRun, 'costUsd' | 'costLabel'>): string =>
  run.costLabel === 'local' ? 'Free, on this computer' : run.costLabel === 'none' ? '' : formatCents(run.costUsd);

export function ReceiptsPage(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [runs, setRuns] = useState<LedgerRun[] | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [more, setMore] = useState(false);

  useEffect(() => {
    let live = true;
    void actions.ask('runs.ledger', { status: 'done', limit }).then((l) => {
      if (!live) return;
      setRuns(l?.runs ?? []);
      setMore(l?.truncated ?? false);
    });
    return () => {
      live = false;
    };
  }, [actions, limit, state.presence, state.activeWorkspaceId]);

  if (runs === null) return <p className="os-wait">Reading your receipts…</p>;
  if (runs.length === 0) return <Nothing title="No Receipts Yet">When an agent finishes a job, what it did and what it cost is kept here.</Nothing>;
  return (
    <div className="os-receipts">
      {byDay(runs).map((d) => (
        <section key={d.day} className="os-block" aria-label={d.day}>
          <header>
            <h2>{d.day}</h2>
          </header>
          <ul className="os-list">
            {d.runs.map((r) => (
              <li key={r.runId}>
                <button type="button" onClick={() => actions.setView({ kind: 'run', runId: r.runId })}>
                  <BotSigil id={r.botId} name={r.botName} size={28} />
                  <span className="os-two">
                    <span>{r.threadTitle?.trim() || r.prompt || 'A job'}</span>
                    <small>
                      {r.botName} · {new Date(r.endedAt ?? r.startedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                    </small>
                  </span>
                  <span className="os-num">{costOf(r)}</span>
                  <ChevronRight size={14} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {more ? (
        <button type="button" className="btn btn--sm" onClick={() => setLimit(limit + PAGE)}>
          Show Older
        </button>
      ) : null}
    </div>
  );
}
