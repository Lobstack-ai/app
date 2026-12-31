/**
 * The persistent browser session.
 *
 * One Chromium, one profile directory, launched lazily on first use and reused
 * for the life of the process. The profile directory is the feature: cookies,
 * localStorage and every logged-in session survive a restart, so the human
 * signs in once (see `signin.ts`) and every later run by every bot is already
 * authenticated. That is most of what a full remote desktop buys, without the
 * VM, the cost, or the blast radius of handing an agent a whole machine.
 *
 * Three things in here are load-bearing and easy to get wrong:
 *
 * 1. **Every navigation is checked three times**, because one check is not
 *    enough. Before `goto`, so an off-list address is refused without a
 *    request being made. In a request interceptor, which catches everything a
 *    *page* starts -- a script setting `location`, a meta refresh, a link the
 *    bot was talked into clicking. And once more on arrival, because
 *    Playwright does not re-route a server-side 302 and the browser will
 *    happily follow one off the list. The third check cannot un-send that
 *    request, but it does mean no off-list page is ever read or acted on: the
 *    tab is cleared and the tool returns a refusal.
 * 2. **Element refs are re-derived on navigation.** A ref is a position in the
 *    page's interactive-element list, valid only for the generation of the
 *    page it was taken from. Using a stale one gets a sentence telling the
 *    model what to do, never a Playwright stack trace.
 * 3. **A dead browser is relaunched, not remembered.** If Chromium crashes,
 *    the context is dropped and the next call launches a new one. Wedging
 *    every future call because one call went wrong is the failure mode that
 *    makes an agent give up on a tool entirely.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join as joinPath } from 'node:path';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { BrowserContext, Download, ElementHandle, Frame, Locator, Page, Response, Route } from 'playwright-core';
import { resolveExecutablePath } from './config.js';
import { canShowWindow, forgetWindow, launchPersistent, launchTargets, markPrefersWindow, prefersWindow, startsInWindow, type LaunchTarget } from './launch.js';
import { detectChallenge, humanCheckSkipped, type Challenge } from './challenge.js';
import { isEmptyErrorResponse, isRefusal, refusalSentence } from './refusal.js';
import { loginField } from './loginField.js';
import type { LoginSpot } from './person.api.js';
import { downloadAsker } from './agentDownload.js';
import { NOBODY_TO_ASK, resolveHumanCheck, type HumanCheckAsker, type HumanCheckResult } from './humanCheck.js';
import { isPrivateAddress, type BrowsedPage } from './web.js';
import { DomainPolicy } from './policy.js';
import {
  INTERACTIVE_SELECTOR,
  pageActionName,
  pageDescribeElements,
  pageExtractText,
  pageMarkLoginFields,
  pageMarkPaymentFields,
  type DescribedElement,
} from './page-scripts.js';
import { checkoutHostOf, checkoutMatches, isPaymentFrame, readCheckoutTotal, sameTotal, type CheckoutInspection, type LivePayment } from './checkout.js';
import { randomBytes } from 'node:crypto';
import { parseLoginSite, siteMatchesPage } from './loginSite.js';
import { choseLabel, clickedLabel, onScreen, openedLabel, typedLabel, type ActionBox } from './actions.js';
import { RENDER_SCALE, type LiveAction } from './live.js';
import { WITHHELD, collapseWhitespace, containsCardNumber, looksSecret, truncate } from './redaction.js';

/* ------------------------------------------------------------------ */
/* Shapes                                                              */
/* ------------------------------------------------------------------ */

/**
 * What a tool call produced.
 *
 * A refusal is an outcome, not an exception: `isError` is set and `text` says
 * what to do instead. Models recover from a sentence; they do not recover from
 * a stack trace, they paste it into the chat.
 */
export type { ToolOutcome } from './outcome.js';
import type { ToolOutcome } from './outcome.js';

export interface SessionOptions {
  userDataDir: string;
  policy: DomainPolicy;
  headless?: boolean;
  navigationTimeoutMs?: number;
  actionTimeoutMs?: number;
  maxTextChars?: number;
  /**
   * A browser binary to try first. Undefined means the launch order in
   * launch.ts: the Edge or Chrome on this machine, then any Chromium found.
   */
  executablePath?: string | undefined;
  /** Viewport for new pages and for screenshots. */
  viewport?: { width: number; height: number };
  /**
   * How a human check reaches the person (humanCheck.ts). Absent: nobody can
   * be asked, and a check is reported as skipped at once.
   */
  humanCheck?: HumanCheckAsker;
  /** Whether a real window can be opened at the person's request. Defaults to launch.ts `canShowWindow`. */
  canShowWindow?: () => boolean;
}

/** What a call that may meet a human check can be given. */
export interface CheckOptions {
  /** Called every few seconds while a person is being waited for (MCP progress, so the call does not time out). */
  onWaiting?: (() => void) | undefined;
  /** The call was abandoned: take the person's card down. */
  signal?: AbortSignal | undefined;
}

/** How long a site that asked for a person, and was not passed, is left alone. */
export const CHALLENGE_REST_MS = 10 * 60_000;
/** How long a check page is given to clear by itself (Cloudflare's own redirect) before anyone is asked. */
const SELF_CLEAR_MS = 5_000;

/** Playwright's own element handle type; `$$` never returns anything wider. */
type Handle = ElementHandle<SVGElement | HTMLElement>;

interface RefTable {
  page: Page;
  generation: number;
  /** Ref number (1-based position in the interactive list) to handle. */
  handles: Map<number, Handle>;
  described: Map<number, DescribedElement>;
}

/** How many elements `browser_find` will describe, and then list. */
const MAX_DESCRIBED = 300;
const MAX_LISTED = 60;
/** Above this, a PNG screenshot is retaken as a JPEG so results stay sendable. */
const SCREENSHOT_BYTE_BUDGET = 3_500_000;

export class BrowserSession {
  readonly policy: DomainPolicy;
  private readonly options: Required<Omit<SessionOptions, 'executablePath' | 'policy' | 'humanCheck' | 'canShowWindow'>> & {
    executablePath: string | undefined;
  };
  private readonly asker: HumanCheckAsker;
  private readonly canShow: () => boolean;
  /**
   * Set when the person asked for a window (`moveBrowser`): this process
   * stays in one until they close it or ask to keep it in the canvas. Nothing
   * else sets it -- the browser never opens a window by itself.
   */
  private windowWanted = false;
  /** Whether the running browser has a window. */
  private headedNow = false;
  /**
   * The page a human check is waiting on, while one is (handToPerson). A
   * window opened meanwhile is a new browser, so `moveBrowser` puts the new
   * page here and says it moved.
   */
  private checking: { page: Page; moved: boolean } | null = null;
  /**
   * The one tab search pages and browser reads load in (Brandon, 2026-10-20:
   * reuse one tab rather than opening many). Not the active tab, so a page
   * the agent is reading is never navigated away underneath it.
   */
  private readerTab: Page | null = null;
  /** Reads in the reader tab, one at a time: two would navigate one tab two ways. */
  private readerQueue: Promise<unknown> = Promise.resolve();
  /** Reader-tab loads that must stay on the public internet (web_fetch's), checked on every navigation. */
  private readonly publicOnly = new WeakSet<Page>();
  /** Hosts that asked for a person and were not passed, until when. Never asked again in a loop. */
  private readonly challenged = new Map<string, number>();

  private context: BrowserContext | null = null;
  /** The browser that started last time, tried first on a relaunch. */
  private launchedWith: LaunchTarget | null = null;
  private launching: Promise<BrowserContext> | null = null;
  private closed = false;

  /** Which tab the tools act on. An index into `context.pages()`. */
  private activeIndex = 0;

  /** Bumped on every main-frame navigation; invalidates that page's refs. */
  private readonly generations = new WeakMap<Page, number>();
  private refs: RefTable | null = null;

  /**
   * The last navigation the policy interceptor aborted.
   *
   * Chromium reports a blocked request as `net::ERR_BLOCKED_BY_CLIENT`, which
   * tells the model nothing. Stashing the real reason here lets the error
   * mapper turn it back into the sentence the policy actually wrote.
   */
  private lastBlocked: { url: string; reason: string } | null = null;

  /**
   * Who is driving (E8.1). `person` after Take Over in the app: every tool
   * that acts is refused until they hand it back, so a bot and a person never
   * fight over one mouse. Reading is still allowed -- it changes nothing.
   */
  private driver: 'bot' | 'person' = 'bot';
  private controlGeneration = 0;

  get control(): 'bot' | 'person' {
    return this.driver;
  }

  setControl(who: 'bot' | 'person'): void {
    if (who !== this.driver) this.controlGeneration += 1;
    this.driver = who;
    /*
     * Whatever the person's own browsing tripped is not the bot's to answer
     * for. Left set, the bot's first call after Hand Back would be told it
     * "was sent to" a sign-in host it never chose.
     */
    this.lastBlocked = null;
  }

  /**
   * Who hears about each acting tool (live.ts): set while somebody watches,
   * null otherwise. Null is the common case, and then no box is measured and
   * nothing is said.
   */
  private actionListener: ((action: LiveAction) => void) | null = null;

  setActionListener(listener: ((action: LiveAction) => void) | null): void {
    this.actionListener = listener;
  }

  /** Tell a watcher what just happened. Never throws into the tool that did it. */
  private report(tool: string, label: string, page: Page, box: ActionBox | null = null): void {
    const listener = this.actionListener;
    if (!listener) return;
    try {
      listener({ tool, label, box, url: this.maskText(page.url()), at: new Date().toISOString() });
    } catch {
      /* a watcher that went away mid-send */
    }
  }

  /**
   * An element's name and on-screen box, measured only while somebody watches
   * (one round trip each, which a run nobody is looking at does not pay).
   * Measured BEFORE the action, because a click that navigates leaves nothing
   * to measure afterwards.
   */
  private async measure(page: Page, handle: Handle): Promise<{ name: string; box: ActionBox | null } | null> {
    if (!this.actionListener) return null;
    try {
      const [{ name }, box] = await Promise.all([handle.evaluate(pageActionName), handle.boundingBox()]);
      return { name, box: onScreen(box, page.viewportSize()) };
    } catch {
      return { name: '', box: null };
    }
  }

  /** The tab the tools act on, if a browser is running. Never starts one: watching is not a reason to launch. */
  activePage(): Page | null {
    if (!this.context) return null;
    const pages = this.livePages(this.context);
    return pages[Math.min(Math.max(this.activeIndex, 0), pages.length - 1)] ?? null;
  }

  /**
   * While a person is deciding whether to fill a saved card or bank account
   * on this page (live.ts `hold`), nothing the agent does may move or change
   * the page: the card they are reading names this page. Lifted by the daemon
   * once the fill is done or refused, and by itself after twenty minutes.
   */
  /* One hold per waiting card (by its hold id), each lifted on its own: a second card refused does not free the first. */
  private readonly holds = new Map<string, number>();

  setPaymentHold(on: boolean, id = 'default'): void {
    if (on) this.holds.set(id, Date.now() + 20 * 60_000);
    else this.holds.delete(id);
  }

