/**
 * Human checks go to the human (Brandon, 2026-10-20).
 *
 * When a page in the agent's browser asks it to prove it is a person -- a
 * Cloudflare "Just a moment...", DuckDuckGo's "bots use DuckDuckGo too", a
 * reCAPTCHA wall -- the tool call that met it PAUSES. The page is shown in
 * the canvas (no window opens by itself; see session.ts), the app puts
 * a Needs You card up ("<host> wants a human check -- open it, complete the
 * check, then Continue"), and:
 *
 *   passed        the person did it, here or in a window, and the page moved
 *                 on: seen by looking at the page, so there is nothing to press
 *   Continue      the page is looked at again; clear, and the call carries on
 *                 from it; still a check, and the call says so and stops
 *   Skip          the call returns "<host> requires a human check; skipped"
 *   timeout       the same, after the desk's wait (ten minutes, or thirty
 *                 once somebody took over)
 *   unattended    nobody is watching this run: the same error AT ONCE, and a
 *                 note is left in Needs You for later, without waiting
 *
 * Nothing in this package answers a check. The browser does nothing on the
 * page while it waits; the person does it by Take Over in the canvas, or in
 * a window they chose to open for a site that will not let them through there.
 *
 * HOW THE ASK TRAVELS. The browser server is a process the ENGINE starts over
 * stdio, so it cannot call the daemon's methods. The daemon gives it the path
 * of a local socket of its own and the live token (HARNESS_CHECK_SOCKET,
 * HARNESS_LIVE_TOKEN), and this connects to it -- local only, never the
 * network, and refused without the token. One JSON object per line:
 *
 *   browser → daemon   hello {token}
 *                      check {botId, threadId?, url, host, kind}
 *   daemon → browser   waiting {expiresAt}         a card is up; keep waiting
 *                      answer {outcome}            continue | skip | timeout | unattended
 */

import { connect, type Socket } from 'node:net';
import type { ChallengeKind } from './challenge.js';

/** What the daemon answered. `unavailable`: there was nobody to ask (no daemon, no socket, it went away). */
export type HumanCheckAnswer = 'continue' | 'skip' | 'timeout' | 'unattended' | 'unavailable';

export type HumanCheckResult =
  | { passed: true }
  | { passed: false; why: 'skipped' | 'timeout' | 'unattended' | 'unavailable' | 'still_blocked' };

export interface HumanCheckRequest {
  url: string;
  host: string;
  kind: ChallengeKind;
}

/** One ask, in its two halves: whether a card went up, then how it ended. */
export interface HumanCheckTicket {
  /** `waiting` once the card is up; any other answer is final. */
  opened: Promise<'waiting' | HumanCheckAnswer>;
  /** How it ended. Resolves with `opened`'s answer when that was final. */
  answered: Promise<HumanCheckAnswer>;
  /** The call that asked is gone: take the card down. */
  cancel(): void;
}

export type HumanCheckAsker = (request: HumanCheckRequest) => HumanCheckTicket;

/**
 * The state machine, with everything that touches a page or a socket passed
 * in, so the tests can hold each path: continue (and clear, or still a check),
 * skip, timeout, unattended, nobody to ask.
 */
export async function resolveHumanCheck(deps: {
  ticket: HumanCheckTicket;
  /** Put the page in front of the person, in the canvas. */
  show: () => Promise<void>;
  /** After Continue: true when the page is no longer a check. */
  recheck: () => Promise<boolean>;
  /** Whether the page has moved on from the check, by looking and nothing more. Asked while the person is waited for. */
  through?: (() => Promise<boolean>) | undefined;
  lookMs?: number;
  /** Called every `everyMs` while the person is being waited for, so the caller's timeout keeps resetting. */
  onWaiting?: (() => void) | undefined;
  everyMs?: number;
}): Promise<HumanCheckResult> {
  const first = await deps.ticket.opened;
  if (first !== 'waiting') return finalResult(first);
  try {
    await deps.show();
  } catch {
    /* Showing the page failed; the card is up all the same, and Take Over still finds a page. */
  }
  const tick = deps.onWaiting ? setInterval(deps.onWaiting, deps.everyMs ?? 15_000) : null;
  /* Twice in a row: a page between two loads can look clear for a moment. */
  let over = false;
  const look = async (): Promise<'through'> => {
    for (let seen = 0; !over && seen < 2; ) {
      await new Promise((r) => setTimeout(r, deps.lookMs ?? 1_000));
      seen = !over && (await deps.through!().catch(() => false)) ? seen + 1 : 0;
    }
    return 'through';
  };
  let answer: HumanCheckAnswer | 'through';
  try {
    answer = await Promise.race([deps.ticket.answered, ...(deps.through ? [look()] : [])]);
  } finally {
    over = true;
    if (tick) clearInterval(tick);
  }
  if (answer === 'through') {
    deps.ticket.cancel();
    return { passed: true };
  }
  if (answer !== 'continue') return finalResult(answer);
  return (await deps.recheck()) ? { passed: true } : { passed: false, why: 'still_blocked' };
}

