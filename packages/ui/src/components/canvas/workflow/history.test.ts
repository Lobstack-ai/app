import { describe, expect, it } from 'vitest';
import type { AutomationRun, ToolCall, WorkflowRun, WorkflowStepState } from '@harness/core';
import { groupHistory, markOfRun, runView, simulatedLines, wouldHave } from './history.js';
import { blankStep } from './steps.js';

const T = (min: number): string => new Date(Date.UTC(2026, 9, 2, 12, min)).toISOString();

const run = (over: Partial<AutomationRun>): AutomationRun => ({
  runId: 'r',
  threadId: 'th',
  status: 'done',
  outcome: null,
  startedAt: T(0),
  endedAt: T(1),
  costUsd: 0.01,
  summary: null,
  dryRun: false,
  workflowRunId: null,
  test: false,
  ...over,
});

const steps = [
  { ...blankStep('s1'), title: 'Research', instructionMd: 'find' },
  { ...blankStep('s2'), title: '', instructionMd: 'add rows', botId: 'bot_ledger' },
  { ...blankStep('s3'), title: 'Draft', instructionMd: 'draft', approval: 'ask_always' as const },
];

const st = (stepId: string, over: Partial<WorkflowStepState> = {}): WorkflowStepState => ({
  stepId,
  status: 'waiting',
  runId: null,
  summary: null,
  costUsd: 0,
  startedAt: null,
  endedAt: null,
  pendingApprovals: 0,
  ...over,
});

const wf = (over: Partial<WorkflowRun>): WorkflowRun => ({
  id: 'wf1',
  routineId: 'rtn',
  threadId: 'th',
  status: 'running',
  dryRun: false,
  steps,
  state: steps.map((s) => st(s.id)),
  startedAt: T(10),
  endedAt: null,
  ...over,
});

describe('a run’s status as a mark', () => {
  it('maps every run status, and a run that never started', () => {
    expect(markOfRun({ status: 'done', outcome: null })).toBe('done');
    expect(markOfRun({ status: 'failed', outcome: null })).toBe('failed');
    expect(markOfRun({ status: 'blocked', outcome: null })).toBe('failed');
    expect(markOfRun({ status: 'running', outcome: null })).toBe('running');
    expect(markOfRun({ status: 'queued', outcome: null })).toBe('running');
    expect(markOfRun({ status: 'awaiting_approval', outcome: null })).toBe('waiting');
    expect(markOfRun({ status: 'cancelled', outcome: null })).toBe('cancelled');
    expect(markOfRun({ status: null, outcome: 'filtered' })).toBe('refused');
    expect(markOfRun({ status: null, outcome: 'skipped' })).toBe('skipped');
  });
});

describe('history grouping', () => {
  it('folds a workflow’s step runs under one row, placed where its newest step falls', () => {
    const rows = [
      run({ runId: 'one', startedAt: T(30), summary: 'a one-step run' }),
      run({ runId: 'w2', startedAt: T(22), workflowRunId: 'wf1', costUsd: 0.02 }),
      run({ runId: 'w1', startedAt: T(20), workflowRunId: 'wf1', costUsd: 0.03 }),
      run({ runId: 'old', startedAt: T(5) }),
    ];
    const run1 = wf({ state: [st('s1', { runId: 'w1', status: 'done' }), st('s2', { runId: 'w2', status: 'running' }), st('s3')] });
    const out = groupHistory(rows, [run1]);
    expect(out.map((e) => e.key)).toEqual(['one', 'wf:wf1', 'old']);
    const g = out[1]!;
    if (g.kind !== 'workflow') throw new Error('expected a workflow row');
    // In the workflow's order, named from the workflow's own steps.
    expect(g.steps.map((s) => [s.run.runId, s.title])).toEqual([
      ['w1', 'Research'],
      ['w2', 'Step 2'],
    ]);
    expect(g.costUsd).toBeCloseTo(0.05);
    expect(g.total).toBe(3);
    expect(g.mark).toBe('running');
    expect(g.startedAt).toBe(T(10));
  });

  it('reads a workflow’s state off its steps when the workflow itself is not known', () => {
    const out = groupHistory([
      run({ runId: 'a', startedAt: T(1), workflowRunId: 'gone', status: 'done' }),
      run({ runId: 'b', startedAt: T(3), workflowRunId: 'gone', status: 'failed', endedAt: T(4) }),
    ]);
    expect(out).toHaveLength(1);
    const g = out[0]!;
    if (g.kind !== 'workflow') throw new Error('expected a workflow row');
    expect(g.mark).toBe('failed');
    expect(g.steps.map((s) => s.run.runId)).toEqual(['a', 'b']);
    expect(g.endedAt).toBe(T(4));
  });

  it('newest first, and a refusal with no run is still a row', () => {
    const out = groupHistory([run({ runId: null, threadId: null, status: null, outcome: 'filtered', startedAt: T(1) }), run({ runId: 'x', startedAt: T(9) })]);
    expect(out.map((e) => (e.kind === 'run' ? e.mark : e.kind))).toEqual(['done', 'refused']);
  });
});

