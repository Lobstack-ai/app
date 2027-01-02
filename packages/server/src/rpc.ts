import { onScreen, pinned } from './pinned.js';
import {
  isEffort,
  cleanRuntime,
  cleanBotRouting,
  cleanConstraints,
  ASTAC_RUNS_CHOICES,
  HISTORY_RETENTION_CHOICES,
  cleanClientName,
  EMPTY_SHARING,
  ErrorCodes,
  MAX_MEMORY_BUDGET_CHARS,
  MIN_MEMORY_BUDGET_CHARS,
  composeMemorySections,
  fitMemory,
  newId,
  nowIso,
  personBrief,
  starterBrief,
  playsFor,
  teamTemplate,
  templateAvatar,
  freeChannelName,
  botTemplate,
  PROTOCOL_VERSION,
  cleanDeviceName,
  ProtocolError,
  TRIGGER_CATALOG_INFO,
  triggerEntry,
  type Trigger,
  type TriggerKind,
  type ProviderView,
  type SearchSettingsView,
  type ProviderResult,
  type Bootstrap,
  type Id,
  type MethodName,
  type MethodParams,
  type Bot,
  type MethodResults,
  type ThreadView,
  type WorkspaceSwitch,
  renderSkillFile,
  skillLibrary,
  slugify,
  avatarProblem,
  firstHeading,
  groupVersions,
  type LibraryEntry,
  type RunSummary,
  type Run,
  parseMarkdown,
  logoProblem,
  relayProviderFor,
  type Connector,
  connectorUrl,
  type ConnectorCatalogEntry,
  type EventPayloads,
  type OAuthProvider,
  type RelayToken,
  REPORT_KINDS,
  type ReportPayload,
  type Caller,
  type Pack,
  packFileName,
  parsePack,
  serialisePack,
  CHAT,
  declinedOffer,
  teamOfPick,
  CREATE_KINDS,
  looksLikeCorrection,
  withoutSlash,
  type DispatchedRun,
  type Message,
  type RouteDecision,
  cleanSpendingRules,
  looserSpending,
  cleanAccess,
  sanitizeApprovalRules,
  sanitizeToolsOff,
} from '@harness/core';
import { createPrompt, personRoute, routeFor } from './router.js';
import { MAX_SPLIT_TASKS } from './localTools.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Trash } from './trash.js';
import { readdir } from 'node:fs/promises';
import type { MemoryRepo, Store } from '@harness/store';
import type { InboundAttachment } from '@harness/core';
import {
  AttachmentRefused,
  acceptAll,
  store as storeAttachment,
} from './attachments.js';
import { ExtractionFailed, extractDocument, extractableKindFor } from './extract.js';
import type { EventBus } from './bus.js';
import { loadProduct, type ServerConfig } from './config.js';
import { CONNECTOR_CATALOG, catalogEntry } from './connectors/catalog.js';
import { walletSecretProblem } from './builtin/wallet.js';
import { builtinBrowserSpec, type ConnectorManager } from './connectors/manager.js';
import { engineState, installBrowserEngine } from './connectors/browserEngine.js';
import { git, probeRemote, type RepoManager } from './git.js';
import { RelaySignIn, fieldsForToken, ghCliToken, openBrowserSignIn, relayOrigin } from './connectors/signIn.js';
import { MCP_OAUTH_KEY, readStoredOAuth, writeStoredOAuth, type McpSignIn, type StoredOAuth } from './connectors/mcpAuth.js';
import { ChangesError, commitAll, mergeIntoFolder, openPullRequest, pushBranch, readChanges, type ChangesDeps } from './changes.js';
import { grepRepo, readBranches, readFile as readRepoFile, readTree } from './code.js';
import { documentSlug, docxLogo, markdownToDocx } from './docx.js';
import type { Dispatcher } from './dispatch.js';
import { installStarterSkill } from './seed.js';
import { applyPack, fileLinkStore, importSummary, packFromWorkspace, type PackDeps } from './packs.js';
import { resolveMentions } from './dispatch.js';
import { newRelay, planRelay, teamPrompt } from './relay.js';
import { isActiveMember, pickAnswerer } from './channelPick.js';
import { offerAfter } from './channelOffer.js';
import { channelOverview } from './channelOverview.js';
import { alarmHandlers } from './rpcAlarms.js';
import { speechHandlers, type SpeechDeps } from './rpcSpeech.js';
import { cleanPlays, planHandlers } from './rpcPlan.js';
import { relayHandlers } from './rpcRelay.js';
import type { Orchestrator } from './orchestrator.js';
import {
  assertTimeZone,
  assertValidCron,
  daemonTimeZone,
  distilRoutine,
  grantedToolNames,
  nextRunAt,
  type Scheduler,
  rememberPersonZone,
} from './routines.js';
import { channelProblem } from './postTarget.js';
import { catchUpOrRefuse, removeRoutine, stepsOrRefuse, updateRoutine } from './routineService.js';
import { keepDigest, setDigest } from './channelDigest.js';
import { addSkill, removeSkill, updateSkill } from './skillService.js';
import type { TriggerHub } from './triggers/hub.js';
import {
  createTrigger,
  removeTrigger,
  rotateUrl,
  updateTrigger,
  type TriggerServiceDeps,
} from './triggers/service.js';
import { mintTriggerSecret } from './events.js';
import { tableHandlers } from './rpcTables.js';
import { receiptHandlers } from './rpcReceipts.js';
import { memoryHandlers } from './rpcMemory.js';
import { historyHandlers } from './rpcHistory.js';
import { jobHandlers } from './rpcJobs.js';
import { artifactHandlers } from './rpcArtifacts.js';
import { tasteHandlers } from './rpcTaste.js';
import { learningHandlers } from './rpcLearning.js';
import { metricsHandlers } from './rpcMetrics.js';
import { perfHandlers } from './rpcPerf.js';
import { timedRequest } from './perf.js';
import { improvementHandlers } from './rpcImprovements.js';
import { replayHandlers } from './rpcReplay.js';
import { autonomyHandlers } from './rpcAutonomy.js';
import { folderHandlers } from './rpcFolders.js';
import { spaceHandlers } from './rpcSpaces.js';
import { printHandlers } from './rpcPrint.js';
import { permissionHandlers } from './rpcPermissions.js';
import { outsideAgentHandlers } from './rpcOutsideAgents.js';
import { outsideAccessHandlers } from './rpcOutsideAccess.js';
import type { OutsideDoor } from './outsideMcp.js';
import type { AutonomyService } from './autonomy.js';
import { browserHandlers } from './rpcBrowser.js';
import { loginHandlers } from './rpcLogins.js';
import { credentialHandlers } from './rpcCredentials.js';
import { designHandlers } from './rpcDesign.js';
import { modelsHandlers } from './rpcModels.js';
import { KEY_PLACES } from './models/keys.js';
import { workflowHandlers } from './rpcWorkflows.js';
import { computerHolds, deleteData, holds, sweepComputer } from './dataDelete.js';
import type { LiveBrowserHub } from './liveBrowser.js';
import type { LoginVault } from './logins.js';
import type { CredentialVault } from './credentials.js';
import type { HumanCheckDesk } from './humanCheck.js';
import type { TerminalHub } from './terminal.js';
import { terminalHandlers } from './rpcTerminal.js';
import { filesHandlers } from './rpcFiles.js';
import { fileWorkHandlers } from './rpcFileWork.js';
import { computerHandlers } from './rpcComputer.js';
import { moneyHandlers, pinFor } from './rpcMoney.js';
import { astacAboutHandlers } from './rpcAstacAbout.js';
import { astacRulesHandlers } from './rpcAstacRules.js';
import { repeatsHandlers } from './rpcRepeats.js';
import { reportHandlers } from './rpcPrivacy.js';
import { setupHandlers } from './rpcSetup.js';
import { mailHandlers } from './rpcMail.js';
import { shownHandlers } from './rpcShown.js';
import { calendarHandlers, notesHandlers } from './rpcCalendar.js';
import { codeHandlers } from './rpcCode.js';
import { webHandlers } from './rpcWeb.js';
import type { WebBrowsers } from './webBrowsers.js';
import type { AgentDownloads } from './agentDownloads.js';
import type { DesktopService } from './desktop/service.js';
import type { TasteService } from './taste.js';
import type { ImprovementService } from './improvements.js';
import type { ReviewService } from './review.js';
import type { JobService } from './jobs.js';
import { Careful } from './careful.js';
import { systemMemory } from './memory.js';
import { distilSkill } from './skills-distill.js';
import { redact, rememberSecretForRedaction, vaultUpdate, type SecretVault } from './vault.js';
import { PaymentService } from './payments/service.js';
import {
  ReportSendError,
  getPreviousCrash,
  prepareReport,
  reportUrl,
  sendReport,
  setPreviousCrash,
} from './report.js';
import { FirstAnswerService } from './firstAnswer.js';
import { AgentRecordsService } from './agentRecords.js';
import { NexShareService } from './nexShare.js';
import { log } from './logger.js';
import { BYOK_VENDOR_BASE_URL, createRuntime, type ConsentStore } from '@harness/runtime';
import {
  DEFAULT_LOBSTACK_BASE_URL,
  baseUrlRefusal,
  localBaseUrlRefusal,
  bindKey,
  boundOrigin,
  keyDestination,
  readByokCredential,
  readCredential,
  sanitise as sanitiseProviderSettings,
  describeProviders,
  gatewayClientId,
  hasCredential,
  isByokVendor,
  isSelectableEngine,
  normaliseGatewayBaseUrl,
  readProviderSettings,
  resolveProvider,
  webSearchAccess,
  isSearchKeyProvider,
  readSearchKey,
  searchKeyHint,
  writeSearchKey,
  writeByokCredential,
  writeCredential,
  writeProviderSettings,
  type ResolvedProvider,
} from './providers.js';
import { DeviceSignIn, friendlyDeviceName, type DeviceOutcome } from './engineSignIn.js';
import { fetchLobstackBalance } from './lobstackBalance.js';
import { AccountError, type AccountService } from './account.js';
import type { CloudWelcome } from './cloud.js';
import { thisDevice } from './device.js';
import type { RuntimeHost } from './runtimeHost.js';
import type { Renderer } from '@harness/browser/render';
import type { WorkspaceManager } from './workspaces/manager.js';
import { PeopleError, type PeopleStore } from './people.js';
import type { PhoneRelay, TelegramApprovals } from './relay/index.js';
import { SharedHttpError, SharedOffline } from './sync/client.js';
import { SharingError, type SharedSync } from './sync/engine.js';
import type { LocalModels } from './llama/index.js';
import type { LocalPullsView } from '@harness/core';
import { isLibraryModel } from './llama/pulls.js';

/**
 * Method dispatch.
 *
 * One handler per protocol method, each returning the declared result type.
 * The map is typed against `MethodParams`/`MethodResults`, so adding a method
 * to the protocol without implementing it here is a compile error rather than a
 * runtime 404.
 */

export interface RpcDeps {
  store: Store;
  /**
   * How long the relay planner waits for the light model (relay.ts). Absent:
   * its default. 0 plans by the order the agents were named in, without asking
   * -- what tests use, since the mock engine answers a planning question with
   * a tool call.
   */
  relayPlanTimeoutMs?: number;
  /** How Lobstack Code reaches GitHub and the package lists. Absent: the real one. */
  webFetch?: typeof fetch;
  /**
   * How long a channel's pick waits for the lead's light model
   * (channelPick.ts). Absent: its default. 0 skips the model -- the lead
   * answers when the rules are not sure -- which is what tests use.
   */
  pickModelTimeoutMs?: number;
  /**
   * How long each member's light model gets to decide whether to offer help
   * after an answer, in a channel with "Agents speak up" on (channelOffer.ts).
   * Absent: its default. 0 asks no model, so nobody offers.
   */
  offerModelTimeoutMs?: number;
  /** How `media.preview` downloads; tests reach a local server with `allowPrivate`. */
  mediaDownload?: import('./media.js').DownloadOptions;
  /**
   * The person's own memory (`me/memory.db`), outside every workspace. Absent
   * in tests that do not need it and when the file could not be opened; the
   * Memory page then shows workspace memory only.
   */
  userMemory?: MemoryRepo | null;
  /** Delegation for the active workspace. Absent in tests that do not need it. */
  /** Desktop control for the workspace on screen (E8.2). */
  desktop?: DesktopService;
  /** Whether this computer has a desktop driver at all (macOS, Windows). */
  desktopSupported?: boolean;
  /** The live browser view (E8.1). Absent on a daemon without it. */
  liveBrowser?: LiveBrowserHub;
  /** The person's own browser (webBrowser.ts). Absent on a daemon without it. */
  webBrowser?: WebBrowsers;
  /** Files agents want to download, waiting for the person (agentDownloads.ts). */
  agentDownloads?: AgentDownloads;
  /** Saved logins (logins.ts). Absent on a daemon without them. */
  logins?: LoginVault;
  /** Saved keys, cards and bank accounts (credentials.ts). Absent on a daemon without them. */
  credentials?: CredentialVault;
  /** Local models: the llama-server the local engine runs on (llama/). Absent on a daemon without it. */
  localModels?: LocalModels;
  /** The address the running local engine was built with, so it is rebuilt only when that moves. */
  localEngineUrl?: string;
  /** Human checks the bots' browsers met (humanCheck.ts): the notes unattended runs left. */
  humanChecks?: HumanCheckDesk;
  /** The integrated terminal. Absent on a daemon without it. See terminal.ts. */
  terminal?: TerminalHub;
  /** This computer's Wi-Fi, sound, screen and power (computer/). Null where there is no way to them. */
  computer?: import('./computer/index.js').ComputerDriver | null;
  /** What this computer is running and where its space went (computer/load.ts). */
  machineWatch?: import('./computer/load.js').MachineWatch;
  /** Pages, and which printers agents may ask to use (print.ts, printAgents.ts). */
  printing?: import('./printAgents.js').Printing;
  /** What LobstackOS calls this computer. */
  names?: { name: string | null; set(name: string): void };
  /** Agents and the battery (energy.ts). */
  energy?: import('./energy.js').Energy;
  /** Copies of the person's files and agents (backup.ts). */
  backups?: import('./backup.js').Backups;
  /** The person's own wallet and the freeze switch (payments/mine.ts). */
  money?: import('./payments/mine.js').MyMoney;
  /** The Privacy Report's switch (privacy.ts). */
  privacy?: import('./privacy.js').PrivacySettings;
  /** The Store's star ratings (storeRatings.ts). */
  storeRatings?: import('./storeRatings.js').StoreRatings;
  /** The lock screen. Absent on a daemon without one. */
  lock?: import('./lock.js').ScreenLock;
  /** Every agent on this computer, paused or not. */
  /** What money is worth today (rates.ts). */
  rates?: import('./rates.js').Rates;
  agentPause?: import('./pause.js').AgentPause;
  /** First setup, a model for this computer, and moving things in from another one (rpcSetup.ts). */
  setup?: import('./rpcSetup.js').SetupFile;
  modelGetter?: import('./llama/models.js').ModelGetter;
  moveIn?: import('./moveIn.js').MoveIn;
  /** The person's own mail (mail/service.ts) and calendars (calendar/service.ts). Absent on a daemon without them. */
  mail?: import('./mail/service.js').MailService;
  /** Mail rules and what agents write into the box (mail/desk.ts). */
  mailDesk?: import('./mail/desk.js').MailDesk;
  /** Jobs the person showed once (shown.ts). */
  shown?: import('./shown.js').ShownJobs;
  /** Meeting Notes (calendar/notes.ts). */
  meetingNotes?: import('./calendar/notes.js').MeetingNotesDesk;
  calendar?: import('./calendar/service.js').CalendarStore;
  /** Taste (E7): feedback and proposed preferences. Absent on a daemon without it. */
  taste?: TasteService;
  /** Bots that learn, step 2: keep, reject and undo improvements. Absent on a daemon without them. */
  improvements?: ImprovementService;
  /** Bots that learn, step 2: when a bot looks back at its work. */
  review?: ReviewService;
  /** Bots that learn, step 4: earned permissions. Absent on a daemon without them. */
  autonomy?: AutonomyService;
  /**
   * The headless renderer, one per daemon: a person's edit of a design
   * re-renders its PNG and PDF (rpcDesign.ts). Absent: the edit is saved and
   * the person is told the renderings were not updated.
   */
  renderer?: Renderer | null;
  jobs?: JobService;
  /**
   * This daemon's release, reported in the bootstrap so a client whose
   * `protocolVersion` does not match can name what it reached rather than say
   * "an older version". `main.ts` owns the constant; it is passed rather than
   * imported because `main.ts` is the entry point and importing back into it
   * from here would be a cycle.
   */
  daemonVersion: string;
  /** Running as a Lobstack Cloud computer (cloud.ts `cloudSettings`). */
  inCloud?: boolean;
  /**
   * The engine, behind a host that can be replaced while the daemon runs.
   *
   * Typed as the concrete `RuntimeHost` rather than `AgentRuntime` because the
   * provider handlers need `swap`. Every other handler uses it as the interface
   * and does not know the difference.
   */
  runtime: RuntimeHost;
  bus: EventBus;
  orchestrator: Orchestrator;
  /**
   * Who a message reaches, and when the answering stops.
   *
   * Separate from the orchestrator because they answer different questions: the
   * orchestrator knows how to run one bot, and this knows which bots a message
   * is allowed to set off. Keeping the loop brake out of `startRun` also keeps
   * it out of the scheduler's path, which is not a conversation and must not be
   * rate-limited as if it were.
   */
  dispatcher: Dispatcher;
  connectors: ConnectorManager;
  /** Clones and worktrees for this workspace. */
  repos: RepoManager;
  /** One-click sign-in. Injected by tests; otherwise one per daemon, on the product's relay. */
  signIn?: RelaySignIn;
  /**
   * Standard MCP sign-in for hosted connectors. Made by main.ts, which knows
   * the port the callback comes back to; absent (a test that does not need
   * it) means the button answers that sign-in is not available.
   */
  mcpSignIn?: McpSignIn;
  /** "Sign in with Lobstack" for the engine. Injected by tests; otherwise one per daemon. */
  engineSignIn?: DeviceSignIn;
  scheduler: Scheduler;
  /** The voice of this computer (voice/). Absent only in a test harness. */
  speech?: SpeechDeps;
  /** The clock that rings (alarms.ts). Absent only in a test harness. */
  alarms?: import('./alarms.js').Alarms;
  /** Every trigger source, the inbox poller, and the Test button. Absent in some tests. */
  triggers?: TriggerHub;
  vault: SecretVault;
  config: ServerConfig;
  /**
   * The active workspace's directory, where attachment content is written.
   *
   * A getter from `main.ts` like `store` and `bus` above, for the same reason:
   * the active workspace can change under a running daemon, and an attachment
   * must land beside the database that holds its row. A value captured once
   * would write the second workspace's screenshots into the first one's folder.
   */
  workspaceDir: string;
  /**
   * Every workspace on this install.
   *
   * Optional, and absent means exactly one thing: this daemon is running a
   * single database and cannot make another. That is true of a test harness
   * and of a daemon started with `--db=`, and the workspace handlers say so
   * rather than pretending the call worked. Everything else in this object is
   * the ACTIVE workspace's -- `main.ts` supplies those as getters, which is
   * why no handler below had to learn that there is more than one.
   */
  workspaces?: WorkspaceManager;
  /** How `report.send` reaches the network. Injected by tests; otherwise the global fetch. */
  reportFetch?: typeof fetch;
  /**
   * Install-to-first-answer for the whole install (firstAnswer.ts). Absent in
   * tests that do not need it: the active workspace's own moments are shown
   * and there is no switch.
   */
  firstAnswer?: FirstAnswerService;
  /**
   * "Help make Lobstack cheaper" for the whole install (nexShare.ts). Absent
   * in tests that do not need it: off, signed out, and nowhere to send.
   */
  nexShare?: NexShareService;
  /** Agent activity in the person's Console (agentRecords.ts). Absent like nexShare. */
  agentRecords?: AgentRecordsService;
  /**
   * Outside agents' remembered yeses (runtime acpConsent.ts), the same file
   * the engine reads, for Settings to list and forget. Absent in a test
   * harness that doesn't need it: nothing is remembered.
   */
  outsideAgentConsents?: ConsentStore;
  /**
   * The door apps outside Lobstack use an agent through (outsideMcp.ts).
   * Absent in a test harness, or when it could not open: Settings says so.
   */
  outsideDoor?: OutsideDoor | null;
  /**
   * People with their own tokens, on a server several people use. Absent in a
   * test harness and on a daemon built before people existed.
   */
  people?: PeopleStore;
  /** Approve from your phone. Absent in a test harness that does not need it. */
  phoneRelay?: PhoneRelay;
  /** Approve from Telegram, drawn inside the phone view. Absent where the phone relay is. */
  telegramApprovals?: TelegramApprovals;
  /**
   * Who made THIS call. Set by `dispatch` for the one call, from the socket
   * it arrived on; never on the shared object `main.ts` builds.
   *
   * Absent means the call came from inside the process -- a test driving the
   * protocol directly -- and nothing is attributed or refused on identity.
   * Every call from a socket has one: the owner, or a person.
   */
  caller?: Caller;
  /**
   * Shared workspaces through lobstack.ai (`sync/engine.ts`). Absent in a test
   * harness and on a daemon running one database, where sharing says it is
   * not available rather than pretending.
   */
  sync?: SharedSync;
  /**
   * Who this computer is logged in to Lobstack as, and its devices
   * (account.ts). Absent in a test harness that does not need it: the
   * account reads as unavailable and Settings › Devices says so.
   */
  account?: AccountService;
}

/** The name to record for whoever made this call, or null. */
/**
 * A "Bill to" name as typed, tidied, or refused in words: a name the Gateway
 * could not take as a client tag is money nobody could invoice. See clients.ts.
 */
function billToOrRefuse(raw: unknown): string | null {
  const cleaned = cleanClientName(raw);
  if (!cleaned.ok) throw new ProtocolError(ErrorCodes.BAD_REQUEST, cleaned.error);
  return cleaned.name;
}

function callerName(deps: RpcDeps): string | null {
  return deps.caller?.name ?? null;
}

