import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SKINS, type SkinId } from '../skins/registry.js';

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
 *
 * Per skin (2026-12-13, the skins work): every skin's token block is held to
 * the same rules -- gold only as --yes, amber only as --warn, red only as
 * --danger -- with one allowance a skin may declare: a status light of its
 * own colour (Cyber Deck's green), only in its --led-live tokens, and only
 * ever painted on a "working" light (the last describe block below).
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));
const tokensCss = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8');
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * Each skin's calm profile: where its tokens are, and the one colour of its
 * own it may light a status with (`lamp`: the props allowed to hold it).
 * A skin missing here fails the first case of the last block.
 */
const PROFILES: Record<SkinId, { file: string; lamp: RegExp | null }> = {
  lobstack: { file: 'styles/tokens.css', lamp: null },
  'cyber-deck': { file: 'skins/cyber-deck/tokens.css', lamp: /^--led-live/ },
};

/** Every `:root...` block in a stylesheet with its body, brace-counted (see tokens.test.ts). */
function blocks(css: string = tokensCss): { name: string; body: string }[] {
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

/** The dot on an agent's picture, as the approved LobstackOS design has it: green while it works, amber while it waits for you. */
const DOT_PROPS = new Set(['--dot-working', '--dot-waiting']);

/** Gold, and the only properties allowed to hold it. */
const GOLD_PROPS = new Set(['--yes', '--yes-text', '--yes-key', '--yes-key-ink']);

describe('the dark theme is calm', () => {
  const dark = blocks().filter((b) => b.body.includes('color-scheme: dark'));

  it('finds the dark block', () => {
    // One block per theme since the skins work: the bare :root is dark.
    expect(dark.length).toBeGreaterThanOrEqual(1);
  });

  it('paints no green, amber only as --warn, gold only as --yes and red only as --danger', () => {
    const found: string[] = [];
    for (const b of dark) {
      for (const { prop, lit } of literals(b.body)) {
        if (GOLD_PROPS.has(prop) || DOT_PROPS.has(prop)) continue;
        if (WARN_PROPS.has(prop) && isAmber(lit)) continue;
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
    expect(ratio('#d9b779', '#151517')).toBeGreaterThan(4.5); // the Approved stamp on the ground
    expect(ratio('#82868e', '#151517')).toBeGreaterThan(4.5); // a removed diff line (ink-3)
    expect(ratio('#a3a6ad', '#1b1b1f')).toBeGreaterThan(4.5); // Deny (ink-2) on a raised card
    expect(ratio('#e5675e', '#151517')).toBeGreaterThan(4.5); // an error, Failed, "can't be undone" on the ground
    expect(ratio('#e5675e', '#1b1b1f')).toBeGreaterThan(4.5); // the same on a raised card
    expect(ratio('#0b0c0e', '#e5675e')).toBeGreaterThan(4.5); // text on a filled delete button
    expect(ratio('#f0943c', '#151517')).toBeGreaterThan(4.5); // a warning on the ground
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
      'phone/Decide.tsx', // the phone's Approve, and Approve with Face ID
      'phone/phone.css', // the phone's "Approved" on a receipt row and under a receipt's step (the updated phone design, 2026-12-15)
      'phone/screens.test.tsx', // checks the phone paints gold on Approve and nowhere else
      'skins/cyber-deck/tokens.css', // defines it for the skin (the same gold)
      'skins/cyber-deck/parts.css', // the Approve keycap (its selectors are checked below)
      'components/RuntimeList.tsx', // the yes to installing an agent program from Settings › Runtime, as on its in-chat card
      'views/ApprovalInbox.tsx', // Approve on the Approvals page's cards (approved design, 2026-12-15)
      'views/runs.css', // a receipt's "Approved by you" under the step that asked
      'views/ApprovalInbox.test.tsx', // checks gold is on Approve and nowhere else on the page's cards
      'desktop/inside.css', // Approve inside a LobstackOS window, as the design draws it
      'components/ApprovalTrail.tsx', // Approve on a request in the conversation (the conversation design, 2026-12-15)
      'components/ApprovalTrail.test.tsx', // checks that Approve is the gold on that request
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
      // The approved design's own rules, taken as they are: `.p-gold` is a class there.
      if (f.endsWith('desktop/prototype.css')) continue;
      strip(readFileSync(f, 'utf8'))
        .split('\n')
        .forEach((line, i) => {
          if (/:\s*[^;]*\b(red|green|lime|crimson|orange|gold|yellow|tomato|salmon|amber)\b/i.test(line) && !/--[a-z-]*(red|green|gold|amber)/i.test(line)) {
            found.push(`${f.slice(SRC.length)}:${i + 1}: ${line.trim()}`);
          }
        });
    }
    expect(found).toEqual([]);
  });

  it('the light theme has no green, and red only as --danger', () => {
    const light = blocks().filter((b) => b.body.includes('color-scheme: light'));
    expect(light.length).toBeGreaterThanOrEqual(1);
    const found: string[] = [];
    for (const b of light) {
      for (const { prop, lit } of literals(b.body)) {
        if (GOLD_PROPS.has(prop) || DOT_PROPS.has(prop)) continue;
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

/* ------------------------------------------------------------------ */
/* Every skin                                                          */
/* ------------------------------------------------------------------ */

/** A saturated green, the hue a status lamp may have: 90..170. */
function isGreen(lit: string): boolean {
  const rgb = rgbOf(lit);
  if (!rgb) return false;
  const { h, s, l } = hueSat(rgb);
  return s >= 0.18 && l >= 0.06 && l <= 0.97 && h >= 90 && h < 170;
}

/** Each rule of a stylesheet: its selector list and its declarations, comments gone, @media unwrapped. */
function rules(css: string): Array<{ selector: string; body: string }> {
  const out: Array<{ selector: string; body: string }> = [];
  for (const m of strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) out.push({ selector: m[1]!.trim(), body: m[2]! });
  return out;
}

describe('every skin keeps the meanings', () => {
  const read = (rel: string): string => readFileSync(join(SRC, rel), 'utf8');

  it('every skin in the registry has a calm profile', () => {
    for (const skin of SKINS) expect(PROFILES[skin.id], skin.id).toBeDefined();
  });

  for (const skin of SKINS) {
    const profile = PROFILES[skin.id];
    describe(skin.name, () => {
      const own = blocks(read(profile.file)).filter((b) =>
        skin.id === 'lobstack' ? !b.name.includes('data-skin') : b.name.includes(`data-skin="${skin.id}"`),
      );

      it('has a token block', () => {
        expect(own.length).toBeGreaterThanOrEqual(1);
      });

      it('gold only as --yes, amber only as --warn, red only as --danger, and its lamp only in its lamp tokens', () => {
        const found: string[] = [];
        for (const b of own) {
          const dark = !b.body.includes('color-scheme: light');
          for (const { prop, lit } of literals(b.body)) {
            if (GOLD_PROPS.has(prop) || DOT_PROPS.has(prop)) continue;
            if (WARN_PROPS.has(prop) && isAmber(lit)) continue;
            if (DANGER_PROPS.has(prop) && isRed(lit)) continue;
            if (profile.lamp?.test(prop) && isGreen(lit)) continue;
            if (profile.lamp?.test(prop)) found.push(`${b.name} ${prop}: ${lit} (a lamp is green)`);
            else if (dark ? isWarmOrGreen(lit) : isRed(lit) || isGreen(lit)) found.push(`${b.name} ${prop}: ${lit}`);
          }
        }
        expect(found).toEqual([]);
      });

      it('gold is the brand gold, so a yes looks like a yes in every skin', () => {
        for (const b of own.filter((x) => /--yes:/.test(x.body))) {
          expect(/--yes:\s*#d9b779;/i.test(b.body), `${b.name} --yes`).toBe(true);
        }
      });
    });
  }

  /*
   * A skin's signature parts may only spend the meanings where they belong:
   * the lamp on a working light, gold on Approve, red and amber on what is
   * broken or risky. Checked by selector, so a rule that lights "Waiting"
   * green, or paints a primary button gold, fails here.
   */
  it("a skin's parts light green only for working, gold only on Approve, and never red or amber", () => {
    const offenders: string[] = [];
    for (const skin of SKINS) {
      if (skin.id === 'lobstack') continue;
      const parts = join(SRC, `skins/${skin.id}/parts.css`);
      let css = '';
      try {
        css = readFileSync(parts, 'utf8');
      } catch {
        continue; // a skin may be tokens only
      }
      for (const { selector, body } of rules(css)) {
        const each = selector.split(',').map((x) => x.trim());
        if (/var\(--led-live/.test(body) && !each.every((x) => /working|running|queued/.test(x))) offenders.push(`${skin.id}: green on ${selector}`);
        if (/var\(--yes/.test(body) && !each.every((x) => /btn--yes/.test(x))) offenders.push(`${skin.id}: gold on ${selector}`);
        if (/var\(--(danger|warn)/.test(body)) offenders.push(`${skin.id}: red or amber restyled on ${selector}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the check can fail', () => {
    const bad = rules(':root .pip--needs_you { background: var(--led-live); } :root .btn--primary { background: var(--yes); }');
    expect(bad.filter((r) => /var\(--led-live/.test(r.body) && !/working/.test(r.selector))).toHaveLength(1);
    expect(bad.filter((r) => /var\(--yes/.test(r.body) && !/btn--yes/.test(r.selector))).toHaveLength(1);
    expect(isGreen('#5fe08a')).toBe(true);
    expect(isGreen('#d9b779')).toBe(false);
  });
});
