import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Connector } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { BrandTile, hasBrand } from '../Brand.js';
import { deskApp } from '../apps.js';
import { AppIcon, G, p } from '../p.js';
import { Btn, Pop, stage, WindowKeys } from '../parts.js';
import { openNewAgent } from './agents/newAgentAt.js';
import { accountsOf, BROKERS, connecting, findListed, LISTED, readList, saveList, type Broker, type Kind, type Listed } from './wallet/markets.js';

const CHART = 'M4 19V5M4 19h16M8 15l3.5-4 3 2.5L20 8';
const WEEK = 'M4 7.5h16M4 5h16v15H4zM8 3v4M16 3v4M8 16v-3M12 16v-5M16 16v-2';
const PLUG = 'M9 7V3M15 7V3M6.5 7h11v4a5.5 5.5 0 0 1-11 0zM12 16.5V21';
const STAR = 'M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z';
const ALPACA = 'M5 19L12 5l7 14M8 13.5h8';

const Mark = ({ b, size }: { b: Broker; size: number }): JSX.Element => (hasBrand(b.mark) ? <BrandTile k={b.mark} size={size} /> : <span className={`os-tile ${p('av')}`} style={{ width: size, height: size }}><G d={ALPACA} s={Math.round(size * 0.54)} /></span>);

