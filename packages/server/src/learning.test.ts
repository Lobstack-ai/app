import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Approval, EventName, MethodResults } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Dispatcher } from './dispatch.js';
import { LearningService } from './learning.js';
import { Orchestrator } from './orchestrator.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { TasteService } from './taste.js';
import { memoryVault } from './vault.js';

/*
 * Bots that learn, phase 1, on the daemon: runs get their outcome as they
 * end, feedback changes it, a person's answer settles a run that was waiting,
 * and the scorecard the window asks for says the same.
 */

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'learning-'));
  dirs.push(dir);
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const bus = new EventBus();
  const events: Array<[EventName, unknown]> = [];
  bus.onAny((e, d) => events.push([e, d]));
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
  await runtime.start();
  const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir });
  const dispatcher = new Dispatcher(store, bus, orchestrator);
  orchestrator.attachDispatcher(dispatcher);
  const taste = new TasteService(store, bus, {});
  orchestrator.attachFeedback(taste);
  const learning = new LearningService(store, bus);
  learning.start();
  const bot = store.bots.create({ name: 'Reports', role: '', systemPrompt: '' });
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 'Weekly' });
  const deps = { store, bus, orchestrator, dispatcher, taste, runtime, workspaceDir: dir } as unknown as RpcDeps;
  const call = <T,>(m: string, p: unknown = {}) => dispatch(m, p, deps) as Promise<T>;
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 200 && store.runs.active().length > 0; i += 1) await new Promise((r) => setTimeout(r, 10));
  };
  const say = async (body: string): Promise<void> => {
    await call<MethodResults['message.send']>('message.send', { threadId: thread.id, body });
    await settle();
  };
  const card = () => call<MethodResults['bot.scorecard']>('bot.scorecard', { botId: bot.id });
  const metric = async (key: string) => (await card()).scorecard.metrics.find((m) => m.key === key)!;
  return {
    store,
    bus,
    events,
    bot,
    thread,
    call,
    settle,
    say,
    card,
    metric,
    close: async () => {
      learning.stop();
      await orchestrator.shutdown();
      await runtime.stop();
    },
  };
}

describe('outcomes on the daemon', () => {
  it('a run gets its outcome when it ends, and a correction changes it', async () => {
    const t = await setup();
    await t.say('What did we ship this week?');
    const [first] = t.store.runs.listByThread(t.thread.id);
    expect(first!.outcome).toBe('finished');
    expect(t.events.some(([e, d]) => e === 'score.updated' && (d as { botId: string }).botId === t.bot.id)).toBe(true);
    expect(await t.metric('first_try')).toMatchObject({ num: 1, den: 1, value: 1 });

    await t.say('No, I meant last week');
    const runs = t.store.runs.listByThread(t.thread.id);
    expect(runs.map((r) => r.outcome)).toEqual(['finished_with_changes', 'finished']);
    expect(await t.metric('first_try')).toMatchObject({ num: 1, den: 2 });
    expect(await t.metric('corrections_per_run')).toMatchObject({ num: 1, den: 2 });
    await t.close();
  });

  it('a denial makes the run denied, and counts as an approval a person decided', async () => {
    const t = await setup();
    await t.call('message.send', { threadId: t.thread.id, body: 'delete the stale records' });
    let approval: Approval | undefined;
    for (let i = 0; i < 100 && !approval; i += 1) {
      approval = t.store.approvals.listPending()[0];
      if (!approval) await new Promise((r) => setTimeout(r, 10));
    }
    await t.call('approval.decide', { approvalId: approval!.id, decision: 'deny' });
    await t.settle();
    expect(t.store.runs.get(approval!.runId)?.outcome).toBe('denied');
    expect(await t.metric('kept_unedited')).toMatchObject({ num: 0, den: 1 });
    await t.close();
  });

  it('a run that asked a question waits for the answer, and the answer settles it', async () => {
    const t = await setup();
    await t.say('use:ask_human {"question":"Which week?"}');
    const [asked] = t.store.runs.listByThread(t.thread.id);
    expect(asked!.status).toBe('done');
    expect(asked!.outcome).toBeNull();
    let card = await t.card();
    expect(card.scorecard.runs).toBe(0);
    expect(card.runs[0]).toMatchObject({ runId: asked!.id, outcome: null });

    await t.say('Last week');
    expect(t.store.runs.get(asked!.id)?.outcome).toBe('finished');
    card = await t.card();
    expect(card.scorecard.runs).toBe(2);
    await t.close();
  });

  it('lists the last runs newest first, linked by id', async () => {
    const t = await setup();
    await t.say('one');
    await t.say('two');
    const { runs } = await t.card();
    expect(runs.map((r) => r.prompt)).toEqual(['two', 'one']);
    expect(runs.every((r) => t.store.runs.get(r.runId))).toBe(true);
    await t.close();
  });

  it('refuses a bot that is not there', async () => {
    const t = await setup();
    await expect(t.call('bot.scorecard', { botId: 'bot_nope' })).rejects.toThrow(/not here/);
    await t.close();
  });
});
