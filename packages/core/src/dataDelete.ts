import type { Id } from './domain.js';

/** Deleting an agent, a team or a workspace (space.ts), with everything it holds. */
export type DataTarget = { botId: Id; channelId?: undefined; spaceId?: undefined } | { channelId: Id; botId?: undefined; spaceId?: undefined } | { spaceId: Id; botId?: undefined; channelId?: undefined };

/** What would go. */
export interface DataHolds {
  conversations: number;
  messages: number;
  receipts: number;
  /** Files it made or was given in those conversations. */
  files: number;
  /** Things it remembers. */
  notes: number;
  automations: number;
  /** The teams an agent is in, by name. */
  teams: string[];
  /** Jobs going on now, which stop. */
  running: number;
  /** Real money in its wallet, or that could not be read: it has to be moved out first. */
  money: 'none' | 'has' | 'unknown';
}

/** What goes with a whole computer: a company of its own here, with its own agents. */
export interface ComputerHolds {
  agents: number;
  conversations: number;
  receipts: number;
  files: number;
  running: number;
  /** Why it can't go yet, as a sentence without its full stop: money in a wallet, or it is the only one. */
  stuck: string | null;
}

export interface DataLeftovers {
  agents: Array<{ id: Id; name: string }>;
  teams: Array<{ id: Id; name: string }>;
}
