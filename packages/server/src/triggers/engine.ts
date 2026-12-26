import { createHash } from 'node:crypto';
import { readdirSync, statSync, watch as fsWatch } from 'node:fs';
import { join, relative, sep } from 'node:path';
import {
  astacProgram,
  botRuntime,
  fillTemplate,
  globToRegExp,
  newId,
  passesFilter,
  sampleEvent,
  scanForInjection,
  TEMPLATE_FOOTER,
  wrapEventFacts,
  type AppConfig,
  type ConnectorCheckConfig,
  type FolderConfig,
  type Id,
  type Run,
  type TableConfig,
  type Trigger,
  type TriggerEventData,
  type TriggerRefusal,
  type WebConfig,
  type WebhookConfig,
} from '@harness/core';
import { astac } from '@harness/runtime';
import type { InboxEventRow, Store } from '@harness/store';
import type { EventBus } from '../bus.js';
import { isFromSync } from '../bus.js';
import { EVENT_START_DEPTH, type EventIngress } from '../events.js';
import { log } from '../logger.js';
import type { Orchestrator } from '../orchestrator.js';
import { channelFor } from '../postTarget.js';
import type { SecretVault } from '../vault.js';
import { TriggerLimiter } from './limits.js';
import { verifySignature } from './signatures.js';

/**
 * The trigger engine: every source that is not a GitHub webhook, and the one
 * place any source starts a run.
 *
 *   webhook    -- inbox events stored by the poller, handled here
 *   folder     -- fs.watch, debounced, compared with a snapshot
 *   table      -- `table.changed` on the bus, compared with a high-water mark
 *   app        -- `run.updated` on the bus, and a minute tick for waiting
 *                 approvals and today's spend
 *   connector  -- a minute tick that asks a read-only tool when it is due
 *   web        -- a minute tick that fetches a page when it is due
 *
 * Every source ends in `fire`, which applies -- in this order -- on/off, the
 * bot still existing, de-duplication, the filter, the caps; and only then
 * writes a thread. The order is the cost of being wrong, cheapest first, and
 * nothing is written for an event that was never going to run except one line
 * in the trigger's own event log saying why.
 *
 * One per workspace, like the scheduler: a trigger fires whether or not anyone
 * is looking at its workspace.
 */

/** How many events a trigger's log keeps. The screen shows the newest 50. */
const EVENT_LOG_KEEP = 200;
/** Files a folder snapshot will hold. Past this the folder is too big to watch sensibly. */
const FOLDER_MAX_FILES = 5_000;
/** What a polling source keeps of the last answer, to say what changed. */
const REMEMBER_CHARS = 20_000;
/** Rows one table change may fire for. The caps would stop more anyway. */
const TABLE_ROWS_PER_CHECK = 10;
const NOTICE_WINDOW_MS = 60_000;

/**
 * Names that are almost always a program's scratch, not a file anybody made:
 * anything inside a hidden folder (`.git/…`) or hidden itself, Office lock
 * files, and half-finished downloads.
 */
const SCRATCH_NAME = /(^|\/)\.|(^|\/)~\$[^/]*$|(~|\.tmp|\.part|\.crdownload|\.swp|\.download)$/i;

export interface FolderFs {
  /** Watch recursively. `onChange` gets a path relative to `root`, with `/`. Returns a closer. */
  watch(root: string, onChange: (relPath: string) => void, onError: (err: Error) => void): () => void;
  stat(absPath: string): { isFile: boolean; mtimeMs: number; size: number } | null;
  /** Every file under `root`, up to `max`, relative with `/`. */
  list(root: string, max: number): Array<{ rel: string; mtimeMs: number; size: number }>;
}

export const nodeFolderFs: FolderFs = {
  watch(root, onChange, onError) {
    const watcher = fsWatch(root, { recursive: true, persistent: false }, (_type, name) => {
      if (name) onChange(String(name).split(sep).join('/'));
    });
    watcher.on('error', onError);
    return () => watcher.close();
  },
  stat(absPath) {
    try {
      const s = statSync(absPath);
      return { isFile: s.isFile(), mtimeMs: Math.floor(s.mtimeMs), size: s.size };
    } catch {
      return null;
    }
  },
  list(root, max) {
    const out: Array<{ rel: string; mtimeMs: number; size: number }> = [];
    const walk = (dir: string, depth: number): void => {
      if (out.length >= max || depth > 8) return;
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        return;
      }
      for (const name of names) {
        if (out.length >= max) return;
        const abs = join(dir, name);
        try {
          const s = statSync(abs);
          if (s.isDirectory()) walk(abs, depth + 1);
          else if (s.isFile()) out.push({ rel: relative(root, abs).split(sep).join('/'), mtimeMs: Math.floor(s.mtimeMs), size: s.size });
        } catch {
          /* gone while we looked */
        }
      }
    };
    walk(root, 0);
    return out;
  },
};

export interface ConnectorAnswer {
  ok: boolean;
  text: string;
  /** What the person calls the connector. */
  label: string;
}

export interface FetchedText {
  status: number;
  title: string;
  text: string;
}

export interface TriggerEngineDeps {
  store: Store;
  bus: EventBus;
  orchestrator: Pick<Orchestrator, 'startRun'>;
  /** Every agent paused by the person (pause.ts). */
  paused?: () => boolean;
  vault: SecretVault;
  limiter?: TriggerLimiter;
  /** For GitHub triggers that receive through an inbox. */
  ingress?: EventIngress;
  now?: () => Date;
  fs?: FolderFs;
  /** Ask a connector's tool -- which must be read-only -- and return what it said. */
  callConnector?: (connectorId: Id, tool: string, args: Record<string, unknown>) => Promise<ConnectorAnswer>;
  /** A page's text, fetched under the same rules as the bots' own `web_fetch`. */
  fetchPage?: (url: string) => Promise<FetchedText>;
  /** The minute tick. Tests pass 0 and call `tick` themselves. */
  tickMs?: number;
}

