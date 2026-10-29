import { describe, expect, it } from 'vitest';
import {
  cronFromDraft,
  cronToEnglish,
  describeWhen,
  draftFromCron,
  EMPTY_SCHEDULE,
  isValidCron,
  nextRun,
} from './cron.js';

describe('cronToEnglish', () => {
  it('handles a null schedule', () => {
    expect(cronToEnglish(null)).toBe('Only when you run it');
    expect(cronToEnglish('')).toBe('Only when you run it');
  });

  it('reads the shapes people actually schedule', () => {
    expect(cronToEnglish('*/5 * * * *')).toBe('Every 5 minutes');
    expect(cronToEnglish('*/1 * * * *')).toBe('Every minute');
    expect(cronToEnglish('0 * * * *')).toBe('Every hour, on the hour');
    expect(cronToEnglish('15 * * * *')).toBe('Every hour at 15 past');
    expect(cronToEnglish('0 */4 * * *')).toBe('Every 4 hours');
    expect(cronToEnglish('0 9 * * *')).toBe('Every day at 09:00');
    expect(cronToEnglish('30 6 * * 1-5')).toBe('Weekdays at 06:30');
    expect(cronToEnglish('0 9 * * 2')).toBe('Every Tuesday at 09:00');
    expect(cronToEnglish('0 8 * * 1,4')).toBe('Every Monday and Thursday at 08:00');
    expect(cronToEnglish('0 7 1 * *')).toBe('On the 1st of each month at 07:00');
    expect(cronToEnglish('0 7 22 * *')).toBe('On the 22nd of each month at 07:00');
    expect(cronToEnglish('*/15 9-17 * * 1-5')).toBe('Every 15 minutes, 09:00-17:00, on weekdays');
  });

  it('hands back anything it cannot read, rather than guessing', () => {
    expect(cronToEnglish('0 0 1 1 *')).toBe('0 0 1 1 *');
    expect(cronToEnglish('@daily')).toBe('@daily');
    expect(cronToEnglish('1 2 3')).toBe('1 2 3');
    expect(cronToEnglish('0 99 * * *')).toBe('0 99 * * *');
  });
});

describe('nextRun', () => {
  const from = new Date(2026, 8, 4, 10, 30); // Friday 4 September 2026, 10:30 local

  it('finds the next daily fire', () => {
    expect(nextRun('0 9 * * *', from)?.toISOString()).toBe(
      new Date(2026, 8, 5, 9, 0).toISOString(),
    );
    expect(nextRun('0 11 * * *', from)?.toISOString()).toBe(
      new Date(2026, 8, 4, 11, 0).toISOString(),
    );
  });

  it('skips to Monday for a weekday schedule set after Friday’s slot', () => {
    expect(nextRun('30 6 * * 1-5', from)?.toISOString()).toBe(
      new Date(2026, 8, 7, 6, 30).toISOString(),
    );
  });

  it('handles steps and hourly', () => {
    expect(nextRun('*/15 * * * *', from)?.toISOString()).toBe(
      new Date(2026, 8, 4, 10, 45).toISOString(),
    );
    expect(nextRun('0 * * * *', from)?.toISOString()).toBe(
      new Date(2026, 8, 4, 11, 0).toISOString(),
    );
  });

  it('says nothing when it cannot read the expression', () => {
    expect(nextRun('@daily', from)).toBeNull();
    expect(nextRun('nonsense', from)).toBeNull();
    expect(nextRun(null, from)).toBeNull();
    expect(isValidCron('@daily')).toBe(false);
    expect(isValidCron('30 6 * * 1-5')).toBe(true);
  });
});

describe('describeWhen', () => {
  const now = new Date(2026, 8, 4, 10, 30);
  it('says today, tomorrow, or the day', () => {
    expect(describeWhen(new Date(2026, 8, 4, 18, 0), now)).toMatch(/^today at /);
    expect(describeWhen(new Date(2026, 8, 5, 6, 30), now)).toMatch(/^tomorrow at /);
    expect(describeWhen(new Date(2026, 8, 20, 6, 30), now)).toMatch(/ at /);
    expect(describeWhen(null, now)).toBe('');
  });
});

describe('schedule drafts', () => {
  it('writes cron from a preset', () => {
    expect(cronFromDraft({ ...EMPTY_SCHEDULE })).toBeNull();
    expect(cronFromDraft({ ...EMPTY_SCHEDULE, preset: 'hourly' })).toBe('0 * * * *');
    expect(cronFromDraft({ ...EMPTY_SCHEDULE, preset: 'daily', time: '07:05' })).toBe('5 7 * * *');
    expect(cronFromDraft({ ...EMPTY_SCHEDULE, preset: 'weekdays', time: '06:30' })).toBe(
      '30 6 * * 1-5',
    );
    expect(
      cronFromDraft({ ...EMPTY_SCHEDULE, preset: 'weekly', time: '09:00', weekday: 3 }),
    ).toBe('0 9 * * 3');
    expect(cronFromDraft({ ...EMPTY_SCHEDULE, preset: 'custom', custom: '*/5 * * * *' })).toBe(
      '*/5 * * * *',
    );
  });

  it('round-trips an expression back to the control that made it', () => {
    expect(draftFromCron('30 6 * * 1-5')).toMatchObject({ preset: 'weekdays', time: '06:30' });
    expect(draftFromCron('0 9 * * 3')).toMatchObject({ preset: 'weekly', weekday: 3 });
    expect(draftFromCron('0 * * * *')).toMatchObject({ preset: 'hourly' });
    expect(draftFromCron('5 7 * * *')).toMatchObject({ preset: 'daily', time: '07:05' });
    expect(draftFromCron(null)).toMatchObject({ preset: 'manual' });
    expect(draftFromCron('*/15 9-17 * * 1-5')).toMatchObject({
      preset: 'custom',
      custom: '*/15 9-17 * * 1-5',
    });
  });
});
