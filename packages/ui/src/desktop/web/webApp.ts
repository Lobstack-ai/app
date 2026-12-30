import { useSyncExternalStore } from 'react';
import type { WebApp } from '@harness/core';
import { setExtApp } from '../apps.js';
import type { Web } from './useWeb.js';

/**
 * A site in a window of its own: `openWebApp` from the Store, a menu, or
 * anywhere. It gets its own log-in and history, kept apart from the Browser's
 * (server/src/webBrowsers.ts). One window shows one of them at a time.
 */
let now: { app: WebApp; seq: number } | null = null;
const subs = new Set<() => void>();
const say = (): void => subs.forEach((f) => f());

export const useWebApp = (): { app: WebApp; seq: number } | null =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => now,
    () => now,
  );

export function showWebApp(app: WebApp): void {
  now = { app, seq: (now?.seq ?? 0) + 1 };
  setExtApp(app);
  say();
}

/** Keep the site as an app and open its window. False when it can't have one. */
export async function openWebApp(web: Pick<Web, 'ask'>, site: { id?: string; name: string; url: string; icon?: string | null }): Promise<boolean> {
  const r = await web.ask('web.app', { do: 'add', ...site });
  const host = new URL(site.url).host;
  const app = r?.apps.find((a) => (site.id ? a.id === site.id : new URL(a.url).host === host));
  if (app) showWebApp(app);
  return app !== undefined;
}
