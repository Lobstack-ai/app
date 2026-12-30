import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAppState } from '../../state/app.js';
import type { SettingsSection } from '../../lib/settingsSections.js';
import { G, p } from '../p.js';
import { Side } from '../parts.js';
import { mePrefs } from '../prefs.js';
import { About } from './settings/About.js';
import { Accessibility } from './settings/Accessibility.js';
import { Accounts } from './settings/Accounts.js';
import { Advanced } from './settings/Advanced.js';
import { Apps } from './settings/Apps.js';
import { Backup } from './settings/Backup.js';
import { Bluetooth } from './settings/Bluetooth.js';
import { Conversations } from './settings/Conversations.js';
import { Desk } from './settings/Desk.js';
import { AddComputer, AddPhone, Devices } from './settings/Devices.js';
import { Display } from './settings/Display.js';
import { HomePage } from './settings/Home.js';
import { LockScreen } from './settings/LockScreen.js';
import { Look } from './settings/Look.js';
import { Memory } from './settings/Memory.js';
import { ModelsPage } from './settings/Models.js';
import { Network } from './settings/Network.js';
import { Notifications } from './settings/Notifications.js';
import { Permissions } from './settings/Permissions.js';
import { Power } from './settings/Power.js';
import { Printers } from './settings/Printers.js';
import { Privacy } from './settings/Privacy.js';
import { Problem } from './settings/Problem.js';
import { SetupAgain } from './settings/SetupAgain.js';
import { Sound } from './settings/Sound.js';
import { Voice } from './settings/Voice.js';
import { SpendingPage } from './settings/Spending.js';
import { Team } from './settings/Team.js';
import { Time } from './settings/Time.js';
import { Update, useUpdateReady } from './settings/Update.js';
import { Vault } from './settings/Vault.js';
import { Face, useMe } from './settings/me.js';
import { EXT, GROUPS, PAGES, SIDE, topOf, type PageId } from './settings/pages.js';
import { GoContext, useGo } from './settings/rows.js';
import './settings/settings.css';

/**
 * Settings: the design's sidebar, its breadcrumb titles and its pages. Every
 * page is a file of its own in settings/; which one holds what is in pages.ts.
 */

/** Where an older link to Settings lands. Every section has one place. */
export const PLACE_OF: Record<SettingsSection, PageId> = {
  general: 'system',
  permissions: 'permissions',
  memory: 'memory',
  runtime: 'models',
  vault: 'vault',
  devices: 'devices',
  sharing: 'team',
  advanced: 'advanced',
  about: 'update',
};
/** Places inside General that have a page of their own here. Any page's own name works too. */
const GENERAL: Record<string, PageId> = { account: 'accounts', report: 'privacy', company: 'team', theme: 'look' };

export function placeFor(open: { section: SettingsSection; anchor?: string }): PageId {
  const to = open.section === 'general' ? open.anchor : undefined;
  if (!to) return PLACE_OF[open.section];
  return GENERAL[to] ?? (to in PAGES ? (to as PageId) : PLACE_OF.general);
}

export const VIEW: Record<PageId, () => JSX.Element | null> = {
  home: HomePage,
  system: () => <Group of="system" />,
  about: About,
  display: Display,
  sound: Sound,
  power: Power,
  notifications: Notifications,
  backup: Backup,
  apps: Apps,
  conversations: Conversations,
  advanced: Advanced,
  problem: Problem,
  setup: SetupAgain,
  bluetoothdevices: () => <Group of="bluetoothdevices" />,
  bluetooth: Bluetooth,
  devices: Devices,
  phone: AddPhone,
  computer: AddComputer,
  printers: Printers,
  network: Network,
  personalization: () => <Group of="personalization" />,
  look: Look,
  voice: Voice,
  desktop: Desk,
  lock: LockScreen,
  accounts: Accounts,
  team: Team,
  models: ModelsPage,
  spending: SpendingPage,
  time: Time,
  accessibility: Accessibility,
  privacy: Privacy,
  permissions: Permissions,
  memory: Memory,
  vault: Vault,
  update: Update,
};

