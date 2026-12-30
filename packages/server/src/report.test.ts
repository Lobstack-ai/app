import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { composeReport, reportProblem, type ReportPayload } from '@harness/core';
import { createLogger, setLogger, silentLogger } from './logger.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { forgetSecretsForRedaction, rememberSecretForRedaction } from './vault.js';
import {
  cleanForReport,
  getPreviousCrash,
  prepareReport,
  readLogTail,
  recordCrash,
  reportUrl,
  sendReport,
  setPreviousCrash,
  takeCrash,
} from './report.js';

/**
 * "Send report", the daemon's half.
 *
 * Three promises, each tested failing as well as passing:
 *
 *   nothing leaves unasked   `report.prepare` reaches no network; only
 *                            `report.send` does, and only one call site in the
 *                            daemon can.
 *   what goes was cleaned    keys, tokens, saved secrets, emails, the home
 *                            folder and credentials in URLs never reach the
 *                            payload, from a fixture log that has all of them.
 *   what goes is what shows  the daemon sends the payload it is handed,
 *                            byte for byte, or refuses it; it never edits.
 *
 * The fixture's secrets are assembled here rather than written in the file,
 * so the repository does not contain anything a secret scanner would stop.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const HOME = '/Users/dana';

const SECRETS = {
  LOBSTACK_KEY: `lsk_live_${'Ab3dEf7h'}${'k'.repeat(40)}`,
  GITHUB_TOKEN: `ghp_${'R'.repeat(36)}`,
  GIT_PASSWORD: `gho_${'Z9'.repeat(18)}`,
  SLACK_TOKEN: `xoxb-${'1234567890'}-${'abcdefghij'}`,
  STRIPE_KEY: `sk_${'live'}_${'q'.repeat(24)}`,
  OPENAI_KEY: `sk-${'proj'}${'X'.repeat(40)}`,
  QUERY_KEY: `qk${'7'.repeat(20)}`,
  NOTION_TOKEN: `ntn_${'n'.repeat(30)}`,
  VAULT_SECRET: 'correct-horse-battery-staple',
  DB_PASSWORD: 'hunter2hunter2',
  JWT: `eyJ${'a'.repeat(20)}.${'b'.repeat(20)}.${'c'.repeat(20)}`,
} as const;

function fixtureLog(home = HOME): string {
  let text = readFileSync(join(HERE, '__fixtures__', 'report-daemon.log'), 'utf8');
  text = text.replaceAll('{{HOME}}', home);
  for (const [k, v] of Object.entries(SECRETS)) text = text.replaceAll(`{{${k}}}`, v);
  return text;
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'harness-report-'));
  rememberSecretForRedaction(SECRETS.VAULT_SECRET);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  forgetSecretsForRedaction();
  setPreviousCrash(null);
  setLogger(silentLogger);
  vi.restoreAllMocks();
});

function writeLog(text: string): string {
  const file = join(dir, 'daemon.log');
  writeFileSync(file, text);
  return file;
}

describe('redaction, over a fixture log with one of everything', () => {
  it('removes every secret, address and home path, and keeps the useful part', () => {
    const file = writeLog(fixtureLog());
    const base = prepareReport(
      { kind: 'run', what: 'A run failed', message: `401 from ${SECRETS.GITHUB_TOKEN}` },
      { daemonVersion: '0.9.2', engine: 'lobstack', logFile: file, home: HOME },
    );
    const text = [base.message, base.stack ?? '', ...base.log].join('\n');

    for (const [name, secret] of Object.entries(SECRETS)) {
      expect(text, `${name} reached the report`).not.toContain(secret);
    }
    expect(text).not.toContain('dana.whitfield@northwind.com');
    expect(text).not.toContain('/Users/dana');
    expect(text).not.toContain('C:\\\\Users\\\\dana');
    expect(text).not.toContain('admin:');

    // What makes it worth reading survives.
    expect(text).toContain('~/code/northwind/.env');
    expect(text).toContain('~/Library/Application Support/agent-harness');
    expect(text).toContain('https://[redacted]@github.com/northwind/api.git');
    expect(text).toContain('postgres://[redacted]@db.northwind.internal:5432/app');
    expect(text).toContain('git@github.com:northwind/api.git');
    expect(text).toContain('[email]');
    expect(text).toContain('page=2');
    expect(text).toContain('"status":"failed"');
    expect(base.log).toHaveLength(17);
  });

  it('is idempotent, which is what lets the daemon check a payload by cleaning it again', () => {
    const once = cleanForReport(fixtureLog(), HOME);
    expect(cleanForReport(once, HOME)).toBe(once);
  });

  it('catches a home folder it was not told about, on every platform shape', () => {
    const text = 'at /home/sam/app.js and /Users/lee/x and C:\\Users\\kim\\y and file:///Users/lee/z';
    const out = cleanForReport(text, null);
    expect(out).toBe('at ~/app.js and ~/x and ~\\y and file://~/z');
  });

  it('reports the engine by name and nothing else about it', () => {
    const base = prepareReport(
      { kind: 'other', what: 'Report', message: '' },
      { daemonVersion: '0.9.2', engine: 'lobstack', logFile: null, home: HOME },
    );
    expect(base.engine).toBe('lobstack');
    expect(base.os).toMatch(/^\S+ \S+ \S+$/);
    expect(base.log).toEqual([]);
    expect(base.logNote).toMatch(/turned off/);
  });
});

describe('the log tail', () => {
  it('takes the last two hundred lines, topping up from the rotated file', () => {
    writeFileSync(join(dir, 'daemon.1.log'), Array.from({ length: 300 }, (_, i) => `old ${i}`).join('\n') + '\n');
    const file = writeLog(Array.from({ length: 50 }, (_, i) => `new ${i}`).join('\n') + '\n');
    const tail = readLogTail(file, 200);
    expect(tail).toHaveLength(200);
    expect(tail[0]).toBe('old 150');
    expect(tail.at(-1)).toBe('new 49');
  });

  it('reads only the end of a large file and drops the half line at the cut', () => {
    const line = 'x'.repeat(999);
    const file = writeLog(Array.from({ length: 2_000 }, (_, i) => `${i} ${line}`).join('\n') + '\n');
    const tail = readLogTail(file, 200);
    expect(tail).toHaveLength(200);
    expect(tail.at(-1)?.startsWith('1999 ')).toBe(true);
  });
});

/* ------------------------------------------------------------------ */

