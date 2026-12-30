import { agentName } from '../lib/runtimes.js';
import { useEffect, useSyncExternalStore } from 'react';
import type { MethodName, MethodParams, ModelChoice, ModelMaker, ModelsView, PlanId, PlanView } from '@harness/core';
import { useActions } from '../state/app.js';

/**
 * Plans, models and who uses what: one copy for the bar, the picker, agents'
 * pages and Settings. A plan is what you pay for, a model is what thinks.
 */

type Actions = ReturnType<typeof useActions>;

let view: ModelsView | null = null;
const heard = new Set<() => void>();
const hear = (h: () => void): (() => void) => {
  heard.add(h);
  return () => heard.delete(h);
};
export const setModels = (v: ModelsView): void => {
  view = v;
  heard.forEach((h) => h());
};

const listening = new WeakSet<object>();
let reading: Promise<void> | null = null;
export function readModels(actions: Actions): Promise<void> {
  return (reading ??= actions.transport
    .request('models.view', {})
    .then(setModels, () => undefined)
    .finally(() => (reading = null)));
}

/** Null until it has answered, and in a window that isn't the owner's. */
export function useModels(): ModelsView | null {
  const actions = useActions();
  const now = useSyncExternalStore(hear, () => view, () => view);
  useEffect(() => {
    if (!listening.has(actions.transport)) {
      listening.add(actions.transport);
      actions.transport.on('models.changed', () => void readModels(actions));
      actions.transport.on('provider.changed', () => void readModels(actions));
    }
    if (!view) void readModels(actions);
  }, [actions]);
  return now;
}

