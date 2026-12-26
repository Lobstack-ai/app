/**
 * A job laid out as steps on Home: which agent has each one, what asks first,
 * and then the same relay a message to several agents is (relay.ts), started
 * as the person left it.
 */

import { ErrorCodes, ProtocolError, planByRules, stepSends, type Bot, type MethodName, type MethodParams, type MethodResults, type LaidStep } from '@harness/core';
import { askLightModel } from './lightModel.js';
import { newRelay } from './relay.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];
type Methods = 'relay.make' | 'relay.start' | 'relay.list';

const MAX_STEPS = 8;
const PLAN_MS = 6000;
const DAY = 86_400_000;

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function prompt(text: string, bots: readonly Bot[]): string {
  return [
    'A person described a job. Split it into the steps it takes, in order, each done by ONE of these agents.',
    'One step when it is one thing to do. Never more than six. Keep the person\'s own words where you can,',
    'start each step with a verb, and give it to the agent whose job it is.',
    '',
    'Agents:',
    ...bots.map((b) => `- ${b.name}${b.role.trim() ? `: ${clip(b.role.replace(/\s+/g, ' '), 200)}` : ''}`),
    '',
    'Job:',
    '"""',
    clip(text, 4000),
    '"""',
    '',
    'Reply with one line of JSON and nothing else:',
    '{"steps":[{"agent":"<exact agent name>","part":"<the step, under 15 words>"}]}',
  ].join('\n');
}

/** The model's steps, or null when any of it can't be used as it is. */
export function readSteps(answer: string, bots: readonly Pick<Bot, 'id' | 'name'>[]): LaidStep[] | null {
  const from = answer.indexOf('{');
  const to = answer.lastIndexOf('}');
  if (from < 0 || to <= from) return null;
  try {
    const raw = (JSON.parse(answer.slice(from, to + 1)) as { steps?: unknown }).steps;
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_STEPS) return null;
    const steps = raw.map((s: { agent?: unknown; part?: unknown }) => {
      const bot = bots.find((b) => b.name.toLowerCase() === String(s?.agent ?? '').replace(/^@/, '').trim().toLowerCase());
      const part = typeof s?.part === 'string' ? s.part.replace(/\s+/g, ' ').trim().replace(/\.$/, '') : '';
      return bot && part ? { botId: bot.id, part: clip(part, 280), ask: false } : null;
    });
    return steps.every((s) => s !== null) ? steps : null;
  } catch {
    return null;
  }
}

const team = (deps: RpcDeps): Bot[] => deps.store.bots.list().filter((b) => !b.archived);

export const planHandlers: { [M in Methods]: Handler<M> } = {
  'relay.make': async (p, deps) => {
    const text = p.text.trim();
    const bots = team(deps);
    if (!text || bots.length === 0) return { steps: [] };
    const rules = planByRules(
      text,
      bots.map((b) => ({ id: b.id, name: b.name, role: b.role, systemPrompt: b.systemPrompt, apps: deps.store.connectors.list().filter((c) => b.connectorIds.includes(c.id)).map((c) => `${c.kind} ${c.label}`) })),
    );
    const lead = bots.find((b) => b.id === rules[0]?.botId) ?? bots[0]!;
    const ms = deps.relayPlanTimeoutMs ?? PLAN_MS;
    const answer =
      ms > 0
        ? await askLightModel(deps.runtime, { threadId: `plan_${lead.id}`, bot: lead, system: 'You split a job into steps for a team of agents. Reply with one line of JSON and nothing else.', prompt: prompt(text, bots) }, ms, { store: deps.store, source: 'router' }).catch(() => null)
        : null;
    const steps = (answer ? readSteps(answer, bots) : null) ?? rules;
    return { steps: steps.map((s) => ({ ...s, ask: s.ask || stepSends(s.part) })) };
  },

  'relay.start': async (p, deps) => {
    const text = p.text.trim();
    const known = new Set(team(deps).map((b) => b.id));
    const steps = p.steps.map((s) => ({ ...s, part: s.part.trim() })).filter((s) => s.part);
    if (!text || steps.length === 0) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Add at least one step.');
    if (steps.length > MAX_STEPS) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `A job can have ${MAX_STEPS} steps. Start it with those, and ask for the rest after.`);
    const gone = steps.find((s) => !known.has(s.botId));
    if (gone) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Nobody has the step “${clip(gone.part, 60)}”. Pick an agent for it.`);
    const first = steps[0]!.botId;
    const channel = deps.store.channels.list().find((c) => c.kind === 'dm' && c.memberBotIds.includes(first));
    if (!channel) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent has no conversation to start in.');
    const thread = deps.store.threads.create({ channelId: channel.id, botId: first, title: clip(text, 80) });
    deps.bus.emit('thread.updated', { thread });
    const message = deps.store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'user', bodyMd: text, triggerDepth: 0 });
    deps.bus.emit('message.created', { message });
    deps.store.threads.touch(thread.id);
    const relay = newRelay({ steps, plannedBy: 'order', why: null, together: false, firstNamed: first }, { startedBy: deps.caller?.name ?? null });
    relay.steps.forEach((s, i) => {
      /* A step that sends or pays stops for its own yes when it gets there. This one is the person's own wish to be asked. */
      if (steps[i]!.ask && !stepSends(steps[i]!.part)) s.ask = true;
    });
    return deps.dispatcher.startPlan(message, relay);
  },

  'relay.list': (_p, deps) => ({ jobs: deps.store.messages.listRelays(new Date(Date.now() - DAY).toISOString()) }),
};
