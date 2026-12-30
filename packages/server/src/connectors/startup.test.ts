import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { splitCheckMessage, type McpServerSpec } from '@harness/core';
import { checkConnector } from './check.js';
import { bundledNodeDir, connectorSpec, withBundledNode } from './manager.js';

/*
 * #167: connectors that died at start with "Connection closed".
 *
 * Two causes, both pinned here. The packaged app ran its own npx, but the
 * package npx installs is a shim that runs `node` from PATH -- absent on a
 * machine without Node -- so every catalogue connector exited before its
 * handshake. And when one did, what it printed was thrown away.
 */

const DIRS: string[] = [];
const RESOURCES = process.env.HARNESS_RESOURCES;
afterEach(() => {
  for (const d of DIRS.splice(0)) rmSync(d, { recursive: true, force: true });
  if (RESOURCES === undefined) delete process.env.HARNESS_RESOURCES;
  else process.env.HARNESS_RESOURCES = RESOURCES;
});

function temp(): string {
  const d = mkdtempSync(join(tmpdir(), 'lobbot-start-'));
  DIRS.push(d);
  return d;
}

describe('the app’s own Node is on a connector’s PATH', () => {
  const stdio: McpServerSpec = { name: 'github', transport: 'stdio', command: 'npx', args: ['-y', 'x'], env: { TOKEN: 't' } };

  it('goes first, ahead of whatever the machine has', () => {
    const spec = withBundledNode(stdio, '/app/runtime/bin');
    expect(spec.env?.PATH?.split(delimiter)[0]).toBe('/app/runtime/bin');
    expect(spec.env?.TOKEN).toBe('t');
  });

  it('leaves a connector that set its own PATH alone, and never touches http', () => {
    const own = { ...stdio, env: { Path: 'C:\\mine' } };
    expect(withBundledNode(own, 'C:\\app\\runtime')).toEqual(own);
    const http: McpServerSpec = { name: 'h', transport: 'http', url: 'https://x' };
    expect(withBundledNode(http, '/app/runtime/bin')).toEqual(http);
  });

  it('does nothing when running from source', () => {
    expect(withBundledNode(stdio, null)).toEqual(stdio);
  });

  it('finds the runtime the packager lays out for each platform', () => {
    const root = temp();
    mkdirSync(join(root, 'runtime', 'bin'), { recursive: true });
    process.env.HARNESS_RESOURCES = root;
    expect(bundledNodeDir('linux')).toBe(join(root, 'runtime', 'bin'));
    expect(bundledNodeDir('win32')).toBe(join(root, 'runtime'));
  });

  it('is applied to every stdio spec a recipe builds', () => {
    const root = temp();
    mkdirSync(join(root, 'runtime', 'bin'), { recursive: true });
    process.env.HARNESS_RESOURCES = root;
    const spec = connectorSpec('stdio-mcp', { command: 'my-server' });
    const dir = bundledNodeDir();
    expect(dir).not.toBeNull();
    expect(spec?.env?.PATH?.split(delimiter)[0]).toBe(dir);
  });
});

describe('a connector that exits before it is ready', () => {
  it('the check says how it ended and what it printed, not just "Connection closed"', async () => {
    const dir = temp();
    const script = join(dir, 'dies.mjs');
    writeFileSync(script, "console.error('Error: something specific went wrong'); process.exit(1);\n");
    const r = await checkConnector('stdio-mcp', { command: process.execPath, args: script }, {});
    expect(r.outcome).toBe('unreachable');
    const { summary, detail } = splitCheckMessage(r.message);
    expect(summary).toBe('It stopped before it was ready (exit code 1). It said: Error: something specific went wrong');
    expect(detail).toContain('Exit code: 1');
    expect(detail).toMatch(/Connection closed/i);
    expect(detail).toContain('Error: something specific went wrong');
  });
});
