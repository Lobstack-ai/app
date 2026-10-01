import { logoProblem } from '@harness/core';
import { resolveDaemonHttpUrl } from '../client/connection.js';
import { waitForBridge } from './platform.js';
import { blobTypeFor, previewKindFor } from './preview/formats.js';
import { sniffImage } from './preview/escape.js';

export { previewKindFor };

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
  const allowed = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'];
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
  const bytes = await attachmentBytes(sha256);
  /* No usable type on the row (a picture a model referred to by hash): the
     bytes' own magic number may name a raster type, and nothing else. */
  const type = safeImageType(mediaType) !== 'application/octet-stream' ? safeImageType(mediaType) : (sniffImage(bytes) ?? 'application/octet-stream');
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
}

/**
 * An object URL for audio, video or a raster image, typed from the format
 * table (`blobTypeFor`) -- never a document type. Caller revokes.
 */
export async function loadMediaUrl(sha256: string, mediaType: string, name: string): Promise<string> {
  const bytes = await attachmentBytes(sha256);
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type: blobTypeFor(mediaType, name) }));
}

/*
 * One fetch per file per window, shared by the thread's inline preview and
 * the viewer that opens from it. Content-addressed, so a cached answer can
 * never be stale. Bounded by count and by size so a thread full of videos
 * does not keep them all in memory.
 */
const BYTES = new Map<string, Promise<Uint8Array>>();
const SIZES = new Map<string, number>();
const CACHE_ENTRIES = 24;
const CACHE_BYTES = 160 * 1024 * 1024;

export function attachmentBytes(sha256: string): Promise<Uint8Array> {
  const hit = BYTES.get(sha256);
  if (hit) {
    BYTES.delete(sha256);
    BYTES.set(sha256, hit);
    return hit;
  }
  const p = fetch(attachmentHref(sha256))
    .then(async (res) => {
      if (!res.ok) throw new Error(`That file came back ${res.status}.`);
      const data = new Uint8Array(await res.arrayBuffer());
      SIZES.set(sha256, data.byteLength);
      trim();
      return data;
    })
    .catch((err: unknown) => {
      BYTES.delete(sha256);
      throw err;
    });
  BYTES.set(sha256, p);
  return p;
}

/**
 * Bytes this window already has, for a file it just wrote (a version saved in
 * the canvas): content-addressed, so putting them in the cache cannot be
 * wrong, and the canvas opens the new version without a round trip.
 */
export function primeAttachmentBytes(sha256: string, bytes: Uint8Array): void {
  BYTES.set(sha256, Promise.resolve(bytes));
  SIZES.set(sha256, bytes.byteLength);
  trim();
}

function trim(): void {
  let total = [...SIZES.values()].reduce((a, b) => a + b, 0);
  for (const key of BYTES.keys()) {
    if (BYTES.size <= CACHE_ENTRIES && total <= CACHE_BYTES) break;
    BYTES.delete(key);
    total -= SIZES.get(key) ?? 0;
    SIZES.delete(key);
  }
}

/**
 * The daemon's sandboxed page route, for an HTML file whose scripts the
 * person chose to run. Served with `Content-Security-Policy: sandbox
 * allow-scripts` and no network, so the page is an opaque origin even if
 * somebody opens the address directly. See components/preview/HtmlFrame.tsx.
 */
export function attachmentPageHref(sha256: string): string {
  return `${attachmentHref(sha256)}/page`;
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


/* ------------------------------------------------------------------ */
/* Opening a file, which in a desktop shell means leaving the webview  */
/* ------------------------------------------------------------------ */

/**
 * Fetch an artifact's bytes once, for whoever is about to do something with
 * them. Separated out because every action below needs the same bytes and a
 * 40MB video should be pulled once per click, not once per button.
 */
function bytesOf(sha256: string): Promise<Uint8Array> {
  return attachmentBytes(sha256);
}

/**
 * Show the file, using whatever the person already opens that type with.
 *
 * The viewer draws most things itself now -- PDFs, spreadsheets, decks,
 * notebooks, pages, media (see lib/preview/formats.ts) -- but "Open" still
 * means the application the person chose for that kind of file, which is
 * where they edit it. Handing the file to the operating system is one click,
 * works for every format, and is what every other desktop app does.
 *
 * In a browser tab there is no operating system to hand it to, so this falls
 * back to a download — which is the one place `<a download>` genuinely works.
 */
export async function openArtifactExternally(sha256: string, name: string): Promise<void> {
  const data = await bytesOf(sha256);
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke !== 'function') {
    await downloadArtifact(sha256, name);
    return;
  }
  await invoke('open_artifact', { name, data: Array.from(data) });
}

