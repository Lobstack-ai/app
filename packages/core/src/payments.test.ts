import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SPENDING_RULES,
  MONAD_TESTNET,
  PAYMENTS_MAINNET,
  PAYMENT_NETWORKS,
  cleanSpendingRules,
  evaluateSpend,
  fromAtomic,
  normalisePayee,
  spentSoFar,
  toAtomic,
  type SpendingRules,
} from './payments.js';

const rules: SpendingRules = { perPaymentUsd: 1, dailyUsd: 2, autoApproveUsd: 0.1, unattendedDailyUsd: 0.5, allowedPayees: [] };
const none = { todayUsd: 0, unattendedTodayUsd: 0 };
const req = (amountUsd: number, extra: Partial<Parameters<typeof evaluateSpend>[1]> = {}) => ({
  amountUsd,
  payTo: '0x1111111111111111111111111111111111111111',
  host: 'api.example.com',
  network: MONAD_TESTNET.id,
  unattended: false,
  ...extra,
});

describe('amounts', () => {
  it('converts exactly, both ways', () => {
    expect(toAtomic('0.05', 6)).toBe(50_000n);
    expect(toAtomic('1', 6)).toBe(1_000_000n);
    expect(toAtomic(0.1, 6)).toBe(100_000n);
    expect(toAtomic('0.0000001', 6)).toBeNull();
    expect(toAtomic('-1', 6)).toBeNull();
    expect(toAtomic('1e3', 6)).toBeNull();
    expect(fromAtomic(50_000n, 6)).toBe('0.05');
    expect(fromAtomic(1_000_000n, 6)).toBe('1');
    expect(fromAtomic(-1_500_000n, 6)).toBe('-1.5');
  });
});

describe('networks', () => {
  it('is test money only, on Monad and Base, until mainnet is switched on', () => {
    expect(PAYMENTS_MAINNET).toBe(false);
    expect(PAYMENT_NETWORKS.map((n) => n.id)).toEqual(['eip155:10143', 'eip155:84532']);
  });
});

describe('evaluateSpend', () => {
  it('lets a small payment through while the person is around, and asks above that', () => {
    expect(evaluateSpend(rules, req(0.05), none).verdict).toBe('allow');
    expect(evaluateSpend(rules, req(0.5), none).verdict).toBe('ask');
  });

  it('refuses over the per-payment and daily limits, with a sentence', () => {
    expect(evaluateSpend(rules, req(1.5), none)).toEqual({ verdict: 'refuse', why: "$1.5 is over this agent's limit of $1 a payment." });
    const r = evaluateSpend(rules, req(0.5), { todayUsd: 1.8, unattendedTodayUsd: 0 });
    expect(r.verdict).toBe('refuse');
    expect(r.why).toMatch(/daily limit of \$2/);
  });

  it('refuses another network, whatever the amount', () => {
    expect(evaluateSpend(rules, req(0.01, { network: 'eip155:8453' }), none).verdict).toBe('refuse');
  });

  it('pays only listed payees when there is a list, by address or by host', () => {
    const listed = { ...rules, allowedPayees: ['example.com'] };
    expect(evaluateSpend(listed, req(0.05), none).verdict).toBe('allow');
    expect(evaluateSpend(listed, req(0.05, { host: 'evil.test' }), none).verdict).toBe('refuse');
    const byAddress = { ...rules, allowedPayees: ['0x1111111111111111111111111111111111111111'] };
    expect(evaluateSpend(byAddress, req(0.05, { host: null }), none).verdict).toBe('allow');
  });

  it('lets a scheduled run pay only inside its own allowance, and never asks nobody', () => {
    expect(evaluateSpend({ ...rules, unattendedDailyUsd: 0 }, req(0.05, { unattended: true }), none).verdict).toBe('refuse');
    expect(evaluateSpend(rules, req(0.05, { unattended: true }), none).verdict).toBe('allow');
    // Over the auto-approve line would need a person: refused, not asked.
    expect(evaluateSpend(rules, req(0.2, { unattended: true }), none).verdict).toBe('refuse');
    expect(evaluateSpend(rules, req(0.1, { unattended: true }), { todayUsd: 0.45, unattendedTodayUsd: 0.45 }).verdict).toBe('refuse');
  });
});

describe('cleanSpendingRules', () => {
  it('keeps numbers in range and never lets auto-approve pass the per-payment limit', () => {
    const r = cleanSpendingRules({ perPaymentUsd: 5, dailyUsd: 9999, autoApproveUsd: 50, unattendedDailyUsd: -3, allowedPayees: ['HTTPS://API.Example.com/x', 'nonsense', '0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD'] });
    expect(r).toEqual({
      perPaymentUsd: 5,
      dailyUsd: 500,
      autoApproveUsd: 5,
      unattendedDailyUsd: 0,
      allowedPayees: ['api.example.com', '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd'],
    });
    expect(cleanSpendingRules(null)).toEqual(DEFAULT_SPENDING_RULES);
    expect(normalisePayee('localhost')).toBeNull();
  });
});

describe('spentSoFar', () => {
  it('counts today’s payments that went out, and which were unattended', () => {
    const now = '2026-10-07T12:00:00.000Z';
    const s = spentSoFar(
      [
        { status: 'verified', amountUsd: 0.1, unattended: false, createdAt: '2026-10-07T01:00:00.000Z' },
        { status: 'sent', amountUsd: 0.2, unattended: true, createdAt: '2026-10-07T02:00:00.000Z' },
        { status: 'refused', amountUsd: 5, unattended: false, createdAt: '2026-10-07T03:00:00.000Z' },
        { status: 'failed', amountUsd: 5, unattended: false, createdAt: '2026-10-07T03:00:00.000Z' },
        { status: 'verified', amountUsd: 1, unattended: false, createdAt: '2026-10-06T23:59:00.000Z' },
      ],
      now,
    );
    expect(s.todayUsd).toBeCloseTo(0.3);
    expect(s.unattendedTodayUsd).toBeCloseTo(0.2);
  });
});
