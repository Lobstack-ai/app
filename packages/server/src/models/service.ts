/**
 * Models and Plans: the one place that knows what the person pays for, which
 * models that gives their agents, and what runs an agent right now.
 *
 * The screens read `view`; a run asks `waysFor` when it starts and tells
 * `stopped` when a way turned out to be used up. Logging in is each company's
 * own program or page (runtime planPrograms.ts, openrouter.ts). Which plan it
 * is and how much is used is said only when the company says it.
 */

import {
  CAREFUL_READERS,
  MAKER_IDS,
  type CatalogModel,
  type CatalogOffer,
  type CatalogPage,
  ErrorCodes,
  PLAN_IDS,
  PLAN_SELLER,
  planOfSeller,
  ProtocolError,
  MODEL_MAKERS,
  OWN_CHOICE,
  bareModel,
  cleanRuntime,
  isOutsideAgentModel,
  makerOfModel,
  modelChoiceId,
  modelKey,
  needsPlans,
  parseModelChoice,
  prettyModelName,
  readStoredModel,
  DEFAULT_MODEL_POLICY,
  type AgentRuntime,
  type Bot,
  type Id,
  type ModelChoice,
  type ModelDescriptor,
  type ModelMaker,
  type ModelsView,
  type PayWay,
  type PlanFacts,
  type PlanId,
  type PlanMakes,
  type PlanProgress,
  type PlanView,
  type StartSessionSpec,
  type WayStop,
  ROUTER_NAME,
} from '@harness/core';
import { idOfOffered, type AcpAgentLaunch, type ByokHost, type Paste, type PlanProgram, type PlanUse } from '@harness/runtime';
import type { Store } from '@harness/store';
import { log } from '../logger.js';
import { MakeMedia, type MakeMediaOptions, type MakerKey } from '../makeMedia/index.js';
import type { ByokVendor } from '../providers.js';
import { redact } from '../vault.js';
import type { ModelsCatalog } from './catalog.js';
import { addressOf } from './catalog.js';
import { mayReadCareful } from '../careful.js';
import { parseVia, sellerEngine, sellerOf, type EnginePool, type PoolEngine } from './engines.js';
import { huggingFaceAgain, huggingFaceCan, huggingFaceLogin, huggingFaceOut, huggingFaceWho, LoggedOut, type HfLogin } from './huggingface.js';
import { ASK_ABOUT, KEY_PLACES, SELLER_PLACES, type PlanKeys, type SellerKey } from './keys.js';
import { everyday, worthShowing, type ListedModel, type ModelsList } from './list.js';
import { openRouterKey, openRouterLogin, openRouterModels, openRouterPrivate, type OpenRouterModel } from './openrouter.js';
import { aloneWays, makerPlan, nothingRuns, programFirst, waysFor, type PaySnapshot, type PlanState, type Way } from './resolver.js';
import { cleanOrder, monthOf, nextMonth, type PlanRecord, type StateFile } from './state.js';

/** A plan that ran out without saying for how long is asked again after this. */
const REST_MS = 30 * 60_000;
/** Lists and plan facts older than this are read again when somebody looks. */
const FRESH_MS = 10 * 60_000;
const NIGHT_MS = 24 * 60 * 60_000;
/** How long a run, and how long the page, waits for a company's list the first time. */
const RUN_WAIT_MS = 8_000;
const PAGE_WAIT_MS = 1_200;
const DEFAULT_CAP_USD = 25;

/** The programs that are a plan's own way in. Gemini's is not: see `KEY_ONLY`. */
export const PLAN_PROGRAMS: Readonly<Partial<Record<PlanId, string>>> = { claude: 'acp:claude-code', openai: 'acp:codex', x: 'acp:grok-build', kimi: 'acp:kimi', mistralai: 'acp:mistral-vibe' };
const COPILOT_PROGRAM = 'acp:copilot';

const PLAN_NAME: Readonly<Record<PlanId, string>> = { claude: 'Claude', openai: 'ChatGPT', googlegemini: 'Gemini', githubcopilot: 'GitHub Copilot', x: 'Grok', kimi: 'Kimi', mistralai: 'Vibe', huggingface: 'Hugging Face', deepseek: 'DeepSeek', openrouter: 'OpenRouter', opencode: 'OpenCode Go', minimax: 'MiniMax', ollama: 'Ollama Cloud', stepfun: 'StepFun', poe: 'Poe' };
const PROGRAM_NAME: Readonly<Partial<Record<PlanId, string>>> = { claude: 'Claude Code', openai: 'Codex', githubcopilot: 'GitHub Copilot', x: 'Grok Build', kimi: 'Kimi Code', mistralai: 'Mistral Vibe' };

/**
 * Why a plan is connected with a key and not its login, in the words the
 * sheet shows. Google does not let another app use a personal plan
 * (geminicli.com/docs/resources/tos-privacy). xAI does, through its own
 * program (docs.grok.com/build/cli/headless-scripting), since Grok Build.
 */
const KEY_ONLY: Readonly<Partial<Record<PlanId, string>>> = {
  googlegemini: 'Google doesn’t let other apps use a Google AI plan. Make a key in Google AI Studio and paste it here. Google bills what it uses.',
  deepseek: 'DeepSeek has no plan to log in to. Make a key there and paste it here. You add money there, and DeepSeek takes from it what agents use.',
  opencode: 'Your Go plan comes with a key for other apps. Copy it there and paste it here.',
  minimax: 'Your plan has its own key, which starts with sk-cp. Copy it there and paste it here. MiniMax sells the plan for work you’re there for, so agents working on their own use another way.',
  ollama: 'Ollama gives other apps a key for your plan. Make one there and paste it here.',
  stepfun: 'Step Plan comes with a key for other apps. Copy it there and paste it here.',
  poe: 'Poe gives other apps a key for your points. Copy it there and paste it here.',
};

/** What agents start on in a plan that sells many makers' models: the newest that matches, so it moves on by itself. */
const STARTS_ON: Readonly<Partial<Record<PlanId, RegExp>>> = {
  huggingface: /\/GLM-[\d.]+$/,
  deepseek: /flash$/,
  opencode: /^glm-[\d.]+$/,
  minimax: /^MiniMax-M[\d.]+$/,
  ollama: /^glm-[\d.]+$/,
  stepfun: /^step-[\d.]+$/,
  poe: /gemini-[\d.]+-flash$/,
};

const BACKENDS: Readonly<Record<string, { label: string; note: string }>> = {
  cuda: { label: 'NVIDIA Graphics', note: 'Through CUDA. The model has to fit in the card’s own memory to stay quick' },
  rocm: { label: 'Radeon Graphics, ROCm', note: 'AMD’s own way. Needs the AMD ROCm driver' },
  vulkan: { label: 'Graphics', note: 'Through Vulkan. Works with every model here' },
  metal: { label: 'Apple Graphics', note: 'Through Metal, with this Mac’s own memory' },
  cpu: { label: 'Processor', note: 'Slowest. Leaves the graphics free for other things' },
};

export interface ModelsServiceOptions {
  state: StateFile;
  list: ModelsList;
  /** The whole catalog, for the Store and for searching. */
  catalog: ModelsCatalog;
  keys: PlanKeys;
  pool: EnginePool;
  /** The daemon's own engine: which it is, and itself. */
  base: () => AgentRuntime;
  hereOnly: () => boolean;
  /** Has a Lobstack key, so the Gateway can be paid. */
  gatewayOn: () => Promise<boolean>;
  /** A plan's program (runtime planPrograms.ts), and where it is on this computer. */
  program: (plan: PlanId) => PlanProgram | null;
  launch: (runtime: string) => Promise<AcpAgentLaunch | null>;
  /** Install a program from Lobstack's pinned copy. Throws with why it couldn't. */
  install: (runtime: string) => Promise<void>;
  local: {
    /** The model Lobstack runs itself, when it is on. */
    chosen: () => { alias: string | null; backend: string | null };
    backends: () => Promise<string[]>;
    runOn: (backend: string | null) => Promise<unknown>;
    /** An Ollama the person runs. */
    ollama: () => Promise<string[]>;
    /** One that is downloading now. */
    coming?: () => Promise<{ name: string; percent: number } | null>;
  };
  /** The person's browser is on another computer, and `callback` is this app's own https address for an answer. */
  away?: { callback: string } | null;
  /** How often a download is looked at. */
  lookMs?: number;
  emit: { changed: () => void; step: (p: PlanProgress) => void };
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Tests only: where the companies that make pictures and video are. */
  making?: Partial<Pick<MakeMediaOptions, 'at' | 'hub' | 'download' | 'pause'>>;
}

interface Flow {
  plan: PlanId;
  abort: AbortController;
  last: PlanProgress;
  /** What was found out, kept only when the person allows it. */
  facts: PlanFacts | null;
  offers: string[] | null;
  /** This flow did the login, so not allowing it undoes it. */
  ours: boolean;
  /** OpenRouter's key, in memory until it is allowed. */
  key: string | null;
  /** Hugging Face's, the same way. */
  hf?: HfLogin | null;
  /** Where what the person pastes goes, while a page asks for it. */
  paste?: Paste | null;
}

/** What an agent's run is told: the ways, best first, and what to say when there is none. */
export interface RunWays {
  ways: Way[];
  none: string;
}

const bad = (message: string): never => {
  throw new ProtocolError(ErrorCodes.BAD_REQUEST, message);
};
const said = (err: unknown): string => redact(err instanceof Error ? err.message : String(err)).slice(0, 300);

