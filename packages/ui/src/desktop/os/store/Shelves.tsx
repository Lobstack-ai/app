import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { composeReport, type Id, type LocalDetectView } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { askedFor, type AppItem } from '../../../lib/appsCatalog.js';
import { copyText } from '../../../lib/clipboard.js';
import { openUrl } from '../../../lib/openUrl.js';
import { openSystemSettings } from '../../machine.js';
import { modelOf, paysWith, planWords, startPlan, useModels } from '../../models.js';
import { AstacMark } from '../../code/parts.js';
import { BrandTile, hasBrand } from '../../Brand.js';
import { G, p } from '../../p.js';
import { Btn, Link, Pick } from '../../parts.js';
import type { Here } from './here.js';
import { fits, gb, LANG_BRAND, LOCAL, SHELVES, type Language, type Listing, type Page } from './listings.js';
import { ActButton, Card, Chips, Face, Head, Sec, type Act } from './parts.js';
import { OwnSkill } from './SkillPart.js';
import { CompanyLogo } from '../../CompanyLogo.js';
import { AgentCursors, Colors, Themes, Walls, WidgetCards, WidgetShelf, YourPointer } from '../../custom/Customize.js';
import { Catalog, lookFor, ModelTabs } from './Catalog.js';
import { Hero } from './Hero.js';
import { ShelfStrip, useQuestGo } from './YourShelf.js';

/** The Store's pages of things. */

interface Shared {
  act: (l: Listing) => Act;
  onOpen: (id: string) => void;
  here: Here;
}
interface Sub {
  sub: string;
  onSub: (s: string) => void;
}
const All = ({ onClick }: { onClick: () => void }): JSX.Element => <Link onClick={onClick}>See All</Link>;
export function kindOf(l: Listing, here: Here): string {
  if (!l.model) return l.kind;
  const size = here.sizes[l.model.tag];
  const room = fits(size, here.detect);
  return size ? `${gb(size)}${room ? ` · ${room.words}` : ''}` : l.kind;
}
const Grid = ({ list, act, onOpen, here }: { list: readonly Listing[] } & Shared): JSX.Element => (
  <div className={p('st-grid')}>
    {list.map((l) => (
      <Card key={l.id} l={l} kind={kindOf(l, here)} act={act(l)} onOpen={() => onOpen(l.id)} />
    ))}
  </div>
);
const subsOf = (all: readonly Listing[]): string[] => [...new Set(all.map((l) => l.sub))];

/* ---- discover ---- */

