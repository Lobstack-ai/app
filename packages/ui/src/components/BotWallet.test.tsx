import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MONAD_TESTNET, explorerAddress, explorerTx } from '@harness/core';
import { FixtureTransport } from '../client/fixtures.js';
import { WalletPanel } from './BotWallet.js';

const noop = (): void => undefined;
const draw = (view: Parameters<typeof WalletPanel>[0]['view']): string =>
  renderToStaticMarkup(
    <WalletPanel view={view} onRefresh={noop} onCreate={async () => undefined} onSaveRules={async () => true} />,
  );

describe('a bot’s wallet', () => {
  it('without a wallet, says so and offers Create wallet', async () => {
    const view = await new FixtureTransport().request('wallet.get', { botId: 'bot_repo' });
    expect(view.wallet).toBeNull();
    const html = draw(view);
    expect(html).toContain('No wallet yet.');
    expect(html).toContain('Create wallet');
    expect(html).not.toContain('Spending rules');
  });

  it('with a wallet, shows the address, balances, rules and a verified payment with its transaction', async () => {
    const view = await new FixtureTransport().request('wallet.get', { botId: 'bot_ledger' });
    const address = '0x8eE653A4AAC7823dfC91D10C30cFaeb5E9C9A4F7';
    const html = draw(view);

    expect(html).toContain('Monad testnet');
    expect(html).toContain('Testnet');
    expect(html).toContain(address);
    expect(html).toContain(explorerAddress(MONAD_TESTNET, address));
    expect(html).toContain('MON 0.4812 · USDC 4.9');
    expect(html).toContain('Send test MON (for gas) and test USDC to this address.');

    // The rules, as the form's values.
    for (const v of ['1', '5', '0.1', '0.25']) expect(html).toContain(`value="${v}"`);
    expect(html).toContain('Scheduled runs may spend per day');
    expect(html).toContain('Save rules');

    // Today, and the payments: verified with its link, refused with its reason.
    expect(html).toContain('$0.06');
    expect(html).toMatch(/chip chip--ok">Verified/);
    expect(html).toContain('0.01 USDC');
    expect(html).toContain('Verified on Monad testnet in block 4,812,113');
    const verified = view.payments.find((p) => p.status === 'verified' && p.kind === 'x402')!;
    expect(verified.txHash).toHaveLength(66);
    expect(html).toContain(explorerTx(MONAD_TESTNET, verified.txHash!));
    expect(html).toMatch(/chip chip--bad">Refused/);
    expect(html).toContain('1.5 USDC');
    expect(html).toContain('is over this agent&#x27;s limit of $1 a payment.');
  });

  it('the fixture daemon keeps the rules it is given, cleaned', async () => {
    const t = new FixtureTransport();
    const before = await t.request('wallet.get', { botId: 'bot_ledger' });
    const after = await t.request('wallet.setRules', {
      botId: 'bot_ledger',
      rules: { ...before.wallet!.rules, autoApproveUsd: 9, allowedPayees: ['https://API.example.com/x'] },
    });
    expect(after.wallet!.rules.autoApproveUsd).toBe(before.wallet!.rules.perPaymentUsd);
    expect(after.wallet!.rules.allowedPayees).toEqual(['api.example.com']);
    await t.request('wallet.setRules', { botId: 'bot_ledger', rules: before.wallet!.rules });
  });
});
