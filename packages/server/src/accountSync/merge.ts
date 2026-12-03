/**
 * The edit rules of phase 1 spec §5.3, as pure functions.
 *
 *   - append-only kinds (message, artifact, decision, inbox_message) have
 *     unique ids, so two devices never write the same one;
 *   - single-writer kinds (run, approval) are written only by the runner the
 *     body names;
 *   - LWW kinds carry `fv: {field: [ms, deviceId]}` and merge field by field:
 *     the newer stamp wins, the larger device id breaks a tie;
 *   - loosening an agent, routine or trigger that arrives from another device
 *     is held back as a suggestion, through the same comparisons as packs
 *     (`compareApproval` and friends): a computer's safety settings are its own.
 */
import { createHash } from 'node:crypto';
import {
  SYNC_LWW_FIELDS,
  compareAllowlist,
  compareApproval,
  compareBudget,
  compareEnabled,
  compareGrants,
  compareRepoFilter,
  tighterApproval,
  DEFAULT_APPROVAL_POLICY,
  type ApprovalPolicy,
  type Strictness,
  type SyncBodyKind,
  type SyncFieldVersions,
  type SyncLwwKind,
} from '@harness/core';

export type Body = Record<string, unknown>;

export const APPEND_ONLY_KINDS: ReadonlySet<SyncBodyKind> = new Set(['message', 'artifact', 'decision', 'inbox_message']);
export const SINGLE_WRITER_KINDS: ReadonlySet<SyncBodyKind> = new Set(['run', 'approval']);

export function isLwwKind(kind: SyncBodyKind): kind is SyncLwwKind {
  return Object.prototype.hasOwnProperty.call(SYNC_LWW_FIELDS, kind);
}

export function lwwFields(kind: SyncLwwKind): readonly string[] {
  return SYNC_LWW_FIELDS[kind];
}

/**
 * A stable string for comparing values: keys sorted, undefined dropped.
 * Not core's canonicalJson, which refuses non-integers: bodies carry dollars
 * as floats (see wire.ts).
 */
export function stableJson(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(norm);
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      return Object.fromEntries(Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => [k, norm(o[k])]));
    }
    return x;
  };
  return JSON.stringify(norm(v) ?? null);
}

export function sameValue(a: unknown, b: unknown): boolean {
  return stableJson(a ?? null) === stableJson(b ?? null);
}

/** SHA-256 of the body without its field versions: what changed, not when. */
export function contentHash(body: Body): string {
  const { fv: _fv, ...rest } = body;
  return createHash('sha256').update(stableJson(rest)).digest('hex');
}

type Stamp = [number, string];

function isStamp(x: unknown): x is Stamp {
  return Array.isArray(x) && x.length === 2 && Number.isSafeInteger(x[0]) && typeof x[1] === 'string';
}

/** True when stamp `a` beats `b`: later time, or the same time and the larger device id. A missing stamp loses. */
export function stampWins(a: unknown, b: unknown): boolean {
  if (!isStamp(a)) return false;
  if (!isStamp(b)) return true;
  if (a[0] !== b[0]) return a[0] > b[0];
  return a[1] > b[1];
}

/** What this device last synced for an item, kept beside it (account meta), for the next stamp and merge. */
export interface LastSynced {
  body: Body;
  /**
   * Fields held back here (a loosening kept as a suggestion, a routine kept
   * off): the local value at the time. While the local value is still that,
   * the pushed body keeps the synced value, so holding something back here is
   * never pushed to other devices as an edit.
   */
  held?: Record<string, unknown>;
}

/**
 * Field versions for a body encoded from local rows: unchanged fields keep the
 * stamp they last synced with, changed ones are stamped now by this device.
 * Held fields whose local value has not moved are put back to the synced value.
 */
export function stampLocal(kind: SyncLwwKind, current: Body, last: LastSynced | undefined, me: string, now: number): Body {
  const out: Body = { ...current };
  const fv: SyncFieldVersions = {};
  const lastFv = (last?.body.fv ?? {}) as SyncFieldVersions;
  for (const f of lwwFields(kind)) {
    if (last?.held && f in last.held && sameValue(current[f], last.held[f])) {
      out[f] = last.body[f];
      if (isStamp(lastFv[f])) fv[f] = lastFv[f];
      continue;
    }
    if (last && sameValue(current[f], last.body[f]) && isStamp(lastFv[f])) fv[f] = lastFv[f];
    else fv[f] = [now, me];
  }
  out.fv = fv;
  return out;
}

/** Merge two versions of an LWW item field by field (spec §5.3). Everything that is not an LWW field comes from `theirs`. */
export function mergeLww(kind: SyncLwwKind, ours: Body, theirs: Body): Body {
  const out: Body = { ...theirs };
  const fv: SyncFieldVersions = {};
  const of = (ours.fv ?? {}) as SyncFieldVersions;
  const tf = (theirs.fv ?? {}) as SyncFieldVersions;
  for (const f of lwwFields(kind)) {
    if (stampWins(of[f], tf[f])) {
      out[f] = ours[f];
      fv[f] = of[f] as Stamp;
    } else if (isStamp(tf[f])) {
      fv[f] = tf[f];
    }
  }
  out.fv = fv;
  return out;
}

/* ------------------------------------------------------------------ */
/* Stamped fields of append-only kinds                                 */
/* ------------------------------------------------------------------ */

/**
 * Fields of an append-only item that any device may change, merged last
 * writer wins like an LWW field: a message's `decidedAt` (marking a decision
 * on someone else's message, or unmarking it). Their stamps travel in `fv`
 * on the wire only: the A2 message schema has no `fv`, so it is taken off
 * (`withoutWireFv`) before validation and kept in `sync_item.fieldVersions`.
 */
