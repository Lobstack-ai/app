import { appendFileSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { redact } from './vault.js';

/**
 * Where a problem on somebody else's machine goes.
 *
 * Before this the daemon wrote to stdout, and the desktop shell swallows stdout
 * into a console nobody opens. When the app misbehaved on a stranger's machine
 * there was nothing for them to send and no way for us to find out it had
 * happened -- the honest instruction in START-HERE.md was "run the web script
 * instead and read the error there", which is a fine thing to tell yourself and
 * no help at all to a user.
 *
 * Deliberately small. No dependency, no transports, no log levels nobody uses.
 * It writes JSON lines to a file the user can find, and it rotates so a
 * long-running workspace does not quietly fill a disk.
 *
 * What it does NOT do is as important:
 *
 *   - It never writes message bodies, instructions, memory or tool arguments.
 *     A log people are asked to email is not a place for the contents of their
 *     work. Call sites pass what happened, not what was said.
 *   - Every string is passed through the vault's redactor on the way out, so a
 *     connector secret that reaches a log line by accident does not reach the
 *     disk. That is a backstop, not permission to log secrets.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Keep this many rotated files. Roughly a fortnight of ordinary use. */
const KEEP = 5;
const MAX_BYTES = 2 * 1024 * 1024;

export interface Logger {
  debug(scope: string, message: string, fields?: Record<string, unknown>): void;
  info(scope: string, message: string, fields?: Record<string, unknown>): void;
  warn(scope: string, message: string, fields?: Record<string, unknown>): void;
  error(scope: string, message: string, fields?: Record<string, unknown>): void;
  /** The directory Settings offers to reveal. Null when logging to console only. */
  readonly dir: string | null;
  readonly file: string | null;
}

export interface LoggerOptions {
  /** Where to write. Null means console only -- tests, and `--log-level=off`. */
  dir: string | null;
  level: LogLevel | 'off';
  /** Also mirror to stdout. True in development, false under the desktop shell. */
  console: boolean;
}

/**
 * Flatten a value to something safe to serialise.
 *
 * Errors carry a stack that is worth keeping and a `cause` chain that is worth
 * following; everything else is stringified rather than walked, because a log
 * line should never be the thing that serialises a whole object graph.
 */
function safe(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redact(value.message),
      stack: value.stack ? redact(value.stack) : undefined,
      cause: depth < 3 && value.cause ? safe(value.cause, depth + 1) : undefined,
    };
  }
  switch (typeof value) {
    case 'string':
      return redact(value);
    case 'number':
    case 'boolean':
      return value;
    default:
      try {
        return redact(JSON.stringify(value) ?? String(value));
      } catch {
        return '[unserialisable]';
      }
  }
}

function rotate(file: string, dir: string): void {
  try {
    if (statSync(file).size < MAX_BYTES) return;
  } catch {
    return; // no file yet
  }
  // daemon.log -> daemon.1.log, shifting the rest along and dropping the last.
  for (let i = KEEP - 1; i >= 1; i -= 1) {
    const from = join(dir, i === 1 ? 'daemon.log' : `daemon.${i - 1}.log`);
    const to = join(dir, `daemon.${i}.log`);
    try {
      rmSync(to, { force: true });
      renameSync(from, to);
    } catch {
      // A file that is not there yet is the normal case, not a failure.
    }
  }
}

export function createLogger(options: LoggerOptions): Logger {
  const threshold = options.level === 'off' ? Infinity : ORDER[options.level];
  let dir: string | null = null;
  let file: string | null = null;

  if (options.dir && options.level !== 'off') {
    try {
      mkdirSync(options.dir, { recursive: true });
      dir = options.dir;
      file = join(dir, 'daemon.log');
    } catch (err) {
      // A log that cannot be written must not stop the daemon starting. Say so
      // once, on the console, and carry on.
      console.warn(`[log] cannot write to ${options.dir}: ${(err as Error).message}`);
    }
  }

  const write = (
    level: LogLevel,
    scope: string,
    message: string,
    fields?: Record<string, unknown>,
  ): void => {
    if (ORDER[level] < threshold) return;

    const entry: Record<string, unknown> = {
      t: new Date().toISOString(),
      level,
      scope,
      msg: redact(message),
    };
    if (fields) {
      for (const [key, value] of Object.entries(fields)) entry[key] = safe(value);
    }

    if (options.console) {
      const line = `[${scope}] ${message}`;
      if (level === 'error') console.error(line, fields ?? '');
      else if (level === 'warn') console.warn(line, fields ?? '');
      else console.log(line);
    }

    if (!file || !dir) return;
    try {
      rotate(file, dir);
      appendFileSync(file, `${JSON.stringify(entry)}\n`);
    } catch {
      // Logging must never be the reason a request fails.
    }
  };

  return {
    debug: (s, m, f) => write('debug', s, m, f),
    info: (s, m, f) => write('info', s, m, f),
    warn: (s, m, f) => write('warn', s, m, f),
    error: (s, m, f) => write('error', s, m, f),
    get dir() {
      return dir;
    },
    get file() {
      return file;
    },
  };
}

/** A logger that goes nowhere. For tests, and for `createStore` in a fixture. */
export const silentLogger: Logger = createLogger({ dir: null, level: 'off', console: false });

/**
 * The process-wide logger.
 *
 * A singleton because the alternative is threading a logger through every
 * constructor in the daemon for the sake of fifteen call sites, and because a
 * log file is a property of the process rather than of any object in it. Set
 * once at boot; reads before that go to the console, which is where they went
 * before this file existed.
 */
let current: Logger = createLogger({ dir: null, level: 'info', console: true });

export function setLogger(logger: Logger): void {
  current = logger;
}

export function log(): Logger {
  return current;
}

/** The rotated files, newest first, for a "reveal logs" affordance. */
export function logFiles(dir: string | null): string[] {
  if (!dir) return [];
  try {
    return readdirSync(dir)
      .filter((n) => n.startsWith('daemon') && n.endsWith('.log'))
      .sort();
  } catch {
    return [];
  }
}
