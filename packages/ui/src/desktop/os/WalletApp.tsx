import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BotWalletView, ChainPayment, SavedBankAccount, SavedCard } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BankIcon, CardIcon, ChevronRight, Coins, Clock } from '../../components/Icon.js';
import { BotSigil } from '../../components/Sigil.js';
import { BotWallet } from '../../components/BotWallet.js';
import { formatCents, formatRelative } from '../../lib/format.js';
import { Nothing, Pane, Side, SideGroup, SideRow } from '../frame.js';

/**
 * Wallet: the money agents can use. Each agent's own wallet and its limits,
 * the cards and accounts they may ask to use, and every payment so far.
 */

type At = 'home' | 'cards' | 'activity' | { botId: string };
type Paid = ChainPayment & { botId: string };

/** Money in a balance string from the chain; nothing when it could not be read. */
export const usdOf = (v: BotWalletView): number | null => {
  const n = v.balances.usdc === null ? Number.NaN : Number(v.balances.usdc.replace(/,/g, ''));
  return v.balances.error || !Number.isFinite(n) ? null : n;
};

export function WalletApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [at, setAt] = useState<At>('home');
  const [wallets, setWallets] = useState<BotWalletView[] | null>(null);
  const [cards, setCards] = useState<SavedCard[]>([]);
  const [banks, setBanks] = useState<SavedBankAccount[]>([]);
  const bots = useMemo(() => state.bots.filter((b) => !b.archived), [state.bots]);
  const ids = bots.map((b) => b.id).join();

  const load = useCallback(async (): Promise<void> => {
    const [all, c, b] = await Promise.all([
      Promise.all((ids ? ids.split(',') : []).map((botId) => actions.transport.request('wallet.get', { botId }).catch(() => null))),
      actions.transport.request('card.list', {}).catch(() => []),
      actions.transport.request('bank.list', {}).catch(() => []),
    ]);
    setWallets(all.filter((w) => w !== null));
    setCards(c);
    setBanks(b);
  }, [actions, ids]);
  /* Read again on the way back from an agent's page, where its limits may have changed. */
  const one = typeof at === 'object' ? bots.find((b) => b.id === at.botId) : undefined;
  useEffect(() => {
    if (!one) void load();
  }, [load, one]);

  const withMoney = (wallets ?? []).filter((w) => w.wallet);
  const nameOf = (id: string): string => bots.find((b) => b.id === id)?.name ?? 'An agent';
  const known = withMoney.map(usdOf);
  const total = known.reduce<number>((n, v) => n + (v ?? 0), 0);
  const unread = known.some((v) => v === null);
  const test = withMoney.length > 0 && withMoney.every((w) => w.network.testnet);
  const payments: Paid[] = withMoney.flatMap((w) => w.payments.map((p) => ({ ...p, botId: w.botId }))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const row = (p: Paid): JSX.Element => (
    <li key={p.id}>
      <button type="button" onClick={() => setAt({ botId: p.botId })}>
        <BotSigil id={p.botId} name={nameOf(p.botId)} size={28} />
        <span className="os-two">
          <span>{p.host ?? 'A payment'}</span>
          <small>
            {nameOf(p.botId)} · {formatRelative(p.createdAt)}
          </small>
        </span>
        <span className="os-num">{formatCents(p.amountUsd)}</span>
        <ChevronRight size={14} />
      </button>
    </li>
  );

  const side = (
    <Side label="Wallet">
      <SideRow icon={<Coins size={15} />} label="Home" on={at === 'home'} onClick={() => setAt('home')} />
      <SideRow icon={<CardIcon size={15} />} label="Cards and Accounts" on={at === 'cards'} onClick={() => setAt('cards')} />
      <SideRow icon={<Clock size={15} />} label="Activity" on={at === 'activity'} onClick={() => setAt('activity')} />
      {bots.length > 0 ? (
        <SideGroup title="Agents’ Wallets">
          {bots.map((b) => (
            <SideRow key={b.id} icon={<BotSigil id={b.id} name={b.name} size={20} />} label={b.name} on={one?.id === b.id} onClick={() => setAt({ botId: b.id })} />
          ))}
        </SideGroup>
      ) : null}
    </Side>
  );

  if (one) {
    return (
      <>
        {side}
        <Pane front={front} lead={<BotSigil id={one.id} name={one.name} size={24} />} title={`${one.name}’s Wallet`}>
          <div className="os-page">
            <BotWallet key={one.id} botId={one.id} />
          </div>
        </Pane>
      </>
    );
  }

  return (
    <>
      {side}
      <Pane front={front} title={at === 'cards' ? 'Cards and Accounts' : at === 'activity' ? 'Activity' : 'Wallet'}>
        {wallets === null ? (
          <p className="os-wait">Reading your wallets…</p>
        ) : at === 'cards' ? (
          <div className="os-page">
            <p className="os-lead">Agents never see a number. Every payment with one of these asks you first.</p>
            {cards.length + banks.length === 0 ? (
              <Nothing title="Nothing Saved Yet">Add a card or a bank account and agents can ask to use it.</Nothing>
            ) : (
              <ul className="os-list os-list--boxed">
                {cards.map((c) => (
                  <li key={c.id} className="os-line">
                    <CardIcon size={18} />
                    <span className="os-two">
                      <span>{c.nickname}</span>
                      <small>
                        Ends in {c.last4} · expires {String(c.expMonth).padStart(2, '0')}/{String(c.expYear).slice(-2)}
                      </small>
                    </span>
                    <small>{c.lastUsedAt ? `Used ${formatRelative(c.lastUsedAt)}` : 'Not used yet'}</small>
                  </li>
                ))}
                {banks.map((b) => (
                  <li key={b.id} className="os-line">
                    <BankIcon size={18} />
                    <span className="os-two">
                      <span>{b.nickname}</span>
                      <small>Ends in {b.last4}</small>
                    </span>
                    <small>{b.lastUsedAt ? `Used ${formatRelative(b.lastUsedAt)}` : 'Not used yet'}</small>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="btn btn--sm" onClick={() => actions.setView({ kind: 'settings', tab: 'vault' })}>
              Add or Change in Vault
            </button>
          </div>
        ) : at === 'activity' ? (
          <div className="os-page">
            {payments.length === 0 ? <Nothing title="No Payments Yet">Every payment an agent makes shows here, and the ones its limits refused.</Nothing> : <ul className="os-list os-list--boxed">{payments.map(row)}</ul>}
          </div>
        ) : (
          <div className="os-page">
            <section className="os-money">
              <small>In Your Agents’ Wallets</small>
              <strong>{formatCents(total)}</strong>
              <p>
                {withMoney.length === 0
                  ? 'No agent has a wallet yet. Open one of your agents to give it one.'
                  : `${unread ? 'One or more balances can’t be read right now. ' : ''}${test ? 'Test money, on a test network. ' : ''}Only you can add to it. Lobstack can’t move it.`}
              </p>
            </section>
            {withMoney.length > 0 ? (
              <section className="os-block" aria-label="What agents can spend">
                <header>
                  <h2>What Agents Can Spend</h2>
                </header>
                <ul className="os-list os-list--boxed">
                  {withMoney.map((w) => {
                    const day = w.wallet!.rules.dailyUsd;
                    const used = w.spent.todayUsd;
                    return (
                      <li key={w.botId}>
                        <button type="button" onClick={() => setAt({ botId: w.botId })}>
                          <BotSigil id={w.botId} name={nameOf(w.botId)} size={28} />
                          <span className="os-two">
                            <span>{nameOf(w.botId)}</span>
                            <small>{w.wallet!.rules.autoApproveUsd > 0 ? `Auto approve: up to ${formatCents(w.wallet!.rules.autoApproveUsd)} each` : 'Auto approve: off'}</small>
                          </span>
                          <span className="os-meter">
                            <i style={{ width: `${day > 0 ? Math.min(100, (used / day) * 100) : 0}%` }} />
                            <small>
                              {formatCents(Math.max(0, day - used))} left of {formatCents(day)} today
                            </small>
                          </span>
                          <ChevronRight size={14} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
            {payments.length > 0 ? (
              <section className="os-block" aria-label="Recent payments">
                <header>
                  <h2>Recent</h2>
                  <button type="button" className="os-link" onClick={() => setAt('activity')}>
                    All <ChevronRight size={12} />
                  </button>
                </header>
                <ul className="os-list os-list--boxed">{payments.slice(0, 5).map(row)}</ul>
              </section>
            ) : null}
          </div>
        )}
      </Pane>
    </>
  );
}
