import { describe, expect, it } from 'vitest';
import { Actions } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';

async function setup() {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  return { store, transport, actions };
}

describe('the skill library', () => {
  it('adds one into the store, once, however many times it is pressed', async () => {
    const { store, actions } = await setup();
    const count = store.getSnapshot().skills.length;
    const first = await actions.addSkillFromLibrary('inbox-triage');
    const again = await actions.addSkillFromLibrary('inbox-triage');
    expect(first?.slug).toBe('inbox-triage');
    expect(again?.id).toBe(first?.id);
    const slugs = store.getSnapshot().skills.map((s) => s.slug);
    expect(slugs).toHaveLength(count + 1);
    expect(slugs.filter((s) => s === 'inbox-triage')).toHaveLength(1);

    const lib = (await actions.skillLibrary())!;
    expect(lib.find((e) => e.slug === 'inbox-triage')?.installed).toBe(true);
  });

  it('refuses a slug the library does not have', async () => {
    const { store, actions } = await setup();
    const count = store.getSnapshot().skills.length;
    expect(await actions.addSkillFromLibrary('not-a-skill')).toBeNull();
    expect(store.getSnapshot().skills).toHaveLength(count);
  });
});
