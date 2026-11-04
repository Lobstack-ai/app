import { useEffect, useMemo, useState } from 'react';
import { useActions, useAppState, type Actions } from '../state/app.js';
import { presenceFor, waitingCount, type AppState } from '../state/store.js';
import { displayChannelName } from '../lib/channel.js';
import { placeKey, useNavHistory, type NavHistory } from '../lib/navHistory.js';
import { railState, useRail, type RailSnapshot } from '../lib/railState.js';
import type { ShortcutId } from '../lib/shortcuts.js';
import { PresencePip } from './Rail.js';
import { BotSigil } from './Sigil.js';
import { goToPlace } from './TopBar.js';
import { Kbd } from './Kbd.js';
import { Bolt, CanvasIcon, Clock, CodeGlyph, Coins, Grid, Timeline, Gear, Hash, Home as HomeIcon, Inbox, Library as LibraryIcon, Page, Plug, Plus, Search, SidebarIcon, ChevronRight, TerminalIcon } from './Icon.js';
import type { HistoryHit } from '@harness/core';
import { previewText, searchPreview, type PreviewPart } from '../lib/searchPreview.js';
import { usePresence } from '../lib/presence.js';
import './palette.css';
import { terminalState } from '../lib/terminalState.js';
import { canvasState } from '../lib/canvasState.js';
import { SETTINGS_PLACES } from '../views/settings/sections.js';
import { codeContext, toggleCanvas } from '../lib/codeContext.js';
import { roleLine } from '../lib/format.js';

export interface Entry {
  id: string;
  label: string;
  hint: string;
  run: () => void;
  glyph: JSX.Element;
  badge?: number;
  /** A search hit's preview as runs of text, the match marked for bold (UX 17). `label` is its plain text. */
  parts?: PreviewPart[];
  /** Shown as a key cap on the right: the way to get here without the palette. */
  kbd?: ShortcutId;
  botId?: string;
}

export interface Group {
  heading: string;
  entries: Entry[];
}

const glyph = (icon: JSX.Element): JSX.Element => <span className="palette__glyph">{icon}</span>;

/**
 * Everything ⌘K offers, grouped.
 *
 * Pattern: ReUI c-command-8 (https://reui.io/r/c-command-8.json) -- a Recent
 * group on top, then the destinations, then the things you can do -- in this
 * palette's own rows. Kept as a function of state so a test can read it
 * without a DOM.
 *
 * Recent is only offered before you type: once there is a query, every match
 * is already in the groups below it, and listing it twice pushes the rest down.
 */
