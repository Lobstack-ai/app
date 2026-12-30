import { fetchUrl, htmlToText } from '@harness/browser/web';
import type { Id } from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from '../bus.js';
import type { ConnectorManager } from '../connectors/manager.js';
import { EventIngress } from '../events.js';
import { log } from '../logger.js';
import type { Orchestrator } from '../orchestrator.js';
import type { MaybePromise } from '../serial.js';
import type { SecretVault } from '../vault.js';
import { TriggerEngine, type FetchedText, type FolderFs } from './engine.js';
import { InboxClient, InboxPoller, type InboxEvent, type Stored } from './inbox.js';
import { TriggerLimiter } from './limits.js';
import type { TriggerServiceDeps } from './service.js';
import type { TriggerToolHost } from './tools.js';

/**
 * Triggers, for the whole install.
 *
 * Per workspace: an engine (every source but GitHub), a GitHub ingress, and
 * the limiter they share. For the install: one inbox client and one poller,
 * because the device key from Sign in with Lobstack is the person's and one
 * long-poll collects every inbox they own, whichever workspace it feeds.
 */

export interface TriggerHubOptions {
  vault: SecretVault;
  /** lobstack.ai and the device key, or null when not signed in. Read every time. */
  site: () => MaybePromise<{ origin: string; apiKey: string } | null>;
  userAgent: string;
  /** The daemon's own address for a GitHub hook (server mode), or null. */
  eventUrl: (triggerId: Id) => string | null;
  /** Every agent paused by the person (pause.ts). */
  paused?: () => boolean;
  fetch?: typeof fetch;
  /** Tests: no timers, a fake file system, a fake page. */
  engine?: { tickMs?: number; fs?: FolderFs; fetchPage?: (url: string) => Promise<FetchedText>; now?: () => Date };
  pollerSleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface HubWorkspace {
  id: string;
  store: Store;
  bus: EventBus;
  orchestrator: Orchestrator;
  connectors: ConnectorManager;
}

interface Attached {
  ws: HubWorkspace;
  limiter: TriggerLimiter;
  ingress: EventIngress;
  engine: TriggerEngine;
}

/** A page's text, under the bots' own `web_fetch` rules: public addresses only, capped, timed out. */
export async function fetchPageText(url: string): Promise<FetchedText> {
  const page = await fetchUrl(url);
  const raw = page.body.toString('utf8');
  if (/html/i.test(page.contentType) || /^\s*</.test(raw)) {
    const { title, text } = htmlToText(raw, page.url);
    return { status: page.status, title, text: text.replace(/[ \t]+/g, ' ') };
  }
  return { status: page.status, title: '', text: raw };
}

export class TriggerHub {
  private readonly attached = new Map<string, Attached>();
  readonly poller: InboxPoller;

  constructor(private readonly opts: TriggerHubOptions) {
    this.poller = new InboxPoller({
      client: () => this.inboxClient(),
      wanted: () => this.webhookTriggerCount() > 0,
      store: (event) => this.storeEvent(event),
      handle: () => {
        for (const a of this.attached.values()) void a.engine.handleInbox();
      },
      ...(opts.pollerSleep ? { sleep: opts.pollerSleep } : {}),
    });
  }

  start(): void {
    this.poller.start();
  }

  async stop(): Promise<void> {
    await this.poller.stop();
    for (const a of this.attached.values()) a.engine.stop();
  }

  /** Every engine's minute check, now: the computer has just woken (cloud.ts). */
  lookNow(): void {
    for (const a of this.attached.values()) void a.engine.tick().catch((err: unknown) => log().warn('triggers', 'the check after waking failed', { err }));
    this.poller.poke();
  }

  async inboxClient(): Promise<InboxClient | null> {
    const site = await this.opts.site();
    if (!site?.apiKey) return null;
    return new InboxClient({
      origin: site.origin,
      apiKey: site.apiKey,
      userAgent: this.opts.userAgent,
      ...(this.opts.fetch ? { fetch: this.opts.fetch } : {}),
    });
  }