export class ModelsService {
  private flow: Flow | null = null;
  /** Every step of every log in, counted (`PlanProgress.n`). */
  private steps = 0;
  private readonly offers = new Map<PoolEngine, { at: number; list: ModelDescriptor[] | null; reading: Promise<void> | null; late: boolean }>();
  private readonly factsAt = new Map<PlanId, number>();
  private readonly here = new Map<string, { installed: boolean; mb: number | null }>();
  private or: { at: number; models: OpenRouterModel[] } | null = null;
  private orReading: Promise<void> | null = null;
  private ollamaSeen: { at: number; names: string[] } = { at: 0, names: [] };
  /** Ways that said they don't have the model, until when. In memory: tomorrow they may. */
  private readonly refused = new Map<string, number>();
  private gatewayRest = 0;
  private copilotAsked = 0;
  private readonly keyRest = new Map<PlanId, number>();
  private readonly sellerRest = new Map<string, number>();
  private held = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private backends: string[] | null = null;

  /** Pictures and short videos, made with what is connected here (makeMedia/). */
  readonly making: MakeMedia;

  constructor(private readonly o: ModelsServiceOptions) {
    this.making = new MakeMedia({
      keys: () => this.makerKeys(),
      hereOnly: o.hereOnly,
      credits: {
        leftUsd: () => this.openRouterHost.budget!('')?.leftUsd ?? 0,
        hold: (usd) => this.openRouterHost.hold!(usd),
        spent: (usd) => this.openRouterHost.spent!(usd),
        keepPrivate: () => this.month()?.keepPrivate ?? false,
      },
      now: () => this.now,
      ...o.making,
    });
  }

  private get now(): number {
    return (this.o.now ?? Date.now)();
  }
  private get fetch(): typeof fetch {
    return this.o.fetchImpl ?? fetch;
  }
  private get s() {
    return this.o.state.state;
  }
  private save(): void {
    this.o.state.save();
  }
  private changed(): void {
    this.save();
    this.o.emit.changed();
  }

  /** Once an hour, see whether a day has gone by since the list was read. */
  start(): void {
    const look = (): void => {
      if (this.o.list.stale && !this.o.hereOnly()) void this.o.list.refresh().then((ok) => ok && this.o.emit.changed());
      /* A long job can outlast the key it started with. */
      if (!this.o.hereOnly()) void this.renew();
    };
    this.timer = setInterval(look, 20 * 60_000);
    this.timer.unref();
    look();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.flow?.abort.abort();
    this.flow = null;
  }

  /* ---------------------------------------------------------------- */
  /* What is connected                                                 */
  /* ---------------------------------------------------------------- */

  private record(plan: PlanId): PlanRecord | undefined {
    return this.s.plans[plan];
  }

  private newRecord(by: 'login' | 'key', patch: Partial<PlanRecord> = {}): PlanRecord {
    return { by, since: new Date(this.now).toISOString(), account: null, planName: null, used: null, outUntil: null, restUntil: 0, offers: null, ours: false, problem: null, ...patch };
  }

  /** The models an engine's account lists: from memory, read again in the background when old, waited for only the first time. */
  private async offered(engine: PoolEngine, wait = RUN_WAIT_MS): Promise<string[] | null> {
    let e = this.offers.get(engine);
    if (!e) this.offers.set(engine, (e = { at: 0, list: null, reading: null, late: false }));
    if (!e.reading && this.now - e.at > FRESH_MS) {
      const mine = e;
      e.reading = (async () => {
        const list = await (await this.o.pool.get(engine)).offered?.();
        mine.list = list ?? mine.list;
      })()
        .catch((err: unknown) => log().info('models', 'an engine could not list its models', { engine, err: said(err) }))
        .finally(() => {
          mine.at = this.now;
          mine.reading = null;
          /* Somebody was shown the page without it. */
          if (mine.late && mine.list) this.o.emit.changed();
          mine.late = false;
        });
    }
    if (!e.list && e.reading) await Promise.race([e.reading, new Promise((r) => setTimeout(r, wait).unref())]);
    if (!e.list && e.reading) e.late = true;
    return e.list ? e.list.map((m) => m.id) : null;
  }

  private async openRouter(wait: boolean): Promise<OpenRouterModel[] | null> {
    if (!this.orReading && (!this.or || this.now - this.or.at > NIGHT_MS)) {
      this.orReading = openRouterModels(this.fetch)
        .then((models) => void (models.length && (this.or = { at: this.now, models })))
        .catch((err: unknown) => log().info('models', 'OpenRouter’s list could not be read', { err: said(err) }))
        .finally(() => (this.orReading = null));
    }
    if (wait && !this.or && this.orReading) await this.orReading;
    if (this.or) return this.or.models;
    return this.o.list.maker('openrouter')?.models.map((m) => ({ id: m.id, name: m.name, note: m.note, inUsd: m.inUsd, outUsd: m.outUsd, ctx: m.ctx })) ?? null;
  }

  private async copilotOn(): Promise<boolean> {
    if (this.s.left.includes('githubcopilot')) return false;
    if (this.record('githubcopilot')) return true;
    if (this.o.base().engine !== 'copilot' || this.now - this.copilotAsked < 60_000) return false;
    this.copilotAsked = this.now;
    /* The engine this install already runs on: connected, if its program is logged in. */
    const facts = await this.o.base().plan?.().catch(() => null);
    if (!facts?.loggedIn) return false;
    this.s.plans.githubcopilot = this.newRecord('login', { since: null, account: facts.account, planName: facts.planName, used: facts.used });
    this.save();
    return true;
  }

  private month(): { spentUsd: number; capUsd: number; keepPrivate: boolean } | null {
    const c = this.s.credits;
    if (!c) return null;
    if (c.month !== monthOf(this.now)) Object.assign(c, { month: monthOf(this.now), spentUsd: 0 });
    return c;
  }

  /** What OpenRouter calls go through: the monthly limit before each one, the person's choice of hosts on each one. */
  readonly openRouterHost: ByokHost = {
    label: 'OpenRouter',
    body: () => (this.month()?.keepPrivate === false ? {} : { provider: { zdr: true, data_collection: 'deny' } }),
    budget: (model) => {
      const c = this.month();
      if (!c) return { leftUsd: 0, price: null, resetsAt: null };
      const m = this.or?.models.find((x) => x.id === model) ?? this.o.list.maker('openrouter')?.models.find((x) => x.id === model);
      return { leftUsd: c.capUsd - c.spentUsd - this.held, price: m && m.inUsd !== null && m.outUsd !== null ? { in: m.inUsd, out: m.outUsd } : null, resetsAt: nextMonth(this.now) };
    },
    hold: (usd) => {
      this.held += usd;
      let open = true;
      return () => {
        if (open) this.held = Math.max(0, this.held - usd);
        open = false;
      };
    },
    spent: (usd) => {
      const c = this.month();
      if (!c || !(usd > 0)) return;
      c.spentUsd += usd;
      this.save();
    },
  };

  /** The keys pictures and video can be made with, each with the address it was saved for. A plan's own program has none to give. */
  private async makerKeys(): Promise<MakerKey[]> {
    await this.renew();
    const all = await Promise.all(
      MAKER_IDS.map(async (id): Promise<MakerKey | null> => {
        const seller = PLAN_SELLER[id];
        if (seller) {
          const r = this.s.sellers[seller];
          const kept = r && !r.problem ? await this.o.keys.readSeller(seller).catch(() => null) : null;
          return kept ? { id, key: kept.key, baseUrl: kept.baseUrl, planName: r!.planName ?? null } : null;
        }
        const r = this.record(id);
        if (this.s.left.includes(id) || (r?.by === 'key' && r.problem) || (id === 'openrouter' && !this.s.credits)) return null;
        const kept = await this.o.keys.read(id).catch(() => null);
        return kept ? { id, ...kept, planName: null } : null;
      }),
    );
    return all.filter((k): k is MakerKey => k !== null);
  }

  /**
   * What a plan's row says it makes. ChatGPT's own program makes pictures on
   * every plan but the free one, for the agents that run on it.
   */
  private makesOf(id: PlanId): { makes?: PlanMakes } {
    const makes = this.making.makes(id) ?? (id === 'openai' && this.record(id)?.by === 'login' && !this.record(id)?.problem && /./.test(this.record(id)?.planName ?? '') && !/free/i.test(this.record(id)!.planName!) ? { kinds: ['image' as const], needs: null } : null);
    return makes ? { makes } : {};
  }

  private renewing: Promise<void> | null = null;
  /**
   * Hugging Face's log in lasts some hours. In its last quarter it is changed
   * for a new one. The engine reads the key for each call (`sellerKeys`), so
   * a job that is running just carries on.
   */
  private renew(): Promise<void> {
    const seller = PLAN_SELLER.huggingface!;
    const r = this.s.sellers[seller];
    if (!r?.login || r.problem) return Promise.resolve();
    return (this.renewing ??= (async () => {
      const kept = await this.o.keys.readSeller(seller).catch(() => null);
      if (!kept?.login) return;
      this.sellerKeys.set(seller, kept.key);
      if (kept.login.until - this.now > kept.login.lasts / 4) return;
      try {
        if (!kept.login.refresh) throw new LoggedOut('');
        const next = await huggingFaceAgain(kept.login.refresh, this.fetch, this.now);
        await this.o.keys.writeSeller(seller, next.key, next.login);
        this.sellerKeys.set(seller, next.key);
      } catch (err) {
        if (!(err instanceof LoggedOut)) return log().info('models', 'a log in could not be renewed yet', { seller, err: said(err) });
        /* Still good for a while: it is used to the end, and only then does it need the person. */
        if (kept.login.until > this.now) return;
        r.problem = 'Hugging Face logged Lobstack out. Log in again';
        this.changed();
      }
    })().finally(() => (this.renewing = null)));
  }
  private readonly sellerKeys = new Map<string, string>();
  /** The key a company's engine sends, as it is now. */
  sellerKeyNow(seller: string): string | null {
    return this.sellerKeys.get(seller) ?? null;
  }

