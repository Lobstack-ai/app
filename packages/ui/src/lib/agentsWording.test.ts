import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * They are agents. Nothing a person reads in this app calls them bots.
 *
 * Brandon's call, 2026-10-14, and #194 did the rename. This holds it: every
 * string in the UI that a person could read -- labels, headings, empty states,
 * toasts, aria-labels, titles, placeholders, the sample data `?fixtures=1`
 * shows -- is checked for /\bbots?\b/i, and the only ones allowed are below,
 * each with its reason.
 *
 * What is NOT a reading string, and so not checked:
 *   - identifiers: `kind: 'bot'`, `'bot.update'`, `botId`, class names like
 *     `msg--bot`, `var(--bot-3)`, table and column names, API fields. A bare
 *     lower-case word with no space is an identifier; a capitalised one
 *     ("Bots") or one in JSX text or a visible attribute is not.
 *   - comments, tests, and the dated RELEASE_NOTES files (outside this package).
 *
 * Parsed with the TypeScript compiler rather than grepped, so a comment that
 * says "bot" does not count and a string split over lines still does.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));
const WORD = /\bbots?\b/i;

/** Attributes whose value is read by a person or a screen reader. */
const VISIBLE_ATTRS = new Set(['aria-label', 'aria-description', 'title', 'placeholder', 'alt', 'label']);

/**
 * Parts of a string that are allowed to contain the word, removed before the
 * check. Each is a platform term or a machine token, never our product noun.
 */
const ALLOWED_PARTS: Array<{ re: RegExp; why: string }> = [
  { re: /\{\{\s*bot\s*\}\}/gi, why: 'a template variable a trigger fills in ({{bot}}); the person sees the agent’s name' },
  { re: /"bots?"\s*:/gi, why: 'a JSON field name inside a sample log line' },
  { re: /[\w.-]*[-_.]bots?\b[\w.-]*|\bbots?[-_.][\w.-]*/gi, why: 'an identifier, class name, CSS variable, RPC name or host' },
  { re: /\bbot tokens?\b/gi, why: 'Slack’s and Telegram’s own name for the credential' },
];

/**
 * Whole files that are about somebody else's bot. Telegram calls the thing you
 * make in @BotFather a bot, and the setup steps have to use its word.
 */
const ALLOWED_FILES: Record<string, string> = {
  'views/PhoneApprovals.tsx': 'Telegram approvals: the Telegram bot you make in @BotFather',
  'client/fixtures/catalog.ts': 'a verbatim copy of server catalogue entries: a Discord or Telegram bot is the vendor’s own thing',
};

/** Single strings, by file and exact text, that are someone else's bot. */
const ALLOWED_STRINGS: Array<{ file: string; text: string; why: string }> = [
  {
    file: 'client/fixtures.ts',
    text: 'Your private chat with the bot',
    why: 'sample data for the Telegram pairing: the chat is with the person’s Telegram bot',
  },
];

function walk(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, ext, out);
    else if (ext.test(name)) out.push(path);
  }
  return out;
}

function offends(text: string): boolean {
  let t = text;
  for (const { re } of ALLOWED_PARTS) t = t.replace(re, ' ');
  return WORD.test(t);
}

