/**
 * Bots that learn, step 2: the Improvements list's protocol. Thin: what a
 * Keep, an Undo or an expiry does is in improvements.ts, when a bot looks back
 * is in review.ts, and the rules are in core/src/review.ts.
 */

import {
  applySkillEdit,
  ErrorCodes,
  ProtocolError,
  type ReplayChange,
  type EvidenceLink,
  type EvidenceRef,
  type FeedbackKind,
  type Improvement,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import type { Store } from '@harness/store';
import { ImprovementError, type ImprovementService } from './improvements.js';
import { replayServiceFor } from './replay.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

type Methods =
  | 'improvements.list'
  | 'improvements.counts'
  | 'improvements.keep'
  | 'improvements.reject'
  | 'improvements.keepAll'
  | 'improvements.undo'
  | 'improvements.review'
  | 'improvements.test';

/** How many decided improvements History lists. */
const HISTORY = 50;

function service(deps: RpcDeps): ImprovementService {
  if (!deps.improvements) throw new ProtocolError(ErrorCodes.CONFLICT, 'Improvements are not available in this workspace.');
  return deps.improvements;
}

function plain<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof ImprovementError) throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
    throw err;
  }
}

function requireBot(deps: RpcDeps, botId: string): void {
  if (!deps.store.bots.get(botId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent is not here.');
}

const FEEDBACK_LABEL: Record<FeedbackKind, string> = {
  correction: 'Your correction',
  edit: 'Your edit',
  deny_reason: 'Your reason for saying no',
  deny: 'You said no',
  thumb_down: 'Your thumbs down',
  thumb_up: 'Your thumbs up',
  reject: 'Job sent back',
  accept: 'Job accepted',
  reroute: 'Message rerouted',
  sent_unedited: 'Sent as drafted',
};

const shortDate = (iso: string): string => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** Where one cited id leads: the exact message, run or approval. Null when it no longer exists. */
export function evidenceLink(store: Store, ref: EvidenceRef): EvidenceLink | null {
  const base = { type: ref.type, id: ref.id };
  switch (ref.type) {
    case 'run': {
      const run = store.runs.get(ref.id);
      if (!run) return null;
      return { ...base, label: `Run on ${shortDate(run.startedAt)}`, runId: run.id, threadId: run.threadId, messageId: run.messageId };
    }
    case 'message': {
      const m = store.messages.get(ref.id);
      if (!m) return null;
      return { ...base, label: m.authorKind === 'human' ? 'Your message' : 'The reply', runId: null, threadId: m.threadId, messageId: m.id };
    }
    case 'approval': {
      const a = store.approvals.get(ref.id);
      if (!a) return null;
      return { ...base, label: a.state === 'denied' ? 'An approval you denied' : 'An approval', runId: a.runId, threadId: a.threadId, messageId: null };
    }
    case 'feedback': {
      const f = store.feedback.get(ref.id);
      if (!f) return null;
      const message = f.messageId ? store.messages.get(f.messageId) : undefined;
      const run = f.runId ? store.runs.get(f.runId) : undefined;
      return {
        ...base,
        label: FEEDBACK_LABEL[f.kind] ?? 'Your feedback',
        runId: f.runId ?? null,
        threadId: message?.threadId ?? run?.threadId ?? null,
        messageId: message?.id ?? null,
      };
    }
    default:
      return null;
  }
}

function linksFor(store: Store, items: readonly Improvement[]): Record<string, EvidenceLink> {
  const out: Record<string, EvidenceLink> = {};
  for (const i of items) {
    for (const e of i.evidence) {
      if (out[e.id]) continue;
      const link = evidenceLink(store, e);
      if (link) out[e.id] = link;
    }
  }
  return out;
}

export const improvementHandlers: { [M in Methods]: Handler<M> } = {
  'improvements.list': (p, deps) => {
    requireBot(deps, p.botId);
    const proposed = deps.store.improvements.list({ botId: p.botId, statuses: ['proposed'] });
    const history = deps.store.improvements.list({ botId: p.botId, statuses: ['kept', 'edited', 'rejected', 'expired', 'undone'], limit: HISTORY });
    return {
      proposed,
      history,
      links: linksFor(deps.store, [...proposed, ...history]),
      spentTodayUsd: deps.review?.spentToday(p.botId) ?? 0,
    };
  },

  'improvements.counts': (_p, deps) => {
    const live = new Set(deps.store.bots.list().map((b) => b.id));
    const byBot = Object.fromEntries(Object.entries(deps.store.improvements.countProposed()).filter(([id]) => live.has(id)));
    return { byBot, total: Object.values(byBot).reduce((a, n) => a + n, 0) };
  },

  'improvements.keep': (p, deps) =>
    plain(() => service(deps).keep(p.id, typeof p.text === 'string' ? p.text : undefined, 'owner', { trial: p.trial === true })),
  'improvements.reject': (p, deps) => plain(() => service(deps).reject(p.id)),
  'improvements.keepAll': (p, deps) => {
    requireBot(deps, p.botId);
    return { kept: plain(() => service(deps).keepAll(p.botId)) };
  },
  'improvements.undo': (p, deps) => plain(() => service(deps).undo(p.id)),

  /*
   * The join with step 3: test a suggestion by replaying past jobs with it.
   * A skill edit is tested on the skill as it would read; anything else as a
   * line of memory. Inside the bot's daily learning budget, like the review.
   */
  'improvements.test': async (p, deps) => {
    const i = deps.store.improvements.get(p.id);
    if (!i || !i.botId) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That suggestion is not here.');
    let change: ReplayChange;
    if (i.kind === 'skill_edit') {
      const skill = i.targetId ? deps.store.skills.get(i.targetId) : undefined;
      const body = skill ? applySkillEdit(skill.body, i.beforeText, i.afterText) : null;
      if (!skill || body === null) {
        throw new ProtocolError(ErrorCodes.CONFLICT, 'The skill changed since this was suggested, so there is nothing to test.');
      }
      change = { kind: 'skill', skillId: skill.id, body };
    } else if (i.kind === 'memory_forget') {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Forgetting a note cannot be tested this way.');
    } else {
      change = { kind: 'memory', scope: i.scope, scopeId: i.scopeId, text: i.afterText };
    }
    const r = await replayServiceFor({ store: deps.store, orchestrator: deps.orchestrator, runtime: deps.runtime }).run({ botId: i.botId, change });
    const updated = deps.store.improvements.setReplay(i.id, { better: r.better, of: r.cases.length, costUsd: r.costUsd, reportId: r.id });
    deps.bus.emit('improvements.updated', { botId: i.botId });
    return updated ?? i;
  },

  'improvements.review': async (p, deps) => {
    requireBot(deps, p.botId);
    if (!deps.review) throw new ProtocolError(ErrorCodes.CONFLICT, 'Reviews are not available in this workspace.');
    return deps.review.review(p.botId, { byPerson: true });
  },
};
