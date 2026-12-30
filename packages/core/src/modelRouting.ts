/**
 * Model routing: which model answers, why, and inside what limits.
 *
 * Three things live here, all pure so they can be tested without an engine:
 *
 *   1. PRESETS. An agent picks "Cheapest that can do it", "Best quality" or "A
 *      specific model" instead of filling in primary / light / heavy. A preset
 *      is written INTO the model policy (`applyPreset`), so everything that
 *      already reads the policy -- the thinking dial, the light-model side
 *      calls -- keeps working unchanged, and the old fields stay editable
 *      under "Advanced".
 *
 *   2. CONSTRAINTS. Which model companies and models an agent may use, what to
 *      try when a model fails, and the most one call may cost. The workspace
 *      sets defaults and an agent can only tighten them (`effectiveConstraints`).
 *      `planCall` applies them to one model call.
 *
 *   3. THE REASON. What the engine said about the call that wrote the reply,
 *      put into plain words by `describeRoute`.
 *
 * WHAT THE LOBSTACK GATEWAY CAN BE TOLD, AND WHAT IT CANNOT (lobstack repo,
 * src/lib/gateway/intelligence.ts `selectModel`). It takes `model`: `auto`
 * (Astacor, the router) or a named model -- and a named model is a CEILING, not a
 * pin. A simple request is still served by a smaller model, from any listed
 * company, on Lobstack's keys. There is no request field for allowed models,
 * a top tier or a top price. So on that engine the price limit and the
 * fallback order are enforced here, before and around each call, and the
 * allowed list can only be checked after the call and flagged. Every place
 * the UI offers these says which of the two it is.
 */

import type { ModelDescriptor, RuntimeEngine } from './runtime.js';
import type { ModelPolicy } from './domain.js';
import { bareModel, type PaidBy } from './modelPick.js';
import { PLAN_IDS } from './plans.js';

/* ------------------------------------------------------------------ */
/* Model companies                                                     */
/* ------------------------------------------------------------------ */

/**
 * The model companies the app offers: US companies only, the same four the
 * Gateway lists (lobstack repo, src/lib/gateway/models.ts `LISTED_PROVIDERS`,
 * 2026-10-11). A model this cannot place belongs to no company here and is
 * never offered in an allowed list.
 */
export type ModelCompany = 'anthropic' | 'openai' | 'google' | 'xai';
export const MODEL_COMPANIES: readonly ModelCompany[] = ['anthropic', 'openai', 'google', 'xai'];
export const COMPANY_LABEL: Record<ModelCompany, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  xai: 'xAI',
};

/** The automatic choice: a model is picked for each call. A wire value, not a model. */
export const ROUTER_MODEL = 'auto';
/**
 * What a person sees for it, everywhere (Brandon, 2026-12-27). It picks among
 * models and is not the one that answers, so a receipt always names that one.
 */
export const ROUTER_NAME = 'Astacor';

export function isRouterModel(id: string | null | undefined): boolean {
  return (id ?? '').trim() === ROUTER_MODEL;
}

