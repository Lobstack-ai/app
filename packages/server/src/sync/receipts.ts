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
 * The link itself, key and all, is kept here so the person can copy it again
 * or stop sharing: one small file per workspace, `receipt-links.json` beside
 * `shared-items.json`, written whole with mode 0600. It never leaves this
 * computer (account sync carries store rows, not workspace files).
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
import { SharedHttpError, SharedOffline, type SharedSite } from './client.js';

/** One link this computer made, by run id. */
export interface ReceiptLinkRecord {
  /** lobstack.ai's receipt id. */
  id: string;
  /** The whole link, `#k=<key>` included. */
  link: string;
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
    typeof r.link === 'string' &&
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

function view(runId: string, r: ReceiptLinkRecord): ReceiptShareView {
  return { runId, link: r.link, expiresAt: r.expiresAt };
}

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

  /** The live link for a run, or null. A link past its 30 days, or made for another workspace, is forgotten here. */
  get(target: ReceiptTarget, runId: string): ReceiptShareView | null {
    const store = receiptLinkStore(target.dir);
    const links = store.load();
    const rec = links[runId];
    if (!rec) return null;
    if (rec.sharedId !== target.sharedId || Date.parse(rec.expiresAt) <= this.now()) {
      delete links[runId];
      store.save(links);
      return null;
    }
    return view(runId, rec);
  }

  /** The run's link: the one already made, or a new one. */
  async share(target: ReceiptTarget, runId: string, snapshot: ReceiptSnapshot): Promise<ReceiptShareView> {
    const have = this.get(target, runId);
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
      link: receiptLink(site.baseUrl, made.id, sealed.key),
      sharedId: target.sharedId,
      createdAt: new Date(this.now()).toISOString(),
      expiresAt,
    };
    const store = receiptLinkStore(target.dir);
    const links = store.load();
    links[runId] = rec;
    store.save(links);
    return view(runId, rec);
  }

  /** Stop sharing: lobstack.ai deletes its copy, and this computer forgets the link. */
  async stop(target: ReceiptTarget, runId: string): Promise<void> {
    const store = receiptLinkStore(target.dir);
    const links = store.load();
    const rec = links[runId];
    if (!rec) return;
    try {
      await (await this.client()).remove(rec.id);
    } catch (err) {
      // Already gone there (expired, or stopped from another computer): forgetting it here is still right.
      if (!(err instanceof SharedHttpError && err.status === 404)) throw inWords(err);
    }
    delete links[runId];
    store.save(links);
  }
}
