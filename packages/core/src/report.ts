/**
 * "Send report": what a report is, how it is cleaned, and how it reads.
 *
 * THE PROMISE THIS FILE KEEPS
 *
 * Nothing leaves the computer unless the person says yes: a report they read
 * first, and the one install-to-first-answer number if they agree to it
 * (firstAnswer.ts). No telemetry and no crash reports on their own. A report leaves
 * the computer only when a person presses Send, after reading the exact text
 * that goes. So there is one function, `composeReport`, that produces BOTH the
 * text on screen and the payload on the wire, and every field in the payload
 * is also written, word for word, in the body the person reads. There is no
 * second rendering to drift out of step with the first, and no field the
 * dialog does not show.
 *
 * Pure and shared: the window composes the report as the person types, and the
 * daemon checks what it is handed before sending it. Neither side needs the
 * other's copy of the rules.
 *
 * WHAT IS CLEANED
 *
 * `redactForReport` is the second pass. The daemon runs the vault's redactor
 * first (every secret it has stored, plus the token shapes in vault.ts), then
 * this, which adds what a log line about somebody's machine gives away and a
 * secret scanner does not look for: email addresses, the home folder (and so
 * the username), and credentials written into a URL.
 *
 * No lookbehind in any pattern here. This module loads in the window, and a
 * WebKit older than Safari 16.4 refuses a lookbehind at parse time -- which
 * would take down the whole app, not only this feature.
 */

/** Where the report came from, which is also what the site groups by. */
export type ReportKind = 'run' | 'daemon' | 'connector' | 'update' | 'screen' | 'other';

export const REPORT_KINDS: readonly ReportKind[] = ['run', 'daemon', 'connector', 'update', 'screen', 'other'];

/** What the place with the button knows about the failure. */
export interface ReportContext {
  kind: ReportKind;
  /** One plain line: "A run failed", "The update did not install". */
  what: string;
  /** The error message as the app showed it. */
  message: string;
  /** A stack, or the tail of what a process printed, when there is one. */
  stack?: string | null;
}

/**
 * Everything the daemon gathers, already cleaned. The window adds the two
 * things only the person can: a note, and an address to reply to.
 */
export interface ReportBase {
  appVersion: string;
  /** Platform, release and architecture: "darwin 24.1.0 arm64". */
  os: string;
  /** The engine's NAME. Never a key, a base URL or an account. */
  engine: string;
  kind: ReportKind;
  what: string;
  message: string;
  stack: string | null;
  /** The daemon log's last lines, cleaned. Oldest first. */
  log: string[];
  /** Why there is no log, when there is none. Said in the body rather than left blank. */
  logNote?: string;
}

/** What goes over the wire. `body` is exactly the text the dialog shows. */
export interface ReportPayload {
  v: 1;
  appVersion: string;
  os: string;
  engine: string;
  kind: ReportKind;
  message: string;
  body: string;
  /** Empty unless the person typed one. */
  contact: string | null;
}

/** The site refuses anything larger. Composing trims the log to fit under it. */
export const REPORT_MAX_BYTES = 64 * 1024;
/** How much of the daemon log a report carries. */
export const REPORT_LOG_LINES = 200;
export const REPORT_NOTE_MAX = 2_000;
export const REPORT_MESSAGE_MAX = 2_000;
export const REPORT_STACK_MAX = 8_000;
const CONTACT_MAX = 320;

/* ------------------------------------------------------------------ */
/* Cleaning                                                            */
/* ------------------------------------------------------------------ */

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Key and token shapes, as a backstop to the vault's list.
 *
 * Deliberately overlapping with `SECRET_PATTERNS` in the daemon's vault.ts:
 * this copy also runs in the window, over the note, where the vault is not.
 * Lobstack's own keys and Stripe's are here and were not there.
 */
