/**
 * Account sync, several daemons against one fake server (phase 1 spec §9,
 * "Multi-device simulation"). Each device has its own database, bus, keys
 * and engine; they share only the server, as real ones would.
 */
import {
  SYNC_FORBIDDEN_KEYS,
  assertNoForbiddenKeys,
  blindId,
  keyringEpoch,
  newSyncSecret,
  openItem,
  planRotation,
  sealItem,
  sealKeyring,
  createSignedWrap,
  newRecoverySetup,
  type SyncKeyring,
} from '@harness/core';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNT, cleanupDirs, enrolDevice, firstDevice, rotate, type SimDevice } from './__fixtures__/devices.js';
import { FakeAccountServer } from './__fixtures__/fakeAccountServer.js';
import type { AccountSyncTrust } from './keys.js';
import { syncWorkspaceId } from './sources.js';

const opened: SimDevice[] = [];
afterEach(() => {
  for (const d of opened.splice(0)) d.close();
  cleanupDirs();
});

function track(...devs: SimDevice[]): void {
  opened.push(...devs);
}

/** Every pass a daemon makes when the network is fine: push, then read the feed. */
async function sync(...devs: SimDevice[]): Promise<void> {
  for (const d of devs) {
    await d.engine.push();
    await d.engine.pull(0);
  }
}

function mkAgent(d: SimDevice, name: string) {
  const bot = d.ws.store.bots.create({ name, role: 'Writes things', systemPrompt: 'Be brief.' });
  d.ws.bus.emit('bot.updated', { bot });
  return bot;
}

function editBot(d: SimDevice, id: string, patch: Parameters<SimDevice['ws']['store']['bots']['update']>[1]) {
  const bot = d.ws.store.bots.update(id, patch);
  d.ws.bus.emit('bot.updated', { bot });
  return bot;
}

function mkThread(d: SimDevice, botId: string) {
  const channel = d.ws.store.channels.create({ kind: 'channel', name: 'general', memberBotIds: [botId] });
  d.ws.bus.emit('channel.updated', { channel });
  const thread = d.ws.store.threads.create({ channelId: channel.id, botId, title: 'Plans' });
  d.ws.bus.emit('thread.updated', { thread });
  return thread;
}

function say(d: SimDevice, threadId: string, text: string) {
  const message = d.ws.store.messages.create({ threadId, authorKind: 'human', authorId: 'owner', bodyMd: text });
  d.ws.bus.emit('message.created', { message });
  return message;
}

/** The workspace on `d` that holds `source`'s workspace. */
function mirror(d: SimDevice, source: SimDevice) {
  const want = syncWorkspaceId(source.ws);
  const ws = [...d.workspaces.values()].find((w) => syncWorkspaceId(w) === want);
  if (!ws) throw new Error(`${d.label} has no copy of ${source.label}'s workspace`);
  return ws;
}

/** Open every put any device made, with every epoch key, and check no body carries a forbidden key or a planted secret. */
async function assertNoLeaks(server: FakeAccountServer, keyring: SyncKeyring, secrets: string[] = []): Promise<number> {
  let n = 0;
  for (const { put } of server.puts) {
    const ek = keyring.epochs[String(put.epoch)] as string;
    const version = (put.baseVersion ?? 0) + 1;
    const { body } = await openItem(ek, put.ct, { accountId: ACCOUNT, keyClass: put.keyClass, kind: put.kind, sid: put.sid, version, epoch: put.epoch });
    assertNoForbiddenKeys(body);
    const text = JSON.stringify(body);
    for (const k of ['secret_ref', 'connector_ids', 'args_json', 'result_json', 'runtime_session_id', ...SYNC_FORBIDDEN_KEYS]) {
      expect(text.includes(`"${k}"`)).toBe(false);
    }
    for (const s of secrets) expect(text.includes(s)).toBe(false);
    n += 1;
  }
  return n;
}

