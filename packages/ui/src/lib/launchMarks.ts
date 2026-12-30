/*
 * The window's two moments of a launch: it drew something, and it could be
 * used. Told to the daemon once (`perf.mark`), which holds the rest of the
 * launch and shows the whole of it in Settings › Updates. Times only, kept on
 * this computer; see core perf.ts.
 */

let paintedAt: number | null = null;
let reported = false;

/** Wall-clock milliseconds for a time on this page's own clock. */
function wall(pageMs: number): number {
  return Math.round(performance.timeOrigin + pageMs);
}

/**
 * Note when the window first draws content. The browser's own paint timing
 * where it has it; otherwise the first frame after this is called.
 */
export function watchFirstPaint(): void {
  if (paintedAt !== null) return;
  try {
    const seen = performance.getEntriesByName?.('first-contentful-paint')[0];
    if (seen) {
      paintedAt = wall(seen.startTime);
      return;
    }
    if (typeof PerformanceObserver === 'function' && PerformanceObserver.supportedEntryTypes?.includes('paint')) {
      const observer = new PerformanceObserver((list) => {
        const entry = list.getEntriesByName('first-contentful-paint')[0];
        if (!entry) return;
        if (paintedAt === null) paintedAt = wall(entry.startTime);
        observer.disconnect();
      });
      observer.observe({ type: 'paint', buffered: true });
      return;
    }
  } catch {
    /* an engine without paint timing: the frame below */
  }
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (paintedAt === null) paintedAt = Date.now();
    });
  }
}

/**
 * Tell the daemon, once per page, when the window drew and when it had its
 * data. Called when the first load is in; the "usable" moment is the frame
 * after that. Quiet: a daemon that does not answer costs nothing.
 */
export function reportLaunch(send: (name: 'ui.firstPaint' | 'ui.interactive', at: number) => Promise<unknown>): void {
  if (reported) return;
  reported = true;
  const go = (): void => {
    const interactiveAt = Date.now();
    void send('ui.firstPaint', paintedAt ?? interactiveAt).catch(() => undefined);
    void send('ui.interactive', interactiveAt).catch(() => undefined);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(go);
  else go();
}

/** For tests. */
export function resetLaunchMarks(): void {
  paintedAt = null;
  reported = false;
}
