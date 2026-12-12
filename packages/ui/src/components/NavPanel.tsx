import { CATALOG_GROUPS, botReadiness, readinessLevel, type Bot, type PresenceState, type RunSummary } from '@harness/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useActions, useAppState, useSimple } from '../state/app.js';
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
  Bookmark,
  Bolt,
  Clock,
  Coins,
  Gauge,
  Grid,
  Hash,
  Inbox,
  Plug,
  Plus,
  Search,
  SidebarIcon,
  Spark,
  Steps,
  Timeline,
  Trash,
} from './Icon.js';
import { BotSigil } from './Sigil.js';
import { LobMascot } from './avatars.js';
import { lobForPresence } from '../lib/liveRuns.js';
import { unread, useUnread } from '../lib/unread.js';
import { ContextMenu, Confirm } from './Menu.js';
import { DaemonWhy } from './DaemonWhy.js';
import { Tooltip } from './Tooltip.js';
import { TipWithKey } from './Kbd.js';
import { railState, useRail, PANEL_DEFAULT, PANEL_MAX, PANEL_MIN, type NavDest } from '../lib/railState.js';
import { roomLabel, sectionById, type SectionPageKind } from '../lib/sections.js';
import { LIBRARY_KINDS, libraryFilter, useLibraryFilter } from '../lib/libraryFilter.js';
import { cronToEnglish } from '../lib/cron.js';
import { focusRail, useRoving, type Rove } from './navRove.js';
import './navpanel.css';

/*
 * The side navigation's second column: what is in the place the rail has
 * picked (docs/design/dual-side-nav.md). Each list is the one that used to be
 * a section of the single sidebar, or a room's tabs, or a page's own filter;
 * picking a row opens the existing page in the main area.
 */

const PRESENCE_LABEL: Record<PresenceState, string> = {
  idle: 'Ready',
  working: 'Working',
  needs_you: 'Needs you',
  stuck: 'Stuck',
};

