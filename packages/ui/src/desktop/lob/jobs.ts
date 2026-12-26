import { useEffect, useSyncExternalStore } from 'react';
import type { Message, Relay } from '@harness/core';
import { useActions, type Actions } from '../../state/app.js';

/** What you asked for stays on Home until it's finished, and until you clear it. */
export type Laid = Message & { relay: Relay };

const CLEARED = 'lob.jobs.cleared';
let list: Laid[] | null = null;
let cleared = new Set<string>(
  ((): string[] => {
    try {
      return JSON.parse(localStorage.getItem(CLEARED) ?? '[]') as string[];
    } catch {
      return [];
    }
  })(),
);
let shown: Laid[] = [];
const heard = new Set<() => void>();
const rank = (m: Laid): number => (m.relay.state === 'held' && m.relay.hold !== 'paused' ? 0 : m.relay.state === 'running' || m.relay.state === 'held' ? 1 : 2);
const say = (): void => {
  shown = (list ?? []).filter((m) => !cleared.has(m.id)).sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt));
  heard.forEach((h) => h());
};

export const jobsAt = {
  put(m: Message): void {
    if (!m.relay) return;
    list = [m as Laid, ...(list ?? []).filter((x) => x.id !== m.id)];
    say();
  },
  clear(ids: readonly string[]): void {
    cleared = new Set([...cleared, ...ids].slice(-300));
    try {
      localStorage.setItem(CLEARED, JSON.stringify([...cleared]));
    } catch {
      /* they come back next time */
    }
    say();
  },
  async read(actions: Actions): Promise<void> {
    const got = await actions.transport.request('relay.list', {}).catch(() => null);
    if (!got) return;
    list = got.jobs.filter((m): m is Laid => Boolean(m.relay));
    say();
  },
};

export function useJobs(): readonly Laid[] {
  const actions = useActions();
  useEffect(() => {
    void jobsAt.read(actions);
    return actions.listen('message.updated', ({ message }) => {
      if (message.relay && (list === null || list.some((x) => x.id === message.id) || message.relay.state === 'running')) jobsAt.put(message);
    });
  }, [actions]);
  return useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    () => shown,
  );
}