export function paletteGroups(
  state: AppState,
  actions: Actions,
  history: NavHistory,
  rail: RailSnapshot,
  query: string,
): Group[] {
  const recent: Entry[] = history.recent(5, placeKey(state.view)).map((p) => ({
    id: `recent-${p.key}`,
    label: p.label,
    hint: p.hint ?? 'Recently opened',
    glyph: p.botId ? (
      <BotSigil id={p.botId} name={p.hint ?? p.label} size={24} />
    ) : (
      glyph(<Clock />)
    ),
    run: () => goToPlace(actions, p),
  }));

  const bots: Entry[] = state.bots
    .filter((b) => !b.archived)
    .map((bot) => {
      const waiting = waitingCount(state, bot.id);
      return {
        id: bot.id,
        label: bot.name,
        hint: roleLine(bot.role),
        botId: bot.id,
        glyph: <BotSigil id={bot.id} name={bot.name} size={24} />,
        ...(waiting > 0 ? { badge: waiting } : {}),
        run: () => void actions.openBot(bot.id),
      };
    });

  const channels: Entry[] = state.channels
    .filter((c) => c.kind === 'channel' && !c.archived)
    .map((channel) => ({
      id: channel.id,
      label: displayChannelName(channel.name),
      hint: `${channel.memberBotIds.length} agents`,
      glyph: glyph(<Hash />),
      run: () => actions.openChannelHome(channel.id),
    }));

  const view = (
    id: string,
    label: string,
    hint: string,
    icon: JSX.Element,
    run: () => void,
    kbd?: ShortcutId,
  ): Entry => ({ id: `view-${id}`, label, hint, glyph: glyph(icon), run, ...(kbd ? { kbd } : {}) });

  const views: Entry[] = [
    view('home', 'Home', 'What is running and what needs you', <HomeIcon />, () => actions.setView({ kind: 'home' }), 'home'),
    view('library', 'Library', 'Every document your agents have written', <LibraryIcon />, () => actions.setView({ kind: 'library' }), 'library'),
    view('approvals', 'Approvals', 'Everything waiting on you', <Inbox />, () => actions.setView({ kind: 'approvals' }), 'approvals'),
    view('routines', 'Schedules', 'Work on a clock', <Clock />, () => actions.setView({ kind: 'routines' })),
    /* Triggers was reachable only through the rail's fold. This list is the
       keyboard route to anything behind that fold, so a destination missing
       from it is a destination with no keyboard route at all. */
    view('triggers', 'Events', 'Work started by something happening elsewhere', <Bolt />, () => actions.setView({ kind: 'triggers' })),
    view('connectors', 'Apps & Skills', 'The apps your agents can reach, and what they have been taught', <Plug />, () => actions.setView({ kind: 'connectors' })),
    view('tables', 'Tables', 'Lists your agents read and keep up to date', <Grid />, () => actions.setView({ kind: 'tables' })),
    view('runs', state.simple ? 'What got done' : 'Runs', 'Everything your agents did, what it cost and who it was for', <Timeline />, () => actions.setView({ kind: 'runs' })),
    view('spend', 'Spend', 'Month to date', <Coins />, () => actions.setView({ kind: 'spend' })),
    view('performance', 'Performance', 'What each agent’s work costs and how you answered it', <Timeline />, () => actions.setView({ kind: 'performance' })),
    view('jobs', 'Jobs', 'Delegated work', <Timeline />, () => actions.setView({ kind: 'jobs' })),
    view('settings', 'Settings', 'Account, AI, permissions and the vault', <Gear />, () => actions.setView({ kind: 'settings' })),
  ];
  /* Each settings tab by name, once you type: "Labs" or "Memory" found
     nothing, though that is where a switch a page mentions lives. Not in the
     list before you type, which is the short list of places. */
  const settingsTabs: Entry[] = SETTINGS_PLACES.map((t) =>
    view(`settings-${t.key}`, `Settings › ${t.label}`, t.hint, <Gear />, () => actions.setView({ kind: 'settings', tab: t.tab })),
  );

  const act = (
    id: string,
    label: string,
    hint: string,
    icon: JSX.Element,
    run: () => void,
    kbd?: ShortcutId,
  ): Entry => ({ id: `action-${id}`, label, hint, glyph: glyph(icon), run, ...(kbd ? { kbd } : {}) });

  const doable: Entry[] = [
    act('new-bot', 'New agent', 'Set one up from a starter or from scratch', <Plus />, () => actions.setView({ kind: 'first_bot' })),
    act('new-channel', 'Start a team', 'A few agents who work together, with a lead', <Plus />, () => actions.setView({ kind: 'new_channel' })),
    act('add-connector', 'Add an app', 'GitHub, Slack, a database, a folder', <Plug />, () => actions.setView({ kind: 'connectors' })),
    act('browse-skills', 'Browse skills', 'The skills library', <Page />, () => actions.setView({ kind: 'skills', tab: 'library' })),
    act('connected-apps', 'Connected apps', 'What is connected, whether it works, who has it', <Plug />, () =>
      actions.store.openApps({ filter: 'all', page: { kind: 'connected' } }),
    ),
    act('settings', 'Open settings', 'Account, AI, permissions and the vault', <Gear />, () => actions.setView({ kind: 'settings' })),
    /* The terminal is Advanced's (UX 15): Simple's palette does not offer it. */
    ...(state.simple
      ? []
      : [
          act('terminal', 'Toggle terminal', 'Shells in an agent’s working copy, and agents’ commands live (Ctrl+`)', <TerminalIcon />, () => terminalState.toggle()),
          act('new-terminal', 'New terminal', 'A shell where the agent on screen works', <TerminalIcon />, () => terminalState.requestNew()),
        ]),
    act('canvas', 'Toggle canvas', 'Files, an agent’s browser, automations and code, beside the conversation', <CanvasIcon />, () => toggleCanvas(state), 'canvas'),
  ];
  /*
   * The code of a repository, in the canvas: this conversation's, when it has
   * one, else each repository that is ready to read.
   */
  const here = codeContext(state);
  const hereRepo = here ? state.repos.find((r) => r.id === here.repoId) : undefined;
  if (here && hereRepo) {
    doable.push(
      act('code', 'Open code', `Branches, files and search in ${hereRepo.name}`, <CodeGlyph />, () =>
        canvasState.openCode(here.repoId, { threadId: here.threadId }),
      ),
    );
  } else {
    for (const r of state.repos.filter((x) => x.state === 'ready')) {
      doable.push(act(`code-${r.id}`, `Open code: ${r.name}`, 'Branches, files and search, in the canvas', <CodeGlyph />, () => canvasState.openCode(r.id, { threadId: null })));
    }
  }
  if (rail.band !== 'phone') {
    doable.push(
      act(
        'rail',
        rail.collapsed ? 'Expand sidebar' : 'Collapse sidebar',
        rail.collapsed ? 'Names beside the icons' : 'Icons only',
        <SidebarIcon />,
        () => railState.toggle(),
        'rail',
      ),
    );
  }
  if (history.canBack()) {
    doable.push(
      act('back', 'Go back', 'The place before this one', <ChevronRight style={{ transform: 'scaleX(-1)' }} />, () => {
        const p = history.back();
        if (p) goToPlace(actions, p);
      }, 'back'),
    );
  }
  if (history.canForward()) {
    doable.push(
      act('forward', 'Go forward', 'Where you went back from', <ChevronRight />, () => {
        const p = history.forward();
        if (p) goToPlace(actions, p);
      }, 'forward'),
    );
  }

  const q = query.trim().toLowerCase();
  const match = (e: Entry): boolean =>
    !q || e.label.toLowerCase().includes(q) || e.hint.toLowerCase().includes(q);

  const groups: Group[] = [
    ...(q ? [] : [{ heading: 'Recent', entries: recent }]),
    { heading: 'Agents', entries: bots.filter(match) },
    { heading: 'Teams', entries: channels.filter(match) },
    { heading: 'Go to', entries: [...views, ...(q ? settingsTabs : [])].filter(match) },
    { heading: 'Actions', entries: doable.filter(match) },
  ];
  return groups.filter((g) => g.entries.length > 0);
}

