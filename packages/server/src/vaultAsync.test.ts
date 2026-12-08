import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openStore } from '@harness/store';
import type { Caller } from '@harness/core';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { slowVault } from './__fixtures__/slowVault.js';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { CredentialVault } from './credentials.js';
import { LoginVault } from './logins.js';
import { PaymentService, WALLET_KEY_MISMATCH } from './payments/service.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { serialQueue } from './serial.js';
import { forgetSecretsForRedaction, memoryVault, openFileVault, vaultUpdate, type SecretVault } from './vault.js';

/*
 * THE VAULT'S INTERFACE IS ASYNCHRONOUS (vault hardening, PR V1).
 *
 * Nothing about what is stored, or how, changed. What these tests hold is
 * what the change could have broken:
 *
 *   1  Two writes at once: neither is lost, and the file on disk is a whole
 *      vault at every moment, never half of one.
 *   2  A read during a write sees a whole answer: the value before or the
 *      value after, in the order the calls were made.
 *   3  A write that fails rejects, and leaves the entry as it was.
 *   4  Everything that reads an entry, decides, and writes (a saved login, a
 *      key, a wallet, a connector's sign-in) still does so one at a time,
 *      even on a vault that answers late, as one behind a broker will.
 */

let dir: string;
const key = randomBytes(32);
const vaultFile = (): string => join(dir, 'vault.json');
const openVault = (): SecretVault => openFileVault(vaultFile(), { key });
const onDisk = (): { version: number; entries: Record<string, unknown> } =>
  JSON.parse(readFileSync(vaultFile(), 'utf8')) as { version: number; entries: Record<string, unknown> };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'harness-vault-async-'));
  forgetSecretsForRedaction();
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const KINDS: Array<[string, () => SecretVault]> = [
  ['the file vault', () => openVault()],
  ['the memory vault', () => memoryVault()],
  ['a vault that answers late', () => slowVault(openVault())],
];

describe.each(KINDS)('%s: writes and reads at once', (_name, open) => {
  it('keeps every one of many puts made together', async () => {
    const vault = open();
    const refs = Array.from({ length: 40 }, (_, i) => `con_${i}`);
    await Promise.all(refs.map((ref, i) => vault.put(ref, { token: `value-number-${i}-0000` })));
    for (const [i, ref] of refs.entries()) {
      expect(await vault.get(ref)).toEqual({ token: `value-number-${i}-0000` });
    }
  });

  it('applies puts to one entry in the order they were made: the last one stays', async () => {
    const vault = open();
    await Promise.all(Array.from({ length: 25 }, (_, i) => vault.put('con_same', { token: `value-number-${i}-0000` })));
    expect(await vault.get('con_same')).toEqual({ token: 'value-number-24-0000' });
  });

  it('a get made after a put sees it, whether or not the put was awaited', async () => {
    const vault = open();
    await vault.put('con_a', { token: 'the-first-value-00' });
    const before = vault.get('con_a');
    const writing = vault.put('con_a', { token: 'the-second-value-0' });
    const after = vault.get('con_a');
    // Whole answers, in call order: never a mixture, never an empty entry.
    expect(await before).toEqual({ token: 'the-first-value-00' });
    expect(await after).toEqual({ token: 'the-second-value-0' });
    await writing;
  });

  it('put, remove, put, has, made without waiting, land in that order', async () => {
    const vault = open();
    const calls = [
      vault.put('con_a', { token: 'the-first-value-00' }),
      vault.remove('con_a'),
      vault.has('con_a'),
      vault.put('con_a', { token: 'the-third-value-00' }),
      vault.has('con_a'),
      vault.get('con_a'),
    ] as const;
    const [, , gone, , back, value] = await Promise.all(calls);
    expect(gone).toBe(false);
    expect(back).toBe(true);
    expect(value).toEqual({ token: 'the-third-value-00' });
  });

  it('answers an unknown ref with an empty object, not a rejection', async () => {
    const vault = open();
    expect(await vault.get('con_nobody')).toEqual({});
    expect(await vault.has('con_nobody')).toBe(false);
    await expect(vault.remove('con_nobody')).resolves.toBeUndefined();
  });
});

