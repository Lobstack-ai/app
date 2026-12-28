import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Id } from '@harness/core';
import { createAcpRuntime, createMockRuntime, OUTSIDE_AGENTS } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { Checkpoints } from './checkpoints.js';
import { ConnectorManager } from './connectors/manager.js';
import { RepoManager, git } from './git.js';
import { Orchestrator } from './orchestrator.js';
import { handlers, type RpcDeps } from './rpc.js';
import { RuntimeHost } from './runtimeHost.js';
import { seedIfEmpty } from './seed.js';
import { forgetSecretsForRedaction, memoryVault } from './vault.js';

/**
 * Every outside agent, the same trust layer, end to end: the real
 * orchestrator, a real repository and Undo, and each agent's own recorded
 * turn (runtime __fixtures__/recorded, replayed by replay-acp-agent.mjs,
 * which asks only in the agent's own asking mode). What a receipt is made
 * from is checked here: the card, the step it is tied to, how the step
 * ended, what Undo can put back, and `run.timeline`. And a team that mixes
 * runtimes: each agent runs on its own, and the lead's receipt lists the parts.
 */

const REPLAY = fileURLToPath(new URL('../../runtime/src/__fixtures__/replay-acp-agent.mjs', import.meta.url));
const RECORDED = (agent: string): string => fileURLToPath(new URL(`../../runtime/src/__fixtures__/recorded/${agent}.json`, import.meta.url));
const AGENTS = ['claude-code', 'codex', 'copilot', 'hermes'] as const;

let root: string;
let store: Store;
let orchestrator: Orchestrator;
let repos: RepoManager;
let runtime: RuntimeHost;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'agent-receipts-'));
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
      runtime: createAcpRuntime({
        agents: () =>
          AGENTS.map((id) => {
            const entry = OUTSIDE_AGENTS.find((e) => e.id === id)!;
            return {
              id,
              name: entry.name,
              command: process.execPath,
              args: [REPLAY],
              env: { REPLAY_ACP_FILE: RECORDED(id) },
              ...(entry.askingModes ? { askingModes: entry.askingModes } : {}),
              ...(entry.workDirEnv ? { workDirEnv: entry.workDirEnv } : {}),
            };
          }),
      }),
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

/** A bot on `runtime`, bound to a fresh clone, and its DM thread. */
async function bound(name: string, agentRuntime: string | null): Promise<{ botId: Id; threadId: Id; wt: string }> {
  const repo = store.repos.create({ name: `app-${name}`, remoteUrl: join(root, 'origin'), defaultBranch: 'main', networkAllow: null });
  expect((await repos.clone(repo.id)).state).toBe('ready');
  const bot = store.bots.create({ name, role: 'builds things', systemPrompt: '', approvalPolicy: 'ask_on_write' });
  store.bots.update(bot.id, { repoId: repo.id, runtime: agentRuntime });
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 't' });
  const wt = await repos.ensureWorktree(repo.id, thread.id);
  return { botId: bot.id, threadId: thread.id, wt: wt.path };
}

async function settle(runIds: () => Id[], answer: 'approve_once' | 'deny' = 'approve_once'): Promise<void> {
  const until = Date.now() + 50_000;
  for (;;) {
    for (const a of store.approvals.listPending()) await orchestrator.decideApproval(a.id, answer);
    const ids = runIds();
    if (ids.length && ids.every((id) => ['done', 'failed', 'cancelled'].includes(store.runs.require(id).status))) return;
    if (Date.now() > until) throw new Error('the runs did not end');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const deps = (): RpcDeps => ({ store, orchestrator }) as unknown as RpcDeps;

describe.each(AGENTS)('%s inside Lobstack', (agent) => {
  it('its change is a card tied to its step, the step ended done, Undo covers it, and run.timeline has it all', async () => {
    const { botId, threadId, wt } = await bound('Builder', `acp:${agent}`);
    const { runId } = await orchestrator.startRun({ threadId, botId, prompt: 'Create the file hello.txt containing exactly: hello from the agent' });
    await settle(() => [runId]);

    expect(store.runs.require(runId).status).toBe('done');
    expect(readFileSync(join(wt, 'hello.txt'), 'utf8')).toBe('hello from the agent\n');

    const calls = store.toolCalls.listByRun(runId);
    const steps = store.steps.listByRun(runId).filter((s) => s.kind === 'tool');
    // Every call is the agent's own, one step each, and every one ended.
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.server === `acp:${agent}`)).toBe(true);
    expect(steps).toHaveLength(calls.length);
    expect(calls.every((c) => c.ok !== null)).toBe(true);

    // The change asked, a person said yes, and the card names the call it was for.
    const approvals = store.approvals.listByRun(runId);
    const write = approvals.find((a) => a.kind === 'write')!;
    expect(write).toMatchObject({ state: 'granted', decidedBy: 'person' });
    const tied = (JSON.parse(write.detailJson ?? '{}') as { toolCallId?: string }).toolCallId;
    const edit = calls.find((c) => c.id === tied)!;
    expect(edit).toMatchObject({ ok: true, isReadOnly: false });
    expect(String(edit.resultJson)).not.toContain('Ran without asking');

    // Undo can put it back, from the receipt.
    const plan = await orchestrator.undoPlan(runId);
    expect(plan.files).toEqual(expect.arrayContaining([{ path: 'hello.txt', change: 'added' }]));

    const t = handlers['run.timeline']({ runId }, deps()) as { approvals: unknown[]; parts: unknown[]; wallMs: number };
    expect(t.approvals).toHaveLength(approvals.length);
    expect(t.parts).toEqual([]);
    expect(t.wallMs).toBeGreaterThan(0);
  }, 60_000);
});

