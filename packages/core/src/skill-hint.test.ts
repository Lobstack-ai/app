import { describe, it, expect } from 'vitest';
import {
  shouldSuggestSkill,
  SKILL_HINT_MIN_TOOL_STEPS,
  type SkillHintInput,
} from './skill-hint.js';

/** A thread that has comfortably earned the offer. Each test spoils one thing. */
function earned(over: Partial<SkillHintInput> = {}): SkillHintInput {
  return {
    doneRuns: 1,
    activeRuns: 0,
    uniqueToolSteps: SKILL_HINT_MIN_TOOL_STEPS,
    humanTurns: 1,
    alreadySaved: false,
    dismissed: false,
    ...over,
  };
}

describe('shouldSuggestSkill', () => {
  it('offers when a thread did real work and finished', () => {
    expect(shouldSuggestSkill(earned())).toBe(true);
  });

  it('never asks twice: a declined thread stays quiet', () => {
    expect(shouldSuggestSkill(earned({ dismissed: true }))).toBe(false);
  });

  it('does not offer to save what is already saved', () => {
    expect(shouldSuggestSkill(earned({ alreadySaved: true }))).toBe(false);
  });

  it('waits for the bot to stop before asking', () => {
    expect(shouldSuggestSkill(earned({ activeRuns: 1 }))).toBe(false);
  });

  it('stays quiet until something has actually succeeded', () => {
    expect(shouldSuggestSkill(earned({ doneRuns: 0 }))).toBe(false);
  });

  /*
   * The threshold is not about length for its own sake. `distilSkill` builds
   * the body of the skill from these summaries, so one step below the bar
   * distils to a skill too thin to be worth naming.
   */
  it('holds its tongue one step below the bar, and speaks at it', () => {
    const justUnder = earned({ uniqueToolSteps: SKILL_HINT_MIN_TOOL_STEPS - 1 });
    expect(shouldSuggestSkill(justUnder)).toBe(false);
    expect(shouldSuggestSkill(earned({ uniqueToolSteps: SKILL_HINT_MIN_TOOL_STEPS }))).toBe(true);
  });

  /*
   * A routine's own thread: the bot ran, used tools and succeeded, but no
   * person ever said what it was for, so there is nothing to put under "What
   * this is for" and nobody present to be asked.
   */
  it('does not ask a thread nobody spoke in', () => {
    expect(shouldSuggestSkill(earned({ humanTurns: 0 }))).toBe(false);
  });

  it('counts one long conversation as readily as several short runs', () => {
    expect(shouldSuggestSkill(earned({ doneRuns: 6, humanTurns: 6 }))).toBe(true);
  });
});