/**
 * Keep a copy, somewhere the person chooses.
 *
 * Returns false when they cancelled the dialog, so the caller can stay quiet.
 * A "could not save" message after somebody pressed Cancel is the app arguing
 * with them about a decision they just made.
 */
export async function saveArtifactAs(sha256: string, name: string): Promise<boolean> {
  const data = await bytesOf(sha256);
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke !== 'function') {
    await downloadArtifact(sha256, name);
    return true;
  }
  return (await invoke('save_artifact', { name, data: Array.from(data) })) === true;
}

/** An artifact's content as text, for the preview panel. */
export async function artifactText(sha256: string, limit = 400_000): Promise<string> {
  const data = await bytesOf(sha256);
  return decodeText(data, limit);
}

/** Bytes as UTF-8 text, clipped to `limit` with a note saying so. */
export function decodeText(data: Uint8Array, limit = 400_000): string {
  const clipped = data.length > limit ? data.slice(0, limit) : data;
  const text = new TextDecoder('utf-8', { fatal: false }).decode(clipped);
  return data.length > limit
    ? `${text}\n\n[…truncated: showing the first ${limit.toLocaleString()} bytes of ${data.length.toLocaleString()}.]`
    : text;
}


/**
 * What to call a file type in a sentence a person reads.
 *
 * "Open it in whatever you normally use for application/pdf" is the app
 * showing its own plumbing. The media type is right in a tooltip and wrong in
 * prose; falling back to the extension is still better than a MIME string,
 * because that at least is what the file is called.
 */
export function typeLabelFor(mediaType: string, name: string): string {
  const type = mediaType.split(';')[0]!.trim().toLowerCase();
  const known: Record<string, string> = {
    'application/pdf': 'PDFs',
    'video/mp4': 'videos',
    'video/quicktime': 'videos',
    'video/webm': 'videos',
    'audio/mpeg': 'audio',
    'audio/wav': 'audio',
    'application/zip': 'archives',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word documents',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'spreadsheets',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'presentations',
  };
  if (known[type]) return known[type];
  const ext = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase();
  return ext ? `.${ext} files` : 'files like this';
}

/**
 * Save bytes the window made (not an artifact) under a name the person picks.
 * Same route as `saveArtifactAs`: the shell's save dialog, or a download in a
 * browser tab. Returns false when the dialog was cancelled.
 */
export async function saveBytesAs(name: string, data: Uint8Array, mediaType: string): Promise<boolean> {
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke === 'function') {
    return (await invoke('save_artifact', { name, data: Array.from(data) })) === true;
  }
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mediaType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return true;
}

/**
 * Print a rendered document, alone -- the way a document becomes a PDF.
 *
 * The HTML goes into a root of its own at the end of <body>, and the print
 * stylesheet (artifactviewer.css) hides everything else while that root is
 * there, so the page that prints is the document and not the app around it.
 * In the desktop shell the shell opens the dialog, because `window.print()`
 * does nothing in macOS's webview; in a browser tab it is `window.print()`.
 *
 * `html` must already be safe: it is what `renderMarkdown` produced.
 */
export async function printDocument(html: string, title: string, logo?: string | null): Promise<void> {
  document.getElementById('print-root')?.remove();
  const root = document.createElement('div');
  root.id = 'print-root';
  root.className = 'doc prose';
  root.innerHTML = html;
  /* The letterhead: the workspace logo above the title. Built as a node, not
     spliced into the HTML string, so its value is never parsed as markup. */
  if (logo && logoProblem(logo) === null) {
    const img = document.createElement('img');
    img.className = 'print-logo';
    img.alt = '';
    img.src = logo;
    root.prepend(img);
  }
  document.body.appendChild(root);
  /* Maths, diagrams and pictures are drawn after render (enhance.ts); a
     printed page must have them drawn before the dialog reads it. Bounded, so
     a diagram that never finishes cannot hold the dialog hostage. */
  try {
    const { enhance } = await import('./preview/enhance.js');
    const drawn = enhance(root);
    await Promise.race([drawn.done, new Promise((r) => setTimeout(r, 6000))]);
  } catch {
    /* Printed as it stands: the source of anything undrawn is still there. */
  }
  document.documentElement.classList.add('is-printing');
  const previousTitle = document.title;
  // The title is the default file name in every "Save as PDF" dialog.
  document.title = title;
  const cleanup = (): void => {
    root.remove();
    document.documentElement.classList.remove('is-printing');
    document.title = previousTitle;
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  const invoke = (await waitForBridge())?.invoke;
  /* Not removed on a timer: some engines open the dialog asynchronously and
     read the page after this returns. The root is invisible on screen, and
     the next print replaces it, so leaving it is harmless where `afterprint`
     never fires. */
  if (typeof invoke === 'function') await invoke('print_page');
  else window.print();
}
