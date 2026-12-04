/**
 * An in-memory stand-in for the account sync routes (phase 1 spec §4),
 * following the spec closely enough for the engine's tests:
 *
 *   - one feed ordered by `seq`; an item's newest version is all it holds;
 *   - `PUT` is a CAS on the version and refuses an old epoch (`stale_epoch`);
 *   - the keyring is written only through `enable`, `writeKeyring` (enrolment)
 *     and `rotate` (`POST /epochs`, a CAS on the epoch), and every version is
 *     kept (`account_keyring_versions`);
 *   - a revoked device gets 401 `key_revoked`;
 *   - `/changes?wait=` holds the request until something is written.
 *
 * And a few things a real server must never do, for the tests: tamper with a
 * stored item, replay an old version, serve one device a keyring of its own
 * making, go offline, or fail after a number of writes.
 */
import type { SyncItemKind } from '@harness/core';
import {
  SyncTransportError,
  type SyncChangesQuery,
  type SyncChangesResponse,
  type SyncEnvelope,
  type SyncKeyringVersion,
  type SyncPut,
  type SyncPutResult,
  type SyncStateResponse,
  type SyncTransport,
  type SyncWrapRow,
} from '../transport.js';

export interface FakeWrap extends SyncWrapRow {
  deviceId: string;
}

export class FakeAccountServer {
  currentEpoch = 0;
  private seq = 0;
  /** sid -> newest version. */
  readonly items = new Map<string, SyncEnvelope>();
  /** Every version ever written, for replays. */
  readonly history: SyncEnvelope[] = [];
  readonly keyringVersions: SyncKeyringVersion[] = [];
  readonly wraps: FakeWrap[] = [];
  readonly revoked = new Set<string>();
  private readonly offlineDevices = new Set<string>();
  private readonly waiters = new Set<() => void>();
  /** Fail every write after this many more succeed (a crash mid-backfill). Null: never. */
  failWritesAfter: number | null = null;
  /** Every put any device made, for the forbidden-key check. */
  readonly puts: Array<{ deviceId: string; put: SyncPut }> = [];
  /** Per device: what /changes shows it in place of the real feed item (a malicious server). */
  private readonly lies = new Map<string, Map<string, SyncEnvelope>>();
  /** Per device: keyring versions served in place of the real ones. */
  private readonly keyringLies = new Map<string, SyncKeyringVersion[]>();
  /** Per device: extra wraps only it is shown. */
  private readonly wrapLies = new Map<string, FakeWrap[]>();

  constructor(readonly accountId: string) {}

  /* ---------------- setup routes (A4 calls these for real) ---------------- */

  /** `POST /enable`: the first keyring (version 1, epoch 1) and the first device's own wrap. */
  enable(by: string, keyring: { ct: string; size: number }, wraps: FakeWrap[]): void {
    if (this.currentEpoch !== 0) throw new Error('already enabled');
    this.currentEpoch = 1;
    this.wraps.push(...wraps);
    this.storeKeyring(by, 1, 1, keyring);
  }

  /** An enrolment approval: a keyring at the current epoch (version + 1) and the newcomer's wrap. */
  writeKeyring(by: string, version: number, keyring: { ct: string; size: number }, wraps: FakeWrap[]): void {
    if (version !== this.keyringVersion() + 1) throw new Error('keyring version CAS lost');
    this.wraps.push(...wraps);
    this.storeKeyring(by, version, this.currentEpoch, keyring);
  }

  /** `POST /epochs`: a CAS on the epoch; the new keyring and its wraps in one go. */
  rotate(by: string, base: number, keyring: { ct: string; size: number }, wraps: FakeWrap[]): boolean {
    if (base !== this.currentEpoch) return false;
    this.currentEpoch += 1;
    this.wraps.push(...wraps);
    this.storeKeyring(by, this.keyringVersion() + 1, this.currentEpoch, keyring);
    return true;
  }

  keyringVersion(): number {
    return this.keyringVersions.length;
  }

  private storeKeyring(by: string, version: number, epoch: number, keyring: { ct: string; size: number }): void {
    const writtenAt = new Date().toISOString();
    this.keyringVersions.push({ version, epoch, ct: keyring.ct, size: keyring.size, writtenBy: by, writtenAt });
    this.write({
      sid: 'keyring', kind: 'keyring', keyClass: 'e2e', grp: null, version, epoch, ct: keyring.ct, size: keyring.size,
      deleted: false, toDevice: null, seq: '0', writtenBy: by, writtenAt,
    });
  }

  private write(env: SyncEnvelope): SyncEnvelope {
    this.seq += 1;
    const stored = { ...env, seq: String(this.seq) };
    this.items.set(stored.sid, stored);
    this.history.push(stored);
    for (const w of [...this.waiters]) w();
    return stored;
  }

  /* ---------------- misbehaviour, for tests ---------------- */

  offline(deviceId: string, on: boolean): void {
    if (on) this.offlineDevices.add(deviceId);
    else this.offlineDevices.delete(deviceId);
  }

  /** Change a stored item's ciphertext (flip one character of the sealed part). */
  tamper(sid: string): void {
    const env = this.items.get(sid);
    if (!env) throw new Error('no such item');
    const i = env.ct.length - 5;
    const c = env.ct[i] === 'A' ? 'B' : 'A';
    this.write({ ...env, ct: env.ct.slice(0, i) + c + env.ct.slice(i + 1) });
  }

  /** Put an old version of an item back on top of the feed (a rollback). */
  replay(sid: string, version: number): void {
    const old = this.history.find((h) => h.sid === sid && h.version === version);
    if (!old) throw new Error('no such version');
    this.write({ ...old });
  }

