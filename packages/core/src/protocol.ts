/**
 * The wire protocol between the client and the daemon.
 *
 * Fork A from the plan: the runtime is a headless process behind a socket from
 * day one, so the same daemon binary runs as a local child process today and in
 * a container later. That only pays off if the client never reaches past this
 * protocol -- no shared memory, no direct database access, no imports from
 * @harness/server in the UI.
 *
 * Framing: newline-free JSON objects over a WebSocket.
 *   client -> server : { t: 'req', id, method, params }
 *   server -> client : { t: 'res', id, ok: true, result }
 *                    | { t: 'res', id, ok: false, error }
 *                    | { t: 'evt', event, data }
 */

import type { SpeechPace, SpeechPart, SpeechView } from './speech.js';
import type { EditedWords } from './approvalEdit.js';
import type { Alarm, AlarmRepeat } from './alarms.js';
import type { TeamPlay } from './teams.js';
import type { TriggerCatalogInfo } from './triggers.js';
import type { LobstackBalance } from './lobstackCredit.js';
import type { BotShellEntry, BotShellEvent, TerminalInfo } from './terminal.js';
import type { ReportBase, ReportContext, ReportPayload } from './report.js';
import type { FirstAnswerView } from './firstAnswer.js';
import type { AgentRecordsView } from './agentRecords.js';
import type { NexShareView } from './nexShare.js';
import type { AccountView, DeviceView, DevicesList } from './account.js';
import type { CloudView } from './cloud.js';
import type { ComputerHolds, DataHolds, DataLeftovers, DataTarget } from './dataDelete.js';
import type { OutsideAccessView, OutsideAgentConsent } from './outsideAgent.js';
import type { AccessView, PersonRole, PersonView } from './access.js';
import type {
  Approval,
  Artifact,
  Attachment,
  Bot,
  BotPresence,
  Channel,
  Connector,
  ConnectorCheckOutcome,
  DispatchRefusal,
  Id,
  IsoDate,
  Message,
  Routine,
  RoutineMiss,
  Trigger,
  TriggerEvent,
  TriggerKind,
  GithubTriggerKind,
  TriggerFilter,
  TriggerRefusal,
  TriggerSource,
  Run,
  Repo,
  Skill,
  SkillVersion,
  SpendSummary,
  Step,
  Thread,
  ToolCall,
  Workspace,
} from './domain.js';
import type { AuthStatus, ModelDescriptor, RuntimeSetupAction, RuntimeSetupOutcome } from './runtime.js';
import type { RunTimeline } from './timeline.js';
import type { ReceiptShareView, ReceiptSnapshot } from './sync/receipt.js';
import type { FileLevel, FolderGrant } from './localFiles.js';
import type { SpaceChange, SpacesState } from './space.js';
import type { ShownAsk, ShownDone, ShownJob, ShownLine, ShownWhen } from './shown.js';
import type { PrintJobAsk, PrintReady, PrintSent } from './print.js';
import type { StandingGrant } from './standing.js';
import type { ChannelOverview } from './channelHome.js';
import type { EvidenceLink, Improvement } from './improvements.js';
import type { ReplayChange, ReplayReport, ScoreMark } from './replay.js';
import type { AutonomyGrant } from './autonomy.js';
import type { LedgerFilter, LedgerSummary } from './ledger.js';
import type { ColumnType, DataTable, TableAccess, TableAccessMode, TableRow } from './tables.js';
import type { ArtifactDetail, HomeOverview, LibraryEntry } from './library.js';
import type { MemoryEvent, MemoryItem, MemoryKind, MemoryScope } from './memory.js';
import type { HistoryHit } from './history.js';
import type { AstacAbout, AstacKeep, AstacRuleDraft, AstacRulesView, DeclinedChoice, PastRunsView, RepeatMade, RepeatOffer } from './astacAgent.js';
import type { Effort } from './effort.js';
import type { Job, JobPlan } from './jobs.js';
import type { CreateKind, Intent } from './router.js';
import type { FeedbackEvent, TasteProposal } from './taste.js';
import type { Scorecard, ScoredRun } from './outcomes.js';
import type { AgentPerformance, WorkspacePerformance } from './metrics.js';
import type { PerfSnapshot } from './perf.js';
import type { ComputerAction } from './computer.js';
import type { LoginInput, LoginRequest, SavedLogin } from './logins.js';
import type { BankInput, CardInput, SavedBankAccount, SavedCard, SavedSecret, SecretInput, SecureRequest, SecureSubmit } from './credentials.js';
import type { AutomationRun, BrowserAction, BrowserHelpRequest, HumanCheckNote, CatchUpPolicy, DesignInfo, KeyModifier, PagePoint, WorkflowRun, WorkflowStep } from './canvas.js';
import type { MergeResult, PullRequestResult, RepoBranches, RepoFile, RepoGrep, RepoTree, ThreadChanges } from './changes.js';
import type { OAuthProvider } from './oauth.js';
import type { BotWalletView, SpendingRules } from './payments.js';
import type { FileDrive, FileEntry, FileLetter, FilePlace, FilePreview, FilesFound, FileVersion, FolderListing } from './files.js';
import type {
  AudioDevices, BackupDiff, BackupEvery, BackupLook, BackupState, BluetoothDevices, ComputerAbout, ComputerState, EaseState, EnergyRules, EnergyState, FoundPrinter,
  LockState, MachineLoad, MachineStorage, NetworkDetails, PersonHere, PowerAction, PowerSpeed, Printers, ScreensState, SystemSettingsPage, WifiNetwork,
} from './thisComputer.js';
import type { LocalOffer, MovedFile, MoveFrom, MoveState, SetupState } from './setup.js';
import type { TrashItem } from './trash.js';
import type { ModelChoice, CatalogFilter, CatalogModel, CatalogOffer, CatalogPage, CatalogSort, ModelsView, PayWay, PlanId, PlanProgress } from './plans.js';
import type { PrivacyReport, SkillUpdate, StarCounts } from './privacy.js';
import type { ApprovedPayee, MoneyFrom, MoneyKind, MoneyMove, MoneyRates, MoneySpending, MoneyTo, MyMoneyView, PaidService } from './money.js';
import type { MailAccount, MailAccountInput, MailAddress, MailFolders, MailOutgoing, MailPage, MailRow, MailRuleInput, MailRules, MailRuleWhen, MailThread } from './mail.js';
import type { CalendarAccountInput, CalendarBusy, CalendarEvent, CalendarEventInput, CalendarList, MeetingAct, MeetingNotes } from './calendar.js';
import type {
  AstacChecked, AstacInstall, PackageLook, AstacTested, AstacTried,
  CodeBranch, CodeCommit, CodeDebugState, CodeEntry, CodeFound, CodeGitHub, CodeLang, CodePackage, CodePlace, CodeProject, CodeProposal, CodePull, CodePulled, CodeQuery, CodeRoot, CodeSaved, CodeSessionRow, CodeStamp, CodeStatus, CodeStepKind, CodeStop, CodeText, CodeVar, CodeWay,
} from './workspaceCode.js';
import type { AgentDownload, AgentPage, WebApp, WebBox, WebFrame, WebIn, WebInput, WebPermit, WebPermitted, WebProfile, WebSearchEngine, WebState, WebUnder, WebView, WebVisit } from './web.js';
import type { SkillLibraryEntry } from './skill-templates.js';
import type { PackImportSummary } from './packs.js';
import type {
  SharedAvailable,
  SharedMembers,
  SharedRole,
  SharedTeam,
  SharedVersion,
  SharingView,
} from './sharing.js';

/**
 * The shape of this wire protocol. Bump it when a client and a daemon of
 * different ages would misunderstand each other.
 *
 * It sat at 1 from the first release to 0.4.1, sent on every bootstrap and read
 * by nobody, which is the worst of both worlds: it looks like a safeguard and
 * is a decoration. What that cost, on a real machine:
 *
 *   0.4.0 added `attachments` to `ThreadView` as a required field. A 0.4.x
 *   window then reached a 0.3.1 daemon -- easily, because the shell attaches to
 *   whatever is already listening on the daemon port -- whose `threadView`
 *   returns six lists where the window expects seven. The window threw
 *   `attachments is not iterable`, showed that sentence in a toast four times,
 *   and rendered the previous conversation with no sign anything was wrong.
 *
 * That was a protocol mismatch from the first byte, and the number whose whole
 * job was to say so said 1 on both sides. So: 2 for everything from 0.4.0,
 * where the `ThreadView` contract changed, and `checkProtocol` in the window
 * now refuses a daemon that does not match instead of discovering it one
 * missing field at a time.
 *
 * 3 from 0.11.14: 0.11.12 to 0.11.14 added the Improvements, replay and
 * earned-autonomy methods without moving it, so a window newer than its daemon
 * showed "Unknown method" in the bot's Learning section instead of saying to
 * restart. `server/src/protocolSurface.test.ts` now pins the method list to
 * this number, so adding a method without bumping fails a test.
 *
 * 4 from 0.11.18: web search keys (`search.get`, `search.set`), human
 * checks (`browser.continueHelp`, `browser.checkNotes`,
 * `browser.dismissCheckNote`) and Performance (`metrics.agent`,
 * `metrics.workspace`).
 *
 * 6 from 0.11.22 (0.11.21 was tagged but never published): saved logins (`login.list`, `login.save`, `login.remove`,
 * `login.reveal`, `login.requests`, `login.submit`, `login.skip`).
 *
 * 7 from 0.11.22: API keys, cards and bank accounts (`secret.*`, `card.*`,
 * `bank.*`: list, save, remove, reveal) and the secure form for them
 * (`secure.requests`, `secure.submit`, `secure.skip`, `secure.cvc`).
 *
 * 8 from 0.11.23, for agent channels as a team (tasks/2026-10-29-agent-channels.md): the
 * channel picks who answers and Switch (`message.reassign`), the channel home
 * (`channel.overview`), the shared brief (`channel.setBrief`) and team
 * templates (`team.create`) and the daily summary (`channel.setDigest`);
 * `channel.update` takes purpose, lead and proactive, and `channel.updated`
 * is a new event. `message.send` may answer
 * with no bot message (a "Not now" to an agent's offer starts nobody).
 *
 * 9 from 0.11.24: the agent's browser lives in the canvas, and a window
 * opens only at the person's word (`browser.window`); `browser.state` says
 * whether there is one (`window`, `canWindow`).
 *
 * 10 from 0.11.25: install-to-first-answer in Settings › Updates
 * (`firstAnswer.get`, `firstAnswer.share`).
 *
 * 11 from 0.11.26: Undo for files.
 *
 * 12 from 0.11.27: forgetting an outside agent's remembered yes, in Settings ›
 * Permissions (`outsideAgents.consents.list`, `outsideAgents.consents.forget`).
 *
 * 13 from 0.11.28: accounts and devices (Phase 0) -- who you are on Lobstack
 * (`account.get`, the `account.changed` event) and Settings › Devices
 * (`devices.list`, `devices.rename`, `devices.revoke`).
 *
 * 14 after 0.11.28: speed and memory, measured on this computer and shown in
 * Settings › Updates (`perf.snapshot`, `perf.mark`). See perf.ts.
 *
 * 15 after 0.11.29: an agent's runtime is its own field (`Bot.runtime`,
 * agentRuntime.ts). An agent that runs on another agent program no longer
 * carries it as its model, so an older window would show it on the
 * workspace's runtime: the two must not run together.
 *
 * 16: "Use this agent from another app" (`outsideAccess.get`,
 * `outsideAccess.create`, `outsideAccess.revoke`). See server outsideMcp.ts.
 *
 * 17: setting up another agent program from Settings › Runtime
 * (`runtimes.setup`: look again, install, sign in).
 *
 * 18: "Help make Lobstack cheaper" in Settings › Memory (`nexShare.get`,
 * `nexShare.set`, `nexShare.delete`). See core nexShare.ts.
 *
 * 19: Settings › Permissions › Without asking (`permissions.standing`,
 * `permissions.askAgain`, `permissions.undoAskAgain`).
 *
 * 20: shared receipts (`receipt.share`, `receipt.link`, `receipt.unshare`):
 * Copy link on a receipt, sealed with a key only the link carries.
 *
 * 21: local models (`local.status`, `local.detect`, `local.install`,
 * `local.start`, `local.stop`): the llama-server the local engine runs on.
 *
 * 22: LobstackOS's Files (`files.places`, `files.list`, `files.preview`,
 * `files.newFolder`, `files.rename`, `files.move`). See core files.ts. And its
 * Mail and Calendar: `mail.*` (core mail.ts) and `calendar.*` (core calendar.ts).
 *
 * 23: runs of Astac agents that are kept (`pastRuns.list`, `pastRuns.clear`).
 *
 * 24: deleting an agent or a team with everything it holds (`data.holds`,
 * `data.delete`, `data.leftovers`, `workspace.holds`).
 *
 * 25: every model there is, and a key for any company that sells them
 * (`models.catalog`, `models.offers`, `models.sellerKey`), and the
 * Store's Astac agents and packages (`store.astac`).
 *
 * 26: a computer in Lobstack Cloud, seen and made from the app (`cloud.get`,
 * `cloud.create`).
 *
 * 27: rules for a workspace's Astac agents (`astacRules.*`).
 *
 * 28: a team's jobs (`channel.update` plays, `relay.start` channelId, play and
 * capUsd), alarms an agent or the person sets (`alarm.*`, `agent.told`), and
 * the voice that reads things out and what writes down yours (`speech.*`).
 *
 * 29: what an Astac agent is made of and may read of what you said no to
 * (`astac.about`, `astac.declined`).
 *
 * 30: a check an update leaves out, kept as a rule (`astacRules.keepable`), and
 * a job an agent keeps doing, made a program (`repeats.*`).
 *
 * Bumping this is a breaking change on purpose. A window and a daemon that
 * disagree here refuse to run together and say why, which is always cheaper
 * than the alternative above.
 */
export const PROTOCOL_VERSION = 30;

/* ------------------------------------------------------------------ */
/* Envelopes                                                           */
/* ------------------------------------------------------------------ */

export interface RequestEnvelope<M extends MethodName = MethodName> {
  t: 'req';
  id: string;
  method: M;
  params: MethodParams[M];
}

export type ResponseEnvelope =
  | { t: 'res'; id: string; ok: true; result: unknown }
  | { t: 'res'; id: string; ok: false; error: { code: string; message: string } };

export interface EventEnvelope<E extends EventName = EventName> {
  t: 'evt';
  event: E;
  data: EventPayloads[E];
}

export type ServerFrame = ResponseEnvelope | EventEnvelope;
export type ClientFrame = RequestEnvelope;

/* ------------------------------------------------------------------ */
/* Requests                                                            */
/* ------------------------------------------------------------------ */

/**
 * One workspace, as the switcher needs to know it.
 *
 * Not a `Workspace`: that is a row inside one database, and this is a summary
 * ACROSS databases, so it carries the registry's stable id (the directory) and
 * the two numbers that answer "should I be looking at this one instead".
 *
 * `pendingApprovals` and `activeRuns` are read from that workspace's own store
 * on demand. They are the visible consequence of the daemon running every
 * workspace rather than only the one on screen: work continues where you are
 * not looking, and the switcher has to say so.
 */
export interface WorkspaceSummary {
  /** Stable across renames. The directory the workspace lives in. */
  id: string;
  name: string;
  active: boolean;
  bots: number;
  pendingApprovals: number;
  activeRuns: number;
  createdAt: IsoDate;
  /**
   * Why this workspace cannot be entered, when it cannot be.
   *
   * Present only for a workspace the daemon knows about and could not open.
   * The daemon no longer exits when one of them fails -- see
   * `workspaces/manager.ts` -- so the list can contain a row that is real, is
   * the user's, and is unreachable, and that row has to carry its own reason.
   */
  problem?: string;
  /**
   * Set when this workspace is shared with a Lobstack team: the switcher's
   * "Shared · Lobstack Eng" badge. Absent for one that lives on this computer only.
   */
  shared?: { team: string; role: SharedRole };
}

/**
 * The answer to anything that changes which workspace is open.
 *
 * It carries a whole `Bootstrap` because that is literally what changing
 * workspace means: different bots, different channels, different connectors,
 * different everything. A client that applied a switch field by field would
 * have a window in which it was showing one workspace's bots against
 * another's channels.
 */
export interface WorkspaceSwitch {
  workspaces: WorkspaceSummary[];
  activeId: string;
  bootstrap: Bootstrap;
}

/** Everything the client needs on connect, in one round trip. */
export interface Bootstrap {
  protocolVersion: number;
  /**
   * The daemon's own release, for the message a client shows when
   * `protocolVersion` does not match its own.
   *
   * Optional because the daemon that most needs naming is by definition an old
   * one that never sent it. "an older version" is a usable sentence; "0.3.1" is
   * a better one, and it costs a string.
   */
  daemonVersion?: string;
  /** This is a computer in Lobstack Cloud, not one in front of the person: every screen says so. Absent from an older service. */
  inCloud?: boolean;
  product: {
    id: string;
    displayName: string;
    shortName: string;
    tagline: string;
    /**
     * White-label overrides, both optional. Unset -- which is how Lobstack
     * ships -- means the design system's own accent applies: ink on the light
     * ground, paper on the dark one. A product that sets only `accentColor`
     * gets that one value on both grounds, which is right for a mid-tone hue
     * and wrong for anything near either end, hence the pair.
     */
    accentColor?: string;
    accentColorDark?: string;
  };
  workspace: Workspace;
  /**
   * Every workspace on this install, and which one this payload describes.
   *
   * The rest of this object -- bots, channels, connectors, skills, routines --
   * belongs to `activeWorkspaceId` and to nothing else. A client that mixed in
   * another workspace's rows would be doing by hand what the one-file-per-
   * workspace design exists to make impossible.
   */
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string;
  bots: Bot[];
  channels: Channel[];
  presence: BotPresence[];
  connectors: Connector[];
  skills: Skill[];
  routines: Routine[];
  /**
   * The workspace's repositories, with the bots that are bound to them.
   *
   * They used to arrive only from `repo.list`, which the window called when
   * the Connectors screen or the repository panel opened. Until then a bot
   * with a repository had a `repoId` and nothing to match it against, so on
   * every cold start its chip read "Repository" and its readiness said the
   * repository "has been removed". A binding and the thing it points at come
   * in the same payload now, so there is no moment where one is on screen
   * without the other.
   *
   * Optional on the wire so a window talking to an older daemon falls back to
   * `repo.list` rather than treating every binding as gone.
   */
  repos?: Repo[];
  /**
   * Scheduled times that passed while the app was closed, not yet run or
   * dismissed. Optional on the wire so a window talking to an older daemon
   * reads it as none rather than failing.
   */
  missedRoutines?: RoutineMiss[];
  auth: AuthStatus;
  models: ModelDescriptor[];
  engine: string;
  /**
   * Where the workspace keeps its data, so Settings can name it rather than
   * describing it vaguely. The client displays this; it never writes there.
   */
  storage: {
    dataDir: string;
    dbFile: string;
    /**
     * Where the log file is, so Settings can point at it by name.
     *
     * A user who hits a problem needs something to send, and "check the
     * console" is not an instruction anybody outside this repository can
     * follow. Null when logging to disk is turned off.
     */
    logFile: string | null;
    /** True when the daemon is reachable over a network, not just loopback. */
    remote: boolean;
    /**
     * Where the key that encrypts saved secrets lives, so Settings can say so
     * honestly rather than promising a credential store it may not have:
     * `keychain` (the OS credential store, via the desktop app), `file` (a
     * protected file beside the vault -- the container, `pnpm dev`, or a
     * desktop app whose credential store was unavailable) or `environment`
     * (`HARNESS_VAULT_KEY`). Optional on the wire, so a window talking to an
     * older daemon shows nothing rather than failing.
     */
    vaultKeySource?: 'keychain' | 'file' | 'environment';
    /**
     * What went wrong with this install's storage that the daemon survived.
     *
     * Empty on every healthy install. It is here because the alternative was
     * what actually shipped: anything that failed while the workspaces were
     * being opened happened before the socket existed, so it reached the user
     * as "can't reach the daemon" and nothing else. The daemon now comes up
     * and says what happened, in the one screen that is already about where
     * the data lives.
     */
    problems: string[];
  };
  /**
   * The daemon's previous run ended in a crash, and this is what it said.
   *
   * Written to the log folder on the way down and read once at the next start,
   * so the window can offer "Send report" about it. Nothing is sent by this:
   * it is here so a person can choose to. Optional on the wire, so an older
   * daemon reads as "no crash".
   */
  previousCrash?: { at: string; message: string; stack: string | null } | null;
  /**
   * Who this connection is, and whether other people use this daemon too.
   * See `AccessView`. Optional on the wire: an older daemon has one user and
   * reads as "not shared".
   */
  access?: AccessView;
}

/**
 * Which engine this install talks to, and whether it has what it needs.
 *
 * Carries NO secret, ever. `keyHint` is the last four characters of a stored
 * key and exists so a user can tell which key is in there; a client that could
 * read a key back would make the vault pointless, since the window is the least
 * protected place the key could be.
 */
/** The search APIs a person can bring a key for. */
export type SearchKeyProvider = 'brave' | 'tavily';