export function PresencePip({ state, title }: { state: PresenceState; title?: string }): JSX.Element {
  return (
    <span
      className={`pip pip--${state}`}
      title={title ?? PRESENCE_LABEL[state]}
      role="img"
      aria-label={PRESENCE_LABEL[state]}
    />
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

export const DEST_LABEL: Record<NavDest, string> = {
  home: 'Home',
  approvals: 'Approvals',
  agents: 'Agents',
  teams: 'Teams',
  library: 'Library',
  automations: 'Automations',
  activity: 'Activity',
  apps: 'Apps & Skills',
};

function statusLine(state: AppState): { text: string; tone: string } | null {
  switch (state.status) {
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

export function connTone(state: AppState): string | null {
  return statusLine(state)?.tone ?? null;
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

/** A heading in the panel: mono caps, a quiet count. */
function Section({
  title,
  count,
  bare = false,
  children,
}: {
  title: string;
  count?: number;
  /** The panel's own title already says it: no heading, just the rows. */
  bare?: boolean;
  children: ReactNode;
}): JSX.Element {
  return (
    <section className="np-sect" aria-label={title}>
      {bare ? null : (
        <h3 className="np-sect__title">
          <span>{title}</span>
          {count ? <span className="np-sect__count">{count}</span> : null}
        </h3>
      )}
      {children}
    </section>
  );
}

function Row({
  active,
  rove,
  onClick,
  onContextMenu,
  glyph,
  trail,
  channelId,
  quiet = false,
  children,
}: {
  active: boolean;
  rove: Rove;
  onClick: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  glyph?: ReactNode;
  trail?: ReactNode;
  /** A team's row: found by it to keep the open team in sight. */
  channelId?: string;
  /** A way to make something: fainter than the things themselves. */
  quiet?: boolean;
  children: ReactNode;
}): JSX.Element {
  /* One active row (A-22): with Settings open, nothing under it looks selected too. */
  const on = useAppState().settings === null && active;
  return (
    <button
      type="button"
      className={`np-row${on ? ' is-active' : ''}${quiet ? ' np-row--quiet' : ''}`}
      onClick={onClick}
      onContextMenu={onContextMenu}
      aria-current={on ? 'true' : undefined}
      data-rail-channel={channelId}
      {...rove}
    >
      {glyph ? <span className="np-row__glyph">{glyph}</span> : null}
      <span className="np-row__label">{children}</span>
      {trail}
    </button>
  );
}

function Empty({ children }: { children: ReactNode }): JSX.Element {
  return <p className="np-empty">{children}</p>;
}

function Count({ n, title }: { n: number; title: string }): JSX.Element {
  return (
    <span className="badge badge--needs" title={title}>
      {n}
    </span>
  );
}

function WorkingDots(): JSX.Element {
  return (
    <span className="rail-working" role="img" aria-label="Working" title="Working">
      <i />
      <i />
      <i />
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* An agent                                                            */
/* ------------------------------------------------------------------ */

function AgentRow({
  bot,
  active,
  rove,
  onClick,
  onContextMenu,
}: {
  bot: Bot;
  active: boolean;
  rove: Rove;
  onClick: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}): JSX.Element {
  const state = useAppState();
  const unreadBots = useUnread(state.activeWorkspaceId);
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
  const isUnread = unreadBots.has(bot.id);
  return (
    <Row
      active={active}
      rove={rove}
      onClick={onClick}
      onContextMenu={onContextMenu}
      glyph={
        /*
         * One signal per row. While the agent works, waits on you or is
         * stuck, a dot on its face's corner says so (Sigil.tsx); where the row
         * already says it -- the count of asks, the working mark beside the
         * name -- the face's dot stands down (`.sigil--told`), so nothing is
         * said twice.
         */
        <BotSigil
          id={bot.id}
          name={bot.name}
          size={20}
          state={live}
          className={
            (live === 'waiting' && asks > 0) || (live === 'working' && p.state === 'working' && waiting === 0)
              ? 'sigil--told'
              : undefined
          }
        />
      }
      trail={
        <>
          {/*
            An idle agent that can't do what it's set up for says so here,
            before anybody asks it to and watches it fail. Working or waiting
            states win: they are what is true right now.
          */}
          {live ? null : notReady ? (
            <span className="pip pip--blocked" role="img" aria-label="Not ready" title="Not ready — open it to see what to fix" />
          ) : p.state !== 'idle' ? (
            <PresencePip state={p.state} title={`${PRESENCE_LABEL[p.state]}${p.budgetPaused ? ' — paused, over budget' : ''}`} />
          ) : null}
          {/* Its approvals only (A-32), so the agents' numbers add up to Approvals'. */}
          {asks > 0 ? <Count n={asks} title={`${asks} waiting on you`} /> : null}
        </>
      }
    >
      {/* UX 18: working, a small mark that moves; unread, a bold name until opened. */}
      <span className={`np-row__name${isUnread ? ' is-unread' : ''}`}>{bot.name}</span>
      {isUnread ? <span className="sr-only">, unread</span> : null}
      {p.state === 'working' && waiting === 0 ? <WorkingDots /> : null}
    </Row>
  );
}

/* ------------------------------------------------------------------ */
/* The panels                                                          */
/* ------------------------------------------------------------------ */

type MenuTarget = { kind: 'bot'; id: string; name: string } | { kind: 'channel'; id: string; name: string };

interface BodyProps {
  rove: (key: string) => Rove;
  go: (fn: () => void) => () => void;
  openMenu: (e: React.MouseEvent, target: MenuTarget) => void;
}

/** Threads from the last day, newest first, one row each: Home's "Recent". */
function useRecentThreads(): RunSummary[] | null {
  const actions = useActions();
  const state = useAppState();
  const [list, setList] = useState<RunSummary[] | null>(null);
  // A run finishing is when a new thread can be recent.
  const working = Object.values(state.presence).filter((p) => p.state === 'working').length;
  useEffect(() => {
    let live = true;
    void actions.homeOverview().then((d) => {
      if (!live || !d) return;
      const seen = new Set<string>();
      const out: RunSummary[] = [];
      for (const r of [...d.working, ...d.recent]) {
        if (seen.has(r.run.threadId)) continue;
        seen.add(r.run.threadId);
        out.push(r);
      }
      setList(out.slice(0, 8));
    });
    return () => {
      live = false;
    };
  }, [actions, working, state.activeWorkspaceId]);
  return list;
}

function HomeBody({ rove, go }: BodyProps): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const recent = useRecentThreads();
  const bots = state.bots.filter((b) => !b.archived);
  const needs = bots.filter((b) => waitingCount(state, b.id) > 0);
  const working = bots.filter((b) => presenceFor(state, b.id).state === 'working' && waitingCount(state, b.id) === 0);
  const openThread = state.view.kind === 'thread' ? state.view.threadId : null;
  return (
    <>
      <Section title="Needs you" count={needs.length}>
        {needs.length === 0 ? (
          <Empty>Nothing is waiting on you.</Empty>
        ) : (
          needs.map((bot) => {
            const p = presenceFor(state, bot.id);
            return (
              <Row
                key={bot.id}
                active={false}
                rove={rove(`needs:${bot.id}`)}
                onClick={go(() => void actions.openBot(bot.id))}
                glyph={<BotSigil id={bot.id} name={bot.name} size={20} state="waiting" className="sigil--told" />}
                trail={
                  p.pendingApprovals > 0 ? (
                    <Count n={p.pendingApprovals} title={`${p.pendingApprovals} waiting on you`} />
                  ) : (
                    <span className="np-row__note">{p.budgetPaused ? 'Over budget' : 'Stuck'}</span>
                  )
                }
              >
                <span className="np-row__name">{bot.name}</span>
              </Row>
            );
          })
        )}
      </Section>
      {working.length > 0 ? (
        <Section title="Working" count={working.length}>
          {working.map((bot) => (
            <Row
              key={bot.id}
              active={false}
              rove={rove(`working:${bot.id}`)}
              onClick={go(() => void actions.openBot(bot.id))}
              glyph={<BotSigil id={bot.id} name={bot.name} size={20} state="working" className="sigil--told" />}
              trail={<WorkingDots />}
            >
              <span className="np-row__name">{bot.name}</span>
            </Row>
          ))}
        </Section>
      ) : null}
      <Section title="Recent">
        {recent === null ? null : recent.length === 0 ? (
          <Empty>Conversations from the last day show here.</Empty>
        ) : (
          recent.map(({ run, threadTitle }) => (
            <Row
              key={run.threadId}
              active={openThread === run.threadId}
              rove={rove(`thread:${run.threadId}`)}
              onClick={go(() => void actions.openThread(run.threadId))}
              glyph={<BotSigil id={run.botId} name={state.bots.find((b) => b.id === run.botId)?.name} size={20} />}
            >
              <span className="np-row__name">{threadTitle.trim() || 'Untitled conversation'}</span>
            </Row>
          ))
        )}
      </Section>
    </>
  );
}

function ApprovalsBody({ rove, go }: BodyProps): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const pending = totalPending(state);
  const bots = state.bots.filter((b) => !b.archived && presenceFor(state, b.id).pendingApprovals > 0);
  return (
    <>
      <Section title="Waiting on you" count={bots.length}>
        {bots.length === 0 ? (
          <Empty>Nothing is waiting on you.</Empty>
        ) : (
          bots.map((bot) => {
            const n = presenceFor(state, bot.id).pendingApprovals;
            const first = state.pendingApprovals.find((a) => a.botId === bot.id);
            return (
              <Row
                key={bot.id}
                active={false}
                rove={rove(`asks:${bot.id}`)}
                onClick={go(() => actions.setView(first ? { kind: 'approvals', focus: first.id } : { kind: 'approvals' }))}
                glyph={<BotSigil id={bot.id} name={bot.name} size={20} state="waiting" className="sigil--told" />}
                trail={<Count n={n} title={`${n} waiting on you`} />}
              >
                <span className="np-row__name">{bot.name}</span>
              </Row>
            );
          })
        )}
      </Section>
      <Section title="Everything">
        <Row
          active={state.view.kind === 'approvals'}
          rove={rove('approvals:all')}
          onClick={go(() => actions.setView({ kind: 'approvals' }))}
          glyph={<Inbox />}
          trail={pending > 0 ? <span className="np-row__count">{pending}</span> : null}
        >
          <span className="np-row__name">All approvals</span>
        </Row>
      </Section>
    </>
  );
}

function AgentsBody({ rove, go, openMenu }: BodyProps): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [query, setQuery] = useState('');
  const bots = state.bots.filter((b) => !b.archived);
  const q = query.trim().toLowerCase();
  const shown = q ? bots.filter((b) => b.name.toLowerCase().includes(q) || b.role.toLowerCase().includes(q)) : bots;
  /*
   * The agent row is lit for its own conversations only -- a DM. In a team's
   * conversation the team row is the one lit; the agent it was opened with
   * is one of a team there, not where you are.
   */
  const inTeam = state.thread ? channelById(state, state.thread.channelId)?.kind === 'channel' : false;
  const active = inTeam || state.view.kind !== 'thread' ? null : activeBotId(state);
  return (
    <>
      {/* A box to type in only once the list is long enough to need one. */}
      {bots.length > 5 ? (
        <label className="np-search">
          <Search size={13} />
          <input
            className="np-search__input"
            type="search"
            placeholder="Find an agent"
            aria-label="Find an agent"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                setQuery('');
              }
            }}
          />
        </label>
      ) : null}
      <Section title="Agents" bare>
        {bots.length === 0 ? (
          <button type="button" className="np-row np-row--quiet np-row--empty" {...rove('empty:agents')} onClick={go(() => actions.setView({ kind: 'first_bot' }))}>
            <span className="np-row__glyph">
              <LobMascot size={20} expression="idle" label="" />
            </span>
            <span className="np-row__label">No agents yet — add one.</span>
          </button>
        ) : shown.length === 0 ? (
          <Empty>No agent called that.</Empty>
        ) : (
          shown.map((bot) => (
            <AgentRow
              key={bot.id}
              bot={bot}
              active={active === bot.id}
              rove={rove(`bot:${bot.id}`)}
              onClick={go(() => void actions.openBot(bot.id))}
              onContextMenu={(e) => openMenu(e, { kind: 'bot', id: bot.id, name: bot.name })}
            />
          ))
        )}
        {bots.length > 0 ? (
          <Row quiet active={state.view.kind === 'first_bot'} rove={rove('add:agents')} onClick={go(() => actions.setView({ kind: 'first_bot' }))} glyph={<Plus />}>
            <span className="np-row__name">New agent</span>
          </Row>
        ) : null}
      </Section>
    </>
  );
}

function TeamsBody({ rove, go, openMenu }: BodyProps): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const channels = realChannels(state);
  return (
    <Section title="Teams" bare>
      {channels.length === 0 ? (
        <button type="button" className="np-row np-row--quiet np-row--empty" {...rove('empty:teams')} onClick={go(() => actions.setView({ kind: 'new_channel' }))}>
          <span className="np-row__glyph">
            <LobMascot size={20} expression="idle" label="" />
          </span>
          <span className="np-row__label">No teams yet. Start one.</span>
        </button>
      ) : (
        channels.map((channel) => (
          <Row
            key={channel.id}
            channelId={channel.id}
            rove={rove(`channel:${channel.id}`)}
            active={
              (state.view.kind === 'thread' && state.thread?.channelId === channel.id) ||
              (state.view.kind === 'channel' && state.view.channelId === channel.id)
            }
            onClick={go(() => actions.openChannelHome(channel.id))}
            onContextMenu={(e) => openMenu(e, { kind: 'channel', id: channel.id, name: channel.name })}
            glyph={<Hash />}
          >
            <span className="np-row__name">{bareChannelName(channel.name)}</span>
          </Row>
        ))
      )}
      {channels.length > 0 ? (
        <Row quiet active={state.view.kind === 'new_channel'} rove={rove('add:teams')} onClick={go(() => actions.setView({ kind: 'new_channel' }))} glyph={<Plus />}>
          <span className="np-row__name">Start a team</span>
        </Row>
      ) : null}
    </Section>
  );
}

