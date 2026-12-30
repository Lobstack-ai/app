import { useSyncExternalStore } from 'react';
import type { Approval, Run } from '@harness/core';
import { focusMainWindow, isDesktopShell, setDockBadge } from './platform.js';

/**
 * OS notifications and the app icon's count (UX 19).
 *
 * An agent that needs you, or has finished, while you are somewhere else says
 * so in a system notification; clicking it opens that conversation. "Somewhere
 * else" is the whole rule: nothing is shown while this window has focus and
 * that agent's conversation is on screen. The dock or taskbar icon carries the
 * number waiting on you, the same number as Approvals.
 *
 * WHEN THE OS IS ASKED. Never at launch. The first time an agent would notify,
 * or when the person turns notifications on in Settings -- the two moments a
 * permission prompt answers a question somebody has.
 *
 * Every call into the shell goes through a `NotifyPlatform`, so this is tested
 * with it mocked, and in a browser tab or the fixtures it is a no-op: there is
 * no shell to ask.
 *
 * The settings are the window's own, per device, in localStorage like the
 * theme and the rail (try/catch both ways: a private window throws).
 */

export interface NotifyPrefs {
  /** Notifications at all. On by default; the OS is still asked first. */
  on: boolean;
  /** A soft sound with each one. Off by default. */
  sound: boolean;
  /** The waiting count on the app icon. */
  badge: boolean;
  /** Agents switched off in their details. */
  off: string[];
  /** Whether the OS has been asked yet, so it is asked once and not at every event. */
  asked: boolean;
}

export const DEFAULT_PREFS: NotifyPrefs = { on: true, sound: false, badge: true, off: [], asked: false };

const KEY = 'harness.notify';
let memory: NotifyPrefs | null = null;
const listeners = new Set<() => void>();

export function readPrefs(): NotifyPrefs {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as Partial<NotifyPrefs>) : {};
    memory = {
      on: typeof v.on === 'boolean' ? v.on : DEFAULT_PREFS.on,
      sound: v.sound === true,
      badge: typeof v.badge === 'boolean' ? v.badge : DEFAULT_PREFS.badge,
      off: Array.isArray(v.off) ? v.off.filter((x): x is string => typeof x === 'string') : [],
      asked: v.asked === true,
    };
  } catch {
    memory = { ...DEFAULT_PREFS };
  }
  return memory;
}

export function writePrefs(patch: Partial<NotifyPrefs>): NotifyPrefs {
  const next = { ...readPrefs(), ...patch };
  memory = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* kept in memory for this window */
  }
  for (const l of listeners) l();
  return next;
}

