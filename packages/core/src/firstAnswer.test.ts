import { describe, expect, it } from 'vitest';
import {
  FIRST_ANSWER_MAX_SECONDS,
  countsAsFirstAnswer,
  firstAnswerLine,
  firstAnswerReport,
  formatSpan,
  reportPlatform,
  secondsBetween,
} from './firstAnswer.js';

describe('what counts as a first answer', () => {
  const answer = { status: 'done' as const, initiator: 'person' as const, bodyMd: 'Here is your plan.' };

  it('a finished reply to a person, with words in it', () => {
    expect(countsAsFirstAnswer(answer)).toBe(true);
  });

  it('not a stopped, failed or blocked run', () => {
    for (const status of ['cancelled', 'failed', 'blocked', 'running', 'awaiting_approval'] as const) {
      expect(countsAsFirstAnswer({ ...answer, status }), status).toBe(false);
    }
  });

  it('not a run nobody asked for, a rehearsal, an empty reply or a question back', () => {
    for (const initiator of ['routine', 'handoff', 'dispatch', 'event'] as const) {
      expect(countsAsFirstAnswer({ ...answer, initiator }), initiator).toBe(false);
    }
    expect(countsAsFirstAnswer({ ...answer, dryRun: true })).toBe(false);
    expect(countsAsFirstAnswer({ ...answer, bodyMd: '  \n' })).toBe(false);
    expect(countsAsFirstAnswer({ ...answer, askedHuman: true })).toBe(false);
  });
});

describe('the sentence', () => {
  it('reads the way the founder wrote it', () => {
    expect(firstAnswerLine(192, 'Lobstack')).toBe('Your first answer came 3 min 12 s after you installed Lobstack.');
  });

  it('says what will happen before there is one', () => {
    expect(firstAnswerLine(null, 'Lobstack')).toMatch(/will show here/);
  });

  it('spans from seconds to days', () => {
    expect(formatSpan(45)).toBe('45 s');
    expect(formatSpan(180)).toBe('3 min');
    expect(formatSpan(3600 + 5 * 60 + 9)).toBe('1 h 5 min');
    expect(formatSpan(86_400)).toBe('1 day');
    expect(formatSpan(3 * 86_400 + 100)).toBe('3 days');
  });

  it('whole seconds, and nothing for a missing or backwards pair', () => {
    expect(secondsBetween('2026-11-02T10:00:00.000Z', '2026-11-02T10:03:12.400Z')).toBe(192);
    expect(secondsBetween(null, '2026-11-02T10:00:00.000Z')).toBeNull();
    expect(secondsBetween('2026-11-02T10:00:00.000Z', '2026-11-02T09:00:00.000Z')).toBeNull();
  });
});

describe('the one report', () => {
  it('holds the step, the number, the OS family and the version, and nothing else', () => {
    expect(firstAnswerReport({ seconds: 192.4, platform: 'win32', version: '0.11.25' })).toEqual({
      step: 'first_answer',
      seconds: 192,
      platform: 'windows',
      version: '0.11.25',
    });
  });

  it('caps a very late answer and refuses a version that is not one', () => {
    const r = firstAnswerReport({ seconds: 10 ** 9, platform: 'freebsd', version: 'not a version!' });
    expect(r.seconds).toBe(FIRST_ANSWER_MAX_SECONDS);
    expect(r.platform).toBe('other');
    expect(r.version).toBe('unknown');
    expect(reportPlatform('darwin')).toBe('macos');
    expect(reportPlatform('linux')).toBe('linux');
  });
});
