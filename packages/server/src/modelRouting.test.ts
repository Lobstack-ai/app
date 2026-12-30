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

/** Routing limits end to end: the workspace sets them, an agent tightens them, the run records why. */
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'routing-'));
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
    modelPolicy: { primary: 'claude-sonnet-5', light: 'claude-haiku-5' },
  });
  const ch = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: ch.id, botId: bot.id });
  return { store, runtime, orch, bot, thread, close: async () => { await orch.shutdown(); await runtime.stop(); } };
}

describe('model routing, end to end', () => {
  it('sends no limits and records the model that answered, when nothing is set', async () => {
    const t = await setup();
    const { runId } = await t.orch.startRun({ threadId: t.thread.id, botId: t.bot.id, prompt: 'hello' });
    await t.orch.waitFor(runId);
    expect(t.runtime.lastTurn.last?.opts).toEqual({ model: 'claude-sonnet-5', reasoning: false });
    expect(t.store.runs.get(runId)!.route).toEqual({ engine: 'mock', model: 'claude-sonnet-5' });
    await t.close();
  });

  it('hands the turn the workspace’s limits, tightened by the agent’s', async () => {
    const t = await setup();
    t.store.workspace.update({ modelRouting: { companies: ['anthropic', 'openai'], maxCallUsd: 0.5, fallback: ['claude-haiku-5'] } });
    t.store.bots.update(t.bot.id, { routing: { preset: 'specific', constraints: { maxCallUsd: 0.1, overLimit: 'refuse' } } });
    const { runId } = await t.orch.startRun({ threadId: t.thread.id, botId: t.bot.id, prompt: 'hello' });
    await t.orch.waitFor(runId);
    const route = t.runtime.lastTurn.last?.opts?.route;
    expect(route).toMatchObject({ companies: ['anthropic', 'openai'], maxCallUsd: 0.1, overLimit: 'refuse', fallback: ['claude-haiku-5'], exact: true });
    await t.close();
  });

  it('fails the run up front, saying why, when the two allowed lists share nothing', async () => {
    const t = await setup();
    t.store.workspace.update({ modelRouting: { companies: ['openai'] } });
    t.store.bots.update(t.bot.id, { routing: { preset: 'specific', constraints: { companies: ['anthropic'] } } });
    const { runId } = await t.orch.startRun({ threadId: t.thread.id, botId: t.bot.id, prompt: 'hello' });
    await t.orch.waitFor(runId);
    const run = t.store.runs.get(runId)!;
    expect(run.status).toBe('failed');
    expect(run.error).toMatch(/have nothing in common/);
    await t.close();
  });
});
