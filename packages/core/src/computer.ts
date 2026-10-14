/**
 * Desktop control (E8.2, E8.3): a bot using the apps on the person's computer
 * -- screen, mouse, keyboard, opening an app -- behind Settings → Labs, off
 * by default.
 *
 * THE RULES, ALL ENFORCED BY THE DAEMON, NONE BY THE MODEL:
 *  - Labs on, or the tools are not offered at all.
 *  - Only apps on the person's allowlist, by name. The frontmost app is read
 *    before every action and the action is refused when it is not one of them.
 *  - Every action asks (approval kind `computer`), even on a bot set to
 *    "Never ask"; "for this session" means this app, for ten minutes.
 *  - Never unattended: a routine, a trigger or a 3am handoff cannot use it.
 *  - Never a password or payment: text that is a card number, or typing into a
 *    window that looks like a sign-in or a checkout, is refused, and the bot
 *    is told to ask the person to type it.
 *  - Every action is written down (`computer_action`): what, which app, the
 *    screen before and after, the approval that allowed it.
 *  - A kill switch stops everything at once (`computer.stop`; Ctrl+Alt+Esc in
 *    the desktop shell).
 */

import type { Id, IsoDate } from './domain.js';

export type DesktopAction =
  | { kind: 'screenshot' }
  | { kind: 'click'; x: number; y: number; button?: 'left' | 'right'; double?: boolean }
  | { kind: 'type'; text: string }
  | { kind: 'key'; keys: string }
  | { kind: 'scroll'; dy: number }
  | { kind: 'open_app'; app: string };

/** "For this session" on a desktop approval: this app, this long. */
export const COMPUTER_SESSION_MS = 10 * 60_000;

/** The most text one `type` action may send. */
export const COMPUTER_TYPE_MAX = 2000;

export interface ComputerAction {
  id: Id;
  runId: Id | null;
  botId: Id | null;
  tool: DesktopAction['kind'];
  app: string;
  /** The action's arguments, with typed text replaced by its length. */
  detail: Record<string, unknown>;
  outcome: 'done' | 'refused' | 'failed';
  error: string | null;
  approvalId: Id | null;
  /** Content hashes of the screen before and after, in the workspace's file store. */
  beforeSha: string | null;
  afterSha: string | null;
  createdAt: IsoDate;
}

/** The app a name means, for comparing: case and ".app"/".exe" do not matter. */
export function appKey(name: string): string {
  return name.trim().toLowerCase().replace(/\.(app|exe)$/, '');
}

