/**
 * The router on the daemon's side (E6): decide how a person's message is
 * handled, and carry it out. The decision itself is core/src/router.ts; this
 * is the light-model call (opt-in) and the three actions.
 */

import {
  CHAT,
  classifierPrompt,
  createInstruction,
  decideRoute,
  parseClassifierAnswer,
  routeByRules,
  withoutSlash,
  type AgentRuntime,
  type Bot,
  type CreateKind,
  type Id,
  type Intent,
  type RouteDecision,
  type Thread,
} from '@harness/core';
import type { Store } from '@harness/store';
import { askLightModel } from './lightModel.js';

/** How long the light model gets. Past this the message is chat, and the person is not kept waiting. */
export const ROUTER_MODEL_TIMEOUT_MS = 1500;

/**
 * Ask the bot's light model, with no tools and the fixed prompt. Null on any
 * failure or after the timeout: routing must never be why a message did not
 * send.
 *
 * Made only when the workspace turned it on (Settings → General). Counted
 * against the bot it routed for, under "routing" in Spend, when the caller
 * passes the ledger.
 */
export async function classifyWithModel(
  runtime: AgentRuntime,
  input: { thread: Thread; bot: Bot; text: string; attachments: number; recent: string[] },
  timeoutMs = ROUTER_MODEL_TIMEOUT_MS,
  store?: Store,
): Promise<RouteDecision | null> {
  const text = await askLightModel(
    runtime,
    {
      threadId: input.thread.id,
      bot: input.bot,
      system: 'You classify messages. Reply with one line of JSON and nothing else.',
      prompt: classifierPrompt({ text: input.text, attachments: input.attachments, recent: input.recent }),
    },
    timeoutMs,
    store ? { store, source: 'router' } : undefined,
  );
  return text === null ? null : parseClassifierAnswer(text);
}

/**
 * How this message should be handled. Chat unless something says otherwise;
 * never anything but chat in a delegated job's own working thread (a job does
 * not spawn jobs from its brief) or when several bots were addressed.
 */
export async function routeFor(
  deps: { store: Store; runtime: AgentRuntime; canDelegate: boolean },
  input: { thread: Thread; botIds: Id[]; text: string; attachments: number },
): Promise<RouteDecision> {
  if (input.botIds.length !== 1) return CHAT;
  if (deps.store.jobs.forThread(input.thread.id)) return CHAT;
  const rules = routeByRules({ text: input.text, attachments: input.attachments });
  let model: RouteDecision | null = null;
  if (!rules && deps.store.workspace.get().routeWithModel) {
    const bot = deps.store.bots.get(input.botIds[0]!);
    if (bot) {
      const recent = deps.store.messages
        .listByThread(input.thread.id)
        .slice(-4)
        .map((m) => `${m.authorKind === 'human' ? 'Person' : 'Agent'}: ${m.bodyMd}`);
      model = await classifyWithModel(
        deps.runtime,
        { thread: input.thread, bot, text: input.text, attachments: input.attachments, recent },
        ROUTER_MODEL_TIMEOUT_MS,
        deps.store,
      );
    }
  }
  const decision = decideRoute(rules, model);
  if (decision === CHAT || (decision.intent === 'delegate' && !deps.canDelegate)) return CHAT;
  return { ...decision, botId: input.botIds[0]! };
}

/** What a create run is told: the message, then which tool to make it with. */
export function createPrompt(body: string, kind: CreateKind): string {
  return `${withoutSlash(body)}${createInstruction(kind)}`;
}

/** The decision after the person picked another class with the chip. */
export function personRoute(previous: RouteDecision, intent: Intent, kind?: CreateKind): RouteDecision {
  return {
    intent,
    ...(intent === 'create' ? { kind: kind ?? 'document' } : {}),
    confidence: 1,
    source: 'person',
    reason: 'You changed it',
    previous: { intent: previous.intent, ...(previous.kind ? { kind: previous.kind } : {}), source: previous.source },
    ...(previous.botId ? { botId: previous.botId } : {}),
  };
}
