/**
 * Earned autonomy (bots that learn, step 4; docs/specs/earned-autonomy.md).
 *
 * - Keeps each call shape's track record current (`store.trust`), at the
 *   same moments the scorecard is: an approval decided, feedback recorded, a
 *   run ended.
 * - Offers to stop asking when a shape has earned it (core `proposeAutonomy`):
 *   an `autonomy_grant` improvement, kept or rejected by a person. No model
 *   call; it costs nothing.
 * - Takes a permission back the moment it is wrong: a deny or a correction
 *   on the shape, a granted call that fails, the trial running out. This is
 *   the only change a bot ever gets without a person pressing a button, and
 *   it always makes the bot ask more, never less.
 *
 * The gate itself is `applyApprovalPolicy`'s `earned` option, filled in by the
 * orchestrator from `store.grants.live`.
 */

import {
  AUTONOMY,
  actionClass,
  cleanYesWords,
  earnable,
  policyMatch,
  proposeAutonomy,
  revokeLine,
  shapeOf,
  type Approval,
  type AutonomyGrant,
  type Bot,
  type CallShape,
  type EventName,
  type EventPayloads,
  type FeedbackEvent,
  type Id,
  type Improvement,
  type RevokeReason,
  type Run,
} from '@harness/core';
import { publishesPublicly } from './connectors/catalog.js';
import type { StoredTrustRecord, Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { isFromSync } from './bus.js';
import { log } from './logger.js';

const SWEEP_MS = 15 * 60_000;
const DAY_MS = 86_400_000;
const CORRECTING = new Set(['correction', 'edit', 'reject']);
/** Classes `NEVER_EARNABLE` refuses outright, whatever else the shape says. */
const NEVER_CLASSES: ReadonlySet<string> = new Set(['payment', 'delete', 'settings', 'desktop']);

export interface AutonomyDeps {
  store: Store;
  bus: Pick<EventBus, 'emit'>;
}

/**
 * Take a permission back: the bot asks again from its next call. Posts one
 * plain line in the thread it happened in, when there is one. A no-op for a
 * grant already revoked, so two reasons arriving together say one thing.
 */
export function revokeGrant(
  deps: AutonomyDeps,
  grantId: Id,
  reason: RevokeReason,
  threadId: Id | null,
): AutonomyGrant | undefined {
  const grant = deps.store.grants.revoke(grantId, reason);
  if (!grant) return undefined;
  const bot = deps.store.bots.get(grant.botId);
  if (threadId && deps.store.threads.get(threadId)) {
    const message = deps.store.messages.create({
      threadId,
      authorKind: 'system',
      authorId: 'system',
      bodyMd: revokeLine(bot?.name ?? 'This agent', grant.label, reason),
    });
    deps.bus.emit('message.created', { message });
  }
  deps.bus.emit('autonomy.updated', { botId: grant.botId });
  log().info('autonomy', 'a permission was taken back', { grantId, botId: grant.botId, reason });
  return grant;
}

/** The shape of a call about to be gated, as `shapeOf` reads an approval row. */
export function shapeOfAsk(
  ask: { kind: Approval['kind']; target: string; server: string | null; fingerprint?: string | null; args: unknown },
  money: boolean,
  publishes = false,
): CallShape {
  const s = shapeOf({
    kind: ask.kind,
    target: ask.target,
    detailJson: JSON.stringify({ server: ask.server, fingerprint: ask.fingerprint ?? null, args: ask.args, movesMoney: money, publishes }),
  });
  return s;
}

export class AutonomyService {
  #timer: ReturnType<typeof setInterval> | null = null;
  #unsubscribe: (() => void) | null = null;

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    private readonly opts: { now?: () => number } = {},
  ) {}

  start(): void {
    if (this.#unsubscribe) return;
    this.#unsubscribe = this.bus.onAny((event, data) => this.on(event, data));
    this.expire();
    this.#timer = setInterval(() => this.expire(), SWEEP_MS);
    this.#timer.unref?.();
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  private get deps(): AutonomyDeps {
    return { store: this.store, bus: this.bus };
  }

  private on(event: EventName, data: unknown): void {
    if (isFromSync(data)) return; // Work done on another computer (account sync): not this one's to act on.
    try {
      switch (event) {
        case 'approval.resolved':
          return this.onApproval((data as EventPayloads['approval.resolved']).approval);
        case 'feedback.recorded':
          return this.onFeedback((data as EventPayloads['feedback.recorded']).event);
        case 'run.updated': {
          const { run } = data as EventPayloads['run.updated'];
          if (run.endedAt) this.onRunEnded(run);
          return;
        }
        default:
          return;
      }
    } catch (err) {
      log().warn('autonomy', 'could not update a track record', { event, err });
    }
  }

  /* ---------------- records ---------------- */

  private onApproval(a: Approval): void {
    const byPerson = a.decidedBy === 'person';
    const byGrant = a.decidedBy === 'policy' && (a.decidedByName ?? '').startsWith('grant:');
    if (!byPerson && !byGrant) return;
    const read = shapeOf(a);
    // An approval asked before 0.11.18 carries no `publishes`; the catalogue is the authority either way.
    const shape = read.publishes ? read : { ...read, publishes: publishesPublicly(read.server) };
    const record = this.store.trust.rebuild(a.botId, shape);
    if (!byPerson) return;
    if (a.state === 'denied') {
      // A person said no to this exact thing: whatever was earned for it is gone.
      const live = this.store.grants.live(a.botId, shape.key, this.now());
      if (live) revokeGrant(this.deps, live.id, 'denied', a.threadId);
      return;
    }
    if (a.state === 'granted') this.maybeOffer(a.botId, shape, record);
  }

  private onFeedback(e: FeedbackEvent): void {
    if (!e.runId || !CORRECTING.has(e.kind)) return;
    const run = this.store.runs.get(e.runId);
    for (const s of this.store.trust.shapesInRun(e.runId)) {
      this.store.trust.rebuild(s.botId, s.shape);
      // A correction on a run an earned permission acted in takes it back.
      for (const id of new Set(s.grantIds)) revokeGrant(this.deps, id, 'corrected', run?.threadId ?? null);
    }
  }

  private onRunEnded(run: Run): void {
    if (run.dryRun) return;
    for (const s of this.store.trust.shapesInRun(run.id)) {
      this.store.trust.rebuild(s.botId, s.shape);
      if (run.status === 'failed') {
        for (const id of new Set(s.grantIds)) revokeGrant(this.deps, id, 'failed', run.threadId);
      }
    }
  }

  /* ---------------- the offer ---------------- */

  /** Offer to stop asking, when every condition holds. Never throws; returns the offer it made. */
  maybeOffer(botId: Id, shape: CallShape, record: StoredTrustRecord): Improvement | null {
    const bot = this.store.bots.get(botId);
    if (!bot || !this.offersAllowed(bot)) return null;
    const pending = this.store.improvements
      .list({ botId, statuses: ['proposed'], kinds: ['autonomy_grant'] })
      .some((i) => i.targetId === shape.key);
    const lastRejected = this.store.improvements
      .list({ botId, statuses: ['rejected'], kinds: ['autonomy_grant'] })
      .filter((i) => i.targetId === shape.key)
      .reduce<number | null>((max, i) => Math.max(max ?? 0, i.decidedAt ?? 0), null);
    const verdict = proposeAutonomy({
      shape,
      record,
      hasLiveGrant: Boolean(this.store.grants.live(botId, shape.key, this.now())),
      hasPending: pending,
      lastRejectedAt: lastRejected,
      now: this.now(),
    });
    if (!verdict.propose) return null;
    // The step 2 rules too: no address, credential or approval wording.
    if (policyMatch(record.label)) return null;
    const offer = this.store.improvements.propose({
      botId,
      scope: 'bot',
      scopeId: botId,
      kind: 'autonomy_grant',
      targetId: shape.key,
      beforeText: null,
      afterText: record.label,
      rationale: cleanYesWords(record.streak, record.streakDays),
      evidence: record.streakIds.map((id) => ({ type: 'approval' as const, id })),
      confidence: 1,
      source: 'detector',
    });
    this.bus.emit('improvements.updated', { botId });
    log().info('autonomy', 'offered to stop asking', { botId, shape: shape.key, streak: record.streak, days: record.streakDays });
    return offer;
  }

  private offersAllowed(bot: Bot): boolean {
    const ws = this.store.workspace.get();
    return (
      !bot.archived &&
      ws.labsLearning !== false &&
      ws.labsLearningAutonomy !== false &&
      bot.learningEnabled !== false &&
      bot.autonomyEnabled !== false &&
      bot.approvalPolicy !== 'auto'
    );
  }

  /* ---------------- keep, undo, expire ---------------- */

  /**
   * A person kept an offer: the permission, for exactly that shape. `trial`
   * is "Keep for 7 days". Checked against `NEVER_EARNABLE` once more here,
   * so an offer made before a rule existed cannot be kept after it does.
   */
  grantFor(i: Improvement, opts: { trial: boolean; grantedBy: string | null }): AutonomyGrant {
    if (!i.targetId) throw new Error('That offer names nothing to allow.');
    const record = this.store.trust.get(i.botId, i.targetId);
    if (!record) throw new Error('The record this offer came from is gone.');
    const shape: CallShape = {
      key: record.fingerprint,
      kind: record.kind,
      server: record.server,
      target: record.target,
      fingerprint: record.fingerprint.includes('#') ? record.fingerprint.slice(record.fingerprint.indexOf('#') + 1) : null,
      args: null,
      money: record.actionClass === 'payment',
      // From the catalogue, not the record: a record kept before 0.11.18 never said.
      publishes: publishesPublicly(record.server),
    };
    // The stored class was read with the call's arguments (a write that deletes
    // reads as a delete); the shape here has none, so both must say yes.
    const ok = earnable(shape, record.approved);
    if (!ok.ok || NEVER_CLASSES.has(record.actionClass) || NEVER_CLASSES.has(actionClass(shape))) {
      throw new Error(`This cannot be done without asking: ${ok.why ?? 'it is never earnable'}.`);
    }
    const existing = this.store.grants.live(i.botId, record.fingerprint, this.now());
    if (existing) return existing;
    const grant = this.store.grants.create({
      botId: i.botId,
      fingerprint: record.fingerprint,
      actionClass: record.actionClass,
      label: record.label,
      attendedOnly: record.actionClass === 'shell',
      grantedBy: opts.grantedBy,
      expiresAt: opts.trial ? new Date(this.now() + AUTONOMY.trialDays * DAY_MS).toISOString() : null,
      improvementId: i.id,
    });
    this.bus.emit('autonomy.updated', { botId: i.botId });
    return grant;
  }

  /** Grants whose trial ran out. Hourly-ish; the gate also checks the time on every call. */
  expire(): AutonomyGrant[] {
    try {
      const out: AutonomyGrant[] = [];
      for (const g of this.store.grants.due(new Date(this.now()).toISOString())) {
        const r = revokeGrant(this.deps, g.id, 'expired', null);
        if (r) out.push(r);
      }
      return out;
    } catch (err) {
      log().warn('autonomy', 'could not expire permissions', { err });
      return [];
    }
  }
}