const KEY_PATTERNS: Array<[RegExp, string]> = [
  [/\blsk_(live|test)_[A-Za-z0-9_-]{8,}/g, 'lsk_$1_[redacted]'],
  [/\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, 'gh?_[redacted]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, 'github_pat_[redacted]'],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/g, 'sk-[redacted]'],
  [/\b(sk|rk|pk|whsec)_(live|test)_[A-Za-z0-9]{10,}\b/g, '$1_$2_[redacted]'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, 'xox?-[redacted]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'AKIA[redacted]'],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, 'AIza[redacted]'],
  [/\bglpat-[A-Za-z0-9_-]{16,}\b/g, 'glpat-[redacted]'],
  [/\bnpm_[A-Za-z0-9]{30,}\b/g, 'npm_[redacted]'],
  [/\bey[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[redacted jwt]'],
  [/\b(Bearer|Basic|Bot|token)\s+[A-Za-z0-9._~+/=-]{16,}/g, '$1 [redacted]'],
  // "apiKey": "…", "password":"…" -- in JSON log lines, quoted either way.
  [
    /("(?:password|passwd|secret|token|access_token|refresh_token|api[_-]?key|apikey|authorization|client_secret)"\s*:\s*")([^"]{4,})(")/gi,
    '$1[redacted]$3',
  ],
  // ?api_key=…&token=… in a URL.
  [
    /([?&](?:api[_-]?key|apikey|key|token|access_token|secret|password|sig|signature|code|client_secret)=)[^&\s"'#]+/gi,
    '$1[redacted]',
  ],
  // KEY=value in an environment dump.
  [/\b([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)=)[^\s"']+/g, '$1[redacted]'],
];

/** https://user:pass@host → https://[redacted]@host. Runs before the email rule. */
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@"'<>]+@/gi;

/**
 * An address. `git@` is left alone: it is the SSH user every Git host uses,
 * not a person, and a report about a failed push is useless without the host.
 */
const EMAIL = /([A-Za-z0-9._%+-]+)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b/g;

/**
 * Anybody's home folder, when the exact one is not known (the window has no
 * way to ask) or is not the one in the text (a log written under another user).
 * The leading group stands in for a lookbehind; see the header.
 */
const HOME_PATTERNS: Array<[RegExp, string]> = [
  // `~` and `/` may not precede it, so `~/home/x` (a folder called home inside
  // the home folder) is left alone the second time round. file:// has its own.
  [/(file:\/\/)\/(?:home|Users)\/[^/\s"'\\:]+/g, '$1~'],
  [/(^|[^A-Za-z0-9._~/-])\/(?:home|Users)\/[^/\s"'\\:]+/g, '$1~'],
  [/\b[A-Za-z]:(\\{1,2}|\/)(?:Users|Documents and Settings)(?:\\{1,2}|\/)[^\\/\s"':]+/gi, '~'],
];

export interface ReportRedaction {
  /** This computer's home folder, when the caller knows it (the daemon does). */
  home?: string | null;
}

/**
 * Clean one piece of text for a report.
 *
 * Idempotent: cleaning cleaned text changes nothing. The daemon relies on that
 * to check a payload it is handed -- if cleaning it again would change it,
 * something in it was never cleaned, and it is refused rather than sent.
 */
export function redactForReport(text: string, opts: ReportRedaction = {}): string {
  if (!text) return text;
  let out = text;

  for (const [pattern, replacement] of KEY_PATTERNS) out = out.replace(pattern, replacement);
  out = out.replace(URL_CREDENTIALS, '$1[redacted]@');
  out = out.replace(EMAIL, (whole, local: string) => (local.toLowerCase() === 'git' ? whole : '[email]'));

  const home = (opts.home ?? '').replace(/[\\/]+$/, '');
  // Too short to be a home folder is too likely to be a word. `/` or `C:` as
  // a home would turn every path into ~.
  if (home.length >= 4) {
    const forms = new Set([home, home.replace(/\\/g, '\\\\'), home.replace(/\\/g, '/')]);
    for (const form of forms) {
      out = out.replace(new RegExp(`${escapeForRegExp(form)}(?=$|[\\\\/\\s"':,)\\]])`, 'g'), '~');
    }
  }
  for (const [pattern, replacement] of HOME_PATTERNS) out = out.replace(pattern, replacement);

  return out;
}

/* ------------------------------------------------------------------ */
/* Composing                                                           */
/* ------------------------------------------------------------------ */

const encoder = new TextEncoder();
const bytes = (s: string): number => encoder.encode(s).length;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n… (cut to ${max} characters)` : text;
}

/** A plausible address, or null. Nothing is sent to it; it is only shown to Lobstack. */
export function cleanContact(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!value || value.length > CONTACT_MAX) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : null;
}

function renderBody(base: ReportBase, note: string, contact: string | null, log: string[], dropped: number): string {
  const lines = [
    'Lobstack report',
    `App version: ${base.appVersion}`,
    `System: ${base.os}`,
    `Engine: ${base.engine}`,
    `Kind: ${base.kind}`,
    `What failed: ${base.what}`,
    `Reply to: ${contact ?? '(none)'}`,
    '',
    '— Error —',
    base.message || '(no message)',
    '',
    '— Stack —',
    base.stack || '(none)',
    '',
    '— What they were doing —',
    note || '(not given)',
    '',
    `— Daemon log, last ${log.length} line${log.length === 1 ? '' : 's'} —`,
  ];
  if (dropped > 0) lines.push(`(${dropped} older line${dropped === 1 ? '' : 's'} left out to keep the report under 64 KB)`);
  if (log.length === 0) lines.push(base.logNote ?? '(no log)');
  lines.push(...log);
  return lines.join('\n');
}

/**
 * The report, exactly as it will be sent.
 *
 * The note is cleaned here, as the person types, so the dialog shows the
 * cleaned note -- what they see is what goes. The reply-to address is the one
 * thing that is NOT cleaned: they typed it into a box labelled for it.
 *
 * Oversize reports lose log lines from the oldest end until they fit, and the
 * body says how many went.
 */
export function composeReport(
  base: ReportBase,
  input: { note?: string | null; contact?: string | null } = {},
): ReportPayload {
  const note = redactForReport(clip((input.note ?? '').trim(), REPORT_NOTE_MAX));
  const contact = cleanContact(input.contact);
  const cleanBase: ReportBase = {
    ...base,
    what: oneLine(base.what, 200),
    message: clip(base.message.trim(), REPORT_MESSAGE_MAX),
    stack: base.stack ? clip(base.stack.trim(), REPORT_STACK_MAX) : null,
  };

  let log = base.log.slice(-REPORT_LOG_LINES);
  let dropped = base.log.length - log.length;
  const build = (): ReportPayload => ({
    v: 1,
    appVersion: oneLine(base.appVersion, 40),
    os: oneLine(base.os, 80),
    engine: oneLine(base.engine, 40),
    kind: base.kind,
    message: oneLine(cleanBase.message, 500),
    body: renderBody(
      { ...cleanBase, appVersion: oneLine(base.appVersion, 40), os: oneLine(base.os, 80), engine: oneLine(base.engine, 40) },
      note,
      contact,
      log,
      dropped,
    ),
    contact,
  });

  let payload = build();
  // Headroom for the JSON around the body, which escapes newlines and quotes.
  while (bytes(JSON.stringify(payload)) > REPORT_MAX_BYTES && log.length > 0) {
    const cut = Math.max(1, Math.ceil(log.length / 10));
    log = log.slice(cut);
    dropped += cut;
    payload = build();
  }
  return payload;
}

function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/**
 * Why a payload may not be sent, or null when it may.
 *
 * The daemon asks this of whatever the window hands it. The site asks its own
 * copy of the same questions, because it cannot trust either of them.
 */
export function reportProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object') return 'The report is empty.';
  const p = value as Record<string, unknown>;
  const keys = Object.keys(p).sort().join(',');
  if (keys !== 'appVersion,body,contact,engine,kind,message,os,v') return 'The report has unexpected fields.';
  if (p['v'] !== 1) return 'The report is in a format this version does not know.';
  for (const k of ['appVersion', 'os', 'engine', 'message', 'body'] as const) {
    if (typeof p[k] !== 'string') return `The report's ${k} is missing.`;
  }
  if (!REPORT_KINDS.includes(p['kind'] as ReportKind)) return 'The report does not say what kind it is.';
  if (p['contact'] !== null && cleanContact(p['contact'] as string) !== p['contact']) {
    return 'The reply-to address does not look like an email address.';
  }
  const body = p['body'] as string;
  if (!body.trim()) return 'The report is empty.';
  if (bytes(JSON.stringify(p)) > REPORT_MAX_BYTES) return 'The report is larger than 64 KB.';
  // Every field sent is also in the text the person read. See the header.
  const shown = [
    `App version: ${p['appVersion'] as string}`,
    `System: ${p['os'] as string}`,
    `Engine: ${p['engine'] as string}`,
    `Kind: ${p['kind'] as string}`,
    `Reply to: ${(p['contact'] as string | null) ?? '(none)'}`,
  ];
  for (const line of shown) {
    if (!body.includes(line)) return 'The report sends something its text does not show.';
  }
  const message = p['message'] as string;
  if (message && !body.replace(/\s+/g, ' ').includes(message.replace(/…$/, ''))) {
    return 'The report sends something its text does not show.';
  }
  return null;
}
