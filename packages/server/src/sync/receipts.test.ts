/**
 * Shared receipts, the app's half: a link is made, kept, copied again and
 * stopped, and lobstack.ai (a fake, in process) never receives the key, in
 * any URL, header or body.
 */

import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openReceipt, receiptKeyFromFragment, type ReceiptSnapshot } from '@harness/core';
import { afterEach, describe, expect, it } from 'vitest';
import { receiptHandlers } from '../rpcReceipts.js';
import type { RpcDeps } from '../rpc.js';
import { memoryVault } from '../vault.js';
import { ReceiptShares, ReceiptSharingError, receiptLinkStore, type ReceiptTarget } from './receipts.js';

const SHARED = '0b6f3d2e-9a1c-4f5e-8d7b-112233445566';
const KEY = 'lob_app_test_key';

function snapshot(over: Partial<ReceiptSnapshot> = {}): ReceiptSnapshot {
  return {
    v: 1,
    title: 'Monthly budget',
    intro: 'What Ledger did, what it changed, and who said yes.',
    steps: [
      { title: 'Made a spreadsheet', detail: null, failed: false, said: null },
      { title: 'Asked to post it to Finance', detail: null, failed: false, said: { text: 'Approved by Brandon · 2:41 PM', yes: true } },
    ],
    approvals: [{ state: 'granted', by: 'Brandon', at: '2026-12-15T20:41:00.000Z' }],
    agent: 'Ledger · Finance',
    runtime: 'Lobstack',
    changed: '1 new spreadsheet',
    approvalsLine: '1 asked · 1 approved by Brandon',
    cost: '$0.02',
    time: 'Dec 15, 2:41 PM · 14 seconds',
    ranAt: '2026-12-15T20:41:14.000Z',
    workspace: 'Whatever the window said',
    ...over,
  };
}

interface Seen {
  method: string;
  url: string;
  headers: string;
  body: string;
}

/** lobstack.ai's /api/receipts, as far as the app can tell. */
function fakeSite() {
  const rows = new Map<string, { workspaceId: string; iv: string; ciphertext: string }>();
  const seen: Seen[] = [];
  let n = 0;
  let status: number | null = null;
  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? init.body : '';
    seen.push({ method: init?.method ?? 'GET', url, headers: JSON.stringify(init?.headers ?? {}), body });
    if (status !== null) return new Response(JSON.stringify({ error: 'nope' }), { status });
    const u = new URL(url);
    if (init?.method === 'POST' && u.pathname === '/api/receipts') {
      const b = JSON.parse(body) as { workspaceId: string; iv: string; ciphertext: string };
      n += 1;
      const id = `Receipt${String(n).padStart(15, '0')}`;
      rows.set(id, b);
      return Response.json({ id, expiresAt: '2027-01-14T20:41:14.000Z' }, { status: 201 });
    }
    const m = /^\/api\/receipts\/([A-Za-z0-9_-]+)$/.exec(u.pathname);
    if (init?.method === 'DELETE' && m) {
      if (!rows.delete(m[1]!)) return Response.json({ error: 'No such receipt' }, { status: 404 });
      return new Response(null, { status: 204 });
    }
    return Response.json({ error: 'Not found' }, { status: 404 });
  };
  return {
    rows,
    seen,
    fetch: fetchImpl,
    failWith(s: number | null) {
      status = s;
    },
  };
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(now = Date.parse('2026-12-15T21:00:00.000Z')) {
  const dir = mkdtempSync(join(tmpdir(), 'receipts-'));
  dirs.push(dir);
  const site = fakeSite();
  const clock = { now };
  const shares = new ReceiptShares({
    site: () => ({ baseUrl: 'https://lobstack.test', apiKey: KEY }),
    fetch: site.fetch,
    now: () => clock.now,
  });
  const target: ReceiptTarget = { sharedId: SHARED, name: 'Northwind', dir };
  return { dir, site, clock, shares, target };
}