/** The company that makes a model, by its id, or null when it is none of the four. */
export function companyOf(modelId: string): ModelCompany | null {
  const m = bareModel(modelId.trim()).toLowerCase().replace(/^(?:anthropic|openai|google|xai)\//, '');
  if (m.startsWith('claude')) return 'anthropic';
  if (/^(?:gpt|o\d|chatgpt|codex)/.test(m)) return 'openai';
  if (m.startsWith('gemini')) return 'google';
  if (m.startsWith('grok')) return 'xai';
  return null;
}

/* ------------------------------------------------------------------ */
/* Presets                                                             */
/* ------------------------------------------------------------------ */

export type RoutingPreset = 'cheapest' | 'best' | 'specific';
export const ROUTING_PRESETS: readonly RoutingPreset[] = ['cheapest', 'best', 'specific'];
export const PRESET_LABEL: Record<RoutingPreset, string> = {
  cheapest: 'Cheapest that can do it',
  best: 'Best quality',
  specific: 'A specific model',
};

export function isRoutingPreset(v: unknown): v is RoutingPreset {
  return v === 'cheapest' || v === 'best' || v === 'specific';
}

/** What happens to a call that would cost more than the limit. */
export type OverLimit = 'downgrade' | 'refuse';

/**
 * Limits on which models an agent may use. Every field optional; absent is
 * "no limit", which is how every agent ran before this existed.
 */
export interface RoutingConstraints {
  /** Model companies allowed. Absent or empty: all four. */
  companies?: ModelCompany[] | null;
  /** Models allowed, by id. Absent or empty: any model from an allowed company. */
  models?: string[] | null;
  /** Tried in order when a model fails before it starts to answer. */
  fallback?: string[] | null;
  /** The most one model call may cost, in USD. Absent or 0: no limit. */
  maxCallUsd?: number | null;
  /** Over the limit: name a cheaper model, or stop. Absent: downgrade. */
  overLimit?: OverLimit | null;
}

/** An agent's routing choice. Absent on a bot: its model policy as it is. */
export interface BotRouting {
  preset: RoutingPreset;
  constraints?: RoutingConstraints | null;
}

/** The preset a policy amounts to, for an agent that never picked one. */
export function presetOf(policy: ModelPolicy, routing?: BotRouting | null): RoutingPreset {
  if (routing && isRoutingPreset(routing.preset)) return routing.preset;
  return isRouterModel(policy.primary) ? 'cheapest' : 'specific';
}

export interface PresetSupport {
  ok: boolean;
  /** Why not, in a sentence, when `ok` is false. */
  why?: string;
  /** Said beside the option even when it is available. */
  note?: string;
}

/**
 * Which presets this engine can honour, and why not.
 *
 * "Cheapest that can do it" needs a router, and only the Lobstack Gateway has
 * one: your own key talks to one company directly, and Copilot answers with
 * the model it is given. Disabled there with the reason, never quietly
 * mapped to something it is not.
 */
export function presetSupport(
  engine: RuntimeEngine | string | undefined,
  catalogue: readonly ModelDescriptor[],
): Record<RoutingPreset, PresetSupport> {
  const hasRouter = catalogue.some((m) => m.router);
  const real = catalogue.filter((m) => !m.router);
  const noModels = 'This engine has not listed any models yet.';
  const cheapest: PresetSupport =
    engine === 'lobstack' || engine === 'mock'
      ? hasRouter
        ? { ok: true, note: 'Lobstack picks the cheapest model that can handle each message.' }
        : { ok: false, why: 'Lobstack did not offer this choice. Check your Lobstack Log In in Settings › General.' }
      : engine === 'byok'
        ? { ok: false, why: 'Your own key talks to one company directly, so there is nothing to route between. Run your agents on Lobstack for this.' }
        : engine === 'local'
          ? { ok: false, why: 'A model on this computer is free, so there is nothing cheaper to route to. Run your agents on Lobstack for this.' }
          : engine === 'copilot'
            ? { ok: false, why: 'Copilot answers with the model it is given and does not route by price. Run your agents on Lobstack for this.' }
            : { ok: false, why: 'Sign in to an engine first.' };
  const best: PresetSupport =
    real.length === 0
      ? { ok: false, why: noModels }
      : engine === 'lobstack'
        ? { ok: true, note: 'Lobstack treats a named model as the most it may use, so a simple message can still get a smaller one. The reason shows under each reply.' }
        : { ok: true };
  const specific: PresetSupport = real.length === 0 ? { ok: false, why: noModels } : { ok: true };
  return { cheapest, best, specific };
}

const TIER_RANK: Record<ModelDescriptor['tier'], number> = { light: 0, balanced: 1, heavy: 2 };
const price = (m: ModelDescriptor): number => m.inputUsdPerMTok + m.outputUsdPerMTok;

/** Is this model inside the limits? The router is, unless a list of models names others only. */
export function isAllowed(modelId: string, c: RoutingConstraints | null | undefined): boolean {
  if (!c) return true;
  if (isRouterModel(modelId)) return !(c.models && c.models.length > 0) || c.models.includes(ROUTER_MODEL);
  if (c.models && c.models.length > 0 && !c.models.includes(modelId)) return false;
  if (c.companies && c.companies.length > 0) {
    const co = companyOf(modelId);
    if (!co || !c.companies.includes(co)) return false;
  }
  return true;
}

/** The models an automatic pick may choose under these limits: the router and outside agents left out. */
export function allowedModels(
  catalogue: readonly ModelDescriptor[],
  c: RoutingConstraints | null | undefined,
): ModelDescriptor[] {
  /* An outside agent is picked by a person, never for them (ModelDescriptor.outsideAgent). */
  return catalogue.filter((m) => !m.router && !m.outsideAgent && isAllowed(m.id, c));
}

/** The best model on offer: the highest tier, then the highest price. */
export function topModel(
  catalogue: readonly ModelDescriptor[],
  c?: RoutingConstraints | null,
): ModelDescriptor | undefined {
  return [...allowedModels(catalogue, c)].sort(
    (a, b) => TIER_RANK[b.tier] - TIER_RANK[a.tier] || price(b) - price(a),
  )[0];
}

/** The cheapest light model, from `company` when it has one. */
export function fastModel(
  catalogue: readonly ModelDescriptor[],
  c?: RoutingConstraints | null,
  company?: ModelCompany | null,
): ModelDescriptor | undefined {
  const pool = allowedModels(catalogue, c).filter((m) => m.tier === 'light');
  const byPrice = (a: ModelDescriptor, b: ModelDescriptor): number => price(a) - price(b);
  const same = company ? pool.filter((m) => companyOf(m.id) === company).sort(byPrice)[0] : undefined;
  return same ?? pool.sort(byPrice)[0];
}

/**
 * The model policy a preset amounts to on this engine.
 *
 *   cheapest  Main and Fast are the router; Thorough is left empty, so Deep
 *             is the router with more reasoning where the engine allows.
 *   best      Main and Thorough are the best model on offer; Fast is the
 *             cheapest light model from the same company, so Quick still
 *             means something.
 *   specific  Main is the model picked; Fast and Thorough are kept when they
 *             are still allowed.
 *
 * Returns the current policy unchanged when the preset cannot be honoured
 * here: a preset is never mapped to something it is not.
 */
export function applyPreset(
  preset: RoutingPreset,
  current: ModelPolicy,
  engine: RuntimeEngine | string | undefined,
  catalogue: readonly ModelDescriptor[],
  c?: RoutingConstraints | null,
  chosen?: string,
): ModelPolicy {
  if (!presetSupport(engine, catalogue)[preset].ok) return current;
  if (preset === 'cheapest') return { primary: ROUTER_MODEL, light: ROUTER_MODEL };
  if (preset === 'best') {
    const top = topModel(catalogue, c);
    if (!top) return current;
    const fast = fastModel(catalogue, c, companyOf(top.id));
    return { primary: top.id, light: fast?.id ?? top.id, heavy: top.id };
  }
  const main = chosen?.trim() || (isRouterModel(current.primary) ? topModel(catalogue, c)?.id : current.primary);
  if (!main) return current;
  const keep = (id: string | undefined): string | undefined =>
    id && !isRouterModel(id) && isAllowed(id, c) && catalogue.some((m) => m.id === id) ? id : undefined;
  const heavy = keep(current.heavy);
  return { primary: main, light: keep(current.light) ?? main, ...(heavy ? { heavy } : {}) };
}

/* ------------------------------------------------------------------ */
/* Constraints                                                         */
/* ------------------------------------------------------------------ */

const MAX_LIST = 40;
const cleanIds = (v: unknown): string[] | null => {
  if (!Array.isArray(v)) return null;
  const ids = [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))];
  return ids.length ? ids.slice(0, MAX_LIST) : null;
};