describe('a workflow run, live', () => {
  const now = Date.parse(T(14));

  it('lights the running step, dims what has not started, and adds up cost and time', () => {
    const v = runView(
      wf({
        state: [
          st('s1', { status: 'done', runId: 'r1', summary: 'Found 5', costUsd: 0.04, startedAt: T(10), endedAt: T(12) }),
          st('s2', { status: 'running', runId: 'r2', costUsd: 0.01, startedAt: T(12) }),
          st('s3'),
        ],
      }),
      now,
    );
    expect(v.steps.map((s) => s.mark)).toEqual(['done', 'running', 'pending']);
    expect(v.steps[0]).toMatchObject({ n: 1, title: 'Research', line: 'Found 5', durationMs: 120_000 });
    expect(v.steps[1]).toMatchObject({ title: 'Step 2', botId: 'bot_ledger', durationMs: 120_000 });
    expect(v.costUsd).toBeCloseTo(0.05);
    expect(v.elapsedMs).toBe(240_000);
    expect(v.status).toBe('Running');
  });

  it('a step waiting on approvals makes the whole run wait on you, counted', () => {
    const v = runView(wf({ state: [st('s1', { status: 'done' }), st('s2', { status: 'done' }), st('s3', { status: 'running', pendingApprovals: 2 })] }), now);
    expect(v.mark).toBe('waiting');
    expect(v.status).toBe('Waiting on you · 2 approvals');
    expect(v.steps[2]!.mark).toBe('waiting');
    expect(v.waiting).toBe(2);
  });

  it('a failed step is the resume point and says why; a skipped one says it was skipped', () => {
    const v = runView(
      wf({
        status: 'failed',
        endedAt: T(13),
        state: [st('s1', { status: 'skipped', summary: 'nothing new this week' }), st('s2', { status: 'failed', summary: 'Leads was renamed.' }), st('s3')],
      }),
      now,
    );
    expect(v.steps[0]!.line).toBe('Skipped: nothing new this week');
    expect(v.steps[1]).toMatchObject({ mark: 'failed', line: 'Leads was renamed.' });
    expect(v.failedStepId).toBe('s2');
    expect(v.status).toBe('Failed');
    expect(v.elapsedMs).toBe(180_000);
  });

  it('a failed step that said nothing still says something', () => {
    const v = runView(wf({ status: 'failed', state: [st('s1', { status: 'failed' }), st('s2'), st('s3')] }), now);
    expect(v.steps[0]!.line).toBe('It stopped without saying why.');
  });
});

describe('a dry run’s would-be changes', () => {
  const call = (over: Partial<ToolCall>): ToolCall => ({
    id: 'c',
    stepId: 's',
    runId: 'r',
    server: 'gmail',
    tool: 'create_draft',
    argsJson: '{}',
    resultJson: null,
    isReadOnly: false,
    ok: true,
    injection: null,
    createdAt: T(0),
    ...over,
  });

  it('reads the one "would have" sentence out of the daemon\'s dry-run result', () => {
    const result = 'Dry run: not done. Would have: Add 5 rows to Leads.\n\nCompany | Website\nJetRockets | jetrockets.com\n\nIn a real run this would have asked for approval first.\nCarry on as if it had succeeded.';
    expect(simulatedLines([call({ simulated: true, resultJson: JSON.stringify(result) })])).toEqual(['Add 5 rows to Leads']);
  });

  it('lists only the simulated calls, in the words their results give', () => {
    const lines = simulatedLines([
      call({ simulated: true, resultJson: JSON.stringify({ wouldHave: 'Draft “Hello” to dana@example.com' }) }),
      call({ simulated: false, resultJson: '"a real read"' }),
      call({ resultJson: '"no flag: not simulated"' }),
      call({ simulated: true, resultJson: JSON.stringify('Would have: send 3 replies') }),
    ]);
    expect(lines).toEqual(['Draft “Hello” to dana@example.com', 'send 3 replies']);
  });

  it('falls back to naming the call when its result says nothing readable', () => {
    expect(wouldHave(call({ resultJson: '{"ok":true}' }))).toBe('Call gmail create draft');
    expect(wouldHave(call({ server: 'builtin', tool: 'post_message', resultJson: null }))).toBe('Call post message');
    expect(wouldHave(call({ resultJson: 'plain words' }))).toBe('plain words');
  });
});
