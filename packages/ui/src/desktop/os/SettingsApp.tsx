import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BotWalletView } from '@harness/core';
import { applyTheme, useActions, useAppState, useAppearance, type ThemeChoice } from '../../state/app.js';
import type { SettingsSection } from '../../lib/settingsSections.js';
import { RuntimeList } from '../../components/RuntimeList.js';
import { LobstackSignIn } from '../../components/LobstackSignIn.js';
import { BotSigil } from '../../components/Sigil.js';
import { useOwnRuntime } from '../../components/WhoDoesTheWork.js';
import { formatCents } from '../../lib/format.js';
import { useNotifyPrefs } from '../../lib/notify.js';
import { workName } from '../../lib/runtimes.js';
import { zoomIn, zoomLevel, zoomOut, zoomReset } from '../../lib/zoom.js';
import { SettingsSectionView } from '../../views/Settings.js';
import { SETTINGS_SECTIONS } from '../../views/settings/sections.js';
import { AdvancedRow, ConversationsGroup, NotificationsGroup, WorkspaceGroup } from '../../views/settings/General.js';
import { Group } from '../../views/settings/ui.js';
import '../../views/settings/settings.css';
import type { Glyph } from '../glyphs.js';
import { AppIcon, G, p } from '../p.js';
import { Btn, Link, Older, Side, Toggle, Two } from '../parts.js';
import { lettersOf } from '../shell/Launch.js';
import { useOnline } from '../shell/Bar.js';
import { setWall, useWall, WALLS } from '../wall.js';

/**
 * Settings, in the design's twelve parts. A part is a list that opens a page,
 * or one page. Each setting is the app's own, in one place.
 */

type PartId = 'home' | 'system' | 'devices' | 'network' | 'personalization' | 'accounts' | 'models' | 'spending' | 'time' | 'accessibility' | 'privacy' | 'update';
interface Part {
  id: PartId;
  name: string;
  i?: Glyph;
  d?: string;
  /** What else it is found by. */
  words: string;
  /** Space above it in the list. */
  gap?: boolean;
}

const HOME = 'M4 11l8-7 8 7v9h-5v-6H9v6H4z';
const PALETTE = 'M12 3a9 9 0 1 0 0 18c1 0 1.6-.8 1.6-1.6 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4-4-7.4-9-7.4zM7.5 12.5h.01M10 8h.01M14.5 8h.01';
const BODY = 'M12 4.5a1.5 1.5 0 1 1 0-.01M5 8.5l7 1.5 7-1.5M12 10v4.5M9 21l3-6.5 3 6.5';
const PARTS: readonly Part[] = [
  { id: 'home', name: 'Home', d: HOME, words: '' },
  { id: 'system', name: 'System', i: 'desk', words: 'notifications sound badge conversations history past runs export advanced labs data where it runs company name' },
  { id: 'devices', name: 'Bluetooth and Devices', i: 'bt', words: 'phone computer pair telegram approvals' },
  { id: 'network', name: 'Network and Internet', i: 'wifi', words: 'connection online offline' },
  { id: 'personalization', name: 'Personalization', d: PALETTE, words: 'theme light dark wallpaper color' },
  { id: 'accounts', name: 'Accounts', i: 'user', words: 'log in log out profile people team sharing' },
  { id: 'models', name: 'Models and Plans', i: 'chip', words: 'runtime claude chatgpt copilot key routing plan local', gap: true },
  { id: 'spending', name: 'Spending', i: 'coin', words: 'money limits budget cost' },
  { id: 'time', name: 'Time and Language', i: 'globe', words: 'clock zone region', gap: true },
  { id: 'accessibility', name: 'Accessibility', d: BODY, words: 'text size zoom motion keyboard' },
  { id: 'privacy', name: 'Privacy and Security', i: 'lock', words: 'permissions memory vault passwords cards what agents can do' },
  { id: 'update', name: 'LobstackOS Update', i: 'dl', words: 'version about report a problem' },
];

