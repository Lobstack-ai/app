import type { Channel, ChannelMemberOverview, Id, TeamTemplate } from '@harness/core';
import { TEAM_TEMPLATES } from '@harness/core';
import { stepLabel } from './toolNames.js';

/**
 * A channel member's live line, in plain words (agent channels, steps 6-7).
 *
 * One rule for the channel home's team cards and the conversation header's
 * team strip, so a member reads the same in both: a run stopped on your yes
 * first, then work in progress, then something of theirs waiting on an
 * answer, then ready. An agent working on one thing with a question open on
 * another is working: the question is in "Waiting on you" all the same.
 */

export type MemberTone = 'working' | 'waiting' | 'ready';

export interface MemberStatus {
  tone: MemberTone;
  /** "Working on “Month-end check”", "Waiting on you", "Ready". */
  headline: string;
  /** The step it is on, in plain words, or where it is waiting. Null when there is nothing to add. */
  detail: string | null;
  /** The conversation this is about: where it works or waits. Null when ready. */
  threadId: Id | null;
}

const untitled = (title: string): string => title.trim() || 'a new conversation';
/** A conversation's title in quotes, so a title that is a sentence reads as one: In “Is everything ready for payday?”. */
export const quotedTitle = (title: string): string => (title.trim() ? `“${title.trim()}”` : 'a new conversation');

export function memberStatus(member: ChannelMemberOverview, waitingThreadId: Id | null = null): MemberStatus {
  const a = member.activity;
  if (a && a.state === 'waiting') {
    return { tone: 'waiting', headline: 'Waiting on you', detail: `In ${quotedTitle(a.threadTitle)}`, threadId: a.threadId };
  }
  if (a) {
    const step = a.label.trim() ? stepLabel(a.label, a.call) : null;
    return { tone: 'working', headline: `Working on ${quotedTitle(a.threadTitle)}`, detail: step, threadId: a.threadId };
  }
  if (member.waiting > 0) {
    return {
      tone: 'waiting',
      headline: 'Waiting on you',
      detail: member.waiting === 1 ? 'One thing to answer' : `${member.waiting} things to answer`,
      threadId: waitingThreadId,
    };
  }
  return { tone: 'ready', headline: 'Ready', detail: null, threadId: null };
}

/** Who leads: the channel's lead while it is a member, else the first member (the daemon's rule, server channelPick.ts). */
export function channelLead(channel: Pick<Channel, 'leadBotId'>, memberIds: readonly Id[]): Id | null {
  if (channel.leadBotId && memberIds.includes(channel.leadBotId)) return channel.leadBotId;
  return memberIds[0] ?? null;
}

/** How many avatars the strip shows before "+N". */
export const STRIP_MAX = 4;

/** The strip's avatars and its overflow count: the lead first, then the channel's order. */
export function stripMembers<T extends { botId: Id }>(members: readonly T[], lead: Id | null, max = STRIP_MAX): { shown: T[]; more: number } {
  const ordered = [...members].sort((a, b) => Number(b.botId === lead) - Number(a.botId === lead));
  if (ordered.length <= max) return { shown: ordered, more: 0 };
  return { shown: ordered.slice(0, max - 1), more: ordered.length - (max - 1) };
}

/**
 * The team template a channel was made from, if it looks like one (UX 8).
 *
 * A channel does not store its template (core teams.ts: "never written to the
 * database"), so it is recognised by what `team.create` gave it: the
 * template's purpose, word for word, or failing that its name -- `sales`,
 * `sales-2` (freeChannelName). A team whose purpose was rewritten keeps its
 * name; one renamed and rewritten is no longer that template's, and gets
 * nothing.
 */
export function teamTemplateOf(channel: Pick<Channel, 'kind' | 'name' | 'purpose'>): TeamTemplate | null {
  if (channel.kind !== 'channel') return null;
  const purpose = channel.purpose.trim();
  const byPurpose = purpose ? TEAM_TEMPLATES.find((t) => t.purpose === purpose) : undefined;
  if (byPurpose) return byPurpose;
  const name = channel.name.replace(/^#/, '').trim().toLowerCase();
  return TEAM_TEMPLATES.find((t) => new RegExp(`^${t.name.toLowerCase()}(-\\d+)?$`).test(name)) ?? null;
}

/**
 * The chips under a team home's Ask box (UX 8): the template's next
 * questions, at most three, until the team has a conversation. Nothing while
 * the conversations are still loading, so they never flash in and out.
 */
export function suggestedAsks(channel: Pick<Channel, 'kind' | 'name' | 'purpose'>, conversations: number | null): string[] {
  if (conversations === null || conversations > 0) return [];
  return teamTemplateOf(channel)?.next.slice(0, 3) ?? [];
}
