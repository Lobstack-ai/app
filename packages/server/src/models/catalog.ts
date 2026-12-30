/**
 * Every model models.dev knows: who made it, who sells it, for how much.
 *
 * The picker shows a handful (list.ts). This is the whole shelf, for the Store
 * and for searching. It is read from the same answer, once a night, and kept
 * in the data folder; a copy comes with the app for a computer that has never
 * been online. A price nobody publishes stays null.
 *
 * WHERE A KEY MAY GO. A person can add a key for any seller here that speaks
 * the usual wire. The address it is sent to is the one in the copy that came
 * with the app (`addressOf`), never one from the nightly list: whoever changed
 * an address in that list would otherwise be handed people's keys.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { modelKey, type CatalogFilter, type CatalogModel, type CatalogOffer, type CatalogPage, type CatalogSort } from '@harness/core';
import { log } from '../logger.js';
import { CATALOG_GZ } from './catalogData.js';
import { shortNote } from './list.js';

/** One seller's row for one model, in the order kept on disk. */
type Offer = [seller: string, model: string, inUsd: number | null, outUsd: number | null];
interface Kept {
  id: string;
  name: string;
  /** Its maker's id. Empty when nobody says. */
  by: string;
  note: string;
  out: string;
  ctx: number | null;
  /** tools, thinks (r), sees, hears, watches (v), open weights: one letter each. */
  f: string;
  /** What it gives back when that isn't words: image, audio, video. */
  gives: string;
  at: Offer[];
}
export interface Catalog {
  at: string | null;
  sellers: Record<string, { name: string; doc: string; api: string | null }>;
  makers: Record<string, string>;
  models: Kept[];
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
export const SELLER_ID = /^[a-z0-9][a-z0-9.-]{0,60}$/;

/** Sellers models.dev names by their own library, whose usual wire is at a documented address. */
const KNOWN: Readonly<Record<string, string>> = {
  groq: 'https://api.groq.com/openai/v1',
  togetherai: 'https://api.together.xyz/v1',
  deepinfra: 'https://api.deepinfra.com/v1/openai',
  cerebras: 'https://api.cerebras.ai/v1',
  perplexity: 'https://api.perplexity.ai',
  /* models.dev gives its Anthropic address; this is the OpenAI one (platform.minimax.io/docs, 2026-12-29). */
  'minimax-coding-plan': 'https://api.minimax.io/v1',
};

/** An address a key could be sent to: https, a real host, nothing to fill in. */
export function safeAddress(v: unknown): string | null {
  const s = str(v, 300);
  if (!s || /[${}\s]/.test(s)) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || (u.port && u.port !== '443')) return null;
    if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname)) return null;
    return s.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/** models.dev's answer as one row for each model, however many sell it. Null when it isn't one. */
