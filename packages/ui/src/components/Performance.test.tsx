import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildPerformance, type AgentPerformance, type MetricApproval, type MetricsInput } from '@harness/core';
import { FixtureTransport } from '../client/fixtures.js';
import { costBars, deniedBars, PerformanceView, WeeklyBars } from './Performance.js';
import { AgentsTable } from '../views/Performance.js';

const TODAY = '2026-10-21';
const at = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12).toISOString();
};
const EMPTY: MetricsInput = { runs: [], approvals: [], edits: [], decisions: [], budgetRefusals: [] };

function perfWith(): AgentPerformance {
  const runs = [0.5, 0.1, 0.2].map((costUsd, i) => ({
    runId: `run_${i}`,
    botId: 'bot_a',
    status: 'done' as const,
    startedAt: new Date(Date.parse(at('2026-10-20')) - 90_000).toISOString(),
    endedAt: at('2026-10-20'),
    costUsd,
    tokensIn: 1000,
    tokensOut: 200,
    steps: 4,
    prompt: i === 0 ? 'Rewrite the pricing page' : 'Small job',
    asks: 1,
    questions: 0,
  }));
  const answer = (state: MetricApproval['state']): MetricApproval => ({ botId: 'bot_a', state, decidedBy: 'person', remembered: false, decidedAt: at('2026-10-20') });
  const approvals = [answer('granted'), answer('granted'), answer('granted'), answer('denied'), answer('denied')];
  return buildPerformance({ ...EMPTY, runs, approvals }, 'bot_a', TODAY);
}

describe('Performance in an agent’s profile', () => {
  it('says what will appear, and invents nothing, before there are runs', () => {
    const html = renderToStaticMarkup(<PerformanceView perf={buildPerformance(EMPTY, 'bot_a', TODAY)} who="Repo" onOpenRun={() => undefined} />);
    expect(html).toContain('Nothing to show yet. Once Repo finishes runs');
    expect(html).toContain('Nothing here is sent anywhere');
    expect(html).not.toMatch(/\$\d/);
    expect(html).not.toContain('perf-chart');
  });

  it('shows the median, the p90, the most expensive runs and how its asks were answered', () => {
    const perf = perfWith();
    const html = renderToStaticMarkup(<PerformanceView perf={perf} who="Repo" onOpenRun={() => undefined} />);
    expect(html).toContain('Median cost');
    expect(html).toContain('>$0.20<'); // the median of 0.1, 0.2, 0.5, in cents (A-40)
    expect(html).toContain('Most runs cost under');
    expect(html).toContain('over 3 finished runs');
    expect(html).toContain('Most expensive runs');
    expect(html.indexOf('Rewrite the pricing page')).toBeLessThan(html.indexOf('Small job'));
    for (const label of ['Approved', 'Always allowed', 'Edited', 'Denied']) expect(html).toContain(label);
    // A high denial share is a plain sentence, never a red one.
    expect(html).toContain('Denied 40% of its changes this week — check its instructions.');
    expect(html).not.toMatch(/danger|--red|is-error|\berr\b/);
    // Every chart has a table beside it.
    expect(html).toContain('Show as a table');
  });

  it('draws a week with nothing in it as a gap, not a zero bar', () => {
    const bars = costBars(perfWith().weeks);
    expect(bars).toHaveLength(8);
    expect(bars.slice(0, 7).every((b) => b.value === null)).toBe(true);
    expect(bars[7]!.value).toBeCloseTo(0.2, 10);
    const html = renderToStaticMarkup(<WeeklyBars title="Median cost per finished run" bars={bars} format={(v) => v.toFixed(2)} />);
    // One bar drawn, eight hover targets.
    expect(html.match(/perf-chart__bar/g)).toHaveLength(1);
    expect(html.match(/perf-chart__hit/g)).toHaveLength(8);
    expect(html).toContain('no finished runs');
    expect(deniedBars(perfWith().weeks)[7]!.says).toContain('denied 2 of 5 (40%)');
  });

  it('works from the fixture daemon, and the overview names each agent', async () => {
    const t = new FixtureTransport();
    const ws = await t.request('metrics.workspace', {});
    const html = renderToStaticMarkup(<AgentsTable perf={ws} nameOf={(id) => `Agent ${id}`} onOpen={() => undefined} />);
    if (ws.agents.length > 0) expect(html).toContain(`Agent ${ws.agents[0]!.botId}`);
    const one = await t.request('metrics.agent', { botId: ws.agents[0]?.botId ?? 'bot_repo' });
    expect(one.weeks).toHaveLength(8);
  });
});
