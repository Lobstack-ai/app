import { useCallback, useEffect, useState } from 'react';
import { isOutsideAgentModel, isRouterModel, prettyModelName, ROUTER_NAME, type BotWalletView, type MoneySpending, type SpendSummary } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { useLock } from '../../machine.js';
import { MakerLogo } from '../../ModelPicker.js';
import { G, p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { Sheet } from '../../sheet.js';
import './spending.css';

/**
 * Settings › Spending: what models cost and what agents sent, day by day, and
 * the limits they can't pass. They are two kinds of money, so they are always
 * shown apart as well as added up.
 */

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
  /* As it happens: when the page opens, and each time an agent finishes something. */
  useEffect(() => {
    void actions.refreshSpend();
    let soon: ReturnType<typeof setTimeout> | undefined;
    const again = (): void => {
      clearTimeout(soon);
      soon = setTimeout(() => void Promise.all([actions.refreshSpend(), load()]), 600);
    };
    const off = actions.listen('run.updated', ({ run }) => run.endedAt && again());
    return () => {
      clearTimeout(soon);
      off();
    };
  }, [actions, load]);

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
  const models = state.spend;
  const days = both(models?.days ?? [], s?.days ?? []);
  const spentToday = days.at(-1);
  const top = Math.max(0.01, ...days.map((d) => d.models + d.sent));
  const now = new Date();
  const month = now.toLocaleDateString(undefined, { month: 'long' });
  const on = (day: string): string => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const options = [...new Set([...LIMITS, limit])].sort((a, b) => a - b).map((n) => [String(n), short(n)] as const);

  return (
    <>
      <div className={`${p('scard sp-now')} os-sp`}>
        <div className={p('row')}>
          <span className={p('two grow')}>
            <small className={p('muted')}>Spent in {month}</small>
            <b className={p('num sp-big')}>{models || s ? cost((models?.totalUsd ?? 0) + (s?.monthUsd ?? 0)) : '…'}</b>
          </span>
          <Figure name="Today">{cost((spentToday?.models ?? 0) + (spentToday?.sent ?? 0))}</Figure>
          <Figure name="Models" key1>
            {cost(models?.totalUsd ?? 0)}
          </Figure>
          <Figure name="Sent by agents" key2>
            {usd(s?.monthUsd ?? 0)}
          </Figure>
        </div>
        <div className="os-sp-days" role="img" aria-label={`Each day in ${month}. Models ${cost(models?.totalUsd ?? 0)}, sent by agents ${usd(s?.monthUsd ?? 0)}`}>
          {days.map((d) => (
            <span key={d.day} title={`${on(d.day)}\nModels ${cost(d.models)}\nSent ${usd(d.sent)}`}>
              {d.sent > 0 ? <i className="sent" style={{ height: `${(d.sent / top) * 100}%` }} /> : null}
              {d.models > 0 ? <i style={{ height: `${(d.models / top) * 100}%` }} /> : null}
            </span>
          ))}
        </div>
        <div className={p('row muted sm')} style={{ justifyContent: 'space-between', marginTop: 8 }}>
          <span>{days[0] ? on(days[0].day) : ''}</span>
          <span>Today</span>
        </div>
      </div>

      <div className={p('sh3')}>Models</div>
      <div className={p('scard')}>
        {models?.chosen.map((c) => (
          <div key={c.model} className={p('crow')}>
            <span className={p('row g12 grow')}>
              <MakerLogo maker={isRouterModel(c.model) ? 'lobstack' : makerOf(c.model)} name={prettyModelName(c.model)} size={28} />
              <span className={p('two')}>
                <span>{isRouterModel(c.model) ? ROUTER_NAME : prettyModelName(c.model)}</span>
                <small className={p('muted')}>
                  {isRouterModel(c.model) ? `${answered(c.by)} · ` : ''}
                  {c.requests.toLocaleString()} call{c.requests === 1 ? '' : 's'}
                </small>
              </span>
            </span>
            <span className={p(c.usd > 0 ? 'num' : 'muted sm')}>{c.usd > 0 ? cost(c.usd) : isOutsideAgentModel(c.model) ? 'On your own plan' : 'No cost'}</span>
          </div>
        ))}
        {!models?.chosen.length ? <div className={p('crow muted')}>No model has been used this month</div> : null}
        {models?.basis.unpriced ? (
          <div className={p('crow')}>
            <span className={p('muted sm')}>
              {models.basis.unpriced.toLocaleString()} call{models.basis.unpriced === 1 ? '' : 's'} came back without a price, so the real cost is a little more
            </span>
          </div>
        ) : null}
      </div>

      {models?.byBot.some((b) => b.usd > 0) ? (
        <>
          <div className={p('sh3')}>Agents</div>
          <div className={p('scard')}>
            {models.byBot
              .filter((b) => b.usd > 0)
              .slice(0, 8)
              .map((b) => (
                <button key={b.botId} type="button" className={p('crow wl-sr')} onClick={() => actions.setView({ kind: 'agent', botId: b.botId })}>
                  <span className={p('row g12 grow')}>
                    <BotSigil id={b.botId} name={b.botName} avatar={bots.find((x) => x.id === b.botId)?.avatar ?? null} size={28} />
                    <span className={p('two')}>
                      <span>{b.botName}</span>
                      <small className={p('muted')}>
                        {b.runs.toLocaleString()} job{b.runs === 1 ? '' : 's'}
                      </small>
                    </span>
                  </span>
                  <span className={p('num')}>{cost(b.usd)}</span>
                </button>
              ))}
          </div>
        </>
      ) : null}

      <div className={p('sh3')}>Money Agents Send</div>
      <div className={p('scard')}>
        <div className={p('crow')}>
          <span className={p('two grow')}>
            <span>
              Sent today, {usd(today)} of {short(limit)}
            </span>
            <small className={p('muted')}>{usd(Math.max(0, limit - today))} left. What models cost isn’t part of this limit</small>
          </span>
          <span className="os-sp-left" aria-hidden="true">
            <i style={{ width: `${limit ? Math.min(100, (today / limit) * 100) : 0}%` }} />
          </span>
        </div>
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

/** A model call can cost less than a cent, and "$0.00" would say it was free. */
export const cost = (n: number): string => (n > 0 && n < 0.01 ? 'Under $0.01' : usd(n));

/** Both kinds of money, a day at a time. */
export function both(models: SpendSummary['days'], sent: MoneySpending['days']): Array<{ day: string; models: number; sent: number }> {
  const all = new Map<string, { day: string; models: number; sent: number }>();
  const at = (day: string): { models: number; sent: number } => all.get(day) ?? (all.set(day, { day, models: 0, sent: 0 }), all.get(day)!);
  for (const d of models) at(d.day).models += d.usd;
  for (const d of sent) at(d.day).sent += d.usd;
  return [...all.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** Who made a model, by its id, for its logo. */
const MAKERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/claude/, 'anthropic'], [/gpt|^o\d|codex/, 'openai'], [/gemini|gemma/, 'google'], [/grok/, 'xai'], [/glm/, 'zai'], [/kimi/, 'moonshotai'], [/qwen|qwq/, 'alibaba'], [/deepseek/, 'deepseek'],
  [/minimax/, 'minimax'], [/llama|muse/, 'meta'], [/mistral|devstral|codestral/, 'mistral'], [/nemotron/, 'nvidia'], [/copilot/, 'github-copilot'],
];
export const makerOf = (id: string): string => MAKERS.find(([re]) => re.test(id.toLowerCase()))?.[1] ?? id;

function answered(by: readonly string[]): string {
  const names = by.slice(0, 2).map((m) => prettyModelName(m));
  return `${names.join(' and ')}${by.length > 2 ? ` and ${by.length - 2} more` : ''} answered`;
}

const Figure = ({ name, children, key1 = false, key2 = false }: { name: string; children: string; /** The color it has in the chart. */ key1?: boolean; key2?: boolean }): JSX.Element => (
  <span className={p('two sp-r')}>
    <small className={p('muted')}>
      {key1 || key2 ? <i className={key2 ? 'os-sp-key sent' : 'os-sp-key'} /> : null}
      {name}
    </small>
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
