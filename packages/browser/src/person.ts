/**
 * What the person's own browser needs of a page (server/src/webBrowser.ts).
 *
 * The functions here run INSIDE the page, serialised, so each stands alone.
 * They read; the two that write (`chooseOption`, the find marks) do only what
 * a browser's own interface would.
 */

import type { BrowserContext } from 'playwright-core';
import { launchPersistent, launchTargets, usesOsKeychain, type LaunchTarget, type PersistentOptions } from './launch.js';
import { noBrowserAutofill } from './session.js';
import type * as Api from './person.api.js';
import type { AtPoint } from './person.api.js';


/** Open Chromium on the person's profile. Never one of the agents' profiles: theirs are elsewhere, and each profile holds a lock. */
export async function openPersonal(dir: string, options: PersistentOptions, targets: readonly LaunchTarget[] = launchTargets()): Promise<{ context: BrowserContext; target: LaunchTarget }> {
  // Decided while the folder is still empty: the next line puts a file in it, and only a new profile may move to the keychain.
  usesOsKeychain(dir);
  noBrowserAutofill(dir);
  const { chromium } = await import('playwright-core');
  const out = await launchPersistent(chromium, dir, options, targets);
  // tsx wraps functions in `__name`, which no page has (session.ts, launch).
  await out.context.addInitScript('globalThis.__name = globalThis.__name || ((fn) => fn);');
  return out;
}

export function atPoint([x, y]: [number, number]): AtPoint {
  let el: Element | null = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner: Element | null = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  const none: AtPoint = { frame: null, cursor: 'default', link: null, image: null, editable: false, choose: null };
  if (!el) return none;
  if (el instanceof HTMLIFrameElement || el instanceof HTMLFrameElement) {
    const r = el.getBoundingClientRect();
    el.setAttribute('data-lob-at', '');
    return { ...none, frame: { x: x - r.left - el.clientLeft, y: y - r.top - el.clientTop } };
  }
  const up = (test: (e: Element) => boolean): Element | null => {
    for (let e: Element | null = el; e; e = e.parentElement ?? (e.getRootNode() as ShadowRoot).host ?? null) if (test(e)) return e;
    return null;
  };
  const link = up((e) => e instanceof HTMLAnchorElement && Boolean(e.href)) as HTMLAnchorElement | null;
  const field = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/.test(el.type));
  const editable = (field && !(el as HTMLInputElement).readOnly && !(el as HTMLInputElement).disabled) || (el as HTMLElement).isContentEditable === true;
  let cursor = getComputedStyle(el).cursor.replace(/^.*,\s*/, '') || 'auto';
  if (cursor === 'auto') {
    cursor = 'default';
    if (link) cursor = 'pointer';
    else if (field || (el as HTMLElement).isContentEditable) cursor = 'text';
    else {
      const at = document.caretRangeFromPoint(x, y);
      if (at && at.startContainer.nodeType === 3 && getComputedStyle(el).userSelect !== 'none') {
        const range = document.createRange();
        range.selectNodeContents(at.startContainer);
        for (const r of range.getClientRects()) if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) cursor = 'text';
      }
    }
  }
  let choose: AtPoint['choose'] = null;
  if (el instanceof HTMLOptionElement || el instanceof HTMLOptGroupElement) el = el.closest('select') ?? el;
  if (el instanceof HTMLSelectElement && !el.disabled && !el.multiple && el.size <= 1) {
    const r = el.getBoundingClientRect();
    choose = {
      x: r.left,
      y: r.top,
      w: r.width,
      h: r.height,
      options: [...el.options].slice(0, 2000).map((o) => {
        const group = o.parentElement instanceof HTMLOptGroupElement ? o.parentElement : null;
        return { label: o.label || o.text, group: group?.label ?? null, disabled: o.disabled || group?.disabled === true, on: o.selected };
      }),
    };
  }
  const image = el instanceof HTMLImageElement ? el.currentSrc || el.src || null : null;
  return { frame: null, cursor, link: link?.href ?? null, image, editable, choose };
}

/** Pick an option as the browser's own list would: the value, then the events a page listens for. */
export function chooseOption([x, y, index]: [number, number, number]): boolean {
  let el: Element | null = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner: Element | null = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  if (!(el instanceof HTMLSelectElement) || !el.options[index]) return false;
  el.focus();
  if (el.selectedIndex === index) return true;
  el.selectedIndex = index;
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

/** The words selected in this document: a field's own selection, or the page's. A password is never read. */
export function selectedText(): string {
  let el: Element | null = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  if (el instanceof HTMLInputElement && el.type === 'password') return '';
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    try {
      const { selectionStart: a, selectionEnd: b } = el;
      if (a !== null && b !== null && a !== b) return el.value.slice(a, b);
    } catch {
      /* a field with no selection of its own */
    }
  }
  return String(getSelection() ?? '');
}

