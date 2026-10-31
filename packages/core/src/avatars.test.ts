import { describe, expect, it } from 'vitest';
import {
  AVATAR_HUES,
  LEGACY_AVATARS,
  MAX_AVATAR_CHARS,
  STOCK_AVATARS,
  autoAvatar,
  avatarProblem,
  readAvatar,
  stockValue,
} from './avatars.js';

const b64 = (bytes: number[]): string => btoa(String.fromCharCode(...bytes));
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1];
const WEBP = [...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBPVP8 '].map((c) => c.charCodeAt(0)));
const SVG = [...'<svg xmlns="http://www.w3.org/2000/svg">'].map((c) => c.charCodeAt(0));

describe('avatars', () => {
  it('has 12 head shapes with unique ids and a colour slot each', () => {
    expect(STOCK_AVATARS).toHaveLength(12);
    expect(new Set(STOCK_AVATARS.map((a) => a.id)).size).toBe(12);
    for (const a of STOCK_AVATARS) expect(a.hue).toBeGreaterThanOrEqual(1), expect(a.hue).toBeLessThanOrEqual(AVATAR_HUES.length);
  });

  it('accepts null, a stock id, and real PNG, JPEG and WebP bytes', () => {
    expect(avatarProblem(null)).toBeNull();
    expect(avatarProblem('stock:round')).toBeNull();
    expect(avatarProblem('stock:round-7')).toBeNull();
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
    expect(avatarProblem('stock:round-0')).toBeTruthy();
    expect(avatarProblem('stock:round-12')).toBeTruthy();
    expect(avatarProblem('stock:round-')).toBeTruthy();
    expect(avatarProblem('https://example.com/a.png')).toBeTruthy();
    expect(avatarProblem('javascript:alert(1)')).toBeTruthy();
    expect(avatarProblem(`data:image/png;base64,${b64(PNG)}${'A'.repeat(MAX_AVATAR_CHARS)}`)).toBeTruthy();
  });

  it('reads a stored value into what to draw', () => {
    expect(readAvatar(null)).toEqual({ kind: 'none' });
    expect(readAvatar('stock:egg')).toEqual({ kind: 'stock', id: 'egg', hue: 9 });
    expect(readAvatar('stock:egg-3')).toEqual({ kind: 'stock', id: 'egg', hue: 3 });
    expect(readAvatar('AB')).toEqual({ kind: 'invalid' });
    expect(readAvatar(`data:image/png;base64,${b64(PNG)}`).kind).toBe('image');
  });

  it('maps every key of both earlier sets to a head shape', () => {
    const first = ['robot', 'bolt', 'cat', 'fox', 'owl', 'bear', 'rabbit', 'penguin', 'octopus', 'frog', 'bird', 'whale',
      'dog', 'panda', 'lion', 'alien', 'ghost', 'astronaut', 'mushroom', 'cactus', 'rocket', 'planet', 'bulb', 'spark'];
    const interim = ['lob', 'antenna', 'visor', 'bun', 'tufts', 'crest', 'sprout', 'drop', 'gear', 'wisp', 'orbit',
      'horns', 'beanie', 'jelly', 'spark', 'hop'];
    const shapes = new Set<string>(STOCK_AVATARS.map((a) => a.id));
    for (const key of [...first, ...interim]) {
      const read = readAvatar(`stock:${key}`);
      expect(read.kind, key).toBe('stock');
      expect(shapes.has(read.kind === 'stock' ? read.id : ''), key).toBe(true);
    }
    expect(Object.keys(LEGACY_AVATARS).sort()).toEqual([...new Set([...first, ...interim])].sort());
    expect(readAvatar('stock:robot')).toEqual({ kind: 'stock', id: 'screen', hue: 11 });
  });

  it('writes a pick back in its shortest form', () => {
    expect(stockValue({ id: 'egg', hue: 9 })).toBe('stock:egg');
    expect(stockValue({ id: 'egg', hue: 3 })).toBe('stock:egg-3');
    expect(readAvatar(stockValue({ id: 'egg', hue: 3 }))).toEqual({ kind: 'stock', id: 'egg', hue: 3 });
  });
});

describe('autoAvatar', () => {
  it('gives an id the same character every time', () => {
    for (let i = 0; i < 50; i += 1) expect(autoAvatar(`bot_${i}`)).toEqual(autoAvatar(`bot_${i}`));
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
        "bot_1": {
          "hue": 3,
          "id": "round",
        },
        "bot_ledger": {
          "hue": 8,
          "id": "octo",
        },
        "bot_repo": {
          "hue": 8,
          "id": "cloud",
        },
        "bot_triage": {
          "hue": 2,
          "id": "egg",
        },
      }
    `);
  });

  it('spreads sequential ids across the set', () => {
    const shapes = new Set<string>();
    const hues = new Set<number>();
    const pairs = new Set<string>();
    for (let i = 1; i <= 120; i += 1) {
      const a = autoAvatar(`bot_${i}`);
      shapes.add(a.id);
      hues.add(a.hue);
      pairs.add(`${a.id}/${a.hue}`);
      expect(readAvatar(stockValue(a))).toEqual({ kind: 'stock', ...a });
    }
    expect(shapes.size).toBe(STOCK_AVATARS.length);
    expect(hues.size).toBe(AVATAR_HUES.length);
    // Shape does not predict colour: well over 12 distinct faces.
    expect(pairs.size).toBeGreaterThan(60);
  });
});
