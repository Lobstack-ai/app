import type {
  Job, Approval, Bot, Run, RoutineMiss } from '@harness/core';
import type { EventBus } from './bus.js';
import { isFromSync } from './bus.js';
import type { Store } from '@harness/store';
import { log } from './logger.js';

/**
 * Notifications.
 *
 * Phase 3's whole point is that a routine can fire while the laptop is shut --
 * which is only useful if the one state that needs a human can reach one. That
 * state is `needs_you`, and nothing else.
 *
 * Deliberately not a push-notification service. A webhook covers ntfy, Slack,
 * Discord, Pushover, Home Assistant and anything else the user already carries
 * on their phone, costs nothing to run, and needs no app store. When there is a
 * real mobile client, it becomes another implementation of this interface.
 */

export interface Notification {
  /** Short line, suitable for a lock screen. */
  title: string;
  body: string;
  /** Deep link back into the workspace, when there is a public URL. */
  url?: string;
  /** `high` buzzes a phone; `low` does not. Only approvals are high. */
  priority: 'high' | 'low';
}

export interface Notifier {
  send(notification: Notification): Promise<void>;
  readonly kind: string;
}

/** The default when nothing is configured: say it once, in the log. */
export function consoleNotifier(): Notifier {
  return {
    kind: 'console',
    async send(n) {
      // The console notifier IS the notification when no webhook is set, so
      // this one stays a plain write rather than a log line.
      console.log(`[notify] ${n.priority === 'high' ? '!' : ' '} ${n.title} — ${n.body}`);
    },
  };
}

/**
 * POST the notification as JSON.
 *
 * The payload carries both a flat shape (`title`, `message`, `priority`) and a
 * `text` field, because that covers the two conventions almost every consumer
 * uses -- ntfy and Pushover read the former, Slack and Discord the latter --
 * without asking the user to configure a template.
 */
export function webhookNotifier(url: string, headers: Record<string, string> = {}): Notifier {
  return {
    kind: 'webhook',
    async send(n) {
      const text = n.url ? `${n.title}\n${n.body}\n${n.url}` : `${n.title}\n${n.body}`;
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify({
            title: n.title,
            message: n.body,
            body: n.body,
            text,
            content: text,
            priority: n.priority === 'high' ? 5 : 2,
            tags: n.priority === 'high' ? ['warning'] : ['information_source'],
            ...(n.url ? { click: n.url, url: n.url } : {}),
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) {
          log().warn('notify', 'webhook returned a non-2xx status', { status: response.status });
        }
      } catch (err) {
        // A notification that fails must never take a run down with it.
        log().warn('notify', 'webhook failed', { err });
      }
    },
  };
}

export function buildNotifier(opts: {
  webhookUrl?: string;
  webhookHeaders?: Record<string, string>;
}): Notifier {
  if (opts.webhookUrl) return webhookNotifier(opts.webhookUrl, opts.webhookHeaders ?? {});
  return consoleNotifier();
}

/* ------------------------------------------------------------------ */
/* Wiring                                                              */
/* ------------------------------------------------------------------ */

export interface NotifyOptions {
  /** Base URL of the workspace, so a notification can link back to the thread. */
  publicUrl?: string;
  /**
   * Do not send more than one notification per bot inside this window.
   *
   * A bot working through a task can raise several approvals in a minute. Five
   * buzzes for one piece of work trains the user to ignore the sixth, which is
   * the one that mattered.
   */
  coalesceMs?: number;
  /** Also notify when a run fails. Off by default: failures are not urgent. */
  onFailure?: boolean;
}

/**
 * Subscribe the notifier to the events worth waking someone for.
 *
 * Returns an unsubscribe function.
 */
