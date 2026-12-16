/**
 * Shared receipts: "Copy link" on a receipt (approved design, 2026-12-15).
 *
 * The receipt is sealed on this computer (`sealReceipt` in core
 * sync/receipt.ts) with a fresh key that goes only into the link's fragment.
 * lobstack.ai is sent the ciphertext, its IV and which shared workspace may
 * read it, and nothing else: never the key, never the link. It hands back an
 * id and when the link stops working (30 days). A signed-in member of that
 * workspace who opens the link gets the ciphertext; the page opens it in the
 * browser with the key from the fragment.
 *
 * The link is kept here so the person can copy it again or stop sharing:
 * which receipt, for which run and workspace, and until when, in one small
 * file per workspace, `receipt-links.json` beside `shared-items.json`. The KEY
 * is not in that file: it is in the daemon's encrypted vault (the same one
 * that holds connector tokens), under `receipt-link:<id>`, because a file's
 * 0600 mode means nothing on Windows. Only a daemon run without a vault (a
 * test harness) keeps the key in the file. None of it leaves this computer
 * (account sync carries store rows, not workspace files or the vault).
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  RECEIPT_ID_RE,
  RECEIPT_SHARE_TTL_MS,
  receiptLink,
  sealReceipt,
  type ReceiptShareView,
  type ReceiptSnapshot,
} from '@harness/core';
import { lobstackDeviceHeaders } from '../device.js';
import type { SecretVault } from '../vault.js';
import { SharedHttpError, SharedOffline, type SharedSite } from './client.js';

/** One link this computer made, by run id. */
export interface ReceiptLinkRecord {
  /** lobstack.ai's receipt id. */
  id: string;
  /** The site the link opens on: `https://www.lobstack.ai`. */
  base: string;
  /** Only without a vault (tests): the key. With one, it is in the vault. */
  key?: string;
  /** The shared workspace it was made for. */
  sharedId: string;
  createdAt: string;
  expiresAt: string;
}

interface ReceiptLinkFile {
  lobstackReceiptLinks: 1;
  links: Record<string, ReceiptLinkRecord>;
}

function isRecord(x: unknown): x is ReceiptLinkRecord {
  if (!x || typeof x !== 'object') return false;
  const r = x as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    RECEIPT_ID_RE.test(r.id) &&
    typeof r.base === 'string' &&
    (r.key === undefined || typeof r.key === 'string') &&
    typeof r.sharedId === 'string' &&
    typeof r.createdAt === 'string' &&
    typeof r.expiresAt === 'string'
  );
}

/** The links file of one workspace. A damaged file reads as no links. */
export function receiptLinkStore(dir: string): {
  load(): Record<string, ReceiptLinkRecord>;
  save(links: Record<string, ReceiptLinkRecord>): void;
} {
  const file = join(dir, 'receipt-links.json');
  return {
    load() {
      if (!existsSync(file)) return {};
      try {
        const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<ReceiptLinkFile>;
        const out: Record<string, ReceiptLinkRecord> = {};
        for (const [runId, rec] of Object.entries(raw.links ?? {})) if (isRecord(rec)) out[runId] = rec;
        return out;
      } catch {
        return {};
      }
    },
    save(links) {
      const body: ReceiptLinkFile = { lobstackReceiptLinks: 1, links };
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
      renameSync(tmp, file);
    },
  };
}

const TIMEOUT_MS = 20_000;

