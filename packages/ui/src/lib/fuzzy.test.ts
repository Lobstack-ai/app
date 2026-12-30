import { describe, expect, it } from 'vitest';
import { fuzzyScore, rankByQuery } from './fuzzy.js';

describe('palette matching (UX 23)', () => {
  it('keeps a row only when every word typed matches it somewhere', () => {
    expect(fuzzyScore('open settings', 'Open settings')).toBeGreaterThan(0);
    expect(fuzzyScore('open banana', 'Open settings')).toBe(0);
  });

  it('finds a row by the other words it is known by', () => {
    expect(fuzzyScore('approve', 'Approvals', 'Everything waiting on you', ['approve', 'decisions'])).toBeGreaterThan(0);
    expect(fuzzyScore('dark', 'Theme: Dark', 'How the app looks', ['theme', 'dark'])).toBeGreaterThan(0);
    expect(fuzzyScore('appearance', 'Theme: Light', '', ['theme', 'appearance'])).toBeGreaterThan(0);
  });

  it('forgives a missing letter, from the start of a word', () => {
    expect(fuzzyScore('aprove', 'Approve: Re-run the export')).toBeGreaterThan(0);
    expect(fuzzyScore('setings', 'Open settings')).toBeGreaterThan(0);
    // Letters scattered through the middle of words are not a match.
    expect(fuzzyScore('pen', 'Approvals')).toBe(0);
  });

  it('ranks the name before the hint, a start before a middle, and the exact name first', () => {
    const start = fuzzyScore('theme', 'Theme: Dark');
    const keyword = fuzzyScore('theme', 'Open settings', '', ['theme']);
    const hint = fuzzyScore('theme', 'Settings › General', 'Theme, language and updates');
    expect(start).toBeGreaterThan(keyword);
    expect(keyword).toBeGreaterThan(hint);
    expect(fuzzyScore('home', 'Home')).toBeGreaterThan(fuzzyScore('home', 'Home folder'));
  });

  it('ignores case and accents', () => {
    expect(fuzzyScore('CAFE', 'Café orders')).toBeGreaterThan(0);
  });

  it('ranks best first and keeps ties in their order', () => {
    const rows = ['Show advanced', 'Approvals', 'Approve: send the invoice', 'Archive'];
    const ranked = rankByQuery(rows, 'appr', (label) => ({ label })).map((r) => r.item);
    expect(ranked).toEqual(['Approvals', 'Approve: send the invoice']);
    expect(rankByQuery(rows, '', (label) => ({ label })).map((r) => r.item)).toEqual(rows);
  });
});