/** One place for agents that trade at the exchange or broker you already use. Until one is connected there are no prices here, and it says so. */
export function MarketsApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [at, setAt] = useState<string>('home');
  const [real, setReal] = useState(false);
  const [q, setQ] = useState('');
  const [list, setList] = useState(readList);
  const [asking, setAsking] = useState<Broker | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => void actions.refreshCatalog(), [actions]);
  const accounts = accountsOf(state.connectors);
  const one = LISTED.find((l) => l.s === at);
  const hits = findListed(q);
  const go = (to: string): void => {
    setAt(to);
    setQ('');
  };
  const watch = (s: string): void => {
    const next = list.includes(s) ? list.filter((x) => x !== s) : [...list, s];
    setList(next);
    saveList(next);
  };
  const item = (l: Listed): JSX.Element => (
    <button key={l.s} type="button" className={p('mk-i', l.s === at && 'on')} onClick={() => go(l.s)}>
      <span className={p('two grow')}>
        <b>{l.s}</b>
        <small className={p('muted clip')}>{l.n}</small>
      </span>
    </button>
  );
  const nav = (id: string, name: string, d: string): JSX.Element => (
    <button type="button" className={p('mk-i mk-home', at === id && 'on')} onClick={() => go(id)}>
      <G d={d} s={17} />
      <span className={p('grow')}>{name}</span>
    </button>
  );
  const agents = (l?: Listed): JSX.Element => {
    const mine = state.bots.filter((b) => !b.archived && /\btrad(e|es|er|ing)\b/i.test(`${b.name} ${b.role}`));
    return (
      <section>
        <h3 className={p('gl-h')}>Agents</h3>
        <div className={p('gl')}>
          {mine.map((b) => (
            <button key={b.id} type="button" className={p('gl-r')} onClick={() => actions.setView({ kind: 'agent', botId: b.id })}>
              <BotSigil id={b.id} name={b.name} size={32} />
              <span className={p('two grow')}>
                <span>{b.name}</span>
                <small className={p('muted')}>{b.role}</small>
              </span>
              <G i="chev_r" s={14} />
            </button>
          ))}
          <div className={p('gl-r')}>
            <span className={p('two grow')}>
              <span>Let an agent watch {l ? l.n : 'the markets'} for you</span>
              <small className={p('muted')}>It reads public prices and news, and writes up what it would do. It can’t trade until an account can</small>
            </span>
            <Btn onClick={() => openNewAgent({ desc: `Trade ${l?.n ?? 'Monad'} in Markets` })}>New Agent</Btn>
          </div>
        </div>
      </section>
    );
  };
  const choose = (kinds: readonly Kind[]): JSX.Element => (
    <div className={p('mk-br')}>
      {BROKERS.filter((b) => b.kinds.some((k) => kinds.includes(k)) && !accounts.some((a) => a.broker === b)).map((b) => (
        <button key={b.name} type="button" onClick={() => setAsking(b)}>
          <Mark b={b} size={24} />
          <span className={p('grow')}>{b.name}</span>
          <G i="chev_r" s={14} />
        </button>
      ))}
    </div>
  );
  const works = (c: Connector): boolean => c.status !== 'error';
  const tag = accounts.length > 0 ? `${accounts.map((a) => a.broker.name).join(' and ')}, Read Only` : 'No Prices Yet';
  const rest = BROKERS.filter((b) => !accounts.some((a) => a.broker === b));

  return (
    <div className={p('wfull ext')}>
      <div className={p('mh ext-h')}>
        <WindowKeys />
        <span className={p('row g8')}>
          <AppIcon src={deskApp('markets').icon} size={20} />
          <b>Markets</b>
        </span>
        <button type="button" className={p('fd-tag', accounts.length > 0 && 'on')} title="Where prices come from" onClick={() => go('acct')}>
          <i className={p('fd-d', accounts.length > 0 && 'on')} />
          {tag}
        </button>
        <span className={p('grow')} />
        <div className={p('seg mk-ac')}>
          {([false, true] as const).map((r) => (
            <button key={String(r)} type="button" className={p(real === r && 'on')} aria-pressed={real === r} onClick={() => setReal(r)}>
              {r ? 'Real' : 'Practice'}
            </button>
          ))}
        </div>
      </div>
      <div className={at === 'acct' || at === 'week' ? 'os-mk os-mk-2' : 'os-mk'}>
        <nav className={p('mk-s')} aria-label="Markets">
          {nav('home', 'Overview', CHART)}
          {nav('week', 'Weekly Summary', WEEK)}
          {nav('acct', 'Accounts and Prices', PLUG)}
          <label className={p('mk-find')}>
            <G i="search" s={14} />
            <input
              placeholder="Search markets"
              aria-label="Find something to watch"
              autoComplete="off"
              spellCheck={false}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && hits[0]) go(hits[0].s);
                if (e.key === 'Escape' && q) {
                  e.stopPropagation();
                  setQ('');
                }
              }}
            />
          </label>
          {q.trim() ? (
            hits.length > 0 ? (
              hits.map(item)
            ) : (
              <small className={p('muted mk-none')}>Nothing by that name</small>
            )
          ) : (
            (['Crypto', 'Stocks', 'Metals'] as const).map((k) => {
              const some = LISTED.filter((l) => l.k === k && list.includes(l.s));
              return some.length > 0 ? (
                <div key={k}>
                  <div className={p('cap')}>{k}</div>
                  {some.map(item)}
                </div>
              ) : null;
            })
          )}
        </nav>
        {at === 'acct' ? (
          <div className={p('mk-m fd-p')} data-scroll={front || undefined}>
            <div>
              <div className={p('h1')}>Accounts and Prices</div>
              <p className={p('muted fd-l')}>Your money stays at the exchange or broker you connect. Lobstack isn’t a broker or an exchange, and takes no cut of a trade</p>
            </div>
            {accounts.length > 0 ? (
              <section>
                <h3 className={p('gl-h')}>Connected</h3>
                <div className={p('gl')}>
                  {accounts.map(({ broker, connector }) => (
                    <div key={connector.id} className={p('gl-r')}>
                      <Mark b={broker} size={32} />
                      <span className={p('two grow')}>
                        <span>{broker.name}</span>
                        <small className={p(works(connector) ? 'muted' : 'mk-warn')}>{works(connector) ? `${broker.what} · Agents you give it to can read balances and prices, and can’t trade` : (connector.statusMessage ?? 'It isn’t answering')}</small>
                      </span>
                      <Btn onClick={() => actions.setDrawer({ kind: 'connector', connectorId: connector.id })}>Manage</Btn>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
            {rest.length > 0 ? (
              <section>
                <h3 className={p('gl-h')}>{accounts.length > 0 ? 'Connect Another' : 'Connect an Account'}</h3>
                <div className={p('gl')}>
                  {rest.map((b) => (
                    <button key={b.name} type="button" className={p('gl-r')} onClick={() => setAsking(b)}>
                      <Mark b={b} size={32} />
                      <span className={p('two grow')}>
                        <span>{b.name}</span>
                        <small className={p('muted')}>{b.what}</small>
                      </span>
                      <G i="chev_r" s={14} />
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        ) : at === 'week' ? (
          <div className={p('mk-m fd-p')}>
            <div className={p('mk-h')}>
              <span className={p('two grow')}>
                <span className={p('muted')}>{real ? 'Real Money' : 'Practice Money'}</span>
                <span className={p('h1')}>Week of {weekOf()}</span>
              </span>
            </div>
            <div className={p('mk-em')} style={{ paddingTop: 8 }}>
              <p className={p('muted')} style={{ marginTop: 0 }}>
                No agent has traded {real ? 'real money' : 'practice money'} yet. Once one does, this adds up what each made or lost, with fees taken off, next to simply holding
              </p>
              <div className={p('row g8')} style={{ marginTop: 16 }}>
                <Btn kind="white" onClick={() => setAt('acct')}>
                  Choose an Account
                </Btn>
              </div>
            </div>
          </div>
        ) : one ? (
          <div className={p('mk-m')}>
            <div className={p('mk-h')}>
              <span className={p('two grow')}>
                <span className={p('row g8')}>
                  <span className={p('muted')}>{one.n}</span>
                  <button type="button" className={p('mk-star', list.includes(one.s) && 'on')} aria-pressed={list.includes(one.s)} aria-label={`${list.includes(one.s) ? 'Stop watching' : 'Watch'} ${one.n}`} title={list.includes(one.s) ? 'Stop Watching' : 'Watch'} onClick={() => watch(one.s)}>
                    <G d={STAR} s={15} />
                  </button>
                </span>
                <b className={p('mk-big')}>{one.s}</b>
              </span>
            </div>
            <div className={p('gl')}>
              <div className={p('gl-r')}>
                <span className={p('two grow')}>
                  <span>No price to show yet</span>
                  <small className={p('muted')}>Prices, a chart and alerts come from an account you connect. Lobstack never shows a made-up one</small>
                </span>
                <Btn onClick={() => setAt('acct')}>Choose an Account</Btn>
              </div>
            </div>
            {agents(one)}
          </div>
        ) : (
          <div className={p('mk-m')}>
            <div className={p('mk-em')}>
              <div className={p('h1')}>{real ? 'Your Real Account' : 'Practice Money'}</div>
              <p className={p('muted')}>{real ? 'Connect the exchange or broker you already use. Your money stays there, and Lobstack can’t take it out' : 'Practicing needs live prices, and they come from an exchange or broker you connect. None that sends them here is connected yet'}</p>
              <Btn kind="white" style={{ marginTop: 16 }} onClick={() => setAt('acct')}>
                Choose an Account
              </Btn>
            </div>
            {agents()}
          </div>
        )}
        {at === 'acct' || at === 'week' ? null : (
          <aside className={p('mk-r')}>
            <div className={p('mk-t')}>
              <b>{accounts.length > 0 ? 'Read Only' : real ? 'Trade for Real' : 'Practice First'}</b>
              <p className={p('muted')}>{accounts.length > 0 ? `Lobstack reads ${accounts[0]!.broker.name} and can’t place an order there` : 'Connect an exchange or broker you already use. Your money stays there'}</p>
              {choose(one ? [one.k] : ['Crypto', 'Stocks', 'Metals'])}
            </div>
            {one && state.bots.some((b) => !b.archived) ? (
              <Btn
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setMenu({ x: r.left, y: r.bottom + 6 });
                }}
              >
                Ask an Agent About {one.s}
              </Btn>
            ) : null}
          </aside>
        )}
      </div>
      {menu && one ? <Pop at={menu} onClose={() => setMenu(null)} rows={state.bots.filter((b) => !b.archived).slice(0, 12).map((b) => ({ label: b.name, run: () => void actions.openBotWith(b.id, `What moved ${one.n} this week?`) }))} /> : null}
      {asking ? <Connect b={asking} onClose={() => setAsking(null)} /> : null}
    </div>
  );
}

/** What connecting would let agents do. Where Lobstack can't, it says that instead of a button. */
function Connect({ b, onClose }: { b: Broker; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const how = connecting(b, state.catalog);
  const ready = how.can === 'ready';
  const says: ReadonlyArray<readonly ['check' | 'x', string]> = ready
    ? [
        ['check', `Agents you give it to can see your ${b.name} balance and prices`],
        ['x', 'Agents can’t place orders. Lobstack asks for reading only'],
        ['x', `Agents can’t move money out of ${b.name}`],
      ]
    : [
        ['x', 'No agent can see this account'],
        ['x', 'No agent can place an order there'],
      ];
  return createPortal(
    <div
      id="fd-sh"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <div className={p('st-scrim')} onClick={onClose} />
      <div className={p('st-sheet wl-sh ws-sh')} role="dialog" aria-modal="true" aria-label={`Connect ${b.name}`}>
        <div className={p('row g12')}>
          <Mark b={b} size={40} />
          <span className={p('two grow')}>
            <b className={p('wl-st')}>Connect {b.name}</b>
            <small className={p('muted')}>{b.what}</small>
          </span>
          <Btn kind="ghost icon" aria-label="Close" onClick={onClose}>
            <G i="x" s={16} />
          </Btn>
        </div>
        <div className={p('fd-k')}>
          {says.map(([i, t]) => (
            <div key={t}>
              <G i={i} s={15} />
              <span>{t}</span>
            </div>
          ))}
        </div>
        <p className={p('muted')}>{ready ? `You log in at ${b.name}, in your browser` : how.why}</p>
        <div className={p('row g8 wl-ft')}>
          <span className={p('grow')} />
          <Btn kind={ready ? 'ghost' : 'white'} autoFocus={!ready} onClick={onClose}>
            {ready ? 'Cancel' : 'OK'}
          </Btn>
          {ready ? (
            <Btn
              kind="white"
              autoFocus
              onClick={() => {
                onClose();
                actions.setDrawer({ kind: 'connector_add', connectorKind: how.kind });
              }}
            >
              Continue to {b.name}
            </Btn>
          ) : null}
        </div>
      </div>
    </div>,
    stage(),
  );
}

function weekOf(now = new Date()): string {
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const m = (d: Date): string => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${m(monday)} to ${monday.getMonth() === sunday.getMonth() ? sunday.getDate() : m(sunday)}`;
}
