import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FirstAnswerView } from '@harness/core';
import { FixtureTransport } from '../../client/fixtures.js';
import { FirstAnswerRows, shareHint } from './Updates.js';

/* Settings › Updates › Your first answer (core firstAnswer.ts). */

const answered: FirstAnswerView = {
  installedAt: '2026-11-02T10:00:00.000Z',
  firstAnswerAt: '2026-11-02T10:03:12.000Z',
  seconds: 192,
  backfilled: false,
  firstAnswerMessageId: 'msg_first',
  share: { available: true, on: false, asked: false, sentAt: null },
};

const html = (view: FirstAnswerView): string => renderToStaticMarkup(<FirstAnswerRows view={view} onShare={() => undefined} />);

describe('Your first answer', () => {
  it('says it plainly', () => {
    expect(html(answered)).toContain('Your first answer came 3 min 12 s after you installed Lobstack.');
  });

  it('before there is one, says where it will show', () => {
    expect(html({ ...answered, firstAnswerAt: null, seconds: null })).toContain(
      'Your first answer will show here when an agent finishes one for you.',
    );
  });

  it('has the switch, off, saying what would go and that nothing about you does', () => {
    const out = html(answered);
    expect(out).toContain('Share it anonymously');
    expect(out).toMatch(/role="switch" aria-checked="false"/);
    expect(shareHint(answered)).toMatch(/only this number, your system and the app version/);
    expect(shareHint(answered)).toMatch(/Nothing about you or your work/);
  });

  it('says when it went, and that a figure from history stays here', () => {
    expect(shareHint({ ...answered, share: { available: true, on: true, asked: true, sentAt: '2026-11-02T10:03:13.000Z' } })).toMatch(/^Sent once, on /);
    expect(shareHint({ ...answered, backfilled: true })).toMatch(/stays on this computer/);
    expect(html({ ...answered, backfilled: true })).toContain('Worked out from what this computer already had.');
  });

  it('a build with nowhere to send it has no switch', () => {
    expect(html({ ...answered, share: { available: false, on: false, asked: false, sentAt: null } })).not.toContain('role="switch"');
  });

  it('the fixtures answer both methods, and the switch remembers', async () => {
    const t = new FixtureTransport();
    const got = await t.request('firstAnswer.get', {});
    expect(got.seconds).toBe(192);
    expect(got.share.on).toBe(false);
    const on = await t.request('firstAnswer.share', { on: true });
    expect(on.share.on).toBe(true);
    expect(on.share.sentAt).not.toBeNull();
    t.close();
  });
});
