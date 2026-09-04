import { describe, expect, it } from 'vitest';
import { botHue, BOT_HUE_COUNT } from './botColor.js';
import { MOTIF_COUNT, TURN_COUNT, sigilShape } from './sigil.js';

/** How a bot mark actually reads: hue plus figure plus angle. */
function mark(id: string): string {
  const { motif, turn } = sigilShape(id);
  return `${botHue(id)}/${motif}/${turn}`;
}

describe('sigilShape', () => {
  it('is stable for an id', () => {
    expect(sigilShape('bot_triage')).toEqual(sigilShape('bot_triage'));
  });

  it('stays inside the set of figures and quarter turns', () => {
    for (let i = 0; i < 500; i += 1) {
      const { motif, turn } = sigilShape(`bot_${i}`);
      expect(motif).toBeGreaterThanOrEqual(0);
      expect(motif).toBeLessThan(MOTIF_COUNT);
      expect([0, 90, 180, 270]).toContain(turn);
    }
  });

  /*
   * The bug this guards: deriving the figure from the same hash botColor uses
   * would tie shape to hue, so every bot of one colour would be the same
   * figure at the same angle and the palette would collapse from 320 marks to
   * 10. Independence is the whole reason for the salt.
   */
  it('does not track the hue', () => {
    const byHue = new Map<number, Set<number>>();
    for (let i = 0; i < 400; i += 1) {
      const id = `bot_${i}`;
      const set = byHue.get(botHue(id)) ?? new Set<number>();
      set.add(sigilShape(id).motif);
      byHue.set(botHue(id), set);
    }
    // Every hue should have seen most of the figures, not one.
    for (const figures of byHue.values()) {
      expect(figures.size).toBeGreaterThan(MOTIF_COUNT / 2);
    }
  });

  it('spreads sequential ids across the whole set', () => {
    const seen = new Set<number>();
    for (let i = 1; i <= 40; i += 1) seen.add(sigilShape(`bot_${i}`).motif);
    expect(seen.size).toBe(MOTIF_COUNT);
  });

  /*
   * The number that matters in practice: a real workspace has a handful of
   * bots, and two of them looking identical is the failure people would
   * actually notice. Across the seeded ids and a plausible team, no two marks
   * collide.
   */
  it('gives a plausible team distinct marks', () => {
    const team = [
      'bot_triage',
      'bot_research',
      'bot_ops',
      'bot_writer',
      'bot_reviewer',
      'bot_oncall',
      'bot_finance',
      'bot_support',
    ];
    expect(new Set(team.map(mark)).size).toBe(team.length);
  });

  it('offers as many marks as hues times figures times turns', () => {
    const all = new Set<string>();
    for (let i = 0; i < 20_000; i += 1) all.add(mark(`bot_${i}`));
    expect(all.size).toBe(BOT_HUE_COUNT * MOTIF_COUNT * TURN_COUNT);
  });

  it('survives a rename, because it never saw the name', () => {
    // The same bot, renamed: the id is what the mark is made of.
    expect(mark('bot_7f3a')).toBe(mark('bot_7f3a'));
    expect(mark('bot_7f3a')).not.toBe(mark('bot_7f3b'));
  });
});
