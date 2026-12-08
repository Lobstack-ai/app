import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AgentRuntime, StartSessionSpec } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { MCP_OAUTH_KEY, writeStoredOAuth } from './connectors/mcpAuth.js';
import { Orchestrator } from './orchestrator.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { memoryVault } from './vault.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/**
 * 0.11.17: Brandon connected Tavily and ticked it for Prospecting, and
 * Prospecting said "No Tavily search, extract or crawl tool appeared in this
 * run". A thread's engine session -- and the MCP servers it started -- is kept
 * for the next message, and was only reopened when a connector's read-only
 * switch changed. Tavily has no such switch, so ticking it changed nothing the
 * reuse check looked at, and every later run in the thread had no Tavily.
 */
describe('a connector ticked for a bot reaches the next run in the same thread', () => {
  it('reopens the session with the new connector, and does not reopen when nothing changed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ticked-'));
    dirs.push(dir);
    const store = openStore({ file: ':memory:' });
    const vault = memoryVault();
    const mock = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
    await mock.start();
    const opened: string[][] = [];
    const record = (spec: StartSessionSpec): StartSessionSpec => {
      opened.push(spec.mcpServers.map((s) => s.name));
      return { ...spec, mcpServers: [] };
    };
    const runtime: AgentRuntime = Object.assign(Object.create(mock) as AgentRuntime, {
      startSession: (spec: StartSessionSpec) => mock.startSession(record(spec)),
      resumeSession: (id: string, spec: StartSessionSpec) => mock.resumeSession(id, record(spec)),
    });
    const bus = new EventBus();
    const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, vault), { workDir: dir, attachmentDir: dir, vault });
    const deps = { store, bus, orchestrator, vault } as unknown as RpcDeps;

    const signedIn = (ref: string) =>
      vault.put(ref, { [MCP_OAUTH_KEY]: writeStoredOAuth({ v: 1, via: 'mcp', tokens: { access_token: `at-${ref}`, token_type: 'Bearer' }, expiresAt: null }) });
    // A busy prospecting agent: many connectors, keyed and signed in.
    const others = [];
    for (const kind of ['perplexity', 'hunter', 'apify', 'climbx', 'stripe-hosted', 'airtable-hosted']) {
      await vault.put(`v:${kind}`, { token: `tok-${kind}` });
      others.push(store.connectors.create({ kind, label: kind, transport: 'http', config: {}, credentialRef: `v:${kind}` }));
    }
    for (const kind of ['zapier', 'apollo', 'attio', 'exa']) {
      await signedIn(`v:${kind}`);
      others.push(store.connectors.create({ kind, label: kind, transport: 'http', config: {}, credentialRef: `v:${kind}` }));
    }
    await signedIn('v:tavily');
    const tavily = store.connectors.create({ kind: 'tavily', label: 'Tavily', transport: 'http', config: {}, credentialRef: 'v:tavily' });

    const bot = store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '', approvalPolicy: 'auto' });
    store.bots.update(bot.id, { connectorIds: others.map((c) => c.id) });
    const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id });
    const run = async (prompt: string) => {
      const started = await orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt });
      await orchestrator.waitFor(started.runId);
    };

    await run('find dentists in Chicago');
    expect(opened).toHaveLength(1);
    expect(opened[0]).not.toContain('tavily');
    expect(opened[0]).toEqual(expect.arrayContaining(['zapier', 'apollo', 'perplexity']));

    // Ticked in the agent's settings, the way the profile drawer does it.
    await dispatch('bot.update', { botId: bot.id, patch: { connectorIds: [...others.map((c) => c.id), tavily.id] } }, deps);
    await run('now search with Tavily');
    expect(opened).toHaveLength(2);
    expect(opened[1]).toContain('tavily');
    expect(opened[1]).toHaveLength(others.length + 2); // + the built-in web server

    // Nothing changed: the session (and its connectors) is reused, not restarted.
    await run('and again');
    expect(opened).toHaveLength(2);

    // Unticked: gone from the next run, too.
    await dispatch('bot.update', { botId: bot.id, patch: { connectorIds: others.map((c) => c.id) } }, deps);
    await run('without Tavily');
    expect(opened).toHaveLength(3);
    expect(opened[2]).not.toContain('tavily');

    await orchestrator.shutdown();
    await mock.stop();
  });
});
