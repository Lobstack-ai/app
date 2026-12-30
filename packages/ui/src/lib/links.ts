import type { Artifact } from '@harness/core';

/*
 * What clicking a web link in a bot's message does (2026-10-04).
 *
 * A message's links were `<a target="_blank">`. In the desktop app a webview
 * has no "new window" to give them -- on macOS WKWebView simply does nothing
 * -- so a link to a picture a connector had made was dead, and the person
 * copied it into their own browser. Now every web link does something that
 * works, decided here:
 *
 *   artifact  the link is the source of a file already in this conversation
 *             (media capture brought it in): open that file in the canvas;
 *   media     the address names a picture, video or sound file: preview it
 *             in the canvas, fetched through the daemon (`media.preview`) --
 *             never a frame pointed at a stranger's page;
 *   external  anything else: a web page, in Lobstack's browser (2026-10-08)
 *             -- a window of the app's, so a link does not take the person
 *             out of the app -- or in their own browser on ⌘/Ctrl/Shift-click
 *             (`openUrl.ts`). Not the canvas Browser: that stays the bot's,
 *             and a page opened there by a click would share the bot's
 *             profile and cookies, which is not what a click means.
 */

export type LinkAction =
  | { kind: 'artifact'; artifact: Artifact }
  | { kind: 'media'; url: string }
  | { kind: 'external'; url: string };

const MEDIA_PATH = /\.(png|jpe?g|webp|gif|avif|mp4|webm|mov|m4v|mp3|wav|m4a|ogg|oga|flac)$/i;

/** An absolute http(s) address, and nothing a scheme could turn into something else. */
export function isWebUrl(href: string): boolean {
  if (!/^https?:\/\//i.test(href.trim())) return false;
  try {
    const u = new URL(href.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** The path names a media file. The query does not count: `?format=png` is a request, not a file. */
export function isMediaUrl(href: string): boolean {
  if (!isWebUrl(href)) return false;
  try {
    return MEDIA_PATH.test(decodeURIComponent(new URL(href.trim()).pathname));
  } catch {
    return false;
  }
}

/** The web address a file was brought in from, when its row records one (media capture). */
export function sourceUrlOf(a: Pick<Artifact, 'metaJson'>): string | null {
  try {
    const meta = JSON.parse(a.metaJson || '{}') as { sourceUrl?: unknown };
    return typeof meta.sourceUrl === 'string' && isWebUrl(meta.sourceUrl) ? meta.sourceUrl : null;
  } catch {
    return null;
  }
}

/**
 * What a click on `href` should do, or null when it is not a web link (a
 * relative path, `mailto:`) and the default is fine. `findBySource` looks the
 * address up among this conversation's files.
 */
export function linkAction(href: string, findBySource: (url: string) => Artifact | null): LinkAction | null {
  const url = href.trim();
  if (!isWebUrl(url)) return null;
  const artifact = findBySource(url);
  if (artifact) return { kind: 'artifact', artifact };
  if (isMediaUrl(url)) return { kind: 'media', url };
  return { kind: 'external', url };
}
