import type { PresenceState } from '@harness/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { readRailFoot, useActions, useAppState, writeRailFoot } from '../state/app.js';
import {
  activeBotId,
  knownRepos,
  presenceFor,
  realChannels,
  totalPending,
  waitingCount,
  type AppState,
} from '../state/store.js';
import { bareChannelName } from '../lib/channel.js';
import {
  ChevronDown,
  ChevronRight,
  Coins,
  Grid,
  Timeline,
  Gear,
  Hash,
  Inbox,
  Clock,
  Page,
  Plug,
  Plus,
  Trash,
  Bolt,
  More,
  Home as HomeIcon,
  Library as LibraryIcon,
} from './Icon.js';
import { BotSigil } from './Sigil.js';
import { botReadiness, readinessLevel } from '@harness/core';
import { ContextMenu, Confirm, focusFirstItem, onMenuKeyDown, type MenuItem } from './Menu.js';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.js';
import { DaemonWhy } from './DaemonWhy.js';
import { Tooltip } from './Tooltip.js';
import { TipWithKey } from './Kbd.js';
import { usePresence } from '../lib/presence.js';
import { railState, useRail } from '../lib/railState.js';
import { isMacPlatform, shortcutLabel } from '../lib/shortcuts.js';
import type { View } from '../state/store.js';
import { LobstackMark } from './LobstackMark.js';
import './rail.css';

