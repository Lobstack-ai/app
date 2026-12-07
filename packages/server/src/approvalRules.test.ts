import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApprovalRule, Id } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { seedIfEmpty } from './seed.js';
import { memoryVault } from './vault.js';

/**
 * An agent's approval rules on the real gate (migration 48): the mock engine
 * asks for a file write (`write`), an email (`send`) and a PayPal refund
 * (`refund`), and the rules decide them before anybody is asked.
 */

interface World {
  store: Store;
  orchestrator: Orchestrator;
  connectors: ConnectorManager;
  botId: Id;
  threadId: Id;
  dir: string;
  close(): Promise<void>;
}

async function world(): Promise<World> {
  const dir = mkdtempSync(join(tmpdir(), 'rules-'));
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  const runtime = createMockRuntime({ speed: 0 });
  await runtime.start();
  const connectors = new ConnectorManager(store, memoryVault());
  const orchestrator = new Orchestrator(store, runtime, bus, connectors, { workDir: dir, attachmentDir: dir });
  seedIfEmpty(store, bus);
  const bot = store.bots.findByName('Ops')!;
  store.bots.update(bot.id, { approvalPolicy: 'ask_on_write' });
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 't' });
  return {
    store,
    orchestrator,
    connectors,
    botId: bot.id,
    threadId: thread.id,
    dir,
    async close() {
      await orchestrator.shutdown();
      await runtime.stop();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

let w: World | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

/** Run `prompt` once; return its approval rows once the run is parked or done. */
async function run(w: World, prompt: string) {
  const { runId } = await w.orchestrator.startRun({ threadId: w.threadId, botId: w.botId, prompt });
  for (let i = 0; i < 400; i++) {
    const rows = w.store.approvals.listByRun(runId);
    const run = w.store.runs.get(runId);
    if (rows.some((a) => a.state === 'pending') || run?.endedAt) return { runId, rows };
    await new Promise((r) => setTimeout(r, 5));
  }
  return { runId, rows: w.store.approvals.listByRun(runId) };
}

const rules = (w: World, list: ApprovalRule[], toolsOff: string[] = []): void => {
  w.store.bots.update(w.botId, { approvalRules: list, toolsOff });
};
const r = (over: Partial<ApprovalRule>): ApprovalRule => ({ id: 'r', kind: null, server: null, tool: null, decision: 'allow', ...over });

describe('approval rules on the real gate', () => {
  it('no rules: the preset asks about a file change, as before', async () => {
    w = await world();
    const { rows } = await run(w, 'write the note');
    expect(rows.map((a) => a.state)).toEqual(['pending']);
  });

  it('Allow in a folder: the change runs without asking, and the row says a rule decided it', async () => {
    w = await world();
    rules(w, [r({ id: 'notes', kind: 'write', when: { path: { prefix: 'notes' } } })]);
    const { runId, rows } = await run(w, 'write the note');
    await w.orchestrator.waitFor(runId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: 'granted', decidedBy: 'policy' });
    expect(JSON.parse(rows[0]!.detailJson ?? '{}')).toMatchObject({ ruleId: 'notes' });
  });

  it('Don’t allow outside a folder: refused, and the agent is told why', async () => {
    w = await world();
    rules(w, [r({ id: 'out', kind: 'write', when: { path: { prefix: 'reports', outside: true } }, decision: 'deny' })]);
    const { runId, rows } = await run(w, 'write the note');
    await w.orchestrator.waitFor(runId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: 'denied', decidedBy: 'policy' });
    expect(JSON.parse(rows[0]!.detailJson ?? '{}').reason).toMatch(/approval rules do not allow this/);
  });

  it('Ask on Never ask: it asks, and offers no "for this session"', async () => {
    w = await world();
    w.store.bots.update(w.botId, { approvalPolicy: 'auto' });
    rules(w, [r({ id: 'mail', server: 'mock-mail', tool: 'send_*', decision: 'ask' })]);
    const { rows } = await run(w, 'send the update');
    expect(rows.map((a) => a.state)).toEqual(['pending']);
    const detail = JSON.parse(rows[0]!.detailJson ?? '{}');
    expect(detail).toMatchObject({ canRememberForSession: false, ruleId: 'mail', towardAskingLess: null });
  });

  it('Allow on a money connector still asks: no rule buys past a refund', async () => {
    w = await world();
    rules(w, [r({ id: 'all' }), r({ id: 'paypal', server: 'paypal', tool: 'create_refund' })]);
    const { rows } = await run(w, 'refund the order');
    expect(rows.map((a) => a.state)).toEqual(['pending']);
  });

  it('a tool turned off is refused at the gate too, even on Never ask', async () => {
    w = await world();
    w.store.bots.update(w.botId, { approvalPolicy: 'auto' });
    rules(w, [r({ id: 'all' })], ['mock-mail/send_message']);
    const { runId, rows } = await run(w, 'send the update');
    await w.orchestrator.waitFor(runId);
    expect(rows[0]).toMatchObject({ state: 'denied' });
    expect(JSON.parse(rows[0]!.detailJson ?? '{}').reason).toMatch(/turned off/);
  });
});

describe('tools turned off leave the toolset', () => {
  it('a connector spec carries them as excluded, and an allow-list loses them', async () => {
    w = await world();
    const c = w.store.connectors.create({ kind: 'filesystem', label: 'Files', transport: 'stdio', config: { root: w.dir } });
    const plain = await w.connectors.specsFor([c.id], { profileScope: { botId: w.botId }, toolsOff: ['filesystem/write_file', 'github/x'] });
    expect(plain.specs[0]?.excludeTools).toEqual(['write_file']);
    const listed = await w.connectors.specsFor([c.id], {
      profileScope: { botId: w.botId },
      toolAllowlist: ['filesystem/read_file', 'filesystem/write_file'],
      toolsOff: ['filesystem/write_file'],
    });
    expect(listed.specs[0]?.tools).toEqual(['read_file']);
    const none = await w.connectors.specsFor([c.id], { profileScope: { botId: w.botId } });
    expect(none.specs[0]?.excludeTools).toBeUndefined();
  });
});
