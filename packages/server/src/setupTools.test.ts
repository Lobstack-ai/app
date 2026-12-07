import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AgentRuntime, Approval, RuntimeSession, StartSessionSpec } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { configHoldsToken, RepoManager } from './git.js';
import { Orchestrator } from './orchestrator.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { selfCheckFor } from './selfCheck.js';
import { bindRepoForBot, buildSetupTools, cloneTokenFor, parseRepoRef, SetupRefusal } from './setupTools.js';
import { memoryVault } from './vault.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'setup-'));
  dirs.push(d);
  return d;
};
const gitOk = (() => {
  try {
    execFileSync('git', ['--version']);
    return true;
  } catch {
    return false;
  }
})();

describe('the clone token never stays on disk', () => {
  it('finds a token, or an x-access-token remote, in .git/config', () => {
    const d = tmp();
    mkdirSync(join(d, '.git'));
    writeFileSync(join(d, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/a/b\n');
    expect(configHoldsToken(d, 'ghp_secret123456')).toBe(false);
    writeFileSync(join(d, '.git', 'config'), '[remote "origin"]\n\turl = https://x-access-token:ghp_secret123456@github.com/a/b\n');
    expect(configHoldsToken(d, 'ghp_secret123456')).toBe(true);
    expect(configHoldsToken(d, null)).toBe(false);
  });
});

describe('parseRepoRef', () => {
  it('reads owner/name, github.com/owner/name and https addresses', () => {
    expect(parseRepoRef('Lobstack-ai/app')).toEqual({ url: 'https://github.com/Lobstack-ai/app', owner: 'Lobstack-ai', name: 'app' });
    expect(parseRepoRef('github.com/Lobstack-ai/app.git').url).toBe('https://github.com/Lobstack-ai/app');
    expect(parseRepoRef('https://github.com/Lobstack-ai/app/').url).toBe('https://github.com/Lobstack-ai/app');
    expect(parseRepoRef('https://gitlab.com/acme/site.git')).toMatchObject({ owner: 'acme', name: 'site' });
    expect(parseRepoRef('github.com/Lobstack-ai/app/tree/main').url).toBe('https://github.com/Lobstack-ai/app');
    expect(parseRepoRef('https://gitlab.com/group/sub/repo')).toEqual({ url: 'https://gitlab.com/group/sub/repo', owner: 'group/sub', name: 'repo' });
  });
  it('refuses ssh, credentials in the address, and nonsense', () => {
    expect(() => parseRepoRef('git@github.com:a/b.git')).toThrow(SetupRefusal);
    expect(() => parseRepoRef('https://x:y@github.com/a/b')).toThrow(/credential/);
    expect(() => parseRepoRef('lob bot')).toThrow(SetupRefusal);
    expect(() => parseRepoRef('')).toThrow(/Say which repository/);
    expect(() => parseRepoRef('owner/..')).toThrow(SetupRefusal);
  });
});

describe('request_repo_binding: bind and copy, with the connected GitHub account', () => {
  it('lends the GitHub connector’s token to a GitHub repository, the bot’s own connector first', async () => {
    const store = openStore({ file: ':memory:' });
    const vault = memoryVault();
    await vault.put('v:other', { token: 'tok-other' });
    await vault.put('v:mine', { token: 'tok-mine' });
    const other = store.connectors.create({ kind: 'github', label: 'GitHub (team)', transport: 'stdio', config: {}, credentialRef: 'v:other' });
    const mine = store.connectors.create({ kind: 'github', label: 'GitHub', transport: 'stdio', config: {}, credentialRef: 'v:mine' });
    const bot = store.bots.create({ name: 'Product Engineer', role: '', systemPrompt: '' });
    expect(await cloneTokenFor({ store, vault }, bot.id, 'github.com')).toBe('tok-other');
    store.bots.update(bot.id, { connectorIds: [mine.id] });
    expect(await cloneTokenFor({ store, vault }, bot.id, 'github.com')).toBe('tok-mine');
    expect(await cloneTokenFor({ store, vault }, bot.id, 'example.com')).toBeNull();
    expect(other.id).toBeTruthy();
  });

  it.skipIf(!gitOk)('binds the repository to the bot and copies it, then reuses it', async () => {
    const d = tmp();
    const origin = join(d, 'origin');
    execFileSync('git', ['init', '-q', '-b', 'main', origin]);
    writeFileSync(join(origin, 'README.md'), 'hi\n');
    execFileSync('git', ['-C', origin, '-c', 'user.email=a@b', '-c', 'user.name=a', 'add', '.']);
    execFileSync('git', ['-C', origin, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'one']);

    const store = openStore({ file: ':memory:' });
    const vault = memoryVault();
    const repos = new RepoManager(store, join(d, 'repos'), async (k) => (await vault.get(k)).token ?? null);
    const events: string[] = [];
    const bot = store.bots.create({ name: 'Product Engineer', role: '', systemPrompt: '' });
    const ref = { url: `file://${origin}`, owner: 'local', name: 'origin' };
    const out = await bindRepoForBot({ store, vault, repos, bus: { emit: (e: string) => void events.push(e) } as never }, bot.id, ref);
    expect(out.ok).toBe(true);
    expect(out.text).toMatch(/working copy is ready/);
    expect(store.bots.get(bot.id)?.repoId).toBe(out.repo?.id);
    expect(store.repos.get(out.repo!.id)?.state).toBe('ready');
    expect(events).toEqual(expect.arrayContaining(['bot.updated', 'repo.updated']));

    expect(out.changed).toBe(true);
    const again = await bindRepoForBot({ store, vault, repos, bus: { emit: () => undefined } as never }, bot.id, ref);
    expect(again.repo?.id).toBe(out.repo?.id);
    // Already bound and copied: nothing changed, so the run is not reopened for nothing.
    expect(again.changed).toBe(false);
    expect(store.repos.list()).toHaveLength(1);
    expect(readFileSync(join(d, 'repos', out.repo!.id, 'git', '.git', 'config'), 'utf8')).not.toMatch(/x-access-token/);
  });
});

describe('the setup tools', () => {
  function tools(over: Partial<Parameters<typeof buildSetupTools>[0]> = {}) {
    const store = openStore({ file: ':memory:' });
    const gh = store.connectors.create({ kind: 'github', label: 'GitHub', transport: 'stdio', config: {}, credentialRef: null });
    const bot = store.bots.create({ name: 'Product Engineer', role: '', systemPrompt: '' });
    store.bots.update(bot.id, { connectorIds: [gh.id] });
    const asked = new Set<string>();
    let changed = 0;
    let granted: readonly string[] = [];
    const list = buildSetupTools({
      store,
      botId: bot.id,
      botName: 'Product Engineer',
      askedThisRun: () => asked,
      bind: async () => ({ ok: true, text: 'ready' }),
      desktop: {
        capability: () => ({ repo: { kind: 'none' }, connectors: [{ label: 'GitHub', kind: 'github', writes: false }], tools: [] }),
        allowedApps: () => ['Figma'],
        grant: (apps) => void (granted = apps),
      },
      onChanged: () => void (changed += 1),
      ...over,
    });
    const byName = new Map(list.map((t) => [t.name, t]));
    return { store, gh, byName, asked, changed: () => changed, granted: () => granted };
  }

  it('are setup approvals: always asked, never "always allow"', () => {
    const t = tools();
    expect([...t.byName.keys()].sort()).toEqual(['request_computer_control', 'request_connector', 'request_connector_writes', 'request_repo_binding']);
    for (const tool of t.byName.values()) expect(tool.kind).toBe('setup');
  });

  it('request_repo_binding: one card per repository per run, with a plain card', async () => {
    const t = tools();
    const tool = t.byName.get('request_repo_binding')!;
    const card = await tool.detailFor!({ repo: 'Lobstack-ai/app' });
    expect(card).toMatch(/Product Engineer wants a working copy of Lobstack-ai\/app/);
    expect(tool.intentionFor!({ repo: 'Lobstack-ai/app' })).toBe('Get a working copy of Lobstack-ai/app');
    await expect(Promise.resolve().then(() => tool.detailFor!({ repo: 'Lobstack-ai/app' }))).rejects.toThrow(/already asked/);
    const out = (await tool.handler({ repo: 'Lobstack-ai/app' })) as { ok: boolean; text: string };
    expect(out.ok).toBe(true);
    expect(out.text).toMatch(/arrive in the next turn/);
    expect(t.changed()).toBe(1);
  });

  it('request_connector_writes: approve turns on "Allow changes"; already on is not asked', async () => {
    const t = tools();
    const tool = t.byName.get('request_connector_writes')!;
    expect(await tool.detailFor!({ connector: 'GitHub', why: 'open issues for the UX fixes' })).toMatch(
      /Let Product Engineer create and change things in GitHub\?[\s\S]*Why: open issues[\s\S]*Each change still asks you/,
    );
    await tool.handler({ connector: 'github' });
    expect(JSON.parse(t.store.connectors.get(t.gh.id)!.configJson)).toMatchObject({ writes: 'yes' });
    expect(t.changed()).toBe(1);
    expect(() => tool.detailFor!({ connector: 'GitHub' })).toThrow(/already allows changes/);
    expect(() => tool.detailFor!({ connector: 'Jira' })).toThrow(/no connector called "Jira"/);
    expect(() => tool.detailFor!({ connector: '  ' })).toThrow(/Say which connector: GitHub/);
  });

  it('request_computer_control: refused when a native tool covers it, asked once otherwise', async () => {
    const t = tools();
    const tool = t.byName.get('request_computer_control')!;
    // The run this was written for.
    expect(() => tool.detailFor!({ why: 'open a terminal and clone the repository', apps: ['Windows Terminal'] })).toThrow(
      /Not asked: .*request_repo_binding/,
    );
    expect(() => tool.detailFor!({ why: 'look something up on the website', apps: ['Edge'] })).toThrow(/your own browser/);
    expect(() => tool.detailFor!({ why: 'export the frame from the desktop app', apps: ['Paint'] })).toThrow(/not on the person's list/);
    const card = await tool.detailFor!({ why: 'export the frame from the desktop app as a PNG', apps: ['Figma'] });
    expect(card).toMatch(/^Switch to controlling your computer\?\n\nWhy: export the frame[\s\S]*Apps: Figma[\s\S]*Ctrl\+Alt\+Esc/);
    expect(() => tool.detailFor!({ why: 'export another frame', apps: ['Figma'] })).toThrow(/already asked/);
    await tool.handler({ why: 'x', apps: ['Figma'] });
    expect(t.granted()).toEqual(['Figma']);
  });

  it('only offers what can be had: no bind without repositories, no screen without desktop control', () => {
    const t = tools({ bind: undefined, desktop: undefined } as never);
    expect([...t.byName.keys()]).toEqual(['request_connector_writes', 'request_connector']);
  });
});

describe('selfCheckFor: a reply that is wrong about its own access, either way', () => {
  const none = {
    repo: { kind: 'none' as const },
    connectors: [],
    desktop: 'ask' as const,
    unattended: false,
    tools: ['request_repo_binding'],
  };

  it('catches "I have computer access which means I can use the terminal!" (2026-10-11)', () => {
    const reply = "I can see the Lobstack desktop app is open. I have computer access which means I can use the terminal! Let me open a terminal and clone the repository.";
    const out = selfCheckFor(reply, ['request_repo_binding'], none);
    expect(out?.kind).toBe('claimed-access');
    expect(out?.text).toMatch(/no shell[\s\S]*request_repo_binding/);
  });

  it('catches a claimed screen it was not given', () => {
    expect(selfCheckFor('I can control your screen, one moment.', [], { ...none, tools: [] })?.kind).toBe('claimed-access');
    expect(selfCheckFor('I can control your screen, one moment.', ['computer_click'], { ...none, desktop: 'on' })).toBeNull();
  });

  it('catches "Terminal access (currently blocked)" when shell is right there', () => {
    const cap = { ...none, repo: { kind: 'ready' as const, name: 'app', path: '/wt/t1', branch: 'lob/t1' }, tools: ['shell'] };
    const out = selfCheckFor('Option A: Git/CLI Tools - Terminal access (currently blocked)', ['shell'], cap);
    expect(out?.kind).toBe('claimed-blocked');
    expect(out?.text).toMatch(/this run has shell in your working copy of app \(\/wt\/t1\)/);
    expect(selfCheckFor('I would need terminal access to run the tests.', ['shell'], cap)?.kind).toBe('claimed-blocked');
  });

  it('does not "correct" a bot about its own browser, or an honest account of a refusal', () => {
    expect(selfCheckFor('Let me click the Sign in button and take a screenshot of the page.', ['web_fetch'], none)).toBeNull();
    const cap = { ...none, repo: { kind: 'ready' as const, name: 'app', path: '/wt', branch: 'b' }, tools: ['shell'] };
    expect(selfCheckFor('git push was denied, so the branch is only local.', ['shell'], cap)).toBeNull();
    expect(selfCheckFor('Terminal access is blocked.', ['shell'], cap, { shellRefused: true })).toBeNull();
    expect(selfCheckFor('I can clone it once you approve.', ['request_repo_binding'], none, { askedForRepo: true })).toBeNull();
  });

  it('leaves a true account alone', () => {
    expect(selfCheckFor('No repository is bound to me, so I asked for a working copy of Lobstack-ai/app.', ['request_repo_binding'], none)).toBeNull();
    expect(selfCheckFor('Ran the tests in my working copy: 212 passed.', ['shell'], none)).toBeNull();
    expect(selfCheckFor('', [], none)).toBeNull();
  });

  it('keeps the 0.11.7 check', () => {
    expect(selfCheckFor("I don't have access to the add_rows tool in this session.", ['add_rows'], none)?.kind).toBe('claimed-missing');
  });
});

describe('a yes carries the run on with the new tools', () => {
  it('request_connector_writes: card, approve, the session reopens with writes, and the run continues by itself', async () => {
    const dir = tmp();
    const store = openStore({ file: ':memory:', workspaceName: 'Lobstack ASI Inc.' });
    const vault = memoryVault();
    const mock = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
    await mock.start();
    const sent: string[] = [];
    const prompts: string[] = [];
    const spy = (s: RuntimeSession): RuntimeSession => {
      const send = s.send.bind(s);
      s.send = (prompt, ...rest) => {
        sent.push(prompt);
        return send(prompt, ...rest);
      };
      return s;
    };
    const runtime: AgentRuntime = Object.assign(Object.create(mock) as AgentRuntime, {
      startSession: async (spec: StartSessionSpec) => (prompts.push(spec.systemPrompt), spy(await mock.startSession({ ...spec, mcpServers: [] }))),
      resumeSession: async (id: string, spec: StartSessionSpec) => (prompts.push(spec.systemPrompt), spy(await mock.resumeSession(id, { ...spec, mcpServers: [] }))),
    });
    const bus = new EventBus();
    const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, vault), { workDir: dir, attachmentDir: dir, vault });
    await vault.put('v:gh', { token: 'ghp_x' });
    const gh = store.connectors.create({ kind: 'github', label: 'GitHub', transport: 'stdio', config: {}, credentialRef: 'v:gh' });
    const bot = store.bots.create({ name: 'Product Engineer', role: '', systemPrompt: '', approvalPolicy: 'auto' });
    store.bots.update(bot.id, { connectorIds: [gh.id] });
    const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id });
    const deps = { store, bus, orchestrator, vault } as unknown as RpcDeps;

    const started = await orchestrator.startRun({
      threadId: thread.id,
      botId: bot.id,
      prompt: 'open issues for these: use:request_connector_writes {"connector":"GitHub","why":"open issues"}',
    });
    let card: Approval | undefined;
    for (let i = 0; i < 100 && !card; i += 1) {
      card = store.approvals.listPending()[0];
      if (!card) await new Promise((r) => setTimeout(r, 20));
    }
    expect(card).toMatchObject({ kind: 'setup', intention: 'Allow changes through GitHub' });
    expect(prompts[0]).toMatch(/GitHub connector: read-only\. To create or change things through it, call request_connector_writes/);
    await dispatch('approval.decide', { approvalId: card!.id, decision: 'approve_once' }, deps);
    await orchestrator.waitFor(started.runId);

    expect(JSON.parse(store.connectors.get(gh.id)!.configJson)).toMatchObject({ writes: 'yes' });
    expect(prompts.at(-1)).toMatch(/GitHub connector: can read and make changes/);
    expect(sent.at(-1)).toMatch(/^\[Lobstack\] The person said yes\. This run now has write access through GitHub/);
    expect(store.runs.get(started.runId)?.status).toBe('done');
    await orchestrator.shutdown();
    await mock.stop();
  });
});