/**
 * Constraints as they came off the wire or out of a column, made safe: known
 * companies, ids that are strings (any maker's), a limit that is a positive
 * number. Null when nothing is left, which is "no limits".
 */
export function cleanConstraints(v: unknown): RoutingConstraints | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const companies = cleanIds(o['companies'])?.filter((x): x is ModelCompany =>
    (MODEL_COMPANIES as readonly string[]).includes(x),
  );
  const models = cleanIds(o['models']);
  const fallback = cleanIds(o['fallback'])?.filter((id) => !isRouterModel(id)) ?? null;
  const usd = Number(o['maxCallUsd']);
  const maxCallUsd = Number.isFinite(usd) && usd > 0 ? Math.min(Math.round(usd * 10_000) / 10_000, 100) : null;
  const overLimit = o['overLimit'] === 'refuse' ? 'refuse' : o['overLimit'] === 'downgrade' ? 'downgrade' : null;
  const out: RoutingConstraints = {};
  if (companies && companies.length) out.companies = companies;
  if (models && models.length) out.models = models;
  if (fallback && fallback.length) out.fallback = fallback;
  if (maxCallUsd !== null) out.maxCallUsd = maxCallUsd;
  if (overLimit) out.overLimit = overLimit;
  return Object.keys(out).length ? out : null;
}

