import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, MethodName, MethodParams, MethodResults, ModelDescriptor, ProviderView } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import type { Transport } from '../client/transport.js';
import { runRuntime, workChoices, workName, workPlan, workspaceRuntime } from '../lib/runtimes.js';
import { chooseWork, WorkChip, WorkMenuItems } from './WhoDoesTheWork.js';
import { RuntimeList } from './RuntimeList.js';

/*
 * "Who does the work" (approved design, 2026-12-15): the chip left of Send,
 * the menu it opens, and what choosing does -- the agent's own runtime, and
 * the setup flow for one that is not ready.
 */

const agent = (id: string, name: string, extra: Partial<ModelDescriptor> = {}): ModelDescriptor => ({
  id: `acp:${id}`,
  name: `${name} (your login)`,
  tier: 'balanced',
  inputUsdPerMTok: 0,
  outputUsdPerMTok: 0,
  cachedInputUsdPerMTok: 0,
  outsideAgent: true,
  ...extra,
});

const CATALOGUE: ModelDescriptor[] = [
  agent('claude-code', 'Claude Code', { ownAccountVendor: 'Anthropic' }),
  agent('codex', 'Codex', { agentProblem: { kind: 'sign_in', reason: 'Needs you to sign in.' } }),
  agent('gemini', 'Gemini', { notInstalled: true, installSizeMb: 100 }),
  agent('copilot', 'GitHub Copilot', { notInstalled: true, installSizeMb: 210 }),
  agent('hermes', 'Hermes Agent', { notInstalled: true, installUrl: 'https://hermes-agent.nousresearch.com' }),
];

const PROVIDER = {
  engine: 'lobstack',
  configured: 'lobstack',
  locked: false,
  lobstack: { hasKey: true, keyHint: '7c1e', baseUrl: '' },
  byok: { hasKey: false, keyHint: '', baseUrl: '', vendor: 'openai' },
} as unknown as ProviderView;

const LEDGER: Bot = {
  id: 'bot_ledger',
  workspaceId: 'ws',
  name: 'Ledger',
  role: '',
  systemPrompt: '',
  profileMd: '',
  modelPolicy: { primary: 'auto', light: 'auto' },
  connectorIds: [],
  skillIds: [],
  approvalPolicy: 'ask_on_write',
  budgetUsd: 20,
  repoId: null,
  billTo: null,
  avatar: null,
  archived: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

class FakeDaemon implements Transport {
  readonly url = 'fake://';
  readonly calls: string[] = [];
  bot: Bot = { ...LEDGER };
  async request<M extends MethodName>(method: M, params: MethodParams[M]): Promise<MethodResults[M]> {
    this.calls.push(`${method} ${JSON.stringify(params)}`);
    if (method === 'bot.update') {
      this.bot = { ...this.bot, ...((params as { patch: Partial<Bot> }).patch) };
      return this.bot as MethodResults[M];
    }
    throw new Error(`not faked: ${method}`);
  }
  on(): () => void {
    return () => undefined;
  }
  onOpen(): () => void {
    return () => undefined;
  }
  onStatus(): () => void {
    return () => undefined;
  }
  status(): 'open' {
    return 'open';
  }
  retry(): void {}
  close(): void {}
}

function setup(bot: Bot = LEDGER) {
  const store = new Store();
  const daemon = new FakeDaemon();
  daemon.bot = bot;
  const actions = new Actions(store, daemon);
  store.set({ ready: true, status: 'open', engine: 'lobstack', provider: PROVIDER, models: CATALOGUE, bots: [bot] });
  const render = (node: JSX.Element): string =>
    renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport: daemon }}>{node}</RuntimeProvider>);
  return { store, daemon, actions, render };
}

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('the menu’s runtimes', () => {
  it('Lobstack first, then the outside agents the catalogue offers, in the design’s order and words', () => {
    const rows = workChoices(CATALOGUE, 'lobstack');
    expect(rows.map((r) => [r.name, r.line])).toEqual([
      ['Lobstack', 'Picks the right model for each job · Through Lobstack · pay as you go'],
      ['Claude', 'Anthropic’s coding agent · Runs on your Claude plan'],
      ['Codex', 'OpenAI’s coding agent · Runs on your ChatGPT plan'],
      ['Copilot', 'GitHub’s coding agent · Runs on your GitHub plan'],
      ['Hermes', 'Nous Research’s open agent · Preview · Runs on your own model account'],
    ]);
    // The workspace's own is the agent's runtime left unset; the others are its own.
    expect(rows.map((r) => r.runtime)).toEqual([null, 'acp:claude-code', 'acp:codex', 'acp:copilot', 'acp:hermes']);
  });

  it('only what the catalogue offers: an agent it does not list is not in the menu', () => {
    expect(workChoices([agent('codex', 'Codex')], 'lobstack').map((r) => r.name)).toEqual(['Lobstack', 'Codex']);
  });

  it('one that is not installed or not signed in goes through its setup', () => {
    const rows = Object.fromEntries(workChoices(CATALOGUE, 'lobstack').map((r) => [r.name, r.needsSetup]));
    expect(rows).toEqual({ Lobstack: false, Claude: false, Codex: true, Copilot: true, Hermes: true });
  });

  it('an agent already on one the menu does not name still sees it, ticked', () => {
    const rows = workChoices(CATALOGUE, 'lobstack', 'acp:gemini');
    expect(rows.map((r) => r.name)).toContain('Gemini');
  });

  it('a workspace on GitHub Copilot offers that as its own, not Lobstack', () => {
    expect(workChoices(CATALOGUE, 'copilot')[0]).toMatchObject({ runtime: null, name: 'GitHub Copilot' });
    expect(workspaceRuntime('mock', { configured: 'copilot' } as ProviderView)).toBe('copilot');
  });
});