export function Discover({ go, ...x }: Shared & { go: (page: Page, sub?: string) => void }): JSX.Element {
  const quest = useQuestGo(go);
  const state = useAppState();
  const { all } = x.here;
  const get = (...ids: string[]): Listing[] => ids.map((id) => all.find((l) => l.id === id)).filter((l) => l !== undefined);
  const faces = (list: readonly Listing[]): ReactNode => (
    <span className={p('st-stm')}>
      {list.slice(0, 3).map((l) => (
        <Face key={l.id} mark={l.mark} size={36} name={l.name} />
      ))}
    </span>
  );
  const apps = all.filter((l) => l.shelf === 'apps' && !l.cannot);
  /* What the agents here say their jobs need comes first, with whose it is. */
  const needed = askedFor({ apps: all.flatMap((l): AppItem[] => (l.app ? [l.app] : [])), bots: state.bots, catalog: state.catalog });
  const wanted = apps.filter((l) => !l.have && needed.items.some((n) => n.key === l.app!.key));
  const popular = [...wanted, ...['app:github', 'app:slack', 'app:notion-hosted', 'app:linear-hosted', 'app:stripe-hosted', 'app:zapier'].flatMap((id) => apps.filter((l) => l.id === id)), ...apps].filter((l, i, list) => list.indexOf(l) === i);
  const story = (title: string, line: string, back: string, run: () => void, marks: readonly Listing[]): JSX.Element => (
    <button key={title} type="button" className={`${p('st-story')} os-story`} style={{ '--pic': `url("${back}")` } as CSSProperties} onClick={run}>
      <span className={p('st-sty')}>
        <b>{title}</b>
        <span>{line}</span>
      </span>
      {faces(marks)}
    </button>
  );
  const models = all.filter((l) => l.model && LOCAL.some((m) => m.tag === l.model!.tag) && fits(x.here.sizes[l.model.tag], x.here.detect)?.ok !== false);
  useEffect(x.here.weigh, [x.here.weigh]);
  return (
    <>
      <Hero go={go} />
      <ShelfStrip onOpen={() => go('shelf')} onGo={quest} />
      <Sec title="New Agents" end={<All onClick={() => go('agents')} />}>
        <Grid list={get('astac:front-desk', 'astac:cash-guard', 'astac:watchtower', 'astac:proposal-room', 'astac:release-captain', 'astac:smith', 'astac:coach')} {...x} />
      </Sec>
      <Sec title="Widgets for Your Desktop" end={<All onClick={() => go('looks', 'Widgets')} />}>
        <WidgetCards ids={['ask', 'next', 'spend']} />
      </Sec>
      <Sec title="Worth a Look">
        <div className={p('st-stories')}>
          {story('Why agents here ask first', 'Paying, sending and deleting always wait for your yes', '/desktop/drift-dark.webp', () => x.onOpen('agent:ledger'), get('agent:ledger', 'agent:help-desk', 'agent:pipeline'))}
          {story('Good answers, no internet', 'Models that run on this computer for free', '/walls/deep-water-s.webp', () => go('models', 'On This Computer'), all.filter((l) => l.model).slice(0, 5).filter((l, i, a) => a.findIndex((y) => y.maker === l.maker) === i))}
          {story('Your apps, agents beside them', 'Apps your agents can read and draft in. Sending asks you', '/walls/copper-city-s.webp', () => go('apps'), popular)}
        </div>
      </Sec>
      {wanted.length > 0 ? (
        <Sec title="Apps Your Agents Could Use" end={<All onClick={() => go('apps')} />}>
          <Grid list={wanted.slice(0, 6)} {...x} />
        </Sec>
      ) : null}
      <Sec title="Apps You May Already Use" end={<All onClick={() => go('apps')} />}>
        <Grid list={popular.filter((l) => !wanted.includes(l)).slice(0, 9)} {...x} />
      </Sec>
      <Sec title="Agents for Running a Business" end={<All onClick={() => go('agents')} />}>
        <Grid list={get('agent:collections', 'agent:help-desk', 'agent:people-ops', 'agent:pipeline', 'agent:launch-distributor', 'agent:standup').slice(0, 6)} {...x} />
      </Sec>
      <Sec title="Models That Fit This Computer" end={<All onClick={() => go('models', 'On This Computer')} />}>
        <Grid list={models.slice(0, 4)} {...x} />
      </Sec>
      {all.some((l) => l.shelf === 'skills' && !l.have) ? (
        <Sec title="Playbooks" end={<All onClick={() => go('skills')} />}>
          <Grid list={all.filter((l) => l.shelf === 'skills' && !l.have).slice(0, 6)} {...x} />
        </Sec>
      ) : null}
    </>
  );
}

/* ---- a shelf, by kind ---- */

export function ShelfPage({ s, all, sub, onSub, onTelegram, ...x }: { s: 'agents' | 'apps'; all: readonly Listing[]; onTelegram?: () => void } & Sub & Shared): JSX.Element {
  const subs = subsOf(all);
  const custom = all.filter((l) => l.app?.entry.custom);
  const shown = all.filter((l) => !l.app?.entry.custom);
  return (
    <>
      <Head title={SHELVES[s].name}>{SHELVES[s].line}</Head>
      <Chips all={['All', ...subs]} on={sub} onPick={onSub} />
      {sub !== 'All' ? (
        <Grid list={all.filter((l) => l.sub === sub)} {...x} />
      ) : s === 'agents' ? (
        <Grid list={shown} {...x} />
      ) : (
        <>
          {subs.map((c) => {
            const list = shown.filter((l) => l.sub === c);
            return list.length > 0 ? (
              <Sec key={c} title={c} end={list.length > 6 ? <All onClick={() => onSub(c)} /> : null}>
                <Grid list={list.slice(0, 6)} {...x} />
              </Sec>
            ) : null;
          })}
          <Sec title="Something Else">
            <div className={p('gl')}>
              {custom.map((l) => (
                <div key={l.id} className={p('gl-r')}>
                  <Face mark={l.mark} size={32} name={l.name} />
                  <span className={p('two grow')}>
                    <span>{l.name}</span>
                    <small className={p('muted')}>{l.line}</small>
                  </span>
                  <Btn onClick={() => (l.have ? x.onOpen(l.id) : x.act(l).run?.())}>{l.have ? 'Open' : 'Connect It'}</Btn>
                </div>
              ))}
              {onTelegram ? (
                <div className={p('gl-r')}>
                  <BrandTile k="telegram" size={32} />
                  <span className={p('two grow')}>
                    <span>Answer from Telegram</span>
                    <small className={p('muted')}>Approve and Decline buttons under each question, in a chat of your own</small>
                  </span>
                  <Btn onClick={onTelegram}>Set It Up</Btn>
                </div>
              ) : null}
            </div>
          </Sec>
        </>
      )}
    </>
  );
}