/** The visible-attribute name a string sits in, if any. */
function attrName(node: ts.Node): string | null {
  // One side of a comparison is a value being tested, never shown:
  // `label: kind === 'bot' ? 'Delete agent' : ...`.
  const p = node.parent;
  if (p && ts.isBinaryExpression(p) && /^[!=]==?$/.test(p.operatorToken.getText())) return null;
  let n: ts.Node | undefined = node.parent;
  // Through a `{...}` expression container or a template.
  while (n && (ts.isJsxExpression(n) || ts.isTemplateExpression(n) || ts.isTemplateSpan(n) || ts.isParenthesizedExpression(n) || ts.isConditionalExpression(n) || ts.isBinaryExpression(n))) {
    n = n.parent;
  }
  if (n && ts.isJsxAttribute(n)) return n.name.getText();
  if (n && ts.isPropertyAssignment(n)) return n.name.getText().replace(/['"]/g, '');
  return null;
}

interface Hit {
  where: string;
  text: string;
}

function scanSource(file: string): Hit[] {
  const rel = file.slice(SRC.length).replace(/\\/g, '/');
  if (ALLOWED_FILES[rel]) return [];
  const src = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const hits: Hit[] = [];
  const visit = (node: ts.Node): void => {
    let text: string | null = null;
    let jsx = false;
    if (ts.isJsxText(node)) {
      text = node.text;
      jsx = true;
    } else if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      text = node.text;
    }
    if (text && WORD.test(text)) {
      const trimmed = text.trim();
      const prose = /\s/.test(trimmed);
      const capital = /\bB(?:ot|OT)S?\b/.test(trimmed);
      const attr = attrName(node);
      const visible = jsx || prose || capital || (attr !== null && VISIBLE_ATTRS.has(attr));
      const allowedExact = ALLOWED_STRINGS.some((a) => a.file === rel && a.text === trimmed);
      if (visible && !allowedExact && offends(trimmed)) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
        hits.push({ where: `${rel}:${line + 1}`, text: trimmed.slice(0, 160) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

describe('the UI says agents, not bots', () => {
  it('no string a person reads says "bot" or "bots"', () => {
    const files = walk(SRC, /\.tsx?$/).filter((f) => !/\.test\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThan(100);
    const hits = files.flatMap(scanSource);
    expect(hits).toEqual([]);
    // Reading every source file takes a busy machine more than the usual five seconds.
  }, 30_000);

  it('no stylesheet writes it with `content:`', () => {
    const hits: Hit[] = [];
    for (const f of walk(SRC, /\.css$/)) {
      const css = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of css.matchAll(/content:\s*(['"])(.*?)\1/g)) {
        if (offends(m[2]!)) hits.push({ where: f.slice(SRC.length), text: m[2]! });
      }
    }
    expect(hits).toEqual([]);
  });

  it('nor does the page shell', () => {
    const html = readFileSync(fileURLToPath(new URL('../../index.html', import.meta.url)), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ');
    expect(offends(text)).toBe(false);
  });

  /*
   * The check has to be able to fail, or it is not a check (lessons.md 31).
   * These are the shapes the rename actually had to fix, run through the same
   * scanner as the real files.
   */
  it('catches the shapes the rename fixed', () => {
    const probe = (code: string): number => {
      const sf = ts.createSourceFile('probe.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      let n = 0;
      const visit = (node: ts.Node): void => {
        const t = ts.isJsxText(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)
          ? (node as ts.LiteralLikeNode).text
          : null;
        if (t && WORD.test(t)) {
          const tr = t.trim();
          const attr = attrName(node);
          const visible = ts.isJsxText(node) || /\s/.test(tr) || /\bB(?:ot|OT)S?\b/.test(tr) || (attr !== null && VISIBLE_ATTRS.has(attr));
          if (visible && offends(tr)) n += 1;
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
      return n;
    };
    expect(probe('const a = <h2>Bots</h2>;')).toBe(1);
    expect(probe("const b = { id: 'bots', label: 'Bots' };")).toBe(1);
    expect(probe('const c = `${n} bots are working`;')).toBe(1);
    expect(probe('const d = <button aria-label="Remove bot" />;')).toBe(1);
    expect(probe("const e = <th>BOT</th>;")).toBe(1);
    expect(probe("const f = { label: 'All bots' };")).toBe(1);
    // and leaves identifiers alone
    expect(probe("const g = { kind: 'bot', rpc: 'bot.update', cls: 'msg--bot', hue: 'var(--bot-3)' };")).toBe(0);
    expect(probe("const h = { key: 'bot_token', label: 'Bot token' };")).toBe(0);
    expect(probe("const i = { label: t.kind === 'bot' ? 'Delete agent' : 'Delete channel' };")).toBe(0);
  });
});
