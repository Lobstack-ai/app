/**
 * Agents that speak up (tasks/2026-10-29-agent-channels.md, step 5).
 *
 * In a channel that has it switched on, once a person's message is answered,
 * one other member may offer to help with the next thing in its own area:
 * "I can draft follow-ups to the two late customers. Want me to?", with
 * "Yes, go ahead" and "Not now" under it. A team member who notices work for
 * themselves says so; one who says so about everything is noise, so the bar
 * is high and every limit here is on the side of saying nothing:
 *
 *   - at most one offer per person's message, and one per member per
 *     conversation (offered, taken up or declined, it does not offer again);
 *   - only a member whose job the message plainly touches: the step-1 rules
 *     score must reach its floor before any model is asked;
 *   - then that member's light model must say a confident yes, in a line that
 *     passes `parseOfferAnswer`. Anything else, including a slow model, is no.
 *
 * An offer runs nothing by itself. "Yes, go ahead" is an ordinary message to
 * the member who offered; "Not now" is recorded and starts nobody
 * (`declinedOffer`). This file is the pure half; server/channelOffer.ts posts.
 */

import type { Id, Message, MessageAsk } from './domain.js';
import { PICK_FLOOR, scoreMembers, type MemberScore, type PickMember } from './channelPick.js';

/** The two answers under an offer. Exact strings: the daemon compares them. */
export const OFFER_YES = 'Yes, go ahead';
export const OFFER_NO = 'Not now';
export const OFFER_CHOICES: readonly string[] = [OFFER_YES, OFFER_NO];

/** The longest offer line, in words. Longer is a pitch, not an offer. */
export const OFFER_MAX_WORDS = 20;

/**
 * How many members' models are asked for one message, best score first. A
 * big channel where a message touches many roles should cost two small calls,
 * not eight; the best-placed member is the one worth hearing from.
 */
export const MAX_OFFER_ASKS = 2;

/** The ask stored on an offer message. */
export function offerAsk(line: string): MessageAsk {
  return { question: line, choices: [...OFFER_CHOICES], offer: true };
}

/** The conversation as people read it: a team run's parts are inside the lead's answer. */
const flow = (history: Message[]): Message[] => history.filter((m) => !m.partOf);

/** Every member that has made an offer in this conversation, whatever came of it. */
export function offeredIn(history: Message[]): Set<Id> {
  const out = new Set<Id>();
  for (const m of history) if (m.authorKind === 'bot' && m.ask?.offer) out.add(m.authorId);
  return out;
}

/** The offer still waiting on the person: the last message, when it is one. */
export function openOffer(history: Message[]): Message | null {
  const last = flow(history).at(-1);
  return last && last.authorKind === 'bot' && last.ask?.offer ? last : null;
}

/**
 * The open offer a person's message turns down, or null.
 *
 * Exact on purpose: the body is "Not now" and nothing else, the last message
 * is an open offer, and when the client named who it was for (the card
 * does), it is the member who offered. "Not now, but send me the list" is a
 * message, and goes to whoever it would have gone to.
 */
export function declinedOffer(input: { body: string; history: Message[]; botId?: Id | null; attachments?: number }): Message | null {
  if ((input.attachments ?? 0) > 0 || input.body.trim() !== OFFER_NO) return null;
  const offer = openOffer(input.history);
  if (!offer) return null;
  if (input.botId && input.botId !== offer.authorId) return null;
  return offer;
}

/**
 * The open offer a bare "Yes, go ahead" takes up, typed rather than clicked:
 * the member who offered answers it, not whoever answered before.
 */
export function acceptedOffer(input: { body: string; history: Message[] }): Message | null {
  if (input.body.trim() !== OFFER_YES) return null;
  return openOffer(input.history);
}

/**
 * The members worth asking, best first: not excluded (already on this
 * message, or offered before in this conversation), and at or over the
 * rules floor on the person's message. Scored against the whole channel, so
 * a word everyone has counts as little as it does for the pick.
 */
export function offerCandidates(input: { text: string; members: PickMember[]; exclude: Iterable<Id> }): MemberScore[] {
  const exclude = new Set(input.exclude);
  return scoreMembers(input.text, input.members)
    .filter((s) => !exclude.has(s.botId) && s.score >= PICK_FLOOR)
    .slice(0, MAX_OFFER_ASKS);
}

const oneLine = (s: string, max: number): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** The fixed prompt for one member: who it is, what was asked, what was answered. JSON out. */
export function offerPrompt(input: { member: PickMember; message: string; answeredBy: string; answer: string }): string {
  const m = input.member;
  return [
    `You are ${m.name}, an AI agent on a team in a shared channel. Your job: ${oneLine(m.role, 200) || 'not described'}.`,
    `Your apps: ${m.apps.length ? oneLine(m.apps.join(', '), 160) : 'none'}.`,
    `A person asked the team something and ${input.answeredBy} answered it. Decide whether to offer to do ONE next step yourself.`,
    'Offer only when all of these are true:',
    '- the next step is clearly your job, not the one who answered',
    '- the answer did not already do it or offer it',
    '- the person would very likely want it now',
    'When in doubt, do not offer. Most of the time the answer is no.',
    'Reply with one line of JSON and nothing else:',
    '{"offer":false}',
    'or',
    `{"offer":true,"line":"<in the first person, at most ${OFFER_MAX_WORDS} words, ending with a question>"}`,
    'For example: {"offer":true,"line":"I can draft follow-ups to the two late customers. Want me to?"}',
    '',
    `The person's message:\n${input.message.slice(0, 1500)}`,
    `\n${input.answeredBy}'s answer:\n${input.answer.slice(0, 2500)}`,
  ].join('\n');
}

/**
 * The offer line, or null for anything short of a confident yes.
 *
 * `offer` must be the boolean true, and the line must read as an offer the
 * person can answer with the two choices: first person, at most
 * OFFER_MAX_WORDS words, ending with a question mark, one or two sentences
 * ("I can ... Want me to?"), one line, no @mention (a mention could start
 * someone) and no markdown.
 */
export function parseOfferAnswer(answer: string): string | null {
  const m = /\{[\s\S]*\}/.exec(answer);
  if (!m) return null;
  let v: { offer?: unknown; line?: unknown };
  try {
    v = JSON.parse(m[0]) as typeof v;
  } catch {
    return null;
  }
  if (v.offer !== true || typeof v.line !== 'string') return null;
  const line = v.line.replace(/^["'“”\s]+|["'“”\s]+$/g, '');
  if (!line || /[\n\r]/.test(v.line.trim())) return null;
  if (!line.endsWith('?')) return null;
  if (/[@#*_`[\]<>]/.test(line)) return null;
  const words = line.split(/\s+/).filter(Boolean);
  if (words.length < 3 || words.length > OFFER_MAX_WORDS) return null;
  const sentences = line.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length > 2) return null;
  if (!/\b(i|i'm|i’m|i'll|i’ll|i've|i’ve|i'd|i’d|me|my)\b/i.test(line)) return null;
  return line;
}
