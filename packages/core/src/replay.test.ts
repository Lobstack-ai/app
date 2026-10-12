import { describe, expect, it } from 'vitest';
import {
  buildChecks,
  caseVerdict,
  correctionTargets,
  judgePrompt,
  parseJudge,
  pickMemoryCases,
  pickSkillCases,
  replayHeadline,
  summarize,
  wordDistance,
  type ReplayCandidate,
  type ReplayCase,
} from './replay.js';

const cand = (runId: string, startedAt: string, o: Partial<ReplayCandidate> = {}): ReplayCandidate => ({
  runId,
  startedAt,
  outcome: 'finished',
  corrected: false,
  prompt: '',
  ...o,
});

describe('picking cases', () => {
  it('prefers runs that went wrong, then runs that read the skill, then the newest', () => {
    const picked = pickSkillCases([
      cand('new', '2026-10-10'),
      cand('old-denied', '2026-10-01', { outcome: 'denied' }),
      cand('read', '2026-10-05', { usedSkill: true }),
      cand('corrected', '2026-10-02', { corrected: true }),
      cand('changes', '2026-10-03', { outcome: 'finished_with_changes' }),
    ]);
    expect(picked.map((c) => c.runId)).toEqual(['changes', 'corrected', 'old-denied']);
  });

  it('caps at three and keeps newest-first among equals', () => {
    const picked = pickSkillCases(['a', 'b', 'c', 'd'].map((id, i) => cand(id, `2026-10-0${i + 1}`)));
    expect(picked.map((c) => c.runId)).toEqual(['d', 'c', 'b']);
  });

  it('matches a memory change to prompts that share its words', () => {
    const picked = pickMemoryCases('Send weekly reports as PDF, not Word', [
      cand('a', '2026-10-01', { prompt: 'Write the weekly report' }),
      cand('b', '2026-10-02', { prompt: 'Book a table for two' }),
      cand('c', '2026-10-03', { prompt: 'Export the weekly reports to PDF' }),
    ]);
    expect(picked.map((c) => c.runId)).toEqual(['c', 'a']);
  });
});

describe('correctionTargets', () => {
  it('takes quoted phrases first', () => {
    expect(correctionTargets('No -- sign off with "Best, Brandon" please')).toEqual(['best, brandon']);
    expect(correctionTargets("Call the file 'q3-summary.pdf' next time")).toEqual(['q3-summary.pdf']);
  });
  it('falls back to what follows use/include/add', () => {
    expect(correctionTargets('Use bullet points instead.')).toEqual(['bullet points']);
    expect(correctionTargets('please include the ticket number, always')).toEqual(['ticket number']);
  });
  it('finds nothing in a correction that names nothing checkable', () => {
    expect(correctionTargets("That's wrong, try again")).toEqual([]);
    expect(correctionTargets("don't do that")).toEqual([]);
  });
});

describe('checks and the verdict', () => {
  it('a check the candidate passes and the baseline fails makes it better', () => {
    const checks = buildChecks({
      baselineOutput: 'Here is the update.\nThanks',
      candidateOutput: 'Here is the update.\nBest, Brandon',
      corrections: ['Sign off with "Best, Brandon"'],
      sentText: null,
    });
    expect(checks).toEqual([{ name: 'Includes “best, brandon”', baseline: false, candidate: true }]);
    expect(caseVerdict(checks, 'baseline')).toBe('better');
  });

  it('closer to what was sent is a check', () => {
    const checks = buildChecks({
      baselineOutput: 'Hello team the build is red',
      candidateOutput: 'Hi all, the build is green now',
      corrections: [],
      sentText: 'Hi all, the build is green now.',
    });
    expect(checks[0]).toEqual({ name: 'Closer to what was sent', baseline: false, candidate: true });
  });

  it('the judge breaks a tie between the checks, and a tie stays a tie', () => {
    expect(caseVerdict([], 'candidate')).toBe('better');
    expect(caseVerdict([], 'baseline')).toBe('worse');
    expect(caseVerdict([{ name: 'x', baseline: true, candidate: true }], 'tie')).toBe('tie');
  });

  it('word distance', () => {
    expect(wordDistance('a b c', 'a b c')).toBe(0);
    expect(wordDistance('a b c', 'a x c')).toBe(1);
    expect(wordDistance('', 'a b')).toBe(2);
  });
});

describe('the judge', () => {
  it('undoes the swap', () => {
    expect(parseJudge('{"winner":"A","reason":"r"}', false).winner).toBe('baseline');
    expect(parseJudge('{"winner":"A","reason":"r"}', true).winner).toBe('candidate');
    expect(parseJudge('{"winner":"B","reason":"r"}', true).winner).toBe('baseline');
    expect(parseJudge('```json\n{"winner":"tie","reason":"same"}\n```', true)).toEqual({ winner: 'tie', reason: 'same' });
  });
  it('anything unclear is a tie, never a win', () => {
    expect(parseJudge(null, false).winner).toBe('tie');
    expect(parseJudge('I like both', false).winner).toBe('tie');
    expect(parseJudge('{"winner":"C"}', false).winner).toBe('tie');
  });
  it('puts the candidate first when swapped', () => {
    const p = judgePrompt({ prompt: 'p', corrections: [], baseline: 'BASE', candidate: 'CAND', swap: true });
    expect(p.indexOf('CAND')).toBeLessThan(p.indexOf('BASE'));
  });
});

describe('summary', () => {
  const c = (verdict: ReplayCase['verdict'], costUsd: number): ReplayCase => ({
    runId: 'r', prompt: '', baselineOutput: '', candidateOutput: '', checks: [], judge: { winner: 'tie', reason: '' }, verdict, costUsd,
  });
  it('counts and adds up cost exactly', () => {
    const cases = [c('better', 0.01), c('better', 0.01), c('worse', 0.01)];
    const s = summarize(cases);
    expect(s).toEqual({ better: 2, worse: 1, ties: 0, costUsd: 0.03 });
    expect(replayHeadline({ ...s, cases })).toBe('Better in 2 of 3 · $0.03');
    expect(replayHeadline({ better: 0, cases: [], costUsd: 0 })).toBe('No past runs to test against');
  });
});
