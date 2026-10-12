import { afterEach, describe, expect, it } from 'vitest';
import { STARTER_SKILLS } from '@harness/core';
import { replayWorld, type ReplayWorld } from './__fixtures__/replayKit.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { buildSkillTools } from './skillTools.js';
import { listVersions, saveVersion } from './skillService.js';

/**
 * Skill history through the doors people and bots actually use (bots that
 * learn, step 3). The store appends the versions (store/src/skillVersions.test.ts);
 * this holds every save path to it, and says who made each version.
 */

let w: ReplayWorld | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

function rpc(world: ReplayWorld) {
  const deps = { store: world.store, bus: world.bus, orchestrator: world.orchestrator, runtime: world.engine.runtime } as unknown as RpcDeps;
  return <T>(m: string, p: unknown) => dispatch(m as never, p as never, deps) as Promise<T>;
}

describe('every save path writes a version', () => {
  it('paste, editor save, a bot\'s save_skill, the library install', async () => {
    w = await replayWorld();
    const call = rpc(w);
    const { skill } = await call<{ skill: { id: string } }>('skill.add', {
      text: '---\nname: briefing\ndescription: Morning briefing\n---\nKeep it short.',
    });
    await call('skill.update', { skillId: skill.id, body: 'Keep it short. Lead with the calendar.' });

    const tools = new Map(buildSkillTools({ store: w.store, bus: w.bus, botId: w.botId }).map((t) => [t.name, t] as const));
    await tools.get('save_skill')!.handler({
      name: 'briefing',
      title: 'briefing',
      description: 'Morning briefing',
      body: 'Keep it short. Lead with the calendar. End with the weather.',
    });

    expect(listVersions(w, skill.id).map((v) => [v.n, v.source, v.createdBy])).toEqual([
      [3, 'distill', w.botId],
      [2, 'user', null],
      [1, 'user', null],
    ]);

    const slug = STARTER_SKILLS[0]!.slug;
    const seeded = w.store.skills.bySlug(slug);
    if (seeded) w.store.skills.remove(seeded.id);
    const added = await call<{ skill: { id: string } }>('skill.addFromLibrary', { slug });
    expect(listVersions(w, added.skill.id).map((v) => [v.n, v.source])).toEqual([[1, 'import']]);
  });

  it('an identical save is a no-op that returns the current version', async () => {
    w = await replayWorld();
    const { skill } = w.store.skills.upsert({ slug: 'x', title: 'x', description: 'd', body: 'b', version: '', author: '', license: '', category: '', tags: [], source: 'paste' });
    const deps = { store: w.store, bus: w.bus };
    const v = saveVersion(deps, { skillId: skill.id, body: 'b', source: 'user' });
    expect(v.n).toBe(1);
    expect(listVersions(w, skill.id)).toHaveLength(1);
  });

  it('saves at the same moment do not share a number', async () => {
    w = await replayWorld();
    const call = rpc(w);
    const { skill } = w.store.skills.upsert({ slug: 'x', title: 'x', description: 'd', body: 'b0', version: '', author: '', license: '', category: '', tags: [], source: 'paste' });
    await Promise.all([1, 2, 3, 4, 5].map((i) => call('skill.update', { skillId: skill.id, body: `b${i}` })));
    const ns = listVersions(w, skill.id).map((v) => v.n);
    expect(ns).toEqual([6, 5, 4, 3, 2, 1]);
    expect(w.store.skills.require(skill.id).currentVersion).toBe(6);
  });

  it('a body over the limit is refused, and history is unchanged', async () => {
    w = await replayWorld();
    const { skill } = w.store.skills.upsert({ slug: 'x', title: 'x', description: 'd', body: 'b', version: '', author: '', license: '', category: '', tags: [], source: 'paste' });
    expect(() => saveVersion({ store: w!.store, bus: w!.bus }, { skillId: skill.id, body: 'x'.repeat(70_000), source: 'user' })).toThrow(/at most/);
    expect(listVersions(w, skill.id)).toHaveLength(1);
  });
});