describe('the vault file while writes are in flight', () => {
  it('is a whole vault after every put, awaited or not, and no temp file is left', async () => {
    const vault = openVault();
    const writes: Array<Promise<void>> = [];
    for (let i = 0; i < 30; i++) {
      writes.push(vault.put(`con_${i}`, { token: `value-number-${i}-0000` }));
      // Not awaited: read the file as another process would, right now.
      const file = onDisk();
      expect(file.version).toBe(1);
      expect(Object.keys(file.entries)).toHaveLength(i + 1);
    }
    await Promise.all(writes);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);

    // What a new daemon reads back is every one of them.
    const again = openVault();
    for (let i = 0; i < 30; i++) expect(await again.get(`con_${i}`)).toEqual({ token: `value-number-${i}-0000` });
  });

  it('two vault objects never leave the file half written, even writing in turn', async () => {
    // One daemon owns the file; this is the nearest thing to a second writer
    // there is today (a test, a CLI). Each write replaces the file whole.
    const a = openVault();
    await a.put('con_a', { token: 'the-first-value-00' });
    const b = openVault();
    for (let i = 0; i < 10; i++) {
      const w = (i % 2 === 0 ? a : b).put(`con_w${i}`, { token: `value-number-${i}-0000` });
      expect(() => onDisk()).not.toThrow();
      await w;
    }
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('a put that fails rejects, changes nothing, and the puts around it still land', async () => {
    const vault = openVault();
    await vault.put('con_a', { token: 'the-first-value-00' });
    const saved = readFileSync(vaultFile(), 'utf8');

    // The file's place taken by a directory: the rename cannot happen.
    rmSync(vaultFile());
    mkdirSync(join(vaultFile(), 'child'), { recursive: true });
    const failed = vault.put('con_a', { token: 'the-second-value-0' });
    const during = vault.get('con_a');
    const alsoFailed = vault.put('con_b', { token: 'another-value-0000' });
    await expect(failed).rejects.toThrow();
    await expect(alsoFailed).rejects.toThrow();
    // Read while the failing write was in flight: the value before it.
    expect(await during).toEqual({ token: 'the-first-value-00' });
    expect(await vault.has('con_b')).toBe(false);

    rmSync(vaultFile(), { recursive: true });
    writeFileSync(vaultFile(), saved);
    await vault.put('con_c', { token: 'a-later-value-0000' });
    const again = openVault();
    expect(await again.get('con_a')).toEqual({ token: 'the-first-value-00' });
    expect(await again.get('con_c')).toEqual({ token: 'a-later-value-0000' });
    expect(await again.has('con_b')).toBe(false);
  });

  it('a failed remove rejects and keeps the entry', async () => {
    const vault = openVault();
    await vault.put('con_a', { token: 'the-first-value-00' });
    rmSync(vaultFile());
    mkdirSync(join(vaultFile(), 'child'), { recursive: true });
    await expect(vault.remove('con_a')).rejects.toThrow();
    expect(await vault.get('con_a')).toEqual({ token: 'the-first-value-00' });
  });
});

describe('one at a time (serial.ts)', () => {
  it('runs tasks in the order they were queued, each after the last has finished', async () => {
    const queue = serialQueue();
    const seen: string[] = [];
    const task = (name: string, ms: number) => async () => {
      seen.push(`${name} starts`);
      await new Promise((r) => setTimeout(r, ms));
      seen.push(`${name} ends`);
      return name;
    };
    const out = await Promise.all([queue(task('a', 20)), queue(task('b', 1)), queue(task('c', 5))]);
    expect(out).toEqual(['a', 'b', 'c']);
    expect(seen).toEqual(['a starts', 'a ends', 'b starts', 'b ends', 'c starts', 'c ends']);
  });

  it('a task that fails fails its own caller; the next still runs', async () => {
    const queue = serialQueue();
    const bad = queue(async () => {
      throw new Error('this one failed');
    });
    const thrown = queue(() => {
      throw new Error('so did this one, before any await');
    });
    const good = queue(async () => 'fine');
    await expect(bad).rejects.toThrow('this one failed');
    await expect(thrown).rejects.toThrow('before any await');
    expect(await good).toBe('fine');
  });
});

describe('read, decide, write, on a vault that answers late', () => {
  it('vaultUpdate: two updates of one entry both land; without it one is lost', async () => {
    const add = (vault: SecretVault, field: string) => async () => {
      const current = await vault.get('con_shared');
      await vault.put('con_shared', { ...current, [field]: `${field}-value-000000` });
    };

    // The hazard, shown: both read the entry before either writes it.
    const unguarded = slowVault(memoryVault());
    await Promise.all([add(unguarded, 'token')(), add(unguarded, 'mcpOAuth')()]);
    expect(Object.keys(await unguarded.get('con_shared'))).toEqual(['mcpOAuth']);

    const vault = slowVault(memoryVault());
    await Promise.all([vaultUpdate(vault, add(vault, 'token')), vaultUpdate(vault, add(vault, 'mcpOAuth'))]);
    expect(await vault.get('con_shared')).toEqual({ token: 'token-value-000000', mcpOAuth: 'mcpOAuth-value-000000' });
  });

  it('vaultUpdate: a failed update does not hold up the next one', async () => {
    const vault = slowVault(memoryVault());
    const first = vaultUpdate(vault, async () => {
      throw new Error('refused');
    });
    const second = vaultUpdate(vault, async () => vault.put('con_a', { token: 'the-first-value-00' }));
    await expect(first).rejects.toThrow('refused');
    await second;
    expect(await vault.get('con_a')).toEqual({ token: 'the-first-value-00' });
  });
});

const OWNER: Caller = { name: 'Brandon', role: 'admin', kind: 'owner' };
const noBus = { emit: () => undefined };
const PASSWORD = 'Hunter2-correct-horse';
const KEY_VALUE = 'sk_test_FAKE_0123456789abcdefNOTREAL';

describe('the vault’s callers, on a vault that answers late', () => {
  it('logins: the same new login saved twice at once is one row, with the later password', async () => {
    const vault = slowVault(openVault());
    const logins = new LoginVault(dir, vault, noBus);
    const [a, b] = await Promise.all([
      logins.save(OWNER, { site: 'example.com', username: 'me', password: PASSWORD }),
      logins.save(OWNER, { site: 'example.com', username: 'me', password: 'a-newer-password-2' }),
    ]);
    expect(b.id).toBe(a.id);
    expect(logins.list(OWNER)).toHaveLength(1);
    expect(await logins.reveal(OWNER, a.id)).toBe('a-newer-password-2');
    // One vault entry, not one per call.
    expect(Object.keys(onDisk().entries)).toEqual([`login:${a.id}`]);
  });

  it('logins: a save and a remove at once leave the list and the vault agreeing', async () => {
    const vault = slowVault(openVault());
    const logins = new LoginVault(dir, vault, noBus);
    const saved = await logins.save(OWNER, { site: 'example.com', username: 'me', password: PASSWORD });
    const [, removed] = await Promise.all([
      logins.save(OWNER, { id: saved.id, site: 'example.com', username: 'me', allowUnattended: true }),
      logins.remove(OWNER, saved.id),
    ]);
    expect(removed).toBe(true);
    expect(logins.list(OWNER)).toEqual([]);
    expect(await logins.secret(saved.id)).toBeNull();
    expect(onDisk().entries).toEqual({});
  });

  it('logins: the secure form sent twice saves once; the second finds no request waiting', async () => {
    const vault = slowVault(openVault());
    const logins = new LoginVault(dir, vault, noBus);
    const waiting = logins.ask({ botId: 'bot_1', runId: 'run_1', threadId: 'th_1', site: 'example.com', reason: 'To sign in.', startedBy: null });
    const [request] = logins.requests();
    const form = { requestId: request!.id, site: 'example.com', username: 'me', password: PASSWORD };
    const [first, second] = await Promise.allSettled([logins.submit(OWNER, form), logins.submit(OWNER, form)]);
    expect(first.status).toBe('fulfilled');
    expect(second.status).toBe('rejected');
    expect(await waiting).toMatchObject({ outcome: 'saved' });
    expect(logins.list(OWNER)).toHaveLength(1);
  });

  it('logins: a vault that fails the write saves nothing, and says so', async () => {
    const vault = slowVault(openVault());
    const logins = new LoginVault(dir, vault, noBus);
    vault.failNext();
    await expect(logins.save(OWNER, { site: 'example.com', username: 'me', password: PASSWORD })).rejects.toThrow(/could not be written/);
    expect(logins.list(OWNER)).toEqual([]);
    // And the queue is not stuck behind the failure.
    await logins.save(OWNER, { site: 'example.com', username: 'me', password: PASSWORD });
    expect(logins.list(OWNER)).toHaveLength(1);
  });

  it('keys: the same new key saved twice at once is one row, with the later value', async () => {
    const vault = slowVault(openVault());
    const c = new CredentialVault(dir, vault, noBus);
    const [a, b] = await Promise.all([
      c.saveSecret(OWNER, { name: 'STRIPE_KEY', value: KEY_VALUE, agents: ['bot_1'] }),
      c.saveSecret(OWNER, { name: 'STRIPE_KEY', value: 'sk_test_FAKE_a_newer_value_00000000' }),
    ]);
    expect(b.id).toBe(a.id);
    expect(c.listSecrets(OWNER)).toHaveLength(1);
    expect(await c.revealSecret(OWNER, a.id)).toBe('sk_test_FAKE_a_newer_value_00000000');
    // The second save named no agents, so it kept the first one's.
    expect(await c.envFor({ botId: 'bot_1', startedBy: null })).toEqual({ STRIPE_KEY: 'sk_test_FAKE_a_newer_value_00000000' });
  });

  it('keys: a command’s environment is the keys granted when it was asked for', async () => {
    const vault = slowVault(openVault());
    const c = new CredentialVault(dir, vault, noBus);
    const one = await c.saveSecret(OWNER, { name: 'ONE_KEY', value: KEY_VALUE, agents: ['bot_1'] });
    await c.saveSecret(OWNER, { name: 'TWO_KEY', value: 'sk_test_FAKE_the_second_key_0000000', agents: ['bot_1'] });
    const env = c.envFor({ botId: 'bot_1', startedBy: null });
    const removing = c.removeSecret(OWNER, one.id);
    // Asked for before the removal, so it is answered as things stood then: both keys, each whole.
    expect(await env).toEqual({ ONE_KEY: KEY_VALUE, TWO_KEY: 'sk_test_FAKE_the_second_key_0000000' });
    await removing;
    expect(await c.envFor({ botId: 'bot_1', startedBy: null })).toEqual({ TWO_KEY: 'sk_test_FAKE_the_second_key_0000000' });
  });

  it('cards: a card’s number is read whole or not at all while it is being changed', async () => {
    const vault = slowVault(openVault());
    const c = new CredentialVault(dir, vault, noBus);
    const card = await c.saveCard(OWNER, { nickname: 'Work', number: '4242 4242 4242 4242', expiry: '12/34', cardholder: 'Pat Q', postcode: '60601' });
    const changing = c.saveCard(OWNER, { id: card.id, nickname: 'Work', number: '5555 5555 5555 4444', expiry: '12/34', cardholder: 'Pat Q', postcode: '60601' });
    const during = await c.cardSecret(card.id);
    await changing;
    expect(['4242424242424242', '5555555555554444']).toContain(during?.number);
    expect((await c.cardSecret(card.id))?.number).toBe('5555555555554444');
    expect(c.listCards(OWNER)).toHaveLength(1);
  });

  it('wallets: two creates at once make one wallet, and the key in the vault is that wallet’s', async () => {
    const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
    const botId = store.bots.create({ name: 'Buyer', role: 'ops', systemPrompt: '', approvalPolicy: 'auto' }).id;
    const vault = slowVault(memoryVault());
    const payments = new PaymentService(store, vault);
    const [a, b] = await Promise.all([payments.create(botId), payments.create(botId)]);
    expect(b.address).toBe(a.address);
    expect(vault.log.filter((l) => l.startsWith('put wallet:'))).toHaveLength(1);
    const account = await payments.account(botId);
    expect(account?.address).toBe(a.address);
    const stored = (await vault.get(`wallet:${botId}:${payments.network.id}`)).privateKey as `0x${string}`;
    expect(privateKeyToAccount(stored).address).toBe(a.address);
  });

  it('wallets: two services on one vault, as the RPC layer makes them, still make one wallet', async () => {
    // `wallet.create` builds a new PaymentService for every call (rpc.ts `paymentsFor`),
    // so the turn has to belong to the vault, not to the object.
    const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
    const botId = store.bots.create({ name: 'Buyer', role: 'ops', systemPrompt: '', approvalPolicy: 'auto' }).id;
    const vault = slowVault(memoryVault());
    const [a, b] = await Promise.all([new PaymentService(store, vault).create(botId), new PaymentService(store, vault).create(botId)]);
    expect(b.address).toBe(a.address);
    expect(vault.log.filter((l) => l.startsWith('put wallet:'))).toHaveLength(1);
    // The address in the database is the address of the key in the vault.
    const payments = new PaymentService(store, vault);
    const stored = (await vault.get(`wallet:${botId}:${payments.network.id}`)).privateKey as `0x${string}`;
    expect(privateKeyToAccount(stored).address).toBe(payments.wallet(botId)?.address);
  });

  it('wallets: the same, through the socket’s own `wallet.create`', async () => {
    const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
    store.workspace.update({ labsPayments: true });
    const botId = store.bots.create({ name: 'Buyer', role: 'ops', systemPrompt: '', approvalPolicy: 'auto' }).id;
    const vault = slowVault(memoryVault());
    const deps = { store, vault } as unknown as RpcDeps;
    const results = await Promise.allSettled([dispatch('wallet.create', { botId }, deps, OWNER), dispatch('wallet.create', { botId }, deps, OWNER)]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(vault.log.filter((l) => l.startsWith('put wallet:'))).toHaveLength(1);
    const payments = new PaymentService(store, vault);
    const stored = (await vault.get(`wallet:${botId}:${payments.network.id}`)).privateKey as `0x${string}`;
    expect(privateKeyToAccount(stored).address).toBe(payments.wallet(botId)?.address);
  }, 30_000);

  it('wallets: an address whose key in the vault is another key is said plainly, and nothing is minted over it', async () => {
    const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
    const botId = store.bots.create({ name: 'Buyer', role: 'ops', systemPrompt: '', approvalPolicy: 'auto' }).id;
    const vault = memoryVault();
    const payments = new PaymentService(store, vault);
    const made = await payments.create(botId);
    const ref = `wallet:${botId}:${payments.network.id}`;
    const other = generatePrivateKey();
    await vault.put(ref, { privateKey: other });
    await expect(payments.create(botId)).rejects.toThrow(WALLET_KEY_MISMATCH);
    // Left exactly as found: the row, and the key that was there.
    expect(payments.wallet(botId)?.address).toBe(made.address);
    expect((await vault.get(ref)).privateKey).toBe(other);
    // A key that is gone is still the other sentence.
    await vault.remove(ref);
    await expect(payments.create(botId)).rejects.toThrow(/key is missing from this computer/);
  });

  it('connectors: two updates at once of a connector with no vault entry make one entry, not two', async () => {
    const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
    const vault = slowVault(memoryVault());
    const deps = { store, vault, bus: new EventBus(), connectors: new ConnectorManager(store, vault) } as unknown as RpcDeps;
    const connector = store.connectors.create({ kind: 'github', label: 'GitHub', transport: 'stdio', config: {}, credentialRef: null });
    await Promise.all([
      dispatch('connector.update', { connectorId: connector.id, secrets: { token: 'ghp_FAKEfirst0000000000000000' } }, deps, OWNER),
      dispatch('connector.update', { connectorId: connector.id, secrets: { token: 'ghp_FAKEsecond000000000000000' } }, deps, OWNER),
    ]);
    const refs = new Set(vault.log.filter((l) => l.startsWith('put ')).map((l) => l.slice(4)));
    expect(refs.size).toBe(1);
    const ref = store.connectors.require(connector.id).credentialRef;
    expect([...refs]).toEqual([ref]);
    expect(await vault.get(ref!)).toEqual({ token: 'ghp_FAKEsecond000000000000000' });
  });

  it('logins: a form skipped while its save is in flight is saved, and the agent is told saved', async () => {
    const vault = slowVault(openVault());
    const logins = new LoginVault(dir, vault, noBus);
    const waiting = logins.ask({ botId: 'bot_1', runId: 'run_1', threadId: 'th_1', site: 'example.com', reason: 'To sign in.', startedBy: null });
    const [request] = logins.requests();
    const saving = logins.submit(OWNER, { requestId: request!.id, site: 'example.com', username: 'me', password: PASSWORD });
    logins.skip(OWNER, request!.id);
    logins.cancel('run_1');
    await saving;
    expect(await waiting).toMatchObject({ outcome: 'saved' });
    expect(logins.list(OWNER)).toHaveLength(1);
    expect(logins.requests()).toEqual([]);
  });

  it('logins: skipped while a save is in flight that then fails: nothing saved, and the agent is told skipped', async () => {
    const vault = slowVault(openVault());
    const logins = new LoginVault(dir, vault, noBus);
    const waiting = logins.ask({ botId: 'bot_1', runId: 'run_1', threadId: 'th_1', site: 'example.com', reason: 'To sign in.', startedBy: null });
    const [request] = logins.requests();
    vault.failNext();
    const saving = logins.submit(OWNER, { requestId: request!.id, site: 'example.com', username: 'me', password: PASSWORD });
    logins.skip(OWNER, request!.id);
    await expect(saving).rejects.toThrow(/could not be written/);
    expect(await waiting).toMatchObject({ outcome: 'skipped' });
    expect(logins.list(OWNER)).toEqual([]);
  });

  it('logins: a save that fails with nobody skipping leaves the form waiting, to be sent again', async () => {
    const vault = slowVault(openVault());
    const logins = new LoginVault(dir, vault, noBus);
    const waiting = logins.ask({ botId: 'bot_1', runId: 'run_1', threadId: 'th_1', site: 'example.com', reason: 'To sign in.', startedBy: null });
    const [request] = logins.requests();
    const form = { requestId: request!.id, site: 'example.com', username: 'me', password: PASSWORD };
    vault.failNext();
    await expect(logins.submit(OWNER, form)).rejects.toThrow(/could not be written/);
    expect(logins.requests()).toHaveLength(1);
    await logins.submit(OWNER, form);
    expect(await waiting).toMatchObject({ outcome: 'saved' });
  });

  it('keys: a form whose run ends while its save is in flight is saved, and the agent is told saved', async () => {
    const vault = slowVault(openVault());
    const c = new CredentialVault(dir, vault, noBus);
    const waiting = c.ask({ kind: 'secret', botId: 'bot_1', runId: 'run_1', threadId: 'th_1', name: 'STRIPE_KEY', reason: 'To list payouts.', whereFrom: null, startedBy: null });
    const [request] = c.requests();
    const saving = c.submit(OWNER, { requestId: request!.id, secret: { name: 'STRIPE_KEY', value: KEY_VALUE } });
    c.skip(OWNER, request!.id);
    c.cancel('run_1');
    expect(await saving).toBe(true);
    expect(await waiting).toMatchObject({ outcome: 'saved' });
    expect(c.listSecrets(OWNER)).toHaveLength(1);
  });

  it('wallets: a vault that fails the write makes no wallet row', async () => {
    const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
    const botId = store.bots.create({ name: 'Buyer', role: 'ops', systemPrompt: '', approvalPolicy: 'auto' }).id;
    const vault = slowVault(memoryVault());
    const payments = new PaymentService(store, vault);
    vault.failNext();
    await expect(payments.create(botId)).rejects.toThrow(/could not be written/);
    expect(payments.wallet(botId)).toBeNull();
    expect(await payments.account(botId)).toBeNull();
    // Asked again, it works: nothing was left half made.
    const w = await payments.create(botId);
    expect((await payments.account(botId))?.address).toBe(w.address);
  });
});
