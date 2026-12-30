import { useMemo, useState } from 'react';
import { makesLine, outsideAgentId, planOfSeller, type ModelsView, type SellerView, type PayWay, type PlanId, type RuntimeSetupAction } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { openUrl } from '../../../lib/openUrl.js';
import { agentRows, SIGN_IN_WORDS, STATUS_WORDS, type RuntimeRow } from '../../../lib/runtimes.js';
import { BrandTile, hasBrand } from '../../Brand.js';
import { CompanyLogo } from '../../CompanyLogo.js';
import { DefaultModel, LobstackTile, MakerLogo } from '../../ModelPicker.js';
import { changeModels, makerOf, modelFor, modelOf, planOf, PLANS, startPlan, until, useConnecting, usedOf, useModels, type PlanWords } from '../../models.js';
import { G, p } from '../../p.js';
import { providersOpen } from '../../prefs.js';
import { Btn, Pick, Sure } from '../../parts.js';
import { PlanSheet, WAYS } from './PlanSheet.js';

/** Settings › Models and Plans: one page, one list of plans. */

const PEOPLE = 'M9 7a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM3 20a6 6 0 0 1 12 0M16 5.5a3 3 0 0 1 0 5.8M18 14a5.5 5.5 0 0 1 3 6';
const AWAY = 'M7 17L17 7M9 7h8v8';
const GPU = 'M3 7h18v10H3zM7 17v3M17 17v3M8 12h.01M12 12a2 2 0 1 0 0 .01';
const DOWN = 'M6 9l6 6 6-6';
const UP = 'M6 15l6-6 6 6';
const day = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const money = (n: number): string => `$${n.toFixed(n % 1 === 0 && n >= 1 ? 0 : 2)}`;

/** Programs that are a plan's own way in, so they are that plan's row. */
const IN_PLANS = new Set(['claude-code', 'codex', 'gemini', 'copilot', 'grok-build', 'mistral-vibe', 'kimi']);

