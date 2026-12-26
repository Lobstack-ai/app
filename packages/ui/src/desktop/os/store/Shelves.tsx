import { useEffect, useState, type ReactNode } from 'react';
import { BOT_TEMPLATES, composeReport, type Id, type LocalDetectView } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { askedFor, type AppItem } from '../../../lib/appsCatalog.js';
import { BotSigil } from '../../../components/Sigil.js';
import { copyText } from '../../../lib/clipboard.js';
import { openUrl } from '../../../lib/openUrl.js';
import { openSystemSettings } from '../../machine.js';
import { modelOf, paysWith, planWords, startPlan, useModels } from '../../models.js';
import { BrandTile, hasBrand } from '../../Brand.js';
import { G, p } from '../../p.js';
import { Btn, Link, Pick } from '../../parts.js';
import type { Here } from './here.js';
import { fits, gb, LANG_BRAND, LOCAL, SHELVES, type Language, type Listing, type Page } from './listings.js';
import { ActButton, Card, Chips, Face, Head, Sec, type Act } from './parts.js';
import { OwnSkill } from './SkillPart.js';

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

export function Discover({ go, ...x }: Shared & { go: (page: Page, id?: string) => void }): JSX.Element {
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
  const story = (i: number, title: string, line: string, run: () => void, marks: readonly Listing[]): JSX.Element => (
    <button key={title} type="button" className={p('st-story', ['st-story-0', 'st-story-1', 'st-story-2'][i])} style={{ backgroundImage: `url("/desktop/drift-${i === 1 ? 'light' : 'dark'}.webp")` }} onClick={run}>
      <span className={p('st-sty')}>
        <small>Story</small>
        <b>{title}</b>
        <span>{line}</span>
      </span>
      {faces(marks)}
    </button>
  );
  const heroAt = BOT_TEMPLATES.find((t) => t.id === 'ledger')!;
  const models = all.filter((l) => l.model && LOCAL.some((m) => m.tag === l.model!.tag) && fits(x.here.sizes[l.model.tag], x.here.detect)?.ok !== false);
  useEffect(x.here.weigh, [x.here.weigh]);
  return (
    <>
      <div className={p('st-hero')} onClick={(e) => !(e.target as Element).closest('button') && x.onOpen('agent:ledger')}>
        <div className={p('st-hero-t')}>
          <small>Agent · Made by Lobstack</small>
          <div className={p('st-hero-h')}>Your books, kept while you work</div>
          <p>{heroAt.blurb}</p>
          <div className={p('row g8')}>
            <Btn kind="white" onClick={() => x.onOpen('agent:ledger')}>
              See What It Can Touch
            </Btn>
          </div>
        </div>
        <div className={p('st-hero-card')} aria-hidden="true">
          <div className={p('row g8')}>
            <BotSigil id="ledger" name="Ledger" size={28} avatar="stock:eyeshade" />
            <b>Ledger</b>
            <small className={p('muted')}>asks you</small>
          </div>
          <div className={p('st-hc-q')}>Pay this invoice?</div>
          <div className={p('row g8')}>
            <span className={p('btn gold sm')}>Approve</span>
            <span className={p('btn subtle sm')}>Decline</span>
          </div>
        </div>
      </div>
      <Sec title="Worth a Look">
        <div className={p('st-stories')}>
          {story(0, 'Why agents here ask first', 'Paying, sending and deleting always wait for your yes', () => go('agents', 'agent:ledger'), get('agent:ledger', 'agent:help-desk', 'agent:pipeline'))}
          {story(1, 'Good answers, no internet', 'Models that run on this computer for free', () => go('models'), all.filter((l) => l.model).slice(0, 5).filter((l, i, a) => a.findIndex((y) => y.maker === l.maker) === i))}
          {story(2, 'Your apps, agents beside them', 'Apps your agents can read and draft in. Sending asks you', () => go('apps'), popular)}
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
      <Sec title="Models That Fit This Computer" end={<All onClick={() => go('models')} />}>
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
      <small className={p('muted wn-n')}>Listed by the people who run them, in the public x402 directory. Lobstack hasn’t tested them, and agents pay with test money until Wallet leaves the test network</small>
    </>
  );
}

/* ---- models ---- */

