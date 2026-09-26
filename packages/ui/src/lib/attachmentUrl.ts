import { resolveDaemonHttpUrl } from '../client/connection.js';

/**
 * Getting attachment content onto the screen.
 *
 * WHY THIS IS NOT JUST `<img src="/attachments/<sha>">`
 *
 * Two things make the obvious version wrong, and both of them only bite in the
 * desktop app — which is why this went unnoticed while every browser test
 * passed.
 *
 * 1. THE PAGE IS NOT SERVED BY THE DAEMON. In a shell the UI comes from
 *    `tauri://localhost`, so a root-relative path resolves against the
 *    webview's scheme interceptor and never reaches 127.0.0.1:8787. The
 *    socket layer already learned this (see `SHELL_ORIGINS`); the image URLs
 *    never did, so every attachment rendered broken.
 *
 * 2. THE ROUTE DELIBERATELY LIES ABOUT THE TYPE. `httpServer.ts` serves every
 *    attachment as `application/octet-stream` with `nosniff`, on purpose: the
 *    stored media type is whatever a browser guessed when the file was picked,
 *    and echoing it back would let an attachment choose how this origin
 *    renders it — an HTML file served as `text/html` from the app's own origin
 *    is stored XSS. That route's comment says the client "knows the real type
 *    from the message row and sets it on the element it builds". This is the
 *    code that was supposed to be doing that.
 *
 * So: fetch the bytes, and build a blob with the media type from the message
 * row. The type comes from our own database record, never from the response,
 * which keeps the server's safety property intact while still rendering.
 */

/** A media type we are willing to hand to a blob the browser will render. */
function safeImageType(mediaType: string): string {
  const type = mediaType.split(';')[0]!.trim().toLowerCase();
  /*
   * An allow-list, not a `startsWith('image/')` check.
   *
   * The whole point of the server sending octet-stream is that the app's
   * origin must never be talked into rendering a document. `image/svg+xml`
   * is a document -- it carries script and is rendered by the same engine as
   * the app -- so admitting it here would hand back the exact hole the server
   * closed. Core refuses SVG on the way in; this refuses it on the way out,
   * because a rule enforced in one direction only is a rule that a future
   * import path forgets.
   */
  const allowed = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'];
  return allowed.includes(type) ? type : 'application/octet-stream';
}

/** The daemon URL for an attachment's content. */
export function attachmentHref(sha256: string): string {
  return `${resolveDaemonHttpUrl()}/attachments/${sha256}`;
}

/**
 * Fetch an attachment and return an object URL the browser will render.
 *
 * The caller owns the returned URL and must revoke it; an object URL that is
 * never revoked holds the whole file in memory for the life of the document.
 */
export async function loadAttachmentUrl(sha256: string, mediaType: string): Promise<string> {
  const res = await fetch(attachmentHref(sha256));
  if (!res.ok) throw new Error(`Attachment ${sha256} came back ${res.status}.`);
  const bytes = await res.arrayBuffer();
  return URL.createObjectURL(new Blob([bytes], { type: safeImageType(mediaType) }));
}

/**
 * Download an artifact, with its real filename.
 *
 * WHY NOT A PLAIN <a href download>. The route serves every blob as
 * `application/octet-stream` with `nosniff` and deliberately does not echo the
 * stored media type -- which is the property that stops the app's own origin
 * being talked into rendering a document. A bare href against that route
 * downloads a file named after its SHA-256, which is not a filename anybody
 * wants. So: fetch, wrap, name, click, revoke.
 *
 * THE BLOB TYPE IS ALWAYS octet-stream, NEVER the artifact's own.
 *
 * `safeImageType`'s allow-list must not be widened for artifacts. An artifact
 * may legitimately be an HTML file or an SVG -- a bot producing a report has
 * every reason to -- and handing the app's origin a blob typed `text/html`
 * reopens the exact hole the server route and that allow-list were both
 * written to close. A download does not need a type to be correct; it needs a
 * name.
 */
export async function downloadArtifact(sha256: string, name: string): Promise<void> {
  const res = await fetch(attachmentHref(sha256));
  if (!res.ok) throw new Error(`That file came back ${res.status}.`);
  const bytes = await res.arrayBuffer();
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = name || 'file';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    /* Revoked on a tick, not immediately: some browsers have not started the
       download by the time click() returns, and revoking under it cancels. */
    globalThis.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}
