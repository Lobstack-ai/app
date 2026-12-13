import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { BOT_TEMPLATES, BOT_TEMPLATE_GROUPS } from '@harness/core';
import { APPROVAL_POLICIES } from '../lib/policy.js';
import type { Skill } from '@harness/core';
import { botTemplate } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { Catalogue, FirstBot, FirstTask, Form, JobPicker, LabsNeed, Ready, fromTemplate, jobDraft, type Draft } from './FirstBot.js';
import { STARTER_JOBS, starterJob } from '../lib/starterJobs.js';
import type { Connector } from '@harness/core';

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
 * The first screen asks what you want help with, in a person's words, and
 * keeps the blank path and the whole catalogue one click away on the same
 * screen. What is tested here is what the screen SAYS on arrival.
 */
describe('the create-an-agent screen', () => {
  it('opens on what you want help with, with every starter job', () => {
    const html = render();
    expect(html).toContain('What do you want help with?');
    for (const job of STARTER_JOBS) expect(html, job.id).toContain(job.ask);
  });

  it('offers between six and eight jobs, not a wall', () => {
    expect(STARTER_JOBS.length).toBeGreaterThanOrEqual(6);
    expect(STARTER_JOBS.length).toBeLessThanOrEqual(8);
  });

  /*
   * The blank path must stay on the first screen. Hiding it behind the
   * templates is what once made the product look like it had four roles.
   */
  it('lets a person skip and start blank, from the first screen', () => {
    expect(render()).toContain('Start blank');
  });

  it('says how many written-up jobs there are rather than implying a few', () => {
    expect(render()).toContain(`See all ${BOT_TEMPLATES.length} jobs`);
  });

  it('says nothing is fixed before anything has been chosen', () => {
    expect(render()).toContain('Nothing is created until you say so');
  });

  it('names the three guided steps, and the first is the one you are on', () => {
    const html = render();
    expect(html).toMatch(/fsteps__step is-on"><span class="fsteps__n">1<\/span>Choose a job/);
    expect(html).toContain('Your agent');
    expect(html).toContain('First task');
  });

  it('opens straight on a job asked for from Home', () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    store.set({ ready: true, status: 'open', bots: [], view: { kind: 'first_bot', job: 'review-code' } });
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <FirstBot />
      </RuntimeProvider>,
    );
    expect(html).toContain('Meet Code review');
    expect(html).toContain('Next: its first task');
  });

  /* Plain words: the first-run screens never say "bot", "engine" or "MCP". */
  it('keeps jargon off the guided screens', () => {
    const job = STARTER_JOBS[0]!;
    const draft = jobDraft(job, [], [], []);
    const pages = [
      render(),
      wrap(<Ready job={job} draft={draft} taken={false} onPatch={() => {}} onNext={() => {}} onDetails={() => {}} onBack={() => {}} />),
      wrap(<FirstTask name="Pipeline" task={job.firstTask} busy={false} onTask={() => {}} onCreate={() => {}} onBack={() => {}} />),
    ];
    for (const html of pages) {
      const text = html.replace(/<[^>]+>/g, ' ');
      expect(text).not.toMatch(/\bbots?\b/i);
      expect(text).not.toMatch(/\bengine\b/i);
      expect(text).not.toMatch(/\bMCP\b/);
      expect(text).not.toMatch(/SKILL\.md/);
    }
  });
});

