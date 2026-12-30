import { describe, expect, it } from 'vitest';
import type { Bot, BotPresence, Connector, Repo } from './domain.js';
import type { ModelDescriptor } from './runtime.js';
import { botReadiness, readinessLevel, type ReadinessInput } from './readiness.js';

const NOW = '2026-09-27T00:00:00.000Z';

function bot(over: Partial<Bot> = {}): Bot {
  return {
    id: 'bot_1',
    workspaceId: 'ws_1',
    name: 'Ada',
    role: 'engineer',
    systemPrompt: '',
    profileMd: '',
    modelPolicy: { primary: 'gpt-5', light: 'gpt-5-mini' },
    connectorIds: [],
    skillIds: [],
    approvalPolicy: 'ask_on_write',
    budgetUsd: 0,
    repoId: null,
    billTo: null,
    avatar: null,
    archived: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

const MODELS: ModelDescriptor[] = [
  {
    id: 'gpt-5',
    name: 'GPT-5',
    tier: 'balanced',
    inputUsdPerMTok: 1,
    outputUsdPerMTok: 1,
    cachedInputUsdPerMTok: 0,
  },
];

function repo(over: Partial<Repo> = {}): Repo {
  return {
    id: 'repo_1',
    workspaceId: 'ws_1',
    name: 'app',
    kind: 'clone',
    remoteUrl: 'https://github.com/acme/app',
    defaultBranch: 'main',
    credentialKey: null,
    networkAllow: null,
    state: 'ready',
    error: null,
    lastFetchedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  } as Repo;
}

function connector(over: Partial<Connector> = {}): Connector {
  return {
    id: 'con_1',
    workspaceId: 'ws_1',
    kind: 'github',
    label: 'GitHub',
    transport: 'stdio',
    configJson: '{}',
    credentialRef: 'connector:con_1',
    status: 'ready',
    statusMessage: null,
    checkOutcome: 'reachable',
    checkedAt: NOW,
    createdAt: NOW,
    ...over,
  };
}

function input(over: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    bot: bot(),
    auth: { authenticated: true, method: 'byok', detail: 'OpenAI, key ••••9zzz' },
    models: MODELS,
    repos: [],
    connectors: [],
    presence: undefined,
    ...over,
  };
}

const byKey = (items: ReturnType<typeof botReadiness>, key: string) => items.find((i) => i.key === key);

describe('botReadiness', () => {
  it('is all green for a signed-in bot with a real model and nothing else bound', () => {
    const items = botReadiness(input());
    expect(items.map((i) => i.key)).toEqual(['engine', 'model']);
    expect(readinessLevel(items)).toBe('ok');
    expect(byKey(items, 'model')?.detail).toBe('GPT-5');
  });

  it('blocks on an engine that is not signed in, and points at the engine settings', () => {
    const items = botReadiness(
      input({ auth: { authenticated: false, method: 'none', detail: 'Sign in to GitHub Copilot.' } }),
    );
    const engine = byKey(items, 'engine')!;
    expect(engine.level).toBe('block');
    expect(engine.detail).toBe('Sign in to GitHub Copilot.');
    expect(engine.fix).toEqual({ kind: 'engine' });
    expect(engine.fixLabel).toBeTruthy();
    expect(readinessLevel(items)).toBe('block');
  });

  it('is content with a plan or a model of the person’s own, logged in to Lobstack or not', () => {
    const auth = { authenticated: false, method: 'none' as const, detail: 'Not logged in to Lobstack yet.' };
    expect(byKey(botReadiness(input({ auth, paidBy: 'Your Claude plan' })), 'engine')).toMatchObject({ level: 'ok', detail: 'Your Claude plan', fix: null });
    expect(byKey(botReadiness(input({ auth, paidBy: null })), 'engine')?.level).toBe('block');
  });

  it('warns on a model the engine does not offer, but not when the list is unknown', () => {
    const off = botReadiness(input({ bot: bot({ modelPolicy: { primary: 'nope', light: 'x' } }) }));
    expect(byKey(off, 'model')?.level).toBe('warn');
    const unknown = botReadiness(input({ models: [], bot: bot({ modelPolicy: { primary: 'nope', light: 'x' } }) }));
    expect(byKey(unknown, 'model')?.level).toBe('ok');
  });

  it('reports the bound repo by state', () => {
    const r = repo();
    expect(byKey(botReadiness(input({ bot: bot({ repoId: r.id }), repos: [r] })), 'repo')?.level).toBe('ok');
    expect(
      byKey(botReadiness(input({ bot: bot({ repoId: r.id }), repos: [repo({ state: 'cloning' })] })), 'repo')
        ?.level,
    ).toBe('warn');
    const broken = byKey(
      botReadiness(
        input({ bot: bot({ repoId: r.id }), repos: [repo({ state: 'error', error: 'fatal: auth\nmore' })] }),
      ),
      'repo',
    )!;
    expect(broken.level).toBe('block');
    expect(broken.detail).toContain('fatal: auth');
    expect(broken.detail).not.toContain('more');
    expect(broken.fix).toEqual({ kind: 'repo', repoId: r.id });
    // A binding to a repo that no longer exists is a block, not silence.
    expect(byKey(botReadiness(input({ bot: bot({ repoId: 'repo_gone' }) })), 'repo')?.level).toBe('block');
  });

  it('does not call a repository removed before the list has arrived', () => {
    // The cold-start bug: a bound bot, and no list yet. Unknown, not gone.
    const waiting = byKey(botReadiness(input({ bot: bot({ repoId: 'repo_1' }), repos: null })), 'repo')!;
    expect(waiting.level).toBe('warn');
    expect(waiting.detail).toBe('Still checking the repository.');
    expect(waiting.fix).toBeNull();
    // Once it has arrived, a repository really missing from it is removed.
    const gone = byKey(botReadiness(input({ bot: bot({ repoId: 'repo_1' }), repos: [] })), 'repo')!;
    expect(gone.detail).toBe('The repository this agent was given has been removed.');
  });

  it('gives each bound connector its own line, by its last check', () => {
    const cons = [
      connector({ id: 'a', checkOutcome: 'reachable' }),
      connector({ id: 'b', checkOutcome: 'auth_failed' }),
      connector({ id: 'c', checkOutcome: null }),
      connector({ id: 'd', status: 'unconfigured', checkOutcome: null }),
      connector({ id: 'unbound', checkOutcome: 'auth_failed' }),
    ];
    const items = botReadiness(input({ bot: bot({ connectorIds: ['a', 'b', 'c', 'd', 'gone'] }), connectors: cons }));
    expect(byKey(items, 'connector:a')?.level).toBe('ok');
    expect(byKey(items, 'connector:b')?.level).toBe('block');
    expect(byKey(items, 'connector:c')?.level).toBe('warn');
    expect(byKey(items, 'connector:d')?.level).toBe('block');
    // Only bound connectors, and a removed one is not reported.
    expect(byKey(items, 'connector:unbound')).toBeUndefined();
    expect(byKey(items, 'connector:gone')).toBeUndefined();
    expect(byKey(items, 'connector:b')?.fix).toEqual({ kind: 'connector', connectorId: 'b' });
  });

  it('blocks when the budget has paused the bot', () => {
    const presence: BotPresence = {
      botId: 'bot_1',
      state: 'idle',
      pendingApprovals: 0,
      activeRuns: 0,
      spendMtdUsd: 5,
      budgetPaused: true,
    } as BotPresence;
    const items = botReadiness(input({ bot: bot({ budgetUsd: 5 }), presence }));
    expect(byKey(items, 'budget')?.level).toBe('block');
    expect(byKey(items, 'budget')?.detail).toContain('$5.00');
  });

  it('never offers a button without words, or words without a button', () => {
    const items = botReadiness(
      input({
        auth: { authenticated: false, method: 'none', detail: '' },
        bot: bot({ repoId: 'x', connectorIds: ['b'] }),
        connectors: [connector({ id: 'b', checkOutcome: 'unreachable' })],
      }),
    );
    for (const i of items) expect(i.fix === null).toBe(i.fixLabel === null);
  });
});
