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
 * The desktop app's answer to every `<a target="_blank">` nothing else handled.
 *
 * A webview has no new window to open: on macOS a `_blank` click does nothing
 * at all, which is how a bot's link to a generated image came to be dead
 * (2026-10-04). Message links are routed by lib/links.ts; this catches the
 * rest -- a link in a file preview, a connector's docs link -- and sends a web
 * address to the person's browser. Bubble phase, so a handler that already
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
    void openUrl(href).catch(() => undefined);
  };
  doc.addEventListener('click', onClick);
  return () => doc.removeEventListener('click', onClick);
}