export function SettingsApp({ front: _front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const open = state.settings;
  const [at, setAt] = useState<PageId>('home');
  const [query, setQuery] = useState('');
  const main = useRef<HTMLDivElement>(null);
  const me = useMe();
  const { photo } = mePrefs.use();
  const ready = useUpdateReady();

  useEffect(() => {
    if (open) setAt(placeFor(open));
  }, [open]);
  useLayoutEffect(() => {
    const target = open?.anchor ? main.current?.querySelector(`#sx-${CSS.escape(open.anchor)}`) : null;
    if (target) target.scrollIntoView({ block: 'start' });
    else main.current?.scrollTo(0, 0);
  }, [open, at]);

  const q = query.trim().toLowerCase();
  const found = (Object.keys(PAGES) as PageId[]).filter((id) => !(id in GROUPS) && !PAGES[id].hidden && `${PAGES[id].name} ${PAGES[id].words ?? ''}`.toLowerCase().includes(q));
  const top = topOf(at);
  const Page = VIEW[at];
  const { parent } = PAGES[at];
  return (
    <GoContext.Provider value={setAt as (page: string) => void}>
      <Side label="Settings" className="s3side">
        <button type="button" className={p('s3-me')} onClick={() => setAt('accounts')}>
          {photo ? <Face size={36} /> : <span className={p('me-av lg')} aria-hidden="true">{me.letters}</span>}
          <span className={p('two')}>
            <b>{me.name}</b>
            <small className={p('muted')}>{me.line}</small>
          </span>
        </button>
        <label className={p('search s3-q')}>
          <G i="search" s={14} />
          <input id="set-q" value={query} placeholder="Find a setting" aria-label="Find a setting" autoComplete="off" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
            if (e.key === 'Enter' && q && found[0]) setAt(found[0]);
            if (e.key === 'Escape' && query) {
              e.stopPropagation();
              setQuery('');
            }
          }} />
        </label>
        <div className={p('s3-nav')} data-id="settings-nav">
          {q ? (
            found.length === 0 ? (
              <p className={p('muted sm')} style={{ padding: '8px 12px' }}>
                No setting by that name
              </p>
            ) : (
              found.map((id) => <NavRow key={id} id={id} on={id === at} go={setAt} />)
            )
          ) : (
            SIDE.map((id, i) => (id === null ? <div key={i} className={p('s3-gap')} /> : <NavRow key={id} id={id} on={id === top} go={setAt} dot={id === 'update' && ready} />))
          )}
        </div>
      </Side>
      <div className={p('setmain s3main')} ref={main} tabIndex={-1} data-section={at}>
        <div className={p('h2 s3-title')}>
          {parent ? (
            <>
              <button type="button" className={p('s3-bc')} onClick={() => setAt(parent)}>
                {PAGES[parent].name}
              </button>
              <span className={p('s3-sep')}>
                <G i="chev_r" s={16} />
              </span>
              <span className={p('clip')}>{PAGES[at].name}</span>
            </>
          ) : (
            PAGES[at].name
          )}
        </div>
        <Page key={at} />
      </div>
    </GoContext.Provider>
  );
}

function NavRow({ id, on, go, dot = false }: { id: PageId; on: boolean; go: (id: PageId) => void; dot?: boolean }): JSX.Element {
  const { name, i, d } = PAGES[id];
  return (
    <button type="button" className={p('s3-i', on && 'on')} aria-current={on ? 'page' : undefined} title={name} onClick={() => go(id)}>
      <G {...(i ? { i } : {})} {...(d ? { d } : {})} s={18} />
      <span>{name}</span>
      {dot ? <i className={p('s3-dot')} /> : null}
    </button>
  );
}

/** A page that lists pages. */
function Group({ of }: { of: PageId }): JSX.Element {
  const go = useGo();
  return (
    <div className={p('sc-list')}>
      {GROUPS[of]!.map((id) => (
        <button key={id} type="button" className={p('sc-row big')} onClick={() => go(id)}>
          <G {...(PAGES[id].i ? { i: PAGES[id].i } : {})} {...(PAGES[id].d ? { d: PAGES[id].d } : {})} s={20} />
          <span className={p('two grow')}>
            <span>{PAGES[id].name}</span>
            <small className={p('muted')}>{PAGES[id].sub}</small>
          </span>
          {PAGES[id].out ? <G d={EXT} s={14} /> : <G i="chev_r" s={14} />}
        </button>
      ))}
    </div>
  );
}
