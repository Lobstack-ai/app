import { useSyncExternalStore } from 'react';
import type { Id } from '@harness/core';
import type { View } from '../state/store.js';

/**
 * Where you have been this session: ⌘[ and ⌘] walk it, and ⌘K's Recent group
 * reads the tail of it.
 *
 * In memory only. A back stack that survived a relaunch would take you back
 * into a thread from yesterday's session, and "recent" is about the last few
 * minutes -- neither is worth a stored format.
 */

export interface Place {
  /** One per destination: a thread, a channel, or a view kind. */
  key: string;
  view: View;
  label: string;
  hint?: string;
  botId?: Id;
}

/** Forms, not places. You pass through them; you do not go back to them. */
const NOT_RECENT = new Set<View['kind']>(['first_bot', 'new_channel', 'new_workspace']);

export function placeKey(view: View): string {
  switch (view.kind) {
    case 'thread':
      return `thread:${view.threadId}`;
    case 'channel':
      return `channel:${view.channelId}`;
    case 'run':
      return `run:${view.runId}`;
    default:
      return view.kind;
  }
}

const LIMIT = 50;

export class NavHistory {
  #entries: Place[] = [];
  #index = -1;
  #subs = new Set<() => void>();
  #version = 0;

  subscribe = (fn: () => void): (() => void) => {
    this.#subs.add(fn);
    return () => this.#subs.delete(fn);
  };

  getVersion = (): number => this.#version;

  #emit(): void {
    this.#version += 1;
    for (const fn of this.#subs) fn();
  }

  /**
   * The app arrived somewhere.
   *
   * Arriving where the cursor already points -- which is what a back or a
   * forward does once its navigation lands -- only refreshes the label (a
   * thread gets its title after its first reply). Anywhere else is a new visit
   * and, as in a browser, drops whatever was ahead of it.
   */
  visit(place: Place): void {
    const here = this.#entries[this.#index];
    if (here && here.key === place.key) {
      if (here.label !== place.label || here.hint !== place.hint) {
        this.#entries[this.#index] = place;
        this.#emit();
      }
      return;
    }
    this.#entries = [...this.#entries.slice(0, this.#index + 1), place].slice(-LIMIT);
    this.#index = this.#entries.length - 1;
    this.#emit();
  }

  canBack(): boolean {
    return this.#index > 0;
  }

  canForward(): boolean {
    return this.#index < this.#entries.length - 1;
  }

  /** Step the cursor and say where to go. The caller navigates. */
  back(): Place | null {
    if (!this.canBack()) return null;
    this.#index -= 1;
    this.#emit();
    return this.#entries[this.#index] ?? null;
  }

  forward(): Place | null {
    if (!this.canForward()) return null;
    this.#index += 1;
    this.#emit();
    return this.#entries[this.#index] ?? null;
  }

  /**
   * The last `n` distinct places, newest first, not counting where you are.
   * Ordered by visit, not by position in the back stack.
   */
  recent(n = 5, currentKey?: string): Place[] {
    const out: Place[] = [];
    const seen = new Set<string>();
    if (currentKey) seen.add(currentKey);
    for (let i = this.#entries.length - 1; i >= 0 && out.length < n; i -= 1) {
      const p = this.#entries[i]!;
      if (seen.has(p.key) || NOT_RECENT.has(p.view.kind)) continue;
      seen.add(p.key);
      out.push(p);
    }
    return out;
  }

  /** Tests, and a workspace switch: everything here belonged to the old one. */
  clear(): void {
    this.#entries = [];
    this.#index = -1;
    this.#emit();
  }
}

export const navHistory = new NavHistory();

export function useNavHistory(): NavHistory {
  useSyncExternalStore(navHistory.subscribe, navHistory.getVersion, navHistory.getVersion);
  return navHistory;
}