describe('the chip and its menu', () => {
  it('sits in the composer showing what this agent runs on', () => {
    const { render } = setup({ ...LEDGER, runtime: 'acp:claude-code' });
    const html = render(<WorkChip bot={{ ...LEDGER, runtime: 'acp:claude-code' }} />);
    expect(html).toContain('aria-label="Who does the work: Claude"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(text(html)).toBe('Claude');
  });

  it('opened: the title, the promise, a row each with the current one ticked, and the way to set up more', () => {
    const { render } = setup();
    const html = render(<WorkMenuItems choices={workChoices(CATALOGUE, 'lobstack')} current={null} onChoose={() => undefined} onMore={() => undefined} />);
    const t = text(html);
    expect(t).toContain('Who does the work');
    expect(t).toContain('Every one asks before changing anything and leaves a receipt.');
    expect(t).toContain('Set up more in Settings → Runtime');
    expect(html.match(/role="menuitemradio"/g)).toHaveLength(5);
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-checked="true" class="work__row is-on">.*Lobstack/);
    // No jargon on screen.
    expect(t).not.toMatch(/\b(CLI|ACP|engine|runtime adapter)\b/i);
  });
});

describe('choosing who does the work', () => {
  it('sets the agent’s own runtime, the same setting as its About tab', async () => {
    const { store, daemon, actions } = setup();
    const claude = workChoices(CATALOGUE, 'lobstack')[1]!;
    await chooseWork(actions, LEDGER, claude);
    expect(daemon.calls).toEqual(['bot.update {"botId":"bot_ledger","patch":{"runtime":"acp:claude-code"}}']);
    expect(store.getSnapshot().bots[0]?.runtime).toBe('acp:claude-code');
    expect(store.getSnapshot().settings).toBeNull();
  });

  it('back to Lobstack clears it to the workspace’s', async () => {
    const { daemon, actions } = setup({ ...LEDGER, runtime: 'acp:codex' });
    await chooseWork(actions, { ...LEDGER, runtime: 'acp:codex' }, workChoices(CATALOGUE, 'lobstack')[0]!);
    expect(daemon.calls).toEqual(['bot.update {"botId":"bot_ledger","patch":{"runtime":null}}']);
  });

  it('the one already in use changes nothing', async () => {
    const { daemon, actions } = setup();
    await chooseWork(actions, LEDGER, workChoices(CATALOGUE, 'lobstack')[0]!);
    expect(daemon.calls).toEqual([]);
  });

  it('one that needs signing in opens its own setup in Settings › Runtime instead of failing', async () => {
    const { store, actions, render } = setup();
    const codex = workChoices(CATALOGUE, 'lobstack').find((r) => r.name === 'Codex')!;
    await chooseWork(actions, LEDGER, codex);
    expect(store.getSnapshot().settings).toEqual({ section: 'runtime', anchor: 'runtime-codex' });
    // Settings › Runtime opens on that row, with its sign-in.
    const t = text(render(<RuntimeList />));
    expect(t).toContain('It needs you to sign in.');
    expect(t).toContain('Sign in');
  });
});

describe('the plan a run was paid from', () => {
  it('Lobstack bills in dollars; outside agents run on the person’s own plan', () => {
    expect(workPlan(null, 'lobstack')).toBeNull();
    expect(workPlan('acp:claude-code', 'lobstack')).toBe('Claude plan');
    expect(workPlan('acp:codex', 'lobstack')).toBe('ChatGPT plan');
    expect(workPlan('acp:copilot', 'lobstack')).toBe('GitHub plan');
    expect(workPlan('acp:hermes', 'lobstack')).toBe('Your own account');
    expect(workPlan(null, 'copilot')).toBe('GitHub plan');
  });

  it('a run is on what its steps say, not what the agent is set to now', () => {
    expect(runRuntime([{ model: 'acp:codex' }], null)).toBe('acp:codex');
    expect(runRuntime([{ model: 'claude-sonnet-5' }], 'acp:codex')).toBeNull();
    expect(runRuntime([{ model: null }], 'acp:hermes')).toBe('acp:hermes');
    expect(workName('acp:claude-code', CATALOGUE, 'lobstack')).toBe('Claude');
  });
});
