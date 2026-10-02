import { useSyncExternalStore } from 'react';
import type { BrowserHelpRequest } from '@harness/core';

/*
 * Bots asking the person to drive (B2): a login wall, a one-time code, a
 * payment page. One request per bot at a time -- a bot whose run is waiting
 * cannot ask twice -- kept here so the browser tab, the tab strip and the
 * listener that opens the tab (HelpRequests.tsx) read one answer.
 *
 * Its own small store, like the canvas's: it belongs to this window. The
 * daemon is the source of truth (`browser.helpRequests` on start, then
 * `browser.help` and `browser.helpEnded`); this is what has been heard.
 */

export class HelpRequests {
  #byBot = new Map<string, BrowserHelpRequest>();
  #snap: readonly BrowserHelpRequest[] = [];
  #subs = new Set<() => void>();

  getSnapshot = (): readonly BrowserHelpRequest[] => this.#snap;

  subscribe = (fn: () => void): (() => void) => {
    this.#subs.add(fn);
    return () => this.#subs.delete(fn);
  };

  #changed(): void {
    this.#snap = [...this.#byBot.values()];
    for (const fn of this.#subs) fn();
  }

  get(botId: string): BrowserHelpRequest | null {
    return this.#byBot.get(botId) ?? null;
  }

  /** A request heard, or heard again (the list on start repeats what an event said). */
  put(request: BrowserHelpRequest, now = Date.now()): boolean {
    if (Date.parse(request.expiresAt) <= now) return false;
    const had = this.#byBot.get(request.botId);
    if (had && had.runId === request.runId && had.at === request.at) return false;
    this.#byBot.set(request.botId, request);
    this.#changed();
    return true;
  }

  /**
   * A request is over: handed back, declined, lapsed or the run stopped. The
   * run is checked so a late "ended" for an old request cannot clear a newer
   * one from the same bot.
   */
  end(botId: string, runId?: string): void {
    const had = this.#byBot.get(botId);
    if (!had || (runId && had.runId !== runId)) return;
    this.#byBot.delete(botId);
    this.#changed();
  }

  /** Drop what has lapsed, in case the daemon's word on it never arrived (a sleeping laptop). */
  expire(now = Date.now()): void {
    let gone = false;
    for (const [botId, r] of this.#byBot) {
      if (Date.parse(r.expiresAt) <= now) {
        this.#byBot.delete(botId);
        gone = true;
      }
    }
    if (gone) this.#changed();
  }

  clear(): void {
    if (this.#byBot.size === 0) return;
    this.#byBot.clear();
    this.#changed();
  }
}

export const browserHelp = new HelpRequests();

/** The request from this bot, while there is one. */
export function useHelpRequest(botId: string): BrowserHelpRequest | null {
  const all = useSyncExternalStore(browserHelp.subscribe, browserHelp.getSnapshot, browserHelp.getSnapshot);
  return all.find((r) => r.botId === botId) ?? null;
}

/** How long the bot keeps waiting, said plainly: "9 min left". */
export function timeLeft(expiresAt: string, now = Date.now()): string {
  const secs = Math.round((Date.parse(expiresAt) - now) / 1000);
  if (!Number.isFinite(secs) || secs <= 0) return 'no longer waiting';
  if (secs < 60) return 'under a minute left';
  const mins = Math.ceil(secs / 60);
  if (mins < 60) return `${mins} min left`;
  const hrs = Math.floor(mins / 60);
  return `${hrs} hr ${mins % 60 ? `${mins % 60} min ` : ''}left`;
}
