import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CopilotClient } from '@github/copilot-sdk';
import { describe, expect, it } from 'vitest';

import { copilotClientOptions, fromSdkServerName, resolveCopilotCli, toSdkMcpServers, toSdkServerName } from './copilot.js';

/**
 * Constructs a REAL `CopilotClient`, because the bug was in how the SDK reads
 * its options: 1.x ignores a top-level `cliPath`, so the path we found never
 * reached it and its own lookup threw "Could not resolve a @github/copilot
 * platform package" -- the Copilot engine could not start on any build.
 */
describe('the Copilot CLI path reaches the SDK', () => {
  it('a client built from our options uses the path we give it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'copilot-cli-'));
    const fake = join(dir, process.platform === 'win32' ? 'copilot.exe' : 'copilot');
    writeFileSync(fake, '');
    const client = new CopilotClient(copilotClientOptions({}, fake));
    // Private in the types; it is what `start()` spawns.
    expect((client as unknown as { resolvedCliPath?: string }).resolvedCliPath).toBe(fake);
  });

  it('carries the other options through', () => {
    const o = copilotClientOptions({ workingDirectory: '/w', baseDirectory: '/b', logLevel: 'error' }, undefined);
    expect(o).toEqual({ workingDirectory: '/w', baseDirectory: '/b', logLevel: 'error' });
  });
});

describe('resolveCopilotCli', () => {
  it('an explicit HARNESS_COPILOT_CLI wins', () => {
    const dir = mkdtempSync(join(tmpdir(), 'copilot-cli-'));
    const fake = join(dir, 'copilot');
    writeFileSync(fake, '');
    expect(resolveCopilotCli({ HARNESS_COPILOT_CLI: fake })).toBe(fake);
  });

  it('finds a global npm install, whose platform package is nested under @github/copilot', () => {
    const prefix = mkdtempSync(join(tmpdir(), 'npm-prefix-'));
    const exe = process.platform === 'win32' ? 'copilot.exe' : 'copilot';
    const pkg = `@github/copilot-${process.platform}-${process.arch}`;
    const nested = join(prefix, 'lib', 'node_modules', '@github', 'copilot', 'node_modules', ...pkg.split('/'));
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(nested, exe), '');
    expect(resolveCopilotCli({ npm_config_prefix: prefix, PATH: '' })).toBe(join(nested, exe));
  });

  it('finds the platform package node resolution can see, as the `copilot` loader does', () => {
    const pkg = `@github/copilot-${process.platform}-${process.arch}`;
    let installed: string | undefined;
    try {
      installed = createRequire(import.meta.url).resolve(pkg);
    } catch {
      // The SDK's optional dependency for this platform is not installed here.
    }
    if (!installed) return;
    const found = resolveCopilotCli({ PATH: '' });
    expect(found).toBeDefined();
    expect(existsSync(found!)).toBe(true);
  });
});

/**
 * The model provider refuses a function in its reserved `browser` namespace,
 * and the Copilot CLI namespaces each tool by its server's name, so the built-in
 * browser connector must not reach the SDK under that name (2026-10-24:
 * "400 Invalid Value: 'tools'. Function 'browser.browser-browser_back' is not
 * allowed in reserved namespace 'browser'").
 */
describe('the browser connector is not called "browser" to the SDK', () => {
  const spec = (name: string) => ({ name, transport: 'stdio' as const, command: 'node', args: ['x.mjs'] });

  it('hands the SDK a different key for the built-in browser, and leaves other servers alone', () => {
    const out = toSdkMcpServers([spec('browser'), spec('github')]);
    expect(Object.keys(out).sort()).toEqual(['github', 'lobstack-browser']);
    expect(out).not.toHaveProperty('browser');
  });

  it('turns the name back into ours for everything that comes out of the SDK', () => {
    expect(fromSdkServerName(toSdkServerName('browser'))).toBe('browser');
    expect(fromSdkServerName('github')).toBe('github');
    expect(toSdkServerName('github')).toBe('github');
  });

  it('the wire name the model sees no longer starts with the reserved word', () => {
    const wire = `${toSdkServerName('browser')}-browser_back`;
    expect(wire.startsWith('browser')).toBe(false);
  });
});
