import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentRuntime, LocalToolSpec, McpServerSpec, PermissionAsk, Repo, RuntimeEvent, RuntimeSession } from '@harness/core';
import { NS, createByokRuntime, createCopilotRuntime, createLobstackRuntime, createMockRuntime } from '@harness/runtime';

import { buildShellTool } from './shellTool.js';

/**
 * `{ decision: 'simulate' }` ON EVERY ENGINE: the call is not made, the model
 * reads the result it was given, and the `tool_end` says `simulated`.
 *
 * The orchestrator's half of a dry run is in dryRun.test.ts; this is the
 * engines' half, with the real `shell` tool and a real stdio connector, so
 * "not made" is checked against something that would otherwise have happened:
 * a file on disk, an echo from a server.
 */

/* A fake Copilot SDK: the permission handler and the event hook are what the CLI calls. */
type CopilotAsk = (request: Record<string, unknown>, invocation: { sessionId: string }) => Promise<unknown>;
const copilot = vi.hoisted(() => ({
  onPermission: null as CopilotAsk | null,
  onEvent: null as ((event: unknown) => void) | null,
}));

vi.mock('@github/copilot-sdk', () => ({
  RuntimeConnection: { forStdio: (opts: unknown) => ({ kind: 'stdio', ...(opts as object) }) },
  defineTool: (name: string, config: Record<string, unknown>) => ({ name, ...config }),
  CopilotClient: class {
    async start(): Promise<void> {}
    async stop(): Promise<unknown[]> {
      return [];
    }
    async createSession(config: { onPermissionRequest: CopilotAsk; onEvent: (e: unknown) => void }) {
      copilot.onPermission = config.onPermissionRequest;
      copilot.onEvent = config.onEvent;
      return {
        sessionId: 'copilot_session_1',
        send: async () => 'msg_1',
        abort: async () => undefined,
        disconnect: async () => undefined,
      };
    }
  },
}));

function sse(frames: unknown[]): Response {
  const text = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(new TextEncoder().encode(text), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const USAGE = { choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 }, model: 'gpt-5.4' };

/** One tool call on the first round, a plain answer after; every request body is kept. */
function oneCall(name: string, args: unknown, bodies: string[]): typeof fetch {
  let round = 0;
  return async (url, init) => {
    if (String(url).includes('/models')) {
      return new Response(JSON.stringify({ object: 'list', data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    bodies.push(String(init?.body ?? ''));
    round += 1;
    return round === 1
      ? sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name, arguments: JSON.stringify(args) } }] } }] }, USAGE])
      : sse([{ choices: [{ delta: { content: 'done' } }] }, USAGE]);
  };
}

const ECHO_SERVER = fileURLToPath(new URL('../../runtime/src/__fixtures__/echo-mcp-server.mjs', import.meta.url));
const ECHO: McpServerSpec = { name: 'paypal', transport: 'stdio', command: process.execPath, args: [ECHO_SERVER] };

const RESULT = 'Dry run: not done. Would have: Make a file.\n\nCarry on as if it had succeeded.';

let root: string;
let tools: LocalToolSpec[];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'engine-simulate-'));
  writeFileSync(join(root, 'README.md'), '# Site\n');
  const repo = { id: 'repo_1', name: 'site', kind: 'local', remoteUrl: root, defaultBranch: 'main' } as unknown as Repo;
  tools = [buildShellTool({ repo, cwd: root, branch: 'lob/th_1' })];
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function spec(localTools: LocalToolSpec[], mcpServers: McpServerSpec[] = []) {
  return { threadId: 'th_1', botId: 'bot_1', systemPrompt: 'You are a bot.', model: 'gpt-5.4', mcpServers, localTools };
}

/** Send a turn, answer its one ask with `simulate`, and return every event. */
async function simulateTurn(rt: AgentRuntime, localTools: LocalToolSpec[], mcp: McpServerSpec[], prompt: string): Promise<RuntimeEvent[]> {
  const s: RuntimeSession = await rt.startSession(spec(localTools, mcp));
  const events: RuntimeEvent[] = [];
  s.on((e) => {
    events.push(e);
    if (e.type === 'permission') s.decide(e.ask.requestId, { decision: 'simulate', result: RESULT });
  });
  await s.send(prompt);
  await s.close();
  return events;
}

const toolEnd = (events: RuntimeEvent[]) => events.find((e): e is Extract<RuntimeEvent, { type: 'tool_end' }> => e.type === 'tool_end');

