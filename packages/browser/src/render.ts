/**
 * Turning a page into a file: HTML to PDF, HTML to PNG, Mermaid to SVG.
 *
 * WHY THE SAME BROWSER AND NOT A LIBRARY
 *
 * A PDF that looks like the page needs a layout engine, and the machine
 * already has one: the Chrome or Edge this package drives for the bot's own
 * browsing (see launch.ts for how it is found). A PDF library would draw its
 * own idea of the page; this prints the page. No download, no second engine,
 * and the output matches what the person previews.
 *
 * WHAT THE PAGE IS ALLOWED TO DO, WHICH IS NOTHING
 *
 * Everything rendered here was written by a model. So:
 *
 *  - The context is offline and every request is aborted. Fonts and images
 *    arrive inline (data: URLs), which is the only way a page can have them.
 *  - Script is OFF for every page a bot wrote. The one page with script on is
 *    the Mermaid page, whose only script is the bundled Mermaid library and
 *    whose only input is the diagram text, handed over as a string and parsed
 *    by Mermaid in its strict mode.
 *  - A fresh context per job, closed after it, so nothing one render leaves
 *    behind is visible to the next.
 *
 * ONE BROWSER, ONE JOB AT A TIME, CLOSED WHEN IDLE
 *
 * A headless Chromium is a few hundred megabytes. It starts on the first
 * render, jobs queue behind each other rather than opening a second one, and
 * it closes itself after a short idle so a daemon that rendered one PDF at
 * breakfast is not holding the memory all day.
 *
 * NO BROWSER IS AN ANSWER, NOT A CRASH
 *
 * `available()` says whether one could be started, and every render returns
 * `{ ok: false, reason: 'no-browser' }` rather than throwing when none can.
 * The tools that call this still deliver what does not need a browser (the
 * .html, the .docx, the .pptx) and say plainly what is missing.
 */

import type { Browser, BrowserContext, Page } from 'playwright-core';
import { launchTargets, type LaunchTarget } from './launch.js';

export type RenderFailure = { ok: false; reason: 'no-browser' | 'failed'; error: string };
export type RenderResult<T> = { ok: true; value: T } | RenderFailure;

export interface PngOptions {
  /** CSS pixels. */
  width: number;
  height: number;
  /** 2 for a crisp image on a high-density screen. Default 2. */
  scale?: number;
  /** Capture the whole page rather than the first screen of it. */
  fullPage?: boolean;
}

export interface Renderer {
  /** True when a browser can be started. Cached after the first answer. */
  available(): Promise<boolean>;
  /** A complete HTML document to PDF. Page size comes from the page's own `@page` rule. */
  pdf(html: string): Promise<RenderResult<Buffer>>;
  png(html: string, opts: PngOptions): Promise<RenderResult<Buffer>>;
  /**
   * One PNG per page, for a page made of `pages` blocks of exactly
   * `opts.height` stacked down the document -- a multi-page design.
   */
  pngPages(html: string, opts: PngOptions & { pages: number }): Promise<RenderResult<Buffer[]>>;
  /** Mermaid source to an SVG string, using the bundled Mermaid library. */
  mermaid(source: string, opts: { script: string; config?: Record<string, unknown> }): Promise<RenderResult<string>>;
  close(): Promise<void>;
}

/** Longest any one job may take. A page that has not settled by then will not. */
const JOB_TIMEOUT_MS = 45_000;
/** Close the browser after this long with nothing to do. */
const IDLE_CLOSE_MS = 60_000;

export interface RendererOptions {
  /** Where to look for a browser. Defaults to `launchTargets()`. */
  targets?: () => LaunchTarget[];
  idleCloseMs?: number;
}

