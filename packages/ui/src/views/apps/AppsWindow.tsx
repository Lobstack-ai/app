import { createContext, useContext, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CONNECTOR_BLOCKER_LABELS, CONNECTOR_RISK_LABELS, type Connector, type Id, type SkillLibraryEntry } from '@harness/core';
import { useActions, useAppState, useSimple } from '../../state/app.js';
import { botsUsingConnector } from '../../state/store.js';
import type { AppsOpen, AppsPage, AppsSheet } from '../../lib/appsCatalog.js';
import {
  appItems,
  chipsFor,
  filterLabel,
  isAdded,
  askedFor,
  recommendedFor,
  sectionsFor,
  skillItems,
  type AppItem,
  type AppsFilter,
  type AppsItem,
  type AppsSection,
  type SkillItem,
} from '../../lib/appsCatalog.js';
import { readConnector } from '../../lib/connector.js';
import { usePresence } from '../../lib/presence.js';
import { ConnectorTile } from '../../components/ConnectorIcon.js';
import { ConnectFlow } from '../../components/ConnectFlow.js';
import { ConnectorEditor } from '../../components/Drawer.js';
import { OverflowMenu } from '../../components/Menu.js';
import { BotSigil } from '../../components/Sigil.js';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Cross, Page, Refresh, Search, Spinner } from '../../components/Icon.js';
import { focusables, trapRoot } from '../settings/SettingsDialog.js';
import { AddSkill, SkillDetail } from '../Skills.js';
import { TelegramApprovals } from '../PhoneApprovals.js';
import '../settings/settings.css';
import '../views.css';
import './apps.css';

/*
 * APPS & SKILLS: a page, and a window over the app when a conversation asks
 * to connect something (2026-10-29: a few plain tabs).
 *
 * It replaces the Tools room's two pages, Connectors and Skills. One search
 * across both, a row of group tabs (a few, the rest under More), then the apps
 * by need: what your agents need and do not have (each naming the agent),
 * what is connected, a few skills, everything else (lib/appsCatalog.ts). Rows
 * are two columns of a logo, a name and one pill.
 * Nothing on a row explains itself; the blurb, the examples and the sample
 * tools are what the search reads.
 *
 * Adding never leaves the window. An app's Add opens a small sheet over the
 * grid with the same connect flow the in-chat card uses (ConnectFlow.tsx); a
 * skill's Add installs it from the library on the spot. Either way the last
 * step is one quiet line, "Give it to:", with the workspace's agents as chips
 * -- the same `bot.update` an agent's profile writes.
 *
 * The shell is Settings' (settings.css `.sx`): a dimmed app, a rounded panel,
 * the X, Escape, a click outside, focus kept inside and handed back after.
 */

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/*
 * UX 10, a real place: Apps & Skills is a page (view `apps`) with its own
 * breadcrumb and its rail row lit, not a pop-over left over whatever page was
 * underneath ("Library" in the trail while Apps was on screen). The window
 * stays for one thing: adding an app from where you are -- a conversation's
 * setup card, a new agent, its intro -- opens just that, over the view, and
 * closes back to it (store `openAppsOver`).
 */

/** True inside the Apps page: no dialog shell, an h1, no X. */
const AsPage = createContext(false);

/** Fresh lists each time Apps opens: the catalogue, what is connected, the skills and the library. */
function useAppsLists(open: boolean): SkillLibraryEntry[] | null {
  const actions = useActions();
  const [library, setLibrary] = useState<SkillLibraryEntry[] | null>(null);
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    void actions.refreshCatalog();
    void actions.refreshConnectors();
    void actions.refreshSkills();
    void actions.skillLibrary().then((list) => {
      if (live) setLibrary(list ?? []);
    });
    return () => {
      live = false;
    };
  }, [actions, open]);
  return library;
}

/** The Apps & Skills page (view `apps`). */
export function AppsPage(): JSX.Element {
  const state = useAppState();
  const library = useAppsLists(true);
  return (
    <AsPage.Provider value>
      <AppsWindow open={state.apps ?? { filter: 'all' }} library={library} />
    </AsPage.Provider>
  );
}

/** Mounted once, at the app's root: the window over a view, for adding one app. Nothing on the Apps page. */
export function AppsHost(): JSX.Element | null {
  const state = useAppState();
  const over = state.view.kind === 'apps' ? null : state.apps;
  const presence = usePresence(over);
  const library = useAppsLists(over !== null);

  if (!presence.mounted || !presence.value) return null;
  return (
    <AppsWindow
      open={presence.value}
      state={presence.state}
      library={library}
      onAnimationEnd={presence.onAnimationEnd}
    />
  );
}

/* ------------------------------------------------------------------ */
/* The window                                                          */
/* ------------------------------------------------------------------ */

