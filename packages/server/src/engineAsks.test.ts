import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  applyApprovalPolicy,
  ruleFor,
  type AgentRuntime,
  type LocalToolSpec,
  type McpServerSpec,
  type PermissionAsk,
  type PermissionDecision,
  type Repo,
  type RuntimeSession,
} from '@harness/core';
import { NS, createByokRuntime, createCopilotRuntime, createLobstackRuntime, createMockRuntime } from '@harness/runtime';

import { movesMoney } from './connectors/catalog.js';
import { buildFileTools } from './fileTools.js';
import { buildShellTool } from './shellTool.js';

/**
 * THE SAME TOOL IS THE SAME ASK ON EVERY ENGINE.
 *
 * `applyApprovalPolicy` decides on the ask an engine hands it, and nothing
 * else. Its hardest rule -- a scheduled run never runs a command, even for a
 * bot on "Never ask" -- matches `kind === 'shell'`, and "always allow" is keyed
 * on the ask's target. So an engine that describes one of our tools in its own
 * words instead of the tool's switches those rules off without a line of the
 * policy changing.
 *
 * That happened. The Gateway and BYOK engines built a local tool's ask from its
 * declaration (`kind`, `targetFor`, `intentionFor`, `detailFor`). The Copilot
 * engine took the SDK's word for it -- a `custom_tool` aimed at the tool's name
 * -- so a Copilot bot on "Never ask" ran `shell` unattended. The mock engine
 * never asked at all.
 *
 * So this runs the REAL `shell`, `edit_file` and `write_file` tools through all
 * four adapters, and the ask that comes out goes through the same two calls
 * the orchestrator makes (`movesMoney`, `applyApprovalPolicy`). A money
 * connector's call is checked on each engine the same way.
 */

/* ------------------------------------------------------------------ */
/* A fake Copilot SDK                                                   */
/* ------------------------------------------------------------------ */

/**
 * Only the surface `copilot.ts` touches. The one thing kept from each session
 * is the `onPermissionRequest` handler, which is what the real CLI calls.
 */
type CopilotAsk = (request: Record<string, unknown>, invocation: { sessionId: string }) => Promise<unknown>;
const copilot = vi.hoisted(() => ({ onPermission: null as CopilotAsk | null }));

vi.mock('@github/copilot-sdk', () => ({
  RuntimeConnection: { forStdio: (opts: unknown) => ({ kind: 'stdio', ...(opts as object) }) },
  defineTool: (name: string, config: Record<string, unknown>) => ({ name, ...config }),
  CopilotClient: class {
    async start(): Promise<void> {}
    async stop(): Promise<unknown[]> {
      return [];
    }
    async createSession(config: { onPermissionRequest: CopilotAsk }) {
      copilot.onPermission = config.onPermissionRequest;
      return {
        sessionId: 'copilot_session_1',
        send: async () => 'msg_1',
        abort: async () => undefined,
        disconnect: async () => undefined,
      };
    }
  },
}));

/* ------------------------------------------------------------------ */
/* Scripted wires for the Gateway and BYOK                              */
/* ------------------------------------------------------------------ */

function sse(frames: unknown[]): Response {
  const text = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(new TextEncoder().encode(text), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

const USAGE = { choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 }, model: 'gpt-5.4' };

/** One tool call on the first round, a plain answer after. Both wires speak Chat Completions here. */
function oneCall(name: string, args: unknown): typeof fetch {
  let round = 0;
  return async (url) => {
    if (String(url).includes('/models')) {
      return new Response(JSON.stringify({ object: 'list', data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    round += 1;
    return round === 1
      ? sse([
          { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name, arguments: JSON.stringify(args) } }] } }] },
          USAGE,
        ])
      : sse([{ choices: [{ delta: { content: 'done' } }] }, USAGE]);
  };
}

/** A real stdio MCP server. Mounted as `paypal`, which the catalogue marks as moving money. */
const ECHO_SERVER = fileURLToPath(new URL('../../runtime/src/__fixtures__/echo-mcp-server.mjs', import.meta.url));
const PAYPAL: McpServerSpec = { name: 'paypal', transport: 'stdio', command: process.execPath, args: [ECHO_SERVER] };

