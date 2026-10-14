/**
 * The page `post_app` builds (E5.3).
 *
 * An app is the bot's HTML, CSS and JavaScript in one self-contained page. It
 * runs only in the canvas's sandboxed frame -- `sandbox="allow-scripts"`, never
 * `allow-same-origin` -- loaded from the daemon's `/attachments/<sha>/page`
 * route, which serves it with `Content-Security-Policy: sandbox allow-scripts;
 * default-src 'none'; connect-src 'none'; ...`. So it is an opaque origin with
 * no network whichever way it is opened, and the only thing it can reach is
 * its parent, by postMessage, which the canvas does not act on.
 *
 * The page carries the same policy in a `<meta>` as well, so a copy saved and
 * opened in a browser cannot phone home either. What would have loaded from
 * the network is taken out here, and said, rather than left to fail silently:
 * an app that quietly lost its chart library is a broken app nobody can explain.
 */

/** The most one app may be, in characters, all three parts together. */
export const APP_LIMIT_CHARS = 800_000;

export const APP_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; " +
  "media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'";

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A sensible starting point an app can override: system type, the canvas's own ink and paper. */
const BASE_CSS = `
*,*::before,*::after{box-sizing:border-box}
html{color-scheme:light dark;-webkit-text-size-adjust:100%}
body{margin:0;padding:24px;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:CanvasText;background:Canvas}
button,input,select,textarea{font:inherit}
`;

export function appDocument(input: {
  title: string;
  html: string;
  css?: string;
  js?: string;
}): { ok: true; page: string; removed: string[] } | { ok: false; error: string } {
  const total = input.html.length + (input.css?.length ?? 0) + (input.js?.length ?? 0);
  if (total > APP_LIMIT_CHARS) {
    return { ok: false, error: `That is ${total.toLocaleString('en-US')} characters; an app can be ${APP_LIMIT_CHARS.toLocaleString('en-US')} at most. Make it smaller.` };
  }
  const removed: string[] = [];
  let html = input.html;

  /* A whole document pasted in: keep its body and its styles. */
  const styles: string[] = [];
  if (/<html[\s>]/i.test(html) || /<head[\s>]/i.test(html)) {
    const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? '';
    for (const m of head.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) styles.push(m[1] ?? '');
    const headScripts = [...head.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>[\s\S]*?<\/script>/gi)].map((m) => m[0]);
    for (const m of head.matchAll(/<(?:script\b[^>]*\bsrc|link\b[^>]*\bhref)\s*=\s*["']?([^"'\s>]+)/gi)) removed.push(`the head's ${m[1]}`);
    const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1];
    html = (body ?? html.replace(/<head[\s\S]*?<\/head>/i, '').replace(/<\/?(html|body|!doctype)[^>]*>/gi, '')) + headScripts.join('');
  }

  html = html.replace(/<script\b[^>]*\bsrc\s*=\s*["']?([^"'\s>]+)["']?[^>]*>\s*<\/script>/gi, (_m, src: string) => {
    removed.push(`the script ${src}`);
    return '';
  });
  html = html.replace(/<link\b[^>]*>/gi, (m) => {
    const href = /href\s*=\s*["']?([^"'\s>]+)/i.exec(m)?.[1];
    removed.push(href ? `the link to ${href}` : 'a <link>');
    return '';
  });
  html = html.replace(/<(iframe|object|embed)\b[\s\S]*?(<\/\1>|\/?>)/gi, (_m, tag: string) => {
    removed.push(`an <${tag.toLowerCase()}>`);
    return '';
  });
  html = html.replace(/\s(src|href|action|poster)\s*=\s*(["'])(https?:)?\/\/[^"']*\2/gi, (m, attr: string) => {
    removed.push(`a remote ${attr.toLowerCase()}`);
    return attr.toLowerCase() === 'href' ? ' href="#"' : '';
  });

  const css = [...styles, input.css ?? ''].join('\n').replace(/@import[^;]+;/gi, (m) => {
    removed.push(`the stylesheet import ${m.replace(/@import\s*/i, '').replace(/;$/, '')}`);
    return '';
  });
  /* `</script>` inside the code would end the element early. */
  const js = (input.js ?? '').replace(/<\/script/gi, '<\\/script');

  const page =
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    `<meta http-equiv="Content-Security-Policy" content="${APP_CSP}">\n` +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    `<meta name="generator" content="Lobstack post_app">\n<title>${escapeHtml(input.title)}</title>\n` +
    `<style>${BASE_CSS}${css}</style>\n</head>\n<body>\n${html}\n` +
    (js.trim() ? `<script>\n${js}\n</script>\n` : '') +
    '</body>\n</html>\n';
  return { ok: true, page, removed: [...new Set(removed)] };
}
