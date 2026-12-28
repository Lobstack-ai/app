/**
 * A picture of part of this window, made from what is painted in it: every
 * surface where it is, then the words on top in their own fonts. Nothing is
 * read from outside Lobstack, and passwords, PINs and recovery words are
 * covered before the picture exists.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Clip {
  l: number;
  t: number;
  r: number;
  b: number;
  dots: boolean;
}
export interface Word extends Box {
  text: string;
  el: Element;
  style: CSSStyleDeclaration;
  /** After a space. */
  gap?: boolean;
  /** Typed in a box, or what the empty box says. */
  field?: 'typed' | 'hint';
  clip?: Clip;
}

const HIDE = 'input[type=password],[data-secret],.p-words,.p-pw-v,#pin';
const NOT_WORDS = /^(SCRIPT|STYLE|OPTION|TITLE|NOSCRIPT)$/;

/** The words you can see in the box, where they are, and how many secrets were left out. `over` is what is drawn above everything while picking. */
export function wordsIn(root: HTMLElement, box: Box, over: HTMLElement | null): { words: Word[]; hidden: number } {
  const R = box.x + box.w;
  const B = box.y + box.h;
  const words: Word[] = [];
  let hidden = 0;
  const seen = (x: number, y: number, el: Element): boolean => {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    const at = document.elementFromPoint(x, y);
    return at !== null && (at === el || el.contains(at) || at.contains(el));
  };
  if (over) over.style.display = 'none';
  try {
    for (const el of root.querySelectorAll(HIDE)) {
      const b = el.getBoundingClientRect();
      if (b.width && b.right > box.x && b.left < R && b.bottom > box.y && b.top < B && seen(b.left + b.width / 2, b.top + b.height / 2, el)) hidden += 1;
    }
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (/\S/.test((n as Text).data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
    const range = document.createRange();
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      const el = n.parentElement;
      if (!el || NOT_WORDS.test(el.tagName) || el.closest(HIDE)) continue;
      const pb = el.getBoundingClientRect();
      if ((!pb.width && !pb.height) || pb.right < box.x - 400 || pb.left > R + 400 || pb.bottom < box.y - 40 || pb.top > B + 40) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden') continue;
      for (const m of n.data.matchAll(/\S+/g)) {
        const from = m.index;
        range.setStart(n, from);
        range.setEnd(n, from + m[0].length);
        const rects = [...range.getClientRects()].filter((z) => z.width > 0.5);
        if (rects.length === 0) continue;
        const parts: Array<[string, DOMRect]> = [];
        if (rects.length === 1 || Math.abs(rects[0]!.top - rects.at(-1)!.top) < 2) parts.push([m[0], rects[0]!]);
        else {
          /* A long word broken over lines: one piece a line. */
          let start = from;
          let top: number | null = null;
          for (let i = from; i <= from + m[0].length; i += 1) {
            let c: DOMRect | null = null;
            if (i < from + m[0].length) {
              range.setStart(n, i);
              range.setEnd(n, i + 1);
              c = range.getBoundingClientRect();
            }
            if (top !== null && (!c || Math.abs(c.top - top) > 2)) {
              range.setStart(n, start);
              range.setEnd(n, i);
              parts.push([n.data.slice(start, i), range.getBoundingClientRect()]);
              start = i;
            }
            if (c) top = c.top;
          }
        }
        for (const [text, q] of parts) {
          const cx = q.left + q.width / 2;
          const cy = q.top + q.height / 2;
          if (cx < box.x || cx > R || cy < box.y || cy > B || !seen(cx, cy, el)) continue;
          words.push({ text, x: q.left, y: q.top, w: q.width, h: q.height, el, style, gap: from > 0 && /\s/.test(n.data[from - 1]!) });
        }
      }
    }
    for (const el of root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=password]):not([type=file]),textarea')) {
      const text = el.value || el.placeholder;
      const b = el.getBoundingClientRect();
      if (!text || !b.width || el.closest(HIDE)) continue;
      const cy = el.tagName === 'TEXTAREA' ? b.top + 14 : b.top + b.height / 2;
      const cx = Math.max(b.left, box.x) + 6;
      if (cx > R || b.right < box.x || cy < box.y || cy > B || !seen(b.left + b.width / 2, b.top + b.height / 2, el)) continue;
      words.push({ text, x: b.left, y: b.top, w: b.width, h: b.height, el, style: getComputedStyle(el), field: el.value ? 'typed' : 'hint' });
    }
  } finally {
    if (over) over.style.display = '';
  }
  for (const w of words) {
    const c: Clip = { l: -1e5, t: -1e5, r: 1e5, b: 1e5, dots: false };
    for (let e: Element | null = w.el; e && e !== root; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const q = e.getBoundingClientRect();
      if (q.right < c.r && s.textOverflow === 'ellipsis') c.dots = true;
      c.l = Math.max(c.l, q.left);
      c.t = Math.max(c.t, q.top);
      c.r = Math.min(c.r, q.right);
      c.b = Math.min(c.b, q.bottom);
    }
    w.clip = c;
  }
  return { words: words.filter((w) => w.x < w.clip!.r - 1), hidden };
}

