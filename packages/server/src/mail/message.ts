/**
 * One email, from what the server holds to what a person can safely be shown.
 *
 * Words are decoded by postal-mime and HTML is cleaned by sanitize-html: no
 * scripts, no forms, no frames, and nothing that reaches the network. A
 * picture on the internet is left out until the person asks for it, and then
 * the daemon fetches it, so the page itself never talks to anybody. The
 * window shows the result in a sealed frame with its own content policy, so
 * neither one is the only thing standing in the way.
 */

import PostalMime from 'postal-mime';
import sanitizeHtml from 'sanitize-html';
import type { MessageStructureObject } from 'imapflow';
import type { MailAttachment } from '@harness/core';

export interface MailParts {
  text: MessageStructureObject | null;
  html: MessageStructureObject | null;
  /** Pictures the HTML points at by name, by that name. */
  inline: Map<string, MessageStructureObject>;
  attachments: MailAttachment[];
}

const INLINE_MAX = 3 * 1024 * 1024;
/** The path of a part. A message with one part has none of its own: it is part 1. */
export const partOf = (n: MessageStructureObject): string => n.part || '1';

/** What a message is made of, from its structure alone: nothing is downloaded to know. */
export function partsOf(root: MessageStructureObject | undefined): MailParts {
  const out: MailParts = { text: null, html: null, inline: new Map(), attachments: [] };
  const walk = (n: MessageStructureObject): void => {
    if (n.childNodes?.length && !/^message\//i.test(n.type)) {
      n.childNodes.forEach(walk);
      return;
    }
    const type = (n.type || 'application/octet-stream').toLowerCase();
    const name = n.dispositionParameters?.filename ?? n.parameters?.name;
    const attached = n.disposition === 'attachment' || (Boolean(name) && !/^text\/(plain|html)$/.test(type));
    if (!attached && type === 'text/plain' && !out.text) out.text = n;
    else if (!attached && type === 'text/html' && !out.html) out.html = n;
    else {
      const cid = n.id?.replace(/^<|>$/g, '');
      if (cid && n.disposition !== 'attachment' && /^image\/(png|jpe?g|gif|webp)$/.test(type) && (n.size ?? 0) < INLINE_MAX) out.inline.set(cid, n);
      else if (name || attached || !/^(multipart|text)\//.test(type)) {
        out.attachments.push({ part: partOf(n), name: name || (type === 'message/rfc822' ? 'Email.eml' : 'Attachment'), type, size: decodedSize(n) });
      }
    }
  };
  if (root) walk(root);
  return out;
}

/** What the server counts is the encoded size. */
function decodedSize(n: MessageStructureObject): number {
  return n.encoding?.toLowerCase() === 'base64' ? Math.floor((n.size ?? 0) * 0.73) : (n.size ?? 0);
}

/** A part's words. The library decodes the part as the small message it is. */
export async function wordsOf(n: MessageStructureObject, body: Buffer): Promise<string> {
  const charset = (n.parameters?.charset ?? 'utf-8').replace(/[^\w.:-]/g, '') || 'utf-8';
  const encoding = (n.encoding ?? '7bit').replace(/[^\w-]/g, '');
  const flowed = n.parameters?.format === 'flowed' ? '; format=flowed' : '';
  const html = n.type.toLowerCase() === 'text/html';
  const head = `Content-Type: ${html ? 'text/html' : 'text/plain'}; charset="${charset}"${flowed}\r\nContent-Transfer-Encoding: ${encoding}\r\n\r\n`;
  const mail = await PostalMime.parse(Buffer.concat([Buffer.from(head, 'latin1'), body]));
  return (html ? mail.html : mail.text) ?? '';
}

