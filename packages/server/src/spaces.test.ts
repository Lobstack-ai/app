import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { composeSystemPrompt, homeSpaceOf, overSpaceBudget, type Id, type Space } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import type { PaymentService } from './payments/service.js';
import type { RpcDeps } from './rpc.js';
import { handlers } from './rpc.js';
import { spaceFor, spacesState } from './spaces.js';
import { memoryVault } from './vault.js';

/*
 * A workspace on the desktop can only narrow what an agent does: who works
 * there, how much the job may cost, and which folder. Held here, in the
 * service, not in the window that draws it.
 */

const at = (id: Id, botIds: Id[] | null): Space => ({ id, name: id, wall: 'fold', folder: null, botIds, budgetUsd: 0, keep: false, hush: 'all', closedAt: null, createdAt: '' });

describe('which workspace work belongs to', () => {
  const open = [at('main', null), at('a', ['x', 'y']), at('b', ['y'])];
  it('is the one the agent works in, when there is only one', () => {
    expect(homeSpaceOf('x', open)).toBe('a');
    expect(homeSpaceOf('y', open)).toBe('main');
    expect(homeSpaceOf('z', open)).toBe('main');
  });
  it('says how far over a payment goes', () => {
    const s = { ...at('a', null), name: 'Acme', budgetUsd: 50, spentUsd: 45 };
    expect(overSpaceBudget(s, 5)).toBeNull();
    expect(overSpaceBudget(s, 12.5)).toBe('This goes $7.50 over the $50 budget for Acme');
    expect(overSpaceBudget({ ...s, budgetUsd: 0 }, 999)).toBeNull();
  });
  it('is said to the agent', () => {
    const p = composeSystemPrompt({ bot: { name: 'L', role: '', systemPrompt: '', profileMd: '' }, workspace: { name: 'W', knowledgeMd: '' }, teammates: [], space: { name: 'Acme', folder: '/d/Acme', keep: true } });
    expect(p).toMatch(/“Acme” workspace\. Its folder is \/d\/Acme.*only open files in that folder/s);
  });
});

