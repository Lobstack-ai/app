import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Caller } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { LoginVault } from './logins.js';
import { forgetHeldUndos, permissionHandlers } from './rpcPermissions.js';
import type { RpcDeps } from './rpc.js';
import { forgetSecretsForRedaction, openFileVault } from './vault.js';

/*
 * Settings › Permissions › Without asking (approved design, 2026-12-15):
 * every standing yes in one list, "Ask again" takes one back, and Undo puts
 * back exactly what was taken -- by a token the daemon holds, never by what
 * a window says to restore.
 */

const OWNER: Caller = { name: 'Dan', role: 'admin', kind: 'owner' };
let dir: string;
let store: Store;
let logins: LoginVault;
let deps: RpcDeps;
const call = <M extends keyof typeof permissionHandlers>(m: M, p: Parameters<(typeof permissionHandlers)[M]>[0], d: RpcDeps = deps) =>
  permissionHandlers[m](p as never, d) as ReturnType<(typeof permissionHandlers)[M]>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'perms-'));
  forgetSecretsForRedaction();
  forgetHeldUndos();
  store = openStore({ file: ':memory:', workspaceName: 'T' });
  logins = new LoginVault(dir, openFileVault(join(dir, 'vault.json'), { key: randomBytes(32) }), { emit: () => undefined });
  deps = { store, bus: new EventBus(), logins, caller: OWNER } as unknown as RpcDeps;
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function bot(name: string) {
  return store.bots.create({ name, role: '', systemPrompt: '', approvalPolicy: 'ask_on_write' });
}

