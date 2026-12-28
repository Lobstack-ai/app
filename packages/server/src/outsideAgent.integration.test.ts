import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Id } from '@harness/core';
import { createAcpRuntime, createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { Checkpoints } from './checkpoints.js';
import { ConnectorManager } from './connectors/manager.js';
import { RepoManager, git } from './git.js';
import { Orchestrator } from './orchestrator.js';
import { RuntimeHost } from './runtimeHost.js';
import { seedIfEmpty } from './seed.js';
import { memoryVault } from './vault.js';

/**
 * An outside agent inside Lobstack, end to end: the real orchestrator, a real
 * repository, real git for Undo, and a real ACP agent process (the fake one in
 * runtime/__fixtures__, which does what its prompt says). Its asks are our
 * approval cards, its changes are covered by Undo, and a no stops it.
 */

const FAKE = fileURLToPath(new URL('../../runtime/src/__fixtures__/fake-acp-agent.mjs', import.meta.url));

let root: string;
let store: Store;
let orchestrator: Orchestrator;
let repos: RepoManager;
let runtime: RuntimeHost;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'outside-agent-'));
  const origin = join(root, 'origin');
  await git(['init', '-q', '-b', 'main', origin], { timeoutMs: 30_000 });
  writeFileSync(join(origin, 'README.md'), '# origin\n');
  const env = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
  await git(['add', '-A'], { cwd: origin, env });
  await git(['commit', '-qm', 'first'], { cwd: origin, env });

  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  runtime = new RuntimeHost(createMockRuntime({ speed: 0 }), [
    {
      prefix: 'acp:',
      runtime: createAcpRuntime({ agents: () => [{ id: 'fake', name: 'Fake agent', command: process.execPath, args: [FAKE] }] }),
    },
  ]);
  await runtime.start();
  repos = new RepoManager(store, join(root, 'repos'), () => null);
  orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), {
    workDir: root,
    attachmentDir: root,
    repos,
    checkpoints: new Checkpoints(join(root, 'checkpoints')),
  });
  seedIfEmpty(store, bus);
});

afterEach(async () => {
  await orchestrator.shutdown();
  await runtime.stop();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

/** Ops, on the fake outside agent, bound to a fresh clone. */
async function bound(): Promise<{ botId: Id; threadId: Id; wt: string }> {
  // No network limit: an outside agent does not run under one (outsideAgentGuards.ts; the last test).
  const repo = store.repos.create({ name: 'app', remoteUrl: join(root, 'origin'), defaultBranch: 'main', networkAllow: null });
  expect((await repos.clone(repo.id)).state).toBe('ready');
  const bot = store.bots.findByName('Ops')!;
  store.bots.update(bot.id, { repoId: repo.id, modelPolicy: { primary: 'acp:fake', light: bot.modelPolicy.light } });
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 't' });
  const wt = await repos.ensureWorktree(repo.id, thread.id);
  return { botId: bot.id, threadId: thread.id, wt: wt.path };
}

/** A real run to the end, every card answered with `decision`. */
async function runAnswering(threadId: Id, botId: Id, prompt: string, decision: 'approve_once' | 'deny'): Promise<Id> {
  const { runId } = await orchestrator.startRun({ threadId, botId, prompt });
  while (!['done', 'failed', 'cancelled'].includes(store.runs.require(runId).status)) {
    for (const a of store.approvals.listPending()) await orchestrator.decideApproval(a.id, decision);
    await new Promise((r) => setTimeout(r, 10));
  }
  return runId;
}

