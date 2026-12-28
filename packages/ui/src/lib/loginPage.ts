import { waitForBridge } from './platform.js';

/**
 * A company's own log-in page, shown inside LobstackOS: the shell lays a
 * private web view over a frame the window draws (login_page.rs). Nothing
 * typed there comes back here. All the window is told is which site is showing.
 */
export interface FrameArea {
  x: number;
  y: number;
  width: number;
  height: number;
  /** The window's width in the same pixels, so the shell can work out scale and zoom. */
  view: number;
}

export interface LoginShowing {
  open: boolean;
  host: string | null;
  secure: boolean;
}

type Invoke = (cmd: string, args?: unknown) => Promise<unknown>;

async function shell(): Promise<Invoke | null> {
  const invoke = (await waitForBridge())?.invoke;
  return typeof invoke === 'function' ? invoke : null;
}

export function areaOf(el: Element): FrameArea {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height, view: globalThis.innerWidth };
}

/** Whether the frame can be seen: nothing lies over its corners or its middle. The page would sit on top of whatever did. */
export function uncovered(el: Element, doc: Document = document): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 40 || r.height < 40) return false;
  const inset = 6;
  const at: Array<[number, number]> = [
    [r.left + inset, r.top + inset],
    [r.right - inset, r.top + inset],
    [r.left + inset, r.bottom - inset],
    [r.right - inset, r.bottom - inset],
    [r.left + r.width / 2, r.top + r.height / 2],
  ];
  return at.every(([x, y]) => {
    const top = doc.elementFromPoint(x, y);
    return top !== null && (top === el || el.contains(top));
  });
}

/** Open the page over the frame and keep it there. Resolves false when this isn't the desktop app, or the page can't open. */
export async function showLoginPage(url: string, el: Element, onShowing: (s: LoginShowing) => void): Promise<{ end: () => void } | null> {
  const invoke = await shell();
  if (!invoke) return null;
  let live = true;
  try {
    await invoke('login_page_open', { url, area: areaOf(el) });
  } catch {
    return null;
  }
  let sent = JSON.stringify(areaOf(el));
  let raf = 0;
  const follow = (): void => {
    if (!live) return;
    const area = el.isConnected && uncovered(el) ? areaOf(el) : null;
    const now = JSON.stringify(area);
    if (now !== sent) {
      sent = now;
      void invoke('login_page_place', { area }).catch(() => undefined);
    }
    raf = requestAnimationFrame(follow);
  };
  raf = requestAnimationFrame(follow);
  const look = (): void =>
    void invoke('login_page_showing')
      .then((s) => live && onShowing(s as LoginShowing))
      .catch(() => undefined);
  look();
  const timer = setInterval(look, 500);
  return {
    end: () => {
      if (!live) return;
      live = false;
      cancelAnimationFrame(raf);
      clearInterval(timer);
      void invoke('login_page_close').catch(() => undefined);
    },
  };
}