export function Found({ q, found, ...x }: { q: string; found: readonly Listing[] } & Shared): JSX.Element {
  const shelves = [...new Set(found.map((l) => l.shelf))];
  return (
    <>
      <Head title={`${found.length} For “${q}”`}>{found.length === 0 ? 'Nothing like that yet. Try fewer words, or what it does' : null}</Head>
      {shelves.map((s) => (
        <Sec key={s} title={SHELVES[s].name}>
          <Grid list={found.filter((l) => l.shelf === s).slice(0, 24)} {...x} />
        </Sec>
      ))}
    </>
  );
}

/* ---- services ---- */

export function Services({ all, sub, onSub, ...x }: { all: readonly Listing[] } & Sub & Shared): JSX.Element {
  const { here } = x;
  const [words, setWords] = useState('');
  useEffect(() => {
    if (here.services === null) here.askServices('');
  }, [here.services, here.askServices]);
  const shown = all.filter((l) => sub === 'All' || l.sub === sub);
  return (
    <>
      <Head title="Services">{SHELVES.services.line}</Head>
      <form
        className={p('wn-q')}
        onSubmit={(e) => {
          e.preventDefault();
          here.askServices(words.trim());
        }}
      >
        <G i="search" s={16} />
        <input value={words} placeholder="What should an agent be able to buy?" aria-label="Find a service" autoComplete="off" onChange={(e) => setWords(e.target.value)} />
      </form>
      <Chips all={['All', 'Data', 'Tools']} on={sub} onPick={onSub} />
      {here.services === null ? (
        <p className={p('muted')}>Asking who sells by the call…</p>
      ) : here.servicesOff ? (
        <div className={p('wn-e')}>
          <b>The list of services isn’t answering</b>
          <p className={p('muted')}>{here.servicesOff}</p>
          <Btn onClick={() => here.askServices(words.trim())}>Try Again</Btn>
        </div>
      ) : shown.length === 0 ? (
        <p className={p('muted')}>Nothing like that yet</p>
      ) : (
        <Grid list={shown} {...x} />
      )}
      <small className={p('muted wn-n')}>Listed by the people who run them, in the public x402 directory. Lobstack hasn’t tested them. Agents pay with test money for now, so the ones that take test money come first</small>
    </>
  );
}

/* ---- models ---- */

