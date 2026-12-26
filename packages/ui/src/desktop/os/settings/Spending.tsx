import { useCallback, useEffect, useState } from 'react';
import type { BotWalletView, MoneySpending } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { useLock } from '../../machine.js';
import { G, p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { Sheet } from '../../sheet.js';

/** Settings › Spending: what agents spent, and the limits they can't pass. */

const LIMITS = [100, 250, 500, 1000, 2500] as const;
export const usd = (n: number, cents = 2): string => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents, maximumFractionDigits: cents });
const short = (n: number): string => usd(n, Number.isInteger(n) ? 0 : 2);
const clock = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function SpendingPage(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const lock = useLock();
  const [s, setS] = useState<MoneySpending | null>(null);
  const [wallets, setWallets] = useState<BotWalletView[]>([]);
  const [asking, setAsking] = useState<{ what: 'limit'; dayUsd: number } | { what: 'thaw' } | null>(null);
  const bots = state.bots.filter((b) => !b.archived);
  const ids = bots.map((b) => b.id).join();
  const said = (err: unknown): void => actions.store.toast('warn', err instanceof Error ? err.message : String(err));

  const load = useCallback(async (): Promise<void> => {
    const [now, all] = await Promise.all([
      actions.transport.request('money.spending', {}).catch(() => null),
      Promise.all((ids ? ids.split(',') : []).map((botId) => actions.transport.request('wallet.get', { botId }).catch(() => null))),
    ]);
    setS(now);
    setWallets(all.filter((w): w is BotWalletView => w !== null && w.wallet !== null));
  }, [actions, ids]);
  useEffect(() => void load(), [load]);

  const setLimit = async (dayUsd: number, pin?: string): Promise<void> => {
    setS(await actions.transport.request('money.limit', { dayUsd, ...(pin ? { pin } : {}) }));
    actions.store.toast('info', `Agents can send up to ${short(dayUsd)} a day`);
  };
  const freeze = async (on: boolean, pin?: string): Promise<void> => {
    await actions.transport.request('money.freeze', { on, ...(pin ? { pin } : {}) });
    actions.store.toast('info', on ? 'Frozen. No agent can pay anyone' : 'Agents can pay again, inside your rules');
    await load();
  };
  const pick = (dayUsd: number): void => {
    if (!s || dayUsd === s.limitUsd) return;
    if (dayUsd > s.limitUsd && lock?.hasPin) setAsking({ what: 'limit', dayUsd });
    else setLimit(dayUsd).catch(said);
  };

  const limit = s?.limitUsd ?? 0;
  const today = s?.todayUsd ?? 0;
  const top = Math.max(limit, ...(s?.days.map((d) => d.usd) ?? [])) * 1.15 || 1;
  const now = new Date();
  const month = now.toLocaleDateString(undefined, { month: 'long' });
  const on = (day: string): string => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const options = [...new Set([...LIMITS, limit])].sort((a, b) => a - b).map((n) => [String(n), short(n)] as const);

  return (
    <>
      <div className={p('scard sp-now')}>
        <div className={p('row')}>
          <span className={p('two grow')}>
            <small className={p('muted')}>Money sent today</small>
            <b className={p('num sp-big')}>{usd(today)}</b>
          </span>
          <Figure name="Left today">{usd(Math.max(0, limit - today))}</Figure>
          <Figure name={month}>{usd(s?.monthUsd ?? 0)}</Figure>
          <Figure name="Models, this month">{state.spend ? usd(state.spend.totalUsd) : '…'}</Figure>
        </div>
        <div className={p('bars sp-bars')} role="img" aria-label={`Money sent each day this month. ${usd(s?.monthUsd ?? 0)} so far, with a limit of ${short(limit)} a day`}>
          {(s?.days ?? []).map((d, i, all) => (
            <span key={d.day} title={`${on(d.day)}: ${usd(d.usd)}`} style={{ height: `${Math.max(1, (d.usd / top) * 100)}%`, ...(i === all.length - 1 ? { background: 'var(--t1)', opacity: 1 } : {}) }} />
          ))}
          <i style={{ bottom: `${(limit / top) * 100}%` }}>
            <small>Daily limit {short(limit)}</small>
          </i>
        </div>
        <div className={p('row muted sm')} style={{ justifyContent: 'space-between', marginTop: 8 }}>
          <span>{s?.days[0] ? on(s.days[0].day) : ''}</span>
          <span>Today</span>
        </div>
      </div>

      <div className={p('sh3')}>Limits</div>
      <div className={p('scard')}>
        <div className={p('crow')}>
          <span className={p('two grow')}>
            <span>Each day</span>
            <small className={p('muted')}>All agents together. When it’s reached, payments wait until tomorrow</small>
          </span>
          <Pick label="Daily limit" value={String(limit)} options={options} disabled={!s} onPick={(n) => pick(Number(n))} />
        </div>
        {wallets.map((w) => {
          const b = bots.find((x) => x.id === w.botId);
          const rules = w.wallet?.rules;
          if (!b || !rules) return null;
          return (
            <button key={b.id} type="button" className={p('crow wl-sr')} onClick={() => actions.setView({ kind: 'agent', botId: b.id })}>
              <span className={p('row g12 grow')}>
                <BotSigil id={b.id} name={b.name} avatar={b.avatar} size={28} />
                <span className={p('two')}>
                  <span>{b.name}</span>
                  <small className={p('muted')}>
                    {short(rules.dailyUsd)} a day · auto approve {rules.autoApproveUsd > 0 ? `up to ${short(rules.autoApproveUsd)}` : 'off'}
                  </small>
                </span>
              </span>
              <small className={p('muted')}>Set on its page</small>
              <G i="chev_r" s={14} />
            </button>
          );
        })}
        <div className={p('crow')}>
          <span className={p('two grow')}>
            <span>{s?.frozen ? 'All payments are frozen' : 'Freeze all payments'}</span>
            <small className={p('muted')}>{s?.frozen ? 'No agent can pay anyone' : 'Stops every agent from paying, right away'}</small>
          </span>
          <Btn disabled={!s} onClick={() => (s?.frozen ? (lock?.hasPin ? setAsking({ what: 'thaw' }) : void freeze(false).catch(said)) : void freeze(true).catch(said))}>
            {s?.frozen ? 'Unfreeze' : 'Freeze'}
          </Btn>
        </div>
      </div>

      <div className={p('sh3')}>Always On</div>
      <div className={p('scard')}>
        <Always name="Someone new asks you first">With your PIN or Face ID</Always>
        <Always name="People you approved">Ask too, unless you set auto approve</Always>
      </div>

      <div className={p('sh3')}>Paid Today</div>
      <div className={p('scard')}>
        {s?.today.map((x) => (
          <div key={x.id} className={p('crow')}>
            <span className={p('row g12 grow')}>
              <BotSigil id={x.botId} name={x.botName} size={28} />
              <span className={p('two')}>
                <span>
                  Paid {x.to}, {usd(x.usd)}
                </span>
                <small className={p('muted')}>
                  {x.botName} · {clock(x.at)}
                </small>
              </span>
            </span>
            {x.approved ? (
              <span className={p('sm')} style={{ color: 'var(--goldtext)' }}>
                You approved
              </span>
            ) : (
              <span className={p('muted sm')}>Auto approved</span>
            )}
          </div>
        ))}
        {!s?.today.length ? <div className={p('crow muted')}>No payments today</div> : null}
      </div>
      {asking ? <WithPin title={asking.what === 'limit' ? 'Raise the Limit' : 'Unfreeze Payments'} note={asking.what === 'limit' ? `Agents will be able to spend up to ${short(asking.dayUsd)} a day, all together` : 'Agents can pay again, inside your rules'} onClose={() => setAsking(null)} go={(pin) => (asking.what === 'limit' ? setLimit(asking.dayUsd, pin) : freeze(false, pin))} /> : null}
    </>
  );
}

