import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { astacProgram, CATALOG_GROUPS, type Id } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { goApp } from '../goApp.js';
import { useShelf } from '../custom/shelf.js';
import { startPlan } from '../models.js';
import { G, p } from '../p.js';
import { Body, Btn, Nav, Side } from '../parts.js';
import { setWall, useWall } from '../wallpaper.js';
import { openNewAgent } from './agents/newAgentAt.js';
import { useHere } from './store/here.js';
import { ItemPage } from './store/ItemPage.js';
import { CatalogItem, FIRST, lookFor } from './store/Catalog.js';
import { CODERS, find, fits, hasModel, MAIN, MORE, ROBOTICS, SHELVES, type Listing, type Page, type Shelf } from './store/listings.js';
import { GetProgram } from './store/Programs.js';
import { Robotics } from './store/Robotics.js';
import { useQuestGo, YourShelf } from './store/YourShelf.js';
import type { Act } from './store/parts.js';
import { useRatings } from './store/Ratings.js';
import { AddPack, ApproveService, ConnectApp, ConnectThrough, GetModel, RemoveIt, ReportIt } from './store/Sheets.js';
import { Customize, Discover, Found, Hardware, Installed, Knowledge, Models, OwnPage, Packages, Publish, Services, ShelfPage, TelegramPage } from './store/Shelves.js';
import { Updates } from './store/Updates.js';

/** Store: everything new comes from here, and everything you have is kept here. */

const SPARK = 'M12 3l2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6z';
const REFRESH = 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5';

/** Where the Store is: a shelf and its chip, one listing, or something typed. */
interface At {
  page: Page | 'own' | 'telegram';
  sub: string;
  id: string | null;
  connectorId: string | null;
  q: string;
}
const START: At = { page: 'discover', sub: 'All', id: null, connectorId: null, q: '' };
type SheetOf = { k: 'get' | 'remove' | 'report'; id: string };