export function Models({ all, sub, onSub, ...x }: { all: readonly Listing[] } & Sub & Shared): JSX.Element {
  const v = useModels();
  return (
    <>
      <Head title="Models">{SHELVES.models.line}</Head>
      <ModelTabs on={sub} onPick={onSub} />
      {sub === 'On This Computer' || sub === 'Your Plans' ? <MyModels all={all} sub={sub} {...x} /> : <Catalog onOpen={x.onOpen} onPlans={() => onSub('Your Plans')} />}
      {sub === 'Your Plans' && v && v.sellers.length > 0 ? (
        <Sec title="Companies You Added a Key For">
          <div className={p('st-grid')}>
            {v.sellers.map((s) => (
              <button key={s.id} type="button" className={`${p('st-card')} os-mcard`} onClick={() => (lookFor({ seller: s.id }), onSub('Every Model'))}>
                <CompanyLogo id={s.id} name={s.name} size={44} />
                <span className={p('st-cb')}>
                  <b className={p('clip')}>{s.name}</b>
                  <small className={p(s.problem ? 'mk-warn clip' : 'muted clip')}>{s.problem ?? `${s.models} models agents can use`}</small>
                </span>
              </button>
            ))}
          </div>
        </Sec>
      ) : null}
    </>
  );
}
function MyModels({ all, sub, ...x }: { all: readonly Listing[]; sub: string } & Shared): JSX.Element {
  const { here } = x;
  const actions = useActions();
  const v = useModels();
  const [by, setBy] = useState('All');
  useEffect(here.weigh, [here.weigh]);
  const d = here.detect;
  const order = (l: Listing): number => {
    const f = fits(here.sizes[l.model!.tag], d);
    return l.have ? 0 : !f ? 2 : !f.ok ? 4 : f.tight ? 3 : 1;
  };
  const local = all.filter((l) => by === 'All' || l.maker === by).sort((a, b) => order(a) - order(b));
  const gpu = d?.hardware.gpus[0];
  const cloud = sub === 'Your Plans';
  return (
    <>
      {cloud ? null : (
        <div className={p('mq-bar')}>
          <span className={p('row g8')}>
            <small className={p('muted')}>This computer</small>
            <span>{d ? `${Math.round(d.hardware.ramMb / 1024)} GB${gpu ? ` · ${gpu.name}` : ''}` : 'Reading…'}</span>
          </span>
          <span className={p('row g8')}>
            <small className={p('muted')}>Made by</small>
            <Pick label="Made by" value={by} options={['All', ...new Set(all.map((l) => l.maker!))].map((m) => [m, m] as const)} onPick={setBy} />
          </span>
          <span className={p('grow')} />
          <small className={p('muted mq-how')}>
            <G i="chip" s={14} />
            <span>{d?.ollama.running ? `Runs with Ollama ${d.ollama.version ?? ''}` : 'Needs Ollama, a free app'}</span>
          </small>
        </div>
      )}
      {cloud ? null : (
        <Sec title="Runs on This Computer">{local.length > 0 ? <Grid list={local} {...x} /> : <p className={p('muted')}>Nothing by that maker here yet</p>}</Sec>
      )}
      {cloud ? (
        <Sec title="Plans You Can Use" end={<Link onClick={() => actions.store.openSettings('runtime')}>Manage Plans</Link>}>
          {v ? (
            <div className={p('st-grid')}>
              {v.plans.map((pl) => {
                const w = planWords(pl.id);
                const count = v.models.filter((m) => m.maker === v.makers.find((k) => k.plan === pl.id)?.id).length;
                return (
                  <div key={pl.id} className={p('st-card')}>
                    <CompanyLogo id={w.brand} name={w.name} size={48} />
                    <span className={p('st-cb')}>
                      <b className={p('clip')}>{w.name}</b>
                      <small className={p('muted clip')}>{w.models}</small>
                      <small className={p('st-meta clip')}>
                        <span className={p('mq-f num')}>{pl.on ? (pl.plan ?? 'Logged in') : pl.credits ? 'Credits' : 'Your own plan'}</span>
                        {count > 0 ? <span className={p('muted clip')}>{count === 1 ? '1 model' : `${count} models`}</span> : null}
                      </small>
                    </span>
                    <ActButton name={w.name} act={pl.on ? { label: 'Installed', done: true } : { label: 'Log In', run: () => (startPlan(pl.id), actions.store.openSettings('runtime')) }} />
                  </div>
                );
              })}
            </div>
          ) : (
            <p className={p('muted')}>Reading your plans…</p>
          )}
          {v ? (
            <small className={p('muted')} style={{ display: 'block', marginTop: 12 }}>
              New agents use {modelOf(v, v.default).name}. {paysWith(modelOf(v, v.default))}
            </small>
          ) : null}
        </Sec>
      ) : null}
    </>
  );
}

/* ---- packages ---- */

