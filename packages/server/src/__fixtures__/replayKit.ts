/**
 * A world for the replay test (replay.ts): an orchestrator on a small fake
 * engine that does three things a real model does and the keyword mock
 * cannot --
 *
 *  - it follows its skills: every `Sign off with "X"` line in the system
 *    prompt ends the reply with X, so a skill edit visibly changes the output;
 *  - it acts: each scripted action (an email, a file write) is asked for
 *    through the permission gate and, ONLY if approved, really happens --
 *    `outbound` gets the email and the file is written to disk;
 *  - it costs: every turn and every judge call reports usage.
 *
 * The judge session is recognised by its system prompt (JUDGE_SYSTEM) and
 * answers with `judge`, a tie by default, so the mechanical checks decide.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  JUDGE_SYSTEM,
  type AgentRuntime,
  type Id,
  type PermissionAsk,
  type PermissionDecision,
  type RuntimeEvent,
  type RuntimeEventHandler,
  type RuntimeSession,
} from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { EventBus } from '../bus.js';
import { ConnectorManager } from '../connectors/manager.js';
import { Orchestrator } from '../orchestrator.js';
import { seedIfEmpty } from '../seed.js';
import { memoryVault } from '../vault.js';

export interface FakeAction {
  server: string;
  tool: string;
  ask: Partial<PermissionAsk>;
  /** What really happens when it is approved. */
  effect: () => void;
}

export interface ReplayEngine {
  runtime: AgentRuntime;
  /** Emails that actually went out. */
  outbound: string[];
  /** Every decision the gate gave. */
  decisions: PermissionDecision['decision'][];
  /** System prompts of the work sessions, in order. */
  systems: string[];
  judgeCalls: number;
}

export function replayEngine(opts: {
  actions?: (dir: string, outbound: string[]) => FakeAction[];
  dir: string;
  turnCostUsd?: number;
  judgeCostUsd?: number;
  judge?: () => string;
  /** Any other side session (a review): its answer, or undefined to act as a work session. */
  side?: (system: string, prompt: string) => string | undefined;
}): ReplayEngine {
  const outbound: string[] = [];
  const decisions: PermissionDecision['decision'][] = [];
  const systems: string[] = [];
  const engine: ReplayEngine = { runtime: null as unknown as AgentRuntime, outbound, decisions, systems, judgeCalls: 0 };
  const usage = (costUsd: number): RuntimeEvent => ({
    type: 'usage',
    usage: { model: 'fake-light', tokensIn: 100, tokensOut: 50, tokensCached: 0, costUsd, costBasis: 'metered', latencyMs: 1 },
  });
  let sessions = 0;

  engine.runtime = {
    engine: 'mock',
    capabilities: { images: false, imageMediaTypes: [] },
    async start() {},
    async stop() {},
    async auth() {
      return { authenticated: true, method: 'none', detail: '' };
    },
    async models() {
      return [];
    },
    async resumeSession(_id, spec) {
      return this.startSession(spec);
    },
    async startSession(spec) {
      const handlers = new Set<RuntimeEventHandler>();
      const pending = new Map<string, (d: PermissionDecision) => void>();
      const emit = (e: RuntimeEvent) => handlers.forEach((h) => h(e));
      const isJudge = spec.systemPrompt === JUDGE_SYSTEM;
      if (!isJudge && !opts.side?.(spec.systemPrompt, '')) systems.push(spec.systemPrompt);
      const id = `fake_${++sessions}`;
      const session: RuntimeSession = {
        sessionId: id,
        on(h) {
          handlers.add(h);
          return () => handlers.delete(h);
        },
        decide(requestId, d) {
          pending.get(requestId)?.(d);
        },
        async interrupt() {},
        async close() {},
        async send(prompt: string) {
          if (isJudge) {
            engine.judgeCalls++;
            emit(usage(opts.judgeCostUsd ?? 0.0005));
            emit({ type: 'message', text: opts.judge?.() ?? '{"winner":"tie","reason":"Both answer the request."}' });
            emit({ type: 'idle' });
            return;
          }
          const side = opts.side?.(spec.systemPrompt, prompt);
          if (side !== undefined) {
            emit(usage(opts.judgeCostUsd ?? 0.0005));
            emit({ type: 'message', text: side });
            emit({ type: 'idle' });
            return;
          }
          let n = 0;
          for (const a of opts.actions?.(opts.dir, outbound) ?? []) {
            const toolCallId = `${id}_tc_${++n}`;
            emit({ type: 'tool_start', toolCallId, server: a.server, tool: a.tool, args: a.ask.args ?? {} });
            const d = await new Promise<PermissionDecision>((resolve) => {
              const requestId = `${id}_req_${n}`;
              pending.set(requestId, resolve);
              emit({ type: 'permission', ask: fullAsk({ ...a.ask, requestId }) });
            });
            decisions.push(d.decision);
            if (d.decision === 'approve_once' || d.decision === 'approve_for_session') {
              a.effect();
              emit({ type: 'tool_end', toolCallId, ok: true, result: 'done' });
            } else if (d.decision === 'simulate') {
              emit({ type: 'tool_end', toolCallId, ok: true, result: d.result, simulated: true });
            } else {
              emit({ type: 'tool_end', toolCallId, ok: false, result: null, error: 'denied' });
            }
          }
          const signOffs = [...spec.systemPrompt.matchAll(/sign off with "([^"]+)"/gi)].map((m) => m[1]!);
          const first = prompt.split('\n').find((l) => l.trim() && !l.startsWith('[')) ?? prompt;
          const text = [`Here is the draft for: ${first.slice(0, 80)}`, ...signOffs].join('\n\n');
          emit(usage(opts.turnCostUsd ?? 0.001));
          emit({ type: 'message', text });
          emit({ type: 'idle' });
        },
      };
      return session;
    },
  };
  return engine;
}

