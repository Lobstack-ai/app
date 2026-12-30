/**
 * What an agent's stored model means (plans.ts).
 *
 * Today's spellings: `auto`, `pick:<maker>/<model>`, `local:<name>`,
 * `or:<OpenRouter id>` and `sell:<seller>/<model>`. Databases also hold the older one, a bare model id
 * (`claude-sonnet-5`), which reads as the same maker's pick. Nothing here
 * talks to an engine: which one runs a pick is worked out when a run starts
 * (server models/resolver.ts).
 */

import type { ModelMaker, PayWay, PlanId } from './plans.js';

/** The makers with a plan or a place of their own, in the order the screens show them. */
export const MODEL_MAKERS: readonly ModelMaker[] = [
  { id: 'lobstack', name: 'Lobstack', plan: null },
  { id: 'anthropic', name: 'Anthropic', plan: 'claude' },
  { id: 'openai', name: 'OpenAI', plan: 'openai' },
  { id: 'google', name: 'Google', plan: 'googlegemini' },
  { id: 'xai', name: 'xAI', plan: 'x' },
  { id: 'kimi', name: 'Kimi', plan: 'kimi' },
  { id: 'mistral', name: 'Mistral', plan: 'mistralai' },
  { id: 'openrouter', name: 'OpenRouter', plan: 'openrouter' },
  { id: 'local', name: 'On This Computer', plan: null },
];

/** A program's own choice of model, for one that can't be told or hasn't been asked. */
export const OWN_CHOICE = 'default';

export type ModelPick =
  | { kind: 'auto' }
  | { kind: 'pick'; maker: string; model: string }
  | { kind: 'local'; name: string }
  | { kind: 'or'; id: string }
  /** From a company in the catalog the person has a key for, by that company's own id. */
  | { kind: 'sell'; seller: string; model: string };

/** The maker of a bare model id, or null for one no name gives away. */
export function makerOfModel(id: string): string | null {
  const m = id.trim().toLowerCase();
  if (/^claude/.test(m)) return 'anthropic';
  if (/^(?:gpt|o\d|chatgpt|codex)/.test(m)) return 'openai';
  if (/^(?:gemini|gemma)/.test(m)) return 'google';
  if (/^grok/.test(m)) return 'xai';
  if (/^(?:mistral|ministral|magistral|codestral|devstral|pixtral|voxtral|open-mi[sx]tral)/.test(m)) return 'mistral';
  return null;
}

const safe = (s: string): boolean => s.length > 0 && s.length <= 190 && !/[\u0000-\u001f\u007f\s]/.test(s);

/**
 * A choice in one of today's spellings, or null for anything else (an older
 * bare id, an outside agent, nonsense).
 */
export function parseModelChoice(id: string | null | undefined): ModelPick | null {
  const s = (id ?? '').trim();
  if (s === 'auto') return { kind: 'auto' };
  if (s.startsWith('pick:')) {
    const rest = s.slice(5);
    const cut = rest.indexOf('/');
    const maker = rest.slice(0, cut);
    const model = rest.slice(cut + 1);
    return cut > 0 && /^[a-z0-9][a-z0-9-]{0,40}$/.test(maker) && safe(model) ? { kind: 'pick', maker, model } : null;
  }
  if (s.startsWith('local:')) {
    /* A file name may hold spaces; nothing else about it matters here. */
    const name = s.slice(6);
    return name.trim() && name.length <= 190 && !/[\u0000-\u001f\u007f]/.test(name) ? { kind: 'local', name } : null;
  }
  if (s.startsWith('or:')) {
    const rest = s.slice(3);
    return safe(rest) && rest.includes('/') ? { kind: 'or', id: rest } : null;
  }
  if (s.startsWith('sell:')) {
    const rest = s.slice(5);
    const cut = rest.indexOf('/');
    const seller = rest.slice(0, cut);
    const model = rest.slice(cut + 1);
    return cut > 0 && /^[a-z0-9][a-z0-9.-]{0,60}$/.test(seller) && safe(model) ? { kind: 'sell', seller, model } : null;
  }
  return null;
}

/** True for the spellings only the plans know how to run: no engine takes them as they are. */
export function needsPlans(id: string | null | undefined): boolean {
  return /^(?:pick|local|or|sell):/.test((id ?? '').trim());
}

/** Anything stored on an agent, today's spelling or an older one, as a pick. Null for a bare id of no known maker. */
export function readStoredModel(id: string | null | undefined): ModelPick | null {
  const now = parseModelChoice(id);
  if (now) return now;
  const s = (id ?? '').trim();
  const maker = needsPlans(s) ? null : makerOfModel(s);
  return maker ? { kind: 'pick', maker, model: s } : null;
}

export function modelChoiceId(p: ModelPick): string {
  return p.kind === 'auto' ? 'auto' : p.kind === 'pick' ? `pick:${p.maker}/${p.model}` : p.kind === 'local' ? `local:${p.name}` : p.kind === 'or' ? `or:${p.id}` : `sell:${p.seller}/${p.model}`;
}

/** The model's own id, without the spelling around it. Anything else comes back as it is. */
export function bareModel(id: string): string {
  const p = parseModelChoice(id);
  return !p || p.kind === 'auto' ? id : p.kind === 'pick' || p.kind === 'sell' ? p.model : p.kind === 'local' ? p.name : p.id.slice(p.id.indexOf('/') + 1);
}

/**
 * One spelling for the same model from different sellers: `claude-opus-5-6`
 * at Anthropic is `claude-opus-5.6` at Copilot and `anthropic/claude-opus-5.6`
 * at OpenRouter. A date on the end names the same model.
 */
export function modelKey(id: string): string {
  const slash = id.lastIndexOf('/');
  return id
    .slice(slash + 1)
    .trim()
    .toLowerCase()
    .replace(/[.\s_]/g, '-')
    .replace(/-(?:20\d{6}|20\d{2}-\d{2}-\d{2})$/, '');
}

/**
 * How the wires that older Lobstacks read (sync, packs) spell a pick: the bare
 * id, which every version knows and this one reads back as the same pick. A
 * pick a bare id would lose (`local:`, `or:`, an unknown maker) goes as it is.
 */
export function wireModel(id: string): string {
  const p = parseModelChoice(id);
  return p?.kind === 'pick' && makerOfModel(p.model) === p.maker ? p.model : id;
}

/** Which way paid for a run, kept on its route (modelRouting.ts RouteInfo) for the receipt. */
export interface PaidBy {
  /** `key`: a key the person saved with the maker. */
  way: PayWay | 'key';
  plan: PlanId | null;
  /** "Your Claude plan", "On this computer". */
  label: string;
  /** The model it ran, by its own id. */
  model: string;
}
