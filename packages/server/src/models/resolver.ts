/**
 * From the model an agent names to what runs it and what pays, now.
 *
 * Pure: it reads a snapshot of what is connected and answers with every way,
 * best first. The run takes the first; if that one turns out to have run out,
 * it takes the next. Nothing about the agent changes either way, which is why
 * logging out of a plan can never break one.
 *
 * THE ORDER
 *
 * Inside "your plans": the maker's own plan, then Copilot when it offers the
 * model, then a key saved with the maker. The person's order decides between
 * plans, OpenRouter credits, this computer and the Gateway.
 *
 * A model on this computer is a different model. So it stands in only when a
 * plan that would have run the pick has run out (or nothing else can run it),
 * never just because a cloud model isn't in a plan. The other way round is
 * never done: a pick that says "never leaves this computer" does not leave.
 */

import { PLANS_WITH_YOU, bareModel, isOutsideAgentModel, makerOfModel, modelKey, OWN_CHOICE, readStoredModel, type ModelPick, type PaidBy, type PayWay, type PlanId } from '@harness/core';
import { sellerEngine, viaModel, type PoolEngine } from './engines.js';

/** One way to run a pick. */
export interface Way {
  /** Same for the same engine and model: what a plan that ran out is remembered by, with `plan`. */
  key: string;
  /** What the engine is handed: `via:<engine>:<model>` or `acp:<program>`. */
  engineModel: string;
  /** For a program: the model to set in it, or null for its own choice. Absent for an engine. */
  agentModel?: string | null;
  /** The engine's own name for usage rows. */
  engine: string;
  /** The bare model id a turn names. */
  model: string;
  paid: PaidBy;
}

export interface PlanState {
  /** Its program is logged in and here. */
  program: string | null;
  /** A key is saved with the maker, for this engine. */
  key: PoolEngine | null;
  /** Until when it is not tried, in ms. */
  restUntil: number;
  /** Same, for the key: a plan that ran out says nothing about the key beside it. */
  keyRestUntil: number;
  /** The models its program lists, by its own ids. Null: not known, so it is asked. */
  offers: readonly string[] | null;
  /** The models the key's account lists. */
  keyOffers: readonly string[] | null;
  /** A list that isn't complete: a model not on it is still worth asking for. */
  open: boolean;
}

export interface SellerState {
  name: string;
  restUntil: number;
  /** The plan this company is (core PLAN_SELLER), when it is one. */
  plan?: PlanId | null;
  /** What agents use there when nobody picked a model: only for a plan. */
  first?: string | null;
}

export interface PaySnapshot {
  now: number;
  order: readonly PayWay[];
  hereOnly: boolean;
  plans: Partial<Record<PlanId, PlanState>>;
  copilot: { on: boolean; restUntil: number; offers: readonly string[] | null };
  credits: { on: boolean; restUntil: number; offers: readonly string[] | null };
  gateway: { on: boolean; restUntil: number; offers: readonly string[] | null };
  /** Companies from the catalog the person has a key for, by id. */
  sellers?: Readonly<Record<string, SellerState>>;
  local: ReadonlyArray<{ name: string; engine: 'local' | 'ollama' }>;
  /** The model a maker's agents get when nobody picked one, by maker. */
  defaults: Readonly<Record<string, string>>;
  /** What the way is called, for the receipt. */
  labels: { plan: (id: PlanId) => string; key: (id: PlanId) => string };
}

const MAKER_PLAN: Readonly<Record<string, PlanId>> = { anthropic: 'claude', openai: 'openai', google: 'googlegemini', xai: 'x', kimi: 'kimi', mistral: 'mistralai' };
/** The order "Lobstack picks" goes through the plans in. */
const AUTO_MAKERS = ['anthropic', 'openai', 'google', 'mistral', 'xai', 'kimi'] as const;
const OR_MAKER: Readonly<Record<string, string>> = { 'x-ai': 'xai', mistralai: 'mistral' };

/** The seller's own spelling of a model, or null when it doesn't have it. */
function match(offers: readonly string[] | null, model: string): string | null {
  if (!offers) return null;
  const key = modelKey(model);
  return offers.find((o) => o === model) ?? offers.find((o) => modelKey(o) === key) ?? null;
}

interface Found {
  way: Way;
  pay: PayWay;
  rest: number;
}