/** The two calls to lobstack.ai. Neither carries the key or the link. */
export class ReceiptClient {
  constructor(
    private readonly site: SharedSite,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call<T>(method: 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.site.baseUrl}/api/receipts${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.site.apiKey}`,
          ...lobstackDeviceHeaders(),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new SharedOffline(err instanceof Error ? err.message : String(err));
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text().catch(() => '');
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      if (res.status >= 500 && res.status !== 503) throw new SharedOffline(`lobstack.ai answered ${res.status}`);
      throw new SharedHttpError(res.status, parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
    }
    return parsed as T;
  }

  create(input: { workspaceId: string; iv: string; ciphertext: string }): Promise<{ id: string; expiresAt: string }> {
    return this.call('POST', '', input);
  }

  remove(id: string): Promise<void> {
    return this.call('DELETE', `/${encodeURIComponent(id)}`);
  }
}

/** Which shared workspace a receipt goes to, and where its links file lives. */
export interface ReceiptTarget {
  sharedId: string;
  name: string;
  dir: string;
}

export interface ReceiptSharesOptions {
  site: () => Promise<SharedSite | null> | SharedSite | null;
  /** Where the keys live. Without one (tests), they stay in receipt-links.json. */
  vault?: SecretVault;
  fetch?: typeof fetch;
  now?: () => number;
}

export class ReceiptSharingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReceiptSharingError';
  }
}

/** lobstack.ai's answers about a receipt, in words. Offline stays offline: the window says "could not be reached". */
function inWords(err: unknown): unknown {
  if (!(err instanceof SharedHttpError)) return err;
  switch (err.status) {
    case 401:
      return new ReceiptSharingError('Log In with Lobstack again to share receipts.');
    case 404:
      return new ReceiptSharingError('This workspace is no longer shared on lobstack.ai, so its receipts cannot be shared.');
    case 413:
      return new ReceiptSharingError('This receipt is too long to share as a link.');
    case 429:
      return new ReceiptSharingError('lobstack.ai asked the app to slow down. Try again in a few minutes.');
    case 503:
      return new ReceiptSharingError('Sharing receipts is not switched on on lobstack.ai yet.');
    default:
      return err;
  }
}

const vaultRef = (id: string): string => `receipt-link:${id}`;

const UNREADABLE =
  "This computer can't read the key for this receipt's link right now. The link still works for your team. Try again in a moment, or use Stop sharing.";

/** Make, read and stop links. One instance per daemon; the target is the workspace on screen. */
export class ReceiptShares {
  constructor(private readonly opts: ReceiptSharesOptions) {}

  private now(): number {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  private async client(): Promise<ReceiptClient> {
    const site = await this.opts.site();
    if (!site) throw new ReceiptSharingError('Sharing a receipt needs Log In with Lobstack. Log In, then try again.');
    return new ReceiptClient(site, this.opts.fetch ?? fetch);
  }

  /**
   * The link's key: `{ key }`, `'unknown'` only when the vault positively says
   * it has no entry for this link, or a ReceiptSharingError when it cannot be
   * read just now (a read error, or an entry this vault's key cannot open).
   * Only `'unknown'` may lead to deleting the link on lobstack.ai: a vault that
   * is locked or failing today must not take away a link teammates are using.
   */
  private async keyOf(rec: ReceiptLinkRecord): Promise<{ key: string } | 'unknown'> {
    if (!this.opts.vault) return rec.key ? { key: rec.key } : 'unknown';
    const ref = vaultRef(rec.id);
    let key: string | undefined;
    let known: boolean;
    try {
      key = (await this.opts.vault.get(ref)).key;
      known = key ? true : await this.opts.vault.has(ref);
    } catch {
      throw new ReceiptSharingError(UNREADABLE);
    }
    if (key) return { key };
    // Present but unopenable (the vault's key is not this one): keep everything.
    if (known) throw new ReceiptSharingError(UNREADABLE);
    return 'unknown';
  }

  private async drop(store: ReturnType<typeof receiptLinkStore>, links: Record<string, ReceiptLinkRecord>, runId: string): Promise<void> {
    const rec = links[runId];
    delete links[runId];
    store.save(links);
    if (rec && this.opts.vault) await this.opts.vault.remove(vaultRef(rec.id));
  }

  /**
   * The live link for a run, or null. A link past its 30 days is forgotten
   * here (lobstack.ai no longer serves it). One made for another workspace, or
   * whose key is gone, is still live there: it is deleted on lobstack.ai
   * first, and forgotten here only once that has worked (or it was already
   * gone), so no link is left open that this computer can no longer stop.
   */
  async get(target: ReceiptTarget, runId: string): Promise<ReceiptShareView | null> {
    const store = receiptLinkStore(target.dir);
    const links = store.load();
    const rec = links[runId];
    if (!rec) return null;
    if (Date.parse(rec.expiresAt) <= this.now()) {
      await this.drop(store, links, runId);
      return null;
    }
    // Another shared workspace, or a key the vault positively does not have: the link can never be
    // copied again from here, so it is deleted on lobstack.ai, then forgotten. A vault read error throws in keyOf.
    const found = rec.sharedId === target.sharedId ? await this.keyOf(rec) : 'unknown';
    if (found === 'unknown') {
      try {
        await this.removeThere(rec.id);
      } catch {
        // Offline or refused: keep the record, so the next look tries again.
        return null;
      }
      await this.drop(store, links, runId);
      return null;
    }
    const key = found.key;
    return { runId, link: receiptLink(rec.base, rec.id, key), expiresAt: rec.expiresAt };
  }

  /** DELETE on lobstack.ai; a 404 (already gone) counts as done. */
  private async removeThere(id: string): Promise<void> {
    try {
      await (await this.client()).remove(id);
    } catch (err) {
      if (!(err instanceof SharedHttpError && err.status === 404)) throw inWords(err);
    }
  }

  /** The run's link: the one already made, or a new one. */
  async share(target: ReceiptTarget, runId: string, snapshot: ReceiptSnapshot): Promise<ReceiptShareView> {
    const have = await this.get(target, runId);
    if (have) return have;
    const site = await this.opts.site();
    if (!site) throw new ReceiptSharingError('Sharing a receipt needs Log In with Lobstack. Log In, then try again.');
    // The page says "Only people in <workspace>": that is the shared workspace's name, whatever the window sent.
    const sealed = await sealReceipt({ ...snapshot, workspace: target.name }, target.sharedId);
    let made: { id: string; expiresAt: string };
    try {
      made = await new ReceiptClient(site, this.opts.fetch ?? fetch).create({
        workspaceId: target.sharedId,
        iv: sealed.iv,
        ciphertext: sealed.ciphertext,
      });
    } catch (err) {
      throw inWords(err);
    }
    if (!made || typeof made.id !== 'string' || !RECEIPT_ID_RE.test(made.id)) {
      throw new ReceiptSharingError('lobstack.ai did not give the receipt a link. Try again in a minute.');
    }
    const expiresAt =
      typeof made.expiresAt === 'string' && !Number.isNaN(Date.parse(made.expiresAt))
        ? made.expiresAt
        : new Date(this.now() + RECEIPT_SHARE_TTL_MS).toISOString();
    const rec: ReceiptLinkRecord = {
      id: made.id,
      base: site.baseUrl,
      sharedId: target.sharedId,
      createdAt: new Date(this.now()).toISOString(),
      expiresAt,
      ...(this.opts.vault ? {} : { key: sealed.key }),
    };
    if (this.opts.vault) await this.opts.vault.put(vaultRef(made.id), { key: sealed.key });
    const store = receiptLinkStore(target.dir);
    const links = store.load();
    links[runId] = rec;
    store.save(links);
    return { runId, link: receiptLink(rec.base, rec.id, sealed.key), expiresAt: rec.expiresAt };
  }

  /** Stop sharing: lobstack.ai deletes its copy, and this computer forgets the link. */
  async stop(target: ReceiptTarget, runId: string): Promise<void> {
    const store = receiptLinkStore(target.dir);
    const links = store.load();
    const rec = links[runId];
    if (!rec) return;
    await this.removeThere(rec.id);
    await this.drop(store, links, runId);
  }
}
