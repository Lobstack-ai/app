import { describe, expect, it } from 'vitest';
import { DEFAULT_SPENDING_RULES, MONAD_TESTNET } from '@harness/core';
import { openStore } from './store.js';

describe('bot wallets and payments (migration 40)', () => {
  it('keeps an address and rules, never a key, and records a payment from plan to verification', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
    const bot = store.bots.create({ name: 'Buyer', role: 'ops', systemPrompt: '', approvalPolicy: 'auto' });
    expect(store.payments.wallet(bot.id, MONAD_TESTNET.id)).toBeNull();
    const w = store.payments.createWallet({ botId: bot.id, network: MONAD_TESTNET.id, address: '0xabc0000000000000000000000000000000000001', rules: DEFAULT_SPENDING_RULES });
    expect(w.rules).toEqual(DEFAULT_SPENDING_RULES);
    expect(JSON.stringify(w)).not.toMatch(/key|secret/i);
    const changed = store.payments.setRules(bot.id, MONAD_TESTNET.id, { ...DEFAULT_SPENDING_RULES, dailyUsd: 3 });
    expect(changed.rules.dailyUsd).toBe(3);

    const p = store.payments.record({
      botId: bot.id,
      runId: null,
      kind: 'x402',
      network: MONAD_TESTNET.id,
      asset: MONAD_TESTNET.usdc.address,
      amount: '50000',
      amountUsd: 0.05,
      from: w.address,
      payTo: '0xdef0000000000000000000000000000000000002',
      host: 'api.example.com',
      unattended: false,
      status: 'planned',
      plan: { simulated: { ok: true, transfers: [] }, verdict: { verdict: 'allow', why: 'small' } },
    });
    expect(p.id).toMatch(/^pay_/);
    // A plan is taken once: the second claim finds it no longer planned and changes nothing.
    expect(store.payments.byTxHash('0x' + 'a'.repeat(64))).toBeNull();
    expect(store.payments.claim(p.id, 'sent', { txHash: '0x' + 'a'.repeat(64), unattended: true, nonce: 7 })).toMatchObject({
      status: 'sent',
      txHash: '0x' + 'a'.repeat(64),
      unattended: true, // who sent it, not who planned it
      plan: { nonce: 7, verdict: { verdict: 'allow' } },
    });
    expect(store.payments.byTxHash('0x' + 'a'.repeat(64))?.id).toBe(p.id);
    expect(store.payments.claim(p.id, 'failed', { verification: 'late' })).toBeNull();
    expect(store.payments.get(p.id)).toMatchObject({ status: 'sent', verification: null });
    // Hashes are kept in lower case and found in any case.
    expect(store.payments.setStatus(p.id, 'sent', { txHash: '0x' + 'A'.repeat(64) }).txHash).toBe('0x' + 'a'.repeat(64));
    expect(store.payments.byTxHash('0x' + 'A'.repeat(64))?.id).toBe(p.id);
    const done = store.payments.setStatus(p.id, 'verified', { txHash: '0x' + 'a'.repeat(64), verification: 'Transfer seen.' });
    expect(done).toMatchObject({ status: 'verified', txHash: '0x' + 'a'.repeat(64), verification: 'Transfer seen.' });
    expect(store.payments.listByBot(bot.id)).toHaveLength(1);
    expect(store.payments.listSince(bot.id, '2000-01-01T00:00:00.000Z')).toHaveLength(1);
    store.close();
  });
});