  private paymentHeld(): ToolOutcome | null {
    const now = Date.now();
    for (const [id, until] of this.holds) if (until <= now) this.holds.delete(id);
    if (this.holds.size === 0) return null;
    return {
      text:
        'A payment on this page is waiting for the person to approve it. Do not navigate, click or type until it is ' +
        'decided: wait for fill_payment to return. Reading (browser_current, browser_read) still works.',
      isError: true,
    };
  }

  /** The refusal every acting tool gives while the person has the browser. */
  private personHasIt(generation = this.controlGeneration): ToolOutcome | null {
    if (this.driver !== 'person' && generation === this.controlGeneration) return null;
    return {
      text:
        'The person has taken over this browser in the app. Do not act on it now: say what you were about to do, ' +
        'and wait for them to hand it back. Reading (browser_current, browser_read) still works.',
      isError: true,
    };
  }

  constructor(options: SessionOptions) {
    this.policy = options.policy;
    this.options = {
      userDataDir: options.userDataDir,
      headless: options.headless ?? true,
      navigationTimeoutMs: options.navigationTimeoutMs ?? 30_000,
      actionTimeoutMs: options.actionTimeoutMs ?? 15_000,
      maxTextChars: options.maxTextChars ?? 20_000,
      viewport: options.viewport ?? { width: 1280, height: 900 },
      // Resolved here rather than only in the entry point, so a session built
      // directly -- by a test, or by anything embedding this package -- lands
      // on the same browser binary the server would have used.
      executablePath: options.executablePath ?? resolveExecutablePath(),
    };
    this.asker = options.humanCheck ?? NOBODY_TO_ASK;
    this.canShow = options.canShowWindow ?? (() => canShowWindow());
  }

  /* ---------------------------------------------------------------- */
  /* Lifecycle                                                         */
  /* ---------------------------------------------------------------- */

  /**
   * Launch on first use, reuse afterwards, relaunch after a crash.
   *
   * The `launching` promise is the concurrency guard: MCP calls can overlap,
   * and two `launchPersistentContext` calls against one profile directory lose
   * a fight over Chromium's singleton lock.
   */
  private async ensureContext(): Promise<BrowserContext> {
    if (this.closed) throw new Error('This browser session has been shut down.');
    if (this.context) return this.context;
    if (this.launching) return this.launching;

    this.launching = this.launch();
    try {
      this.context = await this.launching;
      return this.context;
    } finally {
      this.launching = null;
    }
  }

  private async launch(): Promise<BrowserContext> {
    /*
     * Owner-only, explicitly.
     *
     * This directory is a signed-in browser: whatever a bot has been logged
     * into, somebody holding a copy of it is logged into too. `mkdir` alone
     * leaves it at whatever the umask says, which on a shared machine can be
     * world-readable. Windows ignores the mode and applies the profile
     * directory's ACLs instead, which is the same answer by a different route.
     */
    mkdirSync(this.options.userDataDir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(this.options.userDataDir, 0o700);
    } catch {
      // Windows, or a filesystem with no POSIX modes.
    }

    // The Edge or Chrome already on this machine first; see launch.ts for the
    // whole order and why a missing one simply hands over to the next.
    noBrowserAutofill(this.options.userDataDir);
    const targets = launchTargets({ explicit: this.options.executablePath });
    const ordered = this.launchedWith
      ? [this.launchedWith, ...targets.filter((t) => t.label !== this.launchedWith?.label)]
      : targets;
    // Loaded here, not at the top of the file: every bot's run starts this
    // server, and most never open a page. The web tools need none of it.
    const { chromium } = await import('playwright-core');
    /* In the canvas only, unless the person asked for a window (launch.ts `startsInWindow`). */
    const headless = !startsInWindow({
      headless: this.options.headless,
      wanted: this.windowWanted,
      chosen: prefersWindow(this.options.userDataDir),
      canShow: this.canShow(),
    });
    const { context, target } = await launchPersistent(
      chromium,
      this.options.userDataDir,
      {
        headless,
        viewport: this.options.viewport,
        // --disable-dev-shm-usage: containers give /dev/shm 64MB and Chromium
        // will crash on a heavy page without this. Nothing here weakens the
        // sandbox; Playwright handles that decision itself.
        // --force-device-scale-factor: a headless page is drawn at RENDER_SCALE,
        // so the live view (live.ts) has the pixels for a sharp picture on a
        // Retina pane. The page itself still reports devicePixelRatio 1 (the
        // viewport's emulation wins), so what the bot sees does not change. A
        // window on a screen already has the screen's own scale.
        args: ['--disable-dev-shm-usage', ...(headless ? [`--force-device-scale-factor=${RENDER_SCALE}`] : [])],
        timeout: this.options.navigationTimeoutMs,
      },
      ordered,
    );
    this.launchedWith = target;
    this.headedNow = !headless;
    console.error(`[harness-browser] using ${target.label}${headless ? '' : ', in a window'}`);

    /*
     * `__name`, for functions compiled by tsx.
     *
     * Run from source (`--import tsx`, which is how a dev daemon starts this
     * server), esbuild's keepNames wraps every function in `__name(fn, "x")`
     * -- including the ones in page-scripts.ts that are serialised and run
     * INSIDE the page, where no `__name` exists. Every browser_read failed
     * with "__name is not defined". The packaged bundle does not keep names,
     * so this is a no-op there.
     */
    await context.addInitScript('globalThis.__name = globalThis.__name || ((fn) => fn);');

    context.setDefaultTimeout(this.options.actionTimeoutMs);
    context.setDefaultNavigationTimeout(this.options.navigationTimeoutMs);

    // The second policy check. `goto` is guarded before it is called; this is
    // what stops the navigation a *page* starts -- a meta refresh, a script
    // redirect, a 302 to somewhere else -- which is the shape prompt injection
    // takes when the browser is holding live cookies.
    await context.route('**/*', (route) => this.guardRoute(route));

    context.on('close', () => {
      // Chromium died, or somebody closed the window. Drop it; the next call
      // launches a fresh one rather than throwing "target closed" forever.
      if (this.context === context) {
        /*
         * A person closing the window they opened means "not in a window":
         * the next start is back in the canvas, and so is every run after.
         * (A relaunch of ours clears `this.context` first, so never lands here.)
         */
        if (this.headedNow && this.options.headless) {
          this.windowWanted = false;
          forgetWindow(this.options.userDataDir);
        }
        this.context = null;
        this.refs = null;
        this.activeIndex = 0;
        this.readerTab = null;
      }
    });

    context.on('page', (page) => this.instrument(page));
    for (const page of context.pages()) this.instrument(page);
    if (context.pages().length === 0) await context.newPage();

    return context;
  }

  loginSpot(page: Page): Promise<LoginSpot> {
    return page.mainFrame().evaluate(loginField);
  }

  /** What became of the last download, for the agent's next look at the page. */
  private downloadNote: string | null = null;
  private readonly askDownload = downloadAsker();

  /** A page's download asks the person first (agentDownload.ts). Unless the person has the page: then it was theirs. */
  private download(d: Download): void {
    const name = d.suggestedFilename().replace(/[\r\n\u0000-\u001f]/g, ' ').slice(0, 180) || 'a file';
    const person = this.driver === 'person';
    this.downloadNote = `The page started a download: "${name}". The person was asked whether to save it, and nothing is saved until they say yes. Carry on; browser_current says what they answered.`;
    void this.askDownload({ name, host: hostOf(d.url()) || hostOf(d.page().url()), person, file: () => d.path() })
      .then((how) => {
        this.downloadNote = how === 'saved' ? `"${name}" was saved to the person's Downloads folder.` : how === 'declined' ? `The person did not want "${name}" downloaded. Do not try again.` : `"${name}" did not finish downloading.`;
      })
      .finally(() => void d.delete().catch(() => undefined));
  }
  private downloadSaid(): string {
    const note = this.downloadNote;
    this.downloadNote = null;
    return note ? `\n\n${note}` : '';
  }

  private instrument(page: Page): void {
    this.generations.set(page, 0);
    page.on('download', (d) => this.download(d));
    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame()) return;
      this.generations.set(page, (this.generations.get(page) ?? 0) + 1);

      // Arrival check. A server-side redirect is followed by Chromium without
      // passing through the route handler, so this is the only place a
      // 302-to-somewhere-else becomes visible. Recorded rather than acted on
      // here; `ensureAllowedPage` does the clearing, on the tool call's own
      // turn, where its failure cannot go unnoticed.
      const url = frame.url();
      // Chromium's own error page is what an aborted navigation leaves behind.
      // Recording it here would overwrite the interceptor's note of *which*
      // domain was refused and why, replacing a useful sentence with a useless
      // one about the "chrome-error" scheme.
      if (url.startsWith('chrome-error://')) return;
      // The person's own browsing is not policed (see guardRoute).
      if (this.driver === 'person') return;

