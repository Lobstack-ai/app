import { useEffect, useMemo, useRef } from 'react';
import { astacProgram, type Bot, type Channel, type Connector, type Repo, type Routine, type Trigger } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { kept } from '../kept.js';
import { useModels } from '../models.js';
import { cursorPrefs, deskPrefs, type Charm } from '../prefs.js';
import { useWall } from '../wallpaper.js';

/**
 * Your shelf: nine things, each earned once by really doing something here.
 *
 * What counts is read from this computer and nothing else. Nothing is counted
 * per day, so there is no streak to keep, and nothing rewards saying yes,
 * spending, or giving an agent more than it needs: a game must never be a
 * reason to approve something. What you earn changes how LobstackOS looks, and
 * never what an agent may do.
 */

export interface Quest {
  id: Charm;
  /** The thing itself. */
  name: string;
  /** What it is for. */
  task: string;
  why: string;
  /** What its button says, and where it goes. */
  go: readonly [label: string, to: QuestPlace];
}
export type QuestPlace = 'agents' | 'local' | 'apps' | 'schedule' | 'skills' | 'team' | 'code' | 'premium' | 'looks';
export const QUESTS: readonly Quest[] = [
  { id: 'bell', name: 'Brass Bell', task: 'Make your first agent', why: 'Somebody to call on', go: ['Find One', 'agents'] },
  { id: 'plane', name: 'Silver Plane', task: 'Connect an app', why: 'Now your agents can reach your work', go: ['See Apps', 'apps'] },
  { id: 'brush', name: 'Ink Brush', task: 'Give an agent a playbook', why: 'It does the job your way', go: ['See Knowledge', 'skills'] },
  { id: 'planet', name: 'Ringed Planet', task: 'Put a job on a schedule', why: 'It comes round by itself', go: ['Open Automations', 'schedule'] },
  { id: 'arch', name: 'Clay Arch', task: 'Put two agents on one team', why: 'They hold each other up', go: ['Make a Team', 'team'] },
  { id: 'cube', name: 'Stone Cube', task: 'Open a project in Lobstack Code', why: 'Something you’re building', go: ['Open Lobstack Code', 'code'] },
  { id: 'sphere', name: 'Glass Sphere', task: 'Run a model on this computer', why: 'Thinking that never leaves it', go: ['See Models', 'local'] },
  { id: 'arm', name: 'Steel Arm', task: 'Add an agent written in Astac', why: 'It can only do what its program says', go: ['See Premium', 'premium'] },
  { id: 'crane', name: 'Paper Crane', task: 'Pick your own wallpaper, color and agent cursor', why: 'This one looks like yours', go: ['Customize', 'looks'] },
];

export interface Doings {
  bots: readonly Pick<Bot, 'archived' | 'skillIds' | 'runtime'>[];
  channels: readonly Pick<Channel, 'kind' | 'archived' | 'memberBotIds'>[];
  connectors: readonly Pick<Connector, 'kind' | 'status'>[];
  routines: readonly Pick<Routine, 'scheduleCron'>[];
  triggers: readonly unknown[];
  repos: readonly Pick<Repo, 'id'>[];
  localModels: number;
  wall: string;
  accent: string;
  cursor: string;
}
/** What is true on this computer now. */
export function done(d: Doings): Charm[] {
  const bots = d.bots.filter((b) => !b.archived);
  const is: Record<Charm, boolean> = {
    bell: bots.length > 0,
    plane: d.connectors.some((c) => c.status === 'ready' && c.kind !== 'filesystem'),
    brush: bots.some((b) => b.skillIds.length > 0),
    planet: d.routines.some((r) => !!r.scheduleCron) || d.triggers.length > 0,
    arch: d.channels.some((c) => c.kind !== 'dm' && !c.archived && c.memberBotIds.length > 1),
    cube: d.repos.length > 0,
    sphere: d.localModels > 0,
    arm: bots.some((b) => astacProgram(b.runtime) !== null),
    crane: d.wall !== 'fold' && d.accent !== 'blue' && d.cursor !== 'arrow',
  };
  return QUESTS.filter((q) => is[q.id]).map((q) => q.id);
}
export const LEVELS = [
  [0, 'Newcomer'],
  [3, 'Builder'],
  [6, 'Operator'],
  [9, 'Architect'],
] as const;
export function levelOf(n: number): { name: string; next: string | null; left: number } {
  const at = LEVELS.findLastIndex(([from]) => n >= from);
  const next = LEVELS[at + 1];
  return { name: LEVELS[at]![1], next: next?.[1] ?? null, left: next ? next[0] - n : 0 };
}

/** Kept once earned: taking a schedule away doesn't take the planet with it. */
const shelfKept = kept('harness.shelf', { earned: [] as Charm[], opened: false });
export const useShelf = (): readonly Charm[] => shelfKept.use().earned;

/** Watches what is really done here, and says so when something new goes on the shelf. */
export function Collecting(): null {
  const state = useAppState();
  const actions = useActions();
  const models = useModels();
  const wall = useWall();
  const { accent } = deskPrefs.use();
  const { shape } = cursorPrefs.use();
  const ready = state.ready && !state.locked && models !== null;
  const now = useMemo(
    () => done({ bots: state.bots, channels: state.channels, connectors: state.connectors, routines: state.routines, triggers: state.triggers, repos: state.repos, localModels: models?.models.filter((m) => m.maker === 'local').length ?? 0, wall, accent, cursor: shape }),
    [state.bots, state.channels, state.connectors, state.routines, state.triggers, state.repos, models, wall, accent, shape],
  );
  const words = useRef(actions);
  words.current = actions;
  useEffect(() => {
    if (!ready) return undefined;
    /* A moment, so a list that is still arriving isn't taken for a change. */
    const t = setTimeout(() => {
      const { earned, opened } = shelfKept.get();
      const fresh = now.filter((id) => !earned.includes(id));
      if (fresh.length === 0 && opened) return;
      shelfKept.set({ earned: [...earned, ...fresh], opened: true });
      const see = { label: 'See Your Shelf', run: () => words.current.store.set({ apps: { filter: 'all', shelf: 'shelf' } }) };
      if (!opened) {
        if (fresh.length > 0) words.current.store.toast('info', fresh.length === 1 ? 'Something is on your shelf in the Store already' : `${fresh.length} things are on your shelf in the Store already`, see);
      } else if (fresh.length === 1) words.current.store.toast('info', `${QUESTS.find((q) => q.id === fresh[0])!.name} is on your shelf`, see);
      else words.current.store.toast('info', `${fresh.length} new things are on your shelf`, see);
    }, 1500);
    return () => clearTimeout(t);
  }, [now, ready]);
  return null;
}
