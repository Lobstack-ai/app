import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SKILL_CATEGORY_LABELS, STARTER_SKILLS } from '@harness/core';
import { Actions } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { SkillShelves } from './Skills.js';

async function setup() {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  return { store, transport, actions };
}

describe('the skill library', () => {
  it('shelves every starter by category, and says which are already here', async () => {
    const { store, actions } = await setup();
    const entries = (await actions.skillLibrary())!;
    expect(entries).toHaveLength(STARTER_SKILLS.length);

    const have = new Set(store.getSnapshot().skills.map((s) => s.slug));
    const html = renderToStaticMarkup(
      <SkillShelves entries={entries} have={have} adding={null} onAdd={() => undefined} />,
    );
    for (const label of Object.values(SKILL_CATEGORY_LABELS)) expect(html).toContain(label.replace(/&/g, '&amp;'));
    // The fixture workspace has a release-notes skill from a folder, so that
    // card reads Added and nothing else does.
    expect(html).toContain('aria-label="Release notes from merged work added"');
    expect(html).toContain('aria-label="Add Decision memo"');
    expect(html.match(/>Added</g)?.length).toBe(1);
  });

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
