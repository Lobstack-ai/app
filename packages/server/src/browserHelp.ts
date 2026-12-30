/**
 * A bot asking the person to drive its browser (the canvas update, B2).
 *
 * A login wall, a CAPTCHA, a payment, a page the bot should not decide on:
 * the bot calls `request_help({ reason })` and its run WAITS, right there in
 * the tool call, while every window is told (`browser.help`) and the canvas
 * opens on the browser with the reason. The wait ends one of four ways, each
 * announced as `browser.helpEnded`:
 *
 *   handed_back  the person took over and then handed it back
 *   declined     the person said no (`browser.declineHelp`)
 *   expired      nobody took over within ten minutes
 *   cancelled    the run was stopped, failed or finished meanwhile
 *
 * and the bot is told which, in a sentence it can act on.
 *
 * WHY THE TOOL WAITS rather than ending the turn like `ask_human`: the answer
 * is not words, it is a browser in a new state -- signed in, past the check,
 * paid -- and the bot's very next step depends on it. A turn that ended would
 * need a person to say "done" in the thread as well as hand the browser back.
 *
 * NOBODY WATCHING, NOBODY TO ASK. A scheduled or event run has no person at
 * the screen, so the tool refuses at once and points at `ask_human`, rather
 * than holding the run for ten minutes to learn what was known at the start.
 *
 * Who drives is learned from the live hub (liveBrowser.ts), which is the only
 * path Take Over and Hand Back travel; the desk itself never touches a page.
 */

import type { BrowserHelpRequest, Id, LocalToolSpec, RunStatus } from '@harness/core';
import type { EventBus } from './bus.js';
import type { DriverState } from './liveBrowser.js';
import { redact } from './vault.js';

/** `continued`: the person pressed Continue on a human check (or on a request) without taking over in the pane. */
export type HelpOutcome = 'handed_back' | 'continued' | 'declined' | 'expired' | 'cancelled';

/** How long a bot waits for somebody to take over. */
export const HELP_TTL_MS = 10 * 60_000;
/**
 * How long, in all, once somebody HAS taken over. A sign-in with a code sent
 * by text can outlast ten minutes, and expiring under the person's hands would
 * tell the bot "nobody came" while they were typing. Still a ceiling: a
 * browser taken over and forgotten must not hold a run open for ever.
 */
export const HELP_MAX_MS = 30 * 60_000;

/** What the desk needs of the live hub. */
export interface HelpHost {
  driver(botId: Id): DriverState | null;
  onControl(listener: (botId: Id, state: DriverState) => void): () => void;
}

interface Pending {
  request: BrowserHelpRequest;
  /** The person has taken over since the request was made (or already had it). */
  taken: boolean;
  startedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  finish: (outcome: HelpOutcome, page: DriverState | null) => void;
}

export interface HelpAnswer {
  outcome: HelpOutcome;
  /** Where the browser is, for a hand-back. */
  page: DriverState | null;
}

export class BrowserHelpDesk {
  /** One request per bot: a bot has one browser, and one person can drive it at a time. */
  private readonly pending = new Map<Id, Pending>();
  private readonly ttlMs: number;
  private readonly maxMs: number;

  constructor(
    private readonly bus: Pick<EventBus, 'emit'>,
    private readonly host: HelpHost,
    opts: { ttlMs?: number; maxMs?: number } = {},
  ) {
    this.ttlMs = opts.ttlMs ?? HELP_TTL_MS;
    this.maxMs = Math.max(opts.maxMs ?? HELP_MAX_MS, this.ttlMs);
    host.onControl((botId, state) => {
      const p = this.pending.get(botId);
      if (!p) return;
      if (state.control === 'person') p.taken = true;
      else if (p.taken) p.finish('handed_back', state);
    });
  }

  /** Requests still waiting, oldest first, for a window that opens after one was made. */
  list(): BrowserHelpRequest[] {
    return [...this.pending.values()].map((p) => p.request).sort((a, b) => (a.at < b.at ? -1 : 1));
  }

  /** The person says no. False when that bot is not waiting. */
  decline(botId: Id): boolean {
    const p = this.pending.get(botId);
    if (!p) return false;
    p.finish('declined', null);
    return true;
  }

  /** The person says they did it -- passed the check in the window, or in the pane. False when that bot is not waiting. */
  proceed(botId: Id): boolean {
    const p = this.pending.get(botId);
    if (!p) return false;
    p.finish('continued', this.host.driver(botId));
    return true;
  }

  /** Whether a bot has a request waiting. */
  waiting(botId: Id): boolean {
    return this.pending.has(botId);
  }

  /** The run ended without an answer: stopped, failed, or finished some other way. */
  cancel(runId: Id): boolean {
    for (const p of this.pending.values()) {
      if (p.request.runId === runId) {
        p.finish('cancelled', null);
        return true;
      }
    }
    return false;
  }

