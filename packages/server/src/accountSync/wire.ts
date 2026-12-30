/**
 * Money on the wire. The sealed plaintext is canonical JSON (core
 * relay/protocol.ts `canonicalJson`), which allows only safe integers, while
 * the A2 body schemas (core sync/items.ts) carry dollars as floats
 * (`costUsd`, `budgetUsd`). Until the schemas carry integers themselves,
 * the engine turns dollars into whole micro-dollars under their own names
 * before sealing, and back after opening, before any validation:
 *
 *   agent  budgetUsd           -> budgetMicroUsd
 *   run    costUsd             -> costMicroUsd
 *   run    steps[].costUsd     -> steps[].costMicroUsd
 *
 * Field versions (`fv`) keep the logical names. Anything else that is not
 * an integer is refused here, by name, rather than deep inside the sealer.
 */
import type { SyncBodyKind } from '@harness/core';
import type { Body } from './merge.js';

const MICRO = 1_000_000;

function toMicro(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${what} is not a number`);
  const m = Math.round(v * MICRO);
  if (!Number.isSafeInteger(m)) throw new Error(`${what} is too large to send`);
  return m;
}

function fromMicro(v: unknown): unknown {
  return typeof v === 'number' && Number.isSafeInteger(v) ? v / MICRO : v;
}

function rename(o: Body, from: string, to: string, f: (v: unknown) => unknown): Body {
  if (!(from in o)) return o;
  const { [from]: v, ...rest } = o;
  return { ...rest, [to]: f(v) };
}

/** A logical body to what is sealed. */
export function toWire(kind: SyncBodyKind, body: Body): Body {
  if (kind === 'agent') return rename(body, 'budgetUsd', 'budgetMicroUsd', (v) => toMicro(v, 'budgetUsd'));
  if (kind === 'run') {
    const out = rename(body, 'costUsd', 'costMicroUsd', (v) => toMicro(v, 'costUsd'));
    if (Array.isArray(out.steps)) out.steps = out.steps.map((s) => rename(s as Body, 'costUsd', 'costMicroUsd', (v) => toMicro(v, 'steps[].costUsd')));
    return out;
  }
  return body;
}

/** What was opened back to a logical body (before validation). Leaves anything unexpected for the schema to refuse. */
export function fromWire(kind: SyncBodyKind, body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const b = body as Body;
  if (kind === 'agent') return rename(b, 'budgetMicroUsd', 'budgetUsd', fromMicro);
  if (kind === 'run') {
    const out = rename(b, 'costMicroUsd', 'costUsd', fromMicro);
    if (Array.isArray(out.steps)) {
      out.steps = out.steps.map((s) => (s && typeof s === 'object' ? rename(s as Body, 'costMicroUsd', 'costUsd', fromMicro) : s));
    }
    return out;
  }
  return body;
}
