import { useEffect, useState } from 'react';
import type { BotWalletView, ChainPayment, MyMoneyView } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { formatRelative } from '../lib/format.js';
import { plainUsd, usd, usdOf, useWallets } from './data.js';
import { useExtras, useNav } from './nav.js';
import { Back, More, Nothing, Screen, Sec, Unreachable } from './parts.js';
import { Av, Ic, m } from './m.js';

/** Wallet: what your agents have, what each may spend, and what was paid. */

const STATUS: Record<ChainPayment['status'], string> = { planned: 'Waiting', refused: 'Refused', sent: 'Sent', verified: 'Paid', mismatch: 'Didn’t match', failed: 'Failed', expired: 'Expired' };
const left = (p: ChainPayment): boolean => p.status === 'sent' || p.status === 'verified';

export function Wallet(): JSX.Element {
  const actions = useActions();
  const [mine, setMine] = useState<MyMoneyView | null>(null);
  useEffect(() => {
    let live = true;
    /* Your own wallet is only told to you, at your computer. Anywhere else this page is your agents'. */
    actions.transport.request('money.get', {}).then((v) => live && setMine(v), () => undefined);
    return () => {
      live = false;
    };
  }, [actions]);
  const freeze = (): void =>
    void actions.transport.request('money.freeze', { on: true }).then(
      ({ frozen }) => setMine((v) => (v ? { ...v, frozen } : v)),
      (err: unknown) => actions.store.toast('warn', err instanceof Error ? err.message : String(err)),
    );
  return <WalletView wallets={useWallets()} mine={mine} onFreeze={freeze} />;
}

const FROST = 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9';

export function WalletView({ wallets, mine = null, onFreeze }: { wallets: BotWalletView[] | null; mine?: MyMoneyView | null; onFreeze?: () => void }): JSX.Element {
  const state = useAppState();
  const nav = useNav();
  const { phone } = useExtras();
  const nameOf = (id: string): string => botById(state, id)?.name ?? 'An agent';
  const known = (wallets ?? []).map(usdOf);
  const paid = (wallets ?? []).flatMap((w) => w.payments.map((p) => ({ ...p, botId: w.botId }))).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8);
  const test = (wallets ?? []).length > 0 && (wallets ?? []).every((w) => w.network.testnet);
  return (
    <Screen id="wallet">
      <Back onClick={nav.back}>Today</Back>
      {wallets === null ? (
        <p className={m('sub')} style={{ marginTop: 10 }}>
          Reading your wallets…
        </p>
      ) : wallets.length === 0 ? (
        <Nothing title="No agent has a wallet yet">Give one a wallet on its page, with a budget it can never go over</Nothing>
      ) : (
        <>
          <div className={m('muted')} style={{ margin: '10px 4px 0', fontSize: 14 }}>
            In your agents’ wallets
          </div>
          <h1 className={m('h1 num')} style={{ fontSize: 40, lineHeight: '46px', marginTop: 0 }}>
            {known.every((v) => v === null) ? 'Can’t read it now' : usd(known.reduce<number>((n, v) => n + (v ?? 0), 0))}
          </h1>
          {test ? <p className={m('sub')}>Test money, on a test network</p> : null}
          <Unreachable line="These are the last numbers it sent" />
          {mine?.frozen ? (
            <div className={m('limit')} style={{ margin: '14px 0 4px' }}>
              <Ic d={FROST} s={16} />
              <span>All payments are frozen. No agent can pay anyone. Unfreeze them in Wallet, in a wider window</span>
            </div>
          ) : mine && onFreeze ? (
            <button type="button" className={m('btn')} style={{ margin: '14px 0 4px' }} onClick={onFreeze}>
              <Ic d={FROST} s={18} />
              Freeze All Payments
            </button>
          ) : null}
          <Sec title="What Agents Can Spend" />
          <div className={m('card')}>
            {wallets.map((w) => {
              const rules = w.wallet!.rules;
              return (
                <button key={w.botId} type="button" className={m('li')} onClick={() => nav.go({ name: 'agent', id: w.botId })}>
                  <Av id={w.botId} name={nameOf(w.botId)} s={36} />
                  <span className={m('grow two')}>
                    <span>{nameOf(w.botId)}</span>
                    <small>Auto approve: {rules.autoApproveUsd > 0 ? `up to ${usd(rules.autoApproveUsd)} each` : 'off'}</small>
                  </span>
                  <span className={m('two')} style={{ textAlign: 'right' }}>
                    <span className={m('num')} style={{ fontSize: 15 }}>
                      {usd(Math.max(0, rules.dailyUsd - w.spent.todayUsd))}
                    </span>
                    <small>left of {plainUsd(rules.dailyUsd)}</small>
                  </span>
                  <Ic i="chev" s={18} />
                </button>
              );
            })}
          </div>
          {paid.length > 0 ? (
            <>
              <Sec title="Recent" end={<More onClick={() => nav.go({ name: 'receipts' })}>Receipts</More>} />
              <div className={m('card')}>
                {paid.map((p) => (
                  <div key={p.id} className={m('li')}>
                    <Av id={p.botId} name={nameOf(p.botId)} s={32} />
                    <span className={m('grow two')}>
                      <span className={m('clip')}>{p.host ?? 'A payment'}</span>
                      <small className={m('clip')}>
                        {nameOf(p.botId)} · {formatRelative(p.createdAt)}
                      </small>
                    </span>
                    <span className={m('two')} style={{ textAlign: 'right' }}>
                      <span className={m('num')} style={{ fontSize: 15 }}>
                        {left(p) ? '−' : ''}
                        {usd(p.amountUsd)}
                      </span>
                      <small>{STATUS[p.status]}</small>
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : null}
          <p className={m('sub')} style={{ margin: '12px 4px' }}>
            {phone ? 'Add money or move it out on your computer' : 'Add money or move it out in Wallet, in a wider window'}
          </p>
        </>
      )}
    </Screen>
  );
}