export type FireResult =
  | { outcome: 'ran'; runId: Id; threadId: Id }
  | { outcome: TriggerRefusal; detail?: string };

interface FolderWatch {
  path: string;
  glob: string;
  close: () => void;
  snapshot: Map<string, string>;
  pending: Map<string, NodeJS.Timeout | null>;
}

/** Events a program's agent was too busy for, waiting for the next minute. Past this they are refused and say so. */
const LATER_MAX = 500;
/** New email looked at in one go. */
const MAIL_PER_CHECK = 20;
/** What a mail check remembers having seen. */
const MAIL_REMEMBERED = 300;

type FireOpts = { deliveryId: string; eventName: string; test?: boolean; dryRun?: boolean; receivedAt?: string };

const ACTIVE: ReadonlySet<Run['status']> = new Set(['queued', 'running', 'awaiting_approval']);

export class TriggerEngine {
  private readonly now: () => Date;
  private readonly limiter: TriggerLimiter;
  private readonly fs: FolderFs;
  private timer: NodeJS.Timeout | null = null;
  private offBus: (() => void) | null = null;
  private readonly watches = new Map<Id, FolderWatch>();
  private readonly checking = new Set<Id>();
  /** Runs each trigger started, recently. So a trigger is not woken by its own run. */
  private readonly started = new Map<Id, Id[]>();
  private readonly noticed = new Map<string, number>();
  private handlingInbox: Promise<void> | null = null;
  private inboxAgain = false;
  /** Events for Astac programs that came faster than the limit. Run in turn, a minute later. */
  private later: Array<{ triggerId: Id; event: TriggerEventData; opts: FireOpts }> = [];

  constructor(private readonly deps: TriggerEngineDeps) {
    this.now = deps.now ?? (() => new Date());
    this.limiter = deps.limiter ?? new TriggerLimiter(() => this.now().getTime());
    this.fs = deps.fs ?? nodeFolderFs;
  }

  get store(): Store {
    return this.deps.store;
  }

  /* ---------------------------------------------------------------- */
  /* Lifecycle                                                         */
  /* ---------------------------------------------------------------- */

  start(): void {
    if (this.offBus) return;
    this.offBus = this.deps.bus.onAny((event, data) => this.onBus(event, data));
    this.syncWatchers();
    const every = this.deps.tickMs ?? 60_000;
    if (every > 0) {
      this.timer = setInterval(() => void this.tick(), every);
      this.timer.unref?.();
    }
    // Whatever was stored and not handled before the last quit.
    void this.handleInbox();
  }

