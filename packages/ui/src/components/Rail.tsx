import type { PresenceState } from '@harness/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { roveIndex, rovingStop } from '../lib/keyboardNav.js';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { ConnectorTile } from './ConnectorIcon.js';
import {
  activeBotId,
  channelById,
  knownRepos,
  presenceFor,
  realChannels,
  totalPending,
  waitingCount,
  type AppState,
} from '../state/store.js';
import { bareChannelName } from '../lib/channel.js';
import {
  Timeline,
  Gear,
  Hash,
  Inbox,
  Plug,
  Plus,
  Trash,
  Bolt,
  Home as HomeIcon,
  Library as LibraryIcon,
} from './Icon.js';
import { BotSigil, initials } from './Sigil.js';
import { LobMascot } from './avatars.js';
import { lobForPresence } from '../lib/liveRuns.js';
import { unread, useUnread } from '../lib/unread.js';
import { botReadiness, readinessLevel } from '@harness/core';
import { ContextMenu, Confirm, type MenuItem } from './Menu.js';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.js';
import { DaemonWhy } from './DaemonWhy.js';
import { Tooltip } from './Tooltip.js';
import { TipWithKey } from './Kbd.js';
import { railState, useRail } from '../lib/railState.js';
import { isMacPlatform, shortcutLabel } from '../lib/shortcuts.js';
import { sectionById, sectionEntry, sectionOf, type SectionId } from '../lib/sections.js';
import './rail.css';

const PRESENCE_LABEL: Record<PresenceState, string> = {
  idle: 'Ready',
  working: 'Working',
  needs_you: 'Needs you',
  stuck: 'Stuck',
};

export function PresencePip({
  state,
  title,
}: {
  state: PresenceState;
  title?: string;
}): JSX.Element {
  return (
    <span
      className={`pip pip--${state}`}
      title={title ?? PRESENCE_LABEL[state]}
      role="img"
      aria-label={PRESENCE_LABEL[state]}
    />
  );
}

/** A row's place in the sidebar's one Tab stop (UX 22): its key, and whether it is the stop. */
interface Rove {
  'data-rove': string;
  tabIndex: 0 | -1;
}

/** A count on the narrow rail's icon: the number, small, where the dot was. */
function RailCount({ n }: { n: number }): JSX.Element {
  return (
    <span className="rail-count" aria-hidden="true">
      {n > 99 ? '99+' : n}
    </span>
  );
}

function RailRow({
  active: activeHere,
  settingsRow = false,
  onClick,
  onContextMenu,
  tip,
  channelId,
  rove,
  children,
}: {
  active: boolean;
  /** The Settings row: while its dialog is open, it is the one active row. */
  settingsRow?: boolean;
  rove?: Rove;
  /** A channel's row: found by it to keep the open channel in sight. */
  channelId?: string;
  onClick: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  /**
   * What the row says when the rail is icons only. The name is still in the
   * row -- visually hidden, so the button keeps its accessible name -- and this
   * is the only name a mouse user sees. Absent: no tooltip, as before.
   */
  tip?: ReactNode;
  children: React.ReactNode;
}): JSX.Element {
  /* One active row (A-22): with Settings open, the place under it stops
     looking selected too -- two rows lit read as two things open. */
  const settingsOpen = useAppState().settings !== null;
  const active = settingsOpen ? settingsRow : activeHere;
  const row = (
    <button
      type="button"
      className={`rail-row${active ? ' is-active' : ''}`}
      onClick={onClick}
      onContextMenu={onContextMenu}
      aria-current={active ? 'true' : undefined}
      data-rail-channel={channelId}
      {...rove}
    >
      {children}
    </button>
  );
  return tip ? (
    <Tooltip tip={tip} side="right">
      {row}
    </Tooltip>
  ) : (
    row
  );
}

/**
 * Where a scrolling list should be for a row to be in sight, moving as little
 * as possible: unchanged when the row is already in view, else just enough
 * to bring it in with a small margin at the edge it came in from. Rects are
 * in the same (viewport) coordinates.
 */
export function nearestScroll(
  scrollTop: number,
  box: { top: number; bottom: number },
  row: { top: number; bottom: number },
  margin = 8,
): number {
  if (row.top >= box.top && row.bottom <= box.bottom) return scrollTop;
  if (row.top < box.top) return Math.max(0, scrollTop - (box.top - row.top) - margin);
  return scrollTop + (row.bottom - box.bottom) + margin;
}