export function AppsWindow({
  open,
  state: presenceState = 'open',
  library,
  onAnimationEnd,
}: {
  open: AppsOpen;
  state?: 'open' | 'closed';
  /** The skill library; null while it is being read. */
  library: SkillLibraryEntry[] | null;
  onAnimationEnd?: (e: React.AnimationEvent) => void;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const store = actions.store;
  const asPage = useContext(AsPage);
  const panel = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  /** The skill just added from a row, for the "Give it to" line under the grid. */
  const [justAdded, setJustAdded] = useState<{ skillId: Id; name: string } | null>(null);

  /* Focus comes in on open (the search, or the panel) and goes back on close. A page leaves focus be. */
  useEffect(() => {
    if (asPage) return undefined;
    returnTo.current = (document.activeElement as HTMLElement | null) ?? null;
    const search = panel.current?.querySelector<HTMLInputElement>('input[type="search"]');
    (search ?? panel.current)?.focus({ preventScroll: true });
    return () => {
      const back = returnTo.current;
      if (back && back.isConnected) back.focus({ preventScroll: true });
    };
  }, [asPage]);

  const close = (): void => store.closeApps();

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      /* The sheet first, then the window. A menu inside stops its own Escape. */
      if (open.sheet) store.setAppsSheet(null);
      else if (open.page && asPage) store.setAppsPage(null);
      else close();
      return;
    }
    if (asPage || e.key !== 'Tab' || !panel.current) return;
    const items = focusables(trapRoot(panel.current));
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const here = document.activeElement;
    if (e.shiftKey && (here === first || here === panel.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && here === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const apps = useMemo(() => appItems(state.catalog, state.connectors), [state.catalog, state.connectors]);
  const skills = useMemo(() => skillItems(library ?? [], state.skills), [library, state.skills]);

  const inner = (
    <>
        {open.page ? (
          <PageView page={open.page} />
        ) : (
          <Browse
            open={open}
            apps={apps}
            skills={skills}
            loading={state.catalog.length === 0}
            libraryLoading={library === null}
            onSkillAdded={setJustAdded}
          />
        )}
        {justAdded && !open.page ? (
          <SkillAddedBar skillId={justAdded.skillId} name={justAdded.name} onClose={() => setJustAdded(null)} />
        ) : null}
    </>
  );

  if (asPage) {
    return (
      <div className="page ax ax--page">
        <section className="ax__panel ax__panel--page" ref={panel} aria-labelledby="ax-title" onKeyDown={onKeyDown}>
          {inner}
          {open.sheet ? <Sheet sheet={open.sheet} skills={skills} onSkillAdded={setJustAdded} /> : null}
        </section>
      </div>
    );
  }

  return (
    <div className="sx ax" data-state={presenceState}>
      <div className="sx__scrim" aria-hidden="true" onClick={close} />
      <div
        className="sx__panel ax__panel"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ax-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onAnimationEnd={onAnimationEnd}
      >
        {inner}
        <button type="button" className="sx__close ax__close" aria-label="Close Apps &amp; Skills" onClick={close}>
          <Cross size={14} />
        </button>
        {open.sheet ? <Sheet sheet={open.sheet} skills={skills} onSkillAdded={setJustAdded} /> : null}
      </div>
    </div>
  );
}

/** The window's heading; the page's, on the Apps page. */
function Title({ children }: { children: ReactNode }): JSX.Element {
  const asPage = useContext(AsPage);
  return asPage ? (
    <h1 className="ax-top__title" id="ax-title">
      {children}
    </h1>
  ) : (
    <h2 className="ax-top__title" id="ax-title">
      {children}
    </h2>
  );
}

/* ------------------------------------------------------------------ */
/* Browsing                                                            */
/* ------------------------------------------------------------------ */

function Browse({
  open,
  apps,
  skills,
  loading,
  libraryLoading,
  onSkillAdded,
}: {
  open: AppsOpen;
  apps: AppItem[];
  skills: SkillItem[];
  loading: boolean;
  libraryLoading: boolean;
  onSkillAdded: (s: { skillId: Id; name: string }) => void;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const store = actions.store;
  const [query, setQuery] = useState(open.query ?? '');
  const deferred = useDeferredValue(query);
  const body = useRef<HTMLDivElement>(null);
  const filter = open.filter;

  const chips = useMemo(() => chipsFor(apps, skills), [apps, skills]);
  const recommended = useMemo(
    () => recommendedFor({ apps, skills, bots: state.bots, catalog: state.catalog }),
    [apps, skills, state.bots, state.catalog],
  );
  const asked = useMemo(() => askedFor({ apps, bots: state.bots, catalog: state.catalog }), [apps, state.bots, state.catalog]);
  const sections = useMemo(
    () => sectionsFor({ filter, query: deferred, apps, skills, recommended, asked }),
    [filter, deferred, apps, skills, recommended, asked],
  );

  /* A new chip starts at the top. */
  useIsoLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [filter]);

  const pick = (id: AppsFilter): void => {
    setQuery('');
    store.setAppsFilter(id);
  };

  const asPage = useContext(AsPage);
  const inMore = chips.more.find((c) => c.id === filter);
  const searching = deferred.trim().length > 0;
  const custom = state.catalog.find((e) => e.kind === 'http-mcp' && e.status !== 'requested');

  return (
    <>
      <header className="ax-top">
        <Title>Apps &amp; Skills</Title>
        <ConnectedButton connectors={state.connectors} onOpen={() => store.setAppsPage({ kind: 'connected' })} />
      </header>
      {asPage ? (
        <p className="ax-lead">
          Nothing here has to be connected first. When a task needs an app, the agent asks in its conversation and
          you connect it there, in a click.
        </p>
      ) : null}

      <div className="ax-find">
        <label className="ax-search">
          <Search size={15} />
          <input
            type="search"
            value={query}
            placeholder="Search across apps and skills"
            aria-label="Search across apps and skills"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              /* Escape in a filled search empties it; an empty one lets the window close. */
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                e.preventDefault();
                setQuery('');
              }
            }}
          />
          {query ? (
            <button type="button" className="ax-search__clear" aria-label="Clear the search" onClick={() => setQuery('')}>
              <Cross size={11} />
            </button>
          ) : null}
        </label>
      </div>

      {/* A filter, so a segmented control like every other filter (UX sweep
          A-14); underline tabs are kept for moving between pages. */}
      <div className="ax-chips">
        <div className="segmented" role="group" aria-label="Show">
        {chips.head.map((c) => (
          <ChipButton key={c.id} on={!searching && filter === c.id} label={c.label} onClick={() => pick(c.id)} />
        ))}
        {inMore ? <ChipButton on={!searching} label={inMore.label} onClick={() => pick(inMore.id)} /> : null}
        {chips.more.length > 0 ? (
          <OverflowMenu
            label="More categories"
            triggerClassName="segmented__btn ax-chip--more"
            align="left"
            trigger={
              <>
                More
                <ChevronDown size={12} />
              </>
            }
            items={chips.more.filter((c) => c.id !== filter).map((c) => ({ label: c.label, onSelect: () => pick(c.id) }))}
          />
        ) : null}
        </div>
      </div>

      <div className="ax-body" ref={body} aria-live="polite" aria-busy={loading}>
        {loading ? (
          <GridSkeleton />
        ) : sections.length === 0 ? (
          <div className="ax-empty">
            <p className="ax-empty__line">
              {searching ? <>Nothing matches “{deferred.trim()}”.</> : filter === 'skills' && libraryLoading ? 'Reading the library…' : 'Nothing here yet.'}
            </p>
            {searching && custom ? (
              <button type="button" className="sx-pill" onClick={() => store.setAppsSheet({ kind: 'add', connectorKind: custom.kind })}>
                Add it as a custom app
              </button>
            ) : null}
          </div>
        ) : (
          <>
          {sections.map((section) => (
            <Section
              key={section.id}
              section={section}
              action={
                filter === 'skills' && !searching && section === sections[0] ? (
                  <button type="button" className="ax-viewall" onClick={() => store.setAppsPage({ kind: 'paste' })}>
                    Add your own skill
                  </button>
                ) : null
              }
              onViewAll={section.viewAll ? () => pick(section.viewAll!) : undefined}
              onSkillAdded={onSkillAdded}
            />
          ))}
          {filter === 'all' && !searching ? <AnswerElsewhere /> : null}
          </>
        )}
      </div>
    </>
  );
}