const libraryModel = (name: unknown): string => {
  if (!isLibraryModel(name)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That isn’t a model from the library.');
  return name;
};
async function pullsView(deps: RpcDeps, ask: readonly unknown[]): Promise<LocalPullsView> {
  const pulls = localModelsOf(deps).pulls;
  const names = ask.filter(isLibraryModel).slice(0, 40);
  return { pulls: pulls.list(), sizes: Object.fromEntries(await Promise.all(names.map(async (n) => [n, await pulls.size(n)] as const))) };
}

function requireAdmin(deps: RpcDeps, message = 'Only an admin can add or remove people.'): void {
  if (deps.caller && deps.caller.role !== 'admin') {
    throw new ProtocolError(ErrorCodes.FORBIDDEN, message);
  }
}

const NO_AGENT_RECORDS = new AgentRecordsService({ file: null, gateway: async () => null, client: '', sendAfterMs: null });
const NO_NEX_SHARE = new NexShareService({ file: null, gateway: async () => null, checkEveryMs: null });

/** Help make Lobstack cheaper is the owner's to change: on a shared server a teammate (an admin too) cannot opt everyone in. */
function requireOwner(deps: RpcDeps, message: string): void {
  if (deps.caller && deps.caller.kind !== 'owner') throw new ProtocolError(ErrorCodes.FORBIDDEN, message);
}

/** The daemon's, or one that is off with nowhere to send (tests). */
function nexShareFor(deps: RpcDeps): NexShareService {
  return deps.nexShare ?? NO_NEX_SHARE;
}

/** The daemon's, or one over this workspace alone with nowhere to send (tests). */
function firstAnswerFor(deps: RpcDeps): FirstAnswerService {
  return deps.firstAnswer ?? new FirstAnswerService({ file: null, url: null, version: deps.daemonVersion, stores: () => [deps.store] });
}

function requirePhoneRelay(deps: RpcDeps): PhoneRelay {
  if (!deps.phoneRelay) {
    throw new ProtocolError(ErrorCodes.CONFLICT, 'This daemon does not do phone approvals.');
  }
  return deps.phoneRelay;
}

function requireTelegram(deps: RpcDeps): { relay: PhoneRelay; telegram: TelegramApprovals } {
  const relay = requirePhoneRelay(deps);
  if (!deps.telegramApprovals) {
    throw new ProtocolError(ErrorCodes.CONFLICT, 'This daemon does not do Telegram approvals.');
  }
  return { relay, telegram: deps.telegramApprovals };
}

function requirePeople(deps: RpcDeps): PeopleStore {
  if (!deps.people) {
    throw new ProtocolError(ErrorCodes.CONFLICT, 'This daemon does not keep a list of people.');
  }
  return deps.people;
}

/** A people-file problem as a sentence for the window, not a stack trace. */
function peopleCall<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof PeopleError) throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
    throw err;
  }
}

function requireWorkspaces(deps: RpcDeps): WorkspaceManager {
  if (!deps.workspaces) {
    throw new ProtocolError(
      ErrorCodes.CONFLICT,
      'This daemon is running a single database, so it has no workspaces to switch between.',
    );
  }
  return deps.workspaces;
}

/** The whole new world, in one reply. See `WorkspaceSwitch`. */
async function switchResult(deps: RpcDeps, workspaces: WorkspaceManager): Promise<WorkspaceSwitch> {
  return {
    workspaces: workspaces.list(),
    activeId: workspaces.activeId,
    bootstrap: await bootstrap(onScreen(deps)),
  };
}

type Handler<M extends MethodName> = (
  params: MethodParams[M],
  deps: RpcDeps,
) => Promise<MethodResults[M]> | MethodResults[M];

type HandlerMap = { [M in MethodName]: Handler<M> };

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

/** Messages in one reading of a conversation. More than a person scrolls through, and the same however long it gets. */
const PAGE = 100;
function threadView(store: Store, threadId: Id, from: { before?: Id; reach?: Id } = {}): ThreadView {
  return { thread: store.threads.require(threadId), ...store.threadPage(threadId, { limit: PAGE, ...from }) };
}

