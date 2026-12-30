import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockRuntime } from '@harness/runtime';
import type { RuntimeEvent, StartSessionSpec } from '@harness/core';
import { AgentPause } from './pause.js';
import { computerHandlers } from './rpcComputer.js';
import type { RpcDeps } from './rpc.js';
import { RuntimeHost } from './runtimeHost.js';

const spec = (over: Partial<StartSessionSpec> = {}): StartSessionSpec => ({ threadId: 't', botId: 'b', systemPrompt: '', model: 'mock-balanced', mcpServers: [], localTools: [], ...over });
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

describe('every agent paused', () => {
  it('holds a new turn, lets it go, and is still so after a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pause-'));
    const file = join(dir, 'paused.json');
    const pause = new AgentPause(file);
    const host = new RuntimeHost(createMockRuntime({ speed: 0 }), [], undefined, undefined, pause);
    const s = await host.startSession(spec());
    const seen: RuntimeEvent[] = [];
    s.on((e) => seen.push(e));
    expect(pause.set(true)).toBe(true);
    expect(pause.set(true)).toBe(false);
    const turn = s.send('hello');
    await settle();
    expect(seen).toEqual([]);
    expect(new AgentPause(file).on).toBe(true);
    pause.set(false);
    await turn;
    expect(seen.some((e) => e.type === 'message')).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it('holds a tool the person said yes to while paused, and drops it when stopped', async () => {
    const pause = new AgentPause(null);
    const host = new RuntimeHost(createMockRuntime({ speed: 0 }), [], undefined, undefined, pause);
    const s = await host.startSession(spec());
    const seen: RuntimeEvent[] = [];
    s.on((e) => {
      seen.push(e);
      if (e.type !== 'permission') return;
      pause.set(true);
      s.decide(e.ask.requestId, { decision: 'approve_once' });
    });
    const turn = s.send('write: notes.txt');
    await settle();
    expect(seen.some((e) => e.type === 'permission')).toBe(true);
    expect(seen.some((e) => e.type === 'tool_end')).toBe(false);
    await s.interrupt();
    await turn.catch(() => undefined);
    pause.set(false);
    await settle();
    expect(seen.some((e) => e.type === 'tool_end' && e.ok)).toBe(false);
  });

  it('is the owner’s to turn, and anyone connected may see it', async () => {
    const told: unknown[] = [];
    const deps = (kind: string): RpcDeps => ({ caller: { name: 'x', role: 'admin', kind }, agentPause: pause, bus: { emit: (...a: unknown[]) => told.push(a) } }) as unknown as RpcDeps;
    const pause = new AgentPause(null);
    await expect(computerHandlers['agents.pause']({ on: true }, deps('person'))).rejects.toThrow(/someone else's computer/);
    expect(await computerHandlers['agents.pause']({ on: true }, deps('owner'))).toEqual({ on: true });
    expect(await computerHandlers['agents.pause']({ on: true }, deps('owner'))).toEqual({ on: true });
    expect(told).toEqual([['agents.paused', { on: true }]]);
    expect(await computerHandlers['agents.paused']({}, deps('person'))).toEqual({ on: true });
  });
});