function payloadFrom(file: string, note = '', contact = ''): ReportPayload {
  const base = prepareReport(
    { kind: 'run', what: 'A run failed', message: 'stripe: 401' },
    { daemonVersion: '0.9.2', engine: 'lobstack', logFile: file, home: HOME },
  );
  return composeReport(base, { note, contact });
}

function spyFetch(response: Response | (() => Response) = Response.json({ id: '5f0c2a1e-7b3d-4c8e-9a61-2d4e8f1b3c70' })) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return typeof response === 'function' ? response() : response.clone();
  }) as typeof fetch;
  return { calls, fn };
}

describe('sending', () => {
  const URL = 'https://www.lobstack.ai/api/reports';

  it('posts the payload it was handed, byte for byte, and returns the reference', async () => {
    const payload = payloadFrom(writeLog(fixtureLog()), 'Asked it to refund an order.', 'dana@example.com');
    const f = spyFetch();
    const out = await sendReport(payload, { url: URL, daemonVersion: '0.9.2', fetch: f.fn, home: HOME });

    expect(out).toEqual({ id: '5f0c2a1e-7b3d-4c8e-9a61-2d4e8f1b3c70' });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe(URL);
    expect(f.calls[0]!.init.method).toBe('POST');
    expect(f.calls[0]!.init.body).toBe(JSON.stringify(payload));
    expect(f.calls[0]!.init.redirect).toBe('error');
    // The address the person typed goes, because they typed it for this.
    expect(JSON.parse(String(f.calls[0]!.init.body)).contact).toBe('dana@example.com');
  });

  it('refuses, and sends nothing, when the note holds a secret the vault knows', async () => {
    const payload = payloadFrom(writeLog('one line\n'), `my password is ${SECRETS.VAULT_SECRET}`);
    const f = spyFetch();
    await expect(sendReport(payload, { url: URL, daemonVersion: '0.9.2', fetch: f.fn, home: HOME })).rejects.toThrow(
      /Take it out of your note/,
    );
    expect(f.calls).toHaveLength(0);
  });

  it('refuses a payload that was edited after it was composed, rather than cleaning it', async () => {
    const payload = payloadFrom(writeLog('one line\n'));
    const f = spyFetch();
    const tampered = { ...payload, body: `${payload.body}\n${SECRETS.GITHUB_TOKEN}` };
    await expect(sendReport(tampered, { url: URL, daemonVersion: '0.9.2', fetch: f.fn, home: HOME })).rejects.toThrow();
    const hidden = { ...payload, engine: 'byok' };
    await expect(sendReport(hidden, { url: URL, daemonVersion: '0.9.2', fetch: f.fn, home: HOME })).rejects.toThrow(
      /does not show/,
    );
    const extra = { ...payload, hostname: 'danas-mbp' } as unknown as ReportPayload;
    await expect(sendReport(extra, { url: URL, daemonVersion: '0.9.2', fetch: f.fn, home: HOME })).rejects.toThrow(
      /unexpected fields/,
    );
    expect(f.calls).toHaveLength(0);
  });

  it('says so plainly when it fails, and does not retry', async () => {
    const payload = payloadFrom(writeLog('one line\n'));
    const limited = spyFetch(() => new Response('slow down', { status: 429 }));
    await expect(sendReport(payload, { url: URL, daemonVersion: '0.9.2', fetch: limited.fn, home: HOME })).rejects.toThrow(
      /Too many reports/,
    );
    expect(limited.calls).toHaveLength(1);

    const down = spyFetch(() => new Response('nope', { status: 503 }));
    await expect(sendReport(payload, { url: URL, daemonVersion: '0.9.2', fetch: down.fn, home: HOME })).rejects.toThrow(
      /did not accept the report \(HTTP 503\)/,
    );

    const offline = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await expect(sendReport(payload, { url: URL, daemonVersion: '0.9.2', fetch: offline, home: HOME })).rejects.toThrow(
      /^Could not reach www\.lobstack\.ai \(fetch failed\)\.$/,
    );

    const noId = spyFetch(() => Response.json({ ok: true }));
    await expect(sendReport(payload, { url: URL, daemonVersion: '0.9.2', fetch: noId.fn, home: HOME })).rejects.toThrow(
      /not with a reference/,
    );
  });

  it('has nowhere to send in a build without an address, and says to copy', async () => {
    const payload = payloadFrom(writeLog('one line\n'));
    await expect(sendReport(payload, { url: null, daemonVersion: '0.9.2' })).rejects.toThrow(/Copy it instead/);
  });

  it('takes an https address, or plain http only on this machine', () => {
    expect(reportUrl('https://www.lobstack.ai/api/reports', '')).toBe('https://www.lobstack.ai/api/reports');
    expect(reportUrl(null, 'http://127.0.0.1:3000/api/reports')).toBe('http://127.0.0.1:3000/api/reports');
    expect(reportUrl('https://www.lobstack.ai/api/reports', 'http://evil.example/api/reports')).toBeNull();
  });
});

