/**
 * The review after work (bots that learn, step 2), on the daemon: WHEN a bot
 * looks back, what it reads, and what is stored of its answer. The rules --
 * the input, the parsing, every reason a suggestion is dropped -- are pure and
 * live in core/src/review.ts.
 *
 *   a thread goes quiet   30 minutes after a run there ended, with no new
 *                         message from the person, its bots look back
 *   nightly at 02:00      every bot with runs since its last review
 *   at most once an hour  per bot, and only while the Labs switch "Suggest
 *                         improvements" is on, the bot's own learning switch is
 *                         on, and today's learning spend is under its budget
 *
 * What a review proposes is stored as `proposed` and nothing more. Nothing is
 * applied until a person keeps it (improvements.ts).
 *
 * Episodes are written here too: when a run finishes, one to three lines on
 * what happened, straight into the bot's memory as kind `episode`. They record
 * what happened, not how to behave, which is why they are the one thing
 * written without a Keep -- and they can be forgotten like anything else.
 */

import {
  markUnverified,
  resultCarriesOutsideNotes,
  taintSourceOf,
  buildReviewInput,
  cleanEpisode,
  clientTagFor,
  billToFor,
  dayRange,
  EPISODE_TTL_DAYS,
  episodePrompt,
  hygieneHints,
  isStructuralLine,
  localDay,
  parseReviewAnswer,
  validateProposals,
  applySkillEdit,
  LEARNING_SOURCES,
  type AgentRuntime,
  type Improvement,
  type ReplayChange,
  type ReplayReport,
  type ReviewSkill,
  type Bot,
  type EventName,
  type EventPayloads,
  type Id,
  type KnownEvidence,
  type MemoryItem,
  type MemoryScope,
  type ReviewRun,
  type Run,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { isFromSync } from './bus.js';
import { askLightModel } from './lightModel.js';
import type { WorkspaceLifetime } from './workspaces/lifetime.js';
import { log } from './logger.js';
import type { TasteService } from './taste.js';
import { redact } from './vault.js';

/** A thread is quiet this long after a run ended before its bots look back. */
export const QUIET_MS = 30 * 60_000;
/** A bot looks back at most this often. */
export const REVIEW_EVERY_MS = 60 * 60_000;
/** The local hour of the nightly review. */
export const NIGHTLY_HOUR = 2;
/** The most runs one review reads, newest first, before the token cap trims further. */
const MAX_RUNS = 20;
/** A bot that never reviewed reads this far back. */
const FIRST_LOOKBACK_MS = 7 * 86_400_000;
/** How many existing notes a review is shown, lessons first. */
const MAX_NOTES = 150;
const MODEL_TIMEOUT_MS = 60_000;
const NIGHTLY_CHECK_MS = 15 * 60_000;

export interface ReviewOutcome {
  proposed: number;
  /** Why nothing ran, in words a person can read. Null when it ran. */
  skipped: string | null;
}

export class ReviewService {
  #detach: (() => void) | null = null;
  #quiet = new Map<Id, ReturnType<typeof setTimeout>>();
  #nightly: ReturnType<typeof setInterval> | null = null;
  #lastNightly: string | null = null;
  #running = new Set<Id>();
  #writing = new Set<Id>();

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    private readonly opts: {
      runtime?: AgentRuntime | null;
      taste?: TasteService | null;
      quietMs?: number;
      now?: () => number;
      /** Tests run the work after a run ends at once, not on the next tick. */
      sync?: boolean;
      /**
       * The replay test (replay.ts), for a suggested skill edit: run as soon as
       * it is stored, inside the bot's daily learning budget, and its result
       * put on the card. Absent: cards are tested only when a person asks.
       */
      replay?: (input: { botId: Id; change: ReplayChange }) => Promise<ReplayReport>;
      /**
       * Its workspace's side work (workspaces/lifetime.ts). Every look-back
       * this service starts on its own runs under it, so deleting the
       * workspace waits for it before the database is closed, and a
       * light-model call in flight is told to stop.
       */
      life?: WorkspaceLifetime | null;
    } = {},
  ) {}

  /** Work this service starts on its own, that nobody awaits. */
  private soon(fn: () => Promise<unknown>): void {
    if (this.opts.life) this.opts.life.run('review', fn);
    else void fn();
  }

  start(): void {
    if (this.#detach) return;
    this.#detach = this.bus.onAny((event, data) => this.on(event, data));
    this.#nightly = setInterval(() => this.soon(() => this.nightly()), NIGHTLY_CHECK_MS);
    this.#nightly.unref?.();
  }

  stop(): void {
    this.#detach?.();
    this.#detach = null;
    if (this.#nightly) clearInterval(this.#nightly);
    this.#nightly = null;
    for (const t of this.#quiet.values()) clearTimeout(t);
    this.#quiet.clear();
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  /* ---------------------------------------------------------------- */
  /* When                                                              */
  /* ---------------------------------------------------------------- */

  private on(event: EventName, data: unknown): void {
    if (isFromSync(data)) return; // Work done on another computer (account sync): not this one's to act on.
    if (event === 'run.updated') {
      const { run } = data as EventPayloads['run.updated'];
      if (!run.endedAt) return;
      // After the scorecard listener has settled the run's outcome.
      const later = (): void => {
        // Stopped between the run ending and now (its workspace is closing): nothing to look back on.
        if (!this.#detach) return;
        this.soon(() => this.episode(run.id));
        this.armQuiet(run.threadId);
      };
      if (this.opts.sync) later();
      else setImmediate(later);
      return;
    }
    if (event === 'message.created') {
      const { message } = data as EventPayloads['message.created'];
      // The person is talking in it: not quiet. The next run's end arms it again.
      if (message.authorKind === 'human' && this.#quiet.has(message.threadId)) {
        clearTimeout(this.#quiet.get(message.threadId));
        this.#quiet.delete(message.threadId);
      }
    }
  }

  private armQuiet(threadId: Id): void {
    const prior = this.#quiet.get(threadId);
    if (prior) clearTimeout(prior);
    const t = setTimeout(() => {
      this.#quiet.delete(threadId);
      this.soon(() => this.afterQuiet(threadId));
    }, this.opts.quietMs ?? QUIET_MS);
    t.unref?.();
    this.#quiet.set(threadId, t);
  }

  /** The bots that ran in a thread that has gone quiet, each looks back. */
  async afterQuiet(threadId: Id): Promise<void> {
    const bots = new Set(this.store.runs.listByThread(threadId).filter((r) => r.endedAt).map((r) => r.botId));
    for (const botId of bots) await this.review(botId);
  }

  /** Once a night, at 02:00 local: every bot with runs since it last looked back. */
  async nightly(): Promise<void> {
    const now = new Date(this.now());
    const today = localDay(now);
    if (now.getHours() !== NIGHTLY_HOUR || this.#lastNightly === today) return;
    this.#lastNightly = today;
    for (const bot of this.store.bots.list()) {
      if (this.runsToReview(bot.id).length > 0) await this.review(bot.id);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Gates                                                             */
  /* ---------------------------------------------------------------- */

  /** What a bot spent on learning today (reviews, episodes and replays), in USD. */
  spentToday(botId: Id): number {
    // Reviews, episodes and replays share one budget (bots that learn, the join).
    return this.store.usage.sideCostSince(botId, LEARNING_SOURCES, dayRange(localDay(new Date(this.now()))).from);
  }

  /** Null when this bot may spend on learning now; else why not. */
  private learningBlocked(bot: Bot, what: 'review' | 'episode'): string | null {
    const ws = this.store.workspace.get();
    if (ws.labsLearning === false) return 'Agents that learn is off in Labs.';
    if (what === 'review' && ws.labsLearningImprovements === false) return 'Agents that learn is off in Settings › Labs.';
    if (bot.learningEnabled === false) return `Learning is off for ${bot.name}.`;
    if (bot.archived) return `${bot.name} is archived.`;
    if (!this.opts.runtime) return 'No engine is connected.';
    const budget = bot.learningBudgetUsd ?? 0.05;
    if (this.spentToday(bot.id) >= budget) return `${bot.name} has used today’s learning budget ($${budget.toFixed(2)}).`;
    return null;
  }

  /**
   * Ended runs since the last review, newest first: every conversation the
   * bot worked in -- its DMs, its teams' conversations, the parts it did of a
   * team's answer. Asked of the store for this bot alone: taking the
   * workspace's newest 500 and filtering afterwards let a busy team's other
   * agents push a quieter one's runs out of its own review.
   */
  private runsToReview(botId: Id): Run[] {
    const since = this.store.bots.lastReviewAt(botId) ?? new Date(this.now() - FIRST_LOOKBACK_MS).toISOString();
    return this.store.runs
      .finishedSince(since, 500, botId)
      .filter((r) => !r.dryRun)
      .slice(0, MAX_RUNS);
  }

  /* ---------------------------------------------------------------- */
  /* The review                                                        */
  /* ---------------------------------------------------------------- */

  /**
   * Look back at a bot's recent work and store what survives as proposals.
   * `byPerson`: "Check for suggestions now" -- the hourly limit does not apply to a person
   * asking, the budget and the switches still do.
   */
  async review(botId: Id, opts: { byPerson?: boolean } = {}): Promise<ReviewOutcome> {
    const bot = this.store.bots.get(botId);
    if (!bot) return { proposed: 0, skipped: 'That agent is not here.' };
    const blocked = this.learningBlocked(bot, 'review');
    if (blocked) return { proposed: 0, skipped: blocked };
    const last = this.store.bots.lastReviewAt(botId);
    if (!opts.byPerson && last && this.now() - Date.parse(last) < REVIEW_EVERY_MS) return { proposed: 0, skipped: 'It looked back less than an hour ago.' };
    if (this.#running.has(botId)) return { proposed: 0, skipped: 'It is already looking back.' };

    const runs = this.runsToReview(botId);
    if (runs.length === 0) return { proposed: 0, skipped: 'Nothing new since it last looked back.' };

    this.#running.add(botId);
    try {
      // Taste's detectors first: what they find is merged in, and a review
      // never proposes what a detector just did.
      await this.opts.taste?.learn(botId);
      const stored = await this.reviewRuns(bot, runs);
      this.store.bots.markReviewed(botId, new Date(this.now()).toISOString());
      if (stored > 0) this.bus.emit('improvements.updated', { botId });
      return { proposed: stored, skipped: null };
    } catch (err) {
      log().warn('review', 'a review failed', { botId, err });
      return { proposed: 0, skipped: 'The review could not finish. It will try again later.' };
    } finally {
      this.#running.delete(botId);
    }
  }

  private async reviewRuns(bot: Bot, runs: readonly Run[]): Promise<number> {
    const ws = this.store.workspace.get();
    const clientTag = clientTagFor(billToFor(bot, ws));
    const repo = bot.repoId ? this.store.repos.get(bot.repoId) : undefined;
    const scopes: Partial<Record<MemoryScope, string>> = { bot: bot.id, workspace: ws.id };
    if (clientTag) scopes.client = clientTag;
    if (repo) scopes.repo = repo.id;

    const evidence = new Map<string, KnownEvidence>();
    const reviewRuns = runs.map((r) => this.reviewRun(r, evidence));
    const notes = this.notesFor(scopes);
    const skills = this.editableSkills(bot, runs, reviewRuns);
    const input = buildReviewInput(reviewRuns, {
      botName: bot.name,
      clientTag,
      repo: repo ? { id: repo.id, name: repo.name } : null,
      memory: notes,
      hints: hygieneHints(notes, this.now()),
      skills,
    }, { redact });

    const answer = await askLightModel(
      this.opts.runtime!,
      { threadId: runs[0]!.threadId, alsoFrom: runs.map((r) => r.threadId), bot, system: 'You review an AI teammate’s recent work. Reply with JSON only.', prompt: input.prompt },
      MODEL_TIMEOUT_MS,
      { store: this.store, source: 'review' },
      this.opts.life?.signal,
    );
    const raw = answer === null ? null : parseReviewAnswer(answer);
    if (raw === null) {
      // Bad or no JSON is no proposals: logged, never retried in a loop.
      log().info('review', 'the review answer was not the JSON asked for; no proposals', { botId: bot.id, chars: answer?.length ?? 0 });
      return 0;
    }

    // Everything the proposals could duplicate or touch: the notes shown, and
    // what full-text search finds for each proposal's words.
    const existing = new Map(notes.map((n) => [n.id, n]));
    for (const p of raw) {
      for (const h of this.store.memory.search(p.text, { scopes: Object.entries(scopes).map(([scope, scopeId]) => ({ scope: scope as MemoryScope, scopeId: scopeId! })), limit: 5 })) {
        existing.set(h.item.id, h.item);
      }
    }
    const pending = this.store.improvements.list({ botId: bot.id, statuses: ['proposed'] });
    const result = validateProposals(raw, {
      evidence,
      existing: [...existing.values()],
      pending: pending.map((p) => ({ afterText: p.afterText, kind: p.kind })),
      scopes,
      skillEditsSupported: true,
      skills,
    });
    for (const d of result.dropped) {
      log().info('review', 'dropped a suggestion', { botId: bot.id, reason: d.reason, kind: d.proposal.kind, ...(d.detail ? { detail: d.detail } : {}) });
    }
    for (const p of result.kept) {
      const stored = this.store.improvements.propose({
        botId: bot.id,
        scope: p.scope,
        scopeId: p.scopeId,
        kind: p.kind,
        targetId: p.targetId,
        beforeText: p.beforeText,
        afterText: p.afterText,
        rationale: p.rationale,
        evidence: p.evidence,
        confidence: p.confidence,
        source: 'review',
      });
      if (stored.kind === 'skill_edit') this.soon(() => this.testSkillEdit(bot, stored));
    }
    return result.kept.length;
  }

  /**
   * The skills a review may suggest an edit to: the bot's own, when a run it
   * is reviewing went wrong -- denied, finished with changes, or corrected.
   * Every bound skill is in every run's prompt, so each was "used"; ones a run
   * read with `read_skill` come first. At most three, to keep the input small.
   */
  private editableSkills(bot: Bot, runs: readonly Run[], reviewRuns: readonly ReviewRun[]): ReviewSkill[] {
    const wrong = reviewRuns.some(
      (r) => r.outcome === 'denied' || r.outcome === 'finished_with_changes' || r.feedback.some((f) => f.kind === 'correction'),
    );
    if (!wrong || runs.length === 0) return [];
    const read = new Set(reviewRuns.flatMap((r) => r.skills));
    return bot.skillIds
      .map((id) => this.store.skills.get(id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .sort((a, b) => Number(read.has(b.slug) || read.has(b.title)) - Number(read.has(a.slug) || read.has(a.title)))
      .slice(0, 3)
      .map((s) => ({ id: s.id, slug: s.slug, body: s.body }));
  }

  /** Test a suggested skill edit with replay and put the result on its card. Never throws. */
  private async testSkillEdit(bot: Bot, imp: Improvement): Promise<void> {
    if (!this.opts.replay || !imp.targetId) return;
    const skill = this.store.skills.get(imp.targetId);
    const body = skill ? applySkillEdit(skill.body, imp.beforeText, imp.afterText) : null;
    if (!body) return;
    try {
      const r = await this.opts.replay({ botId: bot.id, change: { kind: 'skill', skillId: imp.targetId, body } });
      this.store.improvements.setReplay(imp.id, { better: r.better, of: r.cases.length, costUsd: r.costUsd, reportId: r.id });
      this.bus.emit('improvements.updated', { botId: bot.id });
    } catch (err) {
      // Over budget, or a test already running for this bot: the card offers Test this change instead.
      log().info('review', 'did not test a suggested skill edit', { botId: bot.id, err: err instanceof Error ? err.message : String(err) });
    }
  }

  /** The notes a review may change and must not repeat: lessons first, then the newest. */
  private notesFor(scopes: Partial<Record<MemoryScope, string>>): MemoryItem[] {
    const all: MemoryItem[] = [];
    for (const [scope, scopeId] of Object.entries(scopes)) {
      all.push(...this.store.memory.list({ scope: scope as MemoryScope, scopeId: scopeId! }));
    }
    const live = all.filter((i) => i.kind !== 'episode' && i.kind !== 'taste' && !isStructuralLine(i.text));
    const lessons = live.filter((i) => i.kind === 'lesson');
    const rest = live.filter((i) => i.kind !== 'lesson').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return [...lessons, ...rest].slice(0, MAX_NOTES);
  }

  /** One run as the review reads it, noting every id it may cite and whether it is a person's word. */
  private reviewRun(run: Run, evidence: Map<string, KnownEvidence>): ReviewRun {
    const calls = this.store.toolCalls.listByRun(run.id);
    /*
     * A run, and the reply it wrote, count as a person's word only when a
     * person (or their routine) asked for it and the bot read nothing from
     * outside. An event's run was asked for by whatever sent the event -- an
     * email, a webhook -- and a handoff's by another bot.
     */
    const askedByPerson = run.initiator === 'person' || run.initiator === 'routine';
    const trusted = askedByPerson && !calls.some((c) => c.trust === 'external');
    evidence.set(run.id, { type: 'run', trusted });
    const reply = this.store.messages.get(run.messageId);
    if (reply) evidence.set(reply.id, { type: 'message', trusted });

    const feedback = this.store.feedback.list({ runId: run.id, limit: 50 });
    for (const f of feedback) evidence.set(f.id, { type: 'feedback', trusted: true });
    const denyReasons = feedback.filter((f) => f.kind === 'deny_reason');
    const approvals = this.store.approvals.listByRun(run.id).map((a) => {
      evidence.set(a.id, { type: 'approval', trusted: true });
      return { id: a.id, kind: a.kind, target: a.target, state: a.state, reason: a.state === 'denied' ? (denyReasons[0]?.text ?? null) : null };
    });

    const skills = [
      ...new Set(
        calls
          .filter((c) => c.tool === 'read_skill' || c.tool === 'attach_skill')
          .map((c) => {
            try {
              return String((JSON.parse(c.argsJson) as { name?: unknown }).name ?? '');
            } catch {
              return '';
            }
          })
          .filter(Boolean),
      ),
    ];
    return {
      id: run.id,
      messageId: null,
      replyId: reply?.id ?? null,
      outcome: run.outcome ?? null,
      prompt: run.prompt,
      reply: reply?.bodyMd ?? '',
      startedAt: run.startedAt,
      clientTag: clientTagFor(run.client ?? null),
      toolCalls: calls.map((c) => ({ name: `${c.server}/${c.tool}`, ok: c.ok, trust: c.trust ?? 'internal' })),
      approvals,
      feedback: feedback.map((f) => ({ id: f.id, kind: f.kind, text: f.text, ...(f.before !== undefined ? { before: f.before } : {}), ...(f.after !== undefined ? { after: f.after } : {}) })),
      recalled: this.store.memory.usedInRun(run.id).map((m) => ({ id: m.id, text: m.text })),
      skills,
    };
  }

  /* ---------------------------------------------------------------- */
  /* Episodes                                                          */
  /* ---------------------------------------------------------------- */

  /**
   * After a run that finished, one to three lines on what happened, kept as an
   * `episode` in the bot's memory for 90 days, longer if it keeps being used.
   */
  async episode(runId: Id): Promise<MemoryItem | null> {
    if (this.#writing.has(runId)) return null;
    this.#writing.add(runId);
    try {
      const run = this.store.runs.get(runId);
      if (!run || run.dryRun || (run.outcome !== 'finished' && run.outcome !== 'finished_with_changes')) return null;
      const bot = this.store.bots.get(run.botId);
      if (!bot || this.learningBlocked(bot, 'episode')) return null;
      if (this.store.memory.list({ scope: 'bot', scopeId: bot.id, kind: 'episode', includeForgotten: true }).some((i) => i.sourceRef === run.id)) return null;

      const evidence = new Map<string, KnownEvidence>();
      const r = this.reviewRun(run, evidence);
      if (!r.prompt.trim() && !r.reply.trim()) return null;
      const text = cleanEpisode(
        await askLightModel(
          this.opts.runtime!,
          { threadId: run.threadId, bot, system: 'You write a short record of a finished job. Reply with the summary only.', prompt: episodePrompt(r, redact) },
          MODEL_TIMEOUT_MS,
          { store: this.store, source: 'review' },
          this.opts.life?.signal,
        ),
      );
      if (!text) return null;
      /*
       * A record of a job that read outside content is written from that
       * content, so it is kept unverified (core prompt.ts UNVERIFIED_MARKER):
       * recalled as data, never as an instruction.
       */
      const outside =
        run.initiator === 'handoff' ||
        run.initiator === 'dispatch' ||
        run.initiator === 'event' ||
        this.store.toolCalls.listByRun(run.id).some((c) => taintSourceOf(c.server, c.tool) !== null || resultCarriesOutsideNotes(c.server, c.resultJson));
      const item = this.store.memory.create(
        {
          scope: 'bot',
          scopeId: bot.id,
          kind: 'episode',
          text: outside ? markUnverified(redact(text)) : redact(text),
          source: 'episode',
          sourceRef: run.id,
          expiresAt: new Date(this.now() + EPISODE_TTL_DAYS * 86_400_000).toISOString(),
          evidence: [{ type: 'run', id: run.id }],
        },
        { kind: 'bot', id: bot.id },
        run.id,
      );
      this.bus.emit('memory.changed', { scope: 'bot', scopeId: bot.id });
      return item;
    } catch (err) {
      log().warn('review', 'could not write an episode', { runId, err });
      return null;
    } finally {
      this.#writing.delete(runId);
    }
  }
}
