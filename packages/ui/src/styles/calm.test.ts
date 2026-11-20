import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The dark theme is calm: no green, gold only where a person said yes, and
 * red only as `--danger` -- something broke or can't be taken back.
 * (2026-10-14; red for true errors since 2026-11-19, Brandon's call: a grey
 * "This can't be undone." read as metadata.)
 *
 * Why a test rather than a review note: hygiene.test.ts already keeps every
 * colour literal inside tokens.css, so tokens.css is the one place a red or a
 * green can come back. This reads every literal in the blocks that paint the
 * dark ground and fails on a warm or green hue with any real saturation. A
 * grey passes (its hue is meaningless), a blue or a violet passes, and gold
 * passes only as the value of `--yes`.
 *
 * What it does not see, said here so nobody trusts it for more:
 *   - connector brand marks (brandMarks.ts): the services' own logos, allowed
 *     to keep their colours by the brief;
 *   - colours a stylesheet mixes at runtime from two neutral tokens (still
 *     neutral, so nothing to see);
 *   - the light theme: it follows the same rules where that was cheap, and is
 *     checked by the last case only for red and green.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));
const css = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8');
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '');

/** Every `:root...` block with its body, brace-counted (see tokens.test.ts). */
function blocks(): { name: string; body: string }[] {
  const found: { name: string; body: string }[] = [];
  const re = /^[ \t]*(:root[^{;]*)\{/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    for (; i < css.length && depth > 0; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') depth -= 1;
    }
    found.push({ name: (m[1] ?? '').trim(), body: strip(css.slice(start, i - 1)) });
  }
  return found;
}

function rgbOf(lit: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(lit);
  if (hex) {
    let h = hex[1]!;
    if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const fn = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(lit);
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3])];
  return null;
}