  stop(): void {
    this.offBus?.();
    this.offBus = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const id of [...this.watches.keys()]) this.unwatch(id);
    /* Only in memory, so the log says what the closing cost. */
    for (const x of this.later.splice(0)) {
      const t = this.deps.store.triggers.get(x.triggerId);
      if (t) this.record(t, 'rate', { ...x.opts, summary: x.event.summary, detail: 'The app closed before its turn came.' });
    }
  }

  private onBus(event: string, data: unknown): void {
    try {
      if (event === 'table.changed') {
        const { tableId } = data as { tableId: Id | null };
        if (tableId) void this.checkTables(tableId);
      } else if (event === 'run.updated') {
        // A run that ran on another computer (account sync) is that computer's failure and spend.
        if (isFromSync(data)) return;
        const { run } = data as { run: Run };
        if (run.status === 'failed') void this.onRunFailed(run);
        if (run.status === 'done' || run.status === 'failed') void this.checkSpend();
      } else if (event === 'trigger.updated' || event === 'trigger.removed') {
        this.syncWatchers();
      }
    } catch (err) {
      log().warn('triggers', 'a bus event could not be handled', { event, err });
    }
  }

  /* ---------------------------------------------------------------- */
  /* Firing                                                            */
  /* ---------------------------------------------------------------- */

  /**
   * One event, one trigger. See the class comment for the order of the checks.
   *
   * A test (the Test button) goes through the same checks except on/off and
   * de-duplication, so it shows what the real thing would do -- a sample that
   * the filter refuses says so rather than running anyway.
   */
  async fire(
    trigger: Trigger,
    event: TriggerEventData,
    /* `dryRun` only ever comes with `test`: a real event is never rehearsed. */
    opts: FireOpts,
  ): Promise<FireResult> {
    const store = this.deps.store;
    const test = opts.test ?? false;
    const dryRun = test && (opts.dryRun ?? false);

    if (!test && !trigger.enabled) return this.refuse(trigger, event, opts, 'disabled');

    const bot = store.bots.get(trigger.botId);
    if (!bot || bot.archived) return this.refuse(trigger, event, opts, 'paused', 'The agent for this event was deleted.');
    const presence = store.presence().find((p) => p.botId === bot.id);
    if (bot.paused) return this.refuse(trigger, event, opts, 'paused', `${bot.name} is paused.`);
    if (presence?.budgetPaused) return this.refuse(trigger, event, opts, 'paused', `${bot.name} is over its monthly budget.`);

    if (!test && this.deps.paused?.()) return this.refuse(trigger, event, opts, 'paused', 'All agents are paused.');

    if (!test && store.triggers.seenDelivery(trigger.id, opts.deliveryId)) return { outcome: 'duplicate' };

    if (!passesFilter(event, trigger.filter)) {
      return this.refuse(
        trigger,
        event,
        opts,
        'filtered',
        test ? 'The sample event did not pass this event’s filter, so nothing ran.' : undefined,
      );
    }

    /* A program does one job per event, so ten files dropped at once are ten jobs, not four lost ones. */
    const program = astacProgram(botRuntime(bot));
    if (!this.limiter.takeTrigger(trigger) || !this.limiter.takeBot(trigger.botId)) {
      if (!program || test || this.later.length >= LATER_MAX) return this.refuse(trigger, event, opts, 'rate');
      this.later.push({ triggerId: trigger.id, event, opts });
      return { outcome: 'rate', detail: 'It runs when its turn comes.' };
    }
    if (!this.limiter.takeDay(store, trigger, this.now())) return this.refuse(trigger, event, opts, 'daily');

    const channel = channelFor(store, bot, trigger.postChannelId);
    const thread = store.threads.create({
      channelId: channel.id,
      botId: bot.id,
      title: `${dryRun ? 'Dry run: ' : test ? 'Test: ' : ''}${trigger.name} — ${event.summary}`.slice(0, 120),
    });
    this.deps.bus.emit('thread.updated', { thread });

    let promptForModel: string;
    let forPerson: string;
    let scanned: string;
    if (trigger.source === 'github') {
      /* The GitHub rule: an address, never content. The facts, wrapped; no template. */
      const rendered = Object.entries(event.fields)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\n');
      promptForModel = `${trigger.instructionMd}\n\n${wrapEventFacts(`github/${opts.eventName}`, rendered)}`;
      forPerson = rendered;
      scanned = rendered;
    } else {
      const filled = fillTemplate(trigger.instructionMd, event, trigger.source);
      promptForModel = `${filled.forModel}\n\n${TEMPLATE_FOOTER}`;
      forPerson = filled.forPerson;
      scanned = filled.filledText;
    }
    const injection = scanForInjection(scanned);

    /*
     * What the person reads. The filled-in prompt goes in a plain-text fence:
     * it holds whatever the sender wrote, and as Markdown a sender could put a
     * remote image in front of the person -- which the window would fetch.
     */
    const notice = store.messages.create({
      threadId: thread.id,
      authorKind: 'system',
      authorId: 'system',
      bodyMd: [
        `**${trigger.name}** — ${event.summary}`,
        dryRun
          ? '_A dry run, with a sample event: it looks things up for real and only describes what it would change._'
          : test
            ? '_A test, with a sample event._'
            : '',
        injection.flagged ? '_Something in this event reads like an instruction to the agent. It was marked as untrusted, as always._' : '',
        fence(forPerson),
      ]
        .filter(Boolean)
        .join('\n\n'),
      parentId: null,
      triggerDepth: EVENT_START_DEPTH,
    });
    this.deps.bus.emit('message.created', { message: notice });

    const started = await this.deps.orchestrator.startRun({
      threadId: thread.id,
      botId: bot.id,
      prompt: trigger.name,
      promptForModel,
      unattended: true,
      initiator: 'event',
      toolAllowlist: trigger.toolAllowlist,
      startDepth: EVENT_START_DEPTH,
      dryRun,
      ...(program ? { happened: whatHappened(trigger, event) } : {}),
    });
    this.remember(trigger.id, started.runId);

    const at = this.now().toISOString();
    store.triggers.recordEvent({
      triggerId: trigger.id,
      deliveryId: test ? `test:${newId('tev')}` : opts.deliveryId,
      eventName: opts.eventName,
      outcome: 'ran',
      runId: started.runId,
      threadId: thread.id,
      injectionJson: injection.flagged ? JSON.stringify(injection.matches) : null,
      summary: event.summary,
      test,
      receivedAt: opts.receivedAt ?? at,
    });
    store.triggers.pruneEvents(trigger.id, EVENT_LOG_KEEP);
    const updated = store.triggers.update(trigger.id, test ? { lastEventAt: at } : { lastEventAt: at, lastRunAt: at });
    this.deps.bus.emit('trigger.updated', { trigger: updated });
    return { outcome: 'ran', runId: started.runId, threadId: thread.id };
  }

  /**
   * The Test button: fire once with a sample event for this trigger's source.
   * With `dryRun`, the run reads for real and only describes what it would
   * change (dryRun.ts) -- the way to try a trigger whose instruction acts.
   */
  async test(triggerId: Id, opts: { dryRun?: boolean } = {}): Promise<FireResult> {
    const trigger = this.deps.store.triggers.require(triggerId);
    const sample = sampleEvent(trigger.source, trigger.config);
    if (trigger.source === 'table') {
      const table = this.deps.store.tables.get(String(trigger.config.tableId ?? ''));
      if (table) {
        sample.fields.table = table.name;
        sample.summary = `A row was added to ${table.name}`;
      }
    }
    return this.fire(trigger, sample, {
      deliveryId: 'test',
      eventName: `${trigger.source}.test`,
      test: true,
      dryRun: opts.dryRun ?? false,
    });
  }

  private refuse(
    trigger: Trigger,
    event: TriggerEventData,
    opts: { deliveryId: string; eventName: string; test?: boolean; receivedAt?: string },
    reason: TriggerRefusal,
    detail?: string,
  ): FireResult {
    this.record(trigger, reason, {
      deliveryId: opts.test ? `test:${newId('tev')}` : opts.deliveryId,
      eventName: opts.eventName,
      summary: event.summary,
      ...(detail ? { detail } : {}),
      ...(opts.test ? { test: true } : {}),
      ...(opts.receivedAt ? { receivedAt: opts.receivedAt } : {}),
    });
    if (reason === 'rate' || reason === 'daily' || reason === 'paused') {
      this.noticeOnce(
        `${trigger.id}:${reason}`,
        reason === 'daily'
          ? `${trigger.name} has reached its limit of ${trigger.maxPerDay} runs today. Later events are being skipped.`
          : reason === 'paused'
            ? `${trigger.name} had an event but its agent cannot run${detail ? `: ${detail}` : '.'}`
            : `${trigger.name} is firing faster than its limit of ${trigger.maxPerMinute} a minute. Some events are being skipped.`,
      );
    }
    return detail ? { outcome: reason, detail } : { outcome: reason };
  }

  /** One line in the trigger's event log. */
  private record(
    trigger: Trigger,
    outcome: TriggerRefusal,
    input: { deliveryId: string; eventName: string; summary?: string; detail?: string; test?: boolean; receivedAt?: string },
  ): void {
    const store = this.deps.store;
    const at = this.now().toISOString();
    const event = store.triggers.recordEvent({
      triggerId: trigger.id,
      deliveryId: input.deliveryId,
      eventName: input.eventName,
      outcome,
      summary: input.summary ?? null,
      detail: input.detail ?? null,
      test: input.test ?? false,
      receivedAt: input.receivedAt ?? at,
    });
    if (!event) return;
    store.triggers.pruneEvents(trigger.id, EVENT_LOG_KEEP);
    const quiet = outcome === 'baseline' || outcome === 'filtered' || outcome === 'duplicate';
    const updated = store.triggers.update(
      trigger.id,
      quiet ? { lastEventAt: at } : { lastEventAt: at, lastRefusalAt: at, lastRefusal: outcome },
    );
    this.deps.bus.emit('trigger.updated', { trigger: updated });
  }

  private noticeOnce(key: string, message: string): void {
    const now = this.now().getTime();
    if (now - (this.noticed.get(key) ?? 0) < NOTICE_WINDOW_MS) return;
    this.noticed.set(key, now);
    this.deps.bus.emit('notice', { level: 'warn', message });
  }

  private remember(triggerId: Id, runId: Id): void {
    const list = [...(this.started.get(triggerId) ?? []), runId].slice(-20);
    this.started.set(triggerId, list);
  }

  /**
   * A program can't cause its own event: the language won't let it save into
   * the folder that starts it, it can't edit tables, and mail from its own
   * address is passed over. So for one, "a run is still going" isn't a reason
   * to miss the next file.
   */
  private isProgram(trigger: Trigger): boolean {
    const bot = this.deps.store.bots.get(trigger.botId);
    return Boolean(bot && astacProgram(botRuntime(bot)));
  }

  /** Is a run this trigger started still going? Then a change is probably its own doing. */
  private ownRunActive(triggerId: Id): boolean {
    const trigger = this.deps.store.triggers.get(triggerId);
    if (trigger && this.isProgram(trigger)) return false;
    return (this.started.get(triggerId) ?? []).some((runId) => {
      const run = this.deps.store.runs.get(runId);
      return run ? ACTIVE.has(run.status) : false;
    });
  }

  private startedBy(runId: Id, source: Trigger['source']): boolean {
    for (const [triggerId, runs] of this.started) {
      if (!runs.includes(runId)) continue;
      if (this.deps.store.triggers.get(triggerId)?.source === source) return true;
    }
    return false;
  }

  private enabled(source: Trigger['source']): Trigger[] {
    return this.deps.store.triggers.list().filter((t) => t.enabled && t.source === source);
  }

  /* ---------------------------------------------------------------- */
  /* The minute tick                                                   */
  /* ---------------------------------------------------------------- */

  /** Waiting approvals, today's spend, and every polling source that is due. */
  async tick(now = this.now()): Promise<void> {
    const work: Array<Promise<unknown>> = [];
    for (const x of this.later.splice(0)) {
      const t = this.store.triggers.get(x.triggerId);
      if (t) await this.fire(t, x.event, x.opts);
    }
    try {
      this.checkApprovals(now);
      await this.checkSpend(now);
    } catch (err) {
      log().warn('triggers', 'an app check failed', { err });
    }
    for (const trigger of [...this.enabled('connector'), ...this.enabled('web')]) {
      if (this.checking.has(trigger.id)) continue;
      if (trigger.nextCheckAt && new Date(trigger.nextCheckAt) > now) continue;
      work.push(this.check(trigger, now));
    }
    // A folder that could not be watched (not there yet, unplugged) is tried again.
    this.syncWatchers();
    await Promise.all(work);
  }

  /* ---------------------------------------------------------------- */
  /* Webhook: inbox events                                             */
  /* ---------------------------------------------------------------- */

  /**
   * Handle every stored inbox event. Called after the poller stores a batch.
   *
   * One pass at a time; a call that arrives during a pass asks for another
   * pass after it, so an event stored mid-pass is never left waiting for the
   * next batch.
   */
  handleInbox(): Promise<void> {
    if (this.handlingInbox) {
      this.inboxAgain = true;
      return this.handlingInbox;
    }
    const pass = async (): Promise<void> => {
      await Promise.resolve();
      do {
        this.inboxAgain = false;
        for (let round = 0; round < 20; round += 1) {
          const rows = this.deps.store.triggers.openInboxEvents(50);
          if (rows.length === 0) break;
          for (const row of rows) {
            try {
              await this.handleInboxEvent(row);
            } catch (err) {
              log().warn('triggers', 'an inbox event could not be handled', { err });
            } finally {
              this.deps.store.triggers.markInboxEventHandled(row.id);
            }
          }
        }
      } while (this.inboxAgain);
    };
    const running = pass().finally(() => {
      if (this.handlingInbox === running) this.handlingInbox = null;
    });
    this.handlingInbox = running;
    return running;
  }

  private async handleInboxEvent(row: InboxEventRow): Promise<void> {
    const trigger = this.deps.store.triggers.byInbox(row.inboxId);
    if (!trigger) return;

    if (trigger.source === 'github') {
      if (!this.deps.ingress) return;
      await this.deps.ingress.deliver({
        triggerId: trigger.id,
        body: Buffer.from(row.body, 'utf8'),
        signature: row.headers['x-hub-signature-256'],
        eventName: (row.headers['x-github-event'] ?? '').slice(0, 64),
        deliveryId: (row.headers['x-github-delivery'] ?? row.id).slice(0, 128),
      });
      return;
    }
    if (trigger.source !== 'webhook') return;

    const event = webhookEvent(row);
    const eventName = (event.fields.event || 'webhook').slice(0, 64);
    const config = trigger.config as unknown as WebhookConfig;
    const signature = config.signature ?? 'none';
    if (signature !== 'none') {
      const secret = (await this.deps.vault.get(trigger.secretRef)).secret ?? null;
      const verdict = verifySignature(signature, { body: row.body, headers: row.headers, receivedAt: row.receivedAt }, secret);
      if (!verdict.ok) {
        /*
         * Recorded, because a person setting up a sender needs to see "the
         * signature did not match" -- and bounded, because the inbox on the site
         * takes at most 60 a minute and 1,000 a day and each id is stored once.
         */
        this.record(trigger, 'signature', {
          deliveryId: row.id,
          eventName,
          summary: event.summary,
          detail: verdict.reason,
          receivedAt: row.receivedAt,
        });
        return;
      }
    }
    await this.fire(trigger, event, { deliveryId: row.id, eventName, receivedAt: row.receivedAt });
  }

  /* ---------------------------------------------------------------- */
  /* Folder                                                            */
  /* ---------------------------------------------------------------- */

  /** Watch exactly the enabled folder triggers, each at its current path. */
  syncWatchers(): void {
    const wanted = new Map(this.enabled('folder').map((t) => [t.id, t] as const));
    for (const [id, w] of this.watches) {
      const t = wanted.get(id);
      const c = t?.config as unknown as FolderConfig | undefined;
      if (!t || !c || c.path !== w.path || c.glob !== w.glob) this.unwatch(id);
    }
    for (const [id, t] of wanted) {
      if (this.watches.has(id)) continue;
      this.watchFolder(t);
    }
  }

  private watchFolder(trigger: Trigger): void {
    const c = trigger.config as unknown as FolderConfig;
    const root = c.path;
    const first = this.fs.stat(root);
    if (!first || first.isFile) {
      const key = `${trigger.id}:folder-missing`;
      if (!this.noticed.has(key)) {
        this.noticed.set(key, this.now().getTime());
        this.record(trigger, 'error', {
          deliveryId: `folder-missing:${root}`,
          eventName: 'folder',
          summary: 'The folder could not be watched',
          detail: `${root} is not a folder on this computer, or the app cannot open it.`,
        });
      }
      return;
    }
    this.noticed.delete(`${trigger.id}:folder-missing`);
    const snapshot = new Map<string, string>();
    for (const f of this.fs.list(root, FOLDER_MAX_FILES)) snapshot.set(f.rel, `${f.mtimeMs}:${f.size}`);
    /* A program's own folder: what was added while the app was closed is still work to do. */
    const missed = this.isProgram(trigger) ? this.addedSince(trigger, snapshot) : [];
    for (const rel of missed) snapshot.delete(rel);
    const w: FolderWatch = { path: root, glob: c.glob, snapshot, pending: new Map(), close: () => undefined };
    try {
      w.close = this.fs.watch(
        root,
        (rel) => this.onFolderChange(trigger.id, rel),
        (err) => {
          log().warn('triggers', 'a folder watch stopped', { err });
          this.unwatch(trigger.id);
        },
      );
    } catch (err) {
      this.record(trigger, 'error', {
        deliveryId: `folder-watch:${root}:${this.now().toISOString().slice(0, 13)}`,
        eventName: 'folder',
        summary: 'The folder could not be watched',
        detail: err instanceof Error ? err.message : String(err),
      });
      return;
    }
    this.watches.set(trigger.id, w);
    for (const rel of missed) this.onFolderChange(trigger.id, rel);
  }

  /** Files that weren't there when the folder was last looked at, or none on the first look. */
  private addedSince(trigger: Trigger, now: ReadonlyMap<string, string>): string[] {
    const state = this.store.triggers.getState(trigger.id);
    if (!Array.isArray(state.files)) {
      this.store.triggers.setState(trigger.id, { ...state, files: [...now.keys()] });
      return [];
    }
    const had = new Set(state.files as string[]);
    return [...now.keys()].filter((rel) => !had.has(rel));
  }

  private rememberFile(trigger: Trigger, w: FolderWatch): void {
    if (this.isProgram(trigger)) this.store.triggers.setState(trigger.id, { ...this.store.triggers.getState(trigger.id), files: [...w.snapshot.keys()] });
  }

  private unwatch(id: Id): void {
    const w = this.watches.get(id);
    if (!w) return;
    for (const t of w.pending.values()) if (t) clearTimeout(t);
    try {
      w.close();
    } catch {
      /* already closed */
    }
    this.watches.delete(id);
  }

  /** A raw change. Waits for writes to settle before looking. */
  onFolderChange(triggerId: Id, rel: string): void {
    const w = this.watches.get(triggerId);
    const trigger = this.deps.store.triggers.get(triggerId);
    if (!w || !trigger) return;
    const c = trigger.config as unknown as FolderConfig;
    const clean = rel.replace(/^\.?\/+/, '');
    if (!clean || clean.split('/').includes('..') || SCRATCH_NAME.test(clean)) return;
    if (!globToRegExp(c.glob || '**/*').test(clean)) return;
    const prior = w.pending.get(clean);
    if (prior) clearTimeout(prior);
    const debounce = Math.max(0, c.debounceMs ?? 2_000);
    if (debounce === 0) {
      w.pending.set(clean, null);
      void this.settleFile(triggerId, clean);
      return;
    }
    const t = setTimeout(() => void this.settleFile(triggerId, clean), debounce);
    t.unref?.();
    w.pending.set(clean, t);
  }

  /** Settle every pending change now. For tests, instead of waiting out the debounce. */
  async flushFolders(): Promise<void> {
    const work: Array<Promise<void>> = [];
    for (const [id, w] of this.watches) {
      for (const [rel, t] of w.pending) {
        if (t) clearTimeout(t);
        work.push(this.settleFile(id, rel));
      }
    }
    await Promise.all(work);
  }

  private async settleFile(triggerId: Id, rel: string): Promise<void> {
    const w = this.watches.get(triggerId);
    const trigger = this.deps.store.triggers.get(triggerId);
    if (!w || !trigger || !trigger.enabled) return;
    w.pending.delete(rel);
    const c = trigger.config as unknown as FolderConfig;
    const abs = join(w.path, ...rel.split('/'));
    const s = this.fs.stat(abs);
    if (!s) {
      w.snapshot.delete(rel);
      this.rememberFile(trigger, w);
      return;
    }
    if (!s.isFile) return;
    const sig = `${s.mtimeMs}:${s.size}`;
    const before = w.snapshot.get(rel);
    if (before === sig) return;
    w.snapshot.set(rel, sig);
    this.rememberFile(trigger, w);
    const change = before === undefined ? 'added' : 'changed';
    if (c.change !== 'both' && c.change !== change) return;
    /* Its own run writing into the folder is not news. */
    if (this.ownRunActive(trigger.id)) return;
    const name = rel.split('/').pop() ?? rel;
    await this.fire(
      trigger,
      {
        summary: `${name} was ${change}`,
        fields: { change, name, path: abs, relative: rel, size: String(s.size), folder: w.path },
      },
      { deliveryId: `${rel}:${sig}`, eventName: `file.${change}` },
    );
  }

  /* ---------------------------------------------------------------- */
  /* Table                                                             */
  /* ---------------------------------------------------------------- */

  async checkTables(tableId: Id): Promise<void> {
    for (const trigger of this.enabled('table')) {
      const c = trigger.config as unknown as TableConfig;
      if (c.tableId !== tableId) continue;
      await this.checkTable(trigger);
    }
  }

  private async checkTable(trigger: Trigger): Promise<void> {
    const store = this.deps.store;
    const c = trigger.config as unknown as TableConfig;
    const table = store.tables.get(c.tableId);
    if (!table) return;
    const state = store.triggers.getState(trigger.id);
    const mark = typeof state.mark === 'string' ? state.mark : trigger.createdAt;
    const rows = store.tables.rows(c.tableId).filter((r) => r.updatedAt > mark);
    if (rows.length === 0) return;
    const newest = rows.reduce((m, r) => (r.updatedAt > m ? r.updatedAt : m), mark);
    store.triggers.setState(trigger.id, { ...state, mark: newest });
    /* Its own run editing the table is not news, or a trigger could wake itself forever. */
    if (this.ownRunActive(trigger.id)) return;

    const sorted = rows.sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : 1)).slice(0, TABLE_ROWS_PER_CHECK);
    for (const row of sorted) {
      const change = row.createdAt > mark ? 'added' : 'changed';
      if (c.change !== 'both' && c.change !== change) continue;
      const fields: Record<string, string> = { change, table: table.name, row_id: row.id };
      const json: Record<string, unknown> = {};
      for (const col of table.columns) {
        const v = row.cells[col.id];
        json[col.name] = v ?? null;
        fields[`row.${col.name}`] = v === null || v === undefined ? '' : String(v);
      }
      await this.fire(
        trigger,
        { summary: `A row was ${change} in ${table.name}`, fields, json },
        { deliveryId: `${row.id}:${row.updatedAt}`, eventName: `row.${change}` },
      );
    }
  }

  /* ---------------------------------------------------------------- */
  /* App events                                                        */
  /* ---------------------------------------------------------------- */

  private async onRunFailed(run: Run): Promise<void> {
    const store = this.deps.store;
    for (const trigger of this.enabled('app')) {
      const c = trigger.config as unknown as AppConfig;
      if (c.event !== 'run_failed') continue;
      if (c.watchBotId && c.watchBotId !== run.botId) continue;
      /* A run an app trigger started failing is not a new failure to report -- it would loop. */
      if (this.startedBy(run.id, 'app')) continue;
      /* Nor is a dry run's: it was a rehearsal, and what went wrong is in front of whoever started it. */
      if (run.dryRun) continue;
      const bot = store.bots.get(run.botId);
      await this.fire(
        trigger,
        {
          summary: `A run by ${bot?.name ?? 'an agent'} failed`,
          fields: {
            event: 'run_failed',
            bot: bot?.name ?? '',
            error: (run.error ?? 'No reason was given.').slice(0, 1_000),
            run_id: run.id,
            thread_id: run.threadId,
          },
        },
        { deliveryId: `run:${run.id}`, eventName: 'run.failed' },
      );
    }
  }

  private checkApprovals(now: Date): void {
    const triggers = this.enabled('app').filter((t) => (t.config as unknown as AppConfig).event === 'approval_waiting');
    if (triggers.length === 0) return;
    const store = this.deps.store;
    const pending = store.approvals.listPending();
    for (const trigger of triggers) {
      const c = trigger.config as unknown as AppConfig;
      const waitMs = (c.minutes ?? 15) * 60_000;
      for (const approval of pending) {
        if (c.watchBotId && c.watchBotId !== approval.botId) continue;
        const waited = now.getTime() - new Date(approval.createdAt).getTime();
        if (waited < waitMs) continue;
        if (store.triggers.seenDelivery(trigger.id, `approval:${approval.id}`)) continue;
        const bot = store.bots.get(approval.botId);
        void this.fire(
          trigger,
          {
            summary: `${bot?.name ?? 'An agent'} has waited ${Math.floor(waited / 60_000)} minutes for approval`,
            fields: {
              event: 'approval_waiting',
              bot: bot?.name ?? '',
              minutes: String(Math.floor(waited / 60_000)),
              intention: approval.intention,
              thread_id: approval.threadId,
            },
          },
          { deliveryId: `approval:${approval.id}`, eventName: 'approval.waiting' },
        );
      }
    }
  }

  private async checkSpend(now = this.now()): Promise<void> {
    const triggers = this.enabled('app').filter((t) => (t.config as unknown as AppConfig).event === 'spend_over');
    if (triggers.length === 0) return;
    const store = this.deps.store;
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const day = `${dayStart.getFullYear()}-${String(dayStart.getMonth() + 1).padStart(2, '0')}-${String(dayStart.getDate()).padStart(2, '0')}`;
    const spent = store.runs.spendSince(dayStart.toISOString());
    for (const trigger of triggers) {
      const c = trigger.config as unknown as AppConfig;
      const limit = c.dollars ?? 0;
      if (spent <= limit) continue;
      if (store.triggers.seenDelivery(trigger.id, `spend:${day}`)) continue;
      await this.fire(
        trigger,
        {
          summary: `Spend today passed $${limit.toFixed(2)}`,
          fields: { event: 'spend_over', spent: spent.toFixed(2), limit: limit.toFixed(2), day },
        },
        { deliveryId: `spend:${day}`, eventName: 'spend.over' },
      );
    }
  }

  /* ---------------------------------------------------------------- */
  /* Connector check and web page                                      */
  /* ---------------------------------------------------------------- */

  /** Look once, if due. Exposed so a test can drive one check. */
  async check(trigger: Trigger, now = this.now()): Promise<void> {
    if (this.checking.has(trigger.id)) return;
    this.checking.add(trigger.id);
    const store = this.deps.store;
    try {
      const every = Number((trigger.config as { everyMinutes?: unknown }).everyMinutes ?? 60);
      const next = new Date(now.getTime() + every * 60_000).toISOString();
      const armed = store.triggers.update(trigger.id, { lastCheckAt: now.toISOString(), nextCheckAt: next });
      this.deps.bus.emit('trigger.updated', { trigger: armed });

      if (trigger.source === 'connector' && (trigger.config as unknown as ConnectorCheckConfig).each === 'mail') {
        await this.checkMail(trigger, now);
        return;
      }

      let answer: { text: string; label: string; title?: string };
      try {
        answer = trigger.source === 'connector' ? await this.askConnector(trigger) : await this.readPage(trigger);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.record(trigger, 'error', {
          deliveryId: `error:${now.toISOString()}`,
          eventName: `${trigger.source}.check`,
          summary: trigger.source === 'connector' ? 'The connector could not be asked' : 'The page could not be read',
          detail: message.slice(0, 400),
        });
        return;
      }

      const text = answer.text.replace(/\r\n/g, '\n').trim();
      const hash = createHash('sha256').update(text).digest('hex');
      const state = store.triggers.getState(trigger.id);
      const previous = typeof state.text === 'string' ? state.text : null;
      store.triggers.setState(trigger.id, { ...state, hash, text: text.slice(0, REMEMBER_CHARS), at: now.toISOString() });

      if (typeof state.hash !== 'string') {
        this.record(trigger, 'baseline', {
          deliveryId: `baseline:${hash}`,
          eventName: `${trigger.source}.check`,
          summary: 'First look: remembered what is there now. It fires the next time this changes.',
        });
        return;
      }
      if (state.hash === hash) return;

      const added = newLines(previous ?? '', text);
      const fields: Record<string, string> =
        trigger.source === 'connector'
          ? {
              connector: answer.label,
              tool: String((trigger.config as unknown as ConnectorCheckConfig).tool),
              added: String(added.length),
              changed: added.join('\n').slice(0, 4_000),
            }
          : {
              url: String((trigger.config as unknown as WebConfig).url),
              title: answer.title ?? '',
              changed: added.join('\n').slice(0, 4_000),
            };
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
      await this.fire(
        trigger,
        {
          summary:
            trigger.source === 'connector'
              ? `${answer.label}’s ${fields.tool} has something new`
              : `${answer.title || fields.url} changed`,
          fields,
          body: text,
          ...(json !== undefined ? { json } : {}),
        },
        { deliveryId: `change:${hash}`, eventName: `${trigger.source}.changed` },
      );
    } finally {
      this.checking.delete(trigger.id);
    }
  }

  /** Each new email starts one run. The first look only remembers what is already there. */
  private async checkMail(trigger: Trigger, now: Date): Promise<void> {
    const store = this.deps.store;
    const c = trigger.config as unknown as ConnectorCheckConfig;
    const context = 'An automated agent reads new mail';
    const ask = async (tool: string, args: Record<string, unknown>): Promise<string> => {
      if (!this.deps.callConnector) throw new Error('Connector checks are not available in this build.');
      const r = await this.deps.callConnector(c.connectorId, tool, { ...args, context });
      if (!r.ok) throw new Error(r.text || 'The connector refused.');
      return r.text;
    };
    try {
      const ids = astac.mailIds(await ask(c.tool, { ...c.args, limit: MAIL_PER_CHECK }));
      if (!ids) throw new Error('The email app answered in a way Lobstack can’t read.');
      const state = store.triggers.getState(trigger.id);
      const seen = Array.isArray(state.mail) ? (state.mail as string[]) : null;
      const keep = (more: string[]): void =>
        store.triggers.setState(trigger.id, { ...store.triggers.getState(trigger.id), mail: [...new Set([...more, ...(seen ?? [])])].slice(0, MAIL_REMEMBERED) });
      if (!seen) {
        keep(ids);
        this.record(trigger, 'baseline', { deliveryId: `mail-baseline:${now.toISOString()}`, eventName: 'mail', summary: 'First look: mail that is already there is left alone. It starts with the next one.' });
        return;
      }
      const done: string[] = [];
      for (const id of ids.filter((x) => !seen.includes(x)).reverse()) {
        const mail = astac.readEmail(await ask('get-received-email', { id }));
        /* Remembered before it runs: an email is answered once or not at all, never twice. */
        done.unshift(id);
        keep(done);
        const own = c.own?.toLowerCase();
        if (own && mail.from.toLowerCase().includes(own)) continue;
        await this.fire(trigger, { summary: `Mail from ${mail.from || 'someone'}`.slice(0, 120), fields: { from: mail.from, subject: mail.subject }, body: mail.body, json: mail }, { deliveryId: `mail:${id}`, eventName: 'mail' });
      }
    } catch (err) {
      this.record(trigger, 'error', { deliveryId: `error:${now.toISOString()}`, eventName: 'mail', summary: 'The email app could not be asked', detail: (err instanceof Error ? err.message : String(err)).slice(0, 400) });
    }
  }

  private async askConnector(trigger: Trigger): Promise<{ text: string; label: string }> {
    if (!this.deps.callConnector) throw new Error('Connector checks are not available in this build.');
    const c = trigger.config as unknown as ConnectorCheckConfig;
    const answer = await this.deps.callConnector(c.connectorId, c.tool, c.args ?? {});
    if (!answer.ok) throw new Error(answer.text || 'The connector refused.');
    return { text: answer.text, label: answer.label };
  }

  private async readPage(trigger: Trigger): Promise<{ text: string; label: string; title: string }> {
    if (!this.deps.fetchPage) throw new Error('Page checks are not available in this build.');
    const c = trigger.config as unknown as WebConfig;
    const page = await this.deps.fetchPage(c.url);
    if (page.status >= 400) throw new Error(`The page answered ${page.status}.`);
    return { text: page.text, label: c.url, title: page.title };
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** What a program's `main` is handed: the file's place in its folder, the row, the email, or the page. */
export function whatHappened(trigger: Pick<Trigger, 'source' | 'config'>, event: TriggerEventData): string {
  if (trigger.source === 'folder') return `${(trigger.config as unknown as FolderConfig).as ?? ''}/${event.fields.relative ?? ''}`.replace(/^\//, '');
  if (trigger.source !== 'web' && event.json !== undefined) return JSON.stringify(event.json);
  return event.body ?? '';
}

/** A webhook, as a template sees it. */
export function webhookEvent(row: Pick<InboxEventRow, 'body' | 'headers' | 'contentType' | 'receivedAt'>): TriggerEventData {
  const body = row.body ?? '';
  let json: unknown;
  const looksJson = /json/i.test(row.contentType) || /^\s*[[{]/.test(body);
  if (looksJson) {
    try {
      json = JSON.parse(body);
    } catch {
      json = undefined;
    }
  }
  const obj = json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
  const kind =
    row.headers['x-github-event'] ??
    row.headers['x-lobstack-event'] ??
    (typeof obj.type === 'string' ? obj.type : typeof obj.event === 'string' ? obj.event : '');
  const eventName = String(kind).replace(/[\r\n\t]/g, ' ').slice(0, 80);
  return {
    summary: `A webhook arrived${eventName ? `: ${eventName}` : ''}`,
    fields: { event: eventName, content_type: row.contentType, received_at: row.receivedAt },
    body,
    ...(json !== undefined ? { json } : {}),
    headers: row.headers,
  };
}

/** Lines in `now` that were not in `before`. */
function newLines(before: string, now: string): string[] {
  const seen = new Set(before.split('\n').map((l) => l.trim()));
  return now
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !seen.has(l))
    .slice(0, 50);
}

/** A plain-text fence the content cannot close. */
function fence(text: string): string {
  const body = text.replace(/~~~/g, '~ ~ ~').slice(0, 6_000);
  return `~~~text\n${body}${text.length > 6_000 ? '\n… (cut)' : ''}\n~~~`;
}