/**
 * Web search, as Settings shows it: the order searches are tried in, and for
 * each own-key provider whether a key is saved and its last four characters.
 * Never the key.
 */
export interface SearchSettingsView {
  brave: { hasKey: boolean; keyHint: string };
  tavily: { hasKey: boolean; keyHint: string };
  /** Signed in to Lobstack: the Lobstack API's search is in the order, whatever the engine. */
  lobstack: { signedIn: boolean };
}

export interface ProviderView {
  /** The engine in force right now. */
  engine: string;
  /** The stored choice. Differs from `engine` when a flag overrode it. */
  configured: 'copilot' | 'lobstack' | 'byok' | 'local';
  /**
   * True when a launch flag or environment variable is dictating the engine.
   * The picker is then inert and the UI must say why rather than accepting a
   * change it cannot honour.
   */
  overridden: boolean;
  lobstack: {
    baseUrl: string;
    hasKey: boolean;
    keyHint: string;
    /**
     * The organisation the stored key was issued to, as the last "Sign in
     * with Lobstack" reported it. Empty for a pasted key: nothing says whose
     * it is, and a guess would be worse than "your Lobstack account".
     */
    orgName: string;
    /**
     * A sign-in still waiting in the browser, if there is one. So a window
     * that opens -- or a view that mounts -- mid-sign-in shows the code it
     * is waiting on instead of a fresh button that would start a second.
     */
    signIn: EngineSignInStarted | null;
  };
  /**
   * `vendor` is the one in use, and `hasKey`/`keyHint` describe its key.
   * Each vendor keeps its own key, so switching vendors does not lose the
   * other one. `stored` says which vendors have a key -- booleans only, so a
   * key that is not in use is never shown even in part. Optional on the wire:
   * a daemon from before per-vendor keys held one key and sends no map.
   */
  byok: {
    vendor: ByokVendorId;
    baseUrl: string;
    hasKey: boolean;
    keyHint: string;
    stored?: Partial<Record<ByokVendorId, boolean>>;
  };
  /**
   * The model on this computer. `baseUrl` '' is the server Lobstack runs
   * itself; `model` '' is whatever it lists first. No key, so nothing to hide.
   * Optional on the wire: a daemon from before the local engine sends none.
   */
  local?: { baseUrl: string; model: string };
}

/** A vendor the BYOK engine has defaults for. Only `anthropic` changes the wire format. */
export type ByokVendorId = 'openai' | 'anthropic' | 'xai' | 'gemini';

/** A "Sign in with Lobstack" the daemon is waiting on. The claim itself never leaves it. */
export interface EngineSignInStarted {
  claimId: string;
  url: string;
  code: string;
  expiresAt: string;
}

/** The outcome of switching engines, or of testing a credential in place. */
/** Which llama.cpp build runs the local model: the GPU API it uses. */
export type LocalBackend = 'cuda' | 'rocm' | 'vulkan' | 'metal' | 'cpu';

/** The llama-server the daemon runs for the local engine. */
export interface LocalServerView {
  state: 'stopped' | 'starting' | 'loading' | 'ready' | 'crashed' | 'failed';
  url: string | null;
  pid: number | null;
  model: string | null;
  alias: string | null;
  restarts: number;
  /** Why it is not running, in the server's own last words. */
  error: string | null;
  logFile: string;
}

/** Local models as Settings › Local shows them (A3). Paths are this computer's own. */
export interface LocalModelsView {
  /** A person turned local models on. Nothing is downloaded before that. */
  enabled: boolean;
  /** The pinned llama.cpp release. */
  tag: string;
  backend: LocalBackend | null;
  runtime: { tag: string; backend: LocalBackend; server: string; dir: string; libDirs: string[]; assets: string[] } | null;
  server: LocalServerView | null;
  downloading: { file: string; received: number; total: number } | null;
  model: string | null;
}

/** One model on its way here, through Ollama. */
export interface LocalPull {
  model: string;
  state: 'getting' | 'ready' | 'stopped' | 'failed';
  received: number;
  total: number;
  problem: string | null;
}
export interface LocalPullsView {
  pulls: LocalPull[];
  /** Bytes, by model, for the ones asked about. Null: the library didn't say. */
  sizes: Record<string, number | null>;
}

/** What this computer can run a model on, and an Ollama already running here. Nothing is downloaded to find out. */
export interface LocalDetectView {
  hardware: {
    platform: string;
    arch: string;
    ramMb: number;
    gpus: { vendor: 'nvidia' | 'amd' | 'apple' | 'intel' | 'other'; name: string; memoryMb: number | null; driver?: string; target?: string }[];
    vulkan: boolean;
    rocm: boolean;
    /** The build this computer should use, and the others that would run here. */
    backend: LocalBackend;
    alternatives: LocalBackend[];
    reason: string;
  };
  /** Offered instead of our own server: use it with provider.set({ engine: 'local', baseUrl: url, model }). */
  ollama: { running: boolean; url: string; version: string | null; models: string[] };
}

export interface ProviderResult {
  provider: ProviderView;
  /** The new engine's own account of itself. Rendered verbatim on failure. */
  auth: AuthStatus;
  /** Models the chosen engine accepts, so the client need not re-ask. */
  models: ModelDescriptor[];
}

/**
 * One file on its way in, before the daemon has decided whether to keep it.
 *
 * A separate type from `Attachment` on purpose. This is what a client claims;
 * `Attachment` is what the daemon stored, and the two differ by everything the
 * daemon checks — the kind, the hash, the size limit and the id.
 */
export interface InboundAttachment {
  name: string;
  mediaType: string;
  /** Standard base64, no data-URL prefix. */
  dataBase64: string;
}

/** A thread with everything needed to render it. */
export interface ThreadView {
  thread: Thread;
  messages: Message[];
  runs: Run[];
  /**
   * Steps for every run in this thread, so rendering a thread is one round
   * trip rather than one `run.get` per run. Also closes the race where a
   * `step.created` event lands between `thread.get` and `run.get`.
   */
  steps: Step[];
  toolCalls: ToolCall[];
  approvals: Approval[];
  artifacts: Artifact[];
  /**
   * Every attachment in the thread, fetched with it for the same reason the
   * steps are: one round trip, and no window where a message has rendered but
   * the image on it has not.
   */
  attachments: Attachment[];
  /** How many messages come before these. A daemon from before 0.13 sends all of them, and not this. */
  earlier?: number;
}

/** One bot that a message actually got moving, and the bubble it will fill. */
/** The person's input on a bot's browser after Take Over (E8.1). */
export type LiveBrowserInput =
  | { kind: 'click'; x: number; y: number; button?: 'left' | 'right' | 'middle'; clicks?: 1 | 2; modifiers?: KeyModifier[] }
  /** A named key (`Enter`, `ArrowUp`, `a`), with any modifiers held: Control + `a`. */
  | { kind: 'key'; key: string; modifiers?: KeyModifier[] }
  | { kind: 'type'; text: string }
  | { kind: 'scroll'; dy: number; dx?: number }
  /** Press at `from`, move to `to`, release: sliders, drag and drop, selecting text. */
  | { kind: 'drag'; from: PagePoint; to: PagePoint }
  /** Text from the person's clipboard, inserted where the caret is. */
  | { kind: 'paste'; text: string }
  /** The address bar. http(s) only. */
  | { kind: 'navigate'; url: string }
  | { kind: 'history'; action: 'back' | 'forward' | 'reload' };

export interface DispatchedRun {
  botId: Id;
  runId: Id;
  /** The empty bot message this run streams into. */
  messageId: Id;
}

/** The expanded step drawer for one run. */
export interface RunDetail {
  run: Run;
  steps: Step[];
  toolCalls: ToolCall[];
}

/**
 * What "Undo changes" would put back for a finished run: the files it changed
 * in its working copy (server checkpoints.ts). `changedSince`: changed again
 * after the run ended, so Undo leaves them. `committed`: the agent also made
 * commits, which stay.
 */
export interface RunUndoPlan {
  state: 'none' | 'available' | 'undone';
  files: Array<{ path: string; change: 'added' | 'changed' | 'deleted' }>;
  changedSince: string[];
  committed: boolean;
  /** Once undone: how many files went back. */
  back?: number;
}

/** One step of a job laid out on Home. */
export interface LaidStep {
  botId: Id;
  part: string;
  /** Asked before it starts. A step that sends or pays asks anyway, when it gets there. */
  ask: boolean;
  /** Looks at the step before it, which another agent did: it passes, or the work goes back. */
  check?: boolean;
}

export interface RunUndoResult {
  restored: string[];
  skipped: string[];
}

export interface MethodParams {
  /** `timeZone`: the window's own zone, so routines a bot makes run on the person's clock. */
  'system.bootstrap': { timeZone?: string };
  'system.auth': Record<string, never>;

  'bot.create': {
    name: string;
    role: string;
    systemPrompt: string;
    approvalPolicy?: Bot['approvalPolicy'];
    connectorIds?: Id[];
    skillIds?: Id[];
    /** See `Bot.avatar`. Checked by the daemon: `avatarProblem`. */
    avatar?: string | null;
  };
  'bot.update': { botId: Id; patch: Partial<Omit<Bot, 'id' | 'workspaceId' | 'createdAt'>> };
  'bot.archive': { botId: Id };
  /**
   * Open a real browser window on this bot's own browser profile, at `url`,
   * for a person to sign in to a site. The bot's built-in browser is signed
   * in from its next run. Replaces the Browser connector's Sign in.
   */
  /** `humanCheck`: opened to pass a site's human check, so the agent's browser keeps a window afterwards. */
  'bot.browserSignIn': { botId: Id; url: string; humanCheck?: boolean };

  'channel.create': { name: string; memberBotIds: Id[] };
  /**
   * Change a channel. Every field but the id is optional: only what is sent
   * changes. `leadBotId` must be a member (or null for "the first member").
   */
  'channel.update': {
    channelId: Id;
    memberBotIds?: Id[];
    purpose?: string;
    leadBotId?: Id | null;
    proactive?: boolean;
    /** The jobs the team knows, all of them: what is left out is gone. */
    plays?: TeamPlay[];
  };
  /** Delete a channel that stopped being useful -- not a DM, which goes with its bot. */
  'channel.archive': { channelId: Id };
  /** What deleting an agent or a team would delete. Changes nothing. */
  'data.holds': DataTarget;
  /** Delete it, and all of that. There is no undo. */
  'data.delete': DataTarget;
  /** Agents and teams that were removed before that deleted anything. */
  'data.leftovers': Record<string, never>;
  /**
   * A channel's home in one read (agent channels, steps 6-8, core
   * channelHome.ts): its recent conversations, what is waiting on the person
   * there, and what each member is doing in it right now.
   */
  'channel.overview': { channelId: Id };
  /**
   * The person's edit of a channel's brief: the whole brief as they want it.
   * Text is cut to one line, repeats and empties go, each list is held to its
   * cap; what they wrote or reworded is theirs (`by: 'person'`), what they
   * left alone keeps its author. Emits `channel.updated`.
   */
  'channel.setBrief': {
    channelId: Id;
    /** Each item: its id when it was already there (send `BriefItem`s back as they came), and its words. */
    brief: {
      facts?: Array<{ id?: Id; text: string }>;
      decisions?: Array<{ id?: Id; text: string }>;
      questions?: Array<{ id?: Id; text: string }>;
    };
  };
  /**
   * A team in one click (agent channels, step 9, core teams.ts): its agents,
   * each made the way `bot.create` makes one (with its DM) unless an agent
   * with that name is already here, then the channel -- named after the team
   * or `name`, made unique -- with the agents as members, its purpose, its
   * lead, the starter facts in its brief and "agents speak up" on. No apps
   * are connected: an agent asks for one in the chat when it needs it.
   * `bots` is the team, lead first, reused ones included.
   */
  'team.create': { templateId: string; name?: string };
  /**
   * A channel's daily summary on or off (agent channels, step 10, core
   * channelDigest.ts). On: a schedule on the channel's lead, weekdays at
   * 9:00 in `timezone` (the window's own; else the person's last known
   * zone), posting in the channel, `digestRoutineId` set. Off: that
   * schedule is deleted. Emits `routine.updated` / `routine.removed` and
   * `channel.updated`. Asking for what is already so changes nothing.
   */
  'channel.setDigest': { channelId: Id; on: boolean; timezone?: string };

  'thread.list': { channelId: Id };
  /** The newest part of a conversation. `reach`: go back at least as far as this message. */
  'thread.get': { threadId: Id; reach?: Id };
  /** The part before this message. */
  'thread.earlier': { threadId: Id; before: Id };
  /** `spaceId`: the workspace it is started in, which it stays with (space.ts). */
  'thread.create': { channelId: Id; botId: Id; title?: string; spaceId?: Id };
  'thread.archive': { threadId: Id };
  'thread.dismissSkillHint': { threadId: Id };

  /**
   * Post a human message and start a run.
   * `botId` is optional in a channel -- omitted means "route by @mention".
   */
  'message.send': {
    threadId: Id;
    body: string;
    botId?: Id;
    /** The thinking dial for this message. Absent: the bot's own default. */
    effort?: Effort;
    /**
     * Files the person attached, base64 over this socket.
     *
     * Base64 rather than a separate upload route because the daemon is local
     * and this socket already exists: a POST endpoint would mean a second
     * surface to authorise, and the only thing it would buy is avoiding the
     * 33% that base64 costs on a payload already capped at a few megabytes.
     * `wsServer` sets `maxPayload` so the cap is enforced by the transport as
     * well as by the handler.
     */
    attachments?: InboundAttachment[];
  };

  'run.get': { runId: Id };
  'run.interrupt': { runId: Id };
  /** What Undo would put back for a finished run. */
  'run.undoPlan': { runId: Id };
  /** Put back the files a finished run changed; files changed since are left, unless `paths` names them. */
  'run.undo': { runId: Id; paths?: string[] };
  /** Take that back: the files as they were just before `run.undo`. */
  'run.redo': { runId: Id };
  /** Fork a failed run and continue from a step rather than from the top. */
  'run.resumeFromStep': { runId: Id; stepId: Id; correction?: string };

  'approval.list': Record<string, never>;
  /**
   * Decided approvals, newest first. The audit trail is a real feature -- what
   * a bot was allowed to do and who said so -- so it comes from the database
   * rather than from whatever events one client happened to be connected for.
   */
  'approval.history': { limit?: number };
  'approval.decide': {
    approvalId: Id;
    decision: 'approve_once' | 'approve_for_session' | 'deny';
    feedback?: string;
    /** A trigger card's "Approve and turn it on". Ignored on any other card. */
    choice?: 'turn_on';
    /** The person changed the words before saying yes. Only on a card whose detail says which words (`edit`). */
    edited?: EditedWords;
    /** A payment on a computer with a PIN: the PIN, or `device` to ask the computer itself (Windows Hello). */
    pin?: string;
    device?: boolean;
  };

  'connector.list': Record<string, never>;
  'connector.catalog': Record<string, never>;
  /** Which one-click sign-ins this build and its relay offer. */
  'connector.signInOptions': Record<string, never>;
  /**
   * Start a one-click sign-in. The result arrives later as
   * `connector.signInResult`. With `connectorId`, the token replaces that
   * connector's; without, a new connector is added.
   *
   * `kind` is the CONNECTOR kind. The daemon picks the way in from the
   * catalogue: the lobstack.ai relay for a kind with a relay provider, or
   * standard MCP sign-in (OAuth 2.1 with client registration and PKCE,
   * straight to the service) for a hosted connector whose `auth` is
   * `signin`. `config` carries the non-secret settings a new connector should
   * be saved with (a Supabase project ref, say); secrets never ride here.
   */
  'connector.signIn': { kind: string; connectorId?: Id; config?: Record<string, unknown> };
  'connector.signInCancel': { claimId: string };
  /** Use the GitHub CLI's login for a GitHub connector. */
  'connector.fromGhCli': { connectorId?: Id };
  /** Open a real browser window on one bot's profile of a browser connector, for a person to sign in. */
  'connector.browserSignIn': { connectorId: Id; botId: Id; url: string };
  'connector.add': {
    kind: string;
    label?: string;
    config: Record<string, unknown>;
    secrets?: Record<string, string>;
  };
  /**
   * Change a connector's label or settings after it was added.
   *
   * There was no way to: a wrong token meant removing the connector (which
   * unbinds it from every bot) and adding it again. Secrets are write-only as
   * everywhere else -- a key left out or sent empty keeps what is stored, so the
   * form never has to show a token to let you change the field next to it. The
   * daemon re-checks it afterwards, like `connector.add` does.
   */
  'connector.update': {
    connectorId: Id;
    label?: string;
    config?: Record<string, unknown>;
    secrets?: Record<string, string>;
  };
  'connector.remove': { connectorId: Id };
  /**
   * Check a connector.
   *
   * `deep` starts the MCP server and asks it what it can do, which is the only
   * way to know rather than guess — and costs a process spawn and, on first
   * use, an npx download. Without it this stays the cheap configuration check
   * that adding a connector runs for you.
   */
  'connector.test': { connectorId: Id; deep?: boolean };