async function bootstrap(deps: RpcDeps): Promise<Bootstrap> {
  const { store, runtime, config, workspaces } = deps;
  const [auth, models] = await Promise.all([
    runtime.auth().catch(() => ({
      authenticated: false,
      method: 'none' as const,
      detail: 'The engine is not reachable.',
    })),
    runtime.models().catch(() => []),
  ]);

  const workspace = store.workspace.get();
  /*
   * A daemon with no manager still has a workspace; it just has exactly one
   * and no way to make another. Saying so in the same shape the switcher reads
   * means the client has one code path rather than two, and the switcher
   * simply has nothing to switch to.
   */
  const summaries = workspaces?.list() ?? [
    {
      id: 'default',
      name: workspace.name,
      active: true,
      bots: store.bots.list().length,
      pendingApprovals: store.approvals.listPending().length,
      activeRuns: store.runs.active().length,
      createdAt: workspace.createdAt,
    },
  ];
  const activeId = workspaces?.activeId ?? 'default';

  return {
    protocolVersion: PROTOCOL_VERSION,
    daemonVersion: deps.daemonVersion,
    inCloud: deps.inCloud === true,
    product: {
      id: config.product.id,
      displayName: config.product.displayName,
      shortName: config.product.shortName,
      tagline: config.product.tagline,
      accentColor: config.product.accentColor,
      accentColorDark: config.product.accentColorDark,
    },
    workspace,
    workspaces: summaries,
    activeWorkspaceId: activeId,
    bots: store.bots.list(),
    channels: store.channels.list(),
    presence: store.presence(),
    connectors: store.connectors.list(),
    skills: store.skills.list(),
    routines: store.routines.list(),
    repos: store.repos.list(),
    missedRoutines: store.routineMisses.listOpen(),
    auth,
    models,
    engine: runtime.engine,
    previousCrash: getPreviousCrash(),
    storage: {
      dataDir: config.dataDir,
      // The ACTIVE workspace's database, not the pre-workspaces path in the
      // config. Settings names this file on screen, and naming a file that no
      // longer exists is worse than naming none.
      dbFile: workspaces
        ? workspaces.registry.dbFile(workspaces.activeId)
        : config.dbFile,
      logFile: log().file,
      remote: config.remote,
      ...(deps.vault.keySource ? { vaultKeySource: deps.vault.keySource } : {}),
      problems: (workspaces?.problems ?? []).map((p) => p.message),
    },
    ...(deps.caller
      ? {
          access: {
            you: { name: deps.caller.name, role: deps.caller.role },
            shared: (() => {
              try {
                return deps.people?.shared ?? false;
              } catch {
                return false;
              }
            })(),
          },
        }
      : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Handlers                                                            */
/* ------------------------------------------------------------------ */

/**
 * An agent and its DM, as `bot.create` and `team.create` both make one. The
 * caller has checked the name; presence is the caller's to emit, once.
 */
function makeBot(deps: RpcDeps, p: MethodParams['bot.create']): Bot {
  const bot = deps.store.bots.create({
    name: p.name,
    role: p.role ?? '',
    systemPrompt: p.systemPrompt ?? '',
    ...(p.approvalPolicy ? { approvalPolicy: p.approvalPolicy } : {}),
    ...(p.connectorIds ? { connectorIds: p.connectorIds } : {}),
    // `skillIds` was declared on the method and accepted by the repo but
    // dropped here, so a bot created with skills ticked came back with none
    // and the user had to re-tick them in the drawer to find out.
    ...(p.skillIds ? { skillIds: p.skillIds } : {}),
    ...(p.avatar ? { avatar: p.avatar } : {}),
  });
  // Every bot gets a DM immediately, so the rail is never a dead end.
  deps.store.channels.dmFor(bot.id, bot.name);
  deps.bus.emit('bot.updated', { bot });
  return bot;
}

/** Money leaves only for the person at this computer: their PIN, or the computer's own check, when a PIN is set. Phones have their own keys. */
async function payerIsHere(p: MethodParams['approval.decide'], deps: RpcDeps): Promise<void> {
  if (!deps.lock?.hasPin || (deps.caller !== undefined && deps.caller.kind !== 'owner')) return;
  if (deps.store.approvals.get(p.approvalId)?.kind !== 'payment') return;
  if (p.device && deps.computer?.deviceCheck) {
    if (await deps.computer.checkPerson('Approve a payment').catch(() => false)) return;
    throw new ProtocolError(ErrorCodes.NOT_AUTHENTICATED, `${deps.computer.deviceCheck} didn’t recognize you. Use your PIN`);
  }
  const tried = await deps.lock.tryPin(String(p.pin ?? ''));
  if (tried.ok) return;
  if (tried.reason === 'wait') throw new ProtocolError(ErrorCodes.CONFLICT, `Too many tries. Wait ${Math.ceil(tried.waitMs / 1000)} seconds. Nothing was paid`);
  throw new ProtocolError(ErrorCodes.NOT_AUTHENTICATED, 'That PIN isn’t right. Nothing was paid');
}

export const handlers: HandlerMap = {
  'system.bootstrap': (p, deps) => {
    rememberPersonZone(p?.timeZone);
    return bootstrap(deps);
  },

  /* Run timelines, the run ledger, and tables: see rpcTables.ts. */
  ...tableHandlers,
  /* Shared receipts: see rpcReceipts.ts. */
  ...receiptHandlers,
  /* Memory as items: see rpcMemory.ts. */
  ...memoryHandlers,
  /* Past conversations: see rpcHistory.ts. */
  ...historyHandlers,
  /* What pays for the agents, and which model each uses: see rpcModels.ts and models/. */
  ...modelsHandlers({
    forget: async (deps, vendor) => void (await handlers['provider.forgetKey']({ vendor }, deps)),
    replaced: async (deps, plan) => {
      const settings = readProviderSettings(deps.config.providerFile);
      const vendor = KEY_PLACES[plan as keyof typeof KEY_PLACES]?.vendor;
      if (!vendor || deps.runtime.engine !== 'byok' || settings.byok.vendor !== vendor) return;
      refuseWhileBusy(deps);
      await swapEngine(deps, await resolveProvider(settings, deps.vault, deps.config.engineOverride));
    },
  }),
  /* Several agents in turn: see rpcRelay.ts and relay.ts. */
  ...relayHandlers,
  ...planHandlers,
  ...alarmHandlers,
  ...speechHandlers,
  /* Delegated jobs: see rpcJobs.ts. */
  ...jobHandlers,
  /* The canvas: versions, edits, changes, compare. See rpcArtifacts.ts. */
  ...artifactHandlers,
  /* Taste: thumbs, proposals, kept preferences. See rpcTaste.ts. */
  ...tasteHandlers,
  ...learningHandlers,
  ...metricsHandlers,
  /* Speed and memory, measured here and kept here. See rpcPerf.ts. */
  ...perfHandlers,
  ...improvementHandlers,
  /* Watching and taking over a bot's browser. See rpcBrowser.ts. */
  ...browserHandlers,
  /* Saved logins and the secure form: see rpcLogins.ts. */
  ...loginHandlers,
  /* Keys, cards, bank accounts and their secure form: see rpcCredentials.ts. */
  ...credentialHandlers,
  ...designHandlers,
  ...workflowHandlers,
  /* The integrated terminal, owner only. See rpcTerminal.ts. */
  ...terminalHandlers,
  /* The person's own files, owner only. See rpcFiles.ts. */
  ...filesHandlers,
  ...fileWorkHandlers,
  /* Wi-Fi, sound, power and the lock screen, owner only. See rpcComputer.ts. */
  ...computerHandlers,
  /* The person's own wallet, owner only. See rpcMoney.ts. */
  ...moneyHandlers,
  /* The Privacy Report, Store ratings and skill updates. See rpcPrivacy.ts. */
  ...reportHandlers,
  ...astacAboutHandlers,
  ...astacRulesHandlers,
  ...repeatsHandlers,
  ...setupHandlers,
  /* The person's own mail and calendars, owner only. See rpcMail.ts and rpcCalendar.ts. */
  ...mailHandlers,
  ...shownHandlers,
  ...calendarHandlers,
  ...notesHandlers,
  ...webHandlers,
  ...codeHandlers,
  ...replayHandlers,
  ...autonomyHandlers,
  ...folderHandlers,
  ...spaceHandlers,
  ...printHandlers,
  ...permissionHandlers,
  /* Outside agents' remembered yeses: see rpcOutsideAgents.ts. */
  ...outsideAgentHandlers,
  /* Apps outside Lobstack using an agent: see rpcOutsideAccess.ts. */
  ...outsideAccessHandlers,

  'system.auth': (_p, deps) => deps.runtime.auth(),

  /* ---------------- bots ---------------- */

  'bot.create': (p, deps) => {
    const name = p.name.trim();
    if (!name) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'An agent needs a name.');
    if (deps.store.bots.findByName(name)) {
      throw new ProtocolError(ErrorCodes.CONFLICT, `There is already an agent called ${name}.`);
    }
    refuseBadAvatar(p.avatar);
    const bot = makeBot(deps, { ...p, name });
    deps.bus.emit('presence.updated', { presence: deps.store.presence() });
    return bot;
  },

  'bot.update': async (p, deps) => {
    // Now that the column is actually written, a stale id would surface as a
    // raw foreign-key error; say what happened instead.
    if (p.patch.repoId && !deps.store.repos.get(p.patch.repoId)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That repository has been removed. Choose another.');
    }
    if (p.patch.avatar !== undefined) refuseBadAvatar(p.patch.avatar);
    const patch = { ...p.patch };
    if (patch.billTo !== undefined) patch.billTo = billToOrRefuse(patch.billTo);
    if (patch.thinkingDefault !== undefined && patch.thinkingDefault !== null && !isEffort(patch.thinkingDefault)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Thinking is Quick, Deliberate or Deep.');
    }
    if (patch.autonomyEnabled !== undefined) patch.autonomyEnabled = patch.autonomyEnabled === true;
    /* Runtime (agentRuntime.ts): null for the workspace's, or an agent program's `acp:<id>`; nothing else is one. */
    if (patch.runtime !== undefined && patch.runtime !== null) {
      const runtime = cleanRuntime(patch.runtime);
      if (!runtime) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That isn’t a runtime this app knows.');
      patch.runtime = runtime;
    }
    /* Routing (modelRouting.ts): only a known preset, only the four US companies, a positive limit. */
    if (patch.routing !== undefined) patch.routing = cleanBotRouting(patch.routing);
    // Clearer permissions (migration 48): cleaned, never guessed at. A list that is not one is refused with a sentence.
    try {
      if (patch.approvalRules !== undefined) patch.approvalRules = sanitizeApprovalRules(patch.approvalRules);
      if (patch.toolsOff !== undefined) patch.toolsOff = sanitizeToolsOff(patch.toolsOff);
    } catch (err) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, err instanceof Error ? err.message : 'Those approval rules could not be read.');
    }
    if (patch.learningBudgetUsd !== undefined) {
      const usd = Number(patch.learningBudgetUsd);
      if (!Number.isFinite(usd) || usd < 0 || usd > 5) {
        throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A daily learning budget is between $0 and $5.');
      }
      patch.learningBudgetUsd = Math.round(usd * 100) / 100;
    }
    if (patch.access !== undefined) patch.access = cleanAccess(patch.access, cleanAccess(deps.store.bots.require(p.botId).access));
    if (patch.paused !== undefined) patch.paused = patch.paused === true;
    const bot = deps.store.bots.update(p.botId, patch);
    /* Paused is stopped: what it was doing ends too. */
    if (patch.paused) for (const run of deps.store.runs.active()) if (run.botId === bot.id) await deps.orchestrator.interrupt(run.id).catch(() => undefined);
    deps.bus.emit('bot.updated', { bot });
    deps.bus.emit('presence.updated', { presence: deps.store.presence() });
    return bot;
  },

  'bot.archive': async (p, deps) => {
    // Release the engine sessions first: an archived bot with live sessions
    // still holds MCP server processes.
    await deps.orchestrator.closeSessionsForBot(p.botId);
    deps.store.bots.archive(p.botId);
    const bot = deps.store.bots.get(p.botId);
    if (bot) deps.bus.emit('bot.updated', { bot });
    /*
     * Its routines and triggers stop now, and say why. They stay -- with their
     * instruction, schedule and history -- so moving one to another bot is an
     * edit, not a rewrite. Left on, each would fail at every due time.
     */
    let paused = 0;
    const pausedIds = new Set<Id>();
    for (const routine of deps.store.routines.listByBot(p.botId)) {
      if (!routine.enabled) continue;
      deps.bus.emit('routine.updated', {
        routine: deps.store.routines.update(routine.id, { enabled: false, nextRunAt: null }),
      });
      pausedIds.add(routine.id);
      paused += 1;
    }
    /*
     * Except a channel's daily summary: it belongs to the channel, not to the
     * agent, so it moves to whoever leads now and carries on (channelDigest.ts).
     */
    for (const channel of deps.store.channels.list()) {
      const id = channel.digestRoutineId;
      if (channel.kind !== 'channel' || !id || deps.store.routines.get(id)?.botId !== p.botId) continue;
      keepDigest(deps, channel.id, { resume: pausedIds.has(id) });
      if (pausedIds.has(id) && deps.store.routines.get(id)?.enabled) paused -= 1;
    }
    for (const trigger of deps.store.triggers.list()) {
      if (trigger.botId !== p.botId || !trigger.enabled) continue;
      deps.bus.emit('trigger.updated', { trigger: deps.store.triggers.update(trigger.id, { enabled: false }) });
      paused += 1;
    }
    if (paused > 0) {
      deps.bus.emit('notice', {
        level: 'info',
        message: `Paused ${paused === 1 ? 'one schedule or event' : `${paused} schedules and events`} that ${
          bot?.name ?? 'this agent'
        } ran. Move them to another agent to turn them back on.`,
      });
    }
    deps.bus.emit('presence.updated', { presence: deps.store.presence() });
    return { ok: true };
  },

  /** Deleting an agent, a team or a workspace for good, and what that would take (dataDelete.ts). */
  'data.holds': (p, deps) => holds(deps, paymentsFor(deps), p),
  'data.delete': (p, deps) => {
    requireAdmin(deps, 'Only an admin can delete an agent or a team.');
    return deleteData(deps, paymentsFor(deps), triggerService(deps), p);
  },
  'data.leftovers': (_p, deps) => deps.store.erase.leftovers(),

  /* ---------------- channels ---------------- */

  'channel.create': (p, deps) => {
    const name = p.name.trim().replace(/^#/, '');
    if (!name) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A channel needs a name.');
    const channel = deps.store.channels.create({
      kind: 'channel',
      name,
      memberBotIds: p.memberBotIds,
    });
    deps.bus.emit('channel.updated', { channel });
    return channel;
  },

  /**
   * A team from a template (agent channels, step 9; core teams.ts).
   *
   * Each agent is made from its agent template the way the Agent templates
   * screen makes one -- name, role, brief, approval setting, and its starter
   * skills (from the library when the workspace lacks one) -- through
   * `makeBot`, so it gets its DM like any other. An agent with the template's name that is here and not
   * deleted is REUSED: a person who already has a Ledger wants it on the
   * Finance team, not a second Ledger beside it. A deleted one keeps its name
   * (`bot.create` refuses it too), so the new one is "Ledger 2".
   *
   * No apps are connected: which of the person's connectors an agent should
   * hold is their call, and an agent asks for an app in the chat when a job
   * needs it (request_connector). No agent schedules either: a team's daily
   * summary (step 10, when the template's `digest` says so) is the one
   * schedule it gets.
   */
  'team.create': (p, deps) => {
    const team = typeof p.templateId === 'string' ? teamTemplate(p.templateId) : undefined;
    if (!team) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'There is no team like that to start from.');
    if (p.name !== undefined && typeof p.name !== 'string') {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A channel name is a word or two.');
    }
    const live = deps.store.bots.list();
    const order = [team.lead, ...team.agents.filter((id) => id !== team.lead)];
    const bots: Bot[] = [];
    const by = new Map<string, Id>();
    let made = 0;
    for (const id of order) {
      const t = botTemplate(id);
      if (!t) continue;
      const same = live.find((b) => b.name.trim().toLowerCase() === t.name.toLowerCase());
      if (same) {
        bots.push(same);
        by.set(id, same.id);
        continue;
      }
      let name = t.name;
      for (let n = 2; deps.store.bots.findByName(name); n += 1) name = `${t.name} ${n}`;
      /*
       * The template's starter skills, as the Agent templates screen gives
       * them: the workspace's own copy when it has one, else added from the
       * library through the same path as `skill.addFromLibrary` (idempotent by
       * slug, so two agents wanting one skill share it). A slug the library
       * does not ship is skipped, as that screen skips it.
       */
      const skillIds = t.skillSlugs
        .map((slug) => {
          const here = deps.store.skills.bySlug(slug);
          if (here) return here.id;
          const added = installStarterSkill(deps.store, slug);
          if (added?.added) deps.bus.emit('skill.updated', { skill: added.skill });
          return added?.skill.id;
        })
        .filter((sid): sid is Id => Boolean(sid));
      // Help Desk, Counsel, Ledger...: Lob dressed for the job (core avatars.ts LOB_JOBS).
      const avatar = templateAvatar(t.id);
      bots.push(
        makeBot(deps, {
          name,
          role: t.role,
          systemPrompt: t.systemPrompt,
          approvalPolicy: t.approvalPolicy,
          ...(skillIds.length > 0 ? { skillIds } : {}),
          ...(avatar ? { avatar } : {}),
        }),
      );
      by.set(id, bots.at(-1)!.id);
      made += 1;
    }
    if (bots.length === 0) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That team has no agents to start with.');
    if (made > 0) deps.bus.emit('presence.updated', { presence: deps.store.presence() });

    const taken = deps.store.channels.list({ includeArchived: true }).filter((c) => c.kind === 'channel').map((c) => c.name);
    const channel0 = deps.store.channels.create({
      kind: 'channel',
      name: freeChannelName(p.name?.trim() || team.name, taken),
      memberBotIds: bots.map((b) => b.id),
      purpose: team.purpose,
      leadBotId: bots[0]!.id,
      proactive: true,
    });
    const brief = starterBrief(team.facts, nowIso(), () => newId('brf'));
    deps.store.channels.update(channel0.id, { brief, plays: playsFor(team, (agent) => by.get(agent)) });
    // The daily summary, on as the channel home's switch turns it on (it emits `channel.updated`).
    const channel = team.digest
      ? setDigest(deps, channel0.id, true)
      : deps.store.channels.require(channel0.id);
    if (!team.digest) deps.bus.emit('channel.updated', { channel });
    return { channel, bots };
  },

  /**
   * Change who is in a channel.
   *
   * Removing a bot has to take its sessions away with it. A live session holds
   * the channel's conversation -- `promptFor` has been feeding it the transcript
   * -- so a bot left holding one keeps reading a channel it is no longer in
   * until the daemon restarts. Revoking access has to revoke the thing access
   * bought.
   */
  /*
   * The team fields (purpose, lead, proactive) change only when sent, so the
   * members dialog and the channel home can each send just their own. A lead
   * must be a member: a lead outside the channel would answer messages in a
   * conversation it cannot see.
   */
  'channel.update': async (p, deps) => {
    const before = deps.store.channels.require(p.channelId);
    const members = p.memberBotIds ?? before.memberBotIds;
    if (p.purpose !== undefined && typeof p.purpose !== 'string') {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A purpose is a sentence or two.');
    }
    if (p.leadBotId != null && !members.includes(p.leadBotId)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'The lead has to be a member of the channel.');
    }
    const removed = before.memberBotIds.filter((id) => !members.includes(id));
    let channel = p.memberBotIds ? deps.store.channels.setMembers(p.channelId, p.memberBotIds) : before;
    /* A lead who just left stops leading: the first member does, until someone is chosen. */
    const leadLeft = channel.leadBotId != null && !members.includes(channel.leadBotId) && p.leadBotId === undefined;
    if (p.purpose !== undefined || p.leadBotId !== undefined || p.proactive !== undefined || p.plays !== undefined || leadLeft) {
      channel = deps.store.channels.update(p.channelId, {
        ...(p.purpose !== undefined ? { purpose: p.purpose.trim().slice(0, 500) } : {}),
        ...(p.leadBotId !== undefined ? { leadBotId: p.leadBotId } : leadLeft ? { leadBotId: null } : {}),
        ...(p.proactive !== undefined ? { proactive: Boolean(p.proactive) } : {}),
        ...(p.plays !== undefined ? { plays: cleanPlays(p.plays, members) } : {}),
      });
    }

    if (removed.length > 0) {
      for (const thread of deps.store.threads.listByChannel(p.channelId)) {
        for (const botId of removed) {
          await deps.orchestrator.closeSessionFor(thread.id, botId);
        }
      }
    }
    /* A new lead, or the lead gone from the team: the daily summary goes with the lead. */
    channel = keepDigest(deps, p.channelId);
    deps.bus.emit('channel.updated', { channel });
    return channel;
  },

  /* The channel home's "Daily summary" switch (step 10): a routine on the lead, or none. */
  'channel.setDigest': (p, deps) => setDigest(deps, p.channelId, p.on === true, p.timezone),

  /*
   * The person's edit of the brief (the channel home, step 6). Core's
   * `personBrief` does the rules -- one line each, no repeats, caps, theirs
   * once they touched it -- so an edit can never leave a brief the prompt
   * block or update_brief would not have made. Redacted like everything an
   * agent's prompt will carry.
   */
  'channel.setBrief': (p, deps) => {
    const channel = deps.store.channels.require(p.channelId);
    if (channel.kind !== 'channel') {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Only a channel has a brief, not a direct message.');
    }
    if (!p.brief || typeof p.brief !== 'object') {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A brief is its facts, decisions and questions.');
    }
    const clean = (list: unknown): unknown =>
      Array.isArray(list)
        ? list.map((i) => (i && typeof i === 'object' ? { ...(i as object), text: redact(String((i as { text?: unknown }).text ?? '')) } : i))
        : list;
    const incoming = { facts: clean(p.brief.facts), decisions: clean(p.brief.decisions), questions: clean(p.brief.questions) };
    const brief = personBrief(channel.brief, incoming, nowIso(), () => newId('brf'));
    const updated = deps.store.channels.update(channel.id, { brief });
    deps.bus.emit('channel.updated', { channel: updated });
    return updated;
  },

  /**
   * Delete a channel -- the same shape as `bot.archive`: every member's live
   * session on every thread in it is closed first, so nothing goes on reading
   * a channel it can no longer see, and the channel itself is flagged rather
   * than dropped, so its threads and messages are not orphaned.
   *
   * A DM cannot be reached here: it has no row of its own in the rail's
   * Channels section for a right-click to land on, and it goes away with the
   * bot it belongs to.
   */
  'channel.archive': async (p, deps) => {
    const channel = deps.store.channels.require(p.channelId);
    if (channel.kind !== 'channel') {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A direct message is not a channel to delete.');
    }
    for (const thread of deps.store.threads.listByChannel(p.channelId)) {
      for (const botId of channel.memberBotIds) {
        await deps.orchestrator.closeSessionFor(thread.id, botId);
      }
    }
    deps.store.channels.archive(p.channelId);
    // Its daily summary goes with it: a schedule posting into a deleted channel would land in a DM.
    deps.bus.emit('channel.updated', { channel: keepDigest(deps, p.channelId) });
    return { ok: true };
  },

  /* The channel home, its team strip and its "Waiting on you" tray (steps 6-8): one read, re-read on events. */
  'channel.overview': (p, deps) => channelOverview(deps.store, p.channelId),

  /* ---------------- threads ---------------- */

  'thread.list': (p, deps) => deps.store.threads.listByChannel(p.channelId),

  'thread.get': (p, deps) => threadView(deps.store, p.threadId, p.reach ? { reach: p.reach } : {}),
  'thread.earlier': (p, deps) => threadView(deps.store, p.threadId, { before: String(p.before) }),

  'thread.create': (p, deps) => {
    const channel = deps.store.channels.require(p.channelId);
    if (channel.kind === 'channel' && !channel.memberBotIds.includes(p.botId)) {
      throw new ProtocolError(
        ErrorCodes.BAD_REQUEST,
        'That agent is not a member of this channel.',
      );
    }
    /* The workspace it is started in, checked before there is a conversation. Only the owner has any. */
    const space = p.spaceId !== undefined && (deps.caller === undefined || deps.caller.kind === 'owner') ? deps.store.spaces.get(String(p.spaceId)) : undefined;
    if (space && (space.closedAt || (space.botIds && !space.botIds.includes(p.botId)))) {
      throw new ProtocolError(ErrorCodes.CONFLICT, space.closedAt ? `The ${space.name} workspace is closed.` : `That agent isn’t in the ${space.name} workspace.`);
    }
    const thread = deps.store.threads.create({
      channelId: p.channelId,
      botId: p.botId,
      ...(p.title ? { title: p.title } : {}),
    });
    if (space && deps.store.spaces.put(thread.id, space.id)) deps.bus.emit('spaces.updated', {});
    deps.bus.emit('thread.updated', { thread });
    return thread;
  },

  'thread.archive': async (p, deps) => {
    await deps.orchestrator.closeSession(p.threadId);
    deps.store.threads.archive(p.threadId);
    return { ok: true };
  },

  /**
   * "Not now" on the offer to save this thread as a skill.
   *
   * Emits `thread.updated` like every other change to a thread, so the card
   * disappears from the rule that drew it rather than from a second piece of
   * client state that has to be kept in step with it. There is no undo and no
   * inverse method on purpose: the header still carries "Save as skill", so
   * nothing is actually lost by declining, and an offer you can un-decline is
   * one we would have to ask about twice.
   */
  'thread.dismissSkillHint': (p, deps) => {
    const thread = deps.store.threads.dismissSkillHint(p.threadId);
    deps.bus.emit('thread.updated', { thread });
    return thread;
  },

  /* ---------------- messages ---------------- */

  'message.send': async (p, deps) => {
    const body = p.body.trim();
    /*
     * An attachment with no words is a message.
     *
     * The old check was `if (!body) throw`. Dropping a screenshot in and
     * pressing send, with nothing typed, is an ordinary thing to do and used to
     * be refused with "Nothing to send." while the person was looking at the
     * thing they had just attached.
     */
    const inbound = p.attachments ?? [];
    if (!body && inbound.length === 0) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Nothing to send.');
    }

    /*
     * Checked and hashed BEFORE the message row exists.
     *
     * A refusal after the message is written leaves the person's words in the
     * thread with no file and no explanation, which reads as the attachment
     * having silently failed. Doing it first means a refused attachment refuses
     * the whole send, and the composer still has what they typed.
     */
    /*
     * A PDF or a Word document becomes TEXT here, before anything else looks
     * at it.
     *
     * This is what lets a bot read a document without the rule against binary
     * ever bending. `AttachmentKind` stays `image | text`; the daemon extracts
     * the words and stores THOSE as a text attachment, so `attachmentsFor` and
     * `withAttachedText` need no changes at all and raw binary has no path
     * into a prompt. Not a filter somebody has to keep getting right -- there
     * is simply no code that would carry it.
     *
     * At intake, not at read time, for three reasons: the person who attached
     * it is still standing there when a scan turns out to have no text in it;
     * it happens once instead of on every turn; and a failure is theirs to see
     * rather than something a bot has to explain mid-run.
     */
    const readied: InboundAttachment[] = [];
    for (const a of inbound) {
      const bytes = Buffer.from(a.dataBase64, 'base64');
      const kind = extractableKindFor(a.mediaType);
      if (!kind) {
        readied.push(a);
        continue;
      }
      try {
        const { text } = await extractDocument({ kind, bytes, name: a.name });
        readied.push({
          /* Named so the model knows what it is reading and that it is a
             rendering of something else -- it cannot see the layout, the
             tables or the figures, and a bare filename would imply it had. */
          name: `${a.name} (text)`,
          mediaType: 'text/plain',
          dataBase64: Buffer.from(text, 'utf8').toString('base64'),
        });
      } catch (err) {
        if (err instanceof ExtractionFailed) {
          throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
        }
        throw err;
      }
    }

    let accepted;
    try {
      accepted = acceptAll(
        readied.map((a) => ({
          name: a.name,
          mediaType: a.mediaType,
          data: Buffer.from(a.dataBase64, 'base64'),
        })),
      );
    } catch (err) {
      if (err instanceof AttachmentRefused) {
        throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
      }
      throw err;
    }

    const thread = deps.store.threads.require(p.threadId);
    const channel = deps.store.channels.require(thread.channelId);

    /*
     * Who this message is for.
     *
     * Every @mention that resolves to a member of this channel, plus whichever
     * bot the client named explicitly, de-duplicated — a composer that resolves
     * the leading mention itself must not suppress the rest of the line.
     *
     * The fallback is unchanged and still matters: a message that names nobody
     * goes to the bot the thread was opened for, which is what makes a DM work
     * and what an `@mention` at a non-member falls back to. "Nobody was
     * addressed" is not the same as "nobody answers".
     */
    /*
     * `p.botId` is checked against membership, not trusted.
     *
     * It was trusted before this change, and that was already wrong — but it was
     * wrong in a way that only started a run. It is now the difference between
     * starting a run and handing over the channel: `promptFor` gives the invoked
     * bot up to 8,000 characters of this channel's conversation, so an
     * unchecked `botId` exfiltrates a private channel's contents to the one bot
     * it was created to keep out. `thread.create` already refuses this; so does
     * this now, and loudly, because a client sending it has a bug and silently
     * answering as somebody else would hide it.
     */
    if (
      p.botId &&
      channel.kind === 'channel' &&
      !channel.memberBotIds.includes(p.botId)
    ) {
      throw new ProtocolError(
        ErrorCodes.BAD_REQUEST,
        'That agent is not a member of this channel.',
      );
    }

    /*
     * "Not now" to an agent's offer (agent channels, step 5): recorded, so the
     * thread shows what the person chose and that member offers no more here,
     * and sent to nobody -- an offer turned down is not a question for anyone.
     * Exact (core `declinedOffer`): the body is the choice and the last thing
     * said is that member's open offer; any other message goes on as normal.
     */
    if (channel.kind === 'channel') {
      const declined = declinedOffer({
        body,
        history: deps.store.messages.listByThread(thread.id),
        botId: p.botId ?? null,
        attachments: inbound.length,
      });
      if (declined) {
        const message = deps.store.messages.create({
          threadId: p.threadId,
          authorKind: 'human',
          authorId: 'user',
          bodyMd: body,
          parentId: declined.id,
          triggerDepth: 0,
        });
        deps.bus.emit('message.created', { message });
        deps.store.threads.touch(p.threadId);
        return { message, botMessage: null, runId: null, dispatched: [] };
      }
    }

    const mentioned = resolveMentions(deps.store, body, channel.memberBotIds);
    const targets = [...new Set([...(p.botId ? [p.botId] : []), ...mentioned])];

    /*
     * Nobody named, in a channel of two or more: the channel picks who answers
     * (channelPick.ts) -- the one who answered last for a follow-up, else whose
     * job it plainly is, else the lead's light model, else the lead. It used to
     * be whoever the conversation was opened with, however little the message
     * had to do with them. A DM, and a message that names someone, are as
     * before: `pickAnswerer` returns null for the first and is not asked for
     * the second.
     */
    let picked = targets.length === 0
      ? await pickAnswerer({ store: deps.store, runtime: deps.runtime }, { thread, channel, text: body }, deps.pickModelTimeoutMs)
      : null;
    /*
     * The pick said several members, together (step 2): a team run. The
     * channel's lead leads it when it is one of them, else the first the model
     * named -- and the pick names the lead, so the line under the message says
     * who is taking it.
     */
    const teamPick = teamOfPick(picked, channel.leadBotId, MAX_SPLIT_TASKS);
    const pickedTeam = teamPick?.agents ?? null;
    if (picked && teamPick) picked = { ...picked, botId: teamPick.lead, agents: teamPick.agents };
    const botIds = targets.length > 0 ? targets : [picked?.botId ?? thread.botId];

    /*
     * Chat, delegate or create (router.ts). Decided before the message is
     * written, so it arrives with its chip; for the same bot that was going
     * to answer anyway -- the picked one, as the single target. The pick rides
     * on the same record, so a plain chat that was picked is written too.
     */
    const read = await routeFor(
      { store: deps.store, runtime: deps.runtime, canDelegate: Boolean(deps.jobs) },
      { thread, botIds, text: body, attachments: inbound.length },
    );
    const route: RouteDecision = picked ? { ...read, botId: picked.botId, picked } : read;

    const created = deps.store.messages.create({
      threadId: p.threadId,
      authorKind: 'human',
      authorId: 'user',
      bodyMd: body,
      // A person's message is the root of every chain. Spelled out rather than
      // defaulted, because this is the one place the depth counter starts.
      triggerDepth: 0,
    });
    let message = route === CHAT ? created : deps.store.messages.setRoute(created.id, route);

    /* A reply that corrects the bot ("no, the Tuesday numbers") is feedback (E7). */
    if (deps.taste && looksLikeCorrection(body)) {
      const prior = deps.store.messages.tailByThread(thread.id, 2).filter((m) => m.id !== created.id).at(-1);
      if (prior?.authorKind === 'bot') deps.taste.record({ kind: 'correction', botId: prior.authorId, messageId: created.id, text: body });
    }

    /*
     * Bytes to disk, then the row.
     *
     * This order, not the reverse: a row pointing at content that was never
     * written is a broken image in somebody's thread, while content with no row
     * yet is a file nobody has asked for. Both are recoverable; only one of
     * them is visible.
     */
    const stored = accepted.map((a) => {
      storeAttachment(deps.workspaceDir, a);
      return deps.store.attachments.create({
        messageId: message.id,
        kind: a.kind,
        name: a.name,
        mediaType: a.mediaType,
        bytes: a.data.byteLength,
        sha256: a.sha256,
      });
    });

    deps.bus.emit('message.created', { message, attachments: stored });
    deps.store.threads.touch(p.threadId);

    /* Delegate: a job, with its card here and its work in a thread of its own. */
    if (route.intent === 'delegate' && deps.jobs) {
      const handed = await handOff(deps, message, route);
      return handed;
    }

    // Whoever sent the message started the runs it sets off; on a shared
    // server they are the only one who can approve what those runs ask for.
    const promptForModel =
      route.intent === 'create' && route.kind
        ? createPrompt(body, route.kind)
        : route.source === 'person'
          ? withoutSlash(body)
          : undefined;
    /*
     * Several agents named: they take turns (relay.ts), unless their parts do
     * not depend on each other. The plan -- who goes first, each one's part,
     * and whether they can work together -- is made before anything starts.
     */
    const plan =
      botIds.length > 1
        ? await planRelay({ store: deps.store, runtime: deps.runtime }, { thread, botIds, text: body }, deps.relayPlanTimeoutMs)
        : null;
    /*
     * A team run (agent channels, step 2): in a channel, work that can happen
     * at the same time starts ONLY the lead -- the first one named, or the
     * pick's lead -- told who is on it with it and to split the work with
     * split_work and answer once. Their parts run here, folded under its
     * answer. A DM has nobody to split with, so it keeps the relay.
     */
    const team =
      channel.kind !== 'channel'
        ? null
        : plan?.together
          ? { lead: plan.firstNamed, with: botIds.filter((id) => id !== plan.firstNamed).slice(0, MAX_SPLIT_TASKS) }
          : pickedTeam && picked
            ? { lead: picked.botId, with: pickedTeam.filter((id) => id !== picked!.botId) }
            : null;
    const relayed = Boolean(plan) && !team;
    const dispatched = team
      ? await deps.dispatcher.fromHuman(message, [team.lead], {
          startedBy: callerName(deps),
          ...(isEffort(p.effort) ? { effort: p.effort } : {}),
          promptForModel: teamPrompt({
            ask: promptForModel ?? body,
            teammates: team.with.map((id) => deps.store.bots.get(id)?.name ?? 'a teammate'),
            person: callerName(deps)?.trim() || 'The person',
          }),
        })
      : plan
        ? await deps.dispatcher.startRelay(
            message,
            newRelay(plan, {
              startedBy: callerName(deps),
              ...(isEffort(p.effort) ? { effort: p.effort } : {}),
              ask: promptForModel ?? null,
            }),
          )
        : await deps.dispatcher.fromHuman(message, botIds, {
            startedBy: callerName(deps),
            ...(isEffort(p.effort) ? { effort: p.effort } : {}),
            ...(promptForModel ? { promptForModel } : {}),
          });
    /* The relay was written onto the message after it was read above. */
    if (relayed) message = deps.store.messages.get(message.id) ?? message;
    if (route !== CHAT && dispatched[0]) {
      message = deps.store.messages.setRoute(message.id, { ...route, runId: dispatched[0].runId });
    }
    const first = dispatched[0];
    if (!first) {
      throw new ProtocolError(ErrorCodes.INTERNAL, 'The message reached nobody.');
    }

    const botMessage = deps.store.messages.get(first.messageId);
    if (!botMessage) {
      throw new ProtocolError(ErrorCodes.INTERNAL, 'The run started without a message to fill.');
    }

    /*
     * Agents that speak up (step 5): once this answer is in, maybe one other
     * member offers the next step in its own area. Waits on the answer's run
     * off the send path, so it never delays the answer, and leaves out
     * everyone already on this message. Not after a relay: that is ordered
     * work the person laid out, still going when its first turn ends.
     */
    if (channel.kind === 'channel' && channel.proactive && !relayed) {
      void offerAfter(
        { store: deps.store, runtime: deps.runtime, bus: deps.bus, waitFor: (id) => deps.orchestrator.waitFor(id) },
        { messageId: message.id, runId: first.runId, exclude: team ? [team.lead, ...team.with] : botIds },
        deps.offerModelTimeoutMs,
      );
    }
    return { message, botMessage, runId: first.runId, dispatched };
  },

  /*
   * Switch: another member answers. Only the latest message from a person,
   * because an earlier one has been answered and talked past -- starting
   * someone on it now would reply to a conversation that has moved on. The
   * first pick's run is stopped if it is still going; what it wrote stays,
   * marked stopped, the same as Stop would leave it.
   */
  'message.reassign': async (p, deps) => {
    const message = deps.store.messages.get(p.messageId);
    if (!message || message.authorKind !== 'human') throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That message is not there to switch.');
    const thread = deps.store.threads.require(message.threadId);
    const channel = deps.store.channels.require(thread.channelId);
    if (channel.kind !== 'channel') throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Only a channel has someone else to switch to.');
    if (!isActiveMember(deps.store, channel, p.botId)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That agent is not a member of this channel.');
    }
    const latest = deps.store.messages.listByThread(thread.id).filter((m) => m.authorKind === 'human').at(-1);
    if (latest?.id !== message.id) {
      throw new ProtocolError(ErrorCodes.CONFLICT, 'Only your latest message can go to someone else. Ask them in a new message.');
    }
    const before: RouteDecision = message.route ?? { ...CHAT, botId: thread.botId };
    if (before.intent === 'delegate') {
      throw new ProtocolError(ErrorCodes.CONFLICT, 'That was handed off as a job. Change it from the job’s card.');
    }
    if ((before.picked?.botId ?? before.botId) === p.botId) return { message, botMessage: null };

    /*
     * Can the new agent start? Asked BEFORE the current answer is stopped: an
     * agent already busy in this thread, or out of budget, would otherwise
     * leave the message stopped with nobody on it. The run being stopped, and
     * its teammates' parts (stopped with it), do not count as "busy".
     */
    const stopping = before.runId && deps.store.runs.active().some((r) => r.id === before.runId) ? before.runId : null;
    deps.orchestrator.assertCanStart(message.threadId, p.botId, stopping ? [stopping, ...deps.orchestrator.partsOf(stopping)] : []);
    if (stopping) {
      const parts = deps.orchestrator.partsOf(stopping);
      await deps.orchestrator.interrupt(stopping);
      await deps.orchestrator.waitFor(stopping).catch(() => undefined);
      for (const part of parts) await deps.orchestrator.waitFor(part).catch(() => undefined);
    }
    const { runId, messageId } = await deps.orchestrator.startRun({
      threadId: message.threadId,
      botId: p.botId,
      prompt: message.bodyMd,
      promptForModel: before.intent === 'create' && before.kind ? createPrompt(message.bodyMd, before.kind) : withoutSlash(message.bodyMd),
      trigger: { messageId: message.id, depth: message.triggerDepth },
      startedBy: callerName(deps),
    });
    const routed = deps.store.messages.setRoute(message.id, {
      ...before,
      botId: p.botId,
      runId,
      picked: { botId: p.botId, source: 'person', why: 'You switched it' },
    });
    deps.bus.emit('message.updated', { message: routed });
    return { message: routed, botMessage: deps.store.messages.get(messageId) ?? null };
  },

  'message.reroute': async (p, deps) => {
    const message = deps.store.messages.get(p.messageId);
    if (!message || message.authorKind !== 'human') throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That message is not there to reroute.');
    if (p.intent !== 'chat' && p.intent !== 'delegate' && p.intent !== 'create') throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Chat, delegate or create.');
    if (p.intent === 'create' && (!p.kind || !CREATE_KINDS.includes(p.kind))) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Say what to make.');
    if (p.intent === 'delegate' && !deps.jobs) throw new ProtocolError(ErrorCodes.CONFLICT, 'Delegation is not available in this workspace.');
    const thread = deps.store.threads.require(message.threadId);
    const before: RouteDecision = message.route ?? { ...CHAT, botId: thread.botId };
    if (before.intent === p.intent && (p.intent !== 'create' || before.kind === p.kind)) return { message, botMessage: null };

    /* Undo what the first reading set going, if it is still going. */
    if (before.jobId) {
      const job = deps.store.jobs.get(before.jobId);
      if (job && (job.status === 'in_review' || job.status === 'done')) {
        throw new ProtocolError(ErrorCodes.CONFLICT, 'That job has already come back for review. Accept or discard it there.');
      }
      if (job && !['cancelled', 'discarded', 'failed'].includes(job.status)) await deps.jobs?.cancel(job.id);
    }
    if (before.runId && deps.store.runs.active().some((r) => r.id === before.runId)) {
      await deps.orchestrator.interrupt(before.runId);
      await deps.orchestrator.waitFor(before.runId).catch(() => undefined);
    }

    const route = personRoute({ ...before, botId: before.botId ?? thread.botId }, p.intent, p.kind);
    deps.taste?.record({
      kind: 'reroute',
      botId: route.botId ?? null,
      messageId: message.id,
      text: message.bodyMd.slice(0, 1000),
      before: before.intent === 'create' ? `create:${before.kind}` : before.intent,
      after: p.intent === 'create' ? `create:${p.kind}` : p.intent,
    });
    if (route.intent === 'delegate') {
      const handed = await handOff(deps, message, route);
      return { message: handed.message, botMessage: handed.botMessage };
    }
    const { runId, messageId } = await deps.orchestrator.startRun({
      threadId: message.threadId,
      botId: route.botId!,
      prompt: message.bodyMd,
      ...(route.intent === 'create' && route.kind ? { promptForModel: createPrompt(message.bodyMd, route.kind) } : { promptForModel: withoutSlash(message.bodyMd) }),
      trigger: { messageId: message.id, depth: message.triggerDepth },
      startedBy: callerName(deps),
    });
    const routed = deps.store.messages.setRoute(message.id, { ...route, runId });
    deps.bus.emit('message.updated', { message: routed });
    return { message: routed, botMessage: deps.store.messages.get(messageId) ?? null };
  },

  /* ---------------- runs ---------------- */

  'run.get': (p, deps) => ({
    run: deps.store.runs.require(p.runId),
    steps: deps.store.steps.listByRun(p.runId),
    toolCalls: deps.store.toolCalls.listByRun(p.runId),
  }),

  'run.interrupt': async (p, deps) => {
    await deps.orchestrator.interrupt(p.runId);
    return { ok: true };
  },

  'run.undoPlan': (p, deps) => deps.orchestrator.undoPlan(p.runId),

  'run.undo': async (p, deps) => {
    const result = await deps.orchestrator.undoRun(p.runId, {
      only: p.paths,
      toss: (path) => new Trash(join(deps.config.dataDir, 'trash')).put(path),
    });
    // Help make Lobstack cheaper: a run it shared, or will, now says "undone".
    deps.nexShare?.undone(p.runId);
    return result;
  },

  'run.redo': (p, deps) => deps.orchestrator.redoRun(p.runId),

  'run.resumeFromStep': async (p, deps) =>
    deps.orchestrator.resumeFromStep(p.runId, p.stepId, p.correction, callerName(deps)),

  /* ---------------- approvals ---------------- */

  'approval.list': (_p, deps) => deps.store.approvals.listPending(),

  'approval.history': (p, deps) => deps.store.approvals.listDecided(p.limit ?? 50),

  'approval.decide': async (p, deps) => {
    if (p.decision !== 'deny') await payerIsHere(p, deps);
    /* The answer -- a yes, a no, a reason -- is recorded as feedback in `decideApproval` itself, so the phone's answers count too. */
    await deps.orchestrator.decideApproval(
      p.approvalId,
      p.decision,
      p.feedback,
      deps.caller,
      undefined,
      p.choice === 'turn_on' ? 'turn_on' : null,
      p.edited && typeof p.edited === 'object' ? { ...(p.edited.subject !== undefined ? { subject: p.edited.subject } : {}), ...(p.edited.body !== undefined ? { body: p.edited.body } : {}) } : null,
    );
    return { ok: true };
  },

  /* ---------------- connectors ---------------- */

  'connector.list': (_p, deps) => deps.store.connectors.list(),

  /* A service whose app lobstack.ai has by now is an ordinary log-in, in this build too: no update needed. */
  'connector.catalog': async (_p, deps) => {
    const on = new Set<string>(CONNECTOR_CATALOG.some((e) => e.status === 'requested' && relayProviderFor(e.kind)) ? await signInFor(deps).providers() : []);
    return CONNECTOR_CATALOG.map((e) => {
      if (e.status !== 'requested' || !on.has(relayProviderFor(e.kind) ?? '')) return e;
      const { pendingNote: _n, blocker: _b, ...open } = e;
      return { ...open, status: 'available' as const };
    });
  },

  /*
   * Signing in from the app. See connectors/signIn.ts.
   */
  'connector.signInOptions': async (_p, deps) => {
    const relay = signInFor(deps);
    return { providers: await relay.providers(), relay: relay.relay };
  },

  'connector.signIn': async (p, deps) => {
    const kind = String(p.kind ?? '');
    const entry = catalogEntry(kind);
    if (!entry) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Unknown connector "${kind}".`);
    if (p.connectorId) {
      const existing = deps.store.connectors.get(p.connectorId);
      if (!existing) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That connector has been removed.');
      if (existing.kind !== kind) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That connector is a different kind.');
    }

    /*
     * Which way in. A kind with a relay provider goes through the relay; a
     * hosted server with an address goes straight to the service with
     * standard MCP sign-in. Nothing else signs in.
     */
    const provider = relayProviderFor(kind);
    const relay = signInFor(deps);
    if (provider) {
      if (!relay.relay) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'One-click sign-in isn’t available in this build.');
      // A kind waiting on its vendor signs in only once the relay has an app for it.
      if (entry.status === 'requested' && !(await relay.providers()).includes(provider)) {
        throw new ProtocolError(ErrorCodes.BAD_REQUEST, entry.pendingNote ?? `${entry.label} isn’t available yet.`);
      }
      let claimId = '';
      const started = relay.start(provider, async (outcome) => {
        if (outcome.status !== 'ready') {
          deps.bus.emit('connector.signInResult', {
            claimId,
            status: outcome.status === 'error' ? 'error' : 'expired',
            message: outcome.status === 'error' ? outcome.message : 'The sign-in took too long and was abandoned. Try again.',
          });
          return;
        }
        try {
          const connector = await applyToken(deps, kind, provider, p.connectorId, outcome.token);
          deps.bus.emit('connector.signInResult', { claimId, status: 'done', connectorId: connector.id });
        } catch (err) {
          deps.bus.emit('connector.signInResult', {
            claimId,
            status: 'error',
            message: err instanceof Error ? err.message : 'The token could not be saved.',
          });
        }
      });
      claimId = started.claimId;
      return { ...started, mode: 'relay' as const };
    }

    if (entry.auth !== 'signin' || entry.transport !== 'http' || !entry.url) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, `One-click sign-in isn’t available for “${entry.label}”.`);
    }
    if (entry.status === 'requested') {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, entry.pendingNote ?? `${entry.label} isn’t available yet.`);
    }
    const mcp = deps.mcpSignIn;
    if (!mcp) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Sign-in isn’t available in this build.');

    // Settings for a NEW connector are checked before a browser opens, not after
    // somebody has clicked through a consent screen.
    const newConfig = p.connectorId ? {} : publicConfig(entry, p.config ?? {});
    if (!p.connectorId) {
      for (const field of entry.fields) {
        if (field.required && !field.secret && !newConfig[field.key]) {
          throw new ProtocolError(ErrorCodes.BAD_REQUEST, `${field.label} is required.`);
        }
      }
    }
    const current = p.connectorId ? deps.store.connectors.get(p.connectorId) : undefined;
    const previous = current?.credentialRef ? readStoredOAuth(await deps.vault.get(current.credentialRef)) : null;
    const serverUrl = connectorUrl(entry, current ? storedConfig(current.configJson) : newConfig);
    if (!serverUrl) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `${entry.fields[0]?.label ?? 'Its address'} isn’t right. It looks like ${entry.fields[0]?.placeholder ?? 'a name'}.`);

    let claimId = '';
    let started: { claimId: string; url: string; expiresAt: string };
    try {
      started = await mcp.start(
        {
          serverUrl,
          label: entry.label,
          previous,
          ...(entry.scopes ? { scopes: entry.scopes } : {}),
          ...(entry.clientDoc ? { clientDoc: true } : {}),
          // A described app can only name an address that never changes.
          ...(entry.redirect === 'https' || entry.clientDoc ? { httpsRedirect: true } : {}),
        },
        async (outcome) => {
          if (outcome.status !== 'ready') {
            const message =
              outcome.status === 'error' ? outcome.message : 'The sign-in took too long and was abandoned. Try again.';
            deps.bus.emit('connector.signInResult', {
              claimId,
              status: outcome.status === 'error' ? 'error' : 'expired',
              message,
            });
            return { ok: false, message };
          }
          try {
            const connector = await saveMcpSignIn(deps, entry.kind, p.connectorId, newConfig, outcome.oauth);
            deps.bus.emit('connector.signInResult', { claimId, status: 'done', connectorId: connector.id });
            return { ok: true };
          } catch (err) {
            const message = err instanceof Error ? err.message : 'The sign-in could not be saved.';
            deps.bus.emit('connector.signInResult', { claimId, status: 'error', message });
            return { ok: false, message };
          }
        },
      );
    } catch (err) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, err instanceof Error ? err.message : String(err));
    }
    claimId = started.claimId;
    return { ...started, code: '', mode: 'mcp' as const };
  },

  'connector.signInCancel': (p, deps) => {
    const claimId = String(p.claimId ?? '');
    signInFor(deps).cancel(claimId);
    deps.mcpSignIn?.cancel(claimId);
    return { ok: true };
  },

  'connector.fromGhCli': async (p, deps) => {
    if (p.connectorId) {
      const existing = deps.store.connectors.get(p.connectorId);
      if (!existing) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That connector has been removed.');
      if (existing.kind !== 'github') throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That is not a GitHub connector.');
    }
    const gh = await ghCliToken();
    if (!gh.ok) throw new ProtocolError(ErrorCodes.BAD_REQUEST, gh.message);
    return applyToken(deps, 'github', 'github', p.connectorId, { access_token: gh.token });
  },

  'connector.browserSignIn': async (p, deps) => {
    const connector = deps.store.connectors.get(p.connectorId);
    if (!connector || connector.kind !== 'browser') {
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That browser connector has been removed.');
    }
    const bot = deps.store.bots.get(p.botId);
    if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent no longer exists.');
    const built = await deps.connectors.buildSpec(connector, { botId: bot.id });
    if (!built.spec || built.spec.transport !== 'stdio' || !built.spec.command) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, built.error ?? 'This browser connector can’t start yet.');
    }
    try {
      openBrowserSignIn(
        { command: built.spec.command, args: built.spec.args ?? [], env: built.spec.env ?? {} },
        // Keyed by profile, like bot.browserSignIn, so the two routes cannot
        // open two windows on one profile.
        built.spec.args?.find((a) => a.startsWith('--profile=')) ?? `${connector.id}:${bot.id}`,
        p.url,
        (ok, detail) =>
          deps.bus.emit(
            'notice',
            ok
              ? { level: 'info', message: `${bot.name}’s browser session is saved. It is signed in from its next run.` }
              : { level: 'warn', message: `${bot.name}’s sign-in window: ${detail}` },
          ),
      );
    } catch (err) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, err instanceof Error ? err.message : String(err));
    }
    return { ok: true };
  },

  /*
   * "Sign in to a website", from a bot's profile.
   *
   * The same window the Browser connector used to open, on the profile the
   * bot's built-in browser reads -- `builtinBrowserSpec` builds both, so they
   * cannot disagree about the directory. A bot that still has a Browser
   * connector row uses that row's profile instead, since that is the browser
   * its runs get.
   *
   * With no browser on the machine at all, pressing this is the consent to
   * download one: it is the one moment a person has asked for a window.
   */
  'bot.browserSignIn': async (p, deps) => {
    const bot = deps.store.bots.get(p.botId);
    if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent no longer exists.');
    if (!String(p.url ?? '').trim()) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Sign in needs a web address.');

    const row = bot.connectorIds
      .map((id) => deps.store.connectors.get(id))
      .find((c) => c?.kind === 'browser');
    const fromRow = row ? (await deps.connectors.buildSpec(row, { botId: bot.id })).spec : null;

    if (!fromRow && engineState() === 'missing') {
      deps.bus.emit('notice', { level: 'info', message: 'No Edge or Chrome on this computer — downloading a browser (about 150 MB, once)…' });
      const installed = await installBrowserEngine(() => {});
      if (!installed.ok) throw new ProtocolError(ErrorCodes.BAD_REQUEST, installed.message);
    }
    const spec = fromRow ?? builtinBrowserSpec(bot.id);
    if (spec.transport !== 'stdio' || !spec.command) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'This agent’s browser can’t start yet.');
    }
    /* Opened from a human-check note: once passed, this agent's browser opens in a window (browser/src/launch.ts). */
    const args = p.humanCheck === true ? [...(spec.args ?? []), '--human-check'] : (spec.args ?? []);
    try {
      openBrowserSignIn(
        { command: spec.command, args, env: spec.env ?? {} },
        // One window per profile, whichever way it was opened.
        spec.args?.find((a) => a.startsWith('--profile=')) ?? bot.id,
        p.url,
        (ok, detail) =>
          deps.bus.emit(
            'notice',
            ok
              ? { level: 'info', message: `${bot.name}’s browser session is saved. It is signed in from its next run.` }
              : { level: 'warn', message: `${bot.name}’s sign-in window: ${detail}` },
          ),
      );
    } catch (err) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, err instanceof Error ? err.message : String(err));
    }
    return { ok: true };
  },

  'connector.add': (p, deps) => addConnector(deps, p),

  'connector.update': async (p, deps) => {
    /*
     * The row and its vault entry are read, checked and written in one turn
     * (`vaultUpdate`), row included: two updates of a connector that has no
     * entry yet must not each make one, and a sign-in or a token refresh
     * landing in between is not written over.
     */
    await vaultUpdate(deps.vault, async () => {
      const current = deps.store.connectors.get(p.connectorId);
      if (!current) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That connector has been removed.');
      const entry = catalogEntry(current.kind);
      if (!entry) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Unknown connector "${current.kind}".`);

      // The same rule as add: the catalogue, not the client, says what is secret.
      const secretKeys = new Set(entry.fields.filter((f) => f.secret).map((f) => f.key));
      const known = new Set(entry.fields.map((f) => f.key));
      const config: Record<string, unknown> = { ...storedConfig(current.configJson) };
      const incoming: Record<string, string> = {};
      for (const [key, value] of Object.entries({ ...(p.config ?? {}), ...(p.secrets ?? {}) })) {
        if (!known.has(key)) continue;
        if (secretKeys.has(key)) {
          const v = String(value ?? '').trim();
          // Empty keeps what is stored: the form never shows a secret back.
          if (v) incoming[key] = v;
        } else if (value === '' || value === null || value === undefined) {
          delete config[key];
        } else {
          config[key] = value;
        }
      }

      refuseWalletSecrets(entry, config);
      const stored = current.credentialRef ? await deps.vault.get(current.credentialRef) : {};
      const secrets = { ...stored, ...incoming };
      for (const field of entry.fields) {
        if (!field.required) continue;
        const present = field.secret ? Boolean(secrets[field.key]) : Boolean(config[field.key]);
        if (!present) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `${field.label} is required.`);
      }

      let credentialRef = current.credentialRef;
      if (Object.keys(incoming).length > 0) {
        credentialRef = credentialRef ?? newId('con');
        await deps.vault.put(credentialRef, secrets);
      }

      const label = p.label?.trim();
      deps.store.connectors.update(current.id, {
        ...(label ? { label } : {}),
        config,
        credentialRef,
        // A new key or token is a new account, possibly somebody else's. A label
        // or a setting changed by someone is not, and leaves the name alone.
        ...(deps.caller && Object.keys(incoming).length > 0 ? { addedBy: deps.caller.name } : {}),
      });
    });

    // A running session holds the old server; the next run gets the new one.
    const test = await deps.connectors.test(p.connectorId);
    const settled = deps.store.connectors.require(p.connectorId);
    deps.bus.emit('connector.updated', { connector: settled });
    if (!test.ok) {
      deps.bus.emit('notice', { level: 'warn', message: `${settled.label}: ${test.message}` });
    }
    return settled;
  },

  'connector.remove': async (p, deps) => {
    const connector = deps.store.connectors.require(p.connectorId);
    if (connector.credentialRef) {
      await deps.connectors.endSignIn(connector.credentialRef).catch(() => undefined);
      await deps.vault.remove(connector.credentialRef);
    }
    // Detach it from every bot, or a bot keeps pointing at a connector that
    // no longer exists and silently starts without it on every run.
    for (const bot of deps.store.bots.list({ includeArchived: true })) {
      if (!bot.connectorIds.includes(p.connectorId)) continue;
      const updated = deps.store.bots.update(bot.id, {
        connectorIds: bot.connectorIds.filter((id) => id !== p.connectorId),
      });
      deps.bus.emit('bot.updated', { bot: updated });
    }
    deps.store.connectors.remove(p.connectorId);
    if (!deps.store.connectors.list().some((c) => c.kind === connector.kind)) {
      for (const id of new Careful(deps.store).disconnected(connector.kind)) deps.bus.emit('memory.changed', { scope: 'bot', scopeId: id });
    }
    return { ok: true };
  },

  /**
   * `deep` is the one somebody pressed a button for: it starts the server and
   * reports the tools it actually has. The cheap check stays the default so
   * that adding a connector -- which runs this for you -- never waits on an
   * npx download, and so a caller has to ask for the expensive one.
   */
  'connector.test': async (p, deps) => {
    const result = p.deep
      ? await deps.connectors.probe(p.connectorId)
      : await deps.connectors.test(p.connectorId);
    deps.bus.emit('connector.updated', {
      connector: deps.store.connectors.require(p.connectorId),
    });
    return result;
  },

  /* ---------------- skills ---------------- */

  /* ---------------------------------------------------------------- */
  /* Repositories                                                      */
  /* ---------------------------------------------------------------- */

  'repo.list': (_p, deps) => deps.store.repos.list(),

  /**
   * Add a repository, then clone it in the background.
   *
   * The clone is not awaited. A cold clone of anything real takes longer than
   * a client is willing to wait on one RPC, and the row already carries the
   * state -- `pending` then `cloning` then `ready` or `error` -- so the UI has
   * something true to render the whole way through. Awaiting it here would
   * time the call out and leave the caller with no idea whether it worked.
   */
  'repo.add': async (p, deps) => {
    const name = p.name.trim();
    if (!name) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A repository needs a name.');
    if (deps.store.repos.findByName(name)) {
      throw new ProtocolError(ErrorCodes.CONFLICT, `There is already a repository called "${name}".`);
    }

    /*
     * A folder on this machine takes a different door.
     *
     * Everything below this block is about a URL: parsing it, refusing ssh,
     * keeping a credential out of it. None of that means anything for a path,
     * and running a path through `new URL()` produces "is not a URL" for a
     * folder the person just picked in a native dialog.
     */
    if (p.kind === 'local') {
      const path = p.remoteUrl.trim();
      if (!existsSync(path)) {
        throw new ProtocolError(ErrorCodes.BAD_REQUEST, `There is no folder at "${path}".`);
      }
      if (p.token) {
        /* Refused rather than ignored. A token silently dropped is a token
           the person believes is stored. */
        throw new ProtocolError(
          ErrorCodes.BAD_REQUEST,
          'A folder on this machine needs no token — nothing is fetched over the network.',
        );
      }
      const local = deps.store.repos.create({
        name,
        kind: 'local',
        remoteUrl: path,
        defaultBranch: p.defaultBranch?.trim() || 'main',
        credentialKey: null,
      });
      void deps.repos
        .clone(local.id)
        .then((done) => deps.bus.emit('repo.updated', { repo: done }))
        .catch((err: unknown) => {
          const failed = deps.store.repos.setState(
            local.id,
            'error',
            err instanceof Error ? err.message : String(err),
          );
          deps.bus.emit('repo.updated', { repo: failed });
        });
      return local;
    }

    // https only, and checked here rather than at the clone: an ssh url fails
    // by hanging on a passphrase prompt, which is the worst way to find out.
    let url: URL;
    try {
      url = new URL(p.remoteUrl.trim());
    } catch {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, `"${p.remoteUrl}" is not a URL.`);
    }
    if (url.protocol !== 'https:') {
      throw new ProtocolError(
        ErrorCodes.BAD_REQUEST,
        'Only https remotes are supported. An ssh remote needs a key and an agent, and there ' +
          'is neither here — it would hang waiting for a passphrase.',
      );
    }
    if (url.username || url.password) {
      throw new ProtocolError(
        ErrorCodes.BAD_REQUEST,
        'Leave the credential out of the URL and paste the token separately, so it goes to the ' +
          'vault rather than onto the repository record.',
      );
    }

    const token = p.token?.trim() || (await connectorToken(deps, p.useConnector));
    const credentialKey = token ? `repo:${name}` : null;
    if (token && credentialKey) await deps.vault.put(credentialKey, { token });

    const repo = deps.store.repos.create({
      name,
      remoteUrl: url.toString(),
      defaultBranch: p.defaultBranch?.trim() || 'main',
      credentialKey,
    });

    void deps.repos
      .clone(repo.id)
      .then((done) => deps.bus.emit('repo.updated', { repo: done }))
      .catch((err: unknown) => {
        const failed = deps.store.repos.setState(
          repo.id,
          'error',
          err instanceof Error ? err.message : String(err),
        );
        deps.bus.emit('repo.updated', { repo: failed });
      });

    return repo;
  },

  'home.overview': (_p, deps) => {
    const titled = (run: Run): RunSummary => ({
      run,
      threadTitle: deps.store.threads.get(run.threadId)?.title ?? '',
    });
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const since = new Date(now.getTime() - 24 * 3600_000).toISOString();
    return {
      working: deps.store.runs.active().map(titled),
      recent: deps.store.runs.finishedSince(since, 12).map(titled),
      documents: library(deps, { kind: 'documents', limit: 60 }).slice(0, 5),
      spendTodayUsd: deps.store.runs.spendSince(dayStart),
      firstRun: {
        realTasks: deps.store.runs.realTaskCount(),
        documents: deps.store.artifacts.listAll({ kind: 'documents', limit: 1 }).length,
      },
    };
  },

  'artifact.list': (p, deps) =>
    library(deps, {
      kind: p.kind ?? 'all',
      ...(p.query ? { query: p.query } : {}),
      ...(p.botId ? { botId: p.botId } : {}),
      ...(p.threadId ? { threadId: p.threadId } : {}),
      limit: Math.max(1, Math.min(500, p.limit ?? 300)),
    }),

  'document.docx': (p, deps) => {
    const markdown = typeof p.markdown === 'string' ? p.markdown : '';
    if (!markdown.trim()) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'There is nothing to put in the document.');
    // A reply, not a library: well past any real document and short of a DoS.
    if (markdown.length > 2_000_000) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That is too long for one document.');
    const title = p.title?.trim() || firstHeading(parseMarkdown(markdown)) || 'Document';
    const bytes = markdownToDocx({
      markdown,
      title,
      ...(p.author ? { author: p.author } : {}),
      logo: docxLogo(deps.store.workspace.get().logo),
    });
    return { name: `${documentSlug(title)}.docx`, base64: Buffer.from(bytes).toString('base64') };
  },

  'repo.probe': async (p, deps) => {
    let url: URL;
    try {
      url = new URL(p.remoteUrl.trim());
    } catch {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, `"${p.remoteUrl}" is not a URL.`);
    }
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Only a plain https address can be checked.');
    }
    const token = p.token?.trim() || (await connectorToken(deps, p.useConnector));
    return probeRemote(url.toString(), token);
  },

  'repo.refresh': async (p, deps) => {
    if (!deps.store.repos.get(p.repoId)) {
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'No such repository.');
    }
    const repo = await deps.repos.clone(p.repoId);
    deps.bus.emit('repo.updated', { repo });
    return repo;
  },

  /**
   * What this repository's shell may reach.
   *
   * Validated here rather than trusted, because the socket does no runtime
   * checking of params -- the types are erased -- and this list is handed
   * straight to `netjail`'s matcher. An entry without a port would be dead
   * weight that reads as permission: `allows()` compares `host:port` exactly, so
   * `github.com` alone matches nothing at all while looking to a person like it
   * matches everything on that host.
   */
  'repo.setNetwork': (p, deps) => {
    if (!deps.store.repos.get(p.repoId)) {
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'No such repository.');
    }

    let allow: string[] | null = null;
    if (p.allow !== null && p.allow !== undefined) {
      if (!Array.isArray(p.allow)) {
        throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'An allowlist has to be a list of hosts.');
      }
      const cleaned: string[] = [];
      for (const raw of p.allow) {
        const entry = String(raw).trim().toLowerCase();
        if (!entry) continue;
        if (!/^[a-z0-9.-]+:\d{1,5}$/.test(entry)) {
          throw new ProtocolError(
            ErrorCodes.BAD_REQUEST,
            `"${entry}" needs a port, as in "${entry.split(':')[0]}:443". A host on its own ` +
              `matches nothing, because a port is what stops an allowance for a website also ` +
              `permitting ssh and mail out of the same name.`,
          );
        }
        if (!cleaned.includes(entry)) cleaned.push(entry);
      }
      allow = cleaned;
    }

    const repo = deps.store.repos.update(p.repoId, { networkAllow: allow });
    deps.bus.emit('repo.updated', { repo });
    return repo;
  },

  /*
   * A thread's branch: what changed, and sending it on. See changes.ts.
   * Started by the person, so these do not queue for approval.
   */
  'repo.changes': (p, deps) => changesCall(() => readChanges(changesDeps(deps), p.threadId, p.repoId)),
  'repo.commit': (p, deps) =>
    changesCall(() => commitAll(changesDeps(deps), p.threadId, p.repoId, String(p.message ?? ''))),
  'repo.push': (p, deps) => changesCall(() => pushBranch(changesDeps(deps), p.threadId, p.repoId)),
  'repo.merge': (p, deps) => changesCall(() => mergeIntoFolder(changesDeps(deps), p.threadId, p.repoId)),
  /*
   * The canvas's Code tab, read-only (code.ts). Open to everyone with access,
   * as `repo.changes` is: a person who can see a thread's diff can see the
   * files it is a diff of. Every path is checked there before it is used.
   */
  'repo.branches': (p, deps) => changesCall(() => readBranches(changesDeps(deps), p)),
  'repo.tree': (p, deps) => changesCall(() => readTree(changesDeps(deps), p)),
  'repo.file': (p, deps) => changesCall(() => readRepoFile(changesDeps(deps), p)),
  'repo.grep': (p, deps) => changesCall(() => grepRepo(changesDeps(deps), p)),
  'repo.openPullRequest': (p, deps) =>
    changesCall(() =>
      openPullRequest(changesDeps(deps), {
        threadId: p.threadId,
        repoId: p.repoId,
        title: String(p.title ?? ''),
        body: String(p.body ?? ''),
        ...(p.draft ? { draft: true } : {}),
      }),
    ),

  'repo.remove': (p, deps) => {
    const repo = deps.store.repos.get(p.repoId);
    if (!repo) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'No such repository.');

    // Unbind every bot first, exactly as `skill.remove` and `connector.remove`
    // do. A bot left pointing at a repository that is gone loses `shell` with
    // nothing on screen to say why.
    for (const bot of deps.store.bots.list({ includeArchived: true })) {
      if (bot.repoId !== p.repoId) continue;
      const updated = deps.store.bots.update(bot.id, { repoId: null });
      deps.bus.emit('bot.updated', { bot: updated });
    }

    deps.store.repos.remove(p.repoId);
    // The checkout on disk is left where it is, deliberately: it may hold work
    // that was never pushed, and deleting a person's uncommitted changes to
    // tidy up a database row is not a trade this should make on its own.
    return { ok: true } as const;
  },

  /**
   * Read a folder's own git config, so the one-click "choose a folder" add
   * flow never asks anyone to go find a URL and paste it in.
   *
   * This never runs a clone and never touches the folder itself beyond
   * reading its config -- `repo.add` still does the actual clone, into its
   * own checkout under the data directory, exactly as if the URL had been
   * typed by hand. The two are separate calls on purpose: a person gets to
   * see and correct what was detected (or cancel) before anything is cloned.
   */
  'repo.detectLocal': async (p, deps) => {
    const path = p.path.trim();
    if (!path) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'No folder was chosen.');

    /*
     * `config --get remote.origin.url`, NOT `remote get-url origin`.
     *
     * They disagree, and the difference is somebody else's machine. `git remote
     * get-url` applies the caller's `url.<base>.insteadOf` rewrites before it
     * answers; `git config --get` returns what the repository actually stores.
     *
     * So on a machine carrying the common rule
     *
     *     url.git@github.com:.insteadOf https://github.com/
     *
     * -- which people set to force every fetch through SSH keys -- a perfectly
     * ordinary https clone reports itself as `git@github.com:...` and this guard
     * REFUSES it. The mirror-image rule does the opposite and lets an ssh clone
     * through. Either way the verdict depends on the user's git config rather
     * than on the repository, and the URL recorded afterwards is a rewritten one
     * that means nothing on any other machine.
     *
     * The repository's own answer does not vary by machine, so that is the one
     * both the check and the stored value use.
     */
    const name = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'repo';
    const branch = await git(['symbolic-ref', '--short', 'HEAD'], { cwd: path });

    /*
     * THREE ANSWERS, NOT A REFUSAL.
     *
     * This used to throw: "has no origin remote git can read. It needs to be
     * a clone of a repository that has one, not a fresh or bare working
     * tree." Every word of that was true and it was still the wrong reply,
     * because a folder with no origin is not a mistake -- it is a new
     * project, or work that has never been pushed anywhere, and both are
     * ordinary things to want a bot to work on. The requirement came from an
     * implementation detail (the app clones what you give it) leaking out as
     * a rule about what you are allowed to own.
     */
    const isRepo = await git(['rev-parse', '--git-dir'], { cwd: path });
    if (!isRepo.ok) {
      /* Counted, not listed: the UI says "12 files already in it" so somebody
         can tell an empty folder from one with a project in it before they
         agree to `git init`. Shallow, because a node_modules deep-walk on a
         settings screen is a freeze. */
      let fileCount = 0;
      try {
        fileCount = (await readdir(path)).filter((f) => !f.startsWith('.')).length;
      } catch {
        /* Unreadable is not fatal here; the count is a courtesy. */
      }
      return { kind: 'plain', name, remoteUrl: path, defaultBranch: 'main', fileCount };
    }

    const remote = await git(['config', '--get', 'remote.origin.url'], { cwd: path });
    const remoteUrl = remote.ok ? remote.stdout.trim() : '';

    /*
     * An ssh or git:// origin lands here too, as `local`, which is a better
     * outcome than the old refusal: the app cannot clone it (no agent, no key
     * on disk) but it can work in the repository that is already on the disk
     * in front of it.
     */
    if (!/^https:\/\//.test(remoteUrl)) {
      return {
        kind: 'local',
        name,
        remoteUrl: path,
        defaultBranch: branch.ok ? branch.stdout.trim() : 'main',
      };
    }

    return {
      kind: 'clone',
      name,
      remoteUrl,
      defaultBranch: branch.ok ? branch.stdout.trim() : 'main',
    };
  },

  /**
   * Turn a plain folder into something a bot can work in.
   *
   * `git init` plus one commit, and nothing else. The commit is not
   * ceremony: a repository with no commits has no branch, and a worktree
   * cannot be cut from a branch that does not exist -- so without it the
   * folder would be accepted here and fail later with a message about an
   * invalid reference.
   *
   * Identity is passed per-command rather than written into the repository's
   * config. Setting `user.email` in somebody's project is a side effect they
   * did not ask for and would find later with no idea where it came from.
   */
  'repo.initFolder': async (p, deps) => {
    const path = (p.path ?? '').trim();
    if (!path) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'No folder was chosen.');
    if (!existsSync(path)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, `There is no folder at "${path}".`);
    }

    const already = await git(['rev-parse', '--git-dir'], { cwd: path });
    if (!already.ok) {
      const init = await git(['init', '-b', 'main'], { cwd: path });
      if (!init.ok) {
        throw new ProtocolError(
          ErrorCodes.BAD_REQUEST,
          `Could not make "${path}" a git repository: ${init.stderr.trim()}`,
        );
      }
    }

    const head = await git(['rev-parse', '--verify', 'HEAD'], { cwd: path });
    if (!head.ok) {
      await git(['add', '-A'], { cwd: path });
      const commit = await git(
        [
          '-c',
          'user.name=Lobstack',
          '-c',
          'user.email=app@users.noreply.lobstack.ai',
          'commit',
          /* `--allow-empty`, because an empty folder is a perfectly good place
             to start a project and refusing it would send somebody off to
             create a placeholder file before they were allowed to begin. */
          '--allow-empty',
          '-m',
          'Start of history',
        ],
        { cwd: path },
      );
      if (!commit.ok) {
        throw new ProtocolError(
          ErrorCodes.BAD_REQUEST,
          `Could not make the first commit in "${path}": ${commit.stderr.trim()}`,
        );
      }
    }

    const branch = await git(['symbolic-ref', '--short', 'HEAD'], { cwd: path });
    const name = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'repo';
    void deps;
    return { name, remoteUrl: path, defaultBranch: branch.stdout.trim() || 'main' };
  },

  'skill.list': (_p, deps) => deps.store.skills.list(),

  /**
   * Add a skill from pasted text, or from a SKILL.md a folder drop read for us.
   *
   * Nothing here reaches the network, the vault or the engine. That is the
   * point: a skill works the same on `copilot`, `mock` and `lobstack`, because
   * it is prompt content and every engine has a prompt. Requiring a signed-in
   * Lobstack account to use one would make a portable artefact non-portable.
   */
  'skill.add': (p, deps) => addSkill(deps, { text: p.text ?? '', slugHint: p.slugHint ?? null, sourcePath: p.sourcePath ?? null }),

  'skill.remove': (p, deps) => {
    removeSkill(deps, p.skillId);
    return { ok: true };
  },

  'skill.rename': (p, deps) => {
    const slug = slugify(p.slug ?? '');
    const existing = deps.store.skills.bySlug(slug);
    if (existing && existing.id !== p.skillId) {
      throw new ProtocolError(
        ErrorCodes.BAD_REQUEST,
        `A skill called "${slug}" is already here. Names are how skills are told apart.`,
      );
    }
    const skill = deps.store.skills.rename(p.skillId, slug, p.title?.trim() || slug);
    deps.bus.emit('skill.updated', { skill });
    return skill;
  },

  /**
   * Edit a skill in place. M2.4.
   *
   * The size check is `skill.add`'s, on the same constant, and it has to be
   * here as well as there: `MAX_SKILL_CHARS` is a bound on what goes into every
   * future prompt, and a limit enforced on only one of the two doors that write
   * a body is not a limit. A paste being refused while a typed edit of the same
   * 80,000 characters succeeds is the shape of that bug.
   */
  'skill.update': (p, deps) =>
    updateSkill(deps, p.skillId, {
      ...(p.title !== undefined ? { title: p.title } : {}),
      ...(p.description !== undefined ? { description: p.description } : {}),
      ...(p.body !== undefined ? { body: p.body } : {}),
      ...(p.version !== undefined ? { version: p.version } : {}),
      ...(p.author !== undefined ? { author: p.author } : {}),
      ...(p.license !== undefined ? { license: p.license } : {}),
      ...(p.category !== undefined ? { category: p.category } : {}),
      ...(p.tags !== undefined ? { tags: p.tags } : {}),
    }, { source: 'user', createdBy: callerName(deps) }),

  /** Hand the file back out, so a skill can leave for another agent. */
  'skill.export': (p, deps) => {
    const s = deps.store.skills.require(p.skillId);
    return {
      filename: `${s.slug}/SKILL.md`,
      text: renderSkillFile({
        slug: s.slug,
        title: s.title,
        description: s.description,
        body: s.body,
        version: s.version,
        author: s.author,
        license: s.license,
        category: s.category,
        tags: s.tags,
      }),
    };
  },

  /**
   * `distilSkill`'s endpoint: `skill.saveFromThread`, next to
   * `routine.saveFromThread` in the same way the two functions sit next to
   * each other in `skills-distill.ts`/`routines.ts`. Same mechanical
   * distillation, different destination — a schedule versus a document a bot
   * reads on every turn.
   */
  'skill.saveFromThread': (p, deps) => {
    const name = p.name.trim();
    if (!name) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A skill needs a name.');
    const skill = distilSkill(deps.store, p.threadId, name);
    deps.bus.emit('skill.updated', { skill });
    return skill;
  },

  /**
   * The starter skills, marked against this workspace by slug.
   *
   * Seeding installs a few, once, so without this a workspace created before a
   * release never sees the skills that release added.
   */
  'skill.library': (_p, deps) => skillLibrary(deps.store.skills.list().map((s) => s.slug)),

  /**
   * Install one from the library, through the seeder's own path.
   *
   * Idempotent: a slug already here is handed back untouched and nothing is
   * announced, since nothing changed. An unknown slug is refused by name rather
   * than turned into an empty skill.
   */
  'skill.addFromLibrary': (p, deps) => {
    const slug = String(p.slug ?? '').trim();
    const result = slug ? installStarterSkill(deps.store, slug) : undefined;
    if (!result) {
      throw new ProtocolError(
        ErrorCodes.NOT_FOUND,
        slug ? `There is no skill called "${slug}" in the library.` : 'Say which skill to add.',
      );
    }
    if (result.added) deps.bus.emit('skill.updated', { skill: result.skill });
    return result;
  },

  /* ---------------- triggers (M3) ---------------- */

  'trigger.list': (_p, deps) => deps.store.triggers.list(),
  'trigger.catalog': () => TRIGGER_CATALOG_INFO,

  /**
   * Make a trigger. Every rule lives in `triggers/service.ts`, shared with a
   * bot's `create_trigger`, so the screen and a bot cannot disagree about what
   * a valid trigger is. `requires` from the GitHub catalogue is enforced there
   * too: the socket does no runtime validation of params.
   */
  'trigger.create': async (p, deps) => {
    const made = await createTrigger(
      triggerService(deps),
      {
        botId: p.botId,
        name: p.name,
        ...(p.source !== undefined ? { source: p.source } : {}),
        ...(p.kind !== undefined ? { kind: p.kind } : {}),
        ...(p.instructionMd !== undefined ? { instructionMd: p.instructionMd } : {}),
        ...(p.repoFilter !== undefined ? { repoFilter: p.repoFilter } : {}),
        ...(p.actorLogin !== undefined ? { actorLogin: p.actorLogin } : {}),
        ...(p.config !== undefined ? { config: p.config } : {}),
        ...(p.filter !== undefined ? { filter: p.filter } : {}),
        ...(p.postChannelId !== undefined ? { postChannelId: p.postChannelId } : {}),
        ...(p.maxPerMinute !== undefined ? { maxPerMinute: p.maxPerMinute } : {}),
        ...(p.maxPerDay !== undefined ? { maxPerDay: p.maxPerDay } : {}),
        ...(p.enabled !== undefined ? { enabled: p.enabled } : {}),
        ...(p.signingSecret !== undefined ? { signingSecret: p.signingSecret } : {}),
        ...(p.viaInbox !== undefined ? { viaInbox: p.viaInbox } : {}),
      },
      'person',
    );
    return made;
  },

  'trigger.update': (p, deps) => {
    const { triggerId, ...patch } = p;
    return updateTrigger(triggerService(deps), triggerId, patch);
  },

  'trigger.rotateSecret': async (p, deps) => {
    const trigger = deps.store.triggers.require(p.triggerId);
    if (trigger.source !== 'github') {
      throw new ProtocolError(
        ErrorCodes.BAD_REQUEST,
        'Only a GitHub event has a secret this app makes. For a webhook, paste the sender’s own secret instead.',
      );
    }
    const secret = mintTriggerSecret();
    await deps.vault.put(trigger.secretRef, { secret });
    rememberSecretForRedaction(secret);
    return { secret };
  },

  'trigger.remove': async (p, deps) => {
    await removeTrigger(triggerService(deps), p.triggerId);
    return { ok: true as const };
  },

  'trigger.test': async (p, deps) => {
    const engine = deps.triggers?.engineFor(deps.store);
    if (!engine) throw new ProtocolError(ErrorCodes.CONFLICT, 'Events are not running in this workspace.');
    const out = await engine.test(p.triggerId, { dryRun: p.dryRun === true });
    if (out.outcome === 'ran') {
      return {
        outcome: 'ran' as const,
        runId: out.runId,
        threadId: out.threadId,
        message:
          p.dryRun === true
            ? 'A dry run started with a sample event. The agent is working in a new conversation; nothing it would change is changed.'
            : 'It ran with a sample event. The agent is working in a new conversation.',
      };
    }
    return {
      outcome: out.outcome,
      runId: null,
      threadId: null,
      message: 'detail' in out && out.detail ? out.detail : TEST_REFUSALS[out.outcome] ?? 'It did not run.',
    };
  },

  'trigger.rotateUrl': (p, deps) => rotateUrl(triggerService(deps), p.triggerId),

  'trigger.inboxStatus': (_p, deps) =>
    deps.triggers?.status() ?? { signedIn: false, polling: false, webhookTriggers: 0, lastPollAt: null, problem: null },

  'trigger.connectorTools': async (p, deps) => {
    try {
      return { tools: await deps.connectors.readOnlyTools(p.connectorId) };
    } catch (err) {
      throw new ProtocolError(
        ErrorCodes.CONFLICT,
        `Could not ask that connector for its tools: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  },

  'trigger.events': (p, deps) => {
    deps.store.triggers.require(p.triggerId);
    return deps.store.triggers.listEvents(p.triggerId, Math.min(Math.max(p.limit ?? 50, 1), 200));
  },

  /**
   * Distil a trigger from a thread that already worked.
   *
   * THE ONLY WAY A TRIGGER EARNS AN ALLOWLIST. An event run is unattended, so
   * `applyApprovalPolicy` auto-denies every non-read-only call and denies `shell`
   * outright -- a trigger made from scratch can read and report and nothing else,
   * which is the honest default and reads as broken unless the UI says so. A
   * thread where the work already happened with a person watching is the evidence
   * that earns more, and `grantedToolNames` takes only the calls that SUCCEEDED,
   * so a call the human refused cannot arrive this way.
   */
  'trigger.saveFromThread': (p, deps) => {
    const entry = triggerEntry(p.kind);
    if (!entry) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'No such kind of event.');

    const name = p.name.trim();
    if (!name) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'An event needs a name.');

    const thread = deps.store.threads.require(p.threadId);
    const done = deps.store.runs.listByThread(p.threadId).filter((r) => r.status === 'done');
    if (done.length === 0) {
      throw new ProtocolError(
        ErrorCodes.CONFLICT,
        'Nothing in this thread finished successfully, so there is no event to save yet.',
      );
    }

    return makeTrigger(deps, {
      botId: thread.botId,
      name,
      kind: p.kind,
      instructionMd: entry.instructionMd,
      repoFilter: null,
      actorLogin: null,
      toolAllowlist: grantedToolNames(deps.store, p.threadId),
      sourceThreadId: p.threadId,
    });
  },

  /* ---------------- routines ---------------- */

  'routine.list': (_p, deps) => deps.store.routines.list(),

  'routine.create': (p, deps) => {
    const name = p.name.trim();
    const instruction = (p.instructionMd ?? '').trim();
    if (!name) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A schedule needs a name.');
    // A workflow's steps carry the work; its instruction is only its description.
    const steps = stepsOrRefuse(deps.store, p.steps);
    if (!instruction && !steps) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A schedule needs an instruction.');
    }
    const bot = deps.store.bots.get(p.botId);
    if (!bot || bot.archived) {
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent does not exist.');
    }
    if (p.scheduleCron) assertValidCron(p.scheduleCron);
    const timezone = assertTimeZone(p.timezone) ?? daemonTimeZone();
    const channelIssue = channelProblem(deps.store, bot.id, p.postChannelId);
    if (channelIssue) throw new ProtocolError(ErrorCodes.BAD_REQUEST, channelIssue);

    const created = deps.store.routines.create({
      botId: p.botId,
      name,
      instructionMd: instruction,
      // A hand-written routine has no source thread to learn an allowlist from,
      // so an empty list means "no restriction" -- the bot's own connectors and
      // approval policy are what bound it, exactly as in a conversation.
      toolAllowlist: p.toolAllowlist ?? [],
      sourceThreadId: null,
      scheduleCron: p.scheduleCron ?? null,
      timezone,
      postChannelId: p.postChannelId ?? null,
      catchUp: p.catchUp === undefined ? 'ask' : catchUpOrRefuse(p.catchUp),
      steps,
    });
    // Arm it here: `routines.create` always stores a null next-run time, and
    // only the scheduler's boot pass fills those in, so a routine created after
    // boot would sit dormant until the next restart.
    const routine = created.scheduleCron
      ? deps.store.routines.update(created.id, {
          nextRunAt: nextRunAt(created.scheduleCron, new Date(), created.timezone),
        })
      : created;
    deps.bus.emit('routine.updated', { routine });
    return routine;
  },

  'routine.saveFromThread': (p, deps) => {
    const name = p.name.trim();
    if (!name) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A schedule needs a name.');
    const timezone = assertTimeZone(p.timezone) ?? daemonTimeZone();
    const routine = distilRoutine(deps.store, p.threadId, name, p.scheduleCron ?? null, timezone);
    const armed = routine.scheduleCron
      ? deps.store.routines.update(routine.id, {
          nextRunAt: nextRunAt(routine.scheduleCron, new Date(), routine.timezone),
        })
      : routine;
    deps.bus.emit('routine.updated', { routine: armed });
    return armed;
  },

  'routine.update': (p, deps) => updateRoutine(deps, p.routineId, p.patch),

  'routine.run': (p, deps) =>
    deps.scheduler.run(p.routineId, { unattended: false, startedBy: callerName(deps), dryRun: p.dryRun === true }),
  'routine.catchUp': (p, deps) => deps.scheduler.catchUp(p.missId, callerName(deps)),
  'routine.dismissMissed': (p, deps) => {
    deps.scheduler.dismissMissed(p.missId);
    return { ok: true as const };
  },

  'routine.remove': (p, deps) => {
    removeRoutine(deps, p.routineId);
    return { ok: true };
  },

  /* ---------------- workspace ---------------- */

  /**
   * The name lives in two places, and both are written here.
   *
   * The database row is the authority -- it is what the bots read and what
   * survives the workspace being copied to another machine. The registry's
   * index is a cache of it, so that listing workspaces does not mean opening
   * every database file. A rename that wrote only one of them would show the
   * old name in the switcher until the next restart.
   */
  'workspace.update': (p, deps) => {
    /*
     * A workspace has to have a name, and this is where that is enforced.
     *
     * Settings saves this field on blur, so clearing it and tabbing away used
     * to write an empty string straight through. Nothing complained, and two
     * things then went wrong at once: the switcher rendered a chevron with no
     * label beside it, and -- since workspaces -- the name is what the
     * directory is derived from, so `workspaceSlug('')` fell back to the
     * literal "workspace" and the database ended up at
     * `workspaces/workspace/harness.db` with nothing on screen explaining it.
     * `workspace.create` and `workspace.rename` already refused a blank name;
     * this one was the hole.
     */
    const patch = { ...p.patch };
    if (patch.name !== undefined) {
      patch.name = patch.name.trim();
      if (!patch.name) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A workspace needs a name.');
      if (patch.name.length > 60) {
        throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That name is too long for a workspace.');
      }
    }
    if (patch.memoryBudgetChars !== undefined) {
      // A budget of zero would silently cut every note from every prompt, and
      // an enormous one is the unbounded prompt this setting exists to stop.
      const n = Math.floor(Number(patch.memoryBudgetChars));
      if (!Number.isFinite(n) || n < MIN_MEMORY_BUDGET_CHARS || n > MAX_MEMORY_BUDGET_CHARS) {
        throw new ProtocolError(
          ErrorCodes.BAD_REQUEST,
          `The memory budget must be between ${MIN_MEMORY_BUDGET_CHARS} and ${MAX_MEMORY_BUDGET_CHARS} characters.`,
        );
      }
      patch.memoryBudgetChars = n;
    }
    if (patch.logo !== undefined) {
      const problem = logoProblem(patch.logo);
      if (problem) throw new ProtocolError(ErrorCodes.BAD_REQUEST, problem);
    }
    if (patch.billTo !== undefined) patch.billTo = billToOrRefuse(patch.billTo);
    if (patch.routeWithModel !== undefined) patch.routeWithModel = patch.routeWithModel === true;
    if (patch.labsDesktop !== undefined) patch.labsDesktop = patch.labsDesktop === true;
    if (patch.labsPayments !== undefined) patch.labsPayments = patch.labsPayments === true;
    if (patch.labsLearning !== undefined) patch.labsLearning = patch.labsLearning === true;
    if (patch.labsLearningImprovements !== undefined) patch.labsLearningImprovements = patch.labsLearningImprovements === true;
    if (patch.labsLearningAutonomy !== undefined) patch.labsLearningAutonomy = patch.labsLearningAutonomy === true;
    if (patch.modelRouting !== undefined) patch.modelRouting = cleanConstraints(patch.modelRouting);
    if (patch.desktopApps !== undefined) {
      if (!Array.isArray(patch.desktopApps)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'The app list must be a list of names.');
      patch.desktopApps = [...new Set(patch.desktopApps.map((a) => String(a).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80)).filter(Boolean))].slice(0, 50);
    }
    if (patch.historyRetentionDays !== undefined && !HISTORY_RETENTION_CHOICES.includes(patch.historyRetentionDays)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Keep conversations forever, or for a year, 90 days or 30 days.');
    }
    if (patch.astacRunsDays !== undefined && !ASTAC_RUNS_CHOICES.includes(patch.astacRunsDays)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Keep past runs for 30 days, 90 days or a year, until you clear them, or not at all.');
    }
    const workspace = deps.store.workspace.update(patch);
    // Gone now, not at the next sweep: the person just said so.
    if (patch.astacRunsDays !== undefined || patch.historyRetentionDays !== undefined) deps.orchestrator.sweepPastRuns();
    if (patch.historyRetentionDays) {
      // Now, not at the next hourly sweep: the person just chose it and is looking.
      for (const id of deps.store.history.clearOlderThan(patch.historyRetentionDays)) {
        const thread = deps.store.threads.get(id);
        if (thread) deps.bus.emit('thread.updated', { thread });
      }
    }
    if (patch.name !== undefined && deps.workspaces) {
      deps.workspaces.registry.rename(deps.workspaces.activeId, workspace.name);
      deps.bus.emit('workspace.updated', {
        workspaces: deps.workspaces.list(),
        activeId: deps.workspaces.activeId,
      });
    }
    // The knowledge page is shared; nothing else here emits an event the sync engine hears.
    if (patch.knowledgeMd !== undefined && deps.workspaces) deps.sync?.saved(deps.workspaces.activeId);
    return workspace;
  },

  'bot.memoryPreview': (p, deps) => {
    const bot = deps.store.bots.require(p.botId);
    const workspace = deps.store.workspace.get();
    const fitted = fitMemory(bot.profileMd, workspace.knowledgeMd, workspace.memoryBudgetChars);
    const { userSection } = systemMemory(deps.store, deps.userMemory, bot, workspace, { record: false });
    return {
      text: composeMemorySections({ bot, workspace, userMemory: userSection }).join('\n\n'),
      budgetChars: fitted.budgetChars,
      totalChars: fitted.totalChars,
      keptChars: fitted.keptChars,
      omitted: fitted.omitted,
    };
  },

  'workspace.list': (_p, deps) => {
    const workspaces = requireWorkspaces(deps);
    return { workspaces: workspaces.list(), activeId: workspaces.activeId };
  },

  'workspace.create': async (p, deps) => {
    const workspaces = requireWorkspaces(deps);
    const name = p.name.trim();
    if (!name) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A workspace needs a name.');
    if (name.length > 60) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That name is too long for a workspace.');
    }
    if (workspaces.list().some((w) => w.name.toLowerCase() === name.toLowerCase())) {
      throw new ProtocolError(ErrorCodes.CONFLICT, `There is already a workspace called ${name}.`);
    }

    let created;
    try {
      created = workspaces.create(name);
    } catch (err) {
      throw new ProtocolError(
        ErrorCodes.CONFLICT,
        err instanceof Error ? err.message : 'The workspace could not be created.',
      );
    }
    workspaces.switchTo(created.id);
    return switchResult(deps, workspaces);
  },

  /**
   * Open another workspace.
   *
   * Nothing is torn down. Every workspace's scheduler and every run in flight
   * keeps going -- switching changes which one this socket is subscribed to
   * and nothing else -- so there is no reason to refuse while a bot is working
   * and no reason to interrupt one. The only honest thing left to do is say
   * what is still going on where you came from, which `busyDescription` is
   * for and which the switcher shows.
   */
  'workspace.switch': async (p, deps) => {
    const workspaces = requireWorkspaces(deps);
    if (!workspaces.get(p.workspaceId)) {
      /*
       * "No longer exists" is one of two reasons now, and the other one is
       * the interesting one: a workspace the daemon knows about and could not
       * open. It is in the index, it is in the switcher, and it has a reason
       * attached -- so say the reason rather than claiming it is gone.
       */
      const problem = workspaces.problems.find((q) => q.id === p.workspaceId);
      if (problem) {
        throw new ProtocolError(
          ErrorCodes.INTERNAL,
          `That workspace could not be opened. ${problem.message}`,
        );
      }
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That workspace no longer exists.');
    }
    workspaces.switchTo(p.workspaceId);
    deps.sync?.touch(p.workspaceId);
    return switchResult(deps, workspaces);
  },

  'workspace.rename': (p, deps) => {
    const workspaces = requireWorkspaces(deps);
    const name = p.name.trim();
    if (!name) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A workspace needs a name.');
    if (!workspaces.get(p.workspaceId)) {
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That workspace no longer exists.');
    }
    if (
      workspaces
        .list()
        .some((w) => w.id !== p.workspaceId && w.name.toLowerCase() === name.toLowerCase())
    ) {
      throw new ProtocolError(ErrorCodes.CONFLICT, `There is already a workspace called ${name}.`);
    }
    return workspaces.rename(p.workspaceId, name);
  },

  'workspace.holds': (p, deps) => {
    ownerOnly(deps, 'delete a computer on it');
    const workspaces = requireWorkspaces(deps);
    const { store } = openComputer(workspaces, p.workspaceId);
    return computerHolds(store, new PaymentService(store, deps.vault, {}), workspaces.list().length <= 1);
  },

  /**
   * Delete a workspace and everything in it.
   *
   * The typed name is checked HERE, not only in the dialog that asked for it.
   * A confirmation that lives in one client is not a confirmation: a second
   * window, a script, or a bug in the first client all reach this method
   * directly, and this is the call that removes a directory containing
   * somebody's entire history.
   */
  'workspace.remove': async (p, deps) => {
    ownerOnly(deps, 'delete a computer on it');
    const workspaces = requireWorkspaces(deps);
    const target = workspaces.list().find((w) => w.id === p.workspaceId);
    if (!target) {
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That workspace no longer exists.');
    }
    if (workspaces.list().length <= 1) {
      throw new ProtocolError(
        ErrorCodes.CONFLICT,
        'This is the only workspace. Make another one before deleting this one.',
      );
    }
    if (p.confirmName.trim() !== target.name) {
      throw new ProtocolError(
        ErrorCodes.BAD_REQUEST,
        `To delete this workspace, type its name exactly: ${target.name}.`,
      );
    }
    /* Its agents' wallets, saved secrets, scratch folders and browser log-ins are kept outside its folder, so they are read first. */
    const store = openComputer(workspaces, p.workspaceId).store;
    const sweep = await sweepComputer(deps, store, (s) => new PaymentService(s, deps.vault, {}));
    await workspaces.remove(p.workspaceId);
    await sweep();
    return switchResult(deps, workspaces);
  },

  /* ---------------- shared workspaces, through lobstack.ai ---------------- */

  'share.status': async (_p, deps) => {
    if (!deps.sync || !deps.workspaces) return { ...EMPTY_SHARING, signedIn: await hasCredential(deps.vault, 'lobstack') };
    return deps.sync.view(deps.workspaces.activeId);
  },
  'share.teams': (_p, deps) => sharingCall(async () => ({ teams: await sharing(deps).sync.teams() })),
  'share.available': (_p, deps) =>
    sharingCall(async () => ({ workspaces: await sharing(deps).sync.available() })),
  'share.start': (p, deps) => {
    ownerOnly(deps);
    const { sync, id } = sharing(deps);
    const invite = (p.invite ?? []).map((e) => e.trim()).filter(Boolean);
    return sharingCall(() => sync.share(id, p.teamId, invite));
  },
  'share.add': async (p, deps) => {
    ownerOnly(deps);
    const { sync } = sharing(deps);
    const workspaces = requireWorkspaces(deps);
    const id = await sharingCall(() => sync.add(p.sharedId));
    workspaces.switchTo(id);
    return switchResult(deps, workspaces);
  },
  'share.sync': (_p, deps) => {
    const { sync, id } = sharing(deps);
    return sharingCall(() => sync.syncNow(id));
  },
  'share.answer': (p, deps) => {
    ownerOnly(deps);
    const { sync, id } = sharing(deps);
    return sharingCall(() => sync.answer(id, p.suggestionId, p.accept));
  },
  'share.resolve': (p, deps) => {
    ownerOnly(deps);
    const { sync, id } = sharing(deps);
    return sharingCall(() => sync.resolve(id, p.itemId, p.choice));
  },
  'share.history': (p, deps) => {
    const { sync, id } = sharing(deps);
    return sharingCall(async () => ({ versions: await sync.history(id, p.itemId) }));
  },
  'share.restore': (p, deps) => {
    ownerOnly(deps);
    const { sync, id } = sharing(deps);
    return sharingCall(() => sync.restore(id, p.itemId, p.version));
  },
  'share.members': (_p, deps) => {
    const { sync, id } = sharing(deps);
    return sharingCall(() => sync.members(id));
  },
  'share.invite': (p, deps) => {
    ownerOnly(deps);
    const { sync, id } = sharing(deps);
    const email = p.email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That is not an email address.');
    }
    return sharingCall(() => sync.invite(id, email, p.role ?? 'member'));
  },
  'share.leave': (_p, deps) => {
    ownerOnly(deps);
    const { sync, id } = sharing(deps);
    return sharingCall(() => sync.leave(id));
  },
  'share.stop': (_p, deps) => {
    ownerOnly(deps);
    const { sync, id } = sharing(deps);
    return sharingCall(() => sync.stopSharing(id));
  },

  /* ---------------- packs: bots to and from a file ---------------- */

  'pack.export': (p, deps) => {
    const pack = packFromWorkspace(packDeps(deps), {
      ...(p.botIds ? { botIds: p.botIds } : {}),
      ...(p.knowledge !== undefined ? { knowledge: p.knowledge } : {}),
    });
    if (pack.items.length === 0) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'There is nothing to export yet. Make an agent first.');
    }
    return { filename: packFileName(pack.name), text: serialisePack(pack), items: pack.items.length };
  },

  'pack.preview': async (p, deps) =>
    importSummary(await applyPack(packDeps(deps), readPack(p.text), { dryRun: true, labelFor: connectorLabel })),

  'pack.import': async (p, deps) => {
    const result = await applyPack(packDeps(deps), readPack(p.text), {
      accept: p.accept ?? [],
      labelFor: connectorLabel,
    });
    const { changed } = result;
    for (const connector of changed.connectors) deps.bus.emit('connector.updated', { connector });
    for (const skill of changed.skills) deps.bus.emit('skill.updated', { skill });
    for (const bot of changed.bots) deps.bus.emit('bot.updated', { bot });
    for (const routine of changed.routines) deps.bus.emit('routine.updated', { routine });
    for (const trigger of changed.triggers) deps.bus.emit('trigger.updated', { trigger });
    if (changed.bots.length > 0) deps.bus.emit('presence.updated', { presence: deps.store.presence() });
    return importSummary(result);
  },

  'spend.summary': (_p, deps) => deps.store.spendSummary(),

  /* ── Providers ──────────────────────────────────────────────────────── */

  /* ── Web search keys (browser/src/search.ts) ──────────────────────── */

  'search.get': (_p, deps) => searchView(deps),

  'search.set': async (p, deps) => {
    // The keys belong to the install, like the engine's: every agent searches on them.
    requireAdmin(deps, 'Only an admin can change the search keys.');
    if (!isSearchKeyProvider(p.provider)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Brave or Tavily.');
    if (typeof p.apiKey !== 'string' || p.apiKey.length > 512 || /\s/.test(p.apiKey.trim())) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That does not look like a key.');
    }
    await writeSearchKey(deps.vault, p.provider, p.apiKey);
    return searchView(deps);
  },

  'provider.get': (_p, deps) => providerView(deps),

  /*
   * Local models (llama/). The settings screen is A3; these are what it calls.
   * Changing what runs on this computer, or downloading hundreds of megabytes
   * to it, is the install's business: admins only. Reading is anyone's.
   */
  'local.status': async (_p, deps) => localModelsOf(deps).status(),
  'local.detect': async (_p, deps) => localModelsOf(deps).detect(),
  'local.install': async (p, deps) => {
    requireAdmin(deps, 'Only an admin can install the local model server.');
    const local = localModelsOf(deps);
    await local.installRuntime(isLocalBackend(p.backend) ? p.backend : null).catch(badRequest);
    return local.status();
  },
  'local.start': async (p, deps) => {
    requireAdmin(deps, 'Only an admin can start a local model.');
    if (typeof p.model !== 'string' || !p.model.trim()) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Which .gguf file?');
    const local = localModelsOf(deps);
    const status = await local
      .start({ model: p.model, backend: isLocalBackend(p.backend) ? p.backend : null, ...(typeof p.alias === 'string' ? { alias: p.alias } : {}) })
      .catch(badRequest);
    await followLocalServer(deps);
    return status;
  },
  'local.stop': async (_p, deps) => {
    requireAdmin(deps, 'Only an admin can stop the local model.');
    return localModelsOf(deps).turnOff();
  },
  'local.pulls': async (p, deps) => pullsView(deps, Array.isArray(p.sizes) ? p.sizes : []),
  'local.pull': async (p, deps) => {
    requireAdmin(deps, 'Only an admin can get a model for this computer.');
    localModelsOf(deps).pulls.start(libraryModel(p.model));
    return pullsView(deps, []);
  },
  'local.pullStop': async (p, deps) => {
    requireAdmin(deps, 'Only an admin can stop getting a model.');
    localModelsOf(deps).pulls.stop(libraryModel(p.model));
    return pullsView(deps, []);
  },
  'local.remove': async (p, deps) => {
    requireAdmin(deps, 'Only an admin can take a model off this computer.');
    await localModelsOf(deps).pulls.remove(libraryModel(p.model)).catch(badRequest);
    return pullsView(deps, []);
  },

  'provider.set': async (p, deps) => {
    // The engine and its key belong to the install, and every person's runs
    // spend through them. On a shared server, a member is not the one to
    // change where that key is sent.
    requireAdmin(deps, 'Only an admin can change the engine or its key.');
    if (!isSelectableEngine(p.engine)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Unknown provider "${String(p.engine)}".`);
    }
    if (p.engine === 'local') {
      // No key goes anywhere on this engine, so the question is not "may a key
      // go there" but "is it this computer": nothing else is a local model.
      if (typeof p.apiKey === 'string' && p.apiKey.trim()) {
        throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A model on this computer needs no key.');
      }
      const refusal = typeof p.baseUrl === 'string' ? localBaseUrlRefusal(p.baseUrl) : null;
      if (refusal) throw new ProtocolError(ErrorCodes.BAD_REQUEST, refusal);
    } else if (typeof p.baseUrl === 'string' && p.engine !== 'copilot') {
      const refusal = baseUrlRefusal(p.baseUrl);
      // A Gateway address that is not a URL at all still falls back to the
      // shipped default below, as it always has; anything that IS a URL must
      // be one a key can safely go to.
      const notAUrl = p.engine === 'lobstack' && !URL.canParse(p.baseUrl.trim());
      if (refusal && !notAUrl) throw new ProtocolError(ErrorCodes.BAD_REQUEST, refusal);
    }

    /*
     * A flag wins, and saying so is better than pretending.
     *
     * Writing the setting anyway would "work" — the file would change and the
     * UI would show the new choice — while the running engine stayed exactly
     * as it was, which is the kind of silent no-op a user debugs for an hour.
     */
    if (deps.config.engineOverride) {
      throw new ProtocolError(
        ErrorCodes.CONFLICT,
        `The engine is fixed to "${deps.config.engineOverride}" by a launch flag ` +
          'or the HARNESS_ENGINE environment variable. Remove it to choose here.',
      );
    }

    refuseWhileBusy(deps);

    /*
     * The settings file and the keys are read, checked and written in one turn
     * (`vaultUpdate`): the vault calls in the middle wait, and a sign-in or a
     * second `provider.set` must not write the file between this read and
     * this write.
     */
    const saved = await vaultUpdate(deps.vault, async () => {
      const settings = readProviderSettings(deps.config.providerFile);
      const before = structuredClone(settings);
      settings.engine = p.engine;

      if (typeof p.baseUrl === 'string') {
        if (p.engine === 'byok') settings.byok.baseUrl = p.baseUrl;
        else if (p.engine === 'lobstack') {
          const baseUrl = p.baseUrl.trim() ? normaliseGatewayBaseUrl(p.baseUrl) : DEFAULT_LOBSTACK_BASE_URL;
          if (!baseUrl) {
            throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Gateway URL must use HTTPS (HTTP is allowed only on loopback).');
          }
          settings.lobstack.baseUrl = baseUrl;
        }
      }
      if (p.engine === 'byok' && p.vendor && isByokVendor(p.vendor)) {
        settings.byok.vendor = p.vendor;
      }
      if (p.engine === 'local') {
        // Undefined keeps what is stored, as for the other engines' fields.
        if (typeof p.baseUrl === 'string') settings.local.baseUrl = p.baseUrl;
        if (typeof p.model === 'string') settings.local.model = p.model;
        // No key, so nothing below applies: written as it is.
        return writeProviderSettings(deps.config.providerFile, settings);
      }
      const engine = p.engine;

      /*
       * A stored key goes only where it was saved to go.
       *
       * Without this, anyone able to call `provider.set` could point the base URL
       * at a server of their own and the next turn would hand it the stored key
       * as a Bearer token. So when the address a key would be sent to changes, the
       * key has to come with it, typed again in the same call. Normalised the
       * same way the settings file is, so `https://www.lobstack.ai/api/gateway/v1`
       * and `https://www.lobstack.ai` are the same place.
       */
      const vendor = settings.byok.vendor;
      /*
       * Where the key will go after this call. A legacy `--lobstack-url` /
       * `LOBSTACK_BASE_URL` outranks the stored Gateway address (resolveProvider),
       * so with one in force the stored address does not decide anything.
       */
      const urlPinned = engine === 'lobstack' && Boolean(normaliseGatewayBaseUrl(deps.config.lobstackBaseUrl));
      const destination =
        engine === 'copilot' ? '' : keyDestination(sanitiseProviderSettings(settings), engine, vendor, BYOK_VENDOR_BASE_URL);
      if (engine !== 'copilot' && typeof p.apiKey !== 'string' && !urlPinned) {
        const stored = engine === 'lobstack' ? await readCredential(deps.vault, 'lobstack') : await readByokCredential(deps.vault, vendor);
        // Saved since keys were bound: its own record. Saved before: where the
        // settings sent it until this call.
        const boundTo =
          boundOrigin(before, engine, vendor) ||
          keyDestination(sanitiseProviderSettings(before), engine, vendor, BYOK_VENDOR_BASE_URL);
        if (stored && boundTo !== destination) {
          throw new ProtocolError(
            ErrorCodes.CONFLICT,
            `The key saved for ${boundTo} is not sent anywhere else. Enter the key again to use it with ${destination}.`,
          );
        }
      }

      // Undefined keeps what is stored; '' is an explicit forget. The difference
      // is what lets someone switch back to a provider they set up last week.
      if (typeof p.apiKey === 'string' && engine === 'lobstack') {
        const kept = await writeCredential(
          deps.vault, 'lobstack', p.apiKey, deps.config.lobstackBaseUrl || settings.lobstack.baseUrl,
        );
        bindKey(settings, 'lobstack', vendor, kept ? destination : '');
        // A pasted (or forgotten) key says nothing about whose it is, so the
        // name the last sign-in left would now describe the wrong account.
        settings.lobstack.orgName = '';
      }
      // A BYOK key belongs to the vendor it was typed for (the one just chosen,
      // set above). Every other vendor's key stays where it is, so switching
      // vendor and back never needs a re-paste.
      if (typeof p.apiKey === 'string' && engine === 'byok') {
        const kept = await writeByokCredential(deps.vault, settings.byok.vendor, p.apiKey);
        bindKey(settings, 'byok', vendor, kept ? destination : '');
      }

      return writeProviderSettings(deps.config.providerFile, settings);
    });
    // The same legacy flags main.ts starts the engine with, so a daemon pointed
    // at staging stays on staging when the engine is switched here.
    const result = await swapEngine(
      deps,
      await resolveProvider(
        saved, deps.vault, null, deps.config.lobstackApiKey, deps.config.lobstackBaseUrl, deps.localModels?.url() ?? '',
      ),
    );
    // A pasted or forgotten Lobstack key is a different account, or none.
    await deps.account?.keyChanged();
    return result;
  },

  /*
   * "Sign in with Lobstack". See engineSignIn.ts for the flow and the
   * contract it implements.
   *
   * Allowed whatever engine is running, including one a flag pins: the key is
   * worth having either way, and the switch that follows is refused -- in the
   * same words `provider.set` uses -- only when switching would be.
   */
  'provider.signIn': async (_p, deps) => {
    requireAdmin(deps, 'Only an admin can change the engine or its key.');
    const signIn = engineSignInFor(deps);
    const joined = signIn.inFlight();
    if (joined) return joined;

    const settings = readProviderSettings(deps.config.providerFile);
    // The same host the Gateway engine will use: the legacy flag first, as in
    // main.ts, so a daemon pointed at staging signs in to staging.
    const baseUrl =
      normaliseGatewayBaseUrl(deps.config.lobstackBaseUrl) || settings.lobstack.baseUrl || DEFAULT_LOBSTACK_BASE_URL;
    // What the person was running when they pressed Sign in. If they choose a
    // different engine while the browser is open, the sign-in keeps the key
    // but does not overrule that choice.
    const engineAtStart = settings.engine;
    let claimId = '';
    const started = await signIn
      .start({ baseUrl, deviceName: friendlyDeviceName(), device: thisDevice().info() }, async (outcome) => {
        const result = await settleEngineSignIn(deps, claimId, outcome, engineAtStart, baseUrl);
        onScreen(deps).bus.emit('provider.signInResult', result);
        if (result.status === 'ready') await deps.account?.keyChanged();
      })
      .catch((err: unknown) => {
        throw new ProtocolError(ErrorCodes.BAD_REQUEST, err instanceof Error ? err.message : String(err));
      });
    claimId = started.claimId;
    // Every window, not just the one that asked: a second window showing a
    // fresh "Sign in" button is how one person ends up with four keys.
    onScreen(deps).bus.emit('provider.signInStarted', started);
    return started;
  },

  'provider.signInCancel': (p, deps) => {
    requireAdmin(deps, 'Only an admin can cancel provider sign-in.');
    const claimId = String(p.claimId ?? '');
    if (engineSignInFor(deps).cancel(claimId)) {
      onScreen(deps).bus.emit('provider.signInResult', { claimId, status: 'cancelled' });
    }
    return { ok: true };
  },

  /*
   * "Sign out": forget the Lobstack key on this computer.
   *
   * The key itself is not revoked -- this daemon cannot, and should not pretend
   * to. It stays listed in the Console, and the UI says where. What changes
   * here is that nothing on this machine can spend with it any more.
   *
   * When the Gateway is the engine in force it is rebuilt keyless, through the
   * same swap `provider.set` uses, so the auth gate appears now instead of the
   * next turn failing with a 401. Refused while a bot is working, for the same
   * reason a switch is.
   */
  'provider.signOut': async (_p, deps) => {
    requireAdmin(deps, 'Only an admin can change the engine or its key.');
    return signOutLobstack(deps);
  },

  /*
   * Forget one BYOK vendor's key, from the stored-keys list in Settings.
   *
   * Touches that vendor's vault entry and nothing else: not the vendor in
   * use, not the engine, not the other vendors' keys. Only when the running
   * engine was spending with exactly this key is anything rebuilt -- keyless,
   * through the same swap `provider.signOut` uses -- so the gate appears now
   * instead of the next turn failing. Refused mid-turn in that case only.
   */
  'provider.forgetKey': async (p, deps) => {
    requireAdmin(deps, 'Only an admin can change the engine or its key.');
    if (!isByokVendor(p.vendor)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Unknown vendor "${String(p.vendor)}".`);
    }
    /* The settings file is read and written in one turn, as in `provider.set`: the vault call in the middle waits. */
    const { settings, inUse } = await vaultUpdate(deps.vault, async () => {
      const settings = readProviderSettings(deps.config.providerFile);
      const inUse = deps.runtime.engine === 'byok' && settings.byok.vendor === p.vendor;
      if (inUse) refuseWhileBusy(deps);
      await writeByokCredential(deps.vault, p.vendor, '');
      delete settings.byok.keyOrigins[p.vendor];
      writeProviderSettings(deps.config.providerFile, settings);
      return { settings, inUse };
    });
    if (inUse) return swapEngine(deps, await resolveProvider(settings, deps.vault, 'byok'));
    const auth = await deps.runtime.auth().catch((err: unknown) => ({
      authenticated: false,
      method: 'none' as const,
      detail: err instanceof Error ? err.message : String(err),
    }));
    const models = await deps.runtime.models().catch(() => []);
    return { provider: await providerView(deps), auth, models };
  },

  /*
   * The account's balance, for the card in Settings › Runtime. Read with the
   * Lobstack key whatever engine is running -- the card shows a stored key
   * too -- and resolved the way sign-out resolves it, so a daemon pointed at
   * staging reads staging's balance.
   */
  'provider.balance': async (_p, deps) => {
    const settings = readProviderSettings(deps.config.providerFile);
    const resolved = await resolveProvider(
      settings,
      deps.vault,
      'lobstack',
      deps.config.lobstackApiKey,
      deps.config.lobstackBaseUrl,
    );
    return { balance: await fetchLobstackBalance({ baseUrl: resolved.baseUrl, apiKey: resolved.apiKey }) };
  },

  /*
   * Accounts and devices (Phase 0; account.ts). Reading is anyone's on this
   * daemon; renaming and logging a device out are the owner's, like Log Out.
   */
  'account.get': async (p, deps) => {
    if (deps.account) return deps.account.get(p.refresh === true);
    return { status: (await hasCredential(deps.vault, 'lobstack')) ? 'unavailable' : 'signed-out', account: null, checkedAt: null };
  },

  /*
   * A computer in Lobstack Cloud. The site makes it and says what it costs;
   * this sends the name and, for agents the person picked, the same file
   * Export Agents writes, without what the workspace knows.
   */
  'cloud.get': async (_p, deps) =>
    deps.account ? deps.account.cloud() : { status: 'unavailable', computer: null, offer: null, openUrl: `${DEFAULT_LOBSTACK_BASE_URL}/cloud` },

  'cloud.create': async (p, deps) => {
    requireOwner(deps, 'Only the person whose Lobstack account this is can make a cloud computer on it.');
    const name = String(p.name ?? '').trim();
    if (!name) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'It needs a name.');
    if ([...name].length > 60) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That name is too long.');
    const account = requireAccount(deps);
    const agents = p.botIds?.length ? serialisePack(packFromWorkspace(packDeps(deps), { botIds: p.botIds, knowledge: false })) : null;
    try {
      return await account.createCloud(name, agents, p.agreed === true);
    } catch (err) {
      throw accountProblem(err);
    }
  },

  'devices.list': async (_p, deps) => {
    if (deps.account) return deps.account.listDevices();
    return { status: (await hasCredential(deps.vault, 'lobstack')) ? 'unavailable' : 'signed-out', devices: [] };
  },

  'devices.rename': async (p, deps) => {
    requireAdmin(deps, 'Only an admin can rename devices.');
    const cleaned = cleanDeviceName(p.name);
    if (!cleaned.ok) throw new ProtocolError(ErrorCodes.BAD_REQUEST, cleaned.error);
    const account = requireAccount(deps);
    try {
      return { device: await account.renameDevice(String(p.id ?? ''), cleaned.name) };
    } catch (err) {
      throw accountProblem(err);
    }
  },

  /*
   * Log a device out. For this computer that is Log Out: refused while an
   * agent is working (as Log Out is), then revoked on the site -- so the key
   * dies everywhere, not just here -- and forgotten here even when the site
   * cannot be reached. Another device is revoked on the site or not at all.
   */
  'devices.revoke': async (p, deps) => {
    requireAdmin(deps, 'Only an admin can log devices out.');
    const account = requireAccount(deps);
    const id = String(p.id ?? '');
    const isCurrent = await account.isCurrentDevice(id);
    if (isCurrent && deps.runtime.engine === 'lobstack') refuseWhileBusy(deps);
    try {
      await account.revokeDevice(id, isCurrent);
    } catch (err) {
      throw accountProblem(err);
    }
    if (isCurrent) await signOutLobstack(deps, { revoked: true });
    return { ok: true, signedOut: isCurrent };
  },

  'provider.test': async (_p, deps) => {
    const auth = await deps.runtime.auth().catch((err: unknown) => ({
      authenticated: false,
      method: 'none' as const,
      detail: err instanceof Error ? err.message : String(err),
    }));
    const models = await deps.runtime.models().catch(() => []);
    return { provider: await providerView(deps), auth, models };
  },

  /* ---------------- send report ---------------- */

  /*
   * Two calls, and only the second reaches the network. See report.ts for why
   * the daemon is the one that sends, and why it refuses rather than edits.
   */
  'report.prepare': (p, deps) => {
    if (!p || !REPORT_KINDS.includes(p.kind)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A report needs to say what kind of failure it is about.');
    }
    const crash = p.kind === 'daemon' ? getPreviousCrash() : null;
    const base = prepareReport(
      {
        kind: p.kind,
        what: typeof p.what === 'string' ? p.what : '',
        message: typeof p.message === 'string' && p.message ? p.message : (crash?.message ?? ''),
        stack: typeof p.stack === 'string' && p.stack ? p.stack : (crash?.stack ?? null),
      },
      { daemonVersion: deps.daemonVersion, engine: deps.runtime.engine, logFile: log().file },
    );
    return { base, canSend: reportUrl(deps.config.product.reportUrl) !== null };
  },

  'report.send': async (p, deps) => {
    try {
      const sent = await sendReport(p?.payload as ReportPayload, {
        url: reportUrl(deps.config.product.reportUrl),
        daemonVersion: deps.daemonVersion,
        ...(deps.reportFetch ? { fetch: deps.reportFetch } : {}),
      });
      // Sent about last time's crash: there is nothing left to offer.
      if (p.payload.kind === 'daemon') setPreviousCrash(null);
      log().info('report', 'sent', { kind: p.payload.kind, id: sent.id });
      return sent;
    } catch (err) {
      if (err instanceof ReportSendError) throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
      throw err;
    }
  },

  /* ---------------- install-to-first-answer ---------------- */

  'firstAnswer.get': (_p, deps) => firstAnswerFor(deps).view(),

  'firstAnswer.share': async (p, deps) => {
    requireAdmin(deps, 'Only the owner can change what this computer shares.');
    return firstAnswerFor(deps).setShare(p?.on === true);
  },

  /* ---------------- help make Lobstack cheaper (nexShare.ts) ---------------- */

  'nexShare.get': (_p, deps) => nexShareFor(deps).view(),

  'nexShare.set': (p, deps) => {
    requireOwner(deps, 'Only the owner of this computer can change what it shares.');
    return nexShareFor(deps).setOn(p?.on === true);
  },

  'nexShare.delete': (_p, deps) => {
    requireOwner(deps, 'Only the owner of this computer can change what it shares.');
    return nexShareFor(deps).deleteShared();
  },

  /* ---------------- agent activity in the Console (agentRecords.ts) ---------------- */

  'agentRecords.get': (_p, deps) => (deps.agentRecords ?? NO_AGENT_RECORDS).view(),

  'agentRecords.set': (p, deps) => {
    requireOwner(deps, 'Only the owner of this computer can change what it shares.');
    return (deps.agentRecords ?? NO_AGENT_RECORDS).setOn(p?.on === true);
  },

  /* ---------------- people ---------------- */

  'people.list': (_p, deps) => {
    const people = requirePeople(deps);
    return peopleCall(() => ({ owner: people.ownerName, people: people.list() }));
  },

  'people.add': (p, deps) => {
    requireAdmin(deps);
    const people = requirePeople(deps);
    const role = p.role === 'admin' ? 'admin' : 'member';
    const added = peopleCall(() => people.add(String(p.name ?? ''), role));
    log().info('people', 'added a person', { name: added.person.name, role, by: callerName(deps) });
    return added;
  },

  'people.remove': (p, deps) => {
    requireAdmin(deps);
    const people = requirePeople(deps);
    const name = String(p.name ?? '');
    const removed = peopleCall(() => people.revoke(name));
    if (!removed) throw new ProtocolError(ErrorCodes.NOT_FOUND, `${name || 'That person'} has no access to remove.`);
    log().info('people', 'removed a person', { name, by: callerName(deps) });
    return { ok: true };
  },

  /*
   * Approve from your phone (relay/service.ts). One relay per install, not per
   * workspace: the phones belong to this computer's Lobstack sign-in.
   * Pairing, removing and the window are the owner's to change on a shared
   * server, like the people list.
   */
  'phone.status': (_p, deps) => requirePhoneRelay(deps).refresh(),
  'phone.pair': (_p, deps) => {
    requireAdmin(deps, 'Only an admin can pair a phone with this computer.');
    return requirePhoneRelay(deps).startPairing();
  },
  'phone.pairConfirm': (p, deps) => {
    requireAdmin(deps, 'Only an admin can pair a phone with this computer.');
    return requirePhoneRelay(deps).confirmPairing(String(p.pairingId ?? ''));
  },
  'phone.pairCancel': (p, deps) => requirePhoneRelay(deps).cancelPairing(String(p.pairingId ?? '')),
  'phone.remove': (p, deps) => {
    requireAdmin(deps, 'Only an admin can remove a phone.');
    return requirePhoneRelay(deps).removePhone(String(p.phoneId ?? ''));
  },
  'phone.setWindow': (p, deps) => {
    requireAdmin(deps, 'Only an admin can change this.');
    return requirePhoneRelay(deps).setWindow(p.window);
  },
  /*
   * Telegram next to the phone (relay/telegram.ts). The token arrives here
   * once and goes to the vault; nothing sends it back. Admin only, like
   * pairing a phone: the paired chat can approve.
   */
  'phone.telegramConnect': async (p, deps) => {
    requireAdmin(deps, 'Only an admin can connect Telegram for approvals.');
    const { relay, telegram } = requireTelegram(deps);
    await telegram.connect(typeof p.token === 'string' ? p.token : '');
    return relay.view();
  },
  'phone.telegramCancel': (_p, deps) => {
    const { relay, telegram } = requireTelegram(deps);
    telegram.cancelPairing();
    return relay.view();
  },
  'phone.telegramRemove': async (_p, deps) => {
    requireAdmin(deps, 'Only an admin can turn off Telegram approvals.');
    const { relay, telegram } = requireTelegram(deps);
    await telegram.remove();
    return relay.view();
  },

  /* ---------------- agent payments (Labs) ---------------- */

  /*
   * A bot's wallet. Admin only to create one or change its rules: the rules
   * are what decides whether money moves, and no bot tool reaches these.
   */
  'wallet.get': (p, deps) => {
    deps.store.bots.require(p.botId);
    return paymentsFor(deps).view(p.botId);
  },

  'wallet.create': async (p, deps) => {
    requireAdmin(deps, 'Only an admin can give an agent a wallet.');
    const payments = paymentsFor(deps);
    if (!payments.enabled()) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Agent payments are off. Turn them on in Settings, under Advanced.');
    try {
      await payments.create(p.botId);
    } catch (err) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, err instanceof Error ? err.message : String(err));
    }
    return payments.view(p.botId);
  },

  'wallet.setRules': async (p, deps) => {
    requireAdmin(deps, 'Only an admin can change what an agent may spend.');
    const payments = paymentsFor(deps);
    if (!payments.wallet(p.botId)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'This agent has no wallet yet.');
    const next = cleanSpendingRules(p.rules);
    const was = payments.wallet(p.botId)!.rules;
    if (looserSpending(was, next)) await pinFor(deps, p.pin, 'Nothing changed');
    payments.setRules(p.botId, next);
    return payments.view(p.botId);
  },

  'report.dismissCrash': () => {
    setPreviousCrash(null);
    return { ok: true };
  },
};

/** The wallet service for the workspace this call is in. Stateless apart from the store and the vault. */
function paymentsFor(deps: RpcDeps): PaymentService {
  return new PaymentService(deps.store, deps.vault, {}, undefined, () => deps.money?.frozen === true, (usd, except) => deps.money?.overDay(usd, except) ?? null);
}

/** The provider panel's data, assembled from settings + vault + live engine. */
/**
 * The token a connector holds, for a repository to borrow.
 *
 * Only the kinds whose token is a git credential: a GitHub or GitLab personal
 * access token clones over https. A Slack token is not one, and lending it to
 * git would put it in a remote URL for nothing. Unknown or tokenless is an
 * error in words, never a silent public clone of a private repository.
 */
/** The library, grouped: see `groupVersions`. */
/**
 * Hand a person's message to its bot as a job (the router chose delegate, or
 * the person did with the chip). The card in this conversation is the reply.
 */
async function handOff(
  deps: RpcDeps,
  message: Message,
  route: RouteDecision,
): Promise<{ message: Message; botMessage: Message; runId: Id; dispatched: DispatchedRun[] }> {
  const botId = route.botId!;
  const job = await deps.jobs!.delegate({
    originThreadId: message.threadId,
    botId,
    brief: withoutSlash(message.bodyMd),
    startedBy: callerName(deps),
  });
  const card = job.originMessageId ? deps.store.messages.get(job.originMessageId) : undefined;
  const run = deps.store.runs.listByThread(job.threadId).at(-1);
  if (!card || !run) throw new ProtocolError(ErrorCodes.INTERNAL, 'The job started without its card.');
  const routed = deps.store.messages.setRoute(message.id, { ...route, jobId: job.id });
  deps.bus.emit('message.updated', { message: routed });
  return { message: routed, botMessage: card, runId: run.id, dispatched: [{ botId, runId: run.id, messageId: card.id }] };
}

function library(
  deps: RpcDeps,
  opts: { kind: 'documents' | 'files' | 'apps' | 'all'; query?: string; botId?: Id; threadId?: Id; limit: number },
): LibraryEntry[] {
  const titles = new Map<Id, string>();
  const title = (threadId: Id): string => {
    if (!titles.has(threadId)) titles.set(threadId, deps.store.threads.get(threadId)?.title ?? '');
    return titles.get(threadId)!;
  };
  return groupVersions(
    deps.store.artifacts.listAll(opts).map((row) => ({ ...row, threadTitle: title(row.threadId) })),
  );
}

/**
 * An avatar is rendered as `<img src>` by every client, so it is checked here,
 * where the write happens, rather than trusted from the window that sent it.
 */
function refuseBadAvatar(value: string | null | undefined): void {
  if (value === undefined) return;
  const problem = avatarProblem(value);
  if (problem) throw new ProtocolError(ErrorCodes.BAD_REQUEST, problem);
}

/** A connector's stored settings, or nothing when the column is unreadable. */
/** The pieces `packs.ts` needs, from the active workspace. Links live beside its database. */
function packDeps(deps: RpcDeps): PackDeps {
  return {
    store: deps.store,
    links: fileLinkStore(join(deps.workspaceDir, 'shared-items.json')),
    vault: deps.vault,
    person: null,
    appVersion: deps.daemonVersion,
  };
}

/** The sync engine and the workspace on screen, or a sentence saying sharing is not here. */
function sharing(deps: RpcDeps): { sync: SharedSync; id: string } {
  if (!deps.sync || !deps.workspaces) {
    throw new ProtocolError(ErrorCodes.CONFLICT, 'Sharing is not available here: this daemon runs a single database.');
  }
  return { sync: deps.sync, id: deps.workspaces.activeId };
}

/**
 * Sharing acts with the Lobstack key of whoever runs this daemon, so on a
 * server several people use, only that person may share, add, answer or leave.
 */
/** One that couldn't be opened can't be counted, and its wallets can't be checked, so it isn't deleted blind. */
function openComputer(workspaces: WorkspaceManager, id: string): NonNullable<ReturnType<WorkspaceManager['get']>> {
  const it = workspaces.get(id);
  if (it) return it;
  if (workspaces.problems.some((q) => q.id === id)) throw new ProtocolError(ErrorCodes.CONFLICT, 'It can’t be opened, so Lobstack can’t check what is in it. It was left alone.');
  throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That workspace no longer exists.');
}

function ownerOnly(deps: RpcDeps, what = 'change how its workspaces are shared'): void {
  if (deps.caller && deps.caller.kind !== 'owner') {
    throw new ProtocolError(
      ErrorCodes.FORBIDDEN,
      `Only the person who runs this server can ${what}.`,
    );
  }
}

/** The engine's and the site's answers as sentences for the window. */
async function sharingCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof SharingError) throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
    if (err instanceof SharedHttpError) {
      const code = err.status === 403 ? ErrorCodes.FORBIDDEN : err.status === 404 ? ErrorCodes.NOT_FOUND : ErrorCodes.CONFLICT;
      throw new ProtocolError(code, err.message);
    }
    if (err instanceof SharedOffline) {
      throw new ProtocolError(
        ErrorCodes.RUNTIME_UNAVAILABLE,
        'lobstack.ai could not be reached. Check the connection and try again.',
      );
    }
    throw err;
  }
}

function readPack(text: string): Pack {
  const parsed = parsePack(text ?? '');
  if (!parsed.ok) throw new ProtocolError(ErrorCodes.BAD_REQUEST, parsed.problem);
  return parsed.pack;
}

function connectorLabel(kind: string): string {
  return catalogEntry(kind)?.label ?? kind;
}

function storedConfig(json: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(json || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** "GitHub", then "GitHub 2": two rows with one name are two rows nobody can tell apart. */
function uniqueConnectorLabel(deps: RpcDeps, wanted: string): string {
  const taken = new Set(deps.store.connectors.list().map((c) => c.label.toLowerCase()));
  if (!taken.has(wanted.toLowerCase())) return wanted;
  for (let n = 2; ; n += 1) {
    const next = `${wanted} ${n}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

/**
 * Refuse, in words, while any bot on this install is mid-turn. Shared by
 * `provider.set` and the sign-in that switches engines on success.
 */
function refuseWhileBusy(deps: RpcDeps): void {
  /*
   * Never swap out from under live work.
   *
   * A run mid-turn holds an open HTTP stream and a half-written message.
   * Swapping would strand both, and the transcript would keep the fragment
   * forever. Refusing is a sentence the UI can render; the alternative is a
   * corrupted thread.
   */
  // Both sources, because neither alone is the whole answer: the store knows
  // about runs that outlived a restart (`awaiting_approval`), and the
  // orchestrator knows about the ones it is holding right now, including the
  // `queued` moment the store's query deliberately does not count.
  //
  // Across EVERY workspace, not just the one on screen. The engine belongs
  // to the install -- one provider setting, one credential, one RuntimeHost
  // shared by all of them -- so a swap that only checked here would strand a
  // run mid-turn in a workspace whose scheduler fired while nobody watched.
  const busy = busyRuns(deps);
  if (busy > 0) {
    throw new ProtocolError(
      ErrorCodes.CONFLICT,
      busy === 1
        ? 'An agent is working right now. Wait for it to finish, then switch.'
        : `${busy} agents are working right now. Wait for them to finish, then switch.`,
    );
  }
}

function localModelsOf(deps: RpcDeps): LocalModels {
  if (!deps.localModels) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'This daemon does not run local models.');
  return deps.localModels;
}

function isLocalBackend(v: unknown): v is 'cuda' | 'rocm' | 'vulkan' | 'metal' | 'cpu' {
  return v === 'cuda' || v === 'rocm' || v === 'vulkan' || v === 'metal' || v === 'cpu';
}

function badRequest(err: unknown): never {
  throw new ProtocolError(ErrorCodes.BAD_REQUEST, err instanceof Error ? err.message : String(err));
}

/**
 * Point the local engine at the server Lobstack runs, when that is where it
 * should be (no other address stored) and it is not already there. The port
 * is reserved before the engine is built, so this rebuilds only when that
 * port was taken and the server had to move.
 */
export async function followLocalServer(deps: RpcDeps): Promise<void> {
  const url = deps.localModels?.url();
  if (!url || deps.runtime.engine !== 'local') return;
  const settings = readProviderSettings(deps.config.providerFile);
  if (settings.local.baseUrl) return;
  if (deps.localEngineUrl === url) return;
  await swapEngine(deps, await resolveProvider(settings, deps.vault, deps.config.engineOverride, '', '', url));
}

/** Runs in flight in every workspace (see `refuseWhileBusy`). */
function busyRuns(deps: RpcDeps): number {
  return deps.workspaces
    ? deps.workspaces.busyRuns()
    : Math.max(deps.store.runs.active().length, deps.orchestrator.inFlight);
}

/**
 * Rebuild the engine from what is resolved and tell every window. The part of
 * `provider.set` after its refusals and its settings write, shared with a
 * sign-in on a daemon a flag already holds on the Gateway -- there the engine
 * does not change, but the key it was built with did.
 */
async function swapEngine(deps: RpcDeps, resolved: ResolvedProvider): Promise<ProviderResult> {
  if (resolved.engine === 'local') deps.localEngineUrl = resolved.baseUrl;
  const auth = await deps.runtime.swap(
    createRuntime(resolved.engine, {
      persistDir: deps.config.sessionDir,
      clientName: deps.config.product.id,
      gatewayClient: gatewayClientId(deps.config.product, deps.daemonVersion),
      gatewayDevice: () => thisDevice().header(),
      apiKey: resolved.apiKey,
      baseUrl: resolved.baseUrl,
      vendor: resolved.vendor,
      // The local engine's: its server on this computer, and the model to serve.
      localBaseUrl: resolved.baseUrl,
      localModel: resolved.localModel,
    }),
    async () => {
      /*
       * A session id belongs to the engine that minted it.
       *
       * Copilot's id means nothing to the Gateway. Left on the thread, the
       * next message would resume against an engine that never saw it —
       * which throws on a strict engine and, on a lenient one, silently
       * opens an EMPTY session, so the bot answers with no memory of the
       * conversation it is visibly part of. Our transcript is ours and
       * survives; the engine's hidden state does not and cannot.
       *
       * Every workspace's, for the same reason the busy check above counts
       * every workspace: the stale ids are stale everywhere.
       */
      if (deps.workspaces) {
        await deps.workspaces.releaseEngineSessions();
      } else {
        await deps.orchestrator.closeAllSessions();
        for (const thread of deps.store.threads.withRuntimeSessions()) {
          deps.store.threads.setRuntimeSession(thread.id, null);
        }
        deps.store.history.clearSessions();
      }
    },
  );

  // The built-in web_search follows the engine: the Gateway's search with a
  // Lobstack key, the bot's own browser otherwise.
  deps.runtime.webSearch = webSearchAccess(resolved);
  const models = await deps.runtime.models().catch(() => []);
  onScreen(deps).bus.emit('provider.changed', { engine: deps.runtime.engine, auth });
  return { provider: await providerView(deps), auth, models };
}

/**
 * Forget the Lobstack key on this computer: the body of `provider.signOut`,
 * and what a revoked key does by itself (account.ts).
 *
 * The key itself is not revoked here -- Log Out from Settings › Devices does
 * that on the site first. When the Gateway is the engine in force it is
 * rebuilt keyless, through the same swap `provider.set` uses, so the auth gate
 * appears now instead of the next turn failing with a 401. A person's Log Out
 * is refused while a bot is working, for the same reason a switch is.
 *
 * `revoked`: the key is already dead on the site, so it is forgotten whatever
 * is running. A bot mid-turn is not swapped out from under (that would strand
 * its stream); its next call fails on the dead key and the gate shows then.
 */
export async function signOutLobstack(deps: RpcDeps, opts: { revoked?: boolean } = {}): Promise<ProviderResult> {
  const onGateway = deps.runtime.engine === 'lobstack';
  if (onGateway && !opts.revoked) refuseWhileBusy(deps);
  const swap = onGateway && busyRuns(deps) === 0;
  await writeCredential(deps.vault, 'lobstack', '');
  const settings = readProviderSettings(deps.config.providerFile);
  settings.lobstack.orgName = '';
  settings.lobstack.keyOrigin = '';
  const saved = writeProviderSettings(deps.config.providerFile, settings);
  await deps.account?.keyChanged();
  if (swap) {
    return swapEngine(
      deps,
      await resolveProvider(saved, deps.vault, 'lobstack', deps.config.lobstackApiKey, deps.config.lobstackBaseUrl),
    );
  }
  const auth = await deps.runtime.auth().catch((err: unknown) => ({
    authenticated: false,
    method: 'none' as const,
    detail: err instanceof Error ? err.message : String(err),
  }));
  const models = await deps.runtime.models().catch(() => []);
  // Every window re-reads the provider: a revoke arrives with nobody's click behind it.
  if (opts.revoked) onScreen(deps).bus.emit('provider.changed', { engine: deps.runtime.engine, auth });
  return { provider: await providerView(deps), auth, models };
}

function requireAccount(deps: RpcDeps): AccountService {
  if (!deps.account) throw new ProtocolError(ErrorCodes.CONFLICT, 'This daemon does not manage Lobstack devices.');
  return deps.account;
}

/** An account call that failed, as the sentence a window shows. */
function accountProblem(err: unknown): ProtocolError {
  if (err instanceof ProtocolError) return err;
  if (err instanceof AccountError) {
    return new ProtocolError(err.reason === 'signed-out' ? ErrorCodes.NOT_AUTHENTICATED : err.reason === 'refused' ? ErrorCodes.BAD_REQUEST : ErrorCodes.CONFLICT, err.message);
  }
  return new ProtocolError(ErrorCodes.INTERNAL, err instanceof Error ? err.message : String(err));
}

/* One device sign-in per daemon, for the same reason as the relay below. */
let defaultEngineSignIn: DeviceSignIn | null = null;

function engineSignInFor(deps: RpcDeps): DeviceSignIn {
  if (deps.engineSignIn) return deps.engineSignIn;
  defaultEngineSignIn ??= new DeviceSignIn({ clientVersion: deps.daemonVersion });
  return defaultEngineSignIn;
}

/**
 * A finished "Sign in with Lobstack", turned into what the window is told.
 *
 * On `ready` the key goes into the vault FIRST, on its own, and only then is
 * the engine switched through `provider.set` -- the path a pasted key takes,
 * with its refusals intact. So a sign-in that finishes while a bot is working
 * still keeps the key; the person is told why the switch waited, and switching
 * later needs no second sign-in. The key is never on the event and never in a
 * log line.
 */
async function settleEngineSignIn(
  deps: RpcDeps,
  claimId: string,
  outcome: DeviceOutcome,
  engineAtStart: string,
  baseUrl: string,
): Promise<EventPayloads['provider.signInResult']> {
  switch (outcome.status) {
    case 'denied':
      return { claimId, status: 'denied', message: 'The sign-in was cancelled in the browser. Nothing was changed.' };
    case 'expired':
      return { claimId, status: 'expired', message: 'The sign-in took too long and was abandoned. Try again.' };
    case 'error':
      return { claimId, status: 'error', message: outcome.message };
    case 'ready':
      break;
  }
  const done = { claimId, status: 'ready' as const, orgName: outcome.orgName, credit: outcome.credit };
  try {
    const current = readProviderSettings(deps.config.providerFile);
    const currentBase = normaliseGatewayBaseUrl(deps.config.lobstackBaseUrl || current.lobstack.baseUrl);
    if (currentBase !== baseUrl) {
      return { claimId, status: 'error', message: 'The Gateway address changed while signing in. Sign in again.' };
    }
    await writeCredential(deps.vault, 'lobstack', outcome.apiKey, baseUrl);
    // Remembered beside the key so every window can say which account this
    // computer is on -- and so "Sign in" is not the only thing it can offer.
    const named = readProviderSettings(deps.config.providerFile);
    named.lobstack.orgName = outcome.orgName;
    // Bound to the Gateway that issued it: the sign-in ran against the legacy
    // flag if one is set, else the stored address. See `provider.set`.
    const flag = normaliseGatewayBaseUrl(deps.config.lobstackBaseUrl);
    bindKey(
      named,
      'lobstack',
      named.byok.vendor,
      flag ? new URL(flag).origin : keyDestination(named, 'lobstack', named.byok.vendor, BYOK_VENDOR_BASE_URL),
    );
    writeProviderSettings(deps.config.providerFile, named);
  } catch (err) {
    log().error('engine-sign-in', 'the key could not be stored', { err });
    return { claimId, status: 'error', message: 'Lobstack issued a key, but it could not be saved on this computer. Try again.' };
  }
  const engineNow = readProviderSettings(deps.config.providerFile).engine;
  if (engineNow !== engineAtStart && engineNow !== 'lobstack') {
    log().info('engine-sign-in', 'signed in; key stored, engine changed meanwhile so left as chosen', { engineNow });
    return {
      ...done,
      switched: false,
      message: 'Your Lobstack key is saved. You picked another AI account while logging in, so that choice was kept — choose Lobstack in Settings › Models and Plans to use it.',
    };
  }
  try {
    if (deps.config.engineOverride === 'lobstack') {
      /*
       * A flag already holds this daemon on the Gateway, so there is no
       * engine to switch -- but the one running was built without this key.
       * Rebuild it with the same flags in force, rather than refusing a
       * switch that nobody asked for and leaving the sign-in to do nothing
       * until a restart.
       */
      refuseWhileBusy(deps);
      const settings = readProviderSettings(deps.config.providerFile);
      await swapEngine(
        deps,
        await resolveProvider(settings, deps.vault, 'lobstack', deps.config.lobstackApiKey, deps.config.lobstackBaseUrl),
      );
    } else {
      await handlers['provider.set']({ engine: 'lobstack' }, deps);
    }
    log().info('engine-sign-in', 'signed in; now on the Lobstack Gateway', { org: outcome.orgName });
    return { ...done, switched: true };
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    log().info('engine-sign-in', 'signed in; key stored, switch refused', { reason: why });
    return {
      ...done,
      switched: false,
      message: `${why} Your Lobstack key is saved — choose Lobstack in Settings › Models and Plans once you can.`,
    };
  }
}

/**
 * A cloud computer's first start: what lobstack.ai says it should already have
 * when its person opens it. Said again after a lost answer, all of it can be
 * done again. Agents that cannot be read do not stop the rest: the person
 * still has them where they came from.
 */
export async function moveIntoCloud(deps: RpcDeps, it: CloudWelcome): Promise<void> {
  /* Before the login, whose first call is what lists this computer under Devices. */
  thisDevice().inCloud(it.name);
  deps.names?.set(it.name);
  if (it.login) {
    const settings = readProviderSettings(deps.config.providerFile);
    const base = normaliseGatewayBaseUrl(deps.config.lobstackBaseUrl || settings.lobstack.baseUrl);
    const done = await settleEngineSignIn(deps, 'cloud', { status: 'ready', apiKey: it.login.apiKey, orgName: it.login.orgName, credit: null }, settings.engine, base);
    if (done.status !== 'ready') throw new Error(done.message ?? 'the login could not be kept');
    await deps.account?.keyChanged();
  }
  const workspaces = requireWorkspaces(deps);
  workspaces.rename(workspaces.active().id, it.name);
  /* The setup is for a computer someone has just unpacked. */
  deps.setup?.finish('', false);
  if (it.agents) {
    try {
      await handlers['pack.import']({ text: it.agents, accept: [] }, deps);
    } catch (err) {
      log().error('cloud', 'the agents it was sent with could not be added', { err });
    }
  }
}

/**
 * Add a connector: the body of `connector.add`, reachable from the sign-in
 * paths with two things a client must never be able to ask for.
 *
 * `extraSecrets` are vault values that are not form fields -- a sign-in
 * record under `mcpOAuth` -- and go straight to the vault. `viaSignIn` lets a
 * kind still waiting on its vendor be added, because the only way that
 * happens is the relay having an app for it (checked by the caller).
 */
async function addConnector(
  deps: RpcDeps,
  p: MethodParams['connector.add'],
  opts: { extraSecrets?: Record<string, string>; viaSignIn?: boolean } = {},
): Promise<Connector> {
  const entry = catalogEntry(p.kind);
  if (!entry) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Unknown connector "${p.kind}".`);
  if (entry.builtIn) {
    throw new ProtocolError(
      ErrorCodes.BAD_REQUEST,
      `Every agent can already search and browse the web, so there is no ${entry.label} connector to add. ` +
        'To sign an agent in to a website, open its profile and press “Log in to a website”.',
    );
  }
  if (entry.status === 'requested' && !opts.viaSignIn) {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, entry.pendingNote ?? `${entry.label} isn’t available yet.`);
  }

  // Trust the catalog, not the client, about which fields are secret. The
  // client proposes the split; we re-derive it, so a mislabelled field cannot
  // put a token in the database.
  const secretKeys = new Set(entry.fields.filter((f) => f.secret).map((f) => f.key));
  const config: Record<string, unknown> = {};
  const secrets: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...p.config, ...(p.secrets ?? {}) })) {
    if (secretKeys.has(key)) secrets[key] = String(value ?? '');
    else config[key] = value;
  }

  for (const field of entry.fields) {
    if (!field.required) continue;
    const present = field.secret ? Boolean(secrets[field.key]) : Boolean(config[field.key]);
    if (!present) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, `${field.label} is required.`);
    }
  }
  refuseWalletSecrets(entry, config);

  // A reserved vault key is never taken from a client: only the sign-in paths set it.
  delete secrets[MCP_OAUTH_KEY];
  delete config[MCP_OAUTH_KEY];
  Object.assign(secrets, opts.extraSecrets ?? {});

  const credentialRef = Object.keys(secrets).length > 0 ? newId('con') : null;
  if (credentialRef) await deps.vault.put(credentialRef, secrets);

  const connector = deps.store.connectors.create({
    kind: p.kind,
    label: uniqueConnectorLabel(deps, p.label?.trim() || entry.label),
    transport: entry.transport,
    config,
    credentialRef,
    // Whose account this signs in as, on a shared server: the person who
    // connected it. See `Connector.addedBy`.
    addedBy: callerName(deps),
  });

  const test = await deps.connectors.test(connector.id);
  const settled = deps.store.connectors.require(connector.id);
  deps.bus.emit('connector.updated', { connector: settled });
  if (!test.ok) {
    deps.bus.emit('notice', { level: 'warn', message: `${settled.label}: ${test.message}` });
  }
  return settled;
}

/**
 * A watch-only wallet takes public addresses, and its settings are stored in
 * the workspace database. A recovery phrase or a private key pasted there by
 * mistake is refused BEFORE anything is written -- not saved and then marked
 * misconfigured, which would leave the phrase in the database.
 */
function refuseWalletSecrets(entry: ConnectorCatalogEntry, config: Record<string, unknown>): void {
  if (entry.category !== 'crypto') return;
  for (const value of Object.values(config)) {
    if (typeof value !== 'string') continue;
    const problem = walletSecretProblem(value);
    if (problem) throw new ProtocolError(ErrorCodes.BAD_REQUEST, problem);
  }
}

/** The non-secret fields a catalogue entry knows, from what a client sent. */
function publicConfig(entry: ConnectorCatalogEntry, raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of entry.fields) {
    if (field.secret) continue;
    const v = raw[field.key];
    if (v !== undefined && v !== null && v !== '') out[field.key] = v;
  }
  return out;
}

/**
 * Put a sign-in record in a connector's vault entry, beside what is there.
 *
 * The row is read inside the turn (`vaultUpdate`), not before it: a connector
 * with no entry yet gets one ref, however many updates arrive together, and
 * the row is pointed at it before the next update looks.
 */
async function putSignInRecord(deps: RpcDeps, connectorId: Id, record: string): Promise<void> {
  await vaultUpdate(deps.vault, async () => {
    const current = deps.store.connectors.require(connectorId);
    const ref = current.credentialRef ?? newId('con');
    await deps.vault.put(ref, { ...(current.credentialRef ? await deps.vault.get(ref) : {}), [MCP_OAUTH_KEY]: record });
    deps.store.connectors.update(current.id, {
      ...(current.credentialRef ? {} : { credentialRef: ref }),
      // Signed in again, so it is now whoever signed in's account.
      ...(deps.caller ? { addedBy: deps.caller.name } : {}),
    });
  });
}

/**
 * A finished standard MCP sign-in, saved: a new connector with the settings
 * given at the start, or the existing one with its sign-in replaced. The
 * record goes to the vault under the connector's own credential ref, beside
 * any token it also has, so removing the connector removes it.
 */
async function saveMcpSignIn(
  deps: RpcDeps,
  kind: string,
  connectorId: Id | undefined,
  config: Record<string, unknown>,
  oauth: StoredOAuth,
): Promise<Connector> {
  const record = writeStoredOAuth(oauth);
  if (!connectorId) {
    return addConnector(deps, { kind, config }, { extraSecrets: { [MCP_OAUTH_KEY]: record }, viaSignIn: true });
  }
  await putSignInRecord(deps, connectorId, record);
  // Through update, for the test it runs and the event it emits.
  return handlers['connector.update']({ connectorId, config: {}, secrets: {} }, deps);
}

/* One relay client per daemon: the pending claims outlive any one request. */
let defaultSignIn: RelaySignIn | null = null;

function signInFor(deps: RpcDeps): RelaySignIn {
  if (deps.signIn) return deps.signIn;
  defaultSignIn ??= new RelaySignIn({ relay: relayOrigin(loadProduct().oauthRelay) });
  return defaultSignIn;
}

/**
 * A signed-in token, through the same path as a pasted one: `connector.add`
 * or `connector.update`, which vault the secret, test the connection and
 * emit `connector.updated`. Updating keeps the settings a person already
 * chose -- only fields they had left empty are filled in.
 */
async function applyToken(
  deps: RpcDeps,
  kind: string,
  provider: OAuthProvider,
  connectorId: Id | undefined,
  token: RelayToken,
): Promise<Connector> {
  const fields = await fieldsForToken(provider, token);
  // A sign-in record is not a form field: it goes to the vault by the reserved path.
  const { [MCP_OAUTH_KEY]: record, ...secrets } = fields.secrets;
  if (connectorId) {
    if (record) await putSignInRecord(deps, connectorId, record);
    const stored = storedConfig(deps.store.connectors.require(connectorId).configJson);
    const config = Object.fromEntries(Object.entries(fields.config).filter(([k]) => !stored[k]));
    return handlers['connector.update']({ connectorId, config, secrets }, deps);
  }
  return addConnector(
    deps,
    { kind, config: fields.config, secrets },
    { ...(record ? { extraSecrets: { [MCP_OAUTH_KEY]: record } } : {}), viaSignIn: true },
  );
}

export function changesDeps(deps: RpcDeps): ChangesDeps {
  return {
    store: deps.store,
    repos: deps.repos,
    /*
     * The repository's own token first -- it is the one somebody chose for
     * this repository. Else a GitHub connection's, which is how a public
     * clone added without a token can still be pushed and PR'd.
     */
    tokenFor: async (repo) => {
      const own = repo.credentialKey ? (await deps.vault.get(repo.credentialKey)).token : undefined;
      if (own) return own;
      for (const c of deps.store.connectors.list()) {
        if (c.kind !== 'github' || !c.credentialRef) continue;
        const token = (await deps.vault.get(c.credentialRef)).token;
        if (token) return token;
      }
      return null;
    },
  };
}

/** A ChangesError is the person's to read; anything else is ours. */
async function changesCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ChangesError) throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
    throw err;
  }
}

async function connectorToken(deps: RpcDeps, connectorId: Id | undefined): Promise<string | null> {
  if (!connectorId) return null;
  const connector = deps.store.connectors.get(connectorId);
  if (!connector) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That connection has been removed.');
  if (connector.kind !== 'github' && connector.kind !== 'gitlab') {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, `A ${connector.label} connection can’t be used to clone.`);
  }
  const token = connector.credentialRef ? (await deps.vault.get(connector.credentialRef)).token : undefined;
  if (!token) {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, `${connector.label} has no token saved. Add one on its page.`);
  }
  return token;
}

async function searchView(deps: RpcDeps): Promise<SearchSettingsView> {
  const brave = await readSearchKey(deps.vault, 'brave');
  const tavily = await readSearchKey(deps.vault, 'tavily');
  return {
    brave: { hasKey: brave.length > 0, keyHint: searchKeyHint(brave) },
    tavily: { hasKey: tavily.length > 0, keyHint: searchKeyHint(tavily) },
    lobstack: { signedIn: await hasCredential(deps.vault, 'lobstack') },
  };
}

async function providerView(deps: RpcDeps): Promise<ProviderView> {
  const settings = readProviderSettings(deps.config.providerFile);
  const view = await describeProviders(
    settings,
    deps.vault,
    deps.runtime.engine,
    deps.config.engineOverride != null,
  );
  view.lobstack.signIn = engineSignInFor(deps).inFlight();
  return view;
}

export async function dispatch(
  method: string,
  params: unknown,
  deps: RpcDeps,
  caller?: Caller,
): Promise<unknown> {
  const handler = (handlers as Record<string, Handler<MethodName> | undefined>)[method];
  if (!handler) {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Unknown method "${method}".`);
  }
  /*
   * Who is calling, for this one call.
   *
   * A layer over the shared deps rather than a field written onto them: that
   * object is one per daemon and its getters follow the active workspace, and
   * writing a caller onto it would hand the next call from another socket the
   * wrong person. `Object.create` keeps every getter working -- they read the
   * workspace manager, not `this` -- and a helper that passes `deps` along,
   * or a sign-in callback that finishes later, carries the right caller with it.
   */
  const scoped = pinned(caller ? (Object.create(deps, { caller: { value: caller } }) as RpcDeps) : deps);
  /* Timed, with the database time spent on it (perf.ts). The answer and any error pass through untouched. */
  return timedRequest(method, () => handler((params ?? {}) as MethodParams[MethodName], scoped));
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Trigger helpers                                                     */
/* ------------------------------------------------------------------ */

