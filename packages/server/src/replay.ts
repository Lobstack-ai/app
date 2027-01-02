/**
 * The replay test (bots that learn, step 3, #90).
 *
 * Takes a change -- a candidate SKILL.md body, or a candidate memory line --
 * and says whether it would have made a bot's past work better. Up to three
 * past runs are re-run twice each in Dry Run: once as they were, once with the
 * change. Each pair is scored by mechanical checks first (did the output do
 * what a correction asked for, is it closer to what the person sent) and a
 * Light-model judge when the checks tie (core/src/replay.ts).
 *
 * WHAT MAKES IT SAFE
 *
 * - It goes through `Orchestrator.startRun({ dryRun: true })`, the same path
 *   the canvas and a routine's Dry Run take: reads are real, and every call
 *   that would change something -- a file, the shell, an email, a connector, a
 *   payment, memory, another bot -- is answered with what it would have done.
 *   Approvals inside a Dry Run are answered by the Dry Run and never reach a
 *   person.
 * - The change rides on the run (`StartRunInput.replay`) into that run's
 *   system prompt and nowhere else. No `skill`, `skill_version` or
 *   `memory_item` row is written, and no memory use is recorded.
 * - Each run is in a scratch thread of its own (a fresh session, so the change
 *   cannot leak into a conversation), deleted when the case is done. What the
 *   runs said is kept in the report.
 *
 * WHAT IT COSTS
 *
 * Every model call is a `replay` side call on Spend, inside the bot's daily
 * learning budget. Before starting, the cost is estimated from the past runs
 * themselves; a test that cannot afford even one case is refused, and one
 * that runs out part-way stops and says so.
 */

import {
  ErrorCodes,
  JUDGE_SYSTEM,
  NO_CASES_NOTE,
  ProtocolError,
  REPLAY_MAX_CASES,
  DEFAULT_LEARNING_BUDGET_USD,
  LEARNING_SOURCES,
  buildChecks,
  caseVerdict,
  dayRange,
  formatReplayUsd,
  judgePrompt,
  localDay,
  looksLikeCorrection,
  newId,
  parseJudge,
  pickMemoryCases,
  pickSkillCases,
  summarize,
  type AgentRuntime,
  type Bot,
  type FeedbackKind,
  type Id,
  type ReplayCandidate,
  type ReplayCase,
  type ReplayChange,
  type ReplayOverride,
  type ReplayReport,
  type Run,
} from '@harness/core';
import type { Store } from '@harness/store';
import { askLightModel } from './lightModel.js';
import { log } from './logger.js';
import type { Orchestrator } from './orchestrator.js';
import { MAX_SKILL_CHARS } from './skills-distill.js';


/** A replay run that has not finished by now is stopped and counted as no answer. */
const RUN_DEADLINE_MS = 4 * 60_000;
const JUDGE_TIMEOUT_MS = 45_000;
/** Cost floors for the estimate, so a past run that cost nothing (or was not priced) is not read as free. */
const MIN_RUN_ESTIMATE_USD = 0.002;
const JUDGE_ESTIMATE_USD = 0.001;
const CORRECTION_KINDS: readonly FeedbackKind[] = ['correction', 'edit', 'reject'];

export interface ReplayDeps {
  store: Store;
  orchestrator: Pick<Orchestrator, 'startRun' | 'waitFor' | 'interrupt' | 'closeSessionFor'>;
  runtime: AgentRuntime;
  /** The bot's daily learning budget in USD. Default: the bot's own (its profile › Learning). */
  budgetFor?: (bot: Bot) => number;
  now?: () => number;
  /** For the judge's coin flip; injectable so tests are deterministic. */
  random?: () => number;
  runDeadlineMs?: number;
}

export interface ReplayRunInput {
  botId: Id;
  change: ReplayChange;
  maxCases?: number;
}

interface PreparedCase {
  run: Run;
  corrections: string[];
  sentText: string | null;
  baseline: ReplayOverride;
  candidate: ReplayOverride;
  estimateUsd: number;
}

