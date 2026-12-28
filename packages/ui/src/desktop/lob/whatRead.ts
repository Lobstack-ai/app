import type { ToolCall } from '@harness/core';

/**
 * What a step read, as small chips under it: the pages, files, emails and
 * events. Taken from the call itself, so nothing here is guessed: a result
 * that doesn't say has no chips.
 */
export interface ReadThing {
  kind: 'web' | 'file' | 'mail' | 'event';
  text: string;
  /** All of it, for the tooltip. */
  full: string;
  url?: string;
  path?: string;
}

const cut = (s: string): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > 34 ? `${t.slice(0, 32).trimEnd()}…` : t;
};
const parse = (json: string | null): unknown => {
  if (!json) return null;
  try {
    let v: unknown = JSON.parse(json);
    // A connector answers in text, which is often JSON itself.
    if (typeof v === 'string' && /^\s*[[{]/.test(v)) v = JSON.parse(v);
    return v;
  } catch {
    return null;
  }
};
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const host = (url: string): string => {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.host.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
};
const base = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** One thing out of a result's row, when it says enough to name it. */
function thingOf(o: Record<string, unknown>): ReadThing | null {
  const url = str(o.url) || str(o.link) || str(o.href);
  const from = str(o.from) || str((o.sender as Record<string, unknown> | undefined)?.name) || str(o.sender);
  const subject = str(o.subject);
  if (subject) {
    const who = from.replace(/\s*<[^>]+>\s*$/, '').replace(/^"|"$/g, '');
    const full = who ? `${who}: ${subject}` : subject;
    return { kind: 'mail', text: cut(full), full };
  }
  const start = o.start ?? o.startsAt ?? o.start_time;
  const title = str(o.title) || str(o.summary) || str(o.name);
  if (start && title) return { kind: 'event', text: cut(title), full: title };
  if (host(url)) return { kind: 'web', text: cut(title || host(url)), full: title || url, url };
  const path = str(o.path) || str(o.file) || str(o.filename);
  if (path) return { kind: 'file', text: cut(base(path)), full: path, path };
  return null;
}

function rows(v: unknown, depth = 0): Record<string, unknown>[] {
  if (!v || typeof v !== 'object' || depth > 3) return [];
  if (Array.isArray(v)) return v.flatMap((x) => (x && typeof x === 'object' && !Array.isArray(x) ? [x as Record<string, unknown>] : []));
  return Object.values(v).flatMap((x) => rows(x, depth + 1));
}

export function whatRead(call: ToolCall | undefined): ReadThing[] {
  if (!call || call.ok === false) return [];
  const args = parse(call.argsJson) as Record<string, unknown> | null;
  const out: ReadThing[] = [];
  const seen = new Set<string>();
  const add = (t: ReadThing | null): void => {
    const key = t ? `${t.kind}:${t.url ?? t.full}` : '';
    if (!t || seen.has(key) || out.length >= 24) return;
    seen.add(key);
    out.push(t);
  };
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    const path = str(args.path) || str(args.file) || str(args.file_path) || str(args.filename);
    const url = str(args.url);
    if (host(url)) add({ kind: 'web', text: cut(host(url)), full: url, url });
    else if (path && path !== '.' && path !== '/') add({ kind: 'file', text: cut(base(path)), full: path, path });
  }
  for (const r of rows(parse(call.resultJson))) add(thingOf(r));
  return out;
}

/** "Worked for 1 min 14 s" */
export function took(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s} second${s === 1 ? '' : 's'}` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
}
/** "14s", "1m 14s" while it works. */
export function clockOf(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