const PRESENCE_LABEL: Record<PresenceState, string> = {
  idle: 'Idle',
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

function RailRow({
  active,
  onClick,
  onContextMenu,
  tip,
  children,
}: {
  active: boolean;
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
  const row = (
    <button
      type="button"
      className={`rail-row${active ? ' is-active' : ''}`}
      onClick={onClick}
      onContextMenu={onContextMenu}
      aria-current={active ? 'true' : undefined}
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

function statusLine(state: AppState): { text: string; tone: string } | null {
  switch (state.status) {
    case 'open':
      return null;
    case 'connecting':
      return { text: 'Connecting…', tone: 'wait' };
    case 'reconnecting':
      return { text: 'Reconnecting…', tone: 'wait' };
    case 'failed':
      return { text: 'Can’t reach the daemon', tone: 'bad' };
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
}: {
  title: string;
  addLabel: string;
  onAdd: () => void;
  collapsed?: boolean;
}): JSX.Element {
  return (
    <div className="rail-section__head">
      <h2 className="rail-section__title">{title}</h2>
      <Tooltip tip={addLabel} side={collapsed ? 'right' : 'top'}>
        <button type="button" className="rail-section__add" onClick={onAdd} aria-label={addLabel}>
          <Plus size={14} />
        </button>
      </Tooltip>
    </div>
  );
}

/*
 * The rows behind "More", in order.
 *
 * Triggers sits next to Routines because they are the same question with a
 * different answer: a routine fires on a clock, a trigger fires when something
 * happens somewhere else. Putting them apart would make a person look for one
 * in the place they found the other.
 */
type MoreKind = 'routines' | 'triggers' | 'connectors' | 'tables' | 'skills' | 'runs' | 'spend' | 'settings';
/* Tables sits with Connectors: both are what a bot is given to work with.
   Runs sits with Spend: the same money, one run at a time. */
const MORE: Array<{ kind: MoreKind; label: string; glyph: JSX.Element }> = [
  { kind: 'routines', label: 'Routines', glyph: <Clock /> },
  { kind: 'triggers', label: 'Triggers', glyph: <Bolt /> },
  { kind: 'connectors', label: 'Connectors', glyph: <Plug /> },
  { kind: 'tables', label: 'Tables', glyph: <Grid /> },
  { kind: 'skills', label: 'Skills', glyph: <Page /> },
  { kind: 'runs', label: 'Runs', glyph: <Timeline /> },
  { kind: 'spend', label: 'Spend', glyph: <Coins /> },
  { kind: 'settings', label: 'Settings', glyph: <Gear /> },
];

/** One run is still Runs, as far as where-you-are goes. */
const isHere = (kind: MoreKind, view: View['kind']): boolean => kind === view || (kind === 'runs' && view === 'run');

/**
 * "More", on the icon rail.
 *
 * A fold that opens six rows downward inside a 64px column is six icons with
 * no names and no room to explain them, so on the icon rail the same six are a
 * menu that opens beside it -- the rail's own furniture (`.menu__pop`, the menu
 * keys in Menu.tsx) rather than a new kind of popup.
 */
function RailMoreMenu({ view, onGo }: { view: View; onGo: (kind: MoreKind) => void }): JSX.Element {
  const [open, setOpen] = useState(false);
  const presence = usePresence(open);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const here = MORE.some((m) => isHere(m.kind, view.kind));

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    globalThis.addEventListener('mousedown', onDown);
    return () => globalThis.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (open) focusFirstItem(box.current);
  }, [open]);

  return (
    <div className="rail-more" ref={box}>
      <Tooltip tip="More" side="right">
        <button
          type="button"
          ref={button}
          className={`rail-row${here ? ' is-active' : ''}`}
          aria-label="More"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="rail-row__glyph">
            <More />
          </span>
        </button>
      </Tooltip>
      {presence.mounted ? (
        <div
          className="menu__pop menu__pop--rail"
          role="menu"
          aria-label="More"
          data-state={presence.state}
          onAnimationEnd={presence.onAnimationEnd}
          onKeyDown={(e) =>
            onMenuKeyDown(e, (reason) => {
              setOpen(false);
              if (reason === 'escape') button.current?.focus();
            })
          }
        >
          {MORE.map((m) => (
            <button
              key={m.kind}
              type="button"
              role="menuitem"
              className={`menu__item${isHere(m.kind, view.kind) ? ' is-current' : ''}`}
              aria-current={isHere(m.kind, view.kind) ? 'true' : undefined}
              onClick={() => {
                setOpen(false);
                onGo(m.kind);
              }}
            >
              <span className="menu__glyph">{m.glyph}</span>
              {m.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** What a right-click in the rail landed on. */
type RailTarget =
  | { kind: 'bot'; id: string; name: string }
  | { kind: 'channel'; id: string; name: string };


export function Rail({ onNavigate }: { onNavigate?: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const active = activeBotId(state);
  const pending = totalPending(state);
  const conn = statusLine(state);
  const channels = realChannels(state);
  const bots = state.bots.filter((b) => !b.archived);
  // The phone's slide-over is always the full rail; see lib/railState.ts.
  const rail = useRail();
  const collapsed = rail.collapsed && rail.band !== 'phone';
  const go = (fn: () => void) => (): void => {
    fn();
    onNavigate?.();
  };

  /*
   * Right-click delete for both lists.
   *
   * `menu` and `confirm` are separate: the confirm strip has to outlive the
   * menu it was opened from (the menu closes itself on any click, including
   * the one that opens the confirm), so each carries its own copy of the
   * point it should appear at.
   */
  /* Read once, from localStorage or the viewport width. Lazy, because
     `readRailFoot` touches `matchMedia` and `localStorage` and there is no
     reason to do that on every render. */
  const [footOpen, setFootOpen] = useState(readRailFoot);
  const [menu, setMenu] = useState<{ x: number; y: number; target: RailTarget } | null>(null);
  const [confirm, setConfirm] = useState<{ x: number; y: number; target: RailTarget } | null>(null);
  const [busy, setBusy] = useState(false);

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
    <nav className={`rail${collapsed ? ' is-collapsed' : ''}`} aria-label="Workspace">
      {/*
        The mark alone, with no wordmark beside it.

        The name was there twice over: in this line and in the title bar three
        pixels above it, which is the one place an OS guarantees to put it. A
        product that says its own name twice in the top-left corner is using the
        widest row of the rail to tell you something you cannot have failed to
        notice.

        It is not aria-hidden any more, and that matters more than it looks.
        While the wordmark was rendered the mark was decoration and hiding it
        was right; with the wordmark gone, hiding it too would leave the header
        with no accessible name at all. So the alt text carries what the removed
        text used to say.
      */}
      <header className="rail-head">
        {/* Drawn, not a bitmap: sharp at every zoom, and in the theme's
            colours. See LobstackMark.tsx. */}
        <LobstackMark className="mark" size={24} title={state.product?.displayName ?? ''} />
        {/* The ⌘K hint that sat here is a button in the top bar now, where it
            is on every view and can be clicked. */}
      </header>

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

      <div className="rail-scroll">
        {/* Above Bots, because every list below it belongs to the workspace
            this names -- and to no other. */}
        {collapsed ? null : <WorkspaceSwitcher onNavigate={onNavigate} />}

        {/* Home sits above the lists because it is about all of them: what
            every bot is doing, and what any of them needs from you. */}
        <nav className="rail-section rail-section--top" aria-label="Workspace">
          <RailRow
            active={state.view.kind === 'home'}
            onClick={go(() => actions.setView({ kind: 'home' }))}
            tip={collapsed ? <TipWithKey label="Home" shortcut="home" /> : undefined}
          >
            <span className="rail-row__glyph">
              <HomeIcon />
            </span>
            <span className="rail-row__name">Home</span>
          </RailRow>
          <RailRow
            active={state.view.kind === 'library'}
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
            title="Bots"
            addLabel="New bot"
            onAdd={go(() => actions.setView({ kind: 'first_bot' }))}
            collapsed={collapsed}
          />
          {bots.length === 0 ? (
            <button
              type="button"
              className="rail-empty rail-empty--btn"
              onClick={go(() => actions.setView({ kind: 'first_bot' }))}
            >
              No bots yet — add one.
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
              const status = notReady
                ? 'Not ready'
                : `${PRESENCE_LABEL[p.state]}${p.budgetPaused ? ', paused over budget' : ''}`;
              return (
                <RailRow
                  key={bot.id}
                  active={active === bot.id && state.view.kind === 'thread'}
                  onClick={go(() => void actions.openBot(bot.id))}
                  onContextMenu={(e) => openMenu(e, { kind: 'bot', id: bot.id, name: bot.name })}
                  tip={
                    collapsed
                      ? `${bot.name} · ${status}${waiting > 0 ? ` · ${waiting} waiting on you` : ''}`
                      : undefined
                  }
                >
                  <BotSigil id={bot.id} name={bot.name} size={22} />
                  <span className="rail-row__name">{bot.name}</span>
                  {/*
                    An idle bot that can't do what it's set up for says so here,
                    before anybody asks it to and watches it fail. Working or
                    waiting states still win: they are what is true right now.
                  */}
                  {notReady ? (
                    <span
                      className="pip pip--blocked"
                      role="img"
                      aria-label="Not ready"
                      title="Not ready — open it to see what to fix"
                    />
                  ) : (
                    <PresencePip
                      state={p.state}
                      title={`${PRESENCE_LABEL[p.state]}${
                        p.budgetPaused ? ' — paused, over budget' : ''
                      }`}
                    />
                  )}
                  {waiting > 0 ? (
                    <span className="badge" title={`${waiting} waiting on you`}>
                      {waiting}
                    </span>
                  ) : null}
                  {/* The count's stand-in on the icon rail, where there is no
                      room for a number. */}
                  {waiting > 0 ? <span className="rail-dot" aria-hidden="true" /> : null}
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
        <section className="rail-section">
          <SectionHead
            title="Channels"
            addLabel="New channel"
            onAdd={go(() => actions.setView({ kind: 'new_channel' }))}
            collapsed={collapsed}
          />
          {channels.length === 0 ? (
            <button
              type="button"
              className="rail-empty rail-empty--btn"
              onClick={go(() => actions.setView({ kind: 'new_channel' }))}
            >
              No channels yet — make one.
            </button>
          ) : (
            channels.map((channel) => (
              <RailRow
                key={channel.id}
                active={
                  (state.view.kind === 'thread' && state.thread?.channelId === channel.id) ||
                  (state.view.kind === 'channel' && state.view.channelId === channel.id)
                }
                onClick={go(() => void actions.openChannel(channel.id))}
                onContextMenu={(e) =>
                  openMenu(e, { kind: 'channel', id: channel.id, name: channel.name })
                }
                tip={collapsed ? `#${bareChannelName(channel.name)}` : undefined}
              >
                <span className="rail-row__glyph">
                  <Hash />
                </span>
                <span className="rail-row__name">{bareChannelName(channel.name)}</span>
              </RailRow>
            ))
          )}
        </section>
      </div>

      {/*
        THE BOTTOM MENU FOLDS, AND APPROVALS DOES NOT FOLD WITH IT.

        Seven rows lived here permanently. Six of them are places you go
        occasionally; one of them is the only ambient signal in the whole app
        that a bot is blocked waiting on a human, because it carries the pending
        badge. `ApprovalTrail` already writes the rule this follows: fold the
        repetitive, never fold the thing that needs a decision. A fold that hid
        that badge would turn the one urgent row into a row you have to remember
        to go and look for.

        (Repositories used to be the fourth row. It is not a destination any
        more -- it is a chip in the thread header and a panel under it, where
        the bot it belongs to actually is.)
      */}
      <footer className={`rail-foot${footOpen && !collapsed ? ' is-open' : ''}`}>
        <RailRow
          active={state.view.kind === 'approvals'}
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
          <span className="rail-row__glyph">
            <Inbox />
          </span>
          <span className="rail-row__name">Approvals</span>
          {pending > 0 ? (
            <span className="badge" title={`${pending} pending`}>
              {pending}
            </span>
          ) : null}
          {pending > 0 ? <span className="rail-dot" aria-hidden="true" /> : null}
        </RailRow>

        {collapsed ? (
          <RailMoreMenu view={state.view} onGo={(kind) => go(() => actions.setView({ kind }))()} />
        ) : (
          <>
            <button
              type="button"
              className="rail-foot__toggle"
              aria-expanded={footOpen}
              onClick={() => {
                const next = !footOpen;
                setFootOpen(next);
                writeRailFoot(next);
              }}
            >
              <span className="rail-row__glyph">
                {footOpen ? <ChevronDown /> : <ChevronRight />}
              </span>
              <span className="rail-row__name">More</span>
            </button>

            {footOpen
              ? MORE.map((m) => (
                  <RailRow
                    key={m.kind}
                    active={isHere(m.kind, state.view.kind)}
                    onClick={go(() => actions.setView({ kind: m.kind }))}
                  >
                    <span className="rail-row__glyph">{m.glyph}</span>
                    <span className="rail-row__name">{m.label}</span>
                  </RailRow>
                ))
              : null}
          </>
        )}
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
                  : void actions.openChannel(menu.target.id),
              ),
            },
            {
              label: menu.target.kind === 'bot' ? 'Delete bot' : 'Delete channel',
              danger: true,
              glyph: <Trash />,
              onSelect: () => setConfirm({ x: menu.x, y: menu.y, target: menu.target }),
            },
          ]}
        />
      ) : null}

      {confirm ? (
        <Confirm
          place={{ x: confirm.x, y: confirm.y }}
          confirmLabel={confirm.target.kind === 'bot' ? 'Delete bot' : 'Delete channel'}
          working={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void runDelete(confirm.target)}
          text={
            confirm.target.kind === 'bot' ? (
              <>
                Delete <strong>{confirm.target.name}</strong>? Its past threads stay, but it stops
                running and answering.
              </>
            ) : (
              <>
                Delete <strong>#{bareChannelName(confirm.target.name)}</strong>? Its past threads
                stay, but nobody can post there again.
              </>
            )
          }
        />
      ) : null}
    </nav>
  );
}