export class ReplayService {
  /** One replay per bot at a time: the budget is read before and after each case. */
  readonly #busy = new Set<Id>();

  constructor(private readonly deps: ReplayDeps) {}

  async run(input: ReplayRunInput): Promise<ReplayReport> {
    const { store } = this.deps;
    const bot = store.bots.get(input.botId);
    if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent is not here.');
    this.validate(input.change);
    if (this.#busy.has(bot.id)) {
      throw new ProtocolError(ErrorCodes.CONFLICT, `A test is already running for ${bot.name}. Wait for it to finish.`);
    }
    this.#busy.add(bot.id);
    try {
      return await this.runFor(bot, input);
    } finally {
      this.#busy.delete(bot.id);
    }
  }

  /** What today's learning has cost this bot so far, and what is left. */
  budget(bot: Bot): { budgetUsd: number; spentUsd: number; leftUsd: number } {
    const budgetUsd = this.deps.budgetFor?.(bot) ?? bot.learningBudgetUsd ?? DEFAULT_LEARNING_BUDGET_USD;
    const today = dayRange(localDay(new Date(this.now()))).from;
    const spentUsd = this.deps.store.usage.sideCostSince(bot.id, LEARNING_SOURCES, today);
    return { budgetUsd, spentUsd, leftUsd: Math.max(0, budgetUsd - spentUsd) };
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private validate(change: ReplayChange): void {
    if (change.kind === 'skill') {
      if (!this.deps.store.skills.get(change.skillId)) {
        throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That skill is not here.');
      }
      if (!change.body.trim()) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'The edited skill is empty.');
      if (change.body.length > MAX_SKILL_CHARS) {
        throw new ProtocolError(
          ErrorCodes.BAD_REQUEST,
          `A skill can be at most ${MAX_SKILL_CHARS.toLocaleString()} characters.`,
        );
      }
      return;
    }
    if (!change.text.trim()) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'There is nothing to test.');
    if (change.text.length > 2000) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A memory to test can be at most 2,000 characters.');
    }
  }

  private async runFor(bot: Bot, input: ReplayRunInput): Promise<ReplayReport> {
    const { store } = this.deps;
    const max = Math.max(1, Math.min(input.maxCases ?? REPLAY_MAX_CASES, REPLAY_MAX_CASES));
    const prepared = this.pickCases(bot, input.change, max);
    const report = (cases: ReplayCase[], note: string | null): ReplayReport => {
      const r: ReplayReport = {
        id: newId('rpl'),
        botId: bot.id,
        change: input.change,
        cases,
        ...summarize(cases),
        note,
        createdAt: this.now(),
      };
      return store.replayReports.create(r);
    };

    if (prepared.length === 0) return report([], NO_CASES_NOTE);

    const { leftUsd, budgetUsd } = this.budget(bot);
    const first = prepared[0]!.estimateUsd;
    if (first > leftUsd) {
      throw new ProtocolError(
        ErrorCodes.BUDGET_EXCEEDED,
        `Testing this costs about ${formatReplayUsd(first)} a past run, and ${bot.name} has ` +
          `${formatReplayUsd(leftUsd)} left of today's ${formatReplayUsd(budgetUsd)} learning budget. ` +
          `Nothing was run. Try again tomorrow.`,
      );
    }

    const cases: ReplayCase[] = [];
    let note: string | null = null;
    for (const p of prepared) {
      const left = this.budget(bot).leftUsd;
      // Once a case has run, what it really cost is the better guess.
      const expect = Math.max(p.estimateUsd, cases.at(-1)?.costUsd ?? 0);
      if (expect > left) {
        note = `Tested ${cases.length} of ${prepared.length} past runs: today's learning budget covers no more.`;
        break;
      }
      cases.push(await this.runCase(bot, p));
    }
    return report(cases, note);
  }

  /* ---------------- picking ---------------- */

  private pickCases(bot: Bot, change: ReplayChange, max: number): PreparedCase[] {
    const { store } = this.deps;
    // A correction starts a run of its own ("No, sign off with…"). It is
    // evidence about the run before it, not a job to repeat.
    const runs = store.runs.endedByBot(bot.id, 200).filter((r) => r.prompt.trim() && !looksLikeCorrection(r.prompt));
    if (runs.length === 0) return [];

    const feedback = store.feedback.list({ botId: bot.id, kinds: CORRECTION_KINDS, limit: 1000 });
    const byRun = new Map<Id, typeof feedback>();
    for (const f of feedback) {
      if (!f.runId) continue;
      byRun.set(f.runId, [...(byRun.get(f.runId) ?? []), f]);
    }
    const candidate = (r: Run, usedSkill?: boolean): ReplayCandidate => ({
      runId: r.id,
      startedAt: r.startedAt,
      outcome: r.outcome ?? null,
      corrected: (byRun.get(r.id)?.length ?? 0) > 0,
      prompt: r.prompt,
      ...(usedSkill !== undefined ? { usedSkill } : {}),
    });

    let picked: ReplayCandidate[];
    if (change.kind === 'skill') {
      const skill = store.skills.require(change.skillId);
      const bound = bot.skillIds.includes(skill.id);
      // Runs are not stamped with the skills they had, so "used it" is: the
      // bot has it and the run came after the skill did, or the run read it.
      const cands = runs
        .filter((r) => r.startedAt >= skill.createdAt)
        .map((r) => candidate(r, readSkill(store, r.id, skill.slug)))
        .filter((c) => bound || c.usedSkill);
      picked = pickSkillCases(cands, max);
    } else {
      picked = pickMemoryCases(change.text, runs.map((r) => candidate(r)), max);
    }

    const runById = new Map(runs.map((r) => [r.id, r] as const));
    return picked.map((c) => {
      const run = runById.get(c.runId)!;
      const said = byRun.get(run.id) ?? [];
      const corrections = said.map((f) => f.text).filter((t) => t.trim());
      const edited = said.filter((f) => f.kind === 'edit' && f.after).at(-1);
      let baseline: ReplayOverride = {};
      let cand: ReplayOverride;
      if (change.kind === 'skill') {
        // The skill as it was when the run happened, where history goes back that far.
        const then = store.skills.versionAt(change.skillId, run.startedAt)?.body ?? store.skills.require(change.skillId).body;
        baseline = { skillBodies: { [change.skillId]: then } };
        cand = { skillBodies: { [change.skillId]: change.body } };
      } else {
        cand = { memory: { scope: change.scope, text: change.text } };
      }
      return {
        run,
        corrections,
        sentText: edited?.after ?? null,
        baseline,
        candidate: cand,
        estimateUsd: 2 * Math.max(run.costUsd, MIN_RUN_ESTIMATE_USD) + JUDGE_ESTIMATE_USD,
      };
    });
  }

  /* ---------------- one case ---------------- */

  private async runCase(bot: Bot, p: PreparedCase): Promise<ReplayCase> {
    const baseline = await this.dryRun(bot, p.run.prompt, p.baseline);
    const candidate = await this.dryRun(bot, p.run.prompt, p.candidate);
    const checks = buildChecks({
      baselineOutput: baseline.output,
      candidateOutput: candidate.output,
      corrections: p.corrections,
      sentText: p.sentText,
    });
    const judged = await this.judge(bot, p, baseline.output, candidate.output);
    return {
      runId: p.run.id,
      prompt: p.run.prompt,
      baselineOutput: baseline.output,
      candidateOutput: candidate.output,
      checks,
      judge: judged.result,
      verdict: caseVerdict(checks, judged.result.winner),
      costUsd: round6(baseline.costUsd + candidate.costUsd + judged.costUsd),
    };
  }

  /**
   * One Dry Run through the orchestrator's own path, in a scratch thread that
   * is gone afterwards. Its words are returned; its run row goes with the
   * thread, so Spend counts it once, as the `replay` side call it was ledgered as.
   */
  private async dryRun(bot: Bot, prompt: string, replay: ReplayOverride): Promise<{ output: string; costUsd: number }> {
    const { store, orchestrator } = this.deps;
    const channel = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({ channelId: channel.id, botId: bot.id, title: 'Replay test' });
    try {
      const { runId, messageId } = await orchestrator.startRun({
        threadId: thread.id,
        botId: bot.id,
        prompt,
        dryRun: true,
        replay,
        // Attended, like the person's run it repeats: an unattended run refuses
        // every write outright, and the bot would be answering a different
        // situation. Nothing is asked of anyone either way -- a Dry Run answers
        // its own approvals.
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<'late'>((resolve) => {
        timer = setTimeout(() => resolve('late'), this.deps.runDeadlineMs ?? RUN_DEADLINE_MS);
      });
      const finished = await Promise.race([orchestrator.waitFor(runId), deadline]);
      clearTimeout(timer);
      if (finished === 'late') {
        await orchestrator.interrupt(runId).catch(() => undefined);
        await orchestrator.waitFor(runId).catch(() => undefined);
      }
      const run = store.runs.get(runId);
      const body = store.messages.get(messageId)?.bodyMd ?? '';
      const output =
        run?.status === 'failed' ? `(This run failed: ${run.error ?? 'no reason given'})` : finished === 'late' ? `${body}\n\n(Stopped: it took too long.)` : body;
      return { output: output.trim(), costUsd: run?.costUsd ?? 0 };
    } finally {
      await orchestrator.closeSessionFor(thread.id, bot.id).catch(() => undefined);
      try {
        store.threads.remove(thread.id);
      } catch (err) {
        log().warn('replay', 'could not remove a scratch thread; archiving it', { err, threadId: thread.id });
        store.threads.archive(thread.id);
      }
    }
  }

  private async judge(
    bot: Bot,
    p: PreparedCase,
    baseline: string,
    candidate: string,
  ): Promise<{ result: ReplayCase['judge']; costUsd: number }> {
    const { store } = this.deps;
    const swap = (this.deps.random ?? Math.random)() < 0.5;
    const since = new Date(Date.now() - 60_000).toISOString();
    const before = store.usage.sideCostSince(bot.id, 'replay', since);
    const text = await askLightModel(
      this.deps.runtime,
      {
        threadId: `replay-judge-${p.run.id}`,
        alsoFrom: [p.run.threadId],
        bot,
        system: JUDGE_SYSTEM,
        prompt: judgePrompt({ prompt: p.run.prompt, corrections: p.corrections, baseline, candidate, swap }),
      },
      JUDGE_TIMEOUT_MS,
      { store, source: 'replay' },
    );
    const after = store.usage.sideCostSince(bot.id, 'replay', since);
    return { result: parseJudge(text, swap), costUsd: round6(Math.max(0, after - before)) };
  }
}

/** Whether a run read this skill with `read_skill`. */
function readSkill(store: Store, runId: Id, slug: string): boolean {
  return store.toolCalls.listByRun(runId).some((c) => c.tool === 'read_skill' && c.argsJson.includes(slug));
}

const round6 = (usd: number) => Math.round(usd * 1_000_000) / 1_000_000;

/*
 * One service per workspace store, made on first use: the RPC (rpcReplay.ts)
 * and the review (review.ts, a suggested skill edit) share it, so "one test per
 * bot at a time" holds whichever asked. Keyed on the store, so a workspace
 * switch gets its own.
 */
const services = new WeakMap<Store, ReplayService>();
export function replayServiceFor(deps: Pick<ReplayDeps, 'store' | 'orchestrator' | 'runtime'>): ReplayService {
  let s = services.get(deps.store);
  if (!s) {
    s = new ReplayService({ store: deps.store, orchestrator: deps.orchestrator, runtime: deps.runtime });
    services.set(deps.store, s);
  }
  return s;
}
