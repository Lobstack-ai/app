/**
 * The protocol for shared receipts: "Copy link" on a receipt (approved
 * design, 2026-12-15). Kept out of rpc.ts so it merges on its own; rpc.ts
 * spreads these into its handler map with one line. The work is in
 * sync/receipts.ts and the cryptography in core sync/receipt.ts.
 */

import {
  ErrorCodes,
  ProtocolError,
  ReceiptError,
  checkReceiptSnapshot,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import type { RpcDeps } from './rpc.js';
import { SharedHttpError, SharedOffline } from './sync/client.js';
import { ReceiptSharingError, type ReceiptTarget } from './sync/receipts.js';
import type { SharedSync } from './sync/engine.js';

type Handler<M extends MethodName> = (
  params: MethodParams[M],
  deps: RpcDeps,
) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'receipt.link' | 'receipt.share' | 'receipt.unshare';

/**
 * A link acts with the Lobstack key of whoever runs this daemon, so on a
 * server several people use, only that person may make or stop one.
 */
function ownerOnly(deps: RpcDeps): void {
  if (deps.caller && deps.caller.kind !== 'owner') {
    throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only the person who runs this server can share its receipts.');
  }
}

function target(deps: RpcDeps): { sync: SharedSync; target: ReceiptTarget } | null {
  if (!deps.sync || !deps.workspaces) return null;
  const t = deps.sync.receiptTarget(deps.workspaces.activeId);
  return t ? { sync: deps.sync, target: t } : null;
}

function needTarget(deps: RpcDeps): { sync: SharedSync; target: ReceiptTarget } {
  const t = target(deps);
  if (!t) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Share this workspace with a team first. A receipt link opens only for people in it.');
  return t;
}

function needRun(deps: RpcDeps, runId: string): void {
  if (!deps.store.runs.get(runId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That run no longer exists.');
}

async function inWords<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ReceiptSharingError || err instanceof ReceiptError) throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
    if (err instanceof SharedOffline) {
      throw new ProtocolError(ErrorCodes.RUNTIME_UNAVAILABLE, 'lobstack.ai could not be reached. Check the connection and try again.');
    }
    if (err instanceof SharedHttpError) {
      throw new ProtocolError(err.status === 403 ? ErrorCodes.FORBIDDEN : ErrorCodes.CONFLICT, err.message);
    }
    throw err;
  }
}

export const receiptHandlers: { [M in Methods]: Handler<M> } = {
  'receipt.link': async (p, deps) => {
    // The link carries the key: on a server several people use, only its owner reads it.
    ownerOnly(deps);
    const t = target(deps);
    if (!t) return { share: null };
    // A vault that cannot be read just now is said in words, never taken as "no link".
    return inWords(async () => ({ share: await t.sync.receipts.get(t.target, p.runId) }));
  },
  'receipt.share': (p, deps) => {
    ownerOnly(deps);
    needRun(deps, p.runId);
    const { sync, target: t } = needTarget(deps);
    let snapshot;
    try {
      snapshot = checkReceiptSnapshot(p.snapshot);
    } catch (err) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, err instanceof Error ? err.message : 'That is not a receipt.');
    }
    return inWords(async () => ({ share: await sync.receipts.share(t, p.runId, snapshot) }));
  },
  'receipt.unshare': async (p, deps) => {
    ownerOnly(deps);
    // Not shared here (any more): nothing could be stopped, and saying "done" would be untrue.
    const { sync, target: t } = needTarget(deps);
    await inWords(() => sync.receipts.stop(t, p.runId));
    return { ok: true };
  },
};
