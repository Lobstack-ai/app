import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Id } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { Checkpoints } from './checkpoints.js';
import { ConnectorManager } from './connectors/manager.js';
import { RepoManager, git } from './git.js';
import { Orchestrator } from './orchestrator.js';
import { seedIfEmpty } from './seed.js';
import { memoryVault } from './vault.js';

/**
 * Undo for files, through the orchestrator: a real run on the mock engine,
 * a real repository, real git. The snapshot is taken by the run's own first
 * change, and Undo puts back exactly what that run did.
 */

let root: string;
let store: Store;
let orchestrator: Orchestrator;
let repos: RepoManager;
let notices: string[];

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'undo-run-'));
  const origin = join(root, 'origin');
  await git(['init', '-q', '-b', 'main', origin], { timeoutMs: 30_000 });
  writeFileSync(join(origin, 'README.md'), '# origin\n');
  const env = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
  await git(['add', '-A'], { cwd: origin, env });
  await git(['commit', '-qm', 'first'], { cwd: origin, env });

  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  notices = [];
  bus.onAny((event, data) => {
    if (event === 'notice') notices.push((data as { message: string }).message);
  });
  const runtime = createMockRuntime({ speed: 0 });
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
  store.close();
  rmSync(root, { recursive: true, force: true });
});

async function bound(): Promise<{ botId: Id; threadId: Id; wt: string }> {
  const repo = store.repos.create({ name: 'app', remoteUrl: join(root, 'origin'), defaultBranch: 'main' });
  expect((await repos.clone(repo.id)).state).toBe('ready');
  const bot = store.bots.findByName('Ops')!;
  store.bots.update(bot.id, { repoId: repo.id });
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 't' });
  const wt = await repos.ensureWorktree(repo.id, thread.id);
  return { botId: bot.id, threadId: thread.id, wt: wt.path };
}

/** A real run, every card approved, to the end. */
async function runApproved(threadId: Id, botId: Id, prompt: string, dryRun = false): Promise<Id> {
  const { runId } = await orchestrator.startRun({ threadId, botId, prompt, ...(dryRun ? { dryRun } : {}) });
  while (!['done', 'failed', 'cancelled'].includes(store.runs.require(runId).status)) {
    for (const a of store.approvals.listPending()) await orchestrator.decideApproval(a.id, 'approve_once');
    await new Promise((r) => setTimeout(r, 5));
  }
  return runId;
}

describe('Undo changes on a finished run', () => {
  it('puts back the files the run changed and removes the one it made, and says so', async () => {
    const { botId, threadId, wt } = await bound();
    const runId = await runApproved(
      threadId,
      botId,
      'use:shell {"command":"printf \'# changed\\\\n\' > README.md && printf \'new\\\\n\' > made.txt","why":"Change the readme"}',
    );
    expect(readFileSync(join(wt, 'README.md'), 'utf8')).toBe('# changed\n');
    expect(existsSync(join(wt, 'made.txt'))).toBe(true);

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
    expect(notices).toContain('Undid Ops’s changes to 2 files.');
    expect((await orchestrator.undoPlan(runId)).state).toBe('undone');
  }, 40_000);

  it('a dry run changes nothing, so it records nothing and offers no Undo', async () => {
    const { botId, threadId } = await bound();
    const runId = await runApproved(threadId, botId, 'use:shell {"command":"touch made.txt","why":"Make a file"}', true);
    expect((await orchestrator.undoPlan(runId)).state).toBe('none');
  }, 40_000);

  it('a run that only answered offers no Undo, and an unknown run is refused', async () => {
    const { botId, threadId } = await bound();
    const runId = await runApproved(threadId, botId, 'Just say hello.');
    expect((await orchestrator.undoPlan(runId)).state).toBe('none');
    await expect(orchestrator.undoRun(runId)).rejects.toThrow(/nothing to undo/);
    expect(() => store.runs.require('run_nope')).toThrow();
  }, 40_000);
});

describe('Lobstack Code: an edit in the agent’s own copy waits for one yes, on the finished file', () => {
  const write = 'use:write_file {"path":"made.ts","content":"export {};\\n"}';
  const settled = async (runId: Id): Promise<string> => {
    for (;;) {
      const { status } = store.runs.require(runId);
      if (['done', 'failed', 'cancelled', 'awaiting_approval'].includes(status)) return status;
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  it('goes ahead when it was asked for there', async () => {
    const { botId, threadId, wt } = await bound();
    store.bots.update(botId, { approvalPolicy: 'ask_on_write' });
    orchestrator.handedOver(threadId, true);
    const { runId } = await orchestrator.startRun({ threadId, botId, prompt: write });
    expect(await settled(runId)).toBe('done');
    expect(readFileSync(join(wt, 'made.ts'), 'utf8')).toContain('export {}');
    // Only for that one: the next is asked about unless it was asked for there too.
    expect(await settled((await orchestrator.startRun({ threadId, botId, prompt: write.replace('export {}', 'let a') })).runId)).toBe('awaiting_approval');
  }, 40_000);
  it('a command still asks', async () => {
    const { botId, threadId } = await bound();
    store.bots.update(botId, { approvalPolicy: 'ask_on_write' });
    orchestrator.handedOver(threadId, true);
    expect(await settled((await orchestrator.startRun({ threadId, botId, prompt: 'use:shell {"command":"touch a","why":"Make a file"}' })).runId)).toBe('awaiting_approval');
  }, 40_000);
  it('an agent set to ask every time does', async () => {
    const { botId, threadId } = await bound();
    store.bots.update(botId, { approvalPolicy: 'ask_always' });
    orchestrator.handedOver(threadId, true);
    expect(await settled((await orchestrator.startRun({ threadId, botId, prompt: write })).runId)).toBe('awaiting_approval');
  }, 40_000);
});