  /** Everything the resolver reads. */
  private async snapshot(wait = RUN_WAIT_MS): Promise<PaySnapshot> {
    const hereOnly = this.o.hereOnly();
    if (!hereOnly) await this.renew();
    const plans: PaySnapshot['plans'] = {};
    const [copilot, gateway, keyed] = await Promise.all([
      hereOnly ? false : this.copilotOn(),
      hereOnly ? false : this.o.gatewayOn().catch(() => false),
      Promise.all(PLAN_IDS.map(async (p) => [p, !hereOnly && !this.s.left.includes(p) && (await this.o.keys.has(p).catch(() => false))] as const)),
    ]);
    const hasKey = new Map(keyed);
    const lists = new Map<PoolEngine, string[] | null>();
    const ask: PoolEngine[] = [...(copilot ? (['copilot'] as const) : []), ...(gateway ? (['gateway'] as const) : []), ...keyed.flatMap(([p, has]) => (has && p !== 'openrouter' ? [KEY_PLACES[p]!.engine] : []))];
    await Promise.all(ask.map(async (e) => lists.set(e, await this.offered(e, wait))));
    for (const id of PLAN_IDS) {
      if (id === 'githubcopilot' || id === 'openrouter') continue;
      const r = this.record(id);
      const program = r?.by === 'login' && !r.problem ? (PLAN_PROGRAMS[id] ?? null) : null;
      const key = hasKey.get(id) ? KEY_PLACES[id]!.engine : null;
      if (!program && !key) continue;
      plans[id] = {
        program,
        key,
        restUntil: r?.restUntil ?? 0,
        keyRestUntil: this.keyRest.get(id) ?? 0,
        offers: r?.offers ?? null,
        keyOffers: key ? (lists.get(key) ?? null) : null,
        /* Claude Code checks a model it doesn't list with Anthropic; the others run only what they list. */
        open: id === 'claude',
      } satisfies PlanState;
    }
    const credits = Boolean(this.s.credits && hasKey.get('openrouter'));
    const c = this.month();
    const defaults: Record<string, string> = {};
    for (const m of MODEL_MAKERS) {
      const id = this.defaultFor(m.id)?.id;
      if (id) defaults[m.id] = id;
    }
    return {
      now: this.now,
      order: this.s.order,
      hereOnly,
      plans,
      copilot: { on: copilot, restUntil: this.record('githubcopilot')?.restUntil ?? 0, offers: lists.get('copilot') ?? null },
      credits: { on: credits, restUntil: c && c.spentUsd >= c.capUsd ? Date.parse(nextMonth(this.now)) : (this.record('openrouter')?.restUntil ?? 0), offers: credits ? ((await this.openRouter(false))?.map((m) => m.id) ?? null) : null },
      gateway: { on: gateway, restUntil: this.gatewayRest, offers: lists.get('gateway') ?? null },
      sellers: hereOnly ? {} : Object.fromEntries(Object.entries(this.s.sellers).filter(([, r]) => !r.problem).map(([id]) => [id, { name: this.sellerName(id), restUntil: this.sellerRest.get(id) ?? 0, plan: planOfSeller(id), first: this.startsOn(id) }])),
      local: await this.localModels(),
      defaults,
      labels: { plan: (p) => `Your ${PLAN_NAME[p]} plan`, key: (p) => `Your ${KEY_PLACES[p]!.company} key` },
    };
  }

  private async localModels(): Promise<PaySnapshot['local']> {
    const mine = this.o.local.chosen().alias;
    const out: Array<{ name: string; engine: 'local' | 'ollama' }> = mine ? [{ name: mine, engine: 'local' }] : [];
    /* Another server on this computer the person pointed the local engine at. */
    if (!mine && this.o.base().engine === 'local') for (const m of await this.o.base().models().catch(() => [])) out.push({ name: m.id, engine: 'local' });
    if (this.now - this.ollamaSeen.at > 30_000) this.ollamaSeen = { at: this.now, names: await this.o.local.ollama().catch(() => []) };
    for (const name of this.ollamaSeen.names) if (!out.some((m) => m.name === name)) out.push({ name, engine: 'ollama' });
    return out;
  }

  /** What a maker's agents use until somebody picks: its everyday model, among those the plan really has. */
  private defaultFor(maker: string): ListedModel | undefined {
    const all = this.o.list.maker(maker)?.models ?? [];
    const plan = makerPlan(maker);
    const offers = plan ? this.record(plan)?.offers : null;
    if (offers?.length) {
      const have = offers.flatMap((id) => this.o.list.find(maker, id) ?? []);
      const pick = everyday(worthShowing(have, this.now, 3650));
      if (pick) return pick;
    }
    return everyday(worthShowing(all, this.now));
  }

  /* ---------------------------------------------------------------- */
  /* A run                                                             */
  /* ---------------------------------------------------------------- */

  /** An agent nobody picked a model for: exactly the one every agent is made with. */
  private untouched(bot: Pick<Bot, 'modelPolicy' | 'routing'>): boolean {
    const p = bot.modelPolicy;
    return !bot.routing && !p.heavy && p.primary === DEFAULT_MODEL_POLICY.primary && p.light === DEFAULT_MODEL_POLICY.light;
  }

  /**
   * Logged in to Lobstack, and nobody has chosen a default: that is Astacor
   * (Brandon, 2026-12-30). Not where it would move an agent's work onto a
   * smaller model: an order saved when this computer came before Lobstack.
   */
  private async astacorFirst(snap?: PaySnapshot): Promise<boolean> {
    if (this.s.default || this.o.hereOnly() || (!this.s.used && this.o.base().engine !== 'lobstack')) return false;
    if (!(await this.o.gatewayOn().catch(() => false))) return false;
    const { order } = this.s;
    return order.indexOf('gateway') < order.indexOf('local') || (snap ?? (await this.snapshot())).local.length === 0;
  }

  /** What this agent is set to, as it is stored now. Null: a program or an Astac agent, with no model of its own here. */
  private storedFor(bot: Pick<Bot, 'modelPolicy' | 'runtime' | 'routing'>): string | null {
    const primary = bot.modelPolicy.primary;
    if (cleanRuntime(bot.runtime) && !needsPlans(primary)) return null;
    return this.s.default && this.untouched(bot) ? this.s.default : primary;
  }

  /**
   * Every way this agent's next run can go, best first. Null when the plans
   * have no say: the person never used the page and the agent names no pick,
   * so the engine this install runs on takes it, when it can.
   */
  async waysForBot(bot: Bot, opts: { alone?: boolean; careful?: boolean } = {}): Promise<RunWays | null> {
    const runtime = cleanRuntime(bot.runtime);
    if (runtime && !isOutsideAgentModel(runtime)) return null;
    const stored = this.storedFor(bot);
    if (stored === null) return null;
    if (this.untouched(bot) && (await this.astacorFirst())) return this.waysForModel('auto', { runtime, picked: true, ...opts });
    return this.waysForModel(stored, { runtime, ...opts });
  }

  /** Runs on Lobstack, and nobody is logged in to it: then what else is here does the work, as the page says it will. */
  private async unpaid(): Promise<boolean> {
    return this.o.base().engine === 'lobstack' && !(await this.o.gatewayOn().catch(() => false));
  }

  async waysForModel(stored: string, opts: { runtime?: string | null; side?: boolean; alone?: boolean; /** Only what may read Gmail and the like (careful.ts). */ careful?: boolean; /** Not an old id left on an agent: this is what is wanted. */ picked?: boolean } = {}): Promise<RunWays | null> {
    if (!opts.picked && !needsPlans(stored) && !this.s.used && !(await this.unpaid())) return null;
    const snap = await this.snapshot();
    let ways = waysFor(stored, snap).filter((w) => (this.refused.get(w.key) ?? 0) <= this.now);
    if (opts.runtime) ways = programFirst(opts.runtime, ways);
    if (opts.side) ways = ways.filter((w) => !isOutsideAgentModel(w.engineModel));
    if (opts.careful && ways.length) {
      ways = ways.filter((w) => mayReadCareful(w.engineModel, w.engine));
      if (!ways.length) return { ways, none: `Only ${CAREFUL_READERS} can do this, because it reads an app like Gmail. Connect one in Settings › Models and Plans, or pick another model for this agent.` };
    }
    if (opts.alone && ways.length) {
      const held = ways[0]!.paid.plan;
      ways = aloneWays(ways);
      if (!ways.length) return { ways, none: `${held ? `${PLAN_NAME[held]} sells its plan` : 'This plan is'} for work you’re there for, so agents don’t use it on their own. Pick another model for this agent, or connect another plan in Settings › Models and Plans.` };
    }
    if (!ways.length) {
      /* Setup starts a model coming to this computer, and people don't wait for it. */
      const coming = snap.gateway.on || readStoredModel(stored)?.kind === 'local' ? null : await this.o.local.coming?.();
      if (coming) return { ways, none: `${coming.name} is still coming to this computer, ${coming.percent}% so far. Try again when it’s here, or log in to a plan in Settings › Models and Plans.` };
      /* An older id the plans can't place, and the test engine, stay with the engine this install runs on. */
      const leftIt = this.o.base().engine === 'copilot' && this.s.left.includes('githubcopilot');
      if (!needsPlans(stored) && !snap.hereOnly && !leftIt) return null;
      if (this.o.base().engine === 'mock') return { ways: [{ key: `mock:${stored}`, engineModel: bareModel(stored), engine: 'mock', model: bareModel(stored), paid: { way: 'key', plan: null, label: 'Practice engine', model: bareModel(stored) } }], none: '' };
    }
    return { ways, none: nothingRuns(this.nameOf(stored), snap, stored) };
  }

