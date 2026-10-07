import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AgentRuntime, RuntimeSession } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { toolsBack, toolsBackNote } from './toolsBack.js';
import { wronglyClaimedMissing } from './selfCheck.js';
import { memoryVault } from './vault.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const at = (m: number): string => new Date(Date.UTC(2026, 9, 2, 4, m)).toISOString();
const MISSING = (t: string) => JSON.stringify(`No tool named ${t} is available.`);

describe('toolsBack', () => {
  it('names a tool refused as missing here that this session has (Brandon, 2026-10-07)', () => {
    const calls = [
      { tool: 'local/add_rows', ok: false, resultJson: MISSING('local/add_rows'), createdAt: at(45) },
      { tool: 'local_add_rows', ok: false, resultJson: MISSING('local_add_rows'), createdAt: at(49) },
      { tool: 'add_rows', ok: false, resultJson: MISSING('add_rows'), createdAt: at(52) },
      { tool: 'query_table', ok: true, resultJson: '{}', createdAt: at(50) },
    ];
    expect(toolsBack(calls, ['add_rows', 'query_table'])).toEqual(['add_rows']);
  });

  it('says nothing once the tool has worked here, or when this session still lacks it', () => {
    const refused = { tool: 'add_rows', ok: false, resultJson: MISSING('add_rows'), createdAt: at(1) };
    expect(toolsBack([refused, { tool: 'add_rows', ok: true, resultJson: '{}', createdAt: at(2) }], ['add_rows'])).toEqual([]);
    expect(toolsBack([refused], ['query_table'])).toEqual([]);
    // A tool that ran and failed for its own reasons is not "missing".
    expect(toolsBack([{ ...refused, resultJson: JSON.stringify('Error: no table called Leeds') }], ['add_rows'])).toEqual([]);
  });

  it('writes a note only when there is something to say', () => {
    expect(toolsBackNote([])).toBeNull();
    expect(toolsBackNote(['add_rows'])).toMatch(/add_rows was refused as not available.*This run has it\. Use it now/);
  });
});

describe('a run in a thread that once lacked a tool', () => {
  it('is told the tool is back, on its own turn', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tools-back-'));
    dirs.push(dir);
    const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
    const mock = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
    await mock.start();
    const sent: string[] = [];
    const spy = (s: RuntimeSession): RuntimeSession => {
      const send = s.send.bind(s);
      s.send = (prompt, ...rest) => {
        sent.push(prompt);
        return send(prompt, ...rest);
      };
      return s;
    };
    const runtime: AgentRuntime = Object.assign(Object.create(mock) as AgentRuntime, {
      startSession: async (spec: Parameters<AgentRuntime['startSession']>[0]) => spy(await mock.startSession(spec)),
      resumeSession: async (id: string, spec: Parameters<AgentRuntime['resumeSession']>[1]) => spy(await mock.resumeSession(id, spec)),
    });
    const orchestrator = new Orchestrator(store, runtime, new EventBus(), new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir });
    const bot = store.bots.create({ name: 'Prospecting', role: 'sales', systemPrompt: '', approvalPolicy: 'auto' });
    const dm = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({ channelId: dm.id, botId: bot.id, title: 'Leads' });

    // Five days ago, in a run with fewer tools.
    const old = await orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'Find leads.' });
    await orchestrator.waitFor(old.runId);
    const step = store.steps.create({ runId: old.runId, kind: 'tool', summary: 'local/add_rows' });
    const call = store.toolCalls.create({ stepId: step.id, runId: old.runId, server: 'local', tool: 'add_rows', args: {}, isReadOnly: false });
    store.toolCalls.complete(call.id, { ok: false, result: 'No tool named add_rows is available.', injection: null });
    await orchestrator.releaseSession(thread.id, bot.id);

    const now = await orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'Add them to Leads.' });
    await orchestrator.waitFor(now.runId);
    expect(sent.at(-1)).toMatch(/Add them to Leads\.[\s\S]*\[Lobstack\] Earlier in this conversation add_rows was refused/);
    await orchestrator.shutdown();
    await mock.stop();
  });
});

describe('wronglyClaimedMissing', () => {
  const have = ['add_rows', 'upsert_rows', 'query_table', 'list_files', 'read_file'];
  it('catches the reply Brandon got, 2026-10-07', () => {
    const reply =
      "I found 3 more strong prospects but I still don't have access to add them to the Leads table. Here's what I found: … " +
      "I don't have the tool access to add rows to your Leads table. Could you add these, or let me know how to get that access?";
    expect(wronglyClaimedMissing(reply, have)).toEqual(['query_table', 'add_rows', 'upsert_rows']);
  });
  it('names the tool when the reply does', () => {
    expect(wronglyClaimedMissing("I don't have access to the add_rows tool in this session.", have)).toEqual(['add_rows']);
  });
  it('leaves a true "not connected" and an ordinary reply alone', () => {
    expect(wronglyClaimedMissing("No, I'm not connected to your Zapier yet.", have)).toEqual([]);
    expect(wronglyClaimedMissing('Added 5 rows to the Leads table.', have)).toEqual([]);
    expect(wronglyClaimedMissing("I don't have access to your bank.", have)).toEqual([]);
    expect(wronglyClaimedMissing("I don't have access to the Leads table.", ['list_files'])).toEqual([]);
  });
});
