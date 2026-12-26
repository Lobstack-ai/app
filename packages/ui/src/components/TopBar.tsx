import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { imeComposing } from '../lib/ime.js';
import { useActions, useAppState, useSimple, type Actions } from '../state/app.js';
import { crumbsFor, type Crumb, type CrumbTarget } from '../lib/breadcrumb.js';
import { AGENT_NAME_MAX, checkAgentName } from '../lib/agentName.js';
import { railState, useRail } from '../lib/railState.js';
import type { Place } from '../lib/navHistory.js';
import { CanvasIcon, ChevronRight, Search, SidebarIcon, TerminalIcon } from './Icon.js';
import { terminalState, useTerminalState } from '../lib/terminalState.js';
import { useCanvas } from '../lib/canvasState.js';
import { toggleCanvas } from '../lib/codeContext.js';
import { BotSigil } from './Sigil.js';
import { ChannelActivity } from './ChannelActivity.js';
import { Tooltip } from './Tooltip.js';
import { Kbd, TipWithKey } from './Kbd.js';
import './thread.css';
import './topbar.css';

/**
 * The bar over every view.
 *
 * Pattern: ReUI c-sidebar-1's inset header (https://reui.io/r/c-sidebar-1.json)
 * -- sidebar trigger, breadcrumb, the page's actions on the right -- at our
 * 52px `--header-h`, so its bottom edge is the rail head's.
 *
 * Only the thread had a bar before this; every other view's title was the
 * only thing saying where you were. The title stays in the page (it is the
 * page's headline, and Home's is the workspace's name); the bar says where the
 * page sits, and carries what you can do to it.
 *
 * A view hands its buttons over with `<TopBarActions>`, which portals them into
 * the slot here. Outside the shell -- a view rendered on its own in a test --
 * there is no slot, and the actions render where they stand instead.
 */

interface Slot {
  el: HTMLElement | null;
  register: () => () => void;
}

const SlotContext = createContext<Slot | undefined>(undefined);

/** The bar's side of the slot: where to put it, and whether anything is in it. */
const SlotSetter = createContext<{ setEl: (el: HTMLElement | null) => void; count: number }>({
  setEl: () => undefined,
  count: 0,
});

export function TopBarActions({ children }: { children: ReactNode }): JSX.Element | null {
  const slot = useContext(SlotContext);
  const register = slot?.register;
  useEffect(() => register?.(), [register]);
  if (!slot) return <>{children}</>;
  return slot.el ? createPortal(children, slot.el) : null;
}

/** The slot on its own: a LobstackOS window without the trail puts its page's buttons in its title bar. */
export function TopBarSlot({ className }: { className?: string }): JSX.Element {
  const { setEl } = useContext(SlotSetter);
  return <div className={className} ref={setEl} />;
}

/** Holds the slot for the bar and for every view under it. */
export function TopBarProvider({ children }: { children: ReactNode }): JSX.Element {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [count, setCount] = useState(0);
  const register = useCallback(() => {
    setCount((n) => n + 1);
    return () => setCount((n) => n - 1);
  }, []);
  const slot = useMemo(() => ({ el, register }), [el, register]);
  const setter = useMemo(() => ({ setEl, count }), [count]);
  return (
    <SlotContext.Provider value={slot}>
      <SlotSetter.Provider value={setter}>{children}</SlotSetter.Provider>
    </SlotContext.Provider>
  );
}

/** Go where a crumb points: a view, or a drawer over the current one. */
export function followCrumb(actions: Actions, to: CrumbTarget): void {
  if ('view' in to) actions.setView(to.view);
  else actions.setDrawer(to.drawer);
}

/** Go back to a place from history or the palette's Recent group. */
export function goToPlace(actions: Actions, place: Place): void {
  if (place.view.kind === 'thread') void actions.openThread(place.view.threadId);
  else actions.setView(place.view);
}

