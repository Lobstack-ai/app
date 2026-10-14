import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Channel, Skill } from '@harness/core';
import { MODEL_CATALOG } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { Drawer } from './Drawer.js';

function bot(id: string, name: string): Bot {
  return {
    id,
    workspaceId: 'ws',
    name,
    role: '',
    systemPrompt: '',
    profileMd: '',
    modelPolicy: { primary: 'claude-sonnet-5', light: 'gpt-5.6-luna' },
    connectorIds: [],
    skillIds: [],
    approvalPolicy: 'ask_on_write',
    budgetUsd: 20,
    repoId: null,
    billTo: null,
    avatar: null,
    archived: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function render(memberBotIds: string[]): string {
  const channel: Channel = {
    id: 'ch_x',
    workspaceId: 'ws',
    kind: 'channel',
    name: 'incidents',
    memberBotIds,
    archived: false,
    createdAt: new Date().toISOString(),
  };
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({
    ready: true,
    status: 'open',
    bots: [bot('bot_a', 'Ada'), bot('bot_b', 'Iris')],
    channels: [channel],
    drawer: { kind: 'channel', channelId: channel.id },
  });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <Drawer />
    </RuntimeProvider>,
  );
}

describe('the channel drawer', () => {
  it('offers every bot, ticked according to membership', () => {
    const html = render(['bot_a', 'bot_b']);
    expect(html).toContain('#incidents');
    expect(html).toContain('2 agents in it');
    expect(html).toContain('Ada');
    expect(html).toContain('Iris');
    expect((html.match(/type="checkbox" checked=""/g) ?? []).length).toBe(2);
  });

  /* The checkbox is not decoration, so the copy says what it decides. */
  it('says what being in the channel is worth', () => {
    const html = render(['bot_a']);
    expect(html).toContain('@mention');
    expect(html).toContain('answered by nobody');
  });

  /*
   * `channel.update` would accept an empty member list -- the daemon has no
   * opinion -- and the result would be a channel nobody can be reached in, for
   * good, because no method deletes one. So the last member is held.
   */
  it('will not let the last member be removed', () => {
    const html = render(['bot_a']);
    expect(html).toContain('The last member stays.');
    expect(html).toContain('disabled="" checked=""');
  });
});

/* ------------------------------------------------------------------ */

function skill(id: string, title: string): Skill {
  return {
    id,
    workspaceId: 'ws',
    slug: title.toLowerCase(),
    title,
    description: 'Use at month end.',
    body: '# Do the thing',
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
}

function renderBot(patch: Partial<Bot> = {}, skills: Skill[] = []): string {
  const subject: Bot = { ...bot('bot_a', 'Ada'), ...patch };
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({
    ready: true,
    status: 'open',
    bots: [subject],
    skills,
    // The real catalogue: the model pickers read tier and price off it, and a
    // hand-rolled descriptor is one field behind the domain type by lunchtime.
    models: MODEL_CATALOG,
    drawer: { kind: 'bot', botId: subject.id },
  });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <Drawer />
    </RuntimeProvider>,
  );
}

/**
 * The profile used to be a settings form: "Instructions", "Memory" and, four
 * sections further down, "Skills". Nothing said the three were one activity,
 * or that they are concatenated into one prompt in a fixed order, so there was
 * nowhere on screen to do the thing a user calls teaching the bot their job.
 */
describe('training a bot from its profile', () => {
  it('gathers the three things that persist under one heading', () => {
    const html = renderBot({}, [skill('sk_1', 'Closing the books')]);
    const training = html.indexOf('Training');
    expect(training).toBeGreaterThan(-1);
    for (const block of ['Standing instructions', 'Skills', 'What it has learned']) {
      expect(html.indexOf(block), block).toBeGreaterThan(training);
    }
  });

  /* The order on screen is the order in the prompt, and it says so. */
  it('says when the text is read, and in what order', () => {
    const html = renderBot();
    expect(html).toContain('read at the start of every conversation');
    expect(html.indexOf('Standing instructions')).toBeLessThan(
      html.indexOf('What it has learned'),
    );
  });

  /*
   * The honest claim. "Train your agent" invites the reading that this is
   * fine-tuning, and it is not: it changes what the model is told, every turn.
   */
  it('does not let the word training imply a model is being trained', () => {
    expect(renderBot()).toContain('does not train a model');
  });

  it('shows what the bot wrote down about you, one line at a time', () => {
    const html = renderBot({ profileMd: '- prefers metric units\n- ships on Thursdays' });
    expect(html).toContain('prefers metric units');
    expect(html).toContain('ships on Thursdays');
    expect(html).toContain('2 lines');
    // Each is removable on its own, which a single textarea cannot offer.
    expect(html).toContain('Forget: prefers metric units');
  });

  it('explains where the lines come from when there are none yet', () => {
    const html = renderBot({ profileMd: '' });
    expect(html).toContain('remember');
    expect(html).toContain('Write one');
  });

  /*
   * The skills a bot has come first, each with its "when to use this" line in
   * view (it was a tooltip), and the rest are one press away under Add Skills
   * rather than a column of every skill in the workspace.
   */
  it('shows the skills the bot has, with when to use each, inside training', () => {
    const html = renderBot({ skillIds: ['sk_1'] }, [skill('sk_1', 'Closing the books'), skill('sk_2', 'Payroll')]);
    expect(html).toContain('Closing the books');
    expect(html).toContain('Use at month end.');
    expect(html).toContain('aria-label="Remove Closing the books"');
    // Not attached, so not listed until Add Skills is pressed.
    expect(html).not.toContain('Payroll');
    expect(html).toContain('Add Skills');
  });

  it('says when a bot has no skills, and still offers to add one', () => {
    const html = renderBot({ skillIds: [] }, [skill('sk_1', 'Closing the books')]);
    expect(html).toContain('No skills on this agent yet');
    expect(html).toContain('Add Skills');
  });
});

describe('the bot drawer, models', () => {
  function renderBot(engine: string): string {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    store.set({
      ready: true,
      status: 'open',
      engine,
      bots: [bot('bot_a', 'Ada')],
      drawer: { kind: 'bot', botId: 'bot_a' },
    });
    return renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <Drawer />
      </RuntimeProvider>,
    );
  }

  /*
   * Light and Heavy are what Quick and Deep use, on an engine that takes a
   * model per message. On Copilot nothing would use them, and a control that
   * can be changed and changes nothing is a control that lies, so there they
   * render disabled and say why.
   */
  it('makes Light and Heavy live for the thinking dial, with a default', () => {
    const html = renderBot('lobstack');
    const triggers = html.match(/<button[^>]*class="sel[^"]*"[^>]*>/g) ?? [];
    expect(triggers.find((t) => t.includes('aria-label="Light model, used by Quick'))).not.toContain('disabled');
    expect(triggers.find((t) => t.includes('aria-label="Heavy model, used by Deep'))).not.toContain('disabled');
    expect(html).toContain('Thinking by default');
  });

  it('shows Light and Heavy as unused on Copilot, and says why', () => {
    const html = renderBot('copilot');
    const triggers = html.match(/<button[^>]*class="sel[^"]*"[^>]*>/g) ?? [];
    expect(triggers.find((t) => t.includes('aria-label="Light model:'))).toContain('disabled');
    expect(triggers.find((t) => t.includes('aria-label="Heavy model:'))).toContain('disabled');
    expect(html).toContain('Every run uses the primary model');
    expect(html).not.toContain('Thinking by default');
  });
});

/* docs/specs/trust-ux.md: one clear place for trust. */
describe('the Learning section reads as one thing', () => {
  it('runs in the order a person acts: suggestions, without asking, how it is doing, settings', () => {
    const html = renderBot();
    const at = (s: string): number => html.indexOf(s);
    expect(at('Lobstack notices what you approve')).toBeGreaterThan(at('id="bot-learning"'));
    expect(at('How it’s doing')).toBeGreaterThan(at('Lobstack notices what you approve'));
    expect(at('Suggest what to remember after work')).toBeGreaterThan(at('How it’s doing'));
    expect(html).toContain('with no Save needed');
  });

  it('shows no Save bar until something in the profile changed', () => {
    const html = renderBot();
    expect(html).not.toContain('drawer__foot');
    expect(html).not.toContain('Unsaved changes');
  });
});
