import { PLAN_IDS } from '@harness/core';
import type { CatalogModel, CatalogPage, ModelChoice, ModelMaker, ModelsView, PayWay, PlanId, PlanProgress, PlanView, SellerView } from '@harness/core';

/** Plans and models in sample mode: the design's own sample, and nobody's real account. */

const MAKERS: ModelMaker[] = [
  { id: 'lobstack', name: 'Lobstack', plan: null },
  { id: 'anthropic', name: 'Anthropic', plan: 'claude' },
  { id: 'openai', name: 'OpenAI', plan: 'openai' },
  { id: 'google', name: 'Google', plan: 'googlegemini' },
  { id: 'xai', name: 'SpaceXSI', plan: 'x' },
  { id: 'kimi', name: 'Kimi', plan: 'kimi' },
  { id: 'mistral', name: 'Mistral', plan: 'mistralai' },
  { id: 'openrouter', name: 'OpenRouter', plan: 'openrouter' },
  { id: 'local', name: 'On This Computer', plan: null },
];
type Line = readonly [id: string, name: string, maker: string, note: string, tag?: string];
const LINES: readonly Line[] = [
  ['auto', 'Astacor', 'lobstack', 'Picks a model for each step, this computer first'],
  ['pick:anthropic/claude-fable-5-2', 'Claude Fable 5.2', 'anthropic', 'Demanding reasoning and very long jobs', 'Most capable'],
  ['pick:anthropic/claude-opus-5-6', 'Claude Opus 5.6', 'anthropic', 'Long coding and knowledge work'],
  ['pick:anthropic/claude-sonnet-5-6', 'Claude Sonnet 5.6', 'anthropic', 'Everyday coding and writing'],
  ['pick:anthropic/claude-haiku-5-5', 'Claude Haiku 5.5', 'anthropic', 'Quick jobs', 'Fast'],
  ['pick:openai/gpt-6.3-astra', 'GPT-6.3 Astra', 'openai', 'Complex coding, design and research', 'Most capable'],
  ['pick:openai/gpt-6.2-sol', 'GPT-6.2 Sol', 'openai', 'Everyday work and coding'],
  ['pick:openai/gpt-6.1-terra', 'GPT-6.1 Terra', 'openai', 'Using apps, and clear writing'],
  ['pick:openai/gpt-6-luna', 'GPT-6 Luna', 'openai', 'Quick jobs, many at once', 'Fast'],
  ['pick:google/gemini-4-carbon', 'Gemini 4 Carbon', 'google', 'Hard science, maths and coding', 'Most capable'],
  ['pick:google/gemini-4-neon', 'Gemini 4 Neon', 'google', 'Fast work on hard problems'],
  ['pick:google/gemini-helium', 'Gemini Helium', 'google', 'Everyday coding and many small jobs'],
  ['pick:google/gemini-4-hydrogen', 'Gemini 4 Hydrogen', 'google', 'Everyday coding and agents'],
  ['pick:google/gemini-3.5-flash-lite', 'Gemini 3.5 Flash Lite', 'google', 'Quick jobs', 'Fast'],
  ['pick:xai/grok-4.7', 'Grok 4.7', 'xai', 'Long jobs, coding and visual work'],
  ['pick:xai/grok-4.3', 'Grok 4.3', 'xai', 'Chat and tools'],
  ['pick:kimi/k3.1-pro', 'Kimi K3.1 Pro', 'kimi', 'Long coding work with tools'],
  ['pick:mistral/mistral-large-4', 'Mistral Large 4', 'mistral', 'Reasoning, coding and agents'],
  ['pick:mistral/mistral-5-flash', 'Mistral 5 Flash', 'mistral', 'Agents and coding', 'Beta'],
  ['pick:mistral/codestral', 'Codestral', 'mistral', 'Made for code'],
  ['or:nvidia/nemotron-3.5', 'Nemotron 3.5', 'openrouter', 'Free on OpenRouter'],
  ['or:qwen/qwen-sample', 'Qwen Sample', 'openrouter', 'Free on OpenRouter'],
  ['or:deepseek/deepseek-sample', 'DeepSeek Sample', 'openrouter', 'DeepSeek · $0.20 in, $0.80 out'],
  ['local:nemotron-3.5-lightning', 'Nemotron 3.5 Lightning', 'local', 'Never leaves this computer', 'Free'],
  ['local:nemotron-3.5-bolt', 'Nemotron 3.5 Bolt E4B', 'local', 'Small and quick, never leaves this computer', 'Free'],
];
const blank = (id: PlanId): PlanView => ({ id, on: false, by: null, plan: null, account: null, since: null, used: null, outUntil: null, credits: null, installMb: null, problem: null });
const PLAN_NAMES: Record<PlanId, string> = { claude: 'Max 5×', openai: 'Pro', googlegemini: 'Google AI Ultra', githubcopilot: 'Pro+', x: 'Premium', mistralai: 'Team', openrouter: 'Credits', kimi: 'Allegro', huggingface: 'PRO', deepseek: '', opencode: '', minimax: '', ollama: '', stepfun: '', poe: '' };
const ago = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString();