/**
 * Create a trigger, mint its secret, and hand the secret back exactly once.
 *
 * Shared by `trigger.create` and `trigger.saveFromThread` so there is one place
 * a secret is generated and one place it is returned. Two call sites minting
 * their own would be two chances to forget `rememberSecretForRedaction`, and a
 * secret that is not registered for redaction can appear in a log line or a
 * stored model transcript.
 */
async function makeTrigger(
  deps: RpcDeps,
  input: {
    botId: Id;
    name: string;
    kind: TriggerKind;
    instructionMd: string;
    repoFilter: string | null;
    actorLogin: string | null;
    toolAllowlist: string[];
    sourceThreadId: Id | null;
  },
): Promise<{ trigger: Trigger; secret: string; url: string | null }> {
  const secret = mintTriggerSecret();
  const trigger = deps.store.triggers.create({
    botId: input.botId,
    name: input.name,
    kind: input.kind,
    instructionMd: input.instructionMd,
    /* The ref is derived from the id, so a trigger and its secret cannot be
       matched up wrongly and a leftover entry is findable. */
    secretRef: `trigger:${newId('tev')}`,
    toolAllowlist: input.toolAllowlist,
    sourceThreadId: input.sourceThreadId,
    repoFilter: input.repoFilter,
    actorLogin: input.actorLogin,
  });
  await deps.vault.put(trigger.secretRef, { secret });
  rememberSecretForRedaction(secret);
  deps.bus.emit('trigger.updated', { trigger });

  return { trigger, secret, url: eventUrl(deps, trigger.id) };
}