/**
 * The agent's name in the conversation header, renamed where it stands
 * (UX 7). The first agent no longer asks "What would you like to call me?":
 * its intro says to click the name, and this is that click. Enter or leaving
 * the field saves, Escape puts the old name back; a name another agent has is
 * said under the field and not saved. The sigil beside it still opens the
 * profile.
 */
export function CrumbRename({ crumb, initialEditing = false }: { crumb: Crumb; initialEditing?: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const botId = crumb.botId!;
  const [editing, setEditing] = useState(initialEditing);
  const [draft, setDraft] = useState(crumb.label);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    if (!editing) return;
    done.current = false;
    input.current?.focus();
    input.current?.select();
  }, [editing]);

  const check = checkAgentName(draft, botId, state.bots);
  const bad = check.kind === 'taken' || check.kind === 'long';
  const close = (save: boolean): void => {
    if (done.current) return;
    if (save && bad) return;
    done.current = true;
    setEditing(false);
    if (save && check.kind === 'ok') void actions.updateBot(botId, { name: check.name });
  };

  if (!editing) {
    return (
      <button
        type="button"
        className="crumbs__link crumbs__rename"
        aria-label={`Rename ${crumb.label}`}
        title="Click to rename"
        onClick={() => {
          setDraft(crumb.label);
          setEditing(true);
        }}
      >
        <span className="crumbs__name">{crumb.label}</span>
      </button>
    );
  }
  return (
    <span className="crumbs__edit">
      <input
        ref={input}
        className={`crumbs__input${bad ? ' is-bad' : ''}`}
        value={draft}
        aria-label="Agent name"
        aria-invalid={bad || undefined}
        aria-describedby={bad ? 'crumbs-rename-err' : undefined}
        maxLength={AGENT_NAME_MAX + 1}
        size={Math.max(6, Math.min(draft.length + 1, 28))}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          // Enter picks an input method's candidate and Escape cancels it: not ours.
          if (imeComposing(e)) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            close(true);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close(false);
          }
        }}
        onBlur={() => close(!bad)}
      />
      {bad ? (
        <span className="crumbs__err" id="crumbs-rename-err" role="alert">
          {check.kind === 'taken' ? `There is already an agent called ${check.name}.` : `Keep it under ${AGENT_NAME_MAX} letters.`}
        </span>
      ) : null}
    </span>
  );
}