  'repo.list': Record<string, never>;
  /**
   * Add a repository and start cloning it.
   *
   * `token` rather than a vault ref, because the person is pasting one: it goes
   * into the vault here and is never stored on the repo row, returned, or put
   * in the remote url that lands in `.git/config`.
   */
  'repo.add': {
    name: string;
    /**
     * `local` means `remoteUrl` is a folder on this machine that is already a
     * git repository — nothing is cloned and no token applies. Defaults to
     * `clone`, which is every caller that existed before folders did.
     */
    kind?: 'clone' | 'local';
    remoteUrl: string;
    defaultBranch?: string;
    token?: string;
    /**
     * Borrow the token of a connector the person already set up (GitHub,
     * GitLab) instead of pasting it twice. The daemon copies it into this
     * repository's own vault entry, so removing the connector later does not
     * strand the repository -- and the token never passes through the window.
     */
    useConnector?: Id;
  };
  /**
   * Ask a remote what it is before adding it: reachable, private, and its
   * default branch. Fetches nothing and writes nothing. `useConnector` as for
   * `repo.add`.
   */
  'repo.probe': { remoteUrl: string; token?: string; useConnector?: Id };
  /**
   * A Word file of any Markdown -- a bot's reply, a document's source. Built
   * by the daemon (which has the zip library) and returned as base64, so the
   * window can save it without the text ever becoming an artifact.
   */
  'document.docx': { markdown: string; title?: string; author?: string };
  /** The Home screen's data: runs across every thread, recent documents, first-run counts. */
  'home.overview': Record<string, never>;
  /**
   * The library: every file bots have made, newest first, grouped so a report
   * rewritten weekly is one entry with versions. `limit` caps rows fetched
   * before grouping.
   */
  'artifact.list': { kind?: 'documents' | 'files' | 'apps' | 'all'; query?: string; botId?: Id; threadId?: Id; limit?: number };
  /** One artifact with every version in its series, newest first (E5, the canvas). */
  'artifact.get': { artifactId: Id };
  /**
   * A person's edit, saved as the next version of the series. Text formats
   * only: the canvas edits what it can show as text.
   */
  'artifact.saveVersion': { artifactId: Id; text: string };
  /**
   * "Ask for a Change": the instruction, with the selected passage, goes to
   * the bot that made it, in the conversation it came from; its revision is
   * the next version.
   */
  'artifact.requestChange': { artifactId: Id; instruction: string; selection?: string };
  /** A unified diff between two versions of the same series. */
  'artifact.compare': { fromId: Id; toId: Id };
  /** A design's size, pages, palette, fonts and sibling options; null when the file is not a design. */
  'artifact.design': { artifactId: Id };
  /** Save this version's content as the newest version of its series (the person as author). Nothing is lost. */
  'artifact.restore': { artifactId: Id };
  /**
   * A picture, video or sound at a public address, fetched by the daemon for a
   * canvas preview: a media link in a bot's message, clicked. The same guards
   * as media capture (public http(s) only, type by content, size caps). The
   * bytes go to the blob store and no artifact row is written, so nothing
   * appears in the thread.
   */
  'media.preview': { url: string };
  /**
   * The intent chip: handle a message differently from how the router read
   * it. Undoes what the first choice set going (stops its run, cancels its
   * job) and does the new one. Recorded on the message, for E7.
   */
  'message.reroute': { messageId: Id; intent: Intent; kind?: CreateKind };
  /**
   * "Switch" under a person's message in a channel: another member answers
   * it instead of the one the channel picked. Only the latest message from a
   * person in the conversation; stops the first pick's run if it is still
   * going.
   */
  'message.reassign': { messageId: Id; botId: Id };
  /** A thumb on a bot's reply or file, with an optional word on why (E7). */
  'feedback.thumb': { messageId?: Id; artifactId?: Id; up: boolean; note?: string };
  /** Taste for a bot, or the person's own (no botId): what is proposed and what is kept. */
  'taste.list': { botId?: Id };
  /** Keep a proposed preference, as it is or reworded. */
  'taste.keep': { proposalId: Id; text?: string };
  'taste.dismiss': { proposalId: Id };
  /** Look for patterns now, rather than at the next tenth event. */
  'taste.learn': { botId?: Id };
  /** "Why this style?": the taste in force when a file was made. */
  'artifact.taste': { artifactId: Id };
  /** How a bot is doing (bots that learn, phase 1): the last 30 days and its last runs. */
  'bot.scorecard': { botId: Id };
  /**
   * Bots that learn, step 2: a bot's improvements, waiting and decided, with
   * where each piece of evidence leads. Nothing is applied until `keep`.
   */
  'improvements.list': { botId: Id };
  /** How many are waiting, per bot, for Home › Needs you. */
  'improvements.counts': Record<string, never>;
  /** Keep a proposal, as it is or in the person's words ("Edit and keep"). */
  /** `trial`: "Keep for 7 days", for an earned permission (autonomy_grant): it ends on its own. */
  'improvements.keep': { id: Id; text?: string; trial?: boolean };
  /* Bots that learn, step 4: earned autonomy (server/src/autonomy.ts). */
  /** What a bot does without asking now, and what it used to. */
  'autonomy.list': { botId: Id };
  /** Take a permission back. The bot asks again from the next call. */
  'autonomy.revoke': { grantId: Id };
  /** The desktop's workspaces (space.ts). Changing one is the owner's alone; anybody else sees only the first. */
  'space.list': Record<string, never>;
  /** Make one, or change one. `makeFolder`: a new folder in Documents with its name. */
  'space.save': SpaceChange & { id?: Id; makeFolder?: boolean };
  /** Its files, agents and receipts stay, and it can be opened again. */
  'space.close': { id: Id };
  'space.reopen': { id: Id };
  /** Folders on the computer agents read without asking ("Allow this folder for <agent>"); one agent's, or all. */
  /** `blocks`: with the files an agent still asks about inside a folder it may read. */
  'folders.list': { botId?: Id; blocks?: boolean };
  /** Take one back: the agent asks again from its next read there. */
  'folders.revoke': { id: Id };
  /** What one agent may do with a file or a folder on this computer. Owner only. A folder's covers everything in it. */
  'folders.set': { botId: Id; path: string; level: FileLevel };
  /** Every standing yes, across agents (Settings › Permissions › Without asking; standing.ts). */
  'permissions.standing': Record<string, never>;
  /** "Ask again": take one standing yes back. `undo` puts it back, for a short while (ASK_AGAIN_UNDO_MS). */
  'permissions.askAgain': { id: string };
  'permissions.undoAskAgain': { undo: string };
  'improvements.reject': { id: Id };
  /** "Keep all from this bot": new notes and lessons only, never a skill edit. */
  'improvements.keepAll': { botId: Id };
  /** Within 7 days of a Keep: put memory back as it was. */
  'improvements.undo': { id: Id };
  /** Look back at recent work now, rather than after the next quiet half hour. */
  'improvements.review': { botId: Id };
  /** "Test this change": replay the suggestion against past jobs and put the result on its card (the join). */
  'improvements.test': { id: Id };
  /* Bots that learn, step 3 (#90): skill history and the replay test (server/src/rpcReplay.ts). */
  'skill.versions': { skillId: Id };
  /** A line diff of SKILL.md from version `a` to version `b`. */
  'skill.diff': { skillId: Id; a: number; b: number };
  /** Make version `n` current again, as a new version. */
  'skill.restore': { skillId: Id; n: number };
  /** Re-run a few past runs in Dry Run with and without a change. Waits for the result. */
  'replay.run': { botId: Id; change: ReplayChange; maxCases?: number };
  'replay.get': { reportId: Id };
  'replay.list': { botId: Id };
  /** Today's learning budget for a bot, and what is left of it. */
  'replay.budget': { botId: Id };
  /** Watch a bot's browser live (E8.1). `ok: false` when it has no browser running. */
  'browser.watch': { botId: Id };
  'browser.unwatch': { botId: Id };
  /**
   * How big the window shows a watched browser's picture, in device pixels
   * (CSS size x devicePixelRatio). The browser sizes its frames to it, up to
   * the pixels the page has. A frame's w/h stay the page's CSS size.
   */
  'browser.view': { botId: Id; width: number; height: number };
  /** Take Over (the person drives; the bot's acting tools are refused) or Hand Back. */
  'browser.control': { botId: Id; action: 'takeover' | 'handback' };
  /** The person's input while they have the browser, in the frame's CSS pixels. */
  'browser.input': { botId: Id; event: LiveBrowserInput };
  /** Requests for help still waiting, for a window that opens after one was made. */
  'browser.helpRequests': Record<string, never>;
  /** The person says no to a bot's request for help; the bot is told and carries on without. */
  'browser.declineHelp': { botId: Id };
  /** The person passed a human check (or did what was asked): the waiting tool call looks at the page again and carries on. */
  'browser.continueHelp': { botId: Id };
  /**
   * The person's "Open in a window" (`on`) for a site that will not let them
   * through in the canvas, or "Keep it in the canvas". The browser never
   * opens a window by itself.
   */
  'browser.window': { botId: Id; on: boolean };
  /** Human checks unattended runs met, for Needs You. */
  'browser.checkNotes': Record<string, never>;
  'browser.dismissCheckNote': { id: Id };
  /**
   * Saved logins (core logins.ts). Each answers for the caller's own logins
   * only: on a server several people use, one person's are never another's.
   * None of these answers carries a password, except `login.reveal`.
   */
  'login.list': Record<string, never>;
  /** New (no id) or an edit. No password on an edit keeps the saved one; a new password is encrypted afresh. */
  'login.save': LoginInput;
  /** Gone from the list and from the vault. `keep` puts it in Recently Deleted for thirty days instead. */
  'login.remove': { id: Id; keep?: boolean };
  /** Recently Deleted, newest first. */
  'login.deleted': Record<string, never>;
  'login.restore': { id: Id };
  /** Which saved passwords are easy to guess, and which are used on more than one site. Ids only. */
  'login.check': Record<string, never>;
  /**
   * The saved password, for the person's own Settings (Reveal, Copy). The one
   * method that returns a secret: never logged, never broadcast, and the
   * window asks for it only while it has focus and the person pressed Reveal.
   */
  'login.reveal': { id: Id; /** Asked for when the lock screen has a PIN. */ pin?: string };
  /** Agents' requests for a login (the secure form in the conversation) still waiting. */
  'login.requests': Record<string, never>;
  /** The secure form, filled. The password goes from here to the vault and nowhere else. */
  'login.submit': { requestId: Id; site: string; username: string; password: string; includeSubdomains?: boolean; allowUnattended?: boolean };
  /** The person would rather not save a login: the agent is told and carries on without. */
  'login.skip': { requestId: Id; /** They logged in on the page themselves instead. */ done?: boolean };
  /** The box of a log-in form the person is in, in an agent's browser they have taken over. */
  'browser.field': { botId: Id };
  /** Type one of the person's saved logins there. */
  'browser.fill': { botId: Id; loginId: Id; pin?: string };
  /**
   * API keys, cards and bank accounts (core credentials.ts). Each answers for
   * the caller's own only. None of these answers carries a value, a full card
   * number or a full account number, except the three `*.reveal` methods,
   * which answer the workspace owner only.
   */
  'secret.list': Record<string, never>;
  /** New (no id) or an edit. No value on an edit keeps the saved one. `agents` replaces who may use it. */
  'secret.save': SecretInput;
  'secret.remove': { id: Id };
  'secret.reveal': { id: Id };
  'card.list': Record<string, never>;
  /** No number on an edit keeps the saved one. Never a CVC: it is asked for on the payment's card. */
  'card.save': CardInput;
  'card.remove': { id: Id };
  /** The full number, for the owner's own Settings. */
  'card.reveal': { id: Id };
  'bank.list': Record<string, never>;
  'bank.save': BankInput;
  'bank.remove': { id: Id };
  'bank.reveal': { id: Id };
  /** Agents' requests for a key, a card or a bank account still waiting. */
  'secure.requests': Record<string, never>;
  /** The secure form, filled. The value goes from here to the vault and nowhere else. */
  'secure.submit': SecureSubmit;
  'secure.skip': { requestId: Id };
  /**
   * The security code for ONE checkout fill, typed on its approval card and
   * sent just before Approve. Held in memory for that fill only, then
   * forgotten; never written to disk, never in a transcript.
   */
  'secure.cvc': { approvalId: Id; cvc: string };
  /** Which ways the agents can search, and whether a key is saved for each. Never a key. */
  'search.get': Record<string, never>;
  /** Save (or, with '', forget) the person's own key for a search API. Admin only. */
  'search.set': { provider: SearchKeyProvider; apiKey: string };
  /** The kill switch: stop every bot using the computer, and refuse until resumed. */
  'computer.stop': Record<string, never>;
  'computer.resume': Record<string, never>;
  /** Whether desktop control can run here, and whether it is stopped. */
  'computer.status': Record<string, never>;
  /** The desktop action audit, newest first. */
  'computer.audit': { runId?: Id; limit?: number };
  /** Re-run the clone or fetch. The way out of `error` without deleting anything. */
  'repo.refresh': { repoId: Id };
  'repo.remove': { repoId: Id };
  /**
   * Read a local checkout's own git config so a folder picked on disk can be
   * added without anyone typing the URL or the branch by hand.
   *
   * The daemon still clones its own copy under its data directory the same
   * way `repo.add` always has -- this only saves the trip to a terminal to
   * find out what `git remote get-url origin` would have said.
   */
  'repo.detectLocal': { path: string };
  /** Make a plain folder into a repository the app can work in. */
  'repo.initFolder': { path: string; name?: string };
  /**
   * Set what this repository's shell may reach, as `host:port`.
   *
   * `null` means no jail -- the command gets the network exactly as the
   * signed-in user has it, which is what every build did before `netjail` was
   * wired up. An empty array is a jail that permits nothing, and is NOT the same
   * thing; see `Repo.networkAllow`.
   */
  'repo.setNetwork': { repoId: Id; allow: string[] | null };
  /** A thread's branch read back. Null when the thread has not worked in a repository. */
  'repo.changes': { threadId: Id; repoId?: Id };
  /** Commit everything uncommitted on the thread's branch. Started by a person, so no approval. */
  'repo.commit': { threadId: Id; repoId: Id; message: string };
  /** Push the thread's branch. Never a force-push. */
  'repo.push': { threadId: Id; repoId: Id };
  /**
   * A local folder only: merge the thread's branch into the branch the folder
   * has checked out, so the files are in the person's own folder. Started by a
   * person. Refused, with nothing changed, when git would overwrite edits or
   * the branches conflict.
   */
  'repo.merge': { threadId: Id; repoId: Id };
  /** Push if needed, then open a pull request for the thread's branch. */
  'repo.openPullRequest': { threadId: Id; repoId: Id; title: string; body: string; draft?: boolean };
  /*
   * The canvas's Code tab: read-only. `threadId` reads that conversation's
   * working copy on disk, uncommitted and untracked files included; `ref`
   * reads a branch from git. Neither means the default branch.
   */
  'repo.branches': { repoId: Id; threadId?: Id };
  'repo.tree': { repoId: Id; ref?: string; threadId?: Id };
  'repo.file': { repoId: Id; path: string; ref?: string; threadId?: Id };
  'repo.grep': { repoId: Id; query: string; ref?: string; threadId?: Id };

  /* ---------------- triggers (M3) ---------------- */

  'trigger.list': Record<string, never>;
  /** The catalogue, without its matchers. See `TRIGGER_CATALOG_INFO`. */
  'trigger.catalog': Record<string, never>;
  /**
   * Make a trigger. The signing secret is returned ONCE and never again: it is
   * not a field on `Trigger`, so no later read can carry it.
   */
  'trigger.create': {
    botId: Id;
    name: string;
    /** Omitted means `github`, with `kind` from the catalogue, as before v28. */
    source?: TriggerSource;
    kind?: TriggerKind;
    /** The instruction; for sources other than GitHub, a template with {{fields}}. */
    instructionMd?: string;
    repoFilter?: string | null;
    actorLogin?: string | null;
    /** The source's settings. See `normaliseTriggerConfig`. */
    config?: Record<string, unknown>;
    filter?: TriggerFilter;
    /** A channel the bot is in. Null or omitted: the bot's direct messages. */
    postChannelId?: Id | null;
    maxPerMinute?: number;
    maxPerDay?: number;
    /** Made by a person, a trigger starts on unless this says otherwise. */
    enabled?: boolean;
    /** A webhook's signing secret, pasted from the sender. Goes to the vault. */
    signingSecret?: string | null;
    /** GitHub: receive through a lobstack.ai inbox, so a desktop app can get it. */
    viaInbox?: boolean;
  };
  'trigger.update': {
    triggerId: Id;
    name?: string;
    instructionMd?: string;
    repoFilter?: string | null;
    actorLogin?: string | null;
    enabled?: boolean;
    config?: Record<string, unknown>;
    filter?: TriggerFilter;
    postChannelId?: Id | null;
    maxPerMinute?: number;
    maxPerDay?: number;
    botId?: Id;
    /** Replace (a string) or remove (null) a webhook's signing secret. */
    signingSecret?: string | null;
  };
  /**
   * Fire once, now, with a sample event -- the same path a real event takes,
   * filter and caps included, marked as a test in the event log. Works on a
   * trigger that is off, so it can be tried before it is trusted.
   */
  'trigger.test': { triggerId: Id; dryRun?: boolean };
  /** A trigger's runs and refusals, newest first. */
  'trigger.runs': { triggerId: Id; limit?: number };
  /** A new lobstack.ai address for a webhook trigger. The old one stops working. */
  'trigger.rotateUrl': { triggerId: Id };
  /** Whether webhooks can arrive: signed in, polling, and what went wrong last. */
  'trigger.inboxStatus': Record<string, never>;
  /** A connector's read-only tools, for the connector-check picker. */
  'trigger.connectorTools': { connectorId: Id };
  /**
   * A new secret, returned once. The old one stops working immediately.
   *
   * No overlap window, deliberately: GitHub holds one secret per hook, so
   * rotation is inherently a brief outage, and a dual-secret mechanism would buy
   * a few seconds and leave a second valid credential in the system. The UI says
   * the true thing instead.
   */
  'trigger.rotateSecret': { triggerId: Id };
  'trigger.remove': { triggerId: Id };
  /** Recent deliveries, so a webhook is not unauditable magic. */
  'trigger.events': { triggerId: Id; limit?: number };
  /**
   * Distil a trigger from a thread that already worked -- `grantedToolNames`
   * unchanged, exactly as `routine.saveFromThread` does it. The only way a
   * trigger earns an allowlist, since an event run is unattended and therefore
   * auto-denies everything it was not given.
   */
  'trigger.saveFromThread': { threadId: Id; name: string; kind: GithubTriggerKind };

  'skill.list': Record<string, never>;
  /**
   * Add a skill from the text of a SKILL.md.
   *
   * Text, not a path, because the primary way a skill arrives is a paste out of
   * a web page — `/skills` hands you the file on a clipboard and the copy is
   * the install. `sourcePath` is set when the text came from a folder the user
   * dropped, which is the same act with a different origin.
   *
   * There is no `secrets` field here and there never will be. A skill that
   * needs a credential is a connector wearing a skill's clothes.
   */
  'skill.add': { text: string; sourcePath?: string | null; slugHint?: string };
  'skill.remove': { skillId: Id };
  'skill.rename': { skillId: Id; slug: string; title: string };
  /**
   * Change what a skill says, in place. M2.4.
   *
   * Until this existed the only way to correct a skill was `skill.export`, edit
   * the file by hand, and `skill.add` it back so `upsert` replaced it by slug.
   * That round trip is what M2.2 meant by "the user edits the markdown before it
   * is saved", and the reason it matters is the reason `profileMd` is markdown
   * in the first place: a memory nobody can correct is a hidden vector store
   * with extra steps.
   *
   * Every field optional -- omitted means unchanged. `slug` is not here: it is
   * the identity and a change to it has to check for a collision, which is what
   * `skill.rename` is for.
   *
   * `description` is the field this unblocks most. A skill distilled from a
   * thread ships with an empty one by design (`distilSkill` cannot invent when
   * to reach for something), the model matches on description, and there was no
   * way to write one -- so every distilled skill was inert until somebody did
   * the export-and-paste dance.
   */
  'skill.update': {
    skillId: Id;
    title?: string;
    description?: string;
    body?: string;
    version?: string;
    author?: string;
    license?: string;
    category?: string;
    tags?: string[];
  };
  /** The SKILL.md as it would be written back out, for copying it onward. */
  'skill.export': { skillId: Id };
  /**
   * Distil a skill from a thread that already worked — `distilSkill`'s
   * counterpart to `routine.saveFromThread`. The description is left for the
   * user to write afterwards; see the note on `distilSkill` for why.
   */
  'skill.saveFromThread': { threadId: Id; name: string };
  /**
   * The starter skills that ship with the app, marked against this workspace.
   * Seeding installs only a few of them, and only once; this is how the rest --
   * and every starter added in a later version -- reach a workspace.
   */
  'skill.library': Record<string, never>;
  /**
   * Install one starter by slug, through the same parser and store call the
   * seeder uses. Idempotent: a slug already here comes back as it is, with
   * `added: false`, and is not overwritten -- it may have been edited since.
   */
  'skill.addFromLibrary': { slug: string };

  /* The integrated terminal (terminal.ts). Owner only: a caller from a shared workspace is refused. */
  /** A shell in the working copy `botId` uses in `threadId`, or at home with neither. */
  'terminal.open': { botId?: Id; threadId?: Id; /** In a project's own folder instead (Lobstack Code). */ repoId?: Id; cols?: number; rows?: number };
  'terminal.input': { terminalId: string; data: string };
  'terminal.resize': { terminalId: string; cols: number; rows: number };
  'terminal.close': { terminalId: string };
  /** The open terminals with what each has printed lately, for a window that reattaches. */
  'terminal.list': Record<string, never>;
  /** The last commands bots ran, with their output, for the Bots tab. */
  'terminal.botHistory': Record<string, never>;

  /* The person's own files, for the Files app. Owner only, like the terminal (server/src/rpcFiles.ts). */
  'files.places': Record<string, never>;
  'files.list': { path: string };
  /** The start of a text file, or a picture. Never the whole of anything big. */
  'files.preview': { path: string };
  /** The person's own files by name, and small text ones by what is in them (server findFiles.ts). */
  'files.search': { query: string; limit?: number };
  'files.newFolder': { path: string; name: string };
  'files.rename': { path: string; name: string };
  /** Into a folder on the same drive. Refused when the name is taken there. */
  'files.move': { path: string; to: string };
  /** Into LobstackOS's own Trash (server/src/trash.ts), from any drive. Nothing is gone until the Trash is emptied. */
  /** A copy in that folder, under a free name. */
  'files.copy': { path: string; to: string };
  'files.trash': { path: string };
  /** One piece of a file's own bytes, from `offset`: FILE_PIECE at most. `trash` reads a thing in the Trash, by its id, in place of `path`. */
  'files.read': { path: string; offset?: number; trash?: string };
  /** Each as `files.list` gives it, or null when it is not there. */
  'files.stat': { paths: string[] };
  /** By name, in a folder and every folder inside it. */
  'files.find': { path: string; query: string };
  /** What changed last in the person's own folders. */
  'files.recent': Record<string, never>;
  /** Bring a file in, a piece at a time. The first has no `id`; the answer to each has it, and the last says where the file is. */
  'files.add': { folder: string; name: string; base64: string; id?: string; done: boolean };
  /** Write a text file. `was`: when it had last changed as this window read it. Changed since, nothing is written and `saved` is false. */
  'files.save': { path: string; text: string; was: string | null };
  /** An email kept as a file. */
  'files.letter': { path: string };
  'files.versions': { path: string };
  /** The file as it was. What it is now is kept too. */
  'files.restoreVersion': { path: string; id: string };
  /** A .zip beside it. */
  'files.compress': { path: string };
  /** What is in a .zip, in a new folder beside it. Runs nothing. */
  'files.extract': { path: string };
  /** In whatever program this computer opens it with. A program itself only with `run`, which is asked first. */
  'files.openOutside': { path: string; run?: boolean };
  'trash.list': Record<string, never>;
  /** Back where it was, under another name if that one was taken since. */
  'trash.restore': { ids: string[] };
  /** Gone for good. `ids` absent: everything in it. */
  'trash.empty': { ids?: string[] };

