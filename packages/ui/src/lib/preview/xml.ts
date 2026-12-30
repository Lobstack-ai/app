/**
 * A very small XML reader, for the parts of Office files the previews need.
 *
 * Not DOMParser, on purpose: this runs in the unit tests (Node, no DOM) as
 * well as in the window, and it never produces live nodes -- the Office
 * readers turn the tree into strings of markup this app writes itself, with
 * every piece of text escaped. No entities beyond XML's five and numeric
 * references are expanded, so there is nothing for a hostile file to
 * "billion laughs" with.
 */

export interface XEl {
  name: string;
  attrs: Record<string, string>;
  children: XNode[];
}
export type XNode = XEl | string;

export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'amp') return '&';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    const code = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

const ATTR = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

export function parseXml(src: string): XEl {
  const root: XEl = { name: '#document', attrs: {}, children: [] };
  const stack: XEl[] = [root];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    const top = stack[stack.length - 1]!;
    if (lt < 0) {
      const t = src.slice(i);
      if (t) top.children.push(decodeEntities(t));
      break;
    }
    if (lt > i) top.children.push(decodeEntities(src.slice(i, lt)));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      top.children.push(src.slice(lt + 9, end < 0 ? n : end));
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (src[lt + 1] === '?' || src[lt + 1] === '!') {
      const end = src.indexOf('>', lt + 2);
      i = end < 0 ? n : end + 1;
      continue;
    }
    const gt = src.indexOf('>', lt + 1);
    if (gt < 0) break;
    const raw = src.slice(lt + 1, gt);
    i = gt + 1;
    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim();
      // Pop to the matching open tag; tolerate a stray close.
      for (let k = stack.length - 1; k > 0; k -= 1) {
        if (stack[k]!.name === name) {
          stack.length = k;
          break;
        }
      }
      continue;
    }
    const selfClosing = raw.endsWith('/');
    const body = selfClosing ? raw.slice(0, -1) : raw;
    const sp = body.search(/\s/);
    const name = sp < 0 ? body : body.slice(0, sp);
    const attrs: Record<string, string> = {};
    if (sp >= 0) {
      for (const m of body.slice(sp).matchAll(ATTR)) attrs[m[1]!] = decodeEntities(m[3] ?? m[4] ?? '');
    }
    const el: XEl = { name, attrs, children: [] };
    top.children.push(el);
    if (!selfClosing) stack.push(el);
  }
  return root;
}

/** The name without its namespace prefix: `w:p` -> `p`. */
export function local(name: string): string {
  const c = name.indexOf(':');
  return c < 0 ? name : name.slice(c + 1);
}

function isEl(n: XNode | undefined): n is XEl {
  return typeof n === 'object' && n !== null;
}

/** Direct children with this (prefixed or local) name. */
export function kids(el: XEl | undefined, name?: string): XEl[] {
  if (!el) return [];
  return el.children.filter(
    (c): c is XEl => isEl(c) && (name === undefined || c.name === name || local(c.name) === name),
  );
}

export function kid(el: XEl | undefined, name: string): XEl | undefined {
  return kids(el, name)[0];
}

/** Every descendant with this name, document order. */
export function all(el: XEl | undefined, name: string): XEl[] {
  const out: XEl[] = [];
  const walk = (e: XEl): void => {
    for (const c of e.children) {
      if (!isEl(c)) continue;
      if (c.name === name || local(c.name) === name) out.push(c);
      walk(c);
    }
  };
  if (el) walk(el);
  return out;
}

export function first(el: XEl | undefined, name: string): XEl | undefined {
  if (!el) return undefined;
  for (const c of el.children) {
    if (!isEl(c)) continue;
    if (c.name === name || local(c.name) === name) return c;
    const deep = first(c, name);
    if (deep) return deep;
  }
  return undefined;
}

/** An attribute by exact or local name. */
export function attr(el: XEl | undefined, name: string): string | undefined {
  if (!el) return undefined;
  if (name in el.attrs) return el.attrs[name];
  for (const [k, v] of Object.entries(el.attrs)) if (local(k) === name) return v;
  return undefined;
}

/** All text beneath an element, concatenated. */
export function textOf(el: XNode | undefined): string {
  if (el === undefined) return '';
  if (typeof el === 'string') return el;
  return el.children.map(textOf).join('');
}
