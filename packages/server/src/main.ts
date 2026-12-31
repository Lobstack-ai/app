import { personTimeZone, usePersonZoneFile } from './routines.js';
import { ASTAC_PREFIX, OUTSIDE_AGENT_PREFIX, OUTSIDE_APP_PREFIX, parsePack, serialisePack, type AgentRuntime, type Connector, type Pack } from '@harness/core';
import { LiveBrowserHub, liveToken } from './liveBrowser.js';
import { WebBrowsers } from './webBrowsers.js';
import { AgentDownloads } from './agentDownloads.js';
import { LoginVault } from './logins.js';
import { CredentialVault } from './credentials.js';
import { HumanCheckDesk } from './humanCheck.js';
import { TerminalHub, loadPty } from './terminal.js';
import { computerFor } from './computer/index.js';
import { PrintDesk } from './print.js';
import { AgentPrinters, type Printing } from './printAgents.js';
import { ScreenLock } from './lock.js';
import { MyMoney } from './payments/mine.js';
import { PrivacySettings } from './privacy.js';
import { StoreRatings } from './storeRatings.js';
import { Backups } from './backup.js';
import { Energy } from './energy.js';
import { CloudWake, cloudSettings, holdAwake, inboxesIn, moveInOnce, nextIn, tellAlarm, watchOffset, workingIn } from './cloud.js';
import { AgentPause } from './pause.js';
import { Rates } from './rates.js';
import { fileLinkStore, packDiffers, packFromWorkspace, restorePack, type PackDeps } from './packs.js';
import { readJson, writeJson } from './smallFile.js';
import { Trash } from './trash.js';
import { MailService } from './mail/service.js';
import { MailDesk } from './mail/desk.js';
import { ShownJobs } from './shown.js';
import { CalendarStore } from './calendar/service.js';
import { MeetingNotesDesk } from './calendar/notes.js';
import { driverForPlatform } from './desktop/driver.js';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { agentPlaces, astac, setRoom, OutsideLinkHub, createOutsideAppRuntime, createRuntime, setConnectorResultFilter } from '@harness/runtime';
import { OutsideDoor } from './outsideMcp.js';
import { openUserMemory } from '@harness/store';
import { loadConfig, loadProduct, type ServerConfig } from './config.js';
import { createLogger, log, setLogger } from './logger.js';
import { recordCrash, setPreviousCrash, takeCrash } from './report.js';
import { FirstAnswerService, funnelUrl } from './firstAnswer.js';
import { AgentRecordsService } from './agentRecords.js';
import { AgentNamesService } from './agentNames.js';
import { NexShareService } from './nexShare.js';
import { createHttpServer } from './httpServer.js';
import { TriggerHub } from './triggers/hub.js';
import { attachNotifier, buildNotifier } from './notify.js';
import { read as readAttachment } from './attachments.js';
import { Listener } from './voice/hear.js';
import { SpeechParts } from './voice/parts.js';
import { Speaker } from './voice/speak.js';
import { followLocalServer, moveIntoCloud, signOutLobstack, type RpcDeps } from './rpc.js';
import { MachineWatch } from './computer/load.js';
import { LocalModels } from './llama/index.js';
import { graphicsGb, ModelGetter } from './llama/models.js';
import { MoveIn } from './moveIn.js';
import { SetupFile } from './rpcSetup.js';
import { startWsServer } from './wsServer.js';
import { openFileVault, redact } from './vault.js';
import { readLaunchSecrets, watchForShellExit } from './launchSecrets.js';
import { MCP_CALLBACK_PATH, McpSignIn, callbackHtml, clientDocument } from './connectors/mcpAuth.js';
import { closeBrowserSignIns, relayOrigin } from './connectors/signIn.js';
import {
  gatewayClientId,
  isExistingInstall,
  readProviderSettings,
  resolveProvider,
  DEFAULT_LOBSTACK_BASE_URL,
  webSearchAccess,
  searchKeyEnv,
  LEGACY_DEFAULT_ENGINE,
  settleDefaultEngine,
  upgradeByokCredential,
} from './providers.js';
import { RuntimeHost } from './runtimeHost.js';
import { consentKeyOrEphemeral, outsideAgentConsents, outsideAgents } from './outsideAgents.js';
import { createModels, VIA_PREFIX } from './models/index.js';
import { pageAnswer } from './models/pageLogin.js';
import { WorkspaceRegistry } from './workspaces/registry.js';
import { WorkspaceManager } from './workspaces/manager.js';
import { PeopleStore } from './people.js';
import { PhoneRelay, RelayClient, TelegramApprovals, telegramBotApi } from './relay/index.js';
import { SharedSync } from './sync/engine.js';
import { AccountService } from './account.js';
import { ThisDevice, setThisDevice, thisDevice } from './device.js';
import { catalogEntry } from './connectors/catalog.js';
import { createRenderer } from '@harness/browser/render';
import { markProcessStart, markStartup, startMemorySampler } from './perf.js';
import { brokenNodeReason } from './nodeRuntime.js';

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
const DAEMON_VERSION = '0.14.1';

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
  /*
   * The first two moments of a launch (perf.ts): when this process began, and
   * when its code had loaded. Times only; they stay in memory on this computer.
   */
  markProcessStart();
  markStartup('daemon.mainStart');
  /*
   * Secrets first, before the config and long before anything is spawned.
   *
   * The shell hands the socket token and the vault key down our stdin, and
   * `HARNESS_VAULT_KEY` / `HARNESS_TOKEN` (still honoured, for containers and
   * older shells) are read and DELETED from the environment here -- so no
   * child process this daemon starts can inherit them, whether or not the
   * spawn site remembered `cleanEnv()`. See launchSecrets.ts.
   */
  const launch = await readLaunchSecrets();
  const cloud = cloudSettings();
  const config = loadConfig(argv, { token: launch.token });
  /* Before anything an agent could choose is started. Throws, and the app does not start, when there can be no room. */
  if (cloud) process.env.HARNESS_PROFILES_DIR = join(config.dataDir, 'browser-profiles');
  if (cloud) setRoom({ hide: [config.dataDir, '/.sprite', '/.fly'], show: () => agentPlaces(config.dataDir, config.workDir) });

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
  /*
   * DAEMON_VERSION, not `npm_package_version`.
   *
   * npm sets `npm_package_version` only for a process it launched as a script.
   * The packaged daemon is launched by the shell with `Command::new(node)`, so
   * the variable is absent and this line read `version: "dev"` in every build
   * that has ever shipped -- while the constant with the real version sat
   * thirty lines above it, checked by CI.
   *
   * The first line of the daemon's own log is what anybody reads when an
   * install goes wrong, and for three releases it has been saying it does not
   * know which version it is. It cost real time during the better_sqlite3
   * lock: a log that says "dev" invites you to doubt whether the build under
   * investigation is the build you shipped.
   */
  // Last run's crash, if it had one, read once and held for the windows that
  // connect to this run. See report.ts.
  setPreviousCrash(takeCrash(log().dir));
  // The person's time zone, as their window last reported it (#82).
  usePersonZoneFile(config.dataDir);

  log().info('daemon', 'starting', {
    version: DAEMON_VERSION,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    packaged: process.env.HARNESS_PACKAGED === '1',
    dataDir: config.dataDir,
  });

  /*
   * Refused before anything is opened, rather than aborting at random later:
   * on these versions the process dies the first time a closed database is
   * garbage collected (nodeRuntime.ts), and that abort leaves no report.
   */
  const brokenNode = brokenNodeReason();
  if (brokenNode) {
    log().error('daemon', brokenNode, { node: process.version });
    process.stderr.write(`${brokenNode}\n`);
    process.exit(1);
  }

  /*
   * This computer, as every Lobstack call names it (device.ts). The better
   * name (a Mac's Computer Name) is asked for in the background; nothing
   * waits on it.
   */
  setThisDevice(new ThisDevice(DAEMON_VERSION));
  void thisDevice().warm();

  /*
   * The vault and the session directory stay per install, not per workspace.
   *
   * It looks inconsistent beside "one database file per workspace", and it is
   * the right inconsistency. Both of these belong to the ENGINE, and there is
   * one engine per install: `provider.json` sits in the data directory, the
   * vault holds that engine's API key under `provider:lobstack`, and the key
   * that encrypts the vault comes from the OS credential store for the
   * install as a whole. Splitting them per workspace would mean switching
   * workspace signed you out, and it would mean the desktop shell had to keep
   * one keychain entry per workspace it does not know about yet.
   *
   * The cost is that connector secrets for every workspace share one vault
   * file. They are namespaced by connector id, which is random and lives only
   * in that workspace's database, so nothing can reach another workspace's
   * secret without already having its database. What it would have broken is
   * deletion -- an `rm` of the directory would leave the secrets behind -- and
   * that is why `WorkspaceManager.remove` sweeps the vault before removing
   * anything.
   *
   * Engine session files are per install for the same reason: the runtime is
   * one object, constructed once, swappable while the daemon runs. They are
   * keyed by engine session id and are scratch; a deleted workspace leaves its
   * own behind, orphaned and never read again.
   */
  /*
   * Asked before the vault is opened, because opening it writes `vault.key`
   * and a first start would then look like an old install. See providers.ts.
   */
  const existingInstall = isExistingInstall(config);
  /*
   * Opening it also brings every entry up to the v2 format under the
   * preferred key and, when that key is the credential store's, deletes the
   * old `vault.key`. See vault.ts.
   */
  const vault = openFileVault(config.vaultFile, { keys: launch.vaultKeys });
  log().info('daemon', 'vault open', { keySource: vault.keySource, unreadable: vault.unreadable });
  markStartup('daemon.vaultOpen');

  /*
   * The engine comes from three places in a fixed order — an explicit flag or
   * env var, then the stored provider setting, then the shipped default. See
   * providers.ts for why the stored setting cannot outrank the flag.
   *
   * It is wrapped in a RuntimeHost so Settings can change it later without
   * restarting this process. The daemon is a child of the window; restarting it
   * to act on a dropdown would drop the socket and every live session with it.
   */
  /*
   * The default engine changed in 0.7, from Copilot to the Gateway. An install
   * with no settings file has been running on the old default, so it gets
   * that written down now; a new one gets the new default written down, so
   * that its own second start is not mistaken for an upgrade.
   */
  try {
    const settled = settleDefaultEngine(config.providerFile, existingInstall);
    if (settled) {
      log().info('daemon', 'no engine was stored; wrote the default', { engine: settled, existingInstall });
    }
  } catch (err) {
    // An unwritable data directory must not stop the daemon (see below).
    log().warn('daemon', 'could not write the default engine', { err });
  }
  const providerSettings = readProviderSettings(config.providerFile);
  // ...nor, if the write failed, move an existing install onto the new default.
  if (existingInstall && !existsSync(config.providerFile)) providerSettings.engine = LEGACY_DEFAULT_ENGINE;
  /*
   * BYOK used to keep one key in one vault slot, whatever the vendor. It now
   * keeps one per vendor, so a key saved by an older build is moved under the
   * vendor it was saved with -- before the engine is resolved, so an upgrade
   * keeps running without anyone opening Settings. If the move cannot be made
   * safely the old entry stays as it was and the log says why. Never the key.
   */
  try {
    const upgrade = await upgradeByokCredential(vault, providerSettings.byok.vendor);
    if (upgrade.status === 'moved') {
      log().info('daemon', 'moved the BYOK key to its vendor slot', { vendor: upgrade.vendor });
    } else if (upgrade.status === 'kept') {
      log().warn('daemon', 'left the old BYOK key where it was', { vendor: upgrade.vendor, reason: upgrade.reason });
    }
  } catch (err) {
    // An unwritable vault must not stop the daemon; the old slot is untouched.
    log().warn('daemon', 'could not move the BYOK key to its vendor slot', { err });
  }
  /*
   * Local models (llama/): nothing is downloaded or started here. The port the
   * llama-server will use is chosen now, so the local engine is built pointing
   * at it before the server exists; `resume` starts the server below, and only
   * when a person turned local models on.
   */
  const localModels = new LocalModels({ dataDir: config.dataDir, logDir: config.logDir });
  const localUrl = await localModels.reserveUrl().catch(() => '');
  const resolved = await resolveProvider(
    providerSettings,
    vault,
    config.engineOverride,
    config.lobstackApiKey,
    config.lobstackBaseUrl,
    localUrl,
  );

  // Outside agents' remembered yeses are signed with this; the engine and Settings share it (outsideAgents.ts).
  const consentKey = await consentKeyOrEphemeral(vault, (message, err) => log().warn('daemon', message, { error: err instanceof Error ? err.message : String(err) }));
  /* Where the outside-app door leaves each run's connection for the engine serving it. */
  const outsideLinks = new OutsideLinkHub();
  /* The person's "only use models on this computer" switch (privacy.ts), read on every turn. */
  let energy: Energy | null = null;
  const privacy = new PrivacySettings(join(config.dataDir, 'me', 'privacy.json'));
  const agentPause = new AgentPause(join(config.dataDir, 'me', 'paused.json'));
  /* The windows are told once there is a workspace to tell them through. */
  let planBus: (() => RpcDeps['bus']) | null = null;
  const tellPlans = (tell: (bus: RpcDeps['bus']) => void): void => {
    try {
      if (planBus) tell(planBus());
    } catch {
      /* no workspace is open to hear it */
    }
  };
  const outside = outsideAgents(config.product.id, DAEMON_VERSION, config.sessionDir, {
    protectedRoots: [config.dataDir],
    consentKey,
    onPlanUse: (agentId, use) => models.service.noteUse(agentId, use),
  });
  /*
   * The person's plans (models/): the engines beside the default one, which
   * model each agent uses and what pays for it. Reached by the `via:` route.
   */
  /* Its own address has no path (lobstack-cloud control.ts), so only the origin counts. */
  const away = cloud && config.publicUrl?.startsWith('https://') && URL.canParse(config.publicUrl) ? { callback: new URL(MCP_CALLBACK_PATH, config.publicUrl).href } : null;
  const models = createModels({
    config,
    away,
    version: DAEMON_VERSION,
    vault,
    base: () => runtime.inner,
    localModels,
    catalog: outside.catalog,
    agentEnv: outside.env,
    setup: (id) => runtime.setupAgent(id, 'install'),
    hereOnly: () => privacy.modelsStayHere,
    coming: async () => {
      const o = await modelGetter.offer();
      return o.getting && o.model ? { name: o.model.name, percent: Math.floor((o.getting.received / o.getting.total) * 100) } : null;
    },
    emit: {
      changed: () => tellPlans((bus) => bus.emit('models.changed', {})),
      step: (p) => tellPlans((bus) => bus.emit('plan.step', p)),
    },
  });
  const runtime: RuntimeHost = new RuntimeHost(
    createRuntime(resolved.engine, {
      persistDir: config.sessionDir,
      clientName: config.product.id,
      gatewayClient: gatewayClientId(config.product, DAEMON_VERSION),
      gatewayDevice: () => thisDevice().header(),
      // Each adapter reads only what it understands and ignores the rest.
      apiKey: resolved.apiKey,
      baseUrl: resolved.baseUrl,
      vendor: resolved.vendor,
      // The local engine's: its server on this computer, and the model to serve.
      localBaseUrl: resolved.baseUrl,
      localModel: resolved.localModel,
    }),
    /*
     * Outside agents (Claude Code, Codex, Hermes, ...), picked per agent in
     * its model picker: their sessions go to the ACP engine, everything else
     * to the engine above. See runtime acp.ts and multiplex.ts.
     */
    [
      { prefix: OUTSIDE_AGENT_PREFIX, runtime: outside.runtime },
      /* Every other engine the person's plans pay for. It checks "only on this computer" itself, per engine. */
      { prefix: VIA_PREFIX, runtime: models.pool, here: true },
      /* The other direction: an agent outside the app using one of ours (outsideMcp.ts). Its runs call no model. */
      { prefix: OUTSIDE_APP_PREFIX, runtime: createOutsideAppRuntime({ hub: outsideLinks }) },
      /* Agents written in Astac: programs, run on this computer (runtime astac/engine.ts). */
      { prefix: ASTAC_PREFIX, runtime: astac.createAstacRuntime({ base: (): AgentRuntime => runtime }), here: true },
    ],
    () => privacy.modelsStayHere,
    /* Made below, once the computer's own controls are. */
    (stopped) => energy?.ready(stopped) ?? Promise.resolve(),
    agentPause,
  );

  runtime.webSearch = webSearchAccess(resolved);
  runtime.plans = models.service;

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
  markStartup('daemon.engineStarted');

  // The one state worth waking someone for.
  const notifier = buildNotifier({
    ...(config.notifyWebhook ? { webhookUrl: config.notifyWebhook } : {}),
    webhookHeaders: config.notifyHeaders,
  });

  /*
   * The registry adopts an installed user's single database on the way past.
   *
   * This is the first thing that touches the data directory and the only thing
   * that can lose anything, so it happens before a socket is open and before
   * anything else has the database in its hands. See `registry.ts`.
   */
  /*
   * ...and a workspace problem must not be able to stop the daemon either.
   *
   * The same argument as the engine above, arrived at from a different bug.
   * This block runs BEFORE `http.listen`, so anything it threw killed the
   * process before a port was bound -- and a window with nothing to connect to
   * has exactly one thing it can say, which is "can't reach the daemon". Every
   * cause looked identical from the outside: a database mid-migration, a file
   * an antivirus scanner still held open, a directory name Windows refuses, a
   * disk that filled during the copy.
   *
   * `WorkspaceRegistry.open` and the `WorkspaceManager` constructor now each
   * survive their own failures and record them; this catch is the backstop for
   * anything neither of them anticipated. Worst case the daemon serves with no
   * workspace open and every call says why, which a person can read, send and
   * act on. That is strictly better than not being there.
   */
  let registry: WorkspaceRegistry;
  try {
    registry = config.dbPinned
      ? WorkspaceRegistry.pinned(config.dbFile, config.product.displayName)
      : WorkspaceRegistry.open({
          dataDir: config.dataDir,
          legacyDbFile: config.dbFile,
          defaultName: config.product.displayName,
        });
  } catch (err) {
    log().error('daemon', 'the workspace registry did not open; the daemon is up and will report it', {
      dataDir: config.dataDir,
      err,
    });
    registry = WorkspaceRegistry.empty(join(config.dataDir, 'workspaces'), {
      scope: 'index',
      message: `The workspaces in ${config.dataDir} could not be read: ${
        err instanceof Error ? err.message : String(err)
      }`,
    });
  }

  /*
   * web_search through Lobstack for a person signed in to Lobstack in the app,
   * whatever engine their bots think with -- the same sign-in the phone relay
   * uses, below. Brandon, 2026-10-07: his bots run on his own Anthropic key,
   * so web_search fell back to a results page in a headless browser, which the
   * search engines answer with a bot check, and every search failed while his
   * Lobstack key sat in the vault. Each search is metered to his Lobstack
   * credit at the Gateway's per-call price; with no sign-in it is null and the
   * bot searches in its own browser, as before.
   */
  const signedInSearch = async (): Promise<{ url: string; apiKey: string } | null> => {
    const { apiKey, baseUrl: base } = await resolveProvider(
      readProviderSettings(config.providerFile), vault, 'lobstack', config.lobstackApiKey, config.lobstackBaseUrl,
    );
    if (!apiKey) return null;
    return webSearchAccess({ engine: 'lobstack', apiKey, baseUrl: base });
  };

  /*
   * Approve from your phone. One for the install: the phones belong to this
   * computer's Lobstack sign-in, whichever workspace a card comes from. It
   * does nothing -- no request of any kind -- until a phone is paired.
   */
  const relayClient = async (): Promise<RelayClient | null> => {
    const { apiKey, baseUrl: base } = await resolveProvider(
      readProviderSettings(config.providerFile), vault, 'lobstack', config.lobstackApiKey, config.lobstackBaseUrl,
    );
    if (!apiKey) return null;
    try {
      return new RelayClient({ origin: new URL(base).origin, apiKey, userAgent: `lobstack-app/${DAEMON_VERSION}` });
    } catch {
      return null;
    }
  };
  const phoneRelay = await PhoneRelay.open({
    vault,
    client: relayClient,
    // A phone answers as the owner of this daemon: on a shared server, the
    // same rule as the desktop -- only the person who started a run approves it.
    owner: () => ({ name: people.ownerName, role: 'admin', kind: 'owner' }),
  });
  /*
   * Approve from Telegram, next to the phone: the person's own bot, long-polled
   * from here (no public URL). Silent until a token is saved in Settings.
   */
  const telegramApprovals = await TelegramApprovals.open({
    vault,
    api: (token) => telegramBotApi(token),
    window: () => phoneRelay.currentWindow(),
    owner: () => ({ name: people.ownerName, role: 'admin', kind: 'owner' }),
    onChange: () => phoneRelay.changed(),
    publicUrl: config.publicUrl,
  });
  phoneRelay.useTelegram(telegramApprovals);

  /*
   * Shared workspaces, through lobstack.ai (sync/engine.ts). Built before the
   * manager so each workspace is watched as it opens; the manager is reached
   * through `manager`, which is set the moment it exists. A workspace nobody
   * shared makes no call at all, and nothing is called without the Lobstack
   * key from Sign in with Lobstack.
   */
  let manager: WorkspaceManager | null = null;

  /*
   * Triggers, for every workspace: the sources, the GitHub ingress, and the
   * one long-poll that collects webhooks from lobstack.ai. The poll makes no
   * request at all until a webhook trigger exists and someone is signed in.
   */
  const triggerHub = new TriggerHub({
    paused: () => agentPause.on,
    vault,
    site: async () => {
      const { apiKey, baseUrl: base } = await resolveProvider(
        readProviderSettings(config.providerFile), vault, 'lobstack', config.lobstackApiKey, config.lobstackBaseUrl,
      );
      if (!apiKey) return null;
      try {
        return { origin: new URL(base).origin, apiKey };
      } catch {
        return null;
      }
    },
    userAgent: `lobstack-app/${DAEMON_VERSION}`,
    eventUrl: (triggerId) => {
      /* The front door lets nobody in without signing in, GitHub included. */
      if (cloud) return null;
      const base = config.publicUrl ?? (config.remote ? `http://${config.host}:${config.port}` : null);
      return base === null ? null : `${base.replace(/\/$/, '')}/events/${triggerId}`;
    },
  });

  const sync = new SharedSync({
    host: {
      ids: () => manager?.list().filter((w) => !w.problem).map((w) => w.id) ?? [],
      get: (id) => manager?.get(id),
      create: (name) => {
        if (!manager) throw new Error('workspaces are not open yet');
        return manager.create(name).id;
      },
      announce: () => manager?.refresh(),
    },
    site: async () => {
      const { apiKey, baseUrl } = await resolveProvider(
        readProviderSettings(config.providerFile), vault, 'lobstack', config.lobstackApiKey, config.lobstackBaseUrl,
      );
      if (!apiKey) return null;
      return { baseUrl, apiKey };
    },
    vault,
    labelFor: (kind) => catalogEntry(kind)?.label ?? kind,
  });

  /*
   * One headless browser for PDFs and PNGs, shared by every workspace. It
   * starts on the first render and closes itself when idle, so a daemon that
   * never makes a PDF never starts one.
   */
  const renderer = createRenderer();
  /*
   * The person's own memory: one file beside the workspaces, read by every
   * one of them and synced by none (see sync/engine.ts, which only ever reads
   * a workspace's own database). If it cannot be opened the app still runs,
   * without the "About you" section, and says why in the log.
   */
  let userMemory: ReturnType<typeof openUserMemory> | null = null;
  try {
    mkdirSync(join(config.dataDir, 'me'), { recursive: true });
    userMemory = openUserMemory(join(config.dataDir, 'me', 'memory.db'));
  } catch (err) {
    log().warn('main', 'could not open the personal memory file; continuing without it', { err });
  }

  /*
   * The live browser view (E8.1): one for the daemon, emitting on whichever
   * workspace is on screen, and looking for a bot's browser under the
   * built-in profile and each browser connector's.
   */
  const liveBrowser: LiveBrowserHub = new LiveBrowserHub(
    { emit: (event, data) => workspaces.active().bus.emit(event, data) },
    (botId): string[] => [
      `default--${botId}`,
      ...workspaces
        .active()
        .store.connectors.list()
        .filter((c: Connector) => c.kind === 'browser')
        .map((c: Connector) => {
          let base = 'default';
          try {
            const v = (JSON.parse(c.configJson || '{}') as { profile?: unknown }).profile;
            if (typeof v === 'string' && v.trim()) base = v.trim();
          } catch {
            /* a damaged config: the default profile */
          }
          return `${base}--${botId}`;
        }),
    ],
  );

  /* The person's own browser: one for the daemon, whichever workspace is on screen. Chromium starts when they first open a page. */
  const webBrowser = new WebBrowsers({ dataDir: config.dataDir, logins: () => logins });

  /*
   * Human checks (humanCheck.ts): a bot's browser that meets "prove you are
   * a person" asks through this socket, and the card goes up on the browser's
   * help desk -- or, for a run nobody is watching, a note goes in Needs You.
   */
  const agentDownloads = new AgentDownloads(
    { emit: (event, data) => workspaces.active().bus.emit(event, data) },
    {
      folder: () => webBrowser.of().downloadsDir,
      brought: (d) => webBrowser.brought(d),
      about: (botId, threadId) => {
        const { store } = workspaces.active();
        const b = store.bots.get(botId);
        return b ? { name: b.name, job: (threadId ? store.threads.get(threadId)?.title : '') ?? '' } : null;
      },
    },
  );
  const humanChecks = new HumanCheckDesk(
    { emit: (event, data) => workspaces.active().bus.emit(event, data) },
    liveBrowser.help,
    (botId, threadId) => workspaces.active().orchestrator.checkRunFor(botId, threadId),
    { token: liveToken(), isBot: (id) => Boolean(workspaces.active().store.bots.get(id)), downloads: agentDownloads },
  );
  await humanChecks.start().catch((err: unknown) => log().warn('browser', 'human checks unavailable: the socket did not open', { err }));

  /*
   * The integrated terminal: shells the person opens, and the live feed of
   * bots' commands. One for the daemon, emitting on the workspace on screen.
   * A build whose native module did not load has none, and says so.
   */
  const terminal: TerminalHub = new TerminalHub(
    { emit: (event, data) => workspaces.active().bus.emit(event, data) },
    await loadPty(),
  );
  if (!terminal.available()) log().warn('terminal', 'the PTY module did not load; the terminal panel is off');

  /* This computer's controls and the lock screen (rpcComputer.ts). */
  const computer = computerFor();
  const printing: Printing = { desk: new PrintDesk(() => renderer), agents: new AgentPrinters(join(config.dataDir, 'me', 'printers.json')), computer: () => computer };
  const machineWatch = new MachineWatch({ models: join(config.dataDir, 'llama'), agents: join(config.dataDir, 'workspaces'), trash: join(config.dataDir, 'trash') });
  const nameFile = join(config.dataDir, 'me', 'computer.json');
  const names = {
    name: readJson<{ name?: string }>(nameFile)?.name ?? null,
    set(name: string): void {
      writeJson(nameFile, { name });
      names.name = name;
    },
  };
  /* Star ratings for the Store window, from lobstack.ai (storeRatings.ts). */
  const storeSite = async (): Promise<{ origin: string; apiKey: string | null }> => {
    const at = await resolveProvider(readProviderSettings(config.providerFile), vault, 'lobstack', config.lobstackApiKey, config.lobstackBaseUrl);
    return { origin: new URL(at.baseUrl || DEFAULT_LOBSTACK_BASE_URL).origin, apiKey: at.apiKey || null };
  };
  const storeRatings = new StoreRatings(storeSite);
  const lock = new ScreenLock(join(config.dataDir, 'lock.json'));
  /* Starting again is behind the PIN, as turning a computer on is. */
  if (lock.hasPin) lock.lock();

  /* The person's own wallet. A file that can't be read freezes payments rather than forgetting that they were frozen. */
  let money: MyMoney | undefined;
  try {
    money = new MyMoney(join(config.dataDir, 'me', 'money.json'), vault);
  } catch (err) {
    log().error('payments', 'the wallet file could not be read; every payment is refused until it can', { err });
  }
  /*
   * The person's own mail and calendars: one of each for the install, beside
   * their memory. Their events say only that something changed, because every
   * window on every workspace hears them.
   */
  const tellWindows = (tell: () => void): void => {
    try {
      tell();
    } catch {
      /* no workspace open: the window asks when it connects */
    }
  };
  const mail = new MailService({
    file: join(config.dataDir, 'me', 'mail.json'),
    vault,
    changed: (accountId) => tellWindows(() => workspaces.active().bus.emit('mail.changed', { accountId })),
    arrived: (accountId) => void mailDesk.look(accountId),
    returned: (subject, why) => tellWindows(() => workspaces.active().bus.emit('notice', { level: 'warn', message: `“${subject}” didn’t go. ${why}. It’s in Drafts` })),
  });
  const calendar = new CalendarStore({
    dir: join(config.dataDir, 'me'),
    vault,
    changed: () => tellWindows(() => workspaces.active().bus.emit('calendar.changed', {})),
    post: {
      from: () => mail.sender(),
      own: () => mail.accounts().map((a) => a.address),
      invite: (m) => mail.invite(m),
    },
  });
  /* What agents have to do with either: rules, words written into the box, and notes in a call. */
  const mailDesk: MailDesk = new MailDesk({
    file: join(config.dataDir, 'me', 'mail-rules.json'),
    mail,
    runtime,
    home: (botId) => workspaces.findBot(botId),
    stores: () => workspaces.stores(),
    changed: (accountId) => tellWindows(() => workspaces.active().bus.emit('mail.changed', { accountId })),
    saw: async (accountId, fresh) => {
      await meetingNotes.saw(fresh);
      await shown.arrived(accountId, fresh);
    },
  });
  const trash = new Trash(join(config.dataDir, 'trash'));
  const shown: ShownJobs = new ShownJobs({
    file: join(config.dataDir, 'me', 'shown-jobs.json'),
    mail,
    desk: mailDesk,
    trash: () => trash,
    home: (botId) => workspaces.findBot(botId),
    paused: () => agentPause.on,
    changed: () => tellWindows(() => workspaces.active().bus.emit('shown.changed', {})),
    say: (say, jobId) => tellWindows(() => workspaces.active().bus.emit('shown.changed', { say, jobId })),
  });
  const meetingNotes: MeetingNotesDesk = new MeetingNotesDesk({
    file: join(config.dataDir, 'me', 'meeting-notes.json'),
    calendar,
    mail,
    desk: mailDesk,
    home: (botId) => workspaces.findBot(botId),
    changed: () => tellWindows(() => workspaces.active().bus.emit('calendar.changed', {})),
    say: (message) => tellWindows(() => workspaces.active().bus.emit('notice', { level: 'info', message })),
  });

  /* The desktop driver (E8.2): macOS and Windows; none elsewhere. */
  const desktopDriver = driverForPlatform();

  /*
   * Saved logins (logins.ts): the passwords in the vault, the list beside it,
   * one for the install. Per person once the server has people of its own.
   */
  const logins = new LoginVault(
    config.dataDir,
    vault,
    { emit: (event, data) => workspaces.active().bus.emit(event, data) },
    { shared: () => people.list().length > 0 },
  );
  /* Every connector result is redacted before an engine hands it to the model: saved keys, their encodings, saved numbers. */
  setConnectorResultFilter(redact);
  /* Keys, cards and bank accounts (credentials.ts), beside the logins and kept the same way. */
  const credentials = new CredentialVault(
    config.dataDir,
    vault,
    { emit: (event, data) => workspaces.active().bus.emit(event, data) },
    { shared: () => people.list().length > 0 },
  );

  /*
   * Install-to-first-answer (firstAnswer.ts): the install's two moments, and
   * the one report, only when Settings › Updates › Share it anonymously is on.
   */
  const firstAnswer = new FirstAnswerService({
    file: join(config.dataDir, 'first-answer.json'),
    url: funnelUrl(config.product.funnelUrl),
    version: DAEMON_VERSION,
    stores: () => workspaces.stores(),
  });

  /*
   * Help make Lobstack cheaper (nexShare.ts): off until the person turns it
   * on in Settings › Memory. Sent with the Lobstack sign-in, read at each send.
   */
  const lobstackSignIn = async (): Promise<{ apiKey: string; baseUrl: string } | null> => {
    const { apiKey, baseUrl: base } = await resolveProvider(
      readProviderSettings(config.providerFile), vault, 'lobstack', config.lobstackApiKey, config.lobstackBaseUrl,
    );
    return apiKey ? { apiKey, baseUrl: base || DEFAULT_LOBSTACK_BASE_URL } : null;
  };
  // On a server several people use, only the owner's own runs count.
  const owner = (): { name: string; shared: boolean } => ({ name: people.ownerName, shared: people.list().length > 0 });
  const nexShare = new NexShareService({ file: join(config.dataDir, 'nex-share.json'), gateway: lobstackSignIn, owner });
  nexShare.start();

  /* Agent activity in the person's own Console (agentRecords.ts): off until they turn it on in Settings › Devices. */
  const agentRecords = new AgentRecordsService({
    file: join(config.dataDir, 'agent-records.json'),
    gateway: lobstackSignIn,
    client: gatewayClientId(config.product, DAEMON_VERSION),
    owner,
  });
  agentRecords.start();

  /* What this computer's agents are called, for the ids already in the person's Console (agentNames.ts). */
  const agentNames = new AgentNamesService({ site: lobstackSignIn, stores: () => workspaces.stores() });

  const workspaces: WorkspaceManager = new WorkspaceManager({
    // A new workspace starts with no agents, so the job-first first run shows.
    seedStarterAgents: false,
    paused: () => agentPause.on,
    liveBrowser,
    logins,
    credentials,
    printing,
    /* What Settings › About and Work › Performance show, for the agents that live here. */
    computer: {
      ...(cloud ? { inCloud: true } : {}),
      about: async () => {
        const a = (await computer?.more.about()) ?? {};
        return { ...a, ...(names.name ? { name: names.name } : {}) };
      },
      load: () => machineWatch.load(),
      ...(computer ? { state: () => computer.state(), setSound: (change) => computer.setSound(change), setBrightness: (level) => computer.setBrightness(level) } : {}),
      battery: () => energy?.battery() ?? Promise.resolve(null),
    },
    ownApps: {
      mail,
      calendar,
      zone: () => personTimeZone(),
      /* A person with their own token here is not the owner, and never reads the owner's mail through an agent. */
      mine: (startedBy) => people.list().length === 0 || startedBy === people.ownerName,
    },
    terminal,
    desktopDriver,
    paymentsFrozen: () => money?.frozen !== false,
    payees: { knows: (id, usd) => money?.knows(id, usd) ?? false, approve: (p) => money?.approve(p) },
    paymentsOverDay: (usd, except) => money?.overDay(usd, except) ?? null,
    userMemory,
    registry,
    runtime,
    renderer,
    describe: (id) => {
      const shared = sync.summary(id);
      return shared ? { shared } : undefined;
    },
    // Read at each run: switching engine in Settings switches this with it.
    // On another engine, the app's Lobstack sign-in still searches (signedInSearch).
    webSearch: async () => runtime.webSearch ?? (await signedInSearch()),
    /* The person's own search keys, read at each run so a key saved in Settings works from the next one. */
    browserEnv: async () => ({ ...(await searchKeyEnv(vault)), HARNESS_CHECK_SOCKET: humanChecks.path }),
    vault,
    workDir: config.workDir,
    dataDir: config.dataDir,
    // Where a bot's create_trigger makes triggers, per workspace.
    triggerTools: (ws) => triggerHub.toolHost(ws.store, ws.bus),
    /*
     * One notifier per workspace, not one for the workspace on screen. A
     * webhook is the only way a person finds out that a bot in a workspace
     * they are not looking at is stuck waiting for them.
     */
    onOpen: (handle) => {
      const offNotify = attachNotifier(handle.bus, handle.store, notifier, {
        ...(config.publicUrl ? { publicUrl: config.publicUrl } : {}),
        onFailure: config.notifyOnFailure,
      });
      // Every workspace's cards can reach the phone, not only the one on screen.
      const relayWs = { id: handle.id, store: handle.store, bus: handle.bus, orchestrator: handle.orchestrator };
      const offRelay = phoneRelay.attach(relayWs);
      const offTelegram = telegramApprovals.attach(relayWs);
      const synced = sync.attach(handle);
      // Every workspace's triggers fire, not only the one on screen.
      const offFirstAnswer = firstAnswer.attach(handle.bus);
      const offNexShare = nexShare.attach(handle.bus, handle.store);
      const offAgentRecords = agentRecords.attach(handle.bus, handle.store);
      const offAgentNames = agentNames.attach(handle.bus);
      const offTriggers = triggerHub.attach({
        id: handle.id,
        store: handle.store,
        bus: handle.bus,
        orchestrator: handle.orchestrator,
        connectors: handle.connectors,
      });
      return () => {
        offNotify();
        offRelay();
        offTelegram();
        synced();
        offTriggers();
        offFirstAnswer();
        offNexShare();
        offAgentRecords();
        offAgentNames();
      };
    },
  });
  money?.countIn(() => workspaces.stores());
  markStartup('daemon.workspacesOpen');
  void phoneRelay.start();
  void telegramApprovals.start();
  manager = workspaces;

  workspaces.startSchedulers();
  sync.start();
  triggerHub.start();

  // Said once, loudly, where a support thread will find it. The same list goes
  // to the client in `bootstrap` so Settings can show it without a log file.
  for (const problem of workspaces.problems) {
    log().error('workspaces', problem.message, { id: problem.id, scope: problem.scope });
  }

  /*
   * The handlers are written against one workspace and stay that way.
   *
   * Every field below that used to be a value is now a getter onto the active
   * workspace, so `deps.store` means what it always meant -- the store for the
   * workspace this call is about -- and not one line of the sixty-odd handlers
   * had to learn that there is more than one.
   */
  /*
   * Standard MCP sign-in comes back to this daemon's own HTTP port, on
   * loopback. The port is read when a sign-in starts rather than now, because
   * `--port=0` only has a number once the server is listening.
   */
  let listeningPort = (): number => config.port;
  /*
   * A few servers (Calendly) register only an https redirect. Theirs is the
   * hand-back page on the same lobstack.ai origin as the one-click relay,
   * which passes the answer on to the loopback route above; a build with no
   * relay origin has no hand-back either, and those connectors say so.
   */
  const handBackOrigin = relayOrigin(loadProduct().oauthRelay);
  const mcpSignIn = new McpSignIn({
    redirectUri: () => away?.callback ?? `http://127.0.0.1:${listeningPort()}${MCP_CALLBACK_PATH}`,
    httpsRedirectUri: handBackOrigin ? `${handBackOrigin}${MCP_CALLBACK_PATH}` : null,
  });

  /*
   * People with their own tokens, for a server several people use. The file
   * lives beside the owner's `token` and is read on every sign-in, so the
   * `lobstack-server token` command can add or revoke while this runs.
   */
  const people = new PeopleStore(config.dataDir, { ownerName: config.ownerName });

  /*
   * Who this computer is logged in to Lobstack as, and its devices
   * (account.ts). Asked once the socket is up, then hourly; a key revoked on
   * lobstack.ai signs this computer out the way Log Out does.
   */
  const account = new AccountService({
    site: async () => {
      const { apiKey, baseUrl } = await resolveProvider(
        readProviderSettings(config.providerFile), vault, 'lobstack', config.lobstackApiKey, config.lobstackBaseUrl,
      );
      return apiKey ? { baseUrl, apiKey } : null;
    },
    onChange: (view) => {
      if (view.status === 'signed-out') agentNames.forget();
      if (view.status === 'ready') agentNames.soon();
      try {
        workspaces.active().bus.emit('account.changed', view);
      } catch {
        /* no workspace open: the window asks with account.get when it connects */
      }
    },
    onRevoked: async () => {
      await signOutLobstack(deps, { revoked: true });
    },
  });

  /*
   * "Use this agent from another app": a loopback door for agents outside the
   * app (Claude Code, Codex, ...), keyed per agent. One that will not open is
   * a Settings line, never a reason not to start.
   */
  let outsideDoor: OutsideDoor | null = null;
  try {
    outsideDoor = await OutsideDoor.open({
      dir: join(config.dataDir, 'outside-apps'),
      hub: outsideLinks,
      find: (botId) => workspaces.findBot(botId) ?? null,
    });
  } catch (err) {
    log().warn('daemon', 'the door for outside apps did not open; agents cannot be used from other apps this run', { err });
  }

  energy = new Energy(join(config.dataDir, 'me', 'energy.json'), computer, () => workspaces.busyRuns());
  energy.start();

  /* Backups: the agents of the workspace on screen, as a pack (packs.ts). */
  const packs = (): PackDeps => {
    const w = workspaces.active();
    return { store: w.store, links: fileLinkStore(join(w.dir, 'shared-items.json')), vault, person: null, appVersion: DAEMON_VERSION };
  };
  const packIn = (text: string): Pack => {
    const got = parsePack(text);
    if (!got.ok) throw new Error(got.problem);
    return got.pack;
  };
  const speechParts = new SpeechParts((view) => tellWindows(() => workspaces.active().bus.emit('speech.changed', view)));
  const speaker = new Speaker();
  const listener = new Listener();
  const backups = new Backups({
    file: join(config.dataDir, 'me', 'backup.json'),
    vault,
    trash,
    changed: (s) => tellWindows(() => workspaces.active().bus.emit('backup.changed', s)),
    wait: async () => {
      const b = await energy!.battery();
      return b !== null && !b.plugged;
    },
    agents: {
      take: () => serialisePack(packFromWorkspace(packs())),
      count: (text) => packDiffers(packs(), packIn(text)),
      put: async (text) => {
        const { changed } = await restorePack(packs(), packIn(text));
        const { bus, store } = workspaces.active();
        for (const skill of changed.skills) bus.emit('skill.updated', { skill });
        for (const bot of changed.bots) bus.emit('bot.updated', { bot });
        for (const routine of changed.routines) bus.emit('routine.updated', { routine });
        bus.emit('presence.updated', { presence: store.presence() });
      },
    },
  });
  backups.start();

  const setup = new SetupFile(join(config.dataDir, 'me', 'setup.json'));
  const moveIn = new MoveIn({ changed: (m) => tellWindows(() => workspaces.active().bus.emit('move.changed', m)) });
  const modelGetter = new ModelGetter({
    dataDir: config.dataDir,
    changed: (o) => tellWindows(() => workspaces.active().bus.emit('local.offered', o)),
    graphics: async () => graphicsGb((await localModels.detect()).hardware),
    ready: async (path, m) => {
      await localModels.start({ model: path, alias: m.name, ...(m.contextSize ? { contextSize: m.contextSize } : {}) });
      await followLocalServer(deps);
      /* It may be the one that answers now, and every window names it. */
      tellWindows(() => workspaces.active().bus.emit('models.changed', {}));
    },
  });

  const deps: RpcDeps = {
    account,
    mcpSignIn,
    people,
    get store() {
      return workspaces.active().store;
    },
    runtime,
    get bus() {
      return workspaces.active().bus;
    },
    get orchestrator() {
      return workspaces.active().orchestrator;
    },
    get dispatcher() {
      return workspaces.active().dispatcher;
    },
    get connectors() {
      return workspaces.active().connectors;
    },
    get repos() {
      return workspaces.active().repos;
    },
    get workspaceDir() {
      return workspaces.active().dir;
    },
    get alarms() {
      return workspaces.active().alarms;
    },
    speech: { parts: speechParts, speaker, listener },
    get scheduler() {
      return workspaces.active().scheduler;
    },
    get jobs() {
      return workspaces.active().jobs;
    },
    get taste() {
      return workspaces.active().taste;
    },
    get improvements() {
      return workspaces.active().improvements;
    },
    get review() {
      return workspaces.active().review;
    },
    get autonomy() {
      return workspaces.active().autonomy;
    },
    liveBrowser,
    webBrowser,
    agentDownloads,
    logins,
    credentials,
    humanChecks,
    terminal,
    computer,
    machineWatch,
    names,
    get energy() {
      return energy ?? undefined;
    },
    printing,
    backups,
    lock,
    agentPause,
    rates: new Rates(join(config.dataDir, 'me', 'rates.json')),
    setup,
    moveIn,
    modelGetter,
    money,
    privacy,
    storeRatings,
    mail,
    mailDesk,
    shown,
    calendar,
    meetingNotes,
    renderer,
    get desktop() {
      return workspaces.active().desktop;
    },
    desktopSupported: desktopDriver !== null,
    vault,
    config,
    workspaces,
    phoneRelay,
    telegramApprovals,
    sync,
    triggers: triggerHub,
    daemonVersion: DAEMON_VERSION,
    inCloud: cloud !== null,
    userMemory,
    firstAnswer,
    nexShare,
    agentRecords,
    outsideAgentConsents: outsideAgentConsents(config.sessionDir, consentKey),
    outsideDoor,
    localModels,
    ...(resolved.engine === 'local' ? { localEngineUrl: resolved.baseUrl } : {}),
  };
  planBus = () => deps.bus;
  models.service.start();
  mail.start();
  mailDesk.start();
  shown.start();
  calendar.start();
  meetingNotes.start();
  localModels.onChange = (status) => deps.bus.emit('local.changed', status);
  localModels.onUrlChange = () => {
    void followLocalServer(deps).catch((err: unknown) => log().warn('local', 'could not move the local engine to the new address', { err }));
  };

  /*
   * GitHub deliveries straight to this daemon (server mode), routed by trigger
   * id ACROSS EVERY WORKSPACE rather than to the active one: a webhook fires
   * whether or not anybody has that workspace open, and delivering workspace
   * B's event into A would start a run on the wrong bot. The hub keeps one
   * ingress per workspace, sharing that workspace's caps with its other sources.
   */
  const http = createHttpServer({
    ...(config.uiDir ? { uiDir: config.uiDir } : {}),
    deliverEvent: async (input) => {
      const ingress = triggerHub.ingressFor(input.triggerId);
      /* An unknown id is indistinguishable from one in a workspace this daemon
         does not hold, and both are the same answer to the sender. */
      if (!ingress) return 'not_found';
      return ingress.deliver({
        triggerId: input.triggerId,
        body: input.body,
        signature: input.signature,
        eventName: input.eventName,
        deliveryId: input.deliveryId,
      });
    },
    version: DAEMON_VERSION,
    isReady: () => ready,
    // Resolved per request against the ACTIVE workspace, like every other
    // getter on `deps`: this server outlives a workspace switch.
    readAttachment: (sha256) => readAttachment(workspaces.active().dir, sha256),
    speak: (id, frame, end) => speaker.redeem(id, frame, end),
    mcpCallback: async (params) => {
      const page = pageAnswer(params) ?? (await mcpSignIn.callback(params));
      return { status: page.status, html: callbackHtml(page, config.uiDir) };
    },
    clientDocument: () => (away ? clientDocument(new URL(away.callback).origin) : null),
  });
  listeningPort = () => {
    const address = http.address();
    return address && typeof address === 'object' ? address.port : config.port;
  };

  const server = await startWsServer({
    host: config.host,
    port: config.port,
    deps,
    // The socket follows the active workspace. `onAny` here re-points itself
    // on a switch, so a client never receives an event from a workspace it is
    // not looking at.
    bus: workspaces,
    token: config.token,
    allowedOrigins: originsFor(config),
    httpServer: http,
    // Off loopback, an origin is no longer evidence of anything, and dev
    // mode cannot relax the token.
    requireToken: config.remote,
    dev: config.dev && !config.remote,
    people,
    ownerName: config.ownerName,
    trustProxy: config.trustProxy,
  });

  /* A new cloud computer has its login, name and agents before anyone can open it, unless lobstack.ai is slow to answer. */
  if (cloud) {
    try {
      thisDevice().inCloud(names.name ?? workspaces.active().store.workspace.get().name);
      /* Settings and the files window say it too, not the host's name for the machine. */
      names.name ??= thisDevice().info().name;
    } catch {
      /* no workspace opened: it keeps the host's name for it */
    }
  }
  const movingIn = cloud ? moveInOnce(cloud, join(config.dataDir, 'me', 'cloud-first-start'), (it) => moveIntoCloud(deps, it)) : null;
  if (movingIn) await Promise.race([movingIn.over, new Promise((r) => setTimeout(r, 20_000))]);

  await new Promise<void>((resolveListen, rejectListen) => {
    http.once('error', rejectListen);
    http.listen(config.port, config.host, () => resolveListen());
  });

  ready = true;
  markStartup('daemon.listening');
  /* Memory, read every two seconds from here on; the timer never keeps the process alive (perf.ts). */
  const stopMemorySampler = startMemorySampler();
  /* A first answer whose report did not get through last time: one more try, if it is switched on. */
  void firstAnswer.maybeSend();
  /* The local model a person turned on last time, and any server a killed daemon left running. */
  void localModels.resume();
  void modelGetter.resume();
  account.start();
  /* A cloud computer sleeps when nobody is connected: held awake for work, and its alarm set (cloud.ts). */
  let cloudWake: CloudWake | null = null;
  if (cloud) {
    const offset = watchOffset(cloud.alarmKey);
    cloudWake = new CloudWake({
      /* Paused, a run under way only waits. */
      working: () => (agentPause.on ? 0 : workingIn(workspaces.opened())) + (movingIn?.busy() ? 1 : 0),
      next: () => (agentPause.on ? null : nextIn(workspaces.opened(), Date.now(), offset)),
      inboxes: () => (agentPause.on ? [] : inboxesIn(workspaces.opened())),
      woke: () => {
        for (const w of workspaces.opened()) w.alarms.look();
        for (const w of workspaces.opened()) void w.scheduler.tick().catch((err: unknown) => log().error('cloud', 'schedules could not be checked', { err }));
        triggerHub.lookNow();
      },
      hold: (ms) => holdAwake(ms),
      tell: tellAlarm(cloud),
    });
    cloudWake.start();
  }
  const auth = await runtime.auth().catch(() => null);
  printBanner(
    config,
    runtime.engine,
    auth?.detail,
    // Guarded, because by this point "there is no active workspace" is a state
    // the daemon deliberately serves in rather than a state it dies in.
    (() => {
      try {
        return workspaces.active().store.bots.list().length;
      } catch {
        return 0;
      }
    })(),
    notifier.kind,
    workspaces.list().length,
    cloud !== null,
  );

  let shuttingDown = false;
  /**
   * `code` is how the shell tells a crash from a quit, and it used to be told
   * neither: every path through here exited 0, including the one reached from
   * `uncaughtException`. So a daemon that died mid-provider-swap looked, from
   * the Tauri side, exactly like a daemon that had been asked to stop — which
   * is why the window could only say "Reconnecting…" and never "it crashed, and
   * here is what it said on the way out".
   */
  const shutdown = async (signal: string, code = 0): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    ready = false;
    stopMemorySampler();
    log().info('daemon', `${signal} — shutting down`);
    /*
     * The local model server first, and waited for: before an update the
     * installer may replace files it holds open (lesson #1, locked DLLs on
     * Windows), and the shell gives this whole shutdown three seconds.
     */
    await Promise.all([modelGetter.close(), moveIn.close()]).catch(() => undefined);
    await localModels.stop().catch(() => undefined);
    // Early, and waited for: Chromium writes the newest cookies as it closes.
    await webBrowser.close().catch(() => undefined);
    await server.close();
    await outsideDoor?.close().catch(() => undefined);
    await new Promise<void>((done) => http.close(() => done()));
    // Every workspace, not the active one: they have all been running.
    mcpSignIn.stopAll();
    phoneRelay.stop();
    telegramApprovals.stop();
    sync.stop();
    energy?.stop();
    cloudWake?.stop();
    backups.stop();
    account.stop();
    agentNames.stop();
    mail.stop();
    calendar.stop();
    meetingNotes.stop();
    shown.stop();
    models.service.stop();
    // What is waiting goes on quit, if it is on (a few seconds at most).
    await Promise.all([nexShare.stop().catch(() => undefined), agentRecords.stop()]);
    await triggerHub.stop();
    // No shell, nor a login or server started in one, outlives the app that opened it, and no agent's sign-in window either.
    await terminal.closeAll();
    closeBrowserSignIns();
    await humanChecks.stop().catch(() => undefined);
    speaker.close();
    listener.close();
    await workspaces.shutdown();
    userMemory?.close();
    await renderer.close();
    await runtime.stop().catch(() => undefined);
    process.exit(code);
  };

  // Started by the desktop shell: when it goes, however it goes, so do we.
  if (launch.fromShell) watchForShellExit(process.stdin, () => void shutdown('the desktop app closed'));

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
    // So the next start can OFFER to report it. Nothing is sent from here.
    recordCrash(log().dir, err);
    // Non-zero, deliberately. A Node process that has thrown past every handler
    // is not one to keep serving from, but the shell must be able to say so
    // rather than reporting a clean stop -- the log tail it shows is only
    // reached when it knows the exit was a crash.
    void shutdown('uncaughtException', 1);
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
  workspaceCount: number,
  cloud: boolean,
): void {
  const scheme = config.publicUrl?.startsWith('https') ? 'wss' : 'ws';
  const lines = [
    ``,
    `  ${config.product.displayName} daemon`,
    `  listening   ${config.uiDir ? 'http' : scheme}://${config.host}:${config.port}`,
    `  engine      ${engine}${authDetail ? ` (${authDetail})` : ''}`,
    `  data        ${config.dataDir}`,
    `  notify      ${notifierKind}`,
    `  workspaces  ${workspaceCount}${workspaceCount > 1 ? ' (all running)' : ''}`,
    `  agents      ${botCount}`,
  ];

  if (config.uiDir) lines.push(`  client      ${config.uiDir}`);
  if (config.publicUrl) lines.push(`  public      ${config.publicUrl}`);

  if (cloud) {
    /* Not the token: what is printed here is kept in the host's logs. */
    lines.push(`  token       held by the front door`);
  } else if (config.remote) {
    lines.push(
      ``,
      `  This daemon is reachable from the network, so every connection needs`,
      `  the token. Open it with:`,
      ``,
      `      ${config.publicUrl ?? `http://${config.host}:${config.port}`}/?token=${config.token}`,
      ``,
      `  Treat that URL like a password. Anyone holding it can act as your agents.`,
      ``,
      `  To let someone else in with their own token, run:`,
      ``,
      `      lobstack-server token add <name>`,
    );
  } else if (config.dev) {
    lines.push(`  dev         a browser at an allowed origin connects without the token (loopback only)`);
  } else if (config.uiDir) {
    // Serving the client on loopback: the token is required here too, so the
    // address to open has to carry it. Same warning as the remote case.
    lines.push(
      ``,
      `  Every connection needs the token. Open the client with:`,
      ``,
      `      http://${config.host.includes(':') ? `[${config.host}]` : config.host}:${config.port}/?token=${config.token}`,
      ``,
      `  Treat that URL like a password.`,
    );
  } else {
    lines.push(`  token       required on every connection`);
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
