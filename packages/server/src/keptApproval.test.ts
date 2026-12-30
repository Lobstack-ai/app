import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Approval, Id, PermissionAsk } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { KEPT_DENIED, KEPT_WAITING, carriedYes, isCarriedCall } from './keptApproval.js';
import { Orchestrator } from './orchestrator.js';
import { seedIfEmpty } from './seed.js';
import { memoryVault } from './vault.js';

/* One database, and as many starts of the app on it as a test asks for. */
let dir: string;
let store: Store;
let runtime: ReturnType<typeof createMockRuntime>;
let app: Orchestrator;
let botId: Id;
let threadId: Id;

async function start(): Promise<Orchestrator> {
  runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 'sessions') });
  await runtime.start();
  return new Orchestrator(store, runtime, new EventBus(), new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir });
}

/** `clean`: the app was asked to stop. Otherwise it was killed, and nothing got to tidy up. */
async function restart(clean: boolean, engineRemembers = false): Promise<void> {
  if (clean) await app.shutdown({ graceMs: 500 });
  /* Most engines forget a request they were killed under. The mock, like Copilot, offers it again. */
  else if (!engineRemembers) rmSync(join(dir, 'sessions'), { recursive: true, force: true });
  app = await start();
  app.reconcileOnBoot();
}

async function until<T>(get: () => T | undefined | false): Promise<T> {
  for (let i = 0; i < 1000; i += 1) {
    const v = get();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('it never happened');
}

const pending = (): Promise<Approval> => until(() => store.approvals.listPending()[0]);
const runsHere = () => store.runs.listByThread(threadId);

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'kept-'));
  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  seedIfEmpty(store, new EventBus());
  app = await start();
  const bot = store.bots.findByName('Research')!;
  botId = bot.id;
  threadId = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId, title: 'T' }).id;
});