describe('a starter job, made into a ready agent', () => {
  const skill = (slug: string, id: string): Skill =>
    ({ id, slug, title: slug, description: '', body: '' }) as Skill;
  const conn = (kind: string, id: string): Connector => ({ id, kind, label: kind }) as Connector;

  it('drafts from the job’s own template, with its skills and schedule', () => {
    const job = starterJob('weekly-report')!;
    const draft = jobDraft(job, [skill('weekly-status-report', 'skl_w')], [], []);
    expect(draft.from?.id).toBe('weekly-report');
    expect(draft.skillIds).toEqual(['skl_w']);
    // Offered, never pre-ticked: an unattended schedule is the person's decision.
    expect(draft.scheduleOn).toBe(false);
  });

  it('picks a free name instead of meeting the person with "that name is taken"', () => {
    const job = starterJob('research-company')!;
    expect(jobDraft(job, [], [], ['Prospecting']).name).toBe('Prospecting 2');
    expect(jobDraft(job, [], [], ['Prospecting', 'prospecting 2']).name).toBe('Prospecting 3');
  });

  it('gives it the connector the job suggests when it is already connected', () => {
    const job = starterJob('review-code')!;
    expect(jobDraft(job, [], [conn('github', 'c_gh'), conn('slack', 'c_sl')], []).connectorIds).toEqual(['c_gh']);
  });

  it('suggests the connector, never requires it', () => {
    const job = starterJob('review-code')!;
    const html = wrap(
      <Ready job={job} draft={jobDraft(job, [], [], [])} taken={false} onPatch={() => {}} onNext={() => {}} onDetails={() => {}} onBack={() => {}} />,
    );
    /* The catalogue loads after mount, so here the section is simply absent:
       nothing on the page blocks the button on a connector. */
    expect(html).toContain('Next: its first task');
    expect(html).not.toMatch(/disabled=""[^>]*>Next: its first task/);
    expect(html).toContain('What it asks you first');
    expect(html).toContain('Posting review comments');
  });

  it('says a research job needs nothing connected', () => {
    const job = starterJob('research-company')!;
    const html = wrap(
      <Ready job={job} draft={jobDraft(job, [], [], [])} taken={false} onPatch={() => {}} onNext={() => {}} onDetails={() => {}} onBack={() => {}} />,
    );
    expect(html).toContain('Nothing to connect');
  });

  it('offers the first task ready to send, and a way to skip it', () => {
    const job = starterJob('sales-follow-up')!;
    const html = wrap(<FirstTask name="Pipeline" task={job.firstTask} busy={false} onTask={() => {}} onCreate={() => {}} onBack={() => {}} />);
    expect(html).toContain('[paste your notes]');
    expect(html).toContain('Create Pipeline and open this task');
    expect(html).toContain('Create without a task');
    expect(html).toContain('ready to send');
  });

  it('starts from the job list with a picker that has the blank path in it', () => {
    const html = wrap(<JobPicker onPick={() => {}} onBlank={() => {}} onBrowse={() => {}} />);
    expect(html.indexOf(STARTER_JOBS[0]!.ask)).toBeLessThan(html.indexOf('Start blank'));
  });

  it('offers a whole team only when it has somewhere to go', () => {
    expect(wrap(<JobPicker onPick={() => {}} onBlank={() => {}} onBrowse={() => {}} />)).not.toContain('Set up a whole team');
    const html = wrap(<JobPicker onPick={() => {}} onBlank={() => {}} onBrowse={() => {}} onTeam={() => {}} />);
    expect(html).toContain('Set up a whole team');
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
    for (const g of BOT_TEMPLATE_GROUPS) expect(html, g.id).toContain(g.title.replace(/&/g, '&amp;'));
    // Plain headings, the Apps & Skills window's words (Brandon, 2026-10-29).
    expect(BOT_TEMPLATE_GROUPS.map((g) => g.title)).toEqual(['Productivity', 'Sales & Marketing', 'Customer Support', 'Research', 'Finance', 'People & Legal', 'Code']);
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
    connectorIds: [],
    librarySlugs: [],
    scheduleOn: Boolean(t.schedule),
  };
}

const BLANK_DRAFT: Draft = {
  from: null,
  name: '',
  role: '',
  systemPrompt: '',
  approvalPolicy: 'ask_on_write',
  skillIds: [],
  connectorIds: [],
  librarySlugs: [],
  scheduleOn: false,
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
    expect(html).toContain('Starting from “Repo Watcher”');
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
    expect(html).toContain('There is already an agent called Triage');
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
      currentVersion: 1,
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

/**
 * A template starting a bot with the skills its job needs.
 *
 * This used to be `skillIds: []` unconditionally, which is the reason four
 * starter skills shipped in every workspace attached to nothing.
 */
describe('a template’s skills, resolved against this workspace', () => {
  const skill = (slug: string, id: string): Skill =>
    ({ id, slug, title: slug, description: '', body: '' }) as Skill;

  it('ticks the starter skills the template asks for', () => {
    const draft = fromTemplate(botTemplate('pr-review')!, [
      skill('code-review', 'skl_a'),
      skill('commit-message', 'skl_b'),
      skill('release-notes', 'skl_c'),
    ]);
    expect(draft.skillIds).toEqual(['skl_a', 'skl_b']);
    /* And not the one it did not ask for -- a skill bound to a bot with no use
       for it is billed on every turn of every run. */
    expect(draft.skillIds).not.toContain('skl_c');
  });

  it('skips a slug this workspace does not have, rather than failing', () => {
    /* A workspace can have removed a starter skill. A template quietly wanting
       one more than it gets beats a create screen that will not open. */
    const draft = fromTemplate(botTemplate('pr-review')!, [skill('code-review', 'skl_a')]);
    expect(draft.skillIds).toEqual(['skl_a']);
  });

  it('gives a blank-slate template nothing', () => {
    expect(fromTemplate(botTemplate('research')!, [skill('code-review', 'skl_a')]).skillIds).toEqual(
      [],
    );
  });

  it('gives every template card its own mark', () => {
    /*
     * These passed `name` and no `id`, and with no id BotSigil renders its
     * neutral placeholder -- so all of them showed the same generic tile and the
     * grid was a wall of identical marks. Keyed on the template's id, each has
     * its own character.
     */
    const html = renderToStaticMarkup(
      <Catalogue onPick={() => undefined} onBack={() => undefined} />,
    );
    expect(html).not.toContain('sigil--blank');
    /* Each card is Lob with a tip chosen from the template id (2026-12-02),
       and no per-agent hue is written inline. */
    expect(html).not.toMatch(/--bot-\d+/);
    const faces = new Set([...html.matchAll(/data-face="([a-z]+)"/g)].map((m) => m[1]));
    expect(faces.size).toBeGreaterThan(3);
    /* A job template's card shows the face its agent will wear. */
    expect(faces.has('headset')).toBe(true);
    expect(faces.has('glasses')).toBe(true);
  });
});

describe('a job that needs a Labs feature', () => {
  it('the x402 Payments Agent says how to give it a wallet, and to turn Agent Payments on when it is off', () => {
    expect(botTemplate('x402-payments')?.labs).toBe('payments');
    const off = renderToStaticMarkup(<LabsNeed need="payments" on={false} />);
    expect(off).toContain('Settings › Advanced › Early features');
    expect(off).toContain('Wallet');
    const on = renderToStaticMarkup(<LabsNeed need="payments" on />);
    expect(on).not.toContain('Early features');
    expect(on).toContain('create its wallet');
  });
});

describe('a template, made into a whole agent', () => {
  const skill = (slug: string, id: string): Skill =>
    ({ id, slug, title: slug, description: '', body: '' }) as Skill;
  const conn = (kind: string, id: string): Connector => ({ id, kind, label: kind }) as Connector;

  it('gives it every connected connector the job names, and nothing else', () => {
    const draft = fromTemplate(botTemplate('launch-distributor')!, [], [
      conn('typefully', 'c_typ'),
      conn('telegram', 'c_tel'),
      conn('postgres', 'c_pg'),
    ]);
    expect(draft.connectorIds).toEqual(['c_typ', 'c_tel']);
  });

  it('matches a hosted connector to the kind a template names', () => {
    const draft = fromTemplate(botTemplate('pipeline')!, [], [conn('notion-hosted', 'c_n')]);
    expect(draft.connectorIds).toEqual(['c_n']);
  });

  it('adds the skills this workspace does not have from the library', () => {
    const draft = fromTemplate(botTemplate('launch-distributor')!, [skill('utm-link-set', 'skl_u')]);
    expect(draft.skillIds).toEqual(['skl_u']);
    expect(draft.librarySlugs).toEqual(['channel-adapt-post', 'distribution-receipt']);
  });

  it('never pre-ticks a schedule: the person turns it on', () => {
    expect(fromTemplate(botTemplate('weekly-report')!, []).scheduleOn).toBe(false);
    expect(fromTemplate(botTemplate('pr-review')!, []).scheduleOn).toBe(false);
  });

  it('shows when it runs and what it always asks, before the button', () => {
    const html = form(fromTemplate(botTemplate('weekly-report')!, []));
    expect(html).toContain('When it runs');
    expect(html).toContain('Every Friday at 4pm');
    expect(html).toContain('What it asks you first');
    expect(html).toContain('even Never ask');
    expect(html).toContain('Posting the report anywhere but its own thread');
  });

  it('lists library skills it will add even in a workspace with none', () => {
    const html = form(fromTemplate(botTemplate('counsel')!, []));
    expect(html).toContain('Skills it starts with');
    expect(html).toContain('added from the library');
  });
});
