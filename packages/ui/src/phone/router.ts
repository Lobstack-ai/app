/**
 * Where the paired phone is, in the address's hash: `#/today`, `#/thread/th_1`.
 *
 * The hash rather than the store's `view`, because the phone's screens are a
 * stack under four tabs. It also makes every screen reachable by address,
 * which is how the pictures are taken and how a notification will open one
 * later (N3). The names the phone used before the approved design still land:
 * `#/home`, `#/approvals` and `#/devices` are Today, Today and Computers.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { queueComposerFill } from '../lib/composerFill.js';
import type { At, Nav, Over } from '../mobile/nav.js';
import { useActions } from '../state/app.js';

export type Route = Exclude<At, { name: 'older' }> | Over | { name: 'login' } | { name: 'lock' };

const PLAIN = new Set(['today', 'agents', 'receipts', 'computers', 'store', 'wallet', 'new', 'login', 'lock']);
const OLD: Record<string, Route> = { home: { name: 'today' }, approvals: { name: 'today' }, library: { name: 'today' }, devices: { name: 'computers' } };

export function parseRoute(hash: string): Route {
  const [name, id] = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (name && id) {
    if (name === 'thread') return { name: 'chat', id };
    if (name === 'agent' || name === 'approval' || name === 'receipt') return { name, id };
  }
  if (name && PLAIN.has(name)) return { name } as Route;
  return (name && OLD[name]) || { name: 'login' };
}

export function href(route: Route): string {
  const name = route.name === 'chat' ? 'thread' : route.name;
  return 'id' in route ? `#/${name}/${encodeURIComponent(route.id)}` : `#/${name}`;
}

export function go(route: Route): void {
  globalThis.location.hash = href(route);
}

const isOver = (r: Route): r is Over => r.name === 'approval' || r.name === 'receipt' || r.name === 'new';
/** The screen a sheet lies over when it was opened by its address. */
const UNDER: Record<Over['name'], At> = { approval: { name: 'today' }, receipt: { name: 'receipts' }, new: { name: 'agents' } };
const TAB = new Set(['today', 'agents', 'receipts', 'computers']);
const PARENT = (at: At): At => (at.name === 'chat' || at.name === 'agent' ? { name: 'agents' } : at.name === 'wallet' ? { name: 'today' } : { name: 'computers' });

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(globalThis.location?.hash ?? ''));
  useEffect(() => {
    const on = (): void => setRoute(parseRoute(globalThis.location.hash));
    globalThis.addEventListener('hashchange', on);
    return () => globalThis.removeEventListener('hashchange', on);
  }, []);
  return route;
}

/** The phone's own way of moving between its screens (mobile/nav.tsx), kept in the address. */
export function useHashNav(route: Route): Nav {
  const actions = useActions();
  /* The screens behind this one, nearest last. A tab starts again. */
  const trail = useRef<At[]>([]);
  const last = useRef<At | null>(null);
  const over = isOver(route) ? route : null;
  const at: At = isOver(route) ? (last.current ?? UNDER[route.name]) : route.name === 'login' || route.name === 'lock' ? { name: 'today' } : route;
  if (!last.current || href(last.current as Route) !== href(at as Route)) {
    if (trail.current.length > 0 && href(trail.current.at(-1)! as Route) === href(at as Route)) trail.current.pop();
    else if (last.current) trail.current.push(last.current);
    if (TAB.has(at.name)) trail.current = [];
    last.current = at;
  }
  const from = trail.current.at(-1) ?? PARENT(at);
  const to = useCallback((next: At): void => (next.name === 'older' ? undefined : go(next)), []);
  return useMemo<Nav>(
    () => ({
      at,
      over,
      from,
      go: to,
      open: (o) => go(o),
      close: () => to(at),
      back: () => to(from),
      talk: async (botId, words) => {
        if (words) queueComposerFill(words);
        await actions.openBot(botId);
        const thread = actions.store.getSnapshot().thread;
        if (thread) go({ name: 'chat', id: thread.id });
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [actions, href(at as Route), over && href(over), from, to],
  );
}
