import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Bot, DataHolds, DataLeftovers, Id } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { git, RepoManager } from './git.js';
import { Orchestrator } from './orchestrator.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { memoryVault } from './vault.js';

/** Deleting means deleted: the rows, the files, and the words in the database file itself. */

let root: string;
let store: Store;
let deps: RpcDeps;
let orchestrator: Orchestrator;
let repos: RepoManager;
let ana: Bot;
let ben: Bot;
let heard: string[];
const file = (): string => join(root, 'harness.db');
const call = <T>(method: string, p: unknown): Promise<T> => dispatch(method as never, p as never, deps) as Promise<T>;
const talk = async (threadId: Id, botId: Id, words: string): Promise<Id> => {
  store.messages.create({ threadId, authorKind: 'human', authorId: 'user', bodyMd: words });
  const { runId } = await orchestrator.startRun({ threadId, botId, prompt: words });
  while (!['done', 'failed', 'cancelled', 'awaiting_approval'].includes(store.runs.require(runId).status)) await new Promise((r) => setTimeout(r, 5));
  return runId;
};
const dm = (b: Bot): Id => store.threads.create({ channelId: store.channels.dmFor(b.id, b.name).id, botId: b.id, title: 'talk' }).id;
const onDisk = (): string => ['', '-wal'].map((x) => (existsSync(file() + x) ? readFileSync(file() + x, 'latin1') : '')).join('');

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'delete-'));
  store = openStore({ file: file(), workspaceName: 'Test' });
  const bus = new EventBus();
  heard = [];
  bus.onAny((event) => heard.push(event));
  const runtime = createMockRuntime({ speed: 0, persistDir: join(root, 'sessions') });
  await runtime.start();
  repos = new RepoManager(store, join(root, 'repos'), () => null);
  const vault = memoryVault();
  const connectors = new ConnectorManager(store, vault);
  orchestrator = new Orchestrator(store, runtime, bus, connectors, { workDir: join(root, 'work'), attachmentDir: root, repos });
  ana = store.bots.create({ name: 'Ana', role: 'writes', systemPrompt: '' });
  ben = store.bots.create({ name: 'Ben', role: 'reads', systemPrompt: '' });
  deps = { store, bus, orchestrator, connectors, vault, repos, workspaceDir: root, config: { workDir: join(root, 'work'), dataDir: root } } as unknown as RpcDeps;
});
afterEach(async () => {
  await orchestrator.shutdown();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

describe('deleting an agent', () => {
  it('takes its conversations, files, memory and schedules, and leaves the other agent’s', async () => {
    const [mine, theirs] = [dm(ana), dm(ben)];
    const run = await talk(mine, ana.id, 'the zebra password plan');
    await talk(theirs, ben.id, 'the giraffe plan');
    const msg = store.runs.require(run).messageId;
    const [only, both] = ['a'.repeat(64), 'b'.repeat(64)];
    mkdirSync(join(root, 'attachments'), { recursive: true });
    for (const sha of [only, both]) writeFileSync(join(root, 'attachments', sha), 'x');
    const file1 = { kind: 'file' as const, title: 'f', uri: '', name: 'f.txt', mediaType: 'text/plain', bytes: 1, meta: {} };
    store.artifacts.create({ ...file1, runId: run, messageId: msg, sha256: only } as never);
    store.artifacts.create({ ...file1, runId: run, messageId: msg, sha256: both } as never);
    const other = store.runs.listByThread(theirs)[0]!;
    store.artifacts.create({ ...file1, runId: other.id, messageId: other.messageId, sha256: both } as never);
    store.bots.update(ana.id, { profileMd: '- likes ocelots' });
    store.routines.create({ botId: ana.id, name: 'Daily', instructionMd: 'walrus every day', toolAllowlist: [], sourceThreadId: null } as never);
    mkdirSync(join(root, 'work', ana.id, mine), { recursive: true });

    const holds = await call<DataHolds>('data.holds', { botId: ana.id });
    expect(holds).toMatchObject({ conversations: 1, receipts: 1, files: 2, automations: 1, running: 0, money: 'none' });
    expect(holds.notes).toBeGreaterThan(0);
    expect(onDisk()).toContain('zebra');

    await call('data.delete', { botId: ana.id });
    expect(store.bots.get(ana.id)).toBeUndefined();
    expect(store.threads.get(mine)).toBeUndefined();
    expect(store.routines.list()).toEqual([]);
    expect(existsSync(join(root, 'attachments', only))).toBe(false);
    expect(existsSync(join(root, 'attachments', both))).toBe(true);
    expect(existsSync(join(root, 'work', ana.id))).toBe(false);
    for (const word of ['zebra', 'ocelots', 'walrus']) expect(onDisk(), word).not.toContain(word);
    expect(readdirSync(join(root, 'sessions')).map((f) => readFileSync(join(root, 'sessions', f), 'utf8')).join('')).not.toContain('zebra');
    // The other agent's is all there.
    expect(store.threads.get(theirs)).toBeDefined();
    expect(onDisk()).toContain('giraffe');
    expect(heard).toContain('bot.updated');
    // Its name can be used again.
    expect(store.bots.create({ name: 'Ana', role: '', systemPrompt: '' }).name).toBe('Ana');
  }, 60_000);

  it('stops what it is doing, and in a team takes only its own words out', async () => {
    const team = store.channels.create({ kind: 'channel', name: 'ops', memberBotIds: [ana.id, ben.id] });
    const t = store.threads.create({ channelId: team.id, botId: ana.id, title: 'shared' });
    await talk(t.id, ana.id, 'what do you two think');
    await talk(t.id, ben.id, 'and you Ben');
    const waits = await talk(dm(ana), ana.id, 'use:shell {"command":"touch a","why":"x"}');
    await call('data.delete', { botId: ana.id });
    expect(store.runs.get(waits)).toBeUndefined();
    expect(store.approvals.listPending()).toEqual([]);
    expect(store.threads.require(t.id).botId).toBe(ben.id);
    const left = store.messages.listByThread(t.id);
    expect(left.some((m) => m.authorId === ana.id)).toBe(false);
    expect(left.filter((m) => m.authorId === ben.id)).toHaveLength(1);
    expect(left.filter((m) => m.authorKind === 'human')).toHaveLength(2);
    expect(store.channels.require(team.id).memberBotIds).toEqual([ben.id]);
  }, 60_000);

  it('keeps the code it wrote in a project, on its own branch, even what it never committed', async () => {
    const origin = join(root, 'app');
    await git(['init', '-q', '-b', 'main', origin], {});
    writeFileSync(join(origin, 'a.txt'), 'one\n');
    const who = ['-c', 'user.name=T', '-c', 'user.email=t@example.com'];
    await git([...who, 'add', '-A'], { cwd: origin });
    await git([...who, 'commit', '-qm', 'first'], { cwd: origin });
    const repo = store.repos.create({ name: 'app', remoteUrl: origin, defaultBranch: 'main' });
    await repos.clone(repo.id);
    const t = dm(ana);
    const wt = await repos.ensureWorktree(repo.id, t);
    writeFileSync(join(wt.path, 'made.txt'), 'by Ana\n');
    await call('data.delete', { botId: ana.id });
    expect(existsSync(wt.path)).toBe(false);
    const kept = await git(['show', `${wt.branch}:made.txt`], { cwd: repos.gitDirFor(repo.id) });
    expect(kept.stdout).toBe('by Ana\n');
  }, 60_000);
});

describe('deleting a team', () => {
  it('takes its conversations and leaves its agents and what they did elsewhere', async () => {
    const team = store.channels.create({ kind: 'channel', name: 'ops', memberBotIds: [ana.id, ben.id] });
    const t = store.threads.create({ channelId: team.id, botId: ana.id, title: 'shared' });
    await talk(t.id, ana.id, 'the pelican budget');
    const own = dm(ana);
    await talk(own, ana.id, 'the heron budget');
    expect(await call<DataHolds>('data.holds', { channelId: team.id })).toMatchObject({ conversations: 1, receipts: 1, teams: [] });
    await call('data.delete', { channelId: team.id });
    expect(store.channels.get(team.id)).toBeUndefined();
    expect(onDisk()).not.toContain('pelican');
    expect(onDisk()).toContain('heron');
    expect(store.bots.require(ana.id).archived).toBe(false);
    await expect(call('data.delete', { channelId: team.id })).rejects.toThrow(/not here any more/);
    // A conversation with one agent is not a team, and goes with its agent.
    await expect(call('data.delete', { channelId: store.channels.dmFor(ana.id, 'Ana').id })).rejects.toThrow(/not here/);
  }, 60_000);
});

describe('deleting a workspace', () => {
  it('takes the conversations started in it, and leaves its agents and the first workspace', async () => {
    const it = store.spaces.create({ name: 'Acme', wall: 'fold', folder: null, botIds: [ana.id], budgetUsd: 0, keep: false, hush: 'all' });
    const t = dm(ana);
    store.spaces.put(t, it.id);
    await talk(t, ana.id, 'the osprey contract');
    await talk(dm(ben), ben.id, 'the wren contract');
    expect(await call<DataHolds>('data.holds', { spaceId: it.id })).toMatchObject({ conversations: 1, receipts: 1 });
    await call('data.delete', { spaceId: it.id });
    expect(store.spaces.get(it.id)).toBeUndefined();
    expect(onDisk()).not.toContain('osprey');
    expect(onDisk()).toContain('wren');
    expect(store.bots.get(ana.id)).toBeDefined();
    await expect(call('data.delete', { spaceId: 'main' })).rejects.toThrow(/This one stays/);
  }, 60_000);
});

describe('what was removed before', () => {
  it('is listed, and can be deleted', async () => {
    await talk(dm(ana), ana.id, 'the lynx note');
    store.bots.archive(ana.id);
    const before = await call<DataLeftovers>('data.leftovers', {});
    expect(before.agents.map((a) => a.name)).toEqual(['Ana']);
    expect(onDisk()).toContain('lynx');
    await call('data.delete', { botId: ana.id });
    expect((await call<DataLeftovers>('data.leftovers', {})).agents).toEqual([]);
    expect(onDisk()).not.toContain('lynx');
  }, 60_000);
});
