import { PICKER_SOURCE, withPicker } from '@harness/core';
import { FRAME_CSP, FRAME_CSP_SCRIPTS } from '../../lib/preview/htmlFrame.js';
import { attachmentPageHref } from '../../lib/attachmentUrl.js';

/*
 * Point and ask (C4), the app's side: how the frame is built when the person
 * is pointing, and what the app believes of a message from it.
 *
 * The script that runs in the frame is core/src/framePicker.ts; read its
 * header first. The frame keeps its sandbox -- never `allow-same-origin` --
 * so the only way anything leaves it is a message, and every message is
 * checked here: it must come from THIS frame's window, carry the picker's
 * source tag, and have the right shape. Anything else is ignored. With
 * "Run scripts" on, the page's own scripts can post the same shape; the worst
 * they can do is describe an element, which a person then reads before
 * sending.
 */

/** What the person pointed at. */
export interface Picked {
  /** A CSS selector path from the body: `main > section.hero > a.cta`. */
  selector: string;
  /** The element as a chip reads it: `a.cta`, `h1#title`. */
  tag: string;
  text: string;
  html: string;
  box: { x: number; y: number; w: number; h: number };
}

export type PickerMessage =
  | { type: 'ready' }
  | { type: 'pick'; picked: Picked }
  | { type: 'escape' }
  /** Ctrl/Cmd+wheel or a pinch over the frame, at a point in the frame's own pixels. */
  | { type: 'wheel'; dx: number; dy: number; x: number; y: number }
  /** A zoom shortcut pressed while focus was inside the frame. */
  | { type: 'key'; key: '0' | '1' | '=' | '+' | '-' };

const str = (v: unknown, max: number): string | null => (typeof v === 'string' ? v.slice(0, max) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * The message, if it is one from the picker in `frame`; null for anything
 * else -- another frame, another window, the page's own chatter, a wrong
 * shape.
 */
export function readPickerMessage(event: { source: unknown; data: unknown }, frame: unknown): PickerMessage | null {
  if (!frame || event.source !== frame) return null;
  const d = event.data;
  if (!d || typeof d !== 'object') return null;
  const m = d as Record<string, unknown>;
  if (m['source'] !== PICKER_SOURCE) return null;
  switch (m['type']) {
    case 'ready':
      return { type: 'ready' };
    case 'escape':
      return { type: 'escape' };
    case 'wheel': {
      const dx = num(m['dx']);
      const dy = num(m['dy']);
      const x = num(m['x']);
      const y = num(m['y']);
      return dx === null || dy === null || x === null || y === null ? null : { type: 'wheel', dx, dy, x, y };
    }
    case 'key': {
      const key = m['key'];
      return key === '0' || key === '1' || key === '=' || key === '+' || key === '-' ? { type: 'key', key } : null;
    }
    case 'pick': {
      const selector = str(m['selector'], 400);
      const tag = str(m['tag'], 120);
      const text = str(m['text'], 300);
      const html = str(m['html'], 4000);
      const b = m['box'] as Record<string, unknown> | null | undefined;
      const box = b && typeof b === 'object' ? { x: num(b['x']), y: num(b['y']), w: num(b['w']), h: num(b['h']) } : null;
      if (!selector || !tag || text === null || html === null || !box) return null;
      if (box.x === null || box.y === null || box.w === null || box.h === null) return null;
      return { type: 'pick', picked: { selector, tag, text, html, box: { x: box.x, y: box.y, w: box.w, h: box.h } } };
    }
    default:
      return null;
  }
}

/** The most of a selection a change request carries, all of it together. */
export const SELECTION_MAX = 3000;

/** Long text cut on a word, with an ellipsis. */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * The element, described for the bot in plain words: where it is, what it
 * says, and its markup. Capped, with the markup giving way first.
 */
export function describePicked(p: Picked): string {
  const head = [`The element at: ${p.selector}`, p.text ? `Its text: “${clip(p.text, 240)}”` : 'It has no text of its own.'].join('\n');
  const room = SELECTION_MAX - head.length - '\nIts HTML:\n'.length;
  return `${head}\nIts HTML:\n${clip(p.html.trim(), Math.max(200, room))}`.slice(0, SELECTION_MAX);
}

/** The chip in the ask panel: `<button.cta> “Get started”`. */
export function pickedChip(p: Picked): { tag: string; text: string } {
  return { tag: `<${p.tag}>`, text: p.text ? `“${clip(p.text, 48)}”` : '' };
}

/** A nonce for the srcdoc frame: fresh per frame, base64url. */
export function makeNonce(): string {
  const bytes = new Uint8Array(18);
  globalThis.crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * The srcdoc for a frame with the picker in it. With the page's scripts off
 * the policy allows the nonce and nothing else; on, it is the usual inline
 * policy (a nonce beside 'unsafe-inline' would switch the page's scripts off).
 */
export function pickerSrcdoc(html: string, scripts: boolean, nonce: string): string {
  const policy = scripts ? FRAME_CSP_SCRIPTS : `${FRAME_CSP}; script-src 'nonce-${nonce}'`;
  const head = `<meta http-equiv="Content-Security-Policy" content="${policy.replace(/"/g, '&quot;')}"><base target="_blank">`;
  const page = withPicker(html, nonce);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(page);
  return doctype ? `${doctype[0]}${head}${page.slice(doctype[0].length)}` : `${head}${page}`;
}

/** The daemon's page route with the picker, for the desktop shell (see framePicker.ts). */
export function pickerPageHref(sha256: string, scripts: boolean): string {
  return `${attachmentPageHref(sha256)}?point=1${scripts ? '' : '&scripts=0'}`;
}
