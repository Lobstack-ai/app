import { describe, expect, it } from 'vitest';
import type { Step, ToolCall } from '@harness/core';
import { receiptCounts, receiptLine, replyReceipt } from './receipt.js';

const run = { startedAt: '2026-11-04T10:00:00.000Z', endedAt: '2026-11-04T10:00:14.000Z' };
const call = (tool: string, isReadOnly: boolean, ok: boolean | null = true): ToolCall =>
  ({ id: tool, stepId: tool, runId: 'r', server: 's', tool, argsJson: '{}', resultJson: null, isReadOnly, ok, injection: null, createdAt: '' }) as ToolCall;

describe('the receipt under a finished reply (UX 21)', () => {
  it('“Read 2 files · changed nothing · 14s”', () => {
    expect(receiptLine(run, [call('read_file', true), call('read_local_file', true)])).toBe('Read 2 files · changed nothing · 14s');
  });

  it('counts what it looked up and what it changed, from the runtime’s own read-only mark', () => {
    const calls = [call('search', true), call('get_file_contents', true), call('send_message', false), call('add_rows', false)];
    expect(receiptCounts(run, calls)).toEqual({ filesRead: 1, lookedUp: 1, changed: 2, ms: 14_000 });
    expect(receiptLine(run, calls)).toBe('Read 1 file · looked up 1 thing · changed 2 things · 14s');
  });

  it('a change that failed or was turned down changed nothing', () => {
    expect(receiptLine(run, [call('send_message', false, false), call('delete_rows', false, null)])).toBe('Changed nothing · 14s');
  });

  it('a name that only sounds like a file read is not one', () => {
    expect(receiptCounts(run, [call('read_filesystem_stats', true)]).filesRead).toBe(0);
  });

  it('no time when it has none to give', () => {
    expect(receiptLine({ startedAt: run.startedAt, endedAt: null }, [])).toBe('Changed nothing');
  });
});

describe('the receipt for a run on a model on this computer', () => {
  const step = (over: Partial<Step>): Step => ({ id: 's', runId: 'r', kind: 'tool', summary: 'x', model: null, costUsd: 0, costBasis: null, ...over }) as Step;
  const done = { ...run, costUsd: 0 };

  it('says “Local · free” where a cost would go, not “$0.00”', () => {
    const steps = [step({ kind: 'think', model: 'qwen3.8-27b', costBasis: 'local' }), step({ kind: 'tool' })];
    expect(replyReceipt(done, steps, 0)).toBe('1 step · no approvals · Local · free · 14s');
  });

  it('says nothing about cost for a run on someone’s own account, as before', () => {
    const steps = [step({ kind: 'think', model: 'acp:claude', costBasis: 'unpriced' }), step({ kind: 'tool' })];
    expect(replyReceipt(done, steps, 1)).toBe('1 step · 1 approval · 14s');
  });
});
