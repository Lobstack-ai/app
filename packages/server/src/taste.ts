/**
 * Taste on the daemon (E7): record feedback, propose preferences from it,
 * and keep the ones the person accepts as memory. The rules are in
 * core/src/taste.ts; this decides when a pass runs and where a kept
 * preference goes.
 */

import {
  detectTaste,
  parseTasteAnswer,
  TASTE_EVERY,
  TASTE_SIGNALS,
  tasteKey,
  tastePrompt,
  type AgentRuntime,
  type FeedbackEvent,
  type FeedbackKind,
  type Id,
  type MemoryItem,
  type ProposedTaste,
  type TasteProposal,
} from '@harness/core';
import { OWNER, type MemoryRepo, type Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { askLightModel } from './lightModel.js';
import type { WorkspaceLifetime } from './workspaces/lifetime.js';
import { log } from './logger.js';
import { USER_SCOPE_ID } from './memory.js';

/** How many recent events a pass reads. Enough to see a habit; not the whole history. */
const WINDOW = 200;
/** What a pass reads: the events that can say something about style. */
const SIGNALS = [...TASTE_SIGNALS];
const MODEL_TIMEOUT_MS = 20_000;

export class TasteError extends Error {}

export class TasteService {
  /** One pass at a time per bot: two at once would propose the same thing twice. */
  #running = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    private readonly opts: {
      runtime?: AgentRuntime | null;
      userMemory?: MemoryRepo | null;
      /** Its workspace's side work (workspaces/lifetime.ts): a pass nobody awaits is waited for when it closes. */
      life?: WorkspaceLifetime | null;
    } = {},
  ) {}

  /**
   * Start a pass nobody waits for. Under its workspace's lifetime when it has
   * one, so deleting the workspace waits for the pass instead of closing the
   * database underneath it, and none starts once it is closing.
   */
  learnSoon(botId: Id | null): void {
    if (this.opts.life) this.opts.life.run('taste', () => this.learn(botId));
    else void this.learn(botId);
  }

  /**
   * Record what the person did. Every tenth unread taste signal for a bot
   * starts a pass; `deny` and `sent_unedited` are for the scorecard only.
   */
  record(input: {
    kind: FeedbackKind;
    botId?: Id | null;
    messageId?: Id | null;
    artifactId?: Id | null;
    jobId?: Id | null;
    /** The run it is about. Absent: worked out from what it points at. */
    runId?: Id | null;
    text?: string;
    before?: string;
    after?: string;
  }): FeedbackEvent {
    const event = this.store.feedback.record(input);
    this.bus.emit('feedback.recorded', { event });
    if (
      event.botId &&
      TASTE_SIGNALS.has(event.kind) &&
      this.store.feedback.list({ botId: event.botId, unread: true, limit: TASTE_EVERY, kinds: SIGNALS }).length >= TASTE_EVERY
    ) {
      this.learnSoon(event.botId);
    }
    return event;
  }

  /**
   * A pass: the detectors over the recent events, and the light model too
   * when the workspace allows it. New proposals are stored as proposed --
   * never kept -- and announced.
   */
  async learn(botId: Id | null = null): Promise<TasteProposal[]> {
    const key = botId ?? '*';
    if (this.#running.has(key)) return [];
    this.#running.add(key);
    try {
      const events = this.store.feedback.list({ limit: WINDOW, kinds: SIGNALS });
      const already = this.store.feedback.keys();
      const found: ProposedTaste[] = detectTaste(events, already);

      const bot = botId ? this.store.bots.get(botId) : undefined;
      const runtime = this.opts.runtime;
      if (bot && runtime && this.store.workspace.get().routeWithModel) {
        const mine = events.filter((e) => e.botId === bot.id);
        /*
         * The conversation the light model's call is filed under: where the
         * newest feedback was given, else the bot's DM. Only the DM, before:
         * an agent that works only in a team (made from a template, never
         * written to directly) has no DM conversation, so its feedback in the
         * team was never read for taste.
         */
        const fromRun = mine.map((e) => (e.runId ? this.store.runs.get(e.runId)?.threadId : undefined)).find(Boolean);
        const threadId = fromRun ?? this.store.threads.listByChannel(this.store.channels.dmFor(bot.id, bot.name).id)[0]?.id;
        if (mine.length >= 4 && threadId) {
          const text = await askLightModel(
            runtime,
            { threadId, alsoFrom: mine.flatMap((e) => (e.runId ? (this.store.runs.get(e.runId)?.threadId ?? []) : [])), bot, system: 'You find style preferences in feedback. Reply with JSON only.', prompt: tastePrompt(mine) },
            MODEL_TIMEOUT_MS,
            { store: this.store, source: 'taste' },
            this.opts.life?.signal,
          );
          for (const p of text ? parseTasteAnswer(text, mine) : []) {
            const k = tasteKey('bot', bot.id, p.text);
            if (already.has(k) || found.some((f) => tasteKey(f.scope, f.botId, f.text) === k)) continue;
            found.push({ scope: 'bot', botId: bot.id, text: p.text, evidence: p.evidence, source: 'model' });
          }
        }
      }

      this.store.feedback.markRead(events.filter((e) => !e.readAt).map((e) => e.id));
      const stored = found.map((p) => this.store.feedback.propose(p));
      if (stored.length) {
        this.bus.emit('taste.updated', { proposals: stored });
        for (const b of new Set(stored.map((s) => s.botId))) this.bus.emit('improvements.updated', { botId: b });
      }
      return stored;
    } catch (err) {
      log().warn('taste', 'a taste pass failed', { err });
      return [];
    } finally {
      this.#running.delete(key);
    }
  }

  /**
   * Keep a proposal: it becomes a pinned memory item of kind `taste`, in the
   * bot's notes or the person's own memory, so it is in the prompt ahead of
   * other notes from the next turn on.
   */
  keep(proposalId: Id, text?: string): { proposal: TasteProposal; item: MemoryItem } {
    const p = this.store.feedback.proposal(proposalId);
    if (!p) throw new TasteError('That suggestion is gone.');
    if (p.status !== 'proposed') throw new TasteError('That suggestion was already decided.');
    const words = (text ?? p.text).replace(/\s+/g, ' ').trim();
    if (!words) throw new TasteError('A preference needs some words.');
    const repo = p.scope === 'user' ? this.opts.userMemory : this.store.memory;
    if (!repo) throw new TasteError('Your personal memory file could not be opened, so this cannot be kept as yours right now.');
    const scopeId = p.scope === 'user' ? USER_SCOPE_ID : p.botId!;
    const item = repo.create(
      {
        scope: p.scope,
        scopeId,
        text: words,
        kind: 'taste',
        pinned: true,
        // A taste proposal is an improvement (migration 43): its id rides on the item and its events, for Undo.
        source: 'improvement',
        sourceRef: p.id,
        evidence: p.evidence.map((id) => ({ type: 'feedback' as const, id })),
      },
      OWNER,
    );
    const proposal = this.store.feedback.decide(p.id, 'kept', { text: words, memoryId: item.id })!;
    this.bus.emit('memory.changed', { scope: item.scope, scopeId: item.scopeId });
    if (p.scope === 'bot') {
      const bot = this.store.bots.get(scopeId);
      if (bot) this.bus.emit('bot.updated', { bot });
    }
    this.bus.emit('taste.updated', { proposals: [proposal] });
    this.bus.emit('improvements.updated', { botId: p.botId });
    return { proposal, item };
  }

  dismiss(proposalId: Id): TasteProposal {
    const p = this.store.feedback.decide(proposalId, 'dismissed');
    if (!p) throw new TasteError('That suggestion was already decided.');
    this.bus.emit('taste.updated', { proposals: [p] });
    this.bus.emit('improvements.updated', { botId: p.botId });
    return p;
  }

  /** Kept taste: a bot's, or the person's (botId null). Forgotten ones are left out. */
  kept(botId: Id | null): MemoryItem[] {
    const repo = botId ? this.store.memory : this.opts.userMemory;
    if (!repo) return [];
    return repo.list({ scope: botId ? 'bot' : 'user', scopeId: botId ?? USER_SCOPE_ID, kind: 'taste' });
  }

  /**
   * "Why this style?": the taste that was in force when a file was made --
   * the bot's and the person's, kept before it and not forgotten by then.
   */
  inForceAt(botId: Id, at: string): MemoryItem[] {
    const all = [
      ...this.store.memory.list({ scope: 'bot', scopeId: botId, kind: 'taste', includeForgotten: true }),
      ...(this.opts.userMemory ? this.opts.userMemory.list({ scope: 'user', scopeId: USER_SCOPE_ID, kind: 'taste', includeForgotten: true }) : []),
    ];
    return all.filter((i) => i.kind === 'taste' && i.createdAt <= at && (!i.forgottenAt || i.forgottenAt > at));
  }
}
