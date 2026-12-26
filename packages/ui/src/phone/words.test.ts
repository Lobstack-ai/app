import { describe, expect, it } from 'vitest';
import type { Approval, DeviceView } from '@harness/core';
import { checkoutDetailText } from '@harness/core';
import { askConsequence, askQuestion, asksTo, deviceLine, limitWords, paymentFacts, waitingOrder } from './words.js';
import { backWord, tabOf } from '../mobile/nav.js';
import { href, parseRoute } from './router.js';

const base = { kind: 'write', target: 'x', detail: '', createdAt: '2026-12-02T10:00:00Z' } as unknown as Approval;
const NOW = Date.parse('2026-12-02T10:12:00Z');

describe('phone words', () => {
  it('reads a payment from the card’s own detail', () => {
    const detail = checkoutDetailText({ merchant: 'shop.example', page: 'https://shop.example/pay', platform: null, statedAmount: '$10.00', pageAmount: '$10.00', method: 'Visa ending 1111', needsCvc: false });
    const pay = { ...base, kind: 'payment', detail } as Approval;
    expect(paymentFacts(pay)).toEqual({ amount: '$10.00', to: 'shop.example', platform: null, method: 'Visa ending 1111', pageDiffers: null });
    expect(asksTo(pay)).toBe('wants to pay $10.00');
    expect(paymentFacts(base)).toBeNull();
  });

  it('spells services as they do', () => {
    expect(asksTo({ ...base, kind: 'mcp', target: 'github/create_branch' })).toBe('wants to use GitHub');
    expect(asksTo({ ...base, kind: 'mcp', target: 'google-drive/list' })).toBe('wants to use Google Drive');
  });

  it('puts payments first, then the newest', () => {
    const a = { ...base, id: 'a', createdAt: '2026-12-02T10:05:00Z' } as Approval;
    const b = { ...base, id: 'b', createdAt: '2026-12-02T10:09:00Z' } as Approval;
    const p = { ...base, id: 'p', kind: 'payment', createdAt: '2026-12-02T09:00:00Z' } as Approval;
    expect(waitingOrder([a, b, p]).map((x) => x.id)).toEqual(['p', 'b', 'a']);
  });

  it('asks a request as a question, with a line more only when it is always true', () => {
    expect(askQuestion({ intention: 'Post “Monthly budget” to the Finance team' })).toBe('Post “Monthly budget” to the Finance team?');
    expect(askQuestion({ intention: 'Send the invoice.' })).toBe('Send the invoice?');
    expect(askConsequence({ target: 'lobstack/post_to_channel' })).toBe('Everyone on the team will see it.');
    expect(askConsequence({ target: 'github/create_branch' })).toBeNull();
  });

  it('puts a payment in its agent’s month, or says nothing without a limit', () => {
    expect(limitWords('Ledger', 500, 0, 240)).toBe('$240 of Ledger’s $500 this month');
    expect(limitWords('Ledger', 0, 0, 240)).toBeNull();
  });

  it('says when a computer was last seen', () => {
    const pc: DeviceView = { id: 'm', kind: 'desktop', platform: 'windows', name: 'PC', appVersion: null, lastSeenAt: new Date(NOW - 86400_000).toISOString(), current: false };
    expect(deviceLine(pc, NOW)).toBe('Last seen 1 day ago');
    expect(deviceLine({ ...pc, lastSeenAt: new Date(NOW - 60_000).toISOString() }, NOW)).toBe('Online · runs your agents');
  });
});

describe('phone routes', () => {
  it('round-trips every screen through the hash', () => {
    for (const r of [
      { name: 'today' },
      { name: 'agents' },
      { name: 'receipts' },
      { name: 'computers' },
      { name: 'store' },
      { name: 'wallet' },
      { name: 'new' },
      { name: 'lock' },
      { name: 'agent', id: 'bot_x' },
      { name: 'chat', id: 'th 1' },
      { name: 'approval', id: 'apr_x' },
      { name: 'receipt', id: 'run_x' },
    ] as const) {
      expect(parseRoute(href(r))).toEqual(r);
    }
    expect(href({ name: 'chat', id: 'th_1' })).toBe('#/thread/th_1');
    expect(parseRoute('')).toEqual({ name: 'login' });
    expect(parseRoute('#/nowhere')).toEqual({ name: 'login' });
  });

  it('still opens the addresses from before the design', () => {
    expect(parseRoute('#/home')).toEqual({ name: 'today' });
    expect(parseRoute('#/approvals')).toEqual({ name: 'today' });
    expect(parseRoute('#/devices')).toEqual({ name: 'computers' });
    expect(parseRoute('#/thread/th_1/who')).toEqual({ name: 'chat', id: 'th_1' });
  });

  it('keeps the tab bar away from a conversation and an agent’s page', () => {
    const today = { name: 'today' } as const;
    expect(tabOf(today, today)).toBe('today');
    expect(tabOf({ name: 'wallet' }, today)).toBe('today');
    expect(tabOf({ name: 'store' }, { name: 'agents' })).toBe('agents');
    expect(tabOf({ name: 'store' }, { name: 'computers' })).toBe('computers');
    expect(tabOf({ name: 'chat', id: 'x' }, today)).toBeNull();
    expect(tabOf({ name: 'agent', id: 'x' }, today)).toBeNull();
    expect(backWord({ name: 'chat', id: 'x' }, 'Ledger')).toBe('Ledger');
  });
});