  /**
   * Ask, and wait for the answer. Null when this bot is already waiting on
   * another request -- from another conversation, since one run waits on one
   * call -- because two asks for one browser cannot both be answered.
   */
  ask(input: {
    botId: Id;
    runId: Id;
    threadId: Id;
    reason: string;
    kind?: 'help' | 'human_check';
    url?: string;
    host?: string;
  }): Promise<HelpAnswer> | null {
    if (this.pending.has(input.botId)) return null;
    const now = Date.now();
    const request: BrowserHelpRequest = {
      botId: input.botId,
      runId: input.runId,
      threadId: input.threadId,
      reason: input.reason,
      at: new Date(now).toISOString(),
      expiresAt: new Date(now + this.ttlMs).toISOString(),
      ...(input.kind ? { kind: input.kind } : {}),
      ...(input.url ? { url: input.url } : {}),
      ...(input.host ? { host: input.host } : {}),
    };
    return new Promise<HelpAnswer>((resolve) => {
      const p: Pending = {
        request,
        taken: this.host.driver(input.botId)?.control === 'person',
        startedAt: now,
        timer: null,
        finish: (outcome, page) => {
          if (this.pending.get(input.botId) !== p) return; // already answered
          if (p.timer) clearTimeout(p.timer);
          this.pending.delete(input.botId);
          this.bus.emit('browser.helpEnded', { botId: input.botId, runId: input.runId, outcome });
          resolve({ outcome, page });
        },
      };
      const lapse = (): void => {
        /* Somebody is driving: give them until the ceiling rather than pulling the request from under them. */
        const left = p.startedAt + this.maxMs - Date.now();
        if (p.taken && left > 0) p.timer = setTimeout(lapse, left);
        else p.finish('expired', null);
      };
      p.timer = setTimeout(lapse, this.ttlMs);
      this.pending.set(input.botId, p);
      this.bus.emit('browser.help', { request });
    });
  }
}

/* ------------------------------------------------------------------ */
/* The tool                                                            */
/* ------------------------------------------------------------------ */

/** A run in any other state has ended, whatever it ended as (done, failed, blocked, cancelled). */
const GOING: readonly RunStatus[] = ['queued', 'running', 'awaiting_approval'];

/** The longest reason the person is shown. A reason is a sentence, not a report. */
const MAX_REASON = 300;

/** What the bot is told for each ending. Exported so the tests hold the exact words. */
export function helpResult(answer: HelpAnswer): string {
  switch (answer.outcome) {
    case 'continued':
    case 'handed_back': {
      const title = answer.page?.title.trim() || '(no title)';
      const url = answer.page?.url || 'an address the app could not read';
      return (
        `${answer.outcome === 'continued' ? 'The person says it is done.' : 'The person handed the browser back.'} The page is now ${title} at ${url}. ` +
        `Element numbers from before are stale: run browser_find before you act on the page.`
      );
    }
    case 'declined':
      return (
        'The person said no: they will not take over the browser for this. Carry on another way ' +
        'if there is one, or ask them in words with ask_human, then end your turn.'
      );
    case 'expired':
      return (
        'Nobody came to take over the browser in time. Use ask_human to say what you need from ' +
        'the person and why, then end your turn.'
      );
    case 'cancelled':
      return 'The run was stopped before anyone took over the browser.';
  }
}

export const UNATTENDED_HELP =
  'Nobody is watching this run, so nobody can take over the browser. Use ask_human to say what ' +
  'you need from the person and why, then end your turn.';

/**
 * `request_help`, for a session whose bot has a browser (every bot has one).
 *
 * Read-only for the approval machinery: it changes nothing itself, and asking
 * a person whether to ask the person would be a card about a card.
 */
export function buildRequestHelpTool(
  desk: BrowserHelpDesk,
  ctx: {
    bus: Pick<EventBus, 'onAny'>;
    botId: Id;
    threadId: Id;
    /** The run making the call, read at call time: one session serves many runs. */
    runId: () => Id;
    isUnattended: () => boolean;
  },
): LocalToolSpec {
  return {
    name: 'request_help',
    description:
      'Ask the person to take over your browser for a step you must not or cannot do yourself: a ' +
      'sign-in or login wall, a CAPTCHA or "are you human" check, a payment or card details, a ' +
      'two-factor code, or a decision on a page that is theirs to make. The app opens your browser ' +
      'for them with your reason; this call WAITS until they hand it back (then carry on from the ' +
      'page you are told), say no, or nobody comes. Never try to solve a CAPTCHA, guess a ' +
      'password or type payment details instead of calling this.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: {
        reason: {
          type: 'string',
          description:
            'One sentence the person reads: what they need to do, and why you cannot. E.g. "Sign in to ' +
            'Acme so I can download the March invoices."',
        },
      },
      required: ['reason'],
    },
    intentionFor: (args) => String((args as { reason?: unknown } | null)?.reason ?? '').slice(0, MAX_REASON),
    handler: async (args) => {
      const raw = (args as { reason?: unknown } | null)?.reason;
      const reason = redact(typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '').slice(0, MAX_REASON);
      if (!reason) return { ok: false, error: 'Say in one sentence what the person needs to do.' };
      if (ctx.isUnattended()) return { ok: false, error: UNATTENDED_HELP };

      const runId = ctx.runId();
      /* A run stopped mid-wait ends its request, so the canvas does not keep asking for a run that is gone. */
      const stop = ctx.bus.onAny((event, data) => {
        if (event !== 'run.updated') return;
        const run = (data as { run?: { id?: Id; status?: RunStatus } }).run;
        if (run?.id === runId && run.status && !GOING.includes(run.status)) desk.cancel(runId);
      });
      try {
        const waiting = desk.ask({ botId: ctx.botId, runId, threadId: ctx.threadId, reason });
        if (!waiting) {
          return {
            ok: false,
            error:
              'You already asked the person to take over this browser from another conversation, and ' +
              'they have not answered it yet. Use ask_human instead, then end your turn.',
          };
        }
        const answer = await waiting;
        return { ok: answer.outcome === 'handed_back' || answer.outcome === 'continued', outcome: answer.outcome, result: helpResult(answer) };
      } finally {
        stop();
      }
    },
  };
}