/* ------------------------------------------------------------------ */

describe('through the protocol', () => {
  function deps(fetchFn: typeof fetch, reportUrlValue: string | null = 'https://www.lobstack.ai/api/reports'): RpcDeps {
    return {
      daemonVersion: '0.9.2',
      runtime: { engine: 'lobstack' },
      config: { product: { reportUrl: reportUrlValue } },
      reportFetch: fetchFn,
    } as unknown as RpcDeps;
  }

  it('prepare reaches no network at all; send is the only call that does', async () => {
    setLogger(createLogger({ dir, level: 'info', console: false }));
    writeFileSync(join(dir, 'daemon.log'), fixtureLog(homedir()));
    const injected = spyFetch();
    const global = vi.spyOn(globalThis, 'fetch');

    const prepared = (await dispatch(
      'report.prepare',
      { kind: 'run', what: 'A run failed', message: 'boom' },
      deps(injected.fn),
    )) as { base: Parameters<typeof composeReport>[0]; canSend: boolean };

    expect(prepared.canSend).toBe(true);
    expect(injected.calls).toHaveLength(0);
    expect(global).not.toHaveBeenCalled();
    // Cleaned against THIS machine's home folder, whatever it is.
    expect(prepared.base.log.join('\n')).not.toContain(homedir());

    const payload = composeReport(prepared.base, { note: 'n' });
    const sent = await dispatch('report.send', { payload }, deps(injected.fn));
    expect(sent).toEqual({ id: '5f0c2a1e-7b3d-4c8e-9a61-2d4e8f1b3c70' });
    expect(injected.calls).toHaveLength(1);
    expect(global).not.toHaveBeenCalled();
  });

  it('says a build with no address cannot send, so the dialog offers Copy only', async () => {
    const prepared = (await dispatch('report.prepare', { kind: 'other', what: 'x', message: '' }, deps(spyFetch().fn, null))) as {
      canSend: boolean;
    };
    expect(prepared.canSend).toBe(false);
  });

  it('refuses a context with no kind', async () => {
    await expect(dispatch('report.prepare', { what: 'x', message: '' }, deps(spyFetch().fn))).rejects.toThrow(/kind/);
  });

  /*
   * The wiring assertion (lessons 28): a unit test cannot see a second caller.
   * `sendReport` must have exactly one call site in the daemon, the
   * `report.send` handler, and nothing else in the daemon may post to the
   * report address.
   */
  it('has exactly one way out: the report.send handler', () => {
    const src = join(HERE);
    const callers: string[] = [];
    for (const name of readdirSync(src)) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue;
      const text = readFileSync(join(src, name), 'utf8');
      const count = (text.match(/\bsendReport\(/g) ?? []).length;
      if (name === 'report.ts') {
        expect(count, 'report.ts should only define sendReport').toBe(1);
      } else if (count) {
        callers.push(`${name}:${count}`);
      }
      if (name !== 'report.ts' && name !== 'config.ts') expect(text).not.toMatch(/api\/reports/);
    }
    expect(callers).toEqual(['rpc.ts:1']);
    const rpc = readFileSync(join(src, 'rpc.ts'), 'utf8');
    const handler = rpc.slice(rpc.indexOf("'report.send':"), rpc.indexOf("'report.dismissCrash':"));
    expect(handler).toContain('sendReport(');
  });
});

