/**
 * What an agent program tells its client about models and its plan's limits,
 * read from the shapes the pinned programs really send (claude-agent-acp
 * 0.109.1, codex-acp 2.9.0, and any program that follows ACP's session config
 * options). Reading only: nothing here asks for a token or looks in another
 * program's files.
 */

import type * as acp from '@agentclientprotocol/sdk';
import { modelKey, type WayStop } from '@harness/core';

/** A model a program says it can run. */
export interface OfferedModel {
  /** What it is set by: `gpt-6.2-sol`, or Claude Code's own `sonnet`. */
  value: string;
  name: string;
  description: string | null;
}

/** How much of the program's plan is used, in the program's own words. */
export interface PlanUse {
  /** 0 to 1, or null when it only said whether there is any left. */
  share: number | null;
  resetsAt: string | null;
  out: boolean;
}

/** A failure another way to pay can get round. */
export class WayError extends Error {
  constructor(
    message: string,
    readonly stop: WayStop,
  ) {
    super(message);
    this.name = 'WayError';
  }
}

type Selector = acp.SessionConfigOption & { type: 'select' };

/** The program's model picker, among what it sent when the session opened. */
export function modelOptionOf(opened: unknown): Selector | null {
  const options = (opened as { configOptions?: acp.SessionConfigOption[] | null } | null | undefined)?.configOptions;
  if (!Array.isArray(options)) return null;
  return options.find((o): o is Selector => o.type === 'select' && (o.category === 'model' || o.id === 'model')) ?? null;
}

export function offeredModels(option: Selector): OfferedModel[] {
  const flat = option.options.flatMap((o) => ('options' in o ? o.options : [o]));
  return flat.map((o) => ({ value: o.value, name: o.name, description: o.description ?? null }));
}

/** The models a session can be put on, and how: ACP's config option, or the older `models` list some programs still send. */
export interface ModelChoices {
  models: OfferedModel[];
  current: string | null;
  set(agent: acp.ClientConnection['agent'], sessionId: string, value: string): Promise<unknown>;
}

export function modelChoicesOf(opened: unknown): ModelChoices | null {
  const option = modelOptionOf(opened);
  if (option) {
    return {
      models: offeredModels(option),
      current: String(option.currentValue),
      set: (agent, sessionId, value) => agent.request('session/set_config_option', { sessionId, configId: option.id, value }),
    };
  }
  const state = record(record(opened)?.['models']);
  const rows = Array.isArray(state?.['availableModels']) ? state['availableModels'].map(record) : [];
  const models = rows.flatMap((m) => (typeof m?.['modelId'] === 'string' ? [{ value: m['modelId'], name: typeof m['name'] === 'string' ? m['name'] : m['modelId'], description: typeof m['description'] === 'string' ? m['description'] : null }] : []));
  if (!models.length) return null;
  return {
    models,
    current: typeof state?.['currentModelId'] === 'string' ? state['currentModelId'] : null,
    set: (agent, sessionId, value) => agent.request('session/set_model', { sessionId, modelId: value }),
  };
}

/**
 * The model behind a row. Claude Code sets its models by a family name
 * (`opus`) and says the version in the row's name ("Opus 5.5"), so the id is
 * put together from those two. Null for a row that names no one model
 * ("Default").
 */
export function idOfOffered(m: OfferedModel): string | null {
  const family = /^(opus|sonnet|haiku|fable)(?:\[[^\]]*\])?$/i.exec(m.value)?.[1]?.toLowerCase();
  if (family) {
    const v = /\b(\d+(?:\.\d+)?)\b/.exec(m.name)?.[1];
    return v ? `claude-${family}-${v.replace('.', '-')}` : null;
  }
  return m.value === 'default' ? null : m.value.replace(/\[[^\]]*\]$/, '');
}

export function findOffered(list: readonly OfferedModel[], wanted: string): OfferedModel | undefined {
  const key = modelKey(wanted);
  return list.find((m) => m.value === wanted) ?? list.find((m) => modelKey(idOfOffered(m) ?? m.value) === key);
}

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null);

/** A time in epoch seconds (or ms), as ISO. Null for anything else. */
export function isoOf(v: unknown): string | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  const d = new Date(v < 1e12 ? v * 1000 : v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function useOf(info: Record<string, unknown> | null): PlanUse | null {
  if (!info || typeof info['status'] !== 'string') return null;
  const u = info['utilization'];
  const share = typeof u === 'number' && Number.isFinite(u) && u >= 0 ? Math.min(1, u > 1.5 ? u / 100 : u) : null;
  return { share, resetsAt: isoOf(info['resetsAt']), out: info['status'] === 'rejected' && info['isUsingOverage'] !== true };
}

/** Claude Code's `rate_limit_event`, which the adapter puts on a usage update. */
export function rateLimitOf(meta: unknown): PlanUse | null {
  return useOf(record(record(meta)?.['_claude/rateLimit']));
}

/** Why a turn's error means "not this way", or null when it is any other failure. */
export function wayStopOf(err: unknown, last: PlanUse | null = null): WayStop | null {
  const data = record(record(err)?.['data']);
  /* Grok Build says it in words only. */
  if (/\b(?:run out of credits|hit your (?:free )?usage limit)\b/i.test(String(record(err)?.['message'] ?? ''))) return { why: 'ran_out', until: null };
  if (!data) return null;
  if (data['codexErrorInfo'] === 'usageLimitExceeded') return { why: 'ran_out', until: null };
  switch (data['errorKind']) {
    case 'rate_limit': {
      const said = useOf(record(data['rateLimit'])) ?? last;
      return { why: 'ran_out', until: said?.out ? said.resetsAt : null };
    }
    case 'billing_error':
      return { why: 'ran_out', until: null };
    case 'model_not_found':
      return { why: 'not_offered', until: null };
    case 'authentication_failed':
    case 'oauth_org_not_allowed':
      return { why: 'logged_out', until: null };
    default:
      return null;
  }
}