export function appAllowed(app: string, allowlist: readonly string[]): boolean {
  const k = appKey(app);
  return k !== '' && allowlist.some((a) => appKey(a) === k);
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function insideBounds(x: number, y: number, b: WindowBounds): boolean {
  return b.width > 0 && b.height > 0 && x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height;
}

/**
 * Lobstack's own window is never a target: its Terminal panel is the person's,
 * and a bot typing there would be running commands nobody approved as commands.
 */
export function isLobstackItself(app: string): boolean {
  const k = appKey(app);
  return k === 'lobstack' || k === 'lob bot' || k === 'harness-desktop';
}
const OWN_APP = 'That is Lobstack itself. Agents never control Lobstack’s own window, and its Terminal panel belongs to the person.';

/** Thirteen to nineteen digits (spaces and dashes allowed) that pass the Luhn check. */
export function isCardNumber(text: string): boolean {
  const digits = text.replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Whether a card number appears anywhere in the text, spaced or dashed or not. */
export function containsCardNumber(text: string): boolean {
  for (const m of text.matchAll(/\d(?:[ -]?\d){12,18}/g)) if (isCardNumber(m[0])) return true;
  return false;
}

/** A window whose title says it wants a password or a payment. */
const SENSITIVE_WINDOW = /\b(password|passcode|sign ?in|log ?in|login|verify|verification code|2fa|one-time|checkout|payment|pay now|card number|billing|bank)\b/i;

/**
 * Whether an action may go ahead, given what is on screen. A reason when it
 * may not, in words the bot can act on.
 */
export function refuseDesktopAction(
  action: DesktopAction,
  ctx: {
    frontApp: string;
    windowTitle: string;
    allowlist: readonly string[];
    /** The front window's rectangle, in screenshot coordinates. Null: the driver tried and could not read it (a click is refused). Absent: the driver does not report it. */
    bounds?: WindowBounds | null;
    /** The apps the person said yes to for this run (request_computer_control). Absent: the workspace list alone. */
    granted?: readonly string[] | null;
  },
): string | null {
  const notGranted = (app: string): boolean => Boolean(ctx.granted) && !appAllowed(app, ctx.granted ?? []);
  if (action.kind === 'open_app') {
    if (isLobstackItself(action.app)) return OWN_APP;
    if (!appAllowed(action.app, ctx.allowlist)) {
      return `"${action.app}" is not on the person's list of apps an agent may use. Ask them to add it in Settings → Labs, or do this another way.`;
    }
    return notGranted(action.app) ? `"${action.app}" is not one of the apps the person said yes to for this run.` : null;
  }
  if (action.kind !== 'screenshot' && isLobstackItself(ctx.frontApp)) return OWN_APP;
  if (action.kind !== 'screenshot' && !appAllowed(ctx.frontApp, ctx.allowlist)) {
    return `The app in front is "${ctx.frontApp || 'unknown'}", which is not on the person's list of apps an agent may use. Open one that is (open_app), or ask them.`;
  }
  if (action.kind !== 'screenshot' && notGranted(ctx.frontApp)) {
    return `The app in front is "${ctx.frontApp}", which is not one of the apps the person said yes to for this run. Open one that is (open_app).`;
  }
  /*
   * A click lands where it lands, whatever app is in front. The run that
   * prompted this (2026-10-11) had an allowed app in front and clicked the
   * Windows taskbar, opening a jump list. So the point itself must be inside
   * the front window -- the taskbar, the Start menu and every other app are not.
   */
  if (action.kind === 'click' && ctx.bounds === null) {
    return `Lobstack could not read where the ${ctx.frontApp || 'app'} window is, so it did not click. Take a screenshot and try again.`;
  }
  if (action.kind === 'click' && ctx.bounds && !insideBounds(action.x, action.y, ctx.bounds)) {
    return `That point (${Math.round(action.x)}, ${Math.round(action.y)}) is outside the ${ctx.frontApp || 'allowed app'} window, so it was not clicked. Only click inside the app you were allowed (take a screenshot to see where it is).`;
  }
  if (action.kind === 'type') {
    if (action.text.length > COMPUTER_TYPE_MAX) return `That is more than ${COMPUTER_TYPE_MAX} characters to type at once. Send it in parts.`;
    if (containsCardNumber(action.text)) {
      return 'That is a card number. Agents never type payment details: ask the person to type it themselves.';
    }
    if (SENSITIVE_WINDOW.test(ctx.windowTitle)) {
      return `The window in front ("${ctx.windowTitle}") looks like a sign-in or a payment. Agents never type passwords or payment details: ask the person to type it themselves.`;
    }
  }
  return null;
}

/** What the audit keeps of an action's arguments: never the words typed, only how many. */
export function auditDetail(action: DesktopAction): Record<string, unknown> {
  if (action.kind === 'type') return { kind: 'type', chars: action.text.length };
  return { ...action };
}

/** The approval card's line for an action. */
export function describeDesktopAction(action: DesktopAction, app: string): string {
  switch (action.kind) {
    case 'screenshot':
      return 'Look at the screen';
    case 'click':
      return `${action.double ? 'Double-click' : action.button === 'right' ? 'Right-click' : 'Click'} at ${Math.round(action.x)}, ${Math.round(action.y)} in ${app || 'the app in front'}`;
    case 'type':
      return `Type ${action.text.length} characters into ${app || 'the app in front'}`;
    case 'key':
      return `Press ${action.keys} in ${app || 'the app in front'}`;
    case 'scroll':
      return `Scroll ${action.dy > 0 ? 'down' : 'up'} in ${app || 'the app in front'}`;
    case 'open_app':
      return `Open ${action.app}`;
    default:
      return 'Use the computer';
  }
}
