import { describe, expect, it } from 'vitest';
import { BASE_SEPOLIA } from '@harness/core';
import { left, paidSays, saidYes, type Paid } from './Paid.js';

const pay = (over: Partial<Paid>): Paid => ({ id: 'p', botId: 'b', runId: null, kind: 'x402', network: '', asset: '', amount: '1', amountUsd: 0.01, from: '', payTo: '0x1', host: 'api.example.com', unattended: false, status: 'verified', plan: { simulated: { ok: true, transfers: [] }, verdict: { verdict: 'allow', why: '' } }, txHash: null, verification: null, createdAt: '', updatedAt: '', ...over }) as Paid;

describe('a payment, in words', () => {
  it('says who said yes only once money went out', () => {
    expect(saidYes(pay({}))).toBe('rule');
    expect(saidYes(pay({ plan: { simulated: { ok: true, transfers: [] }, verdict: { verdict: 'ask', why: '' } } }))).toBe('you');
    expect(saidYes(pay({ status: 'refused' }))).toBeNull();
  });
  it('never says money left when it didn’t', () => {
    for (const status of ['planned', 'refused', 'expired'] as const) {
      expect(left(pay({ status }))).toBe(false);
      expect(paidSays(pay({ status }), 'Ledger')).toMatch(/nothing was sent/i);
    }
    expect(paidSays(pay({}), 'Ledger')).toBe('Paid from Ledger’s wallet, on Monad');
    expect(paidSays(pay({ network: BASE_SEPOLIA.id }), 'Ledger')).toContain('on Base');
  });
});