export function TopBar(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const rail = useRail();
  const terminal = useTerminalState();
  const canvas = useCanvas();
  const canvasOn = canvas.items.length > 0 && !canvas.hidden;
  /*
   * Simple mode keeps the terminal out of sight (⌘` still opens it), and the
   * canvas button only once there is something on the canvas to bring back.
   */
  const simple = useSimple();
  const showTerminal = !simple || terminal.open;
  // The workbench only once something is on it: on Home or Library an empty one was a dead end ("Nothing open yet").
  const showCanvas = canvas.items.length > 0;
  const { setEl, count } = useContext(SlotSetter);
  const crumbs = crumbsFor(state);
  // A phone already has a bar with the page's name in it; this one only shows
  // there when it has something that bar does not.
  const phoneEmpty = count === 0 && !crumbs.some((c) => c.keepOnPhone);

  return (
    <header className={`topbar${phoneEmpty ? ' topbar--phone-empty' : ''}`}>
      {/* Only while the panel is hidden: shown, it has its own ⇤ (dual-side-nav.md), and two
          buttons for one switch side by side read as two different things. */}
      {rail.collapsed ? (
        <Tooltip side="bottom" tip={<TipWithKey label="Expand sidebar" shortcut="rail" />}>
          <button
            type="button"
            className="topbar__icon topbar__rail"
            aria-label="Expand sidebar"
            aria-expanded={false}
            onClick={() => railState.toggle()}
          >
            <SidebarIcon size={16} />
          </button>
        </Tooltip>
      ) : null}

      {/* Pattern: ReUI c-breadcrumb-1 (https://reui.io/r/c-breadcrumb-1.json). */}
      <nav className="crumbs" aria-label="Breadcrumb">
        <ol className="crumbs__list">
          {crumbs.map((c, i) => {
            const last = i === crumbs.length - 1;
            const body = (
              <>
                {c.botId ? <BotSigil id={c.botId} name={c.label} size={18} /> : null}
                <span className="crumbs__name">{c.label}</span>
              </>
            );
            return (
              <li
                key={c.id}
                className={`crumbs__item${c.keepOnPhone ? ' is-kept' : ''}${
                  last ? ' is-last' : ''
                }${c.botId ? ' is-bot' : ''}`}
              >
                {i > 0 ? (
                  <span className="crumbs__sep" aria-hidden="true">
                    <ChevronRight size={12} />
                  </span>
                ) : null}
                {last ? (
                  <span className="crumbs__page" aria-current="page">
                    {body}
                  </span>
                ) : c.botId && c.to ? (
                  <span className="crumbs__bot">
                    <button
                      type="button"
                      className="crumbs__link crumbs__sigil"
                      aria-label={`Open ${c.label}’s profile`}
                      title="Open agent profile"
                      onClick={() => followCrumb(actions, c.to!)}
                    >
                      <BotSigil id={c.botId} name={c.label} size={18} />
                    </button>
                    <CrumbRename crumb={c} />
                  </span>
                ) : c.to ? (
                  <button
                    type="button"
                    className="crumbs__link"
                    title={c.botId ? 'Open agent profile' : undefined}
                    onClick={() => followCrumb(actions, c.to!)}
                  >
                    {body}
                  </button>
                ) : (
                  <span className="crumbs__text">{body}</span>
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      {/* Agents working in this channel, live: a small Lob and a count. */}
      <ChannelActivity />

      <div className="topbar__actions" ref={setEl} />

      {/*
        The terminal and the canvas: chips like the thread's, with words while
        there is room for them (Brandon, 2026-10-03: "needs the word 'Terminal'
        when the screen is wide enough, needs to be exact like other buttons"),
        and the same widths for giving them up -- 1360px, or a canvas beside
        the conversation (conversations.css, canvas.css).
      */}
      {showTerminal ? (
      <Tooltip tip={<TipWithKey label={terminal.open ? 'Hide the terminal' : 'Terminal'} shortcut="terminal" />} side="bottom">
        <button
          type="button"
          className={`thread-head__chip thread-head__chip--terminal${terminal.open ? ' is-on' : ''}`}
          aria-label={terminal.open ? 'Hide the terminal' : 'Show the terminal'}
          aria-pressed={terminal.open}
          onClick={() => terminalState.toggle()}
        >
          <TerminalIcon />
          <span className="thread-head__chip-name">Terminal</span>
        </button>
      </Tooltip>
      ) : null}

      {showCanvas ? (
      <Tooltip tip={<TipWithKey label={canvasOn ? 'Hide the workbench' : 'Workbench'} shortcut="canvas" />} side="bottom">
        <button
          type="button"
          className={`thread-head__chip thread-head__chip--canvas${canvasOn ? ' is-on' : ''}`}
          aria-label={canvasOn ? 'Hide the workbench' : 'Show the workbench'}
          aria-pressed={canvasOn}
          onClick={() => toggleCanvas(actions.store.getSnapshot())}
        >
          <CanvasIcon />
          <span className="thread-head__chip-name">Workbench</span>
        </button>
      </Tooltip>
      ) : null}

      <Tooltip tip="Go to an agent, a team or a view" side="bottom">
        <button
          type="button"
          className="topbar__search"
          aria-label="Search and go to"
          onClick={() => actions.store.setPalette(true)}
        >
          <Search />
          <Kbd shortcut="palette" />
        </button>
      </Tooltip>
    </header>
  );
}