      const decision = this.policy.allows(url);
      if (!decision.ok) {
        this.lastBlocked = { url, reason: decision.reason ?? 'refused' };
      }
    });
  }

  /**
   * Refuse to work on a page the policy does not allow, and get off it.
   *
   * Called at the top of every tool that reads or acts, and after every
   * navigation. This is what makes "the bot cannot be steered off the list" a
   * property of the whole connector rather than of one code path: however the
   * browser arrived somewhere it should not be, nothing there is read, nothing
   * there is clicked, and the tab is blanked so the next call starts clean.
   */
  private async ensureAllowedPage(page: Page): Promise<ToolOutcome | null> {
    const url = page.url();
    const blocked = this.lastBlocked;
    // An aborted navigation leaves Chromium showing its own error page, which
    // is neither where we were nor anywhere we may stay.
    const errored = url.startsWith('chrome-error://');
    const decision = this.policy.allows(url);

    if (decision.ok && !errored && !blocked) return null;

    this.lastBlocked = null;

    /*
     * The person is driving, and may be somewhere this connector's list does
     * not reach -- a single sign-on host, a payment page. The bot still reads
     * nothing there, but the tab is theirs: blanking it would throw away
     * their sign-in half way through.
     */
    if (this.driver === 'person' && !errored) {
      return {
        text:
          `The person has the browser and is on a page outside the domains you may use (${url}). ` +
          `Nothing on it was read. Wait for them to hand it back.`,
        isError: true,
      };
    }

    if (decision.ok && !errored) {
      // The navigation was stopped before it committed, so the page under us is
      // still one we are allowed to be on. Report it and stay put.
      const stopped = blocked as { url: string; reason: string };
      return {
        text:
          `Refused: the browser was sent to ${stopped.url}. ${stopped.reason}\n\n` +
          `The navigation did not happen; you are still on ${url}.`,
        isError: true,
      };
    }

    const offending = blocked?.url ?? url;
    const reason = blocked?.reason ?? decision.reason ?? 'refused';
    await this.retreat(page, errored);
    await this.disposeRefs();

    return {
      text:
        `Refused: the browser ended up at ${offending}. ${reason}\n\n` +
        `Nothing on that page was read, and the tab is now at ${page.url()}. If a redirect ` +
        `took you there, say so -- the domain may need adding to this connector, and that is ` +
        `a decision for a person.`,
      isError: true,
    };
  }

  /**
   * Get off a page we should not be on.
   *
   * Back, if we are looking at Chromium's error page for a navigation that was
   * aborted -- the previous page is still in history and is still allowed.
   * Otherwise `about:blank`, and never back: a refused *server* redirect is
   * reached through a history entry that would simply redirect again.
   */
  private async retreat(page: Page, errored: boolean): Promise<void> {
    if (errored) {
      try {
        const response = await page.goBack({ waitUntil: 'domcontentloaded', timeout: 5_000 });
        if (response && this.policy.allows(page.url()).ok) return;
      } catch {
        // Fall through to blanking.
      }
    }
    try {
      await page.goto('about:blank', { timeout: 5_000 });
    } catch {
      // Even if we cannot blank it, we still refuse -- the refusal is the
      // control; blanking is tidiness.
    }
  }

  private guardRoute(route: Route): void {
    void (async () => {
      const request = route.request();

      // Only top-level document loads are policed. Sub-resources are not, and
      // that is a stated limitation rather than an oversight: filtering every
      // image and XHR by host breaks most real sites, and the control that
      // matters here is "where can this browser be steered", not "what can a
      // page fetch". See the README note on this connector.
      let isTopLevelDocument = false;
      try {
        isTopLevelDocument =
          request.resourceType() === 'document' &&
          request.isNavigationRequest() &&
          request.frame().parentFrame() === null;
      } catch {
        // A request whose frame has already gone. Not a navigation we can
        // police, and not one worth stalling either.
        isTopLevelDocument = false;
      }

      /*
       * The person's browsing is not policed. The domain list is the limit on
       * where a BOT can be steered; a person who has taken over is driving
       * with their own hands, and sign-in bounces through hosts nobody listed
       * (signin.ts makes the same call). Nothing off the list is read for the
       * bot meanwhile, and after Hand Back the bot's first call gets off a
       * page it may not use (ensureAllowedPage). The live channel logs where
       * the person went.
       */
      let decision: { ok: boolean; reason: string | null } = isTopLevelDocument && this.driver !== 'person'
        ? this.policy.allows(request.url())
        : { ok: true, reason: null };

      /*
       * web_fetch's browser read keeps web_fetch's rule: the public internet
       * only, on every hop a page starts. Checked here by resolving the host,
       * like the plain fetch does. (Chromium resolves it again to connect; a
       * name that answers public here and private there is the one gap left,
       * and the arrival check in renderForRead is the backstop.)
       */
      if (decision.ok && isTopLevelDocument) {
        let onReader = false;
        try {
          onReader = this.publicOnly.has(request.frame().page());
        } catch {
          onReader = false;
        }
        if (onReader && !(await resolvesPublic(request.url()))) {
          decision = { ok: false, reason: `${hostOf(request.url())} is on a private or local network. web_fetch only reads the public internet.` };
        }
      }

      try {
        if (decision.ok) {
          await route.continue();
          return;
        }
        this.lastBlocked = { url: request.url(), reason: decision.reason ?? 'refused' };
        await route.abort('blockedbyclient');
      } catch {
        // The page went away mid-decision. Letting this reject would surface
        // as an unhandled rejection and take the process down for nothing.
      }
    })();
  }

  /** Close the browser cleanly so the profile on disk is not left corrupt. */
  async close(): Promise<void> {
    this.closed = true;
    const context = this.context;
    this.context = null;
    this.refs = null;
    this.readerTab = null;
    if (!context) return;
    try {
      await context.close();
    } catch {
      // Already gone.
    }
  }

  /* ---------------------------------------------------------------- */
  /* Tabs                                                              */
  /* ---------------------------------------------------------------- */

  private livePages(context: BrowserContext): Page[] {
    return context.pages().filter((page) => !page.isClosed());
  }

  private async currentPage(): Promise<Page> {
    const context = await this.ensureContext();
    let pages = this.livePages(context);
    if (pages.length === 0) {
      await context.newPage();
      pages = this.livePages(context);
    }
    if (this.activeIndex >= pages.length) this.activeIndex = pages.length - 1;
    if (this.activeIndex < 0) this.activeIndex = 0;
    return pages[this.activeIndex] as Page;
  }

  /* ---------------------------------------------------------------- */
  /* Read-only tools                                                   */
  /* ---------------------------------------------------------------- */

  async navigate(rawUrl: string, check: CheckOptions = {}): Promise<ToolOutcome> {
    const generation = this.controlGeneration;
    const held = this.personHasIt();
    const holding = this.paymentHeld();
    if (holding) return holding;
    if (held) return held;
    const url = normaliseUrl(rawUrl);
    const decision = this.policy.allows(url);
    if (!decision.ok) return { text: decision.reason as string, isError: true };
    const rested = this.restingHost(url);
    if (rested) return { text: rested, isError: true };

    return this.guarded(`navigating to ${url}`, async () => {
      let page = await this.currentPage();
      const changed = this.personHasIt(generation);
      if (changed) return changed;
      this.lastBlocked = null;
      const response = await this.goto(page, url);
      const breach = await this.ensureAllowedPage(page);
      if (breach) return breach;
      this.report('browser_navigate', openedLabel(page.url()), page);

      /* A check page: wait for it to clear itself, then hand it to the person. */
      const found = await this.challengeAfterLoad(page, response);
      if (found) {
        const handed = await this.handToPerson(page, found, check, false);
        if (!handed.result.passed) return { text: this.skipped(found.host, handed.result), isError: true };
        /* A window opened for the check is a new browser: the agent's tab is the page it was shown on. */
        page = handed.page;
        const after = await this.ensureAllowedPage(page);
        if (after) return after;
      } else if (await this.refused(page, response)) {
        /* The page stays open, so a person who signs in finds it there. */
        return { text: refusalSentence(hostOf(page.url()), response?.status()), isError: true };
      }

      // The old ref table is deliberately left in place. It is now stale, and
      // being able to say *why* -- "the page navigated since browser_find
      // numbered it" -- is worth more than the handles it holds, which are
      // released the next time browser_find runs.

      const summary = await this.readableText(page, null, 1_500);
      return {
        text:
          `Navigated to ${page.url()}\n` +
          `Title: ${(await page.title()) || '(no title)'}\n\n` +
          `${summary || '(the page has no readable text yet)'}\n\n` +
          `Use browser_read for the full page, or browser_find to list what you can click.`,
      };
    });
  }

  /**
   * A results page, loaded in the reader tab: web_search's fallback. Not the
   * active tab -- Brandon, 2026-10-07: a bot that searched three things at
   * once sent one tab to three addresses, Chromium abandoned the first two
   * (`net::ERR_ABORTED`), and the page it was reading was navigated away
   * underneath it. One reader tab, reused, and one load in it at a time.
   */
  searchPageHtml(rawUrl: string, opts: CheckOptions & { askHuman?: boolean } = {}): Promise<BrowsedPage> {
    return this.inReader(() => this.loadForReading(rawUrl, { ...opts, askHuman: opts.askHuman ?? true, publicOnly: false }));
  }

  /**
   * A page for web_fetch, when the plain read could not get it: built by a
   * script, or refused to a plain reader. Rendered in the reader tab with the
   * agent's own profile, and held to web_fetch's rule -- public internet only,
   * every hop.
   */
  renderForRead(rawUrl: string, opts: CheckOptions = {}): Promise<BrowsedPage> {
    return this.inReader(() => this.loadForReading(rawUrl, { ...opts, askHuman: true, publicOnly: true }));
  }

  private inReader<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.readerQueue.then(fn, fn);
    this.readerQueue = run.catch(() => undefined);
    return run;
  }

  private async readerPage(publicOnly: boolean): Promise<Page> {
    const context = await this.ensureContext();
    let page = this.readerTab;
    if (!page || page.isClosed() || !context.pages().includes(page)) {
      page = await context.newPage();
      this.readerTab = page;
      /* A new tab is not the one the tools act on. */
      const active = this.livePages(context)[this.activeIndex];
      if (active === page) this.activeIndex = 0;
    }
    if (publicOnly) this.publicOnly.add(page);
    else this.publicOnly.delete(page);
    return page;
  }

  private async loadForReading(
    rawUrl: string,
    opts: CheckOptions & { askHuman: boolean; publicOnly: boolean },
  ): Promise<BrowsedPage> {
    const url = normaliseUrl(rawUrl);
    const decision = this.policy.allows(url);
    if (!decision.ok) return { error: decision.reason as string };
    if (opts.publicOnly && !(await resolvesPublic(url))) {
      return { error: `Refused: ${hostOf(url)} is on a private or local network. web_fetch only reads the public internet.` };
    }
    const rested = this.restingHost(url);
    if (rested) return { error: rested, challenged: true };

    let html = '';
    let finalUrl = url;
    let challenged = false;
    const outcome = await this.guarded(`loading ${url}`, async () => {
      let page = await this.readerPage(opts.publicOnly);
      const response = await this.goto(page, url);
      if (page.url().startsWith('chrome-error://') || !this.policy.allows(page.url()).ok) {
        return { text: `The page went somewhere it may not (${page.url()}).`, isError: true };
      }
      if (opts.publicOnly && !(await resolvesPublic(page.url()))) {
        await page.goto('about:blank').catch(() => undefined);
        return { text: `Refused: the page ended up on a private or local network (${hostOf(page.url())}).`, isError: true };
      }
      const found = await this.challengeAfterLoad(page, response);
      if (found) {
        challenged = true;
        const handed = await this.handToPerson(page, found, opts, !opts.askHuman);
        if (!handed.result.passed) return { text: this.skipped(found.host, handed.result), isError: true };
        challenged = false;
        page = handed.page;
      } else if (await this.refused(page, response)) {
        return { text: refusalSentence(hostOf(page.url()), response?.status()), isError: true };
      }
      html = await page.content();
      finalUrl = page.url();
      return { text: 'ok' };
    });
    if (outcome.isError) return challenged ? { error: outcome.text, challenged: true } : { error: outcome.text };
    return { html, url: finalUrl };
  }

  /* ---------------------------------------------------------------- */
  /* Human checks (humanCheck.ts)                                      */
  /* ---------------------------------------------------------------- */

  /** A sentence for a host left alone after a check nobody passed, or null. */
  private restingHost(url: string): string | null {
    const host = hostOf(url);
    const until = this.challenged.get(host);
    if (until === undefined) return null;
    if (until <= Date.now()) {
      this.challenged.delete(host);
      return null;
    }
    return humanCheckSkipped(host, 'recent');
  }

  private skipped(host: string, result: HumanCheckResult): string {
    if (result.passed) return '';
    this.challenged.set(host, Date.now() + CHALLENGE_REST_MS);
    return humanCheckSkipped(host, result.why === 'skipped' ? 'skipped' : result.why);
  }

  /**
   * The check on this page, after giving it a few seconds to clear by itself.
   * Waiting is not getting past it: Cloudflare's own page redirects when the
   * browser is one it is happy with, and asking a person about a page that
   * was about to go away would be asking for nothing.
   */
  private async challengeAfterLoad(page: Page, response: Response | null): Promise<Challenge | null> {
    const first = await this.challengeOn(page, response);
    if (!first) return null;
    const until = Date.now() + SELF_CLEAR_MS;
    while (Date.now() < until) {
      await page.waitForTimeout(1_000).catch(() => undefined);
      await page.waitForLoadState('domcontentloaded', { timeout: 1_000 }).catch(() => undefined);
      if (!(await this.challengeOn(page, null))) return null;
    }
    return { ...first, host: hostOf(page.url()) || first.host };
  }

  /**
   * Load a page. When a site answers with an error and nothing to show,
   * Chromium fails the load and THEN puts up its own error page, which
   * interrupts whatever is loaded next: X refused, and Wikipedia after it
   * failed too (Fly, 2026-12-29). So the tab is settled before the refusal is
   * reported, and a load interrupted that way gets one more go.
   */
  private async goto(page: Page, url: string): Promise<Response | null> {
    const load = (): Promise<Response | null> =>
      page.goto(url, { waitUntil: 'domcontentloaded', timeout: this.options.navigationTimeoutMs });
    try {
      return await load();
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (/interrupted by another navigation to "chrome-error:/.test(message)) return load();
      if (isEmptyErrorResponse(message)) {
        await page.waitForURL(/^chrome-error:/, { timeout: 2_000 }).catch(() => undefined);
        await page.goto('about:blank', { timeout: 5_000 }).catch(() => undefined);
      }
      throw error;
    }
  }

  /** Whether this page is the site turning the browser away (refusal.ts). */
  private async refused(page: Page, response: Response | null): Promise<boolean> {
    return isRefusal({ status: response?.status(), html: await page.content().catch(() => '') });
  }

  private async challengeOn(page: Page, response: Response | null): Promise<Challenge | null> {
    const html = await page.content().catch(() => '');
    let headers: Record<string, string> | undefined;
    try {
      headers = response ? await response.allHeaders() : undefined;
    } catch {
      headers = undefined;
    }
    return detectChallenge({ html, url: page.url(), status: response?.status(), headers });
  }

  /**
   * Pause this call for a person: show the page, put up the card, wait.
   * `quiet` skips the asking -- this search already had one skipped.
   */
  private async handToPerson(
    page: Page,
    found: Challenge,
    check: CheckOptions,
    quiet: boolean,
  ): Promise<{ result: HumanCheckResult; page: Page }> {
    if (quiet) return { result: { passed: false, why: 'skipped' }, page };
    console.error(`[harness-browser] ${found.host} asked for a human check (${found.marker}); asking the person`);
    const ticket = this.asker({ url: page.url(), host: found.host, kind: found.kind });
    const abandon = (): void => ticket.cancel();
    check.signal?.addEventListener('abort', abandon, { once: true });
    const restore = this.activeIndex;
    const waiting = { page, moved: false };
    this.checking = waiting;
    try {
      const result = await resolveHumanCheck({
        ticket,
        show: async () => this.showForCheck(waiting.page),
        recheck: async () => {
          const current = waiting.page;
          if (current.isClosed()) return false;
          await current.waitForLoadState('domcontentloaded', { timeout: 5_000 }).catch(() => undefined);
          const clear = async (): Promise<boolean> =>
            detectChallenge({ html: await current.content().catch(() => ''), url: current.url() }) === null;
          if (await clear()) return true;
          /* Passed elsewhere -- in a window, or by Take Over on another tab -- and this tab still shows the old page: load it once more. */
          await current.reload({ waitUntil: 'domcontentloaded', timeout: this.options.navigationTimeoutMs }).catch(() => undefined);
          return clear();
        },
        through: async () => {
          const at = waiting.page;
          if (at.isClosed() || !(await at.evaluate(() => document.readyState !== 'loading' && document.body.innerText.trim().length > 0))) return false;
          return detectChallenge({ html: await at.content(), url: at.url() }) === null;
        },
        onWaiting: check.onWaiting,
      });
      /* Passed in a window the person opened for it: the site's pass belongs to a windowed browser, so this profile keeps one (launch.ts). */
      if (result.passed && this.headedNow && this.windowWanted) markPrefersWindow(this.options.userDataDir);
      console.error(`[harness-browser] human check on ${found.host}: ${result.passed ? 'passed' : result.why}`);
      return { result, page: waiting.page };
    } finally {
      this.checking = null;
      check.signal?.removeEventListener('abort', abandon);
      /* The agent's own tab is the active one again; a move to or from a window put it first. */
      this.activeIndex = waiting.moved ? 0 : restore;
    }
  }

  /**
   * Put a check page in front of the person: the active tab, so the canvas
   * shows it and Take Over drives it there. No window opens for it (Brandon,
   * 2026-10-30: one browser, in the canvas). A site that will not let a
   * person through in here gets "Open in a window" on the card, which is
   * `moveBrowser` -- the person's choice, never the browser's.
   */
  private async showForCheck(page: Page): Promise<void> {
    const context = this.context;
    if (!context) return;
    const index = this.livePages(context).indexOf(page);
    if (index >= 0) this.activeIndex = index;
  }

  /** Whether the running browser has a window on this computer. */
  get windowed(): boolean {
    return this.headedNow;
  }

  /** Whether "Open in a window" can do anything here: no window yet, and a screen to put one on. */
  canOpenWindow(): boolean {
    return !this.headedNow && this.canShow();
  }

  /**
   * The person's "Open in a window" (true) or "Keep it in the canvas" (false).
   *
   * Moving is a relaunch on the same profile -- Chromium cannot give a
   * running headless browser a window -- so cookies and sign-ins carry over
   * and what was on screen is loaded again; a half-typed form does not. It
   * is only done while the agent is not mid-step: a human check is waiting
   * (its tool call is paused), or the person has taken over. Otherwise
   * "keep it in the canvas" takes effect from the next start, and "open"
   * asks the person to take over first.
   */
  async moveBrowser(toWindow: boolean): Promise<ToolOutcome> {
    if (toWindow) {
      if (this.headedNow) return { text: 'It is already open in a window on this computer.' };
      if (!this.canShow()) return { text: 'This computer has no screen to open a window on, so the browser stays in the canvas.', isError: true };
    } else {
      forgetWindow(this.options.userDataDir);
      this.windowWanted = false;
      if (!this.headedNow) return { text: 'It is in the canvas.' };
    }
    const quiet = this.checking !== null || this.driver === 'person';
    if (!this.context || !quiet) {
      return toWindow
        ? { text: 'Take over first: the agent is using its browser right now.', isError: true }
        : { text: 'It stays in the canvas from its next start. The window closes when this run is done with it.' };
    }

    const check = this.checking;
    const checkPage = check && !check.page.isClosed() ? check.page : null;
    const checkUrl = checkPage?.url() ?? '';
    const reader = checkPage !== null && checkPage === this.readerTab;
    const publicOnly = checkPage !== null && this.publicOnly.has(checkPage);
    const active = this.activePage();
    const activeUrl = active && active !== checkPage ? active.url() : '';
    const person = this.driver === 'person';

    const moved = await this.relaunch(toWindow);
    const context = await this.ensureContext();
    const load = (p: Page, url: string): Promise<unknown> =>
      p.goto(url, { waitUntil: 'domcontentloaded', timeout: this.options.navigationTimeoutMs }).catch(() => undefined);
    const first = this.livePages(context)[0] ?? (await context.newPage());
    /* The person's own page is theirs wherever it is; the agent's only where the list allows. */
    if (activeUrl && activeUrl !== 'about:blank' && (person || this.policy.allows(activeUrl).ok)) await load(first, activeUrl);
    let shown = first;
    if (check && checkUrl) {
      shown = reader || activeUrl ? await context.newPage() : first;
      if (reader) this.readerTab = shown;
      if (publicOnly) this.publicOnly.add(shown);
      await load(shown, checkUrl);
      check.page = shown;
      check.moved = true;
    }
    const index = this.livePages(context).indexOf(shown);
    if (index >= 0) this.activeIndex = index;
    if (!moved) {
      return toWindow
        ? { text: 'A window would not open on this computer, so the browser stays in the canvas.', isError: true }
        : { text: 'This browser is set to always open in a window here (HARNESS_BROWSER_HEADED).', isError: true };
    }
    if (toWindow) await shown.bringToFront().catch(() => undefined);
    return {
      text: toWindow
        ? 'It is open in a window on this computer too. Do what the site asks there or here; closing the window brings it back to the canvas.'
        : 'It is back in the canvas.',
    };
  }

  /** Close the browser and start it again, in a window or not. Whether it ended up as asked. */
  private async relaunch(toWindow: boolean): Promise<boolean> {
    const old = this.context;
    this.context = null;
    this.refs = null;
    this.readerTab = null;
    this.activeIndex = 0;
    await old?.close().catch(() => undefined);
    this.windowWanted = toWindow;
    try {
      await this.ensureContext();
      return this.headedNow === toWindow;
    } catch (error) {
      console.error(`[harness-browser] could not ${toWindow ? 'open a window' : 'restart in the canvas'}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
      this.windowWanted = false;
      await this.ensureContext();
      return !toWindow;
    }
  }

  async read(selector?: string): Promise<ToolOutcome> {
    return this.guarded(selector ? `reading ${selector}` : 'reading the page', async () => {
      const page = await this.currentPage();
      const breach = await this.ensureAllowedPage(page);
      if (breach) return breach;

      const result = await page.evaluate(pageExtractText, { selector: selector ?? null });
      if (!result.found) {
        return {
          text:
            `No element matches the selector "${selector}". Run browser_find to see what is ` +
            `on the page, or call browser_read with no selector to read all of it.`,
          isError: true,
        };
      }

      const cleaned = collapseWhitespace(result.text);
      if (!cleaned) {
        return {
          text:
            `${selector ? `The element "${selector}"` : 'This page'} has no readable text. ` +
            `It may render with a script that has not finished, or be an image or a PDF. ` +
            `Try browser_screenshot.`,
        };
      }

      const { text } = truncate(cleaned, this.options.maxTextChars);
      return { text: `${page.url()}\n\n${text}` };
    });
  }

  async find(query: string): Promise<ToolOutcome> {
    return this.guarded(`finding "${query}"`, async () => {
      const page = await this.currentPage();
      const breach = await this.ensureAllowedPage(page);
      if (breach) return breach;

      const table = await this.buildRefs(page);

      const needle = query.trim().toLowerCase();
      const wantsEverything = needle === '' || needle === '*';

      const matches: DescribedElement[] = [];
      for (const element of table.described.values()) {
        if (!element.visible || element.disabled) continue;
        if (wantsEverything || haystack(element).includes(needle)) matches.push(element);
      }

      if (matches.length === 0) {
        const visible = [...table.described.values()].filter((e) => e.visible && !e.disabled);
        return {
          text:
            `Nothing interactive on this page matches "${query}". ` +
            (visible.length === 0
              ? 'In fact nothing on it is interactive at all -- it may still be loading.'
              : `There are ${visible.length} interactive elements; call browser_find with "*" ` +
                `to list them all.`),
        };
      }

      const shown = matches.slice(0, MAX_LISTED);
      const lines = shown.map((element) => formatRef(element));
      const more =
        matches.length > shown.length
          ? `\n\n(${matches.length - shown.length} more matched and are not listed; ` +
            `narrow the search text.)`
          : '';

      return {
        text:
          `${shown.length} element${shown.length === 1 ? '' : 's'} on ${page.url()}:\n\n` +
          `${lines.join('\n')}${more}\n\n` +
          `Pass a number to browser_click, browser_type or browser_select. ` +
          `Numbers stop being valid as soon as the page navigates.`,
      };
    });
  }

  async screenshot(fullPage = false): Promise<ToolOutcome> {
    return this.guarded('taking a screenshot', async () => {
      const page = await this.currentPage();
      const breach = await this.ensureAllowedPage(page);
      if (breach) return breach;

      let mimeType = 'image/png';
      /* A card number in a filled box is plain digits on screen: painted over before the model sees the picture. */
      const mask = this.secretFieldMasks(page);
      let buffer = await page.screenshot({ fullPage, type: 'png', mask });

      if (buffer.byteLength > SCREENSHOT_BYTE_BUDGET) {
        // A full-page PNG of a long page can run to tens of megabytes, which
        // no transport wants. Losing some fidelity beats losing the result.
        mimeType = 'image/jpeg';
        buffer = await page.screenshot({ fullPage, type: 'jpeg', quality: 70, mask });
      }

      return {
        text: `Screenshot of ${page.url()} (${fullPage ? 'full page' : 'viewport'}).`,
        image: { data: buffer.toString('base64'), mimeType },
      };
    });
  }

  async tabs(): Promise<ToolOutcome> {
    return this.guarded('listing tabs', async () => {
      const context = await this.ensureContext();
      const pages = this.livePages(context);
      const lines: string[] = [];
      for (const [index, page] of pages.entries()) {
        const marker = index === this.activeIndex ? '*' : ' ';
        lines.push(`${marker} [${index}] ${(await page.title()) || '(no title)'} -- ${page.url()}`);
      }
      return {
        text: `${pages.length} tab${pages.length === 1 ? '' : 's'} ("*" is the active one):\n${lines.join('\n')}`,
      };
    });
  }

  async current(): Promise<ToolOutcome> {
    return this.guarded('reading the current tab', async () => {
      const page = await this.currentPage();
      const breach = await this.ensureAllowedPage(page);
      if (breach) return breach;

      return { text: `${page.url()}\nTitle: ${(await page.title()) || '(no title)'}${this.downloadSaid()}` };
    });
  }

  /**
   * The login-wall tool.
   *
   * Read-only, and it does not try to sign in: no bot in this system types the
   * user's password. It exists so a bot that hits a login wall stops with an
   * instruction the human can act on, instead of burning a budget guessing at
   * a form or, worse, asking the user to paste a password into a chat.
   */
  signinRequired(url: string, profile: string): ToolOutcome {
    const decision = this.policy.allows(normaliseUrl(url));
    const domainNote = decision.ok
      ? ''
      : `\n\nNote: ${decision.reason} That has to be fixed first, or the sign-in will not help.`;

    return {
      text:
        `If you have the fill_login tool, use a saved login: list_logins shows the ones saved for you; ` +
        `on this sign-in page, fill_login types one in for you (you never see the password). If none is ` +
        `saved for this site, request_login asks the person to save one in a secure form.\n\n` +
        `If you have the request_help tool, call it instead: the person signs in right here in this ` +
        `browser while you wait, and you carry on when they hand it back.\n\n` +
        `Otherwise, stop here and tell the person you are working for that this needs a human sign-in.\n\n` +
        `In the Lobstack app they click your name at the top of this conversation to open your ` +
        `profile, and under Web press "Sign in to a website" with this address:\n\n` +
        `    ${url}\n\n` +
        `(From a terminal on the machine this browser runs on, the same thing is:\n` +
        `    pnpm --filter @harness/browser signin -- ${url} --profile=${profile} )\n\n` +
        /*
         * `--profile` was missing, and the sentence after it has always
         * claimed "the same profile".
         *
         * Without the flag, signin resolves to `default` while this server may
         * be running on any other name -- so the human signed in, correctly,
         * to a directory the bot never reads, and the bot hit the same wall
         * again with no way to tell why. It was already wrong for any
         * connector row with a custom profile. Now that every bot derives its
         * own profile name it would have been wrong every single time.
         */
        `That opens a real browser window on the same profile ("${profile}"). They sign in ` +
        `themselves, close the window, and the session is saved -- every later run of this ` +
        `task is then already logged in and you will not see this wall again.\n\n` +
        `Do not try to log in yourself, and do not ask anyone for a password: you cannot ` +
        `type into a password field, and a password in a chat transcript is a password that ` +
        `has leaked.${domainNote}`,
    };
  }

  /* ---------------------------------------------------------------- */
  /* Saved logins                                                      */
  /* ---------------------------------------------------------------- */

  /**
   * Every password this process has typed from the vault. Held only in memory,
   * for the life of the process, so `mask` can take them out of anything a
   * tool says -- a page that echoes the password, a sign-in form sent with
   * GET that puts it in the address, a field the page turned into plain text.
   */
  private readonly vaultSecrets = new Set<string>();

  /** Take every vault password out of a piece of text. */
  maskText(text: string): string {
    let out = text;
    for (const secret of this.vaultSecrets) if (out.includes(secret)) out = out.split(secret).join(WITHHELD);
    for (const re of this.loosePatterns.values()) out = out.replace(re, WITHHELD);
    return out;
  }

  /**
   * Card, account, routing and IBAN numbers that were filled, matched the way
   * a page writes them back: in groups, with spaces, no-break spaces, dots or
   * dashes or line breaks (up to three such characters between digits). Kept, unlike the
   * other values a fill sends, because a confirmation page that prints the
   * number is exactly what a model must not read.
   */
  private readonly loosePatterns = new Map<string, RegExp>();

  private rememberNumber(value: string): void {
    const v = value.replace(/[\s.-]+/g, '');
    if (!/^[A-Za-z0-9]{6,34}$/.test(v) || (v.match(/\d/g)?.length ?? 0) < 4 || this.loosePatterns.has(v)) return;
    this.loosePatterns.set(v, new RegExp(`(?<![A-Za-z0-9])${[...v].join('[^A-Za-z0-9]{0,3}')}(?![A-Za-z0-9])`, 'gi'));
  }

  /** The same, for a whole tool result. Every tool's result passes through this (tools.ts). */
  mask(outcome: ToolOutcome): ToolOutcome {
    if (this.vaultSecrets.size === 0 && this.loosePatterns.size === 0) return outcome;
    return { ...outcome, text: this.maskText(outcome.text) };
  }

  /**
   * Type a saved login into the current page. Reached only from the daemon,
   * over the live socket (live.ts `fill`) -- never from a tool the agent calls
   * with arguments of its own -- with the password from the vault.
   *
   * The page's address is checked against the saved site HERE, at the moment
   * of typing (loginSite.ts), and again between the user name and the
   * password, because typing the user name can move the page. The fields are
   * found in the top frame only, so a cross-origin iframe on a matching page
   * gets nothing. What comes back never contains the password: it is a
   * sentence, then passed through `mask` like every other result.
   */
  async fillLogin(login: { site: string; includeSubdomains: boolean; username: string; password: string; submit?: boolean; /** The person has the browser, and pressed Fill themselves. */ person?: boolean }): Promise<ToolOutcome & { host?: string }> {
    const generation = this.controlGeneration;
    const theirs = login.person === true && this.driver === 'person';
    /* While the person fills it themselves, handing back is the change that stops it. */
    const taken = (): ToolOutcome | null => (theirs ? (this.driver === 'person' ? null : { text: 'The browser was handed back.', isError: true }) : this.personHasIt(generation));
    let filledOn: string | undefined;
    const result = await this.guarded('filling the sign-in form', async (): Promise<ToolOutcome> => {
      const held = theirs ? null : this.personHasIt();
      if (held) return held;
      const parsed = parseLoginSite(login.site);
      if (!parsed.ok) return { text: `This login's site cannot be read (${parsed.reason}). Ask the person to fix it in Settings.`, isError: true };
      const page = this.activePage();
      if (!page) return { text: 'Your browser has no page open. Open the sign-in page with browser_navigate, then call fill_login again.', isError: true };
      const breach = theirs ? null : await this.ensureAllowedPage(page);
      if (breach) return breach;

      const at = (): ReturnType<typeof siteMatchesPage> => siteMatchesPage(parsed.site, login.includeSubdomains, page.mainFrame().url());
      const first = at();
      if (!first.ok) return { text: first.reason, isError: true };

      const nonce = randomBytes(6).toString('hex');
      const found = await page.mainFrame().evaluate(pageMarkLoginFields, nonce);
      if (found.refusal) return { text: found.refusal, isError: true };
      const userField = found.username ? await page.mainFrame().$(`[data-lobstack-fill="${nonce}-u"]`) : null;
      const passField = found.password ? await page.mainFrame().$(`[data-lobstack-fill="${nonce}-p"]`) : null;

      /* Remembered before anything is typed: from here on, no result may carry it. */
      if (login.password) this.vaultSecrets.add(login.password);

      if (userField && login.username) {
        const changed = taken();
        if (changed) return changed;
        await userField.fill(login.username, { timeout: this.options.actionTimeoutMs });
      }
      if (!passField) {
        this.report('fill_login', 'Typed the saved user name', page);
        return {
          text:
            `Typed the saved user name into the sign-in form on ${first.host}. There is no password box on this page yet: ` +
            `press the form's Next or Continue button, then call fill_login again for the password.`,
        };
      }

      const again = at();
      if (!again.ok) return { text: again.reason, isError: true };
      const type = await passField.evaluate((el) => (el as HTMLInputElement).type.toLowerCase()).catch(() => '');
      if (type !== 'password') return { text: 'The password box on this page changed before it could be filled. Run browser_find, then try fill_login again.', isError: true };
      const changed = taken();
      if (changed) return changed;
      await passField.fill(login.password, { timeout: this.options.actionTimeoutMs });
      this.report('fill_login', 'Filled the sign-in form', page);
      filledOn = again.host;

      if (!login.submit) {
        return { text: `Filled the sign-in form on ${again.host}. Press its sign-in button to send it.` };
      }
      const takenOver = taken();
      if (takenOver) return takenOver;
      /* A sign-in usually navigates; give it a moment to, so the answer says where it landed. */
      const navigated = page
        .waitForEvent('framenavigated', { predicate: (f) => f === page.mainFrame(), timeout: 4_000 })
        .catch(() => null);
      await passField.press('Enter', { timeout: this.options.actionTimeoutMs });
      await navigated;
      return this.afterInteraction(page, `Filled the sign-in form on ${again.host} and pressed Enter.`);
    });
    return { ...result, text: this.maskText(result.text), ...(filledOn ? { host: filledOn } : {}) };
  }

  /**
   * The document a card or account was filled into, until it is gone. The
   * daemon asks (`filledPageOpen`) after each browser call, and its rule that
   * every action asks lasts exactly as long as this: until that tab loads a
   * new document or closes.
   *
   * Tracked here, in Node, from the browser's own events -- nothing is read
   * from the page, which could delete or fake any mark put on it. A new
   * document fires `domcontentloaded` (once per document); a fragment, a
   * pushState or a same-document change does not. A tab that closes fires
   * `close`.
   */
  private filled: { page: Page; gone: boolean; off: () => void } | null = null;

  private async markFilled(page: Page): Promise<void> {
    this.filled?.off();
    const entry = { page, gone: false, off: () => undefined as void };
    const goneNow = (): void => {
      entry.gone = true;
      entry.off();
    };
    page.on('domcontentloaded', goneNow);
    page.on('close', goneNow);
    entry.off = () => {
      page.off('domcontentloaded', goneNow);
      page.off('close', goneNow);
    };
    this.filled = entry;
  }

  /** Is the filled document still the one in its tab? */
  async filledPageOpen(): Promise<boolean> {
    const f = this.filled;
    if (!f) return false;
    if (f.gone || f.page.isClosed()) {
      f.off();
      this.filled = null;
      return false;
    }
    return true;
  }

  /* ---------------------------------------------------------------- */
  /* Saved cards and bank accounts (checkout.ts)                       */
  /* ---------------------------------------------------------------- */

  /** The main frame, and the payment processors' frames on it: where card fields may be. */
  private paymentFrames(page: Page): Frame[] {
    const main = page.mainFrame();
    /* Only a processor's frame the checkout page itself put there: a child of the main frame, never one nested in an ad or another site's frame. */
    return [main, ...page.frames().filter((f) => f !== main && f.parentFrame() === main && isPaymentFrame(f.url()))];
  }

  /**
   * The boxes a screenshot paints over: every field the app filled from the
   * vault (`data-lobstack-fill`) and every card field a page names for
   * autofill, in the page and in a payment processor's frame on it. A
   * password box draws dots by itself; a card number box draws the number.
   */
  secretFieldMasks(page: Page): Locator[] {
    const selector = '[data-lobstack-fill], input[autocomplete^="cc-"]';
    const frames = this.paymentFrames(page);
    /* And any element whose text is a filled number, however the page grouped it. */
    const echoes = [...this.loosePatterns.values()].flatMap((re) => frames.map((f) => f.getByText(new RegExp(re.source, 'i'))));
    return [...frames.map((f) => f.locator(selector)), ...echoes];
  }

  /**
   * What the checkout page in front says, for the approval card: its real
   * host, its total, whether it asks for a security code, and which kinds of
   * field it has. Read by this browser, so the card shows the page and not
   * the agent's account of it. Reads no value.
   */
  async inspectCheckout(): Promise<CheckoutInspection> {
    const page = this.activePage();
    const none = (reason: string, host = ''): CheckoutInspection => ({ ok: false, host, page: '', reason, amount: null, needsCvc: false, fields: [] });
    if (!page) return none('Your browser has no page open. Open the checkout page first.');
    try {
      const breach = await this.ensureAllowedPage(page);
      if (breach) return none(this.maskText(breach.text));
      const where = checkoutHostOf(page.mainFrame().url());
      if (!where.ok) return none(where.reason, where.host);
      const nonce = randomBytes(6).toString('hex');
      const roles = new Set<string>();
      for (const kind of ['card', 'bank'] as const) {
        for (const frame of this.paymentFrames(page)) {
          const found = await frame.evaluate(pageMarkPaymentFields, { nonce: `probe${nonce}`, kind }).catch(() => ({ roles: [] as string[] }));
          for (const r of found.roles) roles.add(r);
        }
      }
      const text = await page.mainFrame().evaluate(() => (document.body as HTMLElement | null)?.innerText ?? '').catch(() => '');
      return {
        ok: true,
        host: where.host,
        page: where.page,
        reason: null,
        amount: readCheckoutTotal(this.maskText(text)),
        needsCvc: roles.has('cardCvc'),
        fields: [...roles],
      };
    } catch {
      return none('The checkout page could not be read. Look at it with browser_current, then try again.');
    }
  }

  /**
   * Fill a saved card or bank account into the checkout page in front.
   * Reached only from the daemon, over the live socket (live.ts `fillpay`),
   * with the details from the vault and the host the person approved.
   *
   * The page must be https and on exactly the approved host -- checked here
   * at the moment of filling and again before each field. Card fields are
   * looked for in the page and in a payment processor's frame on it, nowhere
   * else. NOTHING IS SUBMITTED: no Enter, no click. Paying is the agent's next
   * step, and it asks on its own.
   */
  async fillPayment(pay: LivePayment): Promise<ToolOutcome & { host?: string }> {
    const generation = this.controlGeneration;
    let filledOn: string | undefined;
    const values: string[] = [];
    if (pay.card) values.push(pay.card.number, pay.card.cardholder, pay.card.postcode, pay.card.cvc ?? '');
    if (pay.bank) values.push(pay.bank.holder, pay.bank.routing, pay.bank.account, pay.bank.iban, pay.bank.swift);
    /* Remembered before anything is typed: from here on, no result may carry them. */
    for (const v of values) if (v && v.length >= 3) this.vaultSecrets.add(v);
    for (const n of pay.card ? [pay.card.number] : pay.bank ? [pay.bank.routing, pay.bank.account, pay.bank.iban] : []) if (n) this.rememberNumber(n);

    const result = await this.guarded('filling the checkout', async (): Promise<ToolOutcome> => {
      const held = this.personHasIt();
      if (held) return held;
      if (!pay.card && !pay.bank) return { text: 'Nothing to fill.', isError: true };
      const page = this.activePage();
      if (!page) return { text: 'Your browser has no page open. Open the checkout page, then call fill_payment again.', isError: true };
      const breach = await this.ensureAllowedPage(page);
      if (breach) return breach;
      const at = (): ReturnType<typeof checkoutMatches> => checkoutMatches(pay.host, page.mainFrame().url(), pay.page);
      const first = at();
      if (!first.ok) return { text: first.reason, isError: true };
      /* The total the person approved is still the total on the page. */
      const total = readCheckoutTotal(this.maskText(await page.mainFrame().evaluate(() => (document.body as HTMLElement | null)?.innerText ?? '').catch(() => '')));
      if (!sameTotal(pay.amount, total)) {
        return {
          text:
            `Refused: the page's total is now ${total ?? 'not shown'}, and the person approved ${pay.amount ?? 'a page with no total'}. Nothing was filled. ` +
            'Call fill_payment again so the person sees the new total.',
          isError: true,
        };
      }

      const kind: 'card' | 'bank' = pay.card ? 'card' : 'bank';
      const nonce = randomBytes(6).toString('hex');
      const marked = new Map<string, { frame: Frame; shortYear: boolean }>();
      for (const frame of this.paymentFrames(page)) {
        /* Bank details never go into a card processor's frame: only the page itself. */
        if (kind === 'bank' && frame !== page.mainFrame()) continue;
        const found = await frame.evaluate(pageMarkPaymentFields, { nonce, kind } as { nonce: string; kind: 'card' | 'bank' }).catch(() => ({ roles: [] as string[], shortYear: false }));
        for (const role of found.roles) if (!marked.has(role)) marked.set(role, { frame, shortYear: found.shortYear });
      }

      const plan: Array<[string, string]> = [];
      if (pay.card) {
        const c = pay.card;
        if (!marked.has('cardNumber')) {
          return {
            text:
              `There is no card number box on this page that the app can fill (on ${first.host}, or in a payment processor's frame on it). ` +
              'Nothing was filled. Use request_help so the person can type the card in themselves.',
            isError: true,
          };
        }
        const mm = String(c.expMonth).padStart(2, '0');
        const yyyy = String(c.expYear);
        plan.push(['cardNumber', c.number]);
        if (marked.has('cardName') && c.cardholder) plan.push(['cardName', c.cardholder]);
        if (marked.has('cardExp')) plan.push(['cardExp', `${mm}/${yyyy.slice(-2)}`]);
        if (marked.has('cardExpMonth')) plan.push(['cardExpMonth', mm]);
        if (marked.has('cardExpYear')) plan.push(['cardExpYear', marked.get('cardExpYear')!.shortYear ? yyyy.slice(-2) : yyyy]);
        if (marked.has('cardCvc') && c.cvc) plan.push(['cardCvc', c.cvc]);
        if (marked.has('postcode') && c.postcode) plan.push(['postcode', c.postcode]);
      } else if (pay.bank) {
        const b = pay.bank;
        if (!marked.has('bankAccount') && !marked.has('bankIban')) {
          return { text: `There is no account number or IBAN box on this page (${first.host}). Nothing was filled.`, isError: true };
        }
        if (marked.has('bankHolder') && b.holder) plan.push(['bankHolder', b.holder]);
        if (marked.has('bankRouting') && b.routing) plan.push(['bankRouting', b.routing]);
        if (marked.has('bankAccount') && b.account) plan.push(['bankAccount', b.account]);
        if (marked.has('bankAccountConfirm') && b.account) plan.push(['bankAccountConfirm', b.account]);
        if (marked.has('bankIban') && b.iban) plan.push(['bankIban', b.iban]);
        if (marked.has('bankSwift') && b.swift) plan.push(['bankSwift', b.swift]);
      }

      const filled: string[] = [];
      for (const [role, value] of plan) {
        /* The page can move as a field is typed into: it must still be the approved host. */
        const again = at();
        if (!again.ok) return { text: `${again.reason} (${filled.length} of ${plan.length} fields had been filled.)`, isError: true };
        const changed = this.personHasIt(generation);
        if (changed) return changed;
        const target = marked.get(role)!;
        /* A processor's frame must still be that processor's, on this page. */
        if (target.frame !== page.mainFrame() && (target.frame.isDetached() || target.frame.parentFrame() !== page.mainFrame() || !isPaymentFrame(target.frame.url()))) {
          return { text: `Refused: the payment frame on this page changed before the ${role === 'cardNumber' ? 'card number' : 'card details'} went in. Nothing more was filled.`, isError: true };
        }
        const handle = await target.frame.$(`[data-lobstack-fill="${nonce}-${role}"]`);
        if (!handle) continue;
        /* The browser keeps nothing it was given: no autofill entry for this box. */
        await handle.evaluate((el) => el.setAttribute('autocomplete', 'off')).catch(() => undefined);
        const tag = await handle.evaluate((el) => el.tagName.toLowerCase()).catch(() => '');
        if (tag === 'select') {
          const options = role === 'cardExpMonth' ? [value, String(Number(value))] : role === 'cardExpYear' ? [value, value.slice(-2)] : [value];
          let chosen = false;
          for (const o of options) {
            const picked = await handle.selectOption(o, { timeout: this.options.actionTimeoutMs }).catch(() => [] as string[]);
            if (picked.length) {
              chosen = true;
              break;
            }
            const byLabel = await handle.selectOption({ label: o }, { timeout: this.options.actionTimeoutMs }).catch(() => [] as string[]);
            if (byLabel.length) {
              chosen = true;
              break;
            }
          }
          if (chosen) filled.push(role);
          continue;
        }
        await handle.fill(value, { timeout: this.options.actionTimeoutMs });
        filled.push(role);
      }
      filledOn = first.host;
      await this.markFilled(page);
      this.report('fill_payment', pay.card ? 'Filled the saved card' : 'Filled the saved bank account', page);

      const words: Record<string, string> = {
        cardNumber: 'card number', cardName: 'name on the card', cardExp: 'expiry', cardExpMonth: 'expiry month', cardExpYear: 'expiry year',
        cardCvc: 'security code', postcode: 'postcode', bankHolder: 'account holder', bankRouting: 'routing number or sort code',
        bankAccount: 'account number', bankAccountConfirm: 'account number again', bankIban: 'IBAN', bankSwift: 'SWIFT/BIC',
      };
      const what = filled.map((r) => words[r] ?? r).join(', ');
      const leftCvc = pay.card && marked.has('cardCvc') && !pay.card.cvc ? ' The security code box was left empty: the person types it.' : '';
      return {
        text:
          `Filled ${what} on ${first.host}.${leftCvc} Nothing was submitted. Check the page with browser_current, then press its ` +
          'pay or submit button as its own step -- that asks the person again.',
      };
    });
    const answer = { ...result, text: this.maskText(result.text), ...(filledOn ? { host: filledOn } : {}) };
    /*
     * The values themselves are not kept past the fill: the security code at
     * all, the rest as the number patterns above (rememberNumber), which go on
     * masking a page that prints the number back.
     */
    for (const v of values) this.vaultSecrets.delete(v);
    return answer;
  }

  /* ---------------------------------------------------------------- */
  /* Mutating tools                                                    */
  /* ---------------------------------------------------------------- */

  async click(ref: number): Promise<ToolOutcome> {
    const generation = this.controlGeneration;
    return this.guarded(`clicking [${ref}]`, async () => {
      const held = this.personHasIt();
      const holding = this.paymentHeld();
      if (holding) return holding;
      if (held) return held;
      const resolved = await this.resolveRef(ref);
      if ('error' in resolved) return resolved.error;

      this.lastBlocked = null;
      await resolved.handle.scrollIntoViewIfNeeded({ timeout: this.options.actionTimeoutMs });
      const seen = await this.measure(resolved.page, resolved.handle);
      const changed = this.personHasIt(generation);
      if (changed) return changed;
      await resolved.handle.click({ timeout: this.options.actionTimeoutMs });
      if (seen) this.report('browser_click', clickedLabel(seen.name, resolved.described.role, resolved.described.tag), resolved.page, seen.box);
      return this.afterInteraction(resolved.page, `Clicked ${formatRef(resolved.described)}.`);
    });
  }

  async type(ref: number, text: string, submit = false): Promise<ToolOutcome> {
    const generation = this.controlGeneration;
    return this.guarded(`typing into [${ref}]`, async () => {
      const held = this.personHasIt();
      const holding = this.paymentHeld();
      if (holding) return holding;
      if (held) return held;
      const resolved = await this.resolveRef(ref);
      if ('error' in resolved) return resolved.error;

      // The one hard refusal in this package. A bot typing a credential means
      // the credential was in the bot's context, which means it is in a
      // transcript and a provider's logs. The sign-in script exists so that
      // never has to happen.
      /* Card numbers and bank details: the person types those, never a bot (E8.3). */
      if (resolved.described.paymentField || containsCardNumber(text)) {
        return {
          text:
            `Refused: [${ref}] is a payment field (or that is a card number), and agents in this system do not ` +
            `type payment details. Ask the person to type it themselves (with request_help, if you have it), then carry on.`,
          isError: true,
        };
      }
      if (resolved.described.role === 'password' || resolved.described.valueWithheld) {
        return {
          text:
            `Refused: [${ref}] is a password or credential field, and agents in this system do ` +
            `not type credentials. Call browser_signin_required with this page's URL and stop.`,
          isError: true,
        };
      }

      this.lastBlocked = null;
      await resolved.handle.scrollIntoViewIfNeeded({ timeout: this.options.actionTimeoutMs });
      const seen = await this.measure(resolved.page, resolved.handle);
      const changed = this.personHasIt(generation);
      if (changed) return changed;
      await resolved.handle.fill(text, { timeout: this.options.actionTimeoutMs });

      const echo = looksSecret(text) ? WITHHELD : JSON.stringify(text);
      const where = (submitted: boolean): void => {
        if (seen) this.report('browser_type', typedLabel(seen.name, resolved.described.role, resolved.described.tag, submitted), resolved.page, seen.box);
      };
      if (!submit) {
        where(false);
        return { text: `Typed ${echo} into ${formatRef(resolved.described)}.` };
      }

      const takenOver = this.personHasIt(generation);
      if (takenOver) return takenOver;
      await resolved.handle.press('Enter', { timeout: this.options.actionTimeoutMs });
      where(true);
      return this.afterInteraction(
        resolved.page,
        `Typed ${echo} into ${formatRef(resolved.described)} and pressed Enter.`,
      );
    });
  }

  async select(ref: number, value: string): Promise<ToolOutcome> {
    const generation = this.controlGeneration;
    return this.guarded(`selecting in [${ref}]`, async () => {
      const held = this.personHasIt();
      const holding = this.paymentHeld();
      if (holding) return holding;
      if (held) return held;
      const resolved = await this.resolveRef(ref);
      if ('error' in resolved) return resolved.error;
      const seen = this.actionListener
        ? await resolved.handle.scrollIntoViewIfNeeded({ timeout: this.options.actionTimeoutMs }).then(() => this.measure(resolved.page, resolved.handle))
        : null;

      const changed = this.personHasIt(generation);
      if (changed) return changed;
      let chosen: string[];
      try {
        chosen = await resolved.handle.selectOption(
          { label: value },
          { timeout: this.options.actionTimeoutMs },
        );
      } catch {
        chosen = [];
      }
      if (chosen.length === 0) {
        const takenOver = this.personHasIt(generation);
        if (takenOver) return takenOver;
        // Callers refer to a dropdown option by whichever of its label or its
        // value they happened to see, and being pedantic about which is not
        // worth a failed task.
        chosen = await resolved.handle.selectOption(value, {
          timeout: this.options.actionTimeoutMs,
        });
      }
      if (seen) {
        /* The option as the page shows it now, not the string the bot passed: that may be a value code. */
        const now = await resolved.handle.evaluate(pageActionName).catch(() => ({ name: seen.name, chosen: null }));
        const privateField = resolved.described.paymentField === true || resolved.described.valueWithheld;
        this.report('browser_select', choseLabel(seen.name, now.chosen, resolved.described.role, resolved.described.tag, privateField), resolved.page, seen.box);
      }

      return this.afterInteraction(
        resolved.page,
        `Selected ${JSON.stringify(value)} in ${formatRef(resolved.described)}` +
          (chosen.length ? ` (the option's value is ${JSON.stringify(chosen.join(', '))}).` : '.'),
      );
    });
  }

  async back(): Promise<ToolOutcome> {
    const generation = this.controlGeneration;
    const held = this.personHasIt();
    const holding = this.paymentHeld();
    if (holding) return holding;
    if (held) return held;
    return this.guarded('going back', async () => {
      const page = await this.currentPage();
      const changed = this.personHasIt(generation);
      if (changed) return changed;
      this.lastBlocked = null;
      const response = await page.goBack({
        waitUntil: 'domcontentloaded',
        timeout: this.options.navigationTimeoutMs,
      });
      if (!response) return { text: `There is nothing to go back to. Still at ${page.url()}.` };
      this.report('browser_back', 'Went back', page);
      return this.afterInteraction(page, 'Went back.');
    });
  }

  async reload(): Promise<ToolOutcome> {
    const generation = this.controlGeneration;
    const held = this.personHasIt();
    const holding = this.paymentHeld();
    if (holding) return holding;
    if (held) return held;
    return this.guarded('reloading', async () => {
      const page = await this.currentPage();
      const changed = this.personHasIt(generation);
      if (changed) return changed;
      this.lastBlocked = null;
      await page.reload({
        waitUntil: 'domcontentloaded',
        timeout: this.options.navigationTimeoutMs,
      });
      this.report('browser_reload', 'Reloaded', page);
      return this.afterInteraction(page, 'Reloaded.');
    });
  }

  async newTab(url?: string): Promise<ToolOutcome> {
    const generation = this.controlGeneration;
    const held = this.personHasIt();
    const holding = this.paymentHeld();
    if (holding) return holding;
    if (held) return held;
    const target = url ? normaliseUrl(url) : null;
    if (target) {
      const decision = this.policy.allows(target);
      if (!decision.ok) return { text: decision.reason as string, isError: true };
    }

    return this.guarded('opening a tab', async () => {
      const context = await this.ensureContext();
      const changed = this.personHasIt(generation);
      if (changed) return changed;
      const page = await context.newPage();
      this.activeIndex = this.livePages(context).indexOf(page);
      await this.disposeRefs();

      const takenOver = this.personHasIt(generation);
      if (takenOver) return takenOver;
      if (!target) {
        this.report('browser_new_tab', 'Opened a new tab', page);
        return { text: `Opened a blank tab. It is now the active tab.` };
      }

      this.lastBlocked = null;
      await page.goto(target, {
        waitUntil: 'domcontentloaded',
        timeout: this.options.navigationTimeoutMs,
      });
      const breach = await this.ensureAllowedPage(page);
      if (breach) return breach;
      this.report('browser_new_tab', openedLabel(page.url(), true), page);

      return {
        text: `Opened a tab at ${page.url()}\nTitle: ${(await page.title()) || '(no title)'}`,
      };
    });
  }

  async closeTab(index: number): Promise<ToolOutcome> {
    const generation = this.controlGeneration;
    const held = this.personHasIt();
    const holding = this.paymentHeld();
    if (holding) return holding;
    if (held) return held;
    return this.guarded(`closing tab ${index}`, async () => {
      const context = await this.ensureContext();
      const changed = this.personHasIt(generation);
      if (changed) return changed;
      const pages = this.livePages(context);
      const page = pages[index];
      if (!page) {
        return {
          text: `There is no tab ${index}. There ${pages.length === 1 ? 'is' : 'are'} ${pages.length}, numbered 0 to ${pages.length - 1}.`,
          isError: true,
        };
      }

      await page.close();
      await this.disposeRefs();

      // Always leave a usable tab behind: a session with no pages is a session
      // where every later call has to guess what the model meant.
      const remaining = this.livePages(context);
      if (remaining.length === 0) {
        const takenOver = this.personHasIt(generation);
        if (takenOver) return takenOver;
        const blank = await context.newPage();
        this.activeIndex = 0;
        this.report('browser_close_tab', 'Closed a tab', blank);
        return { text: `Closed tab ${index}. That was the last one, so a blank tab was opened.` };
      }

      if (this.activeIndex >= remaining.length) this.activeIndex = remaining.length - 1;
      const active = await this.currentPage();
      this.report('browser_close_tab', 'Closed a tab', active);
      return { text: `Closed tab ${index}. The active tab is now ${active.url()}.` };
    });
  }

  /* ---------------------------------------------------------------- */
  /* Refs                                                              */
  /* ---------------------------------------------------------------- */

  /**
   * Number every interactive element on the page.
   *
   * A ref is the element's 1-based position in the page's interactive list, so
   * two `browser_find` calls on an unchanged page hand out the same numbers
   * for the same elements even when the searches differ -- which is what makes
   * "click [3]" mean the same thing five seconds later. The numbers are keyed
   * to the page's navigation generation and die with it.
   */
  private async buildRefs(page: Page): Promise<RefTable> {
    const generation = this.generations.get(page) ?? 0;
    if (this.refs && this.refs.page === page && this.refs.generation === generation) {
      return this.refs;
    }

    await this.disposeRefs();

    const all: Handle[] = await page.$$(INTERACTIVE_SELECTOR);
    const kept = all.slice(0, MAX_DESCRIBED);
    for (const extra of all.slice(MAX_DESCRIBED)) await extra.dispose().catch(() => {});

    const described = kept.length > 0 ? await page.evaluate(pageDescribeElements, kept) : [];

    const table: RefTable = {
      page,
      generation,
      handles: new Map(),
      described: new Map(),
    };
    for (const [position, handle] of kept.entries()) {
      const description = described[position];
      if (!description) continue;
      table.handles.set(description.index, handle);
      table.described.set(description.index, description);
    }

    this.refs = table;
    return table;
  }

  private async disposeRefs(): Promise<void> {
    const table = this.refs;
    this.refs = null;
    if (!table) return;
    for (const handle of table.handles.values()) await handle.dispose().catch(() => {});
  }

  private async resolveRef(
    ref: number,
  ): Promise<{ page: Page; handle: Handle; described: DescribedElement } | { error: ToolOutcome }> {
    const page = await this.currentPage();
    const breach = await this.ensureAllowedPage(page);
    if (breach) return { error: breach };

    const table = this.refs;

    if (!table || table.page !== page) {
      return {
        error: {
          text:
            `There are no element numbers for this page yet. Run browser_find first to get a ` +
            `numbered list, then act on one of those numbers.`,
          isError: true,
        },
      };
    }

    if (table.generation !== (this.generations.get(page) ?? 0)) {
      return {
        error: {
          text:
            `That element is gone -- the page navigated since browser_find numbered it. ` +
            `Run browser_find again to get numbers for the page you are on now.`,
          isError: true,
        },
      };
    }

    const handle = table.handles.get(ref);
    const described = table.described.get(ref);
    if (!handle || !described) {
      const available = [...table.described.values()]
        .filter((element) => element.visible && !element.disabled)
        .map((element) => element.index);
      return {
        error: {
          text:
            `There is no element [${ref}] on this page. ` +
            (available.length
              ? `Valid numbers right now: ${available.slice(0, 25).join(', ')}${available.length > 25 ? ', ...' : ''}.`
              : `Run browser_find again.`),
          isError: true,
        },
      };
    }

    return { page, handle, described };
  }

  /* ---------------------------------------------------------------- */
  /* Plumbing                                                          */
  /* ---------------------------------------------------------------- */

  /**
   * What to say after a click or a keypress, which may or may not have
   * navigated. A short settle wait, then where we ended up -- because "did
   * that button submit the form?" is the question the next call depends on.
   */
  private async afterInteraction(page: Page, prefix: string): Promise<ToolOutcome> {
    await page.waitForLoadState('domcontentloaded', { timeout: 3_000 }).catch(() => {});

    const breach = await this.ensureAllowedPage(page);
    if (breach) return { ...breach, text: `${prefix}\n\n${breach.text}` };

    // Refs are deliberately *not* cleared here. If the click navigated, the
    // generation moved and resolveRef says so; if it did not, the numbers the
    // model already has still mean what they meant, and making it re-run
    // browser_find between two clicks on the same form is a tax for nothing.
    const summary = await this.readableText(page, null, 1_000);
    return {
      text:
        `${prefix}\nNow at ${page.url()} -- ${(await page.title()) || '(no title)'}\n\n` +
        `${summary || '(no readable text)'}${this.downloadSaid()}`,
    };
  }

  private async readableText(page: Page, selector: string | null, cap: number): Promise<string> {
    try {
      const result = await page.evaluate(pageExtractText, { selector });
      if (!result.found) return '';
      return truncate(collapseWhitespace(result.text), cap).text;
    } catch {
      return '';
    }
  }

  /**
   * The single place a Playwright exception becomes something a model can act
   * on. Nothing in this package returns a stack trace, ever.
   */
  private async guarded(
    what: string,
    body: () => Promise<ToolOutcome>,
  ): Promise<ToolOutcome> {
    try {
      return await body();
    } catch (error) {
      return { text: this.explain(error, what), isError: true };
    }
  }

  private explain(error: unknown, what: string): string {
    const message = error instanceof Error ? error.message : String(error);
    const firstLine = message.split('\n')[0] ?? message;

    if (this.lastBlocked) {
      const blocked = this.lastBlocked;
      this.lastBlocked = null;
      return `Refused while ${what}: the browser was sent to ${blocked.url}. ${blocked.reason}`;
    }

    if (error instanceof Error && error.name === 'TimeoutError') {
      return (
        `Timed out while ${what}. Nothing was reported as failing -- the page may still be ` +
        `loading, or the element may never appear. Try browser_read to see what is actually ` +
        `on screen before retrying.`
      );
    }

    if (/not attached to the DOM|Element is not attached|no longer attached/i.test(message)) {
      return (
        `That element is gone -- the page changed underneath it. Run browser_find again to ` +
        `get fresh numbers.`
      );
    }

    if (/Target (page|closed)|Target closed|browser has been closed|has been closed/i.test(message)) {
      // Dropping the context here is what turns a one-off crash into a
      // one-off failure instead of a permanently wedged connector.
      this.context = null;
      this.refs = null;
      return (
        `The browser closed unexpectedly while ${what}. A fresh one will be started on the ` +
        `next call -- retry once. Signed-in sessions are on disk and are not lost.`
      );
    }

    if (isEmptyErrorResponse(message)) {
      return refusalSentence(hostOf(/ at (https?:\/\/\S+)/.exec(firstLine)?.[1] ?? '') || 'That site');
    }
    if (/ERR_NAME_NOT_RESOLVED/.test(message)) {
      return `Could not resolve that hostname while ${what}. Check the address.`;
    }
    if (/ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_CONNECTION_TIMED_OUT/.test(message)) {
      return `Could not connect to that server while ${what}. It may be down or unreachable from here.`;
    }
    if (/ERR_CERT|SSL/.test(message)) {
      return `That site's TLS certificate did not validate, so the page was not loaded.`;
    }
    if (/ERR_BLOCKED_BY_CLIENT/.test(message)) {
      return (
        `Refused while ${what}: the navigation was blocked by this browser's allowed-domain ` +
        `policy (${this.policy.describe()}).`
      );
    }
    if (/SingletonLock|ProcessSingleton|profile (is|appears to be) in use/i.test(message)) {
      return (
        `That browser profile is already open in another process -- most likely a sign-in ` +
        `window someone left running. Close it and retry.`
      );
    }

    /*
     * No browser on disk.
     *
     * Playwright's own message is `Executable doesn't exist at <path>` followed
     * by an ASCII box telling the reader to run `npx playwright install`. That
     * is advice for a developer at a terminal, and this string is read by a
     * language model inside a desktop app where there is no terminal and the
     * install would go to the wrong place anyway. Left unhandled it fell
     * through to `Failed while ${what}: …` and the model would retry, because
     * nothing in the sentence says retrying cannot work.
     */
    // Every candidate in launch.ts was tried. Its message already lists them.
    if (/^No browser could be started/.test(message)) {
      return (
        `${firstLine} Retrying will not help. web_fetch and web_search still work without a ` +
        `browser; for pages that need one, tell the person the app could not start a browser ` +
        `on this computer.`
      );
    }

    if (/Executable doesn't exist|playwright install|Please run the following command/i.test(message)) {
      return (
        `No browser is installed for this app to drive, so ${what} could not start. This is ` +
        `not something retrying will fix and it is not a problem with the page or the ` +
        `address -- the browser engine itself is missing from this installation.`
      );
    }

    return `Failed while ${what}: ${firstLine}`;
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function hostOf(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

/** Every address the host has is on the public internet (a literal address is checked as it is). */
async function resolvesPublic(url: string): Promise<boolean> {
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return parsed.protocol === 'about:';
    host = parsed.hostname.replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }
  if (isIP(host)) return !isPrivateAddress(host);
  try {
    const all = await lookup(host, { all: true });
    return all.length > 0 && all.every((a) => !isPrivateAddress(a.address));
  } catch {
    /* Unresolvable: the browser will fail to load it anyway, and nothing private was reached. */
    return true;
  }
}

/** Models write "example.com" as often as they write a full URL. */
function normaliseUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return value;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return value;
  return `https://${value}`;
}

function haystack(element: DescribedElement): string {
  return `${element.label} ${element.role} ${element.tag} ${element.value ?? ''}`.toLowerCase();
}

/** `[3] button "Save changes"` -- the one format the model has to learn. */
function formatRef(element: DescribedElement): string {
  const label = element.label ? ` ${JSON.stringify(element.label)}` : ' (no label)';
  const value = element.valueWithheld
    ? ` = ${WITHHELD}`
    : element.value
      ? ` = ${JSON.stringify(element.value)}`
      : '';
  return `[${element.index}] ${element.role}${label}${value}`;
}

/**
 * The agent's browser keeps no card, address or password of its own. A fill
 * from the vault would otherwise be offered back -- and saved -- by Chrome's
 * autofill, in a profile directory with no encryption of ours. Set in the
 * profile's Preferences before each launch; a profile Chrome is using is
 * not touched until the next launch.
 */
export function noBrowserAutofill(userDataDir: string): void {
  const dir = joinPath(userDataDir, 'Default');
  const file = joinPath(dir, 'Preferences');
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    let prefs: Record<string, unknown> = {};
    if (existsSync(file)) {
      try {
        prefs = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      } catch {
        return; /* Chrome's file, damaged or half-written: leave it to Chrome. */
      }
    }
    const obj = (k: string): Record<string, unknown> => {
      const v = prefs[k];
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    };
    prefs['autofill'] = { ...obj('autofill'), profile_enabled: false, credit_card_enabled: false, enabled: false };
    prefs['profile'] = { ...obj('profile'), password_manager_enabled: false };
    prefs['credentials_enable_service'] = false;
    prefs['payments'] = { ...obj('payments'), can_make_payment_enabled: false };
    writeFileSync(file, JSON.stringify(prefs), { mode: 0o600 });
  } catch {
    /* A profile we cannot write is one Chrome cannot either; the fill still sets autocomplete=off on each box. */
  }
}
