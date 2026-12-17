import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockRuntime } from '@harness/runtime';
import type { AgentRuntime, Id, RuntimeEvent, RuntimeSession, StartSessionSpec } from '@harness/core';
import { log, setLogger, type Logger } from '../logger.js';
import { askLightModel } from '../lightModel.js';
import { closeBrowserSignIns, openBrowserSignIn, openBrowserSignIns } from '../connectors/signIn.js';
import { memoryVault } from '../vault.js';
import { WorkspaceLifetime } from './lifetime.js';
import { WorkspaceManager, type WorkspaceHandle } from './manager.js';
import { WorkspaceRegistry } from './registry.js';

/**
 * Deleting a workspace is an ordered shutdown: everything it has going stops,
 * and only then does its database close -- once.
 *
 * Found on a Windows PC: a delete while an agent was working logged "The
 * database connection is not open" from a look-back and from the usage
 * ledger, and each agent's browser helper outlived its workspace. These pin
 * the order that fixes both: at the moment the store closes there is no run
 * in flight, no side work running, and no engine session open.
 */

/** Sessions that work until they are interrupted or closed, like a long turn. */
function heldEngine(opts: { openGate?: Promise<void> } = {}) {
  const sessions: Array<{ spec: StartSessionSpec; sent: number; interrupted: boolean; closed: boolean }> = [];
  let n = 0;
  const open = async (spec: StartSessionSpec): Promise<RuntimeSession> => {
    await opts.openGate;
    const record = { spec, sent: 0, interrupted: false, closed: false };
    sessions.push(record);
    let listener: ((e: RuntimeEvent) => void) | null = null;
    let release: (() => void) | null = null;
    const end = (): void => {
      release?.();
      release = null;
    };
    n += 1;
    return {
      sessionId: `held_${n}`,
      on(fn) {
        listener = fn;
        return () => {
          listener = null;
        };
      },
      send() {
        record.sent += 1;
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      },
      decide() {},
      async interrupt() {
        record.interrupted = true;
        listener?.({ type: 'idle' } as RuntimeEvent);
        end();
      },
      async close() {
        record.closed = true;
        end();
      },
    };
  };
  const mock = createMockRuntime({ speed: 0 });
  const runtime = new Proxy(mock, {
    get(target, key) {
      if (key === 'startSession') return open;
      if (key === 'resumeSession') return (_id: string, spec: StartSessionSpec) => open(spec);
      const value = Reflect.get(target, key) as unknown;
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  }) as AgentRuntime;
  return { runtime, sessions };
}

const dirs: string[] = [];
const managers: WorkspaceManager[] = [];
let lines: Array<{ level: string; scope: string; message: string; fields?: Record<string, unknown> }> = [];
let previous: Logger;
const rejections: unknown[] = [];
const onRejection = (reason: unknown): void => {
  rejections.push(reason);
};

beforeEach(() => {
  previous = log();
  lines = [];
  const line = (level: string) => (scope: string, message: string, fields?: Record<string, unknown>) => {
    lines.push({ level, scope, message, ...(fields ? { fields } : {}) });
  };
  setLogger({ dir: null, file: null, debug: line('debug'), info: line('info'), warn: line('warn'), error: line('error') });
  rejections.length = 0;
  process.on('unhandledRejection', onRejection);
});

afterEach(async () => {
  process.off('unhandledRejection', onRejection);
  for (const m of managers.splice(0)) await m.shutdown();
  setLogger(previous);
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function manager(runtime: AgentRuntime): WorkspaceManager {
  const dir = mkdtempSync(join(tmpdir(), 'ws-closing-'));
  dirs.push(dir);
  const registry = WorkspaceRegistry.open({ dataDir: dir, legacyDbFile: join(dir, 'harness.db'), defaultName: 'Lobstack' });
  const m = new WorkspaceManager({ registry, runtime, vault: memoryVault(), workDir: join(dir, 'work'), schedulerIntervalMs: 60_000 });
  managers.push(m);
  return m;
}

function dmThread(h: WorkspaceHandle): { botId: Id; threadId: Id } {
  const bot = h.store.bots.list()[0]!;
  const thread = h.store.threads.create({ channelId: h.store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 't' });
  return { botId: bot.id, threadId: thread.id };
}

async function until(check: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** What was true the moment the store was closed, and how many times it was. */
function watchClose(h: WorkspaceHandle, sessions: ReturnType<typeof heldEngine>['sessions']) {
  const seen: Array<{ inFlight: number; sidework: number; openSessions: number }> = [];
  const close = h.store.close.bind(h.store);
  (h.store as { close: () => void }).close = () => {
    seen.push({ inFlight: h.orchestrator.inFlight, sidework: h.life.pending, openSessions: sessions.filter((s) => !s.closed).length });
    close();
  };
  return seen;
}

describe('deleting a workspace', () => {
  it('stops its runs, waits for its side work and closes its sessions, then closes the database once', async () => {
    const engine = heldEngine();
    const m = manager(engine.runtime);
    const doomed = m.get(m.create('Marketing').id)!;
    const { botId, threadId } = dmThread(doomed);

    const { runId } = await doomed.orchestrator.startRun({ threadId, botId, prompt: 'a long job' });
    await until(() => engine.sessions.some((s) => s.sent > 0));

    // Side work that is told to stop and then still writes, as a look-back does after its model call.
    let wroteAfterStop = false;
    doomed.life.run('test', async () => {
      await new Promise((r) => doomed.life.signal.addEventListener('abort', r));
      await new Promise((r) => setTimeout(r, 30));
      doomed.store.workspace.get();
      wroteAfterStop = true;
    });

    let runAtClose: string | null = null;
    const seen = watchClose(doomed, engine.sessions);
    const close = doomed.store.close.bind(doomed.store);
    (doomed.store as { close: () => void }).close = () => {
      runAtClose = doomed.store.runs.require(runId).status;
      close();
    };

    await m.remove(doomed.id);

    expect(seen).toEqual([{ inFlight: 0, sidework: 0, openSessions: 0 }]);
    expect(runAtClose).toBe('failed');
    expect(wroteAfterStop).toBe(true);
    expect(engine.sessions.every((s) => s.interrupted && s.closed)).toBe(true);
    expect(m.get(doomed.id)).toBeUndefined();
    expect(lines.filter((l) => l.level === 'warn' || l.level === 'error')).toEqual([]);
    expect(rejections).toEqual([]);
  });

  it('closes a session that was still opening when the delete began', async () => {
    let openNow!: () => void;
    const engine = heldEngine({ openGate: new Promise<void>((r) => (openNow = r)) });
    const m = manager(engine.runtime);
    const doomed = m.get(m.create('Marketing').id)!;
    const { botId, threadId } = dmThread(doomed);
    await doomed.orchestrator.startRun({ threadId, botId, prompt: 'a long job' });
    const seen = watchClose(doomed, engine.sessions);

    const removing = m.remove(doomed.id);
    await new Promise((r) => setTimeout(r, 20));
    openNow();
    await removing;

    // It opened, was never sent the stopped run's prompt, and was closed before the database.
    expect(engine.sessions).toHaveLength(1);
    expect(engine.sessions[0]).toMatchObject({ sent: 0, closed: true });
    expect(seen).toEqual([{ inFlight: 0, sidework: 0, openSessions: 0 }]);
    expect(rejections).toEqual([]);
  });

  it('a delete and a daemon stop that overlap close the workspace once', async () => {
    const engine = heldEngine();
    const m = manager(engine.runtime);
    const doomed = m.get(m.create('Marketing').id)!;
    const { botId, threadId } = dmThread(doomed);
    await doomed.orchestrator.startRun({ threadId, botId, prompt: 'a long job' });
    await until(() => engine.sessions.some((s) => s.sent > 0));
    const seen = watchClose(doomed, engine.sessions);

    const removing = m.remove(doomed.id);
    await expect(m.remove(doomed.id)).rejects.toThrow(/already being deleted/);
    await Promise.all([removing, m.shutdown()]);
    expect(seen).toHaveLength(1);
  });

  it('starts nothing new once closing: no run, no session, no side work', async () => {
    const engine = heldEngine();
    const m = manager(engine.runtime);
    const h = m.active();
    const { botId, threadId } = dmThread(h);
    h.life.close();
    let ran = false;
    h.life.run('test', async () => {
      ran = true;
    });
    await h.orchestrator.shutdown();
    await expect(h.orchestrator.startRun({ threadId, botId, prompt: 'too late' })).rejects.toThrow(/closing/);
    expect(ran).toBe(false);
    expect(engine.sessions).toEqual([]);
  });
});

describe('an agent\u2019s sign-in window', () => {
  it('closes with its workspace, and the other workspaces\u2019 stay open', async () => {
    const engine = heldEngine();
    const m = manager(engine.runtime);
    const kept = m.active();
    const doomed = m.get(m.create('Marketing').id)!;
    // A stand-in for the browser helper in its sign-in mode: a process that stays until it is stopped.
    const helper = { command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)', '--'] };
    const exits: string[] = [];
    const keptBot = kept.store.bots.list()[0]!.id;
    const doomedBot = doomed.store.bots.list()[0]!.id;
    openBrowserSignIn(helper, `--profile=default--${keptBot}`, 'https://example.com', () => exits.push('kept'));
    openBrowserSignIn(helper, `--profile=default--${doomedBot}`, 'https://example.com', () => exits.push('doomed'));
    expect(openBrowserSignIns()).toBe(2);

    await m.remove(doomed.id);
    await until(() => exits.includes('doomed'));
    expect(exits).toEqual(['doomed']);
    expect(openBrowserSignIns()).toBe(1);

    // And at daemon stop, the rest (main.ts).
    expect(closeBrowserSignIns()).toBe(1);
    await until(() => exits.includes('kept'));
    expect(openBrowserSignIns()).toBe(0);
  });
});

describe('a light-model side call', () => {
  it('gives up at once when its workspace starts closing, and records nothing after', async () => {
    const life = new WorkspaceLifetime();
    const engine = heldEngine();
    const recorded: unknown[] = [];
    const store = { usage: { record: (row: unknown) => recorded.push(row) } } as never;
    const bot = { id: 'b1', modelPolicy: { primary: 'mock-1', light: 'mock-1' } } as never;

    const started = Date.now();
    const asking = askLightModel(engine.runtime, { threadId: 't1', bot, prompt: 'p', system: 's' }, 60_000, { store, source: 'review' }, life.signal);
    await until(() => engine.sessions.some((s) => s.sent > 0));
    life.close();

    expect(await asking).toBeNull();
    expect(Date.now() - started).toBeLessThan(5_000);
    await until(() => engine.sessions.every((s) => s.closed));
    expect(recorded).toEqual([]);
  });

  it('does not start at all once closing', async () => {
    const life = new WorkspaceLifetime();
    life.close();
    const engine = heldEngine();
    const bot = { id: 'b1', modelPolicy: { primary: 'mock-1', light: 'mock-1' } } as never;
    expect(await askLightModel(engine.runtime, { threadId: 't1', bot, prompt: 'p', system: 's' }, 60_000, undefined, life.signal)).toBeNull();
    expect(engine.sessions).toEqual([]);
  });
});
