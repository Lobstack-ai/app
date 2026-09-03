import { createRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import { EventBus } from './bus.js';
import { loadConfig } from './config.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { Scheduler } from './routines.js';
import type { RpcDeps } from './rpc.js';
import { startWsServer } from './wsServer.js';
import { openFileVault } from './vault.js';
import { seedIfEmpty } from './seed.js';

/**
 * The daemon.
 *
 * Fork A in practice: this process knows nothing about a window. It is spawned
 * as a child by the desktop shell today; in Phase 3 the same entry point runs
 * in a container with the socket bound to an interface instead of loopback.
 */
export async function main(argv = process.argv.slice(2)): Promise<void> {
  const config = loadConfig(argv);

  const store = openStore({ file: config.dbFile, workspaceName: config.product.displayName });
  const vault = openFileVault(config.vaultFile);
  const bus = new EventBus();
  const connectors = new ConnectorManager(store, vault);

  const runtime = createRuntime(config.engine, {
    persistDir: config.sessionDir,
    clientName: config.product.id,
  });

  await runtime.start();

  const orchestrator = new Orchestrator(store, runtime, bus, connectors, {
    workDir: config.workDir,
  });
  orchestrator.reconcileOnBoot();

  const scheduler = new Scheduler(store, orchestrator, bus);

  seedIfEmpty(store, bus);
  scheduler.start();

  const deps: RpcDeps = {
    store,
    runtime,
    bus,
    orchestrator,
    connectors,
    scheduler,
    vault,
    config,
  };

  const server = await startWsServer({
    host: config.host,
    port: config.port,
    deps,
    bus,
    // Browser clients are gated by origin; the token additionally guards
    // non-browser callers, which send no Origin header at all.
    token: config.token,
    allowedOrigins: config.allowedOrigins,
  });

  const auth = await runtime.auth().catch(() => null);

  console.log(
    [
      ``,
      `  ${config.product.displayName} daemon`,
      `  listening   ws://${config.host}:${server.port}`,
      `  engine      ${runtime.engine}${auth ? ` (${auth.detail})` : ''}`,
      `  data        ${config.dataDir}`,
      `  token       ${config.dataDir}/token  ${'\u0028'}owner-only${'\u0029'}`,
      `  bots        ${store.bots.list().length}`,
      ``,
    ].join('\n'),
  );

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[daemon] ${signal} — shutting down`);
    scheduler.stop();
    await server.close();
    await orchestrator.shutdown();
    await runtime.stop().catch(() => undefined);
    store.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  // A crash that leaves the database open is worse than a crash that does not.
  process.on('uncaughtException', (err) => {
    console.error('[daemon] uncaught exception', err);
    void shutdown('uncaughtException');
  });
  process.on('unhandledRejection', (reason) => {
    console.error('[daemon] unhandled rejection', reason);
  });
}

// `tsx src/main.ts` runs this file directly; importing it from a test does not.
const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));

if (invokedDirectly || process.env.HARNESS_AUTOSTART === '1') {
  main().catch((err: unknown) => {
    console.error('[daemon] failed to start');
    console.error(err);
    process.exit(1);
  });
}
