import { describe, expect, it } from 'vitest';
import {
  DOWNLOAD_BLOCKED,
  NODE_MISSING,
  PACKAGE_GONE,
  SECURITY_BLOCKED,
  TOO_SLOW,
  describeStartFailure,
  formatStartLog,
} from './startFailure.js';
import type { StartLog } from './mcp.js';

const CLOSED = 'MCP error -32000: Connection closed';
const log = (over: Partial<StartLog> = {}): StartLog => ({
  stderrTail: '',
  exitCode: 1,
  signal: null,
  spawnError: null,
  reason: CLOSED,
  ...over,
});

describe('why a connector did not start', () => {
  it.each([
    ['ENOTFOUND', 'npm error code ENOTFOUND\nnpm error syscall getaddrinfo\nnpm error errno ENOTFOUND'],
    ['ETIMEDOUT', 'npm error code ETIMEDOUT\nnpm error network request to https://registry.npmjs.org/@x%2fy failed'],
    ['ECONNREFUSED', 'npm error code ECONNREFUSED'],
    ['EAI_AGAIN', 'npm error errno EAI_AGAIN'],
    ['ERR_SOCKET', 'npm error code ERR_SOCKET_TIMEOUT'],
    ['a proxy wanting credentials', 'npm error 407 Proxy Authentication Required - GET https://registry.npmjs.org/x'],
    ['a TLS-intercepting proxy', 'npm error code UNABLE_TO_GET_ISSUER_CERT_LOCALLY'],
  ])('names a blocked download: %s', (_name, tail) => {
    expect(describeStartFailure(CLOSED, log({ stderrTail: tail })).summary).toBe(DOWNLOAD_BLOCKED);
  });

  it.each([
    ['spawn EPERM', log({ spawnError: 'EPERM', exitCode: null })],
    ['spawn EACCES', log({ spawnError: 'EACCES', exitCode: null })],
    ['Windows refusing it', log({ stderrTail: 'Access is denied.' })],
    ['Smart App Control', log({ stderrTail: 'This program is blocked by Smart App Control' })],
  ])('names security software: %s', (_name, l) => {
    expect(describeStartFailure(CLOSED, l).summary).toBe(SECURITY_BLOCKED);
  });

  it('names a missing Node', () => {
    const l = log({ stderrTail: "'node' is not recognized as an internal or external command," });
    expect(describeStartFailure(CLOSED, l).summary).toBe(NODE_MISSING);
  });

  it('names a package that is gone', () => {
    const l = log({ stderrTail: 'npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/@gone%2fserver' });
    expect(describeStartFailure(CLOSED, l).summary).toBe(PACKAGE_GONE);
  });

  it('names a program that is not installed', () => {
    const l = log({ spawnError: 'ENOENT', exitCode: null });
    expect(describeStartFailure('spawn uvx ENOENT', l, '/usr/local/bin/uvx').summary).toMatch(/isn’t on this computer: uvx/);
  });

  it('names a program Windows could not find', () => {
    const l = log({ stderrTail: "'uvx' is not recognized as an internal or external command,\r\noperable program or batch file." });
    expect(describeStartFailure(CLOSED, l).summary).toBe('The program it runs isn’t on this computer: uvx.');
  });

  it('reads the quotes Windows puts around the name', () => {
    const said = (name: string) => log({ stderrTail: `'"${name}"' is not recognized as an internal or external command,\r\noperable program or batch file.` });
    expect(describeStartFailure(CLOSED, said('uvx')).summary).toBe('The program it runs isn’t on this computer: uvx.');
    expect(describeStartFailure(CLOSED, said('node')).summary).toBe(NODE_MISSING);
  });

  it('a slow first start is a timeout, not a crash', () => {
    const l = log({ exitCode: null, reason: 'MCP error -32001: Request timed out' });
    expect(describeStartFailure('MCP error -32001: Request timed out', l).summary).toBe(TOO_SLOW);
    // Closed by us after the timeout, so it exited 0: still a timeout.
    expect(describeStartFailure('MCP error -32001: Request timed out', log({ exitCode: 0 })).summary).toBe(TOO_SLOW);
  });

  it('anything else says how it ended and quotes its last real line', () => {
    const l = log({
      exitCode: 1,
      stderrTail: 'Error: GITHUB_PERSONAL_ACCESS_TOKEN is not set\n    at main (index.js:3:9)',
    });
    expect(describeStartFailure(CLOSED, l).summary).toBe(
      'It stopped before it was ready (exit code 1). It said: Error: GITHUB_PERSONAL_ACCESS_TOKEN is not set',
    );
  });

  it('never loses the raw facts', () => {
    const l = log({ exitCode: 1, stderrTail: 'line one\nline two' });
    const detail = formatStartLog(CLOSED, l);
    expect(detail).toContain('Exit code: 1');
    expect(detail).toContain(CLOSED);
    expect(detail).toContain('line one\nline two');
    expect(describeStartFailure(CLOSED, l).detail).toBe(detail);
  });

  it('keeps the original message when there is nothing better to say', () => {
    expect(describeStartFailure('something odd', null).summary).toBe('something odd');
  });
});
