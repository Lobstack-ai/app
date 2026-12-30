import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { setFlagsFromString } from 'node:v8';
import type { AgentRuntime, Id, RuntimeEvent, RuntimeSession, StartSessionSpec } from '@harness/core';
import { McpPool, createAcpRuntime, createMockRuntime } from '@harness/runtime';
import { log, setLogger, type Logger } from './logger.js';
import { RuntimeHost } from './runtimeHost.js';
import { memoryVault } from './vault.js';
import { WorkspaceRegistry } from './workspaces/registry.js';
import { WorkspaceManager, type WorkspaceHandle } from './workspaces/manager.js';

/**
 * Ten workspaces deleted while their agents are working, with real processes.
 *
 * Found on a Windows PC: deleting a workspace while an agent was working
 * logged "The database connection is not open" from the work still going on
 * in it, left each agent's browser helper running (about 80 MB apiece), and
 * on Node 24.19 the process then aborted in a garbage collection
 * (nodeRuntime.ts). CI runs this on Windows as well as Linux.
 *
 * Each workspace has two agents mid-turn:
 *   - one on an outside agent (the fake ACP agent, told to `hang`), which is
 *     an agent process with a child of its own;
 *   - one on an engine that, like the Lobstack and own-key engines, starts
 *     the session's connectors itself -- including every agent's built-in
 *     browser helper, the real one from packages/browser.
 *
 * The workspace that is NOT deleted has the same two, and they must survive.
 */

const FAKE = fileURLToPath(new URL('../../runtime/src/__fixtures__/fake-acp-agent.mjs', import.meta.url));
const WORKSPACES = 10;
/** How long the default engine takes to answer anything but `hang`: long enough that a delete lands mid-answer. */
const REPLY_MS = 1_000;

/**
 * The default engine: opens the session's connectors with the same pool the
 * real engines use (runtime mcp.ts). A turn that says `hang` works until it
 * is stopped; any other -- a quick job, or the light-model call an agent
 * makes to look back on one (review.ts) -- answers after `replyMs` and
 * reports what it cost, as an engine does.
 */
