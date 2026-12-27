import { describe, expect, it } from 'vitest';
import type { FirstAnswerView, NexShareView } from '@harness/core';
import { nexShareFixture } from '../client/fixtures/nexShare.js';
import { sharedWords, shareHint, shortDuration, vaultKeyCopy, waitingLine } from './settingsWords.js';

const OFF: NexShareView = { on: false, signedIn: true, waiting: 0, shared: [], lastSentAt: null, nextSendAt: null };

describe('what is shared to make Lobstack better', () => {
  it('says a run’s time short', () => {
    expect(shortDuration(400)).toBe('0s');
    expect(shortDuration(18_000)).toBe('18s');
    expect(shortDuration(182_000)).toBe('3m');
    expect(shortDuration(3_900_000)).toBe('1h 5m');
    expect(shortDuration(7_200_000)).toBe('2h');
  });

  it('says what is waiting and when it goes', () => {
    const now = Date.parse('2026-12-15T10:00:00Z');
    expect(waitingLine(OFF)).toBeNull();
    expect(waitingLine({ on: true, signedIn: false, waiting: 2, nextSendAt: null })).toMatch(/^Log in to Lobstack/);
    expect(waitingLine({ on: true, signedIn: true, waiting: 0, nextSendAt: null })).toMatch(/^Nothing counted yet/);
    expect(waitingLine({ on: true, signedIn: true, waiting: 5, nextSendAt: '2026-12-19T10:00:00Z' }, now)).toBe('5 runs counted, sent as weekly totals in about 4 days.');
    expect(waitingLine({ on: true, signedIn: true, waiting: 1, nextSendAt: '2026-12-15T09:00:00Z' }, now)).toBe('1 run counted, sent as weekly totals next.');
  });

  it('shows every field a weekly total carried', () => {
    const prev = globalThis.location;
    Object.defineProperty(globalThis, 'location', { value: { search: '?nexShare=on' }, configurable: true });
    const all = nexShareFixture().shared.map(({ row }) => sharedWords(row));
    Object.defineProperty(globalThis, 'location', { value: prev, configurable: true });
    expect(all.map((w) => w.name)).toContain('Spreadsheet');
    const text = all.map((w) => w.note).join('\n');
    expect(text).toMatch(/^Week of [A-Z][a-z]{2} \d+ · /);
    expect(text).toContain('Another model');
    expect(text).toContain('Undone');
    expect(text).toContain('$0.05–0.1');
    expect(text).toContain('5k–20k tokens');
    expect(text).toContain('50s–3m');
  });
});

describe('the time to the first answer', () => {
  const answered: FirstAnswerView = { installedAt: '2026-11-02T10:00:00.000Z', firstAnswerAt: '2026-11-02T10:03:12.000Z', seconds: 192, backfilled: false, firstAnswerMessageId: 'msg_first', share: { available: true, on: false, asked: false, sentAt: null } };
  it('says what would go, when it went, and what stays here', () => {
    expect(shareHint(answered)).toMatch(/only this number, your system and the app version.*Nothing about you or your work/);
    expect(shareHint({ ...answered, share: { available: true, on: true, asked: true, sentAt: '2026-11-02T10:03:13.000Z' } })).toMatch(/^Sent once, on /);
    expect(shareHint({ ...answered, backfilled: true })).toMatch(/stays on this computer/);
  });
});

describe('where the vault key is', () => {
  it('names the keychain only when it is the keychain', () => {
    expect(vaultKeyCopy('keychain')).toMatch(/system keychain/);
    expect(vaultKeyCopy('file')).not.toMatch(/keychain/);
    expect(vaultKeyCopy('file')).toMatch(/protected file/);
    expect(vaultKeyCopy('environment')).not.toMatch(/keychain/);
  });
});