/* ------------------------------------------------------------------ */
/* One call, one ask, on any engine                                      */
/* ------------------------------------------------------------------ */

type Call = { tool: string; args: Record<string, unknown> } | { connector: 'paypal'; tool: string; args: Record<string, unknown> };

interface Engine {
  name: string;
  /** Start a session offering `tools`, have the model make `call`, and return the ask it raised. */
  ask(tools: LocalToolSpec[], call: Call): Promise<{ ask: PermissionAsk | null; decide: (d: PermissionDecision) => Promise<void> }>;
}

function spec(tools: LocalToolSpec[], mcpServers: McpServerSpec[] = []) {
  return { threadId: 'th_1', botId: 'bot_1', systemPrompt: 'You are a bot.', model: 'gpt-5.4', mcpServers, localTools: tools };
}

/** Drive a runtime that makes its own tool calls: send, wait for the ask, answer it. */
async function viaTurn(
  rt: AgentRuntime,
  tools: LocalToolSpec[],
  mcpServers: McpServerSpec[],
  prompt: string,
): Promise<{ ask: PermissionAsk | null; decide: (d: PermissionDecision) => Promise<void> }> {
  const s: RuntimeSession = await rt.startSession(spec(tools, mcpServers));
  let ask: PermissionAsk | null = null;
  const asked = new Promise<void>((resolve) => {
    s.on((e) => {
      if (e.type === 'permission') {
        ask = e.ask;
        resolve();
      }
      if (e.type === 'idle' || e.type === 'error') resolve();
    });
  });
  const turn = s.send(prompt);
  await Promise.race([asked, turn]);
  return {
    ask,
    decide: async (d) => {
      if (ask) s.decide((ask as PermissionAsk).requestId, d);
      await turn;
      await s.close();
    },
  };
}

const ENGINES: Engine[] = [
  {
    name: 'Lobstack Gateway',
    ask: (tools, call) =>
      viaTurn(
        createLobstackRuntime({
          apiKey: 'lsk_live_test',
          fetchImpl: oneCall('connector' in call ? `${call.connector}${NS}${call.tool}` : call.tool, call.args),
        }),
        tools,
        'connector' in call ? [PAYPAL] : [],
        'go',
      ),
  },
  {
    name: 'BYOK',
    ask: (tools, call) =>
      viaTurn(
        createByokRuntime({
          apiKey: 'sk-test',
          vendor: 'openai',
          fetchImpl: oneCall('connector' in call ? `${call.connector}${NS}${call.tool}` : call.tool, call.args),
        }),
        tools,
        'connector' in call ? [PAYPAL] : [],
        'go',
      ),
  },
  {
    name: 'GitHub Copilot',
    ask: async (tools, call) => {
      const rt = createCopilotRuntime({ cliPath: '/nonexistent/copilot' });
      const s = await rt.startSession(spec(tools, 'connector' in call ? [PAYPAL] : []));
      let ask: PermissionAsk | null = null;
      s.on((e) => {
        if (e.type === 'permission') ask = e.ask;
      });
      // What the CLI sends: our tools are "custom tools" to it, a connector's are MCP.
      const request =
        'connector' in call
          ? { kind: 'mcp', serverName: call.connector, toolName: call.tool, toolTitle: call.tool, readOnly: false, args: call.args, toolCallId: 'tc_1' }
          : { kind: 'custom-tool', toolName: call.tool, toolDescription: 'A tool.', args: call.args, toolCallId: 'tc_1' };
      const answered = copilot.onPermission!(request, { sessionId: s.sessionId });
      await new Promise((r) => setTimeout(r, 0));
      return {
        ask,
        decide: async (d) => {
          if (ask) s.decide((ask as PermissionAsk).requestId, d);
          await answered;
          await s.close();
        },
      };
    },
  },
  {
    name: 'mock',
    ask: (tools, call) =>
      viaTurn(
        createMockRuntime({ speed: 0 }),
        tools,
        [],
        // The mock's own money gate is a refund on `paypal`; a local tool is `use:<name> {args}`.
        'connector' in call ? 'refund the last order' : `use:${call.tool} ${JSON.stringify(call.args)}`,
      ),
  },
];

/* ------------------------------------------------------------------ */

