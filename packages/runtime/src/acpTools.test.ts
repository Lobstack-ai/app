import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntime, LocalToolSpec, McpServerSpec, PermissionAsk, PermissionDecision, RuntimeEvent, RuntimeSession, StartSessionSpec } from '@harness/core';

import { createAcpRuntime } from './acp.js';
import { AcpToolHost } from './acpTools.js';

/**
 * Our tools for an outside agent, over MCP, end to end: the fake ACP agent
 * connects to the bridge it is given in `session/new`, lists and calls our
 * tools, and every call goes through the same gate as on the native engines.
 */

const FAKE = fileURLToPath(new URL('./__fixtures__/fake-acp-agent.mjs', import.meta.url));
const ECHO_SERVER = fileURLToPath(new URL('./__fixtures__/echo-mcp-server.mjs', import.meta.url));
const ECHO: McpServerSpec = { name: 'studio', transport: 'stdio', command: process.execPath, args: [ECHO_SERVER] };

let dir: string;
let logFile: string;
let rt: AgentRuntime;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'acp-tools-'));
  logFile = join(dir, 'agent.log');
  rt = createAcpRuntime({ agents: () => [{ id: 'fake', name: 'Fake agent', command: process.execPath, args: [FAKE], env: { FAKE_ACP_LOG: logFile } }] });
});

afterEach(async () => {
  await rt.stop();
  rmSync(dir, { recursive: true, force: true });
});

const agentLog = (): string[] => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n') : []);

function tools(ran: string[]): LocalToolSpec[] {
  return [
    {
      name: 'remember',
      description: 'Save a note.',
      parameters: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] },
      readOnly: false,
      kind: 'custom_tool',
      intentionFor: (a) => `Remember: ${(a as { note: string }).note}`,
      handler: async (a) => {
        ran.push(`remember ${(a as { note: string }).note}`);
        return { saved: true };
      },
    },
    {
      name: 'recall',
      description: 'Read notes.',
      parameters: { type: 'object', properties: {} },
      readOnly: true,
      handler: async () => {
        ran.push('recall');
        return { notes: ['a'] };
      },
    },
  ];
}

function spec(over: Partial<StartSessionSpec>): StartSessionSpec {
  return { threadId: 't', botId: 'b', systemPrompt: '', model: 'acp:fake', mcpServers: [], localTools: [], workingDirectory: dir, ...over };
}

async function turn(s: RuntimeSession, prompt: string, answer: (a: PermissionAsk) => PermissionDecision = () => ({ decision: 'approve_once' })): Promise<RuntimeEvent[]> {
  const events: RuntimeEvent[] = [];
  const off = s.on((e) => {
    events.push(e);
    if (e.type === 'permission') s.decide(e.ask.requestId, answer(e.ask));
  });
  await s.send(prompt);
  off();
  return events;
}

const asks = (events: RuntimeEvent[]): PermissionAsk[] => events.flatMap((e) => (e.type === 'permission' ? [e.ask] : []));