  /* This computer's own controls, and the lock screen. Owner only (server/src/rpcComputer.ts). */
  /** Alarms, reminders and follow-ups: what is set, and what rang with nobody looking. */
  /** The voice and the listening on this computer (core speech.ts). */
  'speech.get': Record<string, never>;
  /** Downloads one of them. Answers when it is here or has stopped; `speech.changed` says how far along it is. */
  'speech.install': { part: SpeechPart };
  'speech.remove': Record<string, never>;
  /** A one-time address, `/speech/<id>`, that streams these words as 16-bit mono sound. */
  'speech.say': { text: string; voice?: string; pace?: SpeechPace };
  /** Writes down a recording, on this computer: 16-bit mono sound at HEAR_RATE, in base64. No text when no words were in it. */
  'speech.hear': { audio: string };
  'alarm.list': Record<string, never>;
  'alarm.set': { label: string; at: string; repeat?: AlarmRepeat };
  /** Turn one off, for good. */
  'alarm.stop': { id: Id };
  /** The person has seen it ring. */
  'alarm.seen': { id: Id };
  /** Ring again in this many minutes. */
  'alarm.snooze': { id: Id; minutes: number };
  'machine.state': Record<string, never>;
  /** Looks around for Wi-Fi: a few seconds. */
  'machine.networks': Record<string, never>;
  'machine.join': { ssid: string; password?: string };
  'machine.set': { wifi?: boolean; bluetooth?: boolean; volume?: number; muted?: boolean; brightness?: number };
  'machine.power': { action: PowerAction };
  'machine.openSettings': { page: SystemSettingsPage };
  /** What is running and what it uses. Rates are since the last time it was asked. */
  'machine.load': Record<string, never>;
  /** Close one program `machine.load` named. Never the computer's own, and never LobstackOS. */
  'machine.end': { name: string };
  /** Where the space went. Sizes are added up in the background: `counting` says so. */
  'machine.storage': Record<string, never>;
  'machine.about': Record<string, never>;
  /** What LobstackOS calls this computer. The system keeps its own name for it. */
  'machine.rename': { name: string };
  'machine.screens': Record<string, never>;
  /** Move a screen, make it the main one, or change how often it redraws. */
  'machine.screen': { id: string; main?: boolean; x?: number; y?: number; hz?: number };
  'machine.screenMode': { mode: ScreensState['mode'] };
  'machine.audio': Record<string, never>;
  'machine.setAudio': { id: string };
  'machine.energy': Record<string, never>;
  'machine.setEnergy': { speed?: PowerSpeed; screenOff?: number; sleep?: number; lid?: 'sleep' | 'work'; low?: EnergyRules['low']; awake?: boolean };
  /** `look`: also listens for devices nearby, which takes a few seconds. */
  'machine.bluetooth': { look?: boolean };
  'machine.bluetoothDo': { id: string; what: 'connect' | 'disconnect' | 'forget' | 'pair' };
  'machine.network': Record<string, never>;
  /** Leave the network joined now, or forget one and its password. */
  'machine.networkDo': { ssid: string; what: 'leave' | 'forget' };
  /** How long lobstack.ai takes to answer. */
  'machine.ping': Record<string, never>;
  'machine.vpn': { what: 'on' | 'off' | 'add' | 'remove'; name: string; server?: string };
  'machine.printers': Record<string, never>;
  /** `agents` and `noAgents`: whether agents may ask to print on it. */
  'machine.printer': { id: string; what: 'main' | 'test' | 'remove' | 'cancel' | 'hold' | 'resume' | 'agents' | 'noAgents'; job?: string };
  /** A file on this computer, or a page the window wrote, as pages. */
  'print.make': { path: string } | { html: string; name: string } | { /** Something the app keeps. */ base64: string; name: string } | { /** A tab in Browser. */ tab: string };
  /** The same for what an agent wants printed: the file on its card. */
  'print.asked': { approvalId: Id };
  /** One side of paper the window laid out: a JPEG at 200 dots an inch. Answers with its id. */
  'print.side': { jpeg: string };
  'print.send': PrintJobAsk;
  /** As a PDF in a folder. Never over a file that is there. */
  'print.save': { id?: string; sides?: string[]; name: string; folder: string };
  /** Asks this network which printers are on it. A few seconds. */
  'machine.findPrinters': Record<string, never>;
  'machine.addPrinter': FoundPrinter;
  /** One page from a scanner, as a picture. */
  'machine.scan': { id: string; color: boolean };
  /** What was scanned, as one file in a folder. Never over a file that is there. */
  /** A page the window turned, or took with the camera: a JPEG. */
  'machine.scanPage': { jpeg: string };
  'machine.saveScan': { pages: string[]; as: 'pdf' | 'photo'; path: string; name: string };
  'machine.people': Record<string, never>;
  'machine.ease': Record<string, never>;
  'machine.setEase': { sticky?: boolean; slow?: boolean; mono?: boolean; balance?: number };

  /* Backups (server/src/backup.ts). Owner only. */
  'backup.state': Record<string, never>;
  'backup.set': { on?: boolean; every?: BackupEvery; place?: string };
  'backup.now': Record<string, never>;
  'backup.look': { id: string; path?: string };
  /** One file as it was, beside this data and not in its old place. Answers with its path. */
  'backup.open': { id: string; path: string };
  'backup.put': { id: string; paths: string[] };
  'backup.diff': { id: string };
  /** Asks for the PIN when there is one. A copy of how things are now is made first. */
  'backup.back': { id: string; files: boolean; agents: boolean; pin?: string };
  /** The words that open the backups on another computer. Asks for the PIN when there is one. */
  'backup.words': { pin?: string };
  /** Backups made by another computer, opened with its words. */
  'backup.adopt': { folder: string; words: string };
  /** Every agent on this computer paused, or not (server/src/pause.ts). */
  'agents.paused': Record<string, never>;
  /** Owner only. Paused: no agent begins a step until it is off again. What each was doing waits where it is. */
  'agents.pause': { on: boolean };
  /* Setting up (rpcSetup.ts). The owner's alone. */
  'setup.state': Record<string, never>;
  'setup.done': { name: string; hasWords: boolean };
  /** To this computer's own login screen, where somebody else can log in. This person's agents keep working. */
  'machine.switchPerson': Record<string, never>;
  'machine.screenOff': Record<string, never>;
  /** Move things in from another computer: start listening for it on this network. */
  'move.start': { from: MoveFrom };
  'move.state': Record<string, never>;
  /** The person saw the same code on both. */
  'move.agree': Record<string, never>;
  'move.stop': Record<string, never>;
  /** Passwords (.csv), bookmarks (.html) or a calendar (.ics) that another browser or calendar saved. */
  'move.file': { name: string; text: string };
  'lock.state': Record<string, never>;
  'lock.lock': Record<string, never>;
  /** With the PIN, or by the computer's own check (Windows Hello). */
  'lock.unlock': { pin?: string; device?: boolean };
  /** Make, change or (`null`) remove the PIN. Changing and removing need the one in use. */
  'lock.setPin': { pin: string | null; current?: string };
  /** A new PIN, for the person who has the recovery words. The screen stays locked until it is typed. */
  'lock.forgot': { words: string; pin?: string };

  /* The person's own wallet, and money they move. Owner only; no agent has a tool for it (server/src/rpcMoney.ts). */
  'money.get': Record<string, never>;
  'money.create': Record<string, never>;
  /** Every agent's payments refused, or not. Turning it off asks for the PIN, when there is one. */
  'money.freeze': { on: boolean; pin?: string };
  'money.spending': Record<string, never>;
  /** The European Central Bank's list for the day. Null when it can't be read and never was. */
  'money.rates': Record<string, never>;
  /** The most every agent together may pay in a day. Raising it takes the PIN, when there is one. */
  'money.limit': { dayUsd: number; pin?: string };
  /** Works out the fee and tries it without sending. Nothing leaves until `money.send` with its id. */
  /** `network`: which one it moves on. Absent: the wallet's own. */
  'money.plan': { from: MoneyFrom; to: MoneyTo; kind: MoneyKind; amount: string; network?: string };
  /** `pin`: asked for when the money leaves for somebody else's address and there is a PIN. */
  'money.send': { id: Id; pin?: string };
  /** People and services the person said yes to paying (core money.ts ApprovedPayee). */
  'money.approved': Record<string, never>;
  /** Say yes ahead of time. Asks for the PIN, when there is one. */
  'money.approve': { payee: string; name?: string; mostUsd: number; pin?: string };
  /** Agents ask again before paying them. */
  'money.unapprove': { id: string };

  /** What agents saw today and what left this computer, from the receipts (server/src/privacy.ts). */
  'privacy.report': Record<string, never>;
  /** Only models on this computer, or any. Owner only. */
  'privacy.set': { modelsStayHere: boolean };

  /* The Store (server/src/rpcPrivacy.ts). */
  'store.ratings': Record<string, never>;
  /** My own stars for one listing. */
  'store.myRating': { listing: string };
  /** `null` takes it back. */
  'store.rate': { listing: string; stars: number | null };
  /** Things agents can pay for by the call: a search of the x402 Bazaar. Owner only. */
  'store.services': { query?: string };
  /** An Astac agent or package from the Store. Without `go` it only says what the agent could do. `settings`: what was typed in its blanks. */
  'store.astac': { id: string; settings?: Record<string, string>; go?: boolean };
  /** An agent's program, read by Astac's own checker: whether it is right, what it can do and what it asks about. Changes nothing. */
  'astac.check': { program: string };
  /** The rules that hold every agent in this workspace (server/src/rpcAstacRules.ts). Owner only, all of these. */
  /** An agent that is a program: its team, and what it may read of what you said no to. */
  'astac.about': { botId: Id };
  'astac.declined': { botId: Id } & Partial<DeclinedChoice>;
  'astacRules.get': Record<string, never>;
  /** Write one from a sentence, with a model. Nothing is turned on. `instead`: the rule it would replace. */
  'astacRules.write': { say: string; instead?: string };
  /** Read one somebody wrote as code. */
  'astacRules.look': { code: string; instead?: string };
  /** The checks an update waiting for a yes leaves out, as rules that would keep them. */
  'astacRules.keepable': { approvalId: Id };
  'astacRules.set': { code: string; instead?: string };
  /** `null` takes all of them away, which works even when they can't be read. */
  'astacRules.remove': { name: string | null };
  /** A job this run did that its agent keeps doing the same way. Null when there is none, or it was asked about before. */
  'repeats.offer': { runId: Id };
  /** Write a program for it and try it on those runs. Uses the agent's own model; installs nothing. */
  'repeats.try': { runId: Id };
  'repeats.no': { runId: Id };
  'repeats.install': { runId: Id; program: string; card: string };
  /** Library skills whose words this version changed. */
  'skill.updates': Record<string, never>;
  /** The library's words, as a new version. The words it had stay in its versions. */
  'skill.updateFromLibrary': { skillId: Id };

  /* The person's own email, owner only. See server rpcMail.ts. */
  'mail.accounts': Record<string, never>;
  /** Log in without keeping anything, to say what is wrong before it is saved. */
  'mail.test': { account: MailAccountInput };
  'mail.add': { account: MailAccountInput };
  /** A new password for an account whose old one stopped working. */
  'mail.password': { accountId: string; password: string };
  /** Forget the account and its password here. The mail itself is untouched. */
  'mail.remove': { accountId: string };
  'mail.folders': { accountId: string };
  /** `box` is a MailBoxId, or one of the person's own folders as `folder:<path>`. `query` looks in every box. */
  'mail.list': { accountId: string; box: string; unread?: boolean; query?: string; before?: string };
  /** `images`: load pictures from the internet too. */
  'mail.thread': { accountId: string; id: string; images?: boolean };
  'mail.read': { accountId: string; ids: string[]; read: boolean };
  'mail.flag': { accountId: string; ids: string[]; flagged: boolean };
  /** Never deletes: Trash is a place to move to. `ids` come back as they are after the move, for Undo. */
  'mail.move': { accountId: string; ids: string[]; to: 'inbox' | 'archive' | 'trash' };
  'mail.send': { accountId: string; message: MailOutgoing };
  'mail.draft': { accountId: string; message: MailOutgoing };
  /** Into the person's Downloads folder, or `dir`, under a name that is safe there. `open`: a copy only to look at, gone when the app closes. */
  'mail.saveAttachment': { accountId: string; id: string; part: string; dir?: string; open?: boolean };
  /** A picture that came with an email, for its small likeness. Up to 3 MB. */
  'mail.picture': { accountId: string; id: string; part: string };
  /** Who the person writes with, for the To box and a calendar's guests. */
  'mail.people': Record<string, never>;
  /** An agent writes the words of an email into the box for the person to read. Nothing is sent. */
  'mail.write': { accountId: string; botId: string; to: string; subject: string; text: string; answers?: string };
  'mail.rules': { accountId: string };
  /** Show It Once: jobs the person did once, which an agent does from then on. */
  'shown.list': Record<string, never>;
  /** How many emails or files here fit each way it could start. */
  'shown.counts': { job: ShownAsk };
  /** What would happen, had it run last week. Changes nothing. */
  'shown.try': { job: ShownAsk };
  /** Do these now: the person picked them. */
  'shown.now': { job: ShownAsk; refs: string[] };
  'shown.save': { job: ShownAsk; id?: string };
  'shown.set': { id: string; on?: boolean; ask?: number };
  'shown.remove': { id: string };
  /** Put back what one time did. */
  'shown.back': { doneId: string };
  /** Which emails here a rule like this would fit, before it is one. */
  'mail.ruleTry': { accountId: string; when: MailRuleWhen };
  /** `now`: the emails that fit already, too. */
  'mail.ruleSave': { accountId: string; rule: MailRuleInput; now?: boolean };
  /** `back`: also put back what adding it just did. */
  'mail.ruleDelete': { accountId: string; id: string; back?: boolean };

  /* The person's own calendars, owner only. See server rpcCalendar.ts. */
  'calendar.list': Record<string, never>;
  'calendar.events': { from: string; to: string };
  'calendar.save': { event: CalendarEventInput };
  /** `tell`: email the guests that it is off. */
  'calendar.delete': { id: string; scope: 'this' | 'all'; tell?: boolean };
  /** Email the guests the event as it is now. */
  'calendar.tell': { id: string };
  /** When people are busy, from calendars they share with this one. */
  'calendar.busy': { people: Array<{ name: string; address: string }>; from: string; to: string };
  /** Put back what the last save or delete changed. */
  'calendar.undo': { token: string };
  'calendar.add': { name: string; color?: string };
  'calendar.change': { id: string; name?: string; color?: string; hidden?: boolean };
  /** One made here goes with its events. A linked one, or an account's, is only forgotten here. */
  'calendar.remove': { id: string };
  'calendar.addAccount': { account: CalendarAccountInput };
  'calendar.removeAccount': { accountId: string };
  /** A calendar's address (ICS), read only. */
  'calendar.addLink': { url: string; name?: string };
  'calendar.refresh': Record<string, never>;

  /* Meeting Notes, on the person's own events. Owner only. See server notes.ts. */
  'notes.list': Record<string, never>;
  /** Email everyone invited that an agent will take notes. It can't start before they all say yes. */
  'notes.tell': { eventId: string; botId: string; message: string };
  /** What somebody said out loud, when they didn't answer the email. */
  'notes.answer': { id: string; address: string; ok: boolean };
  'notes.act': { id: string; act: MeetingAct };
  'notes.line': { id: string; who: string; text: string };
  /** What the person changed in them. `lines: []` with `gone` deletes the words. */
  'notes.change': { id: string; lines?: MeetingNotes['lines']; decided?: string[]; todo?: MeetingNotes['todo']; gone?: boolean };
  /** A document in the person's Documents folder. */
  'notes.save': { id: string };
  /** The email to everyone, waiting in Approvals. */
  'notes.send': { id: string };

  /* The person's own browser (server/src/webBrowser.ts). Owner only, and never an agent's. */
  /**
   * The next thing to draw: answered as soon as there is a newer state than
   * `rev` or a newer picture than `frame`, or empty after twenty seconds.
   * `pictures: false` while the window is not on the screen.
   */
  'web.next': WebIn & { rev?: number; frame?: number; pictures?: boolean };
  /** How big the page area is, in the window's pixels, and the screen's scale. */
  'web.view': WebIn & WebView;
  'web.open': WebIn & { url?: string; behind?: boolean };
  'web.tab': WebIn & { id: string; do: 'pick' | 'close' | 'move'; to?: number };
  'web.reopen': WebIn;
  /** An address, or words to search for. */
  'web.go': WebIn & { id: string; to: string };
  'web.step': WebIn & { id: string; how: 'back' | 'forward' | 'reload' | 'stop' };
  'web.zoom': WebIn & { id: string; zoom: number };
  'web.input': WebIn & { id: string; event: WebInput };
  /** A right-click: the page gets it, and this says what is there. */
  'web.point': WebIn & { id: string; x: number; y: number };
  'web.copy': WebIn & { id: string; cut?: boolean };
  /** `step` 1 for the next match, -1 for the one before, 0 to look again. No text ends it. */
  'web.find': WebIn & { id: string; text: string; step?: 1 | -1 | 0 };
  'web.answer': WebIn & { askId: string; ok: boolean; value?: string; index?: number; paths?: string[]; files?: Array<{ name: string; type: string; base64: string }> };
  'web.save': WebIn & { id: string; url?: string; as?: 'pdf' };
  'web.download': WebIn & { do: 'cancel' | 'forget'; id?: string };
  'web.mark': WebIn & { do: 'add' | 'change' | 'remove'; id?: string; name?: string; url?: string; to?: number };
  'web.history': WebIn & { q?: string; limit?: number };
  'web.forget': WebIn & { visit?: string; history?: boolean; cookies?: boolean; cache?: boolean };
  'web.set': WebIn & { search?: WebSearchEngine; showMarks?: boolean; /** Another set of tabs, history and log-ins of the person's own. */ profile?: WebProfile };
  /** A window a page tried to open: open it after all, or leave it closed. */
  'web.held': WebIn & { open: boolean };
  'web.retry': WebIn;
  /** Which agents have a browser open right now. */
  'web.agents': Record<string, never>;
  /** Let an agent keep the file its page wants to download, or not. */
  'web.agentDownload': { id: string; ok: boolean };
  /** Say what the site in a tab may do. */
  'web.permit': WebIn & { id: string; what: WebPermit; to: WebPermitted };
  /** The person's saved logins that belong to the page in front. */
  'web.logins': WebIn & { id: string };
  /** Type a saved login into the page's own form. The person sends it themselves. Asks for the PIN when there is one. */
  'web.fill': WebIn & { id: string; loginId: Id; pin?: string };
  /** The login they just used: save it, or never ask for this site again. */
  'web.keep': WebIn & { id: string; do: 'save' | 'never' | 'close' };
  /** Sites with a window of their own. */
  'web.apps': Record<string, never>;
  'web.app': { do: 'add' | 'remove'; id?: string; name?: string; url?: string; icon?: string | null };

  /* Lobstack Code's editing (server/src/codeService.ts). Owner only. Every path is inside the project. */
  'code.open': CodePlace;
  /** One folder of the project. No path is the top. */
  'code.list': CodePlace & { path?: string };
  /** Every file git knows or would, for Go to File. */
  'code.files': CodePlace;
  'code.read': CodePlace & { path: string };
  /** `hash` is what was read, or null for a file that is new. Refused when the file on disk is not that any more, unless `over` says so. */
  'code.save': CodePlace & { path: string; text: string; hash: string | null; bom?: boolean; over?: boolean };
  /** Which of these are not what they were, or not there. */
  'code.stale': CodePlace & { files: CodeStamp[] };
  'code.make': CodePlace & { path: string; kind: 'file' | 'folder' };
  'code.move': CodePlace & { path: string; to: string };
  'code.search': CodePlace & { query: CodeQuery };
  /** In these files, everywhere the words are. Files open with unsaved work are left out by the window. */
  'code.replace': CodePlace & { query: CodeQuery; with: string; paths: string[] };
  'code.status': CodePlace;
  'code.stage': CodePlace & { paths: string[]; on: boolean };
  /** Back to the last commit. A file git has never seen is left alone and named. */
  'code.discard': CodePlace & { paths: string[] };
  /** The file as it was in the last commit. */
  'code.before': CodePlace & { path: string };
  /** What is staged, with `all` everything that changed, or with `paths` those files and nothing else. */
  'code.commit': CodePlace & { message: string; all?: boolean; paths?: string[] };
  /** Take back the last commit, keeping its changes. Only one the remote doesn't have. */
  'code.uncommit': CodePlace;
  'code.log': CodePlace & { limit?: number };
  'code.branches': CodePlace;
  /** `leave` keeps changes that aren't committed on the branch they were made on, until it is opened again. Otherwise they come along. */
  'code.switch': CodePlace & { name: string; make?: boolean; from?: string; leave?: boolean };
  'code.fetch': CodePlace;
  /** `clash` says how to settle lines both changed: this side's, the other's, one after the other, or by hand in the editor. */
  'code.pull': CodePlace & { clash?: 'mine' | 'theirs' | 'both' | 'hand' };
  'code.stopMerge': CodePlace;
  /** Never forced. */
  'code.push': CodePlace;
  /** Which changed files are different on that branch, so can't be brought to it. */
  'code.clashes': CodePlace & { name: string };
  /** Delete a branch on this computer, or put back one just deleted. One with commits that are nowhere else is only deleted with `sure`. */
  'code.branch': CodePlace & { do: 'delete' | 'restore'; name: string; sha?: string; sure?: boolean };
  /** Start keeping a history of a folder that has none. */
  'code.track': CodePlace;

  /* Getting projects in and out (server/src/codeProjects.ts). Owner only. */
  'code.projects': Record<string, never>;
  /** A folder of the person's, with or without git. */
  'code.openFolder': { path: string };
  'code.newProject': { name: string; kind: 'agent' | 'empty' };
  /** Copy a repository into the Code folder. */
  'code.clone': { url: string };
  'code.github': { q?: string };
  /** Make a repository on GitHub for this project and send its commits. */
  'code.publish': CodePlace & { name: string; private: boolean };
  /** The pull request for the branch that is open, or null. */
  'code.pr': CodePlace;
  'code.openPr': CodePlace & { title: string; body: string };
  'code.mergePr': CodePlace & { number: number };