const plans: PlanView[] = PLAN_IDS.map((id) =>
  id === 'claude' ? { ...blank(id), on: true, by: 'login', plan: 'Max 5×', account: 'dana@northwind.example', since: ago(26), used: { share: 0.38, resetsAt: new Date(Date.now() + 134 * 60_000).toISOString() } } : blank(id),
);
const state = { default: 'auto', order: ['plans', 'local', 'gateway'] as PayWay[], agents: {} as Record<string, string>, runOn: 'auto', at: ago(0.4) };
const plan = (id: PlanId): PlanView => plans.find((x) => x.id === id)!;
let seeded = false;
/** A computer nobody has logged in on. */
export const noPlans = (): void => plans.forEach((x) => Object.assign(x, blank(x.id)));

function pays(maker: string): ModelChoice['pays'] {
  if (maker === 'lobstack') return { way: 'auto', plan: null, label: 'Your plans first, then local' };
  if (maker === 'local') return { way: 'local', plan: null, label: 'On this computer · free' };
  const own = MAKERS.find((m) => m.id === maker)?.plan;
  if (own && plan(own).by) return { way: own === 'openrouter' ? 'credits' : 'plans', plan: own, label: own === 'openrouter' ? 'Your OpenRouter credits' : `Your ${({ claude: 'Claude', openai: 'ChatGPT', googlegemini: 'Google', githubcopilot: 'GitHub Copilot', x: 'X Subscription', kimi: 'Kimi', mistralai: 'Vibe' } as Partial<Record<PlanId, string>>)[own] ?? own} plan` };
  if (plan('githubcopilot').by && ['anthropic', 'openai', 'google', 'xai'].includes(maker)) return { way: 'plans', plan: 'githubcopilot', label: 'Your GitHub Copilot plan' };
  if (plan('openrouter').by) return { way: 'credits', plan: 'openrouter', label: 'Your OpenRouter credits' };
  return { way: 'gateway', plan: null, label: 'Pay per use · Gateway' };
}
const models = (): ModelChoice[] => LINES.map(([id, name, maker, note, tag]) => ({ id, name, maker, note, tag: tag ?? null, inUsd: null, outUsd: null, ctx: null, pays: pays(maker) }));

const RUN_ON = [
  { value: 'auto', label: 'Automatic', note: 'Lobstack tests each model once and keeps the fastest way' },
  { value: 'vulkan', label: 'Radeon Graphics', note: 'Through Vulkan. Works with every model here' },
  { value: 'cpu', label: 'Processor', note: 'Slowest. Leaves the graphics free for games and video' },
];
export interface ModelsWorld {
  bots: ReadonlyArray<{ id: string }>;
  step: (s: PlanProgress) => void;
  changed: () => void;
}
function view(): ModelsView {
  const or = plan('openrouter').by !== null;
  return structuredClone({
    default: state.default,
    makers: MAKERS,
    models: models().filter((m) => m.maker !== 'openrouter' || or),
    plans,
    sellers: [...sellers],
    catalog: { models: CATALOG.length, sellers: SELLERS.length },
    order: state.order,
    agents: state.agents,
    gateway: { on: true, monthUsd: 0.42, limitUsd: 25 },
    runOn: { value: state.runOn, options: RUN_ON },
    list: { at: state.at, from: 'models.dev' },
    openrouterCount: or ? 338 : null,
  });
}

