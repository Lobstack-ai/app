import { useCallback, useEffect, useState } from 'react';
import {
  rate,
  type AgentPerformance,
  type ApprovalStats,
  type Id,
  type MetricsWeek,
  type RunStatus,
} from '@harness/core';
import { useActions } from '../state/app.js';
import { formatCents, formatDuration, formatRelative, formatTokens } from '../lib/format.js';
import './performance.css';

/*
 * Performance: what an agent's runs cost, how its asks were answered, and
 * what stopped it, for the last eight weeks (core/src/metrics.ts). Worked out
 * on this computer from the run ledger and the approval trail; nothing is
 * sent anywhere, and no number is shown that was not counted.
 *
 * No red. A high share of denials is a plain sentence, not an alarm.
 */

const percent = (v: number | null): string => (v === null ? '—' : `${Math.round(v * 100)}%`);
const usd = (v: number | null): string => formatCents(v);
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "Oct 14", for a week's first day. */
export function weekLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const STATUS_LABEL: Partial<Record<RunStatus, string>> = {
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
  blocked: 'Waiting',
};

export function endedRuns(p: Pick<AgentPerformance, 'cost'>): number {
  return p.cost.done + p.cost.failed + p.cost.cancelled + p.cost.blocked;
}

export function hasAnything(p: AgentPerformance): boolean {
  return endedRuns(p) > 0 || p.approvals.total > 0 || p.approvals.autoDenied > 0 || p.interruptions.budgetRefusals > 0;
}

/* ------------------------------------------------------------------ */
/* Weekly bars                                                         */
/* ------------------------------------------------------------------ */

export interface WeekBar {
  from: string;
  value: number | null;
  /** What hovering the week says: "Week of Oct 14: $0.042, 5 runs". */
  says: string;
}

/**
 * One series, one bar a week, from zero. A week with nothing to count is a
 * gap with no bar, never a zero bar. Hovering or focusing a week reads it out
 * above the chart; the same numbers are a table underneath.
 */
