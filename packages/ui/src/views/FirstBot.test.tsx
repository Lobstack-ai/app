import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { BOT_TEMPLATES, BOT_TEMPLATE_GROUPS } from '@harness/core';
import { APPROVAL_POLICIES } from '../lib/policy.js';
import type { Skill } from '@harness/core';
import { botTemplate } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { Catalogue, FirstBot, Form, type Draft } from './FirstBot.js';

function render(): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', bots: [], view: { kind: 'first_bot' } });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <FirstBot />
    </RuntimeProvider>,
  );
}

/**
 * The reported bug was not that custom bots were impossible -- they were
 * always possible -- but that the screen read as a list of roles to choose
 * from. So what is tested here is what the screen SAYS on arrival.
 */
describe('the create-a-bot screen', () => {
  it('opens on a choice, not on a list of templates', () => {
    const html = render();
    expect(html).toContain('Describe it yourself');
    expect(html).toContain('Start from a written-up job');
    // None of the template names is on the first screen: the catalogue is
    // behind the second card, which is what stops a dozen briefs reading as
    // a dozen fixed roles.
    expect(html).not.toContain('Repo watcher');
    expect(html).not.toContain(BOT_TEMPLATE_GROUPS[0]!.title);
  });

  /*
   * Order is the whole fix. "Describe it yourself" being second would put the
   * blank path after the templates again, which is the arrangement that made
   * the product look like it had four roles.
   */
  it('puts the blank path first', () => {
    const html = render();
    expect(html.indexOf('Describe it yourself')).toBeLessThan(
      html.indexOf('Start from a written-up job'),
    );
  });

  it('says how many written-up jobs there are rather than implying a few', () => {
    expect(render()).toContain(`Browse ${BOT_TEMPLATES.length} of them`);
  });

  /*
   * The old screen's closing note promised that everything is editable. It is
   * still the most important sentence on the page, because it is the one that
   * contradicts "these are the four kinds of bot".
   */
  it('says nothing is fixed before anything has been chosen', () => {
    const html = render();
    expect(html).toContain('Nothing is created until you press the button');
    expect(html).toContain('Nothing here is a type it is stuck with');
  });
});

/* ------------------------------------------------------------------ */

function wrap(node: JSX.Element, skills: Skill[] = []): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', bots: [], skills, view: { kind: 'first_bot' } });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>,
  );
}

describe('the template catalogue, once it has been asked for', () => {
  it('puts every group heading on the page with its templates under it', () => {
    const html = wrap(<Catalogue onPick={() => {}} onBack={() => {}} />);
    for (const g of BOT_TEMPLATE_GROUPS) expect(html, g.id).toContain(g.title);
    for (const t of BOT_TEMPLATES) expect(html, t.id).toContain(t.blurb);
  });

  /* The way back out, so choosing to browse is not a one-way door. */
  it('still offers the blank path from inside the list', () => {
    const html = wrap(<Catalogue onPick={() => {}} onBack={() => {}} />);
    expect(html).toContain('Or describe your own instead');
  });
});

function draftOf(id: string): Draft {
  const t = botTemplate(id)!;
  return {
    from: t,
    name: t.name,
    role: t.role,
    systemPrompt: t.systemPrompt,
    approvalPolicy: t.approvalPolicy,
    skillIds: [],
  };
}

const BLANK_DRAFT: Draft = {
  from: null,
  name: '',
  role: '',
  systemPrompt: '',
  approvalPolicy: 'ask_on_write',
  skillIds: [],
};

function form(draft: Draft, taken = false, skills: Skill[] = []): string {
  return wrap(
    <Form
      draft={draft}
      taken={taken}
      busy={false}
      onPatch={() => {}}
      onCreate={() => {}}
      onBack={() => {}}
    />,
    skills,
  );
}

describe('the form that actually makes the bot', () => {
  it('fills itself in from a template and says which one', () => {
    const html = form(draftOf('repo-watcher'));
    expect(html).toContain('Starting from “Repo watcher”');
    expect(html).toContain('never push to the default branch');
  });

  it('starts from nothing when nothing was chosen, and says that too', () => {
    const html = form(BLANK_DRAFT);
    expect(html).toContain('Starting from nothing.');
    // A blank form is not an empty one: the placeholder is the brief.
    expect(html).toContain('when it should come back to you');
  });

  /*
   * Every seeded workspace already has a bot called Triage, so the template
   * most people open first collides. Caught here rather than by the daemon,
   * which would answer CONFLICT after the form had been filled in.
   */
  it('says a name is taken instead of letting the daemon refuse it', () => {
    const html = form(draftOf('triage'), true);
    expect(html).toContain('There is already a bot called Triage');
    expect(html).toContain('disabled=""');
  });

  it('offers the approval policy here, because the page promised rope', () => {
    const html = form(BLANK_DRAFT);
    expect(html).toContain('How much rope');
    for (const p of APPROVAL_POLICIES) expect(html, p.value).toContain(p.label);
  });

  /*
   * `bot.create` declares `skillIds` and, until this branch, threw them away.
   * The checkboxes only became worth offering once it stopped.
   */
  it('lets skills be attached before the bot exists', () => {
    const skill: Skill = {
      id: 'sk_1',
      workspaceId: 'ws',
      slug: 'close-the-books',
      title: 'Closing the books',
      description: 'Use at month end.',
      body: '# Close',
      version: '1.0.0',
      author: '',
      license: '',
      category: '',
      tags: [],
      source: 'paste',
      sourcePath: null,
      sourceThreadId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const html = form(BLANK_DRAFT, false, [skill]);
    expect(html).toContain('Skills it starts with');
    expect(html).toContain('Closing the books');
  });

  it('offers no skills section when the workspace has no skills', () => {
    expect(form(BLANK_DRAFT)).not.toContain('Skills it starts with');
  });
});
