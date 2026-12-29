import { useCallback, useEffect, useState } from 'react';
import { dollarsIn, explorerAddress, networkWord, normalisePayee, SPENDING_CEILING, type Bot, type BotWalletView, type SpendingRules } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { copyText } from '../../../lib/clipboard.js';
import { formatCents } from '../../../lib/format.js';
import { openUrl } from '../../../lib/openUrl.js';
import { G, p } from '../../p.js';
import { PinAsk, type PinQuestion } from '../../PinAsk.js';
import { Btn, Link, Pick, Two } from '../../parts.js';
import { PaidRow } from './Paid.js';

const steps = (now: number, all: readonly number[], none?: string): Array<readonly [string, string]> => [...new Set([...all, now])].sort((a, b) => a - b).map((n) => [String(n), n === 0 && none ? none : `$${n > 0 && n < 1 ? n.toFixed(2) : n.toLocaleString()}`] as const);

/** One agent's wallet: what is in it, what it may spend, who it may pay, and what it paid. */
export function AgentWallet({ bot, onMove }: { bot: Bot; onMove: (() => void) | null }): JSX.Element {
  const actions = useActions();
  const [view, setView] = useState<BotWalletView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pin, setPin] = useState<PinQuestion | null>(null);
  const [who, setWho] = useState('');
  const load = useCallback(async (): Promise<void> => {
    setBusy(true);
    try {
      setView(await actions.transport.request('wallet.get', { botId: bot.id }));
      setFailed(null);
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [actions, bot.id]);
  useEffect(() => {
    setView(null);
    void load();
  }, [load]);

  if (failed && !view)
    return (
      <div className={p('gl')}>
        <div className={p('gl-r')}>
          <G i="warn" s={18} />
          <Two grow note={failed}>
            {bot.name}’s wallet can’t be read
          </Two>
          <Btn onClick={() => void load()}>Try Again</Btn>
        </div>
      </div>
    );
  if (!view) return <p className={p('muted')}>Reading {bot.name}’s wallet…</p>;
  const { wallet, network: net, on } = view;

  if (!wallet)
    return (
      <div className={p('wl-first')}>
        <BotSigil id={bot.id} name={bot.name} size={72} />
        <h2>{bot.name} Has No Wallet</h2>
        <p className={p('muted')}>It pays from a wallet of its own, inside limits you set. Someone new always asks you first</p>
        <div className={p('gl')}>
          <div className={p('gl-r')}>
            <G i="lock" s={18} />
            <Two grow note={view.enabled ? 'Its key is made here, kept in this computer’s safe, and never shown to the agent' : 'Until you turn this on, no agent can pay for anything'}>
              {view.enabled ? `Give ${bot.name} a wallet` : 'Agent payments are off'}
            </Two>
            {view.enabled ? (
              <Btn
                kind="white"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void actions
                    .ask('wallet.create', { botId: bot.id })
                    .then((w) => w && setView(w))
                    .finally(() => setBusy(false));
                }}
              >
                {busy ? 'Making It' : 'Make It'}
              </Btn>
            ) : (
              <Btn
                kind="white"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void actions
                    .updateWorkspace({ labsPayments: true })
                    .then(() => load())
                    .finally(() => setBusy(false));
                }}
              >
                {busy ? 'Turning On' : 'Turn On'}
              </Btn>
            )}
          </div>
        </div>
      </div>
    );

  const { rules } = wallet;
  const set = (patch: Partial<SpendingRules>, title: string, sub: string): void => {
    const next = { ...rules, ...patch };
    const put = async (typed?: string): Promise<void> => {
      setView(await actions.transport.request('wallet.setRules', { botId: bot.id, rules: next, ...(typed ? { pin: typed } : {}) }));
      actions.store.toast('info', 'Saved. It counts from the next payment');
    };
    const wider = rules.allowedPayees.length > 0 && (next.allowedPayees.length === 0 || next.allowedPayees.some((x) => !rules.allowedPayees.includes(x)));
    const more = wider || next.dailyUsd > rules.dailyUsd || next.perPaymentUsd > rules.perPaymentUsd || next.autoApproveUsd > rules.autoApproveUsd || next.unattendedDailyUsd > rules.unattendedDailyUsd;
    if (more) setPin({ icon: <BotSigil id={bot.id} name={bot.name} size={44} />, title, sub, yes: title, run: put });
    else void put().catch((err: unknown) => actions.store.toast('warn', err instanceof Error ? err.message : String(err)));
  };
  const add = (): void => {
    const id = normalisePayee(who.trim());
    if (!id) return actions.store.toast('info', 'Type a site, like api.example.com, or a wallet address');
    setWho('');
    if (!rules.allowedPayees.includes(id)) set({ allowedPayees: [...rules.allowedPayees, id] }, 'Add Them', `${bot.name} may pay ${id}`);
  };
  const rule = (name: string, note: string, value: number, options: Array<readonly [string, string]>, patch: (n: number) => Partial<SpendingRules>, title: string): JSX.Element => (
    <div className={p('gl-r')}>
      <Two grow note={note}>
        {name}
      </Two>
      <Pick label={name} value={String(value)} options={options} onPick={(v) => set(patch(Number(v)), title, `${bot.name}: ${name.toLowerCase()}, $${v}`)} />
    </div>
  );
  const usd = dollarsIn(on);
  const low = usd !== null && usd < Math.max(rules.autoApproveUsd, 0.01);
  const copy = (said: string): void => void copyText(wallet.address).then((ok) => actions.store.toast(ok ? 'info' : 'warn', ok ? said : 'It couldn’t be copied. Select it and copy it yourself'));
  return (
    <>
      <div className={p('wl-top')}>
        <div className={p('two grow')}>
          <span className={p('muted')}>In {bot.name}’s wallet</span>
          <b className={p('wl-big num')}>{usd === null ? '—' : formatCents(usd)}</b>
          <small className={p('muted')}>{net.testnet ? 'Test money. ' : ''}{low ? 'Almost empty' : 'It can never pay more than you allow below'}</small>
        </div>
        <div className={p('row g8')}>
          <Btn disabled={busy} onClick={() => void load()}>
            {busy ? 'Reading…' : 'Look Again'}
          </Btn>
          {onMove ? (
            <Btn kind="white" onClick={onMove}>
              Give It Money
            </Btn>
          ) : null}
        </div>
      </div>
      <section>
        <h3 className={p('gl-h')}>Where Its Money Is</h3>
        <div className={p('gl')}>
          {on.map((b) => (
            <div key={b.network.id} className={p('gl-r')}>
              <Two grow note={b.error ? 'It can’t be reached right now' : `${b.network.id === net.id ? 'Its own network' : 'What most services in the Store take'}. ${b.native ?? '0'} ${b.network.native.symbol} for fees`}>
                {networkWord(b.network)}
              </Two>
              <b className={p('num')}>{b.usdc === null ? '—' : formatCents(Number(b.usdc))}</b>
              {(b.network.faucets ?? []).slice(-1).map((f) => (
                <Btn
                  key={f.url}
                  onClick={() => {
                    copy(`Address copied. Paste it there, and pick ${b.network.name}`);
                    void openUrl(f.url);
                  }}
                >
                  Get Test Money
                </Btn>
              ))}
            </div>
          ))}
        </div>
        <small className={p('muted gl-n')}>Paying a service needs no fee. Sending money to an address does</small>
      </section>
      <section>
        <h3 className={p('gl-h')}>
          What It Can Spend
          <span className={p('num muted')}>{formatCents(Math.max(0, rules.dailyUsd - view.spent.todayUsd))} left today</span>
        </h3>
        <div className={p('gl')}>
          {rule('Budget each day', 'Every payment counts, until midnight UTC', rules.dailyUsd, steps(rules.dailyUsd, [1, 5, 20, 50, 100, SPENDING_CEILING.dailyUsd]), (n) => ({ dailyUsd: n }), 'Raise the Budget')}
          {rule('Most for one payment', 'Even after you approve', rules.perPaymentUsd, steps(rules.perPaymentUsd, [0.5, 1, 5, 20, SPENDING_CEILING.perPaymentUsd]), (n) => ({ perPaymentUsd: n }), 'Raise the Limit')}
          {rule('Auto approve', rules.autoApproveUsd > 0 ? 'People you approved, without asking' : 'Asks you before every payment', rules.autoApproveUsd, steps(rules.autoApproveUsd, [0, 0.05, 0.1, 0.5, 1], 'Off'), (n) => ({ autoApproveUsd: n }), 'Turn It On')}
          {rule('Scheduled jobs may spend', rules.unattendedDailyUsd > 0 ? 'Each day, with nobody watching' : 'A job that runs by itself never pays', rules.unattendedDailyUsd, steps(rules.unattendedDailyUsd, [0, 0.1, 0.5, 1, 5], 'Nothing'), (n) => ({ unattendedDailyUsd: n }), 'Let It Pay')}
        </div>
        <small className={p('muted gl-n')}>Letting it spend more asks for your PIN when you have one. No agent can change any of this</small>
      </section>
      <section>
        <h3 className={p('gl-h')}>Who It Can Pay</h3>
        <div className={p('gl')}>
          {rules.allowedPayees.length === 0 ? <div className={p('gl-r muted')}>Anyone, and it asks you about each new one. Add somebody to hold it to a list</div> : null}
          {rules.allowedPayees.map((x) => (
            <div key={x} className={p('gl-r')}>
              <span className={p('wl-ini')}>{x.replace(/^0x/, '').charAt(0).toUpperCase()}</span>
              <span className={p('grow clip')}>{x}</span>
              <Btn kind="ghost" onClick={() => set({ allowedPayees: rules.allowedPayees.filter((y) => y !== x) }, 'Pay Anyone', `With nobody on the list, ${bot.name} may ask to pay anyone`)}>
                Remove
              </Btn>
            </div>
          ))}
          <form
            className={p('gl-r')}
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <input className="os-grow" value={who} aria-label="Who it can pay" placeholder="api.example.com, or a wallet address" spellCheck={false} autoComplete="off" onChange={(e) => setWho(e.target.value)} />
            <Btn type="submit" disabled={!who.trim()}>
              Add
            </Btn>
          </form>
        </div>
      </section>
      <section>
        <h3 className={p('gl-h')}>Its Address</h3>
        <div className={p('gl')}>
          <div className={p('gl-r')}>
            <Two grow note={`The same on ${on.map((b) => networkWord(b.network)).join(' and ')}. Send only ${net.testnet ? 'test money' : 'USDC'} here`}>
              <span className={`${p('mono')} os-addr`}>{wallet.address}</span>
            </Two>
            <Btn onClick={() => copy('Address copied')}>Copy</Btn>
            <Btn kind="ghost" onClick={() => void openUrl(explorerAddress(net, wallet.address))}>
              See It on the Chain
            </Btn>
          </div>
        </div>
      </section>
      <section>
        <h3 className={p('gl-h')}>
          Payments
          <Link onClick={() => actions.setView({ kind: 'agent', botId: bot.id })}>{bot.name}’s Page</Link>
        </h3>
        <div className={p('gl')}>
          {view.payments.length === 0 ? <div className={p('gl-r muted')}>None yet. The ones its limits refuse show here too</div> : view.payments.map((x) => <PaidRow key={x.id} x={x} who={bot.name} mine />)}
        </div>
      </section>
      {pin ? <PinAsk ask={pin} onClose={() => setPin(null)} /> : null}
    </>
  );
}
