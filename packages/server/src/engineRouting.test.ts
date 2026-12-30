import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntime, Id, StartSessionSpec } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { RuntimeHost } from './runtimeHost.js';
import { seedIfEmpty } from './seed.js';
import { memoryVault } from './vault.js';

/**
 * One engine per agent, through the orchestrator: an agent on an outside
 * agent (`acp:...`) is served by that engine, every other agent by the
 * default one, and moving an agent between them opens a session on the
 * engine it moved to -- never hands one engine's session to the other.
 */

let root: string;
let store: Store;
let orchestrator: Orchestrator;
let defaultModels: string[];
let outsideModels: string[];

/** The mock engine, writing down the model of every session it opens. */
function recording(seen: string[], reply: string): AgentRuntime {
  const inner = createMockRuntime({ speed: 0, reply: () => reply });
  return {
    ...inner,
    engine: inner.engine,
    capabilities: inner.capabilities,
    startSession: (spec: StartSessionSpec) => {
      seen.push(spec.model);
      return inner.startSession(spec);
    },
    resumeSession: (id: string, spec: StartSessionSpec) => {
      seen.push(`resume:${spec.model}`);
      return inner.resumeSession(id, spec);
    },
  };
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'engine-routing-'));
  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  defaultModels = [];
  outsideModels = [];
  const runtime = new RuntimeHost(recording(defaultModels, 'from the default engine'), [
    { prefix: 'acp:', runtime: recording(outsideModels, 'from the outside agent') },
  ]);
  await runtime.start();
  orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), {
    workDir: root,
    attachmentDir: root,
  });
  seedIfEmpty(store, bus);
});

afterEach(async () => {
  await orchestrator.shutdown();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

async function run(threadId: Id, botId: Id, prompt: string): Promise<string> {
  const { runId } = await orchestrator.startRun({ threadId, botId, prompt });
  while (!['done', 'failed', 'cancelled'].includes(store.runs.require(runId).status)) {
    await new Promise((r) => setTimeout(r, 5));
  }
  const r = store.runs.require(runId);
  expect(r.status).toBe('done');
  return store.messages.get(r.messageId!)!.bodyMd;
}

describe('an agent on an outside agent', () => {
  it('is served by that engine, and moving it opens a session on the engine it moved to', async () => {
    const bot = store.bots.findByName('Ops')!;
    const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 't' });

    expect(await run(thread.id, bot.id, 'hello')).toContain('from the default engine');
    const first = store.history.sessionFor(thread.id, bot.id)!;
    expect(first.startsWith('acp:')).toBe(false);

    // Picked "Claude Code" in its model picker.
    store.bots.update(bot.id, { modelPolicy: { primary: 'acp:claude-code', light: bot.modelPolicy.light } });
    expect(await run(thread.id, bot.id, 'and now?')).toContain('from the outside agent');
    const second = store.history.sessionFor(thread.id, bot.id)!;
    // Saved under the outside engine's prefix, so it only ever goes back there.
    expect(second.startsWith('acp:')).toBe(true);
    expect(outsideModels).toEqual(['acp:claude-code']);

    // And back: the default engine opens a fresh session rather than being handed the outside agent's id.
    store.bots.update(bot.id, { modelPolicy: bot.modelPolicy });
    expect(await run(thread.id, bot.id, 'back again')).toContain('from the default engine');
    expect(outsideModels).toEqual(['acp:claude-code']);
    expect(defaultModels.filter((m) => m.startsWith('resume:'))).toEqual([]);
    expect(store.history.sessionFor(thread.id, bot.id)!.startsWith('acp:')).toBe(false);
  }, 30_000);

  it('is served by its runtime field, the models it keeps unused until it moves back', async () => {
    const bot = store.bots.findByName('Ops')!;
    const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 't' });
    // Runtime › Claude Code on its Brain tab: the model policy is left as it was.
    store.bots.update(bot.id, { runtime: 'acp:claude-code' });
    expect(store.bots.require(bot.id).modelPolicy).toEqual(bot.modelPolicy);
    expect(await run(thread.id, bot.id, 'hi')).toContain('from the outside agent');
    expect(outsideModels).toEqual(['acp:claude-code']);
    store.bots.update(bot.id, { runtime: null });
    expect(await run(thread.id, bot.id, 'back')).toContain('from the default engine');
    expect(defaultModels.at(-1)).not.toMatch(/^acp:/);
  }, 30_000);

  it('leaves the other agents on the default engine', async () => {
    const ops = store.bots.findByName('Ops')!;
    const other = store.bots.list().find((b) => b.id !== ops.id)!;
    store.bots.update(ops.id, { modelPolicy: { primary: 'acp:codex', light: ops.modelPolicy.light } });
    const t1 = store.threads.create({ channelId: store.channels.dmFor(ops.id, ops.name).id, botId: ops.id, title: 'a' });
    const t2 = store.threads.create({ channelId: store.channels.dmFor(other.id, other.name).id, botId: other.id, title: 'b' });
    expect(await run(t1.id, ops.id, 'hi')).toContain('from the outside agent');
    expect(await run(t2.id, other.id, 'hi')).toContain('from the default engine');
  }, 30_000);
});