const engineWay = (engine: PoolEngine, model: string, paid: Omit<PaidBy, 'model'>): Way => ({
  key: `${engine}:${model}`,
  engineModel: viaModel(engine, model),
  engine: engine === 'gateway' ? 'lobstack' : engine === 'copilot' ? 'copilot' : engine === 'local' || engine === 'ollama' ? 'local' : 'byok',
  model,
  paid: { ...paid, model },
});

/** Everything in "your plans" that runs this maker's model, best first, resting or not. */
function planWays(maker: string, model: string | null, s: PaySnapshot): Found[] {
  const out: Found[] = [];
  const planId = MAKER_PLAN[maker];
  const plan = planId ? s.plans[planId] : undefined;
  if (planId && plan?.program) {
    const own = model === null || model === OWN_CHOICE;
    const named = own ? null : (match(plan.offers, model) ?? (plan.open || !plan.offers ? model : null));
    if (own || named) {
      out.push({
        way: {
          key: `${plan.program}:${named ?? OWN_CHOICE}`,
          engineModel: plan.program,
          agentModel: named,
          engine: 'acp',
          model: named ?? OWN_CHOICE,
          paid: { way: 'plans', plan: planId, label: s.labels.plan(planId), model: named ?? OWN_CHOICE },
        },
        pay: 'plans',
        rest: plan.restUntil,
      });
    }
  }
  const real = model === null || model === OWN_CHOICE ? (s.defaults[maker] ?? null) : model;
  if (!real) return out;
  if (s.copilot.on) {
    const at = match(s.copilot.offers, real);
    if (at) out.push({ way: engineWay('copilot', at, { way: 'plans', plan: 'githubcopilot', label: s.labels.plan('githubcopilot') }), pay: 'plans', rest: s.copilot.restUntil });
  }
  if (planId && plan?.key) {
    /* A list that couldn't be read is no reason to refuse: the company answers for itself. */
    const at = plan.keyOffers ? match(plan.keyOffers, real) : real;
    if (at) out.push({ way: engineWay(plan.key, at, { way: 'key', plan: planId, label: s.labels.key(planId) }), pay: 'plans', rest: plan.keyRestUntil });
  }
  return out;
}

/** `openai/gpt-oss-120b:free` as its maker would write it. */
const bareName = (id: string): string => id.slice(id.lastIndexOf('/') + 1).replace(/:[a-z]+$/, '');

function creditWay(id: string, s: PaySnapshot): Found[] {
  if (!s.credits.on) return [];
  const at = s.credits.offers?.find((o) => o === id) ?? (id.startsWith('openrouter/') || !s.credits.offers ? id : match(s.credits.offers, id));
  return at ? [{ way: engineWay('openrouter', at, { way: 'credits', plan: 'openrouter', label: 'Your OpenRouter credits' }), pay: 'credits', rest: s.credits.restUntil }] : [];
}

function gatewayWay(model: string, s: PaySnapshot): Found[] {
  if (!s.gateway.on) return [];
  const at = model === 'auto' ? 'auto' : match(s.gateway.offers, model);
  return at ? [{ way: engineWay('gateway', at, { way: 'gateway', plan: null, label: 'Lobstack Gateway' }), pay: 'gateway', rest: s.gateway.restUntil }] : [];
}

/** Straight from the company the person picked it from, on their key there. */
function sellerWays(seller: string, model: string, s: PaySnapshot): Found[] {
  const at = s.sellers && Object.hasOwn(s.sellers, seller) ? s.sellers[seller] : undefined;
  return at ? [{ way: engineWay(sellerEngine(seller), model, { way: 'key', plan: at.plan ?? null, label: `Your ${at.name} ${at.plan && at.plan !== 'deepseek' ? 'plan' : 'key'}` }), pay: 'plans', rest: at.restUntil }] : [];
}

/** The plans that are companies in the catalog, each on the model it starts with. */
const sellerPlanWays = (s: PaySnapshot): Found[] => Object.entries(s.sellers ?? {}).flatMap(([id, at]) => (at.plan && at.first ? sellerWays(id, at.first, s) : []));

function localWays(s: PaySnapshot, first?: string): Found[] {
  const list = first ? [...s.local].sort((a, b) => Number(b.name === first) - Number(a.name === first)) : s.local;
  return list.map((m) => ({ way: engineWay(m.engine, m.name, { way: 'local', plan: null, label: 'On this computer' }), pay: 'local' as const, rest: 0 }));
}

