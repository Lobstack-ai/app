import { describe, expect, it } from 'vitest';
import { detectTaste, looksLikeCorrection, parseTasteAnswer, tasteKey, type FeedbackEvent } from './taste.js';

let n = 0;
const ev = (over: Partial<FeedbackEvent>): FeedbackEvent => ({
  id: `fb_${(n += 1)}`,
  kind: 'edit',
  botId: 'bot_ada',
  messageId: null,
  artifactId: 'art',
  jobId: null,
  text: '',
  createdAt: new Date().toISOString(),
  readAt: null,
  ...over,
});
const edit = (before: string, after: string, botId = 'bot_ada') => ev({ before, after, botId });

/* Thirty edits a person made in the canvas over a few weeks. */
function thirtyEdits(): FeedbackEvent[] {
  const out: FeedbackEvent[] = [];
  for (let i = 0; i < 8; i += 1) out.push(edit(`# Launch notes ${i}\n\nWe shipped it! Customers love it! Try it today!`, `# Launch notes ${i}\n\nWe shipped it. Customers love it. Try it today.`));
  const long = 'This quarter the team delivered a substantial number of improvements across the reporting surface, and in addition to that we also spent a meaningful amount of time on reliability work that will pay off later in the year.';
  for (let i = 0; i < 7; i += 1) out.push(edit(`${long} ${long}`, 'The team improved reporting and reliability this quarter.'));
  for (let i = 0; i < 5; i += 1) out.push(edit(`## What We Learned From The Pilot ${i}\n\nSome text here that stays.`, `## What we learned from the pilot ${i}\n\nSome text here that stays.`));
  for (let i = 0; i < 4; i += 1) out.push(edit('We will utilise the new API in order to commence the migration.', 'We will use the new API to start the migration.'));
  for (let i = 0; i < 6; i += 1) out.push(edit(`Version ${i} of the plan.`, `Version ${i} of the plan, revised.`));
  return out;
}

describe('taste detectors', () => {
  it('thirty edits yield the preferences they show, each citing its edits', () => {
    const events = thirtyEdits();
    expect(events).toHaveLength(30);
    const found = detectTaste(events);
    const ids = found.map((p) => p.source);
    expect(ids).toEqual(expect.arrayContaining(['no-exclamations', 'shorter', 'sentence-case-headings', 'plain-words']));
    expect(found.length).toBeGreaterThanOrEqual(3);
    const excl = found.find((p) => p.source === 'no-exclamations')!;
    expect(excl).toMatchObject({ scope: 'bot', botId: 'bot_ada', text: 'No exclamation marks.' });
    expect(excl.evidence).toHaveLength(8);
    // Neutral edits are never evidence.
    const neutral = new Set(events.slice(24).map((e) => e.id));
    for (const p of found) for (const id of p.evidence) expect(neutral.has(id)).toBe(false);
  });

  it('needs enough evidence, does not propose twice, and is the person’s when it shows across bots', () => {
    expect(detectTaste([edit('Hi!', 'Hi.'), edit('Yes!', 'Yes.')])).toEqual([]);
    const across = [edit('a!', 'a.', 'bot_a'), edit('b!', 'b.', 'bot_b'), edit('c!', 'c.', 'bot_a')];
    expect(detectTaste(across)[0]).toMatchObject({ scope: 'user', botId: null });
    expect(detectTaste(across, new Set([tasteKey('user', null, 'No exclamation marks.')]))).toEqual([]);
  });

  it('reads what the person said, not only what they edited', () => {
    const said = ['Too long, make it shorter', 'shorter please, too long', 'Cut it down, too long'].map((text) => ev({ kind: 'correction', text }));
    expect(detectTaste(said).map((p) => p.source)).toContain('shorter');
    expect(looksLikeCorrection('No, I said the Tuesday numbers')).toBe(true);
    expect(looksLikeCorrection('Actually, leave the lockfile alone')).toBe(true);
    expect(looksLikeCorrection('Thanks, that is great')).toBe(false);
  });

  it('keeps only model proposals whose evidence it was shown', () => {
    const events = [ev({ kind: 'correction', text: 'lead with the number' }), ev({ kind: 'correction', text: 'number first' })];
    const [a, b] = events;
    const got = parseTasteAnswer(`[{"text":"Lead with the number.","evidence":["${a!.id}","${b!.id}","fb_made_up"]},{"text":"Be bold.","evidence":["fb_made_up"]}]`, events);
    expect(got).toEqual([{ text: 'Lead with the number.', evidence: [a!.id, b!.id] }]);
    expect(parseTasteAnswer('nothing', events)).toEqual([]);
  });
});
