/**
 * A job laid out as steps on Home: which agent has each one, what asks first,
 * and then the same relay a message to several agents is (relay.ts), started
 * as the person left it.
 */

import { ErrorCodes, ProtocolError, planByRules, PLAYS_MAX, type Id, type TeamPlay, playProblem, PLAY_STEPS_MAX, stepSends, type Bot, type MethodName, type MethodParams, type MethodResults, type LaidStep } from '@harness/core';
import { randomUUID } from 'node:crypto';
import { redact } from './vault.js';
import { askLightModel } from './lightModel.js';
import { newRelay } from './relay.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];
type Methods = 'relay.make' | 'relay.start' | 'relay.list';

const MAX_STEPS = PLAY_STEPS_MAX;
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

/** A team's jobs as the person left them: whole, in plain text, and none a job could not start from. */
export function cleanPlays(raw: unknown, members: readonly Id[]): TeamPlay[] {
  if (!Array.isArray(raw) || raw.length > PLAYS_MAX) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `A team keeps up to ${PLAYS_MAX} jobs.`);
  const line = (v: unknown, n: number): string => redact(typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, n);
  const seen = new Set<string>();
  return raw.map((v: Partial<TeamPlay> | null) => {
    const steps = (Array.isArray(v?.steps) ? v.steps : []).map((s) => ({ botId: String(s?.botId ?? ''), part: line(s?.part, 280), ask: s?.ask === true, check: s?.check === true })).filter((s) => s.part);
    const name = line(v?.name, 60);
    if (!name) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Give the job a name.');
    const wrong = playProblem(steps);
    if (wrong) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `${name}: ${wrong}`);
    if (steps.some((s) => !members.includes(s.botId))) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `${name}: every step needs an agent who is on this team.`);
    let id = line(v?.id, 60) || randomUUID();
    if (seen.has(id)) id = randomUUID();
    seen.add(id);
    const cap = v?.capUsd;
    return { id, name, line: line(v?.line, 160), about: line(v?.about, 160), steps, capUsd: typeof cap === 'number' && Number.isFinite(cap) && cap > 0 ? cap : null };
  });
}

const everyone = (deps: RpcDeps): Bot[] => deps.store.bots.list().filter((b) => !b.archived);

export const planHandlers: { [M in Methods]: Handler<M> } = {
  'relay.make': async (p, deps) => {
    const text = p.text.trim();
    const bots = everyone(deps);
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
    const known = new Set(everyone(deps).map((b) => b.id));
    const steps = p.steps.map((s) => ({ ...s, part: s.part.trim() })).filter((s) => s.part);
    if (!text) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Say what the job is.');
    const wrong = playProblem(steps);
    if (wrong) throw new ProtocolError(ErrorCodes.BAD_REQUEST, wrong);
    if (p.capUsd != null && !(Number.isFinite(p.capUsd) && p.capUsd > 0)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A limit is an amount above zero.');
    const gone = steps.find((s) => !known.has(s.botId));
    if (gone) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Nobody has the step “${clip(gone.part, 60)}”. Pick an agent for it.`);
    const first = steps[0]!.botId;
    /* A team's job runs where the team talks, so everybody on it can see it. */
    const team = p.channelId ? deps.store.channels.get(p.channelId) : undefined;
    if (p.channelId && (!team || team.archived || team.kind !== 'channel')) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That team isn’t here any more.');
    const outside = team ? steps.find((s) => !team.memberBotIds.includes(s.botId)) : undefined;
    if (outside) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `${deps.store.bots.get(outside.botId)?.name ?? 'That agent'} isn’t on this team. Pick somebody who is for “${clip(outside.part, 60)}”.`);
    const play = p.play ? team?.plays.find((x) => x.id === p.play) : undefined;
    const channel = team ?? deps.store.channels.list().find((c) => c.kind === 'dm' && c.memberBotIds.includes(first));
    if (!channel) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent has no conversation to start in.');
    const thread = deps.store.threads.create({ channelId: channel.id, botId: first, title: clip(text, 80) });
    deps.bus.emit('thread.updated', { thread });
    const message = deps.store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'user', bodyMd: text, triggerDepth: 0 });
    deps.bus.emit('message.created', { message });
    deps.store.threads.touch(thread.id);
    const relay = newRelay({ steps, plannedBy: 'order', why: null, together: false, firstNamed: first }, { startedBy: deps.caller?.name ?? null });
    relay.steps.forEach((s, i) => {
      /* A step that sends or pays stops for its own yes when it gets there. This one is the person's own wish to be asked. */
      if (steps[i]!.ask && (team || !stepSends(steps[i]!.part))) s.ask = true;
      if (steps[i]!.check) s.check = true;
    });
    if (play) relay.play = { id: play.id, name: play.name };
    if (p.capUsd) relay.capUsd = p.capUsd;
    return deps.dispatcher.startPlan(message, relay);
  },

  'relay.list': (_p, deps) => ({ jobs: deps.store.messages.listRelays(new Date(Date.now() - DAY).toISOString()) }),
};
