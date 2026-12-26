import { pickByRules, type PickMember } from './channelPick.js';
import type { LaidStep } from './protocol.js';

/**
 * "Find a venue, book caterers and invite the team" is three steps, and each
 * one is somebody's. Read from the words when no model can say better.
 */

const SPLIT = /\s*(?:;|\bthen\b|,?\s+and then\b|,\s*(?:and\s+)?|\s+and\s+)\s*/i;
/** A step is something to do: it starts with a verb people give agents. */
const VERB = /^(?:please\s+)?(?:find|book|invite|send|pay|write|draft|reply|check|compare|make|create|build|fix|plan|look|list|sum|schedule|order|buy|email|call|post|publish|update|add|move|sort|match|research|review|test|push|deploy|prepare|get|ask|tell|share|translate|collect|gather|turn|set|clean|read|download|file|print)\b/i;
/** It leaves the computer, or money does. */
const SENDS = /\b(?:pay|buy|order|send|email|invite|reply|post|publish|push|deploy|book|submit|transfer|share)\b/i;

export const stepSends = (text: string): boolean => SENDS.test(text);

/** More than one thing to do, so it is worth a plan. */
export function isSeveral(text: string): boolean {
  return splitJob(text).length > 1;
}

const upper = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

export function splitJob(text: string): string[] {
  const whole = text.trim().replace(/[.!]+$/, '');
  if (!whole || whole.length > 600) return whole ? [whole] : [];
  const out: string[] = [];
  for (const piece of whole.split(SPLIT).map((s) => s?.trim() ?? '')) {
    if (!piece) continue;
    /* "Pay the invoice from Smith and Sons": what follows "and" isn't something to do, so it belongs to the step before. */
    if (out.length > 0 && !VERB.test(piece)) return [whole];
    out.push(upper(piece));
  }
  return out.length > 1 && out.length <= 8 && VERB.test(out[0]!) ? out : [upper(whole)];
}

export function planByRules(text: string, members: PickMember[]): LaidStep[] {
  const first = members[0];
  if (!first) return [];
  let last = first.id;
  return splitJob(text).map((part) => {
    last = pickByRules(part, members)?.botId ?? last;
    return { botId: last, part, ask: false };
  });
}