function LibraryBody({ rove, go }: BodyProps): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const filter = useLibraryFilter();
  const here = state.view.kind === 'library';
  const bots = state.bots.filter((b) => !b.archived);
  return (
    <>
      <Section title="Collections">
        {LIBRARY_KINDS.map(([kind, label]) => (
          <Row
            key={kind}
            active={here && filter.kind === kind}
            rove={rove(`kind:${kind}`)}
            onClick={go(() => {
              libraryFilter.set({ kind });
              actions.setView({ kind: 'library' });
            })}
          >
            <span className="np-row__name">{label}</span>
          </Row>
        ))}
      </Section>
      {bots.length > 0 ? (
        <Section title="By agent">
          <Row
            active={here && filter.botId === ''}
            rove={rove('by:all')}
            onClick={go(() => {
              libraryFilter.set({ botId: '' });
              actions.setView({ kind: 'library' });
            })}
          >
            <span className="np-row__name">Every agent</span>
          </Row>
          {bots.map((bot) => (
            <Row
              key={bot.id}
              active={here && filter.botId === bot.id}
              rove={rove(`by:${bot.id}`)}
              onClick={go(() => {
                libraryFilter.set({ botId: bot.id });
                actions.setView({ kind: 'library' });
              })}
              glyph={<BotSigil id={bot.id} name={bot.name} size={20} />}
            >
              <span className="np-row__name">{bot.name}</span>
            </Row>
          ))}
        </Section>
      ) : null}
    </>
  );
}

