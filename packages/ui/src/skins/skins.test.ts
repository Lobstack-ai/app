import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss, { type ChildNode } from 'postcss';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SKIN, OFFERED_SKINS, SKINS, isOfferedSkin, isSkinId, skinById } from './registry.js';
import { FALLBACK_QUERY, FALLBACK_SELECTOR, LIGHT_SELECTOR, systemThemeFallback } from './systemThemeFallback.js';

/*
 * The skin system: the registry, where the choice is kept, what reaches
 * <html>, and the build's light fallback. The colour rules every skin obeys
 * are in styles/calm.test.ts; the contrast of Cyber Deck's tokens is below.
 */

const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

/* ------------------------------------------------------------------ */
/* A browser, as much of one as appearance.ts touches                 */
/* ------------------------------------------------------------------ */

const g = globalThis as {
  localStorage?: Storage;
  document?: unknown;
  matchMedia?: (q: string) => MediaQueryList;
};

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

let attrs: Map<string, string>;
let systemLight = false;
let onSystem: (() => void) | null = null;

beforeEach(() => {
  vi.resetModules();
  attrs = new Map();
  systemLight = false;
  onSystem = null;
  g.localStorage = memoryStorage();
  g.document = { documentElement: { setAttribute: (k: string, v: string) => attrs.set(k, v), removeAttribute: (k: string) => attrs.delete(k) } };
  g.matchMedia = () =>
    ({
      get matches() {
        return systemLight;
      },
      addEventListener: (_: string, fn: () => void) => {
        onSystem = fn;
      },
    }) as unknown as MediaQueryList;
});

afterEach(() => {
  delete g.localStorage;
  delete g.document;
  delete g.matchMedia;
});

const load = () => import('./appearance.js');

describe('the registry', () => {
  it('has the default skin first, and ids are unique', () => {
    expect(SKINS[0]!.id).toBe(DEFAULT_SKIN);
    expect(new Set(SKINS.map((s) => s.id)).size).toBe(SKINS.length);
  });

  it('falls back to the default for an unknown id', () => {
    expect(skinById('chrome').id).toBe(DEFAULT_SKIN);
    expect(skinById(undefined).id).toBe(DEFAULT_SKIN);
    expect(isSkinId('cyber-deck')).toBe(true);
    expect(isSkinId('Cyber Deck')).toBe(false);
  });

  it('offers the default always, and leaves a hidden skin out (Cyber Deck, 2026-12-13)', () => {
    expect(OFFERED_SKINS[0]!.id).toBe(DEFAULT_SKIN);
    expect(skinById(DEFAULT_SKIN).hidden).toBeUndefined();
    expect(OFFERED_SKINS.map((s) => s.id)).not.toContain('cyber-deck');
    expect(isOfferedSkin('cyber-deck')).toBe(false);
    expect(isOfferedSkin(DEFAULT_SKIN)).toBe(true);
    // Hidden, not deleted: still in the registry, so the rules below still hold it.
    expect(SKINS.map((s) => s.id)).toContain('cyber-deck');
  });

  it('every skin but the default has its token block, and nothing else', () => {
    for (const skin of SKINS) {
      if (skin.id === DEFAULT_SKIN) continue;
      const file = here(`./${skin.id}/tokens.css`);
      expect(existsSync(file), `${skin.id}/tokens.css`).toBe(true);
      const root = postcss.parse(readFileSync(file, 'utf8'));
      root.walkRules((rule) => {
        const light = `:root[data-skin="${skin.id}"][data-theme="light"]`;
        expect([`:root[data-skin="${skin.id}"]`, ...(skin.modes === 'both' ? [light] : [])]).toContain(rule.selector);
        rule.walkDecls((d) => {
          expect(d.prop.startsWith('--') || d.prop === 'color-scheme', `${skin.id}: ${d.prop}`).toBe(true);
        });
      });
      expect(readFileSync(here('./skins.css'), 'utf8')).toContain(`@import './${skin.id}/tokens.css';`);
    }
  });

  it("a swatch shows the skin's own colours", () => {
    const tokens = (id: string): Record<string, string> => {
      const file = id === DEFAULT_SKIN ? here('../styles/tokens.css') : here(`./${id}/tokens.css`);
      const out: Record<string, string> = {};
      postcss.parse(readFileSync(file, 'utf8')).walkRules((rule) => {
        if (rule.selector !== ':root' && rule.selector !== `:root[data-skin="${id}"]`) return;
        rule.walkDecls((d) => {
          out[d.prop] = d.value;
        });
      });
      return out;
    };
    for (const skin of SKINS) {
      const t = tokens(skin.id);
      expect(skin.preview.ground, `${skin.id} ground`).toBe(t['--bg']);
      expect(skin.preview.panel, `${skin.id} panel`).toBe(t['--surface-raised']);
      expect(skin.preview.ink, `${skin.id} ink`).toBe(t['--text']);
      // The lamp is the colour a working agent is lit with: the skin's own
      // live LED where it has one, otherwise its ink accent. Never gold.
      expect(skin.preview.lamp.toLowerCase()).not.toBe('#d9b779');
      if (t['--led-live']) expect(skin.preview.lamp).toBe(t['--led-live']);
    }
  });
});

