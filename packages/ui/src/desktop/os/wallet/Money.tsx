import { useMemo, useState } from 'react';
import { networkOf, networkWord, qrEncode, qrPath, type Id, type MoneyFrom, type MoneyKind, type MoneyMove, type MoneyTo, type MyMoneyView } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { copyText } from '../../../lib/clipboard.js';
import { openUrl } from '../../../lib/openUrl.js';
import { formatCents } from '../../../lib/format.js';
import { useLock } from '../../machine.js';
import { G, p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { Sheet } from '../../sheet.js';

/** The Wallet's sheets: money in, money moved, and starting payments again. */

export interface Wallets {
  mine: string | null;
  agents: ReadonlyArray<{ botId: Id; name: string; address: string }>;
}

const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;
export const placeName = (at: MoneyFrom | MoneyTo, nameOf: (id: string) => string): string => (at.who === 'me' ? 'your wallet' : at.who === 'agent' ? nameOf(at.botId) : short(at.address));
export const moneyText = (m: Pick<MoneyMove, 'kind' | 'amount' | 'network'>): string => (m.kind === 'usd' ? formatCents(Number(m.amount)) : `${m.amount} ${networkOf(m.network).native.symbol}`);
const said = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function AddMoney({ view, onClose }: { view: MyMoneyView; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const address = view.address!;
  const code = useMemo(() => qrEncode(address), [address]);
  const [on, setOn] = useState(view.network.id);
  const net = view.on.find((b) => b.network.id === on)?.network ?? view.network;
  const [buy, setBuy] = useState(false);
  return (
    <Sheet
      title="Add Money"
      onClose={onClose}
      foot={
        <>
          <span className={p('grow')} />
          <Btn kind="white" onClick={onClose}>
            Done
          </Btn>
        </>
      }
    >
      <div className={p('seg')} role="group" aria-label="How">
        {([true, false] as const).map((b) => (
          <button key={String(b)} type="button" className={p(buy === b && 'on')} aria-pressed={buy === b} onClick={() => setBuy(b)}>
            {b ? 'Card or Bank' : 'From Another Wallet'}
          </button>
        ))}
      </div>
      {buy ? (
        <p className={p('muted')}>{net.testnet ? `Buying with a card or a bank isn’t here yet. This wallet holds test money for now, so there is nothing to buy. Get test money for free under From Another Wallet` : 'Buying with a card or a bank isn’t here yet. Send digital dollars from a wallet or an exchange you already use'}</p>
      ) : (
        <>
      {view.on.length > 1 ? (
        <div className={p('fld')}>
          Where
          <Pick
            label="Where"
            value={net.id}
            options={view.on.map((b) => [b.network.id, networkWord(b.network)] as const)}
            onPick={setOn}
          />
          <small className={p('muted')}>{net.id === view.network.id ? 'Your wallet’s own network' : `What most services in the Store take`}. The address is the same</small>
        </div>
      ) : null}
      <p className={p('muted')}>
        {net.testnet
          ? `It holds test money only for now. Get some from ${(net.faucets ?? []).length > 1 ? 'these pages' : 'this page'}: paste this address there, and pick ${net.name}`
          : `Send USDC on ${net.name} to this address. Anything else sent here is lost`}
      </p>
      <div className="os-qr">
        <svg viewBox={`0 0 ${code.size + 8} ${code.size + 8}`} role="img" aria-label="Your wallet’s address as a QR code">
          <rect width="100%" height="100%" fill="#fff" />
          <path d={qrPath(code)} fill="#000" />
        </svg>
      </div>
      <button
        type="button"
        className={p('wl-addr mono')}
        title="Copy"
        onClick={() =>
          void copyText(address).then((ok) => actions.store.toast(ok ? 'info' : 'warn', ok ? 'Address copied' : 'It couldn’t be copied. Select it and copy it yourself'))
        }
      >
        {address}
      </button>
      {net.testnet ? (
        <>
          <div className={p('row g8')} style={{ flexWrap: 'wrap' }}>
            {(net.faucets ?? []).map((f) => (
              <Btn key={f.url} onClick={() => void openUrl(f.url)}>
                {f.label}
              </Btn>
            ))}
          </div>
          <small className={p('wl-warn')}>Never send real money here. It would be lost</small>
        </>
      ) : null}
      <small className={p('muted')}>The key to this wallet is only on this computer. If the computer is lost and you have no backup of LobstackOS, so is what’s in it</small>
        </>
      )}
    </Sheet>
  );
}

type Place = 'me' | 'address' | `agent:${string}`;
const toPlace = (v: Place): MoneyFrom | null => (v === 'me' ? { who: 'me' } : v.startsWith('agent:') ? { who: 'agent', botId: v.slice(6) } : null);

export function MoveMoney({ view, wallets, to: into, onClose }: { view: MyMoneyView; wallets: Wallets; /** The agent it is for. Nobody: it leaves for an address. */ to: string | null; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const lock = useLock();
  const places: Array<readonly [Place, string]> = [...(wallets.mine ? [['me', 'Your Wallet'] as const] : []), ...wallets.agents.map((a) => [`agent:${a.botId}` as const, `${a.name}’s Wallet`] as const)];
  const [from, setFrom] = useState<Place>(places[0]![0]);
  const [to, setTo] = useState<Place>(into && places.some(([x]) => x === `agent:${into}`) ? `agent:${into}` : 'address');
  const [address, setAddress] = useState('');
  const [kind, setKind] = useState<MoneyKind>('usd');
  const [amount, setAmount] = useState('');
  const [plan, setPlan] = useState<MoneyMove | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [on, setOn] = useState(view.on.length > 1 ? [...view.on].sort((a, b) => Number(b.usdc ?? 0) - Number(a.usdc ?? 0))[0]!.network.id : view.network.id);
  const net = networkOf(on);
  const coin = net.native.symbol;
  const nameOf = (id: string): string => wallets.agents.find((a) => a.botId === id)?.name ?? 'An agent';
  const others = places.filter(([v]) => v !== from);

  const look = async (): Promise<void> => {
    setBusy(true);
    setProblem(null);
    try {
      const target: MoneyTo = to === 'address' ? { who: 'address', address: address.trim() } : toPlace(to)!;
      setPlan(await actions.transport.request('money.plan', { from: toPlace(from)!, to: target, kind, amount: amount.trim().replace(/^\$/, '').replace(/,/g, ''), network: on }));
    } catch (err) {
      setProblem(said(err));
    } finally {
      setBusy(false);
    }
  };
  const asksPin = plan?.to.who === 'address' && lock?.hasPin === true;
  const send = async (): Promise<void> => {
    if (!plan || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const done = await actions.transport.request('money.send', { id: plan.id, ...(asksPin ? { pin } : {}) });
      const what = `${moneyText(done)} to ${placeName(done.to, nameOf)}`;
      if (done.status === 'failed') {
        setProblem(done.note ?? 'It didn’t go through. No money moved');
        setPlan(null);
        return;
      }
      actions.store.toast('info', done.status === 'done' ? `Moved ${what}` : `${what} is on its way`);
      onClose();
    } catch (err) {
      setPin('');
      setProblem(said(err));
    } finally {
      setBusy(false);
    }
  };

  if (plan) {
    const lines: ReadonlyArray<readonly [string, string]> = [
      ['From', placeName(plan.from, nameOf) === 'your wallet' ? 'Your wallet' : `${placeName(plan.from, nameOf)}’s wallet`],
      ['To', plan.to.who === 'address' ? plan.toAddress : plan.to.who === 'me' ? 'Your wallet' : `${nameOf(plan.to.botId)}’s wallet`],
      ['On', networkWord(net)],
      ['Network fee', `Up to ${plan.fee} ${coin}`],
    ];
    return (
      <Sheet
        title={`Send ${moneyText(plan)}?`}
        onClose={onClose}
        foot={
          <>
            <Btn kind="ghost" disabled={busy} onClick={() => setPlan(null)}>
              Back
            </Btn>
            <span className={p('grow')} />
            <Btn kind="white" disabled={busy || (asksPin && pin.length !== 6)} onClick={() => void send()}>
              {busy ? 'Sending' : `Send ${moneyText(plan)}`}
            </Btn>
          </>
        }
      >
        <div className="os-facts">
          {lines.map(([k, v]) => (
            <div key={k}>
              <span className={p('muted')}>{k}</span>
              <span className={plan.to.who === 'address' && k === 'To' ? p('mono') : undefined}>{v}</span>
            </div>
          ))}
        </div>
        {plan.to.who === 'address' ? <p className={p('muted')}>Check the whole address. Money sent to the wrong one can’t come back</p> : null}
        {asksPin ? (
          <label className={p('fld')}>
            Your PIN
            <input type="password" inputMode="numeric" maxLength={6} autoFocus autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => e.key === 'Enter' && pin.length === 6 && void send()} />
          </label>
        ) : null}
        {problem ? (
          <small className={p('errt')} role="alert">
            {problem}
          </small>
        ) : null}
      </Sheet>
    );
  }
  return (
    <Sheet
      title={into ? 'Give It Money' : 'Move Money Out'}
      onClose={onClose}
      foot={
        <>
          <span className={p('grow')} />
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="white" disabled={busy || !amount.trim() || (to === 'address' && !address.trim())} onClick={() => void look()}>
            {busy ? 'Checking' : 'Continue'}
          </Btn>
        </>
      }
    >
      <div className={p('fld')}>
        From
        <Pick
          label="From"
          value={from}
          options={places}
          onPick={(v) => {
            setFrom(v);
            if (v === to) setTo(places.find(([x]) => x !== v)?.[0] ?? 'address');
          }}
        />
      </div>
      <div className={p('fld')}>
        To
        <Pick label="To" value={to} options={[...others, ['address', 'Someone Else’s Address'] as const]} onPick={setTo} />
      </div>
      {to === 'address' ? (
        <label className={p('fld')}>
          Address
          <input value={address} placeholder={`A wallet address on ${networkWord(net)}`} spellCheck={false} autoComplete="off" onChange={(e) => setAddress(e.target.value)} />
        </label>
      ) : null}
      {view.on.length > 1 ? (
        <div className={p('fld')}>
          On
          <Pick label="On" value={on} options={view.on.map((b) => [b.network.id, networkWord(b.network)] as const)} onPick={setOn} />
        </div>
      ) : null}
      <div className={p('fld')}>
        What
        <Pick
          label="What"
          value={kind}
          options={[
            ['usd', 'Dollars (USDC)'],
            ['fees', `${coin}, for network fees`],
          ]}
          onPick={setKind}
        />
      </div>
      <label className={p('fld')}>
        Amount
        <input inputMode="decimal" value={amount} placeholder="0.00" autoComplete="off" onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && amount.trim() && void look()} />
      </label>
      {problem ? (
        <small className={p('errt')} role="alert">
          {problem}
        </small>
      ) : (
        <p className={p('muted')}>You see the fee before anything leaves</p>
      )}
    </Sheet>
  );
}

export function Unfreeze({ onClose }: { onClose: () => void }): JSX.Element {
  const actions = useActions();
  const lock = useLock();
  const [pin, setPin] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async (): Promise<void> => {
    setBusy(true);
    try {
      await actions.transport.request('money.freeze', { on: false, ...(lock?.hasPin ? { pin } : {}) });
      actions.store.toast('info', 'Agents can pay again, inside your rules');
      onClose();
    } catch (err) {
      setPin('');
      setProblem(said(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      title="Unfreeze Payments?"
      onClose={onClose}
      foot={
        <>
          <span className={p('grow')} />
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="white" disabled={busy || (lock?.hasPin === true && pin.length !== 6)} onClick={() => void go()}>
            Unfreeze
          </Btn>
        </>
      }
    >
      <p className={p('muted')}>
        <G i="info" s={14} /> Agents can pay again, inside your rules
      </p>
      {lock?.hasPin ? (
        <label className={p('fld')}>
          Your PIN
          <input type="password" inputMode="numeric" maxLength={6} autoFocus autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => e.key === 'Enter' && pin.length === 6 && void go()} />
        </label>
      ) : null}
      {problem ? (
        <small className={p('errt')} role="alert">
          {problem}
        </small>
      ) : null}
    </Sheet>
  );
}