/** A page inside a part, for the parts that are lists. */
type Page = 'notifications' | 'conversations' | 'company' | 'advanced' | 'permissions' | 'memory' | 'vault' | 'team';
const PAGE_OF: Record<Page, { part: PartId; name: string }> = {
  notifications: { part: 'system', name: 'Notifications' },
  conversations: { part: 'system', name: 'Conversations' },
  company: { part: 'system', name: 'This Company' },
  advanced: { part: 'system', name: 'Advanced' },
  permissions: { part: 'privacy', name: 'What Agents Can Do' },
  memory: { part: 'privacy', name: 'What Agents Remember' },
  vault: { part: 'privacy', name: 'Passwords and Cards' },
  team: { part: 'accounts', name: 'People and Sharing' },
};

/** Where an older link to Settings lands. Every section has one place. */
export const PLACE_OF: Record<SettingsSection, { part: PartId; page?: Page }> = {
  general: { part: 'system' },
  permissions: { part: 'privacy', page: 'permissions' },
  memory: { part: 'privacy', page: 'memory' },
  runtime: { part: 'models' },
  vault: { part: 'privacy', page: 'vault' },
  devices: { part: 'devices' },
  sharing: { part: 'accounts', page: 'team' },
  advanced: { part: 'system', page: 'advanced' },
  about: { part: 'update' },
};

const Section = ({ id }: { id: SettingsSection }): JSX.Element => (
  <Older className="os-settings sx__body">
    <SettingsSectionView key={id} section={id} />
  </Older>
);

export function SettingsApp({ front: _front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const open = state.settings;
  const [at, setAt] = useState<{ part: PartId; page?: Page }>({ part: 'home' });
  const [query, setQuery] = useState('');
  const main = useRef<HTMLDivElement>(null);
  const account = state.account?.status === 'ready' ? state.account.account : null;
  const name = account?.name || account?.email || state.workspace?.name?.trim() || 'This Computer';

  useEffect(() => {
    if (open) setAt(open.section === 'general' && open.anchor === 'account' ? { part: 'accounts' } : open.section === 'general' && open.anchor === 'notifications' ? { part: 'system', page: 'notifications' } : PLACE_OF[open.section]);
  }, [open]);
  useLayoutEffect(() => {
    const target = open?.anchor ? main.current?.querySelector(`#sx-${CSS.escape(open.anchor)}`) : null;
    if (target) target.scrollIntoView({ block: 'start' });
    else main.current?.scrollTo(0, 0);
  }, [open, at]);

  const q = query.trim().toLowerCase();
  const found = PARTS.filter((x) => !q || `${x.name} ${x.words}`.toLowerCase().includes(q));
  const part = PARTS.find((x) => x.id === at.part)!;
  const go = (page: Page) => (): void => setAt({ part: PAGE_OF[page].part, page });

  return (
    <>
      <Side label="Settings" className="s3side">
        <button type="button" className={p('s3-me')} onClick={() => setAt({ part: 'accounts' })}>
          <span className={p('me-av lg')} aria-hidden="true">
            {lettersOf(name)}
          </span>
          <span className={p('two')}>
            <b>{name}</b>
            <small className={p('muted')}>{account?.name ? account.email : account ? '' : 'Not logged in'}</small>
          </span>
        </button>
        <label className={p('search s3-q')}>
          <G i="search" s={14} />
          <input id="set-q" value={query} placeholder="Find a setting" aria-label="Find a setting" autoComplete="off" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && found[0] && setAt({ part: found[0].id })} />
        </label>
        <div className={p('s3-nav')}>
          {found.map((x) => (
            <div key={x.id} style={{ display: 'contents' }}>
              {x.gap && !q ? <div className={p('s3-gap')} /> : null}
              <button type="button" className={p('s3-i', at.part === x.id && 'on')} aria-current={at.part === x.id ? 'page' : undefined} title={x.name} onClick={() => setAt({ part: x.id })}>
                <G {...(x.i ? { i: x.i } : {})} {...(x.d ? { d: x.d } : {})} s={18} />
                <span>{x.name}</span>
              </button>
            </div>
          ))}
          {found.length === 0 ? <p className={p('muted sm')} style={{ padding: 10 }}>No setting matches “{query.trim()}”</p> : null}
        </div>
      </Side>
      <div className={p('setmain s3main')} ref={main} tabIndex={-1} data-section={at.page ?? at.part}>
        <div className={p('h2 s3-title')}>
          {at.page ? (
            <>
              <button type="button" className="os-crumb" onClick={() => setAt({ part: at.part })}>
                {part.name}
              </button>
              <G i="chev_r" s={16} />
              {PAGE_OF[at.page].name}
            </>
          ) : (
            part.name
          )}
        </div>
        {at.page ? <PageView page={at.page} /> : <PartView part={at.part} go={go} goPart={(id) => setAt({ part: id })} />}
      </div>
    </>
  );
}

