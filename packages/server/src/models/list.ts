/**
 * What models there are, with their real names, prices and sizes, from
 * models.dev: an open list the makers' own pages feed. Read once a night and
 * when the person presses Check Now, kept in the data folder, with a small
 * copy in the app for a computer that has never been online. Nothing here is
 * written by us: a price nobody publishes stays null.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { modelKey } from '@harness/core';
import { log } from '../logger.js';
import bundled from './bundled.json';

export const MODELS_DEV_URL = 'https://models.dev/api.json';
const DAY_MS = 24 * 60 * 60_000;

export interface ListedModel {
  id: string;
  name: string;
  /** Its maker's own line about it, shortened. */
  note: string;
  family: string;
  /** YYYY-MM-DD. */
  released: string;
  inUsd: number | null;
  outUsd: number | null;
  ctx: number | null;
  beta: boolean;
}

/** Which of models.dev's sellers is each maker, and what its own models are called there. */
const SELLERS: Readonly<Record<string, { seller: string; own: RegExp; name?: string }>> = {
  anthropic: { seller: 'anthropic', own: /^claude-/ },
  openai: { seller: 'openai', own: /^(?:gpt|o\d|codex)/ },
  google: { seller: 'google', own: /^gemini-/ },
  xai: { seller: 'xai', own: /^grok-/ },
  /* What its plan has, under the plan's own names. */
  kimi: { seller: 'kimi-code-plan-global', own: /^k/, name: 'Kimi' },
  mistral: { seller: 'mistral', own: /^(?:mistral|codestral|devstral|magistral)-/ },
  openrouter: { seller: 'openrouter', own: /\// },
};

export interface ModelList {
  /** When it was read, ISO. Null for the copy that came with the app. */
  at: string | null;
  from: string;
  makers: Record<string, { name: string; models: ListedModel[] }>;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

/** "Claude model for demanding reasoning and very long jobs" as a few words: "Demanding reasoning and very long jobs". */
export function shortNote(description: string): string {
  let s = description.trim().replace(/\s+/g, ' ');
  const stop = s.search(/[.;](?:\s|$)/);
  if (stop > 0) s = s.slice(0, stop);
  s = s.replace(/^.{0,70}?\b(?:models?|MoE),?\s(?:engineered\s|made\s|built\s|designed\s)?(?:for|balancing)\s+/i, '');
  if (s.length > 72) {
    const cut = Math.max(s.lastIndexOf(', ', 72), s.lastIndexOf(' and ', 72));
    s = s.slice(0, cut > 24 ? cut : s.lastIndexOf(' ', 72)).replace(/,$/, '');
  }
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** models.dev's answer, cut down to what the screens and the resolver read. Null when it isn't one. */
export function readModelsDev(body: unknown, at: string): ModelList | null {
  if (!body || typeof body !== 'object') return null;
  const makers: ModelList['makers'] = {};
  for (const [maker, { seller, own, name }] of Object.entries(SELLERS)) {
    const s = (body as Record<string, unknown>)[seller] as { name?: unknown; models?: Record<string, Record<string, unknown>> } | undefined;
    if (!s?.models || typeof s.models !== 'object') continue;
    const models: ListedModel[] = [];
    for (const m of Object.values(s.models)) {
      const id = str(m['id'], 190);
      const status = m['status'];
      const says = (m['modalities'] as { output?: unknown } | undefined)?.output;
      /* Agents work with tools and answer in words. */
      if (!id || !own.test(id) || m['tool_call'] !== true || status === 'deprecated') continue;
      if (Array.isArray(says) && (says.length !== 1 || says[0] !== 'text')) continue;
      const cost = (m['cost'] ?? {}) as Record<string, unknown>;
      const limit = (m['limit'] ?? {}) as Record<string, unknown>;
      models.push({
        id,
        name: str(m['name'], 80) || id,
        note: shortNote(str(m['description'], 400)),
        family: str(m['family'], 60),
        released: str(m['release_date'], 10),
        inUsd: num(cost['input']),
        outUsd: num(cost['output']),
        ctx: num(limit['context']) || null,
        beta: status === 'beta' || status === 'alpha',
      });
    }
    if (models.length) makers[maker] = { name: name ?? (str(s.name, 40) || maker), models };
  }
  return Object.keys(makers).length ? { at, from: 'models.dev', makers } : null;
}

/** Its line of models, without the number: `gemini-4-neon` and a later `gemini-5-neon` are one. */
const lineOf = (m: ListedModel): string => m.id.replace(/(?:^|-)\d+(?:[.-]\d+)*(?=-|$)/g, '');

/**
 * The handful worth showing for a maker: the newest of each line that came
 * out lately, dearest first. An alias ("-latest") or a special edition (its
 * name is another model's with something added) isn't a model of its own.
 */
export function worthShowing(models: readonly ListedModel[], now = Date.now(), days = 240): ListedModel[] {
  const since = new Date(now - days * DAY_MS).toISOString().slice(0, 10);
  const real = models.filter((m) => !/-(?:latest|preview)$/.test(m.id) && !models.some((o) => o !== m && m.name.startsWith(`${o.name} `)));
  const newest = new Map<string, ListedModel>();
  for (const m of real) {
    const line = lineOf(m);
    const had = newest.get(line);
    if (!had || m.released > had.released) newest.set(line, m);
  }
  /* "GPT-5.6" beside GPT-6.2 Sol and its siblings is the line from before they had names. */
  const bare = (line: string): boolean => !line.includes('-') && [...newest.keys()].some((o) => o.startsWith(`${line}-`) && newest.get(o)!.released > newest.get(line)!.released);
  const all = [...newest.entries()].filter(([line]) => !bare(line)).map(([, m]) => m).sort((a, b) => b.released.localeCompare(a.released));
  const lately = all.filter((m) => m.released >= since);
  return (lately.length ? lately : all.slice(0, 3)).slice(0, 7).sort((a, b) => (b.outUsd ?? 0) - (a.outUsd ?? 0) || b.released.localeCompare(a.released));
}

/** What a maker's agents use until somebody picks: its everyday model, the best that isn't priced for the hardest work. */
export function everyday(shown: readonly ListedModel[]): ListedModel | undefined {
  const steady = shown.filter((m) => !m.beta);
  const from = steady.length ? steady : shown;
  return from.find((m) => m.outUsd !== null && m.outUsd <= 10) ?? from[from.length - 1];
}

export interface ModelsListOptions {
  /** Where it is kept. Null: in memory only. */
  file: string | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** False: never goes online (tests, and "only on this computer"). */
  online?: () => boolean;
  /** Handed the whole answer too, for the catalog (catalog.ts). */
  whole?: (body: unknown, at: string) => void;
}

export class ModelsList {
  private list: ModelList = bundled as ModelList;
  private reading: Promise<boolean> | null = null;
  private lastTry = 0;

  constructor(private readonly opts: ModelsListOptions) {
    if (!opts.file || !existsSync(opts.file)) return;
    try {
      const kept = JSON.parse(readFileSync(opts.file, 'utf8')) as ModelList;
      if (kept && typeof kept === 'object' && kept.makers && Object.keys(kept.makers).length) this.list = kept;
    } catch {
      /* damaged: the copy in the app, and the next read replaces it */
    }
  }

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  get current(): ModelList {
    return this.list;
  }

  maker(id: string): { name: string; models: ListedModel[] } | undefined {
    return this.list.makers[id];
  }

  /** A model by any seller's spelling of it. */
  find(maker: string, model: string): ListedModel | undefined {
    const key = modelKey(model);
    const all = this.maker(maker)?.models ?? [];
    return all.find((m) => m.id === model) ?? all.find((m) => modelKey(m.id) === key);
  }

  /** Older than a day, and not tried in the last hour. */
  get stale(): boolean {
    const at = this.list.at ? Date.parse(this.list.at) : 0;
    return this.now() - at > DAY_MS && this.now() - this.lastTry > 60 * 60_000;
  }

  /** Read it again. False when it could not be read; what was there stays. */
  refresh(): Promise<boolean> {
    if (this.opts.online && !this.opts.online()) return Promise.resolve(false);
    this.reading ??= this.read().finally(() => (this.reading = null));
    return this.reading;
  }

  private async read(): Promise<boolean> {
    this.lastTry = this.now();
    try {
      const res = await (this.opts.fetchImpl ?? fetch)(MODELS_DEV_URL, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`models.dev answered ${res.status}`);
      const body: unknown = await res.json();
      const at = new Date(this.now()).toISOString();
      const next = readModelsDev(body, at);
      if (!next) throw new Error('models.dev sent something else');
      this.opts.whole?.(body, at);
      this.list = next;
      if (this.opts.file) {
        mkdirSync(dirname(this.opts.file), { recursive: true });
        writeFileSync(`${this.opts.file}.part`, JSON.stringify(next));
        renameSync(`${this.opts.file}.part`, this.opts.file);
      }
      return true;
    } catch (err) {
      log().warn('models', 'the list of models could not be read; the last one stays', { err });
      return false;
    }
  }
}
