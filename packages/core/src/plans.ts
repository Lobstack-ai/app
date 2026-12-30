/**
 * Plans and models, as LobstackOS shows them (Settings › Models and Plans, and
 * the picker on every model button).
 *
 * A plan is what the person pays a company for. A model is what thinks. Each
 * agent names a model; which plan, key or computer it runs on is worked out
 * when it starts, in the order the person set ("When a Plan Runs Out"). So an
 * agent's model never has to change because a plan ran out or was logged out.
 */

import type { PlanMakes } from './making.js';

export type PlanId = 'claude' | 'openai' | 'googlegemini' | 'githubcopilot' | 'x' | 'kimi' | 'mistralai' | 'huggingface' | 'deepseek' | 'openrouter' | 'opencode' | 'minimax' | 'ollama' | 'stepfun' | 'poe';
export const PLAN_IDS: readonly PlanId[] = ['claude', 'openai', 'googlegemini', 'githubcopilot', 'x', 'kimi', 'mistralai', 'huggingface', 'deepseek', 'openrouter', 'opencode', 'minimax', 'ollama', 'stepfun', 'poe'];

/**
 * Plans that are a company in the catalog: they sell many makers' models, or
 * their own, and agents reach them the way they reach any company there
 * (`sell:<seller>/<model>`). What makes them a plan is that a subscription, or
 * the company's own log in, is behind the key.
 */
export const PLAN_SELLER: Readonly<Partial<Record<PlanId, string>>> = {
  huggingface: 'huggingface',
  deepseek: 'deepseek',
  opencode: 'opencode-go',
  minimax: 'minimax-coding-plan',
  ollama: 'ollama-cloud',
  stepfun: 'stepfun-ai-step-plan',
  poe: 'poe',
};
export const planOfSeller = (seller: string): PlanId | null => PLAN_IDS.find((p) => PLAN_SELLER[p] === seller) ?? null;

/**
 * Plans whose company sells them for work the person is there for (Kimi Code
 * and MiniMax's M Plan both say so). Agents working on their own, on a
 * schedule or for another agent's program, use another way.
 */
export const PLANS_WITH_YOU: ReadonlySet<PlanId> = new Set(['kimi', 'minimax']);

/** What agents fall back through, best first. `credits` is OpenRouter's, and only there once it is connected. */
export type PayWay = 'plans' | 'credits' | 'local' | 'gateway';

export interface PlanView {
  id: PlanId;
  /** Connected, and agents can use it now. */
  on: boolean;
  /** The company's own login, or a key the person pasted. Null when not connected. */
  by: 'login' | 'key' | null;
  /** "Max 5×", when the company says which plan it is. */
  plan: string | null;
  account: string | null;
  since: string | null;
  /** Null when the company doesn't say how much is left. Never guessed. */
  used: { share: number; resetsAt: string | null } | null;
  /** A plan that has run out, until this time: agents use the next way to pay. */
  outUntil: string | null;
  /** OpenRouter: the monthly limit the person set, what went this month, and only hosts that keep nothing. */
  credits: { capUsd: number; spentUsd: number; keepPrivate: boolean } | null;
  /** The company's program has to be fetched first: about how big. */
  installMb: number | null;
  /** Why it isn't working, in one plain line. */
  problem: string | null;
  /** Pictures and video agents can make with it (making.ts). Absent: none, or it isn't connected. */
  makes?: PlanMakes;
}

export interface ModelMaker {
  /** `lobstack`, `anthropic`, `openai`, `google`, `xai`, `mistral`, `openrouter`, `local`, or another maker's own. */
  id: string;
  name: string;
  /** The plan that pays for its models. */
  plan: PlanId | null;
}

export interface ModelChoice {
  /** What an agent stores: `auto`, `pick:<maker>/<model>`, `local:<file or name>`, `or:<id>`, `sell:<seller>/<its own id>`. */
  id: string;
  name: string;
  maker: string;
  /** What it is good at, in a few words. For a model on this computer: "Never leaves this computer". */
  note: string;
  tag: string | null;
  /** Dollars for a million tokens at the pay-per-use price, null when nobody publishes one. */
  inUsd: number | null;
  outUsd: number | null;
  /** Tokens it can read at once. */
  ctx: number | null;
  /** How it would be paid for if an agent started now. Null: nothing connected can run it. */
  pays: { way: PayWay | 'auto' | 'key'; plan: PlanId | null; label: string } | null;
}