/** Hears whether the page answers the next right-click itself. */
export function watchMenu(): void {
  const w = window as unknown as { __lobMenu?: boolean };
  w.__lobMenu = false;
  addEventListener('contextmenu', (e) => setTimeout(() => (w.__lobMenu = e.defaultPrevented)), { once: true, capture: true });
}
export function hadMenu(): boolean {
  return (window as unknown as { __lobMenu?: boolean }).__lobMenu === true;
}

/**
 * Find words on the page. Marks every match with the CSS Highlight API, which
 * draws over the text and changes nothing in the page, and brings the one
 * asked for into view. Returns how many there are here; -1 for `show` only counts.
 */
export function findWords([text, show]: [string, number]): number {
  type Marks = { text: string; all: Range[] };
  const w = window as unknown as { __lobFind?: Marks };
  const css = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  const Mark = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  if (!text) {
    css?.delete('lob-find');
    css?.delete('lob-find-at');
    delete w.__lobFind;
    return 0;
  }
  if (w.__lobFind?.text !== text || w.__lobFind.all.some((r) => !r.startContainer.isConnected)) {
    const all: Range[] = [];
    const want = text.toLowerCase();
    const run = { said: '', parts: [] as Array<{ node: Text; at: number }> };
    const flush = (): void => {
      const low = run.said.toLowerCase();
      const spot = (at: number, end: boolean): [Text, number] => {
        let k = run.parts.length - 1;
        while (k > 0 && (end ? run.parts[k]!.at >= at : run.parts[k]!.at > at)) k -= 1;
        const part = run.parts[k]!;
        return [part.node, Math.min(part.node.data.length, at - part.at)];
      };
      for (let i = low.length === run.said.length ? low.indexOf(want) : -1; i >= 0 && all.length < 5000; i = low.indexOf(want, i + want.length)) {
        const range = document.createRange();
        range.setStart(...spot(i, false));
        range.setEnd(...spot(i + want.length, true));
        all.push(range);
      }
      run.said = '';
      run.parts = [];
    };
    const walk = (root: Node): void => {
      for (let n = root.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) {
          run.parts.push({ node: n as Text, at: run.said.length });
          run.said += (n as Text).data.replace(/\s/g, ' ');
        } else if (n instanceof Element) {
          if (/^(script|style|noscript|template|select|textarea)$/i.test(n.tagName)) continue;
          const s = getComputedStyle(n);
          if (s.display === 'none' || s.visibility === 'hidden') continue;
          const block = !s.display.startsWith('inline') || n.tagName === 'BR';
          if (block) flush();
          walk(n.shadowRoot ?? n);
          if (block) flush();
        }
      }
    };
    if (document.body) walk(document.body);
    flush();
    w.__lobFind = { text, all };
    if (css && Mark) {
      if (!document.getElementById('lob-find-style')) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync('::highlight(lob-find){background:#ffe27a;color:#1d1d1f}::highlight(lob-find-at){background:#ff9f2e;color:#1d1d1f}');
        document.adoptedStyleSheets = [...document.adoptedStyleSheets.filter((x) => !(x as unknown as { lob?: boolean }).lob), Object.assign(sheet, { lob: true })];
      }
      css.set('lob-find', new Mark(...all));
    }
  }
  const { all } = w.__lobFind;
  const at = show >= 0 ? all[show] : undefined;
  if (css && Mark) {
    if (at) css.set('lob-find-at', Object.assign(new Mark(at) as object, { priority: 1 }));
    else css.delete('lob-find-at');
  }
  if (at) (at.startContainer.parentElement ?? document.body).scrollIntoView({ block: 'center', inline: 'nearest' });
  return all.length;
}

/** The page's own icon, if it names one. */
export function iconAddress(): string {
  const all = [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon" i]')].filter((l) => l.href);
  const small = all.find((l) => /(^|\s)(32x32|48x48|any)(\s|$)/i.test(l.sizes?.value ?? '')) ?? all[0];
  return small?.href ?? (/^https?:$/.test(location.protocol) ? new URL('/favicon.ico', location.href).href : '');
}

/* The daemon is compiled without a page's types, so it reads person.api.ts. This is where the two would stop matching. */
const _same: typeof Api = { openPersonal, atPoint, chooseOption, selectedText, watchMenu, hadMenu, findWords, iconAddress };
void _same;
