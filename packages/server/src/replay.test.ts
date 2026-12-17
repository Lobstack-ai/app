import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NO_CASES_NOTE, type MethodResults } from '@harness/core';
import { boundSkill, emailAndFile, pastRun, replayWorld, type ReplayWorld } from './__fixtures__/replayKit.js';
import { ReplayService } from './replay.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { saveVersion } from './skillService.js';

/**
 * The replay test (bots that learn, step 3). The fake engine follows
 * `Sign off with "X"` lines in its skills, really sends an email and writes a
 * file when (and only when) approved, and reports a cost per call.
 */

let w: ReplayWorld | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

const SKILL_V1 = 'Write the weekly update as short bullet points.';
const SKILL_FIXED = `${SKILL_V1}\nSign off with "Best, Dan"`;
const CORRECTION = 'No -- sign off with "Best, Dan", like I asked.';

function service(world: ReplayWorld, extra: Partial<ConstructorParameters<typeof ReplayService>[0]> = {}) {
  return new ReplayService({
    store: world.store,
    orchestrator: world.orchestrator,
    runtime: world.engine.runtime,
    random: () => 0.9,
    ...extra,
  });
}

function counts(world: ReplayWorld) {
  const skills = world.store.skills.list();
  return {
    skills: skills.length,
    versions: skills.reduce((n, s) => n + world.store.skills.versions(s.id).length, 0),
    memory: world.store.memory.list({}).length,
    bodies: skills.map((s) => s.body).join('|'),
  };
}

describe('replay: a skill corrected twice the same way', () => {
  it('Test an edit shows the difference, and saving / restoring makes versions 2 and 3', async () => {
    w = await replayWorld();
    const skillId = boundSkill(w, 'weekly-update', SKILL_V1);
    pastRun(w, { prompt: 'Draft the weekly update', reply: 'Here is the update.', correction: CORRECTION });
    pastRun(w, { prompt: 'Draft this week\'s update for the team', reply: 'Update below.', correction: CORRECTION });

    const report = await service(w).run({ botId: w.botId, change: { kind: 'skill', skillId, body: SKILL_FIXED } });

    expect(report.cases).toHaveLength(2);
    expect(report.better).toBe(2);
    for (const c of report.cases) {
      expect(c.checks).toEqual([{ name: 'Includes “best, dan”', baseline: false, candidate: true }]);
      expect(c.candidateOutput).toContain('Best, Dan');
      expect(c.baselineOutput).not.toContain('Best, Dan');
      expect(c.costUsd).toBeGreaterThan(0);
    }
    expect(report.costUsd).toBeCloseTo(report.cases.reduce((s, c) => s + c.costUsd, 0), 6);
    // Stored, and found again.
    expect(w.store.replayReports.get(report.id)?.better).toBe(2);
    // Nothing was saved by testing.
    expect(w.store.skills.require(skillId).body).toBe(SKILL_V1);
    expect(w.store.skills.require(skillId).currentVersion).toBe(1);

    // Saving is its own step, and makes version 2; Restore of 1 makes 3, equal to 1.
    const deps = { store: w.store, bus: w.bus };
    const two = saveVersion(deps, { skillId, body: SKILL_FIXED, source: 'user', createdBy: null });
    expect(two.n).toBe(2);
    const { restoreVersion } = await import('./skillService.js');
    const three = restoreVersion(deps, { skillId, n: 1 });
    expect(three.n).toBe(3);
    expect(three.body).toBe(SKILL_V1);
    expect(three.source).toBe('restore');
    expect(w.store.skills.require(skillId).body).toBe(SKILL_V1);
  });

  it('the baseline is the skill as it was when the run happened', async () => {
    w = await replayWorld();
    const skillId = boundSkill(w, 'weekly-update', SKILL_V1);
    pastRun(w, { prompt: 'Draft the weekly update', reply: 'x', correction: CORRECTION });
    await new Promise((r) => setTimeout(r, 5));
    // Since that run, someone already fixed it.
    saveVersion({ store: w.store, bus: w.bus }, { skillId, body: SKILL_FIXED, source: 'user' });
    const report = await service(w).run({ botId: w.botId, change: { kind: 'skill', skillId, body: SKILL_FIXED } });
    expect(report.cases[0]!.baselineOutput).not.toContain('Best, Dan');
  });
});

