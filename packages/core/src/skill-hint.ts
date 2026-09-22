/**
 * When a thread has earned the offer to become a skill.
 *
 * `distilSkill` (Phase 2.1) gave a thread a way to become a skill; the two
 * buttons in the thread header gave it a door. What neither gave it was a
 * reason to look. Saving a skill is the one action in the app whose value
 * arrives entirely in the future — nothing about this thread improves by
 * doing it — so it loses every race against closing the tab, and the people
 * who would benefit most are the ones who have not yet learned the feature
 * exists. That is the case for asking rather than waiting to be asked.
 *
 * It is also the case for asking *rarely*. A prompt that appears after every
 * exchange is a prompt that gets dismissed reflexively, and reflexive
 * dismissal is worse than silence: it trains the habit of not reading, and it
 * spends the one moment we had. So the bar below is deliberately high enough
 * that most threads never reach it.
 *
 * The rule lives here, in core, rather than in the component that draws the
 * card, because "was this worth keeping" is a judgment about the product and
 * deserves to be read, argued with and tested on its own.
 */

/**
 * How many distinct tool steps a thread needs before we offer.
 *
 * This is not a proxy for "long". It is the same number `distilSkill` is
 * about to divide by: that function builds the body of the skill out of the
 * unique tool-step summaries in the thread, so a thread with two of them
 * distils to a skill with two bullets in it, which is not worth a person
 * naming and describing. Below this bar the honest answer to "should I save
 * this?" is no, and we should not be the one asking.
 *
 * Deliberately counted on UNIQUE summaries, matching `distilSkill`: a loop
 * that read forty files is one thing learned, not forty.
 */
export const SKILL_HINT_MIN_TOOL_STEPS = 4;

/**
 * How many turns the person has to have taken.
 *
 * One instruction that worked is a good skill — often the best one, because
 * it is a clean statement of the task. So this is 1, not more. It exists only
 * to rule out the degenerate case: `distilSkill` opens the body with "What
 * this is for", filled from the human turns, and with none there is no skill,
 * just a list of tools that once ran.
 */
export const SKILL_HINT_MIN_HUMAN_TURNS = 1;

export interface SkillHintInput {
  /** Runs in this thread that finished with status `done`. */
  doneRuns: number;
  /** Runs still in flight. Asking mid-run interrupts to sell something. */
  activeRuns: number;
  /** Distinct tool-step summaries across the thread's successful runs. */
  uniqueToolSteps: number;
  /** Messages in the thread whose author is a person. */
  humanTurns: number;
  /** A skill already names this thread as its source. */
  alreadySaved: boolean;
  /** The person has said no to this thread before. */
  dismissed: boolean;
}

/**
 * Whether to offer to save this thread as a skill.
 *
 * Every clause is a veto, and the two that matter most are the cheapest:
 * `dismissed` and `alreadySaved`. A suggestion that returns after being
 * declined is not a suggestion, it is nagging, and it is the specific failure
 * that makes people stop reading these cards everywhere else in the app.
 */
export function shouldSuggestSkill(input: SkillHintInput): boolean {
  if (input.dismissed) return false;
  if (input.alreadySaved) return false;
  // Wait for quiet. The card lands under the reply the person is still
  // reading; sliding it in beneath a bot that is mid-sentence moves the text.
  if (input.activeRuns > 0) return false;
  if (input.doneRuns < 1) return false;
  if (input.humanTurns < SKILL_HINT_MIN_HUMAN_TURNS) return false;
  return input.uniqueToolSteps >= SKILL_HINT_MIN_TOOL_STEPS;
}