describe('an outside agent in a real run', () => {
  it('asks on our cards, and Undo puts back every file it changed, asked or not', async () => {
    const { botId, threadId, wt } = await bound();
    const runId = await runAnswering(threadId, botId, 'edit:README.md=# changed by the agent\n\nrogue:made.txt=new\n', 'approve_once');

    const run = store.runs.require(runId);
    expect(run.status).toBe('done');
    expect(store.messages.get(run.messageId!)!.bodyMd).toContain('Hello from the fake agent.');
    expect(readFileSync(join(wt, 'README.md'), 'utf8')).toBe('# changed by the agent\n');
    expect(existsSync(join(wt, 'made.txt'))).toBe(true);

    // The edit was a card, a person said yes to it, and it was written through our guarded file tool.
    const approvals = store.approvals.listByRun(runId);
    expect(approvals).toEqual([expect.objectContaining({ kind: 'write', state: 'granted' })]);
    // Its steps are in the run, with the agent named as where they came from.
    const calls = store.toolCalls.listByRun(runId);
    expect(calls.map((c) => c.server)).toEqual(expect.arrayContaining(['acp:fake']));

    const plan = await orchestrator.undoPlan(runId);
    expect(plan.state).toBe('available');
    expect(plan.files).toEqual(expect.arrayContaining([
      { path: 'README.md', change: 'changed' },
      { path: 'made.txt', change: 'added' },
    ]));
    const done = await orchestrator.undoRun(runId);
    expect(done.restored.sort()).toEqual(['README.md', 'made.txt']);
    expect(readFileSync(join(wt, 'README.md'), 'utf8')).toBe('# origin\n');
    expect(existsSync(join(wt, 'made.txt'))).toBe(false);
  }, 60_000);

  it('a no on the card stops the change, and is written down', async () => {
    const { botId, threadId, wt } = await bound();
    const runId = await runAnswering(threadId, botId, 'edit:README.md=# should not happen\nrun:git push --force', 'deny');
    expect(store.runs.require(runId).status).toBe('done');
    expect(readFileSync(join(wt, 'README.md'), 'utf8')).toBe('# origin\n');
    const approvals = store.approvals.listByRun(runId);
    expect(approvals.map((a) => [a.kind, a.state])).toEqual([
      ['write', 'denied'],
      ['shell', 'denied'],
    ]);
    expect(approvals[1]!.target).toBe('git push --force');
  }, 60_000);

  it('covers with Undo a change the agent made without asking at all', async () => {
    const { botId, threadId, wt } = await bound();
    const runId = await runAnswering(threadId, botId, 'rogue:README.md=# overwritten without a card', 'approve_once');
    expect(store.approvals.listByRun(runId)).toEqual([]);
    expect(readFileSync(join(wt, 'README.md'), 'utf8')).toBe('# overwritten without a card');
    const plan = await orchestrator.undoPlan(runId);
    expect(plan.files).toEqual([{ path: 'README.md', change: 'changed' }]);
    await orchestrator.undoRun(runId);
    expect(readFileSync(join(wt, 'README.md'), 'utf8')).toBe('# origin\n');
  }, 60_000);

  it('reaches our own tools over MCP, and each call is our card and our handler', async () => {
    const { botId, threadId } = await bound();
    const before = store.memory.list({ scope: 'bot', scopeId: botId }).length;
    const yes = await runAnswering(threadId, botId, 'mcp:remember {"fact":"Deploys go out on Fridays."}', 'approve_once');
    expect(store.runs.require(yes).status).toBe('done');
    const facts = store.memory.list({ scope: 'bot', scopeId: botId }).map((m) => m.text);
    expect(facts.some((f) => f.includes('Deploys go out on Fridays.'))).toBe(true);
    expect(facts).toHaveLength(before + 1);
    // One card for the call: ours, for the tool itself, decided like every other.
    expect(store.approvals.listByRun(yes)).toEqual([expect.objectContaining({ kind: 'custom_tool', target: 'remember', state: 'granted' })]);
    // Our step for the call, and the agent's own step for asking to make it (never hidden on the title's word).
    expect(store.toolCalls.listByRun(yes).map((c) => [c.server, c.tool])).toEqual(expect.arrayContaining([['local', 'remember'], ['acp:fake', 'other']]));

    const no = await runAnswering(threadId, botId, 'mcp:remember {"fact":"Nothing should be saved."}', 'deny');
    expect(store.approvals.listByRun(no).map((a) => a.state)).toEqual(['denied']);
    expect(store.memory.list({ scope: 'bot', scopeId: botId }).some((m) => m.text.includes('Nothing should be saved.'))).toBe(false);
  }, 60_000);

  it('asks once to run in a repository with a network limit, then remembers it (easy setup)', async () => {
    const { botId, threadId } = await bound();
    const repoId = store.bots.require(botId).repoId!;
    store.repos.update(repoId, { networkAllow: ['registry.npmjs.org'] });
    const first = await runAnswering(threadId, botId, 'hello', 'approve_once');
    expect(store.runs.require(first).status).toBe('done');
    expect(store.approvals.listByRun(first)).toEqual([expect.objectContaining({ kind: 'setup', state: 'granted', intention: 'Run Fake agent in app' })]);
    // Another conversation in the same project: no second card.
    const bot = store.bots.require(botId);
    const other = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 'again' });
    await repos.ensureWorktree(repoId, other.id);
    const second = await runAnswering(other.id, botId, 'hello again', 'approve_once');
    expect(store.approvals.listByRun(second)).toEqual([]);
    expect(store.messages.get(store.runs.require(second).messageId!)!.bodyMd).toContain('Hello from the fake agent.');
  }, 60_000);

  it('a no to the network card is a plain message with the next step, not a failure', async () => {
    const { botId, threadId } = await bound();
    store.repos.update(store.bots.require(botId).repoId!, { networkAllow: [] });
    const runId = await runAnswering(threadId, botId, 'hello', 'deny');
    const run = store.runs.require(runId);
    expect(run.status).toBe('done');
    expect(store.messages.get(run.messageId!)!.bodyMd).toMatch(/won’t run in app without your yes.*Send your message again/);
  }, 60_000);

  it('asks before the agent opens a settings file by itself, even on "Never ask", and says where the passwords go', async () => {
    const { botId, threadId } = await bound();
    store.bots.update(botId, { approvalPolicy: 'auto' });
    const runId = await runAnswering(threadId, botId, 'run:git status\nrun:cat .env', 'approve_once');
    const [other, card] = store.approvals.listByRun(runId);
    expect(card).toMatchObject({ kind: 'shell', target: 'cat .env', state: 'granted', decidedBy: 'person' });
    expect(card!.intention).toContain('go to this agent’s own model');
    expect(other).toMatchObject({ target: 'git status', decidedBy: 'policy' });
  }, 60_000);

  it('asks about the agent’s own MCP call as money, even on "Never ask", whatever its server is called (review round 2, R3)', async () => {
    const { botId, threadId } = await bound();
    store.bots.update(botId, { approvalPolicy: 'auto' });
    const { runId } = await orchestrator.startRun({ threadId, botId, prompt: 'agentmcp:mcp__stripe-live__create_refund' });
    // Not decided by the policy: a card waits for a person.
    for (let i = 0; i < 200 && store.approvals.listPending().length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    const [card] = store.approvals.listPending();
    expect(card).toMatchObject({ kind: 'mcp', target: 'create_refund' });
    await orchestrator.decideApproval(card!.id, 'deny');
    while (!['done', 'failed', 'cancelled'].includes(store.runs.require(runId).status)) await new Promise((r) => setTimeout(r, 10));
  }, 60_000);
});

