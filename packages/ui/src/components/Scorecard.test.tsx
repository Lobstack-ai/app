import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ScoreMetric } from '@harness/core';
import { FixtureTransport } from '../client/fixtures.js';
import { metricBasis, metricValue, OUTCOME_LABEL, ScorecardView } from './Scorecard.js';

const metric = (p: Partial<ScoreMetric>): ScoreMetric => ({ key: 'first_try', label: '', value: null, num: 0, den: 0, better: 'up', trend: [], ...p });

describe('the scorecard in a bot profile', () => {
  it('says each number the way a person reads it, with what it came from', () => {
    expect(metricValue(metric({ key: 'first_try', value: 0.625 }))).toBe('63%');
    expect(metricValue(metric({ key: 'corrections_per_run', value: 0.25 }))).toBe('0.25');
    expect(metricValue(metric({ key: 'cost_per_finished', value: 0.042 }))).toBe('$0.042');
    expect(metricValue(metric({ value: null }))).toBe('—');
    expect(metricBasis(metric({ key: 'first_try', num: 5, den: 8 }))).toBe('5 of 8 runs');
    expect(metricBasis(metric({ key: 'kept_unedited', num: 1, den: 1 }))).toBe('1 of 1 approval');
    expect(metricBasis(metric({ key: 'kept_unedited', den: 0 }))).toBe('No approvals yet');
    expect(metricBasis(metric({ key: 'cost_per_finished', num: 0.3, den: 3 }))).toBe('$0.300 over 3 runs');
  });

  it('draws the six numbers and the last runs, with outcome chips and no red', async () => {
    const card = await new FixtureTransport().request('bot.scorecard', { botId: 'bot_repo' });
    expect(card.scorecard.metrics).toHaveLength(6);
    expect(card.scorecard.metrics.at(-1)).toMatchObject({ key: 'asks_per_run', label: 'Asks per run', better: 'down' });
    const html = renderToStaticMarkup(<ScorecardView card={card} who="Repo" onOpenRun={() => undefined} />);
    for (const m of card.scorecard.metrics) expect(html).toContain(m.label);
    expect(html).toContain('Last runs');
    expect(html).toMatch(/score__chip is-(finished|failed|stopped)/);
    expect(html).not.toMatch(/danger/);
    expect(html).toContain('Nothing here is sent anywhere');
  });

  it('marks the week a change took effect, named on hover (the join)', async () => {
    const card = await new FixtureTransport().request('bot.scorecard', { botId: 'bot_repo' });
    const metric = card.scorecard.metrics.find((m) => m.trend.filter((p) => p.value !== null).length >= 2)!;
    const at = `${metric.trend.at(-1)!.from}T12:00:00.000Z`;
    const html = renderToStaticMarkup(
      <ScorecardView card={{ ...card, marks: [{ at, kind: 'skill', label: 'Release notes: version 3' }] }} who="Repo" onOpenRun={() => undefined} />,
    );
    expect(html).toContain('score__mark');
    expect(html).toContain('<title>Release notes: version 3</title>');
  });

  it('says plainly when there is nothing to count yet', () => {
    const html = renderToStaticMarkup(
      <ScorecardView
        card={{ scorecard: { botId: 'b', from: '2026-09-12', to: '2026-10-11', runs: 0, metrics: [] }, runs: [] }}
        who="Repo"
        onOpenRun={() => undefined}
      />,
    );
    expect(html).toContain('Nothing counted in the last 30 days yet');
    expect(html).not.toContain('Last runs');
  });

  it('has a word for every outcome, and for a run still waiting', () => {
    expect(Object.keys(OUTCOME_LABEL).sort()).toEqual(['abandoned', 'denied', 'failed', 'finished', 'finished_with_changes', 'stopped', 'waiting']);
  });
});
