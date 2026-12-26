import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BotWalletView, ChainPayment, MoneyMove, MyMoneyView, SavedBankAccount, SavedCard } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { BotWallet } from '../../components/BotWallet.js';
import { formatCents, formatRelative } from '../../lib/format.js';
import { saveBytesAs } from '../../lib/attachmentUrl.js';
import { AppIcon, G, p } from '../p.js';
import { Body, Btn, Cap, Head, Link, Nav, Nothing, Older, Side, Two } from '../parts.js';
import { AddMoney, MoveMoney, moneyText, placeName, Unfreeze, type Wallets } from './wallet/Money.js';

/**
 * Wallet: your own wallet, and the money agents can use. Each agent's own wallet and its limits,
 * the cards and accounts they may ask to use, and every payment so far.
 */

const FROST = 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9';
const WALLET = 'M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3M4 7.5V17a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1H6.5M16 13.5h.01';

type At = 'home' | 'cards' | 'activity' | { botId: string };
type Paid = ChainPayment & { botId: string };

/** Money in a balance string from the chain; nothing when it could not be read. */
export const usdOf = (v: BotWalletView): number | null => {
  const n = v.balances.usdc === null ? Number.NaN : Number(v.balances.usdc.replace(/,/g, ''));
  return v.balances.error || !Number.isFinite(n) ? null : n;
};

const STATUS: Record<ChainPayment['status'], string> = { planned: 'Waiting', refused: 'Refused', sent: 'Sent', verified: 'Paid', mismatch: 'Didn’t match', failed: 'Failed', expired: 'Expired' };
/** What left a wallet, or is on its way. */
const left = (p: Pick<ChainPayment, 'status'>): boolean => p.status === 'sent' || p.status === 'verified';

