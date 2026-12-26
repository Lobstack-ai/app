import type { Id, IsoDate } from './domain.js';

/**
 * The Privacy Report: what agents saw today, and what left this computer.
 * Read from the receipts (server/src/privacy.ts), never estimated: a number
 * here is a count of rows that are there to open.
 */

export interface LeftRow {
  at: IsoDate;
  /** Null when it was for the team, such as choosing who answers. */
  botId: Id | null;
  runId: Id | null;
  /** `model`: words sent to a model elsewhere. `site`: a page opened. `app`: a connected app called. */
  kind: 'model' | 'site' | 'app';
  /** Where it went: "Claude Sonnet 5 through Lobstack", "example.com", "GitHub". */
  where: string;
  /** How many calls this row stands for. */
  times: number;
  /** Words sent, in the model's own units. Models only. */
  tokens: number | null;
}

export interface AgentSaw {
  botId: Id;
  /** Folders of yours it may read without asking again. */
  folders: number;
  /** Different sites it opened today. */
  sites: number;
  /** What it remembers. */
  notes: number;
}

export interface PrivacyReport {
  /** Midnight this morning, where the person is. */
  since: IsoDate;
  left: LeftRow[];
  agents: AgentSaw[];
  folders: number;
  sites: number;
  /** Times an agent looked at or used the screen today. Agents have no way to use the camera or microphone. */
  screen: number;
  /** Runs are refused unless their model is on this computer. */
  modelsStayHere: boolean;
  /** The engine agents use now is on this computer. */
  modelsAreHere: boolean;
}

/** Stars a Store listing got: how many people gave 1, 2, 3, 4 and 5. */
export type StarCounts = [number, number, number, number, number];

/** "app:github", "skill:release-notes", "agent:ledger". lobstack.ai checks the same shape. */
export type StoreListing = `${'app' | 'skill' | 'agent'}:${string}`;
export const STORE_LISTING_RE = /^(app|skill|agent):[a-z0-9][a-z0-9._-]{0,63}$/;

export function starsOf(c: StarCounts): { count: number; average: number } | null {
  const count = c.reduce((a, b) => a + b, 0);
  return count === 0 ? null : { count, average: c.reduce((a, n, i) => a + n * (i + 1), 0) / count };
}

/** An installed library skill whose words this version of LobstackOS has changed. */
export interface SkillUpdate {
  skillId: Id;
  slug: string;
  title: string;
  /** The person, or an agent, changed it since: updating replaces their words. The old ones stay in its versions. */
  changedHere: boolean;
  added: number;
  removed: number;
}