/* The catalog in sample mode: the models above, as if three companies sold them. The real list is the service's. */
const SELLERS = [
  { id: 'openrouter', name: 'OpenRouter' },
  { id: 'groq', name: 'Groq' },
  { id: 'togetherai', name: 'Together AI' },
] as const;
const sellers: SellerView[] = [];
const CATALOG: CatalogModel[] = LINES.filter(([id]) => /^(pick|or):/.test(id)).map(([id, name, maker, note], i) => {
  const at = id.slice(id.indexOf(':') + 1);
  const by = maker === 'openrouter' ? at.split('/')[0]! : maker;
  return { id: at, name, maker: by, makerName: MAKERS.find((m) => m.id === by)?.name ?? by.charAt(0).toUpperCase() + by.slice(1), note, released: '', ctx: 200_000, tools: true, thinks: i % 2 === 0, sees: i % 3 === 0, hears: i % 6 === 0, watches: false, open: maker === 'openrouter', free: false, gives: null, sellers: SELLERS.length, inUsd: null, outUsd: null };
});
function demoCatalog(p: Record<string, unknown>): CatalogPage {
  const words = String(p['q'] ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const only = (p['only'] as string[] | undefined) ?? [];
  const found = CATALOG.filter((m) => words.every((w) => `${m.name} ${m.makerName} ${m.note}`.toLowerCase().includes(w)) && (!p['maker'] || m.maker === p['maker']) && only.every((k) => (k === 'makes' ? m.gives : m[k as 'tools'])));
  const from = Number(p['from'] ?? 0);
  return {
    at: state.at,
    total: CATALOG.length,
    found: found.length,
    models: found.slice(from, from + 48),
    makers: [...new Set(CATALOG.map((m) => m.maker))].map((id) => ({ id, name: CATALOG.find((m) => m.maker === id)!.makerName, count: CATALOG.filter((m) => m.maker === id).length })),
    sellers: SELLERS.map((s) => ({ ...s, count: CATALOG.length, on: sellers.some((x) => x.id === s.id), takesKey: true })),
  };
}

let steps = 0;
export function demoModels(method: string, p: Record<string, unknown>, w: ModelsWorld): unknown {
  if (!seeded) {
    seeded = true;
    const sample = ['local:nemotron-3.5-lightning', 'pick:anthropic/claude-sonnet-5-6', 'pick:anthropic/claude-sonnet-5-6', 'pick:google/gemini-4-carbon'];
    w.bots.slice(0, 4).forEach((b, i) => (state.agents[b.id] = sample[i]!));
  }
  const id = p['plan'] as PlanId;
  const connect = (by: 'login' | 'key'): void => {
    Object.assign(plan(id), { on: true, by, plan: by === 'key' ? null : PLAN_NAMES[id], account: by === 'key' ? null : 'dana@northwind.example', since: new Date().toISOString(), used: by === 'key' || id === 'openrouter' ? null : { share: 0, resetsAt: new Date(Date.now() + 5 * 3_600_000).toISOString() } });
    if (['googlegemini', 'x', 'openrouter', 'huggingface', 'minimax'].includes(id)) plan(id).makes = { kinds: ['image', 'video'], needs: id === 'googlegemini' ? 'Needs billing on with Google' : null };
    if (id === 'openrouter') {
      plan(id).credits = { capUsd: 25, spentUsd: 0, keepPrivate: true };
      if (!state.order.includes('credits')) state.order.splice(state.order.indexOf('plans') + 1, 0, 'credits');
    }
  };
  switch (method) {
    case 'models.view':
      return view();
    case 'models.set':
      if (p['botId']) state.agents[String(p['botId'])] = String(p['model']);
      else state.default = String(p['model']);
      return view();
    case 'models.order':
      state.order = [...(p['order'] as PayWay[])];
      return view();
    case 'models.refresh':
      state.at = new Date().toISOString();
      return view();
    case 'models.runOn':
      state.runOn = String(p['value']);
      return view();
    case 'models.catalog':
      return demoCatalog(p);
    case 'models.offers': {
      const model = CATALOG.find((m) => m.id === p['id']) ?? CATALOG[0]!;
      return { model, offers: SELLERS.map((s) => ({ seller: s.id, sellerName: s.name, model: model.id, inUsd: null, outUsd: null, on: sellers.some((x) => x.id === s.id), shop: 'known', takesKey: true, site: null })) };
    }
    case 'models.sellerKey': {
      const at = sellers.findIndex((x) => x.id === p['seller']);
      if (at >= 0) sellers.splice(at, 1);
      const s = SELLERS.find((x) => x.id === p['seller']);
      if (p['key'] && s) sellers.push({ ...s, since: new Date().toISOString(), checked: true, models: CATALOG.length, problem: null });
      return view();
    }
    case 'models.search': {
      const q = String(p['q']).toLowerCase();
      const found = models().filter((m) => m.maker === 'openrouter' && `${m.name} ${m.note}`.toLowerCase().includes(q));
      return { models: found, found: found.length };
    }
    case 'plan.start': {
      const step = (state: PlanProgress['state']): PlanProgress => ({ plan: id, n: (steps += 1), state, url: null, code: null, progress: null, message: null, account: state === 'ready' ? 'dana@northwind.example' : null, planName: state === 'ready' ? PLAN_NAMES[id] : null });
      const first = step('waiting');
      setTimeout(() => w.step(step('checking')), 1500);
      setTimeout(() => w.step(step('ready')), 2300);
      return first;
    }
    case 'plan.cancel':
    case 'plan.paste':
      return { ok: true };
    case 'plan.finish': {
      if (!plan(id).by) connect('login');
      if (id === 'openrouter') plan(id).credits = { capUsd: Number(p['capUsd'] ?? 25), spentUsd: 0, keepPrivate: p['keepPrivate'] !== false };
      const maker = MAKERS.find((m) => m.plan === id)?.id ?? 'anthropic';
      const first = { anthropic: 'pick:anthropic/claude-sonnet-5-6', openai: 'pick:openai/gpt-6.2-sol', google: 'pick:google/gemini-helium', xai: 'pick:xai/grok-4.7', kimi: 'pick:kimi/k3.1-pro', mistral: 'pick:mistral/mistral-large-4', openrouter: 'or:nvidia/nemotron-3.5' }[maker]!;
      for (const b of p['agents'] as string[]) state.agents[b] = first;
      return view();
    }
    case 'plan.key':
      if (!String(p['key']).startsWith('sample')) throw new Error('That key didn’t work. In sample mode, type “sample”.');
      connect('key');
      return view();
    case 'plan.logout':
      Object.assign(plan(id), blank(id));
      delete plan(id).makes;
      if (id === 'openrouter') state.order = state.order.filter((x) => x !== 'credits');
      return view();
    default:
      throw new Error(`Sample mode has no ${method}.`);
  }
}
