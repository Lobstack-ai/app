import type { Id } from '@harness/core';
import { botById, channelById, type AppState, type Drawer, type View } from '../state/store.js';
import { displayChannelName } from './channel.js';
import { roomLabel, sectionOf } from './sections.js';

/**
 * Where you are, as a trail.
 *
 * Pattern: ReUI c-breadcrumb-1 inside the c-sidebar-1 header
 * (https://reui.io/r/c-sidebar-1.json) -- workspace first, then the view, then
 * whatever the view is showing. Re-implemented here as data so the top bar, the
 * phone bar and a test can all read the same answer.
 *
 * A crumb is clickable only where going there means something: the workspace
 * goes Home, a channel goes to its page, a bot opens its profile. "Bots" has no
 * page of its own, so it is a label, and the last crumb is where you already
 * are.
 */

export type CrumbTarget = { view: View } | { drawer: NonNullable<Drawer> };

export interface Crumb {
  id: string;
  label: string;
  to?: CrumbTarget;
  /** Drawn with the bot's sigil in front of the name. */
  botId?: Id;
  /** The parent the phone bar keeps when it drops the rest of the trail. */
  keepOnPhone?: boolean;
}

/**
 * Every view's name.
 *
 * Skills and Triggers were missing, so the phone bar called both of them
 * "Workspace" -- the fallback, and the one word that says nothing about which
 * page you are on.
 */
export const VIEW_LABEL: Record<View['kind'], string> = {
  home: 'Home',
  library: 'Library',
  thread: 'Thread',
  channel: 'Team',
  approvals: 'Approvals',
  routines: 'Schedules',
  triggers: 'Events',
  apps: 'Apps & Skills',
  connectors: 'Connectors',
  skills: 'Skills',
  spend: 'Spend',
  performance: 'Performance',
  jobs: 'Background tasks',
  runs: 'Runs',
  run: 'Run',
  tables: 'Tables',
  settings: 'Settings',
  first_bot: 'New agent',
  new_channel: 'Start a team',
  new_workspace: 'New workspace',
};

export function workspaceLabel(state: AppState): string {
  return state.workspace?.name.trim() || 'Workspace';
}

export function crumbsFor(state: AppState): Crumb[] {
  const view = state.view;
  const ws: Crumb = {
    id: 'workspace',
    label: workspaceLabel(state),
    // Home is the workspace's own page, so on Home the first crumb goes nowhere.
    ...(view.kind === 'home' ? {} : { to: { view: { kind: 'home' } } }),
  };

  if (view.kind === 'channel') {
    const channel = channelById(state, view.channelId);
    return [ws, { id: 'channel', label: channel ? displayChannelName(channel.name) : 'Team' }];
  }

  if (view.kind === 'thread') {
    const thread = state.thread;
    if (!thread) return [ws, { id: 'thread', label: VIEW_LABEL.thread }];
    const title = thread.title.trim() || 'New conversation';
    const channel = channelById(state, thread.channelId);
    const leaf: Crumb = { id: 'thread', label: title };
    if (channel && channel.kind === 'channel') {
      return [
        ws,
        {
          id: 'channel',
          label: displayChannelName(channel.name),
          to: { view: { kind: 'channel', channelId: channel.id } },
          keepOnPhone: true,
        },
        leaf,
      ];
    }
    const bot = botById(state, thread.botId);
    if (!bot) return [ws, leaf];
    return [
      ws,
      { id: 'bots', label: 'Agents' },
      {
        id: 'bot',
        label: bot.name,
        botId: bot.id,
        to: { drawer: { kind: 'bot', botId: bot.id } },
        keepOnPhone: true,
      },
      leaf,
    ];
  }

  /*
   * The rail's rooms (lib/sections.ts): the room is a crumb of its own, so the
   * trail says where the page lives -- "Activity › Spend" -- and the room's
   * name is the same word the rail and the Go menu use for it.
   */
  const section = sectionOf(view.kind);
  const room: Crumb[] = section ? [{ id: section.id, label: section.label, keepOnPhone: true }] : [];

  // A run sits under the list it came from, so the way back is one click.
  if (view.kind === 'run') {
    return [
      ws,
      ...room,
      { id: 'runs', label: roomLabel('runs', VIEW_LABEL.runs, state.simple), to: { view: { kind: 'runs' } } },
      { id: 'run', label: VIEW_LABEL.run },
    ];
  }

  /* Apps & Skills is a page (UX 10); Simple mode calls it Apps, as its rail row does. */
  if (view.kind === 'apps') return [ws, { id: 'apps', label: state.simple ? 'Apps' : VIEW_LABEL.apps }];

  /* Simple mode's New channel is only the team cards (NewChannel.tsx), and its heading says so. */
  if (view.kind === 'new_channel' && state.simple) return [ws, { id: view.kind, label: 'Start a team' }];

  return [ws, ...room, { id: view.kind, label: view.kind === 'runs' ? roomLabel('runs', VIEW_LABEL.runs, state.simple) : VIEW_LABEL[view.kind] }];
}

/** The last crumb: what the phone bar calls the page. */
export function pageLabel(state: AppState): string {
  const crumbs = crumbsFor(state);
  return crumbs[crumbs.length - 1]?.label ?? 'Workspace';
}