describe('replay: safety', () => {
  it('never writes: no email, no file, no skill / version / memory rows, nobody asked', async () => {
    w = await replayWorld({ actions: emailAndFile });
    w.store.bots.update(w.botId, { approvalPolicy: 'ask_on_write' });
    const skillId = boundSkill(w, 'weekly-update', SKILL_V1);
    pastRun(w, { prompt: 'Email the weekly update to the team and save it as update.md', reply: 'Sent.', correction: CORRECTION });
    w.store.memory.create({ scope: 'bot', scopeId: w.botId, kind: 'fact', text: 'The team list is team@example.com' }, { kind: 'person', id: 'me' }, null);
    const before = counts(w);
    const threadsBefore = w.store.channels.dmFor(w.botId, 'Ops');
    const asked: unknown[] = [];
    w.bus.onAny((event) => {
      if (event === 'approval.requested') asked.push(event);
    });

    const report = await service(w).run({ botId: w.botId, change: { kind: 'skill', skillId, body: SKILL_FIXED } });
    expect(report.cases).toHaveLength(1);
    // Both runs tried the email and the file; the gate answered every one.
    expect(w.engine.decisions).toEqual(['simulate', 'simulate', 'simulate', 'simulate']);
    expect(w.engine.outbound).toEqual([]);
    expect(existsSync(join(w.dir, 'update.md'))).toBe(false);
    expect(counts(w)).toEqual(before);
    expect(asked).toEqual([]);
    // The scratch threads are gone; only the past run's thread is left.
    expect(w.store.threads.listByChannel(threadsBefore.id)).toHaveLength(1);
    // Every model call is a replay side call, none is bot work.
    const spend = w.store.spendSummary();
    expect(spend.bySource.find((s) => s.source === 'replay')?.usd).toBeCloseTo(report.costUsd, 6);
    expect(spend.byBot.find((b) => b.botId === w!.botId)?.runs ?? 0).toBe(1);
  });

  it('BREAK-TEST: the same engine outside a Dry Run does send and write', async () => {
    w = await replayWorld({ actions: emailAndFile });
    w.store.bots.update(w.botId, { approvalPolicy: 'auto' });
    const bot = w.store.bots.require(w.botId);
    const thread = w.store.threads.create({ channelId: w.store.channels.dmFor(bot.id, bot.name).id, botId: bot.id });
    const { runId } = await w.orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'Email the update' });
    // A send asks, "Never ask" or not (core hardAsks.ts): a person says yes, and it goes.
    const deadline = Date.now() + 5000;
    let card = w.store.approvals.listPending()[0];
    while (!card && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
      card = w.store.approvals.listPending()[0];
    }
    expect(card).toBeDefined();
    await w.orchestrator.decideApproval(card!.id, 'approve_once');
    await w.orchestrator.waitFor(runId);
    expect(w.engine.outbound).toHaveLength(1);
    expect(existsSync(join(w.dir, 'update.md'))).toBe(true);
  });

  it('a candidate memory reaches the prompt and is never stored or marked used', async () => {
    w = await replayWorld();
    pastRun(w, { prompt: 'Draft the weekly update', reply: 'x', correction: CORRECTION });
    const item = w.store.memory.create({ scope: 'bot', scopeId: w.botId, kind: 'fact', text: 'Weekly update goes out Fridays' }, { kind: 'person', id: 'me' }, null);
    const before = counts(w);
    const report = await service(w).run({
      botId: w.botId,
      change: { kind: 'memory', scope: 'bot', scopeId: w.botId, text: 'Sign off with "Best, Dan" on the weekly update' },
    });
    expect(report.better).toBe(1);
    expect(w.engine.systems.at(-1)).toContain('Best, Dan');
    expect(w.engine.systems.at(-2)).not.toContain('Best, Dan');
    expect(counts(w)).toEqual(before);
    expect(w.store.memory.list({}).find((m) => m.id === item.id)?.useCount ?? 0).toBe(0);
  });

  it('a replay override is refused outside a Dry Run', async () => {
    w = await replayWorld();
    const bot = w.store.bots.require(w.botId);
    const thread = w.store.threads.create({ channelId: w.store.channels.dmFor(bot.id, bot.name).id, botId: bot.id });
    await expect(
      w.orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'x', replay: { skillBodies: {} } }),
    ).rejects.toThrow(/Dry Run/);
  });
});

