import { describe, expect, it } from 'vitest';
import { LEGACY_AVATARS, MAX_AVATAR_CHARS, STOCK_AVATARS, autoAvatar, avatarProblem, readAvatar } from './avatars.js';

const b64 = (bytes: number[]): string => btoa(String.fromCharCode(...bytes));
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1];
const WEBP = [...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBPVP8 '].map((c) => c.charCodeAt(0)));
const SVG = [...'<svg xmlns="http://www.w3.org/2000/svg">'].map((c) => c.charCodeAt(0));

const FIRST = ['robot', 'bolt', 'cat', 'fox', 'owl', 'bear', 'rabbit', 'penguin', 'octopus', 'frog', 'bird', 'whale',
  'dog', 'panda', 'lion', 'alien', 'ghost', 'astronaut', 'mushroom', 'cactus', 'rocket', 'planet', 'bulb', 'spark'];
const CREATURES = ['lob', 'antenna', 'visor', 'bun', 'tufts', 'crest', 'sprout', 'drop', 'gear', 'wisp', 'orbit',
  'horns', 'beanie', 'jelly', 'spark', 'hop'];
const SHAPES = ['round', 'squircle', 'tall', 'wide', 'egg', 'dome', 'hex', 'cloud', 'shield', 'peak', 'screen', 'octo'];

describe('avatars', () => {
  it('is one character in eleven colours, with unique ids', () => {
    expect(STOCK_AVATARS).toHaveLength(11);
    expect(new Set(STOCK_AVATARS.map((a) => a.id)).size).toBe(11);
  });

  it('accepts null, a colour, and real PNG, JPEG and WebP bytes', () => {
    expect(avatarProblem(null)).toBeNull();
    expect(avatarProblem('stock:teal')).toBeNull();
    // Values saved by earlier sets are still valid.
    expect(avatarProblem('stock:fox')).toBeNull();
    expect(avatarProblem('stock:round-7')).toBeNull();
    expect(avatarProblem(`data:image/png;base64,${b64(PNG)}`)).toBeNull();
    expect(avatarProblem(`data:image/jpeg;base64,${b64(JPEG)}`)).toBeNull();
    expect(avatarProblem(`data:image/webp;base64,${b64(WEBP)}`)).toBeNull();
  });

  /* An <img src> is rendered by the same engine as the app. SVG is a document. */
  it('refuses SVG, including SVG wearing a PNG label', () => {
    expect(avatarProblem(`data:image/svg+xml;base64,${b64(SVG)}`)).toBeTruthy();
    expect(avatarProblem(`data:image/png;base64,${b64(SVG)}`)).toBeTruthy();
  });

  it('refuses unknown keys, other schemes, and anything too large', () => {
    expect(avatarProblem('stock:mickey')).toBeTruthy();
    expect(avatarProblem('stock:round-0')).toBeTruthy();
    expect(avatarProblem('stock:round-12')).toBeTruthy();
    expect(avatarProblem('stock:teal-3')).toBeTruthy();
    expect(avatarProblem('https://example.com/a.png')).toBeTruthy();
    expect(avatarProblem('javascript:alert(1)')).toBeTruthy();
    expect(avatarProblem(`data:image/png;base64,${b64(PNG)}${'A'.repeat(MAX_AVATAR_CHARS)}`)).toBeTruthy();
  });

  it('reads a stored value into what to draw', () => {
    expect(readAvatar(null)).toEqual({ kind: 'none' });
    expect(readAvatar('stock:violet')).toEqual({ kind: 'stock', id: 'violet' });
    expect(readAvatar('AB')).toEqual({ kind: 'invalid' });
    expect(readAvatar(`data:image/png;base64,${b64(PNG)}`).kind).toBe('image');
  });

  it('maps every key of every earlier set to a colour', () => {
    const colours = new Set<string>(STOCK_AVATARS.map((a) => a.id));
    const keys = [...FIRST, ...CREATURES, ...SHAPES];
    for (const shape of SHAPES) for (let n = 1; n <= 11; n += 1) keys.push(`${shape}-${n}`);
    for (const key of keys) {
      const read = readAvatar(`stock:${key}`);
      expect(read.kind, key).toBe('stock');
      expect(colours.has(read.kind === 'stock' ? read.id : ''), key).toBe(true);
    }
    expect(Object.keys(LEGACY_AVATARS).sort()).toEqual([...new Set([...FIRST, ...CREATURES, ...SHAPES])].sort());
    expect(readAvatar('stock:robot')).toEqual({ kind: 'stock', id: 'slate' });
    expect(readAvatar('stock:egg-1')).toEqual({ kind: 'stock', id: 'teal' });
  });
});

describe('autoAvatar', () => {
  it('gives an id the same colour every time', () => {
    for (let i = 0; i < 50; i += 1) expect(autoAvatar(`bot_${i}`)).toBe(autoAvatar(`bot_${i}`));
  });

  /*
   * Pinned, not just "stable": these are colours people already know their
   * agents by. If this fails, the hash or STOCK_AVATARS' order changed, and
   * every agent that never chose a picture just changed colour.
   */
  it('is pinned for known ids', () => {
    expect({
      bot_triage: autoAvatar('bot_triage'),
      bot_repo: autoAvatar('bot_repo'),
      bot_ledger: autoAvatar('bot_ledger'),
      bot_1: autoAvatar('bot_1'),
    }).toMatchInlineSnapshot(`
      {
        "bot_1": "indigo",
        "bot_ledger": "apricot",
        "bot_repo": "mint",
        "bot_triage": "indigo",
      }
    `);
  });

  it('spreads sequential ids across every colour but slate', () => {
    const seen = new Set<string>();
    for (let i = 1; i <= 80; i += 1) seen.add(autoAvatar(`bot_${i}`));
    expect(seen.has('slate')).toBe(false);
    expect(seen.size).toBe(STOCK_AVATARS.length - 1);
  });
});
