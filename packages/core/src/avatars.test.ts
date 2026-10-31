import { describe, expect, it } from 'vitest';
import { LEGACY_AVATARS, MAX_AVATAR_CHARS, STOCK_AVATARS, autoAvatar, avatarProblem, readAvatar } from './avatars.js';

const b64 = (bytes: number[]): string => btoa(String.fromCharCode(...bytes));
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1];
const WEBP = [...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBPVP8 '].map((c) => c.charCodeAt(0)));
const SVG = [...'<svg xmlns="http://www.w3.org/2000/svg">'].map((c) => c.charCodeAt(0));

describe('avatars', () => {
  it('has 16 characters with unique ids and a hue from the palette', () => {
    expect(STOCK_AVATARS).toHaveLength(16);
    expect(new Set(STOCK_AVATARS.map((a) => a.id)).size).toBe(16);
    for (const a of STOCK_AVATARS) expect(a.hue).toBeGreaterThanOrEqual(1), expect(a.hue).toBeLessThanOrEqual(11);
  });

  it('accepts null, a stock id, and real PNG, JPEG and WebP bytes', () => {
    expect(avatarProblem(null)).toBeNull();
    expect(avatarProblem('stock:lob')).toBeNull();
    // A value saved with the first set is still valid.
    expect(avatarProblem('stock:fox')).toBeNull();
    expect(avatarProblem(`data:image/png;base64,${b64(PNG)}`)).toBeNull();
    expect(avatarProblem(`data:image/jpeg;base64,${b64(JPEG)}`)).toBeNull();
    expect(avatarProblem(`data:image/webp;base64,${b64(WEBP)}`)).toBeNull();
  });

  /* An <img src> is rendered by the same engine as the app. SVG is a document. */
  it('refuses SVG, including SVG wearing a PNG label', () => {
    expect(avatarProblem(`data:image/svg+xml;base64,${b64(SVG)}`)).toBeTruthy();
    expect(avatarProblem(`data:image/png;base64,${b64(SVG)}`)).toBeTruthy();
  });

  it('refuses unknown stock ids, other schemes, and anything too large', () => {
    expect(avatarProblem('stock:mickey')).toBeTruthy();
    expect(avatarProblem('https://example.com/a.png')).toBeTruthy();
    expect(avatarProblem('javascript:alert(1)')).toBeTruthy();
    expect(avatarProblem(`data:image/png;base64,${b64(PNG)}${'A'.repeat(MAX_AVATAR_CHARS)}`)).toBeTruthy();
  });

  it('reads a stored value into what to draw', () => {
    expect(readAvatar(null)).toEqual({ kind: 'none' });
    expect(readAvatar('stock:orbit')).toEqual({ kind: 'stock', id: 'orbit' });
    expect(readAvatar('AB')).toEqual({ kind: 'invalid' });
    expect(readAvatar(`data:image/png;base64,${b64(PNG)}`).kind).toBe('image');
  });

  it('maps every key of the first set to a character of this one', () => {
    const old = ['robot', 'bolt', 'cat', 'fox', 'owl', 'bear', 'rabbit', 'penguin', 'octopus', 'frog', 'bird', 'whale',
      'dog', 'panda', 'lion', 'alien', 'ghost', 'astronaut', 'mushroom', 'cactus', 'rocket', 'planet', 'bulb', 'spark'];
    const ids = new Set<string>(STOCK_AVATARS.map((a) => a.id));
    for (const key of old) {
      const read = readAvatar(`stock:${key}`);
      expect(read.kind, key).toBe('stock');
      expect(ids.has(read.kind === 'stock' ? read.id : ''), key).toBe(true);
    }
    expect(Object.keys(LEGACY_AVATARS).sort()).toEqual([...old].sort());
    expect(readAvatar('stock:robot')).toEqual({ kind: 'stock', id: 'visor' });
    expect(readAvatar('stock:alien')).toEqual({ kind: 'stock', id: 'antenna' });
  });
});

describe('autoAvatar', () => {
  it('gives an id the same character every time', () => {
    for (let i = 0; i < 50; i += 1) expect(autoAvatar(`bot_${i}`)).toBe(autoAvatar(`bot_${i}`));
  });

  /*
   * Pinned, not just "stable": these are faces people already know their bots
   * by. If this fails, the hash or STOCK_AVATARS' order changed, and every bot
   * that never chose a picture just changed face.
   */
  it('is pinned for known ids', () => {
    expect({
      bot_triage: autoAvatar('bot_triage'),
      bot_repo: autoAvatar('bot_repo'),
      bot_ledger: autoAvatar('bot_ledger'),
      bot_1: autoAvatar('bot_1'),
    }).toMatchInlineSnapshot(`
      {
        "bot_1": "lob",
        "bot_ledger": "bun",
        "bot_repo": "hop",
        "bot_triage": "gear",
      }
    `);
  });

  it('spreads sequential ids across the set', () => {
    const seen = new Set<string>();
    for (let i = 1; i <= 80; i += 1) seen.add(autoAvatar(`bot_${i}`));
    expect(seen.size).toBeGreaterThanOrEqual(14);
  });
});