/* ------------------------------------------------------------------ */

describe('the crash from last time', () => {
  it('is written cleaned, read once, and offered until dismissed', async () => {
    recordCrash(dir, new Error(`boom with ${SECRETS.GITHUB_TOKEN} in ${homedir()}/x`));
    const crash = takeCrash(dir);
    expect(crash?.message).toMatch(/^Error: boom with gh\?_\[redacted\] in ~\/x$/);
    expect(existsSync(join(dir, 'last-crash.json'))).toBe(false);
    expect(takeCrash(dir)).toBeNull();

    setPreviousCrash(crash);
    expect(getPreviousCrash()).toEqual(crash);
    await dispatch('report.dismissCrash', {}, {} as RpcDeps);
    expect(getPreviousCrash()).toBeNull();
  });

  it('fills a daemon report from the recorded crash when the window has no message', async () => {
    setPreviousCrash({ at: '2026-09-29T10:00:00.000Z', message: 'Error: out of memory', stack: 'at x (~/y.js:1:1)' });
    const prepared = (await dispatch(
      'report.prepare',
      { kind: 'daemon', what: 'Lobstack stopped unexpectedly', message: '' },
      { daemonVersion: '0.9.2', runtime: { engine: 'copilot' }, config: { product: { reportUrl: null } } } as unknown as RpcDeps,
    )) as { base: { message: string; stack: string | null } };
    expect(prepared.base.message).toBe('Error: out of memory');
    expect(prepared.base.stack).toBe('at x (~/y.js:1:1)');
  });

  it('never throws from inside the crash handler', () => {
    // A "folder" that is a file: every write under it fails.
    writeFileSync(join(dir, 'a-file'), '');
    expect(() => recordCrash(join(dir, 'a-file', 'logs'), new Error('x'))).not.toThrow();
    expect(() => recordCrash(null, 'a string')).not.toThrow();
  });
});

describe('the payload a real preparation produces', () => {
  it('passes the check the site and the daemon both make', () => {
    const payload = payloadFrom(writeLog(fixtureLog()), 'note', 'dana@example.com');
    expect(reportProblem(payload)).toBeNull();
    expect(Object.keys(payload).sort()).toEqual(['appVersion', 'body', 'contact', 'engine', 'kind', 'message', 'os', 'v']);
  });
});