  /* A coding agent in a project (server/src/codeAgent.ts). Owner only. */
  'code.sessions': CodePlace;
  /** Bring the agent's own copy up to the project as it is now, before it is asked something. */
  'code.handOver': CodePlace & {
    threadId: string;
    /** Its edits show one file at a time afterwards, so none of them asks on the way. */
    edits?: boolean;
  };
  /** What it changed there that nobody has said yes or no to. */
  'code.proposals': CodePlace & { threadId: string };
  /** Yes puts the change into the project. No puts the agent's copy back. */
  'code.settle': CodePlace & { threadId: string; path: string; id: string; yes: boolean };

  /* Astac, from the editor (server/src/codeAstac.ts). Owner only. Nothing here acts for real but the install. */
  /** With where the file is, a program can import the packages in that project too. */
  'code.astacCheck': Partial<CodePlace> & { text: string };
  /** `answers`: y or n for each thing it asks, in order. */
  'code.astacTry': CodePlace & { text: string; answers: string; give?: Record<string, string>; /** Also every line it went through, for Debug. */ trace?: boolean };
  'code.astacTest': Partial<CodePlace> & { text: string };
  /** With `go`, install it as an agent. The person pressed Install under exactly what this said. */
  'code.astacInstall': Partial<CodePlace> & { text: string; go?: boolean };

  /* Running and debugging the project's own programs (server/src/codeRun.ts). Owner only: they run as the person, as in their terminal. */
  'code.ways': CodePlace & { path?: string };
  'code.run': CodePlace & { way: string; path?: string; debug?: boolean; stops?: CodeStop[]; cols?: number; rows?: number };
  'code.stop': { runId: string };
  'code.step': { runId: string; do: CodeStepKind };
  'code.stops': { runId: string; stops: CodeStop[] };
  'code.vars': { runId: string; frame: string; ref?: string };
  /** Works something out where it is stopped. */
  'code.say': { runId: string; frame: string; text: string };

  /** Packages in the registry of a language, by name. */
  'code.packages': { lang: CodeLang; q: string };

  'routine.list': Record<string, never>;
  /** Write a routine from scratch, without a source thread to distil. */
  'routine.create': {
    botId: Id;
    name: string;
    instructionMd: string;
    scheduleCron?: string | null;
    toolAllowlist?: string[];
    /** The person's IANA time zone. Omitted: the daemon's own. */
    timezone?: string | null;
    postChannelId?: Id | null;
    /** Absent: 'ask'. */
    catchUp?: CatchUpPolicy;
    /** A workflow's steps (canvas.ts). A step with no id is given one. Absent or empty: a one-step routine. */
    steps?: WorkflowStep[] | null;
  };
  /** Distil a routine from a thread that already worked. */
  'routine.saveFromThread': { threadId: Id; name: string; scheduleCron?: string; timezone?: string | null };
  'routine.update': { routineId: Id; patch: Partial<Omit<Routine, 'id'>> };
  'routine.run': { routineId: Id; dryRun?: boolean };
  /** A routine's runs, newest first (one per workflow step for a workflow). */
  'routine.runs': { routineId: Id; limit?: number };
  'workflow.get': { workflowRunId: Id };
  'workflow.list': { routineId: Id; limit?: number };
  /** Run the workflow again from a step, keeping what the steps before it produced. */
  'workflow.resume': { workflowRunId: Id; fromStepId: string };
  'workflow.cancel': { workflowRunId: Id };
  /** A delegated job's plan, saved as a workflow: one step per plan step, no schedule, off. */
  'workflow.fromJob': { jobId: Id; name: string };
  /** Run a missed routine once, attended, and mark the miss resolved. */
  'routine.catchUp': { missId: Id };
  'routine.dismissMissed': { missId: Id };
  'routine.remove': { routineId: Id };

  /**
   * The memory a bot would be sent on its next turn, exactly: the same
   * sections, in the same order, cut the same way. Read-only.
   */
  'bot.memoryPreview': { botId: Id };
  'workspace.update': {
    patch: Partial<Pick<Workspace, 'name' | 'knowledgeMd' | 'memoryBudgetChars' | 'logo' | 'billTo' | 'historyRetentionDays' | 'astacRunsDays' | 'routeWithModel' | 'labsDesktop' | 'desktopApps' | 'labsPayments' | 'labsLearning' | 'labsLearningImprovements' | 'labsLearningAutonomy' | 'modelRouting'>>;
  };

  /** Every workspace on this install, with what each one is waiting on. */
  'workspace.list': Record<string, never>;
  /**
   * Make a workspace and open it.
   *
   * A new one is a new database file, seeded like a first run -- its own bots,
   * its own #general, its own everything. Creating without switching would
   * leave the user on the old one wondering whether it worked, so this does
   * both and answers with the bootstrap for the new one.
   */
  'workspace.create': { name: string };
  'workspace.switch': { workspaceId: string };
  'workspace.rename': { workspaceId: string; name: string };
  /**
   * Delete a workspace, permanently.
   *
   * `confirmName` must equal the workspace's name. This is the one call in the
   * protocol that destroys a database, and the daemon refuses rather than
   * trusting a client to have asked -- a confirmation that only exists in the
   * UI is a confirmation that a second client, a script, or a bug does not
   * have. The last workspace cannot be deleted.
   */
  'workspace.remove': { workspaceId: string; confirmName: string };
  /** What deleting it would take, counted before the person is asked. */
  'workspace.holds': { workspaceId: string };

  /* ---------------- packs: bots to and from a file ---------------- */

  /**
   * This workspace's bots, skills, routines, triggers, custom connectors and
   * knowledge page as a bots file (`core/packs.ts`). With `botIds`, only those
   * bots and what they use. Never a credential, a local id or a bot's notes.
   */
  'pack.export': { botIds?: Id[]; knowledge?: boolean };
  /** What importing this file would do, worked out and rolled back. Changes nothing. */
  'pack.preview': { text: string };
  /**
   * Import a bots file. `accept` holds the suggestion ids the person said yes
   * to in the preview; everything that would make a bot here ask less, reach
   * more or turn on stays as it is unless its id is there.
   */
  'pack.import': { text: string; accept?: string[] };

  /* ---------------- shared workspaces, through lobstack.ai ---------------- */

  /**
   * Everything the window shows about sharing for the workspace on screen.
   * Makes no network call: it reads what the last sync left on disk.
   */
  'share.status': Record<string, never>;
  /** The Lobstack teams this person is in, and which they can share with. Needs Sign in with Lobstack. */
  'share.teams': Record<string, never>;
  /** Shared workspaces this person could add here, leaving out the ones already added. */
  'share.available': Record<string, never>;
  /**
   * Share the workspace on screen with a team. Its bots, skills, templates,
   * knowledge page, routines and custom connectors go to lobstack.ai; never a
   * credential, a conversation, a repository or a bot's notes. `invite` is a
   * list of email addresses to invite to the team straight after.
   */
  'share.start': { teamId: string; invite?: string[] };
  /** Add a shared workspace to this computer, as a new workspace, and open it. */
  'share.add': { sharedId: string };
  /** Pull and push now, for the workspace on screen. */
  'share.sync': Record<string, never>;
  /** "Apply here" (`accept: true`) or "Keep asking" on a suggestion. */
  'share.answer': { suggestionId: string; accept: boolean };
  /** Settle a conflict: keep theirs, keep mine, or keep both. */
  'share.resolve': { itemId: string; choice: 'theirs' | 'mine' | 'both' };
  /** The last 20 versions of a shared item. */
  'share.history': { itemId: string };
  /** Make an old version the newest one, for everybody. */
  'share.restore': { itemId: string; version: number };
  'share.members': Record<string, never>;
  'share.invite': { email: string; role?: 'admin' | 'member' | 'viewer' };
  /** Stop receiving this workspace. This computer keeps its copy. */
  'share.leave': Record<string, never>;
  /** Stop sharing it for everyone (owner or admin). Everyone keeps a copy. */
  'share.stop': Record<string, never>;

  /*
   * Shared receipts (approved design, 2026-12-15). A run's receipt as a
   * lobstack.ai link only people in the shared workspace on screen can open,
   * sealed here with a key that stays in the link (core sync/receipt.ts).
   */
  /** The run's live link, if this computer made one. Makes no network call. */
  'receipt.link': { runId: Id };
  /** The run's link: the one already made, or a new one from `snapshot`. */
  'receipt.share': { runId: Id; snapshot: ReceiptSnapshot };
  /** Stop sharing: lobstack.ai deletes its copy and the link stops working. */
  'receipt.unshare': { runId: Id };

  'spend.summary': Record<string, never>;

  /** One run as a timeline: every step, its cost and duration, and the client. */
  'run.timeline': { runId: Id };
  /**
   * Runs in a period with their cost and client, and totals per client. The
   * same `run.cost_usd` Spend sums, so the two reconcile. At most `limit` runs
   * are listed (default 500); the totals always count every match.
   */
  /** `offset`: the first run to list, for paging past `limit` (#84). Totals always count every run. */
  'runs.ledger': LedgerFilter & { limit?: number; offset?: number };
  /**
   * Performance (metrics.ts): one agent's cost per finished run, how its asks
   * were answered and what stopped it, week by week. Worked out on this
   * computer from the ledger and the approval trail; nothing is sent anywhere.
   */
  'metrics.agent': { botId: Id };
  /** The same for the whole workspace, with a line per agent. */
  'metrics.workspace': Record<string, never>;
  /**
   * How fast this daemon started, what its requests and database calls cost,
   * and the memory it holds (core perf.ts). Read on this computer and answered
   * to this window; nothing is sent anywhere.
   */
  'perf.snapshot': Record<string, never>;
  /**
   * The window's two moments of a launch -- it drew something, it could be
   * used -- as wall-clock milliseconds. The daemon keeps the first of each and
   * ignores any other name.
   */
  'perf.mark': { name: string; at: number };

  /* Tables: small structured records a workspace keeps. See tables.ts. */
  'table.list': Record<string, never>;
  'table.get': { tableId: Id };
  'table.create': {
    name: string;
    description?: string;
    columns?: Array<{ name: string; type: ColumnType; options?: string[] }>;
  };
  'table.update': { tableId: Id; name?: string; description?: string };
  'table.remove': { tableId: Id };
  'table.addColumn': { tableId: Id; name: string; type: ColumnType; options?: string[] };
  'table.updateColumn': { tableId: Id; columnId: Id; name?: string; options?: string[] };
  'table.removeColumn': { tableId: Id; columnId: Id };
  /** Rows keyed by column id or name. Every cell is checked against its column's type. */
  'table.addRows': { tableId: Id; rows: Array<Record<string, unknown>> };
  'table.updateRow': { tableId: Id; rowId: Id; cells: Record<string, unknown> };
  'table.removeRows': { tableId: Id; rowIds: Id[] };
  /**
   * Append the rows of a CSV whose header names the columns. With
   * `addColumns`, a header the table does not have becomes a new text column;
   * without it, such a header is refused so nothing is dropped silently.
   */
  'table.importCsv': { tableId: Id; csv: string; addColumns?: boolean };
  'table.exportCsv': { tableId: Id };
  /** What one bot may do with one table. `null` takes its access away. */
  'table.setAccess': { tableId: Id; botId: Id; mode: TableAccessMode | null };

  /**
   * Memory as items: the person's own (scope `user`, on this computer, in every
   * workspace), this workspace's knowledge, each bot's notes and per-thread
   * notes. Without filters, everything live in all of them.
   */
  'memory.list': { scope?: MemoryScope; scopeId?: string; includeForgotten?: boolean };
  /** `scopeId` is the bot or thread id; ignored for `user` and `workspace`. */
  'memory.create': { scope: MemoryScope; scopeId?: string; text: string; kind?: MemoryKind; pinned?: boolean };
  'memory.update': { id: string; text?: string; kind?: MemoryKind; pinned?: boolean };
  'memory.forget': { id: string };
  'memory.restore': { id: string };
  /** One item and everything that happened to it: "Why does the bot know this?" */
  'memory.events': { id: string };
  /** Everything live, as JSON (re-importable) and Markdown (readable). */
  'memory.export': Record<string, never>;
  /** A file `memory.export` wrote. Items already present (same scope and text) are skipped. */
  'memory.import': { json: string };

  /** Past conversations, searched on this computer. Decisions first. */
  'history.search': { query: string; botId?: Id; channelId?: Id; since?: IsoDate; until?: IsoDate; limit?: number };
  /** Every conversation (or one bot's), as JSON (default) or one Markdown file, for the person to save. */
  'history.export': { botId?: Id; format?: 'markdown' | 'json' };
  /** Runs of Astac agents kept for trying new versions on: one agent's, or how many there are in all. */
  'pastRuns.list': { botId?: Id };
  /** Delete them, for one agent or all. They can't be got back. */
  'pastRuns.clear': { botId?: Id };
  'thread.rename': { threadId: Id; title: string };
  /** One conversation as Markdown (default) or JSON, for the person to save. */
  'thread.export': { threadId: Id; format?: 'markdown' | 'json' };
  /** Mark a message as a decision, or unmark it. Decisions rank first in search. */
  'message.markDecision': { messageId: Id; decided: boolean };
  /**
   * A relay that stopped on a step that did not finish: start the next agent
   * anyway, or (`retry`) run the one that failed again.
   */
  'relay.continue': { messageId: Id; retry?: boolean; /** The step waiting for your yes is left out instead. */ skip?: boolean };
  /** Hold a relay where it is; `relay.continue` goes on. */
  'relay.pause': { messageId: Id };
  /** A job as steps, one agent each, before anything starts (server rpcPlan.ts). */
  'relay.make': { text: string };
  /** Start those steps, as the person left them. */
  'relay.start': {
    text: string;
    steps: LaidStep[];
    /** The team whose job it is: it runs in the team's own conversations. */
    channelId?: Id;
    /** Which of the team's jobs, by id. */
    play?: string;
    /** No step starts once this much is spent, in dollars. */
    capUsd?: number | null;
  };
  /** Jobs with steps: everything still open, and what ended in the last day. */
  'relay.list': Record<string, never>;
  /** Stop a relay: the agent working now is stopped and the rest never start. */
  'relay.stop': { messageId: Id };

  /**
   * Delegate a task to a bot (jobs.ts): it plans first, the person approves,
   * it works in the background, the person reviews. `threadId` is where the
   * card goes -- the conversation the person is in.
   */
  'job.create': { threadId: Id | null; botId: Id; brief: string };
  'job.list': { originThreadId?: Id; open?: boolean };
  'job.get': { jobId: Id };
  /** Approve the plan (as it is, or edited), or cancel the job. */
  'job.decidePlan': { jobId: Id; action: 'approve' | 'cancel'; plan?: JobPlan };
  /** Accept the result, ask for changes (with a note), or discard it. */
  'job.review': { jobId: Id; action: 'accept' | 'changes' | 'discard'; note?: string };
  'job.cancel': { jobId: Id };

  /** Plans, models and who uses what (plans.ts). Owner only, like every method here. */
  'models.view': Record<string, never>;
  /** An agent's model, or with no agent the default. */
  'models.set': { botId?: Id; model: string };
  'models.order': { order: PayWay[] };
  /** Read the makers' lists again now. */
  'models.refresh': Record<string, never>;
  'models.runOn': { value: string };
  /** OpenRouter's whole list, by name or maker. */
  'models.search': { q: string };
  /** The whole catalog, a page at a time. */
  'models.catalog': { q?: string; maker?: string; seller?: string; only?: CatalogFilter[]; sort?: CatalogSort; from?: number };
  /** One model from it, with everyone who sells it. */
  'models.offers': { id: string };
  /** A key for a company in the catalog. Empty: forget it. */
  'models.sellerKey': { seller: string; key: string };
  /** Begin connecting a plan: fetch its program if needed, then its company's own login. Progress is `plan.step`. */
  'plan.start': { plan: PlanId };
  'plan.cancel': { plan: PlanId };
  /** The code or the address the company's page ended on, when `plan.step` asks for one (`paste`). */
  'plan.paste': { plan: PlanId; text: string };
  /** The person allowed it: keep it, and give it to these agents. */
  'plan.finish': { plan: PlanId; agents: Id[]; capUsd?: number; keepPrivate?: boolean };
  /** A key from the company instead of a login. Checked before it is kept. */
  'plan.key': { plan: PlanId; key: string };
  'plan.logout': { plan: PlanId };

  'provider.get': Record<string, never>;
  /**
   * Choose an engine and, optionally, set its credential.
   *
   * `apiKey` is write-only and optional: omitting it keeps whatever is stored,
   * which is what lets a user switch back to a provider they configured last
   * week without retyping the key. An empty string is the explicit "forget it".
   * For `byok` the key belongs to `vendor` (or the stored vendor when that is
   * omitted); every other vendor's key is left alone.
   */
  'provider.set': {
    engine: 'copilot' | 'lobstack' | 'byok' | 'local';
    /** Not for `local`, which has no key. */
    apiKey?: string;
    /** For `local`: on this computer only; '' is the model server Lobstack runs itself. */
    baseUrl?: string;
    vendor?: ByokVendorId;
    /** `local` only: the installed model to serve, '' for the server's first. */
    model?: string;
  };
  /** Re-ask the current engine whether its credential works. Changes nothing. */
  'provider.test': Record<string, never>;
  /** Local models: what is installed and running. */
  'local.status': Record<string, never>;
  /** This computer's GPUs and the build that fits, and any running Ollama. Downloads nothing. */
  'local.detect': Record<string, never>;
  /** Download the pinned llama.cpp build (this computer's, or `backend`). Turns local models on. */
  'local.install': { backend?: LocalBackend };
  /**
   * Turn local models on with this .gguf file: installs the server if needed,
   * starts it, and resolves once the model answers. The local engine then
   * serves from it (provider.set { engine: 'local' }).
   */
  'local.start': { model: string; backend?: LocalBackend; alias?: string };
  /** Turn local models off: the server stops, and is not started with the app again. */
  'local.stop': Record<string, never>;
  /** Models Ollama is getting, and what the ones asked about weigh. Asks nothing of the internet but sizes. */
  'local.pulls': { sizes?: string[] };
  /** Get a model from Ollama's library onto this computer. Returns at once; `local.pulls` says how far it is. */
  'local.pull': { model: string };
  'local.pullStop': { model: string };
  /** Take a model Ollama keeps off this computer. */
  'local.remove': { model: string };
  /** The model that fits this computer, and whether it is here. */
  'local.offer': Record<string, never>;
  /** Download it in the background, from where it stopped if it did, and use it once it is here. */
  'local.get': Record<string, never>;
  /** Stop, and delete what came. A model that is already whole stays. */
  'local.drop': Record<string, never>;
  /**
   * "Sign in with Lobstack": start a device sign-in against the Gateway's
   * site. The result arrives later as `provider.signInResult`; on success the
   * daemon stores the key and switches to the Gateway itself, through the same
   * path as `provider.set`.
   */
  'provider.signIn': Record<string, never>;
  'provider.signInCancel': { claimId: string };
  /**
   * Forget the stored Lobstack key (and the organisation it named). When the
   * Gateway is the engine in force it is rebuilt without a key, so the app
   * shows the sign-in gate rather than failing on the next turn. The key stays
   * listed in the Console, where it can be revoked.
   */
  'provider.signOut': Record<string, never>;
  /**
   * Forget one vendor's own key, and only that one. Changes no choice: the
   * vendor in use stays in use. If it was that vendor's key the running
   * engine depended on, the engine is rebuilt without it, so the app asks for
   * a key now rather than failing on the next turn.
   */
  'provider.forgetKey': { vendor: ByokVendorId };
  /**
   * What the signed-in Lobstack account has left (lobstackCredit.ts), read
   * with its Gateway key. `balance` is null with no key, a key that may not
   * read usage, or a Gateway that did not answer: the card then shows no
   * balance lines, rather than $0.00.
   */
  'provider.balance': Record<string, never>;

  /**
   * Who this computer is logged in to Lobstack as (`/api/v1/me`), as the
   * daemon last heard it. `refresh` asks the site again when the last answer
   * is stale or was "offline"; the answer then also arrives as
   * `account.changed`.
   */
  'account.get': { refresh?: boolean };
  /** This person's cloud computer, or what one would cost. Asks lobstack.ai each time; never throws for offline. */
  'cloud.get': Record<string, never>;
  /** Make it, with these agents' rules and settings. `agreed`: the person ticked that `CLOUD_HOST` holds it. Only the owner of the install. */
  'cloud.create': { name: string; botIds?: Id[]; agreed?: boolean };
  /** Settings › Devices: this person's devices, from lobstack.ai. Never throws for offline; says so in `status`. */
  'devices.list': Record<string, never>;
  /** Rename one of them. Only the owner of the install. */
  'devices.rename': { id: string; name: string };
  /**
   * Log a device out: the site revokes it and its key. This computer's own id
   * is the same as Log Out here, and `signedOut` says it happened.
   */
  'devices.revoke': { id: string };