function ChipButton({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }): JSX.Element {
  return (
    <button type="button" className={`segmented__btn${on ? ' is-on' : ''}`} aria-pressed={on} onClick={onClick}>
      {label}
    </button>
  );
}

/** "10 connected ›" with the first few logos stacked in front of it. */
function ConnectedButton({ connectors, onOpen }: { connectors: readonly Connector[]; onOpen: () => void }): JSX.Element {
  const kinds = [...new Set(connectors.map((c) => c.kind))].slice(0, 4);
  return (
    <button type="button" className="ax-connected" onClick={onOpen}>
      {kinds.length > 0 ? (
        <span className="ax-stack" aria-hidden="true">
          {kinds.map((kind) => (
            <ConnectorTile key={kind} kind={kind} size={22} />
          ))}
        </span>
      ) : null}
      <span>{connectors.length === 0 ? 'None connected' : `${connectors.length} connected`}</span>
      <ChevronRight size={12} />
    </button>
  );
}

function Section({
  section,
  action,
  onViewAll,
  onSkillAdded,
}: {
  section: AppsSection;
  action?: ReactNode;
  onViewAll: (() => void) | undefined;
  onSkillAdded: (s: { skillId: Id; name: string }) => void;
}): JSX.Element {
  const id = useId();
  return (
    <section className="ax-sect" aria-labelledby={id}>
      <div className="ax-sect__head">
        <h3 className="ax-sect__title" id={id}>
          {section.title}
        </h3>
        <div className="ax-sect__actions">
          {action}
          {onViewAll ? (
            <button type="button" className="ax-viewall" onClick={onViewAll} aria-label={`View all: ${section.title}`}>
              View all
            </button>
          ) : null}
        </div>
      </div>
      <ul className="ax-grid">
        {section.items.map((item) => (
          <Row key={`${item.type}:${item.key}`} item={item} askedBy={section.askedBy?.[item.key]} onSkillAdded={onSkillAdded} />
        ))}
      </ul>
    </section>
  );
}

