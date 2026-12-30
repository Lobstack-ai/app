/**
 * Fixtures for bots that learn, step 2: a light model whose answers are
 * scripted, and a workspace with runs, replies, corrections and tool calls
 * written the way the daemon writes them.
 */

import type { AgentRuntime, Id, Initiator, RuntimeEvent, StartSessionSpec } from '@harness/core';
import { openStore, openUserMemory, type Store } from '@harness/store';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '../bus.js';
import { ImprovementService } from '../improvements.js';
import { ReviewService } from '../review.js';
import { TasteService } from '../taste.js';

/** What one call to the light model was asked, and answered. */
export interface ScriptedCall {
  system: string;
  prompt: string;
  answer: string;
}

/**
 * A runtime with no engine behind it: each session answers its one prompt
 * with `answer(prompt, system)` and reports what it cost.
 */
export function scriptedModel(answer: (prompt: string, system: string) => string, costUsd = 0.001) {
  const calls: ScriptedCall[] = [];
  const runtime = {
    engine: 'mock',
    capabilities: {},
    start: async () => undefined,
    stop: async () => undefined,
    async startSession(spec: StartSessionSpec) {
      let listener: ((e: RuntimeEvent) => void) | null = null;
      return {
        id: `scripted_${calls.length}`,
        on(fn: (e: RuntimeEvent) => void) {
          listener = fn;
          return () => undefined;
        },
        async send(prompt: string) {
          const text = answer(prompt, spec.systemPrompt ?? '');
          calls.push({ system: spec.systemPrompt ?? '', prompt, answer: text });
          queueMicrotask(() => {
            listener?.({ type: 'usage', usage: { model: 'light-1', tokensIn: 100, tokensOut: 40, tokensCached: 0, costUsd, costBasis: 'metered' } } as RuntimeEvent);
            listener?.({ type: 'message', text } as RuntimeEvent);
            listener?.({ type: 'idle' } as RuntimeEvent);
          });
        },
        async close() {
          return undefined;
        },
      };
    },
  } as unknown as AgentRuntime;
  return { runtime, calls };
}

export interface LearningWorkspace {
  store: Store;
  bus: EventBus;
  botId: Id;
  threadId: Id;
  taste: TasteService;
  improvements: ImprovementService;
  review: ReviewService;
  events: Array<{ event: string; data: unknown }>;
  /** A finished run in the thread, with the person's message, the bot's reply and any tool calls. */
  run(input: { prompt: string; reply: string; tools?: Array<[server: string, tool: string]>; client?: string | null; botId?: Id; initiator?: Initiator }): Id;
  /** A correction from the person about a run. */
  correct(runId: Id, text: string): Id;
}

export function learningWorkspace(answer: (prompt: string, system: string) => string, opts: { costUsd?: number; now?: () => number } = {}): LearningWorkspace & { calls: ScriptedCall[] } {
  const dir = mkdtempSync(join(tmpdir(), 'learning-'));
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const userMemory = openUserMemory(join(dir, 'me.db'));
  const bus = new EventBus();
  const events: Array<{ event: string; data: unknown }> = [];
  bus.onAny((event, data) => events.push({ event, data }));
  const { runtime, calls } = scriptedModel(answer, opts.costUsd);
  const bot = store.bots.create({ name: 'Reports', role: 'writes reports', systemPrompt: '' });
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 'Weekly report' });
  const taste = new TasteService(store, bus, { userMemory });
  const improvements = new ImprovementService(store, bus, { taste, userMemory, ...(opts.now ? { now: opts.now } : {}) });
  const review = new ReviewService(store, bus, { runtime, taste, sync: true, ...(opts.now ? { now: opts.now } : {}) });

  const run: LearningWorkspace['run'] = ({ prompt, reply, tools = [], client = null, botId = bot.id, initiator = 'person' }) => {
    store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'owner', bodyMd: prompt });
    const msg = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: botId, bodyMd: reply });
    const r = store.runs.create({ messageId: msg.id, threadId: thread.id, botId, prompt, initiator, client });
    for (const [server, tool] of tools) {
      const step = store.steps.create({ runId: r.id, kind: 'tool', summary: `${server}/${tool}` });
      const tc = store.toolCalls.create({ stepId: step.id, runId: r.id, server, tool, args: {}, isReadOnly: true });
      store.toolCalls.complete(tc.id, { ok: true, result: 'ok' });
    }
    store.runs.finish(r.id, 'done');
    store.scores.settle(r.id);
    return r.id;
  };
  const correct: LearningWorkspace['correct'] = (runId, text) => {
    const r = store.runs.require(runId);
    const m = store.messages.create({ threadId: r.threadId, authorKind: 'human', authorId: 'owner', bodyMd: text });
    const e = store.feedback.record({ kind: 'correction', botId: r.botId, messageId: m.id, runId, text });
    store.scores.settle(runId);
    return e.id;
  };
  return { store, bus, botId: bot.id, threadId: thread.id, taste, improvements, review, events, run, correct, calls };
}

/** The review's answer, as the model would write it. */
export const answerWith = (proposals: unknown[]): string => JSON.stringify({ proposals });

/** Every id of a kind the review prompt shows, in order of appearance. */
export function idsIn(prompt: string, prefix: string): string[] {
  return [...new Set([...prompt.matchAll(new RegExp(`\\b${prefix}_[a-z0-9]+`, 'g'))].map((m) => m[0]))];
}

const STOP = new Set('this that with from your next time again please just like want make sure always never dont should would could have them they their there what when which into also only than then very much more less'.split(' '));
const contentWords = (s: string): string[] =>
  [...new Set(s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w) && !['not', 'yes', 'the', 'and', 'for', 'but'].includes(w)))];

/**
 * A stand-in for the light model that does what the review asks, mechanically:
 * it reads the person's corrections and reasons in the prompt, finds the word
 * most of them share, and proposes one lesson citing every one that says it.
 * For an episode it writes a fixed line. Deterministic, so an eval that uses it
 * measures the pipeline -- what the review is shown, what it may cite, what
 * the rules let through -- not a model's mood.
 */
export function correctionsReader(prompt: string, system: string): string {
  if (/short record/i.test(system)) return 'Wrote the report the person asked for, and changed it as they said.';
  const said = [...prompt.matchAll(/Feedback (fbk_[a-z0-9]+) \((?:correction|deny_reason)\): "((?:[^"\\]|\\.)*)"/g)].map((m) => ({ id: m[1]!, text: m[2]! }));
  const counts = new Map<string, string[]>();
  for (const s of said) for (const w of contentWords(s.text)) counts.set(w, [...(counts.get(w) ?? []), s.id]);
  const best = [...counts].filter(([, ids]) => ids.length >= 2).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0];
  if (!best) return JSON.stringify({ proposals: [] });
  const first = said.find((s) => s.id === best[1][0])!.text.replace(/^(no|nope|not quite|actually)[,.!\s]+/i, '').trim();
  return JSON.stringify({
    proposals: [
      {
        kind: 'lesson',
        scope: 'bot',
        text: `${first.charAt(0).toUpperCase()}${first.slice(1).replace(/[.!]*$/, '')}.`,
        rationale: `The person said this ${best[1].length} times.`,
        confidence: Math.min(1, best[1].length / 4),
        evidence: best[1],
      },
    ],
  });
}