describe('workspaces, in the service', () => {
  let root: string;
  let store: Store;
  let bus: EventBus;
  let orchestrator: Orchestrator;
  let deps: RpcDeps;
  let ledger: Id;
  let scout: Id;

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'spaces-')));
    for (const d of ['home/Acme', 'home/Other', 'data/work']) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, 'home/Acme/plan.txt'), 'the plan');
    writeFileSync(join(root, 'home/Other/pay.txt'), 'the pay');
    vi.stubEnv('HOME', join(root, 'home'));
    store = openStore({ file: ':memory:', workspaceName: 'T' });
    bus = new EventBus();
    const runtime = createMockRuntime({ speed: 0, persistDir: join(root, 's') });
    await runtime.start();
    orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: join(root, 'data/work'), home: join(root, 'home'), protectedDirs: [join(root, 'data')] });
    deps = { store, bus, orchestrator, config: { dataDir: join(root, 'data') } } as unknown as RpcDeps;
    ledger = store.bots.create({ name: 'Ledger', role: '', systemPrompt: '', approvalPolicy: 'auto' }).id;
    scout = store.bots.create({ name: 'Scout', role: '', systemPrompt: '', approvalPolicy: 'auto' }).id;
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await orchestrator.shutdown();
    rmSync(root, { recursive: true, force: true });
  });

  const save = async (p: Parameters<(typeof handlers)['space.save']>[0]) => handlers['space.save'](p, deps);
  const talk = async (botId: Id, spaceId?: Id): Promise<Id> => {
    const channelId = store.channels.dmFor(botId, store.bots.require(botId).name).id;
    return (await handlers['thread.create']({ channelId, botId, ...(spaceId ? { spaceId } : {}) }, deps)).id;
  };
  const read = async (threadId: Id, botId: Id, path: string) => {
    const { runId } = await orchestrator.startRun({ threadId, botId, prompt: `use:read_local_file ${JSON.stringify({ path })}` });
    for (let i = 0; i < 200 && !store.approvals.listPending().length && store.runs.require(runId).status !== 'done'; i += 1) await new Promise((r) => setTimeout(r, 5));
    const waiting = store.approvals.listPending()[0];
    if (waiting) await orchestrator.decideApproval(waiting.id, 'approve_once');
    await orchestrator.waitFor(runId);
    return { asked: waiting !== undefined, ok: store.toolCalls.listByRun(runId).find((t) => t.tool === 'read_local_file')?.ok ?? null, steps: store.steps.listByRun(runId).map((s) => s.summary).join('\n') };
  };

  it('starts with one that holds everything, and cannot be closed or narrowed', async () => {
    const s = spacesState(store);
    expect(s.spaces).toMatchObject([{ id: 'main', name: 'Everyday', botIds: null, budgetUsd: 0 }]);
    expect(() => handlers['space.close']({ id: 'main' }, deps)).toThrow(/stays/);
    await expect(save({ id: 'main', budgetUsd: 20 })).rejects.toThrow(/every agent/);
    expect((await save({ id: 'main', name: 'Home', wall: 'sea', hush: 'money' })).spaces[0]).toMatchObject({ name: 'Home', wall: 'sea', hush: 'money' });
  });

  it('is the owner’s alone to change, and a teammate is told nothing about the others', async () => {
    await save({ name: 'Acme', folder: join(root, 'home/Acme'), botIds: [ledger] });
    const mate = { ...deps, caller: { kind: 'member', name: 'Sam' } } as unknown as RpcDeps;
    for (const [m, p] of [['space.save', { name: 'x' }], ['space.close', { id: 'main' }], ['space.reopen', { id: 'main' }]] as const) {
      await expect(async () => handlers[m](p as never, mate)).rejects.toThrow(/owns this computer/);
    }
    expect(await handlers['space.list']({}, mate)).toMatchObject({ spaces: [{ id: 'main' }], closed: [], threads: {} });
  });

  it('checks what it is given: a name of its own, a folder that is there, agents that are here', async () => {
    const a = await save({ name: ' Acme ', folder: join(root, 'home/Acme'), botIds: [ledger, 'gone', ledger], budgetUsd: 20, keep: true });
    expect(a.spaces[1]).toMatchObject({ name: 'Acme', folder: join(root, 'home/Acme'), botIds: [ledger], budgetUsd: 20, keep: true });
    await expect(save({ name: 'acme' })).rejects.toThrow('There’s already a workspace called acme');
    await expect(save({ name: 'B', folder: join(root, 'home/Nope') })).rejects.toThrow(/isn’t there/);
    await expect(save({ name: 'B', folder: join(root, 'data') })).rejects.toThrow(/Lobstack’s own data/);
    await expect(save({ name: 'B', keep: true })).rejects.toThrow('Pick a folder first');
    await expect(save({ name: '..', makeFolder: true })).rejects.toThrow(/can’t be a folder/);
    // Without its folder it can't keep anyone in one.
    expect((await save({ id: a.id, folder: null })).spaces[1]).toMatchObject({ folder: null, keep: false });
    const made = await save({ name: 'Spring: Fair', makeFolder: true });
    expect(made.spaces[2]!.folder).toBe(join(root, 'home/Documents/Spring- Fair'));
  });

  it('closes and opens again with everything it had, and finds a name if its own was taken', async () => {
    const a = await save({ name: 'Acme', botIds: [ledger], budgetUsd: 20 });
    const closed = await handlers['space.close']({ id: a.id }, deps);
    expect(closed).toMatchObject({ spaces: [{ id: 'main' }], closed: [{ id: a.id, budgetUsd: 20 }] });
    await save({ name: 'Acme' });
    const back = await handlers['space.reopen']({ id: a.id }, deps);
    expect(back.spaces.map((s) => s.name).sort()).toEqual(['Acme', 'Acme 2', 'Everyday']);
  });

  it('keeps out an agent that isn’t in it, from the first message and from work handed on', async () => {
    const a = await save({ name: 'Acme', botIds: [ledger] });
    await expect(talk(scout, a.id)).rejects.toThrow(/isn’t in the Acme workspace/);
    const t = await talk(ledger, a.id);
    expect(spacesState(store).threads).toEqual({ [t]: a.id });
    await expect(orchestrator.startRun({ threadId: t, botId: scout, prompt: 'hi' })).rejects.toThrow(/Scout isn’t in the Acme workspace/);
    await expect(
      (orchestrator as unknown as { handoff: (i: unknown) => Promise<unknown> }).handoff({ fromThreadId: t, fromBotId: ledger, toBotId: scout, task: 'look', fromMessageId: 'm', messageDepth: 0, depth: 0, startedBy: null, unattended: false, client: null, inPlace: false }),
    ).rejects.toThrow(/Scout isn’t in the Acme workspace/);
    await save({ id: a.id, botIds: [ledger, scout] });
    await expect(orchestrator.startRun({ threadId: t, botId: scout, prompt: 'hi' })).resolves.toBeTruthy();
  });

  it('stays with the workspace it was started in, even when who works where changes', async () => {
    const a = await save({ name: 'Acme', botIds: [ledger] });
    const t = await talk(ledger);
    await orchestrator.startRun({ threadId: t, botId: ledger, prompt: 'hi' }).then(({ runId }) => orchestrator.waitFor(runId));
    // Its only workspace, though nobody said so.
    expect(spaceFor(store, t, ledger).id).toBe(a.id);
    await save({ name: 'Two', botIds: [ledger] });
    expect(spaceFor(store, t, ledger).id).toBe(a.id);
    expect(spaceFor(store, await talk(ledger), ledger).id).toBe('main');
  });

  it('stops at its budget, counting what the work cost, and carries on when it is raised', async () => {
    const a = await save({ name: 'Acme', botIds: [ledger], budgetUsd: 20 });
    const t = await talk(ledger, a.id);
    const { runId } = await orchestrator.startRun({ threadId: t, botId: ledger, prompt: 'hi' });
    await orchestrator.waitFor(runId);
    store.runs.addUsage(runId, { tokensIn: 0, tokensOut: 0, tokensCached: 0, costUsd: 25 } as never);
    expect(spacesState(store).spaces[1]!.spentUsd).toBeGreaterThanOrEqual(25);
    await expect(orchestrator.startRun({ threadId: t, botId: ledger, prompt: 'more' })).rejects.toMatchObject({ code: 'budget_exceeded', message: expect.stringContaining('Acme has used its $20 budget') });
    // Elsewhere the agent works on: the budget is this job's.
    await expect(orchestrator.startRun({ threadId: await talk(ledger, 'main'), botId: ledger, prompt: 'hi' })).resolves.toBeTruthy();
    await save({ id: a.id, budgetUsd: 50 });
    await expect(orchestrator.startRun({ threadId: t, botId: ledger, prompt: 'more' })).resolves.toBeTruthy();
  });

  it('asks about a payment the agent’s own rules would have let through, when it goes over', async () => {
    const a = await save({ name: 'Acme', botIds: [ledger], budgetUsd: 20 });
    const t = await talk(ledger, a.id);
    orchestrator.attachPayments({ policy: () => ({ action: 'auto_approve', reason: 'small' }), enabled: () => false } as unknown as PaymentService);
    const judge = (usd: string, unattended = false) =>
      (orchestrator as unknown as { policyFor: (b: Id, r: unknown, ask: unknown, s: Set<string>) => { action: string } }).policyFor(
        ledger,
        { threadId: t, runId: 'r', unattended, taint: null },
        { requestId: 'q', kind: 'payment', target: 'wallet', detail: `pay_0 pay ${usd} USDC to shop`, intention: '', readOnly: false, server: null, args: {}, canRememberForSession: false },
        new Set(),
      );
    expect(judge('5.00').action).toBe('auto_approve');
    expect(judge('25.00').action).toBe('ask');
    expect(judge('25.00', true).action).toBe('auto_deny');
  });

  it('keeps agents in its folder, whatever they were allowed elsewhere, and only while they work there', async () => {
    const acme = join(root, 'home/Acme');
    const a = await save({ name: 'Acme', folder: acme, botIds: [ledger], keep: true });
    store.folderGrants.allow(ledger, join(root, 'home/Other'));
    const t = await talk(ledger, a.id);
    const inside = await read(t, ledger, join(acme, 'plan.txt'));
    expect(inside).toMatchObject({ asked: true, ok: true });
    const out = await read(t, ledger, join(root, 'home/Other/pay.txt'));
    expect(out.asked).toBe(false);
    expect(out.ok).not.toBe(true);
    expect(await read(await talk(ledger, 'main'), ledger, join(root, 'home/Other/pay.txt'))).toMatchObject({ asked: false, ok: true });
    await save({ id: a.id, keep: false });
    expect(await read(t, ledger, join(root, 'home/Other/pay.txt'))).toMatchObject({ ok: true });
  });

  it('won’t promise a folder to a program that opens files by itself', async () => {
    const a = await save({ name: 'Acme', folder: join(root, 'home/Acme'), botIds: [ledger], keep: true });
    store.bots.update(ledger, { runtime: 'acp:claude-code' });
    const t = await talk(ledger, a.id);
    await expect(orchestrator.startRun({ threadId: t, botId: ledger, prompt: 'hi' })).rejects.toThrow(/opens files by itself/);
  });
});