export function WeeklyBars({
  title,
  bars,
  format,
}: {
  title: string;
  bars: WeekBar[];
  format: (v: number) => string;
}): JSX.Element {
  const [active, setActive] = useState<number | null>(null);
  /*
   * The plot (UI polish, 2026-12-08). Ink bars on two grey gridlines -- the
   * baseline and the top value -- with the y labels in a gutter of their own
   * on the left, so the top label can never sit on the first bar (it did:
   * "$0.76" over October's bar in Brandon's screenshot). A date under every
   * week, or every other week when the slots are too narrow to hold one each.
   * Hovering or focusing a week lifts its bar to full ink and puts its value
   * over it, and the line above the plot says the week in words.
   */
  const W = 480;
  const H = 150;
  const left = 44;
  const right = 4;
  const top = 18;
  const base = H - 24;
  const values = bars.map((b) => b.value).filter((v): v is number => v !== null);
  const max = Math.max(...values, 0);
  const slot = (W - left - right) / Math.max(1, bars.length);
  const bw = Math.min(28, slot * 0.56);
  const y = (v: number): number => (max === 0 ? base : base - (v / max) * (base - top));
  const latest = [...bars].reverse().find((b) => b.value !== null);
  const readout = active !== null ? bars[active]!.says : latest ? latest.says : 'Nothing to count yet.';
  const every = slot >= 46 ? 1 : 2;
  const cx = (i: number): number => left + slot * i + slot / 2;
  return (
    <figure className="perf-chart">
      <figcaption className="perf-chart__title">{title}</figcaption>
      <p className="perf-chart__readout" aria-live="polite">
        {readout}
      </p>
      <svg
        className="perf-chart__svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${title}. ${bars.map((b) => b.says).join(' ')}`}
        onMouseLeave={() => setActive(null)}
      >
        {max > 0 ? (
          <>
            <line className="perf-chart__grid" x1={left} x2={W - right} y1={top} y2={top} />
            <text className="perf-chart__tick perf-chart__tick--y" x={left - 8} y={top} dominantBaseline="middle" textAnchor="end">
              {format(max)}
            </text>
          </>
        ) : null}
        <line className="perf-chart__base" x1={left} x2={W - right} y1={base} y2={base} />
        <text className="perf-chart__tick perf-chart__tick--y" x={left - 8} y={base} dominantBaseline="middle" textAnchor="end">
          {format(0)}
        </text>
        {bars.map((b, i) => {
          const h = b.value === null ? 0 : Math.max(b.value > 0 ? 2 : 0, base - y(b.value));
          const r = Math.min(4, h);
          const x = cx(i) - bw / 2;
          const d =
            h > 0
              ? `M${x},${base} V${base - h + r} Q${x},${base - h} ${x + r},${base - h} H${x + bw - r} Q${x + bw},${base - h} ${x + bw},${base - h + r} V${base} Z`
              : '';
          const on = active === i;
          return (
            <g
              key={b.from}
              className={`perf-chart__week${on ? ' is-active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              tabIndex={0}
            >
              <title>{b.says}</title>
              {/* The hit target is the whole week's slot, not the bar. */}
              <rect className="perf-chart__hit" x={left + slot * i} y={0} width={slot} height={base} rx={4} />
              {d ? <path className="perf-chart__bar" d={d} /> : null}
              {on && b.value !== null ? (
                <text className="perf-chart__value" x={cx(i)} y={Math.max(10, base - h - 6)} textAnchor="middle">
                  {format(b.value)}
                </text>
              ) : null}
            </g>
          );
        })}
        {bars.map((b, i) =>
          i % every === (bars.length - 1) % every ? (
            <text key={b.from} className={`perf-chart__tick${active === i ? ' is-active' : ''}`} x={cx(i)} y={H - 6} textAnchor="middle">
              {weekLabel(b.from)}
            </text>
          ) : null,
        )}
      </svg>
      <details className="perf-chart__table">
        <summary>Show as a table</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Week of</th>
              <th scope="col" className="num">
                {title}
              </th>
            </tr>
          </thead>
          <tbody>
            {bars.map((b) => (
              <tr key={b.from}>
                <td>{weekLabel(b.from)}</td>
                <td className="num">{b.value === null ? '—' : format(b.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

export function costBars(weeks: readonly MetricsWeek[]): WeekBar[] {
  return weeks.map((w) => ({
    from: w.from,
    value: w.cost.medianUsd,
    says:
      w.cost.done === 0
        ? `Week of ${weekLabel(w.from)}: no finished runs.`
        : `Week of ${weekLabel(w.from)}: ${formatCents(w.cost.medianUsd ?? 0)} median over ${plural(w.cost.done, 'finished run')}.`,
  }));
}

export function doneBars(weeks: readonly MetricsWeek[]): WeekBar[] {
  return weeks.map((w) => {
    const ended = endedRuns(w);
    return {
      from: w.from,
      value: ended === 0 ? null : w.cost.done,
      says:
        ended === 0
          ? `Week of ${weekLabel(w.from)}: no runs ended.`
          : `Week of ${weekLabel(w.from)}: ${w.cost.done} done, ${w.cost.failed} failed, ${w.cost.cancelled} cancelled.`,
    };
  });
}

export function deniedBars(weeks: readonly MetricsWeek[]): WeekBar[] {
  return weeks.map((w) => {
    const v = rate(w.approvals.denied, w.approvals.total);
    return {
      from: w.from,
      value: v,
      says:
        w.approvals.total === 0
          ? `Week of ${weekLabel(w.from)}: nothing to answer.`
          : `Week of ${weekLabel(w.from)}: denied ${w.approvals.denied} of ${w.approvals.total} (${percent(v)}).`,
    };
  });
}

/* ------------------------------------------------------------------ */
/* The view                                                            */
/* ------------------------------------------------------------------ */

function Tile({ label, value, basis }: { label: string; value: string; basis: string }): JSX.Element {
  return (
    <li className="perf-tile">
      <span className="perf-tile__label">{label}</span>
      <span className="perf-tile__value">{value}</span>
      <span className="perf-tile__basis">{basis}</span>
    </li>
  );
}

export function approvalRows(a: ApprovalStats): Array<{ key: string; label: string; n: number; share: string; says: string }> {
  const share = (n: number) => percent(rate(n, a.total));
  return [
    { key: 'approved', label: 'Approved', n: a.approved, share: share(a.approved), says: 'You said yes to the one call.' },
    { key: 'always', label: 'Always allowed', n: a.alwaysAllowed, share: share(a.alwaysAllowed), says: 'Allowed by a standing rule, without asking.' },
    { key: 'edited', label: 'Edited', n: a.edited, share: share(a.edited), says: 'You changed what it made before keeping it.' },
    { key: 'denied', label: 'Denied', n: a.denied, share: share(a.denied), says: 'You said no.' },
  ];
}

export function PerformanceView({
  perf,
  who,
  onOpenRun,
  botName,
}: {
  perf: AgentPerformance;
  /** "Repo Watcher", or "your agents" for the workspace. */
  who: string;
  onOpenRun: (runId: Id) => void;
  /** For the workspace's most expensive runs: whose each one was. */
  botName?: (botId: Id) => string;
}): JSX.Element {
  if (!hasAnything(perf)) {
    return (
      <div className="perf">
        <p className="hint perf__empty">
          Nothing to show yet. Once {who} finishes runs, this shows what each finished run cost and how long it took,
          how you answered its requests, and what stopped it — week by week, for the last eight weeks.
        </p>
        <p className="hint">Worked out on this computer from your agents’ history and your answers. Nothing here is sent anywhere.</p>
      </div>
    );
  }
  const { cost, approvals, decisions, interruptions } = perf;
  const plans = decisions.plan.approve + decisions.plan.edit + decisions.plan.cancel;
  const reviews = decisions.review.accept + decisions.review.changes + decisions.review.discard;
  const ended = endedRuns(perf);

  return (
    <div className="perf">
      {perf.notes.length > 0 ? (
        <ul className="perf__notes">
          {perf.notes.map((n) => (
            <li key={n.kind} className="perf__note">
              {n.text}
            </li>
          ))}
        </ul>
      ) : null}

      <h4 className="sub-title">Cost per finished run</h4>
      <ul className="perf-tiles" aria-label={`What ${who}’s runs cost, last eight weeks`}>
        <Tile label="Median cost" value={usd(cost.medianUsd)} basis={cost.done ? `over ${plural(cost.done, 'finished run')}` : 'Nothing finished yet'} />
        {/* Not "90th percentile" (A-40): the label says what the number means. */}
        <Tile label="Most runs cost under" value={usd(cost.p90Usd)} basis="9 in 10 finished runs" />
        <Tile label="Median time to done" value={cost.medianMs === null ? '—' : formatDuration(cost.medianMs)} basis="from start to finish" />
        <Tile
          label="Median per run"
          value={cost.medianSteps === null ? '—' : plural(Math.round(cost.medianSteps), 'step')}
          basis={cost.medianTokens === null ? 'No tokens counted' : `${formatTokens(Math.round(cost.medianTokens))} tokens`}
        />
      </ul>
      <p className="perf__line">
        {plural(ended, 'run')} ended: {cost.done} done, {cost.failed} failed, {cost.cancelled} cancelled
        {cost.blocked ? `, ${cost.blocked} waiting on someone` : ''}.
      </p>

      <div className="perf-charts">
        <WeeklyBars title="Median cost per finished run" bars={costBars(perf.weeks)} format={formatCents} />
        <WeeklyBars title="Finished runs" bars={doneBars(perf.weeks)} format={(v) => String(Math.round(v))} />
      </div>

      {perf.expensive.length > 0 ? (
        <>
          <h4 className="sub-title">Most expensive runs</h4>
          <ul className="perf-runs">
            {perf.expensive.map((r) => (
              <li key={r.runId}>
                <button type="button" className="perf-run" onClick={() => onOpenRun(r.runId)}>
                  <span className="perf-run__usd">{formatCents(r.costUsd)}</span>
                  <span className="perf-run__prompt">
                    {botName ? <span className="perf-run__who">{botName(r.botId)} · </span> : null}
                    {r.prompt || 'Untitled run'}
                  </span>
                  <span className="perf-run__when">
                    {STATUS_LABEL[r.status] ?? r.status} · {formatRelative(r.endedAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <h4 className="sub-title">How you answered</h4>
      {approvals.total === 0 ? (
        <p className="hint">Nothing to answer in these weeks.</p>
      ) : (
        <>
          <table className="perf-table">
            <tbody>
              {approvalRows(approvals).map((row) => (
                <tr key={row.key}>
                  <th scope="row" title={row.says}>
                    {row.label}
                  </th>
                  <td>{row.n}</td>
                  <td>{row.share}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <WeeklyBars title="Share denied" bars={deniedBars(perf.weeks)} format={(v) => percent(v)} />
        </>
      )}
      {approvals.autoDenied > 0 ? (
        <p className="hint">
          {plural(approvals.autoDenied, 'call')} refused by its rules on runs nobody was watching. Not counted above.
        </p>
      ) : null}

      {plans + reviews > 0 ? (
        <>
          <h4 className="sub-title">Background tasks</h4>
          <table className="perf-table">
            <tbody>
              {plans > 0 ? (
                <tr>
                  <th scope="row">Plans</th>
                  <td colSpan={2}>
                    {decisions.plan.approve} approved · {decisions.plan.edit} edited · {decisions.plan.cancel} cancelled
                  </td>
                </tr>
              ) : null}
              {reviews > 0 ? (
                <tr>
                  <th scope="row">Results</th>
                  <td colSpan={2}>
                    {decisions.review.accept} accepted · {decisions.review.changes} sent back with changes ·{' '}
                    {decisions.review.discard} discarded
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </>
      ) : null}

      <h4 className="sub-title">What stopped it</h4>
      <table className="perf-table">
        <tbody>
          <tr>
            <th scope="row">Requests you answered</th>
            <td>{interruptions.asks}</td>
            <td>{interruptions.asksPerRun === null ? '—' : `${interruptions.asksPerRun.toFixed(2)} a run`}</td>
          </tr>
          <tr>
            <th scope="row">Questions it asked you</th>
            <td>{interruptions.questions}</td>
            <td>{interruptions.questionsPerRun === null ? '—' : `${interruptions.questionsPerRun.toFixed(2)} a run`}</td>
          </tr>
          <tr>
            <th scope="row">Stopped to wait on someone</th>
            <td>{interruptions.blocked}</td>
            <td />
          </tr>
          <tr>
            <th scope="row" title="A page wanted a human check and nobody passed it, so the agent went elsewhere. A check you passed is not counted.">
              Pages skipped for a human check
            </th>
            <td>{interruptions.humanChecksSkipped}</td>
            <td />
          </tr>
          <tr>
            <th scope="row">Not started: over the monthly budget</th>
            <td>{interruptions.budgetRefusals}</td>
            <td />
          </tr>
        </tbody>
      </table>

      <p className="hint">
        The last eight weeks, counted on this computer from the run ledger and your answers. Tests (dry runs) are left
        out. Nothing here is sent anywhere.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Data                                                                */
/* ------------------------------------------------------------------ */

/** One agent's performance, refreshed when one of its runs ends or one of its asks is answered. */
export function useAgentPerformance(botId: Id): AgentPerformance | null {
  const actions = useActions();
  const [perf, setPerf] = useState<AgentPerformance | null>(null);
  const reload = useCallback(() => {
    void actions.ask('metrics.agent', { botId }).then((p) => p && setPerf(p));
  }, [actions, botId]);
  useEffect(() => {
    reload();
    const offRun = actions.listen('run.updated', (p) => {
      if (p.run.botId === botId && p.run.endedAt) reload();
    });
    const offApproval = actions.listen('approval.resolved', (p) => {
      if (p.approval.botId === botId) reload();
    });
    return () => {
      offRun();
      offApproval();
    };
  }, [actions, botId, reload]);
  return perf;
}

export function BotPerformance({ botId, who, land = false }: { botId: Id; who: string; land?: boolean }): JSX.Element {
  const actions = useActions();
  const perf = useAgentPerformance(botId);
  const loaded = perf !== null;
  /*
   * Opened from the workspace overview: land here once the numbers are in.
   * The drawer scrolls to the section when it opens, but the section is one
   * line tall until they arrive, so that first scroll stops short.
   */
  useEffect(() => {
    if (!land || !loaded) return;
    const raf = requestAnimationFrame(() => document.getElementById('bot-performance')?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(raf);
  }, [land, loaded]);
  if (!perf) return <p className="hint">Working it out…</p>;
  return <PerformanceView perf={perf} who={who} onOpenRun={(runId) => actions.setView({ kind: 'run', runId })} />;
}
