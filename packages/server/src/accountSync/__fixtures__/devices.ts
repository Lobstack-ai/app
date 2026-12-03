/**
 * Simulated devices for the multi-device tests: each is a daemon with its own
 * workspace database(s), bus and engine, talking to one FakeAccountServer.
 * Keys are made with the core/sync helpers, the way A4 will: the first device
 * sets up the account, others enrol with the commit-reveal sessions and a
 * confirmed code, rotations go through planRotation.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  acceptEnrolment,
  createRecoveryWrap,
  createSignedWrap,
  enrolmentRosterEntry,
  generateSyncDeviceKeys,
  keyringEpoch,
  needsNewRecoveryWords,
  newRecoverySetup,
  newSyncSecret,
  planRotation,
  sealKeyring,
  startApproverEnrolment,
  startNewcomerEnrolment,
  type SyncDeviceKeys,
  type SyncKeyring,
  type SyncKeyringChange,
} from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { EventBus } from '../../bus.js';
import { AccountSync, type AccountSyncAlarm } from '../engine.js';
import { memoryTrust, type AccountSyncKeys, type AccountSyncTrust } from '../keys.js';
import type { AccountSyncWorkspace } from '../sources.js';
import type { FakeAccountServer, FakeWrap } from './fakeAccountServer.js';

export const ACCOUNT = 'acct_0000000000000000000001';

export interface SimDevice {
  id: string;
  label: string;
  keys: SyncDeviceKeys;
  trust: ReturnType<typeof memoryTrust>;
  dir: string;
  workspaces: Map<string, AccountSyncWorkspace>;
  /** The first workspace: what the tests edit. */
  ws: AccountSyncWorkspace;
  engine: AccountSync;
  clock: { t: number };
  alarms: AccountSyncAlarm[];
  changes: SyncKeyringChange[];
  accountKeys: AccountSyncKeys;
  /** Close the stores and make a fresh daemon on the same files (a restart). */
  restart(): SimDevice;
  close(): void;
}