  /**
   * "Send report", step one: gather and clean what the daemon knows (version,
   * system, engine name, the log's last lines). Sends nothing. The window
   * composes the payload from this with `composeReport` and shows it.
   */
  'report.prepare': ReportContext;
  /**
   * Step two, only from the Send button: post exactly this payload to the
   * product's report address. The daemon refuses it rather than altering it
   * if it fails `reportProblem` or would change under cleaning. Nothing is
   * queued or retried.
   */
  'report.send': { payload: ReportPayload };
  /** Forget the crash recorded from the last run, once it has been seen. */
  'report.dismissCrash': Record<string, never>;
  /**
   * Install-to-first-answer (core firstAnswer.ts): the two moments, for
   * Settings › Updates. Sends nothing.
   */
  'firstAnswer.get': Record<string, never>;
  /**
   * The person's answer -- Yes or No under the first answer, or the switch
   * in Settings › Updates. Yes sends the one number once (now, if there is
   * one already); No stops it ever going. Either way the question is not
   * asked again. Nothing else ever sends it.
   */
  'firstAnswer.share': { on: boolean };

  /**
   * "Help make Lobstack cheaper" (core nexShare.ts): the switch, what is
   * waiting, and exactly the rows that went, from this computer's own copy.
   */
  'nexShare.get': Record<string, never>;
  /** On: finished Lobstack runs are kept as rows and sent once a day. Off: nothing more is kept or sent, now. */
  'nexShare.set': { on: boolean };
  /** Stop and delete what was shared: turns it off, asks Lobstack to delete every row, and forgets the local copy. */
  'nexShare.delete': Record<string, never>;

  /** Agent activity in your Console (core agentRecords.ts): the switch, and what is waiting to go. */
  'agentRecords.get': Record<string, never>;
  /** On: each action is reported to your own account. Off: nothing more goes, and what was waiting is dropped. */
  'agentRecords.set': { on: boolean };

  /**
   * Outside agents' remembered yeses (runtime acpConsent.ts), for Settings ›
   * Permissions › Outside agents: each in plain words, never its key or hash.
   */
  'outsideAgents.consents.list': Record<string, never>;
  /**
   * Forget one. It takes effect at once: the next time that agent starts
   * there, it asks again. Admins only on a shared server.
   */
  'outsideAgents.consents.forget': { id: string };
  /** Settings › Runtime: look for an agent program again, install it, or run its own sign-in. The press is the person's yes. */
  'runtimes.setup': { runtime: string; action: RuntimeSetupAction };

  /**
   * "Use this agent from another app" (server outsideMcp.ts): an agent running
   * outside Lobstack (Claude Code, Codex, ...) uses this agent's tools through
   * a loopback MCP door, with this agent's approvals and receipts. `get` never
   * returns a key; `create` returns a new one once (the old one stops working)
   * and `revoke` turns the door off for this agent. Admins only on a shared
   * server for create and revoke.
   */
  'outsideAccess.get': { botId: Id };
  'outsideAccess.create': { botId: Id };
  'outsideAccess.revoke': { botId: Id };

  /**
   * People with access to this daemon, for Settings › Where it runs. Anyone
   * connected may list them; only an admin may add or remove. A token is
   * returned exactly once, by `people.add`, and is never stored in the clear.
   */
  'people.list': Record<string, never>;
  'people.add': { name: string; role?: PersonRole };
  'people.remove': { name: string };

  /* ---------------- approve from your phone ---------------- */

  /** Settings › Phone approvals: the paired phones, the window, any pairing in progress. */
  'phone.status': Record<string, never>;
  /** Open a five-minute pairing slot on lobstack.ai and show its QR code. */
  'phone.pair': Record<string, never>;
  /** The codes match: pair the phone that claimed this slot. */
  'phone.pairConfirm': { pairingId: string };
  'phone.pairCancel': { pairingId: string };
  /** Forget a phone here (its key first) and tell lobstack.ai. */
  'phone.remove': { phoneId: string };
  /** How long a card waits on the phone. */
  'phone.setWindow': { window: PhoneWindow };
  /**
   * Telegram, next to the phone: check the person's own bot token, keep it in
   * the vault, and show the code to send the bot so the chat it comes from is
   * the one approvals go to.
   */
  'phone.telegramConnect': { token: string };
  /** Stop waiting for the code. The token stays until removed. */
  'phone.telegramCancel': Record<string, never>;
  /** Forget the token, the chat and the signing key. Buttons already sent stop working. */
  'phone.telegramRemove': Record<string, never>;

  /* ---------------- agent payments (Labs) ---------------- */

  /** A bot's wallet: address, balances, rules, recent payments. Never a key. */
  'wallet.get': { botId: Id };
  /** Give a bot its own wallet. The key is made here and stays in the vault. */
  'wallet.create': { botId: Id };
  /** Change what a bot may spend. Only from the app: no bot tool reaches this. */
  /** Letting an agent spend more asks for the PIN, when there is one. Less never does. */
  'wallet.setRules': { botId: Id; rules: SpendingRules; pin?: string };
}

export interface MethodResults {
  'system.bootstrap': Bootstrap;
  'system.auth': AuthStatus;

  'bot.create': Bot;
  'bot.update': Bot;
  'bot.archive': { ok: true };
  'bot.browserSignIn': { ok: true };

  'channel.create': Channel;
  'channel.update': Channel;
  'channel.archive': { ok: true };
  'data.holds': DataHolds;
  'data.delete': { ok: true };
  'data.leftovers': DataLeftovers;
  'channel.overview': ChannelOverview;

  'thread.list': Thread[];
  'thread.get': ThreadView;
  'thread.earlier': ThreadView;
  'thread.create': Thread;
  'thread.archive': { ok: true };
  'thread.dismissSkillHint': Thread;

  /**
   * `botMessage` is the empty message the run will stream into. Returned here
   * so the client can render the pending bubble without waiting for the
   * `message.created` event to race the response.
   *
   * One message can now address several bots (`@Ana @Ben what do you think`),
   * so `dispatched` is the whole answer and carries one entry per bot that was
   * actually started. `runId` and `botMessage` are the FIRST of those, kept
   * because a client that only knows how to render one pending bubble is still
   * correct with them — it simply sees fewer bubbles than it could.
   */
  'message.send': {
    message: Message;
    /**
     * The first answer's pending bubble. Null, with `runId` null and nothing
     * dispatched, only for a "Not now" to an agent's offer: recorded, sent to
     * nobody (agent channels, step 5).
     */
    botMessage: Message | null;
    runId: Id | null;
    dispatched: DispatchedRun[];
  };

  'run.get': RunDetail;
  'run.interrupt': { ok: true };
  'run.undoPlan': RunUndoPlan;
  'run.undo': RunUndoResult;
  'run.redo': { files: number };
  'run.resumeFromStep': { runId: Id };

  'approval.list': Approval[];
  'approval.history': Approval[];
  'approval.decide': { ok: true };

  'connector.list': Connector[];
  'connector.catalog': ConnectorCatalogEntry[];
  'connector.signInOptions': { providers: OAuthProvider[]; relay: string | null };
  /**
   * `mode` says which way in was taken. `code` is the relay's comparison code;
   * standard MCP sign-in has none (the redirect comes straight back to this
   * machine, so there is nothing for a person to compare) and sends ''.
   */
  'connector.signIn': { claimId: string; url: string; code: string; expiresAt: string; mode: 'relay' | 'mcp' };
  'connector.signInCancel': { ok: true };
  'connector.fromGhCli': Connector;
  'connector.browserSignIn': { ok: true };
  'connector.add': Connector;
  'connector.update': Connector;
  'connector.remove': { ok: true };
  /**
   * `tools` is present only when the server was actually started and asked:
   * these are its own tool names, not the catalogue's examples. Absent means
   * nobody asked, which is not the same as "none".
   */
  'connector.test': {
    ok: boolean;
    message: string;
    tools?: string[];
    /** Present when the check contacted something; null for the no-I/O check. */
    outcome?: ConnectorCheckOutcome | null;
    checkedAt?: IsoDate | null;
  };

  'repo.list': Repo[];
  'repo.add': Repo;
  'document.docx': { name: string; base64: string };
  'home.overview': HomeOverview;
  'artifact.list': LibraryEntry[];
  'artifact.get': ArtifactDetail;
  'artifact.saveVersion': Artifact;
  'artifact.requestChange': { messageId: Id; runId: Id; botId: Id };
  'artifact.compare': { diff: string; from: Artifact; to: Artifact; identical: boolean };
  'artifact.design': DesignInfo | null;
  'artifact.restore': Artifact;
  'media.preview': { url: string; sha256: string; mediaType: string; name: string; bytes: number };
  'message.reroute': { message: Message; botMessage: Message | null };
  'message.reassign': { message: Message; botMessage: Message | null };
  'channel.setBrief': Channel;
  'team.create': { channel: Channel; bots: Bot[] };
  'channel.setDigest': Channel;
  'feedback.thumb': FeedbackEvent;
  'taste.list': { proposals: TasteProposal[]; kept: MemoryItem[]; events: FeedbackEvent[] };
  'taste.keep': { proposal: TasteProposal; item: MemoryItem };
  'taste.dismiss': TasteProposal;
  'taste.learn': TasteProposal[];
  'artifact.taste': MemoryItem[];
  /** `marks`: kept improvements and new skill versions in the window, for the trend lines (the join). */
  'bot.scorecard': { scorecard: Scorecard; runs: ScoredRun[]; marks?: ScoreMark[] };
  'improvements.list': {
    proposed: Improvement[];
    /** Kept, edited, rejected, expired and undone, newest decision first. */
    history: Improvement[];
    /** Where each cited id leads, by id. */
    links: Record<string, EvidenceLink>;
    /** What this bot has spent on learning today, against its budget. */
    spentTodayUsd: number;
  };
  'improvements.counts': { byBot: Record<Id, number>; total: number };
  'improvements.keep': Improvement;
  'autonomy.list': { live: AutonomyGrant[]; history: AutonomyGrant[] };
  'autonomy.revoke': AutonomyGrant;
  'space.list': SpacesState;
  'space.save': SpacesState & { id: Id };
  'space.close': SpacesState;
  'space.reopen': SpacesState;
  'folders.list': FolderGrant[];
  'folders.revoke': FolderGrant;
  'folders.set': FolderGrant[];
  'permissions.standing': StandingGrant[];
  'permissions.askAgain': { removed: StandingGrant; undo: string };
  'permissions.undoAskAgain': StandingGrant;
  'improvements.reject': Improvement;
  'improvements.keepAll': { kept: Improvement[] };
  'improvements.undo': Improvement;
  'improvements.review': { proposed: number; skipped: string | null };
  'improvements.test': Improvement;
  'skill.versions': { versions: SkillVersion[] };
  'skill.diff': { diff: string };
  'skill.restore': { skill: Skill; version: SkillVersion };
  'replay.run': ReplayReport;
  'replay.get': ReplayReport;
  'replay.list': { reports: ReplayReport[] };
  'replay.budget': { budgetUsd: number; spentUsd: number; leftUsd: number };
  'browser.watch': { ok: boolean };
  'browser.unwatch': { ok: true };
  'browser.view': { ok: boolean };
  'browser.control': { ok: boolean };
  'browser.input': { ok: boolean };
  'browser.helpRequests': BrowserHelpRequest[];
  'browser.declineHelp': { ok: boolean };
  'browser.continueHelp': { ok: boolean };
  /** `text` says what happened, in words the canvas shows as is. */
  'browser.window': { ok: boolean; text: string };
  'browser.checkNotes': HumanCheckNote[];
  'browser.dismissCheckNote': { ok: boolean };
  'login.list': SavedLogin[];
  'login.save': SavedLogin;
  'login.remove': { ok: boolean };
  'login.deleted': Array<SavedLogin & { deletedAt: string }>;
  'login.restore': SavedLogin;
  'login.check': { weak: Id[]; reused: Id[] };
  'login.reveal': { password: string };
  'login.requests': LoginRequest[];
  'login.submit': { login: SavedLogin };
  'login.skip': { ok: boolean };
  'browser.field': { kind: 'username' | 'password'; box: WebBox; logins: SavedLogin[] } | { kind: null; /** The page still has a password box on it. */ asking: boolean };
  'browser.fill': { ok: boolean; text: string };
  'secret.list': SavedSecret[];
  'secret.save': SavedSecret;
  'secret.remove': { ok: boolean };
  'secret.reveal': { value: string };
  'card.list': SavedCard[];
  'card.save': SavedCard;
  'card.remove': { ok: boolean };
  'card.reveal': { number: string; cardholder: string; postcode: string };
  'bank.list': SavedBankAccount[];
  'bank.save': SavedBankAccount;
  'bank.remove': { ok: boolean };
  'bank.reveal': { holder: string; routing: string; account: string; iban: string; swift: string };
  'secure.requests': SecureRequest[];
  'secure.submit': { ok: boolean };
  'secure.skip': { ok: boolean };
  'secure.cvc': { ok: boolean };
  'search.get': SearchSettingsView;
  'search.set': SearchSettingsView;
  'computer.stop': { stopped: number };
  'computer.resume': { ok: true };
  'computer.status': { supported: boolean; platform: string; halted: boolean };
  'computer.audit': ComputerAction[];
  'repo.probe': {
    reachable: boolean;
    needsAuth: boolean;
    /** Git itself is missing on the daemon's machine; the address was never asked. */
    gitMissing?: boolean;
    /** Where to install git from, when `gitMissing`. */
    helpUrl?: string;
    defaultBranch: string | null;
    message: string;
  };
  'repo.refresh': Repo;
  'repo.remove': { ok: true };
  /**
   * What a chosen folder actually is.
   *
   * Three answers, not one, because "this is not a clone" was being reported
   * as a failure when for two of the three it is simply a different starting
   * point:
   *
   *   clone  a git repository with an https origin. The app clones it.
   *   local  a git repository with no usable origin, or none at all. The app
   *          works in it directly. Nothing to set up.
   *   plain  not a git repository. Offer to make it one.
   */
  'repo.detectLocal': {
    kind: 'clone' | 'local' | 'plain';
    name: string;
    /** The https origin for `clone`, the folder path otherwise. */
    remoteUrl: string;
    defaultBranch: string;
    /** Set for `plain`: how many files are already in the folder. */
    fileCount?: number;
  };
  'repo.initFolder': { name: string; remoteUrl: string; defaultBranch: string };
  'repo.setNetwork': Repo;
  'repo.changes': ThreadChanges | null;
  'repo.commit': ThreadChanges;
  'repo.push': ThreadChanges;
  'repo.merge': MergeResult;
  'repo.openPullRequest': PullRequestResult;
  'repo.branches': RepoBranches;
  'repo.tree': RepoTree;
  'repo.file': RepoFile;
  'repo.grep': RepoGrep;

  'trigger.list': Trigger[];
  'trigger.catalog': TriggerCatalogInfo[];
  /** `secret` is here and NOWHERE else. Shown once, then unreachable. */
  'trigger.create': { trigger: Trigger; secret: string; url: string | null; problem?: string | null };
  'trigger.update': Trigger;
  'trigger.test': { outcome: 'ran' | TriggerRefusal; runId: Id | null; threadId: Id | null; message: string };
  'trigger.runs': AutomationRun[];
  'trigger.rotateUrl': { url: string };
  'trigger.inboxStatus': {
    signedIn: boolean;
    polling: boolean;
    webhookTriggers: number;
    lastPollAt: string | null;
    problem: string | null;
  };
  'trigger.connectorTools': { tools: Array<{ name: string; description: string }> };
  'trigger.rotateSecret': { secret: string };
  'trigger.remove': { ok: true };
  'trigger.events': TriggerEvent[];
  'trigger.saveFromThread': { trigger: Trigger; secret: string; url: string | null };

  'skill.list': Skill[];
  /** `replaced` distinguishes updating a skill you had from adding a new one. */
  'skill.add': { skill: Skill; replaced: boolean; warnings: string[] };
  'skill.remove': { ok: true };
  'skill.rename': Skill;
  'skill.update': Skill;
  'skill.export': { filename: string; text: string };
  'skill.saveFromThread': Skill;
  'skill.library': SkillLibraryEntry[];
  'skill.addFromLibrary': { skill: Skill; added: boolean };

  'terminal.open': TerminalInfo;
  'terminal.input': { ok: true };
  'terminal.resize': { ok: true };
  'terminal.close': { ok: true };
  'terminal.list': { available: boolean; terminals: Array<TerminalInfo & { scrollback: string }> };
  'terminal.botHistory': BotShellEntry[];
  'files.places': { /** What this computer is called. */ computer?: string; places: FilePlace[]; drives?: FileDrive[]; /** Bytes free where Home is. */ free?: number | null };
  'files.list': FolderListing;
  'files.preview': FilePreview;
  'files.search': FilesFound;
  'files.newFolder': { path: string };
  'files.rename': { path: string };
  'files.move': { path: string };
  'files.copy': { path: string };
  'files.trash': { id: string };
  'files.read': { base64: string; size: number; modifiedAt: string; next: number | null };
  'files.stat': { entries: Array<FileEntry | null> };
  'files.find': { entries: FileEntry[]; partial: boolean };
  'files.recent': { entries: FileEntry[] };
  'files.add': { id: string; path: string | null };
  'files.save': { saved: boolean; modifiedAt: string };
  'files.letter': FileLetter;
  'files.versions': { versions: FileVersion[] };
  'files.restoreVersion': { modifiedAt: string };
  'files.compress': { path: string };
  'files.extract': { path: string; count: number };
  'files.openOutside': { ok: true };
  'trash.list': { items: TrashItem[] };
  'trash.restore': { restored: { id: string; path: string }[]; failed: { id: string; why: string }[] };
  'trash.empty': { removed: number };
  'speech.get': SpeechView;
  'speech.install': SpeechView;
  'speech.remove': SpeechView;
  'speech.say': { id: string; rate: number };
  'speech.hear': { text: string };
  'alarm.list': { alarms: Alarm[] };
  'alarm.set': Alarm;
  'alarm.stop': { ok: true };
  'alarm.seen': { ok: true };
  'alarm.snooze': Alarm;
  'machine.state': ComputerState;
  'machine.networks': { networks: WifiNetwork[] };
  'machine.join': { ok: true };
  'machine.set': { ok: true };
  'machine.power': { ok: true };
  'machine.openSettings': { ok: true };
  'machine.load': MachineLoad;
  'machine.end': { ok: true };
  'machine.storage': MachineStorage;
  'machine.about': ComputerAbout;
  'machine.rename': { name: string };
  'machine.screens': ScreensState;
  'machine.screen': ScreensState;
  'machine.screenMode': ScreensState;
  'machine.audio': AudioDevices;
  'machine.setAudio': AudioDevices;
  'machine.energy': EnergyState;
  'machine.setEnergy': EnergyState;
  'machine.bluetooth': BluetoothDevices;
  'machine.bluetoothDo': BluetoothDevices;
  'machine.network': NetworkDetails;
  'machine.networkDo': { ok: true };
  'machine.ping': { ms: number };
  'machine.vpn': NetworkDetails;
  'machine.printers': Printers;
  'machine.printer': Printers;
  'machine.findPrinters': { found: FoundPrinter[] };
  'print.make': PrintReady;
  'print.asked': PrintReady & { printer: string; copies: number; color: boolean; ok: boolean };
  'print.side': { id: string };
  'print.send': PrintSent;
  'print.save': { path: string };
  'machine.addPrinter': Printers;
  'machine.scan': { page: string; preview: string };
  'machine.scanPage': { page: string };
  'machine.saveScan': { path: string };
  'machine.people': { people: PersonHere[] };
  'machine.ease': EaseState;
  'machine.setEase': EaseState;
  'backup.state': BackupState;
  'backup.set': BackupState;
  'backup.now': BackupState;
  'backup.look': BackupLook;
  'backup.open': { path: string };
  'backup.put': { put: number; renamed: number };
  'backup.diff': BackupDiff;
  'backup.back': { ok: true };
  'backup.words': { words: string[] };
  'backup.adopt': BackupState;
  'agents.paused': { on: boolean };
  'agents.pause': { on: boolean };
  'setup.state': SetupState;
  'setup.done': SetupState;
  'machine.switchPerson': { ok: true };
  'machine.screenOff': { ok: true };
  'move.start': MoveState;
  'move.state': MoveState;
  'move.agree': MoveState;
  'move.stop': MoveState;
  'move.file': MovedFile;
  'lock.state': LockState;
  'lock.lock': LockState;
  'lock.unlock': LockState;
  'lock.setPin': LockState;
  /** With no PIN given: whether the words are right. */
  'lock.forgot': LockState;
  'money.get': MyMoneyView;
  'money.create': MyMoneyView;
  'money.freeze': { frozen: boolean };
  'money.spending': MoneySpending;
  'money.rates': { list: MoneyRates | null };
  'money.limit': MoneySpending;
  'money.plan': MoneyMove;
  'money.send': MoneyMove;
  'money.approved': { payees: ApprovedPayee[] };
  'money.approve': { payees: ApprovedPayee[] };
  'money.unapprove': { payees: ApprovedPayee[] };
  'privacy.report': PrivacyReport;
  'privacy.set': PrivacyReport;
  /** `on` false: lobstack.ai has no ratings to give, or can't be reached. */
  'store.ratings': { on: boolean; ratings: Record<string, StarCounts> };
  'store.myRating': { stars: number | null };
  'store.rate': { stars: number | null };
  'astac.check': { ok: boolean; problem: string | null; can: string[]; asks: string[] };
  'astac.about': AstacAbout;
  'astac.declined': AstacAbout;
  'astacRules.get': AstacRulesView;
  'astacRules.write': AstacRuleDraft;
  'astacRules.look': AstacRuleDraft;
  'astacRules.keepable': { keep: AstacKeep[] };
  'astacRules.set': AstacRulesView;
  'astacRules.remove': AstacRulesView;
  'store.services': { services: PaidService[] };
  'store.astac': PackageLook;
  'repeats.offer': { offer: RepeatOffer | null };
  'repeats.try': RepeatMade;
  'repeats.no': { ok: boolean };
  'repeats.install': { bot: Bot };
  'skill.updates': { updates: SkillUpdate[] };
  'skill.updateFromLibrary': { skill: Skill };