  /** Enabled triggers that read an inbox, across every workspace. */
  webhookTriggerCount(): number {
    let n = 0;
    for (const a of this.attached.values()) {
      n += a.ws.store.triggers.list().filter((t) => t.enabled && t.inboxId).length;
    }
    return n;
  }

  /** Called per workspace as it opens. Returns the detacher. */
  attach(ws: HubWorkspace): () => void {
    const limiter = new TriggerLimiter();
    const ingress = new EventIngress({
      store: ws.store,
      bus: ws.bus,
      orchestrator: ws.orchestrator,
      secretFor: async (trigger) => (await this.opts.vault.get(trigger.secretRef)).secret ?? null,
      limiter,
      ...(this.opts.paused ? { paused: this.opts.paused } : {}),
    });
    const engine = new TriggerEngine({
      store: ws.store,
      bus: ws.bus,
      orchestrator: ws.orchestrator,
      vault: this.opts.vault,
      limiter,
      ingress,
      ...(this.opts.paused ? { paused: this.opts.paused } : {}),
      callConnector: (connectorId, tool, args) => ws.connectors.callReadOnlyTool(connectorId, tool, args),
      fetchPage: this.opts.engine?.fetchPage ?? fetchPageText,
      ...(this.opts.engine?.tickMs !== undefined ? { tickMs: this.opts.engine.tickMs } : {}),
      ...(this.opts.engine?.fs ? { fs: this.opts.engine.fs } : {}),
      ...(this.opts.engine?.now ? { now: this.opts.engine.now } : {}),
    });
    this.attached.set(ws.id, { ws, limiter, ingress, engine });
    engine.start();
    this.poller.poke();
    return () => {
      engine.stop();
      this.attached.delete(ws.id);
    };
  }

  /** The engine for the workspace that owns this store. */
  engineFor(store: Store): TriggerEngine | undefined {
    for (const a of this.attached.values()) if (a.ws.store === store) return a.engine;
    return undefined;
  }

  /** The GitHub ingress for whichever workspace holds this trigger. */
  ingressFor(triggerId: Id): EventIngress | null {
    for (const a of this.attached.values()) if (a.ws.store.triggers.get(triggerId)) return a.ingress;
    return null;
  }

  service(store: Store, bus: EventBus): TriggerServiceDeps {
    return {
      store,
      bus,
      vault: this.opts.vault,
      inbox: () => this.inboxClient(),
      eventUrl: this.opts.eventUrl,
      changed: () => {
        this.engineFor(store)?.syncWatchers();
        this.poller.poke();
      },
    };
  }

  toolHost(store: Store, bus: EventBus): TriggerToolHost {
    return { service: this.service(store, bus) };
  }

  /** Write an inbox event into the workspace whose trigger reads that inbox. */
  storeEvent(event: InboxEvent): Stored {
    for (const a of this.attached.values()) {
      if (!a.ws.store.triggers.byInbox(event.inbox_id)) continue;
      try {
        const fresh = a.ws.store.triggers.storeInboxEvent({
          id: event.id,
          inboxId: event.inbox_id,
          receivedAt: event.received_at,
          contentType: event.content_type,
          headers: event.headers,
          body: event.body.slice(0, 256 * 1024),
        });
        return fresh ? 'stored' : 'duplicate';
      } catch (err) {
        log().warn('triggers', 'an inbox event could not be stored', { err });
        return 'unknown';
      }
    }
    return 'unknown';
  }

  async status(): Promise<{
    signedIn: boolean;
    polling: boolean;
    webhookTriggers: number;
    lastPollAt: string | null;
    problem: string | null;
  }> {
    const signedIn = (await this.opts.site()) !== null;
    const s = this.poller.status();
    return {
      signedIn,
      polling: s.polling,
      webhookTriggers: this.webhookTriggerCount(),
      lastPollAt: s.lastPollAt,
      problem: s.problem,
    };
  }
}
