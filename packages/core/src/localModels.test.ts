import { describe, expect, it } from 'vitest';

import { totalsByClient, type LedgerRun } from './ledger.js';
import { LOCAL_COST_LABEL, localModelPolicy, mapToLocalModel, ranLocally } from './localModels.js';

/**
 * The local engine's model policy, and its one word for cost.
 *
 * Agents keep cloud ids so switching back to the cloud finds them as they
 * were; the local engine maps each id at call time. The failure this guards
 * is an agent asking the local server for `claude-sonnet-5` and getting an
 * error instead of an answer.
 */

describe('the local model policy', () => {
  it('points primary, light and heavy at the installed model', () => {
    expect(localModelPolicy('qwen3.8-27b')).toEqual({ primary: 'qwen3.8-27b', light: 'qwen3.8-27b', heavy: 'qwen3.8-27b' });
    expect(localModelPolicy(' q ', { light: 'small', heavy: '' })).toEqual({ primary: 'q', light: 'small', heavy: 'q' });
  });

  it('maps a cloud id to the installed model, by its tier', () => {
    const policy = localModelPolicy('qwen-27b', { light: 'qwen-4b' });
    const served = ['qwen-27b', 'qwen-4b'];
    // claude-sonnet-5 is balanced, gpt-5.6-luna is light in the bundled card.
    expect(mapToLocalModel('claude-sonnet-5', policy, served)).toBe('qwen-27b');
    expect(mapToLocalModel('gpt-5.6-luna', policy, served)).toBe('qwen-4b');
    // An id nobody knows is still answered, by primary.
    expect(mapToLocalModel('some-new-model-2027', policy, served)).toBe('qwen-27b');
  });

  it('keeps a model the server lists, so a person who picked a local model gets it', () => {
    expect(mapToLocalModel('qwen-4b', localModelPolicy('qwen-27b'), ['qwen-27b', 'qwen-4b'])).toBe('qwen-4b');
  });

  it('falls back to what the server has when the policy names a model it does not', () => {
    expect(mapToLocalModel('claude-sonnet-5', localModelPolicy('removed-model'), ['smollm2'])).toBe('smollm2');
    // Light model gone, primary still there: primary.
    expect(mapToLocalModel('gpt-5.6-luna', localModelPolicy('big', { light: 'gone' }), ['big'])).toBe('big');
  });

  it('with nothing configured, serves the first model listed; with nothing at all, says so', () => {
    expect(mapToLocalModel('claude-sonnet-5', null, ['smollm2', 'other'])).toBe('smollm2');
    expect(mapToLocalModel('claude-sonnet-5', null, [])).toBe('');
    // The server could not be asked: the policy is all there is.
    expect(mapToLocalModel('claude-sonnet-5', localModelPolicy('qwen-27b'), [])).toBe('qwen-27b');
  });
});

describe('“Local · free”', () => {
  it('is the label, and only for a run whose every model call ran here', () => {
    expect(LOCAL_COST_LABEL).toBe('Local · free');
    expect(ranLocally([{ model: 'q', costBasis: 'local' }, { model: null, costBasis: null }])).toBe(true);
    expect(ranLocally([{ model: 'q', costBasis: 'local' }, { model: 'claude-sonnet-5', costBasis: 'metered' }])).toBe(false);
    // No model call at all is not "free", it is nothing.
    expect(ranLocally([{ model: null, costBasis: null }])).toBe(false);
  });

  it('a client’s runs are local only when every one was', () => {
    const run = (costLabel: LedgerRun['costLabel']): LedgerRun => ({
      runId: `run_${costLabel}`,
      botId: 'bot_1',
      botName: 'Ledger',
      client: 'Acme',
      status: 'done',
      startedAt: '2026-12-15T10:00:00.000Z',
      endedAt: '2026-12-15T10:00:05.000Z',
      tokensIn: 1,
      tokensOut: 1,
      tokensCached: 0,
      costUsd: 0,
      costLabel,
      steps: 1,
      prompt: 'x',
    });
    expect(totalsByClient([run('local'), run('local')])[0]?.costLabel).toBe('local');
    expect(totalsByClient([run('local'), run('metered')])[0]?.costLabel).toBe('estimated');
    expect(totalsByClient([run('metered'), run('metered')])[0]?.costLabel).toBe('metered');
  });
});