  /** A side job or an Astac program asking for a model by an agent's stored name. */
  async sessionModel(spec: StartSessionSpec, careful = false): Promise<StartSessionSpec> {
    if (spec.agentModel !== undefined || isOutsideAgentModel(spec.model) || spec.model.startsWith('via:')) return spec;
    const found = await this.waysForModel(spec.model, { side: spec.side === true, careful });
    if (!found) return spec;
    const way = found.ways[0];
    if (!way) throw new Error(found.none);
    return { ...spec, model: way.engineModel, ...(way.agentModel !== undefined ? { agentModel: way.agentModel } : {}) };
  }

  /** Changes when the same way has to be opened afresh: another key, another address. */
  revision(way: Way): string {
    const engine = parseVia(way.engineModel)?.engine;
    return `${way.key}#${engine ? this.o.pool.revision(engine) : (way.agentModel ?? '')}`;
  }

  /** A way said it can't serve this now: remember for how long, so nobody asks it again before that. */
  async stopped(way: Way, stop: WayStop): Promise<{ until: string | null }> {
    const plan = way.paid.plan;
    log().info('models', 'a way to pay stopped a run', { way: way.paid.way, plan, why: stop.why, until: stop.until });
    if (stop.why === 'not_offered') {
      this.refused.set(way.key, this.now + NIGHT_MS);
      return { until: null };
    }
    let until = stop.until;
    if (stop.why === 'ran_out' && !until && way.paid.way === 'plans' && plan) {
      /* The error didn't say for how long; the company's own page of limits may. */
      const facts = await this.readFacts(plan).catch(() => null);
      if (facts?.out) until = facts.used?.resetsAt ?? null;
    }
    const at = until ? Date.parse(until) : NaN;
    const rest = Number.isFinite(at) && at > this.now ? at : this.now + REST_MS;
    const seller = sellerOf(parseVia(way.engineModel)?.engine ?? '');
    if (seller) {
      this.sellerRest.set(seller, rest);
      const r = this.s.sellers[seller];
      if (stop.why === 'logged_out' && r) r.problem = r.login ? `${this.sellerName(seller)} logged Lobstack out. Log in again` : `${this.sellerName(seller)} doesn’t accept your key. Add a new one`;
    } else if (way.paid.way === 'gateway') this.gatewayRest = rest;
    else if (way.paid.way === 'key' && plan) {
      this.keyRest.set(plan, rest);
      const r = this.record(plan);
      if (stop.why === 'logged_out' && r?.by === 'key') r.problem = `${KEY_PLACES[plan]!.company} doesn’t accept your key any more. Log out and paste a new one`;
    }
    else if (plan) {
      const r = (this.s.plans[plan] ??= this.newRecord('login', { since: null }));
      if (stop.why === 'logged_out') {
        r.problem = `${PROGRAM_NAME[plan] ?? PLAN_NAME[plan]} is logged out on this computer. Log in again`;
      } else {
        r.restUntil = rest;
        r.outUntil = until && Number.isFinite(at) && at > this.now ? new Date(at).toISOString() : null;
      }
    }
    this.changed();
    return { until };
  }

  /** "Until 3:40 PM" is the screen's to say; this is the sentence a run ends with when work was already done. */
  sentence(way: Way, stop: WayStop, next: Way | undefined): string {
    const what = way.paid.label;
    const why = stop.why === 'ran_out' ? `${what} ran out` : stop.why === 'logged_out' ? `${what} is logged out` : `${what} doesn’t have ${prettyModelName(way.model)}`;
    return next ? `${why} part way through. Send your message again and it carries on with ${next.paid.label.replace(/^Your/, 'your')}.` : `${why} part way through, and nothing else you’ve connected can run this. Add a way to pay in Settings › Models and Plans.`;
  }

  /** An agent program said how its plan stands while it worked. */
  noteUse(agentId: string, use: PlanUse): void {
    const plan = (Object.keys(PLAN_PROGRAMS) as PlanId[]).find((p) => PLAN_PROGRAMS[p] === `acp:${agentId}`);
    const r = plan ? this.record(plan) : undefined;
    if (!r || use.share === null) return;
    const was = r.used?.share ?? -1;
    r.used = { share: use.share, resetsAt: use.resetsAt };
    if (Math.abs(was - use.share) >= 0.01) this.changed();
  }

  /* ---------------------------------------------------------------- */
  /* What the screens show                                             */
  /* ---------------------------------------------------------------- */

  private nameOf(stored: string): string {
    const p = readStoredModel(stored);
    if (!p) return prettyModelName(stored);
    if (p.kind === 'auto') return ROUTER_NAME;
    if (p.kind === 'local') return p.name;
    if (p.kind === 'sell') return this.sold(p.seller, p.model)?.name ?? prettyModelName(p.model.slice(p.model.lastIndexOf('/') + 1));
    if (p.kind === 'or') return this.or?.models.find((m) => m.id === p.id)?.name ?? this.o.list.maker('openrouter')?.models.find((m) => m.id === p.id)?.name ?? prettyModelName(p.id.slice(p.id.indexOf('/') + 1));
    if (p.model === OWN_CHOICE) return `${PROGRAM_NAME[makerPlan(p.maker) ?? 'claude'] ?? 'Its Program'}’s Choice`;
    return this.o.list.find(p.maker, p.model)?.name ?? prettyModelName(p.model);
  }

  private pays(id: string, snap: PaySnapshot): ModelChoice['pays'] {
    const pick = parseModelChoice(id);
    if (pick?.kind === 'auto') {
      const say: Record<PayWay, string> = { plans: 'your plans', credits: 'your OpenRouter credits', local: 'this computer', gateway: 'Lobstack' };
      const [a, b] = snap.hereOnly ? (['local'] as PayWay[]) : this.s.order;
      const first = a ? say[a] : say.plans;
      return { way: 'auto', plan: null, label: `${first.charAt(0).toUpperCase()}${first.slice(1)} first${b ? `, then ${say[b]}` : ''}` };
    }
    const way = waysFor(id, snap).find((w) => (this.refused.get(w.key) ?? 0) <= this.now);
    return way ? { way: way.paid.way, plan: way.paid.plan, label: way.paid.label } : null;
  }

  private choice(maker: string, m: ListedModel, tag: string | null, snap: PaySnapshot): ModelChoice {
    const id = modelChoiceId({ kind: 'pick', maker, model: m.id });
    return { id, name: m.name, maker, note: m.note, tag: tag ?? (m.beta ? 'Beta' : null), inUsd: m.inUsd, outUsd: m.outUsd, ctx: m.ctx, pays: this.pays(id, snap) };
  }

  private orChoice(m: OpenRouterModel, snap: PaySnapshot): ModelChoice {
    const id = modelChoiceId({ kind: 'or', id: m.id });
    return { id, name: m.name, maker: 'openrouter', note: m.note, tag: m.inUsd === 0 && m.outUsd === 0 ? 'Free' : null, inUsd: m.inUsd, outUsd: m.outUsd, ctx: m.ctx, pays: this.pays(id, snap) };
  }

  /** A pick that is on no list any more, or was never on one: shown as what it is, with nothing made up. */
  private loneChoice(id: string, snap: PaySnapshot): ModelChoice {
    const p = parseModelChoice(id)!;
    const maker = p.kind === 'pick' ? p.maker : p.kind === 'local' ? 'local' : p.kind === 'or' ? 'openrouter' : p.kind === 'sell' ? p.seller : 'lobstack';
    const own = p.kind === 'pick' && p.model === OWN_CHOICE;
    return { id, name: this.nameOf(id), maker, note: own ? 'The program picks the model itself' : p.kind === 'local' ? 'Never leaves this computer' : '', tag: null, inUsd: null, outUsd: null, ctx: null, pays: this.pays(id, snap) };
  }

  /** What an agent is set to, as a row of the list: an older id, or a program run on its own, by the row that means the same. */
  private shownFor(bot: Bot): string | null {
    const runtime = cleanRuntime(bot.runtime);
    const primary = bot.modelPolicy.primary;
    if (runtime && !needsPlans(primary)) {
      const plan = (Object.keys(PLAN_PROGRAMS) as PlanId[]).find((p) => PLAN_PROGRAMS[p] === runtime);
      const maker = plan ? MODEL_MAKERS.find((m) => m.plan === plan) : undefined;
      if (maker) return `pick:${maker.id}/${OWN_CHOICE}`;
      return isOutsideAgentModel(runtime) ? runtime : null;
    }
    if (this.untouched(bot)) return null;
    const p = readStoredModel(primary);
    if (!p) return this.o.base().engine === 'local' ? `local:${primary}` : null;
    /* The list may spell the same model another way (a date on the end). */
    const listed = p.kind === 'pick' && p.model !== OWN_CHOICE ? this.o.list.find(p.maker, p.model) : undefined;
    return listed && p.kind === 'pick' ? `pick:${p.maker}/${listed.id}` : modelChoiceId(p);
  }

  /** The default as a row. Before anybody sets one: what every new agent is made with. */
  private async defaultId(snap: PaySnapshot): Promise<string> {
    if (this.s.default) return this.s.default;
    if (await this.astacorFirst(snap)) return 'auto';
    /* An install that runs on this computer answers with the model it has, whatever the agent names. */
    if (!this.s.used && this.o.base().engine === 'local' && snap.local[0]) return `local:${snap.local[0].name}`;
    const made = modelChoiceId(readStoredModel(DEFAULT_MODEL_POLICY.primary)!);
    /* Nobody picked one, and this computer's own model is what answers: that is the one to name. */
    const way = waysFor(DEFAULT_MODEL_POLICY.primary, snap)[0];
    return way?.paid.way === 'local' ? `local:${way.model}` : made;
  }