export function WalletApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [at, setAt] = useState<At>('home');
  const [wallets, setWallets] = useState<BotWalletView[] | null>(null);
  const [cards, setCards] = useState<SavedCard[]>([]);
  const [banks, setBanks] = useState<SavedBankAccount[]>([]);
  const [only, setOnly] = useState<string | null>(null);
  const [mine, setMine] = useState<MyMoneyView | null>(null);
  const [sheet, setSheet] = useState<'add' | 'move' | 'thaw' | null>(null);
  const [busy, setBusy] = useState(false);
  const bots = useMemo(() => state.bots.filter((b) => !b.archived), [state.bots]);
  const ids = bots.map((b) => b.id).join();

  const load = useCallback(async (): Promise<void> => {
    const [all, c, b, m] = await Promise.all([
      Promise.all((ids ? ids.split(',') : []).map((botId) => actions.transport.request('wallet.get', { botId }).catch(() => null))),
      actions.transport.request('card.list', {}).catch(() => []),
      actions.transport.request('bank.list', {}).catch(() => []),
      actions.transport.request('money.get', {}).catch(() => null),
    ]);
    setMine(m);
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
  const payments: Paid[] = withMoney.flatMap((w) => w.payments.map((x) => ({ ...x, botId: w.botId }))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const now = new Date();
  const month = payments.filter((x) => left(x) && new Date(x.createdAt).getMonth() === now.getMonth() && new Date(x.createdAt).getFullYear() === now.getFullYear());
  const spent = month.reduce((n, x) => n + x.amountUsd, 0);
  const byBot = withMoney.map((w) => ({ botId: w.botId, usd: month.filter((x) => x.botId === w.botId).reduce((n, x) => n + x.amountUsd, 0) })).sort((a, b) => b.usd - a.usd);

  const said = (err: unknown): void => actions.store.toast('warn', err instanceof Error ? err.message : String(err));
  const make = async (): Promise<void> => {
    setBusy(true);
    try {
      setMine(await actions.transport.request('money.create', {}));
      setSheet('add');
    } catch (err) {
      said(err);
    } finally {
      setBusy(false);
    }
  };
  const freeze = async (): Promise<void> => {
    try {
      await actions.transport.request('money.freeze', { on: true });
      actions.store.toast('info', 'Frozen. No agent can pay anyone');
      await load();
    } catch (err) {
      said(err);
    }
  };
  const ways: Wallets = {
    mine: mine?.address ?? null,
    agents: withMoney.map((w) => ({ botId: w.botId, name: nameOf(w.botId), address: w.wallet!.address })),
  };
  const own = mine?.address ? mine : null;
  const inMine = own && own.balances.usd !== null ? Number(own.balances.usd) : null;

  const moved = (m: MoneyMove): JSX.Element => (
    <div key={m.id} className={p('wl-a')}>
      <div className={p('gl-r')} title={m.note ?? undefined}>
        <span className={p('wl-ic')}>
          <G i={m.to.who === 'me' ? 'dl' : 'up'} s={20} />
        </span>
        <Two grow note={m.note ?? `From ${placeName(m.from, nameOf)}`}>
          {m.to.who === 'me' ? 'Moved to your wallet' : `Moved to ${placeName(m.to, nameOf)}`}
        </Two>
        <span className={p('two wl-r')}>
          <b className={p('num')}>{moneyText(m)}</b>
          <small style={{ color: 'var(--t3)' }}>
            {m.status === 'done' ? 'You' : m.status === 'sent' ? 'On its way' : 'Didn’t go through'} · {formatRelative(m.createdAt)}
          </small>
        </span>
      </div>
    </div>
  );

  const row = (x: Paid): JSX.Element => (
    <div key={x.id} className={p('wl-a')}>
      <button type="button" className={p('gl-r')} onClick={() => setAt({ botId: x.botId })}>
        <BotSigil id={x.botId} name={nameOf(x.botId)} size={28} />
        <Two grow note={nameOf(x.botId)}>
          {x.host ?? 'A payment'}
        </Two>
        <span className={p('two wl-r')}>
          <b className={p('num')}>
            {left(x) ? '−' : ''}
            {formatCents(x.amountUsd)}
          </b>
          <small style={{ color: 'var(--t3)' }}>
            {STATUS[x.status]} · {formatRelative(x.createdAt)}
          </small>
        </span>
      </button>
    </div>
  );

  /* What agents paid and what you moved, together. */
  const recent = [...payments.map((x) => ({ at: x.createdAt, botId: x.botId as string | null, show: row(x) })), ...(mine?.moves ?? []).map((m) => ({ at: m.createdAt, botId: null, show: moved(m) }))].sort((a, b) => b.at.localeCompare(a.at));

  const save = (): void => {
    const cell = (v: string): string => (/^[=+\-@\t\r]/.test(v) ? `"'${v.replace(/"/g, '""')}"` : `"${v.replace(/"/g, '""')}"`);
    const lines = [['When', 'Agent', 'To', 'Amount in dollars', 'Status'], ...payments.map((x) => [new Date(x.createdAt).toISOString(), nameOf(x.botId), x.host ?? '', String(x.amountUsd), STATUS[x.status]])];
    void saveBytesAs('payments.csv', new TextEncoder().encode(lines.map((l) => l.map(cell).join(',')).join('\r\n')), 'text/csv');
  };

  const side = (
    <Side label="Wallet">
      <Nav d={WALLET} on={at === 'home'} onClick={() => setAt('home')}>
        Home
      </Nav>
      <Nav i="card" on={at === 'cards'} onClick={() => setAt('cards')}>
        Cards and Accounts
      </Nav>
      <Nav i="list" on={at === 'activity'} onClick={() => setAt('activity')}>
        Activity
      </Nav>
      {bots.length > 0 ? (
        <>
          <Cap>Agents’ Wallets</Cap>
          {bots.map((b) => (
            <Nav key={b.id} className="agent" on={one?.id === b.id} icon={<BotSigil id={b.id} name={b.name} size={24} />} onClick={() => setAt({ botId: b.id })}>
              {b.name}
            </Nav>
          ))}
        </>
      ) : null}
      {mine && withMoney.length > 0 ? (
        <>
          <span className={p('grow')} />
          <Nav d={FROST} onClick={() => (mine.frozen ? setSheet('thaw') : void freeze())}>
            {mine.frozen ? 'Unfreeze' : 'Freeze All Payments'}
          </Nav>
        </>
      ) : null}
    </Side>
  );
  const pane = (title: string, inside: JSX.Element): JSX.Element => (
    <>
      {side}
      <div className={p('lobmain agx')} style={{ position: 'relative' }}>
        <Head title={title}>
          <span className={p('grow')} />
        </Head>
        <Body front={front} className="scroll ag-pg">
          <div className={p('ag-in wl-in1')}>
            {mine?.frozen ? (
              <div className={p('gl')}>
                <div className={p('gl-r')}>
                  <G d={FROST} s={18} />
                  <Two grow note="No agent can pay anyone. Money can still come in">
                    All payments are frozen
                  </Two>
                  <Btn onClick={() => setSheet('thaw')}>Unfreeze</Btn>
                </div>
              </div>
            ) : null}
            {inside}
          </div>
        </Body>
        {sheet === 'add' && own ? <AddMoney view={own} onClose={() => (setSheet(null), void load())} /> : null}
        {sheet === 'move' && mine ? <MoveMoney view={mine} wallets={ways} onClose={() => (setSheet(null), void load())} /> : null}
        {sheet === 'thaw' ? <Unfreeze onClose={() => (setSheet(null), void load())} /> : null}
      </div>
    </>
  );

  if (one) {
    return pane(
      `${one.name}’s Wallet`,
      <Older className="os-page">
        <BotWallet key={one.id} botId={one.id} />
      </Older>,
    );
  }
  if (wallets === null) return pane('Wallet', <p className={p('muted')}>Reading your wallets…</p>);

  if (at === 'cards') {
    return pane(
      'Cards and Accounts',
      <>
        <section>
          <div className={p('gl')}>
            {cards.length + banks.length === 0 ? <div className={p('gl-r muted')}>Nothing saved yet. Add a card or a bank account and agents can ask to use it</div> : null}
            {cards.map((c) => (
              <div key={c.id} className={p('gl-r')}>
                <G i="card" s={18} />
                <Two grow note={`Ends in ${c.last4} · expires ${String(c.expMonth).padStart(2, '0')}/${String(c.expYear).slice(-2)}`}>
                  {c.nickname}
                </Two>
                <small className={p('muted')}>{c.lastUsedAt ? `Used ${formatRelative(c.lastUsedAt)}` : 'Not used yet'}</small>
              </div>
            ))}
            {banks.map((b) => (
              <div key={b.id} className={p('gl-r')}>
                <G i="coin" s={18} />
                <Two grow note={`Ends in ${b.last4}`}>
                  {b.nickname}
                </Two>
                <small className={p('muted')}>{b.lastUsedAt ? `Used ${formatRelative(b.lastUsedAt)}` : 'Not used yet'}</small>
              </div>
            ))}
          </div>
          <small className={p('muted gl-n')}>Agents never see a number. Every payment with one of these asks you first</small>
        </section>
        <div>
          <Btn onClick={() => actions.store.openSettings('vault')}>Add or Change</Btn>
        </div>
      </>,
    );
  }

  if (at === 'activity') {
    const shown = recent.filter((x) => only === null || (only === 'me' ? x.botId === null : x.botId === only));
    return pane(
      'Activity',
      recent.length === 0 ? (
        <Nothing i="list" title="No Payments Yet">
          Every payment an agent makes shows here, the ones its limits refused, and money you move
        </Nothing>
      ) : (
        <>
          <section>
            <h3 className={p('gl-h')}>
              {now.toLocaleDateString(undefined, { month: 'long' })}
              <span className={p('num')}>{formatCents(spent)}</span>
            </h3>
            <div className={p('gl')}>
              {byBot.map((b) => (
                <div key={b.botId} className={p('gl-r')}>
                  <BotSigil id={b.botId} name={nameOf(b.botId)} size={28} />
                  <span className={p('grow')}>{nameOf(b.botId)}</span>
                  <span className={p('pbar sm wl-mb')}>
                    <i style={{ width: `${spent > 0 ? (b.usd / spent) * 100 : 0}%` }} />
                  </span>
                  <b className={p('num wl-mv')}>{formatCents(b.usd)}</b>
                </div>
              ))}
            </div>
          </section>
          <section>
            <h3 className={p('gl-h')}>
              Payments
              <Link onClick={save}>Save as a Spreadsheet</Link>
            </h3>
            <div className={p('st-chips wl-chips')}>
              <button type="button" className={p('st-chip', only === null && 'on')} aria-pressed={only === null} onClick={() => setOnly(null)}>
                All
              </button>
              {(mine?.moves.length ?? 0) > 0 ? (
                <button type="button" className={p('st-chip', only === 'me' && 'on')} aria-pressed={only === 'me'} onClick={() => setOnly('me')}>
                  You
                </button>
              ) : null}
              {withMoney.map((w) => (
                <button key={w.botId} type="button" className={p('st-chip', only === w.botId && 'on')} aria-pressed={only === w.botId} onClick={() => setOnly(w.botId)}>
                  {nameOf(w.botId)}
                </button>
              ))}
            </div>
            <div className={p('gl')}>{shown.length === 0 ? <div className={p('gl-r muted')}>None yet</div> : shown.map((x) => x.show)}</div>
          </section>
        </>
      ),
    );
  }

  if (mine && !own && withMoney.length === 0) {
    return pane(
      'Wallet',
      <div className={p('wl-first')}>
        <AppIcon src="/desktop/wallet.webp" size={72} />
        <h2>Money Your Agents Can Use</h2>
        <p className={p('muted')}>You set a budget for each agent. Someone new always asks you first</p>
        <div className={p('gl')}>
          <div className={p('gl-r')}>
            <span className={p('wl-n')}>1</span>
            <Two grow note="Its key is made here and kept in this computer’s own safe">
              Make Your Wallet
            </Two>
            <Btn kind="white" disabled={busy} onClick={() => void make()}>
              {busy ? 'Making It' : 'Make It'}
            </Btn>
          </div>
          <div className={p('gl-r wl-off')}>
            <span className={p('wl-n')}>2</span>
            <Two grow note={mine.network.testnet ? 'Test money for now, so you can try everything safely' : 'Start small. You can add more any time'}>
              Add Money
            </Two>
          </div>
          <div className={p('gl-r wl-off')}>
            <span className={p('wl-n')}>3</span>
            <Two grow note="Each agent has its own wallet and its own limits">
              Give an Agent Some
            </Two>
          </div>
        </div>
      </div>,
    );
  }

  return pane(
    'Wallet',
    <>
      <div className={p('wl-top')}>
        <div className={p('two grow')}>
          <span className={p('muted')}>{own ? 'In your wallet' : 'In your agents’ wallets'}</span>
          <b className={p('wl-big num')}>{own ? (inMine === null ? '—' : formatCents(inMine)) : formatCents(total)}</b>
          <small className={p('muted')}>
            {own ? (own.balances.error ?? `${own.network.testnet ? 'Test money, on a test network. ' : ''}Only you can move it. Lobstack can’t`) : `${unread ? 'One or more balances can’t be read right now. ' : ''}${test ? 'Test money, on a test network. ' : ''}Lobstack can’t move it`}
          </small>
        </div>
        <div className={p('row g8')}>
          {ways.mine || ways.agents.length > 0 ? <Btn onClick={() => setSheet('move')}>Move Money</Btn> : null}
          {own ? (
            <Btn kind="white" onClick={() => setSheet('add')}>
              Add Money
            </Btn>
          ) : mine ? (
            <Btn kind="white" disabled={busy} onClick={() => void make()}>
              Make Your Wallet
            </Btn>
          ) : null}
        </div>
      </div>
      {withMoney.length === 0 && bots[0] ? (
        <section>
          <h3 className={p('gl-h')}>What Agents Can Spend</h3>
          <div className={p('gl')}>
            <button type="button" className={p('gl-r')} onClick={() => setAt({ botId: bots[0]!.id })}>
              <BotSigil id={bots[0].id} name={bots[0].name} size={32} />
              <Two grow note="It pays from its own wallet, inside limits you set. Someone new always asks you first">
                Give {bots[0].name} a wallet
              </Two>
              <G i="chev_r" s={14} />
            </button>
          </div>
        </section>
      ) : null}
      {withMoney.length > 0 ? (
        <section>
          <h3 className={p('gl-h')}>What Agents Can Spend</h3>
          <div className={p('gl')}>
            {withMoney.map((w) => {
              const day = w.wallet!.rules.dailyUsd;
              const used = w.spent.todayUsd;
              const auto = w.wallet!.rules.autoApproveUsd;
              return (
                <button key={w.botId} type="button" className={p('gl-r')} onClick={() => setAt({ botId: w.botId })}>
                  <BotSigil id={w.botId} name={nameOf(w.botId)} size={32} />
                  <Two grow note={auto > 0 ? `Auto approve: up to ${formatCents(auto)} each` : 'Auto approve: off'}>
                    {nameOf(w.botId)}
                  </Two>
                  <span className={p('wl-bud')}>
                    <span className={p('pbar sm')}>
                      <i style={{ width: `${day > 0 ? Math.min(100, (used / day) * 100) : 0}%` }} />
                    </span>
                    <small className={p('muted num')}>
                      {formatCents(Math.max(0, day - used))} left of {formatCents(day)} today
                    </small>
                  </span>
                  <G i="chev_r" s={14} />
                </button>
              );
            })}
          </div>
          <small className={p('muted gl-n')}>Each agent pays from its own wallet, up to its budget. It can never take more</small>
        </section>
      ) : null}
      {recent.length > 0 ? (
        <section>
          <h3 className={p('gl-h')}>
            Recent
            <Link onClick={() => setAt('activity')}>All</Link>
          </h3>
          <div className={p('gl')}>{recent.slice(0, 5).map((x) => x.show)}</div>
        </section>
      ) : null}
    </>,
  );
}
