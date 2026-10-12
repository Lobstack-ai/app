import { afterEach, describe, expect, it } from 'vitest';
import { boundSkill, pastRun, replayWorld, type ReplayWorld } from './__fixtures__/replayKit.js';
import { ReplayService } from './replay.js';

/**
 * Eval: replay quality (docs/evals/learning.md, step 3).
 *
 * Five synthetic skill-correction fixtures. In each, a person gave the same
 * correction twice; the candidate skill body writes the fix in. The replay
 * must call the candidate better in at least 4 of 5. The judge here answers
 * "tie" every time, so this measures the mechanical checks and the pipeline
 * around them -- not a model's taste. On a real engine the judge only breaks
 * ties the checks leave.
 */

const FIXTURES = [
  { skill: 'weekly-update', prompt: 'Draft the weekly update', correction: 'Sign off with "Best, Brandon" please', fix: 'Sign off with "Best, Brandon"' },
  { skill: 'invoice-email', prompt: 'Write the invoice email to Acme', correction: 'Always end with "Net 30 terms apply."', fix: 'Sign off with "Net 30 terms apply."' },
  { skill: 'release-notes', prompt: 'Write the release notes for 0.12', correction: 'You forgot to include "Upgrading" again', fix: 'Sign off with "Upgrading: restart the app."' },
  { skill: 'standup', prompt: 'Post my standup', correction: 'Add "Blockers: none" at the end', fix: 'Sign off with "Blockers: none"' },
  { skill: 'support-reply', prompt: 'Reply to the refund ticket', correction: "Say 'Ticket closed' when it is done", fix: 'Sign off with "Ticket closed"' },
] as const;

let w: ReplayWorld | undefined;
afterEach(async () => {
  await w?.close();
  w = undefined;
});

describe('eval: replay quality — the candidate wins in at least 4 of 5', () => {
  it('five skill-correction fixtures', async () => {
    const outcomes: string[] = [];
    for (const f of FIXTURES) {
      w = await replayWorld();
      const body = `How to do ${f.skill}: be brief.`;
      const skillId = boundSkill(w, f.skill, body);
      pastRun(w, { prompt: f.prompt, reply: 'First try.', correction: f.correction });
      pastRun(w, { prompt: `${f.prompt}, same as last week`, reply: 'Second try.', correction: f.correction });
      const report = await new ReplayService({ store: w.store, orchestrator: w.orchestrator, runtime: w.engine.runtime, random: () => 0.2 })
        .run({ botId: w.botId, change: { kind: 'skill', skillId, body: `${body}\n${f.fix}` } });
      outcomes.push(report.better > report.worse ? 'candidate' : 'not');
      await w.close();
      w = undefined;
    }
    const wins = outcomes.filter((o) => o === 'candidate').length;
    console.log(`[eval] replay quality: candidate better in ${wins} of ${FIXTURES.length}`);
    expect(wins).toBeGreaterThanOrEqual(4);
  });
});
