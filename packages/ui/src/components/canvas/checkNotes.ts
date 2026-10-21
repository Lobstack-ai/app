import { useSyncExternalStore } from 'react';
import type { HumanCheckNote } from '@harness/core';

/*
 * Human checks a run nobody was watching met and did not wait for
 * (server/src/humanCheck.ts). Shown under Home › Needs you, so the person can
 * pass the check once in that agent's own browser before its next run.
 *
 * The daemon holds the list and sends it whole on every change
 * (`browser.checkNotes`); this window keeps what it last heard.
 */
class CheckNotes {
  #notes: readonly HumanCheckNote[] = [];
  #subs = new Set<() => void>();

  getSnapshot = (): readonly HumanCheckNote[] => this.#notes;

  subscribe = (fn: () => void): (() => void) => {
    this.#subs.add(fn);
    return () => this.#subs.delete(fn);
  };

  set(notes: readonly HumanCheckNote[]): void {
    this.#notes = [...notes];
    for (const fn of this.#subs) fn();
  }

  drop(id: string): void {
    this.set(this.#notes.filter((n) => n.id !== id));
  }
}

export const checkNotes = new CheckNotes();

export function useCheckNotes(): readonly HumanCheckNote[] {
  return useSyncExternalStore(checkNotes.subscribe, checkNotes.getSnapshot, checkNotes.getSnapshot);
}
