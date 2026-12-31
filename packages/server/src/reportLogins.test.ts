import { describe, expect, it } from 'vitest';
// @ts-expect-error a script, with no types of its own
import { decide } from '../../../scripts/report-logins.mjs';

/** The nightly log-in checks (.github/workflows/nightly-logins.yml): one issue, opened, kept up to date, and closed. */
const app = (kind: string, ok = true, offered = true) => ({ kind, name: kind.toUpperCase(), offered, ok, said: ok ? 'fine' : 'It turns new apps away: 403' });
const night = (...results: ReturnType<typeof app>[]) => ({ broken: results.filter((r) => r.offered && !r.ok), mended: results.filter((r) => !r.offered && r.ok), results });

describe('what the nightly log-in check says', () => {
  it('nothing, while everything works', () => {
    expect(decide([night(app('a')), night(app('plan:grok'))], null)).toEqual({});
  });
  it('opens one issue, stays quiet while it is the same, and says when it changes', () => {
    const first = decide([night(app('a', false), app('b'))], null) as { create: string };
    expect(first.create).toContain('1 of 2 log-ins didn’t work');
    expect(first.create).toContain('**A**: It turns new apps away: 403');
    const open = { number: 7, body: first.create };
    expect(decide([night(app('a', false), app('b'))], open)).toEqual({});
    expect(decide([night(app('a', false), app('b', false))], open)).toMatchObject({ edit: expect.stringContaining('**B**'), say: expect.any(String) });
    expect(decide([night(app('a'), app('b'))], open)).toEqual({ close: 'All 2 log-ins work again.' });
  });
  it('says when one marked coming soon is mended, and never takes a check that stopped for good news', () => {
    expect((decide([night(app('a'), app('read-ai', true, false))], null) as { create: string }).create).toContain('Working again');
    expect((decide([night(app('a')), null], null) as { create: string }).create).toContain('didn’t finish');
    expect(decide([night(app('a')), null], { number: 7, body: '<!-- broken: a -->' })).not.toHaveProperty('close');
  });
});
