import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { BOT_TEMPLATES, CATALOG_GROUPS, templateAvatar, type BotTemplate, type Id, type SkillUpdate, type StoreListing } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { appGroup, appItems, isAdded, searchItems, skillItems, type AppsFilter, type AppsItem } from '../../lib/appsCatalog.js';
import { BotSigil } from '../../components/Sigil.js';
import { ConnectorTile } from '../../components/ConnectorIcon.js';
import { PageView, Sheet, SkillAddedBar, useAppsLists } from '../../views/apps/AppsWindow.js';
import type { Glyph } from '../glyphs.js';
import { G, p } from '../p.js';
import { Body, Btn, Cap, Link, Nav, Nothing, Older, Side } from '../parts.js';
import { RateIt, Rated, useRatings } from './store/Ratings.js';
import { Updates } from './store/Updates.js';

/** Store: everything new comes from here. */

const SPARK = 'M12 3l2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6z';
const PERSON = 'M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM4 21a8 8 0 0 1 16 0';

type Shelf = 'discover' | 'agents' | 'apps' | 'skills' | 'installed' | 'updates';
const REFRESH = 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5';

/** What lobstack.ai calls it. */
export const listingOf = (x: Pick<AppsItem, 'type' | 'key'>): StoreListing => `${x.type}:${x.key}`;

const chipOf = (filter: AppsFilter): string => (filter.startsWith('group:') ? filter.slice(6) : 'all');

