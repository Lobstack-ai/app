import { describe, expect, it } from 'vitest';
import { FREE_CREDIT_USED, outOfCreditMessage, type Run, type Step, type ToolCall } from '@harness/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ReplySteps, RunCard, plainStep } from './RunCard.js';

function failed(error: string): Run {
  return {
    id: 'run_1',
    messageId: 'msg_1',
    threadId: 'thr_1',
    botId: 'bot_1',
    status: 'failed',
    prompt: 'hi',
    error,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    startedAt: '2026-10-13T12:00:00.000Z',
    endedAt: '2026-10-13T12:00:01.000Z',
    routineId: null,
    initiator: 'person',
  };
}

function render(run: Run, opts: { simple?: boolean; steps?: Step[]; quiet?: boolean; open?: boolean; toolCalls?: ToolCall[]; above?: boolean } = {}): string {
  const store = new Store();
  if (opts.simple) store.set({ simple: true });
  if (opts.steps) store.set({ runDetails: { [run.id]: { run, steps: opts.steps, toolCalls: opts.toolCalls ?? [] } } });
  if (opts.open) store.set({ expandedRuns: { [run.id]: true } });
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  const html = renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      {opts.above ? <ReplySteps run={run} /> : <RunCard run={run} quiet={opts.quiet} />}
    </RuntimeProvider>,
  );
  transport.close();
  return html;
}

describe('what a run out of money offers (pricing v2)', () => {
  it('Free with its credit used: your own key or Copilot, or the plans, and no Top up', () => {
    const html = render(failed(`${FREE_CREDIT_USED} (request req_1)`));
    expect(html).toContain('Add your own key or Copilot');
    expect(html).toContain('See plans');
    expect(html).not.toContain('Top up');
  });

  it('a paid plan out of credit: Top up, as before', () => {
    const html = render(failed(`${outOfCreditMessage(null)} (request req_1)`));
    expect(html).toContain('Top up');
    expect(html).not.toContain('See plans');
  });
});

describe('why this model, under a finished reply', () => {
  const done = (route: Run['route']): Run => ({ ...failed(''), status: 'done', error: null, route });

  it('says the model, the Gateway’s reason, and links the receipt', () => {
    const html = render(
      done({ engine: 'lobstack', model: 'claude-haiku-4-5', requested: 'auto', routed: true, tier: 'small', complexity: 30, tools: 0, requestId: 'req_9' }),
    );
    expect(html).toContain('Routed to Claude Haiku 4.5');
    expect(html).toContain(' — simple request, cheapest model that fits');
    expect(html).toContain('Receipt');
  });

  it('says only the model on Copilot and your own key, with no receipt', () => {
    const html = render(done({ engine: 'copilot', model: 'claude-sonnet-5' }));
    expect(html).toContain('Answered by Claude Sonnet 5');
    expect(html).not.toContain('Receipt');
    expect(html).not.toContain(' — ');
  });

  it('says nothing for a run from before it was recorded, or one that failed', () => {
    expect(render(done(null))).not.toContain('run__why');
    expect(render({ ...failed('boom'), route: { engine: 'lobstack', model: 'x' } })).not.toContain('run__why');
  });
});