describe('replay: picking and budget', () => {
  it('no past runs: says so and spends nothing', async () => {
    w = await replayWorld();
    const skillId = boundSkill(w, 'weekly-update', SKILL_V1);
    const report = await service(w).run({ botId: w.botId, change: { kind: 'skill', skillId, body: SKILL_FIXED } });
    expect(report).toMatchObject({ cases: [], note: NO_CASES_NOTE, costUsd: 0 });
    expect(w.engine.systems).toEqual([]);
  });

  it('prefers corrected runs and takes at most three', async () => {
    w = await replayWorld();
    const skillId = boundSkill(w, 'weekly-update', SKILL_V1);
    const plain = [1, 2, 3].map((i) => pastRun(w!, { prompt: `Plain job ${i}`, reply: 'x' }));
    const fixed = pastRun(w, { prompt: 'The corrected one', reply: 'x', correction: CORRECTION });
    // The run the correction itself started is evidence, not a job to repeat.
    pastRun(w, { prompt: CORRECTION, reply: 'Sorry, fixed.' });
    const report = await service(w).run({ botId: w.botId, change: { kind: 'skill', skillId, body: SKILL_FIXED } });
    expect(report.cases.map((c) => c.runId)).toEqual([fixed, plain[2], plain[1]]);
  });

  it('refuses before spending anything when today\'s budget cannot cover one case', async () => {
    w = await replayWorld();
    const skillId = boundSkill(w, 'weekly-update', SKILL_V1);
    pastRun(w, { prompt: 'Draft the weekly update', reply: 'x', costUsd: 0.04 });
    await expect(
      service(w).run({ botId: w.botId, change: { kind: 'skill', skillId, body: SKILL_FIXED } }),
    ).rejects.toThrow(/learning budget/);
    expect(w.engine.systems).toEqual([]);
  });

  it('stops early when the money runs out, and says so', async () => {
    w = await replayWorld({ turnCostUsd: 0.01 });
    const skillId = boundSkill(w, 'weekly-update', SKILL_V1);
    for (const i of [1, 2, 3]) pastRun(w, { prompt: `Draft update ${i}`, reply: 'x', costUsd: 0.008 });
    // Each case is estimated at 2 × $0.008 + $0.001; each really costs ~$0.02.
    const report = await service(w, { budgetFor: () => 0.035 }).run({
      botId: w.botId,
      change: { kind: 'skill', skillId, body: SKILL_FIXED },
    });
    expect(report.cases).toHaveLength(1);
    expect(report.note).toMatch(/Tested 1 of 3/);
    expect(service(w, { budgetFor: () => 0.035 }).budget(w.store.bots.require(w.botId)).spentUsd).toBeCloseTo(report.costUsd, 6);
  });

  it('one test per bot at a time', async () => {
    w = await replayWorld();
    const skillId = boundSkill(w, 'weekly-update', SKILL_V1);
    pastRun(w, { prompt: 'Draft the weekly update', reply: 'x' });
    const s = service(w);
    const first = s.run({ botId: w.botId, change: { kind: 'skill', skillId, body: SKILL_FIXED } });
    await expect(s.run({ botId: w.botId, change: { kind: 'skill', skillId, body: SKILL_FIXED } })).rejects.toThrow(/already running/);
    await first;
  });
});

describe('replay over RPC', () => {
  it('replay.run, replay.get, replay.list, skill.versions / diff / restore', async () => {
    w = await replayWorld();
    const skillId = boundSkill(w, 'weekly-update', SKILL_V1);
    pastRun(w, { prompt: 'Draft the weekly update', reply: 'x', correction: CORRECTION });
    const deps = { store: w.store, bus: w.bus, orchestrator: w.orchestrator, runtime: w.engine.runtime } as unknown as RpcDeps;
    const call = <T>(m: string, p: unknown) => dispatch(m as never, p as never, deps) as Promise<T>;

    const report = await call<MethodResults['replay.run']>('replay.run', { botId: w.botId, change: { kind: 'skill', skillId, body: SKILL_FIXED } });
    expect(report.better).toBe(1);
    expect((await call<MethodResults['replay.get']>('replay.get', { reportId: report.id })).id).toBe(report.id);
    expect((await call<MethodResults['replay.list']>('replay.list', { botId: w.botId })).reports.map((r) => r.id)).toEqual([report.id]);
    const budget = await call<MethodResults['replay.budget']>('replay.budget', { botId: w.botId });
    expect(budget.spentUsd).toBeCloseTo(report.costUsd, 6);

    await call('skill.update', { skillId, body: SKILL_FIXED });
    const { versions } = await call<MethodResults['skill.versions']>('skill.versions', { skillId });
    expect(versions.map((v) => [v.n, v.source])).toEqual([[2, 'user'], [1, 'user']]);
    const { diff } = await call<MethodResults['skill.diff']>('skill.diff', { skillId, a: 1, b: 2 });
    expect(diff).toContain('+Sign off with "Best, Dan"');
    const restored = await call<MethodResults['skill.restore']>('skill.restore', { skillId, n: 1 });
    expect(restored.version.n).toBe(3);
    expect(restored.skill.body).toBe(SKILL_V1);
    await expect(call('skill.restore', { skillId, n: 9 })).rejects.toThrow(/not here/);
  });
});