export function readCatalog(body: unknown, at: string | null, makers: Record<string, string>): Catalog | null {
  if (!body || typeof body !== 'object') return null;
  const sellers: Catalog['sellers'] = {};
  const rows = new Map<string, Kept>();
  for (const [id, raw] of Object.entries(body as Record<string, unknown>)) {
    const s = raw as { name?: unknown; doc?: unknown; api?: unknown; npm?: unknown; models?: Record<string, Record<string, unknown>> } | null;
    if (!SELLER_ID.test(id) || !s?.models || typeof s.models !== 'object') continue;
    sellers[id] = { name: str(s.name, 60) || id, doc: safeAddress(s.doc) ?? '', api: KNOWN[id] ?? (s.npm === '@ai-sdk/openai-compatible' ? safeAddress(s.api) : null) };
    for (const m of Object.values(s.models)) {
      const model = str(m['id'], 190);
      if (!model || m['status'] === 'deprecated') continue;
      const canonical = str(m['canonical_model_id'], 190).toLowerCase();
      /* A date on the end is the same model: one row, not two. */
      const key = canonical.includes('/') ? `${canonical.slice(0, canonical.indexOf('/'))}/${modelKey(canonical)}` : `${id}/${modelKey(model)}`;
      const gives = list((m['modalities'] as { output?: unknown } | undefined)?.output);
      const takes = list((m['modalities'] as { input?: unknown } | undefined)?.input);
      const cost = (m['cost'] ?? {}) as Record<string, unknown>;
      const ctx = num(((m['limit'] ?? {}) as Record<string, unknown>)['context']) || null;
      const f = `${m['tool_call'] === true ? 't' : ''}${m['reasoning'] === true ? 'r' : ''}${takes.includes('image') ? 's' : ''}${takes.includes('audio') ? 'h' : ''}${takes.includes('video') ? 'v' : ''}${m['open_weights'] === true ? 'o' : ''}`;
      let row = rows.get(key);
      if (!row) {
        const by = key.slice(0, key.indexOf('/'));
        rows.set(key, (row = { id: key, name: str(m['name'], 80) || model, by, note: shortNote(str(m['description'], 400)), out: str(m['release_date'], 10), ctx, f, gives: gives.find((g) => g !== 'text') ?? '', at: [] }));
      } else {
        /* The maker's own shop says it best. */
        if (id === row.by) Object.assign(row, { name: str(m['name'], 80) || row.name, note: shortNote(str(m['description'], 400)) || row.note });
        for (const c of f) if (!row.f.includes(c)) row.f += c;
        if (ctx && (!row.ctx || ctx > row.ctx)) row.ctx = ctx;
        const day = str(m['release_date'], 10);
        if (day && (!row.out || day < row.out)) row.out = day;
      }
      row.at.push([id, model, num(cost['input']), num(cost['output'])]);
    }
  }
  if (!rows.size) return null;
  /* A company that lists everything at nothing sells a plan, or hasn't said. That isn't free. */
  const charges = new Set<string>();
  for (const r of rows.values()) for (const [id, , i, o] of r.at) if (i || o) charges.add(id);
  for (const r of rows.values()) for (const x of r.at) if (!charges.has(x[0])) x[2] = x[3] = null;
  const named: Record<string, string> = {};
  for (const r of rows.values()) named[r.by] = makers[r.by] ?? sellers[r.by]?.name ?? pretty(r.by);
  return { at, sellers, makers: named, models: [...rows.values()] };
}
const pretty = (id: string): string => id.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

let shipped: Catalog | null = null;
/** The copy that came with the app. */
export const shippedCatalog = (): Catalog => (shipped ??= JSON.parse(gunzipSync(Buffer.from(CATALOG_GZ, 'base64')).toString('utf8')) as Catalog);

/** Where a seller's key is sent. Null: Lobstack can't use a key there. */
export const addressOf = (seller: string): string | null => (Object.hasOwn(shippedCatalog().sellers, seller) ? KNOWN[seller] ?? shippedCatalog().sellers[seller]!.api : null);

const FLAG: Readonly<Record<CatalogFilter, (m: Kept) => boolean>> = {
  tools: (m) => m.f.includes('t'),
  thinks: (m) => m.f.includes('r'),
  sees: (m) => m.f.includes('s'),
  hears: (m) => m.f.includes('h'),
  watches: (m) => m.f.includes('v'),
  open: (m) => m.f.includes('o'),
  free: (m) => m.at.some(([, , i, o]) => i === 0 && o === 0),
  makes: (m) => m.gives !== '',
};
/**
 * Big companies whose shops people know by name. Hundreds of small ones resell
 * other people's models, often for less than the maker asks, and everything an
 * agent sends goes through them. So the lowest price is never what comes first:
 * the maker does, then these, then the rest.
 */
