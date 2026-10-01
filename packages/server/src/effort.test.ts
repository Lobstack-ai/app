import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createMockRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { memoryVault } from './vault.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'effort-'));
  dirs.push(dir);
  const store = openStore({ file: ':memory:' });
  const bus = new EventBus();
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
  await runtime.start();
  const orch = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir });
  const bot = store.bots.create({
    name: 'Ada',
    role: '',
    systemPrompt: '',
    modelPolicy: { primary: 'claude-sonnet-5', light: 'claude-haiku-5', heavy: 'claude-opus-5' },
  });
  const ch = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: ch.id, botId: bot.id });
  return { store, runtime, orch, bot, thread, close: async () => { await orch.shutdown(); await runtime.stop(); } };
}

describe('the thinking dial, end to end', () => {
  it('runs Deliberate on the primary model by default, as before', async () => {
    const t = await setup();
    const { runId } = await t.orch.startRun({ threadId: t.thread.id, botId: t.bot.id, prompt: 'hello' });
    await t.orch.waitFor(runId);
    expect(t.store.runs.get(runId)!.effort).toBe('deliberate');
    expect(t.runtime.lastTurn.last?.opts).toEqual({ model: 'claude-sonnet-5', reasoning: false });
    await t.close();
  });

  it('Quick uses the light model; Deep the heavy one, with its reasoning kept whole in one step', async () => {
    const t = await setup();
    const quick = await t.orch.startRun({ threadId: t.thread.id, botId: t.bot.id, prompt: 'quick one', effort: 'quick' });
    await t.orch.waitFor(quick.runId);
    expect(t.runtime.lastTurn.last?.opts).toEqual({ model: 'claude-haiku-5', reasoning: false });

    const deep = await t.orch.startRun({ threadId: t.thread.id, botId: t.bot.id, prompt: 'think hard', effort: 'deep' });
    await t.orch.waitFor(deep.runId);
    expect(t.runtime.lastTurn.last?.opts).toEqual({ model: 'claude-opus-5', reasoning: true });
    const thinks = t.store.steps.listByRun(deep.runId).filter((s) => s.kind === 'think' && s.reasoning);
    expect(thinks).toHaveLength(1);
    expect(thinks[0]!.reasoning).toBe('Weighing the request. Checking what was asked against what I know. Then answering.');
    expect(thinks[0]!.summary).toBe('Weighing the request. Checking what was asked against what I know. Then answering.');
    await t.close();
  });

  it('uses the bot’s own default when the message names none', async () => {
    const t = await setup();
    t.store.bots.update(t.bot.id, { thinkingDefault: 'deep' });
    const { runId } = await t.orch.startRun({ threadId: t.thread.id, botId: t.bot.id, prompt: 'hello' });
    await t.orch.waitFor(runId);
    expect(t.store.runs.get(runId)!.effort).toBe('deep');
    await t.close();
  });
});
