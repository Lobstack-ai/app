import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AgentRuntime, RunFinishStatus, StartSessionSpec } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { RuntimeHost } from './runtimeHost.js';
import { memoryVault } from './vault.js';

/*
 * The run id reaches the engine with every session, and the end of every run
 * reaches the engine's `finishRun` -- through the host, which is what the
 * daemon really holds. What the Gateway engine then does with both is
 * runtime/src/runFinish.test.ts.
 */

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'runid-'));
  dirs.push(dir);
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const mock = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
  const finished: Array<[string, RunFinishStatus]> = [];
  const idsSeen: Array<string | null> = [];
  const spy: AgentRuntime = {
    get engine() {
      return mock.engine;
    },
    get capabilities() {
      return mock.capabilities;
    },
    start: () => mock.start(),
    stop: () => mock.stop(),
    auth: () => mock.auth(),
    models: () => mock.models(),
    startSession: async (spec: StartSessionSpec) => {
      idsSeen.push(spec.runId?.() ?? null);
      return mock.startSession(spec);
    },
    resumeSession: async (id: string, spec: StartSessionSpec) => {
      idsSeen.push(spec.runId?.() ?? null);
      return mock.resumeSession(id, spec);
    },
    finishRun: (runId, status) => {
      finished.push([runId, status]);
    },
  };
  const host = new RuntimeHost(spy);
  await host.start();
  const orchestrator = new Orchestrator(store, host, new EventBus(), new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir });
  const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '', approvalPolicy: 'auto' });
  const dm = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: dm.id, botId: bot.id });
  return { store, orchestrator, bot, thread, finished, idsSeen, close: async () => { await orchestrator.shutdown(); await host.stop(); } };
}

describe('run identity', () => {
  it('hands the engine the run id and tells it when each run ends, once', async () => {
    const t = await setup();
    const a = await t.orchestrator.startRun({ threadId: t.thread.id, botId: t.bot.id, prompt: 'hello' });
    await t.orchestrator.waitFor(a.runId);
    const b = await t.orchestrator.startRun({ threadId: t.thread.id, botId: t.bot.id, prompt: 'again' });
    await t.orchestrator.waitFor(b.runId);
    expect(t.idsSeen[0]).toBe(a.runId);
    expect(t.finished).toEqual([
      [a.runId, 'done'],
      [b.runId, 'done'],
    ]);
    await t.close();
  });

  it('a host whose engine has nothing to tell does nothing, and never throws', () => {
    const plain = createMockRuntime({ speed: 0 });
    expect(plain.finishRun).toBeUndefined();
    const host = new RuntimeHost(plain);
    expect(() => host.finishRun('run_1', 'done')).not.toThrow();
    const angry = new RuntimeHost({ ...plain, engine: 'mock', capabilities: plain.capabilities, finishRun: () => { throw new Error('boom'); } } as AgentRuntime);
    expect(() => angry.finishRun('run_1', 'failed')).not.toThrow();
  });
});