export const EXTRA_STAMPED: Partial<Record<SyncBodyKind, readonly string[]>> = { message: ['decidedAt'] };

export function extraStamped(kind: SyncBodyKind): readonly string[] {
  return EXTRA_STAMPED[kind] ?? [];
}

/** The body without the wire-only `fv` of an append-only kind, ready for its strict schema. */
export function withoutWireFv(kind: SyncBodyKind, body: Body): Body {
  if (extraStamped(kind).length === 0 || !('fv' in body)) return body;
  const { fv: _fv, ...rest } = body;
  return rest;
}

/** Stamps for the extra fields of a body encoded here: unchanged since the last sync keeps its stamp, changed is stamped now. */
export function stampExtra(kind: SyncBodyKind, current: Body, last: LastSynced | undefined, me: string, now: number): Body {
  const fields = extraStamped(kind);
  if (fields.length === 0) return current;
  const lastFv = (last?.body.fv ?? {}) as SyncFieldVersions;
  const fv: SyncFieldVersions = {};
  for (const f of fields) {
    if (last && sameValue(current[f], last.body[f]) && isStamp(lastFv[f])) fv[f] = lastFv[f];
    else fv[f] = [now, me];
  }
  return { ...current, fv };
}

/** `base` with each extra field taken from whichever of `ours` and `theirs` has the newer stamp. */
export function mergeExtra(kind: SyncBodyKind, base: Body, ours: Body, theirs: Body): Body {
  const fields = extraStamped(kind);
  if (fields.length === 0) return base;
  const of = (ours.fv ?? {}) as SyncFieldVersions;
  const tf = (theirs.fv ?? {}) as SyncFieldVersions;
  const bf = (base.fv ?? {}) as SyncFieldVersions;
  const out: Body = { ...base };
  const fv: SyncFieldVersions = {};
  for (const f of fields) {
    if (stampWins(of[f], tf[f])) {
      out[f] = ours[f];
      fv[f] = of[f] as Stamp;
    } else if (isStamp(tf[f])) {
      out[f] = theirs[f];
      fv[f] = tf[f];
    } else if (isStamp(bf[f])) {
      fv[f] = bf[f];
    }
  }
  out.fv = fv;
  return out;
}

/* ------------------------------------------------------------------ */
/* Loosening guard                                                     */
/* ------------------------------------------------------------------ */

/** A deny list (an agent's tools switched off): fewer entries is looser. */
function compareDenyList(local: readonly string[], incoming: readonly string[]): Strictness {
  const l = new Set(local);
  const i = new Set(incoming);
  if (l.size === i.size && [...l].every((x) => i.has(x))) return 'same';
  return [...l].every((x) => i.has(x)) ? 'tighter' : 'looser';
}

type Compare = (local: never, incoming: never) => Strictness;

/** The fields where a change from another computer may only tighten (spec §5.3, as packs' GUARDED). */
const GUARDED: Partial<Record<SyncBodyKind, Record<string, Compare>>> = {
  agent: {
    approvalPolicy: compareApproval as Compare,
    budgetUsd: compareBudget as Compare,
    connectorKinds: compareGrants as Compare,
    toolsOff: compareDenyList as Compare,
  },
  routine: {
    toolAllowlist: ((l: string[], i: string[]) => compareAllowlist(l, i, 'anything')) as Compare,
    enabled: compareEnabled as Compare,
  },
  trigger: {
    toolAllowlist: ((l: string[], i: string[]) => compareAllowlist(l, i, 'nothing')) as Compare,
    enabled: compareEnabled as Compare,
    repoFilter: compareRepoFilter as Compare,
  },
};

export interface Guarded {
  /** The body to apply to the rows here. */
  apply: Body;
  /** Fields kept at the local value, with that value (LastSynced.held). */
  held: Record<string, unknown>;
  /** How many loosenings became suggestions. */
  suggestions: number;
}

/**
 * What of an incoming body applies here. `local` is the item as this device
 * would encode it now, or undefined when it is new here: then an agent is
 * created asking at least before it changes anything, and a routine or
 * trigger arrives switched off (as packs' planCreate). For an item already
 * here, a guarded field that gets looser keeps its local value. Fields held
 * before stay held while the local value has not moved.
 */
export function guardIncoming(kind: SyncBodyKind, local: Body | undefined, incoming: Body, before?: LastSynced): Guarded {
  const apply: Body = { ...incoming };
  const held: Record<string, unknown> = {};
  let suggestions = 0;
  const guarded = GUARDED[kind];
  if (!guarded) return { apply, held, suggestions };
  if (local === undefined) {
    if (kind === 'agent') {
      const wanted = incoming.approvalPolicy as ApprovalPolicy;
      const floor = tighterApproval(wanted, DEFAULT_APPROVAL_POLICY);
      if (floor !== wanted) {
        apply.approvalPolicy = floor;
        held.approvalPolicy = floor;
        suggestions += 1;
      }
    }
    if ((kind === 'routine' || kind === 'trigger') && incoming.enabled === true) {
      apply.enabled = false;
      held.enabled = false;
    }
    return { apply, held, suggestions };
  }
  for (const [field, compare] of Object.entries(guarded)) {
    const prior = before?.held && field in before.held ? before.held[field] : undefined;
    if (prior !== undefined && sameValue(local[field], prior)) {
      // Still held: the local value stays until someone here changes it.
      if (!sameValue(incoming[field], local[field])) {
        apply[field] = local[field];
        held[field] = local[field];
      }
      continue;
    }
    const verdict = (compare as (a: unknown, b: unknown) => Strictness)(local[field], incoming[field]);
    if (verdict === 'looser') {
      apply[field] = local[field];
      held[field] = local[field];
      suggestions += 1;
    }
  }
  return { apply, held, suggestions };
}