export function attachNotifier(
  bus: EventBus,
  store: Store,
  notifier: Notifier,
  opts: NotifyOptions = {},
): () => void {
  const coalesceMs = opts.coalesceMs ?? 60_000;
  const lastSentByBot = new Map<string, number>();
  let lastMissed = store.routineMisses.listOpen().reduce((n, m) => n + m.occurrences, 0);

  const shouldSend = (botId: string): boolean => {
    const now = Date.now();
    const last = lastSentByBot.get(botId) ?? 0;
    if (now - last < coalesceMs) return false;
    lastSentByBot.set(botId, now);
    return true;
  };

  const threadUrl = (threadId: string): string | undefined =>
    opts.publicUrl ? `${opts.publicUrl.replace(/\/$/, '')}/?thread=${threadId}` : undefined;

  /* One notice per job per state it reaches, however many times it is re-sent. */
  const jobNoticed = new Set<string>();

  return bus.onAny((event, data) => {
    if (isFromSync(data)) return; // Work done on another computer (account sync): not this one's to act on.
    /*
     * Delegated work that needs the person (a plan to approve, a result to
     * review) or that stopped. Not every move: "working" is not news.
     */
    if (event === 'job.updated') {
      const { job } = data as { job: Job };
      const what =
        job.status === 'awaiting_plan'
          ? 'has a plan for you to approve'
          : job.status === 'in_review'
            ? 'finished and is ready for review'
            : job.status === 'failed'
              ? 'stopped before finishing'
              : null;
      if (!what || jobNoticed.has(`${job.id}:${job.status}:${job.updatedAt}`)) return;
      jobNoticed.add(`${job.id}:${job.status}:${job.updatedAt}`);
      const bot: Bot | undefined = store.bots.get(job.ownerBotId);
      const where = job.originThreadId ?? job.threadId;
      void notifier.send({
        title: `${bot?.name ?? 'An agent'} ${what}`,
        body: job.title,
        ...(threadUrl(where) ? { url: threadUrl(where)! } : {}),
        priority: job.status === 'failed' ? 'low' : 'high',
      });
      return;
    }

    if (event === 'approval.requested') {
      const { approval } = data as { approval: Approval };
      if (!shouldSend(approval.botId)) return;
      const bot: Bot | undefined = store.bots.get(approval.botId);
      void notifier.send({
        title: `${bot?.name ?? 'An agent'} needs a decision`,
        body: approval.intention || `${approval.kind} — ${approval.target}`,
        ...(threadUrl(approval.threadId) ? { url: threadUrl(approval.threadId)! } : {}),
        priority: 'high',
      });
      return;
    }

    /*
     * Scheduled times that passed with the computer off or asleep. Only when
     * the count grows: the same event is sent again when one is caught up or
     * dismissed, and that is not news.
     */
    if (event === 'routine.missed') {
      const { misses } = data as { misses: RoutineMiss[] };
      const total = misses.reduce((n, m) => n + m.occurrences, 0);
      const grew = total > lastMissed;
      lastMissed = total;
      if (!grew || misses.length === 0) return;
      const names = misses
        .map((m) => store.routines.get(m.routineId)?.name)
        .filter((n): n is string => Boolean(n))
        .slice(0, 3);
      void notifier.send({
        title: misses.length === 1 ? 'A schedule was missed' : `${misses.length} schedules were missed`,
        body: `${names.join(', ')} did not run while the app was closed or the computer was asleep. Open the app to catch up.`,
        priority: 'low',
      });
      return;
    }

    /*
     * A failure with nobody watching -- a routine on schedule, or a trigger --
     * is reported whatever `onFailure` says: the person was not there to see
     * it, and the job it was meant to do did not happen.
     */
    if (event === 'run.updated') {
      const { run } = data as { run: Run };
      if (run.status !== 'failed' || !run.error) return;
      const unwatched = run.initiator === 'routine' || run.initiator === 'event';
      // A Dry Run a person started is on their screen, and a replay's are the
      // app's own test runs: the report says what happened to them.
      if (run.dryRun && !unwatched) return;
      if (!unwatched && !opts.onFailure) return;
      // Failures are reported once per bot per window and never at high
      // priority: a failed run is waiting patiently, not blocking.
      if (!shouldSend(`fail:${run.botId}`)) return;
      const bot = store.bots.get(run.botId);
      void notifier.send({
        title: `${bot?.name ?? 'An agent'} could not finish`,
        body: run.error.slice(0, 160),
        ...(threadUrl(run.threadId) ? { url: threadUrl(run.threadId)! } : {}),
        priority: 'low',
      });
    }
  });
}
