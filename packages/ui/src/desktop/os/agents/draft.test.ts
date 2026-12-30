import { describe, expect, it } from 'vitest';
import { BOT_TEMPLATES } from '@harness/core';
import { accessFrom, briefFrom, draftFrom, EXAMPLES, jobOf } from './draft.js';

const off = (d: ReturnType<typeof draftFrom>, k: string) => d.items.map((i) => (i.k === k ? { ...i, on: false } : i));

describe('a new agent from words', () => {
  it('reads each example as the job it is', () => {
    expect(EXAMPLES.map((x) => draftFrom(x).name)).toEqual(['Biller', 'Courier', 'Trader', 'Scout', 'Planner', 'Reviewer']);
  });
  it('gives only what the job needs, and money always asks', () => {
    const d = draftFrom(EXAMPLES[0]);
    expect(accessFrom(d.items)).toEqual({ mail: 'save', calendar: 'none', files: 'save', web: 'none', money: 'ask', send: 'ask', code: 'none' });
    expect(d.items.filter((i) => i.g === 'ask').every((i) => i.lock)).toBe(true);
  });
  it('may save a file when it may read them, and says that it asks', () => {
    for (const d of [draftFrom('Tidy up my reports folder'), ...BOT_TEMPLATES.map((t) => draftFrom(t.blurb, [], t))]) {
      expect(accessFrom(d.items).files).toBe('save');
      expect(d.items.find((i) => i.k === 'savefile')).toMatchObject({ g: 'ask', lock: true });
    }
    expect(accessFrom(off(draftFrom('Tidy up my reports folder'), 'files')).files).toBe('none');
  });
  it('takes away what is turned off', () => {
    const d = draftFrom(EXAMPLES[1]);
    expect(accessFrom(off(d, 'draft')).mail).toBe('read');
    expect(accessFrom(off(d, 'mail'))).toMatchObject({ mail: 'none', send: 'none' });
  });
  it('never gives money to an agent that would trade', () => {
    const d = draftFrom(EXAMPLES[2]);
    expect(d.trade).toBe(true);
    expect(accessFrom(d.items).money).toBe('none');
    expect(d.items.some((i) => i.g === 'never' && /trade/i.test(i.t))).toBe(true);
  });
  it('does not read an app’s name as a place on this computer', () => {
    expect(accessFrom(draftFrom('Tidy up Mailchimp', ['Mailchimp']).items).mail).toBe('none');
  });
  it('gives every written-up job somewhere to work', () => {
    for (const t of BOT_TEMPLATES) expect(Object.values(accessFrom(draftFrom(t.blurb, [], t).items)).some((v) => v !== 'none'), t.id).toBe(true);
  });
  it('says the job without its preamble', () => {
    expect(jobOf('Make an agent that Pays my bills.')).toBe('pays my bills');
    expect(briefFrom('Pay my bills', draftFrom('Pay my bills').items)).toContain('Always ask first before: paying someone, saving or changing a file.');
  });
});
