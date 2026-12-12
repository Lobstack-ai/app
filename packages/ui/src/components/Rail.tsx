import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useActions, useAppState } from '../state/app.js';
import { channelById, totalPending, type View } from '../state/store.js';
import { Bot as BotIcon, Gear, Home as HomeIcon, Inbox, Library as LibraryIcon, People, Plug, Bolt, Timeline, UpdateIcon } from './Icon.js';
import { LobMascot } from './avatars.js';
import { useUnread } from '../lib/unread.js';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.js';
import { Tooltip } from './Tooltip.js';
import { TipWithKey } from './Kbd.js';
import { ContextMenu } from './Menu.js';
import { railState, useRail, nextDest, type NavDest } from '../lib/railState.js';
import { sectionById, sectionEntry } from '../lib/sections.js';
import { useUpdateNotice } from './UpdateBanner.js';
import { DEST_LABEL, NavPanel, connTone } from './NavPanel.js';
import { focusPanel, useRoving } from './navRove.js';
import type { ShortcutId } from '../lib/shortcuts.js';
import './rail.css';

export { PresencePip, nearestScroll } from './NavPanel.js';

/*
 * The side navigation (docs/design/dual-side-nav.md): a slim rail of places
 * on the far left and, beside it, a panel showing what is in the one picked.
 * Both on the left; nothing on the right.
 *
 * The rail answers "where can I go?" in eight rows that never move, however
 * many agents and teams there are -- the lists that used to push the rooms
 * to the bottom edge of the old sidebar live in the panel now. Collapsed, the
 * rail is all there is (this replaces the old icon-rail mode), and pointing
 * at a place peeks its panel over the page.
 */

/** A count on a rail icon: the number, small, at its corner. */
function RailCount({ n }: { n: number }): JSX.Element {
  return (
    <span className="rail-count" aria-hidden="true">
      {n > 99 ? '99+' : n}
    </span>
  );
}

interface Place {
  dest: NavDest;
  glyph: JSX.Element;
  /** The shortcut shown in the tooltip, where it has one. */
  key?: ShortcutId;
  /** Tooltip under the name. */
  note?: string;
  /** The page it opens. None: the panel only (Agents, Teams). */
  view?: () => View;
}

const PLACES: Place[] = [
  { dest: 'home', glyph: <HomeIcon />, key: 'home', view: () => ({ kind: 'home' }) },
  { dest: 'approvals', glyph: <Inbox />, key: 'approvals', view: () => ({ kind: 'approvals' }) },
  { dest: 'agents', glyph: <BotIcon /> },
  { dest: 'teams', glyph: <People /> },
  { dest: 'library', glyph: <LibraryIcon />, key: 'library', view: () => ({ kind: 'library' }) },
  { dest: 'automations', glyph: <Bolt />, note: sectionById('automations').holds, view: () => sectionEntry('automations') },
  { dest: 'activity', glyph: <Timeline />, note: 'Runs, spend and performance', view: () => sectionEntry('activity') },
  { dest: 'apps', glyph: <Plug />, view: () => ({ kind: 'apps' }) },
];

/** The rail's word under an icon: shorter than the panel's title where it has to be. */
const SHORT: Partial<Record<NavDest, string>> = { automations: 'Automate', apps: 'Apps' };

function RailItem({
  label,
  short,
  tip,
  active,
  rove,
  onClick,
  onPointerEnter,
  onPointerLeave,
  glyph,
  badge,
  expanded,
}: {
  label: string;
  short: string;
  tip: ReactNode;
  active: boolean;
  rove: { 'data-rove': string; tabIndex: 0 | -1 };
  onClick: () => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  glyph: ReactNode;
  badge?: ReactNode;
  /** Agents and Teams open a panel, not a page: say whether it is showing. */
  expanded?: boolean;
}): JSX.Element {
  return (
    <Tooltip tip={tip} side="right">
      <button
        type="button"
        className={`rail-item${active ? ' is-active' : ''}`}
        onClick={onClick}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        aria-current={active ? 'true' : undefined}
        aria-label={label}
        aria-expanded={expanded}
        {...rove}
      >
        <span className="rail-item__glyph">{glyph}</span>
        <span className="rail-item__label" aria-hidden="true">
          {short}
        </span>
        {badge}
      </button>
    </Tooltip>
  );
}

const PEEK_OPEN_MS = 300;
const PEEK_CLOSE_MS = 250;

/**
 * The side navigation.
 *
 * `onNavigate` fires after anything that changes what the centre shows, so the
 * phone slide-over closes itself on the way out. On a desktop it is a no-op.
 */