/**
 * The URL a webhook should post to, or null when there cannot be one.
 *
 * Derived from the daemon's own config rather than stored, so it cannot drift
 * from the route that actually serves it. Null when the daemon is on loopback:
 * showing `http://127.0.0.1:8787/events/...` to somebody about to paste it into
 * GitHub would be a URL that cannot work, offered as though it could, which is
 * the one thing this product's copy is not allowed to do.
 */
/** The trigger service for the workspace this call is about. */
function triggerService(deps: RpcDeps): TriggerServiceDeps {
  return (
    deps.triggers?.service(deps.store, deps.bus) ?? {
      store: deps.store,
      bus: deps.bus,
      vault: deps.vault,
      inbox: () => null,
      eventUrl: (id) => eventUrl(deps, id),
    }
  );
}

/** Why a Test did not run, in words. */
const TEST_REFUSALS: Partial<Record<string, string>> = {
  paused: 'The agent cannot run right now: it was deleted or is over its budget.',
  rate: 'This event has reached its limit for this minute. Try again in a minute.',
  daily: 'This event has reached its limit for today.',
  filtered: 'The sample event did not pass this event’s filter, so nothing ran.',
};

function eventUrl(deps: RpcDeps, triggerId: Id): string | null {
  const base = deps.config.publicUrl ?? (deps.config.remote ? `http://${deps.config.host}:${deps.config.port}` : null);
  return base === null ? null : `${base.replace(/\/$/, '')}/events/${triggerId}`;
}