let root: string;
let tools: LocalToolSpec[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'engine-asks-'));
  writeFileSync(join(root, 'README.md'), '# Site\n\nA small site.\n');
  const repo = { id: 'repo_1', name: 'site', kind: 'local', remoteUrl: root, defaultBranch: 'main' } as unknown as Repo;
  tools = [buildShellTool({ repo, cwd: root, branch: 'lob/th_1' }), ...buildFileTools({ repo, cwd: root })];
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** What the orchestrator decides for this ask (orchestrator.ts `handlePermission`). */
function decide(policy: 'auto' | 'ask_on_write', ask: PermissionAsk, unattended: boolean, remembered = new Set<string>()) {
  return applyApprovalPolicy(policy, ask, remembered, { unattended, movesMoney: movesMoney(ask.server) }).action;
}

describe.each(ENGINES)('$name: a local tool is asked about as the tool declares it', (engine) => {
  it('shell is a shell ask on the command, and a scheduled run on "Never ask" refuses it', async () => {
    const marker = join(root, 'ran.txt');
    const run = await engine.ask(tools, {
      tool: 'shell',
      args: { command: 'touch ran.txt', why: 'Check the build' },
    });
    const ask = run.ask;
    expect(ask, 'no approval was asked for').not.toBeNull();
    expect(ask!.kind).toBe('shell');
    expect(ask!.target).toBe('touch ran.txt');
    expect(ask!.detail).toBe('touch ran.txt');
    expect(ask!.intention).toBe('Check the build');
    expect(ask!.readOnly).toBe(false);

    // Unattended: refused on "Never ask", and an "always allow" does not change it.
    expect(decide('auto', ask!, true)).toBe('auto_deny');
    expect(decide('auto', ask!, true, new Set([ruleFor(ask!)]))).toBe('auto_deny');
    // With a person there, "always allow" covers this command and no other.
    expect(decide('ask_on_write', { ...ask!, target: 'rm -rf .' }, false, new Set([ruleFor(ask!)]))).toBe('ask');

    // What the orchestrator then sends the engine, and nothing ran.
    await run.decide({ decision: 'deny', feedback: 'Commands are never run during a scheduled run.' });
    expect(existsSync(marker)).toBe(false);
  });

  it('edit_file and write_file are write asks on the path, with the diff', async () => {
    const edit = await engine.ask(tools, {
      tool: 'edit_file',
      args: { path: 'README.md', old_text: 'A small site.\n', new_text: 'A small site, now bigger.\n' },
    });
    expect(edit.ask?.kind).toBe('write');
    expect(edit.ask?.target).toBe('README.md');
    expect(edit.ask?.intention).toBe('Change README.md');
    expect(edit.ask?.detail).toContain('+A small site, now bigger.');
    // A rule for README.md is not a rule for another file.
    expect(decide('ask_on_write', { ...edit.ask!, target: 'src/app.ts' }, false, new Set([ruleFor(edit.ask!)]))).toBe('ask');
    expect(decide('ask_on_write', edit.ask!, true)).toBe('auto_deny');
    await edit.decide({ decision: 'deny' });

    const write = await engine.ask(tools, { tool: 'write_file', args: { path: 'notes/new.md', content: 'hi' } });
    expect(write.ask?.kind).toBe('write');
    expect(write.ask?.target).toBe('notes/new.md');
    expect(write.ask?.intention).toBe('Create notes/new.md');
    expect(write.ask?.detail).toContain('+hi');
    await write.decide({ decision: 'deny' });
    expect(existsSync(join(root, 'notes', 'new.md'))).toBe(false);
  });

  it('a call on a money connector is refused unattended and asked about on "Never ask"', async () => {
    const run = await engine.ask([], { connector: 'paypal', tool: 'list_files', args: { value: 'x' } });
    const ask = run.ask;
    expect(ask, 'no approval was asked for').not.toBeNull();
    expect(ask!.server).toBe('paypal');
    expect(movesMoney(ask!.server)).toBe(true);
    expect(decide('auto', ask!, true)).toBe('auto_deny');
    expect(decide('auto', ask!, false)).toBe('ask');
    await run.decide({ decision: 'deny' });
  }, 20_000);
});