export function cleanBotRouting(v: unknown): BotRouting | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!isRoutingPreset(o['preset'])) return null;
  const constraints = cleanConstraints(o['constraints']);
  return { preset: o['preset'], ...(constraints ? { constraints } : {}) };
}

const both = <T>(a: T[] | null | undefined, b: T[] | null | undefined): T[] | null => {
  const A = a && a.length ? a : null;
  const B = b && b.length ? b : null;
  if (A && B) return A.filter((x) => B.includes(x));
  return A ?? B;
};

/**
 * The limits an agent actually runs under: the workspace's, tightened by its
 * own. Lists intersect, the lower price limit wins, and "refuse" beats
 * "downgrade" -- an agent can narrow what the workspace allows, never widen it.
 * The fallback order is the agent's when it has one, else the workspace's,
 * with anything the combined limits forbid taken out.
 *
 * An intersection that leaves nothing is kept as nothing (an empty list that
 * allows no model), not read as "no limit": widening a limit by over-tightening
 * it would be the one wrong answer here.
 */
export function effectiveConstraints(
  workspace: RoutingConstraints | null | undefined,
  bot: RoutingConstraints | null | undefined,
): RoutingConstraints | null {
  if (!workspace && !bot) return null;
  const w = workspace ?? {};
  const b = bot ?? {};
  const out: RoutingConstraints = {};
  const companies = both(w.companies, b.companies);
  if (companies) out.companies = companies.length ? companies : [];
  const models = both(w.models, b.models);
  if (models) out.models = models.length ? models : [];
  const limits = [w.maxCallUsd, b.maxCallUsd].filter((x): x is number => typeof x === 'number' && x > 0);
  if (limits.length) out.maxCallUsd = Math.min(...limits);
  if (w.overLimit === 'refuse' || b.overLimit === 'refuse') out.overLimit = 'refuse';
  else if (w.overLimit || b.overLimit) out.overLimit = 'downgrade';
  const fallback = (b.fallback && b.fallback.length ? b.fallback : w.fallback ?? []).filter((id) => isAllowed(id, out));
  if (fallback.length) out.fallback = fallback;
  return Object.keys(out).length ? out : null;
}

/** An empty allowed list after tightening: no model may run. Said before a run, not discovered in one. */
export function allowsNothing(c: RoutingConstraints | null | undefined): boolean {
  return !!c && ((Array.isArray(c.companies) && c.companies.length === 0) || (Array.isArray(c.models) && c.models.length === 0));
}