describe('where the choice is kept', () => {
  it('starts on the default skin and Match system, painting dark on a dark system', async () => {
    const a = await load();
    expect(a.readSkin()).toBe(DEFAULT_SKIN);
    expect(a.readTheme()).toBe('system');
    a.applyAppearance();
    expect(attrs.get('data-theme')).toBe('dark');
    expect(attrs.get('data-skin')).toBe(DEFAULT_SKIN);
  });

  it('resolves Match system to light, and follows the system as it changes', async () => {
    systemLight = true;
    const a = await load();
    a.applyTheme('system');
    expect(attrs.get('data-theme')).toBe('light');
    systemLight = false;
    onSystem?.();
    expect(attrs.get('data-theme')).toBe('dark');
  });

  it('keeps the skin on this device and paints it', async () => {
    const a = await load();
    a.applySkin('lobstack');
    expect(g.localStorage!.getItem('harness.skin')).toBe('lobstack');
    expect(attrs.get('data-skin')).toBe('lobstack');
    const again = await (vi.resetModules(), load());
    expect(again.readSkin()).toBe('lobstack');
  });

  it('a device that had picked a hidden skin paints the default, and the stored choice is left alone', async () => {
    g.localStorage!.setItem('harness.skin', 'cyber-deck');
    const a = await load();
    expect(a.readSkin()).toBe(DEFAULT_SKIN);
    a.applyAppearance();
    expect(attrs.get('data-skin')).toBe(DEFAULT_SKIN);
    expect(g.localStorage!.getItem('harness.skin')).toBe('cyber-deck');
    // And it cannot be picked again from code that still names it.
    a.applySkin('cyber-deck');
    expect(attrs.get('data-skin')).toBe(DEFAULT_SKIN);
  });

  it('a dark-only skin paints dark over a light choice, and keeps the choice', async () => {
    const a = await load();
    a.applyTheme('light');
    expect(attrs.get('data-theme')).toBe('light');
    expect(a.effectiveTheme('light', 'cyber-deck', true)).toBe('dark');
    expect(a.readTheme()).toBe('light');
    expect(a.effectiveTheme(a.readTheme(), 'lobstack', true)).toBe('light');
  });

  it('an unknown or damaged stored skin falls back to the default', async () => {
    g.localStorage!.setItem('harness.skin', 'amber-terminal-from-a-newer-build');
    const a = await load();
    expect(a.readSkin()).toBe(DEFAULT_SKIN);
    a.applyAppearance();
    expect(attrs.get('data-skin')).toBe(DEFAULT_SKIN);
  });

  it('works with no storage at all (a private window)', async () => {
    g.localStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    } as unknown as Storage;
    const a = await load();
    expect(a.readSkin()).toBe(DEFAULT_SKIN);
    expect(() => a.applySkin('cyber-deck')).not.toThrow();
    expect(attrs.get('data-skin')).toBe(DEFAULT_SKIN);
  });

  it('effectiveTheme: dark is the answer when nothing says otherwise', async () => {
    const a = await load();
    expect(a.effectiveTheme('system', 'lobstack', false)).toBe('dark');
    expect(a.effectiveTheme('system', 'lobstack', true)).toBe('light');
    expect(a.effectiveTheme('light', 'cyber-deck', true)).toBe('dark');
  });
});

