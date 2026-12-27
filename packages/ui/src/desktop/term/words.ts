/** Lobstack Shell's own language: plain words, tables, and filters after a `|`. Nothing here does anything. */

export type Tone = 'ok' | 'gold' | 'dim';
/** Something in a table. `dot`: an agent's state, in its color. */
export type Cell = string | { text: string; tone?: Tone; dot?: string };
export type Row = Record<string, Cell>;
export type Reply =
  | { rows: Row[]; cols?: string[] }
  | { text: string; tone?: 'err' | 'ok' | 'dim' }
  | { pre: string }
  /** Words with some of them marked: a command to type (`kw`), or a name (`b`). */
  | { lines: Array<{ dim?: boolean; parts: Array<string | { kw: string } | { b: string } | { dim: string }> }> };

export const err = (text: string): Reply => ({ text, tone: 'err' });
export const plain = (c: Cell | undefined): string => (c === undefined ? '' : typeof c === 'string' ? c : c.text);

/** Words, with what is in quotes kept as one. */
export function tokens(s: string): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(/["“]([^"”]*)["”]|(\S+)/g)) out.push(m[1] ?? m[2]!);
  return out;
}

/** `agents | where status == working`: what to run, and each filter after it. A `|` in quotes is only a letter. */
export function split(line: string): string[] {
  const out = [''];
  let quoted = false;
  for (const c of line) {
    if (/["“”]/.test(c)) quoted = !quoted;
    if (c === '|' && !quoted) out.push('');
    else out[out.length - 1] += c;
  }
  return out.map((x) => x.trim());
}

const FILTERS = 'Filters: where, select, sort, count, first';
export function pipe(res: Reply, seg: string): Reply {
  const [name = '', ...a] = tokens(seg);
  const f = name.toLowerCase();
  if (!('rows' in res)) return 'tone' in res && res.tone === 'err' ? res : err('Only tables can be filtered.');
  const cols = res.cols ?? Object.keys(res.rows[0] ?? {});
  /* A name with a space in it can be in quotes, or just written. */
  const col = (typed: string): string | undefined => cols.find((c) => c.toLowerCase() === typed.trim().toLowerCase());
  const missing = (typed: string): Reply => err(`There’s no column called ${typed || 'that'}. It has ${cols.join(', ')}`);
  switch (f) {
    case 'where': {
      const at = a.findIndex((x) => ['==', '=', '!=', 'contains'].includes(x));
      if (at < 1) return err('Try: where status == working');
      const k = col(a.slice(0, at).join(' '));
      if (!k) return res.rows.length ? missing(a.slice(0, at).join(' ')) : res;
      const want = a.slice(at + 1).join(' ').toLowerCase();
      const op = a[at];
      return { ...res, rows: res.rows.filter((r) => ((x) => (op === 'contains' ? x.includes(want) : op === '!=' ? x !== want : x === want))(plain(r[k]).toLowerCase())) };
    }
    case 'select': {
      const typed = seg.slice(6).split(',').map((s) => s.trim().replace(/^["“]|["”]$/g, '')).filter(Boolean);
      if (!typed.length) return err('Try: select time, did');
      const keep = typed.map(col);
      const no = keep.indexOf(undefined);
      if (no >= 0 && res.rows.length) return missing(typed[no]!);
      return { rows: res.rows.map((r) => Object.fromEntries(keep.map((c) => [c!, r[c!] ?? '']))), cols: keep as string[] };
    }
    case 'sort': {
      const k = col(a.join(' '));
      if (!k) return res.rows.length ? missing(a.join(' ')) : res;
      return { ...res, rows: [...res.rows].sort((x, y) => plain(x[k]).localeCompare(plain(y[k]), undefined, { numeric: true })) };
    }
    case 'count':
      return { text: String(res.rows.length) };
    case 'first':
      return { ...res, rows: res.rows.slice(0, Math.max(1, Number.parseInt(a[0] ?? '1', 10) || 1)) };
    default:
      return err(FILTERS);
  }
}

/* ---------------------------- finishing what is typed ---------------------------- */

export const COMMANDS = ['help', 'astac', 'ask', 'agents', 'receipts', 'waiting', 'approve', 'decline', 'pause', 'resume', 'rules', 'models', 'use', 'pay', 'open', 'theme', 'lock', 'work', 'clear', 'history', 'whoami', 'date', 'env', 'phone', 'ls', 'cd', 'pwd', 'share', 'wifi', 'bluetooth', 'store', 'watch'] as const;
export const PLACES = ['files', 'browser', 'mail', 'calendar', 'settings', 'lobstack', 'work', 'receipts', 'agents', 'store', 'wallet', 'code'] as const;

/** What could come next, from what is on this computer now. */
export interface Known {
  agents: readonly string[];
  models: readonly string[];
  /** The project's Astac files. */
  programs: readonly string[];
  /** What is in the folder it stands in. */
  here: readonly string[];
}
function pool(parts: readonly string[], k: Known): readonly string[] {
  const c = parts[0]!.toLowerCase();
  if (parts.length === 1) return COMMANDS;
  switch (c) {
    case 'astac':
      return parts.length === 2 ? ['check', 'run', 'test', 'ls', 'open'] : parts.length === 3 ? k.programs : ['--yes', '--no'];
    case 'open':
      return PLACES;
    case 'theme':
      return ['light', 'dark', 'system'];
    case 'wifi':
    case 'bluetooth':
      return ['on', 'off'];
    case 'use':
      return k.models;
    case 'store':
      return ['search', 'installed', 'open'];
    case 'ls':
    case 'cd':
      return k.here;
    case 'share':
      return parts.length === 2 ? k.here : parts.length === 3 ? ['with'] : k.agents;
    case 'ask':
    case 'agents':
      return k.agents;
    case 'pause':
    case 'resume':
      return [...k.agents, 'all'];
    case 'receipts':
      return ['today', '--by', ...k.agents];
    default:
      return [...k.agents, 'today', '--by', 'all'];
  }
}
export function matches(v: string, k: Known): string[] {
  const parts = v.split(' ');
  const last = parts.at(-1)!.toLowerCase();
  return pool(parts, k).filter((c) => c.toLowerCase().startsWith(last));
}
/** The rest of the line, in gray after the cursor: something typed before, or the first word that fits. */
export function suggest(v: string, history: readonly string[], k: Known): string {
  if (!v) return '';
  const h = [...history].reverse().find((x) => x.startsWith(v) && x !== v);
  if (h) return h.slice(v.length);
  const last = v.split(' ').at(-1)!;
  if (!last) return '';
  return matches(v, k).find((c) => c.length > last.length)?.slice(last.length) ?? '';
}

/* ---------------------------- paths ---------------------------- */

/** A path as typed, from where the shell stands. `~` is the person's home; Windows' own slashes work too. */
export function resolve(typed: string | undefined, cwd: string, home: string): string {
  const sep = home.includes('\\') ? '\\' : '/';
  const t = (typed ?? '').trim();
  if (!t || t === '.') return cwd;
  const from = t === '~' || /^~[\\/]/.test(t) ? home + t.slice(1) : /^([A-Za-z]:|[\\/])/.test(t) ? t : `${cwd}${sep}${t}`;
  const lead = /^[A-Za-z]:/.exec(from)?.[0] ?? '';
  const out: string[] = [];
  for (const s of from.slice(lead.length).split(sep === '\\' ? /[\\/]+/ : /\/+/)) {
    if (s === '..') out.pop();
    else if (s && s !== '.') out.push(s);
  }
  return lead + sep + out.join(sep);
}
export const homely = (path: string, home: string): string => (path === home ? '~' : path.startsWith(home) && /[\\/]/.test(path[home.length] ?? '') ? `~${path.slice(home.length)}` : path);

export function sizeOf(n: number | null): string {
  if (n === null) return '';
  return n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`;
}