export function ModelsPage(): JSX.Element {
  const v = useModels();
  const actions = useActions();
  const state = useAppState();
  const connecting = useConnecting();
  const [open, setOpen] = useState<PlanId | null>(null);
  const [checking, setChecking] = useState(false);
  const [forget, setForget] = useState<SellerView | null>(null);
  const { open: all } = providersOpen.use();
  const [justNow, setJustNow] = useState(false);
  if (!v) return <p className={p('muted s-lead')}>Looking at your plans</p>;

  const bots = state.bots.filter((b) => !b.archived);
  const usedBy = (id: PlanId): typeof bots => bots.filter((b) => makerOf(v, modelOf(v, modelFor(v, b.id)).maker).plan === id);
  const local = v.models.filter((m) => m.maker === 'local');
  const move = (i: number): void => {
    const order = [...v.order];
    [order[i - 1], order[i]] = [order[i]!, order[i - 1]!];
    void changeModels(actions, 'models.order', { order });
  };
  const check = async (): Promise<void> => {
    setChecking(true);
    setJustNow(await changeModels(actions, 'models.refresh', {}));
    setChecking(false);
  };
  const leave = async (w: PlanWords): Promise<void> => {
    if (await changeModels(actions, 'plan.logout', { plan: w.id })) actions.store.toast('info', `Logged out of ${w.name}. Its agents use the next way in your list`);
  };
  const isOn = (w: PlanWords): boolean => planOf(v, w.id)?.by != null;
  const mine = PLANS.filter(isOn);
  const others = PLANS.filter((w) => !isOn(w));
  const run = v.runOn.options.find((o) => o.value === v.runOn.value);

  return (
    <>
      <p className={p('muted s-lead')}>Plans are what you pay for. Models are what think. Each agent uses one model, from a plan or from this computer</p>
      <div className={p('sc-list')}>
        <div className={p('sc-row static big')}>
          <G i="chip" s={20} />
          <span className={p('two grow')}>
            <span>Default model</span>
            <small className={p('muted')}>For new agents and anything that doesn’t pick its own</small>
          </span>
          <DefaultModel />
        </div>
      </div>

      <div className={p('s-h3')}>Plans You Pay For</div>
      <div className={p('sc-list')}>
        <div className={p('mp2')}>
          <div className={p('mp2-h')}>
            <LobstackTile size={36} />
            <span className={p('two grow')}>
              <span className={p('mp2-t')}>
                Lobstack<em>Pay per use</em>
              </span>
              <small className={p('muted')}>Any model, at the provider’s price plus 50%. {v.order.at(-1) === 'gateway' ? 'Only used when nothing else can' : 'Used after your own plans'}</small>
            </span>
            {v.gateway.on ? (
              <span className={p('mp2-use')}>
                <small className={p('muted num')}>
                  {money(v.gateway.monthUsd ?? 0)} this month{v.gateway.limitUsd === null ? '' : ` · limit ${money(v.gateway.limitUsd)}`}
                </small>
              </span>
            ) : (
              <Btn onClick={() => actions.store.openSettings('account')}>Log In</Btn>
            )}
          </div>
        </div>
        <div className={p('mp2')}>
          <div className={p('mp2-h')}>
            <MakerLogo maker="local" size={36} />
            <span className={p('two grow')}>
              <span className={p('mp2-t')}>
                On This Computer<em>Free</em>
              </span>
              <small className={p('muted')}>{local.length ? `${local.map((m) => m.name).join(', ')} · nothing leaves this computer` : 'No models here yet · nothing leaves this computer'}</small>
            </span>
            <Btn kind="ghost" onClick={() => actions.store.openApps({ filter: 'all' })}>
              Get More Models
            </Btn>
          </div>
        </div>
        {mine.map((w) => (
          <PlanRow key={w.id} w={w} v={v} open={open === w.id} users={usedBy(w.id)} onOpen={() => setOpen(open === w.id ? null : w.id)} onLeave={() => void leave(w)} />
        ))}
        {v.sellers.filter((s) => !planOfSeller(s.id)).map((s) => (
          <div key={s.id} className={p('mp2 on')}>
            <div className={p('mp2-h')}>
              <CompanyLogo id={s.id} name={s.name} size={36} />
              <span className={p('two grow')}>
                <span className={p('mp2-t')}>
                  {s.name}
                  <em>Key</em>
                </span>
                <small className={p(s.problem ? 'mk-warn' : 'muted')}>{s.problem ?? `${s.models} models agents can use${s.checked ? '' : '. The first job tells if the key works'}`}</small>
              </span>
              <Btn onClick={() => setForget(s)}>Remove Key</Btn>
            </div>
          </div>
        ))}
        <button type="button" className={`${p('mp2')} os-providers`} aria-expanded={all} onClick={() => providersOpen.set({ open: !all })}>
          <span className={p('mp2-h')}>
            <span className={p('two grow')}>
              <span className={p('mp2-t')}>{mine.length ? 'Other Providers' : 'Providers'}</span>
              <small className={p('muted')}>{mine.length ? 'Log in to another plan you pay for' : 'Log in to a plan you already pay for'}</small>
            </span>
            <span className="os-logos" data-off={all || undefined} aria-hidden="true">
              {others.slice(0, 6).map((w) => (
                <CompanyLogo key={w.id} id={w.brand} name={w.name} size={24} />
              ))}
              {others.length > 6 ? <small className={p('muted num')}>+{others.length - 6}</small> : null}
            </span>
            <i className="os-turn" data-on={all || undefined}>
              <G d={DOWN} s={16} />
            </i>
          </span>
        </button>
        <Fold open={all}>
          {others.map((w) => (
            <PlanRow key={w.id} w={w} v={v} open={open === w.id} users={usedBy(w.id)} onOpen={() => setOpen(open === w.id ? null : w.id)} onLeave={() => void leave(w)} />
          ))}
        </Fold>
      </div>
      <div className={p('sc-list')} style={{ marginTop: 12 }}>
        <button type="button" className={p('sc-row')} onClick={() => actions.setView({ kind: 'agents' })}>
          <G d={PEOPLE} s={18} />
          <span className={p('two grow')}>
            <span>Which model each agent uses</span>
            <small className={p('muted')}>Set on each agent’s page</small>
          </span>
          <small className={p('muted')}>Opens Agents</small>
          <G d={AWAY} s={14} />
        </button>
        <button type="button" className={p('sc-row')} onClick={() => actions.store.set({ apps: { filter: 'all', shelf: 'models' } })}>
          <G i="chip" s={18} />
          <span className={p('two grow')}>
            <span>Every other model</span>
            <small className={p('muted')}>
              {v.catalog.models.toLocaleString()} models from {v.catalog.sellers.toLocaleString()} companies. Add a key for any of them
            </small>
          </span>
          <small className={p('muted')}>Opens Store</small>
          <G d={AWAY} s={14} />
        </button>
        <Programs />
      </div>

      <div className={p('s-h3')}>How Models Run Here</div>
      <div className={p('sc-list')}>
        <div className={p('sc-row static big')}>
          <G d={GPU} s={20} />
          <span className={p('two grow')}>
            <span>Run models on</span>
            <small className={p('muted')}>{run?.note}</small>
          </span>
          <Pick label="Run models on" value={v.runOn.value} options={v.runOn.options.map((o) => [o.value, o.label] as const)} onPick={(value) => void changeModels(actions, 'models.runOn', { value })} />
        </div>
        <div className={p('sc-row static')}>
          <G i="clock" s={20} />
          <span className={p('two grow')}>
            <span>Model list</span>
            <small className={p('muted')}>
              {checking ? `Checking ${v.list.from}` : justNow ? 'Up to date. Checked just now' : v.list.at ? `Up to date on ${day(v.list.at)}, from ${v.list.from}. Lobstack checks every night` : `The list that came with LobstackOS. ${v.list.from} hasn’t answered yet`}
            </small>
          </span>
          <Btn disabled={checking} onClick={() => void check()}>
            Check Now
          </Btn>
        </div>
      </div>

      <div className={p('s-h3')}>When a Plan Runs Out</div>
      <div className={p('sc-list')}>
        {v.order.map((k: PayWay, i) => (
          <div key={k} className={p('sc-row static')}>
            <span className={p('s-num num')}>{i + 1}</span>
            <span className={p('two grow')}>
              <span>{WAYS[k][0]}</span>
              <small className={p('muted')}>{WAYS[k][1]}</small>
            </span>
            <Btn kind="ghost icon" aria-label={`Move ${WAYS[k][0]} up`} disabled={i === 0} onClick={() => move(i)}>
              <G d="M12 19V5M5 12l7-7 7 7" s={15} />
            </Btn>
          </div>
        ))}
      </div>
      {forget ? (
        <Sure
          title={`Remove Your ${forget.name} Key?`}
          yes="Remove Key"
          onClose={() => setForget(null)}
          onYes={() => {
            void changeModels(actions, 'models.sellerKey', { seller: forget.id, key: '' }).then((ok) => ok && actions.store.toast('info', `The ${forget.name} key is gone from this computer. Its agents use the next way in your list`));
            setForget(null);
          }}
        >
          It’s deleted from this computer. To stop it everywhere, delete it at {forget.name} too.
        </Sure>
      ) : null}
      {connecting ? <PlanSheet key={connecting} id={connecting} v={v} onConnected={setOpen} /> : null}
    </>
  );
}