export function Models({ all, sub, onSub, ...x }: { all: readonly Listing[] } & Sub & Shared): JSX.Element {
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
  const local = all.filter((l) => (sub === 'All' || sub === 'Runs on This Computer' || l.sub === sub) && (by === 'All' || l.maker === by)).sort((a, b) => order(a) - order(b));
  const gpu = d?.hardware.gpus[0];
  const cloud = sub === 'All' || sub === 'Cloud';
  return (
    <>
      <Head title="Models">{SHELVES.models.line}</Head>
      <Chips all={['All', 'Runs on This Computer', 'Small', 'Cloud']} on={sub} onPick={onSub} />
      {sub === 'Cloud' ? null : (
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
      {sub === 'Cloud' ? null : (
        <Sec title="Runs on This Computer">{local.length > 0 ? <Grid list={local} {...x} /> : <p className={p('muted')}>Nothing by that maker here yet</p>}</Sec>
      )}
      {cloud && by === 'All' ? (
        <Sec title="Cloud" end={<Link onClick={() => actions.store.openSettings('runtime')}>Manage Plans</Link>}>
          {v ? (
            <div className={p('st-grid')}>
              {v.plans.map((pl) => {
                const w = planWords(pl.id);
                const count = v.models.filter((m) => m.maker === v.makers.find((k) => k.plan === pl.id)?.id).length;
                return (
                  <div key={pl.id} className={p('st-card')}>
                    <BrandTile k={w.brand} size={48} />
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
  const langs = Object.keys(LANG_BRAND) as Language[];
  return (
    <>
      <Head title="Packages">{SHELVES.lob.line}</Head>
      <div className={p('mq-bar')}>
        <div className={p('st-chips')} style={{ margin: 0 }}>
          {(['All', ...langs] as const).map((l) => (
            <button key={l} type="button" className={p('st-chip mq-lc', sub === l && 'on')} aria-pressed={sub === l} onClick={() => onSub(l)}>
              {l === 'All' ? null : <BrandTile k={LANG_BRAND[l]} size={16} />}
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
                <BrandTile k={LANG_BRAND[l]} size={22} />
                <b>{l}</b>
              </span>
            }
            end={<All onClick={() => onSub(l)} />}
          >
            <Grid list={all.filter((y) => y.sub === l).slice(0, 3)} {...x} />
          </Sec>
        ))
      ) : (
        <Grid list={all.filter((l) => l.sub === sub)} {...x} />
      )}
    </>
  );
}

/* ---- windows apps ---- */

type How = 'app' | 'web' | 'run' | 'part' | 'no';
const HOW: Record<How, readonly [string, 'ok' | 'mid' | 'no']> = { app: ['Has Its Own Version', 'ok'], web: ['Opens on the Web', 'ok'], run: ['Should Run', 'ok'], part: ['Some Parts Won’t Work', 'mid'], no: ['Doesn’t Run', 'no'] };
interface WinApp {
  name: string;
  what: string;
  how: How;
  says: string;
  brand?: string;
  web?: string;
  app?: string;
}
const WIN: readonly WinApp[] = [
  { name: 'Microsoft 365', what: 'Word, Excel, PowerPoint, Outlook', how: 'web', says: 'The web versions open your files and work offline a little. The full Windows versions don’t run', web: 'https://www.microsoft365.com' },
  { name: 'Adobe Photoshop', what: 'Photo editing', how: 'web', says: 'Photoshop on the web does most everyday work. The Windows version doesn’t run', web: 'https://photoshop.adobe.com' },
  { name: 'Slack', what: 'Work chat', how: 'app', says: 'The same app, for every computer', app: 'slack' },
  { name: 'Zoom', what: 'Video calls', how: 'app', says: 'The same app, for every computer', brand: 'zoom', app: 'zoom' },
  { name: 'Spotify', what: 'Music', how: 'app', says: 'The same app, for every computer', brand: 'spotify' },
  { name: 'Steam', what: 'Games', how: 'app', says: 'Steam has its own version, and it runs many Windows games itself', brand: 'steam' },
  { name: 'QuickBooks Desktop', what: 'Bookkeeping', how: 'no', says: 'Use QuickBooks Online. It can bring in your company file', brand: 'quickbooks', app: 'quickbooks' },
  { name: 'AutoCAD', what: 'Drawing and drafting', how: 'web', says: 'AutoCAD on the web opens and edits drawings. The full version doesn’t run', web: 'https://web.autocad.com' },
  { name: 'Notepad++', what: 'Text editing', how: 'run', says: 'A small Windows app with nothing unusual in it' },
  { name: 'IrfanView', what: 'Picture viewing', how: 'run', says: 'A small Windows app with nothing unusual in it' },
  { name: 'Paint.NET', what: 'Picture editing', how: 'part', says: 'Its newest versions need parts of Windows we can’t copy' },
  { name: '7-Zip', what: 'Opening .zip and .7z files', how: 'app', says: 'It has its own version for every computer' },
  { name: 'iTunes', what: 'Music and iPhone backups', how: 'part', says: 'Apple Music opens on the web. iPhone backups don’t work here', web: 'https://music.apple.com' },
  { name: 'Valorant', what: 'A game', how: 'no', says: 'Its anti-cheat only trusts Windows. Other games with strict anti-cheat are the same' },
  { name: 'Company VPN apps', what: 'Work network', how: 'part', says: 'Most company networks connect from Settings, Network. Ask your company for the setup file' },
];
export function WindowsApps({ onOpen, has }: { onOpen: (kind: string) => void; has: (kind: string) => boolean }): JSX.Element {
  const [q, setQ] = useState('');
  const [f, setF] = useState('All');
  /* On Windows they all open: this is Windows. */
  const windows = /windows/i.test(globalThis.navigator?.userAgent ?? '');
  const how = (a: WinApp): How => (windows ? 'run' : a.how);
  const shown = WIN.filter((a) => {
    const h = how(a);
    const group = h === 'part' ? 'Some Trouble' : h === 'no' ? 'Doesn’t Run' : 'Opens Here';
    return (f === 'All' || f === group) && `${a.name} ${a.what}`.toLowerCase().includes(q.trim().toLowerCase());
  });
  return (
    <>
      <Head title="Windows Apps">{SHELVES.windows.line}</Head>
      <label className={p('wn-q')}>
        <G i="search" s={16} />
        <input id="wn-q" value={q} placeholder="Type an app you use" aria-label="Find a Windows app" autoComplete="off" spellCheck={false} onChange={(e) => setQ(e.target.value)} />
      </label>
      <Chips all={['All', 'Opens Here', 'Some Trouble', 'Doesn’t Run']} on={f} onPick={setF} />
      {shown.length > 0 ? (
        <div className={p('gl')}>
          {shown.map((a) => {
            const [says, tone] = windows ? (['Opens Here', 'ok'] as const) : HOW[a.how];
            return (
              <div key={a.name} className={p('gl-r')}>
                {hasBrand(a.brand) ? <BrandTile k={a.brand} size={36} /> : <Face mark={{ k: 'letter', name: a.name, tone: a.name.length % 6 }} size={36} name={a.name} />}
                <span className={p('two grow')}>
                  <span>{a.name}</span>
                  <small className={p('muted')}>{windows ? 'This computer runs Windows, so it opens as it always has' : a.says}</small>
                </span>
                <span className={p('wn-s', tone)}>{says}</span>
                <span className={p('wn-b')}>{a.app && has(a.app) ? <Btn onClick={() => onOpen(a.app!)}>See It</Btn> : a.web ? <Btn onClick={() => void openUrl(a.web!)}>Open on the Web</Btn> : null}</span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className={p('wn-e')}>
          <b>{q.trim() ? `We haven’t looked at “${q.trim()}” yet` : 'Nothing here'}</b>
          <p className={p('muted')}>{windows ? 'It opens on this computer if it opens on Windows' : 'Its maker’s own site says whether it has a version for this computer, or one for the web'}</p>
        </div>
      )}
      <small className={p('muted wn-n')}>{windows ? 'LobstackOS runs beside your Windows apps, and changes none of them' : 'This list is our best guess from how each app is built. None of it has been tested on this computer'}</small>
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
export const Looks = ({ all, ...x }: { all: readonly Listing[] } & Shared): JSX.Element => {
  const actions = useActions();
  return (
    <>
      <Head title="Looks">{SHELVES.looks.line}</Head>
      <Grid list={all} {...x} />
      <small className={p('muted wn-n')}>
        Light or dark, accent colors and your own picture are in <Link onClick={() => actions.store.openSettings('general')}>Settings</Link>
      </small>
    </>
  );
};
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

const WHAT = ['Agents', 'Apps', 'Models', 'Packages', 'Knowledge', 'Looks', 'Hardware'] as const;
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
                <span className={p('st-lvl', { Checked: 'st-lvl-checked', Reviewed: 'st-lvl-reviewed', Lobstack: 'st-lvl-lobstack' }[k])}>{k}</span>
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
      <Head title="Answer from Telegram">Approve and Decline under each question, in a chat with a bot of your own. Payments show there too, but you approve them here</Head>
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
                <span>Send this code to {t.bot ?? 'your bot'}</span>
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
                <span>Your bot’s key</span>
                <small className={p('muted')}>In Telegram, send /newbot to @BotFather. Paste the key it gives you</small>
              </span>
              <input className="os-grow" type="password" aria-label="Your bot’s key" autoComplete="new-password" spellCheck={false} placeholder="123456789:AA…" value={token} disabled={busy} onChange={(e) => setToken(e.target.value)} />
              <Btn kind="white" type="submit" disabled={busy || !token.trim()}>
                {busy ? 'Connecting…' : 'Connect'}
              </Btn>
            </form>
          ) : null}
          {t.bot || t.chat ? (
            <div className={p('gl-r')}>
              <span className={p('two grow')}>
                <span>{sure ? 'Turn it off?' : 'Stop answering from Telegram'}</span>
                <small className={p('muted')}>{sure ? 'Questions stop going there now, buttons already sent stop working, and the bot’s key is forgotten' : 'You can set it up again any time'}</small>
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