describe("the build's light fallback", () => {
  it('copies the light block, unchanged, under the system query for an <html> with no data-theme', async () => {
    const css = readFileSync(here('../styles/tokens.css'), 'utf8');
    const out = await postcss([systemThemeFallback()]).process(css, { from: undefined });
    const light = out.root.nodes.find((n) => n.type === 'rule' && n.selector === LIGHT_SELECTOR);
    const media = out.root.nodes.find((n) => n.type === 'atrule' && n.params === FALLBACK_QUERY);
    expect(light).toBeDefined();
    expect(media?.type).toBe('atrule');
    const copy = media!.type === 'atrule' ? media!.first : undefined;
    expect(copy?.type === 'rule' ? copy.selector : null).toBe(FALLBACK_SELECTOR);
    const decls = (n: ChildNode | undefined): string[] => {
      const outDecls: string[] = [];
      if (n && n.type === 'rule') n.walkDecls((d) => void outDecls.push(`${d.prop}:${d.value}`));
      return outDecls;
    };
    expect(decls(copy)).toEqual(decls(light));
    expect(decls(copy).length).toBeGreaterThan(40);
  });

  it('tokens.css itself writes each theme once', () => {
    const css = readFileSync(here('../styles/tokens.css'), 'utf8');
    const root = postcss.parse(css);
    const top = root.nodes.filter((n) => n.type === 'rule').map((n) => (n.type === 'rule' ? n.selector : ''));
    expect(top.filter((s) => s === ':root')).toHaveLength(1);
    expect(top.filter((s) => s === LIGHT_SELECTOR)).toHaveLength(1);
    const selectors: string[] = [];
    const queries: string[] = [];
    root.walkRules((r) => void selectors.push(r.selector));
    root.walkAtRules((a) => void queries.push(a.params));
    expect(selectors.filter((s) => s.includes('data-theme="dark"'))).toEqual([]);
    expect(queries.filter((q) => q.includes('prefers-color-scheme'))).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Cyber Deck's contrast                                               */
/* ------------------------------------------------------------------ */

function deckTokens(): Record<string, string> {
  const out: Record<string, string> = {};
  postcss.parse(readFileSync(here('./cyber-deck/tokens.css'), 'utf8')).walkDecls((d) => {
    out[d.prop] = d.value.trim();
  });
  return out;
}

function lum(hex: string): number {
  const h = hex.replace('#', '');
  const [r, gr, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * gr + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('Cyber Deck is readable (WCAG AA)', () => {
  const t = deckTokens();
  const hex = (name: string): string => {
    const v = t[name];
    if (!v || !/^#[0-9a-f]{6}$/i.test(v)) throw new Error(`${name} is not a plain hex: ${v}`);
    return v;
  };
  const accent = (v: string): string => /#[0-9a-f]{6}/i.exec(v)![0]; // var(--accent-dark, #e8eaed)

  it('every text level on every ground clears 4.5:1', () => {
    for (const ink of ['--text', '--text-muted', '--text-faint']) {
      for (const ground of ['--bg', '--bg-rail', '--surface', '--surface-quiet', '--surface-raised', '--surface-active']) {
        expect(ratio(hex(ink), hex(ground)), `${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('the meanings stay readable: gold, amber and red on the grounds, ink on gold and red', () => {
    for (const ground of ['--bg', '--surface', '--surface-raised']) {
      expect(ratio(hex('--yes'), hex(ground)), `--yes on ${ground}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(hex('--warn'), hex(ground)), `--warn on ${ground}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(hex('--danger'), hex(ground)), `--danger on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(ratio(hex('--yes-ink'), hex('--yes'))).toBeGreaterThanOrEqual(4.5); // the Approve key
    expect(ratio(hex('--on-danger'), hex('--danger'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(accent(t['--accent-ink']!), accent(t['--accent']!))).toBeGreaterThanOrEqual(4.5); // the primary button
  });

  it('the Deny key and the receipt tape are readable', () => {
    expect(ratio(hex('--key-ink'), hex('--key-face'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(hex('--key-ink'), hex('--key-top'))).toBeGreaterThanOrEqual(4.5);
    for (const paper of ['--tape', '--tape-shade']) {
      expect(ratio(hex('--tape-ink'), hex(paper)), `--tape-ink on ${paper}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(hex('--tape-ink-2'), hex(paper)), `--tape-ink-2 on ${paper}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('a lit lamp stands out from its plate (3:1, a graphic), and an unlit one is still there', () => {
    for (const ground of ['--bg-rail', '--surface', '--surface-raised']) {
      expect(ratio(hex('--led-live'), hex(ground)), `--led-live on ${ground}`).toBeGreaterThanOrEqual(3);
      expect(ratio(hex('--led-wait'), hex(ground)), `--led-wait on ${ground}`).toBeGreaterThanOrEqual(3);
      expect(ratio(hex('--led-idle'), hex(ground)), `--led-idle on ${ground}`).toBeGreaterThanOrEqual(1.5);
    }
  });
});