/* ------------------------------------------------------------------ */
/* One call                                                            */
/* ------------------------------------------------------------------ */

/**
 * What a runtime adapter is handed for each turn: the limits, and the prices
 * to estimate a call with. Plain data, so it crosses into the runtime package
 * without a callback.
 */
export interface CallRoute {
  maxCallUsd: number | null;
  overLimit: OverLimit;
  companies: ModelCompany[] | null;
  models: string[] | null;
  fallback: string[];
  /** USD per million tokens, by model id. The router has no price and is not here. */
  prices: Record<string, { in: number; out: number }>;
  /**
   * Whether the engine serves exactly the model it is asked for. False on the
   * Gateway, where a named model is a ceiling; there the allowed list is
   * checked after the call instead of before it.
   */
  exact: boolean;
}

/** The constraints and catalogue as one turn's `CallRoute`. Null when there is nothing to enforce. */
export function callRouteFor(
  c: RoutingConstraints | null | undefined,
  catalogue: readonly ModelDescriptor[],
  engine: RuntimeEngine | string,
): CallRoute | null {
  if (!c) return null;
  const prices: CallRoute['prices'] = {};
  for (const m of catalogue) {
    if (m.router) continue;
    if (m.inputUsdPerMTok > 0 || m.outputUsdPerMTok > 0) prices[m.id] = { in: m.inputUsdPerMTok, out: m.outputUsdPerMTok };
  }
  return {
    maxCallUsd: c.maxCallUsd && c.maxCallUsd > 0 ? c.maxCallUsd : null,
    overLimit: c.overLimit === 'refuse' ? 'refuse' : 'downgrade',
    companies: c.companies ?? null,
    models: c.models ?? null,
    fallback: c.fallback ?? [],
    prices,
    exact: engine !== 'lobstack',
  };
}

const routeLimits = (r: CallRoute): RoutingConstraints => ({
  ...(r.companies ? { companies: r.companies } : {}),
  ...(r.models ? { models: r.models } : {}),
});

/** The shortest reply worth asking for. Below it a call is a stub that costs as much to read as to skip. */
export const MIN_REPLY_TOKENS = 1024;

/** A rough count of the tokens in what is about to be sent: four characters a token. */
export function estimateTokens(payload: unknown): number {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload ?? '');
  return Math.ceil(text.length / 4);
}

export type CallPlan =
  | {
      kind: 'go';
      model: string;
      maxTokens: number;
      /** The model the turn asked for, when the price limit named a cheaper one. */
      downgradedFrom?: string;
      /** What it could cost at most, when that is knowable. */
      estimateUsd: number | null;
    }
  | { kind: 'refuse'; reason: string };

const usd = (n: number): string => (n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);

/**
 * One model call, inside the limits.
 *
 * The price limit is a ceiling on what the call could cost: the input it is
 * about to send, plus the longest reply it is allowed to ask for, at the
 * model's published rate. When the input fits, the reply is shortened to fit
 * (`maxTokens`), which makes the limit hold rather than merely be checked.
 * When it does not, a cheaper allowed model is named instead -- on the
 * Gateway a named model is a ceiling, so that caps the router too -- or, on
 * "refuse" or with nothing cheaper, the call is not made and the reason says
 * what it would have cost.
 *
 * The router has no price until it has chosen, so it is estimated at the
 * priciest model it might choose: the most it could cost.
 */
