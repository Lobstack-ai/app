/**
 * What the person set in Models and Plans, and what is known about each plan:
 * one small file for the install, beside the engine's own settings. No key and
 * no token is ever in it (those are in the vault), and nothing older is
 * rewritten: an install that never opened the page has no file, and runs as it
 * always did.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { PLAN_IDS, needsPlans, type PayWay, type PlanId } from '@harness/core';
import { log } from '../logger.js';
import { SELLER_ID } from './catalog.js';

export interface PlanRecord {
  by: 'login' | 'key';
  since: string | null;
  account: string | null;
  planName: string | null;
  used: { share: number; resetsAt: string | null } | null;
  /** The company's own word for when it is back. */
  outUntil: string | null;
  /** Not tried again before this: the same time, or half an hour when the company gave none. */
  restUntil: number;
  /** The models its program lists, by their own ids. Null: it hasn't said. */
  offers: string[] | null;
  /** Lobstack started the login, so logging out here logs the program out too. */
  ours: boolean;
  problem: string | null;
}

export interface CreditsRecord {
  capUsd: number;
  keepPrivate: boolean;
  /** YYYY-MM, UTC: the month `spentUsd` is for. */
  month: string;
  spentUsd: number;
}

export interface ModelsState {
  version: 1;
  /** The person used the page: agents on an older model id go through the plans too. */
  used: boolean;
  /** Null: the engine's own default, as before. */
  default: string | null;
  order: PayWay[];
  plans: Partial<Record<PlanId, PlanRecord>>;
  /** Plans the person logged out of here, so a program that is still logged in isn't picked up again. */
  left: PlanId[];
  credits: CreditsRecord | null;
  /** Companies from the catalog the person has a key for, by id. The keys are in the vault. */
  sellers: Record<string, SellerRecord>;
}
export interface SellerRecord {
  since: string;
  /** False: its list answers anybody, so the key hasn't been proven. */
  checked: boolean;
  problem: string | null;
  /** Logged in on the company's page instead of pasting a key. */
  login?: boolean;
  account?: string | null;
  planName?: string | null;
}

/** Lobstack before a model on this computer, as for a model somebody picks: they logged in to it, and the one here is smaller. Orders saved before 2026-12-31 keep theirs. */
export const DEFAULT_ORDER: readonly PayWay[] = ['plans', 'gateway', 'local'];
const WAYS: readonly PayWay[] = ['plans', 'credits', 'local', 'gateway'];

export const monthOf = (ms: number): string => new Date(ms).toISOString().slice(0, 7);
export const nextMonth = (ms: number): string => {
  const d = new Date(ms);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString();
};

export const emptyState = (): ModelsState => ({ version: 1, used: false, default: null, order: [...DEFAULT_ORDER], plans: {}, left: [], credits: null, sellers: {} });

/** Every way once, the ones left out put back in their usual place. Credits only when asked for. */
export function cleanOrder(v: unknown, credits: boolean): PayWay[] {
  const asked = Array.isArray(v) ? v.filter((x): x is PayWay => WAYS.includes(x as PayWay)) : [];
  const out = [...new Set(asked)].filter((w) => w !== 'credits' || credits);
  if (credits && !out.includes('credits')) out.splice(out.indexOf('plans') + 1, 0, 'credits');
  for (const w of DEFAULT_ORDER) if (!out.includes(w)) out.push(w);
  return out;
}

const iso = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.slice(0, 200) : null);
const money = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

function cleanRecord(v: unknown): PlanRecord | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const used = o['used'] as { share?: unknown; resetsAt?: unknown } | null | undefined;
  return {
    by: o['by'] === 'key' ? 'key' : 'login',
    since: iso(o['since']),
    account: text(o['account']),
    planName: text(o['planName']),
    used: used && typeof used.share === 'number' ? { share: Math.min(1, money(used.share)), resetsAt: iso(used.resetsAt) } : null,
    outUntil: iso(o['outUntil']),
    restUntil: money(o['restUntil']),
    offers: Array.isArray(o['offers']) ? o['offers'].filter((x): x is string => typeof x === 'string').slice(0, 200) : null,
    ours: o['ours'] === true,
    problem: text(o['problem']),
  };
}

/** The file as it is on disk, every field checked: people and other programs can edit it. */
export function cleanState(raw: unknown): ModelsState {
  const out = emptyState();
  if (!raw || typeof raw !== 'object') return out;
  const o = raw as Record<string, unknown>;
  out.used = o['used'] === true;
  out.default = typeof o['default'] === 'string' && (o['default'] === 'auto' || needsPlans(o['default'])) ? o['default'].slice(0, 200) : null;
  const plans = (o['plans'] ?? {}) as Record<string, unknown>;
  for (const id of PLAN_IDS) {
    const r = cleanRecord(plans[id]);
    if (r) out.plans[id] = r;
  }
  out.left = Array.isArray(o['left']) ? PLAN_IDS.filter((p) => (o['left'] as unknown[]).includes(p)) : [];
  const c = o['credits'] as Record<string, unknown> | null | undefined;
  if (c && typeof c === 'object') out.credits = { capUsd: money(c['capUsd']), keepPrivate: c['keepPrivate'] !== false, month: text(c['month']) ?? '', spentUsd: money(c['spentUsd']) };
  out.order = cleanOrder(o['order'], out.credits !== null);
  for (const [id, v] of Object.entries((o['sellers'] ?? {}) as Record<string, unknown>).slice(0, 100)) {
    if (!SELLER_ID.test(id) || !v || typeof v !== 'object') continue;
    const s = v as Record<string, unknown>;
    out.sellers[id] = { since: iso(s['since']) ?? new Date(0).toISOString(), checked: s['checked'] === true, problem: text(s['problem']), ...(s['login'] === true ? { login: true } : {}), account: text(s['account']), planName: text(s['planName']) };
  }
  return out;
}

export class StateFile {
  readonly state: ModelsState;

  constructor(private readonly file: string | null) {
    let raw: unknown = null;
    if (file && existsSync(file)) {
      try {
        raw = JSON.parse(readFileSync(file, 'utf8'));
      } catch (err) {
        log().warn('models', 'the models and plans file is damaged; starting it again', { err });
      }
    }
    this.state = cleanState(raw);
  }

  save(): void {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(`${this.file}.part`, `${JSON.stringify(this.state, null, 2)}\n`, { mode: 0o600 });
      renameSync(`${this.file}.part`, this.file);
    } catch (err) {
      log().warn('models', 'what is known about the plans could not be saved', { err });
    }
  }
}
