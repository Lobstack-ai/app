import { describe, expect, it } from 'vitest';
import {
  OUT_OF_CREDIT,
  isOutOfCredit,
  isOutOfCreditRefusal,
  outOfCreditMessage,
  parseUsageCredit,
  resetDay,
} from './lobstackCredit.js';

const headers = (h: Record<string, string>) => ({ get: (k: string) => h[k.toLowerCase()] ?? null });

describe('reading the credit block of /api/v1/usage', () => {
  it('reads a paid plan: included usage at provider prices, credit, and that it can top up', () => {
    expect(
      parseUsageCredit({
        credit: {
          weekly: null,
          welcome: null,
          included: { provider_usd: 10, used_provider_usd: 3.2, resets_at: '2026-11-01T00:00:00.000Z' },
          purchased: { remaining_usd: 25 },
          top_ups: true,
        },
      }),
    ).toEqual({
      weekly: null,
      included: { usd: 10, usedUsd: 3.2, resetsAt: '2026-11-01T00:00:00.000Z' },
      creditUsd: 25,
      topUps: true,
    });
  });

  it('reads Free, and a Gateway that sends only the weekly credit, with the rest null not zero', () => {
    expect(
      parseUsageCredit({ credit: { weekly: { amount_usd: 1, remaining_usd: 0.4, resets_at: '2026-10-12T00:00:00Z' }, welcome: null } }),
    ).toEqual({
      weekly: { amountUsd: 1, remainingUsd: 0.4, resetsAt: '2026-10-12T00:00:00Z' },
      included: null,
      creditUsd: null,
      topUps: false,
    });
  });

  it('is null with no credit block, and ignores figures that are not numbers', () => {
    expect(parseUsageCredit({ summary: {} })).toBeNull();
    expect(parseUsageCredit({ credit: null })).toBeNull();
    expect(parseUsageCredit(null)).toBeNull();
    const odd = parseUsageCredit({ credit: { included: { provider_usd: '10', used_provider_usd: 1 }, purchased: { remaining_usd: 'x' } } });
    expect(odd).toEqual({ weekly: null, included: null, creditUsd: null, topUps: false });
  });
});

describe('out of credit', () => {
  it('says what ran out, when it resets (in UTC), and that a top-up or your own keys still work', () => {
    const text = outOfCreditMessage('2026-11-01T00:00:00.000Z');
    expect(text).toBe(
      'This month’s included usage and your Lobstack credit are used up. Included usage resets Nov 1. ' +
        'Top up on lobstack.ai to keep going now. Calls on your own provider keys keep working.',
    );
    expect(isOutOfCredit(`${text} (request req_1)`)).toBe(true);
  });

  it('leaves the date out rather than guessing it', () => {
    expect(outOfCreditMessage(null)).not.toContain('resets');
    expect(outOfCreditMessage('soon')).not.toContain('resets');
    expect(resetDay('2026-10-01T00:00:00Z')).toBe('Oct 1');
    expect(isOutOfCredit(OUT_OF_CREDIT)).toBe(true);
    expect(isOutOfCredit('HTTP 500')).toBe(false);
    expect(isOutOfCredit(null)).toBe(false);
  });

  it('is a 402 on the dollar meter with no code, and nothing else', () => {
    const spend = headers({ 'x-lobstack-quota-meter': 'spend', 'x-lobstack-quota-resets': '2026-11-01T00:00:00Z' });
    expect(isOutOfCreditRefusal(402, spend, null)).toBe(true);
    // A client budget or a key's cap: a top-up does not lift those.
    expect(isOutOfCreditRefusal(402, spend, 'CLIENT_BUDGET_EXHAUSTED')).toBe(false);
    // The Gateway could not read the meter: a fault, not a balance.
    expect(isOutOfCreditRefusal(402, headers({ 'x-lobstack-quota-meter': 'spend', 'x-lobstack-quota-meter-state': 'unreadable' }), null)).toBe(false);
    // Free: no top-ups; the Gateway's own sentence (Monday, or upgrade) stands.
    expect(isOutOfCreditRefusal(402, headers({ 'x-lobstack-quota-meter': 'spend', 'x-lobstack-quota-weekly-credit-usd': '0.000000' }), null)).toBe(false);
    // A request-count plan, and anything that is not a 402.
    expect(isOutOfCreditRefusal(402, headers({ 'x-lobstack-quota-meter': 'requests' }), null)).toBe(false);
    expect(isOutOfCreditRefusal(429, spend, null)).toBe(false);
  });
});