export function Packages({ all, sub, onSub, ...x }: { all: readonly Listing[] } & Sub & Shared): JSX.Element {
  const langs = ['Astac', ...(Object.keys(LANG_BRAND) as Language[])] as const;
  /* An agent written in Astac is on the Agents shelf, and here too: it is a program you can open and change. */
  const of = (l: string): Listing[] => all.filter((y) => (l === 'Astac' ? y.program : y.sub === l)).sort((a, b) => Number(!a.program?.library) - Number(!b.program?.library));
  const logo = (l: string, size: number): JSX.Element => (l === 'Astac' ? <AstacMark size={size} /> : <BrandTile k={LANG_BRAND[l as Language]} size={size} />);
  return (
    <>
      <Head title="Packages">{SHELVES.lob.line}</Head>
      <div className={p('mq-bar')}>
        <div className={p('st-chips')} style={{ margin: 0 }}>
          {(['All', ...langs] as const).map((l) => (
            <button key={l} type="button" className={p('st-chip mq-lc', sub === l && 'on')} aria-pressed={sub === l} onClick={() => onSub(l)}>
              {l === 'All' ? null : logo(l, 16)}
              <span>{l === 'All' ? 'All Languages' : l}</span>
            </button>
          ))}
        </div>
        <span className={p('grow')} />
      </div>
      {sub === 'All' ? (
        langs.map((l) => (
          <Sec
            key={l}
            title={
              <span className={p('mq-lh')}>
                {logo(l, 22)}
                <b>{l}</b>
              </span>
            }
            end={<All onClick={() => onSub(l)} />}
          >
            <Grid list={of(l).slice(0, l === 'Astac' ? 6 : 3)} {...x} />
          </Sec>
        ))
      ) : (
        <Grid list={of(sub)} {...x} />
      )}
    </>
  );
}

/* ---- knowledge, looks, hardware ---- */

export function Knowledge({ all, sub, onSub, onOwn, ...x }: { all: readonly Listing[]; onOwn: () => void } & Sub & Shared): JSX.Element {
  const subs = subsOf(all);
  return (
    <>
      <Head title="Knowledge">{SHELVES.skills.line}</Head>
      <Chips all={['All', ...subs]} on={sub} onPick={onSub} />
      {x.here.library === null ? <p className={p('muted')}>Reading the library…</p> : null}
      {sub === 'All' || sub === 'Yours' ? (
        <div className={p('gl')} style={{ marginBottom: 20 }}>
          <div className={p('gl-r')}>
            <G i="edit" s={18} />
            <span className={p('two grow')}>
              <span>Your own way of working</span>
              <small className={p('muted')}>Write one, or drop in a SKILL.md. It’s plain words, and it stays on this computer</small>
            </span>
            <Btn onClick={onOwn}>Add Your Own</Btn>
          </div>
        </div>
      ) : null}
      <Grid list={all.filter((l) => sub === 'All' || l.sub === sub)} {...x} />
    </>
  );
}
export const OwnPage = ({ onMade }: { onMade: (id: Id) => void }): JSX.Element => (
  <>
    <Head title="Add Your Own">A playbook is one page of plain words: what to do, and when. Agents you give it to follow it</Head>
    <OwnSkill onMade={(s) => onMade(s.id)} />
  </>
);
const PARTS = ['Themes', 'Wallpapers', 'Widgets', 'Colors', 'Agent Cursors', 'Your Pointer'] as const;
export function Customize({ sub, onSub }: Sub): JSX.Element {
  const actions = useActions();
  const on = sub === 'All' ? 'Themes' : sub;
  return (
    <>
      <Head title="Customize">{SHELVES.looks.line}</Head>
      <Chips all={PARTS} on={on} onPick={onSub} />
      {on === 'Wallpapers' ? <Walls /> : on === 'Widgets' ? <WidgetShelf /> : on === 'Colors' ? <Colors /> : on === 'Agent Cursors' ? <AgentCursors /> : on === 'Your Pointer' ? <YourPointer /> : <Themes />}
      <small className={p('muted wn-n')}>
        Light or dark, the dock and the lock screen are in <Link onClick={() => actions.store.openSettings('general')}>Settings</Link>
      </small>
    </>
  );
}
export function Hardware({ detect }: { detect: LocalDetectView | null }): JSX.Element {
  const actions = useActions();
  const windows = detect?.hardware.platform === 'win32';
  const mac = detect?.hardware.platform === 'darwin';
  return (
    <>
      <Head title="Hardware">{SHELVES.drivers.line}</Head>
      <div className={p('gl')}>
        {(detect?.hardware.gpus ?? []).map((g) => (
          <div key={g.name} className={p('gl-r')}>
            {hasBrand(g.vendor) ? <BrandTile k={g.vendor} size={36} /> : <G d={SHELVES.drivers.icon} s={18} />}
            <span className={p('two grow')}>
              <span>{g.name}</span>
              <small className={p('muted')}>{[g.memoryMb ? `${Math.round(g.memoryMb / 1024)} GB of its own memory` : null, g.driver ? `Driver ${g.driver}` : null].filter(Boolean).join(' · ') || 'Working'}</small>
            </span>
            <span className={p('st-have muted')}>
              <G i="check" s={14} />
              <span>Working</span>
            </span>
          </div>
        ))}
        <div className={p('gl-r')}>
          <G d={SHELVES.drivers.icon} s={18} />
          <span className={p('two grow')}>
            <span>Drivers for this computer</span>
            <small className={p('muted')}>{windows ? 'Windows gets and signs them, and keeps them up to date' : mac ? 'They come with macOS, and update with it' : 'Your system’s own updates bring them'}</small>
          </span>
          <Btn onClick={() => void openSystemSettings(actions, 'display')}>Open System Settings</Btn>
        </div>
      </div>
      <small className={p('muted wn-n')}>Lobstack installs no drivers of its own, so nothing here can break your hardware</small>
    </>
  );
}