function finalResult(answer: HumanCheckAnswer): HumanCheckResult {
  switch (answer) {
    case 'continue':
      /* "Continue" before any card went up is not something the daemon says; treat it as nothing passed. */
      return { passed: false, why: 'unavailable' };
    case 'skip':
      return { passed: false, why: 'skipped' };
    case 'timeout':
      return { passed: false, why: 'timeout' };
    case 'unattended':
      return { passed: false, why: 'unattended' };
    default:
      return { passed: false, why: 'unavailable' };
  }
}

/** The asker for a browser server nobody can reach a person from: every check is skipped at once. */
export const NOBODY_TO_ASK: HumanCheckAsker = () => {
  const done = Promise.resolve<HumanCheckAnswer>('unavailable');
  return { opened: done, answered: done, cancel: () => undefined };
};

const ANSWERS = new Set<HumanCheckAnswer>(['continue', 'skip', 'timeout', 'unattended']);

/**
 * The asker that reaches the daemon over its local socket.
 *
 * `maxWaitMs` is the backstop for a daemon that never answers: the desk's own
 * ceiling is thirty minutes, so this is a little over that.
 */
export function socketAsker(opts: {
  path: string;
  token: string;
  botId: string;
  threadId?: string | undefined;
  connectTimeoutMs?: number;
  maxWaitMs?: number;
}): HumanCheckAsker {
  return (request) => {
    let socket: Socket | null = null;
    let settleOpened!: (v: 'waiting' | HumanCheckAnswer) => void;
    let settleAnswered!: (v: HumanCheckAnswer) => void;
    let openedDone = false;
    let answeredDone = false;
    const opened = new Promise<'waiting' | HumanCheckAnswer>((r) => (settleOpened = r));
    const answered = new Promise<HumanCheckAnswer>((r) => (settleAnswered = r));
    let backstop: ReturnType<typeof setTimeout> | null = null;

    const finish = (answer: HumanCheckAnswer): void => {
      if (!openedDone) {
        openedDone = true;
        settleOpened(answer);
      }
      if (!answeredDone) {
        answeredDone = true;
        settleAnswered(answer);
      }
      if (backstop) clearTimeout(backstop);
      socket?.destroy();
    };

    const connectTimer = setTimeout(() => finish('unavailable'), opts.connectTimeoutMs ?? 3_000);
    try {
      socket = connect(opts.path);
    } catch {
      clearTimeout(connectTimer);
      finish('unavailable');
      return { opened, answered, cancel: () => undefined };
    }
    socket.setEncoding('utf8');
    socket.once('connect', () => {
      clearTimeout(connectTimer);
      socket!.write(`${JSON.stringify({ type: 'hello', token: opts.token })}\n`);
      socket!.write(
        `${JSON.stringify({ type: 'check', botId: opts.botId, threadId: opts.threadId ?? null, url: request.url, host: request.host, kind: request.kind })}\n`,
      );
    });
    let buffer = '';
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 64 * 1024) return finish('unavailable');
      let at: number;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        let msg: { type?: unknown; outcome?: unknown };
        try {
          msg = JSON.parse(line) as typeof msg;
        } catch {
          return finish('unavailable');
        }
        if (msg.type === 'waiting' && !openedDone) {
          openedDone = true;
          settleOpened('waiting');
          backstop = setTimeout(() => finish('timeout'), opts.maxWaitMs ?? 31 * 60_000);
        } else if (msg.type === 'answer') {
          finish(ANSWERS.has(msg.outcome as HumanCheckAnswer) ? (msg.outcome as HumanCheckAnswer) : 'skip');
        }
      }
    });
    /* The daemon went away: before a card, nobody was asked; after one, nobody can answer it. */
    socket.on('close', () => finish(openedDone ? 'timeout' : 'unavailable'));
    socket.on('error', () => finish(openedDone ? 'timeout' : 'unavailable'));

    return {
      opened,
      answered,
      cancel: () => {
        clearTimeout(connectTimer);
        /* Closing the socket is the cancel: the daemon takes the card down when it closes. */
        finish('skip');
      },
    };
  };
}

/** The asker for this process, from the environment the daemon set. */
export function askerFromEnv(env: NodeJS.ProcessEnv = process.env): HumanCheckAsker {
  const path = env.HARNESS_CHECK_SOCKET?.trim();
  const token = env.HARNESS_LIVE_TOKEN?.trim();
  const botId = env.HARNESS_BOT_ID?.trim();
  if (!path || !token || !botId) return NOBODY_TO_ASK;
  return socketAsker({ path, token, botId, threadId: env.HARNESS_THREAD_ID?.trim() || undefined });
}
