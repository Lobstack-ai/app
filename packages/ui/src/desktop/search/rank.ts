/** What the search box shows, and in what order. Plain functions over plain rows, so every rule is tested. */

export const FILTERS = ['All', 'Files', 'Mail', 'Calendar', 'Receipts', 'Agents', 'Apps', 'Settings'] as const;
export type Filter = (typeof FILTERS)[number];
export type Group = Exclude<Filter, 'All'> | 'Answer';
/** Groups in the design's order: apps come before the Store's, and an answer before everything. */
const ORDER: readonly Group[] = ['Answer', 'Apps', 'Files', 'Mail', 'Calendar', 'Receipts', 'Agents', 'Settings'];

export interface Found {
  id: string;
  group: Group;
  name: string;
  note: string;
  /** Only its description has the words, not its name. */
  weak?: boolean;
}

const SMALL = new Set('a an the and or of to in on for is are do we i my me you what when who how why which this that it with from find show can'.split(' '));
export const wordsOf = (q: string): string[] =>
  q
    .toLowerCase()
    .split(/[^\p{L}\p{N}.$]+/u)
    .filter((w) => w.length > 1 && !SMALL.has(w));
/** Everything typed, or every word of it that matters. */
export function says(text: string | null | undefined, q: string): boolean {
  const v = (text ?? '').toLowerCase();
  const whole = q.trim().toLowerCase();
  const words = wordsOf(q);
  return whole.length > 0 && (v.includes(whole) || (words.length > 0 && words.every((w) => v.includes(w))));
}

export const counts = (all: readonly Found[]): Record<Filter, number> => Object.fromEntries(FILTERS.map((f) => [f, f === 'All' ? all.length : all.filter((r) => r.group === f).length])) as Record<Filter, number>;

/** Under All, the first four of each kind; under one kind, all of it. */
export function shownOf<T extends Found>(all: readonly T[], filter: Filter): T[] {
  if (filter !== 'All') return all.filter((r) => r.group === filter).slice(0, 50);
  /* Apps go last when it is only what the Store says about them that matched. */
  const apps = all.filter((r) => r.group === 'Apps');
  const order = apps.length > 0 && apps.every((r) => r.weak) ? [...ORDER.filter((g) => g !== 'Apps'), 'Apps' as const] : ORDER;
  return order.flatMap((g) => all.filter((r) => r.group === g).slice(0, 4));
}

/** Reads like a job or a question, so asking comes first; a name comes last. */
export const isQuestion = (q: string): boolean => /\?$|^(what|when|who|how|why|which|can|is|are|did)\b/i.test(q.trim());
export const readsLikeAJob = (q: string): boolean =>
  isQuestion(q) || (/^(pay|send|email|find|book|draft|write|reply|schedule|compare|check|prepare|remind|post|fix|review|look|sort|tell|get|cancel|invite|about)\b.+/i.test(q.trim()) && q.trim().split(/\s+/).length > 2);

export type Making = { what: 'agent' | 'workspace'; about: string };
const big = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : '');
/** "Make an agent that…", "new workspace for Acme". */
export function making(q: string): Making | null {
  const w = /^\s*(?:make|create|start|open|add)?\s*(?:me\s+)?(?:an?\s+)?(?:new\s+)?workspace\b\s*(?:for|called|named)?\s*(.*)$/i.exec(q);
  if (w) return { what: 'workspace', about: big(w[1]!.trim()) };
  const a = /^\s*(?:make|create|build|add)\s+(?:me\s+)?(?:an?\s+)?(?:new\s+)?agent\b\s*(?:that|to|which|for)?\s*(.*)$/i.exec(q);
  return a ? { what: 'agent', about: big(a[1]!.trim()) } : null;
}

/** Asking an agent goes first when it reads like a job, or there is nothing else; otherwise last. An answer needs nobody. */
export function withAsk<T extends Found>(rows: readonly T[], ask: T | null, first: boolean): T[] {
  if (!ask || rows.some((r) => r.group === 'Answer')) return [...rows];
  return first || rows.length === 0 ? [ask, ...rows] : [...rows, ask];
}
