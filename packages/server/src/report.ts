import { closeSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, release } from 'node:os';
import { join } from 'node:path';
import {
  REPORT_KINDS,
  REPORT_LOG_LINES,
  REPORT_MESSAGE_MAX,
  REPORT_STACK_MAX,
  redactForReport,
  reportProblem,
  type ReportBase,
  type ReportContext,
  type ReportKind,
  type ReportPayload,
} from '@harness/core';
import { redact } from './vault.js';

/**
 * "Send report", the daemon's half.
 *
 * The daemon gathers and cleans; the window composes and shows; the daemon
 * sends what it is handed, unchanged, or refuses it. It is the daemon that
 * sends because it is the process that already makes the app's server-side
 * calls to lobstack.ai (sign-in, the Gateway), so the site needs no CORS rule
 * for a window's origin, and a browser tab pointed at a remote daemon sends
 * through the same path as the desktop app.
 *
 * WHAT THIS NEVER DOES
 *
 *   - Send anything without `report.send`, which only the dialog's Send button
 *     calls. There is no background path, no queue and no retry: a report that
 *     fails to send is gone unless the person copies it.
 *   - Alter a payload. It is cleaned before it is shown, and if cleaning it
 *     again here would change it, it is refused -- what goes is what was read.
 */

/** The report address: the product's, unless an environment override names another. */
export function reportUrl(fromProduct: string | null, env = process.env.HARNESS_REPORT_URL): string | null {
  const raw = (env ?? '').trim();
  if (raw) {
    // https anywhere, or http on this machine for a site under development.
    if (/^https:\/\/[^\s/]+\/\S*$/.test(raw) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/\S*$/.test(raw)) return raw;
    return null;
  }
  return fromProduct;
}

/** Both passes: the vault's (every secret it holds, and token shapes), then the report's own. */
export function cleanForReport(text: string, home: string | null = homedir()): string {
  return redactForReport(redact(text), { home });
}

/**
 * The last `count` lines of the daemon log, oldest first.
 *
 * Reads the end of the file rather than the file: a log is up to 2 MB before
 * it rotates, and a report wants two hundred lines of it. When the current file
 * is short -- it rotated a moment ago -- the previous one tops it up.
 */
export function readLogTail(file: string | null, count = REPORT_LOG_LINES): string[] {
  if (!file) return [];
  const tailOf = (path: string, want: number): string[] => {
    let fd: number | null = null;
    try {
      const size = statSync(path).size;
      const span = Math.min(size, 512 * 1024);
      const buf = Buffer.alloc(span);
      fd = openSync(path, 'r');
      readSync(fd, buf, 0, span, size - span);
      let lines = buf.toString('utf8').split('\n');
      // The first line of a partial read is probably cut in half.
      if (span < size) lines = lines.slice(1);
      return lines.filter((l) => l.trim() !== '').slice(-want);
    } catch {
      return [];
    } finally {
      if (fd !== null) closeSync(fd);
    }
  };
  const current = tailOf(file, count);
  if (current.length >= count) return current;
  const previous = tailOf(file.replace(/daemon\.log$/, 'daemon.1.log'), count - current.length);
  return file.endsWith('daemon.log') ? [...previous, ...current] : current;
}

/** One log line, cut to a readable length. A stack in a log line is the stack field's job. */
function clipLine(line: string): string {
  return line.length > 1_000 ? `${line.slice(0, 1_000)}…` : line;
}

export function systemLine(): string {
  return `${process.platform} ${release()} ${process.arch}`;
}

export interface PrepareDeps {
  daemonVersion: string;
  /** The engine's name. */
  engine: string;
  logFile: string | null;
  /** Injected by tests. Defaults to this user's home folder. */
  home?: string | null;
}

/** Throws on a context the window should never send; anything else is cleaned and kept. */
export function prepareReport(ctx: ReportContext, deps: PrepareDeps): ReportBase {
  if (!ctx || !REPORT_KINDS.includes(ctx.kind)) throw new Error('A report needs a kind.');
  const home = deps.home === undefined ? homedir() : deps.home;
  const clean = (text: string, max: number): string => cleanForReport(String(text ?? '').slice(0, max), home);

  const log = readLogTail(deps.logFile).map((l) => clean(clipLine(l), 1_100));
  return {
    appVersion: deps.daemonVersion,
    os: systemLine(),
    engine: deps.engine || 'unknown',
    kind: ctx.kind as ReportKind,
    what: clean(ctx.what || 'Something went wrong', 200),
    message: clean(ctx.message ?? '', REPORT_MESSAGE_MAX),
    stack: ctx.stack ? clean(ctx.stack, REPORT_STACK_MAX) : null,
    log,
    ...(log.length === 0
      ? { logNote: deps.logFile ? '(the log file is empty or could not be read)' : '(logging to a file is turned off)' }
      : {}),
  };
}