  'mail.accounts': { accounts: MailAccount[] };
  'mail.test': { ok: true };
  'mail.add': { account: MailAccount };
  'mail.password': { account: MailAccount };
  'mail.remove': { ok: true };
  'mail.folders': MailFolders;
  'mail.list': MailPage;
  'mail.thread': MailThread;
  'mail.read': { ok: true };
  'mail.flag': { ok: true };
  'mail.move': { ids: string[] };
  /** `waits`: there was no internet, so it goes by itself later. */
  'mail.send': { ok: true; waits: boolean };
  'mail.draft': { id: string | null };
  'mail.saveAttachment': { path: string; name: string };
  'mail.picture': { type: string; base64: string };
  'mail.people': { people: MailAddress[] };
  'mail.write': { text: string };
  'mail.rules': MailRules;
  'shown.list': { jobs: ShownJob[] };
  'shown.counts': { counts: Partial<Record<ShownWhen, number>> };
  'shown.try': { lines: ShownLine[] };
  'shown.now': { done: ShownDone; lines: ShownLine[]; back: string | null };
  'shown.save': ShownJob;
  'shown.set': ShownJob;
  'shown.remove': { ok: true };
  /** `failed`: what stopped it, with the rest still to put back. */
  'shown.back': { failed: string | null };
  'mail.ruleTry': { count: number; rows: MailRow[] };
  'mail.ruleSave': MailRules & { id: string; did: number };
  'mail.ruleDelete': MailRules;

  'calendar.list': CalendarList;
  'calendar.events': { events: CalendarEvent[] };
  /** `told`: how many people were emailed. */
  'calendar.save': { undo: string; id: string | null; told: number };
  'calendar.delete': { undo: string; told: number };
  'calendar.tell': { told: number };
  'calendar.busy': { busy: CalendarBusy };
  'calendar.undo': { ok: true };
  'calendar.add': CalendarList;
  'calendar.change': CalendarList;
  'calendar.remove': CalendarList;
  'calendar.addAccount': CalendarList;
  'calendar.removeAccount': CalendarList;
  'calendar.addLink': CalendarList;
  'calendar.refresh': CalendarList;

  'notes.list': { notes: MeetingNotes[] };
  'notes.tell': { notes: MeetingNotes };
  'notes.answer': { notes: MeetingNotes };
  'notes.act': { notes: MeetingNotes | null };
  'notes.line': { notes: MeetingNotes };
  'notes.change': { notes: MeetingNotes };
  'notes.save': { notes: MeetingNotes };
  'notes.send': { notes: MeetingNotes };

  'web.next': { state: WebState | null; frame: WebFrame | null };
  'web.view': { ok: true };
  'web.open': { id: string };
  'web.tab': { ok: true };
  'web.reopen': { ok: true };
  'web.go': { ok: true };
  'web.step': { ok: true };
  'web.zoom': { ok: true };
  'web.input': { cursor: string | null };
  'web.point': WebUnder;
  'web.copy': { text: string };
  'web.find': { at: number; of: number };
  'web.answer': { ok: true };
  'web.save': { path: string | null };
  'web.download': { ok: true };
  'web.mark': { ok: true };
  'web.history': { visits: WebVisit[] };
  'web.forget': { ok: true };
  'web.set': { ok: true };
  'web.held': { ok: true };
  'web.retry': { ok: true };
  'web.agents': { open: Id[]; pages: AgentPage[]; downloads: AgentDownload[] };
  'web.agentDownload': { ok: boolean };
  'web.permit': { ok: true };
  'web.logins': { logins: SavedLogin[] };
  'web.fill': { ok: true };
  'web.keep': { ok: true };
  'web.apps': { apps: WebApp[] };
  'web.app': { apps: WebApp[] };
  'code.open': CodeRoot;
  'code.list': { entries: CodeEntry[]; truncated: boolean };
  'code.files': { files: string[]; truncated: boolean };
  'code.read': CodeText;
  'code.save': CodeSaved;
  'code.stale': { stale: Array<{ path: string; gone: boolean }> };
  'code.make': { path: string };
  'code.move': { path: string };
  'code.search': CodeFound;
  'code.replace': { files: number; places: number; skipped: string[] };
  'code.status': CodeStatus;
  'code.stage': CodeStatus;
  'code.discard': { status: CodeStatus; left: string[] };
  'code.before': { text: string | null };
  'code.commit': CodeStatus;
  'code.uncommit': { status: CodeStatus; message: string };
  /** `coming`: on the remote and not here yet, as of the last check. */
  'code.log': { commits: CodeCommit[]; coming: CodeCommit[] };
  'code.branches': { branches: CodeBranch[] };
  'code.switch': CodeStatus;
  'code.fetch': CodeStatus;
  'code.pull': { status: CodeStatus; result: CodePulled };
  'code.stopMerge': CodeStatus;
  'code.push': CodeStatus;
  'code.clashes': { files: string[] };
  /** `only`: how many commits are on it and nowhere else. Not `done` when that needs a yes first. */
  'code.branch': { done: boolean; sha: string; only: number };
  'code.track': CodeStatus;
  'code.projects': { folder: string; /** Where that is, or the home folder until something is in it. */ at: string; projects: CodeProject[] };
  'code.openFolder': Repo;
  'code.newProject': { repo: Repo; open: string };
  'code.clone': Repo;
  'code.github': CodeGitHub;
  'code.publish': CodeStatus;
  'code.pr': CodePull | null;
  'code.openPr': CodePull;
  'code.mergePr': CodePull;
  'code.sessions': { sessions: CodeSessionRow[] };
  'code.handOver': { ok: true };
  'code.proposals': { proposals: CodeProposal[] };
  'code.settle': { ok: true } | { ok: false; why: 'moved' | 'changed' };
  'code.astacCheck': AstacChecked;
  'code.astacTry': AstacTried;
  'code.astacTest': AstacTested;
  'code.astacInstall': { install: AstacInstall; bot: Bot | null };
  'code.ways': { ways: CodeWay[] };
  'code.run': { run: TerminalInfo };
  'code.stop': { ok: true };
  'code.step': { ok: true };
  'code.stops': { ok: true };
  'code.vars': { vars: CodeVar[] };
  'code.say': { value: string; ref: string | null; bad: boolean };
  'code.packages': { packages: CodePackage[]; exact: boolean };

  'routine.list': Routine[];
  'routine.create': Routine;
  'routine.saveFromThread': Routine;
  'routine.update': Routine;
  /** For a workflow, `runId` is its first step's run. */
  'routine.run': { runId: Id; workflowRunId?: Id | null };
  'routine.runs': AutomationRun[];
  'workflow.get': WorkflowRun;
  'workflow.list': WorkflowRun[];
  'workflow.resume': WorkflowRun;
  'workflow.cancel': WorkflowRun;
  'workflow.fromJob': Routine;
  'routine.catchUp': { runId: Id };
  'routine.dismissMissed': { ok: true };
  'routine.remove': { ok: true };

  'bot.memoryPreview': {
    /** The memory sections of the system prompt, verbatim. Empty when there is none. */
    text: string;
    budgetChars: number;
    totalChars: number;
    keptChars: number;
    omitted: { notes: number; chars: number; fromProfile: number; fromKnowledge: number };
  };
  'workspace.update': Workspace;
  'workspace.list': { workspaces: WorkspaceSummary[]; activeId: string };
  'workspace.create': WorkspaceSwitch;
  'workspace.switch': WorkspaceSwitch;
  'workspace.rename': WorkspaceSummary;
  'workspace.remove': WorkspaceSwitch;
  'workspace.holds': ComputerHolds;

  'pack.export': { filename: string; text: string; items: number };
  'pack.preview': PackImportSummary;
  'pack.import': PackImportSummary;

  'share.status': SharingView;
  'share.teams': { teams: SharedTeam[] };
  'share.available': { workspaces: SharedAvailable[] };
  'share.start': SharingView;
  'share.add': WorkspaceSwitch;
  'share.sync': SharingView;
  'share.answer': SharingView;
  'share.resolve': SharingView;
  'share.history': { versions: SharedVersion[] };
  'share.restore': SharingView;
  'share.members': SharedMembers;
  'share.invite': { email: string; emailDelivered: boolean };
  'share.leave': SharingView;
  'share.stop': SharingView;
  'receipt.link': { share: ReceiptShareView | null };
  'receipt.share': { share: ReceiptShareView };
  'receipt.unshare': { ok: true };

  'models.view': ModelsView;
  'models.set': ModelsView;
  'models.order': ModelsView;
  'models.refresh': ModelsView;
  'models.runOn': ModelsView;
  'models.search': { models: ModelChoice[]; found: number };
  'models.catalog': CatalogPage;
  'models.offers': { model: CatalogModel; offers: CatalogOffer[] };
  'models.sellerKey': ModelsView;
  'plan.start': PlanProgress;
  'plan.cancel': { ok: true };
  'plan.paste': { ok: true };
  'plan.finish': ModelsView;
  'plan.key': ModelsView;
  'plan.logout': ModelsView;

  'provider.get': ProviderView;
  'provider.set': ProviderResult;
  'provider.test': ProviderResult;
  'local.status': LocalModelsView;
  'local.detect': LocalDetectView;
  'local.install': LocalModelsView;
  'local.start': LocalModelsView;
  'local.stop': LocalModelsView;
  'local.pulls': LocalPullsView;
  'local.pull': LocalPullsView;
  'local.pullStop': LocalPullsView;
  'local.remove': LocalPullsView;
  'local.offer': LocalOffer;
  'local.get': LocalOffer;
  'local.drop': LocalOffer;
  /** The page to open and the code both screens show. The claim itself never leaves the daemon. */
  'provider.signIn': EngineSignInStarted;
  'provider.signInCancel': { ok: true };
  'provider.signOut': ProviderResult;
  'provider.forgetKey': ProviderResult;
  'provider.balance': { balance: LobstackBalance | null };
  'account.get': AccountView;
  'cloud.get': CloudView;
  'cloud.create': CloudView;
  'devices.list': DevicesList;
  'devices.rename': { device: DeviceView };
  'devices.revoke': { ok: true; signedOut: boolean };
  'spend.summary': SpendSummary;

  'run.timeline': RunTimeline;
  'runs.ledger': LedgerSummary;
  'metrics.agent': AgentPerformance;
  'metrics.workspace': WorkspacePerformance;
  'perf.snapshot': PerfSnapshot;
  'perf.mark': { ok: true };

  'table.list': TableSummary[];
  'table.get': { table: DataTable; rows: TableRow[]; access: TableAccess[] };
  'table.create': DataTable;
  'table.update': DataTable;
  'table.remove': { ok: true };
  'table.addColumn': DataTable;
  'table.updateColumn': DataTable;
  'table.removeColumn': DataTable;
  'table.addRows': { added: number; table: DataTable };
  'table.updateRow': TableRow;
  'table.removeRows': { removed: number };
  'table.importCsv': { added: number; addedColumns: string[] };
  'table.exportCsv': { name: string; csv: string };
  'table.setAccess': TableAccess[];

  /** `userAvailable` is false when the personal memory file could not be opened. */
  'memory.list': { items: MemoryItem[]; userAvailable: boolean };
  'memory.create': MemoryItem;
  'memory.update': MemoryItem;
  'memory.forget': MemoryItem;
  'memory.restore': MemoryItem;
  'memory.events': { item: MemoryItem; events: MemoryEvent[] };
  'memory.export': { json: string; markdown: string; count: number };
  'memory.import': { imported: number; skipped: number };
  'history.search': { hits: HistoryHit[] };
  'history.export': { name: string; mediaType: string; content: string; count: number };
  'pastRuns.list': PastRunsView;
  'pastRuns.clear': PastRunsView;
  'thread.rename': Thread;
  'thread.export': { name: string; mediaType: string; content: string };
  'message.markDecision': Message;
  'relay.continue': Message;
  'relay.pause': Message;
  'relay.make': { steps: LaidStep[] };
  'relay.start': Message;
  'relay.list': { jobs: Message[] };
  'relay.stop': Message;
  'job.create': Job;
  'job.list': Job[];
  'job.get': Job;
  'job.decidePlan': Job;
  'job.review': Job;
  'job.cancel': Job;

  /** `canSend` is false for a build with no report address: Copy still works. */
  'report.prepare': { base: ReportBase; canSend: boolean };
  /** The site's reference for the report, to quote back. */
  'report.send': { id: string };
  'report.dismissCrash': { ok: true };
  'firstAnswer.get': FirstAnswerView;
  'firstAnswer.share': FirstAnswerView;
  'nexShare.get': NexShareView;
  'nexShare.set': NexShareView;
  'nexShare.delete': NexShareView & { deleted: boolean };
  'agentRecords.get': AgentRecordsView;
  'agentRecords.set': AgentRecordsView;
  'outsideAgents.consents.list': OutsideAgentConsent[];
  /** What is still remembered after it. */
  'outsideAgents.consents.forget': OutsideAgentConsent[];
  /** How it went, and the runtimes as they stand now (installed, signed in), so the row can say so at once. */
  'runtimes.setup': RuntimeSetupOutcome & { models: ModelDescriptor[] };
  'outsideAccess.get': OutsideAccessView;
  /** The only answer that carries the key. */
  'outsideAccess.create': OutsideAccessView & { key: string };
  'outsideAccess.revoke': OutsideAccessView;

  /** `owner` is the daemon's own token, which is always an admin. */
  'people.list': { owner: string; people: PersonView[] };
  /** The only time the token is ever sent. Show it once, then forget it. */
  'people.add': { person: PersonView; token: string };
  'people.remove': { ok: true };

  'phone.status': PhoneRelayView;
  'phone.pair': PhoneRelayView;
  'phone.pairConfirm': PhoneRelayView;
  'phone.pairCancel': PhoneRelayView;
  'phone.remove': PhoneRelayView;
  'phone.setWindow': PhoneRelayView;
  'phone.telegramConnect': PhoneRelayView;
  'phone.telegramCancel': PhoneRelayView;
  'phone.telegramRemove': PhoneRelayView;

  'wallet.get': BotWalletView;
  'wallet.create': BotWalletView;
  'wallet.setRules': BotWalletView;
}

export type MethodName = keyof MethodParams;

/** A table in the list: its shape and row count, and which bots may use it. */
export interface TableSummary extends DataTable {
  access: TableAccess[];
}

/* ------------------------------------------------------------------ */
/* Approve from your phone                                             */
/* ------------------------------------------------------------------ */

/** '15m' | '1h' | '4h' | 'run' ("until the run ends", at most 24 hours). Default '1h'. */
export type PhoneWindow = '15m' | '1h' | '4h' | 'run';

export interface PairedPhoneView {
  phoneId: string;
  /** What the phone called itself: "iPhone · Safari". */
  label: string;
  pairedAt: string;
  /** Whether it can buzz: `off` after the push service dropped it, `none` before it was turned on, `unknown` offline. */
  push: 'on' | 'off' | 'none' | 'unknown';
}

/** A pairing in progress, as Settings draws it. */
export type PhonePairingView =
  | {
      step: 'waiting';
      pairingId: string;
      url: string;
      expiresAt: string;
      /** `XXXX-XXXX`, to type on a phone that can't scan (an iPhone's Home Screen app). Absent from an older lobstack.ai. */
      shortCode?: string;
    }
  | { step: 'confirm'; pairingId: string; label: string; code: string; expiresAt: string }
  | { step: 'failed'; message: string };

export interface PhoneRelayView {
  /** False until this computer is signed in with Lobstack; `reason` says what to do. */
  available: boolean;
  reason: string | null;
  phones: PairedPhoneView[];
  window: PhoneWindow;
  pairing: PhonePairingView | null;
  /**
   * Whether lobstack.ai can buzz a phone at all (its push keys are set).
   * `unknown` before Settings has asked, when signed out, or from an older
   * lobstack.ai that cannot say.
   */
  notifications: 'available' | 'unavailable' | 'unknown';
  /** Approval id -> the labels of the phones it was also sent to. Only cards still out. */
  out: Record<string, string[]>;
  /** Approvals by Telegram. Absent from a daemon that does not offer them. */
  telegram?: TelegramApprovalsView;
}

/**
 * Settings › Phone approvals › Telegram. Never carries the token: once saved
 * it is only ever named by the bot it belongs to.
 */
export interface TelegramApprovalsView {
  /** `@name_bot` once a token is saved and Telegram has said whose it is. */
  bot: string | null;
  /** The chat approvals go to, and the one person in it whose presses count. Null until paired. */
  chat: { name: string; person: string; pairedAt: string } | null;
  /** Waiting for the code to arrive from Telegram. */
  pairing: { code: string; link: string; expiresAt: string } | null;
  /** The last thing that went wrong, in a sentence. */
  problem: string | null;
}

/** A connector the user can add, from the built-in registry. */
export interface ConnectorCatalogEntry {
  kind: string;
  label: string;
  blurb: string;
  transport: 'stdio' | 'http';
  /** Fields the user must fill in. Rendered as a form. */
  fields: Array<{
    key: string;
    label: string;
    placeholder?: string;
    secret: boolean;
    required: boolean;
    help?: string;
    /**
     * How the field is edited. Absent is a text box. `toggle` is an on/off
     * switch stored as `yes` or nothing -- the "Allow writes" fields were text
     * boxes asking people to type yes, which nobody reads as a switch.
     */
    input?: 'toggle';
    /**
     * Where this value is created, on the provider's own site.
     *
     * The nearest honest equivalent of a consent screen: a local-first app has
     * no hosted redirect URI and no registered OAuth client, so it asks for a
     * token — and the least it can do is say exactly which page mints one.
     * Only set where the URL is known to be right; a wrong link is worse than
     * no link.
     */
    link?: { url: string; label: string };
  }>;
  /**
   * Tools this server is expected to expose. Examples, not a contract: the
   * real list comes from the server's own handshake (`connector.test` with
   * `deep`), and the UI must not present these as if it had asked.
   */
  sampleTools: string[];
  /**
   * The generic escape hatch rather than a named service — "any MCP server
   * over HTTP", "any MCP server by command". Kept out of the directory of
   * services and given its own route, because nobody browsing for their tool
   * searches for the word "transport".
   */
  custom?: boolean;
  /** Which shelf of the library it sits on. */
  category: ConnectorCategory;
  /**
   * How a person connects it, in one word, for a library tile:
   *
   * - `signin`: a button that opens the service's own consent page. For a
   *   hosted server that is standard MCP sign-in; for a few it is the relay.
   * - `token`: paste a key or token the service issues.
   * - `local`: something on this computer (a folder, a desktop app).
   * - `none`: nothing to fill in beyond an address.
   */
  auth: ConnectorAuth;
  /** Three short things you could ask a bot to do with it, true to its tools. */
  examples: string[];
  /**
   * `requested` is listed so people can see it is coming, and cannot be
   * added: something only the vendor can do is still outstanding, and
   * `pendingNote` says what. Nothing is shown as working until it works.
   */
  status: 'available' | 'requested';
  pendingNote?: string;
  /**
   * Who a `requested` connector is waiting on, so a pending card can say it
   * rather than reading as "coming" like every other one (2026-10-20: three of
   * the twenty were actionable that day, and nothing on screen said so).
   * Required on `requested`, absent on `available` -- catalog.test.ts.
   */
  blocker?: ConnectorBlocker;
  /**
   * The kinds of work this connector is for, as the site's departments name
   * them. A template, Home and the library filter all read it to answer "what
   * do I connect to run Sales?" -- the shelf says what a service IS, this says
   * what it is FOR. At least one.
   */
  useCases: ConnectorUseCase[];
  /**
   * The most a call on it can do, in one word. Shown on the card, and two of
   * them are enforced rather than described:
   *
   *   - `money` mirrors `money: true` (catalog.test.ts holds the two together).
   *   - `publishes` puts something in public that cannot be taken back -- a
   *     post, a site publish, a newsletter. Every call on it that changes
   *     anything asks a person, even on "Never ask", and a scheduled run is
   *     refused one: the money rule, for the same reason (`applyApprovalPolicy`,
   *     `publishes`).
   *
   * `messages` (to named people) and `writes` are labels: the approval policy
   * the person chose decides them, as it always has.
   */
  risk: ConnectorRisk;
  /** Where it sits in a list: `core` first, `specialist` last. */
  tier: ConnectorTier;
  /** The hosted MCP endpoint, for an http connector with a fixed address. */
  url?: string;
  /** The npm package a stdio connector runs, for the record. */
  package?: string;
  /**
   * Kept only so connectors added before a replacement arrived still open,
   * edit and run. Never offered in the list: the hosted Linear, Notion,
   * Supabase, Sentry, Stripe and Airtable replaced the local packages these
   * describe.
   */
  legacy?: boolean;
  /**
   * This connector can move money: refunds, invoices, payments, orders. Every
   * call on it that is not read-only asks a person, even on a bot set to
   * "Never ask", with no "always allow"; and a scheduled run is refused one
   * (`applyApprovalPolicy`, `movesMoney`).
   */
  money?: boolean;
  /**
   * The scopes standard sign-in asks for, instead of every scope the server
   * lists. A server's list is everything it CAN grant -- Coinbase's includes
   * placing orders and sending funds -- and a sign-in that requests the whole
   * list grants the whole list. When set, a sign-in whose granted scopes go
   * beyond these is refused and never saved.
   */
  scopes?: string[];
  /**
   * Where standard sign-in's browser comes back to. Absent: straight to this
   * app, `http://127.0.0.1:<port>/oauth/mcp/callback`. `https`: through the
   * hand-back page on lobstack.ai, which passes the answer to that same
   * loopback address -- only for a server that refuses to register an http
   * redirect (Calendly). PKCE and the app's own state check are unchanged.
   */
  redirect?: 'https';
  /**
   * The service takes an app that is described at a web address instead of
   * registered (a client ID metadata document): lobstack.ai's own
   * `/oauth/client-metadata.json`, or this daemon's when it has an https
   * address. Comes back through the hand-back page, the one address that
   * document can name.
   */
  clientDoc?: true;
  /** Added to the log-in page's address: Dropbox gives a lasting log-in only when asked (`token_access_type=offline`). */
  authorize?: Readonly<Record<string, string>>;
  /**
   * Built into every bot now, so there is nothing to add: the Browser. Also
   * `legacy` (never offered, old rows still open and run); the app marks such
   * a row "Built in now" and says it can be removed.
   */
  builtIn?: boolean;
}

