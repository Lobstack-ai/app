import { describe, expect, it } from 'vitest';
import { both, cost, makerOf } from './Spending.js';

describe('Spending', () => {
  it('puts what models cost and what was sent on the same days, without mixing them', () => {
    expect(both([{ day: '2026-12-01', usd: 1 }, { day: '2026-12-02', usd: 2.4 }], [{ day: '2026-12-02', usd: 40 }, { day: '2026-12-03', usd: 0 }])).toEqual([
      { day: '2026-12-01', models: 1, sent: 0 },
      { day: '2026-12-02', models: 2.4, sent: 40 },
      { day: '2026-12-03', models: 0, sent: 0 },
    ]);
  });
  it('never calls a small cost free', () => {
    expect([cost(0), cost(0.004), cost(0.01), cost(2.4)]).toEqual(['$0.00', 'Under $0.01', '$0.01', '$2.40']);
  });
  it('knows whose logo a model has', () => {
    expect(['claude-sonnet-5', 'gpt-5.6-luna', 'glm-5.2', 'kimi-k3', 'something-new'].map(makerOf)).toEqual(['anthropic', 'openai', 'zai', 'moonshotai', 'something-new']);
  });
});
