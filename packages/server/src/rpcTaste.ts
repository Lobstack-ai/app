/**
 * Taste's protocol (E7): thumbs, the Taste panel's list, keep and dismiss,
 * and "Why this style?". Thin: see taste.ts and core/src/taste.ts.
 */

import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { RpcDeps } from './rpc.js';
import { TasteError, type TasteService } from './taste.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'feedback.thumb' | 'taste.list' | 'taste.keep' | 'taste.dismiss' | 'taste.learn' | 'artifact.taste';

function service(deps: RpcDeps): TasteService {
  if (!deps.taste) throw new ProtocolError(ErrorCodes.CONFLICT, 'Taste is not available in this workspace.');
  return deps.taste;
}

function plain<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof TasteError) throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
    throw err;
  }
}

export const tasteHandlers: { [M in Methods]: Handler<M> } = {
  'feedback.thumb': (p, deps) => {
    const note = typeof p.note === 'string' ? p.note.trim().slice(0, 1000) : '';
    if (p.artifactId) {
      const a = deps.store.artifacts.get(p.artifactId);
      if (!a) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That file no longer exists.');
      const run = deps.store.runs.get(a.runId);
      return service(deps).record({ kind: p.up ? 'thumb_up' : 'thumb_down', botId: run?.botId ?? null, artifactId: a.id, text: note });
    }
    const m = p.messageId ? deps.store.messages.get(p.messageId) : undefined;
    if (!m || m.authorKind !== 'bot') throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That reply is not there.');
    return service(deps).record({ kind: p.up ? 'thumb_up' : 'thumb_down', botId: m.authorId, messageId: m.id, text: note });
  },

  'taste.list': (p, deps) => {
    const botId = p.botId ?? null;
    const proposals = deps.store.feedback
      .proposals(botId ? { botId } : { scope: 'user' })
      .filter((x) => x.status !== 'dismissed');
    const evidence = [...new Set(proposals.flatMap((x) => x.evidence))];
    return {
      proposals,
      kept: service(deps).kept(botId),
      events: deps.store.feedback.list({ ids: evidence, limit: evidence.length || 1 }),
    };
  },

  'taste.keep': (p, deps) => plain(() => service(deps).keep(p.proposalId, p.text)),
  'taste.dismiss': (p, deps) => plain(() => service(deps).dismiss(p.proposalId)),
  'taste.learn': (p, deps) => service(deps).learn(p.botId ?? null),

  'artifact.taste': (p, deps) => {
    const a = deps.store.artifacts.get(p.artifactId);
    if (!a) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That file no longer exists.');
    const run = deps.store.runs.get(a.runId);
    if (!run) return [];
    return service(deps).inForceAt(run.botId, a.createdAt);
  },
};
