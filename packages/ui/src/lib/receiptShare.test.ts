import { describe, expect, it } from 'vitest';
import type { Approval, Step, ToolCall } from '@harness/core';
import { checkReceiptSnapshot } from '@harness/core';
import { receiptPageSteps } from './receiptPage.js';
import { linkLife, receiptSnapshot, shortLink } from './receiptShare.js';

/*
 * The snapshot "Copy link" seals: what the receipt page says, and nothing
 * more. Never a tool's input or output, and nobody is "you" in it.
 */

const at = (s: number): string => new Date(Date.UTC(2026, 11, 15, 14, 41, s)).toISOString();
const step = (id: string, kind: Step['kind'], s: number, summary = ''): Step =>
  ({ id, runId: 'r', ordinal: s, kind, summary, model: null, createdAt: at(s) }) as Step;
const SECRET_ARGS = '{"path":"/Users/maya/clients/acme/payroll.xlsx","token":"sk-live-123"}';
const SECRET_RESULT = '{"rows":[["Alice",120000]]}';
const call = (stepId: string, tool: string, isReadOnly: boolean): ToolCall =>
  ({ id: `tc_${stepId}`, stepId, runId: 'r', server: 'lobstack', tool, argsJson: SECRET_ARGS, resultJson: SECRET_RESULT, isReadOnly, ok: true, injection: null, createdAt: '' }) as ToolCall;
const approval = (s: number, extra: Partial<Approval> = {}): Approval =>
  ({ id: `a${s}`, runId: 'r', intention: 'Post it to Finance', state: 'granted', decidedBy: 'person', decidedByName: null, createdAt: at(s), decidedAt: at(s + 2), ...extra }) as Approval;

function build(approvals: Approval[]) {
  const steps = [step('s1', 'tool', 1, 'lobstack/create_table'), step('s2', 'tool', 3, 'lobstack/post_message')];
  const calls = [call('s1', 'create_table', false), call('s2', 'post_message', false)];
  return receiptSnapshot({
    title: 'Monthly budget',
    botName: 'Ledger',
    steps: receiptPageSteps(steps, calls, approvals),
    approvals,
    agent: 'Ledger · Finance',
    runtime: 'Lobstack',
    changed: 'Created a table · Posted in a channel · nothing else',
    cost: '$0.02',
    took: '14 seconds',
    ranAt: at(14),
    me: 'Brandon',
    workspace: 'Northwind',
  });
}

describe('the shared snapshot', () => {
  it('is a valid receipt, with no field the receipt does not name', () => {
    const snap = build([approval(2)]);
    expect(checkReceiptSnapshot(snap)).toEqual(snap);
  });

  it('carries the plain step words, never a tool input or output', () => {
    const json = JSON.stringify(build([approval(2)]));
    expect(json).not.toContain('payroll.xlsx');
    expect(json).not.toContain('sk-live-123');
    expect(json).not.toContain('Alice');
    expect(json).not.toContain('argsJson');
    expect(json).not.toContain('resultJson');
  });

  it('names whoever approved, so a teammate never reads "you"', () => {
    const snap = build([approval(2)]);
    expect(snap.steps[0]!.said?.text).toMatch(/^Approved by Brandon · /);
    expect(snap.approvalsLine).toBe('1 asked · 1 approved by Brandon');
    expect(snap.approvals).toEqual([{ state: 'granted', by: 'Brandon', at: at(4) }]);
    expect(JSON.stringify(snap)).not.toMatch(/\byou\b/);
    const maya = build([approval(2, { decidedByName: 'Maya' })]);
    expect(maya.approvals[0]!.by).toBe('Maya');
  });

  it('says what the app says about the run', () => {
    const snap = build([]);
    expect(snap.intro).toBe('What Ledger did, what it changed, and who said yes.');
    expect(snap.approvalsLine).toBe('None needed');
    expect(snap.time).toBe('14 seconds');
  });
});

describe('the words around the link', () => {
  it('shows the link without its key', () => {
    const link = 'https://www.lobstack.ai/r/7Kq2mVb9TxQe4LsN8wRz1A#k=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    expect(shortLink(link)).toBe('lobstack.ai/r/7Kq2…');
    expect(shortLink(link)).not.toContain('#');
  });

  it('says how long the link works', () => {
    const now = Date.parse('2026-12-15T12:00:00Z');
    expect(linkLife({ expiresAt: new Date(now + 30 * 86_400_000).toISOString() }, now)).toBe('Link works for 30 days');
    expect(linkLife({ expiresAt: new Date(now + 3 * 86_400_000 - 1000).toISOString() }, now)).toBe('Link works for 3 more days');
    expect(linkLife({ expiresAt: new Date(now + 3600_000).toISOString() }, now)).toBe('Link works for 1 more day');
  });
});
