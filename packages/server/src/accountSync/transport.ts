/**
 * The account sync routes (phase 1 spec §4.2), as the engine needs them.
 *
 * The engine talks only to this interface. The real HTTP client comes with
 * the website routes (W3/W4); until then the in-memory fake in
 * `__fixtures__/fakeAccountServer.ts` implements it, following the spec.
 */
import type { SyncItemKind, SyncKeyClass, SyncWrapKind } from '@harness/core';

/** One item as the server stores and returns it (spec §3.2). Everything but `ct` is visible to the server. */
export interface SyncEnvelope {
  sid: string;
  kind: SyncItemKind;
  keyClass: SyncKeyClass;
  grp: string | null;
  version: number;
  epoch: number;
  ct: string;
  size: number;
  deleted: boolean;
  toDevice: string | null;
  /** The feed position, a decimal string. */
  seq: string;
  writtenBy: string;
  writtenAt: string;
}

/** `PUT /items/{sid}` (spec §4.2). `baseVersion` null inserts. */
export interface SyncPut {
  sid: string;
  baseVersion: number | null;
  kind: SyncItemKind;
  keyClass: SyncKeyClass;
  grp: string | null;
  epoch: number;
  ct: string;
  size: number;
  deleted: boolean;
  toDevice: string | null;
}

export type SyncPutResult =
  | { ok: true; item: SyncEnvelope }
  /** CAS lost: `stale` (the base is not the current version) or `exists` (an insert of an item already there). */
  | { ok: false; conflict: 'stale' | 'exists'; theirs: SyncEnvelope }
  /** The epoch moved on (`409 stale_epoch`): follow the keyring, then write again. */
  | { ok: false; error: 'stale_epoch'; currentEpoch: number }
  /** `413 quota_exceeded`. */
  | { ok: false; error: 'quota_exceeded'; used: number; limit: number };

/** A wrap addressed to this device, as `GET /state` lists them (`myWraps`). */
export interface SyncWrapRow {
  kind: SyncWrapKind;
  epoch: number;
  wrap: string;
  wrapSig: string;
  /** Who made and signed it: a device id, or "recovery" for a restore. */
  by: string;
}

export interface SyncStateResponse {
  enabled: boolean;
  currentEpoch: number;
  myWraps: SyncWrapRow[];
  cursor: string;
}

export interface SyncChangesQuery {
  since: string;
  limit?: number;
  /** Seconds to hold the request open when nothing is new (0-25). */
  wait?: number;
  kinds?: SyncItemKind[];
  grp?: string;
}

export interface SyncChangesResponse {
  items: SyncEnvelope[];
  cursor: string;
  more: boolean;
  epoch: number;
  revokedDevices: string[];
}

/** One stored keyring version (`account_keyring_versions`, spec §4.1). */
export interface SyncKeyringVersion {
  version: number;
  epoch: number;
  ct: string;
  size: number;
  writtenBy: string;
  writtenAt: string;
}

export interface SyncTransport {
  state(): Promise<SyncStateResponse>;
  put(item: SyncPut): Promise<SyncPutResult>;
  /** `POST /items:batch`: up to 100 puts, each its own CAS. Results in the same order. */
  batch(items: SyncPut[]): Promise<SyncPutResult[]>;
  /** `GET /changes`. The signal ends a long-poll early (stop). */
  changes(query: SyncChangesQuery, signal?: AbortSignal): Promise<SyncChangesResponse>;
  /** `GET /keyring?since=<version>`: versions after `since`, oldest first, at most 100. */
  keyring(since: number): Promise<{ versions: SyncKeyringVersion[] }>;
}

/** Most puts in one `items:batch` (spec §4.2). */
export const SYNC_BATCH_MAX = 100;

/**
 * A route answered with an error the engine acts on. `status` 0 means the
 * request never got an answer (offline). `key_revoked` (401) stops sync.
 */
export class SyncTransportError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? `${status} ${code}`);
    this.name = 'SyncTransportError';
  }
}
