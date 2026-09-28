import { waitForBridge } from './platform.js';

/**
 * Open a web page in the person's own browser: a pull request, a compare page.
 *
 * In the desktop app a link click inside the webview would navigate the app
 * itself away, so the shell opens it (https only, checked there too). In a
 * browser tab it is simply a new tab.
 */
export async function openUrl(url: string): Promise<void> {
  if (!/^https:\/\//i.test(url.trim())) throw new Error('Only https links can be opened.');
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke === 'function') {
    await invoke('open_url', { url });
    return;
  }
  globalThis.open?.(url, '_blank', 'noopener,noreferrer');
}
