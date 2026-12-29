import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { astacRuntime } from '@harness/core';
import { describe, expect, it } from 'vitest';
import { GALLERY, isLive, wallFile, wallInfo } from '../wallpaper.js';
import { accentOf, hueAt, rgbOf, shareOf } from './colors.js';
import { charmFile, isCharm, SHAPES } from './cursors.js';
import { done, levelOf, QUESTS, type Doings } from './shelf.js';
import { THEMES } from './themes.js';

const PUBLIC = fileURLToPath(new URL('../../../public', import.meta.url));
const nothing: Doings = { bots: [], channels: [], connectors: [], routines: [], triggers: [], repos: [], localModels: 0, wall: 'fold', accent: 'blue', cursor: 'arrow' };
const bot = (more = {}): Doings['bots'][number] => ({ archived: false, skillIds: [], runtime: null, ...more }) as Doings['bots'][number];

describe('wallpapers', () => {
  it('has a picture, whole and small, for each one that isn’t drawn', () => {
    expect(new Set(GALLERY.map((w) => w.id)).size).toBe(GALLERY.length);
    for (const w of GALLERY) {
      /* The service keeps a workspace's wallpaper by this name (rpcSpaces.ts). */
      expect(w.id).toMatch(/^[a-z][a-z0-9-]{0,39}$/);
      if (w.set === 'Drift' || isLive(w.id)) continue;
      expect(existsSync(join(PUBLIC, wallFile(w.id)!)), w.id).toBe(true);
      expect(existsSync(join(PUBLIC, wallFile(w.id, true)!)), w.id).toBe(true);
    }
  });
});

describe('themes', () => {
  it('each wear a wallpaper there is, and suit it', () => {
    for (const t of THEMES) {
      const w = wallInfo(t.wall);
      expect(w, t.id).toBeTruthy();
      /* A light theme over a dark picture would put dark windows' words on it, and the other way round. */
      if (w!.ink) expect(t.look, t.id).toBe(w!.ink === 'dark' ? 'light' : 'dark');
      expect(isCharm(t.cursor), `${t.id} needs nothing earned`).toBe(false);
      expect(t.accent === 'hue', t.id).toBe(t.hue !== undefined);
    }
  });
});

describe('your own color', () => {
  it('is never gold, which means you said yes', () => {
    for (let i = 0; i <= 200; i++) {
      const h = hueAt(i / 200);
      expect(h < 58 || h >= 112, String(h)).toBe(true);
      expect(h).toBeLessThan(360);
      expect(Math.abs(hueAt(shareOf(h)) - h)).toBeLessThanOrEqual(1);
    }
  });
  it('can be read, in light and in dark', () => {
    const lum = (c: readonly number[]): number => {
      const [r, g, b] = c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    for (let i = 0; i <= 60; i++) {
      const h = hueAt(i / 60);
      const triple = (dark: boolean): number[] => accentOf(h, dark)['--blue3']!.split(' ').map(Number);
      expect(contrast(lum(triple(false)), 1), `light ${h}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(lum(triple(true)), lum(rgbOf(0.2, 0.04, h))), `dark ${h}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('your shelf', () => {
  it('starts empty, and counts only what was really done', () => {
    expect(done(nothing)).toEqual([]);
    expect(done({ ...nothing, bots: [bot({ archived: true })] })).toEqual([]);
    expect(done({ ...nothing, bots: [bot()] })).toEqual(['bell']);
    expect(done({ ...nothing, bots: [bot({ skillIds: ['s'], runtime: astacRuntime('FrontDesk') })] })).toEqual(['bell', 'brush', 'arm']);
    expect(done({ ...nothing, connectors: [{ kind: 'slack', status: 'error' }, { kind: 'filesystem', status: 'ready' }] })).toEqual([]);
    expect(done({ ...nothing, connectors: [{ kind: 'slack', status: 'ready' }] })).toEqual(['plane']);
    expect(done({ ...nothing, channels: [{ kind: 'channel', archived: false, memberBotIds: ['a'] }] })).toEqual([]);
    expect(done({ ...nothing, wall: 'nebula', accent: 'hue', cursor: 'pixel' })).toEqual(['crane']);
  });
  it('never asks for a yes, for money or for coming back each day', () => {
    for (const q of QUESTS) expect(`${q.task} ${q.why}`).not.toMatch(/approv|\bpay|spend|buy|every day|streak|in a row/i);
  });
  it('has nine things, each with its picture, and a name for how far along you are', () => {
    expect(QUESTS).toHaveLength(9);
    for (const q of QUESTS) {
      expect(isCharm(q.id)).toBe(true);
      expect(existsSync(join(PUBLIC, charmFile(q.id))), q.id).toBe(true);
    }
    for (const [id] of SHAPES) expect(isCharm(id)).toBe(false);
    expect(levelOf(0)).toEqual({ name: 'Newcomer', next: 'Builder', left: 3 });
    expect(levelOf(5)).toEqual({ name: 'Builder', next: 'Operator', left: 1 });
    expect(levelOf(9)).toEqual({ name: 'Architect', next: null, left: 0 });
  });
});
