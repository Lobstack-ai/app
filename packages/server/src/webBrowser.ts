/**
 * The person's own browser: a real Chromium on their own profile, drawn into
 * the Browser window, with their mouse and keys going back to it.
 *
 * WHY NOT A NATIVE WEB VIEW. A web view sits above everything the app draws.
 * LobstackOS windows overlap, so a page would cover the window in front of it,
 * every menu and every notice, on Windows and macOS alike, and the web build
 * has no such view at all. An iframe is no answer either: most sites refuse to
 * be framed. Drawing the page works the same in all three, and it uses the
 * Edge, Chrome or Chromium the agents' browsers already use (launch.ts).
 *
 * WHY IN THE DAEMON. An agent's browser lives in the process its engine
 * starts, and the daemon watches it through a socket (liveBrowser.ts). This
 * one has no engine, so there is no socket: nothing but this object can reach
 * it, and nothing here is a tool an agent has. The profile is a folder of its
 * own, never one of the agents'.
 *
 * PICTURES GO ONLY WHERE THEY ARE ASKED FOR. The window asks for the next
 * picture and is answered when there is one (`next`). Nothing is broadcast, so
 * another person on a shared workspace is never sent this page, and a slow
 * window simply asks less often and is given the newest one.
 */

import { randomUUID } from 'node:crypto';
import { constants, mkdirSync, readFileSync } from 'node:fs';
import { chmod, copyFile, link, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { lookup } from 'node:dns/promises';
import { homedir, networkInterfaces } from 'node:os';
import { basename, extname, isAbsolute, join } from 'node:path';
import {
  ErrorCodes,
  ProtocolError,
  readAddress,
  WEB_SEARCHES,
  WEB_UPLOAD_MAX,
  type WebAsk,
  type WebDownload,
  type WebErrorKind,
  type WebField,
  type WebPermit,
  type WebPermitted,
  type WebProfile,
  type SavedLogin,
  type WebFrame,
  type WebInput,
  type WebMark,
  type WebModifier,
  type WebSearchEngine,
  type WebState,
  type WebTab,
  type WebUnder,
  type WebView,
  type WebVisit,
} from '@harness/core';
import type { LaunchTarget } from '@harness/browser/launch';
import {
  atPoint,
  chooseOption,
  findWords,
  hadMenu,
  iconAddress,
  LOGIN_EAR,
  loginField,
  openPersonal,
  pageMarkLoginFields,
  parseSearchPage,
  PERMIT_EAR,
  selectedText,
  watchMenu,
  type AtPoint,
  type BrowserContext,
  type CDPSession,
  type Dialog,
  type Download,
  type FileChooser,
  type Frame,
  type Page,
} from '@harness/browser/person';
import { InTurn } from './inTurn.js';
import { log } from './logger.js';
import { TRACKERS } from './webTrackers.js';

const HOLD_MS = 20_000;
/** Nobody has asked for a picture in this long: stop drawing them. */
const CAST_IDLE_MS = 5_000;
/** Nobody has looked in this long: close Chromium. The tabs come back when somebody does. */
const SLEEP_MS = 15 * 60_000;
/** A window a page opens this long after a click was asked for by that click. */
const CLICKED_MS = 2_000;
/** A page that hasn't closed or asked this long after it was told to go is stuck. */
const STUCK_MS = 6_000;
const HISTORY_MAX = 5_000;
const DOWNLOADS_KEPT = 50;
const CLOSED_KEPT = 25;
const TABS_MAX = 60;
/** A login that was typed waits this long for the page that says it worked, then this long for the person. Then it is forgotten. */
const TYPED_MS = 30_000;
const KEEP_MS = 3 * 60_000;
const RESULTS_AT = 'https://html.duckduckgo.com/html/?q=';
const ICON_MAX = 48 * 1024;
/** Chromium draws this many pixels for each of the page's, so a sharp screen gets a sharp page. */
const DRAWN_AT = 2;
const QUALITY = 88;

const bad = (message: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, message);
const gone = (message: string): ProtocolError => new ProtocolError(ErrorCodes.NOT_FOUND, message);

interface Tab {
  id: string;
  page: Page | null;
  cdp: CDPSession | null;
  mainFrame: string;
  url: string;
  title: string;
  icon: string | null;
  loading: boolean;
  error: WebTab['error'];
  zoom: number;
  canBack: boolean;
  canForward: boolean;
  /** Counts the addresses asked for, so an older one that gives up late says nothing. */
  asked: number;
  /** https was a guess: http is tried if it does not answer. */
  guessed: boolean;
  /** The last click or key the person sent it. */
  touched: number;
  /** When an address was last asked for: a file it turns out to be is one they asked for. */
  wanted: number;
  /** The next window it opens stays behind: a middle click, or one with Ctrl held. */
  behind: number;
  opening: Promise<Page> | null;
  /** Its page has just closed, and whether the tab goes with it is being settled. */
  ending: Promise<void> | null;
  find: { text: string; at: number; of: number } | null;
  pressed: boolean;
  /** The person's clicks and keys, each after the one before. */
  line: InTurn;
  /** Where its pointer is. */
  pointer: { page: Page; x: number; y: number } | null;
  results: WebTab['results'];
  /** What was sent on a log-in form, until it is clear whether it worked. */
  typed: { origin: string; username: string; password: string; at: number } | null;
}
interface Saved {
  tabs: Array<{ url: string; title: string; icon?: string | null }>;
  active: number;
  marks: WebMark[];
  showMarks: boolean;
  search: WebSearchEngine;
  zooms: Record<string, number>;
  downloads: WebDownload[];
  stopped?: number;
  /** Sites whose logins are never offered to be saved. */
  nevers?: string[];
  permits?: Record<string, Partial<Record<WebPermit, WebPermitted>>>;
}

/** The person's saved logins, as their browser may use them. Kept by logins.ts. */
export interface WebVault {
  matching: (url: string) => SavedLogin[];
  /** 'no' when a login for this address can't be kept at all. */
  known: (url: string, username: string, password: string) => Promise<'same' | 'changed' | 'new' | 'no'>;
  save: (url: string, username: string, password: string) => Promise<void>;
  /** The login itself, only for its own site. */
  open: (loginId: string, url: string) => Promise<{ username: string; password: string }>;
}

export interface WebBrowserOptions {
  profile?: WebProfile;
  vault?: WebVault;
  /** What an empty browser opens on: a site's own window. */
  home?: string;
  /** Where words are searched for. The tests bring their own. */
  resultsAt?: string;
  /** Where the profile, history, bookmarks and open tabs are kept. */
  dir: string;
  downloadsDir?: string;
  targets?: readonly LaunchTarget[];
  sleepMs?: number;
}

/** Why a page did not open, in words. */
export function explain(code: string, url: string): NonNullable<WebTab['error']> {
  let host = url;
  try {
    host = new URL(url).host || url;
  } catch {
    /* said as it is */
  }
  const say = (kind: WebErrorKind, title: string, text: string): NonNullable<WebTab['error']> => ({ kind, title, text, code });
  if (/INTERNET_DISCONNECTED|NETWORK_CHANGED|PROXY_CONNECTION|ADDRESS_UNREACHABLE/.test(code)) return say('offline', 'You’re Offline', 'Check your internet connection, then try again');
  if (/NAME_NOT_RESOLVED|NAME_RESOLUTION|DNS_/.test(code)) return say('no-site', 'Can’t Find This Site', `There is no site at ${host}. Check the spelling, or your internet connection`);
  if (/TUNNEL_/.test(code)) return say('no-site', 'Can’t Reach This Site', `Your network couldn’t reach ${host}. Check the address, or try again`);
  if (/CONNECTION_REFUSED|CONNECTION_FAILED/.test(code)) return say('refused', 'This Site Isn’t Answering', `${host} refused to connect. It may be down, or the address may be wrong`);
  if (/TIMED_OUT|CONNECTION_RESET|CONNECTION_CLOSED|EMPTY_RESPONSE/.test(code)) return say('slow', 'This Site Took Too Long', `${host} didn’t finish answering. Try again in a moment`);
  if (/CERT_|SSL_|INSECURE/.test(code)) return say('unsafe', 'This Connection Isn’t Private', `${host} couldn’t prove it is the real site, so the page wasn’t opened. Don’t type a password or a card number there`);
  if (/TOO_MANY_REDIRECTS/.test(code)) return say('loop', 'This Page Keeps Sending You in Circles', `${host} sent the browser back and forth. Clearing this site’s cookies may help`);
  if (/BLOCKED_BY|UNSAFE_PORT|DISALLOWED/.test(code)) return say('blocked', 'This Page Was Blocked', `The browser doesn’t open ${host} at that address`);
  return say('other', 'This Page Didn’t Open', `Something went wrong on the way to ${host}`);
}

/** A name for a download every system takes: no path in it, nothing hidden, nothing Windows keeps for itself. */
export function downloadName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  let name = (raw.split(/[\\/]/).pop() ?? '').replace(/[:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/^[. ]+|[. ]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = `_${name}`;
  if (name.length > 180) name = name.slice(0, 180 - extname(name).slice(0, 20).length) + extname(name).slice(0, 20);
  return name || 'download';
}

/**
 * Put a finished file in a folder under a name nothing there has. The file
 * system refuses a taken name itself, so two downloads that end together
 * can't land on one another, nor on a file somebody made in between.
 */
export async function keepFile(from: string, folder: string, wanted: string): Promise<string> {
  await mkdir(folder, { recursive: true });
  const name = downloadName(wanted);
  const ext = /\.tar\.\w+$/i.exec(name)?.[0] ?? extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 0; i < 1000; i += 1) {
    const to = join(folder, i === 0 ? name : `${stem} (${i})${ext}`);
    try {
      await link(from, to);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
      // Another drive, or one with no hard links: copied, and still never over a file that is there.
      try {
        await copyFile(from, to, constants.COPYFILE_EXCL);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw e;
      }
    }
    await chmod(to, 0o644).catch(() => undefined);
    return to;
  }
  throw new Error('Downloads already has a thousand files with that name');
}

/** Whether this computer has a way out at all. */
async function online(): Promise<boolean> {
  const out = Object.values(networkInterfaces()).some((all) => all?.some((i) => !i.internal && !i.address.startsWith('fe80')));
  if (!out) return false;
  if (process.env.HTTPS_PROXY || process.env.https_proxy) return true;
  const wait = new Promise<false>((r) => setTimeout(() => r(false), 2_500));
  return Promise.race([Promise.any(['duckduckgo.com', 'example.com'].map((h) => lookup(h))).then(() => true, () => false), wait]);
}

/** One slip of the keys apart: a letter more, less, or another, or two the wrong way round. */
export function nearlySame(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 5) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  if (a.length !== b.length) return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

const certificate = (code: string): string =>
  /COMMON_NAME/.test(code) ? 'Made out to a different name' : /DATE/.test(code) ? 'Out of date' : /AUTHORITY/.test(code) ? 'Not from anyone this computer trusts' : /REVOKED/.test(code) ? 'Taken back by whoever gave it out' : 'Couldn’t be checked';

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};
const originOf = (url: string): string => {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
};
const isWeb = (url: string): boolean => /^https?:\/\//i.test(url);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export class WebBrowser {
  private context: BrowserContext | null = null;
  private starting: Promise<BrowserContext> | null = null;
  private status: WebState['status'] = 'ready';
  private problem: string | null = null;
  private tabs: Tab[] = [];
  private active = '';
  private closedTabs: Array<{ url: string; title: string; at: number }> = [];
  private marks: WebMark[] = [];
  private showMarks = true;
  private search: WebSearchEngine = 'duckduckgo';
  private zooms: Record<string, number> = {};
  private downloads: WebDownload[] = [];
  private readonly live = new Map<string, Download>();
  private visits: WebVisit[] = [];
  private asks: Array<{ ask: WebAsk; dialog?: Dialog; chooser?: FileChooser; at?: { x: number; y: number }; settle?: (yes: boolean) => void }> = [];
  private held: WebState['held'] = null;

  private stopped = 0;
  private nevers: string[] = [];
  private permits: NonNullable<Saved['permits']> = {};
  private field: WebField | null = null;
  /** They are typing in it: nothing is offered over their own words. */
  private fieldHushed = false;
  private kept: { id: string; at: number; origin: string; username: string; password: string; changed: boolean } | null = null;
  private said: WebState['said'] = null;
  private retried = 0;
  private readonly found = new Map<string, NonNullable<WebTab['results']>>();

  /** Each browser counts from its own place, so a window that changes browsers never takes one's count for another's. */
  private static made = 0;
  private readonly base = (WebBrowser.made += 1) * 1_000_000_000;
  private rev = this.base + 1;
  private frame: WebFrame | null = null;
  private cast: { tab: Tab; cdp: CDPSession; key: string } | null = null;
  private frames = this.base;
  private waiters = new Set<() => void>();
  private view: WebView = { width: 1176, height: 560, scale: 1 };
  private looked = 0;
  private asleep: ReturnType<typeof setInterval> | null = null;
  /** Everything the person does to a page, in the order they did it. */
  private making = 0;
  private readonly unclaimed = new Set<Page>();
  private readonly adopting = new Set<Page>();
  private saving: ReturnType<typeof setTimeout> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  private historyDirty = false;
  private closing = false;
  private readonly icons = new Map<string, string | null>();
  private down: Set<WebModifier> = new Set();

  constructor(private readonly opts: WebBrowserOptions) {
    mkdirSync(opts.dir, { recursive: true, mode: 0o700 });
    this.load();
    if (!this.tabs.length) this.tabs.push({ ...this.blank(), url: opts.home ?? '' });
    if (!this.tabs.some((t) => t.id === this.active)) this.active = this.tabs[0]!.id;
  }

  get downloadsDir(): string {
    return this.opts.downloadsDir ?? join(homedir(), 'Downloads');
  }

  /* ---------------------------- what is kept ---------------------------- */

  private load(): void {
    const read = <T>(name: string): Partial<T> | null => {
      try {
        const v: unknown = JSON.parse(readFileSync(join(this.opts.dir, name), 'utf8'));
        return v && typeof v === 'object' ? (v as Partial<T>) : null;
      } catch {
        return null;
      }
    };
    const s = read<Saved>('browser.json');
    if (s) {
      for (const t of s.tabs ?? []) if (typeof t?.url === 'string' && (t.url === '' || isWeb(t.url))) this.tabs.push({ ...this.blank(), url: t.url, title: String(t.title ?? ''), icon: typeof t.icon === 'string' ? t.icon : null });
      this.active = this.tabs[Number(s.active) || 0]?.id ?? '';
      this.marks = (s.marks ?? []).filter((m) => typeof m?.url === 'string' && isWeb(m.url));
      this.showMarks = s.showMarks !== false;
      if (s.search && WEB_SEARCHES.includes(s.search)) this.search = s.search;
      if (s.zooms && typeof s.zooms === 'object') this.zooms = s.zooms;
      // What was still coming down when the app closed did not arrive.
      this.downloads = (s.downloads ?? []).map((d) => (d.state === 'going' ? { ...d, state: 'failed' as const } : d));
      this.stopped = Number(s.stopped) || 0;
      if (Array.isArray(s.nevers)) this.nevers = s.nevers.filter((x) => typeof x === 'string');
      if (s.permits && typeof s.permits === 'object') this.permits = s.permits;
      for (const t of this.tabs) t.zoom = this.zoomFor(t.url);
    }
    const h = read<{ visits: WebVisit[] }>('history.json');
    if (Array.isArray(h?.visits)) this.visits = h.visits.filter((v) => typeof v?.url === 'string');
  }

  private save(history = false): void {
    if (history) this.historyDirty = true;
    this.saving ??= setTimeout(() => void this.flush(), 400);
  }

  private flush(): Promise<unknown> {
    if (this.saving) clearTimeout(this.saving);
    this.saving = null;
    const put = async (name: string, value: unknown): Promise<void> => {
      const to = join(this.opts.dir, name);
      const tmp = `${to}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
      await rename(tmp, to);
    };
    const saved: Saved = {
      tabs: this.tabs.map((t) => ({ url: t.url, title: t.title, icon: t.icon })),
      active: this.tabs.findIndex((t) => t.id === this.active),
      marks: this.marks,
      showMarks: this.showMarks,
      search: this.search,
      zooms: this.zooms,
      downloads: this.downloads,
      stopped: this.stopped,
      nevers: this.nevers,
      permits: this.permits,
    };
    const visits = this.historyDirty ? this.visits : null;
    this.historyDirty = false;
    this.writes = this.writes
      .then(() => put('browser.json', saved))
      .then(() => (visits ? put('history.json', { visits }) : undefined))
      .catch((err: unknown) => log().warn('web', 'the browser could not save its place', { err }));
    return this.writes;
  }

  /* ---------------------------- what is shown ---------------------------- */

  private blank(): Tab {
    return { id: randomUUID().slice(0, 8), page: null, cdp: null, mainFrame: '', url: '', title: '', icon: null, loading: false, error: null, zoom: 1, canBack: false, canForward: false, asked: 0, guessed: false, touched: 0, wanted: 0, behind: 0, opening: null, ending: null, find: null, pressed: false, line: new InTurn(), pointer: null, results: null, typed: null };
  }

  private changed(save = false): void {
    this.rev += 1;
    if (save) this.save();
    this.wake();
  }
  /** Another browser takes this one's place in the window: whoever waits here is let go. */
  nudgeWaiters(): void {
    this.changed();
  }
  private wake(): void {
    for (const f of [...this.waiters]) f();
  }

  state(): WebState {
    return {
      rev: this.rev,
      status: this.status,
      problem: this.problem,
      tabs: this.tabs.map(({ id, url, title, icon, loading, error, zoom, canBack, canForward, results }) => ({ id, url: results && !this.opts.resultsAt ? `https://duckduckgo.com/?q=${encodeURIComponent(results.q)}` : url, title, icon, loading, error, zoom, canBack, canForward, results })),
      active: this.active,
      closed: this.closedTabs.length,
      marks: this.marks,
      showMarks: this.showMarks,
      downloads: this.downloads,
      ask: this.asks.find((a) => a.ask.tabId === this.active)?.ask ?? null,
      held: this.held,
      search: this.search,
      profile: this.opts.profile ?? 'Work',
      stopped: this.stopped,
      field: this.field?.tabId === this.active ? this.field : null,
      keep: this.kept ? { id: this.kept.id, site: hostOf(this.kept.origin), username: this.kept.username, changed: this.kept.changed } : null,
      permits: this.permits[originOf(this.tabs.find((t) => t.id === this.active)?.url ?? '')] ?? {},
      said: this.said,
    };
  }

  /**
   * The next thing worth drawing: a newer state, a newer picture, or both.
   * Held until there is one, and answered empty after a while so a connection
   * that quietly died is noticed.
   */
  async next(seen: { rev?: number; frame?: number; pictures?: boolean }, holdMs = HOLD_MS): Promise<{ state: WebState | null; frame: WebFrame | null }> {
    this.look();
    const pictures = seen.pictures !== false;
    if (pictures) void this.show().catch(() => undefined);
    const fresh = (): boolean => (seen.rev ?? 0) !== this.rev || (pictures && this.frame !== null && this.frame.n > (seen.frame ?? 0));
    if (!fresh() && !this.closing) {
      await new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(t);
          this.waiters.delete(check);
          resolve();
        };
        const check = (): void => {
          if (fresh() || this.closing) done();
        };
        const t = setTimeout(done, holdMs);
        this.waiters.add(check);
      });
      this.look();
    }
    const frame = pictures && this.frame && this.frame.n > (seen.frame ?? 0) ? this.frame : null;
    return { state: (seen.rev ?? 0) !== this.rev ? this.state() : null, frame };
  }

  private look(): void {
    this.looked = Date.now();
    this.asleep ??= setInterval(() => void this.nap(), 1_000);
    this.asleep.unref();
  }

  /** Once a second: read the page's title again, and stop what nobody is looking at. */
  private async nap(): Promise<void> {
    const quiet = Date.now() - this.looked;
    if (quiet > CAST_IDLE_MS && this.cast && !this.waiters.size) await this.uncast();
    if (quiet > (this.opts.sleepMs ?? SLEEP_MS) && !this.waiters.size && !this.live.size) {
      if (this.asleep) clearInterval(this.asleep);
      this.asleep = null;
      await this.sleep();
      return;
    }
    const t = this.tabs.find((x) => x.id === this.active);
    if (this.kept && Date.now() - this.kept.at > KEEP_MS) {
      this.kept = null;
      this.changed();
    }
    if (t?.error?.kind === 'offline' && Date.now() - this.retried > 4_000) {
      this.retried = Date.now();
      if (await online()) void this.goto(t, t.url, false).catch(() => undefined);
    }
    if (t?.typed) await this.loggedIn(t);
    if (quiet < CAST_IDLE_MS && t?.page && !t.error && !this.asks.length) {
      const was = `${t.canBack}${t.canForward}`;
      await this.steps(t);
      if (was !== `${t.canBack}${t.canForward}`) this.changed();
      await this.settled(t);
      await this.name(t);
    }
  }

  /** Close Chromium and keep the tabs. */
  private async sleep(): Promise<void> {
    const c = this.context;
    if (!c) return;
    this.context = null;
    await this.uncast();
    for (const t of this.tabs) Object.assign(t, { page: null, cdp: null, loading: false, canBack: false, canForward: false, opening: null });
    this.asks = [];
    await this.flush();
    await c.close().catch(() => undefined);
    this.changed();
  }

  async close(): Promise<void> {
    this.closing = true;
    if (this.asleep) clearInterval(this.asleep);
    await this.starting?.catch(() => undefined);
    for (const d of this.live.values()) await d.cancel().catch(() => undefined);
    await this.sleep();
    await this.flush();
    this.wake();
  }

  /* ---------------------------- Chromium ---------------------------- */

  private start(): Promise<BrowserContext> {
    if (this.context) return Promise.resolve(this.context);
    if (this.closing) return Promise.reject(new ProtocolError(ErrorCodes.CONFLICT, 'Lobstack is closing'));
    this.starting ??= (async () => {
      this.status = 'starting';
      this.problem = null;
      this.changed();
      try {
        const profile = join(this.opts.dir, 'profile');
        mkdirSync(profile, { recursive: true, mode: 0o700 });
        const root = process.platform === 'linux' && process.getuid?.() === 0;
        const { context } = await openPersonal(
          profile,
          {
            headless: true,
            viewport: null,
            acceptDownloads: true,
            // The open web in a sandbox. Only a root user in a container has none to give.
            chromiumSandbox: !root,
            // Sound plays, and pages keep their scroll bars: this is somebody's browser, not a test.
            ignoreDefaultArgs: ['--mute-audio', '--hide-scrollbars'],
            args: ['--disable-dev-shm-usage', `--force-device-scale-factor=${DRAWN_AT}`],
            timeout: 45_000,
          },
          this.opts.targets,
        );
        context.on('page', (page) => this.arrived(page));
        context.on('close', () => {
          if (this.context !== context) return;
          this.context = null;
          this.cast = null;
          for (const t of this.tabs) {
            if (t.page && !this.closing) t.error = { ...explain('crashed', t.url), kind: 'crashed', title: 'The Browser Stopped', text: 'Your tabs are still here. Try again to open this one' };
            Object.assign(t, { page: null, cdp: null, loading: false, opening: null });
          }
          this.asks = [];
          this.changed();
        });
        await context.exposeBinding('__lobPermit', ({ page }, what: string) => (what === 'camera' || what === 'microphone' || what === 'notifications' ? this.permit(this.tabs.find((t) => t.page === page), what) : false));
        await context.exposeBinding('__lobSay', ({ page }, raw: string) => this.notice(page, raw));
        await context.addInitScript(PERMIT_EAR);
        this.context = context;
        this.status = 'ready';
        this.changed();
        // Chromium opens with one empty page of its own; the first tab takes it.
        return context;
      } catch (err) {
        const said = err instanceof Error ? err.message : String(err);
        log().warn('web', 'the person’s browser did not start', { err });
        this.status = 'stopped';
        this.problem = /No browser could be started/.test(said)
          ? 'There is no browser on this computer to use. Install Microsoft Edge or Google Chrome, then try again'
          : /ProcessSingleton|SingletonLock|in use/i.test(said)
            ? 'This browser is already open in another Lobstack. Close that one, then try again'
            : 'The browser didn’t start. Try again, or restart Lobstack';
        this.changed();
        throw new ProtocolError(ErrorCodes.CONFLICT, this.problem);
      } finally {
        this.starting = null;
      }
    })();
    return this.starting;
  }

  /** The tab's page, opened if it is not open yet, and on its address if it was put to sleep. */
  private pageOf(tab: Tab, opts: { restore?: boolean } = {}): Promise<Page> {
    if (tab.page && !tab.page.isClosed()) return Promise.resolve(tab.page);
    tab.opening ??= (async () => {
      // A look at a tab in the moment it closes must not open it again.
      await tab.ending;
      if (!this.tabs.includes(tab)) throw gone('That tab is closed');
      const context = await this.start();
      const spare = context.pages().find((x) => !this.tabs.some((t) => t.page === x) && x.url() === 'about:blank' && !this.unclaimed.has(x) && !this.adopting.has(x));
      let page = spare;
      if (!page) {
        this.making += 1;
        try {
          page = await context.newPage();
        } finally {
          this.making -= 1;
          if (page) this.unclaimed.delete(page);
          if (this.making === 0) {
            for (const other of [...this.unclaimed]) {
              this.unclaimed.delete(other);
              void this.adopt(other);
            }
          }
        }
      }
      await this.wire(tab, page);
      if (opts.restore && isWeb(tab.url)) void this.goto(tab, tab.url, false).catch(() => undefined);
      return page;
    })().finally(() => {
      tab.opening = null;
    });
    return tab.opening;
  }

  /** A page Chromium opened. Ours, while one is being made; otherwise a page opened it. */
  private arrived(page: Page): void {
    if (this.making > 0) this.unclaimed.add(page);
    else void this.adopt(page);
  }

  /** A window a page opened becomes a tab, if a click asked for it. */
  private async adopt(page: Page): Promise<void> {
    this.adopting.add(page);
    await this.take(page).finally(() => this.adopting.delete(page));
  }
  private async take(page: Page): Promise<void> {
    if (page.isClosed() || this.tabs.some((t) => t.page === page)) return;
    const now = Date.now();
    const from = await page.opener().catch(() => null);
    const parent = this.tabs.find((t) => t.page && t.page === from) ?? this.tabs.find((t) => t.id === this.active);
    // A click still on its way in may be the one that asked for it.
    if (parent) await this.quick(parent.line.idle(), CLICKED_MS);
    if (!parent || now - parent.touched > CLICKED_MS || this.tabs.length >= TABS_MAX) {
      if (!isWeb(page.url())) await page.waitForURL(/^https?:/, { waitUntil: 'commit', timeout: 1_500 }).catch(() => undefined);
      const url = page.url();
      await page.close().catch(() => undefined);
      if (isWeb(url)) {
        this.held = { url, from: hostOf(parent?.url ?? '') };
        this.changed();
      }
      return;
    }
    const tab = { ...this.blank(), url: isWeb(page.url()) ? page.url() : '', loading: true };
    this.tabs.splice(this.tabs.indexOf(parent) + 1, 0, tab);
    const behind = now - parent.behind < CLICKED_MS;
    await this.wire(tab, page).catch(() => undefined);
    if (isWeb(page.url()) && !tab.title) await this.landed(tab, page.url());
    await this.settled(tab);
    if (!behind) await this.pick(tab.id);
    this.changed(true);
  }

  private async wire(tab: Tab, page: Page): Promise<void> {
    const cdp = await page.context().newCDPSession(page);
    tab.page = page;
    tab.cdp = cdp;
    await cdp.send('Page.enable');
    await this.guard(tab, page, cdp).catch((err: unknown) => log().warn('web', 'a tab opened without its guards', { err }));
    tab.mainFrame = (await cdp.send('Page.getFrameTree')).frameTree.frame.id;
    await this.measure(tab);

    const mine = (): boolean => tab.page === page;
    cdp.on('Page.frameStartedLoading', (e) => {
      if (mine() && e.frameId === tab.mainFrame && !tab.loading) {
        tab.loading = true;
        this.changed();
      }
    });
    cdp.on('Page.frameStoppedLoading', (e) => {
      if (!mine() || e.frameId !== tab.mainFrame) return;
      tab.loading = false;
      this.changed();
      if (this.cast?.tab === tab) this.nudge();
      void this.steps(tab)
        .then(() => this.name(tab))
        .then(() => this.dress(tab))
        .then(() => this.spot(tab))
        .then(() => this.changed());
    });
    cdp.on('Page.screencastFrame', (f) => {
      // Let go of at once: a picture Chromium holds back while it waits is dropped, and on a still page that can be the last one.
      void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
      if (this.cast?.cdp !== cdp) return;
      this.frame = { n: ++this.frames, tabId: tab.id, data: f.data, w: f.metadata.deviceWidth, h: f.metadata.deviceHeight };
      this.wake();
    });
    cdp.on('Page.downloadProgress', (e) => {
      const d = this.downloads.find((x) => x.id === e.guid) ?? this.downloads.find((x) => x.state === 'going' && this.guids.get(x.id) === e.guid);
      if (!d || d.state !== 'going') return;
      d.got = e.receivedBytes;
      d.total = e.totalBytes > 0 ? e.totalBytes : null;
      this.changed();
    });
    cdp.on('Page.downloadWillBegin', (e) => {
      this.begun.push({ guid: e.guid, url: e.url, name: e.suggestedFilename });
    });

    page.on('framenavigated', (frame) => {
      if (mine() && frame === page.mainFrame()) void this.landed(tab, frame.url());
    });
    page.on('requestfailed', (request) => {
      if (!mine() || !request.isNavigationRequest()) return;
      try {
        if (request.frame() !== page.mainFrame()) return;
      } catch {
        return;
      }
      const code = request.failure()?.errorText ?? '';
      if (!code || /ERR_ABORTED|NS_BINDING_ABORTED/.test(code)) return;
      void this.failed(tab, request.url(), code);
    });
    page.on('dialog', (dialog) => {
      if (!mine()) return void dialog.dismiss().catch(() => undefined);
      const kind = dialog.type() === 'beforeunload' ? 'leave' : (dialog.type() as 'alert' | 'confirm' | 'prompt');
      this.asks.push({ dialog, ask: { id: randomUUID().slice(0, 8), tabId: tab.id, kind, from: hostOf(page.url()), text: dialog.message().slice(0, 4000), value: dialog.defaultValue() } });
      // Its page answers nothing until the person does.
      tab.line.letGo();
      if (kind === 'leave' && this.active !== tab.id) void this.pick(tab.id);
      this.changed();
    });
    page.on('filechooser', (chooser) => {
      if (!mine()) return;
      this.asks = this.asks.filter((a) => a.ask.tabId !== tab.id || a.ask.kind !== 'files');
      const ask = { id: randomUUID().slice(0, 8), tabId: tab.id, kind: 'files' as const, from: hostOf(page.url()), many: chooser.isMultiple(), accept: '' };
      this.asks.push({ chooser, ask });
      this.changed();
      void chooser
        .element()
        .getAttribute('accept')
        .then((accept) => {
          ask.accept = (accept ?? '').slice(0, 400);
          this.changed();
        })
        .catch(() => undefined);
    });
    page.on('download', (download) => void this.bring(download));
    page.on('crash', () => {
      if (!mine()) return;
      tab.error = { ...explain('crashed', tab.url), kind: 'crashed', title: 'This Page Stopped Working', text: 'It ran out of memory, or hit a problem of its own. Open it again' };
      tab.loading = false;
      const dead = tab.page;
      Object.assign(tab, { page: null, cdp: null });
      this.asks = this.asks.filter((a) => a.ask.tabId !== tab.id);
      void dead?.close().catch(() => undefined);
      this.changed();
    });
    page.on('close', () => {
      const { context } = this;
      if (!mine() || context === null) return;
      // Chromium going away closes every page a moment before it says so itself. Those tabs stay.
      tab.ending = new Promise((done) => {
        setTimeout(() => {
          tab.ending = null;
          if (this.context === context && mine()) {
            Object.assign(tab, { page: null, cdp: null });
            this.drop(tab);
          }
          done();
        }, 40);
      });
    });
  }

  private readonly begun: Array<{ guid: string; url: string; name: string }> = [];
  private readonly guids = new Map<string, string>();

  private zoomFor(url: string): number {
    const z = this.zooms[hostOf(url)];
    return typeof z === 'number' && z >= 0.25 && z <= 3 ? z : 1;
  }

  /** The page is as big as the window's page area, at the screen's own scale; zoom makes it a smaller page drawn larger, as every browser does. */
  private async measure(tab: Tab): Promise<void> {
    const { width, height, scale } = this.view;
    await tab.cdp
      ?.send('Emulation.setDeviceMetricsOverride', { width: Math.max(1, Math.round(width / tab.zoom)), height: Math.max(1, Math.round(height / tab.zoom)), deviceScaleFactor: scale * tab.zoom, mobile: false })
      .catch(() => undefined);
  }

  async fit(view: WebView): Promise<void> {
    const n = (v: unknown, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : lo);
    const next = { width: Math.round(n(view.width, 160, 4096)), height: Math.round(n(view.height, 120, 4096)), scale: n(view.scale, 1, 4) };
    if (next.width === this.view.width && next.height === this.view.height && next.scale === this.view.scale) return;
    this.view = next;
    const tab = this.tabs.find((t) => t.id === this.active);
    if (tab) await this.measure(tab);
    await this.show();
  }

  /* ---------------------------- pictures ---------------------------- */

  private castLine: Promise<void> = Promise.resolve();
  /** Draw the tab in front, at the size it is shown. One change at a time: two would start two. */
  private show(tries = 0): Promise<void> {
    this.castLine = this.castLine
      .then(async () => {
        const tab = this.tabs.find((t) => t.id === this.active);
        if (tab?.results && !tab.page) await this.pageOf(tab, { restore: true });
        if (!tab || (!tab.url && !tab.page) || tab.error || tab.results) return this.uncast();
        if (!tab.page && this.status === 'stopped') return;
        await this.pageOf(tab, { restore: true });
        const cdp = tab.cdp;
        if (!cdp || this.active !== tab.id) return;
        const maxWidth = Math.round(Math.min(this.view.width * Math.min(this.view.scale, DRAWN_AT), 4096));
        const maxHeight = Math.round(Math.min(this.view.height * Math.min(this.view.scale, DRAWN_AT), 4096));
        const key = `${maxWidth}x${maxHeight}@${tab.zoom}`;
        if (this.cast?.cdp === cdp && this.cast.key === key) return;
        await this.uncast();
        await this.measure(tab);
        await tab.page?.bringToFront().catch(() => undefined);
        this.cast = { tab, cdp, key };
        await cdp.send('Page.startScreencast', { format: 'jpeg', quality: QUALITY, maxWidth, maxHeight, everyNthFrame: 1 });
        this.nudge(tries);
      })
      .catch(() => undefined);
    return this.castLine;
  }

  private nudging: ReturnType<typeof setTimeout> | null = null;
  /**
   * Make sure the page as it is now has been drawn. A page that changes
   * process as it opens can leave Chromium drawing the one before it, and a
   * still page is never drawn again by itself. Starting over always draws once.
   */
  private nudge(tries = 0): void {
    if (this.nudging) clearTimeout(this.nudging);
    const had = this.frames;
    this.nudging = setTimeout(() => {
      this.nudging = null;
      if (!this.cast || this.frames !== had) return;
      if (tries > 4) return;
      this.cast.key = '';
      void this.show(tries + 1);
    }, 450);
  }

  private async uncast(): Promise<void> {
    const c = this.cast;
    this.cast = null;
    this.frame = null;
    if (c) await c.cdp.send('Page.stopScreencast').catch(() => undefined);
  }

  /* ---------------------------- where a tab is ---------------------------- */

  private async landed(tab: Tab, url: string): Promise<void> {
    if (!isWeb(url)) return;
    const moved = hostOf(url) !== hostOf(tab.url);
    const same = url === tab.url;
    tab.error = null;
    tab.guessed = false;
    tab.url = url;
    if (moved) tab.icon = this.icons.get(new URL(url).origin) ?? null;
    tab.find = null;
    this.fieldHushed = false;
    if (this.field?.tabId === tab.id) this.field = null;
    this.unask(tab);
    void this.readResults(tab, url);
    const z = this.zoomFor(url);
    if (z !== tab.zoom) {
      tab.zoom = z;
      await this.measure(tab);
    }
    if (!same || !tab.title) tab.title = '';
    const last = this.visits[0];
    if (last?.url === url) last.at = new Date().toISOString();
    else this.visits.unshift({ id: randomUUID().slice(0, 12), url, title: '', at: new Date().toISOString() });
    if (this.visits.length > HISTORY_MAX) this.visits.length = HISTORY_MAX;
    this.save(true);
    await this.steps(tab);
    this.changed(true);
    await this.name(tab);
  }

  private async steps(tab: Tab): Promise<void> {
    const h = await tab.cdp?.send('Page.getNavigationHistory').catch(() => null);
    if (!h) return;
    // Chromium's own empty first page is not somewhere to go back to.
    tab.canBack = h.entries.slice(0, h.currentIndex).some((e) => isWeb(e.url));
    tab.canForward = h.currentIndex < h.entries.length - 1;
  }

  /** A small page can finish before anybody was listening for the end. */
  private async settled(tab: Tab): Promise<void> {
    if (!tab.loading || !tab.page || !isWeb(tab.page.url())) return;
    if ((await this.quick(tab.page.evaluate<string>('document.readyState'))) !== 'complete' || !tab.loading) return;
    tab.loading = false;
    this.changed();
    await this.dress(tab);
  }

  private async name(tab: Tab): Promise<void> {
    const title = (await tab.page?.title().catch(() => '')) ?? '';
    if (!title || title === tab.title || tab.error) return;
    tab.title = title.slice(0, 300);
    const visit = this.visits.find((v) => v.url === tab.url);
    if (visit) visit.title = tab.title;
    this.save(true);
    this.changed(true);
  }

  /** The site's own icon, fetched as the page would fetch it. */
  private async dress(tab: Tab): Promise<void> {
    const { page, url } = tab;
    if (!page || !isWeb(url) || tab.error) return;
    const { origin } = new URL(url);
    const known = this.icons.get(origin);
    if (known === undefined) {
      this.icons.set(origin, null);
      const at = await page.evaluate(iconAddress).catch(() => '');
      if (at.startsWith('data:image/') && at.length < ICON_MAX) this.icons.set(origin, at);
      else if (isWeb(at)) {
        const res = await page.context().request.get(at, { timeout: 6_000, maxRedirects: 3 }).catch(() => null);
        const type = res?.headers()['content-type']?.split(';')[0]?.trim() ?? '';
        const body = res?.ok() && /^image\/[\w.+-]+$/.test(type) ? await res.body().catch(() => null) : null;
        if (body && body.length > 0 && body.length < ICON_MAX) this.icons.set(origin, `data:${type};base64,${body.toString('base64')}`);
        await res?.dispose().catch(() => undefined);
      }
    }
    const icon = this.icons.get(origin) ?? null;
    if (tab.url !== url || tab.icon === icon) return;
    tab.icon = icon;
    for (const m of this.marks) if (!m.icon && icon && m.url.startsWith(origin)) m.icon = icon;
    this.changed(true);
  }

  private async failed(tab: Tab, url: string, code: string): Promise<void> {
    if (tab.guessed && url.startsWith('https:') && /CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_CLOSED|SSL_|TIMED_OUT|EMPTY_RESPONSE/.test(code)) {
      tab.guessed = false;
      return this.goto(tab, url.replace(/^https:/, 'http:'), false);
    }
    tab.url = url;
    tab.title = '';
    tab.loading = false;
    tab.results = null;
    tab.error = await this.why(code.replace(/^net::/, ''), url);
    await this.steps(tab);
    if (this.active === tab.id) await this.uncast();
    this.changed(true);
  }

  private async goto(tab: Tab, url: string, guessed: boolean): Promise<void> {
    const asked = (tab.asked += 1);
    tab.guessed = guessed;
    tab.error = null;
    tab.loading = true;
    tab.url = url;
    tab.title = '';
    tab.wanted = Date.now();
    const words = this.wordsIn(url);
    tab.results = words === null ? null : (this.found.get(words) ?? { q: words, state: 'looking', found: [] });
    if (words !== null) tab.title = `${words} · Search`;
    this.changed(true);
    const page = await this.pageOf(tab);
    if (this.active === tab.id) void this.show();
    // How it ends is told by the page's own events: landed, failed, or a download.
    await page.goto(url, { waitUntil: 'commit', timeout: 60_000 }).catch((err: unknown) => {
      const said = err instanceof Error ? err.message : '';
      if (tab.asked !== asked) return undefined;
      if (/Timeout \d+ms exceeded/.test(said)) return this.failed(tab, url, 'ERR_TIMED_OUT');
      // A download, or another address asked for on the way: the tab is where it was.
      if (/ERR_ABORTED|Download is starting/.test(said)) {
        tab.loading = false;
        const was = page.url();
        if (isWeb(was)) return this.landed(tab, was);
        tab.url = '';
        this.changed(true);
      }
      return undefined;
    });
  }

  private tab(id: unknown): Tab {
    const t = this.tabs.find((x) => x.id === id);
    if (!t) throw gone('That tab is closed');
    return t;
  }

  /* ---------------------------- tabs ---------------------------- */

  async open(url?: string, behind = false): Promise<string> {
    if (this.tabs.length >= TABS_MAX) throw new ProtocolError(ErrorCodes.CONFLICT, `${TABS_MAX} tabs is as many as fit. Close some first`);
    const beside = this.tabs.findIndex((t) => t.id === this.active);
    const tab = this.blank();
    if (url !== undefined && url !== '') {
      const to = readAddress(url, this.search);
      if (to.kind === 'no') throw bad(to.why);
      const at = this.addressOf(to);
      tab.url = at;
      tab.zoom = this.zoomFor(at);
      this.tabs.splice(beside + 1, 0, tab);
      if (!behind) this.active = tab.id;
      this.changed(true);
      void this.goto(tab, at, to.kind === 'open' && to.guessed).catch(() => undefined);
      return tab.id;
    }
    this.tabs.push(tab);
    this.active = tab.id;
    await this.uncast();
    this.changed(true);
    return tab.id;
  }

  async pick(id: string): Promise<void> {
    const tab = this.tab(id);
    if (this.active !== tab.id) {
      this.active = tab.id;
      await this.uncast();
      this.changed(true);
    }
    void this.show();
  }

  private drop(tab: Tab): void {
    const i = this.tabs.indexOf(tab);
    if (i < 0) return;
    this.tabs.splice(i, 1);
    this.unask(tab);
    this.asks = this.asks.filter((a) => a.ask.tabId !== tab.id);
    if (this.field?.tabId === tab.id) this.field = null;
    if (isWeb(tab.url)) {
      this.closedTabs.push({ url: tab.url, title: tab.title, at: i });
      if (this.closedTabs.length > CLOSED_KEPT) this.closedTabs.shift();
    }
    if (!this.tabs.length) this.tabs.push(this.blank());
    if (this.active === tab.id) {
      this.active = this.tabs[Math.min(i, this.tabs.length - 1)]!.id;
      void this.uncast().then(() => this.show());
    }
    this.changed(true);
  }

  /** Close a tab. A page that says there is unsaved work is asked first, and its tab stays until the person answers. */
  async shut(id: string): Promise<void> {
    const tab = this.tab(id);
    const { page } = tab;
    if (!page || tab.error) {
      Object.assign(tab, { page: null, cdp: null });
      this.drop(tab);
      await page?.close().catch(() => undefined);
      return;
    }
    // One that asks has answered, whatever the person says to it: "Stay" must not be undone by the clock below.
    let asked = false;
    const hear = (): void => void (asked = true);
    page.once('dialog', hear);
    await Promise.race([page.close({ runBeforeUnload: true }).catch(() => undefined), new Promise((r) => setTimeout(r, 1_000))]);
    // A page too stuck to answer is closed anyway. Long enough that a busy computer still gets to ask about unsaved work.
    setTimeout(() => {
      page.off('dialog', hear);
      if (!asked && tab.page === page && !page.isClosed()) void page.close().catch(() => undefined);
    }, STUCK_MS).unref();
  }

  move(id: string, to: number): void {
    const tab = this.tab(id);
    if (!Number.isInteger(to)) throw bad('That is not a place for a tab');
    this.tabs.splice(this.tabs.indexOf(tab), 1);
    this.tabs.splice(clamp(to, 0, this.tabs.length), 0, tab);
    this.changed(true);
  }

  async reopen(): Promise<void> {
    const last = this.closedTabs.pop();
    if (!last) return;
    const tab = { ...this.blank(), url: last.url, title: last.title, zoom: this.zoomFor(last.url) };
    this.tabs.splice(Math.min(last.at, this.tabs.length), 0, tab);
    this.active = tab.id;
    await this.uncast();
    this.changed(true);
    void this.show();
  }

  /* ---------------------------- going places ---------------------------- */

  async go(id: string, to: string): Promise<void> {
    const tab = this.tab(id);
    const where = readAddress(to, this.search);
    if (where.kind === 'no') throw bad(where.why);
    void this.goto(tab, this.addressOf(where), where.kind === 'open' && where.guessed).catch(() => undefined);
  }

  async step(id: string, how: 'back' | 'forward' | 'reload' | 'stop'): Promise<void> {
    const tab = this.tab(id);
    if (how === 'stop') {
      await tab.cdp?.send('Page.stopLoading').catch(() => undefined);
      tab.loading = false;
      this.changed();
      return;
    }
    if (how === 'reload') {
      if (tab.error || !tab.page) {
        if (this.status === 'stopped') this.status = 'ready';
        return void this.goto(tab, tab.url, false).catch(() => undefined);
      }
      void tab.page.reload({ waitUntil: 'commit', timeout: 60_000 }).catch(() => undefined);
      return;
    }
    const h = await tab.cdp?.send('Page.getNavigationHistory').catch(() => null);
    const entry = h?.entries[h.currentIndex + (how === 'back' ? -1 : 1)];
    if (!entry || !isWeb(entry.url)) return;
    tab.error = null;
    this.changed();
    await tab.cdp?.send('Page.navigateToHistoryEntry', { entryId: entry.id }).catch(() => undefined);
    void this.show();
  }

  async zoom(id: string, z: number): Promise<void> {
    const tab = this.tab(id);
    if (!Number.isFinite(z)) throw bad('That is not a size');
    tab.zoom = clamp(Math.round(z * 100) / 100, 0.25, 3);
    const host = hostOf(tab.url);
    if (host) {
      if (tab.zoom === 1) delete this.zooms[host];
      else this.zooms[host] = tab.zoom;
      for (const t of this.tabs) if (t !== tab && hostOf(t.url) === host) t.zoom = tab.zoom;
    }
    await this.measure(tab);
    await this.show();
    this.changed(true);
  }

  /* ---------------------------- the mouse and the keys ---------------------------- */

  /** Find the frame a point is in, however deep, and what is there. Playwright reaches frames of other sites, which the page itself can't. */
  private async under(page: Page, x: number, y: number): Promise<{ frame: Frame; x: number; y: number; at: AtPoint } | null> {
    let frame: Frame = page.mainFrame();
    let [px, py] = [x, y];
    for (let deep = 0; deep < 8; deep += 1) {
      const at = await frame.evaluate(atPoint, [px, py] as [number, number]);
      if (!at.frame) return { frame, x: px, y: py, at };
      const holder = await frame.$('[data-lob-at]');
      const inner = await holder?.contentFrame();
      await holder?.evaluate((e) => e.removeAttribute('data-lob-at')).catch(() => undefined);
      await holder?.dispose();
      if (!inner) return { frame, x: px, y: py, at };
      frame = inner;
      ({ x: px, y: py } = at.frame);
    }
    return null;
  }

  private quick<T>(work: Promise<T>, ms = 700): Promise<T | null> {
    return Promise.race([work.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))]);
  }

  /** The person's input, in order. A move answers with the pointer to show. */
  input(id: string, e: WebInput): Promise<{ cursor: string | null }> {
    const tab = this.tab(id);
    return tab.line.add(() => this.send(tab, e)).catch(() => ({ cursor: null }));
  }

  private async hold(page: Page, mods: readonly WebModifier[] | undefined): Promise<void> {
    const want = new Set(mods ?? []);
    for (const m of this.down) if (!want.has(m)) await page.keyboard.up(m);
    for (const m of want) if (!this.down.has(m)) await page.keyboard.down(m);
    this.down = want;
  }

  /** The pointer goes where it isn't yet. A page hears of no move when there was none, and a scroll or a click lands a round trip sooner. */
  private async to(tab: Tab, page: Page, x: number, y: number): Promise<void> {
    if (tab.pointer?.page === page && tab.pointer.x === x && tab.pointer.y === y) return;
    await page.mouse.move(x, y);
    tab.pointer = { page, x, y };
  }

  private async send(tab: Tab, e: WebInput): Promise<{ cursor: string | null }> {
    const { page } = tab;
    if (!page || tab.error || this.asks.some((a) => a.ask.tabId === tab.id && a.dialog)) return { cursor: null };
    if (e.kind === 'text') {
      tab.touched = Date.now();
      this.hush();
      await this.hold(page, []);
      await page.keyboard.insertText(e.text);
      return { cursor: null };
    }
    if (e.kind === 'key') {
      tab.touched = Date.now();
      if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') {
        await this.hold(page, e.modifiers);
        return { cursor: null };
      }
      await this.hold(page, e.modifiers);
      if (e.type === 'up') await page.keyboard.up(e.key);
      else await page.keyboard.down(e.key);
      if (e.type === 'down' && e.key === 'Tab') {
        this.fieldHushed = false;
        this.spotSoon(tab);
      } else if (e.type === 'down' && (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Escape')) this.hush();
      return { cursor: null };
    }
    const x = e.x / tab.zoom;
    const y = e.y / tab.zoom;
    await this.hold(page, e.modifiers);
    if (e.kind === 'wheel') {
      await this.to(tab, page, x, y);
      await page.mouse.wheel(e.dx / tab.zoom, e.dy / tab.zoom);
      if (this.field) this.spotSoon(tab);
      return { cursor: null };
    }
    const button = e.button ?? 'left';
    if (e.type === 'move') {
      await this.to(tab, page, x, y);
      if (tab.pressed) return { cursor: null };
      return { cursor: (await this.quick(this.under(page, x, y), 250))?.at.cursor ?? null };
    }
    const behind = button === 'middle' || (button === 'left' && e.modifiers?.some((m) => m === 'Control' || m === 'Meta'));
    const touch = (): void => {
      tab.touched = Date.now();
      if (behind) tab.behind = tab.touched;
    };
    touch();
    if (e.type === 'down') {
      this.asks = this.asks.filter((a) => a.ask.tabId !== tab.id || a.ask.kind !== 'choose');
      if (button === 'left') {
        /*
         * A list on the page. Chromium draws an open list in a window of its
         * own, which no picture of the page has in it, so the list is read and
         * drawn by our window instead.
         */
        const found = await this.quick(this.under(page, x, y));
        const list = found?.at.choose;
        if (found && list) {
          const z = tab.zoom;
          const dx = x - found.x;
          const dy = y - found.y;
          this.asks.push({ at: { x, y }, ask: { id: randomUUID().slice(0, 8), tabId: tab.id, kind: 'choose', box: { x: (list.x + dx) * z, y: (list.y + dy) * z, w: list.w * z, h: list.h * z }, options: list.options } });
          this.changed();
          return { cursor: null };
        }
      }
      tab.pressed = true;
      await this.to(tab, page, x, y);
      await page.mouse.down({ button, clickCount: clamp(e.clicks ?? 1, 1, 3) });
      return { cursor: null };
    }
    if (!tab.pressed) return { cursor: null };
    tab.pressed = false;
    await this.to(tab, page, x, y);
    await page.mouse.up({ button, clickCount: clamp(e.clicks ?? 1, 1, 3) });
    // Counted from when it landed: a busy computer can take seconds over it.
    touch();
    this.fieldHushed = false;
    this.spotSoon(tab);
    return { cursor: null };
  }

  /** Right-click: what is there, and whether the page answered it with a menu of its own. */
  async point(id: string, x: number, y: number): Promise<WebUnder> {
    const tab = this.tab(id);
    const nothing: WebUnder = { link: null, image: null, selected: '', editable: false, own: false };
    const { page } = tab;
    if (!page || tab.error) return nothing;
    const found = await this.quick(this.under(page, x / tab.zoom, y / tab.zoom));
    if (!found) return nothing;
    await this.quick(found.frame.evaluate(watchMenu));
    tab.touched = Date.now();
    await this.quick(page.mouse.click(x / tab.zoom, y / tab.zoom, { button: 'right' }));
    await new Promise((r) => setTimeout(r, 30));
    const own = (await this.quick(found.frame.evaluate(hadMenu))) ?? false;
    const selected = (await this.quick(found.frame.evaluate(selectedText))) ?? '';
    return { link: found.at.link && isWeb(found.at.link) ? found.at.link : null, image: found.at.image && isWeb(found.at.image) ? found.at.image : null, selected: selected.slice(0, 20_000), editable: found.at.editable, own };
  }

  /** The words selected on the page, and for a cut, take them out. */
  async copy(id: string, cut: boolean): Promise<string> {
    const { page, line } = this.tab(id);
    if (!page) return '';
    await line.idle();
    for (const frame of page.frames()) {
      const text = await this.quick(frame.evaluate(selectedText));
      if (!text) continue;
      if (cut) await this.input(id, { kind: 'key', type: 'down', key: 'Delete' });
      return text;
    }
    return '';
  }

  async find(id: string, text: string, step: 1 | -1 | 0): Promise<{ at: number; of: number }> {
    const tab = this.tab(id);
    const { page } = tab;
    if (!page || tab.error) return { at: 0, of: 0 };
    const words = text.slice(0, 200);
    const counts: Array<{ frame: Frame; n: number }> = [];
    for (const frame of page.frames()) {
      const n = await this.quick(frame.evaluate(findWords, [words, -1] as [string, number]), 3_000);
      if (n) counts.push({ frame, n });
    }
    const of = counts.reduce((sum, c) => sum + c.n, 0);
    if (!words || !of) {
      tab.find = null;
      return { at: 0, of: 0 };
    }
    const was = tab.find?.text === words ? tab.find.at : step < 0 ? 0 : -1;
    const at = tab.find?.text === words && step === 0 ? Math.min(was, of - 1) : (was + (step || 1) + of) % of;
    tab.find = { text: words, at, of };
    let left = at;
    for (const c of counts) {
      if (left < c.n) {
        await this.quick(c.frame.evaluate(findWords, [words, left] as [string, number]));
        break;
      }
      left -= c.n;
    }
    return { at: at + 1, of };
  }

  /* ---------------------------- answers ---------------------------- */

  async answer(askId: string, a: { ok: boolean; value?: string; index?: number; paths?: string[]; files?: Array<{ name: string; type: string; base64: string }> }): Promise<void> {
    const i = this.asks.findIndex((x) => x.ask.id === askId);
    if (i < 0) return;
    const { ask, dialog, chooser, at, settle } = this.asks[i]!;
    const done = (): void => {
      this.asks = this.asks.filter((x) => x.ask.id !== askId);
      this.changed();
    };
    if (ask.kind === 'permit') {
      done();
      const from = this.tabs.find((t) => t.id === ask.tabId);
      if (from) await this.allow(from, ask.what, a.ok ? 'allow' : 'block');
      settle?.(a.ok);
      return;
    }
    if (dialog) {
      done();
      if (a.ok) await dialog.accept(ask.kind === 'prompt' ? (a.value ?? '') : undefined).catch(() => undefined);
      else await dialog.dismiss().catch(() => undefined);
      return;
    }
    if (ask.kind === 'choose') {
      done();
      const page = this.tabs.find((t) => t.id === ask.tabId)?.page;
      if (!a.ok || !page || !at || !Number.isInteger(a.index)) return;
      const found = await this.quick(this.under(page, at.x, at.y));
      if (found) await this.quick(found.frame.evaluate(chooseOption, [found.x, found.y, a.index!] as [number, number, number]));
      return;
    }
    if (!chooser) return done();
    if (!a.ok) {
      done();
      await chooser.setFiles([]).catch(() => undefined);
      return;
    }
    if (a.paths?.length) {
      for (const path of a.paths) {
        if (typeof path !== 'string' || !isAbsolute(path)) throw bad('That is not a full path');
        const s = await stat(path).catch(() => null);
        if (!s) throw gone(`${basename(path)} is not there any more`);
        if (!s.isFile()) throw bad(`${basename(path)} is a folder. Pick files`);
      }
      if (a.paths.length > 1 && !chooser.isMultiple()) throw bad('This page takes one file at a time');
      done();
      await chooser.setFiles(a.paths);
      return;
    }
    const files = (a.files ?? []).map((f) => ({ name: downloadName(String(f.name)), mimeType: /^[\w.+-]+\/[\w.+-]+$/.test(f.type) ? f.type : 'application/octet-stream', buffer: Buffer.from(String(f.base64), 'base64') }));
    if (!files.length) throw bad('Pick a file first');
    if (files.length > 1 && !chooser.isMultiple()) throw bad('This page takes one file at a time');
    if (files.reduce((n, f) => n + f.buffer.length, 0) > WEB_UPLOAD_MAX) throw bad('Those files are too big to send this way. Up to 18 MB at a time');
    done();
    await chooser.setFiles(files);
  }

  /* ---------------------------- downloads ---------------------------- */

  private async bring(download: Download): Promise<void> {
    const url = download.url();
    const name = downloadName(download.suggestedFilename());
    const page = this.tabs.find((t) => t.page === download.page());
    // Started by the page, not by a press: it waits for a yes.
    if (page && Date.now() - Math.max(page.touched, page.wanted) > 3 * CLICKED_MS && !(await this.permit(page, 'downloads', name))) {
      await download.cancel().catch(() => undefined);
      await download.delete().catch(() => undefined);
      return;
    }
    const at = this.begun.findIndex((b) => b.url === url);
    const guid = at >= 0 ? this.begun.splice(at, 1)[0]!.guid : null;
    const d: WebDownload = { id: randomUUID().slice(0, 8), name, from: isWeb(url) ? hostOf(url) : hostOf(download.page().url()), state: 'going', got: 0, total: null, path: null, at: new Date().toISOString() };
    if (guid) this.guids.set(d.id, guid);
    this.downloads.unshift(d);
    this.downloads.length = Math.min(this.downloads.length, DOWNLOADS_KEPT);
    this.live.set(d.id, download);
    this.changed();
    // A tab a page opened only to start a download has nothing in it.
    const from = this.tabs.find((t) => t.page === download.page());
    if (from) from.loading = false;
    if (from && !isWeb(from.page?.url() ?? '') && this.tabs.length > 1 && Date.now() - from.touched > CLICKED_MS) void this.shut(from.id).catch(() => undefined);
    try {
      const got = await download.path();
      const to = await keepFile(got, this.downloadsDir, name);
      const size = (await stat(to)).size;
      Object.assign(d, { state: 'done', path: to, name: basename(to), got: size, total: size });
    } catch (err) {
      const why = (await download.failure().catch(() => null)) ?? '';
      if (d.state === 'going') d.state = /cancel/i.test(why) ? 'cancelled' : 'failed';
      if (d.state === 'failed') log().warn('web', 'a download did not finish', { err });
    } finally {
      this.live.delete(d.id);
      this.guids.delete(d.id);
      await download.delete().catch(() => undefined);
      this.changed(true);
    }
  }

  async cancel(id: string): Promise<void> {
    const d = this.downloads.find((x) => x.id === id);
    if (!d || d.state !== 'going') return;
    d.state = 'cancelled';
    this.changed(true);
    await this.live.get(id)?.cancel().catch(() => undefined);
  }

  /** One an agent brought. */
  brought(d: WebDownload): void {
    this.downloads.unshift(d);
    this.downloads.length = Math.min(this.downloads.length, DOWNLOADS_KEPT);
    this.changed(true);
  }

  /** Take finished downloads off the list. The files stay where they are. */
  forget(id: string | null): void {
    this.downloads = this.downloads.filter((d) => d.state === 'going' || (id !== null && d.id !== id));
    this.changed(true);
  }

  /** Save what an address holds: a link or a picture on the page, with the page's own cookies. */
  async fetchTo(id: string, url: string): Promise<void> {
    const { page } = this.tab(id);
    if (!page || !isWeb(url)) throw bad('That can’t be saved');
    const d: WebDownload = { id: randomUUID().slice(0, 8), name: downloadName(decodeURIComponent(new URL(url).pathname.split('/').pop() || 'download')), from: hostOf(url), state: 'going', got: 0, total: null, path: null, at: new Date().toISOString() };
    this.downloads.unshift(d);
    this.changed();
    const tmp = join(this.opts.dir, `saving-${d.id}`);
    try {
      const res = await page.context().request.get(url, { timeout: 120_000, headers: { referer: page.url() } });
      if (!res.ok()) throw new Error(`HTTP ${res.status()}`);
      const said = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(res.headers()['content-disposition'] ?? '')?.[1];
      const type = res.headers()['content-type']?.split(';')[0] ?? '';
      let name = said ? downloadName(decodeURIComponent(said)) : d.name;
      const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg', 'text/html': '.html', 'application/pdf': '.pdf' }[type];
      if (!extname(name) && ext) name += ext;
      const body = await res.body();
      await writeFile(tmp, body, { mode: 0o600 });
      const to = await keepFile(tmp, this.downloadsDir, name);
      Object.assign(d, { state: 'done', path: to, name: basename(to), got: body.length, total: body.length });
    } catch (err) {
      d.state = 'failed';
      log().warn('web', 'a file on a page could not be saved', { err });
    } finally {
      await rm(tmp, { force: true });
      this.changed(true);
    }
  }

  async pdf(id: string): Promise<string> {
    const tab = this.tab(id);
    if (!tab.page || tab.error) throw bad('There is no page to save');
    const tmp = join(this.opts.dir, `saving-${randomUUID().slice(0, 8)}`);
    try {
      await tab.page.pdf({ path: tmp, printBackground: true, preferCSSPageSize: true });
      const to = await keepFile(tmp, this.downloadsDir, `${downloadName((tab.title || hostOf(tab.url)).slice(0, 80))}.pdf`);
      const size = (await stat(to)).size;
      this.downloads.unshift({ id: randomUUID().slice(0, 8), name: basename(to), from: hostOf(tab.url), state: 'done', got: size, total: size, path: to, at: new Date().toISOString() });
      this.changed(true);
      return to;
    } finally {
      await rm(tmp, { force: true });
    }
  }

  /** The page as it is now, for paper (print.ts). */
  async paper(id: string): Promise<{ name: string; pdf: Buffer }> {
    const tab = this.tab(id);
    if (!tab.page || tab.error) throw bad('There is no page to print');
    return { name: (tab.title || hostOf(tab.url)).slice(0, 80), pdf: Buffer.from(await tab.page.pdf({ printBackground: true, preferCSSPageSize: true })) };
  }

  /* ---------------------------- searching ---------------------------- */

  private addressOf(to: { kind: 'open' | 'search'; url: string }): string {
    if (to.kind === 'open' || this.search !== 'duckduckgo') return to.url;
    return (this.opts.resultsAt ?? RESULTS_AT) + (to.url.split('?q=')[1] ?? '');
  }
  private wordsIn(url: string): string | null {
    const at = this.opts.resultsAt ?? RESULTS_AT;
    if (!url.startsWith(at)) return null;
    try {
      return new URL(url).searchParams.get('q');
    } catch {
      return null;
    }
  }

  /** The search site's list, read off its own page for our window to draw. When it can't be read, the page itself is shown. */
  private async readResults(tab: Tab, url: string): Promise<void> {
    const q = this.wordsIn(url);
    if (q === null) {
      if (tab.results) {
        tab.results = null;
        this.changed();
        void this.show();
      }
      return;
    }
    tab.title = `${q} · Search`;
    tab.results = this.found.get(q) ?? { q, state: 'looking', found: [] };
    this.changed();
    const { page } = tab;
    await page?.waitForLoadState('domcontentloaded', { timeout: 15_000 }).catch(() => undefined);
    const html = (await page?.content().catch(() => '')) ?? '';
    if (tab.url !== url || tab.page !== page) return;
    const found = parseSearchPage(html, url, 10).map((r) => ({ title: r.title, url: r.url, about: r.snippet }));
    if (found.length || /no-results|No results found/i.test(html)) {
      tab.results = { q, state: found.length ? 'ok' : 'none', found };
      this.found.set(q, tab.results);
      if (this.found.size > 40) this.found.delete(this.found.keys().next().value!);
    } else tab.results = null;
    this.changed();
    void this.show();
  }

  /** Why a page did not open, with what this browser knows about the address. */
  private async why(code: string, url: string): Promise<NonNullable<WebTab['error']>> {
    const nameless = /NAME_NOT_RESOLVED|NAME_RESOLUTION|DNS_|TUNNEL_/.test(code);
    const error = explain(nameless && !(await online()) ? 'INTERNET_DISCONNECTED' : code, url);
    error.code = code;
    const host = hostOf(url);
    const hosts = [...new Set(this.visits.map((v) => hostOf(v.url)))].filter((h) => h && h !== host && this.wordsIn(`https://${h}/`) === null && !(this.opts.resultsAt ?? RESULTS_AT).includes(h));
    const close = hosts.filter((h) => nearlySame(h.replace(/^www\./, ''), host.replace(/^www\./, '')));
    if (error.kind === 'no-site') error.near = [...close, ...hosts.filter((h) => !close.includes(h))].slice(0, 2);
    if (error.kind === 'unsafe') {
      const before = this.visits.find((v) => hostOf(v.url) === host);
      error.facts = [['Address', host], ['First seen', before ? 'You’ve been here before' : 'Today'], ['Certificate', certificate(code)], ...(close[0] ? ([['The real one', close[0]]] as Array<[string, string]>) : [])];
      error.near = close.slice(0, 1);
    }
    return error;
  }

  /* ---------------------------- what a site may do ---------------------------- */

  /** Set up on every tab before its first page: trackers stopped, and the ears for log-in forms. */
  private async guard(tab: Tab, page: Page, cdp: CDPSession): Promise<void> {
    await cdp.send('Network.enable', { maxTotalBufferSize: 1, maxResourceBufferSize: 1 });
    await cdp.send('Network.setBlockedURLs', { urls: TRACKERS });
    cdp.on('Network.loadingFailed', (e) => {
      if (e.blockedReason !== 'inspector') return;
      this.stopped += 1;
      this.save();
    });
    await cdp.send('Runtime.enable');
    await cdp.send('Runtime.addBinding', { name: 'lobHeard', executionContextName: 'lobstack' });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: LOGIN_EAR, worldName: 'lobstack' });
    cdp.on('Runtime.bindingCalled', (e) => {
      if (e.name === 'lobHeard' && tab.page === page) this.heard(tab, e.payload);
    });
  }

  /** Ask the person, once per site. Their answer is kept; Chromium is told only yes. */
  private permit(tab: Tab | undefined, what: WebPermit, file?: string): Promise<boolean> {
    const origin = originOf(tab?.url ?? '');
    if (!tab || !origin) return Promise.resolve(false);
    const said = this.permits[origin]?.[what];
    if (said === 'allow' || said === 'block') return this.allow(tab, what, said).then(() => said === 'allow');
    if (this.asks.some((a) => a.ask.tabId === tab.id && a.ask.kind === 'permit' && a.ask.what === what)) return Promise.resolve(false);
    return new Promise((settle) => {
      this.asks.push({ settle, ask: { id: randomUUID().slice(0, 8), tabId: tab.id, kind: 'permit', from: hostOf(tab.url), what, ...(file ? { file } : {}) } });
      this.changed();
    });
  }
  async setPermit(id: string, what: WebPermit, to: WebPermitted): Promise<void> {
    await this.allow(this.tab(id), what, to);
    this.changed(true);
  }
  private async allow(tab: Tab, what: WebPermit, to: WebPermitted): Promise<void> {
    const origin = originOf(tab.url);
    if (!origin) return;
    const mine = { ...this.permits[origin], [what]: to };
    if (to === 'ask') delete mine[what];
    if (Object.keys(mine).length) this.permits[origin] = mine;
    else delete this.permits[origin];
    this.save();
    if (what === 'downloads') return;
    await tab.cdp
      ?.send('Browser.setPermission', { permission: { name: what }, setting: to === 'allow' ? 'granted' : to === 'block' ? 'denied' : 'prompt', origin })
      .catch((err: unknown) => log().warn('web', 'a site’s permission could not be set', { err }));
  }
  /** A page that is gone is not asking any more. */
  private unask(tab: Tab): void {
    for (const a of this.asks) if (a.ask.tabId === tab.id && a.ask.kind === 'permit') a.settle?.(false);
    this.asks = this.asks.filter((a) => a.ask.tabId !== tab.id || a.ask.kind !== 'permit');
  }
  private notice(page: Page, raw: string): void {
    const tab = this.tabs.find((t) => t.page === page);
    if (!tab || this.permits[originOf(tab.url)]?.notifications !== 'allow') return;
    try {
      const { title, body } = JSON.parse(raw) as { title?: unknown; body?: unknown };
      this.said = { n: (this.said?.n ?? 0) + 1, from: hostOf(tab.url), title: String(title ?? '').slice(0, 200), body: String(body ?? '').slice(0, 500) };
      this.changed();
    } catch {
      /* not one of ours */
    }
  }

  /* ---------------------------- logins ---------------------------- */

  private spotting: ReturnType<typeof setTimeout> | null = null;
  private spotSoon(tab: Tab): void {
    if (this.spotting) clearTimeout(this.spotting);
    this.spotting = setTimeout(() => {
      this.spotting = null;
      void this.spot(tab);
    }, 60);
  }
  private hush(): void {
    this.fieldHushed = true;
    if (!this.field) return;
    this.field = null;
    this.changed();
  }
  /** Whether the person is in a box of a log-in form, and where it is. */
  private async spot(tab: Tab): Promise<void> {
    if (!tab.page || tab.error || tab.results || !this.opts.vault || this.fieldHushed) return;
    const at = await this.quick(tab.page.mainFrame().evaluate(loginField), 400);
    if (!at) return;
    const z = tab.zoom;
    const next: WebField | null = at.kind && at.box && !this.fieldHushed ? { tabId: tab.id, kind: at.kind, box: { x: at.box.x * z, y: at.box.y * z, w: at.box.w * z, h: at.box.h * z } } : null;
    if (JSON.stringify(next) === JSON.stringify(this.field)) return;
    this.field = next;
    this.changed();
  }

  loginsFor(id: string): SavedLogin[] {
    const { url } = this.tab(id);
    return isWeb(url) ? (this.opts.vault?.matching(url) ?? []) : [];
  }

  /** Type a saved login into the page's own boxes. It is checked against the page's address now, and again before the password. */
  async fillLogin(id: string, loginId: string): Promise<void> {
    const tab = this.tab(id);
    const { page } = tab;
    const { vault } = this.opts;
    if (!page || tab.error || !vault) throw bad('There is no page to fill in');
    const frame = page.mainFrame();
    const login = await vault.open(loginId, frame.url());
    const nonce = randomUUID().slice(0, 12);
    const marks = await frame.evaluate(pageMarkLoginFields, nonce);
    if (marks.refusal || (!marks.username && !marks.password)) throw bad('This page has no log-in form to fill in');
    this.hush();
    if (marks.username) await frame.fill(`[data-lobstack-fill="${nonce}-u"]`, login.username, { timeout: 5_000 });
    if (!marks.password) return;
    await vault.open(loginId, frame.url());
    const box = await frame.$(`[data-lobstack-fill="${nonce}-p"]`);
    if ((await box?.getAttribute('type'))?.toLowerCase() !== 'password') throw bad('The page changed. Try again');
    await box!.fill(login.password, { timeout: 5_000 });
    await box!.focus();
  }

  private heard(tab: Tab, raw: string): void {
    const origin = originOf(tab.url);
    if (!this.opts.vault || !origin || raw.length > 4_000) return;
    try {
      const { username, password } = JSON.parse(raw) as { username?: unknown; password?: unknown };
      if (typeof username !== 'string' || typeof password !== 'string') return;
      // A form that asks for the name first, and the password on the next page.
      const name = username || (tab.typed?.origin === origin ? tab.typed.username : '');
      tab.typed = { origin, username: name, password, at: Date.now() };
    } catch {
      /* not one of ours */
    }
  }

  /** After a log-in form was sent: when the page has no password box any more, it worked, and the login can be offered. */
  private async loggedIn(tab: Tab): Promise<void> {
    const t = tab.typed;
    if (!t || tab.loading || !tab.page) return;
    if (!t.password) {
      if (Date.now() - t.at > KEEP_MS) tab.typed = null;
      return;
    }
    if (tab.error || Date.now() - t.at > TYPED_MS) {
      tab.typed = null;
      return;
    }
    if (Date.now() - t.at < 700) return;
    const at = await this.quick(tab.page.mainFrame().evaluate(loginField), 400);
    if (!at || at.asking || tab.typed !== t) return;
    tab.typed = null;
    if (!t.username || this.nevers.includes(t.origin)) return;
    const how = await this.opts.vault!.known(t.origin, t.username, t.password).catch(() => 'no' as const);
    if (how === 'same' || how === 'no') return;
    this.kept = { id: randomUUID().slice(0, 8), at: Date.now(), origin: t.origin, username: t.username, password: t.password, changed: how === 'changed' };
    this.changed();
  }

  async keep(id: string, what: 'save' | 'never' | 'close'): Promise<void> {
    const k = this.kept;
    if (!k || k.id !== id) return;
    if (what === 'save') await this.opts.vault?.save(k.origin, k.username, k.password);
    if (what === 'never') this.nevers = [...this.nevers, k.origin].slice(-1_000);
    this.kept = null;
    this.changed(true);
  }

  /* ---------------------------- bookmarks, history, settings ---------------------------- */

  mark(name: string, url: string): void {
    if (!isWeb(url)) throw bad('Only a web page can be bookmarked');
    if (this.marks.some((m) => m.url === url)) return;
    const icon = this.tabs.find((t) => t.url === url)?.icon ?? null;
    this.marks.push({ id: randomUUID().slice(0, 8), name: name.trim().slice(0, 120) || hostOf(url), url, icon });
    this.changed(true);
  }
  /** Many at once, from another browser. The ones that are here already stay as they are. */
  addMarks(list: ReadonlyArray<{ name: string; url: string }>): void {
    const had = new Set(this.marks.map((m) => m.url));
    for (const { name, url } of list) {
      if (!isWeb(url) || had.has(url)) continue;
      had.add(url);
      this.marks.push({ id: randomUUID().slice(0, 8), name: name.trim().slice(0, 120) || hostOf(url), url, icon: null });
    }
    this.changed(true);
  }
  editMark(id: string, change: { name?: string; to?: number; remove?: boolean }): void {
    const m = this.marks.find((x) => x.id === id);
    if (!m) throw gone('That bookmark is not there');
    if (change.name !== undefined) m.name = change.name.trim().slice(0, 120) || hostOf(m.url);
    if (change.remove || change.to !== undefined) this.marks = this.marks.filter((x) => x !== m);
    if (!change.remove && change.to !== undefined) this.marks.splice(clamp(Math.round(change.to), 0, this.marks.length), 0, m);
    this.changed(true);
  }
  set(change: { search?: WebSearchEngine; showMarks?: boolean }): void {
    if (change.search !== undefined) {
      if (!WEB_SEARCHES.includes(change.search)) throw bad('That search isn’t one of the choices');
      this.search = change.search;
    }
    if (typeof change.showMarks === 'boolean') this.showMarks = change.showMarks;
    this.changed(true);
  }
  history(q: string, limit: number): WebVisit[] {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const out: WebVisit[] = [];
    for (const v of this.visits) {
      const hay = `${v.title} ${v.url}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) out.push(v);
      if (out.length >= limit) break;
    }
    return out;
  }
  forgetVisit(id: string): void {
    this.visits = this.visits.filter((v) => v.id !== id);
    this.save(true);
  }
  /** Clear what the browser remembers. Bookmarks, open tabs and downloaded files stay. */
  async clear(what: { history?: boolean; cookies?: boolean; cache?: boolean }): Promise<void> {
    if (what.cookies || what.cache) {
      const context = await this.start();
      const own = context.pages()[0] ?? null;
      const cdp = own ? await context.newCDPSession(own) : null;
      if (what.cookies) {
        await context.clearCookies();
        const origins = new Set([...this.visits.map((v) => v.url), ...this.tabs.map((t) => t.url)].filter(isWeb).map((u) => new URL(u).origin));
        for (const origin of origins) await cdp?.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' }).catch(() => undefined);
      }
      if (what.cache) await cdp?.send('Network.clearBrowserCache').catch(() => undefined);
      await cdp?.detach().catch(() => undefined);
    }
    if (what.history) {
      this.visits = [];
      this.closedTabs = [];
      this.save(true);
    }
    this.changed(true);
  }
  letGo(open: boolean): void {
    const h = this.held;
    this.held = null;
    this.changed();
    if (open && h) void this.open(h.url).catch(() => undefined);
  }
  retry(): void {
    if (this.status === 'stopped') this.status = 'ready';
    this.problem = null;
    this.changed();
    void this.show();
  }
}