describe('simple mode: the reply, and nothing about how it was made', () => {
  const step = (id: string, summary: string): Step =>
    ({ id, runId: 'run_1', ordinal: 0, kind: 'tool', summary, model: 'gpt-6-luna', costUsd: 0.01, createdAt: '2026-10-13T12:00:00.000Z' }) as unknown as Step;
  const done: Run = {
    ...failed(''),
    status: 'done',
    error: null,
    costUsd: 0.02,
    route: { engine: 'byok', model: 'gpt-6-luna' },
  };

  it('a finished reply shows one receipt -- steps · approvals · cost · time -- and no status or model', () => {
    const calls = [
      { id: 't1', stepId: 's1', runId: 'run_1', server: 'filesystem', tool: 'read_file', argsJson: '{}', resultJson: '{}', isReadOnly: true, ok: true, injection: null, createdAt: '' },
      { id: 't2', stepId: 's2', runId: 'run_1', server: 'web', tool: 'search', argsJson: '{}', resultJson: '{}', isReadOnly: true, ok: true, injection: null, createdAt: '' },
    ] as ToolCall[];
    const html = render(done, { simple: true, steps: [step('s1', 'filesystem/read_file'), step('s2', 'web/search')], toolCalls: calls });
    // The approved design (2026-12-15): "Receipt · 3 steps · 1 approval · $0.02 · 14s →".
    expect(html).toContain('<span class="run__receipt-word">Receipt · </span>2 steps · no approvals · $0.020 · 1.0s <span class="run__receipt-arrow" aria-hidden="true">→</span>');
    expect(html).not.toMatch(/Done|gpt-6-luna|Answered by/);
    // Skins style it by a stable class (docs/design/skins.md).
    expect(html).toMatch(/class="[^"]*\breceipt\b[^"]*"/);
    // It opens the receipt page, not the steps in place: no toggle, no steps here.
    expect(html).not.toContain('aria-expanded');
    expect(html).toContain('aria-label="Receipt: 2 steps · no approvals · $0.020 · 1.0s. Open the receipt"');
    expect(html).not.toContain('>Details<');
    expect(html).not.toContain('class="steps"');
  });

  it('a run on someone’s own plan says the plan where the price goes', () => {
    const outside = (id: string, summary: string): Step => ({ ...step(id, summary), model: 'acp:claude-code', costUsd: 0 }) as Step;
    const html = render({ ...done, costUsd: 0, route: null }, { simple: true, steps: [outside('s1', 'filesystem/read_file')] });
    expect(html).toContain('Receipt · </span>1 step · no approvals · Claude plan · 1.0s');
    expect(html).not.toContain('$');
  });

  it('advanced keeps the line and the model', () => {
    const html = render(done, { steps: [step('s1', 'filesystem/read_file')] });
    expect(html).toContain('Done');
    expect(html).toContain('1 step');
    expect(html).toContain('Answered by');
  });

  /* The conversation design (2026-12-15): while it works, the steps so far are above the reply and Stop is the composer's. */
  it('while working, says nothing under the reply: no status, no Stop', () => {
    const html = render({ ...done, status: 'running', endedAt: null }, { simple: true, steps: [step('s1', 'filesystem/read_file')] });
    expect(html).not.toContain('Stop');
    expect(html).not.toContain('run__working');
  });

  it('while working, the steps above the reply: each one done, ticked, and the one it is on now', () => {
    const calls = [
      { id: 't1', stepId: 's1', runId: 'run_1', server: 'filesystem', tool: 'read_file', argsJson: '{}', resultJson: '{}', isReadOnly: true, ok: true, injection: null, createdAt: '' },
      { id: 't2', stepId: 's2', runId: 'run_1', server: 'web', tool: 'search', argsJson: '{}', resultJson: null, isReadOnly: true, ok: null, injection: null, createdAt: '' },
    ] as ToolCall[];
    const html = render({ ...done, status: 'running', endedAt: null }, { simple: true, above: true, steps: [step('s1', 'filesystem/read_file'), step('s2', 'web/search')], toolCalls: calls });
    expect(html).toContain('class="reply-steps"');
    expect(html).toMatch(/reply-steps__step is-done"[^>]*>.*Read a file</);
    expect(html).toMatch(/is-now" aria-current="step"/);
    expect(html).toContain('Searched the web…');
    expect(html).not.toContain('filesystem');
  });

  it('while working with no step yet, the list says Working', () => {
    const html = render({ ...done, status: 'running', endedAt: null, startedAt: new Date().toISOString() }, { simple: true, above: true });
    expect(html).toContain('Working…');
    expect(html).toContain('aria-live="polite"');
  });

  it('done, the steps fold into one line above the reply that opens onto them', () => {
    const calls = [
      { id: 't1', stepId: 's1', runId: 'run_1', server: 'filesystem', tool: 'read_file', argsJson: '{}', resultJson: '{}', isReadOnly: true, ok: true, injection: null, createdAt: '' },
    ] as ToolCall[];
    const folded = render(done, { simple: true, above: true, steps: [step('s1', 'filesystem/read_file')], toolCalls: calls });
    expect(folded).toMatch(/class="reply-fold__line" aria-expanded="false"/);
    expect(folded).toContain('Read a file · 1 step');
    expect(folded).not.toContain('class="steps"');
    const open = render(done, { simple: true, above: true, open: true, steps: [step('s1', 'filesystem/read_file')], toolCalls: calls });
    expect(open).toMatch(/aria-expanded="true" aria-controls="reply-steps-run_1"/);
    expect(open).toContain('class="steps"');
    // Simple's opened steps say what was done, not what each cost.
    expect(open).toContain('<span class="step__model"></span>');
  });

  it('a failure still says what broke and what to do', () => {
    const html = render(failed('Something broke'), { simple: true });
    expect(html).toContain('Something broke');
    expect(html).toContain('What to fix');
  });
});

/*
 * A team's conversation in Advanced (Brandon, 2026-10-30: "it still seems
 * technical to use"): one quiet "Details" under a finished reply, and
 * everything that used to be three lines folded into it.
 */
describe('a run in a team conversation, in Advanced (quiet)', () => {
  const done: Run = { ...failed(''), status: 'done', error: null, costUsd: 0.023, route: { engine: 'copilot', model: 'claude-sonnet-5' } };
  const step = (id: string, kind: Step['kind'], summary: string, extra: Partial<Step> = {}): Step =>
    ({ id, runId: done.id, ordinal: 0, kind, summary, model: null, costUsd: 0, startedAt: done.startedAt, ...extra }) as Step;
  const call = (stepId: string, ok: boolean): ToolCall =>
    ({ id: `tc_${stepId}`, runId: done.id, stepId, server: 'harness', tool: 'read_file', argsJson: '{}', resultJson: '{}', ok }) as ToolCall;
  const steps = [
    step('s1', 'think', 'Model call', { model: 'claude-sonnet-5', costUsd: 0.013 }),
    step('s2', 'tool', 'harness/read_file'),
  ];

  it('is one receipt when done, under the reply: no status line, no model line', () => {
    const html = render(done, { quiet: true, steps });
    expect(html).toMatch(/class="run__details run__receipt receipt"[^>]*><span class="run__receipt-word">Receipt · <\/span>1 step/);
    expect(html).not.toContain('>Details<');
    expect(html).toMatch(/1 step · no approvals · \$0\.\d+ · 1\.0s/);
    expect(html).not.toContain('Done · ');
    expect(html).not.toContain('Answered by');
  });

  it('opened above the reply, has the model, the status line and each step by a plain name', () => {
    const html = render(done, { quiet: true, above: true, open: true, steps, toolCalls: [call('s2', false)] });
    expect(html).toContain('Answered by Claude Sonnet 5');
    expect(html).toContain('Done · 2 steps');
    expect(html).toContain('Thought it through');
    expect(html).toContain('Read a file');
    expect(html).toContain('didn’t work');
    expect(html).toContain('Try again from here');
    expect(html).not.toContain('>harness/read_file<');
    expect(html).not.toContain('estimated</span>');
    expect(html).toContain('Open the full record');
  });

  it('opened, keeps what the Gateway saved; folded, does not say it', () => {
    const saved = [step('s1', 'think', 'Model call', { model: 'claude-haiku-4-5', costUsd: 0.002, savingsUsd: 0.011, baselineReason: 'named' })];
    expect(render(done, { quiet: true, above: true, open: true, steps: saved })).toContain('run__saving');
    expect(render(done, { quiet: true, above: true, steps: saved })).not.toContain('run__saving');
    // A plain answer still has a way in, in Advanced.
    expect(render(done, { quiet: true, above: true, steps: saved })).toContain('>Details</button>');
  });

  it('says what it is doing while it works, above the reply, with no Stop of its own', () => {
    const html = render({ ...done, status: 'running', endedAt: null, route: null }, { quiet: true, above: true, steps: [steps[1]!], toolCalls: [call('s2', true)] });
    expect(html).toContain('Read a file');
    expect(html).toContain('Working…');
    expect(html).not.toContain('>Stop<');
  });

  it('is unchanged outside a team (no quiet)', () => {
    const html = render(done, { steps });
    expect(html).toContain(' · 2 steps');
    expect(html).not.toContain('>Details<');
    expect(html).toContain('Answered by Claude Sonnet 5');
  });

  it('names steps plainly', () => {
    expect(plainStep({ kind: 'think', summary: 'Model call (cost unknown)' }, undefined)).toBe('Thought it through');
    expect(plainStep({ kind: 'message', summary: 'Reply' }, undefined)).toBe('Wrote the reply');
    expect(plainStep({ kind: 'tool', summary: 'harness/split_work' }, undefined)).toBe('Shared out the work');
  });
});