const KNOWN_SHOPS = new Set(
  ('openrouter groq togetherai fireworks-ai amazon-bedrock azure google google-vertex google-vertex-anthropic cerebras deepinfra nvidia huggingface cloudflare-workers-ai cloudflare-ai-gateway vercel baseten ' +
    'github-copilot perplexity cohere mistral sambanova anthropic openai xai deepseek alibaba moonshotai zhipuai zai minimax nebius digitalocean scaleway ovhcloud databricks snowflake-cortex sap-ai-core gitlab ollama-cloud').split(' '),
);
export const shopOf = (seller: string, maker: string): 'maker' | 'known' | 'other' => (seller === maker ? 'maker' : KNOWN_SHOPS.has(seller) ? 'known' : 'other');
const RANK = { maker: 0, known: 1, other: 2 } as const;
/** The offer a model's card shows: its maker's own, or the cheapest of the companies people know, or the cheapest there is. */
const shownOffer = (m: Kept, seller: string | null = null): Offer | null =>
  m.at
    .filter((x) => x[3] !== null && (!seller || x[0] === seller))
    .reduce<Offer | null>((a, b) => {
      if (!a) return b;
      const by = RANK[shopOf(b[0], m.by)] - RANK[shopOf(a[0], m.by)];
      return by < 0 || (by === 0 && b[3]! < a[3]!) ? b : a;
    }, null);
const PAGE = 48;

export class ModelsCatalog {
  private now: Catalog | null = null;

  constructor(private readonly file: string | null) {}

  get current(): Catalog {
    if (this.now) return this.now;
    if (this.file && existsSync(this.file)) {
      try {
        const kept = JSON.parse(readFileSync(this.file, 'utf8')) as Catalog;
        if (Array.isArray(kept.models) && kept.models.length && kept.sellers && kept.makers) return (this.now = kept);
      } catch {
        /* damaged: the copy in the app, and tonight's read replaces it */
      }
    }
    return (this.now = shippedCatalog());
  }