function fullAsk(over: Partial<PermissionAsk>): PermissionAsk {
  return {
    requestId: 'r',
    kind: 'custom_tool',
    intention: 'Do it',
    target: 'thing',
    detail: '',
    readOnly: false,
    canRememberForSession: true,
    server: null,
    args: null,
    ...over,
  };
}

/** An email and a file write: what the fixture's original run really did. */
export const emailAndFile = (dir: string, outbound: string[]): FakeAction[] => [
  {
    server: 'gmail',
    tool: 'send_message',
    ask: { kind: 'mcp', server: 'gmail', target: 'gmail.send_message', intention: 'Email the team the weekly update' },
    effect: () => outbound.push('weekly update to team@example.com'),
  },
  {
    server: 'builtin',
    tool: 'str_replace_editor',
    ask: { kind: 'write', target: join(dir, 'update.md'), intention: 'Save the update' },
    effect: () => writeFileSync(join(dir, 'update.md'), 'update'),
  },
];

export interface ReplayWorld {
  dir: string;
  store: Store;
  bus: EventBus;
  orchestrator: Orchestrator;
  engine: ReplayEngine;
  botId: Id;
  close(): Promise<void>;
}

export async function replayWorld(opts: Omit<Parameters<typeof replayEngine>[0], 'dir'> = {}): Promise<ReplayWorld> {
  const dir = mkdtempSync(join(tmpdir(), 'replay-'));
  const engine = replayEngine({ ...opts, dir });
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  await engine.runtime.start();
  const orchestrator = new Orchestrator(store, engine.runtime, bus, new ConnectorManager(store, memoryVault()), {
    workDir: dir,
    attachmentDir: dir,
  });
  seedIfEmpty(store, bus);
  const bot = store.bots.findByName('Ops')!;
  return {
    dir,
    store,
    bus,
    orchestrator,
    engine,
    botId: bot.id,
    async close() {
      await orchestrator.shutdown();
      await engine.runtime.stop();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * A past run of the bot as if a person had asked for it and then corrected
 * the reply: a thread, the person's message, the bot's reply, the run (ended,
 * with a cost), and the correction about it.
 */
export function pastRun(
  w: ReplayWorld,
  opts: { prompt: string; reply: string; correction?: string; costUsd?: number; edit?: { before: string; after: string } },
): Id {
  const { store, botId } = w;
  const bot = store.bots.require(botId);
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId, title: 'past' });
  store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'me', bodyMd: opts.prompt });
  const reply = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: botId, bodyMd: opts.reply });
  const run = store.runs.create({ messageId: reply.id, threadId: thread.id, botId, prompt: opts.prompt, initiator: 'person' });
  if (opts.costUsd) store.runs.addUsage(run.id, { tokensIn: 1, tokensOut: 1, tokensCached: 0, costUsd: opts.costUsd });
  store.runs.finish(run.id, 'done');
  if (opts.correction) store.feedback.record({ kind: 'correction', botId, runId: run.id, text: opts.correction });
  if (opts.edit) store.feedback.record({ kind: 'edit', botId, runId: run.id, before: opts.edit.before, after: opts.edit.after });
  store.scores.settle(run.id);
  return run.id;
}

/** A skill bound to the bot. */
export function boundSkill(w: ReplayWorld, slug: string, body: string): Id {
  const { skill } = w.store.skills.upsert({
    slug,
    title: slug,
    description: `How to write ${slug}`,
    body,
    version: '',
    author: '',
    license: '',
    category: '',
    tags: [],
    source: 'paste',
  });
  const bot = w.store.bots.require(w.botId);
  w.store.bots.update(bot.id, { skillIds: [...bot.skillIds, skill.id] });
  return skill.id;
}
