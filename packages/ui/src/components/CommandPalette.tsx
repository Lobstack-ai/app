import { useEffect, useMemo, useRef, useState } from 'react';
import { applyTheme, readTheme, useActions, useAppState, type Actions, type ThemeChoice } from '../state/app.js';
import { presenceFor, waitingCount, type AppState } from '../state/store.js';
import { displayChannelName } from '../lib/channel.js';
import { placeKey, useNavHistory, type NavHistory } from '../lib/navHistory.js';
import { railState, useRail, type RailSnapshot } from '../lib/railState.js';
import type { ShortcutId } from '../lib/shortcuts.js';
import { PresencePip } from './Rail.js';
import { BotSigil } from './Sigil.js';
import { goToPlace } from './TopBar.js';
import { Kbd } from './Kbd.js';
import { Bolt, Bot as BotIcon, CanvasIcon, Clock, CodeGlyph, Coins, Grid, Timeline, Gear, Home as HomeIcon, People, Inbox, Library as LibraryIcon, Page, Plug, Plus, Search, SidebarIcon, ChevronRight, TerminalIcon } from './Icon.js';
import type { HistoryHit } from '@harness/core';
import { previewText, searchPreview, type PreviewPart } from '../lib/searchPreview.js';
import { usePresence } from '../lib/presence.js';
import './palette.css';
import { terminalState } from '../lib/terminalState.js';
import { canvasState } from '../lib/canvasState.js';
import { SETTINGS_PLACES } from '../views/settings/sections.js';
import { codeContext, toggleCanvas } from '../lib/codeContext.js';
import { roleLine } from '../lib/format.js';
import { fuzzyScore } from '../lib/fuzzy.js';
import { approveNextCandidate, approveNextHint, stillWaiting } from '../lib/approveNext.js';
import { appItems } from '../lib/appsCatalog.js';
import { ConnectorTile } from './ConnectorIcon.js';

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
  /** Other words it is found by (UX 23): Approvals by "approve", a theme by "appearance". */
  keywords?: readonly string[];
  /** Its whole label, over two lines if it needs them: "Approve next" says what it approves, never cut off. */
  full?: boolean;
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
  rail: Pick<RailSnapshot, 'band' | 'collapsed'>,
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
      glyph: glyph(<People />),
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
    { ...view('approvals', 'Approvals', 'Everything waiting on you', <Inbox />, () => actions.setView({ kind: 'approvals' }), 'approvals'), keywords: ['approve', 'decisions', 'deny'] },
    view('agents', 'Agents', 'Who works for you, and what each is doing', <BotIcon />, () => actions.setView({ kind: 'agents' })),
    view('teams', 'Teams', 'Agents that work together', <People />, () => actions.setView({ kind: 'teams' })),
    /* Schedules and events are one list now; the old words still find it. */
    {
      ...view('routines', 'Automations', 'Work on a schedule, or when something happens', <Bolt />, () => actions.setView({ kind: 'routines' })),
      keywords: ['schedules', 'events', 'triggers', 'routines'],
    },
    view('connectors', 'Apps & Skills', 'The apps your agents can reach, and what they have been taught', <Plug />, () => actions.setView({ kind: 'connectors' })),
    {
      ...view('tables', 'Tables', 'In Library: lists your agents read and keep up to date', <Grid />, () => actions.setView({ kind: 'tables' })),
      keywords: ['spreadsheet', 'rows'],
    },
    /* Runs, Performance and Budgets are one Spend page now, and usage and the plan moved in from Settings; their names still find it. */
    {
      ...view('spend', 'Spend', 'What your agents did and what it cost', <Coins />, () => actions.setView({ kind: 'spend' })),
      keywords: ['runs', 'performance', 'budgets', 'cost', 'what got done', 'usage', 'plan', 'credit', 'top up', 'billing'],
    },
    { ...view('settings', 'Settings', 'Account, permissions, memory, runtime and the vault', <Gear />, () => actions.setView({ kind: 'settings' })), keywords: ['preferences', 'options'] },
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

  /*
   * "Review next" (UX plan, phase 0): names the newest request waiting, in the
   * card's own plain sentence, and OPENS that card on Approvals with the
   * keyboard on it. It never decides anything from here: a palette row shows
   * one line, and a payment or a send that can't be undone deserves the whole
   * card (its amount, its recipient, its "This can't be undone.") before a
   * yes. Typing "pay" used to find this row first and approve a payout in two
   * keystrokes without showing it.
   */
  const next = approveNextCandidate(state);
  const approveNext: Entry[] = next
    ? [
        {
          id: `action-review-next-${next.id}`,
          label: `Review: ${next.intention}`,
          hint: approveNextHint(next, state.bots.find((b) => b.id === next.botId)?.name, state.pendingApprovals.length),
          glyph: <BotSigil id={next.botId} name={state.bots.find((b) => b.id === next.botId)?.name} size={24} />,
          keywords: ['approve next', 'review next', 'yes', 'allow'],
          full: true,
          run: () => {
            const still = stillWaiting(actions.store.getSnapshot(), next.id);
            if (!still) {
              actions.store.toast('info', 'That request was already answered.');
              actions.setView({ kind: 'approvals' });
              return;
            }
            actions.setView({ kind: 'approvals', focus: still.id });
          },
        },
      ]
    : [];

  const doable: Entry[] = [
    ...approveNext,
    act('new-bot', 'New agent', 'Set one up from a starter or from scratch', <Plus />, () => actions.setView({ kind: 'first_bot' })),
    act('new-channel', 'Start a team', 'A few agents who work together, with a lead', <Plus />, () => actions.setView({ kind: 'new_channel' })),
    act('add-connector', 'Add an app', 'GitHub, Slack, a database, a folder', <Plug />, () => actions.setView({ kind: 'connectors' })),
    act('browse-skills', 'Browse skills', 'The skills library', <Page />, () => actions.setView({ kind: 'skills', tab: 'library' })),
    act('connected-apps', 'Connected apps', 'What is connected, whether it works, who has it', <Plug />, () =>
      actions.store.openApps({ filter: 'all', page: { kind: 'connected' } }),
    ),
    { ...act('settings', 'Open settings', 'Account, AI, permissions and the vault', <Gear />, () => actions.setView({ kind: 'settings' })), keywords: ['preferences', 'options'] },
    /* Simple's way out, and back (lib/uiMode.ts), where a person typing "advanced" looks. */
    {
      ...act(
        'mode',
        state.simple ? 'Show advanced' : 'Show simple',
        state.simple ? 'The terminal, token counts and every setting' : 'Plain words and fewer controls',
        <Gear />,
        () => actions.setSimple(!state.simple),
      ),
      keywords: ['advanced', 'simple', 'mode'],
    },
    /* The terminal is Advanced's (UX 15): Simple's palette does not offer it. */
    ...(state.simple
      ? []
      : [
          act('terminal', 'Toggle terminal', 'Shells in an agent’s working copy, and agents’ commands live (Ctrl+`)', <TerminalIcon />, () => terminalState.toggle()),
          act('new-terminal', 'New terminal', 'A shell where the agent on screen works', <TerminalIcon />, () => terminalState.requestNew()),
        ]),
    act('canvas', 'Show or hide the workbench', 'Files, an agent’s browser, automations and code, beside the conversation', <CanvasIcon />, () => toggleCanvas(state), 'canvas'),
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
      doable.push(act(`code-${r.id}`, `Open code: ${r.name}`, 'Branches, files and search, in the workbench', <CodeGlyph />, () => canvasState.openCode(r.id, { threadId: null })));
    }
  }
  if (rail.band !== 'phone') {
    doable.push(
      act(
        'rail',
        rail.collapsed ? 'Expand sidebar' : 'Collapse sidebar',
        rail.collapsed ? 'Show the panel beside the rail' : 'The rail alone',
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

  const q = query.trim();

  /*
   * Once you type, a few more things to do (UX 23), each found by its words:
   * the theme, a message to one agent, connecting one app. Not before, where
   * they would bury the short list.
   */
  const typed: Entry[] = [];
  if (q) {
    const theme = readTheme();
    const themes: Array<[ThemeChoice, string]> = [
      ['light', 'Theme: Light'],
      ['dark', 'Theme: Dark'],
      ['system', 'Theme: Match the system'],
    ];
    for (const [t, label] of themes) {
      typed.push({
        ...act(`theme-${t}`, label, t === theme ? 'On now' : 'How the app looks', <Gear />, () => applyTheme(t)),
        keywords: ['theme', 'appearance', 'colours', 'colors', 'mode', t],
      });
    }
    for (const bot of state.bots.filter((b) => !b.archived)) {
      typed.push({
        id: `action-message-${bot.id}`,
        label: `Message ${bot.name}`,
        hint: 'Its conversation, with the message box ready',
        botId: bot.id,
        glyph: <BotSigil id={bot.id} name={bot.name} size={24} />,
        keywords: ['message', 'ask', 'write', 'chat'],
        run: () =>
          void actions.openBot(bot.id).then(() =>
            requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('textarea.composer__input')?.focus()),
          ),
      });
    }
    for (const app of appItems(state.catalog, state.connectors).filter((a) => a.connectorId === null && !a.soon)) {
      typed.push({
        id: `action-connect-${app.key}`,
        label: `Connect ${app.name}`,
        hint: 'Add it, so your agents can use it',
        glyph: <span className="palette__glyph">{<ConnectorTile kind={app.key} size={18} />}</span>,
        keywords: ['connect', 'add', 'app', 'integration'],
        run: () => actions.store.openApps({ filter: 'all', sheet: { kind: 'add', connectorKind: app.key } }),
      });
    }
  }

  /* Before you type, the fixed order. After, only what matches, best first -- in each group, and the groups by their best. */
  const rank = (entries: Entry[]): { entries: Entry[]; best: number } => {
    if (!q) return { entries, best: 0 };
    const scored = entries
      .map((e, i) => ({ e, i, s: fuzzyScore(q, e.label, e.hint, e.keywords) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || a.i - b.i);
    return { entries: scored.map((x) => x.e), best: scored[0]?.s ?? 0 };
  };
  const ranked = [
    ...(q ? [] : [{ heading: 'Recent', ...rank(recent) }]),
    { heading: 'Agents', ...rank(bots) },
    { heading: 'Teams', ...rank(channels) },
    { heading: 'Go to', ...rank([...views, ...(q ? settingsTabs : [])]) },
    { heading: 'Actions', ...rank([...doable, ...typed]) },
  ]
    .map((g, i) => ({ ...g, i }))
    .filter((g) => g.entries.length > 0);
  if (q) ranked.sort((a, b) => b.best - a.best || a.i - b.i);
  return ranked.map(({ heading, entries }) => ({ heading, entries }));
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
      // For "Connect <app>": the catalogue is fetched once, the first time anything needs it.
      void actions.refreshCatalog();
    }
  }, [state.paletteOpen, actions]);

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
  /* The list can shrink under the cursor (results arriving): the cursor stays on a row. */
  const at = entries.length === 0 ? -1 : Math.min(index, entries.length - 1);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('.palette__row.is-active')?.scrollIntoView({ block: 'nearest' });
  }, [at, entries]);

  const presence = usePresence(state.paletteOpen);
  if (!presence.mounted) return null;

  const choose = (i: number): void => {
    if (i < 0) return;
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
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-autocomplete="list"
            aria-activedescendant={at >= 0 ? `palette-opt-${at}` : undefined}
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
                choose(at);
              } else if (e.key === 'Escape') {
                actions.store.setPalette(false);
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <ul className="palette__list" id="palette-list" role="listbox" aria-label="Results" ref={list}>
          {entries.length === 0 ? <li className="palette__empty">Nothing matches.</li> : null}
          {groups.map((g) => (
            <li key={g.heading} className="palette__section">
              <div className="palette__group" aria-hidden="true">
                {g.heading}
              </div>
              <ul className="palette__items" role="group" aria-label={g.heading}>
                {g.entries.map((entry) => {
                  n += 1;
                  const i = n;
                  return (
                    <li key={`${g.heading}:${entry.id}`} role="presentation">
                      {/* The first row is the one Enter runs, and looks it (UX 23): selected from the start. */}
                      <button
                        type="button"
                        id={`palette-opt-${i}`}
                        role="option"
                        aria-selected={i === at}
                        tabIndex={-1}
                        className={`palette__row${i === at ? ' is-active' : ''}${entry.full ? ' palette__row--full' : ''}`}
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