/** Search hits as palette rows: the words that matched, then where and when. */
export function messageEntries(state: AppState, actions: Actions, hits: readonly HistoryHit[]): Entry[] {
  return hits.map((h) => {
    // UX 17: the words only -- no Markdown, code, math, mermaid or callouts -- with the match near the start.
    const parts = searchPreview(h.snippet);
    const words = previewText(parts);
    const who = h.messageId ? '' : 'Conversation name · ';
    const bot = state.bots.find((b) => b.id === h.botId)?.name;
    return {
      id: `msg:${h.messageId ?? h.threadId}`,
      label: words || h.threadTitle || 'Untitled conversation',
      ...(words ? { parts } : {}),
      hint: `${h.decided ? 'Decision · ' : ''}${who}${h.threadTitle || 'Untitled'}${bot ? ` · ${bot}` : ''} · ${h.at.slice(0, 10)}`,
      glyph: glyph(<Timeline />),
      run: () => void actions.openThreadAt(h.threadId, h.messageId),
    };
  });
}

/** Cmd/Ctrl+K. Recent, bots, channels, views, then things to do; past messages as you type. */
export function CommandPalette(): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const history = useNavHistory();
  const rail = useRail();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (state.paletteOpen) {
      setQuery('');
      setIndex(0);
    }
  }, [state.paletteOpen]);

  /*
   * Past conversations, searched as you type (three letters or more, after a
   * short pause so each keystroke is not a query). Last, under everything the
   * palette already had, because jumping somewhere is still what it is for.
   */
  const [found, setFound] = useState<{ query: string; hits: HistoryHit[] }>({ query: '', hits: [] });
  useEffect(() => {
    const q = query.trim();
    if (!state.paletteOpen || q.length < 3) {
      setFound({ query: '', hits: [] });
      return undefined;
    }
    const t = window.setTimeout(() => {
      void actions.transport
        .request('history.search', { query: q, limit: 8 })
        .then((r) => setFound({ query: q, hits: r.hits }))
        .catch(() => setFound({ query: q, hits: [] }));
    }, 180);
    return () => window.clearTimeout(t);
  }, [query, state.paletteOpen, actions]);

  const groups = useMemo(() => {
    if (!state.paletteOpen) return [];
    const base = paletteGroups(state, actions, history, rail, query);
    const messages = messageEntries(state, actions, found.query === query.trim() ? found.hits : []);
    return messages.length ? [...base, { heading: 'Messages', entries: messages }] : base;
    // `history` is one object for the life of the app; its version is what
    // `useNavHistory` re-renders on, and a re-render recomputes this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, actions, history, rail, query, history.getVersion(), found]);
  const entries = useMemo(() => groups.flatMap((g) => g.entries), [groups]);

  const presence = usePresence(state.paletteOpen);
  if (!presence.mounted) return null;

  const choose = (i: number): void => {
    const entry = entries[i];
    if (!entry) return;
    actions.store.setPalette(false);
    entry.run();
  };

  let n = -1;

  return (
    <>
      <div
        className="palette__scrim"
        data-state={presence.state}
        onClick={() => actions.store.setPalette(false)}
        aria-hidden="true"
      />
      <div
        className="palette"
        role="dialog"
        aria-label="Go to"
        data-state={presence.state}
        onAnimationEnd={presence.onAnimationEnd}
      >
        <div className="palette__field">
          <Search />
          <input
            autoFocus
            className="palette__input"
            placeholder="Go to an agent, a team, a view, search past messages, or do something…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIndex((i) => (i + 1) % Math.max(entries.length, 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIndex((i) => (i - 1 + entries.length) % Math.max(entries.length, 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                choose(index);
              } else if (e.key === 'Escape') {
                actions.store.setPalette(false);
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <ul className="palette__list">
          {entries.length === 0 ? <li className="palette__empty">Nothing matches.</li> : null}
          {groups.map((g) => (
            <li key={g.heading} className="palette__section">
              <div className="palette__group" aria-hidden="true">
                {g.heading}
              </div>
              <ul className="palette__items" aria-label={g.heading}>
                {g.entries.map((entry) => {
                  n += 1;
                  const i = n;
                  return (
                    <li key={`${g.heading}:${entry.id}`}>
                      <button
                        type="button"
                        className={`palette__row${i === index ? ' is-active' : ''}`}
                        onMouseEnter={() => setIndex(i)}
                        onClick={() => choose(i)}
                      >
                        {entry.glyph}
                        <span className={`palette__label${entry.parts ? ' palette__label--hit' : ''}`}>
                          {/* Text nodes only: a message's own words can never become markup here. */}
                          {entry.parts
                            ? entry.parts.map((p, k) => (p.hit ? <strong key={k} className="palette__hit">{p.text}</strong> : <span key={k}>{p.text}</span>))
                            : entry.label}
                        </span>
                        <span className="palette__hint">{entry.hint}</span>
                        {entry.botId ? (
                          <PresencePip state={presenceFor(state, entry.botId).state} />
                        ) : null}
                        {entry.badge ? <span className="badge">{entry.badge}</span> : null}
                        {entry.kbd ? <Kbd shortcut={entry.kbd} className="palette__kbd" /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