function PageView({ page }: { page: Page }): JSX.Element {
  switch (page) {
    case 'notifications':
      return (
        <Older className="os-settings sx__body">
          <NotificationsGroup />
        </Older>
      );
    case 'conversations':
      return (
        <Older className="os-settings sx__body">
          <ConversationsGroup />
        </Older>
      );
    case 'company':
      return (
        <Older className="os-settings sx__body">
          <WorkspaceGroup />
        </Older>
      );
    case 'advanced':
      return (
        <>
          <Older className="os-settings sx__body">
            <Group label="Mode">
              <AdvancedRow />
            </Group>
          </Older>
          <Section id="advanced" />
        </>
      );
    case 'team':
      return <Section id="sharing" />;
    default:
      return <Section id={page} />;
  }
}

/** A row that opens a page. */
function Row({ i, d, name, note, end, onClick, big = true }: { i?: Glyph; d?: string; name: string; note?: string | undefined; end?: string | undefined; onClick: () => void; big?: boolean }): JSX.Element {
  return (
    <button type="button" className={p('sc-row', big && 'big')} onClick={onClick}>
      <G {...(i ? { i } : {})} {...(d ? { d } : {})} s={big ? 20 : 18} />
      {note ? (
        <Two grow note={note}>
          {name}
        </Two>
      ) : (
        <span className={p('grow')}>{name}</span>
      )}
      {end ? <small className={p('muted')}>{end}</small> : null}
      <G i="chev_r" s={14} />
    </button>
  );
}

const Card = ({ title, note, children, foot }: { title: string; note?: string; children: ReactNode; foot?: ReactNode }): JSX.Element => (
  <div className={p('scard2')}>
    <div className={p('sc-h')}>
      <b>{title}</b>
      {note ? <small className={p('muted')}>{note}</small> : null}
    </div>
    {children}
    {foot ? <div className={p('sc-f')}>{foot}</div> : null}
  </div>
);

