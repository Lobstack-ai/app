import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { formatUsd, localDay, marksByWeek, type Id, type ScoreMark, type MethodResults, type RunOutcome, type ScoreMetric, type ScorePoint } from '@harness/core';
import { useActions } from '../state/app.js';
import { formatRelative } from '../lib/format.js';
import './scorecard.css';

/*
 * How a bot is doing (bots that learn, phase 1): five numbers for the last 30
 * days, each with a small weekly trend, and its last runs with how each one
 * turned out. Worked out on this computer from what already happened -- what
 * the person approved, changed and said -- so there is nothing to set up and
 * nothing is sent anywhere.
 *
 * No red: a failed run is information about the bot, not an alarm.
 */

type Card = MethodResults['bot.scorecard'];

export const OUTCOME_LABEL: Record<RunOutcome | 'waiting', string> = {
  finished: 'Finished',
  finished_with_changes: 'You changed it',
  denied: 'Denied',
  failed: 'Failed',
  stopped: 'Stopped',
  abandoned: 'No answer',
  waiting: 'Waiting on you',
};

const percent = (v: number): string => `${Math.round(v * 100)}%`;

export function metricValue(m: ScoreMetric): string {
  if (m.value === null) return '—';
  if (m.key === 'cost_per_finished') return formatUsd(m.value);
  if (m.key === 'corrections_per_run' || m.key === 'asks_per_run') return m.value.toFixed(m.value >= 10 ? 0 : 2);
  return percent(m.value);
}

/** What the number was worked out from, so it can be checked. */
export function metricBasis(m: ScoreMetric): string {
  const runs = (n: number): string => `${n} run${n === 1 ? '' : 's'}`;
  if (m.den === 0) return m.key === 'kept_unedited' ? 'No approvals yet' : m.key === 'cost_per_finished' ? 'Nothing finished yet' : 'No runs yet';
  switch (m.key) {
    case 'first_try':
      return `${m.num} of ${runs(m.den)}`;
    case 'kept_unedited':
      return `${m.num} of ${m.den} approval${m.den === 1 ? '' : 's'}`;
    case 'corrections_per_run':
      return `${m.num} in ${runs(m.den)}`;
    case 'failure_rate':
      return `${m.num} of ${runs(m.den)}`;
    case 'cost_per_finished':
      return `${formatUsd(m.num)} over ${runs(m.den)}`;
    case 'asks_per_run':
      return `${m.num} ask${m.num === 1 ? '' : 's'} in ${runs(m.den)}`;
  }
}

/** A line through the weekly points; a week with nothing to count is a gap, not a zero. */
function Trend({ points, marks = [] }: { points: ScorePoint[]; marks?: ScoreMark[] }): JSX.Element | null {
  const values = points.map((p) => p.value).filter((v): v is number => v !== null);
  if (values.length < 2) return <span className="score__trend score__trend--none" aria-hidden="true" />;
  const W = 72;
  const H = 20;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const y = (v: number): number => (hi === lo ? H / 2 : H - 2 - ((v - lo) / (hi - lo)) * (H - 4));
  const x = (i: number): number => (points.length === 1 ? W / 2 : (i / (points.length - 1)) * (W - 4) + 2);
  const runs: string[] = [];
  let run: string[] = [];
  points.forEach((p, i) => {
    if (p.value === null) {
      if (run.length) runs.push(run.join(' '));
      run = [];
    } else run.push(`${x(i).toFixed(1)},${y(p.value).toFixed(1)}`);
  });
  if (run.length) runs.push(run.join(' '));
  const lastIndex = points.map((p) => p.value !== null).lastIndexOf(true);
  return (
    <svg className="score__trend" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
      {runs.map((pts) => (pts.includes(' ') ? <polyline key={pts} points={pts} /> : null))}
      {lastIndex >= 0 ? <circle cx={x(lastIndex)} cy={y(points[lastIndex]!.value!)} r={2} /> : null}
      {/* A change that took effect that week: a small tick on the floor, named on hover. */}
      {[...marksByWeek(points.map((p) => p.from), marks, (at) => localDay(at)).entries()].map(([i, ms]) => (
        <g key={`m${i}`} className="score__mark">
          <title>{ms.map((m) => m.label).join('\n')}</title>
          <line x1={x(i)} x2={x(i)} y1={H - 4} y2={H} />
          <rect x={x(i) - 3} y={0} width={6} height={H} />
        </g>
      ))}
    </svg>
  );
}

export function useScorecard(botId: Id): { card: Card | null; reload: () => void } {
  const actions = useActions();
  const [card, setCard] = useState<Card | null>(null);
  const reload = useCallback(() => {
    void actions.ask('bot.scorecard', { botId }).then((c) => c && setCard(c));
  }, [actions, botId]);
  useEffect(() => {
    reload();
    return actions.listen('score.updated', (p) => {
      if (p.botId === botId) reload();
    });
  }, [actions, botId, reload]);
  return { card, reload };
}

export function BotScorecard({ botId, who, beforeRuns }: { botId: Id; who: string; beforeRuns?: ReactNode }): JSX.Element {
  const actions = useActions();
  const { card } = useScorecard(botId);
  if (!card) return <p className="hint">Working it out…</p>;
  return <ScorecardView card={card} who={who} beforeRuns={beforeRuns} onOpenRun={(runId) => actions.setView({ kind: 'run', runId })} />;
}

/** The scorecard itself, from data: what `BotScorecard` draws once it has it. */
export function ScorecardView({
  card,
  who,
  onOpenRun,
  beforeRuns = null,
}: {
  card: Card;
  who: string;
  onOpenRun: (runId: Id) => void;
  /** What goes between the numbers and the run list: the bot's improvements (step 2). */
  beforeRuns?: ReactNode;
}): JSX.Element {
  const { scorecard, runs } = card;
  return (
    <div className="score">
      {scorecard.runs === 0 ? (
        <p className="hint">
          Nothing counted in the last 30 days yet. Each run {who} finishes is counted here: whether it was right first
          time, what you had to change, and what it cost.
        </p>
      ) : (
        <ul className="score__grid" aria-label={`How ${who} is doing, last 30 days`}>
          {scorecard.metrics.map((m) => (
            <li key={m.key} className="score__tile">
              <span className="score__label">{m.label}</span>
              <span className="score__value">{metricValue(m)}</span>
              <span className="score__basis">{metricBasis(m)}</span>
              <Trend points={m.trend} marks={card.marks ?? []} />
            </li>
          ))}
        </ul>
      )}

      {beforeRuns}

      {runs.length > 0 ? (
        <>
          <h4 className="sub-title">Last runs</h4>
          <ul className="score__runs">
            {runs.map((r) => {
              const outcome = r.outcome ?? 'waiting';
              return (
                <li key={r.runId}>
                  <button type="button" className="score__run" onClick={() => onOpenRun(r.runId)}>
                    <span className={`score__chip is-${outcome}`}>{OUTCOME_LABEL[outcome]}</span>
                    <span className="score__prompt">{r.prompt || 'Untitled run'}</span>
                    <span className="score__when">{formatRelative(r.endedAt ?? r.startedAt)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}

      <p className="hint">
        Worked out on this computer from what you approved, changed and said. Nothing here is sent anywhere, and nothing
        changes how {who} works until you keep a suggestion.
      </p>
    </div>
  );
}
