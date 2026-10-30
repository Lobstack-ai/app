/**
 * Who answers a message in a channel nobody was named in: the daemon's half
 * of core/src/channelPick.ts (tasks/2026-10-29-agent-channels.md, step 1).
 *
 * Sticky, then rules, then the lead's light model, then the lead. Never
 * throws and never takes longer than the model's timeout: a pick that fails
 * is the lead answering, not a message that did not send.
 */

import {
  acceptedOffer,
  isFollowUp,
  parsePickAnswer,
  pickByRules,
  pickPrompt,
  type AgentRuntime,
  type Bot,
  type Channel,
  type Id,
  type PickMember,
  type PickedAgent,
  type Thread,
} from '@harness/core';
import type { Store } from '@harness/store';
import { askLightModel } from './lightModel.js';

/** How long the light model gets. Past this the lead answers, and the person is not kept waiting. */
export const PICK_MODEL_TIMEOUT_MS = 1500;

/** The channel's members that can answer: bots that exist and are not archived, in member order. */
export function activeMembers(store: Store, channel: Channel): Bot[] {
  return channel.memberBotIds.map((id) => store.bots.get(id)).filter((b): b is Bot => Boolean(b) && !b!.archived);
}

/** Who leads: the channel's lead when it is still an active member, else the first member. */
export function leadOf(channel: Channel, members: Bot[]): Bot | undefined {
  return members.find((b) => b.id === channel.leadBotId) ?? members[0];
}

/** A bot as the pick sees it: name, role, instructions, and its apps' kinds and labels. */
export function asMember(store: Store, bot: Bot): PickMember {
  const apps = bot.connectorIds
    .map((id) => store.connectors.get(id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c))
    .flatMap((c) => (c.label && c.label.toLowerCase() !== c.kind.toLowerCase() ? [c.kind, c.label] : [c.kind]));
  return { id: bot.id, name: bot.name, role: bot.role, systemPrompt: bot.systemPrompt, apps };
}

/**
 * The pick for a person's message, or null when this is not a message the
 * channel picks for: a DM, or a channel with fewer than two members who can
 * answer. The caller has already ruled out a message that named someone.
 *
 * Read before the person's message is written, so "the last message" is the
 * one they are answering.
 */
export async function pickAnswerer(
  deps: { store: Store; runtime: AgentRuntime },
  input: { thread: Thread; channel: Channel; text: string },
  timeoutMs = PICK_MODEL_TIMEOUT_MS,
): Promise<PickedAgent | null> {
  if (input.channel.kind !== 'channel') return null;
  const bots = activeMembers(deps.store, input.channel);
  if (bots.length < 2) return null;
  const members = bots.map((b) => asMember(deps.store, b));
  const history = deps.store.messages.listByThread(input.thread.id).filter((m) => !m.partOf);

  /*
   * 0. A typed "Yes, go ahead" under an open offer (step 5): the member who
   * offered takes it, not whoever answered before it.
   */
  const accepted = acceptedOffer({ body: input.text, history });
  if (accepted && bots.some((b) => b.id === accepted.authorId)) {
    return { botId: accepted.authorId, source: 'sticky', why: 'Taking up its offer' };
  }

  /*
   * 1. Sticky: the member who answered last keeps a follow-up. An offer
   * (step 5) is not an answer: a person who writes past one is carrying on
   * with whoever answered them, not saying yes to it.
   */
  const lastBot = [...history].reverse().find((m) => m.authorKind === 'bot' && !m.ask?.offer);
  if (lastBot && bots.some((b) => b.id === lastBot.authorId)) {
    const repliesToAsk = history.at(-1)?.id === lastBot.id && Boolean(lastBot.ask);
    if (isFollowUp({ text: input.text, lastBotId: lastBot.authorId, repliesToAsk, members })) {
      return {
        botId: lastBot.authorId,
        source: 'sticky',
        why: repliesToAsk ? 'Answering its question' : 'Carrying on from its last reply',
      };
    }
  }

  /* 2. Rules: a clear winner on name, role, instructions and apps. */
  const rules = pickByRules(input.text, members);
  if (rules) return { botId: rules.botId, source: 'rules', why: rules.why };

  /* 3. The lead's light model, when the rules are not sure. Charged under routing. */
  const lead = leadOf(input.channel, bots)!;
  if (timeoutMs > 0) {
    const recent = history.slice(-4).map((m) => {
      const who = m.authorKind === 'human' ? 'Person' : (bots.find((b) => b.id === m.authorId)?.name ?? 'Agent');
      return `${who}: ${m.bodyMd}`;
    });
    const answer = await askLightModel(
      deps.runtime,
      {
        threadId: input.thread.id,
        bot: lead,
        system: 'You decide which agent on a team answers a message. Reply with one line of JSON and nothing else.',
        prompt: pickPrompt(input.text, members, recent),
      },
      timeoutMs,
      { store: deps.store, source: 'router' },
    );
    const byModel = answer ? parsePickAnswer(answer, members) : null;
    if (byModel) return byModel;
  }

  /* 4. Nobody stood out: the lead. */
  return { botId: lead.id, source: 'lead', why: input.channel.leadBotId === lead.id ? 'Leads this channel' : 'First in this channel' };
}

/** The member list the UI's Switch menu and `message.reassign` check against. */
export function isActiveMember(store: Store, channel: Channel, botId: Id): boolean {
  return activeMembers(store, channel).some((b) => b.id === botId);
}
