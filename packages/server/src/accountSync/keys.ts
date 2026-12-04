/**
 * What the engine needs to know about keys, and nothing more. A4 builds the
 * real thing (the vault entry `sync:device`, first-device setup, enrolment,
 * recovery); tests build it with the core/sync helpers.
 *
 * Rules from docs/specs/account-sync-crypto.md §4 the engine keeps:
 *   - epoch keys come only from the trusted keyring (which lists every epoch)
 *     or from a wrap opened against it, never from anywhere else;
 *   - the trusted keyring only moves forward, one version at a time, each one
 *     opened with the last as `prev`;
 *   - the floor (`highestEpoch`) never goes down, and is passed to every
 *     wrap opener;
 *   - no recovery key, recovery signing key or recovery ECDH key is ever
 *     held here: the engine has no use for them.
 */
import type { SyncDeviceKeys, SyncKeyring } from '@harness/core';

/** The keyring this device trusts, at which item version, and the highest epoch it has ever trusted. */
export interface AccountSyncTrust {
  keyring: SyncKeyring;
  /** The keyring item's version (`account_keyring_versions.version`). */
  version: number;
  /** Never goes down (minAcceptableEpoch). */
  highestEpoch: number;
}

export interface AccountSyncKeys {
  accountId: string;
  /** This device's id, as listed in the roster. */
  deviceId: string;
  /** This device's ECDH and ECDSA keys. */
  device: SyncDeviceKeys;
  /** The keyring this device last accepted, or null before enrolment (A4). */
  loadTrust(): AccountSyncTrust | null;
  /** Called only after a newer keyring passed every check. */
  saveTrust(trust: AccountSyncTrust): void;
}

/** A trust store in memory: for tests, and for A4 to wrap with its vault. */
export function memoryTrust(initial: AccountSyncTrust | null): Pick<AccountSyncKeys, 'loadTrust' | 'saveTrust'> {
  let current = initial;
  return {
    loadTrust: () => current,
    saveTrust: (t) => {
      current = t;
    },
  };
}