export function subscribePrefs(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useNotifyPrefs(): NotifyPrefs {
  return useSyncExternalStore(subscribePrefs, readPrefs, readPrefs);
}

/** The per-agent switch in its details. */
export function setAgentNotify(botId: string, on: boolean): void {
  const off = readPrefs().off.filter((id) => id !== botId);
  writePrefs({ off: on ? off : [...off, botId] });
}

/* ------------------------------------------------------------------ */
/* The shell                                                           */
/* ------------------------------------------------------------------ */

export interface NotifyPlatform {
  /** False in a browser tab and in the fixtures: then nothing here does anything. */
  supported(): boolean;
  granted(): Promise<boolean>;
  /** Ask the OS. True when the answer is yes. */
  request(): Promise<boolean>;
  /** `threadId` rides along in the notification's extra data, and comes back on a click. */
  show(n: { id: number; title: string; body: string; threadId: string }): Promise<void>;
  /** Called with what a clicked notification carries: its id, and the thread its extra data names. */
  onTap(cb: (tap: NotifyTap) => void): Promise<void>;
  /**
   * Whether the OS notification server reads the body as markup: the
   * freedesktop servers on Linux and the BSDs do (a subset of HTML), so a body
   * there is sent with `&`, `<` and `>` escaped. Elsewhere it is plain text.
   */
  markupBody?: boolean;
  badge(count: number): Promise<void>;
  /** Whether this window has the person's focus right now. */
  focused(): boolean;
  /** The soft sound. */
  chime(): void;
}

/** What a click on a notification hands back. */
export interface NotifyTap {
  id?: number;
  /** From the notification's extra data, when the platform passes it through. */
  threadId?: string;
}

/** The longest title and body sent to the OS; servers cut them anyway, and not always at a word. */
export const TITLE_MAX = 80;
export const BODY_MAX = 200;

/** Cut at a word where one is near, with an ellipsis. */
function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Tags out, whitespace to single spaces: text a person or an agent wrote, as one plain line. */
function plain(s: string): string {
  return s
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const escapeMarkup = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The title and body as sent to the OS. Agent-written text can hold markup;
 * a freedesktop server would draw `<b>` or follow `<a href>` in a body, so
 * tags are removed and any stray angle bracket neutralised, then both are
 * trimmed to length. Where the body is read as markup (`markupBody`), `&`,
 * `<` and `>` are escaped too, so it shows as the text it is.
 */
export function notificationText(
  n: { title: string; body: string },
  opts: { markupBody?: boolean } = {},
): { title: string; body: string } {
  const title = clip(plain(n.title), TITLE_MAX);
  const body = clip(plain(n.body), BODY_MAX);
  return { title, body: opts.markupBody ? escapeMarkup(body) : body };
}

/** Linux and the BSDs, whose notification servers read a body as markup. */
function freedesktop(): boolean {
  const nav = globalThis.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
  const p = `${nav?.userAgentData?.platform ?? ''} ${nav?.platform ?? ''} ${nav?.userAgent ?? ''}`;
  return /linux|bsd|x11/i.test(p) && !/android/i.test(p);
}

const fixtures = (): boolean => {
  try {
    return new URLSearchParams(globalThis.location?.search ?? '').has('fixtures');
  } catch {
    return false;
  }
};

/** The real one: the notification plugin, loaded only inside the shell. */
export function shellPlatform(): NotifyPlatform {
  const plugin = () => import('@tauri-apps/plugin-notification');
  return {
    supported: () => isDesktopShell() && !fixtures(),
    async granted() {
      try {
        return await (await plugin()).isPermissionGranted();
      } catch {
        return false;
      }
    },
    async request() {
      try {
        return (await (await plugin()).requestPermission()) === 'granted';
      } catch {
        return false;
      }
    },
    async show(n) {
      try {
        (await plugin()).sendNotification({ id: n.id, title: n.title, body: n.body, extra: { threadId: n.threadId } });
      } catch {
        /* a notification that could not be shown is not worth an error */
      }
    },
    async onTap(cb) {
      try {
        await (await plugin()).onAction((e) => {
          const id = e.notification?.id;
          const threadId = e.notification?.extra?.threadId;
          cb({
            ...(typeof id === 'number' ? { id } : {}),
            ...(typeof threadId === 'string' && threadId ? { threadId } : {}),
          });
        });
      } catch {
        /* no click-through on this platform; the notification still shows */
      }
    },
    badge: (count) => setDockBadge(count),
    markupBody: freedesktop(),
    focused: () => {
      const d = globalThis.document;
      return !!d && d.visibilityState === 'visible' && d.hasFocus();
    },
    chime,
  };
}

/** Two soft notes, quiet and short. Web Audio, so there is no file to ship. */
function chime(): void {
  try {
    const Ctx = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    [660, 880].forEach((hz, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = hz;
      const t = now + i * 0.12;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.06, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.4);
    });
    setTimeout(() => void ctx.close().catch(() => undefined), 900);
  } catch {
    /* no sound is fine */
  }
}

/* ------------------------------------------------------------------ */
/* The decision                                                        */
/* ------------------------------------------------------------------ */

export interface NotifyEvent {
  /** Each event notifies once: an approval's id, or a run's id and how it ended. */
  key: string;
  botId: string;
  threadId: string;
  title: string;
  body: string;
}

/**
 * Whether this event is worth interrupting for: notifications are on, this
 * agent's are, and the person is not already looking at it.
 */
export function shouldNotify(
  prefs: NotifyPrefs,
  e: Pick<NotifyEvent, 'botId'>,
  where: { focused: boolean; onScreenBotId: string | null },
): boolean {
  if (!prefs.on || prefs.off.includes(e.botId)) return false;
  return !(where.focused && where.onScreenBotId === e.botId);
}

const firstLine = (s: string): string => (s.split('\n').map((l) => l.trim()).find(Boolean) ?? '').slice(0, 120);

/** "Ledger needs you", and what it asks. */
export function needsYouEvent(approval: Approval, botName: string): NotifyEvent {
  return {
    key: `apr:${approval.id}`,
    botId: approval.botId,
    threadId: approval.threadId,
    title: `${botName} needs you`,
    body: firstLine(approval.intention) || 'It is waiting for your yes.',
  };
}

/**
 * "Ledger is done", with the ask it answered; "needs you" for a run that
 * stopped to ask. Null for anything else.
 *
 * A run that stopped on an approval still waiting (`waiting`, the pending
 * approvals the window knows) is the same news as that approval: it gets the
 * approval's event, key and all, so whichever of the two arrives second is
 * the one already seen, and the person is told once.
 */
export function runEvent(run: Run, botName: string, waiting: readonly Approval[] = []): NotifyEvent | null {
  const asked = firstLine(run.prompt);
  if (run.status === 'done') {
    return { key: `run:${run.id}:done`, botId: run.botId, threadId: run.threadId, title: `${botName} is done`, body: asked ? `“${asked}”` : 'Its reply is ready.' };
  }
  if (run.status === 'blocked') {
    const approval = waiting.find((x) => x.runId === run.id && x.state === 'pending');
    if (approval) return needsYouEvent(approval, botName);
    return { key: `run:${run.id}:blocked`, botId: run.botId, threadId: run.threadId, title: `${botName} needs you`, body: 'It has a question before it can go on.' };
  }
  return null;
}

/** The largest notification id the plugin takes: an i32. */
const ID_MAX = 0x7fffffff;

/**
 * Where this window's notification ids start: random in the lower half of the
 * i32 range, so a notification still on screen from before a reload (whose id
 * this window never handed out) is not mistaken for one of this window's, and
 * counting up from here stays inside the range.
 */
export function idBase(random: () => number = Math.random): number {
  return 1 + Math.floor(random() * (ID_MAX / 2));
}

/**
 * The notifier: one per window. It is told about events and where the person
 * is, and decides; it holds which notification opens which conversation.
 */
export class Notifier {
  #seen = new Set<string>();
  #targets = new Map<number, string>();
  #next: number;
  #listening = false;
  #lastBadge = -1;
  /* One question to the OS at a time: two agents at once must not prompt twice. */
  #asking: Promise<boolean> | null = null;

  constructor(
    private readonly platform: NotifyPlatform,
    private readonly open: (threadId: string) => void,
    base: number = idBase(),
  ) {
    this.#next = base;
  }

  async consider(e: NotifyEvent, onScreenBotId: string | null): Promise<boolean> {
    if (!this.platform.supported()) return false;
    if (this.#seen.has(e.key)) return false;
    const prefs = readPrefs();
    if (!shouldNotify(prefs, e, { focused: this.platform.focused(), onScreenBotId })) return false;
    this.#seen.add(e.key);
    if (!(await this.#allowed(prefs))) return false;
    await this.#listen();
    const id = this.#next;
    this.#next = this.#next >= ID_MAX ? 1 : this.#next + 1;
    this.#targets.set(id, e.threadId);
    const text = notificationText(e, { markupBody: this.platform.markupBody });
    await this.platform.show({ id, ...text, threadId: e.threadId });
    if (prefs.sound) this.platform.chime();
    return true;
  }

  /** Turned on in Settings: the other moment to ask the OS. True when it said yes. */
  async enable(): Promise<boolean> {
    writePrefs({ on: true });
    if (!this.platform.supported()) return false;
    if (await this.platform.granted()) return true;
    writePrefs({ asked: true });
    return this.#request();
  }

  /** The app icon's count; cleared when the switch is off. Only sent when it changes. */
  async badge(count: number): Promise<void> {
    if (!this.platform.supported()) return;
    const n = readPrefs().badge ? Math.max(0, count) : 0;
    if (n === this.#lastBadge) return;
    this.#lastBadge = n;
    await this.platform.badge(n);
  }

  async #allowed(prefs: NotifyPrefs): Promise<boolean> {
    /* A question already out: its answer is this one's too. */
    if (this.#asking) return this.#asking;
    if (await this.platform.granted()) return true;
    if (this.#asking) return this.#asking;
    /* Asked once, the first time it matters; a no is kept, not asked again. */
    if (prefs.asked || readPrefs().asked) return false;
    writePrefs({ asked: true });
    return this.#request();
  }

  /** The OS prompt, single-flight: callers while it is open share its answer. */
  #request(): Promise<boolean> {
    if (!this.#asking) {
      this.#asking = this.platform.request().finally(() => {
        this.#asking = null;
      });
    }
    return this.#asking;
  }

  async #listen(): Promise<void> {
    if (this.#listening) return;
    this.#listening = true;
    await this.platform.onTap((tap) => {
      /*
       * The thread the notification itself carries wins; then this window's
       * own map. An id this window did not hand out -- a notification from
       * before a reload -- opens nothing rather than some other conversation.
       */
      const threadId = tap.threadId ?? (tap.id === undefined ? undefined : this.#targets.get(tap.id));
      if (!threadId) return;
      void focusMainWindow();
      this.open(threadId);
    });
  }
}

let current: Notifier | null = null;
/** The window's notifier, once the app has made one (Settings turns it on through this). */
export function appNotifier(): Notifier | null {
  return current;
}
export function setAppNotifier(n: Notifier | null): void {
  current = n;
}

/** For tests: forget the stored settings. */
export function resetPrefs(): void {
  memory = null;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    /* nothing */
  }
  for (const l of listeners) l();
}
