import type { Id, IsoDate } from './domain.js';
import { isInsideFolder } from './localFiles.js';

/**
 * A workspace on the desktop: one place for a job, with its own windows, its
 * folder, its agents, its look and, if the person wants, a budget.
 *
 * It can only narrow what an agent does. An agent's own page still sets the
 * most it can ever do, so nothing here is ever read as a yes: it refuses, or
 * it makes something ask.
 *
 * Called a space in code because `Workspace` was taken: that one is a company.
 */
export type SpaceHush = 'all' | 'here' | 'money' | 'none';
export const SPACE_HUSHES: readonly SpaceHush[] = ['all', 'here', 'money', 'none'];
/** The first one. It holds whatever is in no other, so every agent is in it. */
export const MAIN_SPACE = 'main';
export const SPACE_BUDGETS = [0, 20, 50, 100, 500, 1000] as const;
export const MAX_SPACES = 9;
export const MAX_SPACE_NAME = 40;

export interface Space {
  id: Id;
  name: string;
  wall: string;
  /** Where its files are, on this computer. */
  folder: string | null;
  /** Who works here. Null: everyone, now and later. */
  botIds: Id[] | null;
  /** The most this job may cost, for the whole job. 0: only each agent's own budget counts. */
  budgetUsd: number;
  /** While they work here, agents can't open files outside `folder`. */
  keep: boolean;
  /** Whose questions may open in the top bar here. Approvals show everywhere, whatever this says. */
  hush: SpaceHush;
  closedAt: IsoDate | null;
  createdAt: IsoDate;
}
export interface SpaceView extends Space {
  /** What its work cost, and what was paid in it. */
  spentUsd: number;
}
export interface SpacesState {
  /** In order, the first one first. */
  spaces: SpaceView[];
  closed: SpaceView[];
  /** Conversations started in a workspace that isn't the first one. */
  threads: Record<Id, Id>;
}
export type SpaceChange = Partial<Pick<Space, 'name' | 'wall' | 'folder' | 'botIds' | 'budgetUsd' | 'keep' | 'hush'>>;

/** The one workspace an agent works in, when there is only one. Otherwise the first: a job says so itself. */
export function homeSpaceOf(botId: Id, open: readonly Space[]): Id {
  const its = open.filter((s) => s.id !== MAIN_SPACE && s.botIds?.includes(botId));
  return its.length === 1 ? its[0]!.id : MAIN_SPACE;
}

const usd = (n: number): string => (Number.isInteger(n) ? `$${n.toLocaleString('en-US')}` : `$${n.toFixed(2)}`);

/** Why this agent can't start work here, or null. */
export function spaceRefusal(space: SpaceView, bot: { id: Id; name: string }, opensFilesItself: boolean): string | null {
  if (space.id !== MAIN_SPACE && space.botIds && !space.botIds.includes(bot.id)) {
    return `${bot.name} isn’t in the ${space.name} workspace. Add it there, or ask in another workspace.`;
  }
  if (space.budgetUsd > 0 && space.spentUsd >= space.budgetUsd) {
    return `${space.name} has used its ${usd(space.budgetUsd)} budget. Raise it in the workspace to carry on.`;
  }
  if (space.keep && space.folder && opensFilesItself) {
    return `${bot.name} opens files by itself, so it can’t be kept in one folder. Turn off “Keep agents in this folder” for ${space.name}, or pick another agent.`;
  }
  return null;
}

/** Why a payment here has to ask first, or null. */
export function overSpaceBudget(space: SpaceView, amountUsd: number): string | null {
  const over = space.budgetUsd > 0 ? space.spentUsd + amountUsd - space.budgetUsd : 0;
  return over > 0 ? `This goes $${over.toFixed(2)} over the ${usd(space.budgetUsd)} budget for ${space.name}` : null;
}

/** Why a file is out of reach here, or null. `own`: the agent's private folder, which holds nothing of the person's. */
export function outsideSpace(space: Space, path: string, own: string | null): string | null {
  if (!space.keep || !space.folder || isInsideFolder(path, space.folder) || (own && isInsideFolder(path, own))) return null;
  return `That is outside this workspace’s folder. While agents work in ${space.name} they can only open ${space.folder}.`;
}