export function planCall(model: string, inputTokens: number, maxTokens: number, route: CallRoute | null | undefined): CallPlan {
  if (!route) return { kind: 'go', model, maxTokens, estimateUsd: null };
  const limits = routeLimits(route);
  if (route.exact && !isAllowed(model, limits)) {
    return { kind: 'refuse', reason: `${prettyModelName(model)} is not on this agent's allowed list. Pick another model in the agent's settings.` };
  }
  const limit = route.maxCallUsd;
  const rateOf = (id: string): { in: number; out: number } | null => {
    if (!isRouterModel(id)) return route.prices[id] ?? null;
    const pool = Object.entries(route.prices).filter(([m]) => isAllowed(m, limits));
    if (pool.length === 0) return null;
    return pool.map(([, p]) => p).sort((a, b) => b.in + b.out - (a.in + a.out))[0]!;
  };
  const fit = (id: string): { maxTokens: number; estimateUsd: number } | 'unpriced' | null => {
    const r = rateOf(id);
    if (!r) return 'unpriced';
    const inputUsd = (inputTokens / 1_000_000) * r.in;
    if (limit === null) return { maxTokens, estimateUsd: inputUsd + (maxTokens / 1_000_000) * r.out };
    if (inputUsd >= limit) return null;
    const room = r.out > 0 ? Math.floor(((limit - inputUsd) / r.out) * 1_000_000) : maxTokens;
    const tokens = Math.min(maxTokens, room);
    if (tokens < Math.min(MIN_REPLY_TOKENS, maxTokens)) return null;
    return { maxTokens: tokens, estimateUsd: inputUsd + (tokens / 1_000_000) * r.out };
  };

  const here = fit(model);
  /* Nothing to price it by: sent, and the receipt says what it cost. */
  if (here === 'unpriced') return { kind: 'go', model, maxTokens, estimateUsd: null };
  if (here) return { kind: 'go', model, ...here };

  const r = rateOf(model)!;
  const could = (inputTokens / 1_000_000) * r.in + (Math.min(maxTokens, MIN_REPLY_TOKENS) / 1_000_000) * r.out;
  const over = `This call could cost about ${usd(could)} on ${prettyModelName(model)}, over this agent's ${usd(limit!)} limit per call.`;
  if (route.overLimit === 'refuse') return { kind: 'refuse', reason: `${over} It was not sent.` };

  const mine = r.in + r.out;
  const cheaper = Object.entries(route.prices)
    .filter(([id, p]) => id !== model && p.in + p.out < mine && isAllowed(id, limits))
    .sort(([, a], [, b]) => b.in + b.out - (a.in + a.out));
  for (const [id] of cheaper) {
    const f = fit(id);
    if (f && f !== 'unpriced') return { kind: 'go', model: id, ...f, downgradedFrom: model };
  }
  return { kind: 'refuse', reason: `${over} No cheaper allowed model fits either, so it was not sent.` };
}

/** The next model to try after `tried` have failed, or undefined. */
export function nextFallback(route: CallRoute | null | undefined, tried: readonly string[]): string | undefined {
  if (!route) return undefined;
  return route.fallback.find((id) => !tried.includes(id) && isAllowed(id, routeLimits(route)));
}

/**
 * A failure worth trying another model for: the model or its company is out
 * (5xx, 429 after the retries), or the model is unknown (404, a 400 that says
 * "model"). Never an account problem -- 401, 402, 403 -- which another model
 * cannot fix and which a person has to read.
 */
export function isFallbackWorthy(status: number, message = ''): boolean {
  if (status === 401 || status === 402 || status === 403) return false;
  if (status >= 500 || status === 429 || status === 404) return true;
  return status === 400 && /\bmodel\b/i.test(message);
}

/** Was the model that answered allowed? Checked after the call where the engine cannot be told before it. */
export function servedOutsideLimits(route: CallRoute | null | undefined, servedModel: string): boolean {
  return !!route && !isAllowed(servedModel, routeLimits(route));
}

/* ------------------------------------------------------------------ */
/* Why this model                                                      */
/* ------------------------------------------------------------------ */

/**
 * What the engine said about the call that wrote a reply. Everything but the
 * engine and the model is optional: only the Lobstack Gateway explains itself,
 * and an older Gateway says less.
 */