const PAGE_GLYPH: Record<SectionPageKind, JSX.Element> = {
  routines: <Clock />,
  triggers: <Bolt />,
  runs: <Timeline />,
  jobs: <Steps />,
  spend: <Coins />,
  performance: <Gauge />,
  tables: <Grid />,
};

function RoomPages({ id, rove, go }: BodyProps & { id: 'automations' | 'activity' }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const section = sectionById(id);
  const here = state.view.kind === 'run' ? 'runs' : state.view.kind;
  return (
    <>
      {section.pages.map((p) => (
        <Row
          key={p.kind}
          active={here === p.kind}
          rove={rove(`page:${p.kind}`)}
          onClick={go(() => actions.setView({ kind: p.kind } as Parameters<typeof actions.setView>[0]))}
          glyph={PAGE_GLYPH[p.kind]}
        >
          <span className="np-row__name">{roomLabel(p.kind, p.label, simple)}</span>
        </Row>
      ))}
    </>
  );
}

function AutomationsBody(props: BodyProps): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { rove, go } = props;
  useEffect(() => {
    void actions.refreshRoutines();
  }, [actions]);
  const scheduled = state.routines.filter((r) => r.scheduleCron);
  const openRoutine = state.drawer?.kind === 'routine' ? state.drawer.routineId : null;
  return (
    <>
      <Section title="Automations" bare>
        <RoomPages id="automations" {...props} />
      </Section>
      <Section title="Schedules" count={scheduled.length}>
        {scheduled.length === 0 ? (
          <Empty>Nothing runs on a clock yet.</Empty>
        ) : (
          scheduled.map((r) => (
            <Row
              key={r.id}
              active={openRoutine === r.id}
              rove={rove(`routine:${r.id}`)}
              onClick={go(() => actions.setDrawer({ kind: 'routine', routineId: r.id }))}
              glyph={<BotSigil id={r.botId} name={state.bots.find((b) => b.id === r.botId)?.name} size={20} />}
            >
              <span className="np-row__stack">
                <span className={`np-row__name${r.enabled ? '' : ' is-off'}`}>{r.name}</span>
                <span className="np-row__sub">{r.enabled ? cronToEnglish(r.scheduleCron) : 'Paused'}</span>
              </span>
            </Row>
          ))
        )}
        <Row quiet active={state.drawer?.kind === 'routine_new'} rove={rove('add:routine')} onClick={go(() => actions.setDrawer({ kind: 'routine_new' }))} glyph={<Plus />}>
          <span className="np-row__name">New schedule</span>
        </Row>
      </Section>
    </>
  );
}

