/**
 * Install-to-first-answer, for the whole install (core firstAnswer.ts has the
 * definition): what Settings › Updates shows, and the one report, only when
 * the person turned it on.
 *
 * ACROSS WORKSPACES
 *
 * Each workspace database records its own two moments (migration 54). The
 * install's figure is the earliest of each over every workspace on this
 * computer, so a workspace made a month later does not restart the clock and
 * an answer in any of them counts.
 *
 * WHAT IS SENT, AND WHEN
 *
 * Nothing, until the person says yes. The app's promise is that nothing is
 * sent unless you say yes (README, docs/THREAT-MODEL.md, the site's privacy
 * page). The question is asked once, right after the first answer (founder,
 * 2026-11-03: "Ask once, right after."), under that reply: Yes or No, and
 * either answer is final for the question -- it never comes back. Ignoring it
 * is not a yes. Settings › Updates shows the same choice as a switch, which
 * can be changed there until the number has gone. Then, once:
 * `{ step, seconds, platform, version }` (core `firstAnswerReport`) to the
 * product's `funnelUrl`, with no credential, no cookie, no device key and no
 * id. A figure worked out from an older install's history (`backfill`) is
 * never sent: it was not measured.
 *
 * It goes when there is a first answer and the switch is on: at the answer, at
 * the switch, or at the next start if an earlier try did not get through.
 * Never more than once per start, never queued past that, and a failure never
 * reaches the person: it is a count, not their work. Turning the switch off
 * before it has gone means it never goes.
 *
 * `<dataDir>/first-answer.json` keeps the switch and when it went. It is a
 * preference of this computer, not of a workspace, so it is not in any
 * workspace's database and is never synced.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import {
  firstAnswerReport,
  secondsBetween,
  type FirstAnswerView,
  type Milestone,
  type MilestoneKey,
} from '@harness/core';
import type { Store as WorkspaceStore } from '@harness/store';
import type { EventBus } from './bus.js';
import { isFromSync } from './bus.js';
import { log } from './logger.js';

interface Prefs {
  share: boolean;
  /** Answered, Yes or No, under the reply or in Settings: never asked again. */
  asked: boolean;
  sentAt: string | null;
}

export interface FirstAnswerOptions {
  /** `<dataDir>/first-answer.json`. Null keeps the switch in memory only (tests). */
  file: string | null;
  /** product.config `funnelUrl`, or null for a build with nowhere to send it. */
  url: string | null;
  version: string;
  /** Every open workspace's store. */
  stores: () => WorkspaceStore[];
  fetch?: typeof fetch;
  platform?: string;
  timeoutMs?: number;
}

function readPrefs(file: string | null): Prefs {
  const none: Prefs = { share: false, asked: false, sentAt: null };
  if (!file) return none;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<Prefs>;
    const share = raw.share === true;
    // A file from before the question: a switch turned on was an answer.
    return { share, asked: raw.asked === true || share, sentAt: typeof raw.sentAt === 'string' ? raw.sentAt : null };
  } catch {
    return none;
  }
}

/** The earliest of one moment over every workspace. */
function earliest(stores: WorkspaceStore[], key: MilestoneKey): Milestone | null {
  let best: Milestone | null = null;
  for (const store of stores) {
    let m: Milestone | undefined;
    try {
      m = store.milestones.get(key);
    } catch {
      continue; // a workspace that is closing
    }
    if (m && (!best || Date.parse(m.at) < Date.parse(best.at))) best = m;
  }
  return best;
}

/** `http://127.0.0.1` for a site under development, else https only. */
export function funnelUrl(fromProduct: string | null | undefined, env = process.env.HARNESS_FUNNEL_URL): string | null {
  const raw = (env ?? '').trim();
  if (raw) {
    if (/^https:\/\/[^\s/]+\/\S*$/.test(raw) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/\S*$/.test(raw)) return raw;
    return null;
  }
  return fromProduct ?? null;
}

export class FirstAnswerService {
  #prefs: Prefs;
  #sending: Promise<void> | null = null;
  /** One try per start: a site that refuses is not asked again until the next. */
  #tried = false;

  constructor(private readonly opts: FirstAnswerOptions) {
    this.#prefs = readPrefs(opts.file);
  }

  view(): FirstAnswerView {
    const stores = this.opts.stores();
    const installed = earliest(stores, 'workspace_created');
    const answered = earliest(stores, 'first_answer');
    return {
      installedAt: installed?.at ?? null,
      firstAnswerAt: answered?.at ?? null,
      seconds: secondsBetween(installed?.at, answered?.at),
      backfilled: installed?.source === 'backfill' || answered?.source === 'backfill',
      firstAnswerMessageId: answered?.ref ?? null,
      share: {
        available: this.opts.url !== null,
        on: this.#prefs.share,
        asked: this.#prefs.asked,
        sentAt: this.#prefs.sentAt,
      },
    };
  }

  /**
   * The answer, from the question under the reply or the switch in Settings.
   * Either way the question is done. Yes sends now if there is something to
   * send; No means it never goes.
   */
  async setShare(on: boolean): Promise<FirstAnswerView> {
    this.#prefs = { ...this.#prefs, share: on, asked: true };
    this.#save();
    if (on) {
      this.#tried = false; // the person just said yes: one more try is theirs
      await this.maybeSend();
    }
    return this.view();
  }

  /**
   * Send it if it is due: switched on, not sent, a live figure. Resolves when
   * the try is over; never throws.
   */
  maybeSend(): Promise<void> {
    if (this.#sending) return this.#sending;
    if (!this.#due()) return Promise.resolve();
    this.#tried = true;
    this.#sending = this.#send().finally(() => {
      this.#sending = null;
    });
    return this.#sending;
  }

  /** Every workspace's finished runs: the moment a first answer can appear. */
  attach(bus: EventBus): () => void {
    return bus.onAny((event, data) => {
      if (isFromSync(data)) return; // Work done on another computer (account sync): not this one's to act on.
      if (event === 'run.updated' && (data as { run?: { status?: string } }).run?.status === 'done') void this.maybeSend();
    });
  }

  #due(): boolean {
    if (!this.opts.url || !this.#prefs.share || this.#prefs.sentAt || this.#tried) return false;
    const v = this.view();
    return v.seconds !== null && !v.backfilled;
  }

  async #send(): Promise<void> {
    const v = this.view();
    if (v.seconds === null || !this.opts.url) return;
    const body = firstAnswerReport({
      seconds: v.seconds,
      platform: this.opts.platform ?? process.platform,
      version: this.opts.version,
    });
    try {
      const res = await (this.opts.fetch ?? fetch)(this.opts.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': `lobstack-app/${body.version}` },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
      });
      if (!res.ok) {
        log().info('first-answer', 'not taken', { status: res.status });
        return;
      }
      // Turned off while it was on its way: it went, and that is what it says.
      this.#prefs = { ...this.#prefs, sentAt: new Date().toISOString() };
      this.#save();
      log().info('first-answer', 'sent', { seconds: body.seconds });
    } catch (err) {
      log().info('first-answer', 'could not be sent', { err: err instanceof Error ? err.name : 'unknown' });
    }
  }

  #save(): void {
    if (!this.opts.file) return;
    try {
      writeFileSync(this.opts.file, `${JSON.stringify(this.#prefs, null, 2)}\n`, { mode: 0o600 });
    } catch (err) {
      log().warn('first-answer', 'could not save the setting', { err });
    }
  }
}
