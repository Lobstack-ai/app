/**
 * The pieces of account sync that need no network: the outbox's event map and
 * streaming throttle, and the merge and guard rules (phase 1 spec §5.1, §5.3).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '@harness/store';
import { afterEach, describe, expect, it } from 'vitest';
import { EventBus } from '../bus.js';
import { guardIncoming, mergeLww, stampLocal, stampWins } from './merge.js';
import { Outbox, STREAM_MARK_MS, mapEvent } from './outbox.js';
import type { AccountSyncWorkspace } from './sources.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function workspace(): AccountSyncWorkspace {
  const dir = mkdtempSync(join(tmpdir(), 'acctsync-unit-'));
  dirs.push(dir);
  return { id: 'w1', store: openStore({ file: join(dir, 'w.db') }), bus: new EventBus() };
}

describe('outbox', () => {
  it('maps events to items', () => {
    expect(mapEvent('bot.updated', { bot: { id: 'b1' } }, 'ws')).toEqual([{ kind: 'agent', localId: 'b1', streaming: false }]);
    expect(mapEvent('step.created', { step: { runId: 'r1' } }, 'ws')).toEqual([{ kind: 'run', localId: 'r1', streaming: true }]);
    expect(mapEvent('run.updated', { run: { id: 'r1', status: 'running' } }, 'ws')[0]?.streaming).toBe(true);
    expect(mapEvent('run.updated', { run: { id: 'r1', status: 'done' } }, 'ws')[0]?.streaming).toBe(false);
    expect(mapEvent('message.delta', { messageId: 'm1', threadId: 't', text: 'x' }, 'ws')).toEqual([{ kind: 'message', localId: 'm1', streaming: true }]);
    expect(mapEvent('routine.removed', { routineId: 'ro1' }, 'ws')).toEqual([{ kind: 'routine', localId: 'ro1', streaming: false }]);
    expect(mapEvent('workspace.updated', { workspaces: [], activeId: 'x' }, 'ws1')).toEqual([{ kind: 'workspace', localId: 'ws1', streaming: false }]);
    // Approvals are A6's; connectors and the like never sync.
    expect(mapEvent('approval.requested', { approval: { id: 'a' } }, 'ws')).toEqual([]);
    expect(mapEvent('connector.updated', { connector: { id: 'c' } }, 'ws')).toEqual([]);
  });

  it('marks a streaming message at most every 2 s, then once more at the end', () => {
    const ws = workspace();
    let t = 0;
    const timers: Array<{ at: number; fn: () => void; live: boolean }> = [];
    const marks: string[] = [];
    const markDirty = ws.store.syncOutbox.markDirty.bind(ws.store.syncOutbox);
    ws.store.syncOutbox.markDirty = (kind, id, at) => {
      marks.push(`${t}:${kind}:${id}`);
      markDirty(kind, id, at);
    };
    const o = new Outbox(ws, {
      now: () => t,
      setTimer: (fn, ms) => {
        const h = { at: t + ms, fn, live: true };
        timers.push(h);
        return h;
      },
      clearTimer: (h) => {
        (h as { live: boolean }).live = false;
      },
      quiet: () => false,
      onMark: () => undefined,
    });
    o.attach();
    const tick = (to: number) => {
      t = to;
      for (const h of timers) if (h.live && h.at <= t) {
        h.live = false;
        h.fn();
      }
    };
    for (let ms = 0; ms <= 5_000; ms += 100) {
      tick(ms);
      ws.bus.emit('message.delta', { messageId: 'm1', threadId: 't1', text: '.' });
    }
    tick(5_500);
    // Streaming for 5 s: the first delta, then one every 2 s.
    expect(marks.length).toBeLessThanOrEqual(Math.ceil(5_000 / STREAM_MARK_MS) + 1);
    expect(marks.length).toBeGreaterThanOrEqual(3);
    // The final write is not held back.
    const before = marks.length;
    ws.bus.emit('message.updated', { message: { id: 'm1' } as never });
    expect(marks.length).toBe(before + 1);
    expect(ws.store.syncOutbox.count()).toBe(1);
    o.detach();
    ws.store.close();
  });

  it('ignores events for an item being applied from sync', () => {
    const ws = workspace();
    const o = new Outbox(ws, { now: () => 0, setTimer: () => null, clearTimer: () => undefined, quiet: (_w, _k, id) => id === 'b1', onMark: () => undefined });
    o.attach();
    ws.bus.emit('bot.updated', { bot: { id: 'b1' } as never });
    expect(ws.store.syncOutbox.count()).toBe(0);
    ws.bus.emit('bot.updated', { bot: { id: 'b2' } as never });
    expect(ws.store.syncOutbox.count()).toBe(1);
    o.detach();
    ws.store.close();
  });
});

describe('merge rules', () => {
  it('newer stamp wins; the larger device id breaks a tie; a missing stamp loses', () => {
    expect(stampWins([2, 'a'], [1, 'z'])).toBe(true);
    expect(stampWins([1, 'b'], [1, 'a'])).toBe(true);
    expect(stampWins([1, 'a'], [1, 'b'])).toBe(false);
    expect(stampWins([1, 'a'], undefined)).toBe(true);
    expect(stampWins(undefined, [1, 'a'])).toBe(false);
  });

  it('merges two LWW bodies field by field, whichever side writes', () => {
    const base = { workspaceId: 'w', id: 'c1', kind: 'channel', name: 'x', memberBotIds: [], archived: false, purpose: '', leadBotId: null, proactive: false, createdAt: 't' };
    const ours = { ...base, name: 'ours', purpose: 'old', fv: { name: [5, 'devA'], purpose: [1, 'devA'] } };
    const theirs = { ...base, name: 'theirs', purpose: 'new', fv: { name: [4, 'devB'], purpose: [3, 'devB'] } };
    const m1 = mergeLww('channel', ours, theirs);
    const m2 = mergeLww('channel', theirs, ours);
    expect(m1.name).toBe('ours');
    expect(m1.purpose).toBe('new');
    expect({ ...m1, fv: null }).toEqual({ ...m2, fv: null });
    expect(m1.fv).toEqual(m2.fv);
  });

  it('stamps only fields that changed since the last sync, and keeps held fields at the synced value', () => {
    const last = { body: { name: 'A', purpose: 'p', fv: { name: [1, 'devB'], purpose: [1, 'devB'] } }, held: { purpose: 'tight' } };
    const out = stampLocal('channel', { name: 'A2', purpose: 'tight' }, last as never, 'devA', 9);
    const fv = out.fv as Record<string, unknown>;
    expect(fv.name).toEqual([9, 'devA']);
    expect(fv.purpose).toEqual([1, 'devB']);
    expect(out.purpose).toBe('p');
  });

  it('creates an incoming agent asking before it writes, and an incoming routine switched off', () => {
    const agent = guardIncoming('agent', undefined, { approvalPolicy: 'auto' });
    expect(agent.apply.approvalPolicy).toBe('ask_on_write');
    expect(agent.suggestions).toBe(1);
    const routine = guardIncoming('routine', undefined, { enabled: true });
    expect(routine.apply.enabled).toBe(false);
    // A tightening applies.
    const tighter = guardIncoming('agent', { approvalPolicy: 'auto', budgetUsd: 0, connectorKinds: ['github'], toolsOff: [] }, {
      approvalPolicy: 'ask_always', budgetUsd: 5, connectorKinds: [], toolsOff: ['shell/run'],
    });
    expect(tighter.apply).toEqual({ approvalPolicy: 'ask_always', budgetUsd: 5, connectorKinds: [], toolsOff: ['shell/run'] });
    expect(tighter.suggestions).toBe(0);
    // A loosening of each kind is held.
    const looser = guardIncoming('agent', { approvalPolicy: 'ask_always', budgetUsd: 5, connectorKinds: [], toolsOff: ['shell/run'] }, {
      approvalPolicy: 'auto', budgetUsd: 0, connectorKinds: ['github'], toolsOff: [],
    });
    expect(looser.apply).toEqual({ approvalPolicy: 'ask_always', budgetUsd: 5, connectorKinds: [], toolsOff: ['shell/run'] });
    expect(looser.suggestions).toBe(4);
  });
});
