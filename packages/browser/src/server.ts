/**
 * The MCP server entry point.
 *
 * Spawned by the daemon over stdio (see the `browser` recipe in
 * `packages/server/src/connectors/manager.ts`). One rule dominates this file:
 * **stdout is the protocol.** A stray `console.log` anywhere in this process
 * corrupts the JSON-RPC framing and the connector dies with an error that
 * points nowhere near the cause, so every diagnostic here goes to stderr.
 *
 * The browser itself is not launched here. It is launched on the first tool
 * call, so a bot that never touches the web does not pay for a Chromium.
 */

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { parseArgs } from './config.js';
import { DomainPolicy } from './policy.js';
import { BrowserSession } from './session.js';
import { registerTools } from './tools.js';

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const config = parseArgs(argv);
  const policy = new DomainPolicy(config.allow);

  const session = new BrowserSession({
    userDataDir: config.userDataDir,
    policy,
    headless: config.headless,
    navigationTimeoutMs: config.navigationTimeoutMs,
    actionTimeoutMs: config.actionTimeoutMs,
    maxTextChars: config.maxTextChars,
    executablePath: config.executablePath,
  });

  const server = new McpServer({ name: 'harness-browser', version: '0.4.11' });
  registerTools(server, session, {
    profile: config.profile,
    policyDescription: policy.describe(),
  });

  // Banner on stderr: when a connector misbehaves the first question is always
  // "which profile, and what was it allowed to reach".
  console.error(
    `[harness-browser] profile "${config.profile}" at ${config.userDataDir}\n` +
      `[harness-browser] allowed domains: ${policy.describe()}`,
  );
  if (policy.isEmpty) {
    console.error(
      `[harness-browser] WARNING: no allowed domains configured, so every navigation will be ` +
        `refused. Pass --allow=example.com, or --allow=* if you mean it.`,
    );
  }

  /**
   * Shut down cleanly.
   *
   * Not a nicety: killing Chromium mid-write leaves a locked, half-flushed
   * profile, and the symptom of a corrupted profile is that the user's saved
   * logins are gone -- the one thing this connector exists to keep. Idempotent,
   * because SIGINT then SIGTERM is a normal way to be asked twice.
   */
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.error(`[harness-browser] ${signal}: closing the browser cleanly`);
    void session
      .close()
      .catch(() => {})
      .finally(() => process.exit(0));
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  // The daemon going away closes our stdin. Without this the process would sit
  // there holding a browser open forever.
  process.stdin.on('close', () => shutdown('stdin closed'));

  await server.connect(new StdioServerTransport());
}

/**
 * Only run when this file is the process entry point, so a test can import
 * `main` -- or anything else in this module -- without a server appearing on
 * the test runner's stdio.
 */
function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  main().catch((error: unknown) => {
    console.error('[harness-browser] failed to start:', error);
    process.exit(1);
  });
}