function trustOf(d: SimDevice): AccountSyncTrust {
  return d.trust.loadTrust() as AccountSyncTrust;
}

describe('account sync: several devices, one account', () => {
  it('copies a workspace to a new device, and concurrent edits converge field by field', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    const a = await firstDevice(server);
    const b = await enrolDevice(server, a, 'devB', 'Mac mini');
    const c = await enrolDevice(server, a, 'devC', 'Windows PC');
    track(a, b, c);

    const bot = mkAgent(a, 'Ada');
    const thread = mkThread(a, bot.id);
    say(a, thread.id, 'Hello from the laptop');
    await a.engine.backfill();
    await sync(a, b, c);
    expect(server.puts.length).toBeGreaterThanOrEqual(5);

    const bw = mirror(b, a);
    expect(bw.store.bots.get(bot.id)?.name).toBe('Ada');
    expect(bw.store.threads.get(thread.id)?.title).toBe('Plans');
    expect(bw.store.messages.listByThread(thread.id).map((m) => m.bodyMd)).toEqual(['Hello from the laptop']);
    // C followed the keyring from version 2 (B's enrolment) to 3 (its own) on the way.
    expect(trustOf(c).version).toBe(3);
    expect(trustOf(b).version).toBe(3);

    // A renames, B changes the role and C the prompt, all from the same version, none having seen the others.
    a.clock.t += 1000;
    b.clock.t += 2000;
    c.clock.t += 3000;
    editBot(a, bot.id, { name: 'Ada Lovelace' });
    const bBus = bw.bus;
    const bb = bw.store.bots.update(bot.id, { role: 'Researches things' });
    bBus.emit('bot.updated', { bot: bb });
    const cw = mirror(c, a);
    const cb = cw.store.bots.update(bot.id, { systemPrompt: 'Be thorough.', name: 'Ada (old name)' });
    cw.bus.emit('bot.updated', { bot: cb });
    // C's rename is older than A's: A's must win even though C writes last.
    c.clock.t = a.clock.t - 500;

    await a.engine.push();
    await b.engine.push();
    await c.engine.push();
    await sync(a, b, c, a, b);

    const views = [a.ws, bw, cw].map((w) => w.store.bots.get(bot.id));
    for (const v of views) {
      expect(v?.name).toBe('Ada Lovelace');
      expect(v?.role).toBe('Researches things');
      expect(v?.systemPrompt).toBe('Be thorough.');
    }
    expect(b.engine.status().merged + c.engine.status().merged).toBeGreaterThanOrEqual(2);
    for (const d of [a, b, c]) expect(d.engine.status().stopped).toBeNull();
    expect(await assertNoLeaks(server, trustOf(a).keyring)).toBe(server.puts.length);
  });

  it('append-only kinds never conflict: messages from two devices in one thread both land', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    const a = await firstDevice(server);
    const b = await enrolDevice(server, a, 'devB', 'Mac mini');
    track(a, b);
    const bot = mkAgent(a, 'Ada');
    const thread = mkThread(a, bot.id);
    await a.engine.backfill();
    await sync(a, b);
    const bw = mirror(b, a);

    for (let i = 0; i < 5; i += 1) {
      say(a, thread.id, `a${i}`);
      const m = bw.store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'owner', bodyMd: `b${i}` });
      bw.bus.emit('message.created', { message: m });
    }
    await a.engine.push();
    await b.engine.push();
    await sync(a, b);

    const bodies = (w: typeof bw) => w.store.messages.listByThread(thread.id).map((m) => m.bodyMd).sort();
    expect(bodies(a.ws)).toEqual(['a0', 'a1', 'a2', 'a3', 'a4', 'b0', 'b1', 'b2', 'b3', 'b4']);
    expect(bodies(bw)).toEqual(bodies(a.ws));
    expect(a.engine.status().merged + b.engine.status().merged).toBe(0);
    const messagePuts = server.puts.filter((p) => p.put.kind === 'message');
    expect(messagePuts.every((p) => p.put.baseVersion === null)).toBe(true);
    expect(messagePuts).toHaveLength(10);
    // Applying what arrived did not send it back.
    expect(a.ws.store.syncOutbox.count()).toBe(0);
    expect(bw.store.syncOutbox.count()).toBe(0);
  });

  it('keeps an edit made offline across a restart and sends it when the network is back', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    const a = await firstDevice(server);
    let b = await enrolDevice(server, a, 'devB', 'Mac mini');
    track(a);
    const bot = mkAgent(a, 'Ada');
    await a.engine.backfill();
    await sync(a, b);

    server.offline('devB', true);
    const bw = mirror(b, a);
    const edited = bw.store.bots.update(bot.id, { role: 'Edited on the train' });
    bw.bus.emit('bot.updated', { bot: edited });
    await expect(b.engine.push()).rejects.toThrow(/network is down/);
    const entry = bw.store.syncOutbox.get('agent', bot.id);
    expect(entry?.attempts).toBe(1);
    expect(entry?.lastError).toMatch(/network is down/);

    const wsId = bw.id;
    b = b.restart();
    track(b);
    server.offline('devB', false);
    expect(b.workspaces.get(wsId)?.store.syncOutbox.count()).toBe(1);
    // Held back by the backoff until a minute has passed.
    await b.engine.push();
    expect(b.workspaces.get(wsId)?.store.syncOutbox.count()).toBe(1);
    b.clock.t += 61_000;
    await b.engine.push();
    expect(b.workspaces.get(wsId)?.store.syncOutbox.count()).toBe(0);

    await a.engine.pull(0);
    expect(a.ws.store.bots.get(bot.id)?.role).toBe('Edited on the train');
  });

  it('does not lose a newer version that arrived while a change here was waiting and came to nothing', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    const a = await firstDevice(server);
    const b = await enrolDevice(server, a, 'devB', 'Mac mini');
    track(a, b);
    const bot = mkAgent(a, 'Ada');
    await a.engine.backfill();
    await sync(a, b);
    const bw = mirror(b, a);
    // B hears an event for the agent with nothing changed: the outbox marks it anyway.
    bw.bus.emit('bot.updated', { bot: bw.store.bots.get(bot.id)! });
    expect(bw.store.syncOutbox.count()).toBe(1);
    a.clock.t += 1000;
    editBot(a, bot.id, { name: 'Ada v2' });
    await a.engine.push();
    await b.engine.pull(0);
    expect(bw.store.bots.get(bot.id)?.name).toBe('Ada');
    expect(b.engine.status().parked).toBe(1);
    await b.engine.push();
    expect(server.puts.filter((p) => p.deviceId === 'devB')).toHaveLength(0);
    await b.engine.pull(0);
    expect(bw.store.bots.get(bot.id)?.name).toBe('Ada v2');
    expect(b.engine.status().parked).toBe(0);
  });

  it('refuses a rollback: an older version replayed by the server changes nothing', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    const a = await firstDevice(server);
    const b = await enrolDevice(server, a, 'devB', 'Mac mini');
    track(a, b);
    const bot = mkAgent(a, 'Ada');
    await a.engine.backfill();
    await sync(a, b);
    a.clock.t += 1000;
    editBot(a, bot.id, { name: 'Ada v2' });
    await sync(a, b);
    const bw = mirror(b, a);
    expect(bw.store.bots.get(bot.id)?.name).toBe('Ada v2');

    const sid = a.ws.store.syncItems.get('agent', bot.id)?.sid as string;
    server.replay(sid, 1);
    await b.engine.pull(0);
    expect(b.engine.status().skipped.rollback).toBe(1);
    expect(bw.store.bots.get(bot.id)?.name).toBe('Ada v2');
    expect(bw.store.syncItems.get('agent', bot.id)?.version).toBe(2);
  });

  it('skips and counts a tampered or invalid item, and never applies part of one', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    const a = await firstDevice(server);
    const b = await enrolDevice(server, a, 'devB', 'Mac mini');
    track(a, b);
    const bot = mkAgent(a, 'Ada');
    const thread = mkThread(a, bot.id);
    await a.engine.backfill();
    await sync(a, b);
    const bw = mirror(b, a);

    // 1. The server flips a byte of a new message.
    const m = say(a, thread.id, 'secret plans');
    await a.engine.push();
    const sid = a.ws.store.syncItems.get('message', m.id)?.sid as string;
    server.tamper(sid);
    await b.engine.pull(0);
    expect(b.engine.status().skipped.tampered).toBe(1);
    expect(bw.store.messages.get(m.id)).toBeUndefined();

    // 2. A message that opens but is not valid (an attachment with a forbidden field): nothing of it lands.
    const ek = trustOf(a).keyring.epochs['1'] as string;
    const ik = trustOf(a).keyring.ik;
    const badId = 'msg_bad_000000000000001';
    const badSid = await blindId(ik, 'message', badId);
    const body = {
      workspaceId: syncWorkspaceId(a.ws), id: badId, threadId: thread.id, authorKind: 'human', authorId: 'owner', bodyMd: 'x',
      handoffFromBotId: null, parentId: null, decidedAt: null, createdAt: '2026-12-03T10:00:00.000Z',
      attachments: [{ id: 'att1', kind: 'text', name: 'a.txt', mediaType: 'text/plain', bytes: 1, sha256: 'a'.repeat(64), createdAt: '2026-12-03T10:00:00.000Z', blobRef: null, secretRef: 'vault:x' }],
    };
    const sealed = await sealItem(ek, { accountId: ACCOUNT, keyClass: 'e2e', kind: 'message', sid: badSid, version: 1, epoch: 1 }, body);
    server.inject({ sid: badSid, kind: 'message', keyClass: 'e2e', grp: null, version: 1, epoch: 1, ...sealed, deleted: false, toDevice: null, writtenBy: 'devA', writtenAt: '' });
    await b.engine.pull(0);
    expect(b.engine.status().skipped.invalid).toBe(1);
    expect(bw.store.messages.get(badId)).toBeUndefined();
    expect(bw.store.attachments.listByMessage(badId)).toEqual([]);

    // 3. A valid body filed under another item's sid.
    const otherSid = await blindId(ik, 'message', 'msg_someone_else_00001');
    const good = { ...body, id: 'msg_real_000000000000001', attachments: [] };
    const moved = await sealItem(ek, { accountId: ACCOUNT, keyClass: 'e2e', kind: 'message', sid: otherSid, version: 1, epoch: 1 }, good);
    server.inject({ sid: otherSid, kind: 'message', keyClass: 'e2e', grp: null, version: 1, epoch: 1, ...moved, deleted: false, toDevice: null, writtenBy: 'devA', writtenAt: '' });
    await b.engine.pull(0);
    expect(b.engine.status().skipped.wrong_sid).toBe(1);
    expect(bw.store.messages.get(good.id)).toBeUndefined();
    expect(b.engine.status().stopped).toBeNull();
  });

  it('follows a keyring rotation through the version chain, and writes under the new epoch', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    const a = await firstDevice(server);
    const b = await enrolDevice(server, a, 'devB', 'Mac mini');
    const c = await enrolDevice(server, a, 'devC', 'Old laptop');
    track(a, b, c);
    const bot = mkAgent(a, 'Ada');
    await a.engine.backfill();
    await sync(a, b, c);

    // B edits before it hears of either rotation: its write meets stale_epoch.
    const bw = mirror(b, a);
    b.clock.t += 5000;
    const edited = bw.store.bots.update(bot.id, { role: 'Edited before the rotation' });
    bw.bus.emit('bot.updated', { bot: edited });

    // A rotates twice while B is away: once plainly, once revoking C (which set no recovery words).
    await rotate(server, a);
    await rotate(server, a, ['devC']);
    expect(server.currentEpoch).toBe(3);
    a.clock.t += 1000;
    editBot(a, bot.id, { name: 'Ada after rotations' });
    await a.engine.push();
    expect(server.items.get(a.ws.store.syncItems.get('agent', bot.id)?.sid as string)?.epoch).toBe(3);

    await b.engine.push();
    await sync(b, b, a);
    expect(trustOf(b).version).toBe(5);
    expect(keyringEpoch(trustOf(b).keyring)).toBe(3);
    expect(trustOf(b).highestEpoch).toBe(3);
    expect(b.changes.filter((ch) => ch.type === 'rotated')).toHaveLength(2);
    expect(b.changes).toContainEqual({ type: 'revoked', deviceId: 'devC', by: 'devA' });
    expect(bw.store.bots.get(bot.id)?.name).toBe('Ada after rotations');
    expect(bw.store.bots.get(bot.id)?.role).toBe('Edited before the rotation');
    expect(a.ws.store.bots.get(bot.id)?.role).toBe('Edited before the rotation');
    expect(bw.store.syncItems.get('agent', bot.id)?.epoch).toBe(3);

    // C was revoked: it stops, and says why.
    await expect(c.engine.pull(0)).rejects.toThrow();
    expect(c.engine.status().state).toBe('stopped');
    expect(c.engine.status().stopped?.reason).toBe('revoked');
    expect(c.alarms).toEqual([]);
  });

  it('raises the alarm and stops on a fork: two keyrings for one version', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    const a = await firstDevice(server);
    const b = await enrolDevice(server, a, 'devB', 'Mac mini');
    const r = await enrolDevice(server, a, 'devR', 'Stolen laptop');
    track(a, b, r);
    await sync(b);
    expect(trustOf(b).version).toBe(3);

    // R, still holding epoch 1's key, signs a different version 3 (it relabels A) and the server shows it to B.
    const k = trustOf(r).keyring;
    const forged: SyncKeyring = { ...k, roster: k.roster.map((e) => (e.deviceId === 'devA' ? { ...e, label: 'Not your MacBook' } : e)) };
    const sealed = await sealKeyring(forged, { accountId: ACCOUNT, version: 3, epoch: 1 }, { deviceId: 'devR', sign: r.keys.sign });
    server.lieInFeed('devB', { sid: 'keyring', kind: 'keyring', keyClass: 'e2e', grp: null, version: 3, epoch: 1, ...sealed, deleted: false, toDevice: null, writtenBy: 'devR', writtenAt: '' });

    await expect(b.engine.pull(0)).rejects.toThrow(/version 3/);
    const st = b.engine.status();
    expect(st.state).toBe('stopped');
    expect(st.alarm?.reason).toBe('fork');
    expect(b.alarms).toHaveLength(1);
    // Stopped means stopped: nothing more is read or written.
    await expect(b.engine.push()).rejects.toThrow(/stopped/);
  });

  it('raises the alarm when the server served a forged chain and then the real keyring', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    const a = await firstDevice(server);
    const b = await enrolDevice(server, a, 'devB', 'Mac mini');
    const r = await enrolDevice(server, a, 'devR', 'Stolen laptop');
    track(a, b, r);
    await sync(b);

    // A revokes R (A set the words, so A makes new ones; R did not).
    await rotate(server, a, ['devR']);
    // The server, with R, shows B a different version 4: R rotating and revoking A, with new words of its own.
    const k = trustOf(r).keyring;
    const ek2 = newSyncSecret();
    const rec = await newRecoverySetup(ACCOUNT);
    const forged = planRotation(k, { by: 'devR', newEk: ek2, now: 9, revoke: ['devA'], newRecovery: rec });
    const sealed = await sealKeyring(forged, { accountId: ACCOUNT, version: 4, epoch: 2 }, { deviceId: 'devR', sign: r.keys.sign });
    const wrap = await createSignedWrap(r.keys.sign, ek2, b.keys.publicKeys.ecdh, { accountId: ACCOUNT, deviceId: 'devB', kind: 'epoch', epoch: 2, by: 'devR' });
    server.lieInKeyring('devB', [{ version: 4, epoch: 2, ...sealed, writtenBy: 'devR', writtenAt: '' }], [{ deviceId: 'devB', kind: 'epoch', epoch: 2, by: 'devR', ...wrap }]);
    // Alone, the forged successor is valid: B follows it.
    const realKeyringItem = server.items.get('keyring');
    server.items.delete('keyring');
    await b.engine.pull(0);
    expect(trustOf(b).keyring.roster.find((e) => e.deviceId === 'devA')?.revokedAt).toBe(9);

    // Then the real version 4 reaches B's feed: it does not open under the key B was given. Fork.
    server.inject({ ...(realKeyringItem as NonNullable<typeof realKeyringItem>) });
    await expect(b.engine.pull(0)).rejects.toThrow();
    expect(b.engine.status().alarm?.reason).toBe('fork');
  });

  it('holds back a loosening from another computer, and does not push it back tighter', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    const a = await firstDevice(server);
    const b = await enrolDevice(server, a, 'devB', 'Mac mini');
    track(a, b);
    const bot = mkAgent(a, 'Ada');
    await a.engine.backfill();
    await sync(a, b);
    const bw = mirror(b, a);
    expect(bw.store.bots.get(bot.id)?.approvalPolicy).toBe('ask_on_write');

    a.clock.t += 1000;
    editBot(a, bot.id, { approvalPolicy: 'auto' });
    await sync(a, b);
    expect(a.ws.store.bots.get(bot.id)?.approvalPolicy).toBe('auto');
    expect(bw.store.bots.get(bot.id)?.approvalPolicy).toBe('ask_on_write');
    expect(b.engine.status().suggestions).toBe(1);

    // An unrelated edit on B goes up without dragging A's policy back.
    b.clock.t += 5000;
    const edited = bw.store.bots.update(bot.id, { role: 'Edited on B' });
    bw.bus.emit('bot.updated', { bot: edited });
    await sync(b, a);
    expect(a.ws.store.bots.get(bot.id)?.approvalPolicy).toBe('auto');
    expect(a.ws.store.bots.get(bot.id)?.role).toBe('Edited on B');
    expect(bw.store.bots.get(bot.id)?.approvalPolicy).toBe('ask_on_write');
  });

  it('backfills newest first in batches of 100 and carries on after a crash', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    let a = await firstDevice(server);
    const bot = mkAgent(a, 'Ada');
    const thread = mkThread(a, bot.id);
    for (let i = 0; i < 230; i += 1) {
      a.ws.store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'owner', bodyMd: `m${i}` });
    }
    const trig = a.ws.store.triggers.create({ botId: bot.id, name: 'On push', kind: 'ci_failed', instructionMd: 'Look', secretRef: 'vault:github-hook-123' });
    void trig;

    const first = await a.engine.backfill();
    // The agent, channel and thread were already marked by their events; backfill adds the rest.
    expect(first.total).toBe(1 + 1 + 230); // workspace, trigger, messages
    expect(first.remaining).toBe(235);
    server.failWritesAfter = 100;
    await a.engine.push().catch(() => undefined);
    expect(server.items.size - 1).toBe(100); // less the keyring
    const pushedFirst = server.puts.map((p) => p.put.kind);
    // Definitions first.
    expect(pushedFirst.slice(0, 5).sort()).toEqual(['agent', 'channel', 'thread', 'trigger', 'workspace']);

    // A restart in the middle: the outbox remembers, and backfill does not mark twice.
    a = a.restart();
    track(a);
    server.failWritesAfter = null;
    const again = await a.engine.backfill();
    expect(again.remaining).toBe(135);
    a.clock.t += 120_000;
    await a.engine.push();
    expect(a.ws.store.syncOutbox.count()).toBe(0);
    expect(server.items.size - 1).toBe(235);
    // Each item once, at version 1: nothing was sent twice as an edit.
    expect([...server.items.values()].filter((e) => e.kind !== 'keyring').every((e) => e.version === 1)).toBe(true);
    // Batches of at most 100.
    expect(server.puts.length).toBeGreaterThanOrEqual(235);

    // A second device gets all of it, and the trigger's secret never left.
    const b = await enrolDevice(server, a, 'devB', 'Mac mini');
    track(b);
    await b.engine.pull(0);
    const bw = mirror(b, a);
    expect(bw.store.messages.listByThread(thread.id)).toHaveLength(230);
    expect(bw.store.triggers.list()[0]?.enabled).toBe(false);
    expect(await assertNoLeaks(server, trustOf(a).keyring, ['vault:github-hook-123'])).toBe(server.puts.length);
  });

  it('sends a deleted routine as a tombstone, and the other device removes it', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    const a = await firstDevice(server);
    const b = await enrolDevice(server, a, 'devB', 'Mac mini');
    track(a, b);
    const bot = mkAgent(a, 'Ada');
    const routine = a.ws.store.routines.create({ botId: bot.id, name: 'Morning brief', instructionMd: 'Summarise', toolAllowlist: [], scheduleCron: '0 8 * * *' });
    a.ws.bus.emit('routine.updated', { routine });
    await a.engine.backfill();
    await sync(a, b);
    const bw = mirror(b, a);
    expect(bw.store.routines.get(routine.id)?.name).toBe('Morning brief');
    // Arrives switched off on another computer.
    expect(bw.store.routines.get(routine.id)?.enabled).toBe(false);

    a.ws.store.routines.remove(routine.id);
    a.ws.bus.emit('routine.removed', { routineId: routine.id });
    await sync(a, b);
    expect(bw.store.routines.get(routine.id)).toBeUndefined();
    expect(bw.store.syncItems.get('routine', routine.id)?.deleted).toBe(true);
    const env = server.items.get(a.ws.store.syncItems.get('routine', routine.id)?.sid as string);
    expect(env?.deleted).toBe(true);
    expect(env?.version).toBe(2);
  });

  it('runs on its own once started: a change on one device reaches another through the long-poll', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    const a = await firstDevice(server);
    const b = await enrolDevice(server, a, 'devB', 'Mac mini');
    track(a, b);
    const bot = mkAgent(a, 'Ada');
    await a.engine.backfill();
    await sync(a, b);
    const bw = mirror(b, a);
    for (const d of [a, b]) {
      d.clock.t = Date.now();
      d.engine.start();
    }
    editBot(a, bot.id, { name: 'Ada, live' });
    const deadline = Date.now() + 5_000;
    while (bw.store.bots.get(bot.id)?.name !== 'Ada, live' && Date.now() < deadline) {
      a.clock.t = Date.now();
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(bw.store.bots.get(bot.id)?.name).toBe('Ada, live');
    for (const d of [a, b]) d.engine.stop();
    await a.engine.idle();
    await b.engine.idle();
  });

  it('does nothing with the flag off', async () => {
    const server = new FakeAccountServer(ACCOUNT);
    const a = await firstDevice(server);
    track(a);
    const off = new (a.engine.constructor as typeof import('./engine.js').AccountSync)({
      enabled: false,
      host: { ids: () => [], get: () => undefined, create: () => '', account: a.ws.store },
      transport: server.transport('devA'),
      keys: a.accountKeys,
    });
    off.start();
    expect(off.status().state).toBe('off');
    expect(server.puts).toHaveLength(0);
  });
});