/** HSL hue in degrees and saturation 0..1. */
function hueSat([r, g, b]: [number, number, number]): { h: number; s: number; l: number } {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

/**
 * Red, orange, amber, yellow and green: hue 330..360 and 0..170, with enough
 * saturation to read as a colour (greys and near-greys under 18% pass). Blue,
 * cyan past 170, indigo, violet and magenta-pink above 290 are allowed.
 */
function isWarmOrGreen(lit: string): boolean {
  const rgb = rgbOf(lit);
  if (!rgb) return false;
  const { h, s, l } = hueSat(rgb);
  if (s < 0.18 || l < 0.06 || l > 0.97) return false;
  return h < 170 || h >= 330;
}

/** Literals in a block, with the property they set. */
function literals(body: string): Array<{ prop: string; lit: string }> {
  const out: Array<{ prop: string; lit: string }> = [];
  for (const decl of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    for (const lit of decl[2]!.matchAll(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi)) out.push({ prop: decl[1]!, lit: lit[0] });
  }
  return out;
}

/** The one red, and the only property allowed to hold it: errors, Failed, deletes, "can't be undone". */
const DANGER_PROPS = new Set(['--danger']);
function isRed(lit: string): boolean {
  const rgb = rgbOf(lit);
  if (!rgb) return false;
  const { h, s } = hueSat(rgb);
  return s >= 0.18 && (h <= 12 || h >= 348);
}

/*
 * Amber, and the only property allowed to hold it: a warning -- a budget near
 * its limit, a risky step, a callout (Brandon, 2026-11-20, as on the Console).
 * Waiting is not amber: it is --wait, ink. Saturated, hue 20..40, so it is
 * never the gold (hue ~39 but softer) and never the red.
 */
const WARN_PROPS = new Set(['--warn']);
function isAmber(lit: string): boolean {
  const rgb = rgbOf(lit);
  if (!rgb) return false;
  const { h, s } = hueSat(rgb);
  return h >= 20 && h <= 40 && s >= 0.7;
}

/** Gold, and the only properties allowed to hold it. */
const GOLD_PROPS = new Set(['--yes', '--yes-text']);

/*
 * The one warm hue allowed in a dark block: the apricot agent (2026-10-31),
 * so a team of agents is not eleven shades of blue. Only that token, and only
 * if it stays an orange -- hue 20..40, clear of red below and gold above.
 */
const WARM_PROPS = new Set(['--lob-apricot']);
function isApricot(lit: string): boolean {
  const rgb = rgbOf(lit);
  if (!rgb) return false;
  const { h } = hueSat(rgb);
  return h >= 20 && h <= 40 && lit.toLowerCase() !== '#d9b779';
}

describe('the dark theme is calm', () => {
  const dark = blocks().filter((b) => b.body.includes('color-scheme: dark'));

  it('finds both dark blocks', () => {
    expect(dark.length).toBeGreaterThanOrEqual(2);
  });

  it('paints no green, amber only as --warn, gold only as --yes and red only as --danger', () => {
    const found: string[] = [];
    for (const b of dark) {
      for (const { prop, lit } of literals(b.body)) {
        if (GOLD_PROPS.has(prop)) continue;
        if (WARN_PROPS.has(prop) && isAmber(lit)) continue;
        if (WARM_PROPS.has(prop) && isApricot(lit)) continue;
        if (DANGER_PROPS.has(prop) && isRed(lit)) continue;
        if (isWarmOrGreen(lit)) found.push(`${b.name} ${prop}: ${lit}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('--yes is the brand gold, with dark text on it that clears AA', () => {
    for (const b of dark) {
      expect(/--yes:\s*#d9b779;/i.test(b.body), `${b.name} --yes`).toBe(true);
      expect(/--yes-ink:\s*#0b0c0e;/i.test(b.body), `${b.name} --yes-ink`).toBe(true);
    }
    const lum = (hex: string): number => {
      const [r, g, b] = rgbOf(hex)!.map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, c: string): number => {
      const [hi, lo] = [lum(a), lum(c)].sort((x, y) => y - x) as [number, number];
      return (hi + 0.05) / (lo + 0.05);
    };
    expect(ratio('#0b0c0e', '#d9b779')).toBeGreaterThan(4.5); // text on the Approve button
    expect(ratio('#d9b779', '#0a0a0b')).toBeGreaterThan(4.5); // the Approved stamp on the ground
    expect(ratio('#82868e', '#0a0a0b')).toBeGreaterThan(4.5); // a removed diff line (ink-3)
    expect(ratio('#a3a6ad', '#1b1b1f')).toBeGreaterThan(4.5); // Deny (ink-2) on a raised card
    expect(ratio('#e5675e', '#0a0a0b')).toBeGreaterThan(4.5); // an error, Failed, "can't be undone" on the ground
    expect(ratio('#e5675e', '#1b1b1f')).toBeGreaterThan(4.5); // the same on a raised card
    expect(ratio('#0b0c0e', '#e5675e')).toBeGreaterThan(4.5); // text on a filled delete button
    expect(ratio('#f0943c', '#0a0a0b')).toBeGreaterThan(4.5); // a warning on the ground
    expect(ratio('#f0943c', '#1b1b1f')).toBeGreaterThan(4.5); // the same on a raised card
    expect(ratio('#9a4a00', '#ffffff')).toBeGreaterThan(4.5); // a warning, light
    expect(ratio('#9a4a00', '#f4f4f5')).toBeGreaterThan(4.5); // the same on a raised card, light
    expect(ratio('#b42e27', '#ffffff')).toBeGreaterThan(4.5); // light theme: red on white
    expect(ratio('#ffffff', '#b42e27')).toBeGreaterThan(4.5); // light theme: white on a filled delete button
  });

  /*
   * Gold means a person said yes. If it shows up on a primary button or a
   * heading it stops meaning that, so the files allowed to say `--yes` or
   * `btn--yes` are listed, and anything else fails.
   */
  it('gold is spent only on approvals', () => {
    const allowed = new Set([
      'styles/tokens.css', // defines it
      'styles/base.css', // .btn--yes and .btn--yes-quiet
      'styles/calm.test.ts',
      'components/approval.css', // the Approved stamp
      'components/ApprovalCard.tsx', // Approve, Allow in this conversation
      'components/JobCard.tsx', // Approve a delegated plan
      'views/views.css', // the inbox's "Approved" in the decided list
      'components/approvalRules.css', // an approval rule's "Allow", and an earned permission's
      'components/setupcard.css', // an in-chat setup card's yes: "Connected", "Added"
      'components/ApprovalLayout.test.tsx', // checks gold is on Approve and nowhere else on the card
    ]);
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p, out);
        else if (/\.(css|tsx?)$/.test(name)) out.push(p);
      }
      return out;
    };
    const offenders: string[] = [];
    for (const f of walk(SRC)) {
      const rel = f.slice(SRC.length).replace(/\\/g, '/');
      if (allowed.has(rel)) continue;
      const text = strip(readFileSync(f, 'utf8'));
      if (/var\(--yes|btn--yes/.test(text)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it('no stylesheet names a colour by keyword', () => {
    const found: string[] = [];
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p, out);
        else if (name.endsWith('.css')) out.push(p);
      }
      return out;
    };
    for (const f of walk(SRC)) {
      strip(readFileSync(f, 'utf8'))
        .split('\n')
        .forEach((line, i) => {
          if (/:\s*[^;]*\b(red|green|lime|crimson|orange|gold|yellow|tomato|salmon|amber)\b/i.test(line) && !/--[a-z-]*(red|green|gold)/i.test(line)) {
            found.push(`${f.slice(SRC.length)}:${i + 1}: ${line.trim()}`);
          }
        });
    }
    expect(found).toEqual([]);
  });

  it('the light theme has no green, and red only as --danger', () => {
    const light = blocks().filter((b) => b.body.includes('color-scheme: light'));
    expect(light.length).toBeGreaterThanOrEqual(2);
    const found: string[] = [];
    for (const b of light) {
      for (const { prop, lit } of literals(b.body)) {
        if (GOLD_PROPS.has(prop)) continue;
        if (DANGER_PROPS.has(prop) && isRed(lit)) continue;
        const rgb = rgbOf(lit);
        if (!rgb) continue;
        const { h, s, l } = hueSat(rgb);
        if (s < 0.18 || l < 0.06 || l > 0.97) continue;
        // Red and green only here: the light ramp keeps no amber either, but
        // this case is the follow-up's floor, not its ceiling.
        if (h < 25 || h >= 330 || (h >= 75 && h < 170)) found.push(`${b.name} ${prop}: ${lit}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('the hue check can fail', () => {
    expect(isWarmOrGreen('#ff6b6b')).toBe(true); // the old --danger
    expect(isWarmOrGreen('#7fbf8e')).toBe(true); // the old diff green
    expect(isWarmOrGreen('#d9a441')).toBe(true); // the old --warn amber
    expect(isWarmOrGreen('rgba(232, 65, 66, 0.14)')).toBe(true);
    expect(isWarmOrGreen('#a3a6ad')).toBe(false); // ink-2
    expect(isRed('#e5675e')).toBe(true); // --danger, dark
    expect(isRed('#b42e27')).toBe(true); // --danger, light
    expect(isRed('#d9b779')).toBe(false); // gold is never the red
    expect(isRed('#a3a6ad')).toBe(false); // a grey is not a red
    expect(isAmber('#f0943c')).toBe(true); // --warn, dark
    expect(isAmber('#9a4a00')).toBe(true); // --warn, light
    expect(isAmber('#d9b779')).toBe(false); // the gold is not a warning
    expect(isRed('#f0943c')).toBe(false); // nor is the amber a red
    expect(isWarmOrGreen('#71a7e6')).toBe(false); // a blue
    expect(isWarmOrGreen('#b183e0')).toBe(false); // a violet
  });
});
