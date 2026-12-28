import type { ModelChoice, ModelMaker, ModelsView, PayWay, PlanId, PlanProgress, PlanView } from '@harness/core';

/** Plans and models in sample mode: the design's own sample, and nobody's real account. */

const MAKERS: ModelMaker[] = [
  { id: 'lobstack', name: 'Lobstack', plan: null },
  { id: 'anthropic', name: 'Anthropic', plan: 'claude' },
  { id: 'openai', name: 'OpenAI', plan: 'openai' },
  { id: 'google', name: 'Google', plan: 'googlegemini' },
  { id: 'xai', name: 'SpaceXSI', plan: 'x' },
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
const PLAN_NAMES: Record<PlanId, string> = { claude: 'Max 5×', openai: 'Pro', googlegemini: 'Google AI Ultra', githubcopilot: 'Pro+', x: 'Premium', mistralai: 'Team', openrouter: 'Credits' };
const ago = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString();

const plans: PlanView[] = (['claude', 'openai', 'googlegemini', 'githubcopilot', 'x', 'mistralai', 'openrouter'] as const).map((id) =>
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
  if (own && plan(own).by) return { way: own === 'openrouter' ? 'credits' : 'plans', plan: own, label: own === 'openrouter' ? 'Your OpenRouter credits' : `Your ${{ claude: 'Claude', openai: 'ChatGPT', googlegemini: 'Google', githubcopilot: 'GitHub Copilot', x: 'X Subscription', mistralai: 'Vibe', openrouter: '' }[own]} plan` };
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
    order: state.order,
    agents: state.agents,
    gateway: { on: true, monthUsd: 0.42, limitUsd: 25 },
    runOn: { value: state.runOn, options: RUN_ON },
    list: { at: state.at, from: 'models.dev' },
    openrouterCount: or ? 338 : null,
  });
}

export function demoModels(method: string, p: Record<string, unknown>, w: ModelsWorld): unknown {
  if (!seeded) {
    seeded = true;
    const sample = ['local:nemotron-3.5-lightning', 'pick:anthropic/claude-sonnet-5-6', 'pick:anthropic/claude-sonnet-5-6', 'pick:google/gemini-4-carbon'];
    w.bots.slice(0, 4).forEach((b, i) => (state.agents[b.id] = sample[i]!));
  }
  const id = p['plan'] as PlanId;
  const connect = (by: 'login' | 'key'): void => {
    Object.assign(plan(id), { on: true, by, plan: by === 'key' ? null : PLAN_NAMES[id], account: by === 'key' ? null : 'dana@northwind.example', since: new Date().toISOString(), used: by === 'key' || id === 'openrouter' ? null : { share: 0, resetsAt: new Date(Date.now() + 5 * 3_600_000).toISOString() } });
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
    case 'models.search': {
      const q = String(p['q']).toLowerCase();
      const found = models().filter((m) => m.maker === 'openrouter' && `${m.name} ${m.note}`.toLowerCase().includes(q));
      return { models: found, found: found.length };
    }
    case 'plan.start': {
      const step = (state: PlanProgress['state']): PlanProgress => ({ plan: id, state, url: null, code: null, progress: null, message: null, account: state === 'ready' ? 'dana@northwind.example' : null, planName: state === 'ready' ? PLAN_NAMES[id] : null });
      setTimeout(() => w.step(step('checking')), 1500);
      setTimeout(() => w.step(step('ready')), 2300);
      return step('waiting');
    }
    case 'plan.cancel':
      return { ok: true };
    case 'plan.finish': {
      if (!plan(id).by) connect('login');
      if (id === 'openrouter') plan(id).credits = { capUsd: Number(p['capUsd'] ?? 25), spentUsd: 0, keepPrivate: p['keepPrivate'] !== false };
      const maker = MAKERS.find((m) => m.plan === id)?.id ?? 'anthropic';
      const first = { anthropic: 'pick:anthropic/claude-sonnet-5-6', openai: 'pick:openai/gpt-6.2-sol', google: 'pick:google/gemini-helium', xai: 'pick:xai/grok-4.7', mistral: 'pick:mistral/mistral-large-4', openrouter: 'or:nvidia/nemotron-3.5' }[maker]!;
      for (const b of p['agents'] as string[]) state.agents[b] = first;
      return view();
    }
    case 'plan.key':
      if (!String(p['key']).startsWith('sample')) throw new Error('That key didn’t work. In sample mode, type “sample”.');
      connect('key');
      return view();
    case 'plan.logout':
      Object.assign(plan(id), blank(id));
      if (id === 'openrouter') state.order = state.order.filter((x) => x !== 'credits');
      return view();
    default:
      throw new Error(`Sample mode has no ${method}.`);
  }
}
