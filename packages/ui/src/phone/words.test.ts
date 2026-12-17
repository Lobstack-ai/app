import { describe, expect, it } from 'vitest';
import type { Approval, DeviceView } from '@harness/core';
import { checkoutDetailText } from '@harness/core';
import { askConsequence, askQuestion, asksTo, decidedLine, deviceLine, limitWords, outcome, paymentFacts, syncLine, waitingOrder } from './words.js';
import { splitLine } from './screens/WhoSheet.js';
import { href, parseRoute, tabOf } from './router.js';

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

  it('says where an answer came from', () => {
    const at = '2026-12-02T09:41:00Z';
    expect(decidedLine({ state: 'granted', decidedBy: 'person', decidedVia: 'phone', decidedAt: at })).toMatch(/^Approved on this phone · /);
    expect(decidedLine({ state: 'granted', decidedBy: 'policy', decidedVia: null, decidedAt: at })).toMatch(/^Approved by a rule/);
    expect(decidedLine({ state: 'expired', decidedBy: null, decidedVia: null, decidedAt: at })).toMatch(/^Expired nobody answered/);
  });

  it('says no as Turned down, never Denied', () => {
    expect(outcome({ state: 'denied' })).toBe('Turned down');
    expect(decidedLine({ state: 'denied', decidedBy: 'person', decidedVia: 'phone', decidedAt: '2026-12-02T08:30:00Z' })).toMatch(/^Turned down on this phone · /);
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

  it('splits a runtime’s line into what it is and whose plan pays', () => {
    expect(splitLine('Anthropic’s coding agent · Runs on your Claude plan')).toEqual(['Anthropic’s coding agent', 'Runs on your Claude plan']);
    expect(splitLine('Uses your GitHub Copilot plan')).toEqual(['Uses your GitHub Copilot plan', null]);
  });

  it('names the computer that is online, or says none is', () => {
    const mac: DeviceView = { id: 'm', kind: 'desktop', platform: 'macos', name: 'Mac', appVersion: null, lastSeenAt: new Date(NOW - 60_000).toISOString(), current: false };
    const old: DeviceView = { ...mac, platform: 'windows', lastSeenAt: new Date(NOW - 86400_000).toISOString() };
    expect(syncLine(true, [mac], NOW)).toEqual({ text: 'Synced · Mac online', on: true });
    expect(syncLine(true, [old], NOW)).toEqual({ text: 'Synced · computer offline', on: false });
    expect(syncLine(false, [mac], NOW).on).toBe(false);
    expect(deviceLine(old, NOW)).toBe('Last seen 1 day ago');
  });
});

describe('phone routes', () => {
  it('round-trips every screen through the hash', () => {
    for (const r of [
      { name: 'home' },
      { name: 'thread', id: 'th 1' },
      { name: 'thread', id: 'th_1', sheet: 'who' },
      { name: 'approval', id: 'apr_x' },
      { name: 'receipt', id: 'run_x' },
      { name: 'lock' },
      { name: 'devices' },
    ] as const) {
      expect(parseRoute(href(r))).toEqual(r);
    }
    expect(parseRoute('')).toEqual({ name: 'login' });
    expect(parseRoute('#/nowhere')).toEqual({ name: 'login' });
  });

  it('shows the tab bar only on the four tab screens', () => {
    expect(tabOf({ name: 'home' })).toBe('home');
    expect(tabOf({ name: 'library' })).toBe('library');
    expect(tabOf({ name: 'thread', id: 'x' })).toBeNull();
    expect(tabOf({ name: 'approval', id: 'x' })).toBeNull();
    expect(tabOf({ name: 'receipt', id: 'x' })).toBeNull();
    expect(tabOf({ name: 'login' })).toBeNull();
  });
});