/** The words as text, with their lines and columns. */
export function asText(words: readonly Word[]): string {
  let out = '';
  let last: Word | null = null;
  for (const w of words) {
    if (w.field === 'hint') continue;
    if (last) {
      const same = Math.abs(w.y + w.h / 2 - (last.y + last.h / 2)) < Math.max(3, Math.min(w.h, last.h) * 0.5) && w.x >= last.x;
      if (same) out += w.x - last.x - last.w > last.h * 1.4 ? '\t' : w.gap || w.el !== last.el || w.x - last.x - last.w > 2 ? ' ' : '';
      else out += w.el === last.el && w.y > last.y && w.x <= last.x ? ' ' : '\n';
    }
    out += w.text;
    last = w;
  }
  return out.replace(/[ \t]+\n/g, '\n').trim();
}

const PAINT =
  'background-color background-image background-size background-position background-repeat border-top-left-radius border-top-right-radius border-bottom-left-radius border-bottom-right-radius box-shadow border-top border-right border-bottom border-left -webkit-mask-image -webkit-mask-size -webkit-mask-position -webkit-mask-repeat'.split(
    ' ',
  );
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Pictures don't change while they are on the screen, and drawing one again takes most of the time a recording has for a frame. */
const DRAWN = new Map<string, string>();
const FETCHED = new Map<string, Promise<string>>();
function keep<T>(all: Map<string, T>, key: string, made: T): T {
  if (all.size > 200) all.delete(all.keys().next().value!);
  all.set(key, made);
  return made;
}
function still(el: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement, w: number, h: number, fit: string): string {
  const key = el instanceof HTMLImageElement && el.complete ? `${el.currentSrc} ${Math.round(w)} ${Math.round(h)} ${fit}` : null;
  const had = key ? DRAWN.get(key) : undefined;
  if (had) return had;
  const made = drawn(el, w, h, fit);
  return key && made ? keep(DRAWN, key, made) : made;
}
function drawn(el: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement, w: number, h: number, fit: string): string {
  try {
    const nw = el instanceof HTMLImageElement ? el.naturalWidth : el instanceof HTMLVideoElement ? el.videoWidth : el.width;
    const nh = el instanceof HTMLImageElement ? el.naturalHeight : el instanceof HTMLVideoElement ? el.videoHeight : el.height;
    if (!nw || !nh) return '';
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * 1.6));
    c.height = Math.max(1, Math.round(h * 1.6));
    const f = fit === 'cover' ? Math.max(c.width / nw, c.height / nh) : fit === 'contain' ? Math.min(c.width / nw, c.height / nh) : 0;
    const dw = f ? nw * f : c.width;
    const dh = f ? nh * f : c.height;
    c.getContext('2d')!.drawImage(el, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
    return c.toDataURL('image/webp', 0.92);
  } catch {
    return '';
  }
}
function fetched(url: string): Promise<string> {
  return FETCHED.get(url) ?? keep(FETCHED, url, encoded(url));
}
function encoded(url: string): Promise<string> {
  return new Promise((ok) => {
    const i = new Image();
    i.onload = () => {
      try {
        const q = Math.min(1, 1600 / Math.max(i.naturalWidth, 1));
        const c = document.createElement('canvas');
        c.width = Math.max(1, i.naturalWidth * q);
        c.height = Math.max(1, i.naturalHeight * q);
        c.getContext('2d')!.drawImage(i, 0, 0, c.width, c.height);
        ok(c.toDataURL('image/webp', 0.92));
      } catch {
        ok('');
      }
    };
    i.onerror = () => ok('');
    i.src = url;
  });
}