const dirs: string[] = [];
export function cleanupDirs(): void {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

function openWs(dir: string, id: string, name: string): AccountSyncWorkspace {
  const store: Store = openStore({ file: join(dir, `${id}.db`), workspaceName: name });
  return { id, store, bus: new EventBus() };
}

function buildDevice(
  server: FakeAccountServer,
  base: { id: string; label: string; keys: SyncDeviceKeys; trust: ReturnType<typeof memoryTrust>; dir: string; clock: { t: number } },
  wsIds: string[],
): SimDevice {
  const workspaces = new Map<string, AccountSyncWorkspace>();
  for (const id of wsIds) workspaces.set(id, openWs(base.dir, id, `${base.label} home`));
  const alarms: AccountSyncAlarm[] = [];
  const changes: SyncKeyringChange[] = [];
  const accountKeys: AccountSyncKeys = { accountId: ACCOUNT, deviceId: base.id, device: base.keys, ...base.trust };
  const first = () => workspaces.get(wsIds[0] as string) as AccountSyncWorkspace;
  let made = 0;
  const engine = new AccountSync({
    enabled: true,
    host: {
      ids: () => [...workspaces.keys()],
      get: (id) => workspaces.get(id),
      create: (name) => {
        made += 1;
        const id = `w${wsIds.length + made}`;
        wsIds.push(id);
        workspaces.set(id, openWs(base.dir, id, name));
        return id;
      },
      get meta() {
        return first().store.syncMeta;
      },
    },
    transport: server.transport(base.id),
    keys: accountKeys,
    now: () => base.clock.t,
    onAlarm: (a) => alarms.push(a),
    onKeyringChange: (c) => changes.push(c),
  });
  for (const ws of workspaces.values()) engine.attach(ws);
  const dev: SimDevice = {
    ...base,
    workspaces,
    get ws() {
      return first();
    },
    engine,
    alarms,
    changes,
    accountKeys,
    restart() {
      dev.close();
      return buildDevice(server, base, [...wsIds]);
    },
    close() {
      engine.stop();
      for (const w of workspaces.values()) w.store.close();
    },
  };
  return dev;
}

async function newDevice(server: FakeAccountServer, id: string, label: string, trust: AccountSyncTrust | null, keys?: SyncDeviceKeys): Promise<SimDevice> {
  const dir = mkdtempSync(join(tmpdir(), 'acctsync-'));
  dirs.push(dir);
  return buildDevice(
    server,
    { id, label, keys: keys ?? (await generateSyncDeviceKeys()), trust: memoryTrust(trust), dir, clock: { t: Date.parse('2026-12-03T10:00:00.000Z') } },
    ['w1'],
  );
}

/** The first device turns sync on: epoch 1, the keyring at version 1, its own wrap. */
export async function firstDevice(server: FakeAccountServer, id = 'devA', label = 'MacBook'): Promise<SimDevice> {
  const keys = await generateSyncDeviceKeys();
  const ek = newSyncSecret();
  const rec = await newRecoverySetup(ACCOUNT);
  const keyring: SyncKeyring = {
    epochs: { '1': ek },
    ik: newSyncSecret(),
    recovery: rec.recovery,
    recoveryEcdh: rec.recoveryEcdh,
    recoveryBy: id,
    roster: [{ deviceId: id, kind: 'desktop', label, ecdh: keys.publicKeys.ecdh, sign: keys.publicKeys.sign, addedAt: 1, addedBy: id }],
  };
  const sealed = await sealKeyring(keyring, { accountId: ACCOUNT, version: 1, epoch: 1 }, { deviceId: id, sign: keys.sign });
  const own = await createSignedWrap(keys.sign, ek, keys.publicKeys.ecdh, { accountId: ACCOUNT, deviceId: id, kind: 'epoch', epoch: 1, by: id });
  server.enable(id, sealed, [{ deviceId: id, kind: 'epoch', epoch: 1, by: id, ...own }]);
  return newDevice(server, id, label, { keyring, version: 1, highestEpoch: 1 }, keys);
}

/** Enrol a new device, approved by `approver`, both people confirming the code. */
export async function enrolDevice(server: FakeAccountServer, approver: SimDevice, id: string, label: string): Promise<SimDevice> {
  const keys = await generateSyncDeviceKeys();
  const self = { deviceId: id, keys: keys.publicKeys, kind: 'desktop' as const, label };
  const newcomer = await startNewcomerEnrolment(ACCOUNT, self);
  const appr = await startApproverEnrolment(
    ACCOUNT,
    { deviceId: approver.id, keys: approver.keys.publicKeys, kind: 'desktop', label: approver.label },
    newcomer.commit,
  );
  const { reveal, code } = await newcomer.receiveApprover(appr.party);
  await appr.receiveReveal(reveal);
  const tA = appr.confirm(code);
  const tN = newcomer.confirm(code);

  const trust = approver.trust.loadTrust() as AccountSyncTrust;
  const epoch = keyringEpoch(trust.keyring);
  const ek = trust.keyring.epochs[String(epoch)] as string;
  const next: SyncKeyring = { ...trust.keyring, roster: [...trust.keyring.roster, await enrolmentRosterEntry(tA, 2)] };
  const version = server.keyringVersion() + 1;
  const address = { accountId: ACCOUNT, version, epoch };
  const sealed = await sealKeyring(next, address, { deviceId: approver.id, sign: approver.keys.sign });
  const wrap = await createSignedWrap(approver.keys.sign, ek, keys.publicKeys.ecdh, { accountId: ACCOUNT, deviceId: id, kind: 'epoch', epoch, by: approver.id });
  server.writeKeyring(approver.id, version, sealed, [{ deviceId: id, kind: 'epoch', epoch, by: approver.id, ...wrap }]);
  approver.trust.saveTrust({ keyring: next, version, highestEpoch: Math.max(trust.highestEpoch, epoch) });

  const accepted = await acceptEnrolment({ ecdh: keys.ecdh, publicKeys: keys.publicKeys }, tN, { ...wrap, keyringCt: sealed.ct, keyringAddress: address });
  return newDevice(server, id, label, { keyring: accepted.keyring, version, highestEpoch: epoch }, keys);
}

/**
 * `by` rotates the epoch (A4's revoke flow), revoking `revoke`. New recovery
 * words when the revoked device set them. Wraps go to every device still
 * active, plus the recovery wrap. Returns the new keyring.
 */
export async function rotate(server: FakeAccountServer, by: SimDevice, revoke: string[] = []): Promise<SyncKeyring> {
  const trust = by.trust.loadTrust() as AccountSyncTrust;
  const newEk = newSyncSecret();
  const newRecovery = needsNewRecoveryWords(trust.keyring, revoke) ? await newRecoverySetup(ACCOUNT) : undefined;
  const next = planRotation(trust.keyring, { by: by.id, newEk, now: 3, revoke, newRecovery });
  const epoch = keyringEpoch(next);
  const version = server.keyringVersion() + 1;
  const sealed = await sealKeyring(next, { accountId: ACCOUNT, version, epoch }, { deviceId: by.id, sign: by.keys.sign });
  const wraps: FakeWrap[] = [];
  for (const r of next.roster) {
    if (r.revokedAt !== undefined) continue;
    const w = await createSignedWrap(by.keys.sign, newEk, r.ecdh, { accountId: ACCOUNT, deviceId: r.deviceId, kind: 'epoch', epoch, by: by.id });
    wraps.push({ deviceId: r.deviceId, kind: 'epoch', epoch, by: by.id, ...w });
  }
  // The recovery wrap goes to the server's recovery table; the fake only needs to have made it.
  await createRecoveryWrap(by.keys.sign, newEk, next, { accountId: ACCOUNT, epoch, by: by.id });
  if (!server.rotate(by.id, epoch - 1, sealed, wraps)) throw new Error('rotation CAS lost');
  for (const id of revoke) server.revoked.add(id);
  by.trust.saveTrust({ keyring: next, version, highestEpoch: epoch });
  return next;
}
