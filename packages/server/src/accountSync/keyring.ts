/**
 * Following the keyring (docs/specs/account-sync-crypto.md §3.3, §4).
 *
 *   - Versions are read with `GET /keyring?since=<trusted version>` and
 *     opened strictly in order, each with the last trusted one as `prev`
 *     (`openKeyring` runs the signature and successor checks).
 *   - A new epoch's key comes only from this device's wrap for it, opened
 *     against the keyring trusted at that moment with the epoch floor
 *     (`openSignedWrap`), or from a restore wrap through `acceptRestore`.
 *     A recovery-signed wrap never goes to `openSignedWrap`.
 *   - Every keyring seen, in the chain or in the feed, older ones included,
 *     goes through `detectKeyringFork` against the trusted one. A fork, or a
 *     chain that cannot be followed, stops sync and raises the alarm.
 *   - Every change is reported (`keyringChanges`) so the app can show
 *     "MacBook revoked iPhone".
 */
import {
  SYNC_RECOVERY_SIGNER,
  SyncError,
  acceptRestore,
  activeRosterDevice,
  canonicalJson,
  detectKeyringFork,
  keyringChanges,
  keyringEpoch,
  minAcceptableEpoch,
  openKeyring,
  openSignedWrap,
  type SyncKeyring,
  type SyncKeyringChange,
} from '@harness/core';
import type { AccountSyncKeys, AccountSyncTrust } from './keys.js';
import type { SyncEnvelope, SyncTransport, SyncWrapRow } from './transport.js';

/** Most versions one `GET /keyring` returns (spec §4.1). */
export const KEYRING_PAGE = 100;

/** Sync must stop and the person must be told: the server showed something that cannot be true. */
export class KeyringAlarm extends Error {
  constructor(
    readonly reason: 'fork' | 'bad_chain',
    message: string,
  ) {
    super(message);
    this.name = 'KeyringAlarm';
  }
}

/** Sync cannot go on here, without anything being wrong: this device was revoked, or is not enrolled. */
export class KeyringLocked extends Error {
  constructor(
    readonly reason: 'revoked' | 'not_enrolled' | 'no_key',
    message: string,
  ) {
    super(message);
    this.name = 'KeyringLocked';
  }
}

function why(e: unknown): string {
  return e instanceof SyncError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e);
}

export function requireTrust(keys: AccountSyncKeys): AccountSyncTrust {
  const t = keys.loadTrust();
  if (!t) throw new KeyringLocked('not_enrolled', 'This device has no keyring yet; it is not enrolled in sync.');
  return t;
}

/**
 * Bring the trusted keyring up to the server's newest version, one version
 * at a time. Returns the trust it ends on. Throws KeyringAlarm when the
 * chain cannot be followed, KeyringLocked when this device has no key for
 * the next epoch or has been revoked.
 */