/** Opens and closes with its height, and is out of reach while it is closed. */
function Fold({ open, children }: { open: boolean; children: React.ReactNode }): JSX.Element {
  return (
    <div className="os-fold" data-open={open || undefined} aria-hidden={!open}>
      <div>{children}</div>
    </div>
  );
}

function PlanRow({ w, v, open, users, onOpen, onLeave }: { w: PlanWords; v: ModelsView; open: boolean; users: ReadonlyArray<{ id: string; name: string; avatar: string | null }>; onOpen: () => void; onLeave: () => void }): JSX.Element {
  const actions = useActions();
  const c = planOf(v, w.id);
  const on = c?.on === true || c?.by != null;
  const maker = v.makers.find((m) => m.plan === w.id);
  const names = maker && w.id !== 'openrouter' ? v.models.filter((m) => m.maker === maker.id).map((m) => m.name) : [];
  const about =
    w.id === 'githubcopilot'
      ? 'Claude, GPT, Gemini, Grok, Kimi and MAI Code'
      : w.id === 'openrouter'
        ? `${v.openrouterCount ? `${v.openrouterCount} models` : 'Models'} from many makers, with one login. You pay with credits`
        : [names.join(', ') || w.models.charAt(0).toUpperCase() + w.models.slice(1), w.sub].filter(Boolean).join(' · ');
  const used = c ? usedOf(c) : null;
  return (
    <div className={p('mp2', on && 'on', open && 'open')}>
      <div className={p('mp2-h')}>
        <CompanyLogo id={w.brand} name={w.name} size={36} />
        <span className={p('two grow')}>
          <span className={p('mp2-t')}>
            {w.name}
            {on && c?.credits ? <em>{`$${c.credits.capUsd} a month`}</em> : on && (c?.plan || c?.by === 'key') ? <em>{c.plan ?? 'Key'}</em> : w.id === 'openrouter' ? <em>Credits</em> : null}
          </span>
          <small className={p('muted')}>{about}</small>
          {on && makesLine(c?.makes) ? <small className={p('muted')}>{makesLine(c?.makes)}</small> : null}
        </span>
        {on ? (
          <>
            <span className={p('mp2-use')}>
              {used === null ? (
                <small className={p('muted num')}>{c?.problem ? 'Needs you' : c?.outUntil ? `Back in ${until(c.outUntil)}` : 'Connected'}</small>
              ) : (
                <>
                  <span className={p('pbar sm')}>
                    <i style={{ width: `${used * 100}%` }} />
                  </span>
                  <small className={p('muted num')}>
                    {Math.round(used * 100)}% of this {w.win}
                  </small>
                </>
              )}
            </span>
            <button type="button" className={p('btn ghost icon')} aria-expanded={open} aria-label={`Manage ${w.name}`} onClick={onOpen}>
              <i className="os-turn" data-on={open || undefined}>
                <G d={DOWN} s={16} />
              </i>
            </button>
          </>
        ) : (
          <Btn onClick={() => startPlan(w.id)}>{w.keyOnly ? 'Add Key' : 'Log In'}</Btn>
        )}
      </div>
      {on && c ? (
        <Fold open={open}>
          <div className={p('mp2-b')}>
            <div>
              <span>Account</span>
              <span className={p('grow')}>{c.by === 'key' ? `A key from ${w.by}` : `Logged in with ${w.by}${c.account ? ` as ${c.account}` : ''}${c.since ? ` since ${new Date(c.since).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}`}</span>
              <Btn onClick={onLeave}>{c.by === 'key' ? 'Remove Key' : 'Log Out'}</Btn>
            </div>
            <div>
              <span>Limit</span>
              <span className={p('grow')}>
                {c.problem ??
                  (c.outUntil
                    ? `Run out. Back in ${until(c.outUntil)}, and agents use the next way in your list until then`
                    : c.credits
                      ? `${money(c.credits.spentUsd)} of ${money(c.credits.capUsd)} this month`
                      : c.used?.resetsAt
                        ? `Resets in ${until(c.used.resetsAt)}`
                        : `${w.by} doesn’t say how much is left. Agents move on when it runs out`)}
              </span>
              {c.problem ? <Btn onClick={() => startPlan(w.id)}>{c.by === 'key' ? 'Add a New Key' : 'Log In Again'}</Btn> : null}
            </div>
            <div>
              <span>Used by</span>
              <span className={p('grow pl-chips')}>
                {users.length
                  ? users.map((b) => (
                      <button key={b.id} type="button" className={p('st-chip pl-chip')} onClick={() => actions.setView({ kind: 'agent', botId: b.id })}>
                        <BotSigil id={b.id} name={b.name} avatar={b.avatar} size={18} />
                        <span>{b.name}</span>
                      </button>
                    ))
                  : 'No agent yet. Pick its model on an agent’s page'}
              </span>
            </div>
          </div>
        </Fold>
      ) : null}
    </div>
  );
}

/** Other coding agents, each on its own account: Hermes, Cursor, OpenCode and the rest. */
function Programs(): JSX.Element | null {
  const state = useAppState();
  const [open, setOpen] = useState(false);
  const rows = useMemo(() => agentRows(state.models).filter((r) => !IN_PLANS.has(outsideAgentId(r.id) ?? '')), [state.models]);
  if (rows.length === 0) return null;
  return (
    <>
      <button type="button" className={p('sc-row')} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <G i="term" s={18} />
        <span className={p('two grow')}>
          <span>Other coding agents</span>
          <small className={p('muted')}>
            {rows
              .slice(0, 3)
              .map((r) => r.name)
              .join(', ')}{' '}
            and more. Each runs on its own account
          </small>
        </span>
        <G d={open ? UP : DOWN} s={16} />
      </button>
      {open ? rows.map((r) => <Program key={r.id} row={r} />) : null}
    </>
  );
}
export function Program({ row }: { row: RuntimeRow }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [making, setMaking] = useState(false);
  const [busy, setBusy] = useState<RuntimeSetupAction | null>(null);
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const words = row.setup ?? SIGN_IN_WORDS;
  const act = async (action: RuntimeSetupAction): Promise<void> => {
    setAsking(false);
    setBusy(action);
    const r = await actions.setupRuntime(row.id, action);
    setBusy(null);
    setSaid(r.message);
  };
  const missing = row.status === 'not_installed';
  /* Ready is no use until an agent runs on it, so this is where one is made. */
  const mine = state.bots.find((b) => !b.archived && b.runtime === row.id);
  const make = async (): Promise<void> => {
    setMaking(false);
    const bot = await actions.createBot({ name: row.name, role: `Works through ${row.name}`, systemPrompt: '' }, { open: false });
    if (!bot) return;
    try {
      await actions.transport.request('bot.update', { botId: bot.id, patch: { runtime: row.id } });
      await actions.openBot(bot.id);
    } catch (err) {
      /* Without its program it would be an ordinary agent wearing the program's name. */
      await actions.ask('bot.archive', { botId: bot.id });
      setSaid(err instanceof Error ? err.message : String(err));
    }
  };
  const brand = row.mark.kind === 'brand' && hasBrand(row.mark.slug) ? row.mark.slug : null;
  return (
    <div className={p('sc-row static')}>
      {brand ? <BrandTile k={brand} size={28} /> : <MakerLogo maker={row.id} name={row.name} size={28} />}
      <span className={p('two grow')}>
        <span>{row.name}</span>
        <small className={p('muted')} role={said || busy ? 'status' : undefined}>
          {busy === 'install' ? `Getting ${row.name}` : busy === 'sign_in' ? 'Finish logging in on its own page or in Terminal' : (said ?? (row.status ? `${row.line} · ${STATUS_WORDS[row.status]}` : row.line))}
        </small>
      </span>
      {missing && row.installSizeMb ? (
        <Btn disabled={busy !== null} onClick={() => setAsking(true)}>
          Install
        </Btn>
      ) : missing && row.installUrl ? (
        <Btn onClick={() => void openUrl(row.installUrl!)}>Get It</Btn>
      ) : null}
      {missing ? (
        <Btn kind="ghost" disabled={busy !== null} onClick={() => void act('check')}>
          Check Again
        </Btn>
      ) : (
        <Btn disabled={busy !== null} onClick={() => void act('sign_in')}>
          {words.button === 'Log in' ? 'Log In' : 'Set Up'}
        </Btn>
      )}
      {missing || row.status === 'needs_sign_in' || row.status === 'error' ? null : mine ? (
        <Btn onClick={() => void actions.openBot(mine.id)}>Open {mine.name}</Btn>
      ) : (
        <Btn onClick={() => setMaking(true)}>Make an Agent</Btn>
      )}
      {making ? (
        <Sure title={`Make an agent on ${row.name}?`} yes="Make It" onClose={() => setMaking(false)} onYes={() => void make()}>
          {row.preview && words.about ? words.about : `It works through ${row.name}, on your own account there. What changes something still asks you here`}
        </Sure>
      ) : null}
      {asking ? (
        <Sure title={`Install ${row.name}?`} yes="Install" onClose={() => setAsking(false)} onYes={() => void act('install')}>
          About {row.installSizeMb} MB from {words.from}. {words.account}
        </Sure>
      ) : null}
    </div>
  );
}
