import {
  applyApprovalPolicy,
  composeSystemPrompt,
  estimateCostUsd,
  ProtocolError,
  ErrorCodes,
  ruleFor,
  type AgentRuntime,
  type ApprovalKind,
  type Bot,
  type Id,
  type PermissionAsk,
  type RuntimeEvent,
  type RuntimeSession,
  type Run,
  type Thread,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import type { ConnectorManager } from './connectors/manager.js';
import { buildLocalTools } from './localTools.js';
import { redact, redactValue } from './vault.js';
import { log } from './logger.js';

/**
 * The orchestrator.
 *
 * Owns the mapping between a thread and a live runtime session, turns the
 * runtime's event stream into rows and client events, and enforces approval
 * policy. Everything that makes a run more than a chat completion happens here.
 *
 * Two invariants worth stating, because most of the awkward code below exists
 * to hold them:
 *
 *  1. A run always reaches a terminal state. Every path out -- idle, error,
 *     interrupt, a thrown exception, a dead session -- calls `finishRun`
 *     exactly once. A run stuck in `running` is a bot that looks busy forever.
 *
 *  2. A suspended permission is always resolved. If the daemon decides, the
 *     session is told immediately; if a human decides, the session is told when
 *     they answer; if the session dies first, the approval is expired. Nothing
 *     is left holding a promise that never settles.
 */

/**
 * The server name both engines report for tools the harness implements itself.
 * Used to build and to match routine allowlists -- these two must agree.
 */
export const LOCAL_TOOL_SERVER = 'harness';

interface LiveSession {
  session: RuntimeSession;
  botId: Id;
  unsubscribe: () => void;
  /**
   * Rules the user granted with "allow for this session".
   *
   * In memory only, and gone when the session is closed. Persisting them would
   * turn one click into permanent authority, which is not what the button says.
   */
  sessionRules: Set<string>;
  /**
   * The run this session is currently serving, or null between runs.
   *
   * Events are routed by this, not by "the first run on this thread". Two runs
   * can be live on one thread if a caller races, and routing by thread would
   * file B's approval against A -- leaving B blocked forever with nothing on
   * screen saying so.
   */
  currentRunId: Id | null;
  lastActiveAt: number;
}

interface ActiveRun {
  runId: Id;
  threadId: Id;
  botId: Id;
  messageId: Id;
  /** Resolves when the run reaches a terminal state. */
  done: Promise<void>;
  settle: (err?: Error) => void;
  /** Steps opened but not yet completed, keyed by the runtime's tool call id. */
  openToolSteps: Map<string, { stepId: Id; toolCallId: Id; startedAt: number }>;
  /** Whether a human is expected to be watching. Drives unattended denial. */
  unattended: boolean;
  /** How many bots this task has already been through. See `handoff`. */
  handoffDepth: number;
  cancelled: boolean;
}

export interface StartRunInput {
  threadId: Id;
  botId: Id;
  prompt: string;
  /** What the model is told. Defaults to `prompt`. */
  promptForModel?: string;
  routineId?: Id | null;
  /** No human is watching: a scheduled routine, or a handoff at 3am. */
  unattended?: boolean;
  /** Restrict this run to a subset of tools (routines carry an allowlist). */
  toolAllowlist?: string[];
  /**
   * How many handoffs deep this task already is.
   *
   * A property of the task rather than of the run, so it survives each hop.
   * Absent means this is the start of something, which is what a message from
   * a person or a routine firing always is.
   */
  handoffDepth?: number;
}

/**
 * How many bots one task may pass through.
 *
 * A -> B -> A is a loop nothing else here breaks: every hop is a legitimate
 * handoff and the only thing that eventually intervenes is a budget cap, after
 * the money is spent. Four is more than any real task needs.
 */
const MAX_HANDOFF_DEPTH = 4;

export class Orchestrator {
  /**
   * Sessions, keyed by thread.
   *
   * The value is a promise, not a session: creating one is async, and two
   * concurrent runs on the same thread would otherwise each open their own,
   * leaking one and silently overwriting the thread's stored session id.
   */
  private sessions = new Map<Id, Promise<LiveSession>>();
  /**
   * Resolved sessions, for the synchronous paths.
   *
   * Runtime event handlers and `decide` cannot await a promise -- an event
   * arriving while the session is still being created has nowhere to go -- so
   * a session is recorded here the moment it exists.
   */
  private liveSessions = new Map<Id, LiveSession>();
  private runs = new Map<Id, ActiveRun>();
  /** runtime requestId -> our approval id, for the currently suspended asks. */
  private pendingAsks = new Map<string, { approvalId: Id; runId: Id; threadId: Id }>();
  private stopping = false;

  constructor(
    private store: Store,
    private runtime: AgentRuntime,
    private bus: EventBus,
    private connectors: ConnectorManager,
    private opts: { workDir: string },
  ) {}

  /* ================================================================ */
  /* Public API                                                        */
  /* ================================================================ */

  /**
   * Post a bot message and run the agent into it.
   * Returns as soon as the run is registered; the work continues in the
   * background and reaches the client as events.
   */
  async startRun(input: StartRunInput): Promise<{ runId: Id; messageId: Id }> {
    const thread = this.store.threads.require(input.threadId);
    const bot = this.store.bots.require(input.botId);

    if (bot.archived) {
      throw new ProtocolError(ErrorCodes.CONFLICT, `${bot.name} is archived.`);
    }

    if (thread.status === 'archived') {
      throw new ProtocolError(ErrorCodes.CONFLICT, 'This thread is archived.');
    }

    // One run at a time per thread. A bot is a colleague, not a thread pool:
    // two runs sharing a session interleave their output into each other's
    // messages and misattribute every token. Refusing is honest; the client
    // disables the composer while a run is live.
    for (const live of this.runs.values()) {
      if (live.threadId === thread.id) {
        throw new ProtocolError(
          ErrorCodes.CONFLICT,
          `${bot.name} is still working on the previous message in this thread.`,
        );
      }
    }

    // Budget check before anything is spent. Pausing is better than a surprise.
    const presence = this.store.presence().find((p) => p.botId === bot.id);
    if (presence?.budgetPaused) {
      throw new ProtocolError(
        ErrorCodes.BUDGET_EXCEEDED,
        `${bot.name} has reached its monthly budget of $${bot.budgetUsd.toFixed(2)}. ` +
          `Raise or clear the cap in the bot's settings to continue.`,
      );
    }

    const botMessage = this.store.messages.create({
      threadId: thread.id,
      authorKind: 'bot',
      authorId: bot.id,
      bodyMd: '',
    });
    this.bus.emit('message.created', { message: botMessage });

    const run = this.store.runs.create({
      messageId: botMessage.id,
      threadId: thread.id,
      botId: bot.id,
      prompt: input.prompt,
      routineId: input.routineId ?? null,
    });
    this.bus.emit('run.updated', { run });
    this.emitPresence();

    let settle!: (err?: Error) => void;
    const done = new Promise<void>((resolve) => {
      settle = () => resolve();
    });

    const active: ActiveRun = {
      runId: run.id,
      threadId: thread.id,
      botId: bot.id,
      messageId: botMessage.id,
      done,
      settle,
      openToolSteps: new Map(),
      unattended: input.unattended ?? false,
      handoffDepth: input.handoffDepth ?? 0,
      cancelled: false,
    };
    this.runs.set(run.id, active);

    // Fire and forget. Every failure path inside ends in finishRun.
    void this.execute(active, thread, bot, input).catch((err: unknown) => {
      this.finishRun(active, 'failed', errorMessage(err));
    });

    return { runId: run.id, messageId: botMessage.id };
  }

  /** Resolve an approval a human just answered. */
  async decideApproval(
    approvalId: Id,
    decision: 'approve_once' | 'approve_for_session' | 'deny',
    feedback?: string,
  ): Promise<void> {
    /*
     * Consent is an allowlist, not "anything that is not the word deny".
     *
     * This was `decision === 'deny' ? 'denied' : 'granted'`, and the socket
     * does no runtime validation of params -- the types are erased. So a
     * client that sent `decision: 'denied'`, `'reject'`, `''` or `undefined`
     * did not get an error and did not get a denial: it silently GRANTED the
     * write and released the suspended tool call. Every value that is not
     * exactly the one spelling fell open, which is the wrong direction for the
     * one gate this product exists to provide.
     *
     * Checked here rather than in rpc.ts because this is the only function
     * that can grant, so it is the only place the check cannot be routed
     * around.
     */
    if (
      decision !== 'approve_once' &&
      decision !== 'approve_for_session' &&
      decision !== 'deny'
    ) {
      throw new ProtocolError(
        ErrorCodes.BAD_REQUEST,
        `Unknown decision ${JSON.stringify(decision)}. ` +
          'Use approve_once, approve_for_session or deny.',
      );
    }

    const approval = this.store.approvals.require(approvalId);
    if (approval.state !== 'pending') {
      throw new ProtocolError(ErrorCodes.CONFLICT, 'That approval has already been decided.');
    }

    const live = this.liveSessions.get(approval.threadId);
    const rule =
      decision === 'approve_for_session'
        ? rememberRuleFor(approval.kind, approval.target, approval.detailJson)
        : null;

    const updated = this.store.approvals.decide(
      approvalId,
      decision === 'approve_once' || decision === 'approve_for_session' ? 'granted' : 'denied',
      rule,
    );
    this.pendingAsks.delete(approval.requestId);
    this.bus.emit('approval.resolved', { approval: updated });

    if (rule && live) live.sessionRules.add(rule);

    if (!live) {
      // The session died between the ask and the answer -- the daemon
      // restarted, or the run was interrupted. Say so rather than silently
      // dropping the decision.
      this.bus.emit('notice', {
        level: 'warn',
        message:
          'That run is no longer active, so the decision could not be applied. ' +
          'Send the message again to retry.',
      });
      const run = this.store.runs.get(approval.runId);
      if (run && (run.status === 'awaiting_approval' || run.status === 'running')) {
        this.store.runs.finish(run.id, 'failed', 'The run ended before this was approved.');
        this.bus.emit('run.updated', { run: this.store.runs.require(run.id) });
        this.emitPresence();
      }
      return;
    }

    const run = this.store.runs.get(approval.runId);
    if (run && run.status === 'awaiting_approval') {
      const back = this.store.runs.setStatus(run.id, 'running');
      this.bus.emit('run.updated', { run: back });
    }

    // Note what we send the engine: never `approve_for_session`.
    //
    // That decision would make the ENGINE hold a standing approval, and an
    // engine session resumes across daemon restarts -- so the call would stop
    // being offered to us at all, and our own policy could no longer see it,
    // let alone deny it during an unattended run. Standing approvals are ours
    // to keep, in `sessionRules`, where the policy can still overrule them.
    live.session.decide(
      approval.requestId,
      decision === 'deny'
        ? { decision: 'deny', ...(feedback ? { feedback } : {}) }
        : { decision: 'approve_once' },
    );
    this.emitPresence();
  }

  async interrupt(runId: Id): Promise<void> {
    const active = this.runs.get(runId);
    if (!active) {
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That run is not active.');
    }
    active.cancelled = true;
    const live = this.liveSessions.get(active.threadId);
    // finishRun releases every pending approval this run holds, so interrupt
    // does not need its own copy of that logic -- one terminal path, not two.
    await live?.session.interrupt().catch(() => undefined);
    this.finishRun(active, 'cancelled', null);
  }

  /**
   * Fork a failed run and continue from a step rather than from the top.
   *
   * Re-running thirty steps because step twenty-eight passed a bad argument is
   * the fastest way to burn a user's credits and their patience.
   */
  async resumeFromStep(runId: Id, stepId: Id, correction?: string): Promise<{ runId: Id }> {
    const original = this.store.runs.require(runId);
    const step = this.store.steps.get(stepId);
    if (!step || step.runId !== runId) {
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That step is not part of this run.');
    }
    if (original.status === 'running' || original.status === 'awaiting_approval') {
      throw new ProtocolError(ErrorCodes.CONFLICT, 'That run is still going. Stop it first.');
    }

    const priorSteps = this.store.steps
      .listByRun(runId)
      .filter((s) => s.ordinal < step.ordinal)
      .map((s) => `${s.ordinal + 1}. ${s.summary}`)
      .join('\n');

    const prompt =
      `You were part-way through this task and it failed at step ${step.ordinal + 1}.\n\n` +
      `**The original request**\n${original.prompt}\n\n` +
      (priorSteps ? `**What you had already done**\n${priorSteps}\n\n` : '') +
      `**Where it failed**\n${step.summary}` +
      (original.error ? `\n${original.error}` : '') +
      (correction ? `\n\n**The person's correction**\n${correction}` : '') +
      `\n\nPick up from that point. Do not redo the steps you already completed.`;

    return this.startRun({
      threadId: original.threadId,
      botId: original.botId,
      prompt: correction ?? `Resume from step ${step.ordinal + 1}`,
      promptForModel: prompt,
    });
  }

  /** Wait for a run to reach a terminal state. Used by tests and the scheduler. */
  async waitFor(runId: Id): Promise<Run> {
    await this.runs.get(runId)?.done;
    return this.store.runs.require(runId);
  }

  async shutdown(): Promise<void> {
    this.stopping = true;
    for (const threadId of [...this.sessions.keys()]) {
      await this.closeSession(threadId);
    }
    // Any run still open at shutdown is failed rather than left mid-flight, so
    // a restart does not show a bot that has been "working" since yesterday.
    for (const run of this.store.runs.active()) {
      this.store.runs.finish(run.id, 'failed', 'The workspace was shut down mid-run.');
    }
  }

  /**
   * Close the session for a thread and let go of everything it holds.
   *
   * Sessions are not free: each one holds an engine session, an event
   * subscription, and (with the real engine) a spawned process per configured
   * MCP server. A workspace left open for a week with a session per thread
   * ever opened is a slow leak with a process count attached, so archiving a
   * thread or a bot releases them.
   */
  async closeSession(threadId: Id): Promise<void> {
    const pending = this.sessions.get(threadId);
    this.sessions.delete(threadId);
    const live = this.liveSessions.get(threadId) ?? (pending ? await pending.catch(() => null) : null);
    this.liveSessions.delete(threadId);
    if (!live) return;
    live.unsubscribe();
    live.sessionRules.clear();
    await live.session.close().catch(() => undefined);
  }

  /**
   * How many runs this process currently has in flight.
   *
   * Not the same question as `store.runs.active()`, which counts `running` and
   * `awaiting_approval` — the two states that survive a restart and are
   * therefore the only ones worth persisting as "active". A run is `queued` for
   * the moment between being created and `execute` picking it up, which is
   * brief, in-process, and invisible to that query. Brief is not zero: a
   * provider swap landing in that window would tear down the engine a run is
   * about to ask for. The map knows, so the map is asked.
   */
  get inFlight(): number {
    return this.runs.size;
  }

  /**
   * Release every live session, without touching runs.
   *
   * Distinct from `shutdown()`, which also fails in-flight runs and latches
   * `stopping` — correct at process exit and wrong for a provider swap, where
   * the daemon keeps serving and the caller has already refused to proceed if
   * anything was running. This is the narrow half: let go of the engine's
   * sessions so a new engine can open its own.
   */
  async closeAllSessions(): Promise<void> {
    for (const threadId of [...this.sessions.keys()]) {
      await this.closeSession(threadId);
    }
  }

  /** Release every session belonging to a bot. Used when a bot is archived. */
  async closeSessionsForBot(botId: Id): Promise<void> {
    for (const [threadId, live] of [...this.liveSessions]) {
      if (live.botId === botId) await this.closeSession(threadId);
    }
  }

  /** Recover from a restart: mark orphaned runs failed, expire dangling approvals. */
  reconcileOnBoot(): void {
    const orphans = this.store.runs.active();
    for (const run of orphans) {
      this.store.runs.finish(
        run.id,
        'failed',
        'The workspace restarted while this run was in flight.',
      );
      const body = this.store.messages.get(run.messageId);
      if (body && !body.bodyMd.trim()) {
        this.store.messages.setBody(
          run.messageId,
          '_This run was interrupted when the workspace restarted. Send the message again to retry._',
        );
      }
    }
    for (const approval of this.store.approvals.listPending()) {
      this.store.approvals.decide(approval.id, 'expired');
    }
    if (orphans.length > 0) {
      log().info('orchestrator', 'recovered interrupted runs from last boot', { count: orphans.length });
    }
  }

  /* ================================================================ */
  /* Execution                                                         */
  /* ================================================================ */

  private async execute(
    active: ActiveRun,
    thread: Thread,
    bot: Bot,
    input: StartRunInput,
  ): Promise<void> {
    const run = this.store.runs.setStatus(active.runId, 'running');
    this.bus.emit('run.updated', { run });
    this.emitPresence();

    const live = await this.ensureSession(thread, bot, active, input.toolAllowlist);

    // A session created for one bot cannot serve another; threads are owned.
    if (live.botId !== bot.id) {
      throw new ProtocolError(
        ErrorCodes.CONFLICT,
        'This thread belongs to a different bot. Start a new thread.',
      );
    }

    const prompt = input.promptForModel ?? input.prompt;
    try {
      await live.session.send(prompt);
      if (!active.cancelled) this.finishRun(active, 'done', null);
    } catch (err) {
      if (!active.cancelled) this.finishRun(active, 'failed', errorMessage(err));
    }
  }

  private async ensureSession(
    thread: Thread,
    bot: Bot,
    active: ActiveRun,
    toolAllowlist?: string[],
  ): Promise<LiveSession> {
    const existing = this.sessions.get(thread.id);
    if (existing) {
      const live = await existing;
      live.currentRunId = active.runId;
      live.lastActiveAt = Date.now();
      return live;
    }

    // Register the in-flight promise before the first await, so a concurrent
    // caller waits on this one instead of starting a second session.
    const creating = this.createSession(thread, bot, active, toolAllowlist);
    this.sessions.set(thread.id, creating);
    try {
      const live = await creating;
      live.currentRunId = active.runId;
      return live;
    } catch (err) {
      this.sessions.delete(thread.id);
      throw err;
    }
  }

  private async createSession(
    thread: Thread,
    bot: Bot,
    active: ActiveRun,
    toolAllowlist?: string[],
  ): Promise<LiveSession> {

    const workspace = this.store.workspace.get();
    const channel = this.store.channels.get(thread.channelId);
    const teammates = this.store.bots
      .list()
      .filter((b) => b.id !== bot.id)
      .filter((b) => (channel?.kind === 'channel' ? channel.memberBotIds.includes(b.id) : true))
      .map((b) => ({ name: b.name, role: b.role }));

    // Skills are resolved here rather than stored on the bot as text, so a skill
    // edited or removed in one place changes every bot that uses it on the next
    // run. An id that no longer resolves is dropped silently: a deleted skill
    // is not a reason to refuse to run, and `skill.remove` already unbinds it.
    const skills = bot.skillIds
      .map((id) => this.store.skills.get(id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .map((s) => ({ slug: s.slug, title: s.title, description: s.description, body: s.body }));

    const systemPrompt = composeSystemPrompt({ bot, workspace, teammates, skills });

    const { specs, skipped } = this.connectors.specsFor(bot.connectorIds, {
      ...(toolAllowlist?.length ? { toolAllowlist } : {}),
    });
    if (skipped.length > 0) {
      this.bus.emit('notice', {
        level: 'warn',
        message: `${bot.name} started without ${skipped.length} connector(s): ${skipped.join('; ')}`,
      });
    }

    const localTools = buildLocalTools({
      store: this.store,
      bus: this.bus,
      bot,
      threadId: thread.id,
      runId: active.runId,
      startHandoffRun: (h) =>
        this.handoff({
          ...h,
          unattended: active.unattended,
          // One deeper than the run doing the handing over.
          depth: active.handoffDepth + 1,
        }),
    });

    // Both engines report local tools under the `harness` server name, so the
    // allowlist -- which is built from recorded tool calls -- uses the same
    // prefix. A mismatch here silently strips every local tool from every
    // routine, including `ask_human`, the only way an unattended run can
    // report that it is stuck.
    const allowed = toolAllowlist?.length
      ? localTools.filter((t) => toolAllowlist.includes(`${LOCAL_TOOL_SERVER}/${t.name}`))
      : localTools;

    const spec = {
      threadId: thread.id,
      botId: bot.id,
      systemPrompt,
      model: bot.modelPolicy.primary,
      mcpServers: specs,
      localTools: allowed,
      workingDirectory: this.opts.workDir,
    };

    const session = thread.runtimeSessionId
      ? await this.runtime
          .resumeSession(thread.runtimeSessionId, spec)
          .catch(async (err: unknown) => {
            // A session id that no longer resolves should not brick a thread.
            log().warn('orchestrator', 'could not resume session; starting fresh', {
              sessionId: thread.runtimeSessionId,
              err,
            });
            return this.runtime.startSession(spec);
          })
      : await this.runtime.startSession(spec);

    if (session.sessionId !== thread.runtimeSessionId) {
      const updated = this.store.threads.setRuntimeSession(thread.id, session.sessionId);
      this.bus.emit('thread.updated', { thread: updated });
    }

    const live: LiveSession = {
      session,
      botId: bot.id,
      unsubscribe: () => undefined,
      sessionRules: new Set(),
      currentRunId: active.runId,
      lastActiveAt: Date.now(),
    };
    this.liveSessions.set(thread.id, live);
    live.unsubscribe = session.on((event) => {
      // The handler is sync from the runtime's point of view; anything async
      // inside is fire-and-forget with its own error handling.
      try {
        this.onRuntimeEvent(thread.id, event);
      } catch (err) {
        log().error('orchestrator', 'event handler threw', { err });
      }
    });

    return live;
  }

  /* ================================================================ */
  /* Runtime event mapping                                             */
  /* ================================================================ */

  private onRuntimeEvent(threadId: Id, event: RuntimeEvent): void {
    const active = this.currentRunFor(threadId);

    if (!active) {
      // The run ended -- cancelled, failed, or already finished -- while a tool
      // call was still in flight. Dropping the ask would leave the engine
      // holding a promise that never settles, and the session wedged forever.
      // Invariant 2: somebody always answers.
      if (event.type === 'permission') {
        this.liveSessions.get(threadId)?.session.decide(event.ask.requestId, {
          decision: 'deny',
          feedback: 'The run had already ended.',
        });
      }
      return;
    }

    switch (event.type) {
      case 'text_delta': {
        const text = redact(event.text);
        this.store.messages.appendBody(active.messageId, text);
        this.bus.emit('message.delta', {
          messageId: active.messageId,
          threadId,
          text,
        });
        return;
      }

      case 'message': {
        // The runtime sends the completed text after the deltas. Setting it
        // rather than appending guards against a dropped delta.
        const body = redact(event.text);
        const message = this.store.messages.setBody(active.messageId, body);
        this.bus.emit('message.updated', { message });

        // The step trace sits directly under the reply, so putting the reply
        // text in the step summary printed the same sentence twice -- once in
        // full and once truncated. The trace should say what happened, not
        // repeat what was said.
        const words = body.trim().split(/\s+/).filter(Boolean).length;
        const step = this.store.steps.create({
          runId: active.runId,
          kind: 'message',
          summary: words > 0 ? `Replied · ${words} word${words === 1 ? '' : 's'}` : 'Replied',
        });
        this.bus.emit('step.created', { step, toolCall: null });
        this.maybeTitle(threadId, body);
        return;
      }

      case 'thinking': {
        const step = this.store.steps.create({
          runId: active.runId,
          kind: 'think',
          summary: firstLine(redact(event.text)) || 'Thinking',
        });
        this.bus.emit('step.created', { step, toolCall: null });
        return;
      }

      case 'tool_start': {
        const step = this.store.steps.create({
          runId: active.runId,
          kind: 'tool',
          summary: `${event.server}/${event.tool}`,
        });
        const toolCall = this.store.toolCalls.create({
          stepId: step.id,
          runId: active.runId,
          server: event.server,
          tool: event.tool,
          args: redactValue(event.args),
          // Provisional: the runtime's own read-only flag arrives with the
          // permission ask. Defaulting to false is the safe direction.
          isReadOnly: false,
        });
        active.openToolSteps.set(event.toolCallId, {
          stepId: step.id,
          toolCallId: toolCall.id,
          startedAt: Date.now(),
        });
        this.bus.emit('step.created', { step, toolCall });
        return;
      }

      case 'tool_end': {
        const open = active.openToolSteps.get(event.toolCallId);
        if (!open) return;
        active.openToolSteps.delete(event.toolCallId);

        const toolCall = this.store.toolCalls.complete(open.toolCallId, {
          ok: event.ok,
          result: redactValue(event.result ?? event.error ?? null),
        });
        const step = this.store.steps.complete(open.stepId, {
          latencyMs: Date.now() - open.startedAt,
          summary: event.ok
            ? `${toolCall.server}/${toolCall.tool}`
            : `${toolCall.server}/${toolCall.tool} — failed`,
        });
        this.bus.emit('step.updated', { step, toolCall });
        return;
      }

      case 'usage': {
        const u = event.usage;
        // The adapter has already decided what this cost and how it knows.
        // Re-deriving it here from the bundled rate card is what produced two
        // different numbers for one request; the local estimate is now only a
        // fallback for an adapter old enough not to say.
        const cost =
          u.costBasis === undefined
            ? u.costUsd || estimateCostUsd(u.model, u.tokensIn, u.tokensOut, u.tokensCached)
            : u.costUsd;
        const step = this.store.steps.create({
          runId: active.runId,
          kind: 'think',
          // Named in the trace so a zero that means "we could not price this"
          // is not read as a turn that was free.
          summary: u.costBasis === 'unpriced' ? 'Model call (cost unknown)' : 'Model call',
          model: u.model,
        });
        const completed = this.store.steps.complete(step.id, {
          tokensIn: u.tokensIn,
          tokensOut: u.tokensOut,
          tokensCached: u.tokensCached,
          costUsd: cost,
          // Recorded exactly as the engine reported it, reason included. An
          // adapter that says nothing leaves these null, and null reads as an
          // unnamed baseline everywhere downstream -- never as a saving.
          savingsUsd: u.savingsUsd ?? null,
          baselineModel: u.baselineModel ?? null,
          baselineReason: u.baselineReason ?? null,
          baselineCostUsd: u.baselineCostUsd ?? null,
          latencyMs: u.latencyMs,
        });
        const run = this.store.runs.addUsage(active.runId, {
          tokensIn: u.tokensIn,
          tokensOut: u.tokensOut,
          tokensCached: u.tokensCached,
          costUsd: cost,
        });
        this.bus.emit('step.updated', { step: completed, toolCall: null });
        this.bus.emit('run.updated', { run });
        return;
      }

      case 'permission': {
        this.handlePermission(threadId, active, event.ask);
        return;
      }

      case 'idle': {
        // `send()` resolving is the authoritative end of the turn; idle can
        // also fire mid-conversation. Nothing to do here but note it.
        return;
      }

      case 'error': {
        // Engine and transport errors routinely echo the failing request,
        // headers included. Redaction happens on write, so this path needs it
        // exactly as much as the happy one does.
        const message = redact(event.message);
        const step = this.store.steps.create({
          runId: active.runId,
          kind: 'error',
          summary: firstLine(message),
        });
        this.bus.emit('step.created', { step, toolCall: null });
        this.finishRun(active, 'failed', message);
        return;
      }
    }
  }

  /* ================================================================ */
  /* Approvals                                                         */
  /* ================================================================ */

  private handlePermission(threadId: Id, active: ActiveRun, ask: PermissionAsk): void {
    const bot = this.store.bots.require(active.botId);
    const live = this.liveSessions.get(threadId);
    if (!live) return;

    // Session rules only. The persisted `rememberRule` on an approval row is
    // an audit record of what was granted and when -- it is deliberately not
    // read back as standing authority, because the button says "for this
    // session" and that has to be true.
    const remembered = live.sessionRules;

    const outcome = applyApprovalPolicy(bot.approvalPolicy, ask, remembered, {
      unattended: active.unattended,
    });

    if (outcome.action === 'auto_approve') {
      live.session.decide(ask.requestId, { decision: 'approve_once' });
      return;
    }

    if (outcome.action === 'auto_deny') {
      live.session.decide(ask.requestId, { decision: 'deny', feedback: outcome.reason });
      const step = this.store.steps.create({
        runId: active.runId,
        kind: 'error',
        summary: `Blocked: ${ask.intention}`,
      });
      this.bus.emit('step.created', { step, toolCall: null });
      this.bus.emit('notice', {
        level: 'warn',
        message: `${bot.name} was blocked from "${ask.intention}" — ${outcome.reason}`,
      });
      return;
    }

    // Ask a human.
    //
    // The arguments matter more than anything else on the card: "send a message
    // on your behalf" is not reviewable without seeing the recipient.
    //
    // They come from the ask itself. They used to be read back from
    // `openToolSteps` -- the most recently opened tool call -- which is correct
    // only while exactly one call is in flight. With two running in parallel it
    // would show one call's arguments above the other call's Approve button:
    // the person is then told they are approving something other than what they
    // are approving, which is worse than showing nothing at all.
    //
    // The engine's own permission request carries no tool-call id, so there was
    // never a correlation to recover -- which is why the fix is for the runtime
    // adapter to put the arguments on the ask rather than for the daemon to
    // guess better.
    const args = ask.args ?? null;

    const approval = this.store.approvals.create({
      runId: active.runId,
      threadId,
      botId: bot.id,
      requestId: ask.requestId,
      kind: ask.kind,
      // A url-kind ask carries the full URL, query string included, as its
      // target; an intention is model text. Both are persisted, so both are
      // redacted.
      intention: redact(ask.intention),
      target: redact(ask.target),
      detail: redact(ask.detail),
      detailJson: JSON.stringify({
        kind: ask.kind,
        server: ask.server,
        target: ask.target,
        readOnly: ask.readOnly,
        canRememberForSession: ask.canRememberForSession,
        args,
      }),
    });

    this.pendingAsks.set(ask.requestId, {
      approvalId: approval.id,
      runId: active.runId,
      threadId,
    });

    const run = this.store.runs.setStatus(active.runId, 'awaiting_approval');
    this.bus.emit('approval.requested', { approval });
    this.bus.emit('run.updated', { run });
    this.emitPresence();
  }

  /* ================================================================ */
  /* Handoff                                                           */
  /* ================================================================ */

  private async handoff(input: {
    toBotId: Id;
    fromBotId: Id;
    task: string;
    context: string;
    unattended: boolean;
    depth: number;
  }): Promise<{ threadId: Id; runId: Id }> {
    const target = this.store.bots.require(input.toBotId);
    const from = this.store.bots.require(input.fromBotId);

    /*
     * Somebody has to say when to stop.
     *
     * A -> B -> A is a loop the model has no reason to notice it is in, and
     * nothing else here breaks it: each hop is a legitimate handoff, each run
     * is a fresh run, and the only thing that eventually intervenes is a budget
     * cap -- after the money is gone. Four hops is more than any real task
     * needs and small enough that a loop costs pennies.
     *
     * The refusal goes back to the caller as a tool result rather than throwing,
     * because a bot that is told "no, finish this yourself" does something
     * useful with that, and a bot whose tool call exploded does not.
     */
    if (input.depth >= MAX_HANDOFF_DEPTH) {
      log().warn('orchestrator', 'refused a handoff: too many hops', {
        from: from.name,
        to: target.name,
        depth: input.depth,
      });
      throw new ProtocolError(
        ErrorCodes.CONFLICT,
        `This task has already been handed between bots ${input.depth} times. ` +
          `Finish it yourself, or tell the person what is blocking you.`,
      );
    }
    const channel = this.store.channels.dmFor(target.id, target.name);

    const thread = this.store.threads.create({
      channelId: channel.id,
      botId: target.id,
      title: truncate(input.task, 60),
    });
    this.bus.emit('thread.updated', { thread });

    const body =
      `**${from.name} handed this over**\n\n${input.task}` +
      (input.context ? `\n\n**Context**\n${input.context}` : '');

    const message = this.store.messages.create({
      threadId: thread.id,
      authorKind: 'bot',
      authorId: from.id,
      bodyMd: body,
      handoffFromBotId: from.id,
    });
    this.bus.emit('message.created', { message });

    const { runId } = await this.startRun({
      threadId: thread.id,
      botId: target.id,
      prompt: input.task,
      promptForModel: body,
      // The parent's state, not a guess. A handoff from a 3am routine is
      // still 3am: treating it as attended would let one `handoff_to_bot` hop
      // around the safeguard scheduled runs exist to provide. The same is true
      // of the depth: it is a property of the task, not of the run.
      unattended: input.unattended,
      handoffDepth: input.depth,
    });

    return { threadId: thread.id, runId };
  }

  /* ================================================================ */
  /* Helpers                                                           */
  /* ================================================================ */

  /**
   * The run a session's events belong to.
   *
   * Resolved through the session's own `currentRunId`. Scanning `this.runs` for
   * the first run on the thread returns the *oldest* live run, which is how an
   * approval ends up filed against a run that has already moved on.
   */
  private currentRunFor(threadId: Id): ActiveRun | undefined {
    const live = this.liveSessions.get(threadId);
    if (!live?.currentRunId) return undefined;
    return this.runs.get(live.currentRunId);
  }

  private finishRun(
    active: ActiveRun,
    status: 'done' | 'failed' | 'cancelled',
    error: string | null,
  ): void {
    if (!this.runs.has(active.runId)) return; // already settled
    this.runs.delete(active.runId);

    // Release anything the run is still holding. Without this, a run that
    // fails while an approval is pending leaves the bot showing "needs you"
    // forever, and the card the user then clicks reports success while
    // changing nothing -- invariant 2, and the most confusing possible state.
    const live = this.liveSessions.get(active.threadId);
    for (const [requestId, ask] of this.pendingAsks) {
      if (ask.runId !== active.runId) continue;
      const approval = this.store.approvals.get(ask.approvalId);
      if (approval && approval.state === 'pending') {
        const expired = this.store.approvals.decide(ask.approvalId, 'expired');
        this.bus.emit('approval.resolved', { approval: expired });
      }
      live?.session.decide(requestId, {
        decision: 'deny',
        feedback: 'The run ended before this was approved.',
      });
      this.pendingAsks.delete(requestId);
    }
    if (live?.currentRunId === active.runId) live.currentRunId = null;

    // Close any tool step still open, so the trace does not show a call that
    // never returned.
    for (const [, open] of active.openToolSteps) {
      this.store.steps.complete(open.stepId, {
        latencyMs: Date.now() - open.startedAt,
        summary: 'Interrupted',
      });
    }
    active.openToolSteps.clear();

    const run = this.store.runs.finish(active.runId, status, error);
    this.bus.emit('run.updated', { run });

    const message = this.store.messages.get(active.messageId);
    if (message && !message.bodyMd.trim()) {
      const body =
        status === 'cancelled'
          ? '_Stopped._'
          : status === 'failed'
            ? `_Could not finish: ${error ?? 'unknown error'}_`
            : '_No reply._';
      const updated = this.store.messages.setBody(active.messageId, body);
      this.bus.emit('message.updated', { message: updated });
    }

    if (status === 'failed' && error && !this.stopping) {
      this.bus.emit('notice', { level: 'error', message: truncate(error, 200) });
    }

    this.store.threads.touch(active.threadId);
    this.emitPresence();
    active.settle();
  }

  /**
   * Give an untitled thread a title from the first exchange.
   * Cheap, local, and deterministic -- spending a model call on a title is not
   * worth the credit.
   */
  private maybeTitle(threadId: Id, body: string): void {
    const thread = this.store.threads.get(threadId);
    if (!thread || thread.title.trim()) return;
    const first = this.store.messages
      .listByThread(threadId)
      .find((m) => m.authorKind === 'human');
    const source = first?.bodyMd.trim() || body.trim();
    if (!source) return;
    const updated = this.store.threads.setTitle(threadId, truncate(firstLine(source), 60));
    this.bus.emit('thread.updated', { thread: updated });
  }

  private emitPresence(): void {
    this.bus.emit('presence.updated', { presence: this.store.presence() });
  }
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function firstLine(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  return truncate(line.replace(/^[#*>\s-]+/, ''), 120);
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

function errorMessage(err: unknown): string {
  const raw =
    err instanceof Error ? err.message : typeof err === 'string' ? err : 'Unknown error';
  return redact(raw);
}

/**
 * The stored form of "always allow this", derived from the approval row rather
 * than the live ask (which is gone by the time a human answers).
 */
function rememberRuleFor(kind: ApprovalKind, target: string, detailJson: string | null): string {
  let server: string | null = null;
  if (detailJson) {
    try {
      const parsed = JSON.parse(detailJson) as { server?: unknown };
      if (typeof parsed.server === 'string') server = parsed.server;
    } catch {
      // fall through to builtin
    }
  }
  return ruleFor({
    requestId: '',
    kind,
    intention: '',
    target,
    detail: '',
    readOnly: false,
    canRememberForSession: true,
    server,
    args: null,
  });
}
