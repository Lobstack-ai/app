/**
 * Several agents on one message: together, or one after another?
 * (tasks/2026-10-29-agent-channels.md, step 2.)
 *
 * TWO SHAPES OF THE SAME SENTENCE
 *
 * "@Ledger check the books and @Pipeline check the deals" is two jobs nobody
 * has to wait for: a team run, where the first one named leads, hands the other
 * its part with split_work, and writes one combined answer. "@Prospecting find
 * 50 businesses, then @Engineer plan what we build for them" is a pipeline: the
 * second needs the first one's list, so they take turns (a relay, relay.ts).
 * Getting this wrong in the team direction is the expensive mistake -- the
 * engineer starts with nothing to plan from, which is the bug relays were
 * built to fix -- so the rule leans to the relay whenever it is not sure.
 *
 * The light model decides when it answers (the relay planner's `together`).
 * Ordered wording beats it, because a person who wrote "then" meant it. When
 * the model is slow or not there, only clearly parallel wording makes a team.
 *
 * WHY "AND" ALONE IS NOT ENOUGH
 *
 * Nearly every two-agent message has an "and" in it, including the pinned
 * relay bug ("find 50 businesses and plan what we build for them"). So "and"
 * counts only when nothing after it points back at another agent's output --
 * "them", "it", "those", "the list". "both", "each", "together" and "at the
 * same time" count on their own.
 */

export type TeamWording = 'ordered' | 'parallel' | 'unclear';

const ORDERED =
  /\b(then|after|afterwards|once|first|before|next|based on|building on|build on|using what|from what|with what)\b/i;
const PARALLEL = /\b(both|each|together|in parallel|at the same time|meanwhile|separately)\b/i;
const AND = /\band\b/i;
const REFERS_BACK = /\b(it|them|their|theirs|those|these|the list|the results?|that list|what (?:they|he|she) (?:find|found|get|got|make|made))\b/i;

/** How a message to several agents reads, from its words alone. Pass it without the @names. */
export function teamWording(text: string): TeamWording {
  if (ORDERED.test(text)) return 'ordered';
  if (PARALLEL.test(text)) return 'parallel';
  if (AND.test(text) && !REFERS_BACK.test(text)) return 'parallel';
  return 'unclear';
}

/**
 * Whether several agents work on a message together (a team run) rather than
 * in turn (a relay). `modelSaid` is the light model's reading, or null when it
 * gave none.
 */
export function worksTogether(text: string, modelSaid: boolean | null): boolean {
  const wording = teamWording(text);
  if (wording === 'ordered') return false;
  if (modelSaid !== null) return modelSaid;
  return wording === 'parallel';
}

/** "Ledger", "Ledger and Pipeline", "Ledger, Pipeline and Triage". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`;
}