function GridSkeleton(): JSX.Element {
  return (
    <div className="ax-sect" aria-label="Reading the catalogue">
      <div className="ax-sect__head">
        <span className="skel ax-skel-title" />
      </div>
      <ul className="ax-grid">
        {Array.from({ length: 8 }, (_, i) => (
          <li key={i} className="ax-row ax-row--skel">
            <span className="skel ax-skel-tile" />
            <span className="skel ax-skel-name" />
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* A row                                                               */
/* ------------------------------------------------------------------ */

/**
 * A logo, a name, one pill. The pill says the one thing there is to do --
 * Add -- or the state there is nothing to do about: ✓ Added, or Soon for an
 * app that is listed and cannot be added yet. The row itself opens what it
 * is: an added app's or skill's page, or the sheet that adds it.
 */
function Row({
  item,
  askedBy,
  onSkillAdded,
}: {
  item: AppsItem;
  /** The agents whose jobs need this app: named under it, each opening its conversation. */
  askedBy?: Id[];
  onSkillAdded: (s: { skillId: Id; name: string }) => void;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const store = actions.store;
  const [adding, setAdding] = useState(false);
  const added = isAdded(item);

  const openIt = (): void => {
    if (item.type === 'app') {
      if (item.connectorId) store.setAppsPage({ kind: 'app', connectorId: item.connectorId });
      else store.setAppsSheet({ kind: 'add', connectorKind: item.key });
    } else if (item.skillId) {
      store.setAppsPage({ kind: 'skill', skillId: item.skillId });
    } else {
      store.setAppsSheet({ kind: 'skill', slug: item.key });
    }
  };

  const add = (): void => {
    if (item.type === 'app') {
      store.setAppsSheet({ kind: 'add', connectorKind: item.key });
      return;
    }
    if (adding) return;
    setAdding(true);
    void actions.addSkillFromLibrary(item.key).then((skill) => {
      setAdding(false);
      if (skill) onSkillAdded({ skillId: skill.id, name: skill.title });
    });
  };

  const soon = item.type === 'app' && item.soon;
  return (
    <li className={`ax-row${added ? ' is-added' : ''}`}>
      <button type="button" className="ax-row__hit" onClick={openIt}>
        <ItemTile item={item} />
        <span className="ax-row__name">{item.name}</span>
      </button>
      {askedBy && askedBy.length > 0 ? (
        <span className="ax-row__asked">
          {askedBy.map((botId, i) => {
            const bot = state.bots.find((b) => b.id === botId);
            if (!bot) return null;
            return (
              <span key={botId}>
                {i > 0 ? ', ' : 'For '}
                <button
                  type="button"
                  className="linkish"
                  title={`Open ${bot.name}’s conversation`}
                  onClick={() => void actions.openBot(bot.id)}
                >
                  {bot.name}
                </button>
              </span>
            );
          })}
        </span>
      ) : null}
      {added ? (
        <button type="button" className="ax-pill is-added" aria-label={`${item.name}: added, open it`} onClick={openIt}>
          <Check size={12} />
          Added
        </button>
      ) : soon ? (
        <button type="button" className="ax-pill is-soon" aria-label={`${item.name}: coming soon`} onClick={openIt}>
          Soon
        </button>
      ) : (
        <button type="button" className="ax-pill" aria-label={`Add ${item.name}`} disabled={adding} onClick={add}>
          {adding ? <Spinner size={12} /> : null}
          {adding ? 'Adding' : 'Add'}
        </button>
      )}
    </li>
  );
}

function ItemTile({ item, size = 32 }: { item: AppsItem; size?: number }): JSX.Element {
  if (item.type === 'app') return <ConnectorTile kind={item.key} size={size} />;
  return (
    <span className="ax-skilltile" style={{ width: size, height: size }} aria-hidden="true">
      <Page size={Math.round(size * 0.5)} />
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Giving it to agents                                                 */
/* ------------------------------------------------------------------ */

/**
 * "Give it to:" and the workspace's agents as chips. A pressed chip has it;
 * pressing writes the same `connectorIds` / `skillIds` the agent's profile
 * ticks write, one agent at a time.
 */
export function GiveTo({ target }: { target: { connectorId: Id } | { skillId: Id } }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [working, setWorking] = useState<Id | null>(null);
  const bots = state.bots.filter((b) => !b.archived);
  const labelId = useId();

  if (bots.length === 0) {
    return <p className="ax-give ax-give--none">No agents yet. The first one you make can have it.</p>;
  }

  return (
    <div className="ax-give" role="group" aria-labelledby={labelId}>
      <span className="ax-give__label" id={labelId}>
        Give it to:
      </span>
      {bots.map((bot) => {
        const has = 'connectorId' in target ? bot.connectorIds.includes(target.connectorId) : bot.skillIds.includes(target.skillId);
        return (
          <button
            key={bot.id}
            type="button"
            className={`ax-agent${has ? ' is-on' : ''}`}
            aria-pressed={has}
            disabled={working === bot.id}
            onClick={() => {
              setWorking(bot.id);
              const patch =
                'connectorId' in target
                  ? { connectorIds: has ? bot.connectorIds.filter((id) => id !== target.connectorId) : [...bot.connectorIds, target.connectorId] }
                  : { skillIds: has ? bot.skillIds.filter((id) => id !== target.skillId) : [...bot.skillIds, target.skillId] };
              void actions.updateBot(bot.id, patch).finally(() => setWorking(null));
            }}
          >
            <BotSigil id={bot.id} name={bot.name} size={18} />
            <span>{bot.name}</span>
            {working === bot.id ? <Spinner size={11} /> : has ? <Check size={11} /> : null}
          </button>
        );
      })}
    </div>
  );
}

/** Under the grid after a skill's Add: one quiet line, then it goes when closed. */
function SkillAddedBar({ skillId, name, onClose }: { skillId: Id; name: string; onClose: () => void }): JSX.Element {
  return (
    <div className="ax-after" role="status">
      <span className="ax-after__done">
        <Check size={12} />
        {name} added
      </span>
      <GiveTo target={{ skillId }} />
      <button type="button" className="ax-after__x" aria-label="Dismiss" onClick={onClose}>
        <Cross size={12} />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The sheet: adding one app, or looking at one library skill           */
/* ------------------------------------------------------------------ */

function Sheet({
  sheet,
  skills,
  onSkillAdded,
}: {
  sheet: AppsSheet;
  skills: SkillItem[];
  onSkillAdded: (s: { skillId: Id; name: string }) => void;
}): JSX.Element | null {
  const actions = useActions();
  const card = useRef<HTMLDivElement>(null);
  const close = (): void => actions.store.setAppsSheet(null);

  /* Focus moves into the sheet and back to the row's pill when it closes. */
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const first = card.current ? focusables(card.current).find((el) => !el.classList.contains('ax-sheet__x')) : undefined;
    (first ?? card.current)?.focus({ preventScroll: true });
    return () => {
      if (back && back.isConnected) back.focus({ preventScroll: true });
    };
  }, [sheet.kind === 'add' ? sheet.connectorKind : sheet.slug]);

  return (
    <div className="ax-sheet">
      <div className="ax-sheet__scrim" aria-hidden="true" onClick={close} />
      <div className="ax-sheet__card" ref={card} role="dialog" aria-modal="true" aria-labelledby="ax-sheet-title" tabIndex={-1}>
        {sheet.kind === 'add' ? (
          <AddApp kind={sheet.connectorKind} key={sheet.connectorKind} />
        ) : (
          <SkillPreview slug={sheet.slug} skills={skills} onAdded={onSkillAdded} />
        )}
        <button type="button" className="ax-sheet__x" aria-label="Close" onClick={close}>
          <Cross size={12} />
        </button>
      </div>
    </div>
  );
}

/** What the add sheet is showing: the way in, what is pending, or the app added. */
export type AddPhase = 'connect' | 'soon' | 'added' | 'missing';

export function addPhaseFor(entry: { status: 'available' | 'requested' } | undefined, addedId: Id | null): AddPhase {
  if (!entry) return 'missing';
  if (addedId) return 'added';
  return entry.status === 'requested' ? 'soon' : 'connect';
}

function SheetHead({ tile, title, sub }: { tile: ReactNode; title: string; sub?: ReactNode }): JSX.Element {
  return (
    <header className="ax-sheet__head">
      {tile}
      <div className="ax-sheet__titles">
        <h3 className="ax-sheet__title" id="ax-sheet-title">
          {title}
        </h3>
        {sub ? <p className="ax-sheet__sub">{sub}</p> : null}
      </div>
    </header>
  );
}

export function AddApp({ kind, initialAdded = null }: { kind: string; initialAdded?: Id | null }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const entry = state.catalog.find((e) => e.kind === kind);
  const [addedId, setAddedId] = useState<Id | null>(initialAdded);
  const [testing, setTesting] = useState(false);
  const phase = addPhaseFor(entry, addedId);

  /* Tested straight away, all the way, as the old add drawer did: the one question anyone has is "does it work". */
  const connected = (connectorId: Id): void => {
    setAddedId(connectorId);
    setTesting(true);
    void actions.testConnector(connectorId, { deep: true }).finally(() => setTesting(false));
  };

  if (!entry) {
    return (
      <>
        <SheetHead tile={<ConnectorTile kind={kind} size={40} />} title={kind} sub="Reading the app library…" />
      </>
    );
  }

  const tile = <ConnectorTile kind={entry.kind} size={40} />;

  if (phase === 'added' && addedId) {
    const saved = state.connectors.find((c) => c.id === addedId);
    const reading = saved ? readConnector(saved, Date.now(), entry.auth) : null;
    return (
      <>
        <SheetHead
          tile={tile}
          title={entry.label}
          sub={
            <span className="ax-added">
              <Check size={12} />
              Added
            </span>
          }
        />
        <p className={`ax-sheet__status${reading?.tone === 'bad' ? ' is-bad' : ''}`} role="status">
          {testing ? (
            <>
              <Spinner size={12} /> Testing it…
            </>
          ) : reading ? (
            <>
              <span className={`state state--${reading.tone}`}>
                <span className="state__dot" aria-hidden="true" />
                {(reading.fix ?? reading.detail).startsWith(reading.headline) ? (reading.fix ?? reading.detail) : reading.headline}
              </span>
              {(reading.fix ?? reading.detail).startsWith(reading.headline) ? null : (
                <span className="ax-sheet__detail">{reading.fix ?? reading.detail}</span>
              )}
            </>
          ) : null}
        </p>
        <GiveTo target={{ connectorId: addedId }} />
        <div className="ax-sheet__foot">
          <button type="button" className="sx-pill" onClick={() => actions.store.setAppsPage({ kind: 'app', connectorId: addedId })}>
            {reading?.tone === 'bad' ? 'Fix its settings' : 'Open it'}
          </button>
          <button type="button" className="sx-pill sx-pill--primary" onClick={() => actions.store.setAppsSheet(null)}>
            Done
          </button>
        </div>
      </>
    );
  }

  const risky = entry.risk === 'publishes' || entry.risk === 'money';
  return (
    <>
      <SheetHead tile={tile} title={entry.label} sub={entry.blurb} />
      {risky ? (
        <p className="ax-sheet__note" title="Every change asks you first, even on an agent set to never ask, and a scheduled run cannot do it.">
          {/* Mercury said "cannot send money" right above "Moves money": a read-only sign-in says what it is. */}
          {entry.risk === 'money' && readOnlyScopes(entry.scopes) ? 'Read-only · money stays locked, and asks you first' : CONNECTOR_RISK_LABELS[entry.risk]}
        </p>
      ) : null}
      {phase === 'soon' ? (
        <div className="ax-sheet__soon">
          <p className="ax-sheet__soonlabel">{entry.blocker ? CONNECTOR_BLOCKER_LABELS[entry.blocker] : 'Not available yet'}</p>
          <p className="ax-sheet__detail">{entry.pendingNote ?? `${entry.label} can’t be added yet.`}</p>
        </div>
      ) : (
        <div className="ax-sheet__flow">
          <ConnectFlow
            entry={entry}
            simple={simple}
            onConnected={connected}
            onOpenProblem={(connectorId) => actions.store.setAppsPage({ kind: 'app', connectorId })}
          />
        </div>
      )}
    </>
  );
}

function SkillPreview({
  slug,
  skills,
  onAdded,
}: {
  slug: string;
  skills: SkillItem[];
  onAdded: (s: { skillId: Id; name: string }) => void;
}): JSX.Element {
  const actions = useActions();
  const item = skills.find((s) => s.key === slug);
  const [busy, setBusy] = useState(false);
  const tile = (
    <span className="ax-skilltile" style={{ width: 40, height: 40 }} aria-hidden="true">
      <Page size={20} />
    </span>
  );
  if (!item) return <SheetHead tile={tile} title={slug} sub="Reading the library…" />;
  if (item.skillId) {
    return (
      <>
        <SheetHead
          tile={tile}
          title={item.name}
          sub={
            <span className="ax-added">
              <Check size={12} />
              Added
            </span>
          }
        />
        <GiveTo target={{ skillId: item.skillId }} />
        <div className="ax-sheet__foot">
          <button type="button" className="sx-pill" onClick={() => actions.store.setAppsPage({ kind: 'skill', skillId: item.skillId! })}>
            Open it
          </button>
          <button type="button" className="sx-pill sx-pill--primary" onClick={() => actions.store.setAppsSheet(null)}>
            Done
          </button>
        </div>
      </>
    );
  }
  return (
    <>
      <SheetHead tile={tile} title={item.name} sub={item.description} />
      <div className="ax-sheet__foot">
        <button
          type="button"
          className="sx-pill sx-pill--primary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void actions.addSkillFromLibrary(item.key).then((skill) => {
              setBusy(false);
              if (skill) onAdded({ skillId: skill.id, name: skill.title });
            });
          }}
        >
          {busy ? <Spinner size={12} /> : null}
          Add skill
        </button>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Pages inside the window                                             */
/* ------------------------------------------------------------------ */

function PageHead({ title, sub, lead, action }: { title: string; sub?: ReactNode; lead?: ReactNode; action?: ReactNode }): JSX.Element {
  const actions = useActions();
  return (
    <header className="ax-page__head">
      <button type="button" className="ax-back" aria-label="Back to Apps &amp; Skills" onClick={() => actions.store.setAppsPage(null)}>
        <ChevronLeft size={14} />
      </button>
      {lead}
      <div className="ax-page__titles">
        <Title>
          {title}
        </Title>
        {sub ? <p className="ax-page__sub">{sub}</p> : null}
      </div>
      {action ? <div className="ax-page__action">{action}</div> : null}
    </header>
  );
}

function PageView({ page }: { page: AppsPage }): JSX.Element {
  if (page.kind === 'connected') return <ConnectedPage />;
  if (page.kind === 'app') return <AppPage connectorId={page.connectorId} />;
  if (page.kind === 'skill') return <SkillPage skillId={page.skillId} />;
  if (page.kind === 'telegram') return <TelegramPage />;
  return <PastePage />;
}

/**
 * Telegram, as a way to answer your agents: your own Telegram bot, paired
 * with one chat, gets Approve and Deny under each request. It lived in
 * Settings › Computer; Telegram is an app, so it is here. Payments still
 * need this computer.
 */
function TelegramPage(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  useEffect(() => {
    void actions.phone('phone.status', {});
  }, [actions]);
  const telegram = state.phone?.telegram ?? null;
  return (
    <>
      <PageHead
        title="Telegram"
        sub="Answer your agents from a Telegram chat: Approve and Deny under each request."
        lead={<ConnectorTile kind="telegram" size={32} />}
        action={
          state.catalog.some((e) => e.kind === 'telegram') ? (
            <button type="button" className="sx-pill" onClick={() => actions.store.setAppsSheet({ kind: 'add', connectorKind: 'telegram' })}>
              Add Telegram as an app
            </button>
          ) : null
        }
      />
      <div className="ax-body ax-body--page">
        {!state.phone ? (
          <p className="ax-empty__line">
            <Spinner size={12} /> Loading…
          </p>
        ) : telegram ? (
          <TelegramApprovals telegram={telegram} />
        ) : (
          <p className="ax-empty__line">Telegram answers need your Lobstack account. Log in with Lobstack in Settings first.</p>
        )}
      </div>
    </>
  );
}

/** A sign-in that asks only to read (Mercury's `read` and `offline_access`): nothing it grants can move money. Exported for its test. */
export function readOnlyScopes(scopes: readonly string[] | undefined): boolean {
  if (!scopes || scopes.length === 0) return false;
  return scopes.every((s) => s === 'read' || s === 'offline_access' || /(^|[:._-])read(only)?$/i.test(s));
}

/** The quiet way to the Telegram page, under the grid on All. */
function AnswerElsewhere(): JSX.Element {
  const actions = useActions();
  return (
    <section className="ax-sect" aria-labelledby="ax-answer">
      <div className="ax-sect__head">
        <h3 className="ax-sect__title" id="ax-answer">
          Answer from elsewhere
        </h3>
      </div>
      <ul className="ax-grid">
        <li className="ax-row">
          <button type="button" className="ax-row__hit" onClick={() => actions.store.setAppsPage({ kind: 'telegram' })}>
            <ConnectorTile kind="telegram" size={32} />
            <span className="ax-row__name">Telegram approvals</span>
          </button>
          <button type="button" className="ax-pill" onClick={() => actions.store.setAppsPage({ kind: 'telegram' })}>
            Set up
          </button>
        </li>
      </ul>
    </section>
  );
}

/** Everything connected: whether it works, who has it, a Test, and its page. */
function ConnectedPage(): JSX.Element {
  const state = useAppState();
  const simple = useSimple();
  return (
    <>
      <PageHead title={simple ? 'Connected apps' : 'Connected'} sub={state.connectors.length === 0 ? null : `${state.connectors.length} in this workspace`} />
      <div className="ax-body ax-body--page">
        {state.connectors.length === 0 ? (
          <div className="ax-empty ax-empty--tall">
            <p className="ax-empty__line">Nothing connected yet.</p>
            <p className="ax-empty__note">
              An app lets your agents work in one of your tools — your CRM, your support inbox, your code. Until you add one, they can
              still search and read the web.
            </p>
          </div>
        ) : (
          <ul className="ax-list">
            {state.connectors.map((c) => (
              <ConnectedRow key={c.id} connector={c} />
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function ConnectedRow({ connector }: { connector: Connector }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [checking, setChecking] = useState(false);
  const users = botsUsingConnector(state, connector.id);
  const entry = state.catalog.find((e) => e.kind === connector.kind);
  const reading = readConnector(connector, Date.now(), entry?.auth);
  return (
    <li className="ax-crow">
      <button type="button" className="ax-crow__hit" onClick={() => actions.store.setAppsPage({ kind: 'app', connectorId: connector.id })}>
        <ConnectorTile kind={connector.kind} size={32} />
        <span className="ax-crow__text">
          <span className="ax-crow__name">{connector.label}</span>
          <span className="ax-crow__sub">
            <span className={`state state--${reading.tone}`}>
              <span className="state__dot" aria-hidden="true" />
              {checking ? 'Testing…' : reading.headline}
            </span>
            <span className="ax-crow__users">
              {users.length === 0 ? 'No agent has it yet' : `Used by ${users.map((b) => b.name).join(', ')}`}
            </span>
          </span>
        </span>
      </button>
      <button
        type="button"
        className="sx-pill"
        disabled={checking}
        aria-label={`Test ${connector.label}`}
        onClick={() => {
          setChecking(true);
          void actions.testConnector(connector.id, { deep: true }).finally(() => setChecking(false));
        }}
      >
        {checking ? <Spinner size={12} /> : <Refresh size={12} />}
        Test
      </button>
      <ChevronRight size={14} className="ax-crow__chev" aria-hidden="true" />
    </li>
  );
}

/** An added app's page: the old drawer's editor -- status, tools, who has it, settings, remove. */
function AppPage({ connectorId }: { connectorId: Id }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const connector = state.connectors.find((c) => c.id === connectorId);
  const entry = connector ? state.catalog.find((e) => e.kind === connector.kind) : undefined;

  /* Removed from here (or anywhere): back to the grid. */
  useEffect(() => {
    if (!connector) actions.store.setAppsPage(null);
  }, [actions, connector]);
  if (!connector) return null;

  return (
    <>
      <PageHead
        title={connector.label}
        sub={entry?.blurb}
        lead={<ConnectorTile kind={connector.kind} size={36} />}
        action={
          entry && !entry.legacy && entry.status !== 'requested' ? (
            <button type="button" className="sx-pill" onClick={() => actions.store.setAppsSheet({ kind: 'add', connectorKind: entry.kind })}>
              Add another
            </button>
          ) : null
        }
      />
      <div className="ax-body ax-body--page ax-editor">
        <ConnectorEditor connector={connector} />
      </div>
    </>
  );
}

function SkillPage({ skillId }: { skillId: Id }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const skill = state.skills.find((s) => s.id === skillId);
  useEffect(() => {
    if (!skill) actions.store.setAppsPage(null);
  }, [actions, skill]);
  if (!skill) return null;
  return (
    <>
      <PageHead
        title={skill.title}
        sub={skill.description || 'No description yet — add one below so agents know when to use it.'}
        lead={
          <span className="ax-skilltile" style={{ width: 36, height: 36 }} aria-hidden="true">
            <Page size={18} />
          </span>
        }
      />
      <div className="ax-body ax-body--page ax-editor">
        <SkillDetail skill={skill} onRemoved={() => actions.store.setAppsPage(null)} giveTo={<GiveTo target={{ skillId: skill.id }} />} />
      </div>
    </>
  );
}

function PastePage(): JSX.Element {
  const actions = useActions();
  return (
    <>
      <PageHead title="Paste a skill" sub="A skill is a SKILL.md: a written method an agent follows for one kind of work." />
      <div className="ax-body ax-body--page ax-editor">
        <AddSkill onAdded={(skill) => actions.store.setAppsPage({ kind: 'skill', skillId: skill.id })} />
      </div>
    </>
  );
}

/** For a test: the label a chip shows. */
export { filterLabel };