  /** Write an envelope as is, bypassing every check (an attacker with the key, or a buggy device). */
  inject(env: Omit<SyncEnvelope, 'seq'>): void {
    this.write({ ...env, seq: '0' });
  }

  /** Show one device a keyring of a forked history in its feed, as the newest item. */
  lieInFeed(deviceId: string, env: Omit<SyncEnvelope, 'seq'>): void {
    const m = this.lies.get(deviceId) ?? new Map<string, SyncEnvelope>();
    this.seq += 1;
    m.set(env.sid, { ...env, seq: String(this.seq) });
    this.lies.set(deviceId, m);
    for (const w of [...this.waiters]) w();
  }

  /** Per device: keyring versions from this one on are left out of /keyring (the feed still shows the newest). */
  private readonly keyringHidden = new Map<string, number>();

  hideKeyringFrom(deviceId: string, version: number): void {
    this.keyringHidden.set(deviceId, version);
  }

  /** Serve one device a different keyring chain (and wraps) from `fromVersion` on. */
  lieInKeyring(deviceId: string, versions: SyncKeyringVersion[], wraps: FakeWrap[]): void {
    this.keyringLies.set(deviceId, versions);
    this.wrapLies.set(deviceId, wraps);
  }

  /* ---------------- the transport a device uses ---------------- */

  transport(deviceId: string): SyncTransport {
    const check = (): void => {
      if (this.offlineDevices.has(deviceId)) throw new SyncTransportError(0, 'offline', 'The network is down.');
      if (this.revoked.has(deviceId)) throw new SyncTransportError(401, 'key_revoked');
    };
    const putOne = (p: SyncPut): SyncPutResult => {
      check();
      if (this.failWritesAfter !== null) {
        if (this.failWritesAfter <= 0) throw new SyncTransportError(0, 'offline', 'The connection dropped.');
        this.failWritesAfter -= 1;
      }
      this.puts.push({ deviceId, put: p });
      if (p.kind === 'keyring') throw new SyncTransportError(400, 'bad_kind', 'The keyring is written through its own routes.');
      if (p.epoch !== this.currentEpoch) return { ok: false, error: 'stale_epoch', currentEpoch: this.currentEpoch };
      const existing = this.items.get(p.sid);
      if (p.baseVersion === null) {
        if (existing) return { ok: false, conflict: 'exists', theirs: existing };
      } else if (!existing) {
        throw new SyncTransportError(404, 'not_found');
      } else if (existing.version !== p.baseVersion) {
        return { ok: false, conflict: 'stale', theirs: existing };
      }
      const item = this.write({
        sid: p.sid, kind: p.kind, keyClass: p.keyClass, grp: p.grp, version: (p.baseVersion ?? 0) + 1, epoch: p.epoch,
        ct: p.ct, size: p.size, deleted: p.deleted, toDevice: p.toDevice, seq: '0', writtenBy: deviceId,
        writtenAt: new Date().toISOString(),
      });
      return { ok: true, item };
    };
    const feed = (): SyncEnvelope[] => {
      const own = new Map(this.items);
      for (const [sid, env] of this.lies.get(deviceId) ?? []) own.set(sid, env);
      return [...own.values()].sort((a, b) => Number(a.seq) - Number(b.seq));
    };
    return {
      state: async (): Promise<SyncStateResponse> => {
        check();
        const mine = [...this.wraps, ...(this.wrapLies.get(deviceId) ?? [])]
          .filter((w) => w.deviceId === deviceId)
          .map(({ deviceId: _d, ...w }) => w);
        // A lie for an epoch replaces the real wrap for it.
        const byEpoch = new Map<string, SyncWrapRow>();
        for (const w of mine) byEpoch.set(`${w.kind}:${w.epoch}`, w);
        return { enabled: this.currentEpoch > 0, currentEpoch: this.currentEpoch, myWraps: [...byEpoch.values()], cursor: String(this.seq) };
      },
      put: async (p) => putOne(p),
      batch: async (ps) => {
        check();
        if (ps.length > 100) throw new SyncTransportError(400, 'too_many');
        return ps.map((p) => putOne(p));
      },
      changes: async (q: SyncChangesQuery, signal?: AbortSignal): Promise<SyncChangesResponse> => {
        check();
        const since = Number(q.since) || 0;
        const limit = Math.min(q.limit ?? 500, 500);
        const kinds = q.kinds ? new Set<SyncItemKind>(q.kinds) : null;
        const pick = () => feed().filter((e) => Number(e.seq) > since && (!kinds || kinds.has(e.kind)) && (q.grp === undefined || e.grp === q.grp));
        let found = pick();
        if (found.length === 0 && (q.wait ?? 0) > 0) {
          await new Promise<void>((resolve) => {
            const done = () => {
              this.waiters.delete(done);
              clearTimeout(timer);
              resolve();
            };
            const timer = setTimeout(done, (q.wait ?? 0) * 1000);
            this.waiters.add(done);
            signal?.addEventListener('abort', done, { once: true });
          });
          check();
          found = pick();
        }
        const items = found.slice(0, limit);
        const cursor = items.length > 0 ? (items[items.length - 1] as SyncEnvelope).seq : String(Math.max(since, 0));
        return { items, cursor, more: found.length > limit, epoch: this.currentEpoch, revokedDevices: [...this.revoked] };
      },
      keyring: async (since: number) => {
        check();
        const lie = this.keyringLies.get(deviceId);
        const all = lie ? [...this.keyringVersions.filter((v) => !lie.some((l) => l.version === v.version)), ...lie].sort((a, b) => a.version - b.version) : this.keyringVersions;
        const hidden = this.keyringHidden.get(deviceId) ?? Infinity;
        return { versions: all.filter((v) => v.version > since && v.version < hidden).slice(0, 100) };
      },
    };
  }
}