function statusLine(state: AppState): { text: string; tone: string } | null {
  switch (state.status) {
    case 'open':
      return null;
    case 'connecting':
      return { text: 'Connecting…', tone: 'wait' };
    case 'reconnecting':
      return { text: 'Reconnecting…', tone: 'wait' };
    case 'failed':
      return { text: 'Can’t reach the background service', tone: 'bad' };
    default:
      return null;
  }
}

/**
 * The rail.
 *
 * `onNavigate` fires after anything that changes what the centre shows, so the
 * phone slide-over closes itself on the way out. On a desktop it is a no-op.
 */

/**
 * A section heading with the way to add to it on the same line.
 *
 * The button used to sit under the list, which put it in a different place
 * depending on how many bots you had and, past about eight, below the fold --
 * so the way to make the ninth was the one thing you had to scroll to find.
 * A header is a fixed target, and `+` next to a heading is the affordance
 * every list in every tool this sits beside already uses.
 *
 * The label lives in a Tooltip and `aria-label` rather than next to the glyph,
 * because "New bot" spelled out beside every heading is twice the words for
 * the same meaning -- but a bare `+` with no accessible name is a button a
 * screen reader announces as nothing at all.
 */
function SectionHead({
  title,
  addLabel,
  onAdd,
  collapsed = false,
  rove,
}: {
  title: string;
  rove?: Rove;
  addLabel: string;
  /** None: a list you can open but not add to from here. */
  onAdd?: () => void;
  collapsed?: boolean;
}): JSX.Element {
  return (
    <div className="rail-section__head">
      <h2 className="rail-section__title">{title}</h2>
      {onAdd ? (
        <Tooltip tip={addLabel} side={collapsed ? 'right' : 'top'}>
          <button type="button" className="rail-section__add" onClick={onAdd} aria-label={addLabel} {...rove}>
            <Plus size={14} />
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}

/*
 * The rail's footer: three rooms and Settings.
 *
 * It was "More", a fold of eight rows. Open, it grew over the lists above it,
 * and at 820px tall the channel rows were pushed out of view -- the rail spent
 * its height on plumbing and hid the work. Brandon, 2026-10-01: "there is a lot
 * going on in the menu." The eight are grouped by the question a person brings
 * (lib/sections.ts), each room is one row, and nothing folds: four rows always,
 * on the full rail and the icon rail alike.
 */
const ROOMS: Array<{ id: SectionId; glyph: JSX.Element }> = [
  { id: 'automations', glyph: <Bolt /> },
  { id: 'activity', glyph: <Timeline /> },
];


/** What a right-click in the rail landed on. */
type RailTarget =
  | { kind: 'bot'; id: string; name: string }
  | { kind: 'channel'; id: string; name: string };


export function Rail({ onNavigate }: { onNavigate?: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  /*
   * The agent row is lit for its own conversations only -- a DM. In a
   * channel's conversation the channel row is the one lit; the agent it was
   * opened with (`thread.botId`) is one of a team there, not where you are.
   */
  const inChannel = state.thread ? channelById(state, state.thread.channelId)?.kind === 'channel' : false;
  const active = inChannel ? null : activeBotId(state);
  /*
   * The channel you are in, kept in sight in the rail: a team just made from
   * a template lands at the foot of a long list, and a short window would
   * open its home with its row out of view. Only the rail's own list moves,
   * and only as far as it takes (`nearestScroll`) -- `scrollIntoView` would
   * also move every scrolling box around it and can push the workspace's
   * name off the top.
   */
  const scroller = useRef<HTMLDivElement>(null);
  const activeChannelId =
    state.view.kind === 'channel' ? state.view.channelId : state.view.kind === 'thread' && inChannel ? (state.thread?.channelId ?? null) : null;
  useEffect(() => {
    const box = scroller.current;
    if (!box || !activeChannelId) return undefined;
    const raf = requestAnimationFrame(() => {
      const row = box.querySelector<HTMLElement>(`[data-rail-channel="${CSS.escape(activeChannelId)}"]`);
      if (!row) return;
      const b = box.getBoundingClientRect();
      const r = row.getBoundingClientRect();
      const next = nearestScroll(box.scrollTop, { top: b.top, bottom: b.bottom }, { top: r.top, bottom: r.bottom });
      if (next !== box.scrollTop) box.scrollTop = next;
    });
    return () => cancelAnimationFrame(raf);
  }, [activeChannelId, state.channels.length]);
  const pending = totalPending(state);
  const conn = statusLine(state);
  const channels = realChannels(state);
  const bots = state.bots.filter((b) => !b.archived);
  const simple = useSimple();
  const unreadBots = useUnread(state.activeWorkspaceId);
  // The phone's slide-over is always the full rail; see lib/railState.ts.
  const rail = useRail();
  const collapsed = rail.collapsed && rail.band !== 'phone';
  const go = (fn: () => void) => (): void => {
    fn();
    onNavigate?.();
  };

  /*
   * One Tab stop for the whole sidebar (UX 22). Every row used to be its own
   * stop, so the page was twenty-odd Tabs away; now Tab enters the sidebar
   * once and the arrow keys move in it. The stop is the row you last had
   * focus on, else the row for where you are, else the first. The workspace
   * switcher keeps its own stop: its arrows open its list.
   */
  const roomId = sectionOf(state.view.kind)?.id ?? null;
  const activeKey =
    state.view.kind === 'home' || state.view.kind === 'approvals' || state.view.kind === 'library' || state.view.kind === 'apps'
      ? state.view.kind
      : active && state.view.kind === 'thread'
        ? `bot:${active}`
        : activeChannelId
          ? `channel:${activeChannelId}`
          : roomId
            ? `room:${roomId}`
            : state.settings !== null
              ? 'settings'
              : null;
  const roveKeys = [
    'home',
    'approvals',
    'library',
    'add:agents',
    ...(bots.length === 0 ? ['empty:agents'] : bots.map((b) => `bot:${b.id}`)),
    'add:teams',
    ...(channels.length === 0 ? ['empty:teams'] : channels.map((c) => `channel:${c.id}`)),
    'apps',
    ...ROOMS.map((r) => `room:${r.id}`),
    'settings',
  ];
  const navRef = useRef<HTMLElement>(null);
  const [roveFocus, setRoveFocus] = useState<string | null>(null);
  /* The row a keyboard opened the menu from: focus goes back to it when the menu closes. */
  const menuOpener = useRef<HTMLElement | null>(null);
  const stop = rovingStop(roveKeys, roveFocus, activeKey);
  const rove = (key: string): Rove => ({ 'data-rove': key, tabIndex: key === stop ? 0 : -1 });
  // Somewhere new from outside the sidebar (a key, a link): the stop follows you there.
  useEffect(() => {
    if (!navRef.current?.contains(document.activeElement)) setRoveFocus(null);
  }, [activeKey]);
  const onRailKey = (e: React.KeyboardEvent): void => {
    const target = e.target as HTMLElement;
    const key = target.dataset?.rove;
    if (!key || e.altKey || e.ctrlKey || e.metaKey) return;
    // The row's menu (Open, Mark unread, Delete) from the keyboard, where a right-click opens it.
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      if (!key.startsWith('bot:') && !key.startsWith('channel:')) return;
      e.preventDefault();
      menuOpener.current = target;
      const r = target.getBoundingClientRect();
      target.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 24, clientY: r.bottom }),
      );
      return;
    }
    if (e.shiftKey) return;
    const rows = [...(navRef.current?.querySelectorAll<HTMLElement>('[data-rove]') ?? [])].filter(
      (el) => el.getClientRects().length > 0,
    );
    const next = roveIndex(e.key, rows.indexOf(target), rows.length);
    if (next === null) return;
    e.preventDefault();
    // Not on to the Approvals page's own arrow keys, which listen on the window.
    e.stopPropagation();
    rows[next]?.focus();
  };

  /*
   * Right-click delete for both lists.
   *
   * `menu` and `confirm` are separate: the confirm strip has to outlive the
   * menu it was opened from (the menu closes itself on any click, including
   * the one that opens the confirm), so each carries its own copy of the
   * point it should appear at.
   */
  const [menu, setMenu] = useState<{ x: number; y: number; target: RailTarget } | null>(null);
  const [confirm, setConfirm] = useState<{ x: number; y: number; target: RailTarget } | null>(null);

  /* Deleting an agent also stops its schedules: say how many, so nothing stops unnoticed. */
  const scheduledFor = (botId: string): string => {
    const n = state.routines.filter((r) => r.botId === botId && r.enabled).length;
    return n === 0 ? '' : ` Its ${n === 1 ? 'schedule stops' : `${n} schedules stop`} too.`;
  };  const [busy, setBusy] = useState(false);

  // Closed, and the item it ran left focus nowhere: back to the row it was opened from.
  useEffect(() => {
    if (menu || confirm) return;
    const opener = menuOpener.current;
    menuOpener.current = null;
    const now = document.activeElement;
    if (opener?.isConnected && (!now || now === document.body)) opener.focus();
  }, [menu, confirm]);

  const openMenu = (e: React.MouseEvent, target: RailTarget): void => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, target });
  };

  const runDelete = async (target: RailTarget): Promise<void> => {
    setBusy(true);
    if (target.kind === 'bot') await actions.archiveBot(target.id);
    else await actions.deleteChannel(target.id);
    setBusy(false);
    setConfirm(null);
  };

  return (
    <nav
      ref={navRef}
      className={`rail${collapsed ? ' is-collapsed' : ''}`}
      aria-label="Workspace"
      onKeyDown={onRailKey}
      onFocus={(e) => {
        const key = (e.target as HTMLElement).dataset?.rove;
        if (key) setRoveFocus(key);
      }}
    >
      {/*
        No mark here any more. The menu bar above the window (TitleBar.tsx)
        is the window's top edge now, and the workspace -- the thing every row
        below belongs to -- is the first thing in the rail.
      */}

      {conn ? (
        <button
          type="button"
          className={`rail-conn rail-conn--${conn.tone}`}
          onClick={() => actions.transport.retry()}
        >
          <span className="rail-conn__dot" />
          <span className="rail-conn__text">{conn.text}</span>
          <span className="rail-conn__cta">retry</span>
        </button>
      ) : null}

      {/*
        * The reason, not just the symptom.
        *
        * A daemon that came up, served this window, and then died left the
        * user with this line and nothing else -- while the shell was holding
        * the daemon's own output the whole time, read by exactly one screen
        * the app can never return to once it has booted. This is the way back
        * to it, folded shut so it costs nothing when nobody opens it.
        */}
      {state.status === 'failed' && !collapsed ? <DaemonWhy compact /> : null}

      {/* On the icon rail the switcher sits outside the scrolling list, so the
          list it opens beside the rail is not clipped by the scroller. */}
      {collapsed ? <WorkspaceSwitcher compact onNavigate={onNavigate} /> : null}

      <div className="rail-scroll" ref={scroller}>
        {/* Above Bots, because every list below it belongs to the workspace
            this names -- and to no other. */}
        {collapsed ? null : <WorkspaceSwitcher onNavigate={onNavigate} />}

        {/* Home sits above the lists because it is about all of them: what
            every bot is doing, and what any of them needs from you. */}
        <nav className="rail-section rail-section--top" aria-label="Workspace">
          <RailRow
            active={state.view.kind === 'home'}
            rove={rove('home')}
            onClick={go(() => actions.setView({ kind: 'home' }))}
            tip={collapsed ? <TipWithKey label="Home" shortcut="home" /> : undefined}
          >
            <span className="rail-row__glyph">
              <HomeIcon />
            </span>
            <span className="rail-row__name">Home</span>
          </RailRow>
          {/* Under Home: asking is the product, so what is waiting on you is
              never below the fold. */}
          <RailRow
            active={state.view.kind === 'approvals'}
            rove={rove('approvals')}
            onClick={go(() => actions.setView({ kind: 'approvals' }))}
            tip={
              collapsed ? (
                <TipWithKey
                  label={pending > 0 ? `Approvals · ${pending} pending` : 'Approvals'}
                  shortcut="approvals"
                />
              ) : undefined
            }
          >
            {/* While something waits for a yes, the inbox becomes the app's
                own small Lob, looking up at you and blinking: the tray. It
                stands in for the collapsed rail's dot too, so there is one
                signal, not two. */}
            <span className="rail-row__glyph">
              {pending > 0 ? <LobMascot size={16} state="waiting" label="" /> : <Inbox />}
            </span>
            <span className="rail-row__name">Approvals</span>
            {pending > 0 ? (
              <span className="badge badge--needs" title={`${pending} pending`}>
                {pending}
              </span>
            ) : null}
            {/* The count itself on the narrow rail, not a dot (A-30). */}
            {pending > 0 ? <RailCount n={pending} /> : null}
          </RailRow>
          <RailRow
            active={state.view.kind === 'library'}
            rove={rove('library')}
            onClick={go(() => actions.setView({ kind: 'library' }))}
            tip={collapsed ? <TipWithKey label="Library" shortcut="library" /> : undefined}
          >
            <span className="rail-row__glyph">
              <LibraryIcon />
            </span>
            <span className="rail-row__name">Library</span>
          </RailRow>
        </nav>

        <section className="rail-section">
          <SectionHead
            title="Agents"
            addLabel="New agent"
            rove={rove('add:agents')}
            onAdd={go(() => actions.setView({ kind: 'first_bot' }))}
            collapsed={collapsed}
          />
          {bots.length === 0 ? (
            <button
              type="button"
              className="rail-empty rail-empty--btn"
              {...rove('empty:agents')}
              onClick={go(() => actions.setView({ kind: 'first_bot' }))}
            >
              <LobMascot size={20} expression="idle" label="" className="rail-empty__lob" />
              No agents yet — add one.
            </button>
          ) : (
            bots.map((bot) => {
              const p = presenceFor(state, bot.id);
              const notReady =
                p.state === 'idle' &&
                readinessLevel(
                  botReadiness({
                    bot,
                    auth: state.auth,
                    models: state.models,
                    repos: knownRepos(state),
                    connectors: state.connectors,
                    presence: p,
                  }),
                ) === 'block';
              const waiting = waitingCount(state, bot.id);
              const asks = p.pendingApprovals;
              // Paused over its budget, its presence says idle, but it is waiting on
              // you (waitingCount counts it). Only then: a stuck agent stays stuck.
              const live = lobForPresence(p.budgetPaused ? { ...p, pendingApprovals: Math.max(p.pendingApprovals, waiting) } : p);
              const status = notReady
                ? 'Not ready'
                : `${PRESENCE_LABEL[p.state]}${p.budgetPaused ? ', paused over budget' : ''}`;
              const isUnread = unreadBots.has(bot.id);
              return (
                <RailRow
                  key={bot.id}
                  active={active === bot.id && state.view.kind === 'thread'}
                  rove={rove(`bot:${bot.id}`)}
                  onClick={go(() => void actions.openBot(bot.id))}
                  onContextMenu={(e) => openMenu(e, { kind: 'bot', id: bot.id, name: bot.name })}
                  tip={
                    collapsed
                      ? `${bot.name} · ${status}${waiting > 0 ? ` · ${waiting} waiting on you` : ''}${isUnread ? ' · unread' : ''}`
                      : undefined
                  }
                >
                  {/*
                    One signal per row. While the agent works, waits on you or
                    is stuck, a dot on its face's corner says so (Sigil.tsx);
                    at rest the row shows the not-ready ring or the idle dot
                    instead. Where the row already says it -- the count of
                    asks, the working mark beside the name -- the face's dot
                    stands down (rail.css `.sigil--told`), so nothing is said
                    twice. On the narrow rail the name is gone, so working
                    is the face's again.
                  */}
                  <BotSigil
                    id={bot.id}
                    name={bot.name}
                    size={22}
                    state={live}
                    className={
                      live === 'waiting' && asks > 0
                        ? 'sigil--told'
                        : live === 'working' && p.state === 'working' && waiting === 0
                          ? 'sigil--told sigil--told-wide'
                          : undefined
                    }
                  />
                  {/* On the narrow rail, the agent's letters under its face:
                      faces differ by colour, and colour alone is not a name (A-30). */}
                  <span className="rail-initials" aria-hidden="true">
                    {initials(bot.name)}
                  </span>
                  {/*
                    UX 18, one state per row, beside the name: at rest
                    nothing; working, a small mark that moves (still under
                    reduced motion); waiting on you, a count in ink, not gold;
                    something unread, a bold name until it is opened.
                  */}
                  <span className="rail-row__label">
                    <span className={`rail-row__name${isUnread ? ' is-unread' : ''}`}>{bot.name}</span>
                    {isUnread ? <span className="sr-only">, unread</span> : null}
                    {p.state === 'working' && waiting === 0 ? (
                      <span className="rail-working" role="img" aria-label="Working" title="Working">
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : null}
                  </span>
                  {/*
                    An idle bot that can't do what it's set up for says so here,
                    before anybody asks it to and watches it fail. Working or
                    waiting states still win: they are what is true right now.
                    At rest with nothing wrong there is no mark at all.
                  */}
                  {live ? null : notReady ? (
                    <span
                      className="pip pip--blocked"
                      role="img"
                      aria-label="Not ready"
                      title="Not ready — open it to see what to fix"
                    />
                  ) : p.state !== 'idle' ? (
                    <PresencePip
                      state={p.state}
                      title={`${PRESENCE_LABEL[p.state]}${
                        p.budgetPaused ? ' — paused, over budget' : ''
                      }`}
                    />
                  ) : null}
                  {/* The number is its approvals only (A-32), so the agents'
                      numbers add up to Approvals'. Stuck or paused over budget
                      is on its face and in its tooltip, not in the count. */}
                  {asks > 0 ? (
                    <span className="badge badge--needs" title={`${asks} waiting on you`}>
                      {asks}
                    </span>
                  ) : null}
                  {asks > 0 ? <RailCount n={asks} /> : null}
                </RailRow>
              );
            })
          )}
        </section>

        {/*
          * Always here, even with nothing in it.
          *
          * This section used to disappear when the workspace had no channels,
          * which made "you can have channels" a fact you could only learn by
          * already having one. Now that one can be made from here, an empty
          * list with a way out of it is the more useful state.
          */}
        {/*
          * Teams (a channel is a team: several agents, a lead, one page).
          *
          * Simple mode used to list the teams that existed and nothing more,
          * with starting one tucked behind Agent templates. Now the "+" is
          * here in both modes and opens "Start a team" -- in Simple, the four
          * ready-made teams only -- so there is one obvious way to make one.
          * "Teams" on screen; `channel` stays the data's word.
          */}
        <section className="rail-section">
          <SectionHead
            title="Teams"
            addLabel="Start a team"
            rove={rove('add:teams')}
            onAdd={go(() => actions.setView({ kind: 'new_channel' }))}
            collapsed={collapsed}
          />
          {channels.length === 0 ? (
            <button
              type="button"
              className="rail-empty rail-empty--btn"
              {...rove('empty:teams')}
              onClick={go(() => actions.setView({ kind: 'new_channel' }))}
            >
              <LobMascot size={20} expression="idle" label="" className="rail-empty__lob" />
              No teams yet. Start one.
            </button>
          ) : (
            channels.map((channel) => (
              <RailRow
                key={channel.id}
                channelId={channel.id}
                rove={rove(`channel:${channel.id}`)}
                active={
                  (state.view.kind === 'thread' && state.thread?.channelId === channel.id) ||
                  (state.view.kind === 'channel' && state.view.channelId === channel.id)
                }
                onClick={go(() => actions.openChannelHome(channel.id))}
                onContextMenu={(e) =>
                  openMenu(e, { kind: 'channel', id: channel.id, name: channel.name })
                }
                tip={collapsed ? `#${bareChannelName(channel.name)}` : undefined}
              >
                <span className="rail-row__glyph rail-row__glyph--hash">
                  <Hash />
                </span>
                {/* On the narrow rail every team was the same #; its letters tell them apart (A-30). */}
                <span className="rail-tile" aria-hidden="true">
                  {initials(bareChannelName(channel.name))}
                </span>
                <span className="rail-row__name">{bareChannelName(channel.name)}</span>
              </RailRow>
            ))
          )}
        </section>
      </div>

      {/*
        Apps & Skills, two rooms and Settings, always open (see ROOMS). Approvals is not
        here any more: it moved up under Home, where the pending badge -- the
        one ambient sign that a bot is waiting on a person -- is the second
        thing in the rail, not the last.
      */}
      <footer className="rail-foot">
        {/*
          Apps & Skills, first: a page of its own (views/apps, UX 10) that
          replaced the Tools room's Connectors and Skills, lit while you are on
          it -- and only then: adding one app from a conversation opens over
          the page you are on, which stays the lit one. Simple mode calls it
          "Apps", with the marks of what is connected. It used to say
          "Connect Apps" with three suggested marks before anything was, which
          made connecting look like a step to do first; an agent asks for an
          app in its conversation when a task needs one (SetupCard).
        */}
        <RailRow
          active={state.view.kind === 'apps'}
          rove={rove('apps')}
          onClick={go(() => actions.setView({ kind: 'apps' }))}
          tip={collapsed ? 'Apps & Skills' : undefined}
        >
          <span className="rail-row__glyph">
            <Plug />
          </span>
          {/* One name in both modes (UX sweep A-33): the window it opens, the
              breadcrumb and the menu all say Apps & Skills. */}
          <span className="rail-row__name">Apps &amp; Skills</span>
          {simple && state.connectors.length > 0 ? (
            <span className="rail-apps" aria-hidden="true">
              {[...new Set(state.connectors.map((c) => c.kind))].slice(0, 3).map((kind) => (
                <ConnectorTile key={kind} kind={kind} size={16} />
              ))}
            </span>
          ) : null}
        </RailRow>
        {ROOMS.map(({ id, glyph }) => {
          const room = sectionById(id);
          return (
            <RailRow
              key={id}
              active={sectionOf(state.view.kind)?.id === id}
              rove={rove(`room:${id}`)}
              onClick={go(() => actions.setView(sectionEntry(id)))}
              tip={collapsed ? `${room.label} · ${room.holds}` : undefined}
            >
              <span className="rail-row__glyph">{glyph}</span>
              <span className="rail-row__name">{room.label}</span>
            </RailRow>
          );
        })}
        <RailRow
          active={state.settings !== null}
          settingsRow
          rove={rove('settings')}
          onClick={go(() => actions.setView({ kind: 'settings' }))}
          tip={collapsed ? <TipWithKey label="Settings" shortcut="settings" /> : undefined}
        >
          <span className="rail-row__glyph">
            <Gear />
          </span>
          <span className="rail-row__name">Settings</span>
        </RailRow>
      </footer>

      {/*
        The grab strip on the rail's edge (ReUI c-sidebar-2's SidebarRail).
        Out of the tab order, as there: the top bar's button and ⌘B are the
        keyboard's way to the same toggle, and two tab stops for one switch
        only slow a keyboard down.
      */}
      {rail.band !== 'phone' ? (
        <button
          type="button"
          className="rail-edge"
          tabIndex={-1}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={`${collapsed ? 'Expand' : 'Collapse'} sidebar (${shortcutLabel('rail', isMacPlatform())})`}
          onClick={() => railState.toggle()}
        />
      ) : null}

      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            {
              label: 'Open',
              onSelect: go(() =>
                menu.target.kind === 'bot'
                  ? void actions.openBot(menu.target.id)
                  : actions.openChannelHome(menu.target.id),
              ),
            },
            ...(menu.target.kind === 'bot'
              ? [
                  /* A-27: the details were reachable only through the 16px
                     mark in the conversation's trail. */
                  {
                    label: 'Agent details',
                    onSelect: go(() => actions.setDrawer({ kind: 'bot', botId: menu.target.id })),
                  },
                  unreadBots.has(menu.target.id)
                    ? { label: 'Mark as read', onSelect: () => unread.clear(state.activeWorkspaceId, menu.target.id) }
                    : { label: 'Mark unread', onSelect: () => unread.mark(state.activeWorkspaceId, menu.target.id) },
                ]
              : []),
            {
              label: menu.target.kind === 'bot' ? 'Delete agent' : 'Delete team',
              danger: true,
              glyph: <Trash />,
              onSelect: () => {
                // The confirm names how many schedules stop; make sure they are loaded.
                if (menu.target.kind === 'bot') void actions.refreshRoutines();
                setConfirm({ x: menu.x, y: menu.y, target: menu.target });
              },
            },
          ]}
        />
      ) : null}

      {confirm ? (
        <Confirm
          place={{ x: confirm.x, y: confirm.y }}
          confirmLabel={confirm.target.kind === 'bot' ? 'Delete agent' : 'Delete team'}
          working={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void runDelete(confirm.target)}
          text={
            confirm.target.kind === 'bot' ? (
              <>
                Delete <strong>{confirm.target.name}</strong>? Its past conversations stay, but it
                stops running and answering.
                {scheduledFor(confirm.target.id)}
              </>
            ) : (
              <>
                Delete <strong>#{bareChannelName(confirm.target.name)}</strong>? Its past
                conversations stay, but nobody can ask it anything again.
              </>
            )
          }
        />
      ) : null}
    </nav>
  );
}
