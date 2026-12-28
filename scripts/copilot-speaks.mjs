/**
 * Can the Copilot SDK in this repository talk to this Copilot?
 *
 *   node scripts/copilot-speaks.mjs <path to the copilot program>
 *
 * Run it before moving the pinned version in packages/runtime/src/acpAdapters.ts.
 * 1.0.114 was pinned without it, and Copilot could not start for anyone.
 */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const path = process.argv[2];
if (!path) {
  console.error('usage: node scripts/copilot-speaks.mjs <path to the copilot program>');
  process.exit(2);
}
const from = createRequire(new URL('../packages/runtime/package.json', import.meta.url));
const { CopilotClient, RuntimeConnection } = await import(pathToFileURL(from.resolve('@github/copilot-sdk')).href);
const client = new CopilotClient({ connection: RuntimeConnection.forStdio({ path }) });
try {
  await client.start();
  const { version, protocolVersion } = await client.getStatus();
  console.log(`yes: Copilot ${version}, protocol ${protocolVersion}`);
  process.exitCode = 0;
} catch (err) {
  console.error(`no: ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
} finally {
  await client.stop().catch(() => undefined);
  process.exit();
}
