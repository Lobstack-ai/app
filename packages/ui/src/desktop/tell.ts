import { useSyncExternalStore } from 'react';
import { easePrefs } from './prefs.js';

/**
 * How LobstackOS tells you things. Nothing covers a window:
 *
 * 1. The screen already shows it: nothing is said (screen readers still hear it).
 * 2. It is about what you just pressed: a small tip, right there.
 * 3. It happened somewhere else, or you may want it back: one line in the top bar.
 * 4. An agent needs you: its question opens in the top bar, beside Approvals.
 */

/* What the person chose, in Settings › System › Notifications. */
export interface TellPrefs {
  /** Where an agent's question opens. */
  ask: 'bar' | 'card';
  /** Wait until they stop typing. */
  quiet: boolean;
  /** Wait while a window fills the screen. */
  full: boolean;
  /** Small messages in the top bar. */
  small: boolean;
}
const FIRST: TellPrefs = { ask: 'bar', quiet: true, full: false, small: true };
const KEY = 'os.tell';
const heard = new Set<() => void>();
const say = (): void => heard.forEach((h) => h());
const hear = (h: () => void): (() => void) => {
  heard.add(h);
  return () => heard.delete(h);
};
let prefs: TellPrefs = ((): TellPrefs => {
  try {
    return { ...FIRST, ...(JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}') as Partial<TellPrefs>) };
  } catch {
    return FIRST;
  }
})();
export const tellPrefs = (): TellPrefs => prefs;
export const useTellPrefs = (): TellPrefs => useSyncExternalStore(hear, tellPrefs, tellPrefs);
export function setTellPrefs(change: Partial<TellPrefs>): void {
  prefs = { ...prefs, ...change };
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* kept for this visit */
  }
  say();
}

/* ---- where a message goes ---- */