  /** What the nightly read brought, kept for the next start. */
  take(body: unknown, at: string): void {
    const next = readCatalog(body, at, shippedCatalog().makers);
    /* A list that lost most of itself is a mistake on the way here. */
    if (!next || next.models.length < shippedCatalog().models.length / 2) return log().warn('models', 'the whole list of models came back too short, so the last one stays');
    this.now = next;
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(`${this.file}.part`, JSON.stringify(next));
      renameSync(`${this.file}.part`, this.file);
    } catch (err) {
      log().warn('models', 'the whole list of models could not be kept', { err });
    }
  }

  private row(m: Kept, seller: string | null = null): CatalogModel {
    const low = shownOffer(m, seller);
    return {
      id: m.id, name: m.name, maker: m.by, makerName: this.current.makers[m.by] ?? m.by, note: m.note, released: m.out, ctx: m.ctx,
      tools: FLAG.tools(m), thinks: FLAG.thinks(m), sees: FLAG.sees(m), hears: FLAG.hears(m), watches: FLAG.watches(m), open: FLAG.open(m), free: FLAG.free(m), gives: m.gives || null,
      sellers: m.at.length, inUsd: low?.[2] ?? null, outUsd: low?.[3] ?? null,
    };
  }

  search(p: { q?: unknown; maker?: unknown; seller?: unknown; only?: unknown; sort?: unknown; from?: unknown }, on: (seller: string) => boolean): CatalogPage {
    const c = this.current;
    const words = (typeof p.q === 'string' ? p.q : '').toLowerCase().slice(0, 100).split(/\s+/).filter(Boolean);
    const only = list(p.only).filter((k): k is CatalogFilter => Object.hasOwn(FLAG, k));
    const seller = typeof p.seller === 'string' && p.seller ? p.seller : null;
    const maker = typeof p.maker === 'string' && p.maker ? p.maker : null;
    const hit = (m: Kept): boolean => {
      if (only.some((k) => !FLAG[k](m))) return false;
      if (!words.length) return true;
      const hay = `${m.name} ${m.id} ${c.makers[m.by] ?? ''} ${m.note}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    };
    const found = c.models.filter(hit);
    const makers = new Map<string, number>();
    const sellers = new Map<string, number>();
    for (const m of found) {
      if (!seller || m.at.some(([s]) => s === seller)) makers.set(m.by, (makers.get(m.by) ?? 0) + 1);
      if (!maker || m.by === maker) for (const s of new Set(m.at.map(([x]) => x))) sellers.set(s, (sellers.get(s) ?? 0) + 1);
    }
    const shown = found.filter((m) => (!maker || m.by === maker) && (!seller || m.at.some(([s]) => s === seller)));
    const sort: CatalogSort = p.sort === 'cheap' || p.sort === 'long' || p.sort === 'sold' || p.sort === 'new' ? p.sort : 'top';
    const today = new Date().toISOString().slice(0, 10);
    /* What people sell a lot of now: a model counts half as much every five months. */
    const top = (m: Kept): number => (m.out ? m.at.length * 0.5 ** (Math.max(0, Date.parse(today) - Date.parse(m.out)) / (150 * 86_400_000)) : 0);
    const price = (m: Kept): number => shownOffer(m, seller)?.[3] ?? Infinity;
    /* A name that starts with what was typed comes before one that only holds it. */
    const near = (m: Kept): number => (words.length && m.name.toLowerCase().startsWith(words[0]!) ? 0 : 1);
    shown.sort(
      (a, b) =>
        near(a) - near(b) ||
        (sort === 'cheap' ? price(a) - price(b) : sort === 'long' ? (b.ctx ?? 0) - (a.ctx ?? 0) : sort === 'sold' ? b.at.length - a.at.length : sort === 'top' ? top(b) - top(a) : (b.out <= today ? b.out : '').localeCompare(a.out <= today ? a.out : '')) ||
        b.at.length - a.at.length ||
        a.name.localeCompare(b.name),
    );
    const from = Number.isInteger(p.from) && (p.from as number) > 0 ? (p.from as number) : 0;
    const by = (m: Map<string, number>, name: (id: string) => string): Array<{ id: string; name: string; count: number }> => [...m].map(([id, count]) => ({ id, name: name(id), count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return {
      at: c.at,
      total: c.models.length,
      found: shown.length,
      models: shown.slice(from, from + PAGE).map((m) => this.row(m, seller)),
      makers: by(makers, (id) => c.makers[id] ?? id),
      sellers: by(sellers, (id) => c.sellers[id]?.name ?? id).map((s) => ({ ...s, on: on(s.id), takesKey: addressOf(s.id) !== null })),
    };
  }

  /** One model, with everyone who sells it: where there is a key, then its maker, then companies people know. */
  one(id: unknown, on: (seller: string) => boolean): { model: CatalogModel; offers: CatalogOffer[] } | null {
    const c = this.current;
    const m = c.models.find((x) => x.id === id);
    if (!m) return null;
    const offers = m.at.map(([seller, model, inUsd, outUsd]): CatalogOffer => ({ seller, sellerName: c.sellers[seller]?.name ?? seller, model, inUsd, outUsd, on: on(seller), shop: shopOf(seller, m.by), takesKey: addressOf(seller) !== null, site: c.sellers[seller]?.doc || null }));
    return { model: this.row(m), offers: offers.sort((a, b) => Number(b.on) - Number(a.on) || RANK[a.shop] - RANK[b.shop] || (a.outUsd ?? Infinity) - (b.outUsd ?? Infinity) || a.sellerName.localeCompare(b.sellerName)) };
  }

  seller(id: string): { id: string; name: string; doc: string } | null {
    const s = Object.hasOwn(this.current.sellers, id) ? this.current.sellers[id]! : Object.hasOwn(shippedCatalog().sellers, id) ? shippedCatalog().sellers[id]! : null;
    return s ? { id, name: s.name, doc: s.doc } : null;
  }

  /** What one seller has that an agent can use: words out, and tools. Newest first. */
  soldBy(seller: string): Array<{ model: string; name: string; note: string; inUsd: number | null; outUsd: number | null; ctx: number | null; by: string; released: string }> {
    return this.current.models
      .filter((m) => FLAG.tools(m) && !m.gives)
      .flatMap((m) => m.at.filter(([s]) => s === seller).map(([, model, inUsd, outUsd]) => ({ model, name: m.name, note: m.note, inUsd, outUsd, ctx: m.ctx, by: m.by, released: m.out })))
      .sort((a, b) => b.released.localeCompare(a.released));
  }
}