  async view(store: Store): Promise<ModelsView> {
    this.lookAround(store);
    const snap = await this.snapshot(PAGE_WAIT_MS);
    const plans = await this.planViews(snap);
    const fallback = await this.defaultId(snap);
    const bots = store.bots.list();
    const agents: Record<Id, string> = {};
    for (const b of bots) {
      const id = this.shownFor(b);
      if (id) agents[b.id] = id;
    }

    const models: ModelChoice[] = [
      { id: 'auto', name: ROUTER_NAME, maker: 'lobstack', note: 'Picks a model for each step', tag: null, inUsd: null, outUsd: null, ctx: null, pays: this.pays('auto', snap) },
    ];
    const makers: ModelMaker[] = [];
    for (const m of MODEL_MAKERS) {
      makers.push({ ...m, name: this.o.list.maker(m.id)?.name ?? m.name });
      if (m.id === 'lobstack' || m.id === 'openrouter' || m.id === 'local') continue;
      const shown = worthShowing(this.o.list.maker(m.id)?.models ?? [], this.now);
      /* And whatever the plan's own program lists that the newest don't cover. */
      const offers = m.plan ? (this.record(m.plan)?.offers ?? []) : [];
      const more = offers.flatMap((id) => this.o.list.find(m.id, id) ?? this.unlisted(id)).filter((x) => !shown.some((s) => modelKey(s.id) === modelKey(x.id)));
      const rows = [...shown, ...more];
      const dearest = shown[0];
      const cheapest = [...shown].sort((a, b) => (a.outUsd ?? Infinity) - (b.outUsd ?? Infinity))[0];
      for (const x of rows) models.push(this.choice(m.id, x, shown.length > 2 && x === dearest ? 'Most capable' : shown.length > 2 && x === cheapest && !x.beta ? 'Fast' : null, snap));
      if (m.plan && !offers.length && this.record(m.plan)?.by === 'login' && !this.record(m.plan)?.problem) {
        /* Its program hasn't said what it can run: its own choice, as one row. */
        models.push(this.loneChoice(`pick:${m.id}/${OWN_CHOICE}`, snap));
      }
    }
    for (const id of Object.keys(this.s.sellers)) {
      makers.splice(makers.length - 1, 0, { id, name: this.sellerName(id), plan: planOfSeller(id) });
      for (const x of this.o.catalog.soldBy(id).slice(0, 6)) models.push(this.soldChoice(id, x, snap));
    }
    for (const l of snap.local) {
      models.push({ id: `local:${l.name}`, name: l.name, maker: 'local', note: 'Never leaves this computer', tag: 'Free', inUsd: null, outUsd: null, ctx: null, pays: { way: 'local', plan: null, label: 'On this computer' } });
    }
    /* Everything somebody already picked is on the list, whatever it is. */
    for (const id of new Set([fallback, ...Object.values(agents)])) {
      if (models.some((m) => m.id === id)) continue;
      if (isOutsideAgentModel(id)) {
        const d = (await this.o.launch(id).catch(() => null))?.name.replace(/ \(your login\)$/, '') ?? id.slice(4);
        makers.push({ id: id.slice(4), name: d, plan: null });
        models.push({ id, name: d, maker: id.slice(4), note: 'A program with its own model setting', tag: null, inUsd: null, outUsd: null, ctx: null, pays: null });
        continue;
      }
      const p = parseModelChoice(id);
      if (!p) continue;
      const listed = p.kind === 'pick' ? this.o.list.find(p.maker, p.model) : undefined;
      const at = p.kind === 'or' ? (await this.openRouter(false))?.find((m) => m.id === p.id) : undefined;
      if (p.kind === 'pick' && !makers.some((m) => m.id === p.maker)) makers.push({ id: p.maker, name: prettyModelName(p.maker), plan: null });
      const own = p.kind === 'sell' ? this.sold(p.seller, p.model) : undefined;
      if (p.kind === 'sell' && !makers.some((m) => m.id === p.seller)) makers.push({ id: p.seller, name: this.sellerName(p.seller), plan: null });
      models.push(own && p.kind === 'sell' ? this.soldChoice(p.seller, own, snap) : listed && p.kind === 'pick' ? { ...this.choice(p.maker, listed, null, snap), id } : at ? this.orChoice(at, snap) : this.loneChoice(id, snap));
    }

    const since = new Date(this.now);
    const monthStart = new Date(since.getFullYear(), since.getMonth(), 1).toISOString();
    const gatewayOn = await this.o.gatewayOn().catch(() => false);
    const run = this.o.local.chosen();
    return {
      default: fallback,
      makers,
      models,
      plans,
      sellers: Object.entries(this.s.sellers).map(([id, r]) => ({ id, name: this.sellerName(id), since: r.since, checked: r.checked, models: this.o.catalog.soldBy(id).length, problem: r.problem })),
      catalog: { models: this.o.catalog.current.models.length, sellers: Object.keys(this.o.catalog.current.sellers).length },
      order: [...this.s.order],
      agents,
      gateway: { on: gatewayOn, monthUsd: gatewayOn ? store.usage.gatewaySince(monthStart) : null, limitUsd: null },
      runOn: {
        value: run.backend ?? 'auto',
        options: [{ value: 'auto', label: 'Automatic', note: 'Lobstack picks the fastest way this computer has' }, ...(this.backends ?? (run.backend ? [run.backend] : [])).map((b) => ({ value: b, label: BACKENDS[b]?.label ?? b, note: BACKENDS[b]?.note ?? '' }))],
      },
      list: { at: this.o.list.current.at, from: this.o.list.current.from },
      openrouterCount: this.s.credits ? ((await this.openRouter(false))?.length ?? null) : null,
    };
  }

  /** A model a program lists that models.dev doesn't: its id, and no made-up price. */
  private unlisted(id: string): ListedModel {
    return { id, name: prettyModelName(id), note: '', family: '', released: '', inUsd: null, outUsd: null, ctx: null, beta: false };
  }

  private async planViews(snap: PaySnapshot): Promise<PlanView[]> {
    const spent = this.month();
    await this.making.look();
    return Promise.all(
      PLAN_IDS.map(async (id): Promise<PlanView> => {
        const seller = PLAN_SELLER[id];
        if (seller) {
          const s = this.s.sellers[seller];
          const rest = this.sellerRest.get(seller) ?? 0;
          return {
            id, on: Boolean(s && !s.problem), by: s ? (s.login ? 'login' : 'key') : null, plan: s?.planName ?? null, account: s?.account ?? null, since: s?.since ?? null, used: null,
            outUntil: null, credits: null, installMb: null,
            problem: s?.problem ?? (s && rest > this.now ? `${PLAN_NAME[id]} says it has run out, and not for how long. Lobstack tries it again soon` : null),
            ...this.makesOf(id),
          };
        }
        const r = this.record(id);
        const key = id === 'openrouter' ? snap.credits.on : Boolean(snap.plans[id]?.key) || (!this.s.left.includes(id) && (await this.o.keys.has(id).catch(() => false)));
        const login = id === 'githubcopilot' ? snap.copilot.on || (snap.hereOnly && Boolean(r)) : r?.by === 'login';
        const on = Boolean(login || key);
        const back = r?.outUntil && Date.parse(r.outUntil) > this.now ? r.outUntil : null;
        const resting = r && !back && r.restUntil > this.now;
        const at = this.here.get(id === 'githubcopilot' ? COPILOT_PROGRAM : (PLAN_PROGRAMS[id] ?? ''));
        return {
          id,
          on: on && !(login && !key && r?.problem),
          by: login ? 'login' : key ? 'key' : null,
          plan: on ? (r?.planName ?? null) : null,
          account: on ? (r?.account ?? null) : null,
          since: on ? (r?.since ?? null) : null,
          used: login ? (r?.used ?? null) : null,
          outUntil: on ? (id === 'openrouter' && spent && spent.spentUsd >= spent.capUsd ? nextMonth(this.now) : back) : null,
          credits: id === 'openrouter' && on && spent ? { capUsd: spent.capUsd, spentUsd: Math.round(spent.spentUsd * 10_000) / 10_000, keepPrivate: spent.keepPrivate } : null,
          installMb: at && !at.installed ? at.mb : null,
          problem: r?.problem ?? (on && resting ? `${PLAN_NAME[id]} says it has run out, and not for how long. Lobstack tries it again soon` : null),
          ...(on ? this.makesOf(id) : {}),
        };
      }),
    );
  }

  /** What a look at the page freshens, without making it wait. */
  private lookAround(store: Store): void {
    if (this.o.list.stale && !this.o.hereOnly()) void this.o.list.refresh().then((ok) => ok && this.o.emit.changed());
    if (!this.backends) void this.o.local.backends().then((b) => ((this.backends = b), this.o.emit.changed()), () => (this.backends = []));
    for (const runtime of [...Object.values(PLAN_PROGRAMS), COPILOT_PROGRAM]) {
      if (this.here.has(runtime)) continue;
      this.here.set(runtime, { installed: true, mb: null });
      void this.lookFor(runtime).then(() => this.o.emit.changed(), () => undefined);
    }
    if (this.o.hereOnly()) return;
    /* An agent that already runs in Claude Code or Codex: that plan is one the person has. */
    const used = new Set(store.bots.list().map((b) => cleanRuntime(b.runtime)));
    for (const [plan, runtime] of Object.entries(PLAN_PROGRAMS) as Array<[PlanId, string]>) {
      if (this.s.left.includes(plan) || this.now - (this.factsAt.get(plan) ?? 0) < FRESH_MS) continue;
      if (this.record(plan)?.by === 'login' || used.has(runtime)) void this.freshen(plan);
    }
    if (this.record('githubcopilot') && this.now - (this.factsAt.get('githubcopilot') ?? 0) > FRESH_MS) void this.freshen('githubcopilot');
  }

  private async lookFor(runtime: string): Promise<boolean> {
    const l = await this.o.launch(runtime);
    const installed = Boolean(l) && l!.installed !== false;
    this.here.set(runtime, { installed, mb: l?.install?.sizeMb ?? null });
    return installed;
  }