/** Something to put right: said where you pressed. */
const FIX = /^(Add (a|who|your|their)|Pick (a|an|what|how)|Make a PIN|Tick |Type |Fix the|There[’']s (already|no)|That (name|PIN)|Enter your|Nothing to undo|This app has nothing|Paste |No windows open|Set up your wallet first|Couldn[’']t)/;
/** Only about the thing pressed. */
const TIP = /^(Copied|Path copied|Specs copied|Username copied|Password copied|Link to .* copied|Saved$|Attached|Every agent can already|Changes undone)/;
/** The screen shows it already. */
const MUTE =
  /^(Desktop \d|Size set|Refresh rate|Indent with|Calendar weeks|Flagged|Unflagged|New jobs use|Playing on|Sound plays|Sound on|Muted|Sound is muted|Renamed to|Showing what|Opening |Collapse |Agents resumed|All agents paused|Specs|Frozen|Power$|Press play|Your review is|Hold removed|Added “|Automation on|Added to )|( uses .+| shortcuts| profile · .*| is open in \w[\w ]*| (paused|resumed)| can use .+: .+| can[’']t use .+ any more| asks before every payment| without asking, up to .+ each)$|: [\w ]+ · [\w ·]+$/;

export interface TellOpts {
  /** Something went wrong, or needs the person. */
  warn?: boolean;
  /** A button on the line: its word, and what it does. */
  act?: string;
  run?: () => void;
}
export type Where = 'mute' | 'tip' | 'line';
/** `near`: it follows something pressed a moment ago. */
export function whereTo(text: string, o: TellOpts, near: boolean, small: boolean): Where {
  const fix = FIX.test(text);
  if (o.act) return 'line';
  if (o.warn) return near && text.length < 90 ? 'tip' : 'line';
  if (!fix && MUTE.test(text)) return 'mute';
  if (near && (fix || TIP.test(text))) return 'tip';
  return small || fix ? 'line' : 'mute';
}

/* ---- what is showing ---- */

export interface Line extends TellOpts {
  id: number;
  text: string;
  ms: number;
}
export interface Tip {
  id: number;
  text: string;
  fix: boolean;
  /** The button it belongs to, on the screen. */
  at: DOMRect;
}
export interface Ask {
  key: string;
  botId: string;
  who: string;
  text: string;
  open: () => void;
  /** The person has it in front of them, or answered it. */
  over: () => boolean;
}
export interface Telling {
  line: Line | null;
  tip: Tip | null;
  ask: Ask | null;
  /** More agents waiting behind this one. */
  more: number;
  /** For screen readers. */
  heard: string;
}
let now: Telling = { line: null, tip: null, ask: null, more: 0, heard: '' };
export const useTelling = (): Telling => useSyncExternalStore(hear, () => now);
const show = (change: Partial<Telling>): void => {
  now = { ...now, ...change };
  say();
};

let pressed: { at: DOMRect; when: number } | null = null;
let typed = 0;
let seq = 0;
let last = { text: '', when: 0 };
let tipTimer: ReturnType<typeof setTimeout> | undefined;
let lineTimer: ReturnType<typeof setTimeout> | undefined;

/** Watches what is pressed and typed, for the desktop's life. */
export function listen(): () => void {
  const down = (e: PointerEvent): void => {
    const t = e.target as Element;
    const b = t.closest?.('button,input,select,a,[role=button],[role=menuitem]') ?? t;
    pressed = { at: b.getBoundingClientRect(), when: Date.now() };
    if (!t.closest?.('#toast')) tipOff();
  };
  const key = (e: KeyboardEvent): void => {
    if (e.key.length === 1 || e.key === 'Backspace') typed = Date.now();
    if (e.key === 'Enter' && document.activeElement) pressed = { at: document.activeElement.getBoundingClientRect(), when: Date.now() };
  };
  document.addEventListener('pointerdown', down, true);
  document.addEventListener('keydown', key, true);
  return () => {
    document.removeEventListener('pointerdown', down, true);
    document.removeEventListener('keydown', key, true);
  };
}

export function tipOff(): void {
  clearTimeout(tipTimer);
  if (now.tip) show({ tip: null });
}
export function lineOff(): void {
  clearTimeout(lineTimer);
  if (now.line) show({ line: null });
}
/** Pointing at the line keeps it. */
export const holdLine = (): void => clearTimeout(lineTimer);
export const letLineGo = (ms = 1800): void => {
  clearTimeout(lineTimer);
  lineTimer = setTimeout(lineOff, ms);
};

/** Heard by a screen reader, drawn nowhere: what just happened is already on the screen. */
export const sayQuietly = (text: string): void => show({ heard: text });

export function tell(message: string, o: TellOpts = {}): void {
  const text = message.trim().replace(/\.$/, '');
  if (!text) return;
  show({ heard: text });
  if (text === last.text && Date.now() - last.when < 1500) return;
  last = { text, when: Date.now() };
  const near = pressed !== null && Date.now() - pressed.when < 1500 && (pressed.at.width > 0 || pressed.at.height > 0);
  /* Fewer interruptions (Accessibility): only problems, and what a press can fix. */
  const where = whereTo(text, o, near, prefs.small && !easePrefs.get().calm);
  if (where === 'mute') return;
  if (where === 'tip') {
    const fix = o.warn === true || FIX.test(text);
    clearTimeout(tipTimer);
    show({ tip: { id: ++seq, text, fix, at: pressed!.at } });
    tipTimer = setTimeout(tipOff, fix ? Math.max(3400, text.length * 60) : 1600);
    return;
  }
  /* A problem is read more slowly than a "Moved to Trash", and nobody should miss one. */
  const ms = o.act ? 8000 : Math.min(o.warn ? 12_000 : 6500, 2600 + text.length * (o.warn ? 80 : 35));
  show({ line: { ...o, id: ++seq, text, ms, warn: o.warn === true || FIX.test(text) } });
  letLineGo(ms);
}

/* ---- an agent needs you ---- */

let queue: Ask[] = [];
let askTimer: ReturnType<typeof setTimeout> | undefined;
/** Things that make a question wait: the lock screen, a window over the whole screen, Do Not Disturb. */
let busy: () => boolean = () => false;
export const waitWhile = (f: () => boolean): void => void (busy = f);

function next(): void {
  clearTimeout(askTimer);
  queue = queue.filter((a) => !a.over());
  if (!queue.length) return show({ ask: null, more: 0 });
  if ((prefs.quiet && Date.now() - typed < 2500) || busy()) {
    show({ ask: null, more: 0 });
    askTimer = setTimeout(next, 1500);
    return;
  }
  const ask = queue.shift()!;
  show({ ask, more: queue.length, heard: `${ask.who}: ${ask.text}` });
  letAskGo();
}
export function agentAsks(ask: Ask): void {
  if (now.ask?.key === ask.key || queue.some((a) => a.key === ask.key)) return;
  queue.push(ask);
  if (now.ask) show({ more: queue.length });
  else next();
}
export const holdAsk = (): void => clearTimeout(askTimer);
export const letAskGo = (ms = 9000): void => {
  clearTimeout(askTimer);
  askTimer = setTimeout(askDone, ms);
};
/** Put it away. It still counts in Approvals. */
export function askDone(): void {
  clearTimeout(askTimer);
  now = { ...now, ask: null };
  next();
}
/** Another company or person: nothing of the last one stays up. */
export function tellNothing(): void {
  queue = [];
  clearTimeout(askTimer);
  clearTimeout(lineTimer);
  clearTimeout(tipTimer);
  show({ line: null, tip: null, ask: null, more: 0 });
}