describe('Without asking', () => {
  it('lists folders, logins and earned permissions across agents, oldest first, with since and uses', async () => {
    const ledger = bot('Ledger');
    const builder = bot('Builder');
    const folder = store.folderGrants.allow(ledger.id, '/Users/dan/Desktop/Q3');
    store.folderGrants.use(ledger.id, '/Users/dan/Desktop/Q3/plan.docx');
    const earned = store.grants.create({ botId: builder.id, fingerprint: 'shell:builtin:pnpm test', actionClass: 'other', label: 'Run `pnpm test` in api-gateway', attendedOnly: true, grantedAt: '2099-01-01T00:00:00.000Z' });
    store.grants.use(earned.id);
    store.grants.use(earned.id);
    const saved = await logins.save(OWNER, { site: 'mail.example.com', username: 'dan@example.com', password: 'Hunter2-correct-horse' });
    logins.allowAgent(saved.id, ledger.id);
    logins.usedAlways(saved.id, ledger.id);

    const list = await call('permissions.standing', {});
    expect(list.map((s) => [s.kind, s.botId, s.uses])).toEqual([
      ['folder', ledger.id, 1],
      ['login', ledger.id, 1],
      ['earned', builder.id, 2],
    ]);
    expect(list[0]).toMatchObject({ id: `folder:${folder.id}`, subject: '/Users/dan/Desktop/Q3', since: folder.createdAt });
    expect(list[1]!.subject).toBe('mail.example.com · dan@example.com');
  });

  it('leaves out an archived agent’s, and an earned permission already taken back', async () => {
    const gone = bot('Gone');
    store.folderGrants.allow(gone.id, '/tmp/x');
    store.bots.archive(gone.id);
    const live = bot('Live');
    const g = store.grants.create({ botId: live.id, fingerprint: 'f', actionClass: 'other', label: 'x', attendedOnly: false });
    store.grants.revoke(g.id, 'failed');
    expect(await call('permissions.standing', {})).toEqual([]);
  });

  it('Ask again takes a folder back, and Undo puts it back as it was', async () => {
    const ledger = bot('Ledger');
    const g = store.folderGrants.allow(ledger.id, '/Users/dan/Desktop/Q3');
    store.folderGrants.use(ledger.id, '/Users/dan/Desktop/Q3/a.txt');
    const before = await call('permissions.standing', {});
    const { removed, undo } = await call('permissions.askAgain', { id: `folder:${g.id}` });
    expect(removed).toEqual(before[0]);
    expect(store.folderGrants.covers(ledger.id, '/Users/dan/Desktop/Q3/a.txt')).toBe(false);
    const back = await call('permissions.undoAskAgain', { undo });
    expect(back).toEqual(before[0]);
    expect(store.folderGrants.covers(ledger.id, '/Users/dan/Desktop/Q3/a.txt')).toBe(true);
    // Once only.
    await expect(async () => call('permissions.undoAskAgain', { undo })).rejects.toThrow(/too late/);
  });

  it('Ask again on an earned permission revokes it; Undo un-revokes it with its uses', async () => {
    const b = bot('Builder');
    const g = store.grants.create({ botId: b.id, fingerprint: 'f', actionClass: 'other', label: 'Run the tests', attendedOnly: true });
    store.grants.use(g.id);
    const { undo } = await call('permissions.askAgain', { id: `earned:${g.id}` });
    expect(store.grants.get(g.id)).toMatchObject({ revokedReason: 'revoked' });
    expect(await call('permissions.standing', {})).toEqual([]);
    const back = await call('permissions.undoAskAgain', { undo });
    expect(back).toMatchObject({ id: `earned:${g.id}`, uses: 1 });
    expect(store.grants.get(g.id)?.revokedAt).toBeNull();
  });

  it('Ask again on a login makes that agent ask before its next sign-in; Undo keeps its date and count', async () => {
    const b = bot('Scout');
    const saved = await logins.save(OWNER, { site: 'mail.example.com', username: 'dan@example.com', password: 'Hunter2-correct-horse' });
    logins.allowAgent(saved.id, b.id);
    logins.usedAlways(saved.id, b.id);
    const run = { botId: b.id, startedBy: OWNER.name, unattended: false };
    expect(logins.policy(saved.id, run)?.always).toBe(true);
    const [row] = await call('permissions.standing', {});
    const { undo } = await call('permissions.askAgain', { id: row!.id });
    expect(logins.policy(saved.id, run)?.always).toBe(false);
    const back = await call('permissions.undoAskAgain', { undo });
    expect(back).toEqual(row);
    expect(logins.policy(saved.id, run)?.always).toBe(true);
  });

  it('Undo is the taker’s, and nothing a window names can be restored without one', async () => {
    const b = bot('Ledger');
    const g = store.folderGrants.allow(b.id, '/Users/dan/Desktop');
    const { undo } = await call('permissions.askAgain', { id: `folder:${g.id}` });
    const other = { ...deps, caller: { name: 'Sam', role: 'member', kind: 'person' } } as unknown as RpcDeps;
    await expect(async () => call('permissions.undoAskAgain', { undo }, other)).rejects.toThrow(/too late/);
    await expect(async () => call('permissions.undoAskAgain', { undo: 'made-up' })).rejects.toThrow(/too late/);
    await expect(async () => call('permissions.askAgain', { id: 'session:anything' })).rejects.toThrow(/Which permission/);
    await expect(async () => call('permissions.askAgain', { id: 'folder:fgr_nothere' })).rejects.toThrow(/not here/);
  });

  it('an earned permission for a send stays, and says it still asks (2026-12-15)', async () => {
    const b = bot('Scout');
    store.grants.create({ botId: b.id, fingerprint: 'mcp:gmail:gmail.send_message#fp1', actionClass: 'message_send', label: 'Send to dana@acme.com', attendedOnly: false });
    store.grants.create({ botId: b.id, fingerprint: 'shell:builtin:pnpm test', actionClass: 'shell', label: 'Run `pnpm test`', attendedOnly: true });
    store.grants.create({ botId: b.id, fingerprint: 'shell:builtin:rm -rf dist', actionClass: 'delete', label: 'Run `rm -rf dist`', attendedOnly: true });
    const list = await call('permissions.standing', {});
    expect(Object.fromEntries(list.map((s) => [s.subject, s.stillAsks]))).toEqual({
      'Send to dana@acme.com': 'send',
      'Run `pnpm test`': null,
      'Run `rm -rf dist`': 'delete',
    });
  });
});