export function StoreApp({ front }: { front: boolean; page: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const store = actions.store;
  const open = state.apps ?? { filter: 'all' as const };
  const library = useAppsLists(true);
  const [shelf, setShelf] = useState<Shelf>(open.filter === 'skills' ? 'skills' : 'discover');
  const [query, setQuery] = useState(open.query ?? '');
  const [chip, setChip] = useState(chipOf(open.filter));
  const [trail, setTrail] = useState<Shelf[]>([]);
  const [justAdded, setJustAdded] = useState<{ skillId: Id; name: string } | null>(null);
  const apps = useMemo(() => appItems(state.catalog, state.connectors).sort((a, b) => Number(a.soon) - Number(b.soon)), [state.catalog, state.connectors]);
  const skills = useMemo(() => skillItems(library ?? [], state.skills), [library, state.skills]);
  const installed = useMemo<AppsItem[]>(() => [...apps.filter(isAdded), ...skills.filter(isAdded)], [apps, skills]);
  const [updates, setUpdates] = useState<SkillUpdate[]>([]);
  const readUpdates = useCallback(
    () => actions.transport.request('skill.updates', {}).then((r) => setUpdates(r.updates), () => undefined),
    [actions],
  );
  useEffect(() => void readUpdates(), [readUpdates, state.skills]);
  useRatings();
  const q = query.trim();

  const go = (to: Shelf): void => {
    if (open.page) store.setAppsPage(null);
    if (to !== shelf) setTrail((t) => [...t, shelf]);
    setQuery('');
    setChip('all');
    setShelf(to);
  };
  const back = (): void => {
    if (open.page) store.setAppsPage(null);
    else if (q) setQuery('');
    else {
      setShelf(trail.at(-1) ?? 'discover');
      setTrail((t) => t.slice(0, -1));
    }
  };
  const row = (id: Shelf, name: string, icon: { i?: Glyph; d?: string }, end?: ReactNode): JSX.Element => (
    <Nav {...icon} on={shelf === id && !open.page && !q} end={end} onClick={() => go(id)}>
      <span className={p('grow')}>{name}</span>
    </Nav>
  );

  const shown = (list: AppsItem[]): AppsItem[] => list.filter((x) => chip === 'all' || (x.type === 'app' && appGroup(x) === chip));
  const grid = (list: AppsItem[]): JSX.Element => (
    <div className={p('st-grid')}>
      {list.map((x) => (
        <Card key={`${x.type}:${x.key}`} item={x} onAdded={setJustAdded} />
      ))}
    </div>
  );
  const templates = (list: readonly BotTemplate[]): JSX.Element => (
    <div className={p('st-grid')}>
      {list.map((t) => (
        <div key={t.id} className={p('st-card')}>
          <BotSigil id={t.id} name={t.name} size={48} avatar={templateAvatar(t.id) ?? undefined} />
          <span className={p('st-cb')}>
            <b className={p('clip')}>{t.name}</b>
            <small className={p('muted clip')}>{t.blurb}</small>
            <small className={p('st-meta clip')}>
              <Rated listing={`agent:${t.id}`} />
              <span className={p('muted clip')}>Agent · Made by Lobstack</span>
            </small>
          </span>
          <Btn kind="subtle" className="st-get" onClick={() => actions.setView({ kind: 'first_bot', browse: true })}>
            Get
          </Btn>
        </div>
      ))}
    </div>
  );
  const head = (title: string, line: string): JSX.Element => (
    <div className={p('st-ph')}>
      <div className={p('h1')}>{title}</div>
      <p className={p('muted')}>{line}</p>
    </div>
  );
  const chips = (
    <div className={p('st-chips')}>
      {[{ id: 'all', label: 'All' }, ...CATALOG_GROUPS.filter((g) => apps.some((a) => appGroup(a) === g.id))].map((g) => (
        <button key={g.id} type="button" className={p('st-chip', chip === g.id && 'on')} aria-pressed={chip === g.id} onClick={() => setChip(g.id)}>
          {g.label}
        </button>
      ))}
    </div>
  );
  const ledger = BOT_TEMPLATES.find((t) => t.id === 'ledger')!;

  /* The installed thing whose page is open: only what you have can be rated. A skill you wrote is yours, not a listing. */
  const page = open.page;
  const onPage = installed.find((x) => (x.type === 'app' ? page?.kind === 'app' && x.connectorId === page.connectorId : page?.kind === 'skill' && x.skillId === page.skillId && x.category !== 'yours'));

  const body = ((): JSX.Element => {
    if (open.page) {
      return (
        <>
          <Older className="ax os-axpage">
            <PageView page={open.page} />
          </Older>
          {onPage ? <RateIt listing={listingOf(onPage)} name={onPage.name} /> : null}
        </>
      );
    }
    if (q) {
      const found = [...searchItems(apps, q), ...searchItems(skills, q)];
      const jobs = BOT_TEMPLATES.filter((t) => `${t.name} ${t.role} ${t.blurb}`.toLowerCase().includes(q.toLowerCase()));
      return (
        <>
          {head(`“${q}”`, found.length + jobs.length === 1 ? '1 thing' : `${found.length + jobs.length} things`)}
          {found.length + jobs.length === 0 ? <Nothing i="search" title="Nothing Like That Yet">Try fewer words</Nothing> : null}
          {jobs.length > 0 ? templates(jobs) : null}
          {found.length > 0 ? grid(found.slice(0, 60)) : null}
        </>
      );
    }
    if (shelf === 'apps') {
      return (
        <>
          {head('Apps', 'For your agents. You choose which agent uses which app')}
          {chips}
          {grid(shown(apps))}
        </>
      );
    }
    if (shelf === 'skills') {
      return (
        <>
          {head('Skills', 'Ways of working an agent can follow')}
          {grid(skills)}
        </>
      );
    }
    if (shelf === 'agents') {
      return (
        <>
          {head('Agents', 'Each is a first draft. You name it, and see what it asks before it starts')}
          {templates(BOT_TEMPLATES)}
        </>
      );
    }
    if (shelf === 'updates') return <Updates updates={updates} onDone={readUpdates} />;
    if (shelf === 'installed') {
      return (
        <>
          {head('Installed', installed.length === 1 ? '1 thing on this computer' : `${installed.length} things on this computer`)}
          {installed.length === 0 ? (
            <Nothing i="check" title="Nothing Installed Yet">
              What you get here shows on this page
            </Nothing>
          ) : (
            <div className={p('st-list')}>
              {installed.map((x) => (
                <div key={`${x.type}:${x.key}`} className={p('st-li')}>
                  <Tile item={x} size={36} />
                  <span className={p('two grow')}>
                    <b>{x.name}</b>
                    <small className={p('muted')}>{x.type === 'app' ? 'App' : x.category === 'yours' ? 'Skill · Yours' : 'Skill'}</small>
                  </span>
                  <Btn kind="subtle" className="st-get" onClick={() => openItem(store, x)}>
                    Open
                  </Btn>
                </div>
              ))}
            </div>
          )}
        </>
      );
    }
    const popular = apps.filter((a) => !a.soon && !isAdded(a));
    return (
      <>
        <div className={p('st-hero')}>
          <div className={p('st-hero-t')}>
            <small>Agent · Made by Lobstack</small>
            <div className={p('st-hero-h')}>Your books, kept while you work</div>
            <p>{ledger.blurb}</p>
            <div className={p('row g8')}>
              <Btn kind="white" onClick={() => actions.setView({ kind: 'first_bot', browse: true })}>
                See What It Does
              </Btn>
            </div>
          </div>
          <div className={p('st-hero-card')}>
            <div className={p('row g8')}>
              <BotSigil id="ledger" name="Ledger" size={28} avatar={templateAvatar('ledger') ?? undefined} />
              <b>Ledger</b>
              <small className={p('muted')}>asks you</small>
            </div>
            <div className={p('st-hc-q')}>Example: Pay $240.00 for an invoice?</div>
            <div className={p('row g8')} aria-hidden="true">
              <span className={p('btn gold sm')}>Approve</span>
              <span className={p('btn subtle sm')}>Decline</span>
            </div>
          </div>
        </div>
        <section className={p('st-sec')}>
          <div className={p('st-sh')}>
            <b>Worth a Look</b>
          </div>
          <div className={p('st-stories')}>
            {(
              [
                ['Why agents here ask first', 'Paying, sending and deleting always wait for your yes', () => store.openSettings('permissions'), ['leaf', 'sphere', 'star']],
                ['Good answers, no internet', 'Models that run on this computer for free', () => store.openSettings('runtime'), ['cube', 'bolt', 'cone']],
                ['Agents for the jobs you repeat', 'Start from a first draft and make it yours', () => go('agents'), ['ring', 'moon', 'diamond']],
              ] as const
            ).map(([title, line, run, marks], i) => (
              <button key={title} type="button" className={p(`st-story st-story-${i}`)} style={{ backgroundImage: `url("/desktop/drift-${i === 1 ? 'light' : 'dark'}.webp")` }} onClick={run}>
                <span className={p('st-sty')}>
                  <small>{i === 2 ? 'Agents' : 'Settings'}</small>
                  <b>{title}</b>
                  <span>{line}</span>
                </span>
                <span className={p('st-stm')}>
                  {marks.map((m) => (
                    <BotSigil key={m} id={m} name={m} size={36} avatar={`stock:${m}`} />
                  ))}
                </span>
              </button>
            ))}
          </div>
        </section>
        <section className={p('st-sec')}>
          <div className={p('st-sh')}>
            <b>Apps You May Already Use</b>
            <Link onClick={() => go('apps')}>See All</Link>
          </div>
          {grid(popular.slice(0, 9))}
        </section>
        <section className={p('st-sec')}>
          <div className={p('st-sh')}>
            <b>Agents to Start From</b>
            <Link onClick={() => go('agents')}>See All</Link>
          </div>
          {templates(BOT_TEMPLATES.slice(0, 6))}
        </section>
        {skills.some((x) => !isAdded(x)) ? (
          <section className={p('st-sec')}>
            <div className={p('st-sh')}>
              <b>Skills</b>
              <Link onClick={() => go('skills')}>See All</Link>
            </div>
            {grid(skills.filter((x) => !isAdded(x)).slice(0, 6))}
          </section>
        ) : null}
      </>
    );
  })();

  return (
    <div className={p('wfull row stwrap')}>
      <Side label="Store" className="st-side">
        {row('discover', 'Discover', { d: SPARK })}
        {row('agents', 'Agents', { d: PERSON })}
        {row('apps', 'Apps', { i: 'apps' })}
        {row('skills', 'Skills', { i: 'book' })}
        <Cap>Yours</Cap>
        {row(
          'installed',
          'Installed',
          { i: 'check' },
          installed.length > 0 ? <small className={p('muted num')}>{installed.length}</small> : null,
        )}
        {row('updates', 'Updates', { d: REFRESH }, updates.length > 0 ? <span className={p('st-badge num')}>{updates.length}</span> : null)}
        <Nav
          i="plus"
          on={open.page?.kind === 'paste'}
          onClick={() => store.setAppsPage({ kind: 'paste' })}
        >
          <span className={p('grow')}>Add Your Own Skill</span>
        </Nav>
      </Side>
      <div className={p('st-main')}>
        <header className={p('mh st-mh')}>
          <Btn kind="ghost icon" aria-label="Back" disabled={!open.page && !q && trail.length === 0} onClick={back}>
            <G i="chev_l" s={16} />
          </Btn>
          <label className={p('st-q')}>
            <G i="search" s={16} />
            <input
              id="st-q"
              value={query}
              placeholder="Search apps, agents, skills"
              autoComplete="off"
              onChange={(e) => {
                if (open.page) store.setAppsPage(null);
                setQuery(e.target.value);
              }}
            />
          </label>
          <span className={p('grow')} />
          <small className={p('muted st-hint clip')}>You choose which agent gets what</small>
        </header>
        <Body front={front} className="scroll st-body">
          {state.catalog.length === 0 && shelf !== 'agents' && !open.page ? <p className={p('muted')}>Reading the Store…</p> : body}
          {justAdded ? (
            <Older className="ax">
              <SkillAddedBar skillId={justAdded.skillId} name={justAdded.name} onClose={() => setJustAdded(null)} />
            </Older>
          ) : null}
        </Body>
      </div>
      {open.sheet ? (
        <Older className="ax os-sheet">
          <Sheet sheet={open.sheet} skills={skills} onSkillAdded={setJustAdded} />
        </Older>
      ) : null}
    </div>
  );
}

type StoreOf = ReturnType<typeof useActions>['store'];
function openItem(store: StoreOf, x: AppsItem): void {
  if (x.type === 'app') {
    if (x.connectorId) store.setAppsPage({ kind: 'app', connectorId: x.connectorId });
    else store.setAppsSheet({ kind: 'add', connectorKind: x.key });
  } else if (x.skillId) store.setAppsPage({ kind: 'skill', skillId: x.skillId });
  else store.setAppsSheet({ kind: 'skill', slug: x.key });
}

function Tile({ item, size }: { item: AppsItem; size: number }): JSX.Element {
  if (item.type === 'app') return <ConnectorTile kind={item.key} size={size} />;
  return (
    <span className={p('st-tile')} style={{ width: size, height: size, borderRadius: size / 4, background: '#2B3040' }} aria-hidden="true">
      <G i="book" s={Math.round(size / 2)} />
    </span>
  );
}

function Card({ item, onAdded }: { item: AppsItem; onAdded: (s: { skillId: Id; name: string }) => void }): JSX.Element {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const added = isAdded(item);
  const soon = item.type === 'app' && item.soon;
  const line = item.type === 'app' ? item.entry.blurb : item.description;
  const kind = item.type === 'app' ? (CATALOG_GROUPS.find((g) => g.id === appGroup(item))?.label ?? 'App') : 'Skill';
  return (
    <div className={p('st-card')} onClick={(e) => !(e.target as Element).closest('button') && openItem(actions.store, item)}>
      <Tile item={item} size={48} />
      <span className={p('st-cb')}>
        <b className={p('clip')}>{item.name}</b>
        <small className={p('muted clip')} title={line}>
          {line}
        </small>
        <small className={p('st-meta clip')}>
          <Rated listing={listingOf(item)} />
          <span className={p('muted clip')}>{kind}</span>
        </small>
      </span>
      <Btn
        kind="subtle"
        className="st-get"
        disabled={busy}
        aria-label={`${added ? 'Open' : soon ? 'About' : 'Get'} ${item.name}`}
        onClick={() => {
          if (item.type === 'app' || added) return openItem(actions.store, item);
          setBusy(true);
          void actions.addSkillFromLibrary(item.key).then((skill) => {
            setBusy(false);
            if (skill) onAdded({ skillId: skill.id, name: skill.title });
          });
        }}
      >
        {added ? 'Open' : soon ? 'Soon' : busy ? 'Getting' : 'Get'}
      </Btn>
    </div>
  );
}

