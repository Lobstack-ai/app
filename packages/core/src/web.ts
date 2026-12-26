/**
 * The person's own browser (server/src/rpcWeb.ts, browser/src/person.ts).
 * Owner only, and never an agent's: agents have browsers of their own.
 */

export type WebErrorKind = 'offline' | 'no-site' | 'refused' | 'slow' | 'unsafe' | 'loop' | 'crashed' | 'blocked' | 'other';

export interface WebTab {
  id: string;
  /** '' on a new tab. */
  url: string;
  title: string;
  /** A data: address, so the window fetches nothing itself. */
  icon: string | null;
  loading: boolean;
  /** Why the page did not open, in words, with the browser's own code after it. */
  error: { kind: WebErrorKind; title: string; text: string; code: string } | null;
  zoom: number;
  canBack: boolean;
  canForward: boolean;
}

export interface WebDownload {
  id: string;
  name: string;
  /** The site it came from. */
  from: string;
  state: 'going' | 'done' | 'failed' | 'cancelled';
  got: number;
  total: number | null;
  /** Where it was saved, once it is. */
  path: string | null;
  at: string;
}

export interface WebMark {
  id: string;
  name: string;
  url: string;
  icon: string | null;
}

/** What a page wants an answer to before it goes on. */
export type WebAsk =
  | { id: string; tabId: string; kind: 'alert' | 'confirm' | 'prompt' | 'leave'; from: string; text: string; value: string }
  | { id: string; tabId: string; kind: 'files'; from: string; many: boolean; accept: string }
  /** A list on the page. The browser draws it outside the page, so the window draws it here. */
  | { id: string; tabId: string; kind: 'choose'; box: WebBox; options: Array<{ label: string; group: string | null; disabled: boolean; on: boolean }> };

export interface WebBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const WEB_SEARCHES = ['duckduckgo', 'google', 'bing', 'brave', 'ecosia'] as const;
export type WebSearchEngine = (typeof WEB_SEARCHES)[number];

export interface WebState {
  rev: number;
  /** 'starting' while Chromium opens; 'stopped' when it could not, and `problem` says why. */
  status: 'ready' | 'starting' | 'stopped';
  problem: string | null;
  tabs: WebTab[];
  active: string;
  /** How many closed tabs can come back. */
  closed: number;
  marks: WebMark[];
  showMarks: boolean;
  downloads: WebDownload[];
  ask: WebAsk | null;
  /** A page opened a window nobody clicked for. It was held back. */
  held: { url: string; from: string } | null;
  search: WebSearchEngine;
}

export interface WebFrame {
  n: number;
  tabId: string;
  /** JPEG, base64. */
  data: string;
  /** The page's own size, in its CSS pixels. */
  w: number;
  h: number;
}

/** The page area, in the window's CSS pixels, and the screen's scale. */
export interface WebView {
  width: number;
  height: number;
  scale: number;
}

export type WebModifier = 'Alt' | 'Control' | 'Meta' | 'Shift';

/** The person's input. Points are in the window's CSS pixels, from the page area's corner. */
export type WebInput =
  | { kind: 'mouse'; type: 'move' | 'down' | 'up'; x: number; y: number; button?: 'left' | 'right' | 'middle'; clicks?: number; modifiers?: WebModifier[] }
  | { kind: 'wheel'; x: number; y: number; dx: number; dy: number; modifiers?: WebModifier[] }
  | { kind: 'key'; type: 'down' | 'up'; key: string; modifiers?: WebModifier[] }
  | { kind: 'text'; text: string };

/** What is under a right-click. */
export interface WebUnder {
  link: string | null;
  image: string | null;
  selected: string;
  editable: boolean;
  /** The page has a menu of its own there. */
  own: boolean;
}

export interface WebVisit {
  id: string;
  url: string;
  title: string;
  at: string;
}

export const WEB_ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;
export const WEB_UPLOAD_MAX = 18 * 1024 * 1024;

const SEARCH_AT: Record<WebSearchEngine, string> = {
  duckduckgo: 'https://duckduckgo.com/?q=',
  google: 'https://www.google.com/search?q=',
  bing: 'https://www.bing.com/search?q=',
  brave: 'https://search.brave.com/search?q=',
  ecosia: 'https://www.ecosia.org/search?q=',
};
export const WEB_SEARCH_NAMES: Record<WebSearchEngine, string> = { duckduckgo: 'DuckDuckGo', google: 'Google', bing: 'Bing', brave: 'Brave Search', ecosia: 'Ecosia' };

export type WebTyped = { kind: 'open'; url: string; /** The person did not say http or https. */ guessed: boolean } | { kind: 'search'; url: string } | { kind: 'no'; why: string };

/** What the person typed in the address bar: an address, or words to search for. */
export function readAddress(raw: string, engine: WebSearchEngine): WebTyped {
  const text = raw.trim();
  if (!text) return { kind: 'no', why: 'Type an address, or something to search for' };
  if (text.length > 8000) return { kind: 'no', why: 'That address is too long' };
  const search = (): WebTyped => ({ kind: 'search', url: SEARCH_AT[engine] + encodeURIComponent(text) });
  const open = (value: string, guessed: boolean): WebTyped => {
    try {
      const url = new URL(value);
      return url.hostname ? { kind: 'open', url: url.href, guessed } : search();
    } catch {
      return search();
    }
  };
  if (/^https?:\/\//i.test(text)) return open(text, false);
  const host = /^(\[[0-9a-f:.]+\]|[^\s/?#:@]+)(:\d{1,5})?(?=$|[/?#])/i.exec(text);
  if (!host && /^(file|chrome|edge|about|javascript|data|view-source|chrome-extension|ftp|blob):/i.test(text)) return { kind: 'no', why: 'Only web pages open here' };
  if (/\s/.test(text.split(/[/?#]/)[0]!) || !host) return search();
  const name = host[1]!.toLowerCase();
  const here = name === 'localhost' || name.endsWith('.localhost') || name.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(name);
  if (here) return open(`http://${text}`, false);
  if (host[2]) return open(`http://${text}`, false);
  if (/\.([a-z]{2,63}|xn--[a-z0-9-]+)$/i.test(name) && !name.startsWith('.') && !name.includes('..')) return open(`https://${text}`, true);
  return search();
}