export async function followKeyring(
  transport: SyncTransport,
  keys: AccountSyncKeys,
  notify: (change: SyncKeyringChange) => void,
): Promise<AccountSyncTrust> {
  let trust = requireTrust(keys);
  let wraps: SyncWrapRow[] | null = null;
  const me = { ecdh: keys.device.ecdh, publicKeys: keys.device.publicKeys };
  for (let pages = 0; pages < 1000; pages += 1) {
    const { versions } = await transport.keyring(trust.version);
    for (const v of versions) {
      const prev = trust.keyring;
      const prevEpoch = keyringEpoch(prev);
      const floor = minAcceptableEpoch(prev, trust.highestEpoch);
      if (v.version !== trust.version + 1) {
        throw new KeyringAlarm('bad_chain', `The keyring skipped from version ${trust.version} to ${v.version}.`);
      }
      const address = { accountId: keys.accountId, version: v.version, epoch: v.epoch };
      let ek: string;
      if (v.epoch < floor) {
        throw new KeyringAlarm('bad_chain', `Keyring version ${v.version} is at epoch ${v.epoch}, older than ${floor}.`);
      } else if (v.epoch === prevEpoch) {
        ek = prev.epochs[String(v.epoch)] as string;
      } else if (v.epoch === prevEpoch + 1) {
        wraps ??= (await transport.state()).myWraps;
        const w = wraps.find((x) => x.kind === 'epoch' && x.epoch === v.epoch);
        if (!w) {
          throw new KeyringLocked('no_key', `There is no key for epoch ${v.epoch} for this device. It may have been revoked.`);
        }
        const wrapAddress = { accountId: keys.accountId, deviceId: keys.deviceId, kind: 'epoch' as const, epoch: v.epoch, by: w.by };
        try {
          if (w.by === SYNC_RECOVERY_SIGNER) {
            ek = (await acceptRestore(me, { wrap: w.wrap, wrapSig: w.wrapSig, address: wrapAddress, keyringCt: v.ct, keyringAddress: address }, prev, floor)).ek;
          } else {
            ek = await openSignedWrap(me, w.wrap, w.wrapSig, wrapAddress, prev, floor);
          }
        } catch (e) {
          throw new KeyringAlarm('bad_chain', `The key for epoch ${v.epoch} was refused (${why(e)}).`);
        }
      } else {
        throw new KeyringAlarm('bad_chain', `Keyring version ${v.version} jumps from epoch ${prevEpoch} to ${v.epoch}.`);
      }
      let next: SyncKeyring;
      let by: string;
      try {
        const opened = await openKeyring(ek, v.ct, address, prev);
        next = opened.keyring;
        by = opened.by;
      } catch (e) {
        // Say "fork" when the refused keyring opens on its own and contradicts the trusted one.
        const alone = await openKeyring(ek, v.ct, address, null).catch(() => null);
        const fork = alone ? detectKeyringFork(prev, alone.keyring) : null;
        if (fork?.fork) throw new KeyringAlarm('fork', `Keyring version ${v.version} contradicts the trusted keyring: ${fork.reason}`);
        throw new KeyringAlarm('bad_chain', `Keyring version ${v.version} is not a valid successor (${why(e)}).`);
      }
      const fork = detectKeyringFork(prev, next);
      if (fork.fork) throw new KeyringAlarm('fork', fork.reason);
      for (const c of keyringChanges(prev, next, by)) notify(c);
      trust = { keyring: next, version: v.version, highestEpoch: Math.max(trust.highestEpoch, keyringEpoch(next)) };
      keys.saveTrust(trust);
      if (!activeRosterDevice(next.roster, keys.deviceId)) {
        throw new KeyringLocked('revoked', `This device was revoked in keyring version ${v.version}.`);
      }
    }
    if (versions.length < KEYRING_PAGE) return trust;
  }
  return trust;
}

/**
 * A keyring item seen in the feed. Newer than the trusted version: the
 * caller follows the chain ('behind'). Otherwise it must open under the
 * trusted key for its epoch and agree with the trusted keyring
 * (`detectKeyringFork`, and at the same version, the same body).
 */
export async function inspectSeenKeyring(keys: AccountSyncKeys, env: SyncEnvelope): Promise<'behind' | 'ok'> {
  const trust = requireTrust(keys);
  if (env.version > trust.version) return 'behind';
  const ek = trust.keyring.epochs[String(env.epoch)];
  if (!ek) throw new KeyringAlarm('fork', `A keyring at version ${env.version} claims epoch ${env.epoch}, which the trusted keyring does not have.`);
  let seen: SyncKeyring;
  try {
    seen = (await openKeyring(ek, env.ct, { accountId: keys.accountId, version: env.version, epoch: env.epoch }, null)).keyring;
  } catch (e) {
    throw new KeyringAlarm('fork', `A keyring at version ${env.version} does not open under the trusted key for epoch ${env.epoch} (${why(e)}).`);
  }
  if (env.version === trust.version && canonicalJson(seen) !== canonicalJson(trust.keyring)) {
    throw new KeyringAlarm('fork', `Two different keyrings claim version ${env.version}.`);
  }
  const fork = detectKeyringFork(trust.keyring, seen);
  if (fork.fork) throw new KeyringAlarm('fork', fork.reason);
  return 'ok';
}
