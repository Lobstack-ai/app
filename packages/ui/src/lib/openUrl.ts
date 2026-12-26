import { waitForBridge } from './platform.js';

/**
 * Open a web page in the person's own browser: a pull request, a compare page,
 * a link in a bot's message.
 *
 * In the desktop app a link click inside the webview would navigate the app
 * itself away (or, with `target="_blank"`, do nothing), so the shell opens it
 * -- http and https only, checked there too. In a browser tab it is simply a
 * new tab.
 */
export async function openUrl(url: string): Promise<void> {
  if (!/^https?:\/\/[^\s]+$/i.test(url.trim())) throw new Error('Only http and https links can be opened.');
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke === 'function') {
    await invoke('open_url', { url });
    return;
  }
  globalThis.open?.(url, '_blank', 'noopener,noreferrer');
}

/**
 * Which browser a clicked link opens in (2026-10-08). Lobstack's own, unless
 * the click asked for the person's: ⌘-click on a Mac, Ctrl-click elsewhere,
 * or Shift-click -- the keys that already mean "somewhere else" in a browser.
 */
export type LinkBrowser = 'lobstack' | 'yours';

export function browserFor(e: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }): LinkBrowser {
  const other = Boolean(e.metaKey || e.ctrlKey || e.shiftKey);
  return other === (first() === 'yours') ? 'lobstack' : 'yours';
}
/** The one picked in Settings › Apps and Startup. The keys then mean the other. */
function first(): LinkBrowser {
  try {
    const kept = JSON.parse(globalThis.localStorage?.getItem('harness.apps') ?? '{}') as { web?: string };
    return kept.web === 'yours' ? 'yours' : 'lobstack';
  } catch {
    return 'lobstack';
  }
}

/**
 * Open a web page in Lobstack's own browser: a window of the app's, so a link
 * in a bot's message does not take the person out of the app. It is not a
 * bot's browser -- that has the bot's profile and cookies -- and the page in
 * it can call nothing in the app (the shell's `open_in_app` says how).
 *
 * In a browser tab there is no window of the app's to open, so it is a new
 * tab, as `openUrl` is. A shell that cannot open the window (an older one, a
 * refusal) falls back to the person's browser rather than to nothing.
 */
export async function openInLobstack(url: string): Promise<void> {
  if (!/^https?:\/\/[^\s]+$/i.test(url.trim())) throw new Error('Only http and https links can be opened.');
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke === 'function') {
    try {
      await invoke('open_in_app', { url });
    } catch {
      await invoke('open_url', { url });
    }
    return;
  }
  globalThis.open?.(url, '_blank', 'noopener,noreferrer');
}

/**
 * Pages that open in the person's own browser whatever the click (0.11.9):
 * the Lobstack Console, `lobstack.ai/dashboard/...` -- Billing and Top up
 * above all. The person's lobstack.ai session and Stripe Checkout live in
 * their real browser; Lobstack's browser has neither, so a top-up opened there
 * would start at a sign-in page and pay in a window the person did not choose.
 * The same reason sign-in links (`openUrl`) never went to Lobstack's browser.
 */
export function needsYourBrowser(url: string): boolean {
  try {
    const u = new URL(url.trim());
    const host = u.hostname.toLowerCase();
    if (host !== 'lobstack.ai' && host !== 'www.lobstack.ai') return false;
    return u.pathname === '/dashboard' || u.pathname.startsWith('/dashboard/');
  } catch {
    return false;
  }
}

/** A web page, in the browser the click asked for -- or the person's own, for a page that needs it. */
export function openPage(url: string, where: LinkBrowser): Promise<void> {
  return where === 'yours' || needsYourBrowser(url) ? openUrl(url) : openInLobstack(url);
}

/**
 * The desktop app's answer to every `<a target="_blank">` nothing else handled.
 *
 * A webview has no new window to open: on macOS a `_blank` click does nothing
 * at all, which is how a bot's link to a generated image came to be dead
 * (2026-10-04). Message links are routed by lib/links.ts; this catches the
 * rest -- a link in a file preview, a connector's docs link -- and opens a web
 * address in Lobstack's browser, or the person's own on a ⌘/Ctrl/Shift-click
 * (`browserFor`). Bubble phase, so a handler that already
 * dealt with the click (and prevented its default) wins. The daemon's own
 * addresses are left alone: they are files, not pages.
 */
export function installExternalLinks(doc: Document = document): () => void {
  const onClick = (e: MouseEvent): void => {
    if (e.defaultPrevented || e.button !== 0) return;
    const t = e.target as { closest?: (sel: string) => { getAttribute(name: string): string | null } | null } | null;
    const a = typeof t?.closest === 'function' ? t.closest('a[target="_blank"]') : null;
    const href = a?.getAttribute('href')?.trim() ?? '';
    if (!/^https?:\/\//i.test(href)) return;
    try {
      const host = new URL(href).hostname;
      if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return;
    } catch {
      return;
    }
    e.preventDefault();
    void openPage(href, browserFor(e)).catch(() => undefined);
  };
  doc.addEventListener('click', onClick);
  return () => doc.removeEventListener('click', onClick);
}