describe('sharing a receipt', () => {
  it('round trips: the link opens what was shared, under the shared workspace name', async () => {
    const { site, shares, target } = setup();
    const view = await shares.share(target, 'run1', snapshot());
    const url = new URL(view.link);
    expect(url.origin).toBe('https://lobstack.test');
    expect(url.pathname).toMatch(/^\/r\/[A-Za-z0-9_-]{22}$/);
    const key = receiptKeyFromFragment(url.hash);
    expect(key).not.toBeNull();
    const row = site.rows.get(url.pathname.slice(3))!;
    expect(row.workspaceId).toBe(SHARED);
    const opened = await openReceipt(row, key!, SHARED);
    expect(opened).toEqual(snapshot({ workspace: 'Northwind' }));
  });

  it('lobstack.ai never receives the key, in a URL, a header or a body', async () => {
    const { site, shares, target } = setup();
    const view = await shares.share(target, 'run1', snapshot());
    await shares.stop(target, 'run1');
    const key = receiptKeyFromFragment(new URL(view.link).hash)!;
    expect(site.seen.map((s) => s.method)).toEqual(['POST', 'DELETE']);
    for (const s of site.seen) {
      expect(s.url).not.toContain(key);
      expect(s.url).not.toContain('#');
      expect(s.headers).not.toContain(key);
      expect(s.body).not.toContain(key);
      expect(s.body).not.toContain('/r/');
    }
    // And no plaintext either: the title is nowhere in what was sent.
    expect(site.seen[0]!.body).not.toContain('Monthly budget');
    expect(Object.keys(JSON.parse(site.seen[0]!.body)).sort()).toEqual(['ciphertext', 'iv', 'workspaceId']);
  });

  it('keeps the link on this computer, mode 0600, and hands the same one back', async () => {
    const { dir, site, shares, target } = setup();
    const first = await shares.share(target, 'run1', snapshot());
    const again = await shares.share(target, 'run1', snapshot());
    expect(again).toEqual(first);
    expect(site.seen.filter((s) => s.method === 'POST')).toHaveLength(1);
    expect(await shares.get(target, 'run1')).toEqual(first);
    const file = join(dir, 'receipt-links.json');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    // No vault here (a test harness): the key is in the file.
    expect(readFileSync(file, 'utf8')).toContain(receiptKeyFromFragment(new URL(first.link).hash)!);
  });

  it('with a vault, the key is in the vault and never in receipt-links.json', async () => {
    const { dir, site, target } = setup();
    const vault = memoryVault();
    const shares = new ReceiptShares({ site: () => ({ baseUrl: 'https://lobstack.test', apiKey: KEY }), fetch: site.fetch, vault, now: () => Date.parse('2026-12-15T21:00:00.000Z') });
    const view = await shares.share(target, 'run1', snapshot());
    const key = receiptKeyFromFragment(new URL(view.link).hash)!;
    const id = new URL(view.link).pathname.slice(3);
    expect(readFileSync(join(dir, 'receipt-links.json'), 'utf8')).not.toContain(key);
    expect(await vault.get(`receipt-link:${id}`)).toEqual({ key });
    // A restart reads the link back whole, key and all.
    const again = new ReceiptShares({ site: () => ({ baseUrl: 'https://lobstack.test', apiKey: KEY }), fetch: site.fetch, vault, now: () => Date.parse('2026-12-15T21:00:00.000Z') });
    expect(await again.get(target, 'run1')).toEqual(view);
    // Stop sharing takes the key out of the vault too.
    await again.stop(target, 'run1');
    expect(await vault.has(`receipt-link:${id}`)).toBe(false);
  });

  it('a vault that cannot be read just now keeps the link, here and on lobstack.ai, and says so', async () => {
    const { site, target } = setup();
    const vault = memoryVault();
    const shares = new ReceiptShares({ site: () => ({ baseUrl: 'https://lobstack.test', apiKey: KEY }), fetch: site.fetch, vault, now: () => Date.parse('2026-12-15T21:00:00.000Z') });
    const view = await shares.share(target, 'run1', snapshot());
    const id = new URL(view.link).pathname.slice(3);
    const posts = site.seen.length;
    // 1. The read throws (a locked keychain, a damaged file).
    const failing = { ...vault, get: async () => { throw new Error('keychain locked'); } };
    const s1 = new ReceiptShares({ site: () => ({ baseUrl: 'https://lobstack.test', apiKey: KEY }), fetch: site.fetch, vault: failing, now: () => Date.parse('2026-12-15T21:00:00.000Z') });
    await expect(s1.get(target, 'run1')).rejects.toThrow(/can't read the key for this receipt's link right now/);
    // 2. The entry is there but this vault's key cannot open it (get answers {}, has answers true).
    const unopenable = { ...vault, get: async () => ({}), has: async () => true };
    const s2 = new ReceiptShares({ site: () => ({ baseUrl: 'https://lobstack.test', apiKey: KEY }), fetch: site.fetch, vault: unopenable, now: () => Date.parse('2026-12-15T21:00:00.000Z') });
    await expect(s2.get(target, 'run1')).rejects.toBeInstanceOf(ReceiptSharingError);
    await expect(s2.share(target, 'run1', snapshot())).rejects.toBeInstanceOf(ReceiptSharingError);
    // Nothing was deleted anywhere, and nothing new was made.
    expect(site.seen.length).toBe(posts);
    expect(site.rows.has(id)).toBe(true);
    expect(Object.keys(receiptLinkStore(target.dir).load())).toEqual(['run1']);
    expect(await vault.get(`receipt-link:${id}`)).toHaveProperty('key');
    // Once the vault reads again, the same link comes back.
    expect(await shares.get(target, 'run1')).toEqual(view);
  });

  it('forgets a link past its 30 days', async () => {
    const { clock, shares, target } = setup();
    await shares.share(target, 'run1', snapshot());
    clock.now = Date.parse('2027-01-14T20:41:15.000Z');
    expect(await shares.get(target, 'run1')).toBeNull();
    expect(receiptLinkStore(target.dir).load()).toEqual({});
  });

  it('a link made for another shared workspace is deleted on lobstack.ai before it is forgotten', async () => {
    const { site, shares, target } = setup();
    await shares.share(target, 'run1', snapshot());
    const other = { ...target, sharedId: '0b6f3d2e-9a1c-4f5e-8d7b-665544332211' };
    // Offline: nothing is forgotten, so the next look can still stop it.
    site.failWith(502);
    expect(await shares.get(other, 'run1')).toBeNull();
    expect(Object.keys(receiptLinkStore(target.dir).load())).toEqual(['run1']);
    expect(site.rows.size).toBe(1);
    site.failWith(null);
    expect(await shares.get(other, 'run1')).toBeNull();
    expect(site.seen.at(-1)!.method).toBe('DELETE');
    expect(site.rows.size).toBe(0);
    expect(receiptLinkStore(target.dir).load()).toEqual({});
  });

  it('a link whose key is gone from the vault is deleted on lobstack.ai before it is forgotten', async () => {
    const { site, target } = setup();
    const vault = memoryVault();
    const shares = new ReceiptShares({ site: () => ({ baseUrl: 'https://lobstack.test', apiKey: KEY }), fetch: site.fetch, vault, now: () => Date.parse('2026-12-15T21:00:00.000Z') });
    const view = await shares.share(target, 'run1', snapshot());
    const id = new URL(view.link).pathname.slice(3);
    await vault.remove(`receipt-link:${id}`);
    expect(await shares.get(target, 'run1')).toBeNull();
    expect(site.seen.at(-1)).toMatchObject({ method: 'DELETE', url: `https://lobstack.test/api/receipts/${id}` });
    expect(site.rows.size).toBe(0);
    expect(receiptLinkStore(target.dir).load()).toEqual({});
  });

  it('stop sharing deletes lobstack.ai\'s copy and forgets the link', async () => {
    const { site, shares, target } = setup();
    await shares.share(target, 'run1', snapshot());
    expect(site.rows.size).toBe(1);
    await shares.stop(target, 'run1');
    expect(site.rows.size).toBe(0);
    expect(await shares.get(target, 'run1')).toBeNull();
    // Already gone there: still forgotten here, without an error.
    await shares.share(target, 'run2', snapshot());
    site.rows.clear();
    await shares.stop(target, 'run2');
    expect(await shares.get(target, 'run2')).toBeNull();
  });

  it('says what lobstack.ai said, in words', async () => {
    const { site, shares, target } = setup();
    site.failWith(503);
    await expect(shares.share(target, 'run1', snapshot())).rejects.toThrow(/not switched on/);
    site.failWith(401);
    await expect(shares.share(target, 'run1', snapshot())).rejects.toBeInstanceOf(ReceiptSharingError);
    site.failWith(404);
    await expect(shares.share(target, 'run1', snapshot())).rejects.toThrow(/no longer shared/);
    expect(await shares.get(target, 'run1')).toBeNull();
  });

  it('needs Log In with Lobstack', async () => {
    const { target } = setup();
    const shares = new ReceiptShares({ site: () => null });
    await expect(shares.share(target, 'run1', snapshot())).rejects.toThrow(/Log In with Lobstack/);
  });
});

