import { useSyncExternalStore } from 'react';
import { PAPERS_US, PAPERS_WORLD, type PaperName, type Printers } from '@harness/core';
import { esc } from '../lib/preview/escape.js';
import { drawPage, openPdf } from '../lib/preview/pdf.js';
import type { Actions } from '../state/app.js';
import { attachmentBytes } from '../lib/attachmentUrl.js';
import { kept } from './kept.js';
import { regionPrefs } from './prefs.js';
import type { Printable } from './printOf.js';
import { base64 } from './saveFile.js';

/** What there is to print, as pages, and the printers. One sheet for every app (shell/tools/Print.tsx). */

/** A file here, something an agent made, a tab, or a page a window writes out (printOf.ts). */
export type ToPrint = { path: string; name: string } | { kept: string; name: string } | { tab: string; name: string } | { name: string; body: string };
export const toPrint = (x: Printable): ToPrint => ('tab' in x ? x : { name: x.name, body: x.pages.map((h) => `<section>${h}</section>`).join('') });

/** The design's printed page: dark words on white, whatever the desktop looks like. The service's own files use the same (server print.ts). */
const CSS = `@page{margin:0.75in}*{box-sizing:border-box}body{margin:0;font:14px/22px system-ui,'Segoe UI',Roboto,'Helvetica Neue',sans-serif;color:#1A1B1F}
h1{font-size:26px;line-height:32px;margin:0 0 18px;font-weight:600}h2{font-size:16px;margin:20px 0 4px;font-weight:600;break-after:avoid}p{margin:0 0 10px}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;vertical-align:top;padding:7px 10px 7px 0;border-bottom:1px solid #DDDEE3}thead{display:table-header-group}tr{break-inside:avoid}
pre{margin:0;font:11.5px/15.5px ui-monospace,Consolas,Menlo,monospace;white-space:pre-wrap}ul,ol{margin:0 0 10px;padding-left:20px}section+section{break-before:page}img{max-width:100%}
.by{color:#666;margin-top:16px}.words{white-space:pre-wrap;overflow-wrap:anywhere}.ev{display:flex;gap:16px}.ev span{width:90px;color:#666;flex:none}`;
export const htmlOf = (name: string, body: string, land: boolean): string => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(name)}</title><style>${CSS}${land ? '@page{size:landscape}' : ''}</style></head><body>${body}</body></html>`;
const OFFICE = /\.(docx|xlsx)$/i;

async function bytesAt(actions: Actions, path: string): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for (let offset: number | null = 0; offset !== null; ) {
    const got: { base64: string; next: number | null } = await actions.transport.request('files.read', { path, offset });
    parts.push(Uint8Array.from(atob(got.base64), (c) => c.charCodeAt(0)));
    offset = got.next;
  }
  const bytes = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  parts.reduce((n, x) => (bytes.set(x, n), n + x.length), 0);
  return bytes;
}
/** A Word or Excel file read by the window, which has a reader for them, so it can be laid out. */
async function officeBody(bytes: Uint8Array, name: string): Promise<string> {
  const { readDocx, readXlsx } = await import('../lib/preview/ooxml.js');
  if (/\.docx$/i.test(name)) return readDocx(bytes).html;
  return readXlsx(bytes)
    .map((s) => `<h2>${esc(s.name)}</h2><table><tbody>${s.rows.map((r) => `<tr>${Array.from(r, (c) => `<td>${esc(c?.text ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`)
    .join('');
}

export interface Ready {
  id: string;
  name: string;
  /** Each page as a picture, 200 dots an inch, and its size in points. */
  pages: Array<{ src: string; w: number; h: number }>;
}
const DPI = 200;
async function pictures(pdf: string, most = Infinity): Promise<Ready['pages']> {
  const doc = await openPdf(Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0)));
  try {
    const out: Ready['pages'] = [];
    for (let i = 1; i <= Math.min(doc.numPages, most); i += 1) {
      const canvas = document.createElement('canvas');
      const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
      const { width, height } = await drawPage(doc, i, canvas, DPI / 72 / ratio);
      out.push({ src: canvas.toDataURL('image/jpeg', 0.9), w: (width * ratio * 72) / DPI, h: (height * ratio * 72) / DPI });
    }
    return out;
  } finally {
    void doc.loadingTask.destroy();
  }
}
export async function makeReady(actions: Actions, what: ToPrint | { approvalId: string }, land: boolean): Promise<Ready> {
  const ask = actions.transport;
  if ('approvalId' in what) {
    const got = await ask.request('print.asked', what);
    return { id: got.id, name: got.name, pages: await pictures(got.pdf) };
  }
  const office = OFFICE.test(what.name) && ('path' in what || 'kept' in what);
  const bytes = 'kept' in what ? await attachmentBytes(what.kept) : office ? await bytesAt(actions, (what as { path: string }).path) : null;
  const body = 'body' in what ? what.body : office ? await officeBody(bytes!, what.name) : null;
  const got = await ask.request('print.make', body !== null ? { html: htmlOf(what.name, body, land), name: what.name } : 'tab' in what ? { tab: what.tab } : bytes ? { base64: base64(bytes), name: what.name } : { path: (what as { path: string }).path });
  return { id: got.id, name: what.name || got.name, pages: await pictures(got.pdf) };
}
/** What an agent wants on paper, as its card shows it: the first page, and what it asked for. */
export interface AskedPages {
  first: Ready['pages'];
  count: number;
  printer: string;
  copies: number;
  color: boolean;
  /** That printer is on for agents. */
  ok: boolean;
}
export async function askedPages(actions: Actions, approvalId: string): Promise<AskedPages> {
  const got = await actions.transport.request('print.asked', { approvalId });
  const doc = await openPdf(Uint8Array.from(atob(got.pdf), (c) => c.charCodeAt(0)));
  const count = doc.numPages;
  void doc.loadingTask.destroy();
  return { first: await pictures(got.pdf, 1), count, printer: got.printer, copies: got.copies, color: got.color, ok: got.ok };
}
/** Only what this window writes out can be laid out again the other way. The rest is turned on its paper. */
export const relays = (what: ToPrint | { approvalId: string }): boolean => 'body' in what || (('path' in what || 'kept' in what) && OFFICE.test(what.name));

/* ---------------- sides of paper ---------------- */

export interface Laid {
  /** Points. */
  w: number;
  h: number;
  /** Where each page goes on it, in points from its top left. */
  cells: Array<{ page: number; x: number; y: number; w: number; h: number }>;
}
/** Pages on sides: 1, 2 or 4 to each, as big as fits, in the middle. */
export function lay(pages: ReadonlyArray<{ w: number; h: number }>, picked: readonly number[], up: 1 | 2 | 4, paper: readonly [number, number], land: boolean): Laid[] {
  /* Two upright pages sit side by side on a wide sheet. */
  const wide = up === 2 ? !land : land;
  const [w, h] = wide ? [paper[1], paper[0]] : [paper[0], paper[1]];
  const cols = up === 1 ? 1 : 2;
  const rows = up === 4 ? 2 : 1;
  const [cw, ch] = [w / cols, h / rows];
  const out: Laid[] = [];
  for (let i = 0; i < picked.length; i += up) {
    out.push({
      w,
      h,
      cells: picked.slice(i, i + up).map((page, j) => {
        const p = pages[page]!;
        const k = Math.min(cw / p.w, ch / p.h) * (up === 1 ? 1 : 0.96);
        const [pw, ph] = [p.w * k, p.h * k];
        return { page, x: (j % cols) * cw + (cw - pw) / 2, y: Math.floor(j / cols) * ch + (ch - ph) / 2, w: pw, h: ph };
      }),
    });
  }
  return out;
}
/** One side as the picture that goes to paper. */
export async function drawSide(side: Laid, pages: Ready['pages'], color: boolean): Promise<string> {
  const k = DPI / 72;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(side.w * k);
  canvas.height = Math.round(side.h * k);
  const g = canvas.getContext('2d')!;
  g.fillStyle = 'white';
  g.fillRect(0, 0, canvas.width, canvas.height);
  for (const c of side.cells) {
    const image = new Image();
    image.src = pages[c.page]!.src;
    await image.decode();
    g.drawImage(image, c.x * k, c.y * k, c.w * k, c.h * k);
  }
  if (!color) {
    /* By hand: not every window can draw through a filter. */
    const all = g.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < all.data.length; i += 4) all.data[i] = all.data[i + 1] = all.data[i + 2] = all.data[i]! * 0.299 + all.data[i + 1]! * 0.587 + all.data[i + 2]! * 0.114;
    g.putImageData(all, 0, 0);
  }
  return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]!;
}

/* ---------------- printers ---------------- */

/** What the sheet starts with: the one used last, or one picked in Settings. */
export const usedPrinter = kept('harness.printer', { start: 'last', last: '' });

let printers: Printers | null = null;
const heard = new Set<() => void>();
export const putPrinters = (next: Printers | null): void => {
  printers = next;
  heard.forEach((h) => h());
};
export const usePrinters = (): Printers | null =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    () => printers,
    () => null,
  );
let reading: Promise<Printers | null> | null = null;
export function readPrinters(actions: Actions): Promise<Printers | null> {
  return (reading ??= actions.transport
    .request('machine.printers', {})
    .then(
      (now) => {
        putPrinters(now);
        return now;
      },
      () => null,
    )
    .finally(() => (reading = null)));
}
/** The papers of where the person is: Letter in North America, A4 everywhere else. */
export function papersHere(): readonly PaperName[] {
  const region = regionPrefs.get().region || new Intl.Locale(navigator.language).maximize().region || 'US';
  return /^(US|CA|MX)$/i.test(region) ? PAPERS_US : PAPERS_WORLD;
}

/* ---------------- the sheet ---------------- */

export interface PrintAsk {
  what: ToPrint | { approvalId: string };
  /** What an agent asked for, to start from. */
  printer?: string;
  copies?: number;
  color?: boolean;
  /** After it is sent. */
  sent?: () => void;
}
let ask: PrintAsk | null = null;
const listeners = new Set<() => void>();
export const printSheet = {
  open: (a: PrintAsk): void => {
    ask = a;
    listeners.forEach((l) => l());
  },
  close: (): void => {
    ask = null;
    listeners.forEach((l) => l());
  },
  now: (): PrintAsk | null => ask,
  hear: (l: () => void): (() => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