export interface RouteInfo {
  engine: string;
  /** The model that answered. */
  model: string;
  /** What the app asked for: a model, or `auto`. */
  requested?: string | null;
  /** The Gateway chose a model other than the one named, or chose from `auto`. */
  routed?: boolean | null;
  /** The Gateway's tier: nano, small, standard, premium, flagship. */
  tier?: string | null;
  /** The Gateway's 0-100 score for the request. */
  complexity?: number | null;
  /** How many tools the call carried. */
  tools?: number | null;
  /** The Gateway's own failover: "claude-sonnet-5: out of credit". */
  gatewayFallback?: string | null;
  /** The model that failed before this one answered, from this agent's fallback order. */
  fellBackFrom?: string | null;
  /** The model the turn asked for, when the price limit named a cheaper one. */
  downgradedFrom?: string | null;
  /** The per-call limit in force, when there was one. */
  limitUsd?: number | null;
  /** The Gateway's request id, for its receipt. */
  requestId?: string | null;
  /** The model that answered is not on this agent's allowed list (checked after the call). */
  outsideAllowed?: boolean;
  /** Which way paid, when the person's plans decided it (modelPick.ts). */
  paid?: PaidBy;
}

const PAID_WAYS: readonly PaidBy['way'][] = ['plans', 'credits', 'local', 'gateway', 'key'];
function cleanPaid(v: unknown): PaidBy | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const way = PAID_WAYS.find((w) => w === o['way']);
  if (!way || typeof o['label'] !== 'string' || typeof o['model'] !== 'string') return null;
  const plan = PLAN_IDS.find((p) => p === o['plan']) ?? null;
  return { way, plan, label: o['label'].slice(0, 120), model: o['model'].slice(0, 200) };
}

export function cleanRouteInfo(v: unknown): RouteInfo | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const s = (k: string): string | null => (typeof o[k] === 'string' && (o[k] as string).trim() ? (o[k] as string).trim().slice(0, 200) : null);
  const n = (k: string): number | null => (typeof o[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : null);
  const engine = s('engine');
  const model = s('model');
  if (!engine || !model) return null;
  const out: RouteInfo = { engine, model };
  for (const k of ['requested', 'tier', 'gatewayFallback', 'fellBackFrom', 'downgradedFrom', 'requestId'] as const) {
    const x = s(k);
    if (x) out[k] = x;
  }
  for (const k of ['complexity', 'tools', 'limitUsd'] as const) {
    const x = n(k);
    if (x !== null) out[k] = x;
  }
  if (typeof o['routed'] === 'boolean') out.routed = o['routed'];
  if (o['outsideAllowed'] === true) out.outsideAllowed = true;
  const paid = cleanPaid(o['paid']);
  if (paid) out.paid = paid;
  return out;
}

/** "claude-haiku-4-5" as a person writes it: "Claude Haiku 4.5". For a model no catalogue names. */
export function prettyModelName(id: string): string {
  if (isRouterModel(id)) return ROUTER_NAME;
  const words = bareModel(id.trim()).split(/[-_\s]+/).filter(Boolean);
  const out: string[] = [];
  for (const w of words) {
    const prev = out[out.length - 1];
    if (/^\d+$/.test(w) && prev && /\d$/.test(prev)) {
      out[out.length - 1] = `${prev}.${w}`;
      continue;
    }
    if (/^(gpt|glm)$/i.test(w)) out.push(w.toUpperCase());
    else if (/^\d/.test(w)) out.push(w);
    else out.push(w.charAt(0).toUpperCase() + w.slice(1));
  }
  return out.join(out[0] === 'GPT' ? '-' : ' ').replace(/^GPT-(\d[\d.]*)-/, 'GPT-$1 ');
}

/** The Gateway's tier walk, from intelligence.ts: the most complexity each tier is chosen for. */
const TIER_MAX: Record<string, number> = { nano: 20, small: 40, standard: 70, premium: 90, flagship: 100 };