export function Rail({ onNavigate }: { onNavigate?: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const rail = useRail();
  const update = useUpdateNotice();
  const unreadBots = useUnread(state.activeWorkspaceId);
  const pending = totalPending(state);
  const settingsOpen = state.settings !== null;
  const phone = rail.band === 'phone';
  const account = state.account?.status === 'ready' ? state.account.account : null;

  /* Whose layout this is: the person signed in, else this computer. */
  useEffect(() => {
    railState.setUser(account?.userId ?? null);
  }, [account?.userId]);

  /* The panel follows the page (railState.nextDest). */
  const inTeam = state.thread ? channelById(state, state.thread.channelId)?.kind === 'channel' : false;
  const viewKey = JSON.stringify(state.view);
  useEffect(() => {
    railState.choose(nextDest(railState.getSnapshot().dest, state.view.kind, inTeam));
    // The view's own fields are the dependency; `state.view` may be a new object each render.
  }, [viewKey, inTeam]);

  /* ---- peek: the panel over the page while collapsed ---- */
  const box = useRef<HTMLDivElement>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /* A peek opened by a click or a key stays until a pick, Escape or a click outside; one opened by hovering goes when the pointer does. */
  const sticky = useRef(false);
  const clearTimers = (): void => {
    if (openTimer.current) clearTimeout(openTimer.current);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    openTimer.current = null;
    closeTimer.current = null;
  };
  useEffect(() => clearTimers, []);
  const canPeek = rail.collapsed && !phone;
  const peeking = canPeek && rail.peek !== null;
  // A click anywhere outside the navigation closes a peek.
  useEffect(() => {
    if (!peeking) return undefined;
    const onDown = (e: PointerEvent): void => {
      if (!box.current?.contains(e.target as Node)) railState.peekAt(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [peeking]);

  const hoverIn = (dest: NavDest): void => {
    if (!canPeek) return;
    clearTimers();
    if (rail.peek) {
      if (!sticky.current) railState.peekAt(dest);
    } else {
      openTimer.current = setTimeout(() => {
        sticky.current = false;
        railState.peekAt(dest);
      }, PEEK_OPEN_MS);
    }
  };
  const hoverOut = (): void => {
    if (openTimer.current) clearTimeout(openTimer.current);
    openTimer.current = null;
  };
  const leaveNav = (): void => {
    if (!canPeek) return;
    hoverOut();
    if (!rail.peek || sticky.current) return;
    closeTimer.current = setTimeout(() => railState.peekAt(null), PEEK_CLOSE_MS);
  };
  const enterNav = (): void => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };

  const afterNav = (): void => {
    clearTimers();
    if (railState.getSnapshot().peek) railState.peekAt(null);
    onNavigate?.();
  };

  const pick = (place: Place): void => {
    clearTimers();
    railState.choose(place.dest);
    if (place.view) {
      actions.setView(place.view());
      afterNav();
      return;
    }
    // Agents and Teams have no page of their own: their panel is the place.
    if (canPeek) {
      sticky.current = true;
      railState.peekAt(rail.peek === place.dest ? null : place.dest);
    }
  };

  /* ---- keyboard: one Tab stop, ↑/↓ in the rail, → into the panel ---- */
  const activeDest = settingsOpen ? null : rail.dest;
  const { ref, rove, onFocus, move } = useRoving<HTMLElement>(settingsOpen ? 'settings' : activeDest);
  const onRailKey = (e: React.KeyboardEvent): void => {
    const key = (e.target as HTMLElement).dataset?.rove;
    if (!key) return;
    if (e.key === 'ArrowRight' && !e.altKey && !e.metaKey && !e.ctrlKey) {
      const place = PLACES.find((p) => p.dest === key);
      if (!place) return;
      e.preventDefault();
      if (canPeek) {
        sticky.current = true;
        railState.peekAt(place.dest);
      } else railState.choose(place.dest);
      // The panel renders on the next frame when it was hidden.
      requestAnimationFrame(() => focusPanel());
      return;
    }
    if (e.key === 'Escape' && peeking) {
      e.preventDefault();
      railState.peekAt(null);
      return;
    }
    move(e);
  };

  /* Right-click on the rail: the one preference it has. */
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  const tipFor = (place: Place): ReactNode => {
    const label = DEST_LABEL[place.dest];
    const words =
      place.dest === 'approvals' && pending > 0
        ? `${label} · ${pending} pending`
        : place.note
          ? `${label} · ${place.note}`
          : label;
    return place.key ? <TipWithKey label={words} shortcut={place.key} /> : words;
  };

  const badgeFor = (dest: NavDest): ReactNode => {
    if (dest === 'approvals' && pending > 0) return <RailCount n={pending} />;
    if (dest === 'agents' && unreadBots.size > 0) return <span className="rail-dot rail-dot--ink" aria-hidden="true" />;
    return null;
  };

  const labelFor = (dest: NavDest): string => {
    if (dest === 'approvals' && pending > 0) return `Approvals, ${pending} pending`;
    if (dest === 'agents' && unreadBots.size > 0) return 'Agents, unread replies';
    return DEST_LABEL[dest];
  };

  const tone = connTone(state);
  const showPanel = phone || !rail.collapsed;
  const shown = showPanel || peeking;

  return (
    <div
      ref={box}
      className={`sidenav${rail.collapsed && !phone ? ' is-collapsed' : ''}${peeking ? ' is-peeking' : ''}${rail.labels ? '' : ' no-labels'}`}
      onPointerEnter={enterNav}
      onPointerLeave={leaveNav}
    >
      <nav
        ref={ref}
        className="rail"
        aria-label="Workspace"
        onKeyDown={onRailKey}
        onFocus={onFocus}
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest('.wss')) return;
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        <WorkspaceSwitcher compact onNavigate={afterNav} />
        {/* Connection trouble: a dot under the workspace; the panel says it in words. */}
        {tone ? (
          <button
            type="button"
            className={`rail-conn-dot rail-conn-dot--${tone}`}
            aria-label={state.status === 'failed' ? 'Can’t reach the background service. Retry' : 'Reconnecting. Retry now'}
            title={state.status === 'failed' ? 'Can’t reach the background service' : 'Reconnecting…'}
            onClick={() => actions.transport.retry()}
          />
        ) : null}

        <div className="rail-places">
          {PLACES.map((place) => (
            <RailItem
              key={place.dest}
              label={labelFor(place.dest)}
              short={SHORT[place.dest] ?? DEST_LABEL[place.dest]}
              tip={tipFor(place)}
              active={activeDest === place.dest}
              rove={rove(place.dest)}
              onClick={() => pick(place)}
              onPointerEnter={() => hoverIn(place.dest)}
              onPointerLeave={hoverOut}
              expanded={place.view ? undefined : shown && rail.dest === place.dest}
              glyph={
                /* While something waits for a yes, the inbox becomes the app's own small Lob, looking up. */
                place.dest === 'approvals' && pending > 0 ? <LobMascot size={18} state="waiting" label="" /> : place.glyph
              }
              badge={badgeFor(place.dest)}
            />
          ))}
        </div>

        <div className="rail-foot">
          {update ? (
            <RailItem
              label={`Version ${update} is ready to install`}
              short="Update"
              tip={`Version ${update} is ready · Settings › Updates`}
              active={false}
              rove={rove('updates')}
              onClick={() => {
                actions.setView({ kind: 'settings', tab: 'updates' });
                afterNav();
              }}
              glyph={<UpdateIcon />}
              badge={<span className="rail-dot rail-dot--ink" aria-hidden="true" />}
            />
          ) : null}
          <RailItem
            label="Settings"
            short="Settings"
            tip={<TipWithKey label="Settings" shortcut="settings" />}
            active={settingsOpen}
            rove={rove('settings')}
            onClick={() => {
              actions.setView({ kind: 'settings' });
              afterNav();
            }}
            glyph={<Gear />}
          />
          {account ? (
            <Tooltip tip={`${account.name || account.email} · ${account.org.name}`} side="right">
              <button
                type="button"
                className="rail-account"
                aria-label={`Account: ${account.name || account.email}`}
                onClick={() => {
                  actions.setView({ kind: 'settings', tab: 'devices' });
                  afterNav();
                }}
                {...rove('account')}
              >
                {account.avatarUrl ? (
                  <img src={account.avatarUrl} alt="" draggable={false} />
                ) : (
                  <span aria-hidden="true">{initialsOf(account.name || account.email)}</span>
                )}
              </button>
            </Tooltip>
          ) : null}
        </div>
      </nav>

      {shown ? <NavPanel dest={rail.dest} peek={peeking} onNavigate={afterNav} /> : null}

      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: rail.labels ? 'Hide labels' : 'Show labels', onSelect: () => railState.setLabels(!rail.labels) },
            ...(phone ? [] : [{ label: rail.collapsed ? 'Show panel' : 'Hide panel', onSelect: () => railState.toggle() }]),
          ]}
        />
      ) : null}
    </div>
  );
}

function initialsOf(name: string): string {
  const words = name.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) return `${words[0]![0]}${words[1]![0]}`.toUpperCase();
  return (words[0] ?? '?').slice(0, 2).toUpperCase();
}
