import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, MethodName, MethodParams, MethodResults, ModelDescriptor, ProviderView } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import type { Transport } from '../client/transport.js';
import { accountRows, agentRows, withCopilotMerged } from '../lib/runtimes.js';
import { AgentDetail, RuntimeList, SetupSaid } from './RuntimeList.js';
import { terminalState } from '../lib/terminalState.js';

/*
 * Brandon, 0.11.30 on Windows: "doesn't actually let me set up any of the
 * other agents/runtimes". A runtime's row now carries its own setup: install,
 * sign in, look again, then give it to an agent. Walked here from a row that
 * isn't installed to an agent running on it, with the daemon faked.
 */

const PROVIDER = {
  engine: 'lobstack',
  configured: 'lobstack',
  locked: false,
  lobstack: { hasKey: true, keyHint: '7c1e', baseUrl: '' },
  byok: { hasKey: false, keyHint: '', baseUrl: '', vendor: 'openai' },
} as unknown as ProviderView;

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

const ADA: Bot = {
  id: 'bot_a',
  workspaceId: 'ws',
  name: 'Ada',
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

/** The daemon, faked: what `runtimes.setup` and `bot.update` would answer, with every request written down. */
class FakeDaemon implements Transport {
  readonly url = 'fake://';
  readonly calls: string[] = [];
  models: ModelDescriptor[] = [agent('claude-code', 'Claude Code', { ownAccountVendor: 'Anthropic', notInstalled: true, installsOnFirstUse: true, installSizeMb: 440 })];
  bot: Bot = { ...ADA };

  async request<M extends MethodName>(method: M, params: MethodParams[M]): Promise<MethodResults[M]> {
    const p = params as Record<string, unknown>;
    this.calls.push(`${method} ${JSON.stringify(params)}`);
    if (method === 'runtimes.setup') {
      if (p.action === 'install') this.models = this.models.map(({ notInstalled: _n, installsOnFirstUse: _f, installSizeMb: _s, ...m }) => m);
      const message = p.action === 'install' ? 'Claude Code is installed. Sign in next, or just use it: it asks you to sign in the first time.' : 'Finish signing in to Claude Code in the terminal panel.';
      return { ok: true, state: p.action === 'sign_in' ? 'signing_in' : 'ready', message, models: this.models } as MethodResults[M];
    }
    if (method === 'bot.update') {
      this.bot = { ...this.bot, ...(p.patch as Partial<Bot>) };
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

function setup() {
  const store = new Store();
  const daemon = new FakeDaemon();
  const actions = new Actions(store, daemon);
  store.set({
    ready: true,
    status: 'open',
    engine: 'lobstack',
    auth: { authenticated: true, method: 'lobstack', detail: '' },
    provider: PROVIDER,
    models: daemon.models,
    bots: [ADA],
  });
  const render = (node: JSX.Element): string =>
    renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport: daemon }}>{node}</RuntimeProvider>).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const row = (id: string) => agentRows(store.getSnapshot().models).find((r) => r.id === id)!;
  return { store, daemon, actions, render, row };
}

describe('setting up a runtime from its row', () => {
  it('walks Claude Code from not installed to installed to signing in to running an agent', async () => {
    const { store, daemon, actions, render, row } = setup();

    // 1. The row says it isn't here, and offers to install it -- something to press, not a promise.
    expect(row('acp:claude-code').status).toBe('not_installed');
    let text = render(<AgentDetail row={row('acp:claude-code')} />);
    expect(text).toContain('Not on this computer yet. Lobstack can install it for you (about 440 MB).');
    expect(text).toContain('Install…');
    expect(text).not.toContain('Sign in');

    // 2. Install (the gold Install in the row's confirm step calls this).
    const installed = await actions.setupRuntime('acp:claude-code', 'install');
    expect(installed).toMatchObject({ ok: true, state: 'ready' });
    expect(daemon.calls[0]).toBe('runtimes.setup {"runtime":"acp:claude-code","action":"install"}');
    // The models came back with it: the row is ready at once.
    expect(row('acp:claude-code').status).toBeNull();
    text = render(<AgentDetail row={row('acp:claude-code')} />);
    expect(text).toContain('Sign in');
    expect(text).toContain('Check again');
    expect(text).not.toContain('Install…');

    // 3. Sign in.
    expect(await actions.setupRuntime('acp:claude-code', 'sign_in')).toMatchObject({ ok: true, state: 'signing_in' });

    // 4. Use it for an agent.
    expect(render(<AgentDetail row={row('acp:claude-code')} />)).toContain('No agent runs on it yet');
    await actions.updateBot('bot_a', { runtime: 'acp:claude-code' });
    expect(daemon.calls.at(-1)).toBe('bot.update {"botId":"bot_a","patch":{"runtime":"acp:claude-code"}}');
    expect(store.getSnapshot().bots[0]?.runtime).toBe('acp:claude-code');
    expect(render(<AgentDetail row={row('acp:claude-code')} />)).toContain('Runs Ada');
  });

  it('one Lobstack can’t install: a link to get it, and Check again', () => {
    const { store, render, row } = setup();
    store.set({ models: [agent('hermes', 'Hermes Agent', { notInstalled: true, installUrl: 'https://hermes-agent.nousresearch.com' })] });
    const text = render(<AgentDetail row={row('acp:hermes')} />);
    expect(text).toContain('Get Hermes');
    expect(text).toContain('Check again');
    expect(text).not.toContain('Install…');
  });

  it('Hermes, which Lobstack installs with the computer’s Python: plain words about its own model account', async () => {
    const { store, render, row } = setup();
    store.set({ models: [agent('hermes', 'Hermes Agent', { notInstalled: true, installsOnFirstUse: true, installSizeMb: 165 })] });
    expect(row('acp:hermes')).toMatchObject({ line: 'Runs on your own model account' });
    let text = render(<AgentDetail row={row('acp:hermes')} />);
    expect(text).toContain('Lobstack can install it for you (about 165 MB)');
    expect(text).toContain('Install…');
    store.set({ models: [agent('hermes', 'Hermes Agent', { agentProblem: { kind: 'sign_in', reason: 'Needs setting up.' } })] });
    text = render(<AgentDetail row={row('acp:hermes')} />);
    expect(text).toContain('It needs you to choose the model account it runs on.');
    expect(text).toContain('Set up');
    expect(text).not.toContain('Sign in');
    // In preview, said as Hermes asks: never that it asks before everything.
    expect(text).toContain('In preview: it asks before it edits a file, but runs some commands without asking.');
    expect(row('acp:hermes').preview).toBe(true);
    expect(text).not.toContain('It asks before it changes anything');
  });

  it('a failed setup says why, in red, with nothing else claimed', async () => {
    const { daemon, actions } = setup();
    daemon.request = async () => {
      throw new Error('Installing Claude Code didn’t finish: npm ERR! network.');
    };
    expect(await actions.setupRuntime('acp:claude-code', 'install')).toEqual({ ok: false, state: 'error', message: 'Installing Claude Code didn’t finish: npm ERR! network.' });
  });
});

describe('a press is never nothing (Brandon, 0.11.32 on Windows: “I press Sign in and nothing works”)', () => {
  it('ROOT CAUSE: a sign-in in the terminal panel closes Settings and brings the panel up on that terminal', async () => {
    const { store, daemon, actions } = setup();
    terminalState.hide();
    store.openSettings('ai');
    expect(store.getSnapshot().settings).not.toBeNull();
    daemon.request = (async () => ({ ok: true, state: 'signing_in', message: 'Finish signing in to Claude Code in the terminal that opened.', terminalId: 'term_abc', models: daemon.models })) as never;
    const r = await actions.setupRuntime('acp:claude-code', 'sign_in');
    expect(r).toMatchObject({ state: 'signing_in', terminalId: 'term_abc' });
    expect(store.getSnapshot().settings).toBeNull();
    expect(terminalState.get()).toMatchObject({ open: true, active: 'term_abc' });
    expect(store.getSnapshot().toasts.at(-1)?.message).toContain('in the terminal that opened');
    terminalState.hide();
  });

  it('a failure says why and offers Copy details', () => {
    const { render } = setup();
    const text = render(<SetupSaid name="Claude Code" said={{ ok: false, state: 'error', message: 'Claude Code couldn’t start: boom', detail: 'Lobstack: sign in for claude-code on win32 x64' }} />);
    expect(text).toContain('Claude Code couldn’t start: boom');
    expect(text).toContain('Copy details');
    // A plain success has nothing to copy.
    expect(render(<SetupSaid name="Codex" said={{ ok: true, state: 'ready', message: 'Signed in to Codex.' }} />)).not.toContain('Copy details');
  });
});

describe('one GitHub Copilot', () => {
  const models = [agent('copilot', 'GitHub Copilot', { ownAccountVendor: 'GitHub', notInstalled: true, installsOnFirstUse: true, installSizeMb: 210 }), agent('codex', 'Codex')];
  const accounts = accountRows({ engine: 'lobstack', auth: { authenticated: true, method: 'lobstack', detail: '' }, provider: PROVIDER });

  it('is one row: the account, with its program behind it, and no second "Copilot agent"', () => {
    const merged = withCopilotMerged(accounts, agentRows(models));
    expect(merged.agents.map((r) => r.id)).toEqual(['acp:codex']);
    const copilot = merged.accounts.find((r) => r.id === 'copilot')!;
    expect(copilot).toMatchObject({ name: 'GitHub Copilot', status: 'not_installed', agent: { id: 'acp:copilot', installSizeMb: 210 } });
  });

  it('the list shows GitHub Copilot once', () => {
    const { store, render } = setup();
    store.set({ models, engine: 'copilot', provider: { ...PROVIDER, engine: 'copilot', configured: 'copilot' } as ProviderView });
    const text = render(<RuntimeList />);
    // The default sentence, then the name and its line once: the account row; no second row for the program.
    expect(text).toContain('Your agents run on GitHub Copilot.');
    expect(text.match(/GitHub Copilot/g)).toHaveLength(3);
    expect(text).toContain('GitHub Copilot Uses your GitHub Copilot plan');
    expect(text).not.toContain('Copilot agent');
  });

  it('an agent set to Copilot’s program the old way still names it GitHub Copilot', () => {
    expect(agentRows(models).find((r) => r.id === 'acp:copilot')?.name).toBe('GitHub Copilot');
  });
});