const TIER_REASON: Record<string, string> = {
  nano: 'very simple request, cheapest model that fits',
  small: 'simple request, cheapest model that fits',
  standard: 'everyday request, a mid-priced model',
  premium: 'harder request, a stronger model',
  flagship: 'complex request, the top tier',
};

export interface RouteWords {
  /** "Routed to Claude Haiku 4.5" or "Answered by GPT-6 Sol". */
  headline: string;
  /** Why, in plain words, or null when the engine said nothing. */
  reason: string | null;
  /** Something a person should know that is not the reason: a limit was crossed. */
  note: string | null;
}

/**
 * Why this model, in words: "Routed to Claude Haiku 4.5 — simple request,
 * cheapest model that fits".
 *
 * The Gateway does not send its own reason string, so it is worded here from
 * what it does send -- the tier, the complexity score and the tool count --
 * following the same walk as its `selectModel`: a request carrying tools is
 * never below standard, and a score above the tier it got means the plan's
 * ceiling stopped it. On your own key and Copilot there is no routing to
 * explain, so only the model is said.
 */
export function describeRoute(info: RouteInfo, nameOf: (id: string) => string | undefined = () => undefined): RouteWords {
  const name = (id: string): string => nameOf(id) ?? prettyModelName(id);
  const served = name(info.model);
  const notes: string[] = [];
  if (info.outsideAllowed) {
    notes.push('This model is not on the agent’s allowed list. The Gateway can’t be told the list yet, so the app can only flag it.');
  }

  if (info.engine !== 'lobstack') {
    let reason: string | null = null;
    if (info.fellBackFrom) reason = `${name(info.fellBackFrom)} failed, so the next model in the fallback order answered`;
    else if (info.downgradedFrom) reason = `${name(info.downgradedFrom)} could have cost more than the ${usd(info.limitUsd ?? 0)} limit per call`;
    return { headline: `Answered by ${served}`, reason, note: notes.join(' ') || null };
  }

  let reason: string | null = null;
  if (info.gatewayFallback) {
    const [from, why] = info.gatewayFallback.split(/:\s*/, 2);
    reason = `${from ? name(from) : 'The first model'} was unavailable${why ? ` (${why})` : ''}, so the Gateway used another company’s model at the same tier`;
  } else if (info.fellBackFrom) {
    reason = `${name(info.fellBackFrom)} failed, so the next model in the fallback order answered`;
  } else if (info.downgradedFrom) {
    reason = `${name(info.downgradedFrom)} could have cost more than the ${usd(info.limitUsd ?? 0)} limit per call`;
  } else if (info.tier && TIER_REASON[info.tier]) {
    const tools = info.tools ?? 0;
    const c = info.complexity;
    if (tools > 0 && info.tier === 'standard' && c !== null && c !== undefined && c <= TIER_MAX['small']!) {
      reason = `it has ${tools} tool${tools === 1 ? '' : 's'} to use, which needs a mid-size model`;
    } else if (c !== null && c !== undefined && c > (TIER_MAX[info.tier] ?? 100)) {
      reason = `${TIER_REASON[info.tier]!.split(',')[0]}, the most your plan or this agent allows`;
    } else {
      reason = TIER_REASON[info.tier]!;
    }
    const asked = info.requested && !isRouterModel(info.requested) ? info.requested : null;
    if (asked && asked !== info.model) reason += `; ${name(asked)} is the most this agent may use`;
  }

  const routed = info.routed ?? (!!info.requested && info.requested !== info.model);
  if (!routed && !info.gatewayFallback && !info.fellBackFrom && !info.downgradedFrom) {
    return { headline: `Answered by ${served}`, reason: 'the model this agent is set to use', note: notes.join(' ') || null };
  }
  return { headline: `${routed ? 'Routed to' : 'Answered by'} ${served}`, reason, note: notes.join(' ') || null };
}

/** The Console page for one Gateway request. */
export function receiptUrl(requestId: string): string {
  return `https://www.lobstack.ai/dashboard/logs?request=${encodeURIComponent(requestId)}`;
}
