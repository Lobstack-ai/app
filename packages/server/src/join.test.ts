import { afterEach, describe, expect, it } from 'vitest';
import type { Improvement } from '@harness/core';
import { boundSkill, pastRun, replayWorld, type ReplayWorld } from './__fixtures__/replayKit.js';
import { ImprovementService } from './improvements.js';
import { replayServiceFor } from './replay.js';
import { ReviewService } from './review.js';
import { dispatch, type RpcDeps } from './rpc.js';

/**
 * Bots that learn: the join of step 2 (review, the Improvements list) and
 * step 3 (skill versions, replay). A review may suggest a one-line skill edit;
 * it is tested by replay as soon as it is stored; Keep saves a version; Undo
 * restores the one before; and the result is on the card.
 */

const BODY = 'Write the weekly update as three short bullets.\nLead with what shipped.';
const FIX = 'Sign off with "Best, Brandon"';
const CORRECTION = 'No -- sign off with "Best, Brandon", like I asked.';

let w: ReplayWorld | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

/** A review that suggests the fix as a skill edit, citing the corrections it was shown. */
const reviewer = (skillLine: string) => (system: string, prompt: string): string | undefined => {
  if (!system.startsWith('You review')) return undefined;
  const skill = /### Skill (\S+) /.exec(prompt)?.[1];
  const evidence = [...prompt.matchAll(/Feedback (fbk_\w+)/g)].map((m) => m[1]);
  if (!skill) return '{"proposals":[]}';
  return JSON.stringify({
    proposals: [{ kind: 'skill_edit', scope: 'bot', target: skill, find: '', text: skillLine, rationale: 'Corrected the sign-off twice.', confidence: 0.8, evidence }],
  });
};

async function world(line = FIX) {
  const ww = await replayWorld({ side: reviewer(line) });
  const skillId = boundSkill(ww, 'weekly-update', BODY);
  const asked = /"([^"]+)"/.exec(line)?.[1];
  const correction = line === FIX ? CORRECTION : `No -- end with "${asked}" like I asked.`;
  pastRun(ww, { prompt: 'Draft the weekly update', reply: 'Here it is.', correction });
  pastRun(ww, { prompt: 'Draft this week’s update for the team', reply: 'Update below.', correction });
  const review = new ReviewService(ww.store, ww.bus, {
    runtime: ww.engine.runtime,
    sync: true,
    replay: (input) => replayServiceFor({ store: ww.store, orchestrator: ww.orchestrator, runtime: ww.engine.runtime }).run(input),
  });
  const improvements = new ImprovementService(ww.store, ww.bus);
  return { w: ww, skillId, review, improvements };
}

