import type { Channel, ChannelMemberOverview, Id } from '@harness/core';
import { stepLabel } from './toolNames.js';

/**
 * A channel member's live line, in plain words (agent channels, steps 6-7).
 *
 * One rule for the channel home's team cards and the conversation header's
 * team strip, so a member reads the same in both: a run stopped on your yes
 * first, then work in progress, then something of theirs waiting on an
 * answer, then free. An agent working on one thing with a question open on
 * another is working: the question is in "Waiting on you" all the same.
 */

export type MemberTone = 'working' | 'waiting' | 'free';

export interface MemberStatus {
  tone: MemberTone;
  /** "Working on “Month-end check”", "Waiting on you", "Free". */
  headline: string;
  /** The step it is on, in plain words, or where it is waiting. Null when there is nothing to add. */
  detail: string | null;
  /** The conversation this is about: where it works or waits. Null when free. */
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
  return { tone: 'free', headline: 'Free', detail: null, threadId: null };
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
