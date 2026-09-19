import { createRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import { EventBus } from './bus.js';
import { loadConfig, type ServerConfig } from './config.js';
import { createLogger, log, setLogger } from './logger.js';
import { ConnectorManager } from './connectors/manager.js';
import { Dispatcher } from './dispatch.js';
import { createHttpServer } from './httpServer.js';
import { attachNotifier, buildNotifier } from './notify.js';
import { Orchestrator } from './orchestrator.js';
import { Scheduler } from './routines.js';
import type { RpcDeps } from './rpc.js';
import { startWsServer } from './wsServer.js';
import { openFileVault } from './vault.js';
import { readProviderSettings, resolveProvider } from './providers.js';
import { RuntimeHost } from './runtimeHost.js';
import { seedIfEmpty } from './seed.js';

/**
 * Reported on the daemon's HTTP surface.
 *
 * Hardcoded, and checked. The daemon is bundled into a single file by
 * esbuild, so there is no package.json to read at runtime — but a hand-copied
 * version is a copy that gets forgotten, and this one reported 0.1.0 for the
 * whole of the 0.1.0 release cycle and would have reported it for 0.2.0 too.
 * `scripts/check-versions.mjs` now fails CI when it disagrees with the
 * workspace version.
 */
const DAEMON_VERSION = '0.2.0';

/**
 * The daemon.
 *
 * Fork A in practice: this process knows nothing about a window. Spawned as a
 * child by the desktop shell, it binds loopback and serves only a socket. Given
 * `--host=0.0.0.0 --ui-dir=...` it becomes the Phase 3 deployment: one
 * container, one URL, the client served from the same origin it connects back
 * to, and a token required on every connection.
 *
 * Same entry point, same code. That was the point of the interface.
 */
export async function main(argv = process.argv.slice(2)): Promise<void> {
  const config = loadConfig(argv);

  /*
   * The logger comes first, before anything that could fail.
   *
   * Mirroring to the console stays on when a human is watching a terminal and
   * goes off under the desktop shell, which pipes our stdout into a console
   * nobody opens -- writing there twice is not more visible, it is just twice.
   */
  setLogger(
    createLogger({
      dir: config.logDir,
      level: config.logLevel,
      console: process.env.HARNESS_PACKAGED !== '1',
    }),
  );
  log().info('daemon', 'starting', {
    version: process.env.npm_package_version ?? 'dev',
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    packaged: process.env.HARNESS_PACKAGED === '1',
    dataDir: config.dataDir,
  });

  const store = openStore({ file: config.dbFile, workspaceName: config.product.displayName });
  const vault = openFileVault(config.vaultFile);
  const bus = new EventBus();
  const connectors = new ConnectorManager(store, vault);

  /*
   * The engine comes from three places in a fixed order — an explicit flag or
   * env var, then the stored provider setting, then the shipped default. See
   * providers.ts for why the stored setting cannot outrank the flag.
   *
   * It is wrapped in a RuntimeHost so Settings can change it later without
   * restarting this process. The daemon is a child of the window; restarting it
   * to act on a dropdown would drop the socket and every live session with it.
   */
  const providerSettings = readProviderSettings(config.providerFile);
  const resolved = resolveProvider(
    providerSettings,
    vault,
    config.engineOverride,
    config.lobstackApiKey,
    config.lobstackBaseUrl,
  );

  const runtime = new RuntimeHost(
    createRuntime(resolved.engine, {
      persistDir: config.sessionDir,
      clientName: config.product.id,
      // Each adapter reads only what it understands and ignores the rest.
      apiKey: resolved.apiKey,
      baseUrl: resolved.baseUrl,
      vendor: resolved.vendor,
    }),
  );

  let ready = false;

  /*
   * Starting the engine must not be able to stop the daemon.
   *
   * This was `await runtime.start()`, and the Copilot adapter's start() is
   * `await ensureClient()` -- it constructs the SDK client. So anything wrong
   * with the engine threw here, before a single line of the server ran, and the
   * process exited. The window then sat on "Connecting..." forever, because
   * nothing was ever listening on the port for it to connect to.
   *
   * Every packaged build did exactly that. `package-daemon.mjs` ships the
   * bundle plus better-sqlite3, and @github/copilot-sdk resolves its CLI from a
   * SEPARATE platform package at runtime, so the installed daemon died with
   * "Could not resolve a @github/copilot platform package" 20ms after start on
   * every machine it has ever been installed on.
   *
   * The irony is that the product already knew how to handle this. `auth()`
   * wraps the same call in a try/catch and reports the failure as an
   * AuthStatus, and NotSignedIn.tsx renders `auth.detail` verbatim precisely so
   * a user sees what the engine actually said. That screen could never be
   * reached: the daemon was dead before it could serve it.
   *
   * So: try, log, carry on. A daemon that is up and honest about a broken
   * engine is strictly better than one that is not there at all -- Settings,
   * connectors, existing threads and the sign-in screen all work, and the
   * engine is retried on first use because ensureClient() is memoised on
   * success only.
   */
  try {
    await runtime.start();
  } catch (err) {
    log().error('daemon', 'the engine did not start; the daemon is up and will report it', {
      engine: runtime.engine,
      err,
    });
  }

  const orchestrator = new Orchestrator(store, runtime, bus, connectors, {
    workDir: config.workDir,
  });
  orchestrator.reconcileOnBoot();

  // Attached rather than constructed inside, because the dispatcher needs
  // `startRun` and the orchestrator needs `ask_teammate` to reach the
  // dispatcher. One of the two ends has to be wired after the fact.
  const dispatcher = new Dispatcher(store, bus, orchestrator);
  orchestrator.attachDispatcher(dispatcher);

  const scheduler = new Scheduler(store, orchestrator, bus);

  seedIfEmpty(store, bus);
  scheduler.start();

  // The one state worth waking someone for.
  const notifier = buildNotifier({
    ...(config.notifyWebhook ? { webhookUrl: config.notifyWebhook } : {}),
    webhookHeaders: config.notifyHeaders,
  });
  const detachNotifier = attachNotifier(bus, store, notifier, {
    ...(config.publicUrl ? { publicUrl: config.publicUrl } : {}),
    onFailure: config.notifyOnFailure,
  });

  const deps: RpcDeps = {
    store,
    runtime,
    bus,
    orchestrator,
    dispatcher,
    connectors,
    scheduler,
    vault,
    config,
  };

  const http = createHttpServer({
    ...(config.uiDir ? { uiDir: config.uiDir } : {}),
    version: DAEMON_VERSION,
    isReady: () => ready,
  });

  const server = await startWsServer({
    host: config.host,
    port: config.port,
    deps,
    bus,
    token: config.token,
    allowedOrigins: originsFor(config),
    httpServer: http,
    // Off loopback, an origin is no longer evidence of anything.
    requireToken: config.remote,
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    http.once('error', rejectListen);
    http.listen(config.port, config.host, () => resolveListen());
  });

  ready = true;
  const auth = await runtime.auth().catch(() => null);
  printBanner(config, runtime.engine, auth?.detail, store.bots.list().length, notifier.kind);

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    ready = false;
    log().info('daemon', `${signal} — shutting down`);
    detachNotifier();
    scheduler.stop();
    await server.close();
    await new Promise<void>((done) => http.close(() => done()));
    await orchestrator.shutdown();
    await runtime.stop().catch(() => undefined);
    store.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  // A crash that leaves the database open is worse than a crash that does not.
  /*
   * A crash that leaves the database open is worse than a crash that does not,
   * and a crash nobody can describe is worse than both. These land in the log
   * file before the process goes, so the next thing the user does -- send you
   * the log -- is worth something.
   */
  process.on('uncaughtException', (err) => {
    log().error('daemon', 'uncaught exception', { err });
    void shutdown('uncaughtException');
  });
  process.on('unhandledRejection', (reason) => {
    log().error('daemon', 'unhandled rejection', { reason });
  });
}

/**
 * Origins allowed to open a socket.
 *
 * The public URL is added because in the containerised deployment the client
 * is served from it, so it is the origin the browser will present.
 */
function originsFor(config: ServerConfig): string[] {
  const origins = [...config.allowedOrigins];

  // The daemon's own address, whenever it is serving the client.
  //
  // If we hand a browser the client from http://host:port, then http://host:port
  // is by definition a legitimate origin for the socket that client opens back
  // to us -- and refusing it means the very first `docker run -p 8787:8787`
  // serves a page that can never connect, with a 403 in the console and
  // "Connecting…" on screen forever. Requiring the operator to also set
  // --public-url to unbreak the default path is a trap, not a security control.
  //
  // This grants nothing extra: off loopback the token is still mandatory on
  // every connection, so an origin only narrows which browsers may present one.
  if (config.uiDir) {
    const hosts = new Set([config.host, 'localhost', '127.0.0.1']);
    // 0.0.0.0 is a bind address, not somewhere a browser connects from.
    hosts.delete('0.0.0.0');
    hosts.delete('::');
    for (const host of hosts) {
      const bracketed = host.includes(':') ? `[${host}]` : host;
      origins.push(`http://${bracketed}:${config.port}`);
      origins.push(`https://${bracketed}:${config.port}`);
    }
  }

  if (config.publicUrl) {
    try {
      origins.push(new URL(config.publicUrl).origin);
    } catch {
      log().warn('daemon', '--public-url is not a valid URL', { publicUrl: config.publicUrl });
    }
  }
  return origins;
}

function printBanner(
  config: ServerConfig,
  engine: string,
  authDetail: string | undefined,
  botCount: number,
  notifierKind: string,
): void {
  const scheme = config.publicUrl?.startsWith('https') ? 'wss' : 'ws';
  const lines = [
    ``,
    `  ${config.product.displayName} daemon`,
    `  listening   ${config.uiDir ? 'http' : scheme}://${config.host}:${config.port}`,
    `  engine      ${engine}${authDetail ? ` (${authDetail})` : ''}`,
    `  data        ${config.dataDir}`,
    `  notify      ${notifierKind}`,
    `  bots        ${botCount}`,
  ];

  if (config.uiDir) lines.push(`  client      ${config.uiDir}`);
  if (config.publicUrl) lines.push(`  public      ${config.publicUrl}`);

  if (config.remote) {
    lines.push(
      ``,
      `  This daemon is reachable from the network, so every connection needs`,
      `  the token. Open it with:`,
      ``,
      `      ${config.publicUrl ?? `http://${config.host}:${config.port}`}/?token=${config.token}`,
      ``,
      `  Treat that URL like a password. Anyone holding it can act as your bots.`,
    );
  } else {
    lines.push(`  token       ${config.dataDir}/token (owner-only)`);
  }

  lines.push(``);
  console.log(lines.join('\n'));
}

// `tsx src/main.ts` runs this file directly; importing it from a test does not.
const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));

if (invokedDirectly || process.env.HARNESS_AUTOSTART === '1') {
  main().catch((err: unknown) => {
    log().error('daemon', 'failed to start', { err });
    process.exit(1);
  });
}