/** The review's suggestion, once its replay test is on the card. */
async function suggested(x: Awaited<ReturnType<typeof world>>): Promise<Improvement> {
  const out = await x.review.review(x.w.botId, { byPerson: true });
  expect(out.proposed).toBe(1);
  for (let i = 0; i < 100; i++) {
    const [imp] = x.w.store.improvements.list({ botId: x.w.botId, statuses: ['proposed'], kinds: ['skill_edit'] });
    if (imp?.replay) return imp;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('the suggestion was never tested');
}

describe('the join: a suggested skill edit', () => {
  it('is proposed by the review as a one-line edit and tested by replay straight away', async () => {
    const x = await world();
    w = x.w;
    const imp = await suggested(x);
    expect(imp).toMatchObject({ kind: 'skill_edit', targetId: x.skillId, beforeText: null, afterText: FIX });
    expect(imp.replay).toMatchObject({ better: 2, of: 2 });
    expect(w.store.replayReports.get(imp.replay!.reportId)?.better).toBe(2);
    // Testing changed nothing.
    expect(w.store.skills.require(x.skillId).currentVersion).toBe(1);
  });

  it('Keep saves a new version from the improvement; Undo restores the one before', async () => {
    const x = await world();
    w = x.w;
    const imp = await suggested(x);
    const kept = x.improvements.keep(imp.id);
    const skill = w.store.skills.require(x.skillId);
    expect(skill.body).toBe(`${BODY}\n${FIX}`);
    const v2 = w.store.skills.version(x.skillId, 2)!;
    expect(v2).toMatchObject({ source: 'improvement', improvementId: imp.id });
    expect(kept.appliedRef).toBe(v2.id);

    const undone = x.improvements.undo(imp.id);
    expect(undone.status).toBe('undone');
    const after = w.store.skills.require(x.skillId);
    expect(after.currentVersion).toBe(3);
    expect(after.body).toBe(BODY);
    expect(w.store.skills.version(x.skillId, 3)?.source).toBe('restore');
  });

  it('Undo refuses when the skill moved on since, rather than throw away a later change', async () => {
    const x = await world();
    w = x.w;
    const imp = await suggested(x);
    x.improvements.keep(imp.id);
    w.store.skills.edit(x.skillId, { body: `${BODY}\n${FIX}\nKeep it short.` });
    expect(() => x.improvements.undo(imp.id)).toThrow(/changed again after this/);
  });

  it('Keep refuses when the line it replaces is gone', async () => {
    const x = await world();
    w = x.w;
    const imp = w.store.improvements.propose({
      botId: w.botId, scope: 'bot', scopeId: w.botId, kind: 'skill_edit', targetId: x.skillId,
      beforeText: 'A line that is not there', afterText: FIX, evidence: [], confidence: 0.5, source: 'review',
    });
    expect(() => x.improvements.keep(imp.id)).toThrow(/skill changed since/);
    expect(w.store.skills.require(x.skillId).currentVersion).toBe(1);
  });

  it('is never kept by Keep all', async () => {
    const x = await world();
    w = x.w;
    const imp = await suggested(x);
    expect(x.improvements.keepAll(w.botId)).toEqual([]);
    expect(w.store.improvements.get(imp.id)?.status).toBe('proposed');
  });

  it('Test this change, for a lesson: the result goes on its card', async () => {
    const x = await world();
    w = x.w;
    const lesson = w.store.improvements.propose({
      botId: w.botId, scope: 'bot', scopeId: w.botId, kind: 'lesson', afterText: 'Sign off with "Best, Brandon" on the weekly update',
      evidence: [], confidence: 0.6, source: 'review',
    });
    const deps = { store: w.store, bus: w.bus, orchestrator: w.orchestrator, runtime: w.engine.runtime } as unknown as RpcDeps;
    const tested = (await dispatch('improvements.test', { id: lesson.id }, deps)) as Improvement;
    expect(tested.replay).toMatchObject({ better: 2, of: 2 });
  });

  it('replays count against the same daily budget as reviews', async () => {
    const x = await world();
    w = x.w;
    await suggested(x);
    const spent = x.review.spentToday(w.botId);
    const replay = w.store.usage.sideCostSince(w.botId, 'replay', '2000-01-01T00:00:00.000Z');
    expect(replay).toBeGreaterThan(0);
    expect(spent).toBeGreaterThan(replay);
  });
});

describe('eval (join): the kept version scores better in at least 4 of 5', () => {
  const CASES = [
    'Sign off with "Best, Brandon"',
    'Sign off with "Net 30 terms apply."',
    'Sign off with "Upgrading: restart the app."',
    'Sign off with "Blockers: none"',
    'Sign off with "Ticket closed"',
  ];
  it('five synthetic skill-correction cases', async () => {
    let wins = 0;
    for (const line of CASES) {
      const x = await world(line);
      w = x.w;
      const imp = await suggested(x);
      x.improvements.keep(imp.id);
      const report = w.store.replayReports.get(imp.replay!.reportId)!;
      if (report.better > report.worse && w.store.skills.require(x.skillId).body.includes(line)) wins++;
      await w.close();
      w = undefined;
    }
    console.log(`[eval] join: kept version better in ${wins} of ${CASES.length}`);
    expect(wins).toBeGreaterThanOrEqual(4);
  });
});