function ActivityBody(props: BodyProps): JSX.Element {
  return (
    <Section title="Activity" bare>
      <RoomPages id="activity" {...props} />
    </Section>
  );
}

function AppsBody({ rove, go }: BodyProps): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const here = state.view.kind === 'apps' && state.apps ? state.apps : null;
  const onGrid = (filter: string): boolean => !!here && !here.page && here.filter === filter;
  const connected = new Set(state.connectors.map((c) => c.kind)).size;
  return (
    <>
      <Section title="Browse">
        <Row active={onGrid('all')} rove={rove('apps:all')} onClick={go(() => actions.store.openApps({ filter: 'all' }))} glyph={<Grid />}>
          <span className="np-row__name">All</span>
        </Row>
        <Row
          active={!!here && here.page?.kind === 'connected'}
          rove={rove('apps:connected')}
          onClick={go(() => actions.store.openApps({ filter: 'all', page: { kind: 'connected' } }))}
          glyph={<Plug />}
          trail={connected > 0 ? <span className="np-row__count">{connected}</span> : null}
        >
          <span className="np-row__name">Connected</span>
        </Row>
        <Row active={onGrid('skills')} rove={rove('apps:skills')} onClick={go(() => actions.store.openApps({ filter: 'skills' }))} glyph={<Spark />}>
          <span className="np-row__name">Skills</span>
        </Row>
        <Row active={onGrid('recommended')} rove={rove('apps:recommended')} onClick={go(() => actions.store.openApps({ filter: 'recommended' }))} glyph={<Bookmark />}>
          <span className="np-row__name">Recommended</span>
        </Row>
      </Section>
      <Section title="Categories">
        {CATALOG_GROUPS.map((g) => (
          <Row
            key={g.id}
            active={onGrid(`group:${g.id}`)}
            rove={rove(`apps:group:${g.id}`)}
            onClick={go(() => actions.store.openApps({ filter: `group:${g.id}` }))}
          >
            <span className="np-row__name">{g.label}</span>
          </Row>
        ))}
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* The panel                                                           */
/* ------------------------------------------------------------------ */

/** What the column's own Tab stop should be: the row for where you are. */
function activeKeyFor(dest: NavDest, state: AppState): string | null {
  const v = state.view;
  switch (dest) {
    case 'agents':
      return v.kind === 'thread' && activeBotId(state) ? `bot:${activeBotId(state)}` : null;
    case 'teams':
      return v.kind === 'channel' ? `channel:${v.channelId}` : state.thread ? `channel:${state.thread.channelId}` : null;
    case 'home':
      return v.kind === 'thread' ? `thread:${v.threadId}` : null;
    case 'automations':
    case 'activity':
      return `page:${v.kind === 'run' ? 'runs' : v.kind}`;
    case 'approvals':
      return 'approvals:all';
    default:
      return null;
  }
}

export function NavPanel({
  dest,
  peek = false,
  onNavigate,
}: {
  dest: NavDest;
  /** Shown over the page while the sidebar is collapsed. */
  peek?: boolean;
  /** After anything that changes the page: closes the phone's slide-over and a peek. */
  onNavigate?: () => void;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const rail = useRail();
  const conn = statusLine(state);
  const { ref, rove, onFocus, move } = useRoving<HTMLElement>(activeKeyFor(dest, state));
  const go = (fn: () => void) => (): void => {
    fn();
    onNavigate?.();
  };

  /*
   * Right-click delete for agents and teams. `menu` and `confirm` are
   * separate: the confirm strip has to outlive the menu it was opened from
   * (the menu closes itself on any click, including the one that opens the
   * confirm), so each carries its own copy of the point it should appear at.
   */
  const [menu, setMenu] = useState<{ x: number; y: number; target: MenuTarget } | null>(null);
  const [confirm, setConfirm] = useState<{ x: number; y: number; target: MenuTarget } | null>(null);
  const [busy, setBusy] = useState(false);
  /* The row a keyboard opened the menu from: focus goes back to it when the menu closes. */
  const menuOpener = useRef<HTMLElement | null>(null);
  const unreadBots = useUnread(state.activeWorkspaceId);
  useEffect(() => {
    if (menu || confirm) return;
    const opener = menuOpener.current;
    menuOpener.current = null;
    const now = document.activeElement;
    if (opener?.isConnected && (!now || now === document.body)) opener.focus();
  }, [menu, confirm]);
  const openMenu = (e: React.MouseEvent, target: MenuTarget): void => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, target });
  };
  /* Deleting an agent also stops its schedules: say how many, so nothing stops unnoticed. */
  const scheduledFor = (botId: string): string => {
    const n = state.routines.filter((r) => r.botId === botId && r.enabled).length;
    return n === 0 ? '' : ` Its ${n === 1 ? 'schedule stops' : `${n} schedules stop`} too.`;
  };
  const runDelete = async (target: MenuTarget): Promise<void> => {
    setBusy(true);
    if (target.kind === 'bot') await actions.archiveBot(target.id);
    else await actions.deleteChannel(target.id);
    setBusy(false);
    setConfirm(null);
  };

  /*
   * The team you are in, kept in sight: a team just made from a template
   * lands at the foot of a long list. Only the panel's own list moves, and
   * only as far as it takes (`nearestScroll`).
   */
  const scroller = useRef<HTMLDivElement>(null);
  const inTeam = state.thread ? channelById(state, state.thread.channelId)?.kind === 'channel' : false;
  const activeChannelId =
    state.view.kind === 'channel' ? state.view.channelId : state.view.kind === 'thread' && inTeam ? (state.thread?.channelId ?? null) : null;
  useEffect(() => {
    const box = scroller.current;
    if (!box || !activeChannelId || dest !== 'teams') return undefined;
    const raf = requestAnimationFrame(() => {
      const row = box.querySelector<HTMLElement>(`[data-rail-channel="${CSS.escape(activeChannelId)}"]`);
      if (!row) return;
      const b = box.getBoundingClientRect();
      const r = row.getBoundingClientRect();
      const next = nearestScroll(box.scrollTop, { top: b.top, bottom: b.bottom }, { top: r.top, bottom: r.bottom });
      if (next !== box.scrollTop) box.scrollTop = next;
    });
    return () => cancelAnimationFrame(raf);
  }, [activeChannelId, state.channels.length, dest]);

  const onKeyDown = (e: React.KeyboardEvent): void => {
    const target = e.target as HTMLElement;
    const key = target.dataset?.rove;
    if (e.key === 'Escape' && peek) {
      e.preventDefault();
      railState.peekAt(null);
      focusRail();
      return;
    }
    if (!key) return;
    // The row's menu (Open, Mark unread, Delete) from the keyboard, where a right-click opens it.
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      if (!key.startsWith('bot:') && !key.startsWith('channel:')) return;
      e.preventDefault();
      menuOpener.current = target;
      const r = target.getBoundingClientRect();
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 24, clientY: r.bottom }));
      return;
    }
    if (e.key === 'ArrowLeft' && !e.altKey && !e.metaKey && !e.ctrlKey) {
      if (focusRail()) e.preventDefault();
      return;
    }
    move(e);
  };

  /* ---- the edge: drag, or ←/→ on it, between 200 and 360px ---- */
  const drag = useRef<{ x: number; w: number } | null>(null);
  const onEdgeDown = (e: React.PointerEvent): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    drag.current = { x: e.clientX, w: rail.width };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    document.documentElement.classList.add('is-resizing-nav');
  };
  const onEdgeMove = (e: React.PointerEvent): void => {
    if (!drag.current) return;
    railState.setWidth(drag.current.w + e.clientX - drag.current.x);
  };
  const onEdgeUp = (e: React.PointerEvent): void => {
    if (!drag.current) return;
    railState.setWidth(drag.current.w + e.clientX - drag.current.x, true);
    drag.current = null;
    document.documentElement.classList.remove('is-resizing-nav');
  };

  const addFor: Partial<Record<NavDest, { label: string; run: () => void }>> = {
    agents: { label: 'New agent', run: () => actions.setView({ kind: 'first_bot' }) },
    teams: { label: 'Start a team', run: () => actions.setView({ kind: 'new_channel' }) },
    automations: { label: 'New schedule', run: () => actions.setDrawer({ kind: 'routine_new' }) },
  };
  const add = addFor[dest];
  // How many, beside the title, for the two lists that are only that list.
  const titleCount =
    dest === 'agents' ? state.bots.filter((b) => !b.archived).length : dest === 'teams' ? realChannels(state).length : 0;
  const body: BodyProps = { rove, go, openMenu };
  const phone = rail.band === 'phone';

  return (
    <nav
      ref={ref}
      className={`navpanel${peek ? ' is-peek' : ''}`}
      aria-label={DEST_LABEL[dest]}
      style={{ ['--navpanel-w' as string]: `${rail.width}px` }}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
    >
      <header className="navpanel__head">
        <h2 className="navpanel__title">{DEST_LABEL[dest]}</h2>
        {/* Also the spacer that pushes the buttons to the end. */}
        <span className="navpanel__count">{titleCount || null}</span>
        {add ? (
          <Tooltip tip={add.label} side="bottom">
            <button type="button" className="navpanel__btn" aria-label={add.label} onClick={go(add.run)}>
              <Plus size={14} />
            </button>
          </Tooltip>
        ) : null}
        {phone ? null : (
          <Tooltip side="bottom" tip={<TipWithKey label={peek ? 'Keep open' : 'Collapse sidebar'} shortcut="rail" />}>
            <button
              type="button"
              className="navpanel__btn"
              aria-label={peek ? 'Keep the sidebar open' : 'Collapse sidebar'}
              onClick={() => railState.toggle()}
            >
              <SidebarIcon size={14} />
            </button>
          </Tooltip>
        )}
      </header>

      {conn ? (
        <button type="button" className={`rail-conn rail-conn--${conn.tone}`} onClick={() => actions.transport.retry()}>
          <span className="rail-conn__dot" />
          <span className="rail-conn__text">{conn.text}</span>
          <span className="rail-conn__cta">retry</span>
        </button>
      ) : null}
      {/*
        The reason, not just the symptom: the daemon's own output, folded shut
        so it costs nothing when nobody opens it.
      */}
      {state.status === 'failed' ? <DaemonWhy compact /> : null}

      <div className="navpanel__scroll nav-scroll" ref={scroller}>
        {dest === 'home' ? <HomeBody {...body} /> : null}
        {dest === 'approvals' ? <ApprovalsBody {...body} /> : null}
        {dest === 'agents' ? <AgentsBody {...body} /> : null}
        {dest === 'teams' ? <TeamsBody {...body} /> : null}
        {dest === 'library' ? <LibraryBody {...body} /> : null}
        {dest === 'automations' ? <AutomationsBody {...body} /> : null}
        {dest === 'activity' ? <ActivityBody {...body} /> : null}
        {dest === 'apps' ? <AppsBody {...body} /> : null}
      </div>

      {phone || peek ? null : (
        <div
          className="navpanel__edge"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          aria-valuemin={PANEL_MIN}
          aria-valuemax={PANEL_MAX}
          aria-valuenow={rail.width}
          tabIndex={0}
          onPointerDown={onEdgeDown}
          onPointerMove={onEdgeMove}
          onPointerUp={onEdgeUp}
          onPointerCancel={onEdgeUp}
          onDoubleClick={() => railState.setWidth(PANEL_DEFAULT, true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault();
              e.stopPropagation();
              railState.setWidth(rail.width + (e.key === 'ArrowRight' ? 16 : -16), true);
            }
          }}
        />
      )}

      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            {
              label: 'Open',
              onSelect: go(() => (menu.target.kind === 'bot' ? void actions.openBot(menu.target.id) : actions.openChannelHome(menu.target.id))),
            },
            ...(menu.target.kind === 'bot'
              ? [
                  /* A-27: the details were reachable only through the 16px mark in the conversation's trail. */
                  { label: 'Agent details', onSelect: go(() => actions.setDrawer({ kind: 'bot', botId: menu.target.id })) },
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
                Delete <strong>{confirm.target.name}</strong>? Its past conversations stay, but it stops running and answering.
                {scheduledFor(confirm.target.id)}
              </>
            ) : (
              <>
                Delete <strong>#{bareChannelName(confirm.target.name)}</strong>? Its past conversations stay, but nobody can ask it
                anything again.
              </>
            )
          }
        />
      ) : null}
    </nav>
  );
}
