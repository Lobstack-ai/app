import { useEffect, useRef, useState } from 'react';
import type { WebState } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { agentFor, handTo } from '../ask.js';
import { G, p } from '../p.js';
import { Toggle } from '../parts.js';
import { knownAs, SiteMark } from './sites.js';
import type { Web } from './useWeb.js';
import { siteOf, topSites } from './webText.js';

const LOOK = 'lobstack.web.newtab';
const WALLS = { drift: { is: p('wp-drift').slice(2), name: 'Drift' }, dusk: { is: p('wp-dusk').slice(2), name: 'Dusk' }, graphite: { is: p('wp-graphite').slice(2), name: 'Graphite' } };
interface Look {
  wp: 'drift' | 'dusk' | 'graphite';
  wall: boolean;
  clock: boolean;
  stats: boolean;
  sites: boolean;
}
const FIRST: Look = { wp: 'drift', wall: true, clock: true, stats: true, sites: true };
function saved(): Look {
  try {
    const got = JSON.parse(globalThis.localStorage?.getItem(LOOK) ?? '{}') as Partial<Look> & { wall?: unknown };
    // It used to keep the picture's name where the switch is now.
    if (typeof got.wall === 'string') Object.assign(got, { wp: got.wall, wall: true });
    return { ...FIRST, ...got };
  } catch {
    return FIRST;
  }
}

/** A new tab: clean and quiet, on what is really known here. */
export function NewTab({ web, s, agentTabs, go }: { web: Web; s: WebState; agentTabs: number; go: (to: string) => void }): JSX.Element {
  const actions = useActions();
  const bots = useAppState().bots.filter((b) => !b.archived);
  const [look, setLook] = useState(saved);
  const [change, setChange] = useState(false);
  const [q, setQ] = useState('');
  const [sites, setSites] = useState<Array<{ site: string; url: string }>>([]);
  const [now, setNow] = useState(() => new Date());
  const cust = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 5_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => void web.tell('web.history', { limit: 500 }).then((r) => r && setSites(topSites(r.visits, 30).filter((x, i, all) => all.findIndex((y) => knownAs(y.site).name === knownAs(x.site).name) === i).slice(0, 8))), [s.profile]);
  const set = (part: Partial<Look>): void => {
    const next = { ...look, ...part };
    setLook(next);
    try {
      globalThis.localStorage?.setItem(LOOK, JSON.stringify(next));
    } catch {
      // Kept for as long as the window.
    }
  };
  const [clock, half] = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).split(/\s(?=[AP]M)/i);
  const who = agentFor(q || 'research and compare', bots);
  return (
    <div className={p('bpage')}>
      <div
        className={p('nt2', look.wall ? WALLS[look.wp].is : 'plain')}
        onPointerDown={(e) => {
          if (change && !cust.current?.contains(e.target as Node) && !(e.target as Element).closest('[aria-expanded]')) setChange(false);
        }}
      >
        <div className={p('nt2-top')}>
          {look.stats ? (
            <div className={p('nt2-stats')}>
              <div>
                <b className={p('num')}>{s.stopped.toLocaleString()}</b>
                <small>Trackers and ads blocked</small>
              </div>
              <div>
                <b className={p('num')}>{agentTabs}</b>
                <small>Tabs agents are using</small>
              </div>
              <div>
                <b className={p('num')}>0</b>
                <small>Passwords agents have seen</small>
              </div>
            </div>
          ) : (
            <span />
          )}
          {look.clock ? (
            <div className={p('nt2-clock')}>
              <b className={p('num')}>{clock}</b>
              {half ? <small>{half}</small> : null}
            </div>
          ) : null}
        </div>
        <div className={p('nt2-mid')}>
          <form
            className={p('nt2-q')}
            onSubmit={(e) => {
              e.preventDefault();
              if (q.trim()) go(q);
            }}
          >
            <G i="search" s={18} />
            <input autoFocus value={q} placeholder="Search the web, or ask an agent" aria-label="Search or type an address" autoComplete="off" spellCheck={false} onChange={(e) => setQ(e.target.value)} />
            {who ? (
              <button
                type="button"
                className={p('nt2-kbd')}
                title={q.trim() ? `Ask ${who.name} instead` : `Type something, then press here to ask ${who.name}`}
                aria-label={`Ask ${who.name}`}
                onClick={() => q.trim() && void handTo(actions, who.id, q.trim())}
              >
                <BotSigil id={who.id} name={who.name} size={20} />
              </button>
            ) : null}
          </form>
          {look.sites && sites.length > 0 ? (
            <div className={p('nt2-sites')}>
              {sites.map(({ site, url }) => {
                const icon = [...s.tabs, ...s.marks].find((x) => x.icon && siteOf(x.url) === site)?.icon;
                const { name, brand } = knownAs(site);
                return (
                  <button key={site} type="button" className={p('nt2-s')} title={site} onClick={() => go(url)}>
                    <span className={p('nt2-si')}>{brand ? <SiteMark brand={brand} size={22} /> : icon ? <img className="os-webicon" src={icon} alt="" width={22} height={22} draggable={false} /> : <b>{name[0]}</b>}</span>
                    <small className={p('clip')}>{name}</small>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
        <div className={p('nt2-foot')}>
          <small className={p('nt2-cred')}>{look.wall ? `${WALLS[look.wp].name} · from Lobstack Looks` : ''}</small>
          <span className={p('grow')} />
          <button type="button" className={p('nt2-c')} aria-expanded={change} onClick={() => setChange((v) => !v)}>
            <G d="M4 8h9M17 8h3M4 16h3M11 16h9M15 6v4M9 14v4" s={15} />
            <span>Customize</span>
          </button>
        </div>
        {change ? (
          <div className={p('nt2-cust')} role="dialog" aria-label="Customize New Tab" ref={cust} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setChange(false))}>
            <b>New Tab</b>
            {(
              [
                ['wall', 'Background picture'],
                ['clock', 'Clock'],
                ['stats', 'Privacy and agent stats'],
                ['sites', 'Top sites'],
              ] as const
            ).map(([k, label]) => (
              <div key={k} className={p('crow')}>
                <span className={p('grow')}>{label}</span>
                <Toggle label={label} on={look[k]} onChange={(on) => set({ [k]: on })} />
              </div>
            ))}
            <small className={p('muted')}>Background</small>
            <div className={p('nt2-wps')}>
              {(['drift', 'dusk', 'graphite'] as const).map((w) => (
                <button key={w} type="button" className={p('nt2-wp', WALLS[w].is, look.wp === w && 'on')} aria-label={WALLS[w].name} aria-pressed={look.wp === w} onClick={() => set({ wp: w, wall: true })} />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
