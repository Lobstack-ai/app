import { describe, expect, it } from 'vitest';
import {
  REPORT_MAX_BYTES,
  cleanContact,
  composeReport,
  redactForReport,
  reportProblem,
  type ReportBase,
} from './report.js';

/**
 * The report's shape, and the rule that makes the dialog honest: every field
 * sent is also written in the body the person reads, because both come out of
 * one function.
 */

const BASE: ReportBase = {
  appVersion: '0.9.2',
  os: 'darwin 24.1.0 arm64',
  engine: 'lobstack',
  kind: 'run',
  what: 'A run failed',
  message: 'stripe: 401 restricted key missing rak_read on payouts',
  stack: 'Error: 401\n    at call (~/app/stripe.js:10:3)',
  log: ['{"level":"info","msg":"one"}', '{"level":"error","msg":"two"}'],
};

describe('composeReport', () => {
  it('has exactly the fields the site stores, and nothing else', () => {
    const p = composeReport(BASE);
    expect(Object.keys(p).sort()).toEqual(['appVersion', 'body', 'contact', 'engine', 'kind', 'message', 'os', 'v']);
    expect(p).toMatchObject({
      v: 1,
      appVersion: '0.9.2',
      os: 'darwin 24.1.0 arm64',
      engine: 'lobstack',
      kind: 'run',
      message: BASE.message,
      contact: null,
    });
  });

  it('writes every field it sends into the text the person reads', () => {
    const p = composeReport(BASE, { note: 'Asked it for last month’s payouts.', contact: 'me@example.com' });
    for (const line of [
      'App version: 0.9.2',
      'System: darwin 24.1.0 arm64',
      'Engine: lobstack',
      'Kind: run',
      'What failed: A run failed',
      'Reply to: me@example.com',
      BASE.message,
      'at call (~/app/stripe.js:10:3)',
      'Asked it for last month’s payouts.',
      '{"level":"error","msg":"two"}',
    ]) {
      expect(p.body).toContain(line);
    }
    expect(reportProblem(p)).toBeNull();
  });

  it('leaves the reply-to empty unless one is typed, and drops one that is not an address', () => {
    expect(composeReport(BASE).contact).toBeNull();
    expect(composeReport(BASE).body).toContain('Reply to: (none)');
    expect(composeReport(BASE, { contact: '   ' }).contact).toBeNull();
    expect(composeReport(BASE, { contact: 'not an address' }).contact).toBeNull();
    expect(cleanContact(' me@example.com ')).toBe('me@example.com');
  });

  it('cleans the note as it is typed, so the preview shows what goes', () => {
    const key = `sk-${'A'.repeat(30)}`;
    const p = composeReport(BASE, { note: `I pasted ${key} from /Users/dana/keys.txt and mailed bob@corp.com` });
    expect(p.body).not.toContain(key);
    expect(p.body).not.toContain('/Users/dana');
    expect(p.body).not.toContain('bob@corp.com');
    expect(p.body).toContain('I pasted sk-[redacted] from ~/keys.txt and mailed [email]');
  });

  it('says so when nothing was given, rather than leaving a blank', () => {
    const p = composeReport({ ...BASE, stack: null, log: [], logNote: '(logging to a file is turned off)' });
    expect(p.body).toContain('(not given)');
    expect(p.body).toContain('— Stack —\n(none)');
    expect(p.body).toContain('(logging to a file is turned off)');
  });

  it('stays under 64 KB by dropping the oldest log lines, and says how many', () => {
    const log = Array.from({ length: 200 }, (_, i) => `${i} ${'x'.repeat(900)}`);
    const p = composeReport({ ...BASE, log });
    expect(new TextEncoder().encode(JSON.stringify(p)).length).toBeLessThanOrEqual(REPORT_MAX_BYTES);
    expect(p.body).toMatch(/\(\d+ older lines left out to keep the report under 64 KB\)/);
    expect(p.body).toContain(`199 ${'x'.repeat(900)}`);
    expect(p.body).not.toContain(`\n0 ${'x'.repeat(900)}`);
    expect(reportProblem(p)).toBeNull();
  });

  it('keeps at most the last two hundred log lines', () => {
    const log = Array.from({ length: 250 }, (_, i) => `line ${i}`);
    const p = composeReport({ ...BASE, log });
    expect(p.body).toContain('last 200 lines');
    expect(p.body).toContain('line 249');
    expect(p.body).not.toContain('\nline 49\n');
  });
});

describe('reportProblem', () => {
  const good = composeReport(BASE);

  it('refuses a field the body does not show', () => {
    expect(reportProblem({ ...good, engine: 'byok' })).toMatch(/does not show/);
    expect(reportProblem({ ...good, message: 'something else entirely' })).toMatch(/does not show/);
  });

  it('refuses unknown fields, unknown kinds, and a bad address', () => {
    expect(reportProblem({ ...good, ip: '10.0.0.1' })).toMatch(/unexpected fields/);
    expect(reportProblem({ ...good, kind: 'telemetry' })).toMatch(/kind/);
    expect(reportProblem({ ...good, contact: 'nope' })).toMatch(/email/);
    expect(reportProblem(null)).toMatch(/empty/);
  });

  it('refuses a report over 64 KB', () => {
    const body = `${good.body}\n${'x'.repeat(REPORT_MAX_BYTES)}`;
    expect(reportProblem({ ...good, body })).toMatch(/64 KB/);
  });
});

describe('redactForReport', () => {
  it('is idempotent', () => {
    const text =
      'Bearer abcdefghijklmnopqrstuvwxyz https://u:p@h.io/x ?token=abc a@b.co /home/x/home/y ' +
      `lsk_live_${'k'.repeat(20)} "apiKey":"secretvalue" GITHUB_TOKEN=abc123`;
    const once = redactForReport(text);
    expect(redactForReport(once)).toBe(once);
    expect(once).toBe(
      'Bearer [redacted] https://[redacted]@h.io/x ?token=[redacted] [email] ~/home/y ' +
        'lsk_live_[redacted] "apiKey":"[redacted]" GITHUB_TOKEN=[redacted]',
    );
  });

  it('leaves ordinary text alone', () => {
    const text = 'The run stopped at step 3: HTTP 404 from https://api.example.com/v1/users/42 (see npm @harness/core)';
    expect(redactForReport(text)).toBe(text);
  });

  it('replaces the exact home folder it is given, in JSON-escaped Windows form too', () => {
    const home = 'C:\\Users\\Dana Whitfield';
    const json = JSON.stringify({ path: `${home}\\AppData\\x` });
    expect(redactForReport(json, { home })).toBe(JSON.stringify({ path: '~\\AppData\\x' }));
    expect(redactForReport('D:\\data\\x', { home })).toBe('D:\\data\\x');
  });
});
