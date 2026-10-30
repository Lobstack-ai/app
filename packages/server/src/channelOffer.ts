/**
 * Agents that speak up: the daemon's half of core/src/channelOffer.ts
 * (tasks/2026-10-29-agent-channels.md, step 5).
 *
 * Runs AFTER the answer, off the send path: `message.send` starts the answer,
 * returns, and hands this the run to wait on. The person never waits for an
 * offer, and an offer never lands before the answer it follows. Never throws
 * (a failure is no offer) and posts at most one message.
 */

import {
  endingQuestion,
  offerAsk,
  offerCandidates,
  offeredIn,
  offerPrompt,
  parseOfferAnswer,
  type AgentRuntime,
  type Id,
  type Message,
  type Run,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { activeMembers, asMember } from './channelPick.js';
import { askLightModel } from './lightModel.js';
import { log } from './logger.js';

/** How long each member's light model gets. Past it, that member says nothing. */
export const OFFER_MODEL_TIMEOUT_MS = 2000;

export interface OfferDeps {
  store: Store;
  runtime: AgentRuntime;
  bus: EventBus;
  waitFor: (runId: Id) => Promise<Run>;
}

/**
 * Once `runId` -- the answer to the person's message `messageId` -- ends,
 * maybe one other member offers to help. `exclude` is everyone already on
 * this message: whoever was picked or named, or the whole team run.
 *
 * Says nothing when: the channel is not a team channel with "Agents speak
 * up" on (read again now, since it can be switched off meanwhile); the
 * answer did not finish, was not a person's run, or ended by asking the
 * person something; anything was said after the answer (the conversation has
 * moved on); nobody else reaches the rules floor; or no model says a
 * confident yes in time. A timeout of 0 asks no model, so offers nothing.
 */
export async function offerAfter(
  deps: OfferDeps,
  input: { messageId: Id; runId: Id; exclude: Id[] },
  timeoutMs = OFFER_MODEL_TIMEOUT_MS,
): Promise<Message | null> {
  try {
    const run = await deps.waitFor(input.runId);
    if (run.status !== 'done' || run.initiator !== 'person' || timeoutMs <= 0) return null;
    const message = deps.store.messages.get(input.messageId);
    const answer = deps.store.messages.get(run.messageId);
    if (!message || message.authorKind !== 'human' || !answer || answer.ask || !answer.bodyMd.trim()) return null;
    /*
     * An answer that ends by asking the person in prose ("Want me to re-run
     * it?") is a question too: an offer under it would turn their "Not now"
     * to that question into a declined offer, and nothing would run.
     */
    if (endingQuestion(answer.bodyMd)) return null;

    const thread = deps.store.threads.get(message.threadId);
    const channel = thread ? deps.store.channels.get(thread.channelId) : undefined;
    if (!thread || !channel || channel.kind !== 'channel' || !channel.proactive || channel.archived) return null;

    const stillLast = (): boolean => deps.store.messages.listByThread(thread.id).filter((m) => !m.partOf).at(-1)?.id === answer.id;
    if (!stillLast()) return null;

    const history = deps.store.messages.listByThread(thread.id);
    const bots = activeMembers(deps.store, channel);
    const members = bots.map((b) => asMember(deps.store, b));
    const exclude = new Set([...input.exclude, answer.authorId, ...offeredIn(history)]);
    const answeredBy = bots.find((b) => b.id === answer.authorId)?.name ?? 'A teammate';

    for (const candidate of offerCandidates({ text: message.bodyMd, members, exclude })) {
      const bot = bots.find((b) => b.id === candidate.botId)!;
      const member = members.find((m) => m.id === bot.id)!;
      const reply = await askLightModel(
        deps.runtime,
        {
          threadId: thread.id,
          bot,
          system: 'You decide whether a team member offers to help. Reply with one line of JSON and nothing else.',
          prompt: offerPrompt({ member, message: message.bodyMd, answeredBy, answer: answer.bodyMd }),
        },
        timeoutMs,
        { store: deps.store, source: 'router' },
      );
      const line = reply ? parseOfferAnswer(reply) : null;
      if (!line) continue;
      /* Read again: the person may have written, or switched it off, while the model thought. */
      if (!stillLast() || !deps.store.channels.get(channel.id)?.proactive) return null;

      const created = deps.store.messages.create({
        threadId: thread.id,
        authorKind: 'bot',
        authorId: bot.id,
        bodyMd: line,
        parentId: message.id,
        triggerDepth: message.triggerDepth + 1,
      });
      const offer = deps.store.messages.setAsk(created.id, offerAsk(line));
      deps.bus.emit('message.created', { message: offer });
      deps.store.threads.touch(thread.id);
      return offer;
    }
    return null;
  } catch (err) {
    log().warn('channel-offer', 'could not consider an offer', { messageId: input.messageId, err });
    return null;
  }
}