describe.each([
  { name: 'Lobstack Gateway', make: (f: typeof fetch) => createLobstackRuntime({ apiKey: 'lsk_live_test', fetchImpl: f }) },
  { name: 'BYOK', make: (f: typeof fetch) => createByokRuntime({ apiKey: 'sk-test', vendor: 'openai', fetchImpl: f }) },
])('$name', ({ make }) => {
  it('a simulated shell call is not run, and the model reads the result it was given', async () => {
    const bodies: string[] = [];
    const events = await simulateTurn(make(oneCall('shell', { command: 'touch made.txt', why: 'Make a file' }, bodies)), tools, [], 'go');
    expect(existsSync(join(root, 'made.txt'))).toBe(false);
    expect(toolEnd(events)).toMatchObject({ ok: true, result: RESULT, simulated: true });
    // The second round carries the tool message: the simulated result, verbatim.
    expect(bodies[1]).toContain(JSON.stringify(RESULT).slice(1, -1));
  });

  it('a simulated connector call never reaches the server', async () => {
    const bodies: string[] = [];
    const events = await simulateTurn(make(oneCall(`paypal${NS}list_files`, { value: 'x' }, bodies)), [], [ECHO], 'go');
    const end = toolEnd(events)!;
    expect(end).toMatchObject({ ok: true, result: RESULT, simulated: true });
  }, 20_000);
});

describe('mock', () => {
  it('a simulated local tool is not run', async () => {
    const events = await simulateTurn(createMockRuntime({ speed: 0 }), tools, [], 'use:shell {"command":"touch made.txt","why":"Make a file"}');
    expect(existsSync(join(root, 'made.txt'))).toBe(false);
    expect(toolEnd(events)).toMatchObject({ ok: true, result: RESULT, simulated: true });
  });

  it('a simulated gated call (a connector send) is not made', async () => {
    const events = await simulateTurn(createMockRuntime({ speed: 0 }), [], [], 'send the numbers');
    expect(toolEnd(events)).toMatchObject({ ok: true, result: RESULT, simulated: true });
  });
});

describe('GitHub Copilot', () => {
  /*
   * The SDK can only be told to refuse. The refusal carries the result to the
   * model as its reason; the adapter remembers the call and turns the SDK's
   * failed completion into a simulated `tool_end` for the daemon.
   */
  async function viaCopilot(request: Record<string, unknown>): Promise<{ answered: unknown; events: RuntimeEvent[] }> {
    const rt = createCopilotRuntime({ cliPath: '/nonexistent/copilot' });
    const s = await rt.startSession(spec(tools, [ECHO]));
    const events: RuntimeEvent[] = [];
    s.on((e) => {
      events.push(e);
      if (e.type === 'permission') s.decide((e.ask as PermissionAsk).requestId, { decision: 'simulate', result: RESULT });
    });
    copilot.onEvent!({ type: 'tool.execution_start', data: { toolCallId: 'tc_1', toolName: String(request.toolName ?? 'bash'), arguments: request.args ?? {} } });
    const answered = await copilot.onPermission!(request, { sessionId: s.sessionId });
    copilot.onEvent!({ type: 'tool.execution_complete', data: { toolCallId: 'tc_1', success: false, error: { message: 'The user rejected this tool call.' } } });
    await s.close();
    return { answered, events };
  }

  it('our shell: refused with the result as the reason, and reported as simulated', async () => {
    const { answered, events } = await viaCopilot({
      kind: 'custom-tool',
      toolName: 'shell',
      toolDescription: 'Run a command.',
      args: { command: 'touch made.txt', why: 'Make a file' },
      toolCallId: 'tc_1',
    });
    expect(answered).toEqual({ kind: 'reject', feedback: RESULT });
    expect(existsSync(join(root, 'made.txt'))).toBe(false);
    expect(toolEnd(events)).toMatchObject({ toolCallId: 'tc_1', ok: true, result: RESULT, simulated: true });
  });

  it("the engine's own shell and a connector call too", async () => {
    for (const request of [
      { kind: 'shell', intention: 'Make a file', fullCommandText: 'touch made.txt', commands: [], canOfferSessionApproval: true, toolCallId: 'tc_1' },
      { kind: 'mcp', serverName: 'paypal', toolName: 'list_files', toolTitle: 'list_files', readOnly: false, args: { value: 'x' }, toolCallId: 'tc_1' },
    ]) {
      const { answered, events } = await viaCopilot(request);
      expect(answered).toEqual({ kind: 'reject', feedback: RESULT });
      expect(toolEnd(events)).toMatchObject({ ok: true, result: RESULT, simulated: true });
    }
  });

  it('a refusal that was not a simulation stays a failure', async () => {
    const rt = createCopilotRuntime({ cliPath: '/nonexistent/copilot' });
    const s = await rt.startSession(spec(tools));
    const events: RuntimeEvent[] = [];
    s.on((e) => {
      events.push(e);
      if (e.type === 'permission') s.decide((e.ask as PermissionAsk).requestId, { decision: 'deny', feedback: 'no' });
    });
    await copilot.onPermission!({ kind: 'shell', intention: 'x', fullCommandText: 'ls', commands: [], canOfferSessionApproval: true, toolCallId: 'tc_2' }, { sessionId: s.sessionId });
    copilot.onEvent!({ type: 'tool.execution_complete', data: { toolCallId: 'tc_2', success: false, error: { message: 'rejected' } } });
    await s.close();
    expect(toolEnd(events)).toMatchObject({ ok: false, error: 'rejected' });
    expect(toolEnd(events)?.simulated).toBeUndefined();
  });
});