/* ---- yours ---- */

export function Installed({ all, act, onOpen, here, onRemove }: { all: readonly Listing[]; onRemove: (id: string) => void } & Shared): JSX.Element {
  return (
    <>
      <Head title="Installed">{all.length === 1 ? '1 thing on this computer. ' : `${all.length} things on this computer. `}Uninstalling takes away an agent’s access to it in the same step</Head>
      {all.length === 0 ? (
        <p className={p('muted')}>What you get here shows on this page</p>
      ) : (
        <div className={p('st-list')}>
          {all.map((l) => {
            const a = act(l);
            return (
              <div key={l.id} className={p('st-li')} role="button" tabIndex={0} onClick={(e) => !(e.target as Element).closest('button') && onOpen(l.id)} onKeyDown={(e) => e.target === e.currentTarget && e.key === 'Enter' && onOpen(l.id)}>
                <Face mark={l.mark} size={36} name={l.name} />
                <span className={p('two grow')}>
                  <b>{l.name}</b>
                  <small className={p(l.bad ? 'mk-warn' : 'muted')}>{l.bad ? 'It isn’t working' : `${SHELVES[l.shelf].name} · ${l.kind}`}</small>
                </span>
                {l.model && here.sizes[l.model.tag] ? <small className={p('muted num')}>{gb(here.sizes[l.model.tag]!)}</small> : null}
                <ActButton act={a} name={l.name} />
                <Btn kind="ghost sm" onClick={() => onRemove(l.id)}>
                  {l.service ? 'Take It Back' : l.app ? 'Disconnect' : 'Uninstall'}
                </Btn>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

/* ---- publishing ---- */

const WHAT = ['Agents', 'Astac Programs', 'Apps', 'Robotics', 'Models', 'Packages', 'Knowledge', 'Wallpapers and Themes', 'Hardware'] as const;
/** An application, read by a person at Lobstack. It goes the way a problem report does, with nothing about this computer but its version. */
export function Publish(): JSX.Element {
  const actions = useActions();
  const [name, setName] = useState('');
  const [site, setSite] = useState('');
  const [mail, setMail] = useState('');
  const [what, setWhat] = useState<readonly string[]>([]);
  const [about, setAbout] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [off, setOff] = useState(false);
  const ready = name.trim() && about.trim().length > 9 && what.length > 0 && /^\S+@\S+\.\S+$/.test(mail.trim());
  const send = async (): Promise<void> => {
    setBusy(true);
    const words = [`Name: ${name.trim()}`, `Website: ${site.trim() || 'None'}`, `Publishing: ${what.join(', ')}`, '', about.trim()].join('\n');
    const base = await actions.ask('report.prepare', { kind: 'other', what: `Store application: ${name.trim()}`, message: 'Publish on the Store' });
    if (base && !base.canSend) setOff(true);
    const r = base?.canSend ? await actions.ask('report.send', { payload: composeReport({ ...base.base, log: [], logNote: 'Not sent with an application' }, { note: words, contact: mail.trim() }) }) : null;
    setBusy(false);
    if (r) setSent(r.id);
  };
  return (
    <>
      <Head title="Publish on the Store">Every publisher applies first, whether its listing is free or paid. A person at Lobstack reads every application. If your app is already listed here, applying claims the listing: your own icon, name and description replace ours.</Head>
      <div className={p('st-dcols')}>
        <div className={p('st-dl')}>
          {sent ? (
            <section className={p('st-box')}>
              <div className={p('st-bh')}>
                <b>Your Application Is In</b>
              </div>
              <p className={p('muted')}>We’ll email you at {mail.trim()}. Its number is {sent}.</p>
              <Btn onClick={() => void copyText(sent).then((ok) => ok && actions.store.toast('info', 'Copied'))}>Copy the Number</Btn>
            </section>
          ) : (
            <form
              className={p('st-box st-form')}
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                if (ready) void send();
              }}
            >
              <label className={p('fld')}>
                <span>Your name or company</span>
                <input value={name} required placeholder="Northwind Studio" onChange={(e) => setName(e.target.value)} />
              </label>
              <label className={p('fld')}>
                <span>Website</span>
                <input value={site} placeholder="northwind.example" onChange={(e) => setSite(e.target.value)} />
              </label>
              <label className={p('fld')}>
                <span>Email, for our answer</span>
                <input type="email" value={mail} required placeholder="you@northwind.example" onChange={(e) => setMail(e.target.value)} />
              </label>
              <div className={p('fld')}>
                <span>What you want to publish</span>
                <div className={p('st-chips')}>
                  {WHAT.map((w) => {
                    const on = what.includes(w);
                    return (
                      <button key={w} type="button" className={p('st-chip', on && 'on')} aria-pressed={on} onClick={() => setWhat(on ? what.filter((x) => x !== w) : [...what, w])}>
                        {w}
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className={p('fld')}>
                <span>Tell us about it</span>
                <textarea rows={4} value={about} placeholder="What it does, who it’s for, and what it needs to touch" onChange={(e) => setAbout(e.target.value)} />
              </label>
              <div className={p('row g8')}>
                <small className={p(off ? 'errt grow' : 'muted grow')}>{off ? 'This computer can’t reach Lobstack right now. Nothing was sent' : 'Only what you type here is sent, with this app’s version'}</small>
                <Btn kind="white" type="submit" disabled={!ready || busy}>
                  {busy ? 'Sending…' : 'Send Application'}
                </Btn>
              </div>
            </form>
          )}
        </div>
        <div className={p('st-dr')}>
          <section className={p('st-box')}>
            <div className={p('st-bh')}>
              <b>How Listings Are Checked</b>
            </div>
            {(
              [
                ['Checked', 'The Astac checker and a malware scan, on every upload'],
                ['Reviewed', 'A person looks too. Needed for anything that can pay or send'],
                ['Lobstack', 'Made by us'],
              ] as const
            ).map(([k, t]) => (
              <div key={k} className={p('st-lv')}>
                <span className={p('st-lvl', { Checked: '', Reviewed: 'st-lvl-reviewed', Lobstack: 'st-lvl-lobstack' }[k])}>{k}</span>
                <span className={p('muted')}>{t}</span>
              </div>
            ))}
          </section>
          <section className={p('st-box')}>
            <div className={p('st-bh')}>
              <b>The Rules</b>
            </div>
            <p className={p('muted')}>Every listing shows what it can touch. An update can’t ask for more without the person’s yes. Agents written in Astac show their source.</p>
          </section>
        </div>
      </div>
    </>
  );
}

/* ---- answering from Telegram ---- */

export function TelegramPage({ onApp, has }: { onApp: () => void; has: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => void actions.phone('phone.status', {}), [actions]);
  const t = state.phone?.telegram ?? null;
  const pair = t?.pairing && Date.parse(t.pairing.expiresAt) > now ? t.pairing : null;
  useEffect(() => {
    if (!pair) return undefined;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [pair !== null]);
  const connect = async (value: string): Promise<void> => {
    setBusy(true);
    const ok = await actions.phone('phone.telegramConnect', { token: value });
    setBusy(false);
    if (ok) setToken('');
  };
  const left = pair ? Math.max(0, Math.round((Date.parse(pair.expiresAt) - now) / 1000)) : 0;
  return (
    <>
      <Head title="Answer from Telegram">Approve and Decline under each question, in a private chat of your own. Payments show there too, but you approve them here</Head>
      {!state.phone ? (
        <p className={p('muted')}>Reading…</p>
      ) : !t ? (
        <div className={p('gl')}>
          <div className={p('gl-r')}>
            <BrandTile k="telegram" size={36} />
            <span className={p('two grow')}>
              <span>Log in to Lobstack first</span>
              <small className={p('muted')}>Answers from Telegram travel through your Lobstack account</small>
            </span>
            <Btn onClick={() => actions.store.openSettings('devices')}>Open Settings</Btn>
          </div>
        </div>
      ) : (
        <div className={p('gl')}>
          {t.problem ? (
            <div className={p('gl-r')} role="status">
              <G i="warn" s={18} />
              <span className={p('grow')}>{t.problem}</span>
            </div>
          ) : null}
          {t.chat ? (
            <div className={p('gl-r')}>
              <BrandTile k="telegram" size={36} />
              <span className={p('two grow')}>
                <span>
                  {t.bot ?? 'Telegram'} · {t.chat.name}
                </span>
                <small className={p('muted')}>Answered by {t.chat.person}, and nobody else in the chat can</small>
              </span>
              <Btn disabled={busy || pair !== null} onClick={() => void connect('')}>
                Pair Another Chat
              </Btn>
            </div>
          ) : null}
          {pair ? (
            <div className={p('gl-r')}>
              <span className={p('two grow')}>
                <span>Send this code to {t.bot ?? 'your chat'}</span>
                <b className={`${p('num')} os-code`} aria-label={`Code ${pair.code.split('').join(' ')}`}>
                  {pair.code}
                </b>
                <small className={p('muted')}>
                  Open the chat and press Start, and the code goes with it. In a group, send /start {pair.code}. It works for {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
                </small>
              </span>
              <Btn kind="ghost" onClick={() => void actions.phone('phone.telegramCancel', {})}>
                Cancel
              </Btn>
              <Btn onClick={() => void openUrl(pair.link)}>Open the Chat</Btn>
            </div>
          ) : !t.chat && t.bot ? (
            <div className={p('gl-r')}>
              <BrandTile k="telegram" size={36} />
              <span className={p('two grow')}>
                <span>Pair a chat with {t.bot}</span>
                <small className={p('muted')}>Only the person who pairs it can answer</small>
              </span>
              <Btn kind="white" disabled={busy} onClick={() => void connect('')}>
                Pair a Chat
              </Btn>
            </div>
          ) : !t.chat ? (
            <form
              className={p('gl-r')}
              onSubmit={(e) => {
                e.preventDefault();
                if (token.trim()) void connect(token);
              }}
            >
              <span className={p('two')}>
                <span>The key from Telegram</span>
                <small className={p('muted')}>In Telegram, send /newbot to @BotFather. Paste the key it gives you</small>
              </span>
              <input className="os-grow" type="password" aria-label="The key from Telegram" autoComplete="new-password" spellCheck={false} placeholder="123456789:AA…" value={token} disabled={busy} onChange={(e) => setToken(e.target.value)} />
              <Btn kind="white" type="submit" disabled={busy || !token.trim()}>
                {busy ? 'Connecting…' : 'Connect'}
              </Btn>
            </form>
          ) : null}
          {t.bot || t.chat ? (
            <div className={p('gl-r')}>
              <span className={p('two grow')}>
                <span>{sure ? 'Turn it off?' : 'Stop answering from Telegram'}</span>
                <small className={p('muted')}>{sure ? 'Questions stop going there now, buttons already sent stop working, and its key is forgotten' : 'You can set it up again any time'}</small>
              </span>
              {sure ? (
                <Btn kind="ghost" onClick={() => setSure(false)}>
                  Keep It
                </Btn>
              ) : null}
              <Btn onClick={() => (sure ? (setSure(false), void actions.phone('phone.telegramRemove', {})) : setSure(true))}>Turn It Off</Btn>
            </div>
          ) : null}
        </div>
      )}
      {has ? (
        <small className={p('muted wn-n')}>
          This is for answering agents. For agents that read chats, <Link onClick={onApp}>get Telegram as an app</Link>
        </small>
      ) : null}
    </>
  );
}
