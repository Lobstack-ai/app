import { useCallback, useEffect, useMemo, useState } from 'react';
import { explorerTx, type ApprovedPayee, type BotWalletView, type MoneyMove, type MyMoneyView, type SavedBankAccount, type SavedCard } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { formatCents, formatRelative } from '../../lib/format.js';
import { openUrl } from '../../lib/openUrl.js';
import { saveBytesAs } from '../../lib/attachmentUrl.js';
import { useLock } from '../machine.js';
import { AppIcon, G, p } from '../p.js';
import { Body, Btn, Cap, Head, Link, Nav, Nothing, Side, Two } from '../parts.js';
import { AgentWallet } from './wallet/AgentWallet.js';
import { left, PAID, PaidRow, type Paid } from './wallet/Paid.js';
import { Saved } from './wallet/Saved.js';
import { useWalletAt, walletAt } from './wallet/walletAt.js';
import { AddMoney, MoveMoney, moneyText, placeName, Unfreeze, type Wallets } from './wallet/Money.js';

/**
 * Wallet: your own wallet, and the money agents can use. Each agent's own wallet and its limits,
 * the cards and accounts they may ask to use, and every payment so far.
 */

const FROST = 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9';
const WALLET = 'M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3M4 7.5V17a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1H6.5M16 13.5h.01';

const PEOPLE = 'M9 7a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM3 20a6 6 0 0 1 12 0M16 8l2 2 4-4';

/** Money in a balance string from the chain; nothing when it could not be read. */
export const usdOf = (v: BotWalletView): number | null => {
  const n = v.balances.usdc === null ? Number.NaN : Number(v.balances.usdc.replace(/,/g, ''));
  return v.balances.error || !Number.isFinite(n) ? null : n;
};

