/**
 * Alarms and reminders. An agent that lives in an operating system can set
 * one; so can the person. An alarm costs no model call: the daemon keeps the
 * time and the desktop rings. A follow-up is the one that wakes the agent
 * again (`then`), and only a person's yes makes one.
 */
import type { Id, IsoDate } from './domain.js';

export type AlarmRepeat = 'once' | 'daily' | 'weekdays' | 'weekly';
export const ALARM_REPEATS: readonly AlarmRepeat[] = ['once', 'daily', 'weekdays', 'weekly'];

export interface Alarm {
  id: Id;
  /** What it says when it goes off. */
  label: string;
  /** When it goes off next; for one that is over, when it did. */
  at: IsoDate;
  repeat: AlarmRepeat;
  /** The zone its clock time is read in, so 7:00 stays 7:00 across a clock change. */
  timezone: string;
  /** The agent that set it. Null: the person did. */
  botId: Id | null;
  /** The conversation it was set in. */
  threadId: Id | null;
  /** What the agent does when it goes off, for a follow-up. Null: it only rings. */
  then: string | null;
  state: 'set' | 'rang';
  /** False for one that rang with nobody looking: the desktop shows it when it is opened. */
  seen: boolean;
  createdAt: IsoDate;
}

/** How many one agent may have waiting. */
export const ALARMS_MAX = 20;
export const ALARM_LABEL_MAX = 120;
/** Later than this is late: the computer was off or asleep, and it says so. */
export const ALARM_LATE_MS = 90_000;
/** The furthest away one may be. */
export const ALARM_AHEAD_MS = 366 * 86_400_000;
