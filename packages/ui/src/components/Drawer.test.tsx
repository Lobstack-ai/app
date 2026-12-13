import { CHANNEL_TEAM_DEFAULTS } from '@harness/core';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Channel, ModelDescriptor, Skill } from '@harness/core';
import { MODEL_CATALOG } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store, type BotFocus } from '../state/store.js';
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
    ...CHANNEL_TEAM_DEFAULTS,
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
    expect(html).toContain('Incidents');
    expect(html).not.toContain('#incidents');
    expect(html).toContain('2 agents on it');
    expect(html).toContain('Ada');
    expect(html).toContain('Iris');
    expect((html.match(/type="checkbox" checked=""/g) ?? []).length).toBe(2);
  });

  /* The checkbox is not decoration, so the copy says what it decides. */
  it('says what being on the team is worth', () => {
    const html = render(['bot_a']);
    expect(html).toContain('Who’s on this team');
    expect(html).toContain('does not see this team at all');
  });

  /*
   * `channel.update` would accept an empty member list -- the daemon has no
   * opinion -- and the result would be a channel nobody can be reached in, for
   * good, because no method deletes one. So the last member is held.
   */
  it('will not let the last member be removed', () => {
    const html = render(['bot_a']);
    expect(html).toContain('The last agent stays');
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

function renderBot(patch: Partial<Bot> = {}, skills: Skill[] = [], focus?: BotFocus): string {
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
    // `focus` opens the tab that holds it (A-25); none is About.
    drawer: { kind: 'bot', botId: subject.id, ...(focus ? { focus } : {}) },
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
  /* A-25: what you tell it is on About, under Instructions; what it has
     learned is on Brain, beside the rest of what it knows. */
  it('puts the brief and the skills under Instructions, on About', () => {
    const html = renderBot({}, [skill('sk_1', 'Closing the books')]);
    const instructions = html.indexOf('>Instructions<');
    expect(instructions).toBeGreaterThan(-1);
    expect(html).not.toContain('>Training<');
    for (const block of ['Standing instructions', 'Skills']) {
      expect(html.indexOf(block), block).toBeGreaterThan(instructions);
    }
    expect(html).not.toContain('>What it has learned<');
  });

  /* The order on screen is the order in the prompt, and it says so. */
  it('says when the text is read, and that what it learned comes after', () => {
    const html = renderBot();
    expect(html).toContain('Read at the start of every conversation, before what it has learned (Brain)');
    expect(renderBot({}, [], 'learning')).toContain('>What it has learned<');
  });

  /*
   * The honest claim. "Train your agent" invites the reading that this is
   * fine-tuning, and it is not: it changes what the model is told, every turn.
   */
  it('does not let the word training imply a model is being trained', () => {
    expect(renderBot()).toContain('does not train a model');
  });

  it('shows what the bot wrote down about you, one line at a time', () => {
    const html = renderBot({ profileMd: '- prefers metric units\n- ships on Thursdays' }, [], 'learning');
    expect(html).toContain('prefers metric units');
    expect(html).toContain('ships on Thursdays');
    expect(html).toContain('2 lines');
    // Each is removable on its own, which a single textarea cannot offer.
    expect(html).toContain('Forget: prefers metric units');
  });

  it('explains where the lines come from when there are none yet', () => {
    const html = renderBot({ profileMd: '' }, [], 'learning');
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
  const CATALOGUE: ModelDescriptor[] = [
    { id: 'auto', name: 'Nex 1', tier: 'balanced', inputUsdPerMTok: 0, outputUsdPerMTok: 0, cachedInputUsdPerMTok: 0, router: true },
    { id: 'claude-opus-5', name: 'Claude Opus 5', tier: 'heavy', inputUsdPerMTok: 5, outputUsdPerMTok: 25, cachedInputUsdPerMTok: 0.5 },
    { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', tier: 'balanced', inputUsdPerMTok: 2, outputUsdPerMTok: 10, cachedInputUsdPerMTok: 0.2 },
    { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', tier: 'light', inputUsdPerMTok: 0.2, outputUsdPerMTok: 1.2, cachedInputUsdPerMTok: 0.02 },
  ];
  function renderBot(engine: string, patch: Partial<Bot> = {}): string {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    store.set({
      ready: true,
      status: 'open',
      engine,
      models: engine === 'lobstack' ? CATALOGUE : CATALOGUE.slice(1),
      bots: [{ ...bot('bot_a', 'Ada'), ...patch }],
      drawer: { kind: 'bot', botId: 'bot_a', focus: 'model' },
    });
    return renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <Drawer />
      </RuntimeProvider>,
    );
  }
  const radio = (html: string, label: string): string => {
    const at = html.indexOf(`<span class="radio__label">${label}</span>`);
    return html.slice(html.lastIndexOf('<label', at), at);
  };

  it('offers three plain choices instead of primary and light', () => {
    const html = renderBot('lobstack');
    expect(html).toContain('Cheapest that can do it');
    expect(html).toContain('Best quality');
    expect(html).toContain('A specific model');
    expect(radio(html, 'Cheapest that can do it')).not.toContain('disabled');
    // An agent that never chose reads as what its policy amounts to.
    expect(radio(html, 'A specific model')).toContain('checked');
    expect(html).not.toMatch(/>Primary<|>Light ·|>Heavy ·/);
    // Main, Fast and Thorough stay, folded under Advanced.
    expect(html).toContain('Advanced');
    expect(html).toContain('Main, Fast and Thorough models');
    expect(html).toContain('Thinking by default');
  });

  it('says Best is a ceiling on the Gateway, and names the model', () => {
    const html = renderBot('lobstack', { routing: { preset: 'best' }, modelPolicy: { primary: 'claude-opus-5', light: 'gpt-5.6-luna', heavy: 'claude-opus-5' } });
    expect(radio(html, 'Best quality')).toContain('checked');
    expect(html).toContain('Claude Opus 5, the best model on offer.');
    expect(html).toContain('The Gateway treats a named model as the most it may use');
  });

  it('switches Cheapest off on Copilot and on your own key, and says why', () => {
    const copilot = renderBot('copilot');
    expect(radio(copilot, 'Cheapest that can do it')).toContain('disabled');
    expect(copilot).toContain('Copilot answers with the model it is given');
    expect(copilot).toContain('Every run uses the Main model');
    expect(copilot).not.toContain('Thinking by default');
    const byok = renderBot('byok');
    expect(radio(byok, 'Cheapest that can do it')).toContain('disabled');
    expect(byok).toContain('Your own key talks to one company directly');
  });
});

/* docs/specs/trust-ux.md: one clear place for trust. */
describe('the Learning section reads as one thing', () => {
  it('runs in the order a person acts: suggestions, without asking, then settings', () => {
    const html = renderBot({}, [], 'learning');
    const at = (s: string): number => html.indexOf(s);
    expect(at('id="bot-learning"')).toBeGreaterThan(-1);
    expect(at('Lobstack notices what you approve')).toBeGreaterThan(at('id="bot-learning"'));
    expect(at('Suggest what to remember after work')).toBeGreaterThan(at('Lobstack notices what you approve'));
    expect(html).toContain('with no Save needed');
    // How it is doing is a record, so it is on Activity (A-25), not here.
    expect(html).not.toContain('How it’s doing');
    expect(renderBot({}, [], 'performance')).toContain('How it’s doing');
  });

  it('shows no Save bar until something in the profile changed', () => {
    const html = renderBot();
    expect(html).not.toContain('drawer__foot');
    expect(html).not.toContain('Unsaved changes');
  });
});

describe('the agent’s details: Notifications (UX 19)', () => {
  it('has its own switch, on About', () => {
    const html = renderBot();
    expect(html).toContain('id="bot-notifications"');
    expect(html).toContain('Notify me about Ada');
  });
});

describe('four tabs, not sixteen sections (UX sweep A-25)', () => {
  it('opens on About, with the four tabs named', () => {
    const html = renderBot();
    for (const t of ['About', 'Permissions', 'Brain', 'Activity']) expect(html).toContain(`>${t}</button>`);
    expect(html).toMatch(/class="drawer__tab is-on" aria-current="page">About</);
    expect(html).toContain('>Identity<');
    expect(html).not.toContain('id="bot-approvals"');
  });

  it('a fix opens the tab that holds it', () => {
    expect(renderBot({}, [], 'approvals')).toContain('id="bot-approvals"');
    expect(renderBot({}, [], 'repo')).toContain('id="bot-repo"');
    expect(renderBot({}, [], 'model')).toContain('id="bot-model"');
    expect(renderBot({}, [], 'budget')).toContain('>Budget<');
    expect(renderBot({}, [], 'performance')).toContain('id="bot-performance"');
  });

  it('every section is on exactly one tab', () => {
    const ids = ['about', 'approvals', 'model', 'budget'].map((f) =>
      [...renderBot({}, [], f === 'about' ? undefined : (f as BotFocus)).matchAll(/class="sect-title">([^<]+)</g)].map((m) => m[1]),
    );
    const all = ids.flat();
    expect(new Set(all).size).toBe(all.length);
  });
});