afterEach(async () => {
  await app.shutdown({ graceMs: 500 });
  await runtime.stop();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('a request waiting for a yes when the app restarts', () => {
  for (const [how, clean] of [['is stopped', true], ['is killed', false]] as const) {
    it(`is still there after the app ${how}, and a yes carries the work on without asking twice`, async () => {
      const { runId, messageId } = await app.startRun({ threadId, botId, prompt: 'write to notes.md' });
      const asked = await pending();
      await restart(clean);

      expect(store.approvals.require(asked.id).state).toBe('pending');
      expect(store.runs.require(runId).status).toBe('awaiting_approval');
      if (clean) expect(store.messages.get(messageId)?.bodyMd).toBeTruthy();

      await app.decideApproval(asked.id, 'approve_once');
      const next = await until(() => runsHere().find((r) => r.id !== runId));
      expect((await app.waitFor(next.id)).status).toBe('done');
      expect(store.runs.require(runId).status).toBe('done');
      expect(store.approvals.listPending()).toHaveLength(0);
      expect(store.approvals.require(asked.id).state).toBe('granted');
      expect(store.approvals.listByRun(next.id).every((a) => a.state === 'granted' && a.detailJson!.includes(asked.id))).toBe(true);
    });
  }

  it('survives a second restart before anyone answers', async () => {
    await app.startRun({ threadId, botId, prompt: 'write to notes.md' });
    const asked = await pending();
    await restart(true);
    await restart(false);
    expect(store.approvals.require(asked.id).state).toBe('pending');
  });

  it('does nothing on a no', async () => {
    const { runId, messageId } = await app.startRun({ threadId, botId, prompt: 'write to notes.md' });
    const asked = await pending();
    store.messages.setBody(messageId, '');
    await restart(false);
    expect(store.messages.get(messageId)?.bodyMd).toBe(KEPT_WAITING);
    await app.decideApproval(asked.id, 'deny');
    expect(store.runs.require(runId).status).toBe('cancelled');
    expect(store.messages.get(messageId)?.bodyMd).toBe(KEPT_DENIED);
    expect(runsHere()).toHaveLength(1);
  });

  it('can be stopped, which takes the request down', async () => {
    const { runId } = await app.startRun({ threadId, botId, prompt: 'write to notes.md' });
    const asked = await pending();
    await restart(true);
    await app.interrupt(runId);
    expect(store.approvals.require(asked.id).state).toBe('expired');
    expect(store.runs.require(runId).status).toBe('cancelled');
  });

  it('keeps the card when the agent is busy, and takes the answer once it is free', async () => {
    const first = await app.startRun({ threadId, botId, prompt: 'write to notes.md' });
    const asked = await pending();
    await restart(true);
    const second = await app.startRun({ threadId, botId, prompt: 'send a message' });
    await until(() => store.approvals.listPending().length === 2);
    await expect(app.decideApproval(asked.id, 'approve_once')).rejects.toThrow();
    expect(store.approvals.require(asked.id).state).toBe('pending');
    await app.interrupt(second.runId);
    await app.decideApproval(asked.id, 'approve_once');
    expect(store.runs.require(first.runId).status).toBe('done');
  });

  it('settles a request the engine itself offers again, and a second go asks', async () => {
    const { runId } = await app.startRun({ threadId, botId, prompt: 'write to notes.md' });
    const asked = await pending();
    await restart(false, true);
    await app.decideApproval(asked.id, 'approve_once');
    /* The yes went to the call that was waiting. The mock then makes it once more, which is a new question. */
    const again = await pending();
    expect(again.id).not.toBe(asked.id);
    expect(again.runId).not.toBe(runId);
    await app.decideApproval(again.id, 'deny');
    expect((await app.waitFor(again.runId)).status).toBe('done');
  });

  it('never leaves two cards up for the same call', async () => {
    const first = await app.startRun({ threadId, botId, prompt: 'write to notes.md' });
    const asked = await pending();
    await restart(true);
    await app.startRun({ threadId, botId, prompt: 'write to notes.md' });
    await until(() => store.approvals.require(asked.id).state === 'expired');
    await until(() => store.approvals.listPending().length === 1);
    expect(store.runs.require(first.runId).status).toBe('cancelled');
  });

  it('does not keep money, or a run with two requests open', async () => {
    const money = await app.startRun({ threadId, botId, prompt: 'refund it' });
    const asked = await pending();
    await restart(false);
    expect(store.approvals.require(asked.id).state).toBe('expired');
    expect(store.runs.require(money.runId).status).toBe('failed');

    const both = await app.startRun({ threadId, botId, prompt: 'do both' });
    await until(() => store.approvals.listPending().length === 2);
    await restart(false);
    expect(store.approvals.listPending()).toHaveLength(0);
    expect(store.runs.require(both.runId).status).toBe('failed');
  });
});

describe('what a carried yes is worth', () => {
  const ask = { requestId: 'r', kind: 'mcp', server: 'mail', target: 'mail.send', intention: 'Send', detail: 'to: a', args: { to: 'a', body: 'hi' }, readOnly: false } as unknown as PermissionAsk;
  const approval = { id: 'apr_1', kind: 'mcp', target: 'mail.send', detail: 'to: a', detailJson: JSON.stringify({ server: 'mail', args: { body: 'hi', to: 'a' } }) } as unknown as Approval;

  it('is the same call and no other', () => {
    const yes = carriedYes(approval, null);
    expect(isCarriedCall(yes, ask)).toBe(true);
    for (const other of [{ args: { to: 'b', body: 'hi' } }, { args: { to: 'a', body: 'hi', cc: 'b' } }, { target: 'mail.delete' }, { server: 'mail2' }, { kind: 'shell' }, { detail: 'to: b' }]) {
      expect(isCarriedCall(yes, { ...ask, ...other } as PermissionAsk)).toBe(false);
    }
  });

  it('never covers a call whose secret the card could not show', () => {
    const hidden = { ...approval, detailJson: JSON.stringify({ server: 'mail', args: { to: 'a', body: '[redacted]' } }) } as Approval;
    expect(isCarriedCall(carriedYes(hidden, null), ask)).toBe(false);
  });
});