/** In the person's order; ways inside one step keep the order they were found in. */
function inOrder(found: Found[], order: readonly PayWay[]): Found[] {
  const at = (p: PayWay): number => {
    const i = order.indexOf(p);
    return i < 0 ? order.length : i;
  };
  return found.map((f, i) => ({ f, i })).sort((a, b) => at(a.f.pay) - at(b.f.pay) || a.i - b.i).map((x) => x.f);
}

function find(pick: ModelPick, s: PaySnapshot): Found[] {
  switch (pick.kind) {
    case 'local':
      return localWays(s, pick.name);
    case 'auto':
      return inOrder([...AUTO_MAKERS.flatMap((m) => planWays(m, null, s)), ...sellerPlanWays(s), ...creditWay('openrouter/auto', s), ...localWays(s).slice(0, 1), ...gatewayWay('auto', s)], s.order);
    case 'or': {
      const cut = pick.id.indexOf('/');
      const by = OR_MAKER[pick.id.slice(0, cut)] ?? pick.id.slice(0, cut);
      const model = pick.id.slice(cut + 1).replace(/:[a-z]+$/, '');
      /* The person named OpenRouter, so its credits come first; the same model elsewhere stands in. */
      return [...creditWay(pick.id, s), ...inOrder([...planWays(by, model, s), ...gatewayWay(model, s)], s.order), ...localWays(s).slice(0, 1)];
    }
    case 'sell': {
      /* The person named the company, so nobody else is sent the work. Another of its own kind only when a known maker makes it. */
      const by = makerOfModel(bareName(pick.model));
      const same = by ? [...planWays(by, bareName(pick.model), s), ...gatewayWay(bareName(pick.model), s)] : [];
      return [...sellerWays(pick.seller, pick.model, s), ...inOrder(same, s.order), ...localWays(s).slice(0, 1)];
    }
    case 'pick': {
      const plans = planWays(pick.maker, pick.model, s);
      const real = pick.model === OWN_CHOICE ? (s.defaults[pick.maker] ?? 'auto') : pick.model;
      const others = [...creditWay(`${pick.maker}/${real}`, s), ...gatewayWay(real, s)];
      const local = localWays(s).slice(0, 1);
      return plans.length ? inOrder([...plans, ...others, ...local], s.order) : [...inOrder(others, s.order), ...local];
    }
  }
}

/** Every way to run what is stored on an agent, best first. Empty: nothing connected can. */
export function waysFor(stored: string, s: PaySnapshot): Way[] {
  const pick = readStoredModel(stored);
  if (!pick) return [];
  const found = find(pick, s).filter((f) => !s.hereOnly || f.pay === 'local');
  const awake = found.filter((f) => f.rest <= s.now);
  const seen = new Set<string>();
  return awake.map((f) => f.way).filter((w) => !seen.has(w.key) && Boolean(seen.add(w.key)));
}

/** An agent whose program was picked on its own (Settings › Agents), with a model in it: that program first. */
export function programFirst(runtime: string, ways: Way[]): Way[] {
  return isOutsideAgentModel(runtime) ? [...ways].sort((a, b) => Number(b.engineModel === runtime) - Number(a.engineModel === runtime)) : ways;
}

/** For work nobody is there for: without the plans whose company doesn't sell them for that. */
export const aloneWays = (ways: Way[]): Way[] => ways.filter((w) => !w.paid.plan || !PLANS_WITH_YOU.has(w.paid.plan));

/** What nothing connected can run, said with what to do about it. */
export function nothingRuns(name: string, s: PaySnapshot, stored: string): string {
  if (s.hereOnly) return 'Agents only use models on this computer right now, and there isn’t one here. Get one in the Store, or turn that off in Settings › Privacy and Security.';
  const pick = readStoredModel(stored);
  if (pick?.kind === 'local') return `${name} isn’t running on this computer. Start it in Settings › Models and Plans, or pick another model.`;
  const resting = pick ? find(pick, s).filter((f) => f.rest > s.now) : [];
  if (resting.length) return `Everything that can run ${name} has run out for now. Add another way to pay in Settings › Models and Plans, or pick another model.`;
  return `Nothing you’ve connected can run ${name}. Log in to a plan in Settings › Models and Plans, or pick another model.`;
}

export const makerPlan = (maker: string): PlanId | null => MAKER_PLAN[maker] ?? null;
export const makerOf = (stored: string): string | null => {
  const p = readStoredModel(stored);
  return p?.kind === 'pick' ? p.maker : p?.kind === 'or' ? 'openrouter' : p?.kind === 'sell' ? p.seller : p?.kind === 'local' ? 'local' : p ? 'lobstack' : makerOfModel(bareModel(stored));
};
