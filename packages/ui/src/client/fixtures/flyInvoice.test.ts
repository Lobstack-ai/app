import { describe, expect, it } from 'vitest';
import { paymentOnCard, spendLimitLine, type Approval, type Channel, type Run } from '@harness/core';
import { paymentFacts } from '../../phone/words.js';
import { FLY_APPROVAL, flyInvoiceRequested, seedFlyInvoice } from './flyInvoice.js';
import type { Into } from './departments.js';

describe('the Fly.io invoice fixture (?pay=flyio)', () => {
  it('is off unless the URL asks for it', () => {
    expect(flyInvoiceRequested('')).toBe(false);
    expect(flyInvoiceRequested('?fixtures=1&spend=room')).toBe(false);
    expect(flyInvoiceRequested('?fixtures=1&pay=flyio')).toBe(true);
  });

  it('is a clean $240.00 payment to Fly.io from the card ending 4021, $240 of $500 after this', () => {
    const into = {
      workspaceId: 'ws',
      iso: (ms: number) => new Date(Date.parse('2026-12-02T10:12:00Z') - ms).toISOString(),
      bots: [],
      channels: [{ id: 'ch_dm_ledger', kind: 'dm', memberBotIds: ['bot_ledger'] } as unknown as Channel],
      threads: [],
      messages: [],
      runs: [{ id: 'run_t', status: 'done' } as unknown as Run],
      steps: [],
      toolCalls: [],
      approvals: [] as Approval[],
    } as unknown as Into;
    seedFlyInvoice(into);
    const a = into.approvals.find((x) => x.id === FLY_APPROVAL)!;
    expect(a.state).toBe('pending');
    expect(paymentFacts(a)).toEqual({ amount: '$240.00', to: 'Fly.io, Inc.', platform: null, method: 'Company card ending 4021', pageDiffers: null });
    const pays = paymentOnCard(a)!;
    expect(spendLimitLine({ botName: 'Ledger', budgetUsd: 500, monthUsd: 0, amountUsd: pays.amountUsd })?.amounts).toBe('$240 of $500 after this');
    expect(into.threads.some((t) => t.id === a.threadId)).toBe(true);
  });
});
