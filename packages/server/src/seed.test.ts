import { describe, expect, it } from 'vitest';
import { openStore } from '@harness/store';
import { SEED_SKILL_SLUGS, SEED_TEMPLATE_IDS } from '@harness/core';
import { EventBus } from './bus.js';
import { seedIfEmpty } from './seed.js';

/*
 * The daemon opens new workspaces with `agents: false`, so a new person starts
 * at "What do you want help with?": the job-first first run and simple mode only
 * appear on a workspace with no agents, and three seeded agents hid both.
 */
describe('seeding a new workspace', () => {
  it('without agents: the starter skills only, no agents and no #general', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'Test' });
    expect(seedIfEmpty(store, new EventBus(), { agents: false })).toBe(true);
    expect(store.bots.list({ includeArchived: true })).toHaveLength(0);
    expect(store.channels.list().filter((c) => c.kind === 'channel')).toHaveLength(0);
    expect(store.skills.list().map((s) => s.slug).sort()).toEqual([...SEED_SKILL_SLUGS].sort());
    store.close();
  });

  it('without agents: deleted starter skills are not put back on the next open', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'Test' });
    seedIfEmpty(store, new EventBus(), { agents: false });
    const [first] = store.skills.list();
    store.skills.remove(first!.id);
    expect(seedIfEmpty(store, new EventBus(), { agents: false })).toBe(false);
    expect(store.skills.bySlug(first!.slug)).toBeUndefined();
    store.close();
  });

  it('with agents (the old default, kept for tests and `pnpm seed`): three agents and #general', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'Test' });
    expect(seedIfEmpty(store, new EventBus())).toBe(true);
    expect(store.bots.list()).toHaveLength(SEED_TEMPLATE_IDS.length);
    expect(store.channels.list().some((c) => c.kind === 'channel' && c.name === 'general')).toBe(true);
    store.close();
  });
});
