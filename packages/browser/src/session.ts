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

import { chmodSync, mkdirSync } from 'node:fs';
import type { BrowserContext, ElementHandle, Page, Route } from 'playwright-core';
import { resolveExecutablePath } from './config.js';
import { launchPersistent, launchTargets, type LaunchTarget } from './launch.js';
import { DomainPolicy } from './policy.js';
import {
  INTERACTIVE_SELECTOR,
  pageActionName,
  pageDescribeElements,
  pageExtractText,
  type DescribedElement,
} from './page-scripts.js';
import { choseLabel, clickedLabel, onScreen, openedLabel, typedLabel, type ActionBox } from './actions.js';
import type { LiveAction } from './live.js';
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
}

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
  private readonly options: Required<Omit<SessionOptions, 'executablePath' | 'policy'>> & {
    executablePath: string | undefined;
  };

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
      listener({ tool, label, box, url: page.url(), at: new Date().toISOString() });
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
    const targets = launchTargets({ explicit: this.options.executablePath });
    const ordered = this.launchedWith
      ? [this.launchedWith, ...targets.filter((t) => t.label !== this.launchedWith?.label)]
      : targets;
    // Loaded here, not at the top of the file: every bot's run starts this
    // server, and most never open a page. The web tools need none of it.
    const { chromium } = await import('playwright-core');
    const { context, target } = await launchPersistent(
      chromium,
      this.options.userDataDir,
      {
        headless: this.options.headless,
        viewport: this.options.viewport,
        // --disable-dev-shm-usage: containers give /dev/shm 64MB and Chromium
        // will crash on a heavy page without this. Nothing here weakens the
        // sandbox; Playwright handles that decision itself.
        args: ['--disable-dev-shm-usage'],
        timeout: this.options.navigationTimeoutMs,
      },
      ordered,
    );
    this.launchedWith = target;
    console.error(`[harness-browser] using ${target.label}`);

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
        this.context = null;
        this.refs = null;
        this.activeIndex = 0;
      }
    });

    context.on('page', (page) => this.instrument(page));
    for (const page of context.pages()) this.instrument(page);
    if (context.pages().length === 0) await context.newPage();

    return context;
  }

  private instrument(page: Page): void {
    this.generations.set(page, 0);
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
      const decision = isTopLevelDocument && this.driver !== 'person'
        ? this.policy.allows(request.url())
        : { ok: true, reason: null };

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

  async navigate(rawUrl: string): Promise<ToolOutcome> {
    const generation = this.controlGeneration;
    const held = this.personHasIt();
    if (held) return held;
    const url = normaliseUrl(rawUrl);
    const decision = this.policy.allows(url);
    if (!decision.ok) return { text: decision.reason as string, isError: true };

    return this.guarded(`navigating to ${url}`, async () => {
      const page = await this.currentPage();
      const changed = this.personHasIt(generation);
      if (changed) return changed;
      this.lastBlocked = null;
      await page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: this.options.navigationTimeoutMs,
      });
      const breach = await this.ensureAllowedPage(page);
      if (breach) return breach;
      this.report('browser_navigate', openedLabel(page.url()), page);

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
   * A results page, loaded in a tab of its own and closed again: web_search's
   * fallback. Not the active tab -- Brandon, 2026-10-07: a bot that searched
   * three things at once sent one tab to three addresses, Chromium abandoned
   * the first two (`net::ERR_ABORTED`), and the page it was reading was
   * navigated away underneath it.
   */
  async searchPageHtml(rawUrl: string): Promise<{ html: string; url: string } | { error: string }> {
    const url = normaliseUrl(rawUrl);
    const decision = this.policy.allows(url);
    if (!decision.ok) return { error: decision.reason as string };
    let page: Page | null = null;
    let html = '';
    let finalUrl = url;
    const outcome = await this.guarded(`loading ${url}`, async () => {
      const context = await this.ensureContext();
      page = await context.newPage();
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: this.options.navigationTimeoutMs });
      if (page.url().startsWith('chrome-error://') || !this.policy.allows(page.url()).ok) {
        return { text: `The results page went somewhere it may not (${page.url()}).`, isError: true };
      }
      html = await page.content();
      finalUrl = page.url();
      return { text: 'ok' };
    });
    if (page) await (page as Page).close().catch(() => undefined);
    return outcome.isError ? { error: outcome.text } : { html, url: finalUrl };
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
      let buffer = await page.screenshot({ fullPage, type: 'png' });

      if (buffer.byteLength > SCREENSHOT_BYTE_BUDGET) {
        // A full-page PNG of a long page can run to tens of megabytes, which
        // no transport wants. Losing some fidelity beats losing the result.
        mimeType = 'image/jpeg';
        buffer = await page.screenshot({ fullPage, type: 'jpeg', quality: 70 });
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

      return { text: `${page.url()}\nTitle: ${(await page.title()) || '(no title)'}` };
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
  /* Mutating tools                                                    */
  /* ---------------------------------------------------------------- */

  async click(ref: number): Promise<ToolOutcome> {
    const generation = this.controlGeneration;
    return this.guarded(`clicking [${ref}]`, async () => {
      const held = this.personHasIt();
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
        `${summary || '(no readable text)'}`,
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
