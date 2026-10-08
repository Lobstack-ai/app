import { afterEach, describe, expect, it, vi } from 'vitest';

/*
 * Which shell command a page opens with. `open_url` is the person's own
 * browser, `open_in_app` is Lobstack's (0.11.8).
 */
const calls = vi.hoisted(() => [] as { cmd: string; url: string }[]);
vi.mock('./platform.js', () => ({
  waitForBridge: async () => ({
    invoke: async (cmd: string, args: { url: string }) => {
      calls.push({ cmd, url: args.url });
    },
  }),
}));

import { openPage } from './openUrl.js';
import { LOBSTACK_TOP_UP_URL } from '@harness/core';

afterEach(() => {
  calls.length = 0;
});

describe('openPage', () => {
  it('opens a page in Lobstack’s browser, and in the person’s own when the click asks', async () => {
    await openPage('https://docs.example.com/a', 'lobstack');
    await openPage('https://docs.example.com/b', 'yours');
    expect(calls).toEqual([
      { cmd: 'open_in_app', url: 'https://docs.example.com/a' },
      { cmd: 'open_url', url: 'https://docs.example.com/b' },
    ]);
  });

  it('sends lobstack.ai Billing and Top up to the person’s own browser, whatever the click', async () => {
    await openPage(LOBSTACK_TOP_UP_URL, 'lobstack');
    await openPage('https://lobstack.ai/dashboard/settings?tab=billing', 'lobstack');
    expect(calls.map((c) => c.cmd)).toEqual(['open_url', 'open_url']);
    expect(calls[0]!.url).toBe('https://www.lobstack.ai/dashboard/settings?tab=billing&topup=open');
  });
});
