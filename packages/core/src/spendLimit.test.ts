import { describe, expect, it } from 'vitest';
import { checkoutDetailText, checkoutTarget } from './credentials.js';
import { limitUsd, monthAgainstLimit, paidLine, parseUsd, paymentOnCard, shortMethod, spendLimitLine } from './spendLimit.js';

const checkout = (over: { pageAmount?: string | null; statedAmount?: string; method?: string } = {}) => ({
  kind: 'payment' as const,
  target: checkoutTarget('card', 'crd_1'),
  detail: checkoutDetailText({
    merchant: 'console.aws.amazon.com',
    page: 'https://console.aws.amazon.com/billing/pay',
    platform: null,
    statedAmount: over.statedAmount ?? '$412.00',
    pageAmount: over.pageAmount === undefined ? '$412.00' : over.pageAmount,
    method: over.method ?? 'Visa ending 4242',
    needsCvc: false,
  }),
});

describe('what a card spends', () => {
  it('reads a checkout fill: the page total, else the agent’s word', () => {
    expect(paymentOnCard(checkout())).toEqual({ amountUsd: 412, method: 'card 4242' });
    expect(paymentOnCard(checkout({ pageAmount: null, statedAmount: '$19.99' }))).toEqual({ amountUsd: 19.99, method: 'card 4242' });
  });

  it('reads a wallet plan in USDC as dollars', () => {
    const a = { kind: 'payment' as const, target: 'pay_0123456789abcdef0123', detail: 'Plan pay_0123456789abcdef0123: pay 2.50 USDC to 0xabc on Monad, from this agent’s wallet 0xdef.' };
    expect(paymentOnCard(a)).toEqual({ amountUsd: 2.5, method: 'its wallet' });
  });

  it('says nothing for a card that is not a payment, or not in dollars', () => {
    expect(paymentOnCard({ kind: 'mcp', target: 'stripe.create_refund', detail: '' })).toBeNull();
    expect(paymentOnCard(checkout({ pageAmount: '€40,00', statedAmount: '€40' }))).toBeNull();
  });

  it('parses only plain dollars', () => {
    expect(parseUsd('$1,204.50')).toBe(1204.5);
    expect(parseUsd('USD 12')).toBe(12);
    expect(parseUsd('12 USD')).toBe(12);
    expect(parseUsd('£12')).toBeNull();
    expect(parseUsd('about $12')).toBeNull();
  });

  it('shortens the method the card names', () => {
    expect(shortMethod('Bank account ending 6789')).toBe('bank account 6789');
    expect(shortMethod('Mastercard ending 0005')).toBe('card 0005');
  });
});

describe('the limit line', () => {
  const dec = new Date(2026, 11, 15);
  it('shows nothing with no limit set', () => {
    expect(spendLimitLine({ botName: 'Ledger', budgetUsd: 0, monthUsd: 10, amountUsd: 412, now: dec })).toBeNull();
  });

  it('says where the month is after this, in neutral below 90%', () => {
    expect(spendLimitLine({ botName: 'Ledger', budgetUsd: 500, monthUsd: 0.02, amountUsd: 412, now: dec })).toEqual({
      label: 'Ledger’s limit this month',
      amounts: '$412 of $500 after this',
      share: (412.02) / 500,
      near: false,
      note: null,
    });
  });

  it('turns amber over 90% and says what is left for the month', () => {
    const line = spendLimitLine({ botName: 'Ledger', budgetUsd: 500, monthUsd: 66, amountUsd: 412, now: dec })!;
    expect(line.near).toBe(true);
    expect(line.amounts).toBe('$478 of $500 after this');
    expect(line.note).toBe('Approving leaves $22 for the rest of December.');
  });

  it('exactly 90% is not near', () => {
    expect(spendLimitLine({ botName: 'A', budgetUsd: 100, monthUsd: 40, amountUsd: 50, now: dec })!.near).toBe(false);
  });

  it('says so plainly when approving goes over', () => {
    const line = spendLimitLine({ botName: 'A', budgetUsd: 500, monthUsd: 200, amountUsd: 412, now: dec })!;
    expect(line.share).toBe(1);
    expect(line.note).toBe('Approving goes $112 over the limit for December.');
  });

  it('keeps cents under $100', () => {
    expect(limitUsd(4.2)).toBe('$4.20');
    expect(limitUsd(1500)).toBe('$1,500');
    expect(monthAgainstLimit(412.02, 500)).toBe('$412 of $500');
    expect(monthAgainstLimit(412, 0)).toBeNull();
  });
});

describe('what a run paid', () => {
  it('adds the granted payment cards, with the method when they share one', () => {
    expect(paidLine([{ ...checkout(), state: 'granted' }])).toBe('$412.00 · card 4242');
    expect(paidLine([{ ...checkout(), state: 'denied' }])).toBeNull();
    expect(paidLine([])).toBeNull();
  });
});