/** A failure a person can read. The dialog shows `message` and offers Copy. */
export class ReportSendError extends Error {}

export interface SendDeps {
  url: string | null;
  daemonVersion: string;
  fetch?: typeof fetch;
  home?: string | null;
  timeoutMs?: number;
}

/**
 * Post the payload, exactly as handed over.
 *
 * `redirect: 'error'`: a redirect would re-post the body to wherever it
 * points, and "wherever it points" is not the address this build was shipped
 * with.
 */
export async function sendReport(payload: ReportPayload, deps: SendDeps): Promise<{ id: string }> {
  if (!deps.url) {
    throw new ReportSendError('This build has nowhere to send reports. Copy it instead.');
  }
  const problem = reportProblem(payload);
  if (problem) throw new ReportSendError(problem);

  /*
   * Cleaned already, in the window, as the person typed. Cleaning it again must
   * change nothing. The reply-to line is set aside first, because an address
   * the person typed into the box for one is meant to go.
   */
  const home = deps.home === undefined ? homedir() : deps.home;
  const withoutContact = payload.body.replace(/^Reply to: .*$/m, 'Reply to: (none)');
  if (cleanForReport(withoutContact, home) !== withoutContact) {
    throw new ReportSendError(
      'Part of the report matches a key, address or secret saved in this app. Take it out of your note and try again.',
    );
  }

  const doFetch = deps.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(deps.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': `lobstack-app/${deps.daemonVersion}`,
      },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000),
    });
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    throw new ReportSendError(`Could not reach ${hostOf(deps.url)} (${redact(why)}).`);
  }

  if (res.status === 429) {
    throw new ReportSendError('Too many reports from this network just now. Wait a minute, or copy it instead.');
  }
  if (!res.ok) {
    throw new ReportSendError(`${hostOf(deps.url)} did not accept the report (HTTP ${res.status}).`);
  }
  let id: unknown;
  try {
    id = ((await res.json()) as { id?: unknown })?.id;
  } catch {
    id = undefined;
  }
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{4,64}$/.test(id)) {
    throw new ReportSendError(`${hostOf(deps.url)} answered, but not with a reference. It may not have been saved.`);
  }
  return { id };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'the report address';
  }
}

/* ------------------------------------------------------------------ */
/* The crash from last time                                            */
/* ------------------------------------------------------------------ */

export interface CrashRecord {
  at: string;
  message: string;
  stack: string | null;
}

const CRASH_FILE = 'last-crash.json';

/**
 * Written on the way down from `uncaughtException`, so the next start can
 * offer to report it. Cleaned before it touches the disk, like the log. Never
 * throws: a crash handler that crashes loses the log line before it too.
 */
export function recordCrash(dir: string | null, err: unknown): void {
  if (!dir) return;
  try {
    const e = err instanceof Error ? err : new Error(String(err));
    const record: CrashRecord = {
      at: new Date().toISOString(),
      message: cleanForReport(`${e.name}: ${e.message}`.slice(0, REPORT_MESSAGE_MAX)),
      stack: e.stack ? cleanForReport(e.stack.slice(0, REPORT_STACK_MAX)) : null,
    };
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, CRASH_FILE), JSON.stringify(record));
  } catch {
    // See above.
  }
}

/**
 * Read last time's crash, once, and remove the file. Held in memory for this
 * run so every window that connects can offer it until it is dismissed; not
 * kept on disk, so one crash is not offered for ever.
 */
export function takeCrash(dir: string | null): CrashRecord | null {
  if (!dir) return null;
  const path = join(dir, CRASH_FILE);
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<CrashRecord>;
    rmSync(path, { force: true });
    if (typeof raw.at !== 'string' || typeof raw.message !== 'string') return null;
    return { at: raw.at, message: raw.message, stack: typeof raw.stack === 'string' ? raw.stack : null };
  } catch {
    try {
      rmSync(path, { force: true });
    } catch {
      /* nothing there */
    }
    return null;
  }
}

let previousCrash: CrashRecord | null = null;

export function setPreviousCrash(crash: CrashRecord | null): void {
  previousCrash = crash;
}

export function getPreviousCrash(): CrashRecord | null {
  return previousCrash;
}
