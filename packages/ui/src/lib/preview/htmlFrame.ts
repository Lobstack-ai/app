/**
 * How an HTML file is shown: in a sandboxed frame that is never this origin.
 *
 * THE RULE. `sandbox` without `allow-same-origin` makes the frame an opaque
 * origin: it cannot read the app's storage, cookies or DOM, cannot reach the
 * daemon as the app, and cannot navigate the window. That holds with scripts
 * on or off, and it is the only thing that makes rendering a bot's web page
 * safe at all. `frameSandbox` is the one place the attribute is built, and a
 * test holds it to never containing `allow-same-origin`.
 *
 * SCRIPTS OFF (the default). The page goes in through `srcdoc` with a CSP
 * `<meta>` that forbids everything but inline styles and data: pictures, and
 * `sandbox=""` so no script runs whatever the CSP says. `<base target=_blank>`
 * turns every link into a popup, which the sandbox then refuses -- clicking a
 * link inside a preview does nothing rather than loading a page from the
 * internet inside the app.
 *
 * SCRIPTS ON (the person pressed "Run scripts"). A srcdoc frame inherits the
 * app window's own CSP, and in the desktop shell that CSP forbids inline
 * script -- correctly, for the app. So the page is loaded from the daemon's
 * `/attachments/<sha>/page` route instead, which serves it with
 * `Content-Security-Policy: sandbox allow-scripts; default-src 'none'; ...`:
 * opaque origin even if the address is opened directly, inline script
 * allowed, no network at all (`connect-src 'none'`), no forms, no plugins.
 * The frame keeps `sandbox="allow-scripts"` too, so either control alone is
 * enough.
 */

export const FRAME_CSP =
  "default-src 'none'; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

/** Only for the fixtures build, which has no daemon route to load the page from. */
export const FRAME_CSP_SCRIPTS = `${FRAME_CSP}; script-src 'unsafe-inline'`;

/** The sandbox attribute. Never `allow-same-origin`; never anything but scripts. */
export function frameSandbox(scripts: boolean): string {
  return scripts ? 'allow-scripts' : '';
}

/** The page with the CSP and link rule put first in its head. */
export function frameSrcdoc(html: string, scripts: boolean): string {
  const csp = (scripts ? FRAME_CSP_SCRIPTS : FRAME_CSP).replace(/"/g, '&quot;');
  const head = `<meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank">`;
  /* After a doctype, not before it: a doctype that is not first puts the page
     in quirks mode. The parser moves the two elements into <head> itself. */
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  return doctype ? `${doctype[0]}${head}${html.slice(doctype[0].length)}` : `${head}${html}`;
}
