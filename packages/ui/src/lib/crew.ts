import type { Bot, Channel } from '@harness/core';
import { channelMembers, presenceFor, waitingCount, type AppState } from '../state/store.js';

/**
 * A team at a glance: who on it is working, and who is waiting on you.
 *
 * The thread header and the Teams page used to show who was "online" --
 * presence dots and an avatar stack, a chat app's idea of a team. An agent
 * is always there; what a person wants to know is whether anyone is busy and
 * whether anyone is stuck on them. Both places read this one sentence.
 */
export interface CrewNow {
  members: Bot[];
  working: Bot[];
  waiting: Bot[];
  /** "Ledger is working · Counsel is waiting on you", or "Nobody is working right now". */
  line: string;
}

/** "Ledger is working · Counsel is waiting on you", or "Nobody is working right now". */
export function crewLine(working: readonly string[], waiting: readonly string[]): string {
  const names = (list: readonly string[]): string =>
    list.length === 1 ? list[0]! : list.length === 2 ? `${list[0]} and ${list[1]}` : `${list[0]} and ${list.length - 1} others`;
  const parts: string[] = [];
  if (working.length > 0) parts.push(`${names(working)} ${working.length === 1 ? 'is' : 'are'} working`);
  if (waiting.length > 0) parts.push(`${names(waiting)} ${waiting.length === 1 ? 'is' : 'are'} waiting on you`);
  return parts.length > 0 ? parts.join(' · ') : 'Nobody is working right now';
}

/** The same, counted, for a bar with no room for names: "2 working · 1 waiting on you", or "Nobody working". */
export function crewCount(working: number, waiting: number): string {
  const parts: string[] = [];
  if (working > 0) parts.push(`${working} working`);
  if (waiting > 0) parts.push(`${waiting} waiting on you`);
  return parts.length > 0 ? parts.join(' · ') : 'Nobody working';
}

export function crewNow(state: AppState, channel: Channel | undefined): CrewNow {
  const members = channelMembers(state, channel).filter((b) => !b.archived);
  const waiting = members.filter((b) => waitingCount(state, b.id) > 0);
  const working = members.filter((b) => !waiting.includes(b) && presenceFor(state, b.id).state === 'working');
  const line =
    members.length === 0
      ? 'Nobody on this team yet'
      : crewLine(
          working.map((b) => b.name),
          waiting.map((b) => b.name),
        );
  return { members, working, waiting, line };
}