describe('the receipt methods', () => {
  const deps = (over: Partial<RpcDeps>): RpcDeps =>
    ({ store: { runs: { get: (id: string) => (id === 'run1' ? { id } : undefined) } }, ...over }) as unknown as RpcDeps;

  it('a workspace that is not shared has no link and cannot make one', async () => {
    expect(await receiptHandlers['receipt.link']({ runId: 'run1' }, deps({}))).toEqual({ share: null });
    await expect(Promise.resolve().then(() => receiptHandlers['receipt.share']({ runId: 'run1', snapshot: snapshot() }, deps({})))).rejects.toThrow(
      /Share this workspace with a team first/,
    );
  });

  it('Stop sharing in a workspace that is not shared is an error, not "done"', async () => {
    await expect(Promise.resolve().then(() => receiptHandlers['receipt.unshare']({ runId: 'run1' }, deps({})))).rejects.toThrow(
      /Share this workspace with a team first/,
    );
  });

  it('only the person who runs the server may read a link, since it carries the key', async () => {
    await expect(
      Promise.resolve().then(() => receiptHandlers['receipt.link']({ runId: 'run1' }, deps({ caller: { kind: 'person', name: 'Maya', role: 'member' } as never }))),
    ).rejects.toThrow(/Only the person who runs this server/);
  });

  it('only the person who runs the server may share', async () => {
    await expect(
      Promise.resolve().then(() =>
        receiptHandlers['receipt.share']({ runId: 'run1', snapshot: snapshot() }, deps({ caller: { kind: 'person', name: 'Maya', role: 'member' } as never })),
      ),
    ).rejects.toThrow(/Only the person who runs this server/);
  });

  it('receipt.link says a vault read failure in words', async () => {
    const receipts = { get: async () => { throw new ReceiptSharingError("This computer can't read the key"); } };
    const sync = { receiptTarget: () => ({ sharedId: SHARED, name: 'Northwind', dir: tmpdir() }), receipts };
    await expect(
      Promise.resolve().then(() => receiptHandlers['receipt.link']({ runId: 'run1' }, deps({ sync: sync as never, workspaces: { activeId: 'ws1' } as never }))),
    ).rejects.toMatchObject({ message: "This computer can't read the key" });
  });

  it('refuses a snapshot carrying a raw tool input', async () => {
    const sync = { receiptTarget: () => ({ sharedId: SHARED, name: 'Northwind', dir: tmpdir() }), receipts: {} };
    await expect(
      Promise.resolve().then(() =>
        receiptHandlers['receipt.share'](
          { runId: 'run1', snapshot: { ...snapshot(), argsJson: '{"path":"/Users/me"}' } as never },
          deps({ sync: sync as never, workspaces: { activeId: 'ws1' } as never }),
        ),
      ),
    ).rejects.toThrow(/does not carry: argsJson/);
  });
});