export function WalletApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const lock = useLock();
  const { page: at } = useWalletAt();
  const setAt = walletAt.set;
  const [payees, setPayees] = useState<ApprovedPayee[]>([]);
  const [openMove, setOpenMove] = useState<string | null>(null);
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
    const [all, c, b, m, ok] = await Promise.all([
      Promise.all((ids ? ids.split(',') : []).map((botId) => actions.transport.request('wallet.get', { botId }).catch(() => null))),
      actions.transport.request('card.list', {}).catch(() => []),
      actions.transport.request('bank.list', {}).catch(() => []),
      actions.transport.request('money.get', {}).catch(() => null),
      actions.transport.request('money.approved', {}).catch(() => null),
    ]);
    setPayees(ok?.payees ?? []);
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

  const net = mine?.network ?? withMoney[0]?.network;
  const moved = (m: MoneyMove): JSX.Element => {
    const open = openMove === m.id;
    return (
      <div key={m.id} className={p('wl-a', open && 'open')}>
        <button type="button" className={p('gl-r')} aria-expanded={open} onClick={() => setOpenMove(open ? null : m.id)}>
          <span className={p('wl-ic')}>
            <G i={m.to.who === 'me' ? 'dl' : 'up'} s={20} />
          </span>
          <Two grow note={`From ${placeName(m.from, nameOf)}`}>
            {m.to.who === 'me' ? 'Moved to your wallet' : `Moved to ${placeName(m.to, nameOf)}`}
          </Two>
          <span className={p('two wl-r')}>
            <b className={p('num', m.to.who === 'me' && 'wl-plus')}>
              {m.to.who === 'me' ? '+' : m.to.who === 'address' ? '−' : ''}
              {moneyText(m)}
            </b>
            <small style={{ color: 'var(--t3)' }}>
              {m.status === 'done' ? 'You' : m.status === 'sent' ? 'On its way' : 'Didn’t go through'} · {formatRelative(m.createdAt)}
            </small>
          </span>
        </button>
        {open ? (
          <div className={p('wl-d')}>
            <span>{m.note ?? (m.status === 'done' ? `${m.to.who === 'me' ? 'Arrived in your wallet' : 'It arrived'}${net ? `, on ${net.name}` : ''}` : 'It has left. The network hasn’t confirmed it yet')}</span>
            {m.txHash && net ? <Btn onClick={() => void openUrl(explorerTx(net, m.txHash!))}>See It on the Chain</Btn> : null}
          </div>
        ) : null}
      </div>
    );
  };
  const row = (x: Paid): JSX.Element => <PaidRow key={x.id} x={x} who={nameOf(x.botId)} net={withMoney.find((w) => w.botId === x.botId)!.network} />;

  /* What agents paid and what you moved, together. */
  const recent = [...payments.map((x) => ({ at: x.createdAt, botId: x.botId as string | null, show: row(x) })), ...(mine?.moves ?? []).map((m) => ({ at: m.createdAt, botId: null, show: moved(m) }))].sort((a, b) => b.at.localeCompare(a.at));

  const save = (): void => {
    const cell = (v: string): string => (/^[=+\-@\t\r]/.test(v) ? `"'${v.replace(/"/g, '""')}"` : `"${v.replace(/"/g, '""')}"`);
    const lines = [['When', 'Agent', 'To', 'Amount in dollars', 'Status'], ...payments.map((x) => [new Date(x.createdAt).toISOString(), nameOf(x.botId), x.host ?? '', String(x.amountUsd), PAID[x.status]])];
    void saveBytesAs('payments.csv', new TextEncoder().encode(lines.map((l) => l.map(cell).join(',')).join('\r\n')), 'text/csv');
  };

  const side = (
    <Side label="Wallet">
      <Nav d={WALLET} on={at === 'home'} onClick={() => setAt('home')}>
        Home
      </Nav>
      <Nav d={PEOPLE} on={at === 'approved'} onClick={() => setAt('approved')}>
        Approved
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
      <AgentWallet key={one.id} bot={one} onMove={own ? () => setSheet('move') : null} />,
    );
  }
  if (wallets === null) return pane('Wallet', <p className={p('muted')}>Reading your wallets…</p>);

  if (at === 'cards') return pane('Cards and Accounts', <Saved cards={cards} banks={banks} onChange={load} />);

  if (at === 'approved') {
    return pane(
      'Approved',
      <>
        <p className={p('muted wl-p')}>
          People and services you’ve said yes to. Agents still ask before each payment, unless you set auto approve on the agent’s page. Anyone not on this list always asks, and so does a service that raises its price
        </p>
        <div className={p('gl')}>
          {payees.map((x) => (
            <div key={x.id} className={p('gl-r')}>
              <span className={p('wl-ini')}>{x.name.charAt(0).toUpperCase() || '?'}</span>
              <Two grow note={`${x.name === x.id ? '' : `${x.id} · `}Up to ${formatCents(x.mostUsd)} each`}>
                {x.name || x.id}
              </Two>
              <span className={p('two wl-r wl-hide')}>
                <small className={p('muted')}>Last paid</small>
                <small>{x.lastPaidAt ? formatRelative(x.lastPaidAt) : 'Not yet'}</small>
              </span>
              <Btn
                kind="ghost"
                onClick={() =>
                  void actions.ask('money.unapprove', { id: x.id }).then((done) => {
                    if (!done) return;
                    setPayees(done.payees);
                    // Back with one press, unless saying yes takes a PIN here.
                    actions.store.toast('info', `Agents will ask before paying ${x.name || x.id} again`, lock?.hasPin ? undefined : { label: 'Undo', run: () => void actions.ask('money.approve', { payee: x.id, name: x.name, mostUsd: x.mostUsd }).then((r) => r && setPayees(r.payees)) });
                  })
                }
              >
                Remove
              </Btn>
            </div>
          ))}
          {payees.length === 0 ? <div className={p('gl-r muted')}>Nobody yet. The first time an agent wants to pay someone, it asks you</div> : null}
          <button type="button" className={p('gl-r')} onClick={() => actions.store.set({ view: { kind: 'apps' }, apps: { filter: 'all', shelf: 'services' } })}>
            <G i="plus" s={18} />
            <span className={p('grow')}>Find services agents can pay for</span>
            <small className={p('muted')}>Opens the Store</small>
            <G i="chev_r" s={14} />
          </button>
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
