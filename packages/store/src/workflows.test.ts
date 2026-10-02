import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { nowIso, type WorkflowStep } from '@harness/core';
import { applyPragmas, migrate, MIGRATIONS } from './schema.js';
import { openStore, type Store } from './index.js';
import { parseSteps } from './rows.js';

/*
 * Migration 38 (workflows): a routine's catch-up choice and steps, workflow
 * runs, and the run history the canvas reads. Every round-trip here uses a
 * value that is NOT the column's default (lesson 34), or a forgotten column in
 * the SQL would read back as a pass.
 */

const STEP: WorkflowStep = {
  id: 'st_1',
  title: 'Collect',
  instructionMd: 'Collect the new issues.',
  botId: null,
  toolAllowlist: ['github/list_issues'],
  approval: 'ask_always',
  onlyIf: 'there are new issues',
  forEach: null,
};

function world() {
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bot = store.bots.create({ name: 'Ops', role: '', systemPrompt: '' });
  const channel = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: channel.id, botId: bot.id, title: 'Digest' });
  const routine = store.routines.create({ botId: bot.id, name: 'Digest', instructionMd: 'Digest.', toolAllowlist: [] });
  return { store, bot, thread, routine };
}

function runIn(store: Store, w: ReturnType<typeof world>, body: string, extra: { routineId?: string | null; workflowRunId?: string | null } = {}) {
  const message = store.messages.create({ threadId: w.thread.id, authorKind: 'bot', authorId: w.bot.id, bodyMd: body });
  return store.runs.create({ messageId: message.id, threadId: w.thread.id, botId: w.bot.id, prompt: 'Digest', initiator: 'routine', ...extra });
}