const squash = (s: string): string => s.replace(/[\u00ad\u034f\u200b-\u200f\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();

/** The words of an HTML message, for a preview or when it came with no plain ones. */
export function plainOf(html: string): string {
  const spaced = html
    .replace(/<(style|script|title|head)\b[\s\S]*?(<\/\1>|$)/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li|table|blockquote)>/gi, '\n');
  const bare = sanitizeHtml(spaced, { allowedTags: [], allowedAttributes: {} });
  return bare
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The first of what this message says, without what it answers. */
export function previewOf(words: string): string {
  const own = words
    .split(/\r?\n/)
    .filter((l) => !/^\s*>/.test(l) && !/^\s*(On .+ wrote:|-{2,}.*)\s*$/.test(l))
    .join(' ');
  return squash(own || words).slice(0, 180);
}

const REMOTE = /^(https?:)?\/\//i;
/** Declarations that load something, or lift the element out of its frame's page. */
const LOUD_STYLE = /url\s*\(|expression\s*\(|image-set\s*\(|@import|behavior\s*:|-moz-binding|position\s*:\s*(fixed|sticky)|\\/i;
const quietStyle = (style: string): string =>
  style
    .split(';')
    .filter((d) => d.trim() && !LOUD_STYLE.test(d))
    .join(';');

export interface CleanHtml {
  html: string;
  /** The pictures on the internet that were left out. */
  left: string[];
}

/** HTML that can be drawn and can do nothing else. */
export function cleanHtml(raw: string, opts: { /** Pictures from the internet that were fetched, by address. */ remote?: ReadonlyMap<string, string>; /** Pictures in the message, by name. */ inline?: ReadonlyMap<string, string> } = {}): CleanHtml {
  const left = new Set<string>();
  const styled = ['style', 'align', 'valign', 'width', 'height', 'bgcolor', 'dir', 'lang', 'title'];
  const html = sanitizeHtml(raw, {
    allowedTags: [
      ...['a', 'abbr', 'address', 'article', 'b', 'big', 'blockquote', 'br', 'caption', 'center', 'cite', 'code', 'col', 'colgroup', 'dd', 'del', 'div', 'dl', 'dt', 'em'],
      ...['figcaption', 'figure', 'font', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'main', 'mark', 'ol', 'p', 'pre', 'q'],
      ...['s', 'section', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'tt', 'u', 'ul', 'wbr'],
    ],
    allowedAttributes: {
      '*': styled,
      a: ['href', 'rel', 'target'],
      img: ['src', 'alt', 'border'],
      font: ['color', 'face', 'size'],
      table: ['cellpadding', 'cellspacing', 'border'],
      td: ['colspan', 'rowspan', 'nowrap'],
      th: ['colspan', 'rowspan', 'nowrap'],
      ol: ['start', 'type'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['data'] },
    allowProtocolRelative: false,
    parseStyleAttributes: false,
    nonTextTags: ['style', 'script', 'textarea', 'option', 'noscript', 'title', 'head', 'xml', 'svg', 'math'],
    transformTags: {
      '*': (tagName, attribs) => {
        const { style, ...rest } = attribs;
        const quiet = style ? quietStyle(style) : '';
        return { tagName, attribs: quiet ? { ...rest, style: quiet } : rest };
      },
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, ...(attribs.style ? { style: quietStyle(attribs.style) } : {}), /* Where it really goes, whatever it says. */ title: /^(https?|mailto):/i.test(attribs.href ?? '') ? attribs.href! : '', rel: 'noopener noreferrer', target: '_blank' },
      }),
      img: (tagName, attribs) => {
        const src = (attribs.src ?? '').trim();
        const { src: _gone, srcset: _set, ...rest } = attribs;
        const kept = { ...rest, style: quietStyle(attribs.style ?? '') };
        if (/^cid:/i.test(src)) {
          let cid = src.slice(4);
          try {
            cid = decodeURIComponent(cid);
          } catch {
            // As written, then.
          }
          const data = opts.inline?.get(cid);
          return { tagName, attribs: data ? { ...kept, src: data } : kept };
        }
        if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(src)) return { tagName, attribs: { ...kept, src } };
        if (REMOTE.test(src)) {
          // A picture nobody can see is there to report that the email was opened. It never loads.
          const speck = (v: string | undefined): boolean => /^\s*[0-2](px)?\s*$/.test(v ?? '');
          if (speck(attribs.width) || speck(attribs.height) || /(?:^|[;\s])(?:width|height)\s*:\s*[0-2](?:px)?\s*(?:;|$)|display\s*:\s*none/i.test(attribs.style ?? '')) return { tagName, attribs: {} };
          const url = src.startsWith('//') ? `https:${src}` : src;
          const data = opts.remote?.get(url);
          if (data) return { tagName, attribs: { ...kept, src: data } };
          left.add(url);
        }
        return { tagName, attribs: kept };
      },
    },
    // A picture with nothing to show is a hole in the page.
    exclusiveFilter: (frame) => frame.tag === 'img' && !frame.attribs.src,
  });
  return { html, left: [...left] };
}

/**
 * Whether the plain words are the whole message: no pictures, no layout, and
 * no link whose address the words leave out. Then they are shown the way
 * every other text here is.
 */
export function wordsAreEnough(html: string, text: string): boolean {
  if (!text.trim() || /<(img|table|video)\b|background/i.test(html)) return false;
  for (const m of html.matchAll(/<a\b[^>]*\shref\s*=\s*["']?(https?:\/\/[^"'\s>]+)/gi)) {
    if (!text.includes(m[1]!.replace(/&amp;/g, '&').replace(/\/$/, ''))) return false;
  }
  return true;
}

/** A name for a file on this computer, from one a stranger chose. */
export function safeFileName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const flat = name.normalize('NFC').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\\/:*?"<>|]/g, '_');
  const tidy = flat.replace(/^[.\s]+/, '').replace(/[.\s]+$/, '');
  const cut = tidy.length > 120 ? `${tidy.slice(0, 100)}${/\.[a-z0-9]{1,10}$/i.exec(tidy)?.[0] ?? ''}` : tidy;
  if (!cut) return 'Attachment';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cut) ? `_${cut}` : cut;
}

/** The first message of the conversation this one belongs to, by its headers. */
export function rootOf(headers: { messageId?: string | undefined; inReplyTo?: string | undefined; references?: string | undefined }): string {
  const ids = headers.references?.match(/<[^<>\s]+>/g);
  return ids?.[0] ?? headers.inReplyTo?.match(/<[^<>\s]+>/)?.[0] ?? headers.messageId?.trim() ?? '';
}

/** "Priya Nair <priya@acme.example>", with quotes only around a name that needs them. */
export const written = (a: { name: string; address: string }): string => (a.name && a.name !== a.address ? `${/[^\p{L}\p{N} .'’-]/u.test(a.name) ? `"${a.name.replace(/["\\\r\n]/g, '')}"` : a.name} <${a.address}>` : a.address);
