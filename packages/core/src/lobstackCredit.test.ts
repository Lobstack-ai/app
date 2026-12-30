import { describe, expect, it } from 'vitest';
import {
  FREE_CREDIT_USED,
  OUT_OF_CREDIT,
  isFreeCreditUsed,
  isFreeCreditUsedRefusal,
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
      welcome: null,
      weekly: null,
      included: { usd: 10, usedUsd: 3.2, resetsAt: '2026-11-01T00:00:00.000Z' },
      creditUsd: 25,
      topUps: true,
    });
  });

  it('reads Free on pricing v2: the welcome credit, no weekly credit, the rest null not zero', () => {
    expect(
      parseUsageCredit({
        credit: {
          weekly: null,
          welcome: { remaining_usd: 4.12, expires_at: '2026-11-12T00:00:00Z' },
          included: null,
          purchased: { remaining_usd: 0 },
          top_ups: false,
        },
      }),
    ).toEqual({
      welcome: { remainingUsd: 4.12, expiresAt: '2026-11-12T00:00:00Z' },
      weekly: null,
      included: null,
      creditUsd: 0,
      topUps: false,
    });
    // Spent: the Gateway sends null, and a zero is read the same way.
    expect(parseUsageCredit({ credit: { welcome: { remaining_usd: 0, expires_at: null } } })?.welcome).toBeNull();
  });

  it('still reads a weekly credit granted before v2, until it ends', () => {
    expect(
      parseUsageCredit({ credit: { weekly: { amount_usd: 1, remaining_usd: 0.4, resets_at: '2026-10-12T00:00:00Z' }, welcome: null } }),
    ).toEqual({
      welcome: null,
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
    expect(odd).toEqual({ welcome: null, weekly: null, included: null, creditUsd: null, topUps: false });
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
    // A Gateway from before v2 on Free: no top-ups, so not this refusal.
    expect(isOutOfCreditRefusal(402, headers({ 'x-lobstack-quota-meter': 'spend', 'x-lobstack-quota-weekly-credit-usd': '0.000000' }), null)).toBe(false);
    // A request-count plan, and anything that is not a 402.
    expect(isOutOfCreditRefusal(402, headers({ 'x-lobstack-quota-meter': 'requests' }), null)).toBe(false);
    expect(isOutOfCreditRefusal(429, spend, null)).toBe(false);
  });

  /* The Gateway now names it; any code used to mean "not this", and lost the button. */
  it('is a 402 named INSUFFICIENT_ALLOWANCE, whatever the headers', () => {
    const spend = headers({ 'x-lobstack-quota-meter': 'spend' });
    expect(isOutOfCreditRefusal(402, headers({}), 'INSUFFICIENT_ALLOWANCE')).toBe(true);
    expect(isOutOfCreditRefusal(402, spend, 'INSUFFICIENT_ALLOWANCE')).toBe(true);
    expect(isOutOfCreditRefusal(403, spend, 'INSUFFICIENT_ALLOWANCE')).toBe(false);
  });
});

describe('a Free account whose credit is used (pricing v2)', () => {
  const body402 = headers({ 'x-lobstack-quota-meter': 'spend' });

  it('is a 402 with error_code FREE_CREDIT_USED, read from the code and not the prose', () => {
    expect(isFreeCreditUsedRefusal(402, 'FREE_CREDIT_USED')).toBe(true);
    expect(isFreeCreditUsedRefusal(402, null)).toBe(false);
    expect(isFreeCreditUsedRefusal(402, 'CLIENT_BUDGET_EXHAUSTED')).toBe(false);
    expect(isFreeCreditUsedRefusal(429, 'FREE_CREDIT_USED')).toBe(false);
  });

  it('is never the paid out-of-credit refusal, which a top-up would lift', () => {
    expect(isOutOfCreditRefusal(402, body402, 'FREE_CREDIT_USED')).toBe(false);
  });

  it('says the way on is free, with your own key or Copilot, or a plan, and never Top up', () => {
    expect(FREE_CREDIT_USED).toContain('own provider key or GitHub Copilot');
    expect(FREE_CREDIT_USED).toContain('pick a plan');
    expect(FREE_CREDIT_USED).not.toMatch(/top up/i);
    expect(isFreeCreditUsed(`${FREE_CREDIT_USED} (request req_1)`)).toBe(true);
    expect(isFreeCreditUsed(OUT_OF_CREDIT)).toBe(false);
    expect(isOutOfCredit(FREE_CREDIT_USED)).toBe(false);
    expect(isFreeCreditUsed(null)).toBe(false);
  });
});