/* ---- the whole catalog (models.dev) ---- */

export type CatalogFilter = 'tools' | 'thinks' | 'sees' | 'hears' | 'watches' | 'open' | 'free' | 'makes';
/** `top`: sold by many, and not old. */
export type CatalogSort = 'top' | 'new' | 'cheap' | 'long' | 'sold';

/** One model, however many sell it. */
export interface CatalogModel {
  /** models.dev's own name for it: `openai/gpt-oss-120b`. */
  id: string;
  name: string;
  /** Whose logo it carries. */
  maker: string;
  makerName: string;
  note: string;
  /** YYYY-MM-DD, or empty. */
  released: string;
  ctx: number | null;
  /** Can use apps, so an agent can run on it. */
  tools: boolean;
  thinks: boolean;
  sees: boolean;
  /** Takes recordings, and takes video. */
  hears: boolean;
  watches: boolean;
  /** Anybody may download it. */
  open: boolean;
  /** Somebody gives it away. */
  free: boolean;
  /** `image`, `audio` or `video`, when it doesn't answer in words. */
  gives: string | null;
  sellers: number;
  /** Dollars for a million tokens: from its maker, or the cheapest company people know, or anybody. Null when none says. */
  inUsd: number | null;
  outUsd: number | null;
}
export interface CatalogOffer {
  seller: string;
  sellerName: string;
  /** The seller's own name for the model. */
  model: string;
  inUsd: number | null;
  outUsd: number | null;
  /** The person has a key there. */
  on: boolean;
  /** The model's own maker, a company people know by name, or one of the hundreds that resell. */
  shop: 'maker' | 'known' | 'other';
  /** Lobstack can use a key there. */
  takesKey: boolean;
  /** The seller's own page. */
  site: string | null;
}
export interface CatalogPage {
  /** When the list was read. */
  at: string | null;
  total: number;
  found: number;
  models: CatalogModel[];
  makers: Array<{ id: string; name: string; count: number }>;
  sellers: Array<{ id: string; name: string; count: number; on: boolean; takesKey: boolean }>;
}

/** A company the person added a key for, from the catalog. */
export interface SellerView {
  id: string;
  name: string;
  since: string;
  /** False: the company answers its list to anybody, so only the first job can tell whether the key is good. */
  checked: boolean;
  /** How many of its models an agent can use. */
  models: number;
  problem: string | null;
}

export interface ModelsView {
  /** For new agents and anything that doesn't pick its own. */
  default: string;
  makers: ModelMaker[];
  models: ModelChoice[];
  plans: PlanView[];
  /** Other companies the person has a key for. */
  sellers: SellerView[];
  /** How many models the whole catalog has, and how many companies sell them. */
  catalog: { models: number; sellers: number };
  order: PayWay[];
  /** The model each agent uses, by agent id. One not listed uses the default. */
  agents: Record<string, string>;
  gateway: { on: boolean; monthUsd: number | null; limitUsd: number | null };
  /** Which part of this computer runs local models. */
  runOn: { value: string; options: Array<{ value: string; label: string; note: string }> };
  /** When the list of models was last read, and from where. */
  list: { at: string | null; from: string };
  /** How many OpenRouter has, once connected: the picker searches them with `models.search`. */
  openrouterCount: number | null;
}

/** Where connecting a plan has got to. The sheet's middle steps follow it. */
export interface PlanProgress {
  plan: PlanId;
  /**
   * Counts up with every step. A step and the answer to `plan.start` come by
   * different ways and can arrive in either order: the higher one is the news.
   * In 0.13.0 the answer came second, still saying "checking", and wiped out
   * OpenRouter's page before it was ever opened.
   */
  n: number;
  state: 'installing' | 'waiting' | 'checking' | 'ready' | 'error' | 'cancelled';
  /** The company's page the person logs in on, when Lobstack is given one, and a code to type there. */
  url: string | null;
  code: string | null;
  /** 0 to 1 while installing. */
  progress: number | null;
  message: string | null;
  account: string | null;
  planName: string | null;
  /** The company has no login another app may use: `url` is where a key is made, `message` says why, and `plan.key` takes it. */
  needsKey?: true;
  /**
   * This app is on another computer than the person's browser, so the page's
   * answer has to be brought here with `plan.paste`: a `code` it shows, or the
   * `address` of the page that won't open at the end.
   */
  paste?: 'code' | 'address';
}
