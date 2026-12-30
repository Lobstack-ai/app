/**
 * The Astac agents and packages in the Store. Their programs come with
 * LobstackOS (packages/server/astac), for anybody to read and change.
 *
 * Some have a few blanks (`{{signed}}`), filled in with what the person typed
 * BEFORE the program is checked. So the card they say yes to is written from
 * the program that will really run, and nothing typed in a blank may close a
 * quote or open a brace: a name can never become code.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { astac } from '@harness/runtime';
import { ASTAC_PACKAGES } from './astacPackages.js';

/** The books that come with one go in its own folder, and nowhere else. */
const BOOK = /^(cookbook|skillbook)\/[a-z0-9][a-z0-9-]{0,60}\.(astc|md)$/;

export class PackageRefused extends Error {}
interface Setting {
  id: string;
  ask: string;
  kind: string;
  default: string;
  min?: number;
  max?: number;
}
export interface AstacPackage {
  version: string;
  settings: Setting[];
  program: string;
  files: Record<string, string>;
}
export function packageOf(id: string): AstacPackage {
  const found = Object.hasOwn(ASTAC_PACKAGES, id) ? ASTAC_PACKAGES[id] : undefined;
  if (!found) throw new PackageRefused('There’s no package by that name.');
  return found;
}
/** What goes in a project: a package where programs look for it, or a folder of programs. */
export const filesOf = (id: string, pack: AstacPackage): Array<{ file: string; text: string }> => (pack.program ? [{ file: `packages/${id}@${pack.version}.astc`, text: pack.program }] : Object.entries(pack.files).map(([file, text]) => ({ file, text })));

/** The shared parts that come with LobstackOS, where the language looks for them. */
export const SHELF: ReadonlyArray<astac.StateFile> = Object.entries(ASTAC_PACKAGES)
  .filter(([, p]) => p.program.startsWith('package "'))
  .map(([id, p]) => [`${astac.PACKAGES}${id}@${p.version}.astc`, p.program]);

const bad = (s: Setting, why: string): never => {
  throw new PackageRefused(`${String(s.ask ?? s.id).replace(/[?.]$/, '')}: ${why}`);
};
/** What was typed, as the program can hold it. */
function value(s: Setting, typed: string): string {
  const v = typed.trim();
  if (!v) return bad(s, 'fill this in');
  if (/["\\{}`\p{Cc}\u2028\u2029]/u.test(v)) return bad(s, 'leave out quotes, backslashes, braces and new lines');
  switch (s.kind) {
    case 'number': {
      const n = Number(v);
      const [min, max] = [s.min ?? 0, s.max ?? 1_000_000];
      return /^\d+$/.test(v) && n >= min && n <= max ? String(n) : bad(s, `a whole number from ${min} to ${max}`);
    }
    case 'money': {
      const m = /^\$?\s*(\d{1,3}(?:,?\d{3})*)(\.\d{2})?$/.exec(v);
      const whole = Number(m?.[1]?.replace(/,/g, '') ?? 0);
      return m && whole > 0 && whole <= 1_000_000 ? `$${whole.toLocaleString('en-US')}${m[2] ?? ''}` : bad(s, 'an amount in dollars, like $500');
    }
    case 'page': {
      const text = /^https?:\/\//i.test(v) ? v : `https://${v}`;
      const url = URL.canParse(text) ? new URL(text) : null;
      if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/i.test(url.hostname)) return bad(s, 'a page that starts with https://');
      return url.href.replace(/["\\{}`]/g, encodeURIComponent);
    }
    case 'command':
      return v.length <= 160 ? v : bad(s, 'keep it under 160 letters');
    case 'text':
      return v.length <= 80 ? v : bad(s, 'keep it under 80 letters');
    default:
      throw new PackageRefused('This package needs a newer LobstackOS.');
  }
}

/** The whole program, with the person's own answers in it. */
export function filled(pack: Pick<AstacPackage, 'program' | 'settings'>, typed: Record<string, unknown> = {}): string {
  const v: Record<string, string> = {};
  for (const s of pack.settings) v[s.id] = value(s, typeof typed[s.id] === 'string' ? (typed[s.id] as string) : String(s.default ?? ''));
  /* A page it may open is one website: where that page is. */
  for (const s of pack.settings) if (s.kind === 'page') v['site'] = new URL(v[s.id]!).host;
  return pack.program.replace(/\{\{([a-z]+)\}\}/g, (_all, k: string) => {
    if (!Object.hasOwn(v, k)) throw new PackageRefused('This package needs a newer LobstackOS.');
    return v[k]!;
  });
}

/** Its cookbook and skillbook, in the agent's own folder. A page the person changed stays as they left it. */
export function putBooks(folder: string, files: Record<string, string>): number {
  let n = 0;
  for (const [name, text] of Object.entries(files)) {
    if (!BOOK.test(name)) continue;
    const at = join(folder, ...name.split('/'));
    if (existsSync(at)) continue;
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
    n++;
  }
  return n;
}