  private async readFacts(plan: PlanId): Promise<(PlanFacts & { offers: string[] | null }) | null> {
    this.factsAt.set(plan, this.now);
    if (plan === 'githubcopilot') {
      const e = await this.o.pool.get('copilot');
      const f = await e.plan?.();
      return f ? { ...f, offers: null } : null;
    }
    const runtime = PLAN_PROGRAMS[plan];
    const program = this.o.program(plan);
    if (!runtime || !program || !(await this.lookFor(runtime))) return null;
    const f = await program.facts();
    return { ...f, offers: f.models ? f.models.flatMap((m) => idOfOffered(m) ?? []) : null };
  }

  /** Ask the program again how the plan stands. */
  private async freshen(plan: PlanId): Promise<void> {
    try {
      const f = await this.readFacts(plan);
      if (!f) return;
      const r = this.record(plan);
      if (!f.loggedIn) {
        if (!r || r.by !== 'login') return;
        r.problem = `${PROGRAM_NAME[plan] ?? PLAN_NAME[plan]} is logged out on this computer. Log in again`;
        return this.changed();
      }
      if (this.s.left.includes(plan)) return;
      this.keep(plan, f, r?.ours ?? false);
      this.changed();
    } catch (err) {
      log().info('models', 'a plan’s program could not be asked', { plan, err: said(err) });
    }
  }

  /** Write down what the company said about a plan. */
  private keep(plan: PlanId, f: PlanFacts & { offers: string[] | null }, ours: boolean): void {
    const was = this.record(plan);
    const next = was?.by === 'login' ? was : this.newRecord('login', { since: ours ? new Date(this.now).toISOString() : null });
    Object.assign(next, { account: f.account, planName: f.planName, used: f.used ?? next.used, offers: f.offers ?? next.offers, ours, problem: null });
    if (f.out) {
      next.outUntil = f.used?.resetsAt ?? null;
      next.restUntil = next.outUntil ? Date.parse(next.outUntil) : this.now + REST_MS;
    } else if (f.used) {
      /* It says there is some left, whatever it said before. */
      next.outUntil = null;
      next.restUntil = 0;
    }
    this.s.plans[plan] = next;
  }

  /* ---------------------------------------------------------------- */
  /* What the person changes                                           */
  /* ---------------------------------------------------------------- */

  private checked(model: unknown): string {
    const p = parseModelChoice(typeof model === 'string' ? model : null);
    return p ? modelChoiceId(p) : bad('That isn’t a model Lobstack knows.');
  }

  /** An agent's model, or the default. The caller tells its windows about the agent. */
  set(store: Store, model: unknown, botId?: Id): Bot | null {
    const id = this.checked(model);
    this.s.used = true;
    if (!botId) {
      this.s.default = id;
      this.changed();
      return null;
    }
    const bot = store.bots.get(botId);
    if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent isn’t here any more.');
    if (cleanRuntime(bot.runtime)?.startsWith('astac:')) bad(`${bot.name} is a program you installed. It has no model of its own to change.`);
    const next = this.give(store, bot, id);
    this.changed();
    return next;
  }

  /**
   * One model for everything the agent does: one pick, not a set of three.
   * A program chosen on its own page (Claude Code for this agent) stays when
   * the pick is its maker's; any other pick is run by whatever pays for it.
   */
  private give(store: Store, bot: Bot, id: string): Bot {
    const p = parseModelChoice(id)!;
    const plan = p.kind === 'pick' ? makerPlan(p.maker) : null;
    const runtime = cleanRuntime(bot.runtime);
    const keepsProgram = Boolean(runtime && plan && PLAN_PROGRAMS[plan] === runtime);
    return store.bots.update(bot.id, { modelPolicy: { primary: id, light: id }, runtime: keepsProgram ? runtime : null, routing: null });
  }

  order(order: unknown): void {
    if (!Array.isArray(order) || !order.length) bad('In which order?');
    this.s.order = cleanOrder(order, this.s.credits !== null);
    this.s.used = true;
    this.changed();
  }

  async refresh(): Promise<void> {
    if (this.o.hereOnly()) bad('Lobstack stays off the internet for models right now. Turn that off in Settings › Privacy and Security to check the list.');
    const ok = await this.o.list.refresh();
    this.offers.clear();
    this.refused.clear();
    this.factsAt.clear();
    if (this.s.credits) this.or = null;
    this.o.emit.changed();
    if (!ok) throw new ProtocolError(ErrorCodes.RUNTIME_UNAVAILABLE, 'models.dev could not be reached. The last list stays. Check the connection and try again.');
  }

  async runOn(value: unknown): Promise<void> {
    const can = this.backends ?? (this.backends = await this.o.local.backends().catch(() => []));
    if (value !== 'auto' && !can.includes(String(value))) bad('This computer can’t run models that way.');
    /* It may fetch the part it needs first, which takes a while: the choice shows now, the model follows. */
    void this.o.local.runOn(value === 'auto' ? null : String(value)).then(
      () => this.o.emit.changed(),
      (err: unknown) => {
        log().warn('models', 'the local model did not start on the part chosen', { value, err });
        this.o.emit.changed();
      },
    );
  }

  /* ---- the whole catalog, and keys for the companies in it ---- */

  private sellerName(id: string): string {
    const plan = planOfSeller(id);
    if (plan) return PLAN_NAME[plan];
    return this.o.catalog.seller(id)?.name ?? id;
  }
  private sold(seller: string, model: string): ReturnType<ModelsCatalog['soldBy']>[number] | undefined {
    return this.o.catalog.soldBy(seller).find((m) => m.model === model);
  }
  /** What agents use at a plan that is a company in the catalog, until somebody picks. */
  private startsOn(seller: string): string | null {
    const plan = planOfSeller(seller);
    if (!plan) return null;
    const all = this.o.catalog.soldBy(seller);
    return (all.find((m) => STARTS_ON[plan]?.test(m.model)) ?? all[0])?.model ?? null;
  }
  private soldChoice(seller: string, m: ReturnType<ModelsCatalog['soldBy']>[number], snap: PaySnapshot): ModelChoice {
    const id = modelChoiceId({ kind: 'sell', seller, model: m.model });
    return { id, name: m.name, maker: seller, note: m.note, tag: m.inUsd === 0 && m.outUsd === 0 ? 'Free' : null, inUsd: m.inUsd, outUsd: m.outUsd, ctx: m.ctx, pays: this.pays(id, snap) };
  }
  private readonly keyed = (seller: string): boolean => Object.hasOwn(this.s.sellers, seller);

  catalogPage(p: Parameters<ModelsCatalog['search']>[0]): CatalogPage {
    return this.o.catalog.search(p, this.keyed);
  }
  offersOf(id: unknown): { model: CatalogModel; offers: CatalogOffer[] } {
    return this.o.catalog.one(id, this.keyed) ?? bad('That model isn’t on the list any more.');
  }

