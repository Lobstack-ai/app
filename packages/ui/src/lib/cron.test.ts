import { describe, expect, it } from 'vitest';
import { cronToEnglish } from './cron.js';

describe('cronToEnglish', () => {
  it('handles a null schedule', () => {
    expect(cronToEnglish(null)).toBe('Manual trigger only');
    expect(cronToEnglish('')).toBe('Manual trigger only');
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
