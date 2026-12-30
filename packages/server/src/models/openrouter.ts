/**
 * OpenRouter: its own login for apps (OAuth with PKCE), its list of models,
 * and what a key has spent. As documented at openrouter.ai/docs (guides ›
 * auth › OAuth, provider routing, and the `/key` endpoint).
 *
 * The person logs in on OpenRouter's page in their own browser. It comes back
 * to a listener on this computer with a code, and the code buys a key: a key
 * that can only spend credits, kept in the vault, never shown and never
 * logged (pageLogin.ts).
 */

import { rememberSecretForRedaction } from '../vault.js';
import { shortNote } from './list.js';
import { askOnPage } from './pageLogin.js';

export const OPENROUTER = 'https://openrouter.ai';

export interface OpenRouterModel {
  id: string;
  name: string;
  note: string;
  inUsd: number | null;
  outUsd: number | null;
  ctx: number | null;
}

export interface LoginOptions {
  fetchImpl?: typeof fetch;
  signal: AbortSignal;
  /** The page to open. */
  onUrl: (url: string) => void;
  label?: string;
  /**
   * From another computer: with no address to come back to, OpenRouter's page
   * shows the code, and the person brings it back (its docs: headless apps).
   */
  code?: Promise<string>;
}

/** Log in on openrouter.ai. Resolves with the key; rejects with why not. */
export async function openRouterLogin(opts: LoginOptions): Promise<string> {
  const { code, verifier } = await askOnPage({
    name: 'OpenRouter',
    path: '/openrouter',
    signal: opts.signal,
    onUrl: opts.onUrl,
    ...(opts.code ? { code: opts.code } : {}),
    url: (at) => {
      const url = new URL(`${OPENROUTER}/auth`);
      for (const [k, v] of Object.entries({ ...(at.redirect ? { callback_url: at.redirect } : {}), code_challenge: at.challenge, code_challenge_method: 'S256', state: at.state, key_label: opts.label ?? 'Lobstack' })) url.searchParams.set(k, v);
      return url;
    },
  });
  const res = await (opts.fetchImpl ?? fetch)(`${OPENROUTER}/api/v1/auth/keys`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
    signal: AbortSignal.timeout(30_000),
  });
  const key = res.ok ? ((await res.json()) as { key?: unknown }).key : null;
  if (typeof key !== 'string' || !key) throw new Error(`OpenRouter wouldn’t give Lobstack a key (${res.status}). Start again.`);
  rememberSecretForRedaction(key);
  return key;
}

/** Is it a key, and what has it spent this month? Null when OpenRouter says it isn't one. Throws when it can't be asked. */
export async function openRouterKey(key: string, f: typeof fetch = fetch): Promise<{ spentMonthUsd: number | null } | null> {
  const res = await f(`${OPENROUTER}/api/v1/key`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw new Error(`OpenRouter answered ${res.status}.`);
  const data = ((await res.json()) as { data?: { usage_monthly?: unknown } }).data;
  const n = data?.usage_monthly;
  return { spentMonthUsd: typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null };
}

const perMillion = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e12) / 1e6 : null;
};

/** Every model there that agents can work with (it takes tools and answers in words). */
export async function openRouterModels(f: typeof fetch = fetch): Promise<OpenRouterModel[]> {
  const res = await f(`${OPENROUTER}/api/v1/models`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`OpenRouter answered ${res.status}.`);
  const rows = ((await res.json()) as { data?: Record<string, unknown>[] }).data ?? [];
  return rows.flatMap((m) => {
    const id = m['id'];
    const params = m['supported_parameters'];
    const says = (m['architecture'] as { output_modalities?: unknown } | undefined)?.output_modalities;
    if (typeof id !== 'string' || !/^~?[\w.-]+\/[\w.:-]+$/.test(id)) return [];
    if (!Array.isArray(params) || !params.includes('tools')) return [];
    if (Array.isArray(says) && !says.includes('text')) return [];
    const price = (m['pricing'] ?? {}) as Record<string, unknown>;
    const ctx = m['context_length'];
    /* "Qwen: Qwen4 Max" says the maker twice on a list grouped by maker. */
    const name = typeof m['name'] === 'string' ? m['name'].replace(/^[^:]{1,30}: /, '').slice(0, 90) : id;
    return [{ id, name, note: shortNote(typeof m['description'] === 'string' ? m['description'].slice(0, 400) : ''), inUsd: perMillion(price['prompt']), outUsd: perMillion(price['completion']), ctx: typeof ctx === 'number' && ctx > 0 ? ctx : null }];
  });
}

/** The models some host runs without keeping anything, by id. Null when the list can't be read. */
export async function openRouterPrivate(f: typeof fetch = fetch): Promise<Set<string> | null> {
  try {
    const res = await f(`${OPENROUTER}/api/v1/endpoints/zdr`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return null;
    const rows = ((await res.json()) as { data?: { model_id?: unknown }[] }).data ?? [];
    const ids = rows.map((r) => r.model_id).filter((x): x is string => typeof x === 'string');
    return ids.length ? new Set(ids) : null;
  } catch {
    return null;
  }
}
