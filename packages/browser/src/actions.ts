/**
 * The live view's account of what a bot just did in its browser (the canvas
 * update, B1): one line a person reads, and where on the page it happened.
 *
 * Labels are built from what LABELS an element, never from what is in it:
 * the typed text, a password, a card number and anything shaped like a token
 * stay out, whether or not the field announced itself as secret. A name that
 * looks like one of those is replaced by what the element is ("a text box").
 */

import { containsCardNumber } from './redaction.js';

export interface ActionBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Longest name a label quotes; a button's whole paragraph is not its name. */
const MAX_NAME = 48;

/** Twenty-plus letters and digits with no space: an API key, a session id, a reset link's token. */
const TOKENISH = /[A-Za-z0-9_\-+/=]{20,}/;

/** A name fit to quote, or null when there is none or it may carry something private. */
export function safeName(raw: string | null | undefined): string | null {
  const name = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!name) return null;
  if (containsCardNumber(name)) return null;
  for (const word of name.split(' ')) {
    if (TOKENISH.test(word) && /\d/.test(word) && /[A-Za-z]/.test(word)) return null;
  }
  return name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1).trimEnd()}…` : name;
}

/** What an element is, for when it has no name to quote. */
export function noun(role: string, tag: string): string {
  const r = role.toLowerCase();
  const nouns: Record<string, string> = {
    button: 'a button',
    link: 'a link',
    textbox: 'a text box',
    searchbox: 'a search box',
    search: 'a search box',
    checkbox: 'a checkbox',
    radio: 'a radio button',
    switch: 'a switch',
    tab: 'a tab',
    menuitem: 'a menu item',
    option: 'an option',
    combobox: 'a list',
    select: 'a list',
    summary: 'a section heading',
    password: 'a password field',
    email: 'an email field',
    url: 'an address field',
    tel: 'a phone field',
    number: 'a number field',
    date: 'a date field',
    file: 'a file field',
  };
  return nouns[r] ?? (tag.toLowerCase() === 'textarea' ? 'a text box' : 'an element');
}

function called(name: string | null, role: string, tag: string): string {
  return name ? JSON.stringify(name) : noun(role, tag);
}

export function clickedLabel(name: string | null, role: string, tag: string): string {
  return `Clicked ${called(safeName(name), role, tag)}`;
}

/** Never the text: only where it went. */
export function typedLabel(name: string | null, role: string, tag: string, submitted: boolean): string {
  return `Typed into ${called(safeName(name), role, tag)}${submitted ? ' and pressed Enter' : ''}`;
}

/** The option is named unless the field is private (a card's expiry, anything withheld). */
export function choseLabel(name: string | null, chosen: string | null, role: string, tag: string, privateField: boolean): string {
  const option = privateField ? null : safeName(chosen);
  return `Chose ${option ? JSON.stringify(option) : 'an option'} in ${called(safeName(name), role, tag)}`;
}

/** `Opened example.com`: the host, not the address, whose query string can carry anything. */
export function openedLabel(url: string, inNewTab = false): string {
  let host = '';
  try {
    const u = new URL(url);
    host = u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.replace(/^www\./, '') : '';
  } catch {
    host = '';
  }
  if (!host) return inNewTab ? 'Opened a new tab' : 'Opened a blank page';
  return `Opened ${host}${inNewTab ? ' in a new tab' : ''}`;
}

/**
 * Keep a box only when some of it is on screen: an outline drawn off the edge
 * of the frame is an outline round nothing.
 */
export function onScreen(box: { x: number; y: number; width: number; height: number } | null, viewport: { width: number; height: number } | null): ActionBox | null {
  if (!box || !viewport) return null;
  if (box.width <= 0 || box.height <= 0) return null;
  if (box.x + box.width <= 0 || box.y + box.height <= 0 || box.x >= viewport.width || box.y >= viewport.height) return null;
  const r = (n: number): number => Math.round(n * 10) / 10;
  return { x: r(box.x), y: r(box.y), w: r(box.width), h: r(box.height) };
}