function connectorEngine(replyMs: number): AgentRuntime {
  let n = 0;
  const open = async (spec: StartSessionSpec): Promise<RuntimeSession> => {
    const pool = await McpPool.connect(spec.mcpServers ?? []);
    let listener: ((e: RuntimeEvent) => void) | null = null;
    let release: (() => void) | null = null;
    n += 1;
    return {
      sessionId: `connectors_${n}`,
      on(fn) {
        listener = fn;
        return () => {
          listener = null;
        };
      },
      send: (prompt: string) =>
        new Promise<void>((resolve) => {
          release = resolve;
          if (/\bhang\b/.test(prompt)) return;
          setTimeout(() => {
            listener?.({ type: 'usage', usage: { model: 'mock-1', tokensIn: 100, tokensOut: 20, tokensCached: 0, costUsd: 0.0001, costBasis: 'metered' } } as RuntimeEvent);
            listener?.({ type: 'message', text: 'Done: the job is finished.' } as RuntimeEvent);
            listener?.({ type: 'idle' } as RuntimeEvent);
            resolve();
          }, replyMs);
        }),
      decide() {},
      async interrupt() {
        listener?.({ type: 'idle' } as RuntimeEvent);
        release?.();
      },
      async close() {
        release?.();
        await pool.close();
      },
    };
  };
  const mock = createMockRuntime({ speed: 0 });
  return new Proxy(mock, {
    get(target, key) {
      if (key === 'startSession') return open;
      if (key === 'resumeSession') return (_id: string, spec: StartSessionSpec) => open(spec);
      const value = Reflect.get(target, key) as unknown;
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  }) as AgentRuntime;
}

/** Every process on this computer whose command line contains `marker`. */
function processesWith(marker: string): number[] {
  const lines =
    process.platform === 'win32'
      ? execFileSync(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }'],
          { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true },
        )
      : execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return lines
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.includes(marker))
    .map((l) => Number(l.split(/\s+/)[0]))
    .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function until(what: string, check: () => boolean, ms = 90_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

let root: string;
let pidDir: string;
let manager: WorkspaceManager;
let runtime: RuntimeHost;
let previous: Logger;
const problems: string[] = [];
const rejections: unknown[] = [];
const onRejection = (reason: unknown): void => {
  rejections.push(reason);
};

beforeAll(async () => {
  previous = log();
  const line = (level: string) => (scope: string, message: string, fields?: Record<string, unknown>) => {
    if (level === 'warn' || level === 'error') problems.push(`${level} [${scope}] ${message} ${fields?.err ?? ''}`);
  };
  setLogger({ dir: null, file: null, debug: () => {}, info: () => {}, warn: line('warn'), error: line('error') });
  process.on('unhandledRejection', onRejection);

  root = mkdtempSync(join(tmpdir(), 'ws-delete-'));
  pidDir = join(root, 'pids');
  mkdirSync(pidDir);
  runtime = new RuntimeHost(connectorEngine(REPLY_MS), [
    {
      prefix: 'acp:',
      runtime: createAcpRuntime({
        agents: () => [{ id: 'fake', name: 'Fake agent', command: process.execPath, args: [FAKE], env: { FAKE_ACP_PIDDIR: pidDir } }],
        workDir: join(root, 'acp'),
        pidFile: join(root, 'acp-agents.json'),
      }),
    },
  ]);
  await runtime.start();
  const registry = WorkspaceRegistry.open({ dataDir: root, legacyDbFile: join(root, 'harness.db'), defaultName: 'Lobstack' });
  manager = new WorkspaceManager({ registry, runtime, vault: memoryVault(), workDir: join(root, 'work'), schedulerIntervalMs: 60_000 });
});

afterAll(async () => {
  process.off('unhandledRejection', onRejection);
  await manager?.shutdown();
  await runtime?.stop().catch(() => undefined);
  setLogger(previous);
  rmSync(root, { recursive: true, force: true });
});

/**
 * A job just finished (so its agent is looking back on it, review.ts) and two
 * agents mid-turn: one outside agent, one with its browser helper running.
 * `settle` waits for the hanging runs to be under way; without it the delete
 * lands while their sessions are still opening.
 */
async function busy(h: WorkspaceHandle, settle: boolean): Promise<{ helperBot: Id; runs: Id[] }> {
  const [helper, outside, finisher] = h.store.bots.list();
  h.store.bots.update(outside!.id, { modelPolicy: { primary: 'acp:fake', light: outside!.modelPolicy.light } });
  const dm = (botId: Id, name: string): Id =>
    h.store.threads.create({ channelId: h.store.channels.dmFor(botId, name).id, botId, title: 'busy' }).id;

  const quick = await h.orchestrator.startRun({ threadId: dm(finisher!.id, finisher!.name), botId: finisher!.id, prompt: 'a quick job' });
  await h.orchestrator.waitFor(quick.runId);

  const runs: Id[] = [];
  for (const bot of [helper!, outside!]) {
    runs.push((await h.orchestrator.startRun({ threadId: dm(bot.id, bot.name), botId: bot.id, prompt: 'hang' })).runId);
  }
  if (settle) await until('both agents to be working', () => runs.every((id) => h.store.runs.require(id).status === 'running'));
  return { helperBot: helper!.id, runs };
}

/** The fake agent's own pid and its child's, for every agent process started so far. */
function agentPids(): number[] {
  return readdirSync(pidDir).flatMap((f) => readFileSync(join(pidDir, f), 'utf8').trim().split(/\s+/).map(Number));
}

/**
 * Every running agent process and child of one (fake-acp-agent.mjs), found by what it
 * runs. Asking only whether a pid is alive is not enough: Windows hands a dead
 * process's number to the next one that starts.
 */
const agentProcesses = (): number[] => [...processesWith('fake-acp-agent.mjs'), ...processesWith('setInterval(')];

describe(`deleting ${WORKSPACES} workspaces while their agents work`, () => {
  it('stops every agent process and browser helper they had, keeps the others, and the process stays up', async () => {
    const kept = manager.active();
    const keptWork = await busy(kept, true);
    await until('the kept workspace\u2019s outside agent to start', () => readdirSync(pidDir).length === 1);
    await until('the kept workspace\u2019s browser helper to start', () => processesWith(`default--${keptWork.helperBot}`).length > 0);
    const keptAgents = agentPids();
    const keptHelpers = processesWith(`default--${keptWork.helperBot}`);

    // Half are deleted once their agents are mid-turn, half the moment their runs start --
    // while each session is still opening, and while the finished job is being looked back on.
    const settled: Array<{ handle: WorkspaceHandle; helperBot: Id; runs: Id[] }> = [];
    for (let i = 0; i < WORKSPACES / 2; i += 1) {
      const handle = manager.get(manager.create(`Working ${i + 1}`).id)!;
      settled.push({ handle, ...(await busy(handle, true)) });
    }
    await until('every outside agent to start', () => readdirSync(pidDir).length === settled.length + 1);
    await until('every browser helper to start', () => settled.every((w) => processesWith(`default--${w.helperBot}`).length > 0));
    for (const w of settled) {
      for (const runId of w.runs) expect(w.handle.store.runs.require(runId).status).toBe('running');
    }
    const settledAgents = agentPids().filter((pid) => !keptAgents.includes(pid));
    expect(settledAgents).toHaveLength(settled.length * 2);
    const seen = agentProcesses();
    expect(settledAgents.filter((pid) => !seen.includes(pid))).toEqual([]);

    const opening: Array<{ handle: WorkspaceHandle; helperBot: Id; runs: Id[] }> = [];
    for (let i = 0; i < WORKSPACES / 2; i += 1) {
      const handle = manager.get(manager.create(`Starting ${i + 1}`).id)!;
      opening.push({ handle, ...(await busy(handle, false)) });
      await manager.remove(handle.id);
    }
    for (const w of settled) await manager.remove(w.handle.id);
    const doomed = [...settled, ...opening];

    // Nothing the deleted workspaces started is still running: no agent, no agent's child, no
    // browser helper -- including one whose session finished opening after its workspace went.
    const left = (): string[] => {
      const agents = agentProcesses();
      return [
        ...agentPids().filter((pid) => !keptAgents.includes(pid) && agents.includes(pid)).map((pid) => `agent process ${pid}`),
        ...doomed.flatMap((w) => processesWith(`default--${w.helperBot}`).map((pid) => `browser helper ${pid} of ${w.handle.id}`)),
      ];
    };
    await until('the deleted workspaces\u2019 processes to exit', () => left().length === 0, 30_000);
    await new Promise((r) => setTimeout(r, 3_000));
    expect(left()).toEqual([]);

    // The kept workspace's agents are untouched.
    for (const runId of keptWork.runs) expect(kept.store.runs.require(runId).status).toBe('running');
    expect(keptAgents.every(alive)).toBe(true);
    expect(keptHelpers.every(alive)).toBe(true);
    for (const w of doomed) expect(existsSync(w.handle.dir)).toBe(false);

    // A full collection started from a task, outside any script -- where Node 24.19 aborted
    // on the closed databases (nodeRuntime.ts) -- and the process is still here after it.
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as (opts?: { type: 'major'; execution: 'async' }) => void;
    gc({ type: 'major', execution: 'async' });
    await new Promise((r) => setTimeout(r, 500));
    gc();
    expect(manager.list().map((w) => w.name)).toEqual(['Lobstack']);

    expect(problems).toEqual([]);
    expect(rejections).toEqual([]);
  }, 240_000);
});