describe('a team that mixes runtimes', () => {
  it('each agent runs on its own runtime, and the lead’s receipt lists who did each part', async () => {
    // Ledger on the workspace's runtime (here the test engine), Builder on Claude Code.
    const ledger = store.bots.create({ name: 'Ledger', role: 'keeps the books', systemPrompt: '', approvalPolicy: 'ask_on_write' });
    const builder = await bound('Builder', 'acp:claude-code');
    const channel = store.channels.create({ kind: 'channel', name: 'ops', memberBotIds: [ledger.id, builder.botId], leadBotId: ledger.id });
    const thread = store.threads.create({ channelId: channel.id, botId: ledger.id, title: 'close pack' });
    store.bots.update(builder.botId, { runtime: 'acp:claude-code' });

    const { runId } = await orchestrator.startRun({
      threadId: thread.id,
      botId: ledger.id,
      prompt: 'split it',
      promptForModel: 'use:split_work {"tasks":[{"bot":"Builder","task":"Make hello.txt"}]}',
    });
    const partRuns = (): Id[] => store.runs.listByThread(thread.id).filter((r) => r.botId === builder.botId).map((r) => r.id);
    await settle(() => [runId, ...partRuns()]);

    expect(store.runs.require(runId).status).toBe('done');
    const [part] = partRuns();
    expect(part).toBeDefined();
    // The part is part of the lead's answer.
    expect(store.messages.get(store.runs.require(part!).messageId)?.partOf).toBe(store.runs.require(runId).messageId);

    // Each on its own runtime: the lead's calls are Lobstack's own, the part's are Claude Code's.
    expect(store.toolCalls.listByRun(runId).some((c) => c.tool === 'split_work')).toBe(true);
    expect(store.toolCalls.listByRun(runId).every((c) => !c.server.startsWith('acp:'))).toBe(true);
    const partCalls = store.toolCalls.listByRun(part!);
    expect(partCalls.length).toBeGreaterThan(0);
    expect(partCalls.every((c) => c.server === 'acp:claude-code')).toBe(true);
    expect(store.steps.listByRun(part!).some((s) => s.model === 'acp:claude-code')).toBe(true);
    expect(store.steps.listByRun(runId).some((s) => s.model?.startsWith('acp:'))).toBe(false);
    // The part's change asked like any other.
    expect(store.approvals.listByRun(part!).map((a) => [a.kind, a.state])).toContainEqual(['write', 'granted']);

    // The lead's receipt: its parts, by who did them.
    const t = handlers['run.timeline']({ runId }, deps()) as { parts: Array<{ runId: Id; botId: Id; botName: string }> };
    expect(t.parts).toEqual([{ runId: part, botId: builder.botId, botName: 'Builder' }]);
    // A part's own receipt is not a team's.
    expect((handlers['run.timeline']({ runId: part! }, deps()) as { parts: unknown[] }).parts).toEqual([]);
  }, 90_000);

  it('a handoff to an agent on another runtime runs on that agent’s own', async () => {
    const ledger = store.bots.create({ name: 'Ledger', role: 'keeps the books', systemPrompt: '', approvalPolicy: 'ask_on_write' });
    const builder = await bound('Builder', 'acp:codex');
    const thread = store.threads.create({ channelId: store.channels.dmFor(ledger.id, ledger.name).id, botId: ledger.id, title: 'hand over' });
    const { runId } = await orchestrator.startRun({
      threadId: thread.id,
      botId: ledger.id,
      prompt: 'hand it over',
      promptForModel: 'use:handoff_to_bot {"bot":"Builder","task":"Make hello.txt"}',
    });
    const builderRuns = (): Id[] => store.runs.finishedSince(new Date(0).toISOString(), 50, builder.botId).map((r) => r.id).concat(store.runs.active().filter((r) => r.botId === builder.botId).map((r) => r.id));
    await settle(() => [runId]);
    const until = Date.now() + 40_000;
    while (builderRuns().length === 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
    await settle(builderRuns);
    const [handed] = builderRuns();
    expect(handed).toBeDefined();
    expect(store.toolCalls.listByRun(handed!).every((c) => c.server === 'acp:codex')).toBe(true);
    expect(existsSync(join(root, 'repos'))).toBe(true);
  }, 90_000);
});

describe('a password from the project’s .env file', () => {
  it('is in nothing the app writes down, though an outside agent read and wrote it with its own tools', async () => {
    forgetSecretsForRedaction();
    const { botId, threadId, wt } = await bound('Keeper', 'acp:claude-code');
    /* What the recorded turn writes to a file and says, as if it had been this project's password. */
    writeFileSync(join(wt, '.env'), 'APP_SECRET="hello from the agent"\n');
    const { runId } = await orchestrator.startRun({ threadId, botId, prompt: 'Create the file hello.txt' });
    await settle(() => [runId]);
    expect(store.runs.require(runId).status).toBe('done');
    // The agent did its work; only the record of it leaves the value out.
    expect(readFileSync(join(wt, 'hello.txt'), 'utf8')).toBe('hello from the agent\n');
    const calls = store.toolCalls.listByRun(runId);
    expect(calls.length).toBeGreaterThan(0);
    const written = JSON.stringify([calls, store.steps.listByRun(runId), store.approvals.listByRun(runId), store.messages.listByThread(threadId)]);
    expect(written).toContain('[redacted]');
    expect(written).not.toContain('hello from the agent');
    forgetSecretsForRedaction();
  }, 60_000);
});