  /**
   * A key the person made at a company in the catalog. Asked about before it
   * is kept, where the company's list needs one. Some hand their list to
   * anybody, so a yes from them would prove nothing: that is said, not hidden.
   */
  async sellerKey(id: unknown, key: unknown, login: SellerKey['login'] = null): Promise<void> {
    const seller = typeof id === 'string' ? id : '';
    const at = addressOf(seller);
    if (!at) return bad('Lobstack can’t use a key there.');
    const name = this.sellerName(seller);
    const engine = sellerEngine(seller);
    const pasted = typeof key === 'string' ? key.trim() : '';
    if (!pasted) {
      await this.o.keys.writeSeller(seller, '');
      await this.o.pool.drop(engine);
      delete this.s.sellers[seller];
      this.sellerRest.delete(seller);
      this.sellerKeys.delete(seller);
      return this.changed();
    }
    if (pasted.length > 1000 || /\s/.test(pasted)) return bad('That doesn’t look like a key. Copy it again, all of it.');
    if (this.o.hereOnly()) return bad('Agents only use models on this computer right now. Turn that off in Settings › Privacy and Security to add a key.');
    /* A company whose list answers anybody is asked something that doesn't. */
    const ask = ASK_ABOUT[seller];
    const asked = ask ? await this.fetch(ask, { headers: { Authorization: `Bearer ${pasted}` }, redirect: 'manual', signal: AbortSignal.timeout(15_000) }).then((r) => r.status, () => 0) : 0;
    if (asked === 401 || asked === 403) return bad(`${name} doesn’t know that key. Copy it again, all of it.`);
    const known = asked >= 200 && asked < 300;
    const open = await this.fetch(`${at}/models`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
    const before = await this.o.keys.readSeller(seller).catch(() => null);
    await this.o.keys.writeSeller(seller, pasted, login);
    await this.o.pool.drop(engine);
    const auth = await (await this.o.pool.get(engine)).auth().catch((err: unknown) => ({ authenticated: false, detail: said(err) }));
    if (!auth.authenticated && !/HTTP 404|not found/i.test(auth.detail)) {
      /* What was there before comes back: a wrong paste never costs a working key. */
      await this.o.keys.writeSeller(seller, before?.key ?? '', before?.login ?? null);
      await this.o.pool.drop(engine);
      const why = redact(auth.detail).replace(/^The vendor rejected that key:\s*/, '');
      return bad((/^Could not reach/.test(why) ? why : `${name} didn’t accept that key: ${why}`).slice(0, 400));
    }
    const who = seller === PLAN_SELLER.huggingface ? await huggingFaceWho(pasted, this.fetch).catch(() => null) : null;
    this.s.sellers[seller] = { since: new Date(this.now).toISOString(), checked: known || (auth.authenticated && !open), problem: null, ...(login ? { login: true } : {}), account: who?.account ?? null, planName: who?.planName ?? null };
    if (login) this.sellerKeys.set(seller, pasted);
    else this.sellerKeys.delete(seller);
    this.sellerRest.delete(seller);
    this.s.used = true;
    this.changed();
  }

  /** What a typed name finds: everything at the companies the person has a key for, then OpenRouter's list, free ones first when nothing is typed. */
  async search(q: unknown): Promise<{ models: ModelChoice[]; found: number }> {
    const typed = (typeof q === 'string' ? q : '').trim().toLowerCase().slice(0, 100).split(/\s+/).filter(Boolean);
    const theirs = typed.length ? Object.keys(this.s.sellers).flatMap((id) => this.o.catalog.soldBy(id).filter((m) => typed.every((w) => `${m.name} ${m.model} ${this.sellerName(id)}`.toLowerCase().includes(w))).map((m) => ({ id, m }))) : [];
    if (theirs.length || !this.s.credits) {
      const snap = await this.snapshot();
      const mine = theirs.slice(0, 40).map((x) => this.soldChoice(x.id, x.m, snap));
      const more = this.s.credits ? await this.searchOpenRouter(q) : { models: [], found: 0 };
      return { models: [...mine, ...more.models], found: theirs.length + more.found };
    }
    return this.searchOpenRouter(q);
  }

  private async searchOpenRouter(q: unknown): Promise<{ models: ModelChoice[]; found: number }> {
    const all = (await this.openRouter(true)) ?? [];
    const words = (typeof q === 'string' ? q : '').trim().toLowerCase().slice(0, 100).split(/\s+/).filter(Boolean);
    const free = (m: OpenRouterModel): boolean => m.inUsd === 0 && m.outUsd === 0;
    const hits = words.length ? all.filter((m) => words.every((w) => `${m.name} ${m.id}${free(m) ? ' free' : ''}`.toLowerCase().includes(w))) : all.filter(free);
    const snap = await this.snapshot();
    return { models: hits.slice(0, 40).map((m) => this.orChoice(m, snap)), found: hits.length };
  }

  /* ---------------------------------------------------------------- */
  /* Connecting a plan                                                 */
  /* ---------------------------------------------------------------- */

  private plan(id: unknown): PlanId {
    return PLAN_IDS.find((p) => p === id) ?? bad('Lobstack doesn’t know that plan.');
  }

  /** Say how much of a program is here while it downloads. The rest of the wait, starting it, has no number. */
  private watchInstall(f: Flow, share: (() => Promise<number>) | undefined): () => void {
    let last = 0;
    let looking = false;
    const t = setInterval(() => {
      if (!share || looking) return;
      looking = true;
      void share()
        .then((now) => {
          const at = Math.min(99, Math.floor(now * 100));
          if (at <= last || f.last.state !== 'installing') return;
          last = at;
          this.step(f, { state: 'installing', progress: at / 100 });
        })
        .catch(() => undefined)
        .finally(() => (looking = false));
    }, this.o.lookMs ?? 1000);
    t.unref();
    return () => clearInterval(t);
  }

  private step(f: Flow, patch: Partial<PlanProgress>, paste: Paste | null = null): PlanProgress {
    f.paste = paste;
    /* What one step asked for is over at the next: "make a key" must not follow the person into another try. */
    const { needsKey: _, paste: __, ...was } = f.last;
    f.last = { ...was, ...(paste ? { paste: paste.what } : {}), url: null, code: null, progress: null, message: null, ...patch, n: (this.steps += 1) };
    /* Which site, never the address: it carries one-time secrets. Written down, so "it doesn't work" can be looked into. */
    if (f.last.state !== was.state || f.last.url !== was.url) {
      log().info('models', 'connecting a plan', { plan: f.plan, step: f.last.n, state: f.last.state, page: f.last.url && URL.canParse(f.last.url) ? new URL(f.last.url).host : null, needsKey: f.last.needsKey === true });
    }
    if (this.flow === f) this.o.emit.step(f.last);
    return f.last;
  }

  connectPlan(id: unknown): PlanProgress {
    const plan = this.plan(id);
    if (this.o.hereOnly()) bad('Agents only use models on this computer right now. Turn that off in Settings › Privacy and Security to connect a plan.');
    void this.cancel(this.flow?.plan ?? plan);
    const f: Flow = {
      plan,
      abort: new AbortController(),
      last: { plan, n: (this.steps += 1), state: 'checking', url: null, code: null, progress: null, message: null, account: null, planName: null },
      facts: null,
      offers: null,
      ours: false,
      key: null,
    };
    this.flow = f;
    const why = KEY_ONLY[plan];
    if (why) return this.step(f, { state: 'waiting', needsKey: true, url: (KEY_PLACES[plan] ?? SELLER_PLACES[plan])!.page, message: why });
    void this.connect(f).catch((err: unknown) => {
      if (this.flow !== f || f.abort.signal.aborted) return;
      log().info('models', 'connecting a plan did not finish', { plan, err: said(err) });
      this.step(f, { state: 'error', message: said(err) });
    });
    return f.last;
  }

  private async connect(f: Flow): Promise<void> {
    const { plan } = f;
    const { signal } = f.abort;
    if (plan === 'openrouter') {
      f.key = await openRouterLogin({ signal, fetchImpl: this.fetch, away: this.o.away ? { through: this.o.away.callback } : null, onUrl: (url, paste) => this.step(f, { state: 'waiting', url }, paste) });
      if (signal.aborted) return;
      this.step(f, { state: 'checking' });
      if (!(await openRouterKey(f.key, this.fetch))) throw new Error('OpenRouter didn’t accept its own key. Start again.');
      this.step(f, { state: 'ready' });
      return;
    }
    if (plan === 'huggingface') {
      if (!(await huggingFaceCan(this.fetch))) {
        this.step(f, { state: 'waiting', needsKey: true, url: SELLER_PLACES.huggingface!.page, message: 'Hugging Face’s log-in page can’t be used from here right now. A key does the same job: make one there and paste it here.' });
        return;
      }
      f.hf = await huggingFaceLogin({ signal, fetchImpl: this.fetch, now: () => this.now, away: Boolean(this.o.away), onUrl: (url, paste) => this.step(f, { state: 'waiting', url }, paste) });
      if (signal.aborted) return;
      this.step(f, { state: 'checking' });
      const who = await huggingFaceWho(f.hf.key, this.fetch);
      if (signal.aborted) return;
      if (!who) throw new Error('Hugging Face didn’t accept its own key. Start again.');
      this.step(f, { state: 'ready', account: who.account, planName: who.planName });
      return;
    }
    const runtime = plan === 'githubcopilot' ? COPILOT_PROGRAM : PLAN_PROGRAMS[plan]!;
    const program = this.o.program(plan)!;
    if (!(await this.lookFor(runtime))) {
      const launch = await this.o.launch(runtime);
      if (!launch?.install) {
        /* Lobstack can't fetch this one (Mistral Vibe): its key does the same job. */
        this.step(f, { state: 'waiting', needsKey: true, url: KEY_PLACES[plan]?.page ?? null, message: `${PROGRAM_NAME[plan]} isn’t on this computer. Install it from ${KEY_PLACES[plan]?.company ?? 'its maker'} to log in with your plan, or paste a key.` });
        return;
      }
      this.step(f, { state: 'installing' });
      const began = Date.now();
      const watched = this.watchInstall(f, launch.install.share);
      try {
        await this.o.install(runtime);
      } finally {
        watched();
      }
      log().info('models', 'a plan’s program is here', { plan, seconds: Math.round((Date.now() - began) / 1000) });
      await this.lookFor(runtime);
      if (signal.aborted) return;
      this.o.emit.changed();
    }
    this.step(f, { state: 'checking' });
    let facts = await this.readFacts(plan);
    if (signal.aborted) return;
    if (!facts?.loggedIn) {
      f.ours = true;
      await program.login((s) => this.step(f, { state: 'waiting', url: s.url, code: s.code }, s.paste), signal);
      if (signal.aborted) return;
      this.step(f, { state: 'checking' });
      if (plan === 'githubcopilot') await this.o.pool.drop('copilot');
      facts = await this.readFacts(plan);
      if (signal.aborted) return;
    }
    if (!facts?.loggedIn) throw new Error(`${PROGRAM_NAME[plan]} says it isn’t logged in yet. Try again.`);
    f.facts = facts;
    f.offers = facts.offers;
    this.step(f, { state: 'ready', account: facts.account, planName: facts.planName });
  }

  /** Stop, and undo a login this did: the person didn't allow it. */
  async cancel(id: unknown): Promise<void> {
    const plan = this.plan(id);
    const f = this.flow;
    if (!f || f.plan !== plan) return;
    this.flow = null;
    f.abort.abort();
    f.key = null;
    const hf = f.hf;
    f.hf = null;
    if (hf) void huggingFaceOut(hf.key, this.fetch).catch(() => undefined);
    const { needsKey: _, paste: __, ...last } = f.last;
    this.o.emit.step({ ...last, n: (this.steps += 1), state: 'cancelled', url: null, code: null, progress: null, message: null });
    if (f.ours && f.last.state === 'ready') await this.o.program(plan)?.logout().catch((err: unknown) => log().info('models', 'a login that wasn’t allowed could not be undone', { plan, err: said(err) }));
  }

  /** What the company's page gave the person to bring back. It is passed on, and never kept or written down. */
  async paste(id: unknown, text: unknown): Promise<void> {
    const plan = this.plan(id);
    const f = this.flow;
    if (f?.plan !== plan || !f.paste) return bad('That log in isn’t waiting any more. Start again.');
    if (typeof text !== 'string' || !text.trim() || text.length > 8_000) return bad('Paste it first.');
    await f.paste.send(text).catch((err: unknown) => bad(said(err)));
  }

  /** A key the person made with the company. Asked about before it is kept. */
  async key(id: unknown, key: unknown): Promise<void> {
    const plan = this.plan(id);
    const seller = PLAN_SELLER[plan];
    if (seller) {
      if (typeof key !== 'string' || !key.trim()) return bad('That doesn’t look like a key. Copy it again, all of it.');
      await this.sellerKey(seller, key);
      const f = this.flow;
      if (f?.plan === plan) this.step(f, { state: 'ready', account: this.s.sellers[seller]?.account ?? null, planName: this.s.sellers[seller]?.planName ?? null });
      return;
    }
    const at = KEY_PLACES[plan];
    const pasted = typeof key === 'string' ? key.trim() : '';
    if (!at) return bad(`${PLAN_NAME[plan]} is connected by logging in, not with a key.`);
    if (!pasted || pasted.length > 1000 || /\s/.test(pasted)) return bad('That doesn’t look like a key. Copy it again, all of it.');
    if (this.o.hereOnly()) return bad('Agents only use models on this computer right now. Turn that off in Settings › Privacy and Security to connect a plan.');
    if (plan === 'openrouter') {
      const ok = await openRouterKey(pasted, this.fetch).catch((err: unknown) => bad(`OpenRouter could not be asked about that key. ${said(err)}`));
      if (!ok) return bad('OpenRouter doesn’t know that key. Copy it again, all of it.');
      await this.keepCredits(pasted, undefined, undefined);
    } else {
      const before = await this.o.keys.read(plan).catch(() => null);
      await this.o.keys.write(plan, pasted);
      await this.o.pool.drop(at.engine);
      const auth = await (await this.o.pool.get(at.engine)).auth().catch((err: unknown) => ({ authenticated: false, detail: said(err) }));
      if (!auth.authenticated) {
        /* What was there before comes back: a wrong paste never costs a working key. */
        await this.o.keys.write(plan, before?.key ?? '');
        await this.o.pool.drop(at.engine);
        const why = redact(auth.detail).replace(/^The vendor rejected that key:\s*/, '');
        return bad((/^Could not reach/.test(why) ? why : `${at.company} didn’t accept that key: ${why}`).slice(0, 400));
      }
      const r = this.record(plan);
      if (r?.by !== 'login') this.s.plans[plan] = this.newRecord('key');
    }
    this.offers.delete(at.engine);
    this.keyRest.delete(plan);
    this.s.left = this.s.left.filter((p) => p !== plan);
    this.s.used = true;
    this.changed();
    const f = this.flow;
    if (f?.plan === plan) {
      /* The sheet goes on to choosing agents; nothing is left to undo. */
      f.key = null;
      this.step(f, { state: 'ready' });
    }
  }

  private async keepCredits(key: string, capUsd: number | undefined, keepPrivate: boolean | undefined): Promise<void> {
    await this.o.keys.write('openrouter', key);
    await this.o.pool.drop('openrouter');
    const c = this.month();
    const spent = await openRouterKey(key, this.fetch).catch(() => null);
    this.s.credits = { capUsd: capUsd ?? c?.capUsd ?? DEFAULT_CAP_USD, keepPrivate: keepPrivate ?? c?.keepPrivate ?? true, month: monthOf(this.now), spentUsd: spent?.spentMonthUsd ?? c?.spentUsd ?? 0 };
    this.s.plans.openrouter = this.newRecord(this.flow?.key ? 'login' : 'key');
    this.s.order = cleanOrder(this.s.order, true);
    this.held = 0;
  }

  /** The person allowed it: keep it, and give these agents a model it pays for. Returns the agents that changed. */
  async finish(store: Store, p: { plan: unknown; agents?: unknown; capUsd?: unknown; keepPrivate?: unknown }): Promise<Bot[]> {
    const plan = this.plan(p.plan);
    const f = this.flow?.plan === plan ? this.flow : null;
    const cap = p.capUsd === undefined ? undefined : Number(p.capUsd);
    if (cap !== undefined && !(Number.isFinite(cap) && cap >= 1 && cap <= 10_000)) return bad('A monthly limit is between $1 and $10,000.');
    const keepPrivate = p.keepPrivate === undefined ? undefined : p.keepPrivate === true;
    const seller = PLAN_SELLER[plan];
    if (f?.last.state === 'ready' && f.hf) {
      await this.sellerKey(seller, f.hf.key, f.hf.login);
      f.hf = null;
    } else if (seller) {
      if (!this.keyed(seller)) return bad(`${PLAN_NAME[plan]} isn’t connected yet. ${KEY_ONLY[plan] ? 'Add its key' : 'Log in'} first.`);
    } else if (f?.last.state === 'ready' && plan === 'openrouter' && f.key) await this.keepCredits(f.key, cap, keepPrivate);
    else if (f?.last.state === 'ready' && f.facts) this.keep(plan, { ...f.facts, offers: f.offers }, f.ours);
    else if (plan === 'openrouter' && this.s.credits) Object.assign(this.s.credits, { ...(cap !== undefined ? { capUsd: cap } : {}), ...(keepPrivate !== undefined ? { keepPrivate } : {}) });
    else if (!this.record(plan)) return bad(`${PLAN_NAME[plan]} isn’t connected yet. Log in first.`);
    if (f) this.flow = null;
    this.s.left = this.s.left.filter((x) => x !== plan);
    this.s.used = true;
    this.save();

    const changed: Bot[] = [];
    const wanted = Array.isArray(p.agents) ? p.agents.filter((x): x is string => typeof x === 'string') : [];
    if (wanted.length) {
      const id = await this.firstModel(plan);
      if (id) {
        for (const bot of wanted.flatMap((b) => store.bots.get(b) ?? [])) {
          if (!cleanRuntime(bot.runtime)?.startsWith('astac:')) changed.push(this.give(store, bot, id));
        }
      }
    }
    this.changed();
    return changed;
  }

  /** What agents given a plan start on. */
  private async firstModel(plan: PlanId): Promise<string | null> {
    if (plan === 'openrouter') return this.firstOnOpenRouter();
    const seller = PLAN_SELLER[plan];
    if (seller) {
      const model = this.startsOn(seller);
      return model ? modelChoiceId({ kind: 'sell', seller, model }) : null;
    }
    if (plan === 'githubcopilot') {
      const has = await this.offered('copilot');
      for (const maker of ['anthropic', 'openai', 'google', 'xai']) {
        const m = this.defaultFor(maker);
        if (m && has?.some((id) => modelKey(id) === modelKey(m.id))) return `pick:${maker}/${m.id}`;
      }
      const any = has?.find((id) => makerOfModel(id));
      return any ? `pick:${makerOfModel(any)}/${any}` : null;
    }
    const maker = MODEL_MAKERS.find((m) => m.plan === plan)!;
    const m = this.defaultFor(maker.id);
    if (m) return `pick:${maker.id}/${m.id}`;
    return this.record(plan)?.by === 'login' ? `pick:${maker.id}/${OWN_CHOICE}` : null;
  }

  /** A cheap, able one that some host runs the way the person asked for. */
  private async firstOnOpenRouter(): Promise<string | null> {
    const all = (await this.openRouter(true)) ?? [];
    const kept = this.month()?.keepPrivate === false ? null : await openRouterPrivate(this.fetch);
    const fits = kept ? all.filter((m) => kept.has(m.id)) : all;
    const cheap = ['anthropic', 'openai', 'google'].flatMap((maker) => {
      const m = [...worthShowing(this.o.list.maker(maker)?.models ?? [], this.now)].filter((x) => !x.beta).sort((a, b) => (a.outUsd ?? Infinity) - (b.outUsd ?? Infinity))[0];
      return m ? fits.filter((x) => modelKey(x.id) === modelKey(m.id)) : [];
    });
    const pick = cheap[0] ?? fits.filter((m) => (m.outUsd ?? 0) > 0 && (m.ctx ?? 0) >= 128_000).sort((a, b) => a.outUsd! - b.outUsd!)[0] ?? fits[0];
    return pick ? `or:${pick.id}` : null;
  }

  /**
   * Stop using a plan. Its agents keep their model: the next run simply goes
   * another way. The program is logged out only when Lobstack logged it in;
   * a Claude Code the person uses in their terminal is theirs.
   */
  async logout(id: unknown): Promise<{ forgetVendor: ByokVendor | null }> {
    const plan = this.plan(id);
    await this.cancel(plan);
    const seller = PLAN_SELLER[plan];
    if (seller) {
      const kept = plan === 'huggingface' && this.s.sellers[seller]?.login ? await this.o.keys.readSeller(seller).catch(() => null) : null;
      await this.sellerKey(seller, '');
      if (kept) void huggingFaceOut(kept.key, this.fetch).catch(() => undefined);
      return { forgetVendor: null };
    }
    const r = this.record(plan);
    let forgetVendor: ByokVendor | null = null;
    if (await this.o.keys.has(plan).catch(() => false)) {
      /* A vendor the engine itself may be running on is forgotten by the engine's own way (rpcModels.ts). */
      forgetVendor = KEY_PLACES[plan]?.vendor ?? null;
      if (!forgetVendor) await this.o.keys.write(plan, '');
      if (KEY_PLACES[plan]) await this.o.pool.drop(KEY_PLACES[plan]!.engine);
    }
    if (r?.by === 'login' && r.ours && plan !== 'openrouter') {
      await this.o.program(plan)?.logout().catch((err: unknown) => log().info('models', 'a plan’s program could not be logged out', { plan, err: said(err) }));
    }
    if (plan === 'githubcopilot' && this.o.base().engine !== 'copilot') await this.o.pool.drop('copilot');
    delete this.s.plans[plan];
    if (!this.s.left.includes(plan)) this.s.left.push(plan);
    if (plan === 'openrouter') {
      this.s.credits = null;
      this.s.order = cleanOrder(this.s.order, false);
    }
    if (plan === 'githubcopilot') this.offers.delete('copilot');
    else if (KEY_PLACES[plan]) this.offers.delete(KEY_PLACES[plan]!.engine);
    this.s.used = true;
    this.changed();
    return { forgetVendor };
  }
}