const Figure = ({ name, children }: { name: string; children: string }): JSX.Element => (
  <span className={p('two sp-r')}>
    <small className={p('muted')}>{name}</small>
    <b className={p('num')}>{children}</b>
  </span>
);
const Always = ({ name, children }: { name: string; children: string }): JSX.Element => (
  <div className={p('crow')}>
    <span className={p('grow')}>{name}</span>
    <span className={p('muted sm')}>{children}</span>
  </div>
);

/** Looser needs the PIN; tighter never does. */
function WithPin({ title, note, go, onClose }: { title: string; note: string; go: (pin: string) => Promise<void>; onClose: () => void }): JSX.Element {
  const [pin, setPin] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const yes = async (): Promise<void> => {
    setBusy(true);
    try {
      await go(pin);
      onClose();
    } catch (err) {
      setPin('');
      setProblem(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  return (
    <Sheet
      title={title}
      onClose={onClose}
      foot={
        <>
          <span className={p('grow')} />
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="white" disabled={busy || pin.length !== 6} onClick={() => void yes()}>
            {title.split(' ')[0]}
          </Btn>
        </>
      }
    >
      <p className={p('muted')}>{note}</p>
      <label className={p('fld')}>
        Your PIN
        <input type="password" inputMode="numeric" maxLength={6} autoFocus autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => e.key === 'Enter' && pin.length === 6 && !busy && void yes()} />
      </label>
      {problem ? (
        <small className={p('errt')} role="alert">
          {problem}
        </small>
      ) : null}
    </Sheet>
  );
}