export function createRenderer(options: RendererOptions = {}): Renderer {
  const targets = options.targets ?? (() => launchTargets());
  const idleMs = options.idleCloseMs ?? IDLE_CLOSE_MS;

  let browser: Browser | null = null;
  let starting: Promise<Browser | null> | null = null;
  /* Remembered for a while, not forever: somebody may install a browser, or
     let the app download one, and the next render should find it. */
  let noBrowser: string | null = null;
  let noBrowserAt = 0;
  let idle: NodeJS.Timeout | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  async function launch(): Promise<Browser | null> {
    if (browser?.isConnected()) return browser;
    if (noBrowser && Date.now() - noBrowserAt < 5 * 60_000) return null;
    noBrowser = null;
    if (!starting) {
      starting = (async () => {
        const { chromium } = await import('playwright-core');
        const tried: string[] = [];
        for (const target of targets()) {
          try {
            const b = await chromium.launch({
              headless: true,
              args: ['--disable-dev-shm-usage', '--disable-gpu'],
              ...(target.kind === 'executable' ? { executablePath: target.executablePath } : {}),
              ...(target.kind === 'channel' ? { channel: target.channel } : {}),
            });
            b.on('disconnected', () => {
              if (browser === b) browser = null;
            });
            browser = b;
            return b;
          } catch (err) {
            tried.push(`${target.label}: ${(err instanceof Error ? err.message : String(err)).split('\n')[0]}`);
          }
        }
        noBrowser =
          'No browser could be started on this computer to render with (tried: ' +
          `${tried.join('; ') || 'nothing found'}). Install Google Chrome or Microsoft Edge, or let the ` +
          'app download a browser.';
        noBrowserAt = Date.now();
        return null;
      })().finally(() => {
        starting = null;
      });
    }
    return starting;
  }

  function touch(): void {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => {
      const b = browser;
      browser = null;
      void b?.close().catch(() => undefined);
    }, idleMs);
    idle.unref?.();
  }

  /** Run one job on a fresh, offline context. Serialised behind every other job. */
  function job<T>(
    ctx: { script: boolean; scale?: number; viewport?: { width: number; height: number } },
    work: (page: Page) => Promise<T>,
  ): Promise<RenderResult<T>> {
    const run = async (): Promise<RenderResult<T>> => {
      const b = await launch();
      if (!b) return { ok: false, reason: 'no-browser', error: noBrowser ?? 'No browser.' };
      let context: BrowserContext | null = null;
      try {
        context = await b.newContext({
          javaScriptEnabled: ctx.script,
          offline: true,
          ...(ctx.scale ? { deviceScaleFactor: ctx.scale } : {}),
          ...(ctx.viewport ? { viewport: ctx.viewport } : {}),
        });
        await context.route('**/*', (route) => route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(JOB_TIMEOUT_MS);
        const value = await withTimeout(work(page), JOB_TIMEOUT_MS);
        return { ok: true, value };
      } catch (err) {
        return { ok: false, reason: 'failed', error: failure(err) };
      } finally {
        await context?.close().catch(() => undefined);
        touch();
      }
    };
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  }

  return {
    async available() {
      if (browser?.isConnected()) return true;
      const b = await launch();
      if (b) touch();
      return b !== null;
    },

    pdf(html) {
      return job({ script: false }, async (page) => {
        await page.setContent(html, { waitUntil: 'load' });
        const out = await page.pdf({ printBackground: true, preferCSSPageSize: true });
        return Buffer.from(out);
      });
    },

    png(html, opts) {
      const viewport = { width: Math.round(opts.width), height: Math.round(opts.height) };
      return job({ script: false, scale: opts.scale ?? 2, viewport }, async (page) => {
        await page.setContent(html, { waitUntil: 'load' });
        return Buffer.from(await page.screenshot({ type: 'png', fullPage: opts.fullPage ?? false }));
      });
    },

    pngPages(html, opts) {
      const viewport = { width: Math.round(opts.width), height: Math.round(opts.height) };
      return job({ script: false, scale: opts.scale ?? 2, viewport }, async (page) => {
        await page.setContent(html, { waitUntil: 'load' });
        const out: Buffer[] = [];
        for (let i = 0; i < opts.pages; i++) {
          const clip = { x: 0, y: i * viewport.height, width: viewport.width, height: viewport.height };
          out.push(Buffer.from(await page.screenshot({ type: 'png', fullPage: true, clip })));
        }
        return out;
      });
    },

    mermaid(source, opts) {
      return job({ script: true }, async (page) => {
        await page.setContent('<!doctype html><html><body><div id="host"></div></body></html>');
        await page.addScriptTag({ content: opts.script });
        return page.evaluate(
          async ({ src, config }) => {
            type Mermaid = {
              initialize(c: unknown): void;
              render(id: string, s: string): Promise<{ svg: string }>;
            };
            const m = (globalThis as unknown as { mermaid: Mermaid }).mermaid;
            m.initialize({ startOnLoad: false, securityLevel: 'strict', ...config });
            const { svg } = await m.render('diagram', src);
            return svg;
          },
          { src: source, config: opts.config ?? {} },
        );
      });
    },

    async close() {
      if (idle) clearTimeout(idle);
      const b = browser;
      browser = null;
      await b?.close().catch(() => undefined);
    },
  };
}

/** What went wrong, without Playwright's call log: Mermaid's parse errors run to a few lines and need all of them. */
function failure(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .split(/\n\s*Call log:/)[0]!
    .replace(/^page\.\w+: (Error: )?/, '')
    .trim()
    .slice(0, 600);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Rendering took longer than ${Math.round(ms / 1000)} seconds.`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