export function StoreApp({ front }: { front: boolean; page: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const store = actions.store;
  const wall = useWall();
  const earned = useShelf();
  const here = useHere();
  useRatings();
  const [at, setAt] = useState<At>(START);
  const [trail, setTrail] = useState<At[]>([]);
  const [more, setMore] = useState(false);
  /** The team being made, so a second click can't make a second one. */
  const [making, setMaking] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetOf | null>(null);
  const go = (to: Partial<At>): void => {
    const next = { ...START, ...to };
    if (JSON.stringify(next) === JSON.stringify(at)) return;
    // Typing is one place, not one for each letter.
    setTrail((t) => (at.q && next.q ? t : [...t, at].slice(-40)));
    setAt(next);
    setSheet(null);
    if (MORE.includes(next.page as Shelf)) setMore(true);
  };
  const back = (): void => {
    setSheet(null);
    setAt(trail.at(-1) ?? START);
    setTrail((t) => t.slice(0, -1));
  };
  const open = (id: string): void => go(id.startsWith('cat:') ? { page: 'models', id } : id.startsWith('page:') ? { page: id.slice(5) as Page } : { page: here.all.find((l) => l.id === id)?.shelf ?? at.page, id });

  /* Asked for from somewhere else: an agent's page, a conversation's setup card, Settings. */
  const asked = state.apps;
  const heard = useRef<unknown>(null);
  useEffect(() => {
    if (!asked || heard.current === asked) return;
    heard.current = asked;
    const { page, sheet: over, filter, query, shelf, sub, item } = asked;
    const kindId = (kind: string): string => here.all.find((l) => l.app && l.app.key === kind)?.id ?? `app:${kind}`;
    if (page?.kind === 'app') {
      const c = store.getSnapshot().connectors.find((x) => x.id === page.connectorId);
      const l = here.all.find((x) => x.app?.connectorId === page.connectorId) ?? here.all.find((x) => x.app?.key === c?.kind);
      if (l) go({ page: 'apps', id: l.id, connectorId: page.connectorId });
      else heard.current = null;
    } else if (page?.kind === 'skill') {
      const l = here.all.find((x) => x.skill?.skillId === page.skillId);
      if (l) go({ page: 'skills', id: l.id });
      else heard.current = null;
    } else if (page?.kind === 'connected') go({ page: 'installed' });
    else if (page?.kind === 'paste') go({ page: 'own' });
    else if (page?.kind === 'telegram') go({ page: 'telegram' });
    else if (item?.startsWith('find:')) {
      lookFor({ q: item.slice(5) });
      go({ page: 'models', sub: 'Every Model' });
    } else if (item) go({ page: (shelf as Page) ?? 'apps', id: item });
    else if (shelf) go({ page: shelf as Page, ...(sub ? { sub } : {}) });
    else if (query) go({ q: query });
    else if (filter === 'skills') go({ page: 'skills' });
    else if (filter.startsWith('group:')) go({ page: 'apps', sub: CATALOG_GROUPS.find((g) => g.id === filter.slice(6))?.label ?? 'All' });
    if (over) {
      const id = over.kind === 'add' ? kindId(over.connectorKind) : `skill:${over.slug}`;
      if (over.kind === 'add') setSheet({ k: 'get', id });
      else go({ page: 'skills', id });
    }
    // Once for each time it is asked; `here.all` is read again only until what was asked for is in it.
  }, [asked, here.all]);

  /* An app or a playbook that went away takes its page with it. */
  const l = at.id ? here.all.find((x) => x.id === at.id) : undefined;
  const ready = state.catalog.length > 0 && here.library !== null;

  const getSkill = async (x: Listing): Promise<void> => {
    const got = await actions.addSkillFromLibrary(x.skill!.key);
    if (got) store.toast('info', `${got.title} is here. Pick who follows it`, { label: 'Pick', run: () => open(x.id) });
  };
  const act = (x: Listing): Act => {
    const see = (label = 'Open'): Act => ({ label, run: () => open(x.id) });
    if (x.app) return x.have ? (x.bad ? see('Fix It') : at.id === x.id ? { label: 'Connected', done: true } : see()) : x.cannot ? { label: 'Soon', title: x.cannot, ...(at.id === x.id ? {} : { run: () => open(x.id) }) } : { label: 'Get', run: () => setSheet({ k: 'get', id: x.id }) };
    if (x.skill) return x.have ? (x.update ? { label: 'Update', run: () => go({ page: 'updates' }) } : at.id === x.id ? { label: 'Installed', done: true } : see()) : { label: 'Get', run: () => void getSkill(x) };
    if (x.template) {
      const bot = x.have ? state.bots.find((b) => !b.archived && (b.role.trim().toLowerCase() === x.template!.role.trim().toLowerCase() || b.name.trim().toLowerCase() === x.template!.name.trim().toLowerCase())) : undefined;
      return bot && at.id !== x.id ? { label: 'Open', run: () => actions.setView({ kind: 'agent', botId: bot.id }) } : { label: 'Get', run: () => openNewAgent({ template: x.template!.id }) };
    }
    if (x.id === 'own:markets') return { label: 'Open', run: () => goApp('markets') };
    if (x.team && at.id !== x.id) return see('See It');
    if (x.team)
      return {
        label: making === x.team ? 'Setting Up…' : 'Get',
        run: () => {
          if (making) return;
          setMaking(x.team!);
          void actions.createTeam(x.team!).then((got) => {
            setMaking(null);
            if (got.ok) goApp('lobstack');
            else store.toast('warn', got.message);
          });
        },
      };
    if (x.id.startsWith('coder:'))
      return x.have
        ? { label: 'Open', run: () => goApp('code') }
        : {
            label: 'Log In',
            run: () => {
              startPlan(CODERS.find((c) => `coder:${c.id}` === x.id)!.plan);
              store.openSettings('runtime');
            },
          };
    if (x.service) return x.have ? { label: 'Approved', done: true } : x.cannot ? { label: 'Can’t Pay It', title: x.cannot } : { label: 'Add', run: () => setSheet({ k: 'get', id: x.id }) };
    if (x.model) {
      const { tag } = x.model;
      const pull = here.pulls.find((q) => q.model === tag);
      if (pull?.state === 'getting') return { label: pull.total > 0 ? `${Math.floor((pull.received / pull.total) * 100)}%` : 'Starting', progress: pull.total > 0 ? pull.received / pull.total : null };
      if (hasModel(here.detect, tag)) return { label: 'Installed', done: true };
      const room = fits(here.sizes[tag], here.detect);
      return room && !room.ok ? { label: 'Won’t Fit', title: `Needs about ${room.needGb} GB of memory. This computer has ${room.haveGb} GB` } : { label: 'Get', run: () => setSheet({ k: 'get', id: x.id }) };
    }
    if (x.pack) return { label: 'Get', run: () => setSheet({ k: 'get', id: x.id }) };
    if (x.program) {
      const bot = x.have ? state.bots.find((b) => !b.archived && astacProgram(b.runtime) === x.program!.name.replace(/\W/g, '')) : undefined;
      return bot ? { label: 'Open', run: () => actions.setView({ kind: 'agent', botId: bot.id }) } : { label: 'Get', run: () => setSheet({ k: 'get', id: x.id }) };
    }
    if (x.wall) return wall === x.wall ? { label: 'On Your Desktop', done: true } : { label: 'Use It', run: () => setWall(x.wall as Parameters<typeof setWall>[0]) };
    return see();
  };

  const installed = useMemo(() => here.all.filter((x) => (x.app || x.skill || x.model || x.service) && x.have), [here.all]);
  const shelf = (s: Shelf): Listing[] => here.all.filter((x) => x.shelf === s);
  const shared = { act, onOpen: open, here };
  const quest = useQuestGo((page, s) => go({ page, ...(s ? { sub: s } : {}) }));
  const body = ((): JSX.Element => {
    if (at.q.trim()) return <Found q={at.q.trim()} found={find(here.all, at.q)} {...shared} />;
    if (at.id?.startsWith('cat:'))
      return (
        <CatalogItem
          key={at.id}
          id={at.id.slice(4)}
          onSeller={(seller) => {
            lookFor({ ...FIRST, seller });
            go({ page: 'models', sub: 'Every Model' });
          }}
        />
      );
    if (at.id) {
      if (!l)
        return ready ? (
          <div className={p('st-ph')}>
            <div className={p('h1')}>It isn’t in the Store</div>
            <p className={p('muted')}>It may have been taken off, or it was removed from this computer</p>
          </div>
        ) : (
          <p className={p('muted')}>Reading the Store…</p>
        );
      const like = here.all.filter((x) => x.id !== l.id && x.shelf === l.shelf && !x.cannot && (l.program?.library ? x.program?.library === true : l.shelf === 'agents' || x.sub === l.sub)).slice(0, 4);
      return (
        <ItemPage
          key={l.id}
          l={l}
          connectorId={at.connectorId}
          here={here}
          act={act(l)}
          like={like}
          actOf={act}
          onOpen={open}
          onConnector={(connectorId) => setAt({ ...at, connectorId })}
          onAnother={() => setSheet({ k: 'get', id: l.id })}
          onRemove={l.app || l.skill || l.model || l.service ? () => setSheet({ k: 'remove', id: l.id }) : null}
          onReport={() => setSheet({ k: 'report', id: l.id })}
          onMaker={() => go({ q: l.maker && l.shelf !== 'apps' ? l.maker : 'Lobstack' })}
        />
      );
    }
    const sub = { sub: at.sub, onSub: (s: string): void => setAt({ ...at, sub: s }) };
    switch (at.page) {
      case 'agents':
        return <ShelfPage s="agents" all={shelf('agents')} {...sub} {...shared} />;
      case 'apps':
        return ready ? <ShelfPage s="apps" all={shelf('apps')} {...sub} {...shared} onTelegram={() => go({ page: 'telegram' })} /> : <p className={p('muted')}>Reading the Store…</p>;
      case 'services':
        return <Services all={shelf('services')} {...sub} {...shared} />;
      case 'models':
        return <Models all={shelf('models')} {...sub} {...shared} />;
      case 'lob':
        return <Packages all={here.all.filter((x) => x.shelf === 'lob' || x.program)} {...sub} {...shared} />;
      case 'robotics':
        return (
          <Robotics
            all={here.all}
            act={act}
            onOpen={open}
            onModels={() => {
              lookFor({ only: ['sees', 'tools'] });
              go({ page: 'models', sub: 'Every Model' });
            }}
          />
        );
      case 'shelf':
        return <YourShelf onGo={quest} />;
      case 'skills':
        return <Knowledge all={shelf('skills')} {...sub} {...shared} onOwn={() => go({ page: 'own' })} />;
      case 'looks':
        return <Customize {...sub} />;
      case 'drivers':
        return <Hardware detect={here.detect} />;
      case 'installed':
        return <Installed all={installed} {...shared} onRemove={(id) => setSheet({ k: 'remove', id })} />;
      case 'updates':
        return <Updates updates={here.updates} onDone={here.readUpdates} onOpen={(skillId) => open(here.all.find((x) => x.skill?.skillId === skillId)?.id ?? '')} />;
      case 'publish':
        return <Publish />;
      case 'own':
        return <OwnPage onMade={(skillId: Id) => store.set({ apps: { filter: 'all', page: { kind: 'skill', skillId } } })} />;
      case 'telegram':
        return <TelegramPage onApp={() => open('app:telegram')} has={here.all.some((x) => x.id === 'app:telegram')} />;
      default:
        return ready ? <Discover {...shared} go={(page, s) => go({ page, ...(s ? { sub: s } : {}) })} /> : <p className={p('muted')}>Reading the Store…</p>;
    }
  })();

  const row = (id: Page, name: string, d: string, end?: ReactNode): JSX.Element => (
    <Nav key={id} d={d} on={at.page === id && !at.q} end={end} onClick={() => go({ page: id })}>
      <span className={p('grow')}>{name}</span>
    </Nav>
  );
  const about = sheet ? here.all.find((x) => x.id === sheet.id) : undefined;
  const close = (): void => {
    setSheet(null);
    if (state.apps?.sheet) store.setAppsSheet(null);
  };

  return (
    <div className={p('wfull row stwrap')}>
      <Side label="Store" className="st-side">
        {row('discover', 'Discover', SPARK)}
        {MAIN.map((s) => (s === 'robotics' ? row(s, ROBOTICS.name, ROBOTICS.icon) : row(s, SHELVES[s].name, SHELVES[s].icon)))}
        <button type="button" className={p('nav st-moreb')} aria-expanded={more} onClick={() => setMore(!more)}>
          <G i="chevd2" s={16} />
          <span className={p('grow')}>{more ? 'Less' : 'More'}</span>
        </button>
        {more ? MORE.map((s) => row(s, SHELVES[s].name, SHELVES[s].icon)) : null}
        <div className={p('lsec')}>Yours</div>
        {row('shelf', 'Your Shelf', 'M4 5v14M20 5v14M4 11h16M4 18h16M8 11V6h3v5M14 11V8h3v3', earned.length > 0 ? <small className={p('muted num')}>{earned.length}</small> : null)}
        {row('installed', 'Installed', 'M5 12l5 5L20 7', installed.length > 0 ? <small className={p('muted num')}>{installed.length}</small> : null)}
        {row('updates', 'Updates', REFRESH, here.updates.length > 0 ? <span className={p('st-badge num')}>{here.updates.length}</span> : null)}
        <div className={p('grow')} />
        {row('publish', 'Publish on the Store', SHELVES.lob.icon)}
      </Side>
      <div className={p('st-main')}>
        <header className={p('mh st-mh')}>
          <Btn kind="ghost icon" aria-label="Back" disabled={trail.length === 0} onClick={back}>
            <G i="chev_l" s={16} />
          </Btn>
          <label className={p('st-q')}>
            <G i="search" s={16} />
            <input
              id="st-q"
              value={at.q}
              placeholder="Search apps, agents, models"
              aria-label="Search the Store"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => (e.target.value ? go({ page: at.page, q: e.target.value }) : back())}
              onKeyDown={(e) => {
                if (e.key !== 'Escape' || !at.q) return;
                e.stopPropagation();
                back();
              }}
            />
          </label>
          <span className={p('grow')} />
          <small className={p('muted st-hint clip')}>You choose which agent gets what</small>
        </header>
        <Body key={at.id ?? at.page} front={front} className="scroll st-body">
          {body}
        </Body>
        {sheet && about ? (
          sheet.k === 'remove' ? (
            <RemoveIt l={about} connectorId={at.id === about.id ? at.connectorId : null} here={here} onClose={close} />
          ) : sheet.k === 'report' ? (
            <ReportIt l={about} onClose={close} />
          ) : about.through && here.all.some((x) => x.id === `app:${about.through}`) ? (
            <ConnectThrough key={about.id} l={about} by={here.all.find((x) => x.id === `app:${about.through}`)!} onClose={close} />
          ) : about.app ? (
            <ConnectApp
              key={about.id}
              l={about}
              onClose={close}
              onDone={(connectorId) => {
                close();
                go({ page: 'apps', id: about.id, connectorId });
              }}
            />
          ) : about.program ? (
            <GetProgram key={about.id} l={about} onClose={close} />
          ) : about.service ? (
            <ApproveService l={about} here={here} onClose={close} />
          ) : about.model ? (
            <GetModel l={about} here={here} onClose={close} />
          ) : about.pack ? (
            <AddPack l={about} onClose={close} />
          ) : null
        ) : null}
      </div>
    </div>
  );
}