/** A PNG of the box, or null when this window can't make one. `skip` is what isn't really on the screen. */
export async function pictureOf(root: HTMLElement, box: Box, words: readonly Word[], skip: Element | null, k = 2): Promise<Blob | null> {
  const canvas = await paint(root, box, words, skip, k);
  try {
    return canvas && (await new Promise((ok) => canvas.toBlob(ok, 'image/png')));
  } catch {
    return null;
  }
}
export async function paint(root: HTMLElement, box: Box, words: readonly Word[], skip: Element | null, k: number): Promise<HTMLCanvasElement | null> {
  const W = Math.round(box.w);
  const H = Math.round(box.h);
  const out: string[] = [];
  const jobs: Array<Promise<string>> = [];
  type Cut = Box & { round: string };
  const walk = (el: Element, dim: number, cut: Cut | null): void => {
    if (el === skip || /^(SCRIPT|STYLE|OPTION)$/.test(el.tagName)) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none') return;
    const o = dim * Number(cs.opacity);
    if (o < 0.02) return;
    const b = el.getBoundingClientRect();
    const x = b.left - box.x;
    const y = b.top - box.y;
    const hit = b.width > 0 && b.height > 0 && x < W && y < H && x + b.width > 0 && y + b.height > 0;
    const clips = cs.overflowX !== 'visible' || cs.overflowY !== 'visible';
    if (clips && !hit && el !== root) return;
    const secret = el.matches(HIDE);
    if (hit && cs.visibility !== 'hidden') {
      let st = '';
      let inner = '';
      const inWords = cs.webkitBackgroundClip === 'text';
      for (const prop of PAINT) {
        if (inWords && prop.startsWith('background')) continue;
        const v = cs.getPropertyValue(prop);
        if (!v || v === 'none' || (prop === 'background-color' && /, 0\)$/.test(v)) || (/^border-(top|right|bottom|left)$/.test(prop) && /^0px/.test(v)) || (/radius/.test(prop) && v === '0px')) continue;
        st += `${prop}:${v.replace(/"/g, "'")};`;
      }
      if (secret) st = 'background:gray;border-radius:8px;';
      else if (el instanceof SVGSVGElement) {
        const c = el.cloneNode(true) as SVGSVGElement;
        c.setAttribute('width', '100%');
        c.setAttribute('height', '100%');
        if (cs.fill && !el.getAttribute('fill')) c.style.fill = cs.fill;
        c.style.color = cs.color;
        c.style.cssText += ';display:block;position:static;margin:0;transform:none;filter:none';
        inner = new XMLSerializer().serializeToString(c);
      } else if (el instanceof HTMLImageElement || el instanceof HTMLCanvasElement || el instanceof HTMLVideoElement) {
        const d = still(el, b.width, b.height, cs.objectFit);
        if (d) inner = `<img src="${d}" style="display:block;width:100%;height:100%"/>`;
      } else if (el instanceof HTMLInputElement && /checkbox|radio/.test(el.type)) st = `border-radius:${el.type === 'radio' ? '50%' : '4px'};background:${el.checked ? cs.accentColor === 'auto' ? cs.color : cs.accentColor : 'transparent'};box-shadow:inset 0 0 0 1.5px ${el.checked ? 'transparent' : 'gray'};`;
      /* Backgrounds, and the masks one-color marks are cut with. */
      for (const url of new Set([...st.matchAll(/url\(['"]?(?!data:)([^'")]+)['"]?\)/g)].map((m) => m[1]!))) {
        st = st.split(url).join(`@@${jobs.length}@@`);
        jobs.push(fetched(url));
      }
      if (st || inner) {
        const one = `<div style="position:absolute;box-sizing:border-box;left:${(x - (cut?.x ?? 0)).toFixed(2)}px;top:${(y - (cut?.y ?? 0)).toFixed(2)}px;width:${b.width.toFixed(2)}px;height:${b.height.toFixed(2)}px;${o < 1 ? `opacity:${o.toFixed(3)};` : ''}${esc(st)}">${inner}</div>`;
        out.push(cut ? `<div style="position:absolute;overflow:hidden;left:${cut.x.toFixed(2)}px;top:${cut.y.toFixed(2)}px;width:${cut.w.toFixed(2)}px;height:${cut.h.toFixed(2)}px;${cut.round}">${one}</div>` : one);
      }
    }
    if (secret || el.tagName === 'svg') return;
    let next = cut;
    if (clips && el !== root) {
      const a = cut ?? { x: -1e4, y: -1e4, w: 3e4, h: 3e4, round: '' };
      const nx = Math.max(a.x, x);
      const ny = Math.max(a.y, y);
      const nw = Math.min(a.x + a.w, x + b.width) - nx;
      const nh = Math.min(a.y + a.h, y + b.height) - ny;
      if (nw <= 0 || nh <= 0) return;
      const whole = Math.abs(nw - b.width) < 1 && Math.abs(nh - b.height) < 1;
      next = { x: nx, y: ny, w: nw, h: nh, round: whole ? `border-radius:${cs.borderRadius};` : cut && Math.abs(nw - cut.w) < 1 && Math.abs(nh - cut.h) < 1 ? cut.round : '' };
    }
    [...el.children]
      .map((c, i) => {
        const q = getComputedStyle(c);
        const z = q.position !== 'static' || q.zIndex !== 'auto' ? (Number(q.zIndex) || 0) + (Number(q.zIndex) < 0 ? 0 : 0.5) : 0;
        return { z, i, c };
      })
      .sort((a, c) => a.z - c.z || a.i - c.i)
      .forEach((q) => walk(q.c, o, next));
  };
  walk(root, 1, null);
  let body = out.join('');
  (await Promise.all(jobs)).forEach((d, i) => (body = body.split(`@@${i}@@`).join(d)));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W * k}" height="${H * k}" viewBox="0 0 ${W} ${H}"><foreignObject width="${W}" height="${H}"><div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${W}px;height:${H}px;overflow:hidden">${body.replace(/&nbsp;/g, '&#160;')}</div></foreignObject></svg>`;
  const canvas = document.createElement('canvas');
  canvas.width = W * k;
  canvas.height = H * k;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.fillStyle = getComputedStyle(root).backgroundColor;
  g.fillRect(0, 0, canvas.width, canvas.height);
  const image = new Image();
  await new Promise<void>((ok) => {
    image.onload = image.onerror = () => ok();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  if (image.naturalWidth) {
    await image.decode().catch(() => undefined);
    g.drawImage(image, 0, 0, canvas.width, canvas.height);
  }
  for (const w of words) write(g, w, box, root, k);
  return canvas;
}

function write(g: CanvasRenderingContext2D, w: Word, box: Box, root: Element, k: number): void {
  const c = w.style;
  let alpha = 1;
  for (let e: Element | null = w.el; e && e !== root; e = e.parentElement) alpha *= Number(getComputedStyle(e).opacity);
  g.save();
  g.globalAlpha = alpha;
  g.font = `${c.fontStyle} ${c.fontWeight} ${parseFloat(c.fontSize) * k}px ${c.fontFamily}`;
  if ('letterSpacing' in g) g.letterSpacing = c.letterSpacing === 'normal' ? '0px' : `${parseFloat(c.letterSpacing) * k}px`;
  /* Words filled with a gradient: its first color. */
  g.fillStyle = (c.webkitBackgroundClip === 'text' && /rgba?\([^)]+\)/.exec(c.backgroundImage)?.[0]) || c.color;
  g.textBaseline = 'alphabetic';
  const m = g.measureText('Hg');
  const up = m.fontBoundingBoxAscent / k;
  const down = m.fontBoundingBoxDescent / k;
  const x = w.x - box.x;
  const y = w.y - box.y;
  let text = c.textTransform === 'uppercase' ? w.text.toUpperCase() : w.text;
  if (w.field) {
    const X = x + parseFloat(c.paddingLeft);
    if (w.field === 'hint') g.globalAlpha *= 0.6;
    g.beginPath();
    g.rect(x * k, y * k, (w.w - parseFloat(c.paddingRight)) * k, w.h * k);
    g.clip();
    if (w.el.tagName !== 'TEXTAREA') g.fillText(text, X * k, (y + (w.h + up - down) / 2) * k);
    else {
      const lh = parseFloat(c.lineHeight) || parseFloat(c.fontSize) * 1.4;
      let Y = y + parseFloat(c.paddingTop) + (lh + up - down) / 2 - w.el.scrollTop;
      for (const para of text.split('\n')) {
        let line = '';
        for (const word of para.split(' ')) {
          const more = line ? `${line} ${word}` : word;
          if (line && g.measureText(more).width / k > w.w - parseFloat(c.paddingLeft) * 2) {
            g.fillText(line, X * k, Y * k);
            Y += lh;
            line = word;
          } else line = more;
        }
        g.fillText(line, X * k, Y * k);
        Y += lh;
      }
    }
  } else {
    const q = w.clip;
    if (q && (w.x + w.w > q.r + 0.5 || w.y + w.h > q.b + 0.5 || w.y < q.t - 0.5 || w.x < q.l - 0.5)) {
      g.beginPath();
      g.rect((q.l - box.x) * k, (q.t - box.y) * k, (q.r - q.l) * k, (q.b - q.t) * k);
      g.clip();
      if (q.dots && w.x + w.w > q.r + 0.5) {
        while (text && g.measureText(`${text}…`).width > (q.r - w.x) * k) text = text.slice(0, -1);
        text += '…';
      }
    }
    g.fillText(text, x * k, (y + (w.h - up - down) / 2 + up) * k);
  }
  g.restore();
}