/**
 * Where a connector's server is, with its own settings filled in: Zendesk's is
 * `https://{subdomain}.zendesk.com/mcp`. Each is one name in a host, whatever
 * was pasted, so a setting can never point a log-in at another site. Null when
 * one is missing or is not a name.
 */
export function connectorUrl(entry: Pick<ConnectorCatalogEntry, 'url'> | undefined, config: Record<string, unknown>): string | null {
  if (!entry?.url) return null;
  let whole = true;
  const url = entry.url.replace(/\{(\w+)\}/g, (_m, key: string) => {
    const name = String(config[key] ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/.?#]/)[0] ?? '';
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(name)) whole = false;
    return name;
  });
  return whole ? url : null;
}

export type ConnectorCategory =
  | 'work'
  | 'projects'
  | 'calendar'
  | 'messaging'
  | 'social'
  | 'marketing'
  | 'crm'
  | 'leads'
  | 'search'
  | 'scraping'
  | 'code'
  | 'cloud'
  | 'data'
  | 'design'
  | 'media'
  | 'payments'
  | 'banking'
  | 'trading'
  | 'crypto'
  | 'automation'
  | 'people'
  | 'other';
export type ConnectorAuth = 'signin' | 'token' | 'local' | 'none';

/** The departments on lobstack.ai, plus `content` for distribution. */
export type ConnectorUseCase =
  | 'sales'
  | 'marketing'
  | 'content'
  | 'support'
  | 'finance'
  | 'operations'
  | 'people'
  | 'legal'
  | 'engineering';

export const CONNECTOR_USE_CASES: ReadonlyArray<{ id: ConnectorUseCase; label: string }> = [
  { id: 'sales', label: 'Sales' },
  { id: 'marketing', label: 'Marketing' },
  { id: 'content', label: 'Content & distribution' },
  { id: 'support', label: 'Support' },
  { id: 'finance', label: 'Finance' },
  { id: 'operations', label: 'Operations' },
  { id: 'people', label: 'People' },
  { id: 'legal', label: 'Legal' },
  { id: 'engineering', label: 'Engineering' },
];

export type ConnectorRisk = 'reads' | 'writes' | 'messages' | 'publishes' | 'money';

/** The card's words for each, short enough for a chip. */
export const CONNECTOR_RISK_LABELS: Record<ConnectorRisk, string> = {
  reads: 'Reads',
  writes: 'Makes changes',
  messages: 'Messages people',
  publishes: 'Publishes · always asks',
  money: 'Moves money · always asks',
};

export type ConnectorTier = 'core' | 'standard' | 'specialist';

/**
 * Who a pending connector is waiting on:
 *
 *   - `vendor`: the vendor has to admit Lobstack (approval, partner list).
 *   - `lobstack-app`: Lobstack has to register its own app with the vendor.
 *   - `unseen`: it signs in, but nobody has seen its tools with a real account.
 *   - `scope`: it works, but only with a grant broader than Lobstack will ask for.
 */
export type ConnectorBlocker = 'vendor' | 'lobstack-app' | 'unseen' | 'scope';

export const CONNECTOR_BLOCKER_LABELS: Record<ConnectorBlocker, string> = {
  vendor: 'Waiting on the vendor',
  'lobstack-app': 'Waiting on Lobstack’s app',
  unseen: 'Waiting on a first sign-in',
  scope: 'Waiting on a read-only option',
};

/**
 * The fine-grained shelf each catalogue entry is filed on, in Title Case.
 *
 * Brandon, 2026-10-07: "Work & docs" read as a sentence, and ten shelves held
 * sixty services, so the catalogue grew to twenty-two shelves, each one thing
 * a person goes looking for.
 *
 * Brandon reversed that on 2026-10-29: the Apps & Skills window was "too
 * clustered with categories" -- twenty-two tabs, a More menu that ran off the
 * window. Grok Bot's Connect Apps has about ten plain groups, a few as tabs
 * and the rest under More, and that is the model now. So these ids stay on
 * every entry (they are data, and the website's catalogue export reads them),
 * but nothing in the app shows them as a heading any more: it shows the
 * `CATALOG_GROUPS` below, through `CONNECTOR_GROUP`.
 */
export const CONNECTOR_CATEGORIES: ReadonlyArray<{ id: ConnectorCategory; label: string }> = [
  { id: 'work', label: 'Work & Docs' },
  { id: 'projects', label: 'Projects & Tasks' },
  { id: 'calendar', label: 'Email & Calendar' },
  { id: 'messaging', label: 'Chat & Messaging' },
  { id: 'social', label: 'Social Media' },
  { id: 'marketing', label: 'Marketing & Ads' },
  { id: 'crm', label: 'CRM & Support' },
  { id: 'leads', label: 'Lead Gen & Enrichment' },
  { id: 'search', label: 'Search & Research' },
  { id: 'scraping', label: 'Scraping & Web Data' },
  { id: 'code', label: 'Code & Dev Tools' },
  { id: 'cloud', label: 'Cloud & Hosting' },
  { id: 'data', label: 'Databases & Data' },
  { id: 'design', label: 'Design & Websites' },
  { id: 'media', label: 'AI Images & Video' },
  { id: 'payments', label: 'Payments & Commerce' },
  { id: 'banking', label: 'Banking & Spend' },
  { id: 'trading', label: 'Trading & Investing' },
  { id: 'crypto', label: 'Crypto & Web3' },
  { id: 'automation', label: 'Automation' },
  { id: 'people', label: 'Hiring & People' },
  { id: 'other', label: 'Files & Custom' },
];

/**
 * The plain groups everything in Lobstack is browsed by: apps, skills and
 * agent templates alike (Brandon, 2026-10-29: "simplify like Grok Bot").
 *
 * One word where one word does, in words a person running a shop would use --
 * never "engineering", "operations" or "inbound". The order is the order the
 * window shows them in. Not every group has to have something in it for every
 * list: apps have no Writing, the skill library has no Communication.
 */
export type CatalogGroup =
  | 'productivity'
  | 'communication'
  | 'writing'
  | 'marketing'
  | 'sales'
  | 'research'
  | 'design'
  | 'code'
  | 'data'
  | 'finance';

export const CATALOG_GROUPS: ReadonlyArray<{ id: CatalogGroup; label: string }> = [
  { id: 'productivity', label: 'Productivity' },
  { id: 'communication', label: 'Communication' },
  { id: 'writing', label: 'Writing' },
  { id: 'marketing', label: 'Marketing' },
  { id: 'sales', label: 'Sales & Support' },
  { id: 'research', label: 'Research' },
  { id: 'design', label: 'Design' },
  { id: 'code', label: 'Code' },
  { id: 'data', label: 'Data' },
  { id: 'finance', label: 'Finance' },
];

/** Which plain group each fine-grained shelf is shown under. */
export const CONNECTOR_GROUP: Record<ConnectorCategory, CatalogGroup> = {
  work: 'productivity',
  projects: 'productivity',
  automation: 'productivity',
  people: 'productivity',
  other: 'productivity',
  calendar: 'communication',
  messaging: 'communication',
  social: 'marketing',
  marketing: 'marketing',
  crm: 'sales',
  leads: 'sales',
  search: 'research',
  scraping: 'research',
  design: 'design',
  media: 'design',
  code: 'code',
  cloud: 'code',
  data: 'data',
  payments: 'finance',
  banking: 'finance',
  trading: 'finance',
  crypto: 'finance',
};

export const CATALOG_GROUP_LABELS: Record<CatalogGroup, string> = Object.fromEntries(
  CATALOG_GROUPS.map((g) => [g.id, g.label]),
) as Record<CatalogGroup, string>;

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

export interface EventPayloads {
  'message.created': {
    message: Message;
    /**
     * Sent with the message rather than fetched after it.
     *
     * A client that had to ask for them would render the message first and the
     * image a round trip later, which is a visible jump in a thread somebody is
     * watching. Absent means none, not "ask later".
     */
    attachments?: Attachment[];
  };
  /** Streaming assistant text. Append to the message body in place. */
  'message.delta': { messageId: Id; threadId: Id; text: string };
  'message.updated': { message: Message };
  /** An alarm went off. `late`: the computer was off or asleep when it should have. */
  'alarm.rang': { alarm: Alarm; late: boolean };
  /** What is set changed. */
  'alarm.changed': { alarms: Alarm[] };
  'speech.changed': SpeechView;
  /** An agent wants the person to see one line now, wherever they are. */
  'agent.told': { botId: Id; threadId: Id; text: string };

  'run.updated': { run: Run };
  'step.created': { step: Step; toolCall: ToolCall | null };
  'step.updated': { step: Step; toolCall: ToolCall | null };

  'approval.requested': { approval: Approval };
  'approval.resolved': { approval: Approval };

  /**
   * A bot was addressed and the workspace refused to invoke it.
   *
   * Carried as an event, and accompanied by a `system` message in the thread,
   * because a brake that engages silently is indistinguishable from a bot that
   * is broken — and the person watching has no other way to find out that the
   * conversation was stopped on purpose. `noticeMessageId` is that message, so
   * a client can scroll to it rather than render a second, duplicate toast.
   */
  'dispatch.refused': {
    threadId: Id;
    /** The bot that was addressed and did not run. */
    botId: Id;
    /** The message that addressed it. */
    triggerMessageId: Id;
    /** The `system` message posted into the thread saying so. */
    noticeMessageId: Id;
    reason: DispatchRefusal;
    /** The same sentence the thread shows, for a toast or a log line. */
    detail: string;
  };

  'presence.updated': { presence: BotPresence[] };
  /** Every agent was paused, or let go on. */
  'agents.paused': { on: boolean };
  /** The lock screen went up or came down, in any window. */
  'lock.changed': { locked: boolean };
  /** How far a backup is, and when it is done. */
  'backup.changed': BackupState;

  /**
   * The list of workspaces, or what one of them is waiting on, changed.
   *
   * Emitted on the ACTIVE workspace's bus, including when the thing that
   * changed happened in a workspace nobody is looking at -- that is the whole
   * point. Every workspace's scheduler runs, so an approval can appear in
   * Marketing while the window shows Engineering, and this is how the switcher
   * finds out. It carries counts and names only: no message, no run, nothing
   * from inside another workspace's database.
   */
  'workspace.updated': { workspaces: WorkspaceSummary[]; activeId: string };
  'connector.updated': { connector: Connector };
  /** How a one-click sign-in ended. `connectorId` is set when it made or updated one. */
  'connector.signInResult': {
    claimId: string;
    status: 'done' | 'error' | 'expired';
    connectorId?: Id;
    message?: string;
  };
  /** A clone finished, failed, or was re-fetched. Carries the whole row. */
  'repo.updated': { repo: Repo };
  'trigger.updated': { trigger: Trigger };
  'trigger.removed': { triggerId: Id };
  /**
   * A webhook address, shown once, for a trigger a bot set up. It goes to the
   * window and never into a thread: the bot that made the trigger is not
   * told it, because a thread is text the bot reads.
   */
  'trigger.issued': { triggerId: Id; name: string; url: string };
  'skill.updated': { skill: Skill };
  'skill.removed': { skillId: Id };
  'routine.updated': { routine: Routine };
  /** A workflow run moved: a step started, finished, was skipped, or waits on an approval. */
  'workflow.updated': { run: WorkflowRun };
  'routine.removed': { routineId: Id };
  /** The full list of open misses, whenever it changes. */
  'routine.missed': { misses: RoutineMiss[] };
  'bot.updated': { bot: Bot };
  /** A delegated job moved: status, plan, progress or result. */
  'job.updated': { job: Job };
  /** Something the person did that taste learns from (E7). */
  'feedback.recorded': { event: FeedbackEvent };
  /** Taste proposals were made, kept or dismissed. */
  'taste.updated': { proposals: TasteProposal[] };
  /** A bot's scorecard changed: a run got its outcome, or feedback about one arrived. */
  'score.updated': { botId: Id };
  /** Improvements were proposed, decided, undone or expired. `botId` null: the person's taste. */
  'improvements.updated': { botId: Id | null };
  /** A bot's earned permissions changed: kept, used, revoked or expired. */
  'autonomy.updated': { botId: Id };
  /** A workspace was made, changed, closed or opened again, or a conversation started in one (space.ts). */
  'spaces.updated': Record<string, never>;
  /** A folder was allowed for an agent, or taken back (localFiles.ts). */
  'folders.updated': { botId: Id };
  /** A frame of a bot's browser, while someone watches (E8.1). JPEG, base64. */
  /** A terminal's output, batched. */
  'terminal.data': { terminalId: string; data: string };
  'terminal.exit': { terminalId: string; exitCode: number };
  'terminal.opened': { terminal: TerminalInfo };
  'terminal.closed': { terminalId: string };
  /** A program being debugged in Lobstack Code stopped somewhere, went on, or ended. */
  'code.debug': CodeDebugState;
  /** A bot's `shell` command: started, printing, finished. */
  'terminal.bot': BotShellEvent;
  'browser.frame': { botId: Id; frame: { data: string; w: number; h: number; url: string; title: string } };
  /** Who drives a bot's browser, and whether one is running. */
  /**
   * `window`: the browser also has a window on this computer (the person
   * opened one); `canWindow`: "Open in a window" can do something here.
   * Absent from an older daemon: read as no window, and none to offer.
   */
  'browser.state': { botId: Id; control: 'bot' | 'person'; url: string; running: boolean; window?: boolean; canWindow?: boolean };
  /** What a watched bot just did in its browser (canvas.ts). Only while someone watches. */
  'browser.action': { botId: Id; action: BrowserAction };
  /** A bot asks the person to drive. Sent to every window, watched or not. */
  'browser.help': { request: BrowserHelpRequest };
  'browser.helpEnded': { botId: Id; runId: Id; outcome: 'handed_back' | 'continued' | 'declined' | 'expired' | 'cancelled' };
  /** The human checks waiting in Needs You, whole, whenever one is added or dismissed. */
  'browser.checkNotes': { notes: HumanCheckNote[] };
  /** Files agents' pages want to download, waiting for a yes. */
  'browser.downloads': { downloads: AgentDownload[] };
  /** The agents' requests for a login, whole, whenever one is made or ends. */
  'login.requests': { requests: LoginRequest[] };
  /**
   * Somebody's saved logins changed. No list in it: on a shared server every
   * window hears this, and each asks `login.list` for its own.
   */
  'logins.changed': Record<string, never>;
  /** The agents' requests for a key, a card or a bank account, whole, whenever one is made or ends. */
  'secure.requests': { requests: SecureRequest[] };
  /** Somebody's keys, cards or bank accounts changed. No list: each window asks for its own. */
  'credentials.changed': Record<string, never>;
  /** Desktop control (E8.2): a bot has the computer now, or the kill switch was pressed. */
  'computer.state': { halted: boolean; active: boolean; botId?: Id; app?: string };
  /**
   * The person's mail or calendars changed. Nothing in them: every window
   * hears this, and only the person at this computer may ask what it was.
   */
  'mail.changed': { accountId: string };
  /** A job the person showed once did something, or changed. `say`: worth telling them. */
  'shown.changed': { say?: string; jobId?: string };
  'calendar.changed': Record<string, never>;
  /** Memory in one scope changed -- by a person, a bot or a sync. A window showing it asks again. */
  'memory.changed': { scope: MemoryScope; scopeId: string };
  'thread.updated': { thread: Thread };
  /** A channel was made or changed: members, purpose, lead, brief, archived. The whole channel. */
  'channel.updated': { channel: Channel };
  'artifact.created': { artifact: Artifact };
  /**
   * A table, its rows or who may use it changed -- by a person in another
   * window or by a bot. Carries the id only; a window showing that table asks
   * for it again. Null when a table was removed.
   */
  'table.changed': { tableId: Id | null };

  /**
   * The engine changed under a connected client.
   *
   * Carried as an event rather than left to the RPC's own reply because a
   * second window is also connected to this daemon and is now showing a
   * provider that is no longer in force — and because the auth gate is a
   * whole-app state, so every client has to re-render it, not just the one
   * whose user clicked.
   */
  'provider.changed': { engine: string; auth: AuthStatus };
  /** Plans, models or who uses what changed: read `models.view` again. */
  'models.changed': Record<string, never>;
  'plan.step': PlanProgress;

  /** Local models changed: a download moved on, the server started, loaded, crashed or stopped. */
  'local.offered': LocalOffer;
  'move.changed': MoveState;
  'local.changed': LocalModelsView;

  /**
   * How a "Sign in with Lobstack" ended. Emitted once per claim.
   *
   * `ready` means a key was issued and stored. `switched` says whether the
   * daemon could also move to the Gateway: it cannot while a bot is working or
   * a launch flag pins the engine, and then `message` says so and the key waits
   * in the vault for the person to switch when they can. The key itself is
   * never on this event.
   */
  /**
   * A "Sign in with Lobstack" began. Every window hears it, so a second one
   * shows the same code instead of offering a button that would mint a
   * second key.
   */
  'provider.signInStarted': EngineSignInStarted;

  /** Who this computer is logged in as changed: a sign-in, a Log Out, a revoked key, or the site answering again. */
  'account.changed': AccountView;

  'provider.signInResult': {
    claimId: string;
    /** `cancelled` is somebody pressing Cancel in a window; the others stop waiting too. */
    status: 'ready' | 'denied' | 'expired' | 'error' | 'cancelled';
    message?: string;
    orgName?: string;
    /** The welcome credit, when this sign-in granted one. Null past the daily cap. */
    credit?: { usd: number; expiresAt: string } | null;
    switched?: boolean;
  };

  /** Non-fatal, user-visible. Rendered as a toast. */
  'notice': { level: 'info' | 'warn' | 'error'; message: string };

  /** Phone approvals changed: a pairing moved on, a phone came or went, a card went out or came back. */
  'phone.updated': { phone: PhoneRelayView };
  /** Sharing changed for the workspace on screen: a pull landed, a push went, a conflict or suggestion arrived. */
  'share.updated': SharingView;
}

export type EventName = keyof EventPayloads;

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export const ErrorCodes = {
  BAD_REQUEST: 'bad_request',
  NOT_FOUND: 'not_found',
  CONFLICT: 'conflict',
  RUNTIME_UNAVAILABLE: 'runtime_unavailable',
  NOT_AUTHENTICATED: 'not_authenticated',
  BUDGET_EXCEEDED: 'budget_exceeded',
  /** Signed in, but this person may not do this -- e.g. approve somebody else's run. */
  FORBIDDEN: 'forbidden',
  /** Git is not installed on the machine the daemon runs on. The message says how to fix it. */
  GIT_MISSING: 'git_missing',
  /** The lock screen is up. Only its own calls are answered. */
  LOCKED: 'locked',
  INTERNAL: 'internal',
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

export class ProtocolError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ProtocolError';
  }
}