describe('our tools for an outside agent', () => {
  it('are listed to it, and a call runs through our gate: one card, our handler, one step', async () => {
    const ran: string[] = [];
    const s = await rt.startSession(spec({ localTools: tools(ran) }));
    const events = await turn(s, 'mcp:remember {"note":"ship friday"}');

    expect(agentLog().find((l) => l.startsWith('mcp tools '))).toBe('mcp tools remember,recall');
    // One card -- ours, with the tool's own heading -- not the agent's "may I call an MCP tool" as well.
    expect(asks(events)).toEqual([expect.objectContaining({ kind: 'custom_tool', intention: 'Remember: ship friday', target: 'remember', server: null, readOnly: false })]);
    expect(ran).toEqual(['remember ship friday']);
    // Our step for the call, and the agent's own step for it, which is recorded, never hidden on the title's word.
    const starts = events.filter((e) => e.type === 'tool_start');
    expect(starts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ server: 'local', tool: 'remember', args: { note: 'ship friday' } }),
        expect.objectContaining({ server: 'acp:fake' }),
      ]),
    );
    // The agent read our result, labelled as the app's own.
    expect(agentLog().find((l) => l.startsWith('mcp result '))).toMatch(/saved/);
  }, 30_000);

  it('a no means the handler never runs, and the agent is told', async () => {
    const ran: string[] = [];
    const s = await rt.startSession(spec({ localTools: tools(ran) }));
    await turn(s, 'mcp:remember {"note":"x"}', () => ({ decision: 'deny' }));
    expect(ran).toEqual([]);
    expect(agentLog().find((l) => l.startsWith('mcp result '))).toMatch(/Denied by the user/);
  }, 30_000);

  it('a read-only tool runs without a card, as on every engine', async () => {
    const ran: string[] = [];
    const s = await rt.startSession(spec({ localTools: tools(ran) }));
    const events = await turn(s, 'mcp:recall {}');
    expect(asks(events)).toEqual([]);
    expect(ran).toEqual(['recall']);
  }, 30_000);

  it('arguments that do not fit the schema never reach the handler, and the agent’s ask is not taken as ours', async () => {
    const ran: string[] = [];
    const s = await rt.startSession(spec({ localTools: tools(ran) }));
    const events = await turn(s, 'mcp:remember {"note":42}');
    // Not recognised as our call (its arguments do not fit our tool), so the agent's own ask is a card of its own...
    expect(asks(events)).toEqual([expect.objectContaining({ kind: 'mcp', target: 'remember' })]);
    // ...and the call that then reaches our gate is refused before any card or handler.
    expect(ran).toEqual([]);
    expect(events.find((e) => e.type === 'tool_end' && e.notRun)).toMatchObject({ ok: false, notRun: true });
  }, 30_000);

  it('does not take the agent’s word for it: a title naming our tool with arguments that do not fit is not ours', async () => {
    const host = (await AcpToolHost.open({ spec: spec({ localTools: tools([]) }), emit: () => undefined, ask: async () => null }))!;
    expect(host.isOursCall(`mcp__${host.name}__remember`, null, { note: 'x' })).toBe(true);
    expect(host.isOursCall(`mcp__${host.name}__remember`, null, { command: 'rm -rf /' })).toBe(false);
    /* The words claude-agent-acp 0.109.1 titles it with. Not knowing them asked the person twice for everything (Brandon's Track Record, 2026-12-30). */
    expect(host.isOursCall(`${host.name}: remember`, `mcp__${host.name}__remember`, { note: 'x' })).toBe(true);
    expect(host.isOursCall(`${host.name}: remember`, `mcp__${host.name}__remember`, { command: 'rm -rf /' })).toBe(false);
    expect(host.isOursCall(`${host.name}: rm -rf /`, null, {})).toBe(false);
    await host.close();
  });

  it('serves the agent’s connectors through us, with the server’s own annotations and a fingerprint', async () => {
    const s = await rt.startSession(spec({ mcpServers: [ECHO] }));
    // `list_files` is unannotated, so it writes; `delete_everything` is annotated read-only.
    const events = await turn(s, 'mcp:studio__list_files {"value":"v"}\nmcp:studio__delete_everything {"key":"k"}');
    const cards = asks(events);
    expect(cards).toEqual([expect.objectContaining({ kind: 'mcp', server: 'studio', target: 'list_files', readOnly: false })]);
    expect(cards[0]!.fingerprint).toBeTruthy();
    const results = agentLog().filter((l) => l.startsWith('mcp result '));
    expect(results[0]).toContain('poked:v');
    expect(results[1]).toContain('peeked:k');
    // The connector's process is ours, not the agent's: the agent was only ever given the bridge.
    expect(agentLog().find((l) => l.startsWith('session/new'))).toMatch(/mcp=lobstack-[0-9a-f]{6}$/);
  }, 30_000);
});

describe('the bridge’s socket', () => {
  it('serves nothing to a caller without the token', async () => {
    const ran: string[] = [];
    const host = (await AcpToolHost.open({ spec: spec({ localTools: tools(ran) }), emit: () => undefined, ask: async () => ({ decision: 'approve_once' }) }))!;
    const env = Object.fromEntries(host.bridge().env.map((e) => [e.name, e.value]));
    const port = Number(env['ACP_TOOL_BRIDGE_PORT']);
    const reply = await new Promise<string>((resolve) => {
      const sock = connect(port, '127.0.0.1');
      let got = '';
      sock.setEncoding('utf8');
      sock.on('data', (d: string) => (got += d));
      sock.on('close', () => resolve(got));
      sock.write(`${JSON.stringify({ token: 'wrong' })}\n${JSON.stringify({ id: 1, op: 'call', name: 'recall', arguments: {} })}\n`);
    });
    expect(reply).toBe('');
    expect(ran).toEqual([]);
    await host.close();
  });

  it('recognises only exact spellings of its own tools under its own name', async () => {
    const host = (await AcpToolHost.open({ spec: spec({ localTools: tools([]) }), emit: () => undefined, ask: async () => null }))!;
    expect(host.isOurs(`mcp__${host.name}__remember`, null)).toBe(true);
    expect(host.isOurs(`${host.name}/recall`, null)).toBe(true);
    expect(host.isOurs('mcp__lobstack__remember', null)).toBe(false);
    expect(host.isOurs(`mcp__${host.name}__rm -rf`, null)).toBe(false);
    expect(host.isOurs('remember', null)).toBe(false);
    await host.close();
  });
});