type Changes = Extract<MethodName, 'models.set' | 'models.order' | 'models.refresh' | 'models.runOn' | 'models.sellerKey' | 'plan.finish' | 'plan.key' | 'plan.logout'>;
/** Change something and show what it is now. False, with the reason said, when it didn't work. */
export async function changeModels<M extends Changes>(actions: Actions, method: M, params: MethodParams[M]): Promise<boolean> {
  try {
    setModels((await actions.transport.request(method, params)) as ModelsView);
    return true;
  } catch (err) {
    actions.store.toast('warn', err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** A model by its id. One that is on no list any more is still named, not hidden. */
export function modelOf(v: ModelsView, id: string): ModelChoice {
  const found = v.models.find((m) => m.id === id) ?? remembered.get(id);
  if (found) return found;
  const [kind = '', rest = id] = id.includes(':') ? [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)] : ['', id];
  /* An agent on another program (Hermes, OpenCode) thinks with what that program was set up with. */
  if (kind === 'acp') return { id, name: agentName(rest), maker: rest, note: 'The program picks the model itself', tag: null, inUsd: null, outUsd: null, ctx: null, pays: null };
  const maker = kind === 'local' ? 'local' : kind === 'or' ? 'openrouter' : kind === 'pick' || kind === 'sell' ? rest.split('/')[0]! : 'lobstack';
  return { id, name: rest.split('/').at(-1) || 'A model', maker, note: 'Not on the list any more', tag: null, inUsd: null, outUsd: null, ctx: null, pays: null };
}
/** What OpenRouter's search found, so a model picked there keeps its name. */
const remembered = new Map<string, ModelChoice>();
export const remember = (models: readonly ModelChoice[]): void => models.forEach((m) => remembered.set(m.id, m));

export const modelFor = (v: ModelsView, botId: string): string => v.agents[botId] ?? v.default;
/** What pays for this agent's model, or null when nothing connected can run it. */
export const paidBy = (v: ModelsView | null, botId: string): string | null => (v ? (modelOf(v, modelFor(v, botId)).pays?.label ?? null) : null);
export const makerOf = (v: ModelsView, id: string): ModelMaker => v.makers.find((m) => m.id === id) ?? { id, name: id, plan: null };

/** How it would be paid for, as the design says it under a model. */
export const paysWith = (m: ModelChoice): string => m.pays?.label ?? (m.id.startsWith('acp:') ? 'Your own account with it' : 'Not connected yet');

/** What the design says about each plan. Whether you have it, and which one, comes from the service. */
export interface PlanWords {
  id: PlanId;
  name: string;
  by: string;
  /** Where the company's own log-in page is. */
  host: string;
  brand: string;
  sub?: string;
  /** What agents get, in the step that asks. */
  models: string;
  win: string;
  /** Where a key comes from, for a plan that also takes one. */
  keysAt: string | null;
  /** The company lets nobody log in to it from another app, so it is a key or nothing. */
  keyOnly?: boolean;
  /** For one of those: why it is a key, and who pays for what agents use. */
  why?: string;
  /** The page a key is made on, when it isn't the front of `keysAt`. */
  keysPage?: string;
  /** Shown under More Plans, until it is connected. */
  more?: true;
}
export const PLANS: readonly PlanWords[] = [
  { id: 'claude', name: 'Claude', by: 'Anthropic', host: 'claude.ai', brand: 'claude', models: 'Claude Fable, Opus, Sonnet and Haiku', win: '5-hour window', keysAt: 'console.anthropic.com' },
  { id: 'openai', name: 'ChatGPT', by: 'OpenAI', host: 'chatgpt.com', brand: 'openai', models: 'GPT models and Codex', win: '5-hour window', keysAt: 'platform.openai.com' },
  { id: 'googlegemini', name: 'Gemini', by: 'Google', host: 'accounts.google.com', brand: 'googlegemini', models: 'Gemini models', win: 'daily limit', keysAt: 'aistudio.google.com', keyOnly: true },
  { id: 'githubcopilot', name: 'GitHub Copilot', by: 'GitHub', host: 'github.com', brand: 'githubcopilot', models: 'Copilot’s models', win: 'monthly requests', keysAt: null },
  { id: 'x', name: 'Grok', by: 'SpaceXSI', host: 'accounts.x.ai', brand: 'spacexsi', sub: 'SuperGrok or X Premium+', models: 'Grok models', win: 'daily limit', keysAt: 'console.x.ai' },
  { id: 'kimi', name: 'Kimi', by: 'Moonshot AI', host: 'kimi.ai', brand: 'kimi-code-plan-global', models: 'Kimi K3 models', win: 'week', keysAt: null },
  { id: 'mistralai', name: 'Vibe', by: 'Mistral', host: 'chat.mistral.ai', brand: 'mistralai', sub: 'Was Le Chat', models: 'Mistral Large, Flash and Codestral', win: 'daily limit', keysAt: 'console.mistral.ai' },
  { id: 'huggingface', name: 'Hugging Face', by: 'Hugging Face', host: 'huggingface.co', brand: 'huggingface', sub: 'Free or PRO', models: 'open models from many makers', win: 'month', keysAt: 'huggingface.co', keysPage: 'https://huggingface.co/settings/tokens/new?preset=inference&displayName=Lobstack' },
  { id: 'deepseek', name: 'DeepSeek', by: 'DeepSeek', host: 'platform.deepseek.com', brand: 'deepseek', sub: 'Pay per use', models: 'DeepSeek models', win: 'month', keysAt: 'platform.deepseek.com', keysPage: 'https://platform.deepseek.com/api_keys', keyOnly: true, why: 'DeepSeek has no plan to log in to, so this uses a key. You add money there, and DeepSeek takes from it what agents use' },
  { id: 'openrouter', name: 'OpenRouter', by: 'OpenRouter', host: 'openrouter.ai', brand: 'openrouter', models: 'models from many makers', win: 'month', keysAt: 'openrouter.ai' },
  { id: 'opencode', name: 'OpenCode Go', by: 'OpenCode', host: 'opencode.ai', brand: 'opencode-go', models: 'GLM, Kimi, MiniMax and other coding models', win: 'month', keysAt: 'opencode.ai', keysPage: 'https://opencode.ai/go', keyOnly: true, more: true, why: 'Your Go plan comes with a key for other apps. What agents use counts against that plan' },
  { id: 'minimax', name: 'MiniMax', by: 'MiniMax', host: 'platform.minimax.io', brand: 'minimax', sub: 'M Plan', models: 'MiniMax models', win: 'week', keysAt: 'platform.minimax.io', keysPage: 'https://platform.minimax.io/console/plan', keyOnly: true, more: true, why: 'Your plan has its own key, which starts with sk-cp. MiniMax sells it for work you’re there for, so agents working on their own use another way' },
  { id: 'ollama', name: 'Ollama Cloud', by: 'Ollama', host: 'ollama.com', brand: 'ollama', models: 'open models, run by Ollama', win: 'week', keysAt: 'ollama.com', keysPage: 'https://ollama.com/settings/keys', keyOnly: true, more: true, why: 'Ollama gives other apps a key for your plan. What agents use counts against that plan' },
  { id: 'stepfun', name: 'StepFun', by: 'StepFun', host: 'platform.stepfun.ai', brand: 'stepfun-ai', sub: 'Step Plan', models: 'Step models', win: 'week', keysAt: 'platform.stepfun.ai', keysPage: 'https://platform.stepfun.ai/interface-key', keyOnly: true, more: true, why: 'Step Plan comes with a key for other apps. What agents use counts against that plan' },
  { id: 'poe', name: 'Poe', by: 'Poe', host: 'poe.com', brand: 'poe', models: 'models from many makers', win: 'month', keysAt: 'poe.com', keysPage: 'https://poe.com/api/keys', keyOnly: true, more: true, why: 'Poe gives other apps a key for your points. What agents use comes out of them' },
];
export const planWords = (id: PlanId): PlanWords => PLANS.find((x) => x.id === id)!;
export const planOf = (v: ModelsView, id: PlanId): PlanView | undefined => v.plans.find((x) => x.id === id);

/** How much of a plan has gone, 0 to 1, or null when its company doesn't say. */
export const usedOf = (x: PlanView): number | null => (x.credits ? (x.credits.capUsd > 0 ? Math.min(1, x.credits.spentUsd / x.credits.capUsd) : null) : (x.used?.share ?? null));

/** "2 h 14 min", "3 days": until then. */
export function until(iso: string, now = Date.now()): string {
  const min = Math.max(1, Math.round((Date.parse(iso) - now) / 60_000));
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return min % 60 && min < 24 * 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.round(min / 60)} h`;
  return `${Math.round(min / 1440)} days`;
}

/** The plan being connected, kept here so a model picked anywhere can start it. */
let connecting: PlanId | null = null;
export const startPlan = (id: PlanId | null): void => {
  connecting = id;
  heard.forEach((h) => h());
};
export const useConnecting = (): PlanId | null => useSyncExternalStore(hear, () => connecting, () => connecting);