function PartView({ part, go, goPart }: { part: PartId; go: (page: Page) => () => void; goPart: (id: PartId) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const prefs = useNotifyPrefs();
  switch (part) {
    case 'home':
      return <SettingsHome goPart={goPart} />;
    case 'system':
      return (
        <div className={p('sc-list')}>
          <Row i="desk" name="This Company" note="Its name, and what it is" end={state.workspace?.name} onClick={go('company')} />
          <Row d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0" name="Notifications" note="How agents get your attention" end={prefs.on ? 'On' : 'Off'} onClick={go('notifications')} />
          <Row i="chat" name="Conversations" note="How long they and past runs are kept, and taking them with you" onClick={go('conversations')} />
          <Row i="gear" name="Advanced" note="Model routing, early features, where it runs and where your data lives" onClick={go('advanced')} />
        </div>
      );
    case 'devices':
      return <Section id="devices" />;
    case 'network':
      return <Network />;
    case 'personalization':
      return <Personalization />;
    case 'accounts':
      return (
        <>
          <You />
          <Older className="os-settings sx__body">
            <Group id="account" label="Logging In">
              <LobstackSignIn variant="row" />
            </Group>
          </Older>
          <div className={p('sh3')}>Other People</div>
          <div className={p('sc-list')}>
            <Row i="users" name="People and Sharing" note="Your team, and agents to and from a file" onClick={go('team')} />
          </div>
        </>
      );
    case 'models':
      return (
        <Older className="os-settings sx__body">
          <RuntimeList plans />
        </Older>
      );
    case 'spending':
      return <Spending />;
    case 'time':
      return (
        <div className={p('scard')}>
          <div className={p('crow')}>
            <Two grow note="From this computer. Automations run in it">
              Time zone
            </Two>
            <span className={p('muted')}>{Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, ' ')}</span>
          </div>
          <div className={p('crow')}>
            <Two grow note="How dates and numbers are written, from this computer">
              Region
            </Two>
            <span className={p('muted')}>{new Date().toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>
          </div>
          <div className={p('crow')}>
            <Two grow note="The only one so far">
              Language
            </Two>
            <span className={p('muted')}>English</span>
          </div>
        </div>
      );
    case 'accessibility':
      return <Accessibility />;
    case 'privacy':
      return (
        <div className={p('sc-list')}>
          <Row i="shield" name="What Agents Can Do" note="What always asks first, folders, and using this computer" onClick={go('permissions')} />
          <Row i="mem" name="What Agents Remember" note="About you, your business and each agent" onClick={go('memory')} />
          <Row i="key" name="Passwords and Cards" note="Agents use them without seeing them" onClick={go('vault')} />
          <Row i="receipt" name="Receipts" note="Everything agents did, kept on this computer" onClick={() => actions.setView({ kind: 'receipts' })} />
        </div>
      );
    case 'update':
      return (
        <>
          <div className={p('up-h')}>
            <AppIcon src="/desktop/lobstack.webp" size={56} radius={15} />
            <span className={p('two grow')}>
              <b>LobstackOS{state.daemonVersion ? ` ${state.daemonVersion}` : ''}</b>
              <span className={p('muted')}>Nothing installs until you say so</span>
            </span>
          </div>
          <Section id="about" />
        </>
      );
  }
}

/** Who is using this computer. */
function You(): JSX.Element {
  const state = useAppState();
  const account = state.account?.status === 'ready' ? state.account.account : null;
  const name = account?.name || account?.email || 'Not Logged In';
  return (
    <div className={p('pp-you')}>
      <span className={`${p('ob-av')} os-you`} aria-hidden="true">
        {account ? lettersOf(name) : <G i="user" s={28} />}
      </span>
      <span className={p('two grow')}>
        <b>{name}</b>
        <small className={p('muted')}>{account?.name ? account.email : account ? '' : 'Your agents and files stay on this computer either way'}</small>
      </span>
    </div>
  );
}

function SettingsHome({ goPart }: { goPart: (id: PartId) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const own = useOwnRuntime();
  const online = useOnline();
  const { theme } = useAppearance();
  const month = state.spend?.totalUsd;
  const wall = useWall();
  const to = (section: SettingsSection) => (): void => actions.store.openSettings(section);
  return (
    <>
      <div className={p('sh-hero')}>
        <span className={p('sh-pc')}>
          <img src="/desktop/drift-dark.webp" alt="" />
        </span>
        <span className={p('two grow')}>
          <b>{state.workspace?.name?.trim() || 'This Computer'}</b>
          <small className={p('muted')}>LobstackOS{state.daemonVersion ? ` ${state.daemonVersion}` : ''}</small>
        </span>
        <button type="button" className={p('sh-st')} onClick={() => goPart('network')}>
          <G i={online ? 'wifi' : 'wifioff'} s={20} />
          <span className={p('two')}>
            <b>Internet</b>
            <small className={p('muted')}>{online ? 'Connected' : 'Not connected'}</small>
          </span>
        </button>
        <button type="button" className={p('sh-st')} onClick={() => goPart('update')}>
          <G i="dl" s={20} />
          <span className={p('two')}>
            <b>LobstackOS Update</b>
            <small className={p('muted')}>Check for a new one</small>
          </span>
        </button>
      </div>
      <div className={p('sh-grid')}>
        <div className={p('sh-col')}>
          <Card title="Recommended Settings" note="The ones people change most">
            <Row big={false} i="chip" name="What new jobs think with" end={workName(null, state.models, own)} onClick={to('runtime')} />
            <Row big={false} d={PALETTE} name="Theme" end={theme === 'system' ? 'Matches this computer' : theme === 'dark' ? 'Dark' : 'Light'} onClick={() => goPart('personalization')} />
            <Row big={false} d={BODY} name="Accessibility" end={`Text at ${Math.round(zoomLevel() * 100)}%`} onClick={() => goPart('accessibility')} />
            <Row big={false} i="shield" name="What agents can do" onClick={to('permissions')} />
          </Card>
          <Card title="Your Plans" note="AI plans you already pay for" foot={<Btn onClick={to('runtime')}>Manage Plans</Btn>}>
            <div className={p('sc-row static')}>
              <G i="chip" s={18} />
              <Two grow note="Used for every agent that doesn’t have its own">
                {workName(null, state.models, own)}
              </Two>
            </div>
          </Card>
        </div>
        <div className={p('sh-col')}>
          <Card
            title="Devices"
            note="Everything that can approve for you"
            foot={
              <>
                <Link onClick={() => goPart('devices')}>View All Devices</Link>
                <Btn onClick={() => goPart('devices')}>Add a Device</Btn>
              </>
            }
          >
            <Row big={false} i="desk" name="This computer" note="Where your agents run" onClick={() => goPart('devices')} />
          </Card>
          <Card title="Models This Month" note="Across every agent" foot={<Btn onClick={() => goPart('spending')}>See Spending</Btn>}>
            <div className={p('sc-big')}>
              <b className={p('num')}>{month === undefined ? '…' : formatCents(month)}</b>
            </div>
          </Card>
          <Card title="Personalize" foot={<Link onClick={() => goPart('personalization')}>More Personalization</Link>}>
            <Walls now={wall} />
          </Card>
        </div>
      </div>
    </>
  );
}

function Walls({ now }: { now: string }): JSX.Element {
  return (
    <div className={p('sh-walls')}>
      {WALLS.map(([id, name]) => (
        <button key={id} type="button" className={p('sh-wall', now === id && 'on')} title={name} aria-label={name} aria-pressed={now === id} onClick={() => setWall(id)}>
          <span className={p(`wthumb wt-${id}`)}>
            <img src="/desktop/drift-dark.webp" alt="" />
          </span>
        </button>
      ))}
    </div>
  );
}

function Personalization(): JSX.Element {
  const { theme } = useAppearance();
  const wall = useWall();
  const options: ReadonlyArray<readonly [ThemeChoice, string]> = [
    ['light', 'Light'],
    ['dark', 'Dark'],
    ['system', 'Match This Computer'],
  ];
  return (
    <>
      <div className={p('sh3')}>Theme</div>
      <div className={p('scard')}>
        <div className={p('crow')}>
          <Two grow note="Kept on this computer">
            Light or dark
          </Two>
          <div className={p('seg')} style={{ width: 340 }}>
            {options.map(([id, name]) => (
              <button key={id} type="button" className={p(theme === id && 'on')} aria-pressed={theme === id} onClick={() => applyTheme(id)}>
                {name}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className={p('sh3')}>Wallpaper</div>
      <div className={p('scard')} style={{ padding: 16 }}>
        <Walls now={wall} />
      </div>
    </>
  );
}

function Network(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const online = useOnline();
  return (
    <>
      <div className={p('scard')}>
        <div className={p('crow')}>
          <G i={online ? 'wifi' : 'wifioff'} s={20} />
          <Two grow note={online ? 'Through this computer’s own connection' : 'Agents that use a model on this computer can still work'}>
            {online ? 'Connected to the internet' : 'Not connected to the internet'}
          </Two>
        </div>
        <div className={p('crow')}>
          <G i="desk" s={20} />
          <Two grow note="The part of LobstackOS your agents run in">
            {state.status === 'open' ? 'Lobstack is running' : state.status === 'failed' ? 'Lobstack isn’t answering' : 'Reconnecting…'}
          </Two>
          {state.status === 'open' ? null : <Btn onClick={() => actions.transport.retry()}>Try Again</Btn>}
        </div>
      </div>
      <p className={p('muted s-lead')} style={{ marginTop: 10 }}>
        Wi-Fi, VPN and other networks are chosen in this computer’s own settings
      </p>
    </>
  );
}

function Accessibility(): JSX.Element {
  const [zoom, setZoom] = useState(zoomLevel);
  const calm = useMemo(() => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, []);
  const change = (how: () => Promise<void>) => (): void => void how().then(() => setZoom(zoomLevel()));
  return (
    <>
      <div className={p('sh3')}>Vision</div>
      <div className={p('scard')}>
        <div className={p('crow')}>
          <Two grow note="Everything on the screen, together">
            Text size
          </Two>
          <Btn kind="icon" aria-label="Smaller" onClick={change(zoomOut)}>
            <G i="zout" s={16} />
          </Btn>
          <Btn onClick={change(zoomReset)}>{Math.round(zoom * 100)}%</Btn>
          <Btn kind="icon" aria-label="Larger" onClick={change(zoomIn)}>
            <G i="zin" s={16} />
          </Btn>
        </div>
      </div>
      <div className={p('sh3')}>Motion</div>
      <div className={p('scard')}>
        <div className={p('crow')}>
          <Two grow note="Follows this computer’s own setting">
            Less motion
          </Two>
          <Toggle label="Less motion" on={calm} disabled onChange={() => undefined} />
        </div>
      </div>
      <p className={p('muted s-lead')} style={{ marginTop: 10 }}>
        Every part of LobstackOS works from the keyboard. Press Ctrl / to see the shortcuts
      </p>
    </>
  );
}

function Spending(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [wallets, setWallets] = useState<BotWalletView[]>([]);
  const bots = state.bots.filter((b) => !b.archived);
  const ids = bots.map((b) => b.id).join();
  useEffect(() => {
    let live = true;
    void Promise.all((ids ? ids.split(',') : []).map((botId) => actions.transport.request('wallet.get', { botId }).catch(() => null))).then((all) => live && setWallets(all.filter((w) => w !== null && w.wallet !== null) as BotWalletView[]));
    return () => {
      live = false;
    };
  }, [actions, ids]);
  const sent = wallets.reduce((n, w) => n + w.spent.todayUsd, 0);
  const limit = wallets.reduce((n, w) => n + (w.wallet?.rules.dailyUsd ?? 0), 0);
  const budgets = bots.filter((b) => b.budgetUsd > 0);
  return (
    <>
      <div className={p('scard sp-now')}>
        <div className={p('row')}>
          <span className={p('two grow')}>
            <small className={p('muted')}>Models, this month</small>
            <b className={p('num sp-big')}>{state.spend ? formatCents(state.spend.totalUsd) : '…'}</b>
          </span>
          <span className={p('two sp-r')}>
            <small className={p('muted')}>Money sent today</small>
            <b className={p('num')}>{formatCents(sent)}</b>
          </span>
          {limit > 0 ? (
            <span className={p('two sp-r')}>
              <small className={p('muted')}>Left today</small>
              <b className={p('num')}>{formatCents(Math.max(0, limit - sent))}</b>
            </span>
          ) : null}
        </div>
      </div>
      <div className={p('sh3')}>Limits</div>
      <div className={p('scard')}>
        {wallets.length + budgets.length === 0 ? <div className={p('crow muted')}>No agent has a budget or a wallet yet</div> : null}
        {bots
          .filter((b) => b.budgetUsd > 0 || wallets.some((w) => w.botId === b.id))
          .map((b) => {
            const rules = wallets.find((w) => w.botId === b.id)?.wallet?.rules;
            const parts = [b.budgetUsd > 0 ? `${formatCents(b.budgetUsd)} of models a month` : '', rules ? `${formatCents(rules.dailyUsd)} a day to pay with` : '', rules ? (rules.autoApproveUsd > 0 ? `auto approve up to ${formatCents(rules.autoApproveUsd)}` : 'auto approve off') : ''];
            return (
              <button key={b.id} type="button" className={p('crow wl-sr')} onClick={() => actions.setView({ kind: 'agent', botId: b.id })}>
                <span className={p('row g12 grow')}>
                  <BotSigil id={b.id} name={b.name} size={28} />
                  <Two note={parts.filter(Boolean).join(' · ')}>{b.name}</Two>
                </span>
                <small className={p('muted')}>Set on its page</small>
                <G i="chev_r" s={14} />
              </button>
            );
          })}
      </div>
      <div className={p('sh3')}>Always On</div>
      <div className={p('scard')}>
        <div className={p('crow')}>
          <span className={p('grow')}>Someone new asks you first</span>
          <span className={p('muted sm')}>That can’t be turned off</span>
        </div>
        <div className={p('crow')}>
          <span className={p('grow')}>Money and deleting ask you first</span>
          <span className={p('muted sm')}>Unless you set auto approve for a small amount</span>
        </div>
      </div>
      <div className={p('row g8')} style={{ marginTop: 14 }}>
        <Btn onClick={() => actions.setView({ kind: 'spend' })}>See Every Cost</Btn>
      </div>
    </>
  );
}

/** The sections, so a test can hold that each has a place here. */
export const OLD_SECTIONS = SETTINGS_SECTIONS.map((s) => s.id);