describe('migration 38: workflows', () => {
  it('leaves every existing routine a one-step routine that asks about missed times', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 37));
    const now = nowIso();
    db.prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws_1', 'Acme', '', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO bot (id, workspace_id, name, created_at, updated_at) VALUES ('bot_1', 'ws_1', 'Ada', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO routine (id, bot_id, name, created_at) VALUES ('rtn_1', 'bot_1', 'Old', ?)`).run(now);
    expect(migrate(db, MIGRATIONS.filter((m) => m.version <= 38))).toEqual([38]);
    expect(db.prepare('SELECT catch_up, steps_json FROM routine').get()).toEqual({ catch_up: 'ask', steps_json: null });
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'workflow_run'`).get()).toBeTruthy();
    db.close();
  });
});

describe('routines with steps', () => {
  it('create stores steps and a catch-up choice; empty steps are stored as none', () => {
    const { store, bot } = world();
    const made = store.routines.create({ botId: bot.id, name: 'W', instructionMd: 'x', toolAllowlist: [], catchUp: 'all', steps: [STEP] });
    expect(store.routines.require(made.id)).toMatchObject({ catchUp: 'all', steps: [STEP] });
    const cleared = store.routines.update(made.id, { steps: [] });
    expect(cleared.steps).toBeNull();
    const plain = store.routines.create({ botId: bot.id, name: 'P', instructionMd: 'x', toolAllowlist: [] });
    expect(store.routines.require(plain.id)).toMatchObject({ catchUp: 'ask', steps: null });
  });

  it('reads a damaged steps column as no steps, and an approval it cannot vouch for as the tightest', () => {
    expect(parseSteps('{not json')).toBeNull();
    expect(parseSteps(JSON.stringify([{ title: 'no id or instruction' }]))).toBeNull();
    expect(parseSteps(JSON.stringify([{ ...STEP, approval: 'sometimes' }]))![0]!.approval).toBe('ask_always');
  });
});

describe('workflow runs', () => {
  it('round-trips everything that moves, with non-default values', () => {
    const w = world();
    const wf = w.store.workflowRuns.create({
      routineId: w.routine.id,
      threadId: w.thread.id,
      dryRun: true,
      steps: [STEP],
      state: [{ stepId: 'st_1', status: 'waiting', runId: null, summary: null, costUsd: 0, startedAt: null, endedAt: null, pendingApprovals: 0 }],
    });
    expect(w.store.workflowRuns.require(wf.id)).toEqual(wf);
    const run = runIn(w.store, w, 'Three new issues.', { routineId: w.routine.id, workflowRunId: wf.id });
    const saved = w.store.workflowRuns.save({
      id: wf.id,
      status: 'failed',
      state: [{ stepId: 'st_1', status: 'failed', runId: run.id, summary: 'It stopped.', costUsd: 0.25, startedAt: run.startedAt, endedAt: run.startedAt, pendingApprovals: 2 }],
      endedAt: '2026-10-02T09:00:00.000Z',
    });
    expect(w.store.workflowRuns.require(wf.id)).toEqual(saved);
    expect(saved).toMatchObject({ status: 'failed', dryRun: true, steps: [STEP], endedAt: '2026-10-02T09:00:00.000Z' });
    expect(saved.state[0]).toMatchObject({ runId: run.id, costUsd: 0.25, pendingApprovals: 2, summary: 'It stopped.' });
    // The run knows its workflow run.
    expect(w.store.runs.require(run.id).workflowRunId).toBe(wf.id);
    expect(w.store.workflowRuns.forThread(w.thread.id)?.id).toBe(wf.id);
    expect(w.store.workflowRuns.listByStatus('failed').map((r) => r.id)).toEqual([wf.id]);
  });

  it('go with their routine; the runs they started stay, unlinked', () => {
    const w = world();
    const wf = w.store.workflowRuns.create({ routineId: w.routine.id, threadId: w.thread.id, dryRun: false, steps: [STEP], state: [] });
    const run = runIn(w.store, w, 'x', { routineId: w.routine.id, workflowRunId: wf.id });
    w.store.routines.remove(w.routine.id);
    expect(w.store.workflowRuns.get(wf.id)).toBeUndefined();
    expect(w.store.runs.require(run.id)).toMatchObject({ routineId: null, workflowRunId: null });
  });

  it('lists a routine’s, newest first', () => {
    const w = world();
    const a = w.store.workflowRuns.create({ routineId: w.routine.id, threadId: w.thread.id, dryRun: false, steps: [STEP], state: [] });
    const b = w.store.workflowRuns.create({ routineId: w.routine.id, threadId: w.thread.id, dryRun: false, steps: [STEP], state: [] });
    expect(w.store.workflowRuns.listByRoutine(w.routine.id, 10).map((r) => r.id)).toEqual([b.id, a.id]);
    expect(w.store.workflowRuns.listByRoutine(w.routine.id, 1)).toHaveLength(1);
  });
});

describe('run history (A2)', () => {
  it('a routine’s runs, newest first, with what each posted and its workflow run', () => {
    const w = world();
    const wf = w.store.workflowRuns.create({ routineId: w.routine.id, threadId: w.thread.id, dryRun: false, steps: [STEP], state: [] });
    const first = runIn(w.store, w, '\n## Done: **three** issues\nmore detail', { routineId: w.routine.id });
    w.store.runs.addUsage(first.id, { tokensIn: 1, tokensOut: 1, tokensCached: 0, costUsd: 0.5 });
    w.store.runs.finish(first.id, 'failed', 'The connector refused.\nstack');
    const second = runIn(w.store, w, '', { routineId: w.routine.id, workflowRunId: wf.id });
    runIn(w.store, w, 'not this routine');

    const history = w.store.automationRuns.forRoutine(w.routine.id, 50);
    expect(history.map((h) => h.runId)).toEqual([second.id, first.id]);
    expect(history[1]).toMatchObject({
      status: 'failed',
      summary: 'Done: three issues',
      costUsd: 0.5,
      workflowRunId: null,
      dryRun: false,
      test: false,
      outcome: null,
    });
    expect(history[1]!.endedAt).not.toBeNull();
    expect(history[0]).toMatchObject({ workflowRunId: wf.id, summary: null });
    expect(w.store.automationRuns.forRoutine(w.routine.id, 1)).toHaveLength(1);
  });

  it('a trigger’s events: the runs, the refusals in words, the tests flagged', () => {
    const w = world();
    const trigger = w.store.triggers.create({ botId: w.bot.id, name: 'Issues', kind: 'github', instructionMd: 'x', secretRef: 'trigger:t' });
    const run = runIn(w.store, w, 'Labelled the issue as a bug.');
    w.store.triggers.recordEvent({ triggerId: trigger.id, deliveryId: 'd1', eventName: 'issues', outcome: 'ran', runId: run.id, threadId: w.thread.id, summary: 'Issue #4 opened', receivedAt: '2026-10-02T09:00:00.000Z' });
    w.store.triggers.recordEvent({ triggerId: trigger.id, deliveryId: 'd2', eventName: 'issues', outcome: 'filtered', summary: 'Issue #5 opened', receivedAt: '2026-10-02T09:01:00.000Z' });
    w.store.triggers.recordEvent({ triggerId: trigger.id, deliveryId: 'd3', eventName: 'issues', outcome: 'rate', detail: 'Ten in a minute; the limit is five.', test: true, receivedAt: '2026-10-02T09:02:00.000Z' });

    const history = w.store.automationRuns.forTrigger(trigger.id, 50);
    expect(history.map((h) => h.outcome)).toEqual(['rate', 'filtered', 'ran']);
    expect(history[0]).toMatchObject({ runId: null, status: null, summary: 'Ten in a minute; the limit is five.', test: true, endedAt: '2026-10-02T09:02:00.000Z', costUsd: 0 });
    expect(history[1]).toMatchObject({ runId: null, summary: 'Did not pass the filter: Issue #5 opened', test: false });
    expect(history[2]).toMatchObject({ runId: run.id, status: 'queued', summary: 'Labelled the issue as a bug.', threadId: w.thread.id });
  });
});
