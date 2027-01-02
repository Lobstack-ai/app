import { createHash } from 'node:crypto';
import type { LiveBrowserHub } from './liveBrowser.js';
import { KEPT_APPROVED, KEPT_DENIED, KEPT_WAITING, canOutliveRestart, carriedYes, carryOnPrompt, isCarriedCall, type CarriedYes } from './keptApproval.js';
import { buildRequestHelpTool } from './browserHelp.js';
import type { TerminalHub } from './terminal.js';
import type { DesktopService } from './desktop/service.js';
import {
  perf,
  toolSchemaChars,
  type PerfOffered,
  DEFAULT_EFFORT,
  irreversibleFor,
  modelForEffort,
  allowsNothing,
  callRouteFor,
  effectiveConstraints,
  isAllowed,
  prettyModelName,
  wantsReasoning,
  type Effort,
  type TurnOptions,
  ACCESS_PLACES,
  accessRefusal,
  accessRefusedLine,
  applyApprovalPolicy,
  cleanAccess,
  checkoutPolicy,
  isActingBrowserCall,
  TOOL_IMAGES,
  isCheckoutTarget,
  matchApprovalRule,
  strictRuleOutcome,
  approveRefusal,
  billToFor,
  clientTagFor,
  composeConversationContext,
  withBackground,
  briefBlock,
  CAREFUL_READERS,
  carefulNames,
  isCarefulApp,
  composeSystemPrompt,
  fitMemory,
  scanForInjection,
  compareWithPrior,
  textOf,
  estimateCostUsd,
  ProtocolError,
  ErrorCodes,
  ruleFor,
  withAttachedText,
  wrapTeammateMessage,
  applyTaint,
  taintSourceOf,
  resultCarriesOutsideNotes,
  TAINT_REASONS,
  isUnverifiedNote,
  isOwnServer,
  isWriteReply,
  type AgentRuntime,
  type ApprovalKind,
  type ApprovalPolicy,
  type Caller,
  type Bot,
  type FeedbackKind,
  type Id,
  type StartSessionSpec,
  type Initiator,
  type ContextMessage,
  type LocalToolSpec,
  type Message,
  type PermissionAsk,
  type ProgramAsk,
  type PolicyOutcome,
  type RuntimeEvent,
  type UsageDelta,
  type RuntimeImage,
  type RuntimeSession,
  type RuntimeCapabilities,
  type RouteInfo,
  type WayStop,
  engineRouteKey,
  engineModel,
  isOutsideAgentModel,
  OUT_OF_CREDIT,
  OWN_CHOICE,
  type Run,
  type RunStatus,
  type TextAttachment,
  type Thread,
  MAX_ARTIFACTS_PER_RUN,
  BROWSER_ACTING_TOOLS,
  BROWSER_SERVER,
  COMPUTER_SESSION_MS,
  type DesktopAction,
  allowedUnder,
  CODE_TOOLS,
  PROJECT_TOOL_ROUNDS,
  type Restriction,
  type ConnectorResult,
  asksForScreen,
  type CapabilityState,
  type RepoCapability,
  withReplayMemory,
  type ReplayOverride,
  earnable,
  towardAskingLess,
  baseName,
  isEnvFileName,
  fileToAllow,
  folderToAllow,
  isInsideFolder,
  hardAskOf,
  parseLocalFileTarget,
  countsAsFirstAnswer,
  type PastRunsView,
  astacProgram,
  cameFromLine,
  isAstacInstall,
  isToolOff,
  astacRunsDays,
  botRuntime,
  MAIN_SPACE,
  outsideSpace,
  overSpaceBudget,
  paymentOnCard,
  spaceRefusal,
  parsePrintTarget,
  MAX_EDITED,
  editableWords,
  editedArgs,
  withEdits,
  type Approval,
  newId,
  type EditedWords,
} from '@harness/core';
import { revokeGrant, shapeOfAsk } from './autonomy.js';
import type { MemoryRepo, Store } from '@harness/store';
import { Careful, LEFT_OUT, carefulRefusal, mayReadCareful } from './careful.js';
import { recallForTurn, systemMemory } from './memory.js';
import { ledgerFields } from './usageLedger.js';
import { sampleMemory } from './perf.js';
import { read as readAttachment } from './attachments.js';
import { acceptArtifact, storeArtifact } from './artifacts.js';
import { captureMedia, captureMemory, type CaptureMemory } from './mediaCapture.js';
import { acceptMediaBytes, mediaFileName, titleFromPrompt, type DownloadOptions } from './media.js';
import { ensureScratch } from './scratch.js';
import { personTimeZone } from './routines.js';
import { buildBasicTools, nowLine, type ThisComputer } from './basicTools.js';
import type { Alarms } from './alarms.js';
import { carryOnRuns, originOf } from './astacRuns.js';
import { astac } from '@harness/runtime';
import { astacDir, buildAstacTools } from './astacTools.js';
import { SHELF } from './storeAstac.js';
import { actsOf, type AskedFor } from './agentActs.js';
import { buildHelperTool, isJob } from './astacHelper.js';
import { buildWebSendTool } from './astacWeb.js';
import type { EventBus } from './bus.js';
import { withBuiltinWeb, type ConnectorManager } from './connectors/manager.js';
import { movesMoney, publishesPublicly } from './connectors/catalog.js';
import type { TeammateDispatcher } from './dispatch.js';
import { buildLocalTools, type LocalToolContext } from './localTools.js';
import { buildSkipStepTool, type WorkflowHooks } from './workflows.js';
import type { TriggerToolHost } from './triggers/tools.js';
import type { Renderer } from '@harness/browser/render';
import type { ThreadImage } from './outputs/design.js';
import type { RepoManager } from './git.js';
import { inOwnCopy } from './codeCopy.js';
import { buildShellTool } from './shellTool.js';
import { buildFileTools } from './fileTools.js';
import type { Checkpoints, UndoPlan, UndoResult } from './checkpoints.js';
import { rememberProjectSecrets } from './envSecrets.js';
import { buildOwnAppTools, type OwnApps } from './ownAppTools.js';
import { buildLocalFileTools, hideEnvValues, localFilesDecision } from './localFiles.js';
import { spaceFor } from './spaces.js';
import { buildPrintTool, type Printing } from './printAgents.js';
import type { FileVersions } from './fileVersions.js';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute } from 'node:path';
import { toolsBack, toolsBackNote } from './toolsBack.js';
import { buildPaymentTools } from './payments/tools.js';
import type { PaymentService } from './payments/service.js';
import { continueNote, selfCheckFor } from './selfCheck.js';
import { bindRepoForBot, buildSetupTools, writableConnectors } from './setupTools.js';
import { gitMissingMessage } from './git.js';
import type { SecretVault } from './vault.js';
import type { MaybePromise } from './serial.js';
import { touchesSettingsFile } from './secretShapes.js';
import { redact, redactKnown, redactReply, redactValue } from './vault.js';
import { makingOf, mayMoveMoney, outsideAgentProject, terminalLine } from './outsideAgentGuards.js';
import { makesItself, ownMaker } from './makeMedia/index.js';
import type { Making } from './makeMedia/tools.js';
import type { ModelsService } from './models/service.js';
import type { Way } from './models/resolver.js';
import { log } from './logger.js';
import { actsInDryRun, simulateLocalTools, simulatedResult, withDryRunNote } from './dryRun.js';
import type { LoginVault } from './logins.js';
import { buildLoginTools } from './loginTools.js';
import { withKeyEnv, type CredentialVault } from './credentials.js';
import { buildSecretTools } from './secretTools.js';
import { CheckoutHolds, buildCheckoutTools } from './checkoutTools.js';
import { activeMembers, leadOf } from './channelPick.js';

/**
 * The orchestrator.
 *
 * Owns the mapping between a thread and a live runtime session, turns the
 * runtime's event stream into rows and client events, and enforces approval
 * policy. Everything that makes a run more than a chat completion happens here.
 *
 * Two invariants worth stating, because most of the awkward code below exists
 * to hold them:
 *
 *  1. A run always reaches a terminal state. Every path out -- idle, error,
 *     interrupt, a thrown exception, a dead session -- calls `finishRun`
 *     exactly once. A run stuck in `running` is a bot that looks busy forever.
 *
 *  2. A suspended permission is always resolved. If the daemon decides, the
 *     session is told immediately; if a human decides, the session is told when
 *     they answer; if the session dies first, the approval is expired. Nothing
 *     is left holding a promise that never settles.
 */

/**
 * The server name both engines report for tools the harness implements itself.
 * Used to build and to match routine allowlists -- these two must agree.
 */
export const LOCAL_TOOL_SERVER = 'harness';

/**
 * A live session belongs to a (thread, bot) PAIR, and this is how that pair is
 * spelled as a map key.
 *
 * Sessions used to be keyed by thread alone, which is what made a channel
 * single-bot: the second bot addressed in `#general` found a session belonging
 * to the first and was refused with CONFLICT. Nothing about a runtime session
 * requires that — a session holds one bot's prompt, tools and engine-side
 * memory, and two of them in one thread are two colleagues in one room.
 *
 * Ids are `prefix_hex` (see `newId`) and can never contain the separator, so
 * the split back out is unambiguous.
 */
const KEY_SEP = '::';

function sessionKey(threadId: Id, botId: Id): string {
  return `${threadId}${KEY_SEP}${botId}`;
}

function threadOfKey(key: string): Id {
  const at = key.indexOf(KEY_SEP);
  return at === -1 ? key : key.slice(0, at);
}

interface LiveSession {
  session: RuntimeSession;
  /** What the model is offered on every request of this session, counted once when it opened (core perf.ts). */
  offered: PerfOffered;
  botId: Id;
  /** Kept beside the key so every teardown path can filter without parsing. */
  threadId: Id;
  unsubscribe: () => void;
  /**
   * Rules the user granted with "allow for this session".
   *
   * In memory only, and gone when the session is closed. Persisting them would
   * turn one click into permanent authority, which is not what the button says.
   */
  sessionRules: Set<string>;
  /**
   * The run this session is currently serving, or null between runs.
   *
   * Events are routed by this, not by "the first run on this thread". Two runs
   * can be live on one thread if a caller races, and routing by thread would
   * file B's approval against A -- leaving B blocked forever with nothing on
   * screen saying so.
   */
  currentRunId: Id | null;
  lastActiveAt: number;
  /** Memory items already in this session's system prompt. See memory.ts. */
  memoryInPrompt: Set<string>;
  /**
   * The tool list the session was opened with, as `toolsKey` writes it: null
   * for every tool. A session's tools are fixed when it opens, so a run that
   * needs a different list cannot reuse it (see ensureSession).
   */
  tools: string | null;
  /** The harness tools this session was given, by name. See toolsBack.ts. */
  toolNames: readonly string[];
  /** What the session's system prompt told the bot it can do (capabilities.ts). */
  capability: CapabilityState;
  /**
   * The access the session opened with -- repo state, connector writes,
   * desktop yes -- so a change (a setup card's yes) reopens it with new tools.
   */
  capabilityKey: string;
  /**
   * What this engine session has read from outside (core taint.ts), or null.
   * Per session, not per run: whatever a run read stays in the session's
   * context, so the next run on it -- a person's next message, a job's work
   * after its planning -- has read it too. Persisted with the session id
   * (`history.setTaint`), because sessions resume after a restart; a new
   * session id, or the ids being cleared, starts clean.
   */
  taint: string | null;
  /** A new engine session that hasn't been sent anything: it knows none of the conversation (`withEarlier`). */
  fresh: boolean;
}

/** One spelling for "these tools", so two lists in another order are the same list. */
export function toolsKey(toolAllowlist?: string[]): string | null {
  return toolAllowlist?.length ? [...new Set(toolAllowlist)].sort().join('\n') : null;
}

/**
 * What the orchestrator needs from delegation (jobs.ts), kept to an interface
 * so neither file imports the other's class.
 */
export interface JobHooks {
  adoptHandoff(input: { threadId: Id; ownerBotId: Id; fromBotId: Id; brief: string; originThreadId: Id }): unknown;
  proposePlan(threadId: Id, runId: Id, raw: { summary?: unknown; steps?: unknown; tools?: unknown; estimate?: unknown }): Promise<{ approvedAlready: boolean }>;
  progress(threadId: Id, step: number): unknown;
  submit(threadId: Id, summary: string): unknown;
}

/** Where the orchestrator records feedback (taste.ts `TasteService`), kept to an interface like `JobHooks`. */
export interface FeedbackSink {
  record(input: { kind: FeedbackKind; botId: Id; runId: Id; text?: string; before?: string; after?: string }): unknown;
}

interface ActiveRun {
  /** Lines this run has put on the person's screen (basicTools.ts). */
  told: number;
  runId: Id;
  threadId: Id;
  botId: Id;
  messageId: Id;
  /**
   * The person whose task this is, carried to every bot it reaches -- a
   * teammate asked in the open and a handoff into a private thread are still
   * that person's task, and still theirs to approve. Null when nobody started
   * it by hand.
   */
  startedBy: string | null;
  /** Asked for in Lobstack Code, where its edits show one file at a time (codeCopy.ts). */
  ownCopy: boolean;
  /** The thinking dial this run uses. */
  effort: Effort;
  /**
   * The `think` step reasoning is streaming into, and when the window last
   * heard about it. A text delta or a tool call closes it.
   */
  thinking: { stepId: Id; text: string; emittedAt: number } | null;
  /** Resolves when the run reaches a terminal state. */
  done: Promise<void>;
  settle: (err?: Error) => void;
  /** Steps opened but not yet completed, keyed by the runtime's tool call id. */
  /** `argsInvalid`: the engine said the call's arguments were refused, so it never ran (#279's `argCheck: 'invalid'`). */
  /** `writeReply`: the call was itself a send, delete or payment, so its reply only echoes it (core taint.ts `isWriteReply`). */
  openToolSteps: Map<string, { stepId: Id; toolCallId: Id; startedAt: number; server?: string; tool?: string; argsInvalid?: boolean; writeReply?: boolean }>;
  /**
   * The question this run put to a person, if it put one.
   *
   * A run that ends on `ask_human` produces no assistant text — the tool's own
   * description tells the model to end its turn — so the run's message arrives
   * empty and the completion path stamped it `_No reply._`. Read in a thread
   * that has a question sitting in it, that sentence says the opposite of what
   * happened: the bot did reply, with a question, and the reader took it to
   * mean their own answer had been missed. The question is kept here so the
   * completion path can say what actually occurred.
   */
  askedHuman: string | null;
  /** The answers `ask_human` offered with it, shown as buttons. Empty for none. */
  askChoices: string[];
  /** Whether a human is expected to be watching. Drives unattended denial. */
  unattended: boolean;
  /** `StartRunInput.happened`. */
  happened: string | null;
  /** This run's approval policy when it is not the bot's own: a workflow step's. See `StartRunInput.approvalPolicy`. */
  approvalPolicy: ApprovalPolicy | null;
  /** Who set this going, copied onto every approval this run asks for. */
  initiator: Initiator;
  /** How many bots this task has already been through. See `handoff`. */
  handoffDepth: number;
  /**
   * The `triggerDepth` stamped on every message this run writes.
   *
   * One more than the depth of the message that started the run, so a chain of
   * bots addressing each other counts up and the dispatcher can refuse at the
   * top. Every message the run produces carries it -- the streamed reply, an
   * `ask_teammate` post, an `ask_human` question -- because any of them could
   * be the next link.
   */
  messageDepth: number;
  /**
   * How many other runs this one has already set off, across both tools.
   * See `MAX_DISPATCHES_PER_RUN`.
   */
  dispatchesStarted: number;
  cancelled: boolean;
  /** Aborted with it, for work of ours that goes on outside the engine (a video being made). */
  stop: AbortController;
  /**
   * The client this run is billed to, fixed at start. Read by the engine at
   * every model call (`StartSessionSpec.clientTag`) through `current()`, so a
   * session reused by a later run tags that run's calls, not the first one's.
   */
  client: string | null;
  /** Reads real, acting calls described instead of made. See dryRun.ts. */
  dryRun: boolean;
  /** Tool calls in flight that an earned permission approved, by runtime tool-call id (step 4). */
  granted: Map<string, string>;
  /** See `StartRunInput.replay`. Null for every run that is not part of a replay. */
  replay: ReplayOverride | null;
  /**
   * The results this run's simulated calls were answered with, so the
   * `tool_end` that follows can be recognised as one when the engine could
   * not say so itself (a harness tool simulated by its handler; a Copilot
   * call whose SDK reported no id).
   */
  simulatedResults: Set<string>;
  /** Media this run already brought in from connectors, and the prompts it was asked for. See mediaCapture.ts. */
  media: CaptureMemory;
  /** Setup cards this run already put to the person: one per need (setupTools.ts). */
  asked: Set<string>;
  /** A setup card's yes changed what this run can do; the session reopens with the new tools. */
  toolsChanged: boolean;
  /** What those yeses gave, by name ("Stripe", "the skill Weekly report"), for the note that carries the run on. */
  gained: string[];
  /** The person's own message asked the bot to use their computer or screen: that is the yes. */
  askedForScreen: boolean;
  /**
   * The one line an approval card shows once this turn has read something
   * from outside (core taint.ts): a web page, a file, a connector's reply,
   * another agent's message, an event. Null until then. While it is set, a
   * send, post, delete or payment asks first whatever else would allow it.
   * Decided by the daemon from where each tool ran; nothing the model writes
   * sets or clears it. Set through `taintRun`, which marks the run's engine
   * session too; read through `taintOf`, which reads the session's as well.
   */
  taint: string | null;
  /**
   * The engine this run's session is served by instead of the agent's own
   * model (StartRunInput.engine): an app outside Lobstack (core
   * OUTSIDE_APP_MODEL). Null for every other run.
   */
  engine: string | null;
  /**
   * What runs and pays for this run, chosen from the person's plans as it
   * started (models/resolver.ts), and the ways still left if this one turns
   * out to be used up. Null: the plans have no say, and the agent's own
   * setting is read as it always was.
   */
  way: Way | null;
  waysLeft: Way[];
  /** The way in force said it can't serve this turn; `execute` takes the next one. */
  wayStop: { stop: WayStop; message: string } | null;
  /** A yes given to a request that outlived a restart, for that one call. See keptApproval.ts. */
  carried: CarriedYes | null;
  /** The app is stopping while this run waits for a person: its request is kept for the next start. */
  parked: boolean;
}

/**
 * What a run has read before its first tool call, from how it started: a
 * teammate's message (ask_teammate, a handoff, a part of a split) or an event
 * from outside. A person's own message, a routine and a workflow step start
 * clean.
 */
export function initialTaint(initiator: Initiator): string | null {
  if (initiator === 'handoff' || initiator === 'dispatch') return TAINT_REASONS.teammate;
  if (initiator === 'event') return TAINT_REASONS.event;
  return null;
}

export interface StartRunInput {
  threadId: Id;
  botId: Id;
  prompt: string;
  /** A person's yes to a request the app restarted under, spent on that one call (keptApproval.ts). */
  carried?: CarriedYes | null;
  /** What the model is told. Defaults to `prompt`. */
  promptForModel?: string;
  routineId?: Id | null;
  /**
   * Who set this going. Defaults to `person`, which is what a message in a
   * thread somebody has open is.
   *
   * Narrower than `unattended`, which is true only for a schedule. A handoff
   * runs "attended" — a person is reachable — in a private thread nobody has
   * open, and that distinction is the whole reason this is four values rather
   * than a second boolean.
   */
  initiator?: Initiator;
  /** No human is watching: a scheduled routine, or a handoff at 3am. */
  unattended?: boolean;
  /** What happened, when an event started an Astac program: what its `main` takes. */
  happened?: string | null;
  /** Restrict this run to a subset of tools (routines carry an allowlist). */
  toolAllowlist?: string[];
  /**
   * The thinking dial for this run (effort.ts). Absent: the bot's default,
   * then Deliberate -- which is how every run worked before the dial.
   */
  effort?: Effort;
  /**
   * How many handoffs deep this task already is.
   *
   * A property of the task rather than of the run, so it survives each hop.
   * Absent means this is the start of something, which is what a message from
   * a person or a routine firing always is.
   */
  handoffDepth?: number;
  /**
   * The message that caused this run, when a message did.
   *
   * Carries two things the run needs and cannot work out for itself: the parent
   * for the reply chain, and the depth the loop brake counts. `depth` is the
   * TRIGGERING message's own depth; everything this run writes lands one above
   * it.
   *
   * Absent for a routine firing and for `resumeFromStep`, both of which start
   * something rather than continue it.
   */
  trigger?: { messageId: Id; depth: number };
  /**
   * The depth to stamp on this run's messages when no message triggered it.
   *
   * Defaults to 0, which is where a person's conversation starts. The scheduler
   * passes 1: a routine firing is a turn nobody asked for individually, so it
   * begins where a bot's first reply begins rather than being handed the extra
   * free hop a human message buys. Ignored when `trigger` is present.
   */
  startDepth?: number;
  /**
   * The person who started this, by name, on a server several people use.
   * Recorded on the run and on every card it raises; only they can approve
   * those cards. Absent for a schedule and a webhook, which nobody started.
   */
  startedBy?: string | null;
  /**
   * Who this run is billed to. Absent means the bot's own client, else the
   * workspace's (`billToFor`). A handoff and a resume pass their parent's, so
   * work done for Acme stays billed to Acme when another bot picks it up.
   */
  client?: string | null;
  /**
   * The approval policy for this run instead of the bot's own: a workflow
   * step that says "ask before anything" on a bot that usually does not. Read
   * per call in `handlePermission`, so it holds for this run only, even on a
   * session another run of the same bot reuses.
   */
  approvalPolicy?: ApprovalPolicy | null;
  /** The workflow run this is a step of (workflows.ts). Recorded on the run. */
  workflowRunId?: Id | null;
  /**
   * A dry run (canvas.ts, dryRun.ts): reads are real, and every call that
   * would change something is answered with what it would have done instead
   * of being made. Recorded on the run (`Run.dryRun`) and on each such call
   * (`ToolCall.simulated`). Absent is a real run.
   */
  dryRun?: boolean;
  /**
   * Part of a replay test (server/src/replay.ts). Only with `dryRun`. The
   * session sees the skill bodies and memory line it carries instead of what is
   * stored, writes no memory use, and its model calls go on Spend as `replay`
   * side calls rather than bot work. Nothing it carries is saved.
   */
  replay?: ReplayOverride;
  /**
   * This run is one part of a teammate's answer in a channel (split_work,
   * agent channels step 2): the lead's run message it belongs to. Written on
   * the run's message as `partOf`, so the thread folds it under that answer.
   */
  partOf?: Id | null;
  /** Who asked for this part. Written on the run's message as `handoffFromBotId`. */
  handoffFromBotId?: Id | null;
  /**
   * Serve this run's session with this engine rather than the agent's own
   * model: only the outside-app door (outsideMcp.ts) passes it, with core
   * OUTSIDE_APP_MODEL. The agent's tools, connectors, memory and approval
   * rules are its own as for any run; no model is called, and the run starts
   * as having read something from outside (TAINT_REASONS.outside), because
   * what the outside app read before it called is not known here.
   */
  engine?: string | null;
}

/**
 * How many bots one task may pass through.
 *
 * A -> B -> A is a loop nothing else here breaks: every hop is a legitimate
 * handoff and the only thing that eventually intervenes is a budget cap, after
 * the money is spent. Four is more than any real task needs.
 */
const MAX_HANDOFF_DEPTH = 4;

/**
 * How many bot replies one human message may set off in a row.
 *
 * THE TWO DEPTHS, AND WHY THEY ARE NOT THE SAME NUMBER
 *
 * `MAX_HANDOFF_DEPTH` above counts hops of `handoff_to_bot`: a task being
 * carried out of this conversation into a private thread, once per hop, with
 * nothing coming back. It lives on the in-memory `ActiveRun` and resets when the
 * daemon restarts, which is survivable because each hop also creates a thread
 * and a run row somebody can see.
 *
 * This one counts something else: bots talking IN a conversation, one message
 * at a time, in a thread a person is watching. It rides on `message.trigger_depth`
 * in the database, because that chain can be interrupted by a restart and must
 * not be handed a fresh allowance when the daemon comes back up. A human's
 * message is 0; a reply to it is 1; a bot addressed by that reply answers at 2.
 *
 * They deliberately do not share a counter. They bound different things, and one
 * merged number would have to be the smaller of the two, which would refuse
 * handoffs that have never been a problem. They DO compose: a handoff carries
 * the sending run's `messageDepth` onto the message it writes, so a bot cannot
 * launder a deep conversation into a fresh one by handing it off.
 *
 * Three is the cap because the thing being bounded is an exchange with no person
 * in it. Human -> Ana -> Ben -> Carol is already three model calls nobody asked
 * for individually; a fourth is a bill, not a conversation. It is low on purpose:
 * the person can always say something, which resets the window and lets the
 * exchange continue.
 */
export const MAX_TRIGGER_DEPTH = 3;

/**
 * How many other runs ONE run may set off.
 *
 * Depth bounds how LONG a chain gets. This bounds how WIDE it gets, and without
 * it the two caps above are worth very little: a bot that calls `handoff_to_bot`
 * five times in one turn has five children, each of which may do the same, and
 * three levels of that is 125 runs from one message with every individual hop
 * inside every other limit. Both engines execute a turn's tool calls with
 * `Promise.all`, so the fan-out is simultaneous rather than sequential and
 * nothing downstream gets a chance to notice it happening.
 *
 * Counted on the `ActiveRun` and taken where each CALL is handled, not where
 * the turn starts -- a counter read at the top of a turn is read once and five
 * parallel calls all pass it. The increment below is synchronous and happens
 * before any await, which is what makes it safe against that parallelism.
 *
 * Three covers delegating a job and asking a colleague about it. A bot that
 * wants a fourth is fanning out rather than working, and the tool result says
 * so in words a model can act on.
 */
export const MAX_DISPATCHES_PER_RUN = 3;


/**
 * What a run's own message says when the model produced no text.
 *
 * Exported and pure because it is policy, not plumbing, and because the case
 * it exists for cannot be reached through the mock engine: the mock always
 * emits a sentence, so the empty-body branch never runs in the harness. A test
 * driven through the mock passed identically with this logic and without it,
 * which is worse than no test. This is the decision itself, tested directly.
 *
 * THE CASE THAT WAS WRONG
 *
 * `ask_human` tells the model to end its turn, so a run that asks a question
 * produces no assistant text and its message arrives empty. Every empty
 * message was stamped `_No reply._` — printed, in a thread that now contains a
 * question the bot has just asked, directly above that question. Read back it
 * says the PERSON did not answer, which is both untrue and impossible: they
 * had not been given the chance yet. It was reported exactly that way: "Bot
 * asked me a question and immediately said I didn't reply so stopped task."
 */
export function completionBody(
  status: RunStatus,
  error: string | null | undefined,
  askedHuman: string | null,
): string {
  if (status === 'cancelled') return '_Stopped._';
  if (status === 'failed') return `_Could not finish: ${inlineLiteral(error ?? 'unknown error')}_`;
  /* `blocked` always carries a reason naming the waiting path -- `classifyStop`
     refuses to mint one without it -- so this never prints a sentence that
     trails off. */
  if (status === 'blocked') return `_${inlineLiteral(error ?? 'Waiting on you.')}_`;
  if (askedHuman) return '_Waiting on your answer — reply in this thread to carry on._';
  return '_No reply._';
}

/**
 * An engine's own words, safe inside the `_..._` above.
 *
 * Error text is full of underscores -- tool names, env vars, file names -- and
 * markdown read the first one as the end of the emphasis. The 400 a provider
 * returns for `browser_back` rendered as "browser-browser**back**…)_": the
 * underscore eaten, the rest of the sentence in the wrong style and a stray `_`
 * at the end, in the one line a person reads to find out what broke.
 */
export function inlineLiteral(text: string): string {
  return text.replace(/[\\`*_[\]<>~|]/g, '\\$&');
}

export class Orchestrator {
  /**
   * Sessions, keyed by (thread, bot) -- see `sessionKey`.
   *
   * The value is a promise, not a session: creating one is async, and two
   * concurrent runs for the same bot on the same thread would otherwise each
   * open their own, leaking one and silently overwriting the thread's stored
   * session id.
   */
  private sessions = new Map<string, Promise<LiveSession>>();
  /**
   * Resolved sessions, for the synchronous paths.
   *
   * Runtime event handlers and `decide` cannot await a promise -- an event
   * arriving while the session is still being created has nowhere to go -- so
   * a session is recorded here the moment it exists.
   */
  private liveSessions = new Map<string, LiveSession>();
  private runs = new Map<Id, ActiveRun>();
  /**
   * Every `execute` still running, finished or not. A run can be settled
   * (`finishRun`) while its `execute` is still unwinding, writing its last
   * step; `shutdown` waits for these, not for `runs`, before saying the
   * workspace's database may close.
   */
  private executing = new Set<Promise<void>>();
  private shuttingDown: Promise<void> | null = null;
  /** runtime requestId -> our approval id, for the currently suspended asks. */
  private pendingAsks = new Map<string, { approvalId: Id; runId: Id; threadId: Id }>();
  /** Letters an agent wrote that wait for a yes with no engine behind them, by approval (`proposeSend`). */
  private letters = new Map<Id, { send: (words: { subject: string; body: string }) => Promise<void>; no?: () => void; busy: boolean }>();
  private stopping = false;
  /**
   * Who decides whether one bot may address another.
   *
   * Injected after construction rather than taken in the constructor, because
   * the dispatcher needs `startRun` and would otherwise be a cycle. Null until
   * it is attached, and `ask_teammate` is simply not offered in that state --
   * a daemon wired without one is less capable, not broken.
   */
  private dispatcher: TeammateDispatcher | null = null;
  /** The clock that rings (alarms.ts). Made after this, which its follow-ups start. */
  private alarms: Alarms | null = null;

  /** Who may read what came from Gmail and the like (careful.ts). */
  private readonly careful: Careful;
  private unwatchCareful: (() => void) | null = null;

  constructor(
    private store: Store,
    private runtime: AgentRuntime,
    private bus: EventBus,
    private connectors: ConnectorManager,
    private opts: {
      workDir: string;
      /**
       * Folders an agent's read_local_file never reads: the app's own data --
       * its database, vault and other agents' working copies (localFiles.ts).
       * The agent's own working folder inside it is still its own.
       */
      protectedDirs?: string[];
      /** What a file on the computer said before an agent saved over it. Without it, agents can't save there. */
      fileVersions?: FileVersions;
      /** The person's home folder, for read_local_file's "Documents/…". Tests give their own; else the real one. */
      home?: string;
      /**
       * Repositories and their worktrees.
       *
       * Optional: a daemon without one simply never offers `shell`, which is
       * the correct behaviour for every bot that is not bound to a repo and
       * the only behaviour available to a test harness that has no git.
       */
      repos?: RepoManager;
      /**
       * The secret store, for one thing here: lending a connected GitHub
       * account's token to a repository a bot asked for (request_repo_binding).
       * Absent: that tool is not offered.
       */
      vault?: SecretVault;
      /**
       * Where this workspace's attachment content lives.
       *
       * Optional so a test harness that never attaches anything does not have
       * to supply one; absent simply means an image cannot be read, which is
       * reported rather than crashed on.
       */
      attachmentDir?: string;
      /**
       * How media a connector returns is downloaded (mediaCapture.ts). Tests
       * set `allowPrivate` to reach a local server; nothing else should.
       */
      mediaDownload?: DownloadOptions;
      /**
       * The Gateway search the built-in `web_search` uses, read at the start of
       * each run because the engine can change between runs. Absent or null:
       * bots search in their own browser.
       */
      webSearch?: () => MaybePromise<{ url: string; apiKey: string } | null>;
      /**
       * What else the browser server is told at the start of a run: the
       * person's own search keys and the human-check socket (humanCheck.ts).
       */
      browserEnv?: () => MaybePromise<Record<string, string>>;
      /**
       * The person's own memory (`me/memory.db`), shared by every workspace on
       * this install. Absent: no user-scope section and no user recall.
       */
      userMemory?: MemoryRepo | null;
      /**
       * The headless browser that prints documents, designs and decks to PDF
       * and PNG. Shared by every workspace, and absent in tests, where the
       * delivery tools post what needs no browser and say so.
       */
      renderer?: Renderer | null;
      /** This computer's printers. Absent: no way to print, and no tool that says there is. */
      printing?: Printing;
      /**
       * The live browser view (E8.1). Used here for one thing: a picture of a
       * bot's browser after each step that acted on it, for the timeline.
       */
      liveBrowser?: LiveBrowserHub | null;
      /**
       * Saved logins (logins.ts), one list for the daemon. With a live browser
       * hub, every agent gets list_logins, request_login and fill_login.
       */
      logins?: LoginVault | null;
      /**
       * Saved keys, cards and bank accounts (credentials.ts). Every agent gets
       * list_secrets and request_secret; with a live browser hub, the payment
       * tools too. Granted keys go into its commands' and connectors' environment.
       */
      credentials?: CredentialVault | null;
      /** The owner's own Mail and Calendar, for an agent they let in. `mine`: whether the owner started this run. */
      ownApps?: (OwnApps & { mine: (startedBy: string | null) => boolean }) | null;
      /** What this computer is and how busy it is (basicTools.ts). Without it, what Node can say. */
      computer?: ThisComputer;
      /** The terminal panel's Bots tab: each `shell` command streams there as it runs. */
      terminal?: TerminalHub | null;
      /**
       * Where a bot's `create_trigger` makes triggers, read when a session
       * starts. Absent or null: the trigger tools are not offered.
       */
      triggerTools?: () => TriggerToolHost | null;
      /**
       * Run a routine now, attended, as `startedBy` -- the scheduler's `run`,
       * for a bot's `run_routine`. Absent: that tool is not offered.
       */
      runRoutine?: (routineId: Id, startedBy: string | null) => Promise<{ runId: Id }>;
      /**
       * Undo for files (checkpoints.ts): the working copy is snapshotted before
       * a run's first `shell`, `edit_file` or `write_file`, and again when it
       * ends. Absent: no Undo, and every tool runs exactly as before.
       */
      checkpoints?: Checkpoints | null;
    },
  ) {
    this.careful = new Careful(store);
    this.unwatchCareful = (runtime as { watchCareful?: (apps: (id: Id) => readonly string[]) => () => void }).watchCareful?.((id) => this.careful.apps(id)) ?? null;
  }

  /** Wire in the dispatcher. See the field. */
  attachAlarms(alarms: Alarms): void {
    this.alarms = alarms;
  }

  attachDispatcher(dispatcher: TeammateDispatcher): void {
    this.dispatcher = dispatcher;
  }

  /* ================================================================ */
  /* Public API                                                        */
  /* ================================================================ */

  /**
   * Post a bot message and run the agent into it.
   * Returns as soon as the run is registered; the work continues in the
   * background and reaches the client as events.
   */
  /**
   * Throws what `startRun` would refuse for this (thread, bot) before it
   * writes anything: the agent or thread archived, the agent already working
   * in this thread, its budget spent. For a caller that must stop something
   * else first only when the new run can really start (`message.reassign`:
   * switching to an agent that cannot answer must not leave the message with
   * nobody). `ignoring`: runs the caller is about to stop, which do not count
   * as "already working".
   */
  assertCanStart(threadId: Id, botId: Id, ignoring: readonly Id[] = []): void {
    const thread = this.store.threads.require(threadId);
    const bot = this.store.bots.require(botId);
    this.checkCanStart(thread, bot, new Set(ignoring));
  }

  /** The active runs that are parts of this run's team answer (their message's `partOf` is its message). */
  partsOf(runId: Id): Id[] {
    const lead = this.runs.get(runId) ?? null;
    const messageId = lead?.messageId ?? this.store.runs.get(runId)?.messageId;
    if (!messageId) return [];
    return [...this.runs.values()]
      .filter((r) => r.runId !== runId && this.store.messages.get(r.messageId)?.partOf === messageId)
      .map((r) => r.runId);
  }

  private checkCanStart(thread: Thread, bot: Bot, ignoring: ReadonlySet<Id> = new Set()): void {
    if (bot.archived) {
      throw new ProtocolError(ErrorCodes.CONFLICT, `${bot.name} is archived.`);
    }

    if (thread.status === 'archived') {
      throw new ProtocolError(ErrorCodes.CONFLICT, 'This thread is archived.');
    }

    // One run at a time per (thread, BOT). A bot is a colleague, not a thread
    // pool: two runs sharing one session interleave their output into each
    // other's messages and misattribute every token.
    //
    // Per thread was too strong, and was what stopped `#general` ever holding a
    // conversation: two different bots answering in one channel share nothing at
    // all -- separate sessions, separate messages, separate token accounts -- so
    // there was nothing for them to corrupt. The real invariant the sentence
    // above describes is one run per session, and a session is a pair.
    for (const live of this.runs.values()) {
      if (live.threadId === thread.id && live.botId === bot.id && !ignoring.has(live.runId)) {
        throw new ProtocolError(
          ErrorCodes.CONFLICT,
          `${bot.name} is still working on the previous message in this thread.`,
        );
      }
    }

    if (bot.paused) throw new ProtocolError(ErrorCodes.CONFLICT, `${bot.name} is paused. Resume it on its page in Agents.`);

    // Budget check before anything is spent. Pausing is better than a surprise.
    const presence = this.store.presence().find((p) => p.botId === bot.id);
    if (presence?.budgetPaused) {
      throw new ProtocolError(
        ErrorCodes.BUDGET_EXCEEDED,
        `${bot.name} has reached its monthly budget of $${bot.budgetUsd.toFixed(2)}. ` +
          `Raise or clear the cap in the agent's settings to continue.`,
      );
    }

    /* The workspace it belongs to can only narrow: who works in it, its budget, its folder (core space.ts). */
    const space = spaceFor(this.store, thread.id, bot.id);
    const refused = spaceRefusal(space, bot, isOutsideAgentModel(botRuntime(bot)));
    if (refused) throw new ProtocolError(space.budgetUsd > 0 && space.spentUsd >= space.budgetUsd ? ErrorCodes.BUDGET_EXCEEDED : ErrorCodes.CONFLICT, refused);
  }

  async startRun(input: StartRunInput): Promise<{ runId: Id; messageId: Id }> {
    // Its workspace is being closed or deleted (shutdown): nothing new starts in it.
    if (this.stopping) throw new ProtocolError(ErrorCodes.CONFLICT, 'This workspace is closing.');
    const thread = this.store.threads.require(input.threadId);
    const bot = this.store.bots.require(input.botId);
    this.checkCanStart(thread, bot);
    /* A job stays with the workspace it was started in, even if who works where changes later. */
    if (this.store.spaces.put(thread.id, spaceFor(this.store, thread.id, bot.id).id)) this.bus.emit('spaces.updated', {});

    // A replay changes what the bot is told; outside a Dry Run that would be a
    // real run on words nobody saved.
    if (input.replay && !input.dryRun) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A replay only runs as a Dry Run.');
    }

    // One above the message that caused this run, so a chain of bots addressing
    // each other counts up towards MAX_TRIGGER_DEPTH. No trigger means nobody
    // was answered -- a routine, a resume -- and `startDepth` says where those
    // begin.
    const messageDepth = input.trigger ? input.trigger.depth + 1 : (input.startDepth ?? 0);

    const botMessage = this.store.messages.create({
      threadId: thread.id,
      authorKind: 'bot',
      authorId: bot.id,
      bodyMd: '',
      parentId: input.trigger?.messageId ?? null,
      triggerDepth: messageDepth,
      ...(input.partOf ? { partOf: input.partOf } : {}),
      ...(input.handoffFromBotId ? { handoffFromBotId: input.handoffFromBotId } : {}),
    });
    this.bus.emit('message.created', { message: botMessage });

    const client =
      input.client !== undefined ? input.client : billToFor(bot, this.store.workspace.get());
    const run = this.store.runs.create({
      messageId: botMessage.id,
      threadId: thread.id,
      botId: bot.id,
      prompt: input.prompt,
      routineId: input.routineId ?? null,
      initiator: input.initiator ?? 'person',
      startedBy: input.startedBy ?? null,
      client,
      effort: input.effort ?? bot.thinkingDefault ?? DEFAULT_EFFORT,
      workflowRunId: input.workflowRunId ?? null,
      dryRun: input.dryRun ?? false,
    });
    this.bus.emit('run.updated', { run });
    this.emitPresence();

    let settle!: (err?: Error) => void;
    const done = new Promise<void>((resolve) => {
      settle = () => resolve();
    });

    const active: ActiveRun = {
      runId: run.id,
      threadId: thread.id,
      botId: bot.id,
      messageId: botMessage.id,
      startedBy: input.startedBy ?? null,
      effort: run.effort ?? DEFAULT_EFFORT,
      thinking: null,
      done,
      settle,
      openToolSteps: new Map(),
      askedHuman: null,
      askChoices: [],
      told: 0,
      unattended: input.unattended ?? false,
      happened: input.happened ?? null,
      approvalPolicy: input.approvalPolicy ?? null,
      initiator: input.initiator ?? 'person',
      handoffDepth: input.handoffDepth ?? 0,
      messageDepth,
      dispatchesStarted: 0,
      cancelled: false,
      stop: new AbortController(),
      client,
      dryRun: input.dryRun ?? false,
      replay: input.replay ?? null,
      ownCopy: !(input.unattended ?? false) && this.handed.delete(thread.id),
      granted: new Map(),
      simulatedResults: new Set(),
      media: captureMemory(),
      asked: new Set(),
      toolsChanged: false,
      gained: [],
      askedForScreen: !(input.unattended ?? false) && (input.initiator ?? 'person') === 'person' && asksForScreen(input.prompt),
      taint: input.engine ? TAINT_REASONS.outside : initialTaint(input.initiator ?? 'person'),
      engine: input.engine ?? null,
      way: null,
      waysLeft: [],
      wayStop: null,
      carried: input.carried ?? null,
      parked: false,
    };
    this.runs.set(run.id, active);
    /* The clock for time-to-first-token and the run's total starts here, where the person's wait does (core perf.ts). */
    sampleMemory();
    perf.runStarted(run.id);

    // Fire and forget. Every failure path inside ends in finishRun. Kept in
    // `executing` until it has unwound, so shutdown can wait for it.
    const executing: Promise<void> = this.execute(active, thread, bot, input)
      .catch((err: unknown) => {
        this.finishRun(active, 'failed', errorMessage(err));
      })
      .finally(() => this.executing.delete(executing));
    this.executing.add(executing);

    return { runId: run.id, messageId: botMessage.id };
  }

  /**
   * Resolve an approval a human just answered.
   *
   * `by` is who answered, from the socket the answer came in on. On a server
   * several people use, only the person who started the run may approve it;
   * anyone may deny. Absent means a caller inside this process (a test), which
   * is neither attributed nor refused.
   *
   * `via` says the answer came from somewhere other than a window: a paired
   * phone (relay/service.ts) or the paired Telegram chat (relay/telegram.ts),
   * which is recorded so the trail reads "Approved from iPhone · Safari" or
   * "from Telegram". Neither can ever send more than `approve_once` or `deny`;
   * "approve for this session" is refused here as well as there.
   */
  async decideApproval(
    approvalId: Id,
    decision: 'approve_once' | 'approve_for_session' | 'deny',
    feedback?: string,
    by?: Caller,
    via?: { kind: 'phone' | 'telegram'; label: string },
    /** A trigger card's "Approve and turn it on". Recorded on the row; ignored elsewhere. */
    choice: 'turn_on' | null = null,
    /** The words the person changed on the card (core approvalEdit.ts). */
    edited: EditedWords | null = null,
  ): Promise<void> {
    /*
     * Consent is an allowlist, not "anything that is not the word deny".
     *
     * This was `decision === 'deny' ? 'denied' : 'granted'`, and the socket
     * does no runtime validation of params -- the types are erased. So a
     * client that sent `decision: 'denied'`, `'reject'`, `''` or `undefined`
     * did not get an error and did not get a denial: it silently GRANTED the
     * write and released the suspended tool call. Every value that is not
     * exactly the one spelling fell open, which is the wrong direction for the
     * one gate this product exists to provide.
     *
     * Checked here rather than in rpc.ts because this is the only function
     * that can grant, so it is the only place the check cannot be routed
     * around.
     */
    if (
      decision !== 'approve_once' &&
      decision !== 'approve_for_session' &&
      decision !== 'deny'
    ) {
      throw new ProtocolError(
        ErrorCodes.BAD_REQUEST,
        `Unknown decision ${JSON.stringify(decision)}. ` +
          'Use approve_once, approve_for_session or deny.',
      );
    }

    if (via && decision === 'approve_for_session') {
      throw new ProtocolError(ErrorCodes.FORBIDDEN, '"Approve for this session" is only on the computer.');
    }

    const approval = this.store.approvals.require(approvalId);
    if (approval.state !== 'pending') {
      throw new ProtocolError(ErrorCodes.CONFLICT, 'That approval has already been decided.');
    }
    /* A payment -- a wallet's, or a saved card filled at a checkout -- is a yes for this one, never more. */
    if (approval.kind === 'payment' && decision === 'approve_for_session') {
      throw new ProtocolError(ErrorCodes.FORBIDDEN, 'A payment is approved one at a time. There is no "always" for it.');
    }

    /*
     * Only the person who started the run may say yes (Brandon, 2026-09-29).
     *
     * Enforced here, in the one function that can grant, and not in the window:
     * a greyed-out button is a courtesy, and any client can send the frame. The
     * starter is read from the RUN, which the daemon wrote when the message
     * arrived, not from the card, so nothing a client sends can name itself the
     * starter. Denying is never refused -- the safe answer must stay easy.
     */
    if (by && decision !== 'deny') {
      const run = this.store.runs.get(approval.runId);
      const refusal = approveRefusal(run ? (run.startedBy ?? null) : (approval.startedBy ?? null), by);
      if (refusal) throw new ProtocolError(ErrorCodes.FORBIDDEN, refusal);
    }

    const edits = edited && decision !== 'deny' ? this.editsFor(approval, edited) : null;
    /* A standing yes is for the request as it was asked. Words written by hand are for this one. */
    if (edits && decision === 'approve_for_session') throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A request you changed is approved once.');

    /*
     * A card can wait for days, and its words can be changed on it, so the
     * workspace's rules are asked once more, about what would really be done.
     * The card stays: the rule can be changed, or the answer can be no.
     */
    if (decision !== 'deny') {
      const kept = allOfDetail(approval.detailJson);
      const said = this.ruleOver(approval.botId, approval.threadId, {
        kind: approval.kind,
        target: approval.target,
        detail: approval.detail,
        server: typeof kept.server === 'string' ? kept.server : null,
        args: edits ? withEdits(kept.args, edits.args) : kept.args,
      });
      if (said.say === 'refuse') throw new ProtocolError(ErrorCodes.CONFLICT, said.why);
    }

    /*
     * A letter goes before the yes is written down: if the mail server refuses
     * it, the card is still there, with the reason, and nothing says it went.
     */
    const letter = this.letters.get(approvalId);
    if (letter) {
      if (letter.busy) throw new ProtocolError(ErrorCodes.CONFLICT, 'It is on its way.');
      if (decision !== 'deny') {
        const args = withEdits(allOfDetail(approval.detailJson).args, edits?.args ?? {}) as { subject?: string; body?: string };
        letter.busy = true;
        try {
          await letter.send({ subject: String(args.subject ?? ''), body: String(args.body ?? '') });
        } finally {
          letter.busy = false;
        }
      } else letter.no?.();
      this.letters.delete(approvalId);
    }

    /*
     * A request that outlived a restart (keptApproval.ts). A yes starts a new
     * run, so whether one can start is asked BEFORE the yes is written down:
     * refused here, the card is still there to answer again.
     */
    const kept = this.keptRunFor(approval);
    if (kept && decision !== 'deny') {
      this.checkCanStart(this.store.threads.require(approval.threadId), this.store.bots.require(approval.botId));
    }

    // The approval row records both halves of the pair, which is what lets a
    // decision reach the right session now that a thread can hold several.
    const live = this.liveSessions.get(sessionKey(approval.threadId, approval.botId));
    const rule =
      decision === 'approve_for_session'
        ? rememberRuleFor(approval.kind, approval.target, approval.detailJson)
        : null;

    const updated = this.store.approvals.decide(
      approvalId,
      decision === 'approve_once' || decision === 'approve_for_session' ? 'granted' : 'denied',
      'person',
      rule,
      by?.name ?? null,
      via ?? null,
    );
    if (edits) this.keepEdits(approval, edits);
    this.pendingAsks.delete(approval.requestId);
    /*
     * The answer is feedback on the bot's work (bots that learn, phase 1).
     * Here, in the one function every answer goes through -- the window and a
     * paired phone alike -- so neither can skip it. A yes is the call sent
     * exactly as drafted, unless the person changed its words on the card.
     */
    const reason = feedback?.trim() ?? '';
    try {
      this.feedback?.record(
        decision === 'deny'
          ? { kind: reason ? 'deny_reason' : 'deny', botId: approval.botId, runId: approval.runId, ...(reason ? { text: reason } : {}) }
          : edits
            ? { kind: 'edit', botId: approval.botId, runId: approval.runId, before: Object.keys(edits.args).map((k) => String((edits.was as Record<string, unknown>)[k] ?? '')).join('\n'), after: Object.values(edits.args).join('\n') }
            : { kind: 'sent_unedited', botId: approval.botId, runId: approval.runId, text: approval.intention },
      );
    } catch (err) {
      log().warn('orchestrator', 'could not record the answer to an approval as feedback', { err });
    }
    /*
     * Written before the session is told, so the tool's handler -- which runs
     * the moment the engine hears "yes" -- reads the choice that came with it.
     */
    const decided =
      choice && approval.kind === 'trigger' && decision !== 'deny'
        ? this.store.approvals.setChoice(approvalId, choice)
        : updated;
    this.bus.emit('approval.resolved', { approval: decided });
    if (letter) {
      const run = this.store.runs.finish(approval.runId, 'done', null);
      this.bus.emit('run.updated', { run });
      this.emitPresence();
      return;
    }

    if (kept) {
      await this.answerKept(approval, kept, decision !== 'deny', reason, edits?.args ?? null);
      return;
    }

    if (rule && live) live.sessionRules.add(rule);
    /* Desktop: "for this session" is this app, for ten minutes (computer.ts). */
    if (approval.kind === 'computer' && decision === 'approve_for_session') {
      this.computerGrants.set(`${approval.botId}\u0000${approval.target}`, Date.now() + COMPUTER_SESSION_MS);
    }
    /* A checkout fill: its security code is armed by a yes and forgotten by a no; a no lets the page go. */
    if (approval.kind === 'payment' && isCheckoutTarget(approval.target)) {
      this.opts.credentials?.settleCvc(approval.id, decision !== 'deny', { botId: approval.botId, target: approval.target });
      if (decision === 'deny') this.checkoutHolds.release(approval.botId, parseDetail(approval.detailJson).args);
    }
    /* A saved login: "Always for this agent" is kept on the login, for this agent (logins.ts). */
    if (approval.kind === 'login' && decision === 'approve_for_session') {
      this.opts.logins?.allowAgent(loginIdFromTarget(approval.target), approval.botId);
    }
    /* A file on the computer: "Allow this folder for <agent>" is kept, until Settings › Permissions takes it back. */
    if (approval.kind === 'files' && decision === 'approve_for_session') {
      const folder = folderToAllow(approval.target);
      const file = fileToAllow(approval.target);
      if (folder) this.store.folderGrants.allow(approval.botId, folder);
      /* A save: this one file, by name (core localFiles.ts `fileToAllow`). A schedule that keeps a list asks once. */
      else if (file) this.store.folderGrants.set(approval.botId, file, 'save');
      if (folder || file) this.bus.emit('folders.updated', { botId: approval.botId });
    }

    if (!live) {
      // The session died between the ask and the answer -- the daemon
      // restarted, or the run was interrupted. Say so rather than silently
      // dropping the decision.
      this.bus.emit('notice', {
        level: 'warn',
        message:
          'That run is no longer active, so the decision could not be applied. ' +
          'Send the message again to retry.',
      });
      const run = this.store.runs.get(approval.runId);
      if (run && (run.status === 'awaiting_approval' || run.status === 'running')) {
        this.store.runs.finish(run.id, 'failed', 'The run ended before this was approved.');
        this.bus.emit('run.updated', { run: this.store.runs.require(run.id) });
        this.emitPresence();
      }
      return;
    }

    const run = this.store.runs.get(approval.runId);
    if (run && run.status === 'awaiting_approval') {
      const back = this.store.runs.setStatus(run.id, 'running');
      this.bus.emit('run.updated', { run: back });
    }

    // Note what we send the engine: never `approve_for_session`.
    //
    // That decision would make the ENGINE hold a standing approval, and an
    // engine session resumes across daemon restarts -- so the call would stop
    // being offered to us at all, and our own policy could no longer see it,
    // let alone deny it during an unattended run. Standing approvals are ours
    // to keep, in `sessionRules`, where the policy can still overrule them.
    live.session.decide(
      approval.requestId,
      decision === 'deny'
        ? { decision: 'deny', by: 'person', ...(feedback ? { feedback } : {}) }
        : { decision: 'approve_once', by: 'person', ...(edits ? { edits: edits.args } : {}) },
    );
    this.emitPresence();
  }

  /**
   * A letter an agent wrote, put to the person like any other request to send
   * as them: the same row, the same card, the same record. No engine waits on
   * the answer, so `send` is what a yes does.
   */
  proposeSend(input: { botId: Id; threadId: Id; said: string; intention: string; to: string; subject: string; body: string; send: (words: { subject: string; body: string }) => Promise<void> }): Approval {
    const args = { to: input.to, subject: input.subject, body: input.body };
    return this.propose({ ...input, target: 'send_email', irreversible: true, detail: JSON.stringify(args, null, 2), args, edit: editableWords('send_email', args) }, { send: input.send });
  }
  /** The same for a job the person showed once (shown.ts). The service does its steps after a yes, and they can be put back. */
  proposeJob(input: { /** Email, or files. */ mail: boolean; botId: Id; threadId: Id; said: string; intention: string; detail: string; yes: () => Promise<void>; no: () => void }): Approval {
    return this.propose({ ...input, target: 'shown_job', irreversible: false, args: { mail: input.mail }, edit: null }, { send: input.yes, no: input.no });
  }
  /** Work the service did for an agent, on its record like any other. */
  noteJob(input: { botId: Id; threadId: Id; prompt: string; said: string; error: string | null }): void {
    const run = this.saidBy(input.botId, input.threadId, input.said, input.prompt);
    this.bus.emit('run.updated', { run: this.store.runs.finish(run.id, input.error ? 'failed' : 'done', input.error) });
    this.emitPresence();
  }
  private saidBy(botId: Id, threadId: Id, said: string, prompt: string): Run {
    const message = this.store.messages.create({ threadId, authorKind: 'bot', authorId: botId, bodyMd: said, parentId: null, triggerDepth: 0 });
    this.bus.emit('message.created', { message });
    return this.store.runs.create({ messageId: message.id, threadId, botId, prompt, routineId: null, initiator: 'event' });
  }
  private propose(input: { botId: Id; threadId: Id; said: string; intention: string; target: string; irreversible: boolean; detail: string; args: Record<string, unknown>; edit: ReturnType<typeof editableWords> }, then: { send: (words: { subject: string; body: string }) => Promise<void>; no?: () => void }): Approval {
    const { target, args } = input;
    const run = this.store.runs.setStatus(this.saidBy(input.botId, input.threadId, input.said, input.intention).id, 'awaiting_approval');
    this.bus.emit('run.updated', { run });
    const approval = this.store.approvals.create({
      runId: run.id,
      threadId: input.threadId,
      botId: input.botId,
      requestId: newId('apr'),
      initiator: 'event',
      startedBy: null,
      irreversible: input.irreversible,
      kind: 'custom_tool',
      intention: redact(input.intention),
      target,
      detail: redact(input.detail),
      detailJson: JSON.stringify({ kind: 'custom_tool', server: null, target, readOnly: false, canRememberForSession: false, movesMoney: false, publishes: false, fingerprint: null, args, novelty: null, towardAskingLess: null, edit: input.edit }),
    });
    this.letters.set(approval.id, { ...then, busy: false });
    this.bus.emit('approval.requested', { approval });
    this.emitPresence();
    return approval;
  }

  /** What the person's words change in the call, or null when they changed nothing. Refuses where the card never offered it. */
  private editsFor(approval: Approval, edited: EditedWords): { args: Record<string, string>; was: unknown } | null {
    for (const v of [edited.subject, edited.body]) {
      if (v === undefined) continue;
      if (typeof v !== 'string' || v.length > MAX_EDITED) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That is too long to send.');
      if (!v.trim()) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'There is nothing in it to send.');
    }
    const kept = allOfDetail(approval.detailJson);
    const words = kept.edit ? editableWords(approval.target, kept.args) : null;
    if (!words) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Nothing on this one can be changed here. Say not now, and tell the agent what to change.');
    const args = editedArgs(words, kept.args, edited);
    return args ? { args, was: kept.args } : null;
  }

  /** The record says what was really sent: on the approval, and on the call. */
  private keepEdits(approval: Approval, edits: { args: Record<string, string>; was: unknown }): void {
    const now = redactValue(withEdits(edits.was, edits.args));
    const kept = allOfDetail(approval.detailJson);
    this.store.approvals.setDetail(approval.id, JSON.stringify(now, null, 2), JSON.stringify({ ...kept, args: now, editedFrom: edits.was }));
    if (typeof kept.toolCallId === 'string') this.store.toolCalls.setArgs(kept.toolCallId, now);
  }

  /** The run this request belongs to, when nothing is running it any more and it was kept for an answer. */
  private keptRunFor(approval: Approval): Run | null {
    const run = this.store.runs.get(approval.runId);
    if (!run || this.runs.has(run.id) || this.letters.has(approval.id)) return null;
    return this.keepable(run) ? run : null;
  }

  /** Whether a run's one waiting request can be answered after a restart (keptApproval.ts). */
  private keepable(run: Run): boolean {
    /* An Astac agent picks its own run up where it stood, card and all (`carryOn`). Two of them would do the work twice. */
    const bot = this.store.bots.get(run.botId);
    if (!bot || astacProgram(botRuntime(bot))) return false;
    return canOutliveRestart({
      run,
      pending: this.store.approvals.listByRun(run.id).filter((a) => a.state === 'pending'),
      partOfTeamAnswer: Boolean(this.store.messages.get(run.messageId)?.partOf),
      isJob: Boolean(this.store.jobs.forThread(run.threadId)),
      fromOutsideApp: Object.values(this.store.outsideAccess.get(run.botId)?.threads ?? {}).some((ids) => ids.includes(run.threadId)),
    });
  }

  /** The person answered a kept request: a yes carries the work on in a new run, a no ends it. */
  private async answerKept(approval: Approval, run: Run, yes: boolean, reason: string, edits: Record<string, string> | null): Promise<void> {
    const ended = this.store.runs.finish(run.id, yes ? 'done' : 'cancelled', null);
    const body = this.store.messages.get(run.messageId)?.bodyMd.trim() ?? '';
    if (!body || body === KEPT_WAITING) {
      this.bus.emit('message.updated', { message: this.store.messages.setBody(run.messageId, yes ? KEPT_APPROVED : KEPT_DENIED) });
    }
    this.bus.emit('run.updated', { run: ended });
    this.emitPresence();
    if (!yes) return;
    const steps = this.store.steps.listByRun(run.id).map((s) => s.summary);
    await this.startRun({
      threadId: run.threadId,
      botId: run.botId,
      prompt: run.prompt,
      promptForModel: carryOnPrompt({ approval, prompt: run.prompt, steps, note: reason }),
      startedBy: run.startedBy ?? null,
      client: run.client ?? null,
      ...(run.effort ? { effort: run.effort } : {}),
      carried: carriedYes(approval, edits),
    });
  }

  async interrupt(runId: Id): Promise<void> {
    const active = this.runs.get(runId);
    if (!active) {
      /* Kept across a restart: nothing is running, so stopping it is taking its request down. */
      const waiting = this.store.runs.get(runId);
      if (waiting?.status === 'awaiting_approval' && this.keepable(waiting)) {
        for (const a of this.store.approvals.listByRun(runId)) {
          if (a.state === 'pending') this.bus.emit('approval.resolved', { approval: this.store.approvals.decide(a.id, 'expired', 'policy') });
        }
        this.bus.emit('run.updated', { run: this.store.runs.finish(runId, 'cancelled', null) });
        this.emitPresence();
        return;
      }
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That run is not active.');
    }
    // Its teammates' parts of a team answer (agent channels, step 2) go with
    // it: they run in place for this answer only, and nobody would read them.
    const parts = this.partsOf(runId);
    active.cancelled = true;
    active.stop.abort();
    const live = this.liveSessions.get(sessionKey(active.threadId, active.botId));
    // finishRun releases every pending approval this run holds, so interrupt
    // does not need its own copy of that logic -- one terminal path, not two.
    await live?.session.interrupt().catch(() => undefined);
    this.finishRun(active, 'cancelled', null);
    for (const part of parts) {
      if (this.runs.has(part)) await this.interrupt(part).catch(() => undefined);
    }
  }

  /**
   * Fork a failed run and continue from a step rather than from the top.
   *
   * Re-running thirty steps because step twenty-eight passed a bad argument is
   * the fastest way to burn a user's credits and their patience.
   */
  async resumeFromStep(
    runId: Id,
    stepId: Id,
    correction?: string,
    startedBy: string | null = null,
  ): Promise<{ runId: Id }> {
    const original = this.store.runs.require(runId);
    const step = this.store.steps.get(stepId);
    if (!step || step.runId !== runId) {
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That step is not part of this run.');
    }
    if (original.status === 'running' || original.status === 'awaiting_approval') {
      throw new ProtocolError(ErrorCodes.CONFLICT, 'That run is still going. Stop it first.');
    }

    const priorSteps = this.store.steps
      .listByRun(runId)
      .filter((s) => s.ordinal < step.ordinal)
      .map((s) => `${s.ordinal + 1}. ${s.summary}`)
      .join('\n');

    const prompt =
      `You were part-way through this task and it failed at step ${step.ordinal + 1}.\n\n` +
      `**The original request**\n${original.prompt}\n\n` +
      (priorSteps ? `**What you had already done**\n${priorSteps}\n\n` : '') +
      `**Where it failed**\n${step.summary}` +
      (original.error ? `\n${original.error}` : '') +
      (correction ? `\n\n**The person's correction**\n${correction}` : '') +
      `\n\nPick up from that point. Do not redo the steps you already completed.`;

    return this.startRun({
      threadId: original.threadId,
      botId: original.botId,
      prompt: correction ?? `Resume from step ${step.ordinal + 1}`,
      promptForModel: prompt,
      // Whoever pressed Resume is starting something new, and it is theirs.
      startedBy,
      // Still the same piece of work, so still the same client's.
      client: original.client ?? null,
      // And still a rehearsal, if it was one.
      dryRun: original.dryRun ?? false,
    });
  }

  /** Wait for a run to reach a terminal state. Used by tests and the scheduler. */
  async waitFor(runId: Id): Promise<Run> {
    await this.runs.get(runId)?.done;
    return this.store.runs.require(runId);
  }

  /**
   * Wait for several runs, with a deadline, and report what each one did.
   *
   * For `split_work`. `waitFor` above is not enough for three reasons, each of
   * which would be a bug if a caller tried to build this out of it:
   *
   *   1. `ActiveRun.done` ALWAYS RESOLVES AND NEVER REJECTS -- `finishRun` is
   *      the single terminal path for done, failed and cancelled alike, and the
   *      `err` parameter its `settle` takes is ignored. So awaiting it says a
   *      run ENDED, not that it worked. Status has to be read from the row
   *      afterwards, which is the step a caller would forget.
   *   2. There has to be a deadline. A parent blocking on children holds its own
   *      engine turn open, and on the Copilot engine that turn is inside the
   *      SDK's own tool loop, whose timeout we can neither see nor set.
   *   3. A run still going when the deadline passes is NOT cancelled. Its work is
   *      real and lands in its own thread where a person can read it; killing it
   *      to tidy up the parent's turn would throw away something the user can
   *      see. It is reported unfinished and left alone.
   *
   * The summary is the child's own message body -- model-generated text shaped by
   * whatever that child read, which is why `split_work` is in
   * `UNTRUSTED_LOCAL_TOOLS`. See `localToolOutput`.
   */
  async awaitRuns(
    runIds: readonly Id[],
    timeoutMs: number,
  ): Promise<Array<{ runId: Id; status: RunStatus | 'unfinished'; summary: string }>> {
    /*
     * One deadline for the set, not one per run. They were started together, so
     * a timer each would give the last one awaited a full fresh allowance after
     * the others had already spent theirs.
     */
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<'expired'>((resolve) => {
      timer = globalThis.setTimeout(() => resolve('expired'), timeoutMs);
      timer.unref?.();
    });

    try {
      return await Promise.all(
        runIds.map(async (runId) => {
          const live = this.runs.get(runId);
          /* No live entry means it has already finished: `await undefined`
             resolves at once and the row is the authority either way. */
          const outcome = live
            ? await Promise.race([live.done.then(() => 'done' as const), expired])
            : ('done' as const);

          if (outcome === 'expired') {
            return { runId, status: 'unfinished' as const, summary: '' };
          }

          const run = this.store.runs.require(runId);
          const body = this.store.messages.get(run.messageId)?.bodyMd.trim() ?? '';
          return { runId, status: run.status, summary: body || (run.error ?? '') };
        }),
      );
    } finally {
      if (timer) globalThis.clearTimeout(timer);
    }
  }

  /**
   * Stop everything this orchestrator has going, in an order the database
   * survives. The workspace's store is closed by the caller AFTER this
   * resolves, and nothing started here may reach it afterwards.
   *
   *   1. `stopping`: no run starts (`startRun`) and no engine session opens
   *      (`ensureSession`) from here on.
   *   2. Every run in flight is stopped and settled while the store is still
   *      open -- its engine told to stop, its cards released, its row failed
   *      -- so a restart does not show a bot "working" since yesterday.
   *   3. Close every engine session, which stops the processes they hold: an
   *      outside agent, and each agent's browser helper and connectors.
   *   4. Wait for each run's `execute` to unwind (bounded by `graceMs`).
   *      Settling a run does not end the code that was running it; closing
   *      its session ends its turn, and this waits for the rest.
   *
   * It used to do only 3 and then mark rows failed. Runs kept executing after
   * it returned, so their next write hit a closed database; and nothing
   * stopped a run or a session from starting after the sweep, which nothing
   * would then ever close, browser helper and all.
   *
   * Idempotent: a delete and a daemon stop that land together share one.
   */
  shutdown(opts: { graceMs?: number } = {}): Promise<void> {
    this.shuttingDown ??= this.shutdownNow(opts.graceMs ?? 10_000);
    return this.shuttingDown;
  }

  private async shutdownNow(graceMs: number): Promise<void> {
    this.stopping = true;
    const reason = 'The workspace was shut down mid-run.';
    await Promise.all([...this.runs.values()].map((active) => this.stopForShutdown(active, reason)));
    // Closing the sessions is also what ends a turn stuck inside a tool call
    // that never answers: its connector goes, the call fails, the turn ends.
    await this.closeEverySession();
    await settleWithin([...this.executing], graceMs);
    if (this.executing.size > 0) {
      log().warn('orchestrator', 'runs were still unwinding when their workspace closed', { runs: this.executing.size });
    }
    await this.closeEverySession();
    // Rows left active by a run this process never had (one that outlived a
    // restart while waiting on a card) are failed too.
    for (const run of this.store.runs.active()) {
      if (this.keepable(run)) continue;
      this.store.runs.finish(run.id, 'failed', reason);
    }
    this.unwatchCareful?.();
  }

  /**
   * Until none is left: a session that was still being created when this
   * began is in the map (ensureSession registers it before its first await)
   * and is closed once it exists. Nothing adds one once `stopping` is set.
   */
  private async closeEverySession(): Promise<void> {
    while (this.sessions.size > 0 || this.liveSessions.size > 0) {
      for (const key of new Set([...this.sessions.keys(), ...this.liveSessions.keys()])) {
        await this.closeSessionByKey(key);
      }
    }
  }

  /** Stop one run because its workspace is closing: as Stop does, but recorded as a failure with the reason. */
  private async stopForShutdown(active: ActiveRun, reason: string): Promise<void> {
    active.cancelled = true;
    active.stop.abort();
    /* Decided before the engine is told to stop, which is what would take the request down. */
    active.parked = !active.engine && this.keepable(this.store.runs.require(active.runId));
    const live = this.liveSessions.get(sessionKey(active.threadId, active.botId));
    await live?.session.interrupt().catch(() => undefined);
    this.finishRun(active, 'failed', reason);
  }

  /**
   * Close EVERY session on a thread and let go of everything they hold.
   *
   * Sessions are not free: each one holds an engine session, an event
   * subscription, and (with the real engine) a spawned process per configured
   * MCP server. A workspace left open for a week with a session per thread
   * ever opened is a slow leak with a process count attached, so archiving a
   * thread or a bot releases them.
   *
   * Plural since sessions became per (thread, bot): archiving a channel thread
   * that two bots were talking in has to release both, and a version of this
   * that closed only one would leak the other for the life of the process.
   */
  /**
   * Let go of one bot's live session in a thread, keeping its persisted id, so
   * the next run resumes the same engine session with a fresh tool list.
   * Delegation uses it between planning (narrow tools) and doing (all of them).
   */
  async releaseSession(threadId: Id, botId: Id): Promise<void> {
    const key = sessionKey(threadId, botId);
    if (this.sessions.has(key)) await this.closeSessionByKey(key);
  }

  /**
   * Whether this bot has a run in flight in this thread -- the one-run-per-
   * session rule `checkCanStart` enforces. Delegation asks before it starts a
   * job's next run, so it waits for the previous one to end instead of being
   * refused (jobs.ts, `whenFree`).
   */
  isBusy(threadId: Id, botId: Id): boolean {
    for (const live of this.runs.values()) {
      if (live.threadId === threadId && live.botId === botId) return true;
    }
    return false;
  }

  /** Delegated jobs, attached after construction like the dispatcher. See jobs.ts. */
  private jobs: JobHooks | null = null;

  attachJobs(jobs: JobHooks): void {
    this.jobs = jobs;
  }

  /** The workflow runner, attached by the scheduler that owns it. See workflows.ts. */
  private workflows: WorkflowHooks | null = null;

  attachWorkflows(workflows: WorkflowHooks): void {
    this.workflows = workflows;
  }

  /** Desktop control for this workspace (E8.2). See desktop/service.ts. */
  private desktop: DesktopService | null = null;

  /** "For this session" on a desktop approval: bot and app → until when (ms). */
  private readonly computerGrants = new Map<string, number>();
  /**
   * The folders attached to an agent in a conversation -- its working folder
   * and its repository -- by `bot\0thread`: read_local_file reads inside
   * them without asking (localFiles.ts, `filesPolicy`). Set when the run's
   * tools are built.
   */
  private readonly attachedFolders = new Map<string, string[]>();
  /** Agents that filled a saved card or account on a page: their next action on a page asks (`mustAsk`). */
  private readonly filledCheckout = new Set<Id>();
  /** The holds on agents' browsers while checkout cards wait, one per card (checkoutTools.ts). */
  private readonly checkoutHolds = new CheckoutHolds({
    holdPayment: (botId: Id, on: boolean, hold?: string) => this.opts.liveBrowser?.holdPayment(botId, on, hold) ?? Promise.resolve(false),
  });

  attachDesktop(desktop: DesktopService): void {
    this.desktop = desktop;
  }

  /**
   * Where a person's answer to an approval is recorded as feedback (taste.ts):
   * a yes is the draft sent as drafted, a no is a denial with or without a
   * reason. Attached after construction; absent, nothing is recorded.
   */
  private feedback: FeedbackSink | null = null;

  attachFeedback(feedback: FeedbackSink): void {
    this.feedback = feedback;
  }

  /** Agent payments for this workspace (docs/specs/agent-payments.md). Absent: no payment tools, every payment refused. */
  private payments: PaymentService | null = null;

  attachPayments(payments: PaymentService): void {
    this.payments = payments;
  }

  /** The approval that let this run's latest desktop action go ahead, for the audit. */
  private lastComputerApproval(runId: Id): Id | null {
    const granted = this.store.approvals.listByRun(runId).filter((a) => a.kind === 'computer' && a.state === 'granted');
    return granted.at(-1)?.id ?? null;
  }

  async closeSession(threadId: Id): Promise<void> {
    for (const key of [...this.sessions.keys()]) {
      if (threadOfKey(key) === threadId) await this.closeSessionByKey(key);
    }
  }

  /**
   * Close one bot's session on one thread.
   *
   * Used when a bot loses access to a channel: it keeps a live session, with the
   * channel's accumulated transcript inside it, until something takes it away.
   */
  async closeSessionFor(threadId: Id, botId: Id): Promise<void> {
    await this.closeSessionByKey(sessionKey(threadId, botId));
  }

  private async closeSessionByKey(key: string): Promise<void> {
    const pending = this.sessions.get(key);
    this.sessions.delete(key);
    const live = this.liveSessions.get(key) ?? (pending ? await pending.catch(() => null) : null);
    this.liveSessions.delete(key);
    if (!live) return;
    live.unsubscribe();
    live.sessionRules.clear();
    await live.session.close().catch(() => undefined);
  }

  /**
   * How many runs this process currently has in flight.
   *
   * Not the same question as `store.runs.active()`, which counts `running` and
   * `awaiting_approval` — the two states that survive a restart and are
   * therefore the only ones worth persisting as "active". A run is `queued` for
   * the moment between being created and `execute` picking it up, which is
   * brief, in-process, and invisible to that query. Brief is not zero: a
   * provider swap landing in that window would tear down the engine a run is
   * about to ask for. The map knows, so the map is asked.
   */
  get inFlight(): number {
    return this.runs.size;
  }

  /**
   * Release every live session, without touching runs.
   *
   * Distinct from `shutdown()`, which also fails in-flight runs and latches
   * `stopping` — correct at process exit and wrong for a provider swap, where
   * the daemon keeps serving and the caller has already refused to proceed if
   * anything was running. This is the narrow half: let go of the engine's
   * sessions so a new engine can open its own.
   */
  async closeAllSessions(): Promise<void> {
    for (const key of [...this.sessions.keys()]) {
      await this.closeSessionByKey(key);
    }
  }

  /**
   * Release every session belonging to a bot. Used when a bot is archived.
   *
   * Keyed teardown, not `closeSession(threadId)`: in a channel that would take
   * down a colleague's live session as collateral for archiving one bot.
   */
  async closeSessionsForBot(botId: Id): Promise<void> {
    for (const [key, live] of [...this.liveSessions]) {
      if (live.botId === botId) await this.closeSessionByKey(key);
    }
    // A session still being created has no `LiveSession` to inspect yet, so it
    // is matched on the key instead. Without this an archive that lands during
    // the first turn leaves a session nothing will ever close.
    for (const key of [...this.sessions.keys()]) {
      if (key.endsWith(`${KEY_SEP}${botId}`)) await this.closeSessionByKey(key);
    }
  }

  /**
   * Recover from a restart: mark orphaned runs failed, expire dangling
   * approvals. A run that was only waiting for a person's yes is neither: its
   * request stays up, and the answer carries the work on (keptApproval.ts).
   */
  reconcileOnBoot(): void {
    const kept = new Set<Id>();
    const orphans = this.store.runs.active().filter((run) => {
      if (this.runs.has(run.id) || !this.keepable(run)) return true;
      kept.add(run.id);
      this.sayKept(run.messageId);
      return false;
    });
    for (const run of orphans) {
      this.store.runs.finish(
        run.id,
        'failed',
        'The workspace restarted while this run was in flight.',
      );
      const body = this.store.messages.get(run.messageId);
      if (body && !body.bodyMd.trim()) {
        this.store.messages.setBody(
          run.messageId,
          '_This run was interrupted when the workspace restarted. Send the message again to retry._',
        );
      }
    }
    for (const approval of this.store.approvals.listPending()) {
      if (!kept.has(approval.runId)) this.store.approvals.decide(approval.id, 'expired', 'policy');
    }
    if (kept.size > 0) log().info('orchestrator', 'kept requests that were waiting for an answer', { count: kept.size });
    if (orphans.length > 0) {
      log().info('orchestrator', 'recovered interrupted runs from last boot', { count: orphans.length });
    }
  }

  /** Where this workspace keeps its Astac agents' programs. */
  astacPrograms(): string {
    return astacDir(this.opts.attachmentDir ?? this.opts.workDir);
  }

  /** Delete past runs of Astac agents that are older than the person keeps them, or whose agent is gone. */
  sweepPastRuns(now = new Date()): number {
    const here = new Set(this.store.bots.list().filter((b) => !b.archived).flatMap((b) => astacProgram(botRuntime(b)) ?? []));
    astac.pruneDeclined(this.astacPrograms(), here);
    return astac.prunePast(astacDir(this.opts.attachmentDir ?? this.opts.workDir), astacRunsDays(this.store.workspace.get()), now, here);
  }

  /** The runs that are kept: one agent's, each with its receipt, or how many there are in all. */
  pastRuns(botId?: Id): PastRunsView {
    const dir = astacDir(this.opts.attachmentDir ?? this.opts.workDir);
    if (botId === undefined) return { ...astac.sizePast(dir), runs: [] };
    const name = this.programOf(botId);
    if (!name) return { kept: 0, bytes: 0, runs: [] };
    const runs = astac.listPast(dir, name).map(({ threadId, ...r }) => {
      /* The run it was: the conversation's last one that had started by then. A second covers the two clocks reads. */
      const by = Date.parse(r.at) + 1_000;
      const its = this.store.runs.listByThread(threadId).filter((x) => x.botId === botId && Date.parse(x.startedAt) <= by);
      return { ...r, runId: its.sort((a, b) => a.startedAt.localeCompare(b.startedAt)).at(-1)?.id ?? null };
    });
    return { ...astac.sizePast(dir, name), runs };
  }

  clearPastRuns(botId?: Id): PastRunsView {
    const name = botId === undefined ? undefined : this.programOf(botId);
    if (name !== null) astac.clearPast(astacDir(this.opts.attachmentDir ?? this.opts.workDir), name);
    return this.pastRuns(botId);
  }

  private programOf(botId: Id): string | null {
    const bot = this.store.bots.get(botId);
    return bot ? astacProgram(botRuntime(bot)) : null;
  }

  /**
   * Astac runs the last closing cut short, carried on (astacRuns.ts). Called
   * once the workspace is up and its schedules are starting.
   */
  async carryOn(now = new Date()): Promise<Id[]> {
    return carryOnRuns({ store: this.store, bus: this.bus, dir: this.astacPrograms(), start: (input) => this.startRun(input), now });
  }

  /* ================================================================ */
  /* Execution                                                         */
  /* ================================================================ */

  private async execute(
    active: ActiveRun,
    thread: Thread,
    bot: Bot,
    input: StartRunInput,
  ): Promise<void> {
    const run = this.store.runs.setStatus(active.runId, 'running');
    this.bus.emit('run.updated', { run });
    this.emitPresence();

    await this.chooseWay(active, bot);
    const live = await this.openOnWay(thread, bot, active, input.toolAllowlist);
    /*
     * Stopped while its session was opening -- by Stop, or by its workspace
     * closing (shutdown). It is already settled; sending its prompt now would
     * start a turn nobody can see, on a session shutdown may be about to close.
     */
    if (active.cancelled) {
      if (live.currentRunId === active.runId) live.currentRunId = null;
      return;
    }
    perf.runOffered(active.runId, live.offered);

    // An invariant now, not a rule: the map is keyed by the pair, so a session
    // found under (thread, bot) is this bot's by construction. Kept as a cheap
    // assertion because the alternative failure -- one bot answering out of
    // another bot's session, with its prompt and its tools -- is silent.
    if (live.botId !== bot.id) {
      throw new ProtocolError(
        ErrorCodes.INTERNAL,
        'A session was found for the wrong agent. This is a bug; start a new thread.',
      );
    }

    /*
     * The session's taint and the run's are one from here (core taint.ts): a
     * session that read a page earlier makes this run ask, and what this run
     * started from (a teammate's message, an event) is now in the session.
     */
    if (active.taint) this.taintRun(active, active.taint);
    else active.taint = live.taint;

    /* Per turn, not in the system prompt: a session outlives its run, and the next run on it may be real. */
    const instruction = this.promptFor(thread, bot, active, input);
    const recalled = this.withRecall(active.dryRun ? withDryRunNote(instruction) : instruction, thread, bot, active, input, live);
    const back = toolsBackNote(this.toolsBackFor(thread, bot, live));
    const prompt = back ? `${recalled}\n\n${back}` : recalled;
    /* A program reads the message itself, not the notes put around it for a model. */
    const attached = (): { images: RuntimeImage[]; prompt: string } => !active.engine && astacProgram(botRuntime(bot)) ? { images: [], prompt: input.prompt } : this.attachmentsFor(active, input, prompt);
    const { images, prompt: withAttachments } = attached();
    try {
      /* The thinking dial and the agent's routing limits, once for the whole run (modelRouting.ts). */
      let turn = active.engine ? undefined : await this.turnOptions(bot, active);
      let liveNow = live;
      await live.session.send(this.withEarlier(withAttachments, thread, bot, active, input, live), images, turn);
      /*
       * The plan behind it had run out, before anything was done: the next way
       * to pay takes the same turn. Bounded by the ways there are.
       */
      while (active.wayStop && !active.cancelled) {
        const next = await this.nextWay(active);
        if (!next) return;
        liveNow = await this.openOnWay(thread, bot, active, input.toolAllowlist);
        if (active.cancelled) return;
        if (liveNow.taint) this.taintRun(active, liveNow.taint);
        turn = await this.turnOptions(bot, active);
        const again = attached();
        await liveNow.session.send(this.withEarlier(again.prompt, thread, bot, active, input, liveNow), again.images, turn);
      }
      /*
       * A setup card's yes (a repository, connector writes, the screen) changed
       * what this run can do. The session keeps the tools it opened with, so it
       * is reopened -- same engine session, same conversation, new tools -- and
       * the run carries on by itself. Bounded: three needs, three reopenings.
       */
      for (let i = 0; i < 3 && active.toolsChanged && !active.cancelled; i += 1) {
        active.toolsChanged = false;
        /* Another run took this session (a channel bot answering twice): its tools are not ours to swap mid-run. The yes holds for the next message. */
        const held = this.liveSessions.get(sessionKey(thread.id, bot.id));
        if (held && held.currentRunId !== null && held.currentRunId !== active.runId) {
          log().info('orchestrator', 'a setup yes could not reopen a shared session; it applies next run', { runId: active.runId });
          break;
        }
        const fresh = this.store.bots.get(bot.id) ?? bot;
        liveNow = await this.ensureSession(thread, fresh, active, input.toolAllowlist);
        log().info('orchestrator', 'a setup card changed the run’s tools; continuing with them', { runId: active.runId });
        await liveNow.session.send(continueNote(liveNow.capability, active.gained), [], turn);
      }
      /*
       * One corrective turn per run when the reply is wrong about its own
       * access, either way (selfCheck.ts): "no access" to tools it has, a
       * blocker the summary says is not there, or an access it was not given.
       */
      const reply = this.store.messages.get(active.messageId)?.bodyMd ?? '';
      const shellRefused = this.store.approvals
        .listByRun(active.runId)
        .some((a) => a.kind === 'shell' && a.state !== 'granted');
      const askedForRepo = [...active.asked].some((k) => k.startsWith('repo:'));
      const note = active.cancelled ? null : selfCheckFor(reply, liveNow.toolNames, liveNow.capability, { shellRefused, askedForRepo });
      if (note) {
        log().info('orchestrator', 'reply was wrong about its own access; asking again', { runId: active.runId, kind: note.kind });
        await liveNow.session.send(note.text, [], turn);
      }
      if (!active.cancelled) this.finishRun(active, 'done', null);
    } catch (err) {
      if (!active.cancelled) this.finishRun(active, 'failed', errorMessage(err));
    }
  }

  /**
   * What the model is actually sent.
   *
   * In a DM this is the instruction and nothing else, exactly as before: the
   * thread has one bot, its engine session is persisted and resumed, and the
   * engine already holds the history. Prepending a transcript there would be
   * paying twice for the same conversation.
   *
   * In a CHANNEL it is the instruction followed by the recent messages. A bot
   * addressed in a channel may never have held a session on that thread -- and
   * even when it has, every word its colleagues and the person said went
   * through somebody else's session and is invisible to it. Without this, "what
   * do you two think" reaches two bots that cannot see the thing they are being
   * asked about.
   *
   * The instruction goes FIRST and the transcript after it, so the task is not
   * buried under context and so the first line of the prompt is still the thing
   * being asked.
   *
   * ONLY WHAT THIS BOT HAS NOT ALREADY BEEN SENT
   *
   * The first version of this sent the whole recent transcript on every turn,
   * and that is quadratic rather than linear. A prompt does not replace the
   * engine session's message array, it is APPENDED to it, and the whole array
   * goes back over the wire on the next call. A session survives between runs in
   * `liveSessions`, so turn N carried N overlapping copies of the same
   * conversation: twenty turns of a 2k-token transcript is ~40k tokens of
   * repetition in one request, and still growing. The reasoning already written
   * above for DMs -- that paying twice for the same conversation is the thing
   * this must not do -- applies just as much to a bot on its second turn in a
   * channel.
   *
   * So the window starts at this bot's own last run in this thread. That run's
   * prompt was built at the moment its message row was created, so everything up
   * to that row was sent to it and everything after it was not. Deriving the
   * mark from the run table rather than remembering it in memory is what makes
   * it survive a restart: a resumed session holds what it was sent before the
   * daemon stopped, and this finds the same boundary again.
   *
   * HOW THIS WAS CHECKED, since the mock engine has no message array to inspect
   * and therefore cannot show the growth at all. The mock does have one usable
   * property: it runs a read-only tool whenever the word "search" appears
   * ANYWHERE in what it is sent. A test puts that word in an early message, runs
   * the same bot again later, and asserts the second run makes no such call --
   * which is only true if the early message was left out of the second prompt.
   * That pins the boundary. The size claim itself is arithmetic on what is sent,
   * not something any test here observes.
   */
  /**
   * What this turn's attachments become: text in the prompt, images on the side.
   *
   * THE SPLIT, AND WHY IT IS HERE
   *
   * A text file has a lossless representation inside a prompt — fenced, named
   * — so folding it in at this layer makes it work on every engine, including
   * the ones with no multimodal support at all. An image has no such
   * representation, so it travels as itself and an engine is allowed to refuse
   * it. Doing the split anywhere else would mean each adapter reimplementing
   * the text half, and getting the fencing wrong in four places.
   *
   * WHEN THE ENGINE CANNOT SEE THEM
   *
   * The person is told, in the thread, before the answer arrives. The
   * alternative is an answer that confidently ignores the screenshot somebody
   * attached, which neither they nor the bot can tell apart from an answer
   * about it.
   *
   * Nothing here can fail the run. A file missing from disk costs its content,
   * and that is said in the prompt rather than thrown: a turn that dies because
   * one attachment was unreadable loses the whole question.
   */
  private attachmentsFor(
    active: ActiveRun,
    input: StartRunInput,
    prompt: string,
  ): { prompt: string; images: RuntimeImage[] } {
    const messageId = input.trigger?.messageId;
    if (!messageId) return { prompt, images: [] };

    const attachments = this.store.attachments.listByMessage(messageId);
    if (attachments.length === 0) return { prompt, images: [] };

    const dir = this.opts.attachmentDir;
    const texts: TextAttachment[] = [];
    const images: RuntimeImage[] = [];
    const unreadable: string[] = [];

    for (const a of attachments) {
      const data = dir ? readAttachment(dir, a.sha256) : null;
      if (!data) {
        unreadable.push(a.name);
        continue;
      }
      if (a.kind === 'text') {
        texts.push({ name: a.name, mediaType: a.mediaType, text: data.toString('utf8') });
      } else {
        images.push({ name: a.name, mediaType: a.mediaType, data });
      }
    }

    const canSeeImages = this.capabilitiesOf(this.store.bots.get(active.botId), active).images;
    if (images.length > 0 && !canSeeImages) {
      // In the thread, not only in a log. The person is about to read an answer
      // and needs to know it was written without looking at their picture.
      const names = images.map((i) => i.name).join(', ');
      const notice = this.store.messages.create({
        threadId: active.threadId,
        authorKind: 'system',
        authorId: 'system',
        bodyMd:
          `This agent's engine cannot look at images, so ${names} ` +
          `${images.length === 1 ? 'was' : 'were'} not sent with your message. ` +
          `Its answer is written without ${images.length === 1 ? 'it' : 'them'}.`,
        parentId: messageId,
      });
      this.bus.emit('message.created', { message: notice });
    }

    let text = withAttachedText(prompt, texts);
    if (unreadable.length > 0) {
      // Said to the MODEL as well as being a gap: a bot told a file could not
      // be read can say so, where a bot told nothing answers as if it were empty.
      text += `\n\n_(Could not read: ${unreadable.join(', ')}.)_`;
    }
    return { prompt: text, images: canSeeImages ? images : [] };
  }

  /**
   * What the thinking dial asks of the engine for one turn. Nothing on an
   * engine that picks its own model (Copilot): the dial is not offered there.
   */
  private async turnOptions(bot: Bot, active: ActiveRun): Promise<TurnOptions | undefined> {
    const { effort, way } = active;
    /*
     * The routing limits: the workspace's, tightened by the agent's. None at
     * all is today's behaviour, and costs nothing -- the catalogue is only
     * asked for when there is a limit to price against.
     */
    const limits = effectiveConstraints(this.store.workspace.get().modelRouting ?? null, bot.routing?.constraints ?? null);
    if (allowsNothing(limits)) {
      throw new Error(
        `${bot.name}'s allowed models and the workspace's have nothing in common, so no model may answer. Widen one of them in the agent's settings or in Settings › Advanced › Model routing.`,
      );
    }
    const engine = way?.engine ?? this.runtime.engine;
    const route = limits ? callRouteFor(limits, await this.runtime.models().catch(() => []), engine) : null;
    const model = way ? way.model : engineModel(bot);
    if (!this.capabilitiesOf(bot, active).effort) {
      /* Copilot: one model per session, the agent's Main. Checked here, because the engine takes no limits of its own. */
      if (limits && way?.model !== OWN_CHOICE && !isAllowed(model, limits)) {
        throw new Error(`${prettyModelName(model)} is not on ${bot.name}'s allowed list. Pick another model in the agent's settings.`);
      }
      return undefined;
    }
    return {
      /* One pick for everything it does, when the plans chose; the agent's Fast, Main and Thorough otherwise. */
      model: way ? way.model : modelForEffort(bot.modelPolicy, effort),
      reasoning: wantsReasoning(effort),
      ...(route ? { route } : {}),
    };
  }

  /** For an outside agent: its project, and a way to run its sign-in in the app's own terminal panel. */
  private outsideAgentExtras(bot: Bot, threadId: Id, cwd: string): Pick<StartSessionSpec, 'project' | 'openTerminal'> {
    const project = outsideAgentProject(bot, this.store);
    if (!project) return {};
    const hub = this.opts.terminal;
    return {
      project,
      ...(hub
        ? {
            openTerminal: async (command: string, args: readonly string[], title: string) => {
              if (!hub.available()) return false;
              const t = hub.open({ cwd, title, botId: bot.id, threadId, signIn: true });
              hub.input(t.terminalId, `${terminalLine(command, args)}\r`);
              return true;
            },
          }
        : {}),
    };
  }

  /** The Undo snapshot an engine may take before a turn, when the run has a working copy to snapshot. */
  private beforeChangeFor(worktree: { path: string } | null, current: () => ActiveRun): { beforeChange?: () => Promise<unknown> } {
    const checkpoints = this.opts.checkpoints;
    if (!worktree) return {};
    const path = worktree.path;
    return {
      beforeChange: async () => {
        /* A .env file may be newer than the session. */
        rememberProjectSecrets(path);
        return checkpoints?.begin(current().runId, path);
      },
    };
  }

  /** What this agent's engine can be handed: an outside agent's, or the daemon's (runtime multiplex.ts). */
  private capabilitiesOf(bot: Bot | undefined, active: ActiveRun): RuntimeCapabilities {
    return (bot && this.runtime.capabilitiesFor?.(active.way?.engineModel ?? engineModel(bot))) || this.runtime.capabilities;
  }

  /* ---------------- which plan pays ---------------- */

  /** The person's plans, when this daemon has them (RuntimeHost.plans). */
  private get plans(): ModelsService | null {
    return (this.runtime as { plans?: ModelsService | null }).plans ?? null;
  }

  /**
   * What runs this agent now: worked out once, before anything else looks at
   * the agent, so every later decision (its tools, its project, its approval
   * cards) is made for the program or engine that will really do the work.
   */
  private async chooseWay(active: ActiveRun, bot: Bot): Promise<void> {
    /* Who can make a picture or a video now, for what the tools say about it (makeMedia/tools.ts). */
    if (this.plans) await this.plans.making.look();
    /* Gmail and the like are read only by an AI that may (careful.ts): one this agent has, before the one it would use otherwise. */
    for (const id of this.careful.tidy()) this.bus.emit('memory.changed', { scope: 'bot', scopeId: id });
    const read = this.careful.apps(active.threadId);
    const has = bot.connectorIds.some((id) => isCarefulApp(this.store.connectors.get(id)?.kind ?? ''));
    if (!active.engine && this.plans) {
      const alone = active.unattended;
      let found = await this.plans.waysForBot(bot, { alone, careful: has || read.length > 0 });
      /* Nothing of that kind, and nothing read yet: it works as it always does, without those apps. */
      if (found && !found.ways.length && !read.length && has) found = await this.plans.waysForBot(bot, { alone });
      if (found) {
        const [first, ...rest] = found.ways;
        if (!first) throw new Error(read.length ? carefulRefusal(carefulNames(read), bot.name) : found.none);
        active.way = first;
        active.waysLeft = rest;
      }
    }
    if (read.length && !this.mayRead(active, bot)) throw new Error(carefulRefusal(carefulNames(read), bot.name));
  }

  /** Whether what runs this turn may read Gmail and the like. */
  private mayRead(active: ActiveRun, bot: Bot): boolean {
    return mayReadCareful(active.engine ?? active.way?.engineModel ?? engineModel(bot), this.runtime.engine);
  }

  /** Its session, on the way chosen; a way that can't even be opened (its program gone, its key taken back) gives its place to the next. */
  private async openOnWay(thread: Thread, bot: Bot, active: ActiveRun, toolAllowlist?: string[]): Promise<LiveSession> {
    for (;;) {
      try {
        return await this.ensureSession(thread, bot, active, toolAllowlist);
      } catch (err) {
        const next = active.way && !this.stopping && !active.cancelled ? active.waysLeft.shift() : undefined;
        if (!next) throw err;
        log().warn('orchestrator', 'a way to pay could not be opened; taking the next', { runId: active.runId, way: active.way!.key, next: next.key, err });
        active.way = next;
      }
    }
  }

  /** The agent as this run runs it: its program when a plan's own program does the work, else none. */
  private asRun(bot: Bot, active: ActiveRun): Bot {
    const way = active.way;
    if (!way) return bot;
    return { ...bot, runtime: isOutsideAgentModel(way.engineModel) ? way.engineModel : null };
  }

  /** Its engine, for a session's key: a different way is a different session. */
  private engineKeyOf(bot: Bot, active: ActiveRun): string {
    if (active.engine) return active.engine;
    return active.way && this.plans ? this.plans.revision(active.way) : engineRouteKey(engineModel(bot));
  }

  /**
   * The way in force can't serve this run. With nothing done yet the next one
   * takes the turn, and what the first one said is cleared; with work already
   * done it is never started again from the top, so the run ends saying what
   * happened and the next message goes the new way.
   */
  private async nextWay(active: ActiveRun): Promise<Way | null> {
    const was = active.way!;
    const { stop, message } = active.wayStop!;
    active.wayStop = null;
    await this.plans?.stopped(was, stop);
    const next = active.waysLeft.shift();
    const began = this.store.toolCalls.listByRun(active.runId).length > 0;
    if (!next || began || active.cancelled) {
      if (active.cancelled) return null;
      const say = began ? (this.plans?.sentence(was, stop, next) ?? message) : `${message.replace(/[.\s]*$/, '')}. Nothing else you’ve connected can run this. Add a way to pay in Settings › Models and Plans.`;
      const step = this.store.steps.create({ runId: active.runId, kind: 'error', summary: firstLine(say) });
      this.bus.emit('step.created', { step, toolCall: null });
      this.finishRun(active, 'failed', say);
      return null;
    }
    this.closeThinking(active);
    if (this.store.messages.get(active.messageId)?.bodyMd) {
      const cleared = this.store.messages.setBody(active.messageId, '');
      this.bus.emit('message.updated', { message: cleared });
    }
    const step = this.store.steps.create({ runId: active.runId, kind: 'think', summary: `${was.paid.label} ${stop.why === 'ran_out' ? (was.paid.way === 'credits' ? 'have run out' : 'has run out') : stop.why === 'logged_out' ? 'is logged out' : 'doesn’t have this model'}. Using ${next.paid.label.replace(/^Your/, 'your')}` });
    this.bus.emit('step.created', { step, toolCall: null });
    active.way = next;
    return next;
  }

  /**
   * A new engine session has none of the conversation, and an agent that
   * moved to another plan must not forget what was said. So its first turn
   * carries the recent messages, as a channel's does.
   */
  private withEarlier(prompt: string, thread: Thread, bot: Bot, active: ActiveRun, input: StartRunInput, live: LiveSession): string {
    if (!active.way || !live.fresh) return prompt;
    live.fresh = false;
    if (this.store.channels.get(thread.channelId)?.kind === 'channel') return prompt;
    const skip = new Set([input.trigger?.messageId, active.messageId]);
    const earlier = this.store.messages
      .listByThread(thread.id)
      .filter((m) => !skip.has(m.id) && !m.partOf && m.bodyMd.trim())
      .map((m) => ({ authorKind: m.authorKind, authorName: m.authorKind === 'bot' ? (this.store.bots.get(m.authorId)?.name ?? null) : null, isSelf: m.authorKind === 'bot' && m.authorId === bot.id, bodyMd: m.bodyMd }));
    return withBackground(prompt, composeConversationContext(earlier));
  }

  /** End the reasoning block in progress: its first line becomes the step's summary. */
  private closeThinking(active: ActiveRun): void {
    const open = active.thinking;
    if (!open) return;
    active.thinking = null;
    const summary = firstLine(redact(open.text)).slice(0, 160) || 'Thinking';
    const step = this.store.steps.complete(open.stepId, { summary });
    this.bus.emit('step.updated', { step, toolCall: null });
  }

  /**
   * The turn's instruction with any notes from memory that bear on it and are
   * not already in the system prompt. See memory.ts.
   */
  private withRecall(prompt: string, thread: Thread, bot: Bot, active: ActiveRun, input: StartRunInput, live: LiveSession): string {
    const recalled = recallForTurn(this.store, this.opts.userMemory, {
      query: input.prompt,
      threadId: thread.id,
      botId: bot.id,
      workspaceId: this.store.workspace.get().id,
      exclude: live.memoryInPrompt,
      runId: active.runId,
      // Learned for the client this run is for, and about the repo this bot works in.
      clientTag: clientTagFor(this.store.runs.get(active.runId)?.client ?? null),
      repoId: bot.repoId,
      // A replay reads memory as a real run would, and leaves no trace of it.
      record: !active.replay,
      may: this.careful.reads(thread.id, this.mayRead(active, bot)).note,
    });
    /* A note saved from outside content is in front of the model now: the turn has read it (core taint.ts). */
    if (recalled.items.some((i) => isUnverifiedNote(i.text))) this.taintRun(active, TAINT_REASONS.note);
    return recalled.block ? `${prompt}\n\n${recalled.block}` : prompt;
  }

  /** Harness tools this thread once said were missing, that this session has (toolsBack.ts). */
  private toolsBackFor(thread: Thread, bot: Bot, live: LiveSession): string[] {
    const mine = new Set(this.store.runs.listByThread(thread.id).filter((r) => r.botId === bot.id).map((r) => r.id));
    const calls = this.store.toolCalls.listByThread(thread.id).filter((c) => mine.has(c.runId));
    return toolsBack(calls, live.toolNames);
  }

  private promptFor(
    thread: Thread,
    bot: Bot,
    active: ActiveRun,
    input: StartRunInput,
  ): string {
    const asked = input.promptForModel ?? input.prompt;
    /*
     * The time, on every turn, so nobody has to look for the day it is. In the
     * turn and never in the instructions, which stay the same between turns
     * and are cached. A program written in Astac reads its input as it is.
     */
    const instruction = astacProgram(botRuntime(bot)) || active.replay ? asked : `${asked}\n\n${nowLine(new Date(), personTimeZone())}`;

    const channel = this.store.channels.get(thread.channelId);
    if (channel?.kind !== 'channel') return instruction;

    const all = this.store.messages.listByThread(thread.id);

    // Where this bot's last turn ended. `listByThread` is ordered, so the index
    // of that run's message is the boundary -- except for a part of a team run
    // (agent channels, step 2): its message comes after the lead's, which was
    // still being written then, so the boundary is just BEFORE the lead's
    // message. Otherwise the combined answer its part went into would never
    // reach it.
    const previous = this.store.runs
      .listByThread(thread.id)
      .filter((r) => r.botId === bot.id && r.id !== active.runId);
    const seenThrough = new Set(previous.map((r) => r.messageId));
    let from = 0;
    for (let i = all.length - 1; i >= 0; i -= 1) {
      const m = all[i]!;
      if (seenThrough.has(m.id)) {
        const lead = m.partOf ? all.findIndex((x) => x.id === m.partOf) : -1;
        from = lead >= 0 && lead < i ? lead : i + 1;
        break;
      }
    }

    const triggerId = input.trigger?.messageId ?? null;
    const turns: ContextMessage[] = all
      .slice(from)
      // The triggering message is already the instruction; quoting it back a
      // second line later is paid-for duplication. The run's own placeholder
      // message is empty and drops out with every other empty body.
      .filter((m) => m.id !== triggerId)
      // A teammate's part of an answer is folded under that answer, and the
      // answer combines it; quoting both would be the same work twice.
      .filter((m) => !m.partOf)
      .map((m) => ({
        authorKind: m.authorKind,
        authorName:
          m.authorKind === 'bot' ? (this.store.bots.get(m.authorId)?.name ?? null) : null,
        isSelf: m.authorKind === 'bot' && m.authorId === bot.id,
        bodyMd: m.bodyMd,
      }));

    /*
     * The channel's brief, read fresh every turn (agent channels, step 3): a
     * note a teammate made a minute ago in another thread is in this turn. It
     * goes before the conversation so the transcript reads in its light.
     */
    const members = activeMembers(this.store, channel);
    const lead = leadOf(channel, members);
    const authorNames: Record<Id, string> = {};
    for (const item of [...(channel.brief?.facts ?? []), ...(channel.brief?.decisions ?? []), ...(channel.brief?.questions ?? [])]) {
      if (item.by === 'person' || item.by === 'template' || authorNames[item.by]) continue;
      const name = this.store.bots.get(item.by)?.name;
      if (name) authorNames[item.by] = name;
    }
    const brief = briefBlock({
      purpose: channel.purpose,
      brief: channel.brief,
      members: members.map((b) => ({ id: b.id, name: b.name, role: b.role, lead: b.id === lead?.id, self: b.id === bot.id })),
      authorNames,
    });
    const context = composeConversationContext(turns);
    return withBackground(instruction, brief ?? '', context);
  }

  private async ensureSession(
    thread: Thread,
    bot: Bot,
    active: ActiveRun,
    toolAllowlist?: string[],
  ): Promise<LiveSession> {
    // Closing: a session opened now would outlive the sweep in shutdown, and
    // with it the agent's browser helper and connector processes.
    if (this.stopping) throw new Error('This workspace is closing.');
    const key = sessionKey(thread.id, bot.id);
    const existing = this.sessions.get(key);
    if (existing) {
      const live = await existing;
      /*
       * A session keeps the tools it opened with. One opened for a narrower
       * job -- a delegated job's planning run (look things up, propose a
       * plan), a routine limited to the tools it was learned from -- must not
       * serve the next run in the thread, or a person who asks the bot to add
       * rows to a table gets "I don't have add_rows in this session". Let it
       * go and resume the same engine session with the right list; the
       * conversation carries over, only the tools change. Not while another
       * run is still on it: that run keeps its session, and this one shares
       * it, as before.
       */
      const busy = live.currentRunId !== null && live.currentRunId !== active.runId;
      if ((live.tools === toolsKey(toolAllowlist) && live.capabilityKey === this.capabilityKey(bot, active)) || busy) {
        live.currentRunId = active.runId;
        live.lastActiveAt = Date.now();
        return live;
      }
      await this.closeSessionByKey(key);
    }

    // Register the in-flight promise before the first await, so a concurrent
    // caller waits on this one instead of starting a second session.
    if (this.stopping) throw new Error('This workspace is closing.');
    const creating = this.createSession(thread, bot, active, toolAllowlist);
    this.sessions.set(key, creating);
    try {
      const live = await creating;
      live.currentRunId = active.runId;
      return live;
    } catch (err) {
      this.sessions.delete(key);
      throw err;
    }
  }

  /**
   * Put a file into the thread.
   *
   * Bytes first, then the row -- the same ordering `rpc.ts` states for
   * attachments and for the same reason: a row pointing at bytes that are not
   * there is a broken chip in somebody's thread, and bytes with no row are an
   * orphan that a sweep tidies away.
   *
   * `MAX_ARTIFACTS_PER_RUN` matters more here than a cap usually does. An
   * unattended run posts without asking anybody (see the artifact carve-out in
   * `applyApprovalPolicy`), so this brake is standing in for the human who is
   * not there.
   */
  private async publishArtifact(input: {
    runId: Id;
    messageId: Id;
    name: string;
    title: string;
    mediaType: string;
    data: Buffer;
    kind?: 'file' | 'app';
    /** What the tool knows about the file (post_design's size and palette), kept on the row. */
    meta?: Record<string, unknown>;
  }): Promise<{ ok: true; bytes: number; name: string } | { ok: false; error: string }> {
    const dir = this.opts.attachmentDir;
    if (!dir) return { ok: false, error: 'This workspace has nowhere to keep files.' };

    const already = this.store.artifacts.listByRun(input.runId).length;
    if (already >= MAX_ARTIFACTS_PER_RUN) {
      return {
        ok: false,
        error: `You have already posted ${already} files in this run, which is the most. ` +
          `Say what you found instead of posting more.`,
      };
    }

    let accepted;
    try {
      accepted = acceptArtifact({ name: input.name, mediaType: input.mediaType, data: input.data });
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    /* The same file twice in one message is one chip. A bot that screenshots
       the same unchanged page five times should not fill a thread with it. */
    const dupe = this.store.artifacts
      .listByMessage(input.messageId)
      .find((a) => a.sha256 === accepted.sha256);
    if (dupe) return { ok: true, bytes: accepted.bytes, name: dupe.name };

    try {
      storeArtifact(dir, accepted);
    } catch (err) {
      return {
        ok: false,
        error: `Could not save it: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    const artifact = this.store.artifacts.create({
      runId: input.runId,
      messageId: input.messageId,
      kind: input.kind ?? 'file',
      title: input.title,
      name: accepted.name,
      mediaType: accepted.mediaType,
      bytes: accepted.bytes,
      sha256: accepted.sha256,
      ...(input.meta ? { meta: input.meta } : {}),
    });
    this.bus.emit('artifact.created', { artifact });
    return { ok: true, bytes: accepted.bytes, name: artifact.name };
  }

  /**
   * A picture or a video is about to be made for this run (makeMedia/). It is
   * held to the run it was asked for in, whatever runs here by the time it is
   * done: it was paid for, so it is put where the person asked for it.
   */
  private beginMaking(run: ActiveRun): Making {
    return {
      signal: run.stop.signal,
      room: () => this.store.artifacts.listByRun(run.runId).length < MAX_ARTIFACTS_PER_RUN,
      publish: (file) => this.publishArtifact({ runId: run.runId, messageId: run.messageId, ...file }),
      /*
       * Only a price with a maker's name on the model (OpenRouter's) can be
       * "metered": without one it would be added to what the Gateway charged
       * (store repos/usage.ts `gatewaySince`), which it was not.
       */
      spent: ({ kind, model, usd, said }) =>
        this.recordUsage(run.runId, run.botId, { model, tokensIn: 0, tokensOut: 0, tokensCached: 0, costUsd: usd, costBasis: said && model.includes('/') ? 'metered' : 'estimated', latencyMs: 0 }, kind === 'image' ? 'Made a picture' : 'Made a video'),
    };
  }

  /**
   * A picture or a video an outside agent's program made with a tool of its
   * own (runtime acpMade.ts): a file like any other, held to the same sizes
   * and read by its own first bytes, whatever the program called it.
   */
  private keepMade(run: ActiveRun, e: { tool: string; data: Uint8Array; made: { prompt: string | null } }): void {
    const data = Buffer.from(e.data);
    let is;
    try {
      is = acceptMediaBytes(data);
    } catch (err) {
      return log().info('orchestrator', 'what an agent’s program made could not be shown', { runId: run.runId, tool: e.tool, err });
    }
    const title = titleFromPrompt(e.made.prompt ?? '') || (is.kind === 'video' ? 'Video' : 'Picture');
    void this.publishArtifact({
      runId: run.runId,
      messageId: run.messageId,
      name: mediaFileName(title, createHash('sha256').update(data).digest('hex'), is.ext),
      title,
      mediaType: is.mediaType,
      data,
      meta: { source: 'made', tool: e.tool, ...(e.made.prompt ? { prompt: e.made.prompt.slice(0, 2000) } : {}) },
    }).then((out) => {
      if (!out.ok) log().info('orchestrator', 'what an agent’s program made was not kept', { runId: run.runId, why: out.error });
    }, () => undefined);
  }

  /** Servers whose media is brought into the thread: connectors, not the built-in browser or our own tools. */
  private capturesMediaFrom(server: string): boolean {
    return Boolean(this.opts.attachmentDir) && server !== BROWSER_SERVER && !isOwnServer(server) && server !== 'builtin';
  }

  /**
   * After a connector call: bring the media it returned into the thread and
   * say what it was saved as (mediaCapture.ts). Each file posts under the
   * bot's reply like `post_file`, so the canvas opens it by the usual rule.
   */
  private async captureConnectorMedia(run: ActiveRun, r: ConnectorResult): Promise<string | null> {
    if (!this.capturesMediaFrom(r.server) || run.cancelled) return null;
    return captureMedia(
      { server: r.server, tool: r.tool, args: r.args, result: r.result },
      {
        memory: run.media,
        ...(this.opts.mediaDownload ? { download: this.opts.mediaDownload } : {}),
        publish: (file) =>
          this.publishArtifact({
            runId: run.runId,
            messageId: run.messageId,
            name: file.name,
            title: file.title,
            mediaType: file.mediaType,
            data: file.data,
            meta: file.meta,
          }),
      },
    ).catch((err: unknown) => {
      log().warn('orchestrator', 'media capture failed', { runId: run.runId, err });
      return null;
    });
  }

  /**
   * A picture of a bot's browser just after a step acted on it (E8.1), kept
   * on the step for the timeline. Best effort and never in the way: no live
   * view, no running browser, or a slow one, and the step simply has none.
   * Not sent to the model -- it already has the page's text, and a picture
   * per click would cost more than the click.
   */
  private screenshotStep(botId: Id, stepId: Id): void {
    const hub = this.opts.liveBrowser;
    const dir = this.opts.attachmentDir;
    if (!hub || !dir) return;
    void hub
      .shot(botId)
      .then((jpeg) => {
        if (!jpeg) return;
        const accepted = acceptArtifact({ name: 'step.jpg', mediaType: 'image/jpeg', data: jpeg });
        storeArtifact(dir, accepted);
        const step = this.store.steps.setScreenshot(stepId, accepted.sha256);
        this.bus.emit('step.updated', { step, toolCall: null });
      })
      .catch(() => undefined);
  }

  /**
   * An image in this thread, by the name it shows under: something a person
   * attached, or a file a bot posted. The newest wins when two share a name.
   *
   * This is the only way a design, a deck or a document gets a picture, and
   * it reads only from this thread -- a bot cannot pull another conversation's
   * attachments into a poster by guessing a file name.
   */
  private threadImage(threadId: Id, name: string): ThreadImage | null {
    const dir = this.opts.attachmentDir;
    if (!dir) return null;
    const want = name.trim().toLowerCase();
    const candidates = [
      ...this.store.attachments.listByThread(threadId).map((a) => ({ name: a.name, mediaType: a.mediaType, sha256: a.sha256, at: a.createdAt })),
      ...this.store.artifacts.listByThread(threadId).map((a) => ({ name: a.name, mediaType: a.mediaType, sha256: a.sha256, at: a.createdAt })),
    ]
      .filter((c) => c.name.trim().toLowerCase() === want && c.mediaType.startsWith('image/') && c.sha256)
      .sort((a, b) => (a.at < b.at ? 1 : -1));
    for (const c of candidates) {
      const data = readAttachment(dir, c.sha256!);
      if (data) return { name: c.name, mediaType: c.mediaType, data };
    }
    return null;
  }

  /**
   * Why a session opened with an allowlist has fewer tools, for the prompt's
   * "This run's limits": a delegated job's planning run, a routine, or a
   * trigger. Read off the run that opened it -- the same run whose allowlist
   * this is.
   */
  /** The bound repository, as a run sees it, without spawning anything. */
  private repoCapability(bot: Bot, worktree: { path: string; branch: string } | null): RepoCapability {
    if (!bot.repoId) return { kind: 'none' };
    const repo = this.store.repos.get(bot.repoId);
    if (!repo) return { kind: 'none' };
    if (repo.state === 'ready') {
      return { kind: 'ready', name: repo.name, path: worktree?.path ?? 'your own worktree of it', branch: worktree?.branch ?? repo.defaultBranch };
    }
    if (repo.state === 'error') {
      const gitMissing = (repo.error ?? '') === gitMissingMessage() || /\bspawn git ENOENT\b|Git isn’t installed/i.test(repo.error ?? '');
      return { kind: 'failed', name: repo.name, error: repo.error ?? 'no reason recorded', gitMissing };
    }
    return { kind: 'cloning', name: repo.name };
  }

  /** What this run can do, for "## What you can do here" (capabilities.ts). */
  private capabilityState(
    bot: Bot,
    active: ActiveRun,
    tools: readonly string[],
    desktopOn: boolean,
    worktree: { path: string; branch: string } | null = null,
  ): CapabilityState {
    const repo = this.repoCapability(bot, worktree);
    const connectors = writableConnectors(this.store, bot.id).map((c) => ({ label: c.label, kind: c.kind, writes: c.writes }));
    const grant = this.desktop?.grantFor(active.runId) ?? null;
    const available = Boolean(this.desktop?.available()) && !active.unattended;
    const on = desktopOn && tools.includes('computer_click');
    return {
      repo:
        repo.kind === 'ready' && !tools.includes('shell')
          ? { kind: 'unavailable', name: repo.name, reason: worktree ? 'this run is limited to fewer tools' : 'its working copy could not be opened' }
          : repo,
      connectors,
      desktop: on ? 'on' : available ? 'ask' : 'off',
      ...(on ? { desktopApps: grant ?? this.store.workspace.get().desktopApps ?? [] } : {}),
      unattended: active.unattended,
      tools,
      keys: (this.opts.credentials?.secretsForRun({ botId: bot.id, startedBy: active.startedBy }) ?? []).map((k) => k.name),
    };
  }

  /** A fingerprint of the access a session would open with; a change reopens it. */
  private capabilityKey(bot: Bot, active: ActiveRun): string {
    const current = this.store.bots.get(bot.id) ?? bot;
    const repo = current.repoId ? this.store.repos.get(current.repoId) : undefined;
    const writes = writableConnectors(this.store, bot.id)
      .map((c) => `${c.id}:${c.writes ? 1 : 0}`)
      .join(',');
    /*
     * WHICH connectors, and whether each is working. A session's MCP servers
     * are started once, when it opens, so a connector ticked for the bot (or
     * signed in again after failing) while a thread's session was live never
     * reached it: only connectors with a read-only switch were in this key, so
     * ticking Tavily for Prospecting changed nothing here and every later run
     * in the thread reused the session without Tavily (0.11.17).
     */
    const given = [...current.connectorIds]
      .sort()
      .map((id) => `${id}:${this.store.connectors.get(id)?.status ?? 'gone'}`)
      .join(',');
    /* Where the session may look, and what it was told the workspace is. */
    const space = spaceFor(this.store, active.threadId, bot.id);
    const place = space.id === MAIN_SPACE ? 'main' : JSON.stringify([space.id, space.name, space.folder, space.keep]);
    const grant = this.desktop?.grantFor(active.runId);
    /* A refresh of an existing copy passes through "cloning"; that is not a change of access. */
    const repoState = !repo ? 'none' : repo.state === 'ready' || (repo.state === 'cloning' && this.opts.repos?.isCloned(repo.id)) ? 'ready' : repo.state;
    /* Turning a tool off (or on) changes the toolset, so the next message gets a session built without it. */
    const off = [...(current.toolsOff ?? [])].sort().join('|');
    /* A key granted or taken back changes its connectors' environment and what the prompt says it has. */
    /*
     * Whose run, and which version of each key: a session's connectors keep the
     * values they started with, so a run by somebody else -- or after a key's
     * value changed -- must not reuse them.
     */
    const keys = this.opts.credentials?.keysFingerprint({ botId: bot.id, startedBy: active.startedBy }) ?? '';
    /* Skills are in the system prompt, which a session keeps: one added mid-thread (attach_skill's card) reopens it. */
    const skills = [...(current.skillIds ?? [])].sort().join(',');
    /* Moving the agent to or from an outside agent (its runtime, `acp:...`) is a different engine, so a different session. */
    const engineKey = this.engineKeyOf(current, active);
    /* What its picture and video tools say they can do, which is in their descriptions. */
    const makes = (['image', 'video'] as const).filter((k) => this.plans?.making.can(k)).join(',');
    return [repo ? `${repo.id}:${repoState}` : 'none', `engine:${engineKey}`, writes, `conn:${given}`, grant ? `desk:${grant.join('|')}` : active.askedForScreen ? 'desk:asked' : 'desk:no', `off:${off}`, `may:${ACCESS_PLACES.map((x) => cleanAccess(current.access)[x]).join(',')}`, `keys:${keys}`, `skills:${skills}`, `space:${place}`, `make:${makes}`].join(';');
  }

  private restrictionFor(active: ActiveRun, toolAllowlist: readonly string[], missing: string[]): Restriction {
    const run = this.store.runs.get(active.runId);
    if (toolAllowlist.includes(`${LOCAL_TOOL_SERVER}/propose_plan`)) return { why: 'planning', missing };
    if (run?.routineId) return { why: 'routine', name: this.store.routines.get(run.routineId)?.name ?? null, missing };
    if (active.initiator === 'event') return { why: 'trigger', missing };
    return { why: 'other', missing };
  }

  private async createSession(
    thread: Thread,
    bot: Bot,
    active: ActiveRun,
    toolAllowlist?: string[],
  ): Promise<LiveSession> {
    /* Before any await: the key must describe the state the tools below are built from. */
    const openedWith = this.capabilityKey(bot, active);

    // A replay's candidate memory line, in this session's prompt only.
    const storedWorkspace = this.store.workspace.get();
    const replayed = active.replay?.memory
      ? withReplayMemory({ profileMd: bot.profileMd, knowledgeMd: storedWorkspace.knowledgeMd }, active.replay.memory)
      : null;
    let workspace = replayed ? { ...storedWorkspace, knowledgeMd: replayed.knowledgeMd } : storedWorkspace;
    if (replayed) bot = { ...bot, profileMd: replayed.profileMd };
    /* Notes with words from Gmail and the like: only for an AI that may read them (careful.ts). */
    const reader = this.mayRead(active, bot);
    bot = { ...bot, profileMd: this.careful.notes(bot.profileMd, 'bot', bot.id, reader, thread.id) };
    workspace = { ...workspace, knowledgeMd: this.careful.notes(workspace.knowledgeMd, 'workspace', workspace.id, reader, thread.id) };
    const channel = this.store.channels.get(thread.channelId);
    const teammates = this.store.bots
      .list()
      .filter((b) => b.id !== bot.id)
      .filter((b) => (channel?.kind === 'channel' ? channel.memberBotIds.includes(b.id) : true))
      .map((b) => ({ name: b.name, role: b.role }));

    // Skills are resolved here rather than stored on the bot as text, so a skill
    // edited or removed in one place changes every bot that uses it on the next
    // run. An id that no longer resolves is dropped silently: a deleted skill
    // is not a reason to refuse to run, and `skill.remove` already unbinds it.
    const overrides = active.replay?.skillBodies ?? {};
    const skillIds = [...bot.skillIds, ...Object.keys(overrides).filter((id) => !bot.skillIds.includes(id))];
    const skills = skillIds
      .map((id) => this.store.skills.get(id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .map((s) => ({ slug: s.slug, title: s.title, description: s.description, body: overrides[s.id] ?? s.body }));


    // Trimmed memory is said in the prompt (see `memoryOmittedMarker`) and
    // here, so "why did it forget X" has an answer in the log, not a guess.
    const memory = fitMemory(bot.profileMd, workspace.knowledgeMd, workspace.memoryBudgetChars);
    if (memory.omitted.notes > 0) {
      log().info('orchestrator', 'memory trimmed to fit its budget', {
        botId: bot.id,
        threadId: thread.id,
        budgetChars: memory.budgetChars,
        totalChars: memory.totalChars,
        omittedNotes: memory.omitted.notes,
        omittedChars: memory.omitted.chars,
      });
    }

    // A hosted connector's sign-in is renewed here if it is close to expiry;
    // one that cannot be renewed is skipped below with the reason, not fatal.
    await this.connectors.refreshSignIns(bot.connectorIds);
    const mayRead = this.mayRead(active, bot);
    const kept = mayRead ? [] : bot.connectorIds.map((id) => this.store.connectors.get(id)?.kind ?? '').filter(isCarefulApp);
    const { specs: connectorSpecs, skipped } = await this.connectors.specsFor(bot.connectorIds.filter((id) => this.filesInReach(id, thread.id, bot.id) && (mayRead || !isCarefulApp(this.store.connectors.get(id)?.kind ?? ''))), {
      ...(toolAllowlist?.length ? { toolAllowlist } : {}),
      // Tools the person turned off for this agent are not in its toolset (migration 48).
      ...(bot.toolsOff?.length ? { toolsOff: bot.toolsOff } : {}),
      /* Which bot is about to browse. A browser connector derives its profile
         directory from this, so two bots never share a cookie jar. */
      profileScope: { botId: bot.id },
      ...(astacProgram(botRuntime(bot)) ? { program: true } : {}),
    });
    /*
     * Web access is not a connector any more: every bot can search, read and
     * browse, whatever it was given. See `builtinBrowserSpec` for what that
     * server is and why it is open to every domain; its read-only tools are
     * exempt from a routine's allowlist, and its acting ones still ask.
     */
    /*
     * Saved keys granted to this agent, in the environment of its local
     * connector processes (credentials.ts). The connector's own configuration
     * wins a clash, and the built-in browser is not one of them: a web page
     * drives it, and it has no use for a key.
     */
    const keyedSpecs = withKeyEnv(connectorSpecs, (await this.opts.credentials?.connectorKeys({ botId: bot.id, startedBy: active.startedBy })) ?? []);
    const specs = withBuiltinWeb(keyedSpecs, {
      botId: bot.id,
      threadId: thread.id,
      ...(toolAllowlist?.length ? { toolAllowlist } : {}),
      search: (await this.opts.webSearch?.()) ?? null,
      env: (await this.opts.browserEnv?.()) ?? {},
    });
    if (kept.length) skipped.push(`${carefulNames(kept)}: only ${CAREFUL_READERS} can read it`);
    if (skipped.length > 0) {
      this.bus.emit('notice', {
        level: 'warn',
        message: `${bot.name} started without ${skipped.length} connector(s): ${skipped.join('; ')}`,
      });
    }

    const dispatcher = this.dispatcher;

    /*
     * The run a tool call belongs to is looked up WHEN THE CALL HAPPENS.
     *
     * This session outlives the run that created it -- the next message in the
     * thread reuses it -- so `active` is only the FIRST run. Everything below
     * that is about "the run doing this" used to be captured from it, so on
     * every later run: files were filed under the first run's bubble, a
     * question to a teammate or a person was parented to the first run's
     * message and stamped with its trigger depth (undercounting the loop cap),
     * `ask_human` marked a run that had already finished, and a handoff
     * inherited the first run's unattended flag and depths.
     *
     * THE SIXTH CASE, AND WHY IT HID FOR SO LONG. `takeRunSlot` below read
     * `active.dispatchesStarted`, which made MAX_DISPATCHES_PER_RUN a
     * per-SESSION cap rather than a per-run one. The effects were both worse
     * than a miscount:
     *
     *   - a session that had ever spent its three dispatches refused every
     *     dispatch for the rest of the process. A second message in the same
     *     DM could not hand off at all, and the refusal a person saw said
     *     "already set 3 bots going in the last minute" when nothing had
     *     happened in the last minute.
     *   - every later run's own `dispatchesStarted` stayed 0, so anything
     *     reading it -- a future cap, a log line, a metering row -- was
     *     reading a number that had never been written to.
     *
     * It survived the sweep that produced the five cases above only because
     * `takeRunSlot` was defined ABOVE this comment, so the reader who wrote
     * the list never had it on screen. That is the argument for `current()`
     * living here, at the top, before the first thing that needs it: a warning
     * placed after the code it is about is a warning for the next author, not
     * this one.
     */
    const current = (): ActiveRun => this.currentRunFor(sessionKey(thread.id, bot.id)) ?? active;

    const takeRunSlot = (): boolean => {
      // Synchronous, and before any await, which is what makes this safe against
      // a turn whose tool calls run under `Promise.all`. `current()` is a map
      // lookup, so reading the slot through it keeps that property.
      // See MAX_DISPATCHES_PER_RUN.
      const run = current();
      if (run.dispatchesStarted >= MAX_DISPATCHES_PER_RUN) return false;
      run.dispatchesStarted += 1;
      return true;
    };

    /*
     * A bound bot works in a checkout of its own.
     *
     * Resolved before the tools are built, because both halves depend on it:
     * `shell` needs a cwd, and `workingDirectory` -- which is what the Copilot
     * engine runs its own commands in -- has to be the same directory, or the
     * two engines would disagree about where "here" is.
     *
     * A failure here is reported into the thread and the run carries on
     * without the tool. A bot that cannot reach its repository can still read,
     * answer and say what is wrong; killing the run would turn a clone that is
     * still downloading into an outage.
     */
    /*
     * Per bot, per thread, when there is no repository.
     *
     * `workDir` used to be handed to every bot and every thread. As scratch
     * that was untidy; as the root `post_file` reads from it is wrong -- one
     * bot could post another's working file, and the unattended approval for
     * artifacts is justified by the claim that a bot can only post from its
     * own directory. Derived, never stored (see scratch.ts).
     */
    let workspaceDir = ensureScratch(this.opts.workDir, bot.id, thread.id);
    /* `shell`, and the file tools beside it: one checkout, built together, so
       a bot that can run a command can always change a file with a diff. */
    let repoTools: LocalToolSpec[] = [];
    let worktree: { path: string; branch: string } | null = null;
    /* A workspace that keeps its agents in one folder: a repository somewhere else isn't theirs here (core space.ts). */
    const space = spaceFor(this.store, thread.id, bot.id);
    const inReach = (path: string): boolean => outsideSpace(space, path, null) === null;
    if (bot.repoId && this.opts.repos) {
      const repo = this.store.repos.get(bot.repoId);
      if (repo && repo.state === 'ready' && (repo.kind !== 'local' || inReach(repo.remoteUrl))) {
        try {
          const wt = await this.opts.repos.ensureWorktree(repo.id, thread.id);
          workspaceDir = wt.path;
          worktree = { path: wt.path, branch: wt.branch };
          /* The passwords in its .env files are hidden wherever the app writes, whichever agent reads them (envSecrets.ts). */
          rememberProjectSecrets(wt.path);
          /*
           * THE LINE THAT MAKES `netjail` EXIST.
           *
           * `netjail.ts` was written, tested end to end -- including the
           * `curl --noproxy '*'` bypass case -- and never once called in
           * production, because `shellTool` only builds a jail when
           * `allowNetwork` is passed and this, its only construction site, did
           * not pass it. So there was no egress allowlist on ANY platform, Linux
           * included, while `tasks/todo.md` ticked "network policy per repo,
           * defaulting to deny" as done.
           *
           * `?? undefined` and not `?? []`: null on the repo means "no jail",
           * and `[]` means "a jail that permits nothing". Collapsing them would
           * turn a repo somebody deliberately unjailed into one whose every
           * command fails, which reads as a network outage rather than a policy.
           */
          // Each command streams to the terminal panel's Bots tab as it runs.
          const terminal = this.opts.terminal;
          const live = terminal
            ? { live: (command: string, cwd: string) => terminal.botCommand({ botId: bot.id, botName: bot.name, threadId: thread.id, command, cwd }) }
            : {};
          /* Granted keys, read as each command runs, for the run doing it: only the keys this
             command names, or that the person set for every command (credentials.ts `keysForCommand`). */
          const vault = this.opts.credentials;
          const secrets = vault
            ? {
                secrets: async (command: string) => {
                  const who = { botId: bot.id, startedBy: current().startedBy };
                  return { env: await vault.envFor(who, vault.keysForCommand(who, command)), used: (names: string[]) => vault.markUsed(who, names) };
                },
              }
            : {};
          repoTools = [
            buildShellTool({
              repo,
              cwd: wt.path,
              branch: wt.branch,
              ...secrets,
              ...(repo.networkAllow === null ? {} : { allowNetwork: repo.networkAllow }),
              ...live,
            }),
            ...buildFileTools({ repo, cwd: wt.path }),
          ];
          /*
           * Undo (checkpoints.ts): every tool here can change the working copy,
           * so the first call in a run snapshots it before it runs. Awaited, so
           * the snapshot is of the files before the change; it never throws, so
           * a snapshot that fails costs the run its Undo and nothing else.
           */
          const checkpoints = this.opts.checkpoints;
          if (checkpoints) {
            const path = wt.path;
            repoTools = repoTools.map((tool) => ({
              ...tool,
              handler: async (args, shown) => {
                await checkpoints.begin(current().runId, path);
                return tool.handler(args, shown);
              },
            }));
          }
        } catch (err) {
          this.bus.emit('notice', {
            level: 'warn',
            message:
              `${bot.name} could not open a working copy of ${repo.name}: ` +
              `${err instanceof Error ? err.message : String(err)}`,
          });
        }
      } else if (repo) {
        this.bus.emit('notice', {
          level: 'warn',
          message:
            repo.state === 'error'
              ? `${repo.name} failed to clone: ${repo.error ?? 'no reason recorded'}`
              : `${repo.name} is still cloning, so ${bot.name} cannot run commands yet.`,
        });
      }
    }

    /* The person's computer (E8.2): offered with Labs on and a person watching. Read the app in front now, for the first card. */
    /*
     * Not by default, even with Labs on (2026-10-11): desktop control is the
     * last resort. Offered only once the person said yes in this run
     * (request_computer_control), or their own message asked for it.
     */
    const desktopAvailable = Boolean(this.desktop?.available()) && !active.unattended;
    const desktopGrant = this.desktop?.grantFor(active.runId) ?? null;
    const desktopOffered = desktopAvailable && (desktopGrant !== null || active.askedForScreen);
    if (desktopOffered) void this.desktop?.prime(bot.id);
    const runsOn = active.way?.engineModel ?? engineModel(bot);
    let startHandoffRun!: LocalToolContext['startHandoffRun'];
    const localTools = buildLocalTools({
      careful: this.careful.reads(thread.id, mayRead),
      triggerHost: this.opts.triggerTools?.() ?? null,
      isUnattended: () => current().unattended,
      isTainted: () => this.taintOf(current()) !== null,
      isDryRun: () => current().dryRun,
      setupRun: {
        asked: () => current().asked,
        onChanged: (gained) => {
          current().toolsChanged = true;
          if (gained) current().gained.push(gained);
        },
      },
      runRoutine: this.opts.runRoutine ? (routineId) => this.opts.runRoutine!(routineId, current().startedBy) : null,
      jobs: this.jobs && this.store.jobs.forThread(thread.id) ? this.jobs : null,
      store: this.store,
      userMemory: this.opts.userMemory ?? null,
      bus: this.bus,
      bot,
      threadId: thread.id,
      get runId() {
        return current().runId;
      },
      get runMessageId() {
        return current().messageId;
      },
      get messageDepth() {
        return current().messageDepth;
      },
      /* The same directory the engine is told is "here". */
      workingDir: workspaceDir,
      /* `read_library_file`: a file's bytes from the blob store; no folder or repo involved. */
      readStoredFile: this.opts.attachmentDir ? (sha256) => readAttachment(this.opts.attachmentDir!, sha256) : null,
      publishArtifact: (file) => {
        const run = current();
        return this.publishArtifact({
          runId: run.runId,
          messageId: run.messageId,
          ...file,
        });
      },
      renderer: this.opts.renderer ?? null,
      readThreadImage: (name) => this.threadImage(thread.id, name),
      making: this.plans
        ? { service: this.plans.making, own: ownMaker(runsOn), ownTool: makesItself(runsOn), begin: () => this.beginMaking(current()) }
        : null,
      noteAskedHuman: (question: string, choices: string[]) => {
        current().askedHuman = question;
        current().askChoices = choices;
      },
      startHandoffRun: (startHandoffRun = (h) => {
        const run = current();
        return this.handoff({
          ...h,
          fromThreadId: thread.id,
          fromMessageId: run.messageId,
          unattended: run.unattended,
          // One deeper than the run doing the handing over.
          depth: run.handoffDepth + 1,
          // The conversation depth travels with the work, so a bot cannot
          // launder a deep exchange into a fresh allowance by handing it off.
          messageDepth: run.messageDepth,
          startedBy: run.startedBy,
          client: run.client,
          takeRunSlot,
        });
      }),
      /*
       * `split_work`'s waiting half.
       *
       * Injected separately from `startHandoffRun` because starting and waiting
       * are different authorities -- both existing multi-bot verbs start a run
       * and deliberately do not wait -- and because this one holds the caller's
       * engine turn open while it runs. See `awaitRuns` for what a deadline does
       * to a child that overruns it, which is nothing.
       */
      awaitRuns: async (runIds, timeoutMs) =>
        (await this.awaitRuns(runIds, timeoutMs)).map((r) => {
          const at = this.careful.threadOfRun(r.runId);
          return at && !this.careful.reads(thread.id, mayRead).thread(at) ? { ...r, summary: LEFT_OUT } : r;
        }),
      /*
       * The person's computer (E8.2): only when Labs is on here, this
       * computer has a driver, and somebody is watching. Never unattended --
       * the approval policy refuses that as well, so either alone holds.
       */
      ...(desktopOffered
        ? {
            desktop: {
              lastApp: () => this.desktop?.lastApp(bot.id) ?? '',
              act: (action: DesktopAction) => {
                const run = current();
                if (!this.desktop) return Promise.resolve({ ok: false, text: 'Desktop control is not available.' });
                if (run.unattended) return Promise.resolve({ ok: false, text: 'A run with nobody watching never uses the computer.' });
                return this.desktop.act(action, {
                  runId: run.runId,
                  botId: bot.id,
                  approvalId: this.lastComputerApproval(run.runId),
                  askedInMessage: run.askedForScreen,
                });
              },
            },
          }
        : {}),
      // Withheld from an unattended run. The tool's whole premise is that it
      // speaks in front of a person who can read it and answer -- at 3am there
      // is nobody there, so every claim in its description is false and the only
      // thing it can produce is a conversation nobody asked for. This is also
      // what closes the `auto` approval-policy hole: a bot on `auto` is never
      // asked before a write, so policy could not have gated this, and gating it
      // here does not depend on what any particular engine chooses to ask about.
      //
      // The tool list is fixed when the session starts, so the flag is ALSO
      // passed per call: a later unattended run reusing this session is refused
      // by `Dispatcher.fromBot` rather than inheriting the first run's "yes".
      ...(dispatcher && !active.unattended
        ? {
            dispatchToTeammate: (i: { message: Message; toBotId: Id }) => {
              const run = current();
              return dispatcher.fromBot({
                message: i.message,
                fromBotId: bot.id,
                toBotId: i.toBotId,
                unattended: run.unattended,
                // Inherited, not reset. Without this every `ask_teammate` hop
                // handed the next bot a fresh MAX_HANDOFF_DEPTH allowance, so
                // alternating the two tools made the handoff cap unreachable.
                handoffDepth: run.handoffDepth,
                // Still the same person's task, and still theirs to approve.
                startedBy: run.startedBy,
                // And still billed to whoever the asking run is for: a
                // colleague answering a question about Acme's work is Acme's
                // time, not the colleague's own client (#83).
                client: run.client ?? null,
                takeRunSlot,
              });
            },
          }
        : {}),
    });

    // Both engines report local tools under the `harness` server name, so the
    // allowlist -- which is built from recorded tool calls -- uses the same
    // prefix. A mismatch here silently strips every local tool from every
    // routine, including `ask_human`, the only way an unattended run can
    // report that it is stuck.
    /* What the person lets it use on this computer (core agentAccess.ts): a tool it may not use is not there. */
    const may = cleanAccess(bot.access);
    if (may.code === 'read') repoTools = repoTools.filter((t) => t.readOnly);
    localTools.push(...(may.code === 'none' ? [] : repoTools));
    const ownApps = this.opts.ownApps;
    if (ownApps?.mine(active.startedBy)) localTools.push(...buildOwnAppTools(ownApps, () => cleanAccess(this.store.bots.get(bot.id)?.access)));
    /* The clock, this computer, alarms: what no run is ever without (basicTools.ts, toolFamilies.ts ALWAYS_TOOLS). */
    localTools.push(
      ...buildBasicTools({
        botName: bot.name,
        botId: bot.id,
        threadId: thread.id,
        zone: personTimeZone,
        computer: this.opts.computer,
        alarms: this.alarms ?? undefined,
        told: () => current().told,
        tell: (text) => {
          current().told += 1;
          this.bus.emit('agent.told', { botId: bot.id, threadId: thread.id, text });
        },
        working: () => ({
          agents: [...new Set(this.store.runs.active().map((r) => this.store.bots.get(r.botId)?.name ?? 'An agent'))],
          waiting: this.store.approvals.listPending().length,
        }),
        isDry: () => current().dryRun,
      }),
    );
    /* Files anywhere on the computer, with the person's yes outside these folders (localFiles.ts). */
    const boundRepo = bot.repoId ? this.store.repos.get(bot.repoId) : undefined;
    const own = [workspaceDir, ...(boundRepo?.kind === 'local' && inReach(boundRepo.remoteUrl) ? [boundRepo.remoteUrl] : [])].map((d) => {
      try {
        return realpathSync.native(d);
      } catch {
        return d;
      }
    });
    this.attachedFolders.set(`${bot.id}\u0000${thread.id}`, own);
    if (may.files !== 'none') localTools.push(
      ...buildLocalFileTools({ botName: bot.name, home: this.opts.home ?? homedir(), protectedRoots: this.opts.protectedDirs ?? [], attached: () => own, ...(this.opts.fileVersions ? { saving: { botId: bot.id, versions: this.opts.fileVersions } } : {}) }),
    );
    /*
     * One-click fixes for what this run lacks (setupTools.ts). Never with
     * nobody watching: nobody could answer the card.
     */
    if (!active.unattended) {
      const repos = this.opts.repos;
      const vault = this.opts.vault;
      const desktop = this.desktop;
      const repoReady = repoTools.length > 0;
      localTools.push(
        ...buildSetupTools({
          store: this.store,
          botId: bot.id,
          botName: bot.name,
          threadId: thread.id,
          runId: () => current().runId,
          unattended: () => current().unattended,
          askedThisRun: () => current().asked,
          ...(repos && vault && !repoReady
            ? { bind: (ref) => bindRepoForBot({ store: this.store, vault, repos, bus: this.bus }, bot.id, ref) }
            : {}),
          ...(desktop && desktopAvailable && !desktopOffered
            ? {
                desktop: {
                  capability: () => this.capabilityState(bot, current(), localTools.map((t) => t.name), false),
                  allowedApps: () => this.store.workspace.get().desktopApps ?? [],
                  grant: (apps) => desktop.grant(current().runId, apps),
                },
              }
            : {}),
          onChanged: (gained) => {
            current().toolsChanged = true;
            if (gained) current().gained.push(gained);
          },
          bus: this.bus,
        }),
      );
    }
    /* Paper (printAgents.ts). Never with nobody there: every print is a card. */
    if (this.opts.printing && !active.unattended) {
      localTools.push(buildPrintTool({ botName: bot.name, printing: this.opts.printing, home: this.opts.home ?? homedir(), protectedRoots: this.opts.protectedDirs ?? [], own: () => own }));
    }
    /* Payments (Labs): plan, act, verify on chain. The policy is PaymentService.policy, through policyFor. */
    const payments = this.payments;
    if (payments?.enabled() && may.money !== 'none') {
      localTools.push(
        ...buildPaymentTools({
          payments,
          store: this.store,
          botId: bot.id,
          runId: () => current().runId,
          isUnattended: () => current().unattended,
        }),
      );
    }
    /* `skip_step`, only in a workflow's thread: a step whose "only if" does not hold says so. */
    if (this.workflows?.isWorkflowThread(thread.id)) {
      localTools.push(buildSkipStepTool(this.workflows, () => current().runId));
    }
    /* request_help (B2): the person drives the browser for a step the bot must not do. See browserHelp.ts. */
    const help = this.opts.liveBrowser?.help;
    if (help) localTools.push(buildRequestHelpTool(help, { bus: this.bus, botId: bot.id, threadId: thread.id, runId: () => current().runId, isUnattended: () => current().unattended }));
    /* Saved logins: the secure form, and signing in without the agent seeing the password (loginTools.ts). */
    const logins = this.opts.logins;
    const hub = this.opts.liveBrowser;
    if (logins && hub) {
      localTools.push(
        ...buildLoginTools({
          logins,
          hub,
          bus: this.bus,
          botId: bot.id,
          threadId: thread.id,
          run: () => {
            const r = current();
            return { runId: r.runId, startedBy: r.startedBy, unattended: r.unattended };
          },
        }),
      );
    }

    /* Saved keys, cards and bank accounts: the secure form, and use without the agent seeing a value (credentials.ts). */
    const credentials = this.opts.credentials;
    if (credentials) {
      const run = (): { runId: Id; startedBy: string | null; unattended: boolean } => {
        const r = current();
        return { runId: r.runId, startedBy: r.startedBy, unattended: r.unattended };
      };
      localTools.push(...buildSecretTools({ credentials, bus: this.bus, botId: bot.id, threadId: thread.id, run }));
      if (hub) {
        localTools.push(
          ...buildCheckoutTools({ credentials, hub, holds: this.checkoutHolds, bus: this.bus, botId: bot.id, threadId: thread.id, run, onFilled: () => void this.filledCheckout.add(bot.id) }),
        );
      }
    }

    /* Agents written in Astac: the language, the checker, and installing one (astacTools.ts). */
    const programs = this.astacPrograms();
    localTools.push(...buildAstacTools({ store: this.store, bus: this.bus, bot, dir: programs, connectors: this.connectors, project: worktree?.path ?? null }));
    if (astacProgram(botRuntime(bot))) {
      localTools.push(
        buildWebSendTool(),
        buildHelperTool({ store: this.store, bot, threadId: thread.id, start: startHandoffRun, wait: (runId, ms) => this.awaitRuns([runId], ms).then(([r]) => r) }),
      );
      // One that writes others finds these the way it finds everything else: in its folder.
      astac.stock(programs, SHELF);
    }

    /* Named in the allowlist, or a lookup every run may make (toolFamilies.ts). */
    const coding = this.coding.has(thread.id) && worktree !== null;
    const allowed = toolAllowlist?.length ? localTools.filter((t) => allowedUnder(toolAllowlist, t.name)) : coding ? localTools.filter((t) => CODE_TOOLS.has(t.name)) : localTools;
    const restriction = toolAllowlist?.length
      ? this.restrictionFor(active, toolAllowlist, localTools.filter((t) => !allowed.includes(t)).map((t) => t.name))
      : undefined;
    /*
     * A dry run's second line (dryRun.ts): a harness tool an engine calls
     * without asking is simulated by its handler. Read per call through
     * `current()`, like everything else about "the run doing this".
     */
    /*
     * Every local tool's result is redacted before the engine (and the model)
     * sees it, not only when it is written down: a saved key a tool came across
     * -- in a file, a table, a page -- goes no further than here.
     */
    for (const t of allowed) {
      const run = t.handler;
      /* And what it posts for people holds none of them either. */
      const posts = t.kind === 'artifact' || t.name === 'add_part';
      t.handler = async (args, shown) => redactStrings(await run(posts ? redactStrings(args, 0, redactKnown) : args, shown));
    }
    const guarded = simulateLocalTools(allowed.map((t) => this.careful.guard(t, thread.id, mayRead)), {
      isDry: () => current().dryRun,
      policyFor: (ask) =>
        this.policyFor(bot.id, current(), ask, this.liveSessions.get(sessionKey(thread.id, bot.id))?.sessionRules ?? new Set()),
      onSimulated: (result) => current().simulatedResults.add(result),
    });

    /*
     * Composed after the tools, so "How you deliver" names only the ones this
     * session has -- a routine limited to three tools is not told about five
     * more.
     */
    const sysMemory = systemMemory(this.store, this.opts.userMemory, bot, workspace, { record: !active.replay });
    const capability = this.capabilityState(bot, active, allowed.map((t) => t.name), desktopOffered, worktree);
    const systemPrompt = composeSystemPrompt({
      bot,
      workspace,
      ...(space.id === MAIN_SPACE ? {} : { space }),
      teammates,
      inChannel: channel?.kind === 'channel',
      skills,
      tools: allowed.map((t) => t.name),
      userMemory: sysMemory.userSection,
      capabilities: capability,
      ...(restriction ? { restriction } : {}),
    });
    /* What the model was offered, written down: the truth about what the bot could do (Step 0 of the handoff). */
    log().info('orchestrator', 'session tools', {
      runId: active.runId,
      botId: bot.id,
      tools: allowed.map((t) => t.name),
      connectors: specs.map((x) => x.name),
      repo: capability.repo.kind,
      desktop: capability.desktop,
    });

    const spec = {
      threadId: thread.id,
      botId: bot.id,
      systemPrompt,
      // What its engine is handed: an outside agent's `acp:<id>` routes it there (agentRuntime.ts).
      model: active.engine ?? active.way?.engineModel ?? engineModel(bot),
      ...(active.way?.agentModel !== undefined ? { agentModel: active.way.agentModel } : {}),
      mcpServers: specs,
      localTools: guarded,
      workingDirectory: workspaceDir,
      ...(coding || (worktree && !active.unattended) ? { rounds: PROJECT_TOOL_ROUNDS } : {}),
      ...(astacProgram(botRuntime(bot)) ? { astac: { dir: programs, timeZone: personTimeZone, model: () => (this.store.bots.get(bot.id) ?? bot).modelPolicy.light, origin: () => originOf(this.store.runs.require(current().runId), current(), toolAllowlist), happened: () => current().happened, keepDays: () => astacRunsDays(this.store.workspace.get()), closing: () => this.stopping } } : {}),
      // Read per model call: see ActiveRun.client.
      clientTag: () => clientTagFor(current().client),
      // The run each model call belongs to; only the Gateway engine sends it (runFinish.ts).
      runId: () => current().runId,
      // The team for the Gateway's per-team usage: the channel's id in a channel, none in a DM (agentIds.ts).
      teamId: () => (channel?.kind === 'channel' ? channel.id : null),
      // Read per call, like everything about "the run doing this".
      onConnectorResult: (r: ConnectorResult) => this.captureConnectorMedia(current(), r),
      /* Undo for an outside agent, which changes files with its own tools (StartSessionSpec.beforeChange). */
      ...this.beforeChangeFor(worktree, current),
      /* Secrets out of a file an outside agent reads through the engine, as out of every local tool's result. */
      redact: (text: string, path?: string) => redact(path && isEnvFileName(baseName(path)) ? hideEnvValues(text) : text),
      /* What an outside agent remembers per project, and its sign-in in the terminal panel (outsideAgentGuards.ts). */
      ...this.outsideAgentExtras(this.asRun(bot, active), thread.id, workspaceDir),
      /*
       * A read the agent's own rules are stricter about is asked about, so the
       * rules decide it (StartSessionSpec.askAboutRead). Read from the store
       * per call: rules edited mid-conversation apply to the next call.
       */
      askAboutRead: (ask: PermissionAsk) => {
        const rule = matchApprovalRule(this.store.bots.get(bot.id)?.approvalRules ?? null, ask);
        return Boolean(rule && rule.decision !== 'allow') || this.ruleOver(bot.id, thread.id, ask).say !== 'fine';
      },
    };

    /*
     * ONE ENGINE SESSION PER BOT PER CONVERSATION, AND EVERY ONE IS KEPT.
     *
     * `thread_session` (migration 30) holds a session id for each (thread, bot)
     * pair, so a channel bot that is not the thread's own resumes its engine
     * session after a restart instead of starting cold. Before it, only
     * `thread.runtime_session_id` existed -- one column for N bots -- and it
     * was narrowed to the bot the thread was opened for.
     *
     * The pair is the guard, as it was: resuming another bot's session would
     * hand this bot that bot's reasoning and tool results under a different
     * system prompt. A session is only ever looked up under the bot asking.
     *
     * `thread.runtime_session_id` is still written for the thread's own bot.
     * It is how a 0.10 database's DM sessions reached the new table (the
     * migration copied them) and what `withRuntimeSessions` reports.
     */
    const ownsThread = bot.id === thread.botId;
    const resumeId =
      this.store.history.sessionFor(thread.id, bot.id) ?? (ownsThread ? thread.runtimeSessionId : null);

    const session = resumeId
      ? await this.runtime.resumeSession(resumeId, spec).catch(async (err: unknown) => {
          // A session id that no longer resolves should not brick a thread.
          log().warn('orchestrator', 'could not resume session; starting fresh', {
            sessionId: resumeId,
            err,
          });
          return this.runtime.startSession(spec);
        })
      : await this.runtime.startSession(spec);

    if (session.sessionId !== resumeId) this.store.history.setSession(thread.id, bot.id, session.sessionId);
    if (ownsThread && session.sessionId !== thread.runtimeSessionId) {
      const updated = this.store.threads.setRuntimeSession(thread.id, session.sessionId);
      this.bus.emit('thread.updated', { thread: updated });
    }

    const key = sessionKey(thread.id, bot.id);
    const live: LiveSession = {
      session,
      offered: {
        tools: guarded.length,
        connectors: specs.length,
        toolSchemaChars: toolSchemaChars(guarded),
        systemPromptChars: systemPrompt.length,
      },
      botId: bot.id,
      threadId: thread.id,
      unsubscribe: () => undefined,
      sessionRules: new Set(),
      currentRunId: active.runId,
      lastActiveAt: Date.now(),
      memoryInPrompt: sysMemory.inPrompt,
      tools: toolsKey(toolAllowlist),
      toolNames: allowed.map((t) => t.name),
      capability,
      capabilityKey: openedWith,
      /* The same session resumed carries what it read; a new one starts clean. */
      taint: session.sessionId === resumeId ? this.store.history.taintFor(thread.id, bot.id, session.sessionId) : null,
      fresh: session.sessionId !== resumeId,
    };
    this.liveSessions.set(key, live);
    try {
      live.unsubscribe = session.on((event) => {
        // The handler is sync from the runtime's point of view; anything async
        // inside is fire-and-forget with its own error handling.
        try {
          this.onRuntimeEvent(key, event);
        } catch (err) {
          log().error('orchestrator', 'event handler threw', { err });
        }
      });
    } catch (err) {
      // `liveSessions` is written before subscribing, so a throw here used to
      // leave an entry behind that nothing could reach: `ensureSession` removes
      // the failed promise from `sessions`, and every teardown path iterates
      // `sessions.keys()`. The orphan kept an engine session -- and, with the
      // real engine, one child process per configured MCP server -- for the life
      // of the daemon.
      this.liveSessions.delete(key);
      await session.close().catch(() => undefined);
      throw err;
    }

    return live;
  }

  /* ================================================================ */
  /* Runtime event mapping                                             */
  /* ================================================================ */

  /**
   * One model request: a step in the run's trace, the run's totals, and a row
   * in the request ledger Spend reads (migration 37). `made`: it made a picture
   * or a video, in these words, and says nothing about which model answers.
   */
  private recordUsage(runId: Id, botId: Id, u: UsageDelta, made: string | null = null): void {
    // The adapter has already decided what this cost and how it knows.
    // Re-deriving it here from the bundled rate card is what produced two
    // different numbers for one request; the local estimate is now only a
    // fallback for an adapter old enough not to say.
    const cost =
      u.costBasis === undefined
        ? u.costUsd || estimateCostUsd(u.model, u.tokensIn, u.tokensOut, u.tokensCached, u.tokensCacheWrite ?? 0, u.tokensCacheWrite1h ?? 0)
        : u.costUsd;
    const step = this.store.steps.create({
      runId,
      kind: 'think',
      // Named in the trace so a zero that means "we could not price this" is
      // not read as a turn that was free, and a call cut short is not read as
      // one that answered.
      summary: made
        ? made
        : u.costBasis === 'unpriced'
          ? 'Model call (cost unknown)'
          : u.incomplete
            ? 'Model call (stopped part-way, still billed)'
            : 'Model call',
      model: u.model,
    });
    const completed = this.store.steps.complete(step.id, {
      tokensIn: u.tokensIn,
      tokensOut: u.tokensOut,
      tokensCached: u.tokensCached,
      tokensCacheWrite: u.tokensCacheWrite ?? 0,
      costUsd: cost,
      // Recorded exactly as the engine reported it, reason included. An
      // adapter that says nothing leaves these null, and null reads as an
      // unnamed baseline everywhere downstream -- never as a saving.
      savingsUsd: u.savingsUsd ?? null,
      baselineModel: u.baselineModel ?? null,
      baselineReason: u.baselineReason ?? null,
      baselineCostUsd: u.baselineCostUsd ?? null,
      // How the figure is known. An adapter too old to say was priced here
      // from the bundled card above, which is an estimate.
      costBasis: u.costBasis ?? 'estimated',
      latencyMs: u.latencyMs,
    });
    const run = this.store.runs.addUsage(runId, {
      tokensIn: u.tokensIn,
      tokensOut: u.tokensOut,
      tokensCached: u.tokensCached,
      tokensCacheWrite: u.tokensCacheWrite ?? 0,
      costUsd: cost,
      // Which model answered and why: the engine's account, or just the model
      // from an engine that gives none. The last call's is the reply's.
      route: made ? null : this.paidRoute(runId, u),
    });
    // A replay's model calls are the app testing a change, not the bot working:
    // a side call on Spend, and inside the bot's daily learning budget.
    const source = this.runs.get(runId)?.replay ? 'replay' : 'turn';
    this.store.usage.record({ source, botId, runId, stepId: step.id, ...ledgerFields({ ...u, costUsd: cost }) });
    this.bus.emit('step.updated', { step: completed, toolCall: null });
    this.bus.emit('run.updated', { run });
  }

  /** The engine's account of the call, with which way paid when the plans decided it. */
  private paidRoute(runId: Id, u: UsageDelta): RouteInfo | null {
    const way = this.runs.get(runId)?.way;
    const route = u.route ?? (u.model ? { engine: way?.engine ?? this.runtime.engine, model: u.model } : null);
    return route && way ? { ...route, paid: way.paid } : route;
  }

  private onRuntimeEvent(key: string, event: RuntimeEvent): void {
    const active = this.currentRunFor(key);
    const threadId = threadOfKey(key);

    if (!active) {
      // A model call that was still streaming when the run was stopped. The
      // vendor billed it all the same, so it is charged to the run it belonged
      // to -- the latest one for this bot in this thread -- not dropped.
      if (event.type === 'usage') {
        const live = this.liveSessions.get(key);
        const botId = live?.botId ?? key.slice(key.indexOf(KEY_SEP) + KEY_SEP.length);
        const last = this.store.runs.listByThread(threadId).filter((r) => r.botId === botId).at(-1);
        if (last) this.recordUsage(last.id, botId, event.usage);
        else this.store.usage.record({ source: 'turn', botId, ...ledgerFields(event.usage) });
        return;
      }
      // The run ended -- cancelled, failed, or already finished -- while a tool
      // call was still in flight. Dropping the ask would leave the engine
      // holding a promise that never settles, and the session wedged forever.
      // Invariant 2: somebody always answers.
      if (event.type === 'permission') {
        this.liveSessions.get(key)?.session.decide(event.ask.requestId, {
          decision: 'deny',
          feedback: 'The run had already ended.',
        });
      }
      return;
    }

    perf.runEvent(active.runId, event);
    switch (event.type) {
      case 'text_delta': {
        this.closeThinking(active);
        const text = redactReply(event.text);
        this.store.messages.appendBody(active.messageId, text);
        this.bus.emit('message.delta', {
          messageId: active.messageId,
          threadId,
          text,
        });
        return;
      }

      case 'message': {
        // The runtime sends the completed text after the deltas. Setting it
        // rather than appending guards against a dropped delta.
        const body = redactReply(event.text);
        const message = this.store.messages.setBody(active.messageId, body);
        this.bus.emit('message.updated', { message });

        // The step trace sits directly under the reply, so putting the reply
        // text in the step summary printed the same sentence twice -- once in
        // full and once truncated. The trace should say what happened, not
        // repeat what was said.
        const words = body.trim().split(/\s+/).filter(Boolean).length;
        const step = this.store.steps.create({
          runId: active.runId,
          kind: 'message',
          summary: words > 0 ? `Replied · ${words} word${words === 1 ? '' : 's'}` : 'Replied',
        });
        this.bus.emit('step.created', { step, toolCall: null });
        this.maybeTitle(threadId, body);
        return;
      }

      case 'thinking': {
        this.closeThinking(active);
        const created = this.store.steps.create({
          runId: active.runId,
          kind: 'think',
          summary: firstLine(redact(event.text)) || 'Thinking',
        });
        // The whole of it, not only the first line: see Step.reasoning.
        const step = event.text.trim() ? this.store.steps.appendReasoning(created.id, redact(event.text)) : created;
        this.bus.emit('step.created', { step, toolCall: null });
        return;
      }

      case 'thinking_delta': {
        const chunk = redact(event.text);
        if (!active.thinking) {
          const step = this.store.steps.create({ runId: active.runId, kind: 'think', summary: 'Thinking' });
          active.thinking = { stepId: step.id, text: '', emittedAt: 0 };
          this.bus.emit('step.created', { step, toolCall: null });
        }
        active.thinking.text += chunk;
        const step = this.store.steps.appendReasoning(active.thinking.stepId, chunk);
        // A few times a second, not per token: the window re-renders the run on each.
        if (Date.now() - active.thinking.emittedAt > 250) {
          active.thinking.emittedAt = Date.now();
          this.bus.emit('step.updated', { step, toolCall: null });
        }
        return;
      }

      case 'tool_start': {
        this.closeThinking(active);
        /* Before the answer comes: every AI call for this conversation from here on is held to who may read it. */
        if (isCarefulApp(event.server)) this.careful.mark(active.threadId, [event.server]);
        const step = this.store.steps.create({
          runId: active.runId,
          kind: 'tool',
          summary: `${event.server}/${event.tool}`,
        });
        const toolCall = this.store.toolCalls.create({
          stepId: step.id,
          runId: active.runId,
          server: event.server,
          tool: event.tool,
          args: redactValue(event.args),
          // The engine's word when it gives one (an outside agent's read);
          // otherwise false, the safe direction.
          isReadOnly: event.readOnly === true,
          ...(event.argCheck ? { argCheck: event.argCheck } : {}),
        });
        active.openToolSteps.set(event.toolCallId, {
          stepId: step.id,
          toolCallId: toolCall.id,
          startedAt: Date.now(),
          server: event.server,
          tool: event.tool,
          /*
           * Read defensively: `argCheck` is #279's (valid JSON), not yet on
           * this event's type. A call whose arguments were refused never ran,
           * so it read nothing from outside (core taint.ts).
           */
          ...((event as { argCheck?: unknown }).argCheck === 'invalid' ? { argsInvalid: true } : {}),
        });
        this.bus.emit('step.created', { step, toolCall });
        return;
      }

      /*
       * A tool returned an image -- in practice, a bot took a screenshot.
       *
       * It goes into the thread as a downloadable file, so "what did my bot
       * actually see" is answerable by looking rather than by reading its
       * description of it. `publishArtifact` applies the same per-run cap and
       * the same (messageId, sha256) dedup as `post_file`, so a bot that shoots
       * the same unchanged page five times posts one chip.
       *
       * Failures are swallowed on purpose. A screenshot that could not be
       * saved is not worth ending a run over -- the model already has the
       * image, which is the part the work depends on.
       */
      case 'tool_image': {
        if (event.made) return this.keepMade(active, { ...event, made: event.made });
        /* A connector's picture is brought in by media capture, named after what was asked for. */
        if (this.capturesMediaFrom(event.server)) return;
        void this.publishArtifact({
          runId: active.runId,
          messageId: active.messageId,
          name: `${event.tool}.${event.mediaType === 'image/jpeg' ? 'jpg' : 'png'}`,
          title: `${event.server}/${event.tool}`,
          mediaType: event.mediaType,
          data: Buffer.from(event.data),
        }).catch(() => undefined);
        return;
      }

      case 'tool_end': {
        const open = active.openToolSteps.get(event.toolCallId);
        if (!open) return;
        active.openToolSteps.delete(event.toolCallId);
        /*
         * The page a card was filled on is left behind only when its own
         * document goes: a real navigation of that tab, or the tab closing.
         * The browser knows (session.ts `filledPageOpen`); no tool's name
         * decides it -- a fragment link, a same-URL navigate, another tab
         * opened or closed leave the filled page where it was. Asked after
         * every browser call, while the rule is in force; until a clear "gone"
         * comes back, every action keeps asking.
         */
        if (this.filledCheckout.has(active.botId) && open.server === 'browser' && this.opts.liveBrowser) {
          const botId = active.botId;
          void this.opts.liveBrowser.filledPageOpen(botId).then((stillThere) => {
            if (stillThere === false) this.filledCheckout.delete(botId);
          });
        }

        /*
         * A dry run's call that was not made. Most engines say so on the event;
         * otherwise it is recognised by the result it was answered with, and
         * recorded as that result rather than as the refusal an engine that
         * can only refuse reported.
         */
        const answered = event.simulated ? null : active.dryRun ? simulationIn(active.simulatedResults, event) : null;
        const simulated = event.simulated === true || answered !== null;
        const result = redactValue(answered ?? event.result ?? event.error ?? null);
        const ok = answered !== null ? true : event.ok;
        /*
         * Does the result contain text shaped like an order to the model? A
         * badge on the step for the person reading the run and deciding its
         * next approval -- never a block. Scanned on every engine, including
         * the ones whose prompt formatting is not ours. See injection.ts for
         * what it does and does not catch.
         */
        const scan = scanForInjection(textOf(result));
        const toolCall = this.store.toolCalls.complete(open.toolCallId, {
          ok,
          result,
          injection: scan.flagged ? scan.matches : null,
          simulated,
        });
        /*
         * The turn has now read something it did not write (core taint.ts),
         * decided from where the tool ran -- never from what it returned --
         * except that the app's own recall_memory says when it handed back a
         * note saved from outside content. The first reason stands: it is the
         * earliest thing that could have steered what follows. A call that
         * never ran -- arguments cut off or refused, no such tool, refused by
         * the person or the policy -- read nothing: the model saw only the
         * engine's own words.
         */
        if (!simulated && !event.notRun && !open.argsInvalid && !open.writeReply) {
          const source = taintSourceOf(open.server, open.tool);
          if (source) this.taintRun(active, TAINT_REASONS[source]);
          else if (resultCarriesOutsideNotes(open.server, event.result)) this.taintRun(active, TAINT_REASONS.note);
        }
        if (scan.flagged) {
          log().info('orchestrator', 'tool result resembles an instruction override', {
            runId: active.runId,
            toolCallId: open.toolCallId,
            rules: scan.matches.map((m) => m.rule),
          });
        }
        const step = this.store.steps.complete(open.stepId, {
          latencyMs: Date.now() - open.startedAt,
          summary: simulated
            ? `${toolCall.server}/${toolCall.tool} — not done (dry run)`
            : ok
              ? `${toolCall.server}/${toolCall.tool}`
              : `${toolCall.server}/${toolCall.tool} — failed`,
        });
        this.bus.emit('step.updated', { step, toolCall });
        const grantId = active.granted.get(event.toolCallId);
        active.granted.delete(event.toolCallId);
        if (grantId && !ok && !simulated) revokeGrant({ store: this.store, bus: this.bus }, grantId, 'failed', active.threadId);
        if (simulated) return;
        if (open.server === BROWSER_SERVER && open.tool && BROWSER_ACTING_TOOLS.has(open.tool)) this.screenshotStep(active.botId, open.stepId);
        return;
      }

      case 'usage': {
        this.recordUsage(active.runId, active.botId, event.usage);
        return;
      }

      case 'permission': {
        /*
         * A send, delete or payment: what comes back echoes what was done, so
         * it does not mark the turn (core taint.ts `isWriteReply`). Decided
         * from the ask, which the engine ties to its call by id; no id, and
         * the result is judged as a read.
         */
        const asked = event.ask.toolCallId ? active.openToolSteps.get(event.ask.toolCallId) : undefined;
        if (asked && isWriteReply(event.ask, { movesMoney: mayMoveMoney(event.ask), publishes: publishesPublicly(event.ask.server) })) {
          asked.writeReply = true;
        }
        this.handlePermission(key, active, event.ask);
        return;
      }

      case 'idle': {
        // `send()` resolving is the authoritative end of the turn; idle can
        // also fire mid-conversation. Nothing to do here but note it.
        return;
      }

      case 'error': {
        // Engine and transport errors routinely echo the failing request,
        // headers included. Redaction happens on write, so this path needs it
        // exactly as much as the happy one does.
        const message = redact(event.message);
        const stop = event.stop ?? (message.startsWith(OUT_OF_CREDIT) ? { why: 'ran_out' as const, until: null } : undefined);
        if (stop && active.way) {
          /* `send` returns next, and `execute` takes the next way to pay. */
          active.wayStop = { stop, message };
          return;
        }
        const step = this.store.steps.create({
          runId: active.runId,
          kind: 'error',
          summary: firstLine(message),
        });
        this.bus.emit('step.created', { step, toolCall: null });
        this.finishRun(active, 'failed', message);
        return;
      }
    }
  }

  /* ================================================================ */
  /* Approvals                                                         */
  /* ================================================================ */

  private handlePermission(key: string, active: ActiveRun, ask: PermissionAsk): void {
    const bot = this.store.bots.require(active.botId);
    const live = this.liveSessions.get(key);
    if (!live) return;
    const threadId = active.threadId;

    /*
     * An engine that was killed while it waited offers the same request again,
     * under the same id, once its session is resumed. That id already has its
     * row, so it is settled from the row: a second one cannot be written, and
     * trying used to leave the turn waiting for ever. If it is the request the
     * person has just said yes to, the yes is for this. Anything else belongs
     * to a run that is over, and the agent asks afresh if it still needs it.
     */
    const seen = this.store.approvals.findByRequestId(ask.requestId);
    if (seen && seen.runId !== active.runId) {
      const yes = active.carried?.approvalId === seen.id && isCarriedCall(active.carried, ask) ? active.carried : null;
      /* A yes never outranks a refusal: the settings may have changed since the card went up. */
      if (yes && this.policyFor(bot.id, active, ask, live.sessionRules).action !== 'auto_deny') {
        active.carried = null;
        live.session.decide(ask.requestId, { decision: 'approve_once', by: 'person', ...(yes.edits ? { edits: yes.edits } : {}) });
      } else {
        live.session.decide(ask.requestId, { decision: 'deny', feedback: 'That request ended when the app restarted, and was not done. Ask again if it is still needed.' });
      }
      return;
    }

    // Session rules only. The persisted `rememberRule` on an approval row is
    // an audit record of what was granted and when -- it is deliberately not
    // read back as standing authority, because the button says "for this
    // session" and that has to be true.
    const remembered = live.sessionRules;

    // Money connectors (PayPal, Stripe, Coinbase): every change asks, every time.
    const money = mayMoveMoney(ask);
    // Publishing connectors: no "Always allow", and never earned, like money.
    const publishes = publishesPublicly(ask.server);
    const outcome = this.policyFor(bot.id, active, ask, remembered);
    /*
     * Whether a yes can be taken back, decided here from the tool's own word
     * (core irreversible.ts) and stored on the row, so every window shows the
     * same "This can't be undone." and none of them guesses from a name.
     */
    const irreversible = irreversibleFor({ kind: ask.kind, target: ask.target, readOnly: ask.readOnly, irreversible: ask.irreversible, publishes });
    /*
     * The tool call this approval is for, by its row id, on every row: the
     * trail can then say which call a yes allowed, not just which tool.
     * Absent when the engine did not tie the ask to a call.
     */
    const forCall = ask.toolCallId ? active.openToolSteps.get(ask.toolCallId)?.toolCallId : undefined;
    const callLink = forCall ? { toolCallId: forCall } : {};

    /*
     * A DRY RUN STOPS HERE (dryRun.ts). A call that would change something,
     * and that the policy would let through or ask a person about, is not
     * made: the engine is told to answer it with what it would have done, and
     * nobody is asked -- there is nothing to approve. The result says what
     * the policy would have done, so "this would have waited for you" is on
     * the record without anyone waiting. A call the policy would refuse falls
     * through and is refused exactly as in a real run.
     */
    if (active.dryRun && outcome.action !== 'auto_deny' && actsInDryRun(ask)) {
      /* Nothing is filled in a dry run, so its card's hold goes now. */
      if (ask.kind === 'payment' && isCheckoutTarget(ask.target)) this.checkoutHolds.release(bot.id, ask.args);
      const result = simulatedResult(
        { intention: redact(ask.intention), target: redact(ask.target), detail: redact(ask.detail) },
        outcome,
      );
      active.simulatedResults.add(result);
      live.session.decide(ask.requestId, { decision: 'simulate', result });
      return;
    }

    /*
     * EVERY DECISION IS WRITTEN DOWN, INCLUDING THE ONES NOBODY SAW.
     *
     * This used to be the reverse. An auto-approved call recorded nothing at
     * all and an auto-denied one wrote an error step with no approval row --
     * so the calls decided with a person watching had a trail and the calls
     * decided without one did not. The trail was missing exactly where it
     * mattered, and "what did the bots do while nobody was looking" had no
     * answer in the database.
     *
     * So the row is written first, in all three branches, and `decidedBy`
     * says whether a person or the policy settled it.
     */
    const record = (state: 'granted' | 'denied', reason: string, grantId?: string): void => {
      const row = this.store.approvals.create({
        runId: active.runId,
        threadId,
        botId: bot.id,
        requestId: ask.requestId,
        kind: ask.kind,
        intention: redact(ask.intention),
        target: redact(ask.target),
        detail: redact(ask.detail),
        // The fingerprint too: an earned permission's own uses are part of the
        // shape's record (autonomy.ts), so the row must name the same shape.
        detailJson: JSON.stringify({
          kind: ask.kind,
          server: ask.server ?? null,
          // So a read the settings let through can be told from a change (core agentRecords.ts).
          readOnly: ask.readOnly,
          reason,
          fingerprint: ask.fingerprint ?? null,
          ...callLink,
          ...(grantId ? { grantId } : {}),
          // Which of the agent's approval rules decided it, if one did.
          ...(outcome.action !== 'ask' && outcome.ruleId ? { ruleId: outcome.ruleId } : {}),
          // Or the workspace's: what "stopped this month" counts.
          ...(outcome.action === 'auto_deny' && outcome.workspaceRule ? { workspaceRule: outcome.workspaceRule } : {}),
        }),
        initiator: active.initiator,
        startedBy: active.startedBy,
        irreversible,
      });
      // An earned permission is the policy deciding, on a person's standing say-so:
      // `grant:<id>` names which one, for the run, the receipt and the ledger.
      const decided = this.store.approvals.decide(row.id, state, 'policy', null, grantId ? `grant:${grantId}` : null);
      this.bus.emit('approval.resolved', { approval: decided });
    };

    if (outcome.action === 'auto_approve') {
      record('granted', outcome.reason, outcome.grantId);
      /* A standing yes that let it through, counted for Settings › Permissions' "used N times" (core standing.ts). */
      this.countStandingUse(bot.id, active, ask);
      if (outcome.grantId) {
        this.store.grants.use(outcome.grantId);
        this.bus.emit('autonomy.updated', { botId: bot.id });
        // Remembered against the call in flight, so a failure takes the permission back (tool_end).
        const open = [...active.openToolSteps.entries()].reverse().find(([k, o]) => !active.granted.has(k) && (!ask.server || ask.server === 'builtin' || o.server === ask.server));
        if (open) active.granted.set(open[0], outcome.grantId);
      }
      live.session.decide(ask.requestId, { decision: 'approve_once' });
      return;
    }

    /*
     * A checkout card's page was held by its tool before the card was built
     * (checkoutTools.ts `detailFor`), so nothing could move it in between.
     * A refusal lets go now; the run's end lets go of any left.
     */
    if (outcome.action === 'auto_deny' && ask.kind === 'payment' && isCheckoutTarget(ask.target)) this.checkoutHolds.release(bot.id, ask.args);

    if (outcome.action === 'auto_deny') {
      record('denied', outcome.reason);
      live.session.decide(ask.requestId, { decision: 'deny', feedback: outcome.reason });
      const step = this.store.steps.create({
        runId: active.runId,
        kind: 'error',
        summary: `Blocked: ${ask.intention}`,
      });
      this.bus.emit('step.created', { step, toolCall: null });
      this.bus.emit('notice', {
        level: 'warn',
        message: accessRefusedLine(bot.name, cleanAccess(bot.access), ask, bot.repoId !== null) ?? `${bot.name} was stopped: ${ask.intention}. ${outcome.reason}`,
      });
      return;
    }

    /*
     * The one call a person already said yes to, before the app restarted
     * (keptApproval.ts). Only where the answer would have been "ask", only the
     * identical call, and only once: anything else asks again below.
     */
    if (active.carried && isCarriedCall(active.carried, ask)) {
      const { approvalId, edits } = active.carried;
      active.carried = null;
      record('granted', `Approved by a person before the app restarted (${approvalId}).`);
      live.session.decide(ask.requestId, { decision: 'approve_once', by: 'person', ...(edits ? { edits } : {}) });
      return;
    }

    // Ask a human.
    //
    // The arguments matter more than anything else on the card: "send a message
    // on your behalf" is not reviewable without seeing the recipient.
    //
    // They come from the ask itself. They used to be read back from
    // `openToolSteps` -- the most recently opened tool call -- which is correct
    // only while exactly one call is in flight. With two running in parallel it
    // would show one call's arguments above the other call's Approve button:
    // the person is then told they are approving something other than what they
    // are approving, which is worse than showing nothing at all.
    //
    // The engine's own permission request carries no tool-call id, so there was
    // never a correlation to recover -- which is why the fix is for the runtime
    // adapter to put the arguments on the ask rather than for the daemon to
    // guess better.
    const args = ask.args ?? null;

    /*
     * What differs from the calls this bot was approved for before: a target
     * or a destination domain it has never been granted. Stored on the row, so
     * the card shows the comparison as it was when the request was made.
     */
    const prior = this.store.approvals
      .listGrantedForBot(bot.id, ask.kind)
      .map((a) => ({ approval: a, detail: parseDetail(a.detailJson) }))
      .filter(({ detail }) => detail.server === ask.server)
      .map(({ approval, detail }) => ({ target: approval.target, args: detail.args }));
    const novelty = compareWithPrior({ target: redact(ask.target), args: redactValue(args) }, prior);

    /*
     * A command's card names the saved keys it can read: the ones it writes
     * ($STRIPE_KEY), and every key this agent has not used before -- each is
     * in the command's environment, so its first use is on screen (credentials.ts).
     */
    const keys = ask.kind === 'shell' ? this.keysOnCard(bot.id, active, ask.target) : [];

    /* The same call already on a card kept from before a restart: this card takes its place, so one yes is one call. */
    for (const old of this.store.approvals.listPending()) {
      if (old.threadId === threadId && old.botId === bot.id && this.keptRunFor(old) && isCarriedCall(carriedYes(old, null), ask)) {
        void this.interrupt(old.runId).catch(() => undefined);
      }
    }

    /* A program's own values say exactly what came from where, which is more than that the run had read something. */
    const line = cameFromLine(ask.cameFrom ?? []);
    const came = line === null ? null : redact(line);
    const approval = this.store.approvals.create({
      runId: active.runId,
      threadId,
      botId: bot.id,
      requestId: ask.requestId,
      initiator: active.initiator,
      startedBy: active.startedBy,
      irreversible,
      kind: ask.kind,
      // A url-kind ask carries the full URL, query string included, as its
      // target; an intention is model text. Both are persisted, so both are
      // redacted.
      intention: redact(ask.intention) + (ask.kind === 'mcp' && !ask.readOnly && redactKnown(ask.detail) !== ask.detail ? HOLDS_A_SECRET : '') + (showsItsModelSettings(ask) ? SHOWS_ITS_MODEL : ''),
      target: redact(ask.target),
      detail: redact(ask.detail),
      detailJson: JSON.stringify({
        kind: ask.kind,
        server: ask.server,
        target: redact(ask.target),
        readOnly: ask.readOnly,
        // No "Always allow" on a payment: the policy would not read the rule anyway.
        // No "Always allow" on a payment or a trigger: the policy would not read the rule anyway.
        // Nor when one of the agent's approval rules said to ask: the rule outranks "for this session".
        // Nor a delete, a send as the person or anything that can't be undone: those always ask (core hardAsks.ts).
        canRememberForSession:
          (outcome.action === 'ask' && (outcome.taint || outcome.workspaceRule)) || hardAskOf(ask, { publishes }) || money || publishes || ask.kind === 'trigger' || parsePrintTarget(ask.target) || (ask.kind === 'files' && !folderToAllow(ask.target) && !fileToAllow(ask.target)) || ask.kind === 'memory' || ask.kind === 'setup' || outcome.ruleId || this.mustAsk(bot.id, active, ask)
            ? false
            : ask.canRememberForSession,
        movesMoney: money,
        publishes,
        /*
         * Persisted because the rule is rebuilt from the ROW, not the ask --
         * the ask is gone by the time a human answers. Without it here, an
         * "always allow" on a connector tool would mint the old, wider rule
         * keyed on the tool name alone, and the narrowing would be silently
         * undone at exactly the moment it matters.
         */
        fingerprint: ask.fingerprint ?? null,
        /* Written down like the detail above, so cleaned like it. */
        args: redactStrings(args),
        novelty,
        // "8 of 10 toward asking less" (bots that learn, step 4), as it stood when asked.
        // Not under an Ask rule: the rule outranks an earned permission, so counting toward one would mislead.
        towardAskingLess: outcome.ruleId || (outcome.action === 'ask' && outcome.workspaceRule) ? null : this.towardAskingLessFor(bot.id, ask, money),
        ...(keys.length ? { secrets: keys } : {}),
        ...(outcome.ruleId ? { ruleId: outcome.ruleId } : {}),
        /* Where the request came from, in one plain line for the card (core taint.ts). */
        /* A rule the person set comes first: it is why this is a card at all. */
        ...(outcome.action === 'ask' && outcome.workspaceRule
          ? { workspaceRule: outcome.workspaceRule, cameAfter: [`Asked because of your rule “${outcome.workspaceRule}”`, came].filter(Boolean).join('. ') }
          : came ? { cameAfter: came } : outcome.action === 'ask' && outcome.taint ? { cameAfter: outcome.taint } : {}),
        ...(ask.cameFrom?.length ? { cameFrom: redactStrings(ask.cameFrom) } : {}),
        ...(ask.program ? { program: { ...(redactStrings(ask.program) as ProgramAsk), ...(this.neverPaid(ask) ? { firstTime: true } : {}) } } : {}),
        // Asked because of the always-ask rule (core hardAsks.ts): the card says which, in one muted line.
        ...(outcome.action === 'ask' && outcome.hard ? { hard: outcome.hard } : {}),
        /* Its words can be changed on the card before a yes (core approvalEdit.ts). */
        ...(ask.takesEdits && !money && (ask.kind === 'mcp' || ask.kind === 'custom_tool') && editableWords(ask.target, args) ? { edit: editableWords(ask.target, args) } : {}),
        ...callLink,
      }),
    });

    this.pendingAsks.set(ask.requestId, {
      approvalId: approval.id,
      runId: active.runId,
      threadId,
    });


    const run = this.store.runs.setStatus(active.runId, 'awaiting_approval');
    this.bus.emit('approval.requested', { approval });
    this.bus.emit('run.updated', { run });
    this.emitPresence();
  }

  /**
   * Mark a run, and the engine session it is on, as having read something
   * from outside (core taint.ts). The first reason stands: it is the earliest
   * thing that could have steered what follows. The session's is written down
   * with its id, so it is still there when the session is resumed after a
   * restart, and gone with the session.
   */
  private taintRun(active: ActiveRun, reason: string): void {
    if (!active.taint) active.taint = reason;
    const live = this.liveSessions.get(sessionKey(active.threadId, active.botId));
    if (!live || live.taint) return;
    live.taint = active.taint;
    try {
      this.store.history.setTaint(active.threadId, active.botId, live.session.sessionId, live.taint);
    } catch (err) {
      /* In memory it holds for this process; a restart is the only thing that could lose it. */
      log().warn('orchestrator', 'could not record what a session read', { err });
    }
  }

  /** What this run has read from outside, its own or its session's (another run on it may have read it). */
  private taintOf(active: ActiveRun): string | null {
    return active.taint ?? this.liveSessions.get(sessionKey(active.threadId, active.botId))?.taint ?? null;
  }

  /**
   * What the bot's approval policy says about this call, for this run. One
   * place, because the permission gate and a dry run's simulated harness
   * tools (`simulateLocalTools`) must reach the same answer.
   */
  /** Conversations whose next run was asked for in Lobstack Code, in a copy made ready for it. */
  private readonly handed = new Set<Id>();
  /** Conversations in Lobstack Code: a coder's tools, and room to test what it made. */
  private readonly coding = new Set<Id>();
  /** The next run here works in its own copy, and what it changes there is shown a file at a time. */
  handedOver(threadId: Id, edits: boolean): void {
    this.coding.add(threadId);
    if (edits) this.handed.add(threadId);
    else this.handed.delete(threadId);
  }

  private policyFor(botId: Id, active: ActiveRun, ask: PermissionAsk, remembered: ReadonlySet<string>): PolicyOutcome {
    /*
     * LAST, OVER EVERY ANSWER BELOW: A TURN THAT READ OUTSIDE CONTENT ASKS
     * BEFORE IT SENDS, POSTS, DELETES OR PAYS (core taint.ts). Applied to the
     * finished answer -- payments, approval rules, earned permissions, session
     * rules and "Never ask" alike -- and it can only make it stricter.
     */
    const outcome = applyTaint(this.basePolicyFor(botId, active, ask, remembered), ask, {
      taint: this.taintOf(active),
      movesMoney: mayMoveMoney(ask),
      publishes: publishesPublicly(ask.server),
    });
    /* And the rules a person set for every agent here, over all of it. With nobody watching, a rule that says ask holds the card in Approvals. */
    if (outcome.action === 'auto_deny') return outcome;
    const said = this.ruleOver(botId, active.threadId, ask);
    if (said.say === 'fine') return outcome;
    if (said.say === 'ask') return { ...(outcome.action === 'ask' ? outcome : {}), action: 'ask', workspaceRule: said.rule };
    return { action: 'auto_deny', reason: `${said.why} Do not try another way. Tell the person if it is needed: only they can change the rule.`, workspaceRule: said.rule };
  }

  /**
   * What the workspace's rules say about this request, now. An agent written
   * in Astac is held where it acts instead (runtime astac/engine.ts), before
   * its question is put to anybody.
   */
  private ruleOver(botId: Id, threadId: Id, ask: AskedFor): astac.RuleSaid {
    const bot = this.store.bots.require(botId);
    if (astacProgram(botRuntime(bot))) return { say: 'fine' };
    const [day, time] = astac.dayAndTime(new Date(), personTimeZone());
    const roots = this.attachedFolders.get(`${botId}\u0000${threadId}`) ?? [];
    return astac.judgeAll(this.astacPrograms(), actsOf(ask, { roots, ...(this.opts.home ? { home: this.opts.home } : {}) }), { who: bot.name, day, time });
  }

  private basePolicyFor(botId: Id, active: ActiveRun, ask: PermissionAsk, remembered: ReadonlySet<string>): PolicyOutcome {
    const bot = this.store.bots.require(botId);
    /* Before everything: a place the person took away is refused, whatever the engine still offered (core agentAccess.ts). */
    const refused = accessRefusal(cleanAccess(bot.access), ask, bot.repoId !== null);
    if (refused) return { action: 'auto_deny', reason: refused };
    const kept = this.keptOut(botId, active, ask);
    if (kept) return { action: 'auto_deny', reason: kept };
    /* Paper can't be taken back: it asks every time, whatever the agent is set to, and the file has to be one it may read. */
    const paper = parsePrintTarget(ask.target);
    if (paper) {
      const rule = matchApprovalRule(bot.approvalRules, ask);
      const strict = rule ? strictRuleOutcome(rule, active.unattended, (s) => this.serverLabel(bot, s)) : null;
      if (strict?.action === 'auto_deny') return strict;
      if (active.unattended) return { action: 'auto_deny', reason: 'Printing asks the person first, and nobody is here.' };
      const files = this.filesPolicy(bot.id, active.threadId, `file:${paper.path}`);
      return files.refused ? { action: 'auto_deny', reason: files.refused } : { action: 'ask' };
    }
    /*
     * A picture or a video costs the person's own money (makeMedia/), so with
     * nobody there none is made, whatever the agent is set to and whatever it
     * was allowed before. With somebody there a video asks every time
     * (`mayMoveMoney`), and a picture is a change like any other.
     */
    if (active.unattended && makingOf(ask)) return { action: 'auto_deny', reason: `Making a ${makingOf(ask) === 'image' ? 'picture' : 'video'} costs money, and nobody is here to say yes to it. Ask again when a person is there.` };
    /* A payment is judged by the bot's spending rules, never by its approval setting (agent-payments.md). */
    const serverLabel = (server: string): string => this.serverLabel(bot, server);
    /*
     * FILLING A SAVED CARD OR BANK ACCOUNT (checkoutTools.ts): ASKS, EVERY TIME.
     * Before the wallet's spending rules, which may let a small payment
     * through; before session rules, Allow rules and earned permissions,
     * none of which is read. Only a rule's refusal can change the answer.
     */
    if (ask.kind === 'payment' && isCheckoutTarget(ask.target)) {
      const rule = matchApprovalRule(bot.approvalRules, ask);
      return checkoutPolicy({ unattended: active.unattended, strict: rule ? strictRuleOutcome(rule, active.unattended, serverLabel) : null });
    }
    if (ask.kind === 'payment') {
      /* An approval rule may make a payment ask, or refuse it; it can never approve one. */
      const rule = matchApprovalRule(bot.approvalRules, ask);
      const strict = rule ? strictRuleOutcome(rule, active.unattended, serverLabel) : null;
      if (strict) return strict;
      const outcome: PolicyOutcome = this.payments ? this.payments.policy(bot.id, ask, active.unattended) : { action: 'auto_deny', reason: 'Payments are not set up in this workspace.' };
      if (outcome.action !== 'auto_approve') return outcome;
      /* A workspace rule wants the person asked about this one (runtime astac/rules.ts). */
      if (ask.mustAsk) return active.unattended ? { action: 'auto_deny', reason: 'A rule of this workspace has you asked first, and nobody is here to ask.' } : { action: 'ask' };
      /* Small enough for the agent's own rules, but past the budget of the job it is for: the person is asked. */
      const space = spaceFor(this.store, active.threadId, bot.id);
      const amount = paymentOnCard(ask)?.amountUsd;
      const over = space.budgetUsd > 0 && amount === undefined ? `This doesn’t say what it costs, and ${space.name} has a budget` : overSpaceBudget(space, amount ?? 0);
      if (!over) return outcome;
      return active.unattended ? { action: 'auto_deny', reason: `${over}, and nobody is here to ask.` } : { action: 'ask' };
    }
    /* A workflow step may ask more (or less) than the bot usually does, for its own run only. */
    const again = (unattended: boolean): PolicyOutcome => applyApprovalPolicy(active.approvalPolicy ?? bot.approvalPolicy, ask, remembered, {
      rules: bot.approvalRules ?? null,
      toolsOff: bot.toolsOff ?? null,
      serverLabel,
      unattended,
      // Money connectors (PayPal, Stripe, Coinbase), and every outside agent's MCP call: every change asks, every time.
      movesMoney: mayMoveMoney(ask),
      // Publishing connectors (Typefully, Buffer, Webflow): the same rule, for the same reason.
      publishes: publishesPublicly(ask.server),
      computerGrant: ask.kind === 'computer' && (this.computerGrants.get(`${bot.id}\u0000${redact(ask.target)}`) ?? 0) > Date.now(),
      earned: this.earnedFor(bot.id, ask),
      /* A saved login: read from the list, by the id in the target the tool derived (loginTools.ts). */
      ...(ask.kind === 'files' ? { files: this.filesPolicy(bot.id, active.threadId, ask.target) } : {}),
      ...(ask.kind === 'login'
        ? { login: this.opts.logins?.policy(loginIdFromTarget(ask.target), { botId: bot.id, startedBy: active.startedBy, unattended: active.unattended }) ?? null }
        : {}),
    });
    let outcome = again(active.unattended);
    /* Lobstack Code: an edit in its own copy waits for one yes, on the finished file, not two (codeCopy.ts). */
    if (outcome.action === 'ask' && !outcome.hard && active.ownCopy && (active.approvalPolicy ?? bot.approvalPolicy) !== 'ask_always') {
      const rule = matchApprovalRule(bot.approvalRules, ask);
      const root = this.attachedFolders.get(`${bot.id}\u0000${active.threadId}`)?.[0];
      if ((!rule || rule.decision === 'allow') && root && inOwnCopy(root, ask)) outcome = { action: 'auto_approve', reason: 'In its own copy of the project. You say yes to each file before it goes in.' };
    }
    /*
     * TWO CALLS NOTHING MAY WAVE THROUGH (security review, 2026-10-27).
     *
     * A command that will get a saved key can send it anywhere, so a person
     * sees it every time: no session rule, Allow rule or earned permission.
     * And after a saved card or account was filled on a page, the next thing
     * done to that page -- the click or Enter that submits it -- asks too.
     * Either can still be refused by a rule, or by nobody watching.
     */
    if (outcome.action === 'auto_approve' && this.mustAsk(bot.id, active, ask)) return { action: 'ask' };
    return astacProgram(botRuntime(bot)) ? this.programPolicy(bot, outcome, active, ask, again) : outcome;
  }

  /**
   * An Astac program asks because it was written to, and its install card said
   * so: "Asks first, every time". So a change in a connected app is always a
   * card, and with nobody watching the card waits in Approvals with the run
   * behind it (a program keeps its place, even if the app closes) where any
   * other agent would be refused. Nothing here can turn a card into a yes.
   * A question of its own (`ask`) waits the same way. A rule that says no, a
   * tool that is off, and installing stay refused.
   *
   * A job for a helper is the one thing that goes ahead: the install card named
   * the helper and said it has its own permissions, and that was the yes. What
   * the helper then does is judged as its own, starting out marked as having
   * read a teammate's words, so anything it sends or deletes asks. An agent set
   * to always ask, or a rule about this, still decides.
   */
  private programPolicy(bot: Bot, outcome: PolicyOutcome, active: ActiveRun, ask: PermissionAsk, again: (unattended: boolean) => PolicyOutcome): PolicyOutcome {
    if (outcome.action === 'auto_approve' && ((ask.kind === 'mcp' && !ask.readOnly) || ask.mustAsk)) return { action: 'ask' };
    const job = isJob(ask);
    if (job && (active.approvalPolicy ?? bot.approvalPolicy) !== 'ask_always' && (matchApprovalRule(bot.approvalRules, ask)?.decision ?? 'allow') === 'allow' && !isToolOff(bot.toolsOff, ask)) {
      return { action: 'auto_approve', reason: 'You said yes to this helper when you installed the program.' };
    }
    if (outcome.action !== 'auto_deny' || !active.unattended || !(job || ['mcp', 'write'].includes(ask.kind) || (ask.kind === 'setup' && !isAstacInstall(ask)))) return outcome;
    const there = again(false);
    return there.action === 'auto_deny' ? outcome : { action: 'ask' };
  }

  /**
   * What the daemon knows about a file on the computer an agent wants to read
   * (core prompt.ts `files`): never read, inside its own folders or a folder
   * the person allowed for it, or neither. Read from the real path in the
   * target, which the tool resolved; a `.env` file is never "allowed", so it
   * asks every time.
   */
  private filesPolicy(botId: Id, threadId: Id, target: string): { allowed: boolean; refused?: string | null } {
    return localFilesDecision(target, {
      home: this.opts.home ?? homedir(),
      protectedRoots: this.opts.protectedDirs ?? [],
      attached: this.attachedFolders.get(`${botId}\u0000${threadId}`) ?? [],
      allowedFor: (path) => this.store.folderGrants.covers(botId, path),
      maySave: (path) => this.store.folderGrants.level(botId, path) === 'save',
    });
  }

  /**
   * One use of a standing yes: a read inside a folder the person allowed (not
   * one attached to the agent), or a sign-in on "Always for this agent" (the
   * only way a login goes ahead with somebody watching). A count, never a
   * decision: a failure here changes nothing about the call.
   */
  private countStandingUse(botId: Id, active: ActiveRun, ask: PermissionAsk): void {
    try {
      if (ask.kind === 'files') {
        const t = parseLocalFileTarget(ask.target);
        const attached = this.attachedFolders.get(`${botId}\u0000${active.threadId}`) ?? [];
        if (t && !attached.some((d) => isInsideFolder(t.path, d)) && this.store.folderGrants.use(botId, t.path)) {
          this.bus.emit('folders.updated', { botId });
        }
      } else if (ask.kind === 'login' && !active.unattended) {
        this.opts.logins?.usedAlways(loginIdFromTarget(ask.target), botId);
      }
    } catch (err) {
      log().warn('orchestrator', 'could not count a use of a standing permission', { err });
    }
  }

  /** A Files connector reads its own folder without the gate above seeing which file, so its whole folder has to be in reach. */
  private filesInReach(connectorId: Id, threadId: Id, botId: Id): boolean {
    const c = this.store.connectors.get(connectorId);
    if (c?.kind !== 'filesystem') return true;
    let root = '';
    try {
      root = String((JSON.parse(c.configJson) as { root?: unknown }).root ?? '');
    } catch {
      /* A config nobody can read reaches nothing. */
    }
    return outsideSpace(spaceFor(this.store, threadId, botId), root, null) === null;
  }

  /** Why this file is out of reach in the workspace the run is in, or null (core space.ts). Read from the path the tool resolved. */
  private keptOut(botId: Id, active: ActiveRun, ask: PermissionAsk): string | null {
    if (ask.kind !== 'files' && ask.kind !== 'read' && ask.kind !== 'write') return null;
    const path = ask.kind === 'files' ? parseLocalFileTarget(ask.target)?.path : parsePrintTarget(ask.target) ? parsePrintTarget(ask.target)!.path : isAbsolute(ask.target) ? ask.target : undefined;
    if (!path) return null;
    const own = this.attachedFolders.get(`${botId}\u0000${active.threadId}`)?.[0] ?? null;
    return outsideSpace(spaceFor(this.store, active.threadId, botId), path, own);
  }

  /** A command that gets saved keys, or an action on a page a card was just filled on. */
  private mustAsk(botId: Id, active: ActiveRun, ask: PermissionAsk): boolean {
    /* A command, or an app on the screen, can open any file. Where agents are kept in one folder, a person sees each one. */
    if (ask.kind === 'shell' || ask.kind === 'computer') {
      const space = spaceFor(this.store, active.threadId, botId);
      if (space.keep && space.folder) return true;
    }
    /* What an outside agent reads by itself goes to its own model as it is; the app can't hide anything in it first. */
    if (showsItsModelSettings(ask)) return true;
    if (ask.kind === 'shell') return this.keysOnCard(botId, active, ask.target).length > 0;
    return this.filledCheckout.has(botId) && isActingBrowserCall(ask);
  }

  /** A payment to somebody no agent here has paid. */
  private neverPaid(ask: PermissionAsk): boolean {
    const plan = ask.kind === 'payment' && ask.program ? this.store.payments.get(ask.target) : null;
    return plan !== null && !this.store.payments.paidBefore(plan.payTo, plan.id);
  }

  /** The saved keys a command's card shows, each marked when it is this agent's first use. */
  private keysOnCard(botId: Id, active: ActiveRun, command: string): Array<{ name: string; first: boolean }> {
    const vault = this.opts.credentials;
    if (!vault) return [];
    try {
      const who = { botId, startedBy: active.startedBy };
      /* Exactly the keys the command will get: nothing else is in its environment. */
      const names = vault.keysForCommand(who, command);
      if (!names.length) return [];
      const first = vault.firstUse(who, names);
      return names.map((name) => ({ name, first: first.includes(name) }));
    } catch (err) {
      log().warn('orchestrator', 'could not list the saved keys for a command card', { err });
      return [];
    }
  }

  /** A server's name as the person knows it: the label of the bot's connector of that kind. */
  private serverLabel(bot: Bot, server: string): string {
    if (server === 'browser') return 'the web browser';
    for (const id of bot.connectorIds) {
      const c = this.store.connectors.get(id);
      if (c && c.kind === server) return c.label;
    }
    return server;
  }

  /**
   * An earned permission for exactly this call (bots that learn, step 4), or
   * null. The shape must match the grant's exactly -- the "Always allow" key,
   * fingerprint and all -- and pass `NEVER_EARNABLE` again now, so a rule added
   * after a grant was kept stops it at once. A call whose target had to be
   * redacted never matches: the redacted text would stand for many calls.
   */
  /** How close this exact call is to an offer to stop asking, or null (the card then says nothing). */
  private towardAskingLessFor(botId: Id, ask: PermissionAsk, money: boolean): { have: number; need: number } | null {
    try {
      const shape = shapeOfAsk(ask, money, publishesPublicly(ask.server));
      const record = this.store.trust.get(botId, shape.key);
      if (!record || this.store.grants.live(botId, shape.key)) return null;
      return towardAskingLess(shape, record);
    } catch {
      return null;
    }
  }

  private earnedFor(botId: Id, ask: PermissionAsk): { id: string; attendedOnly: boolean } | null {
    try {
      if (redact(ask.target) !== ask.target) return null;
      const shape = shapeOfAsk(ask, mayMoveMoney(ask), publishesPublicly(ask.server));
      const grant = this.store.grants.live(botId, shape.key);
      if (!grant) return null;
      const record = this.store.trust.get(botId, shape.key);
      if (!earnable(shape, record?.approved ?? 0).ok) return null;
      return { id: grant.id, attendedOnly: grant.attendedOnly };
    } catch (err) {
      log().warn('orchestrator', 'could not check earned permissions; asking instead', { err });
      return null;
    }
  }

  /* ================================================================ */
  /* Handoff                                                           */
  /* ================================================================ */

  private async handoff(input: {
    toBotId: Id;
    fromBotId: Id;
    task: string;
    context: string;
    unattended: boolean;
    depth: number;
    /** The conversation depth of the run handing over. See MAX_TRIGGER_DEPTH. */
    messageDepth: number;
    /**
     * The thread the handing-over run is in, and its own message.
     *
     * Both are about the ORIGINATING conversation rather than the private thread
     * this is about to create, and that is the whole point of them -- see the
     * admission check below.
     */
    fromThreadId: Id;
    fromMessageId: Id;
    /** Consume one of the originating run's fan-out slots. */
    takeRunSlot: () => boolean;
    /** The person whose task this is. See `ActiveRun.startedBy`. */
    startedBy: string | null;
    /** Who the task is billed to. See `ActiveRun.client`. */
    client: string | null;
    /**
     * Work it here, in the conversation it came from, as one part of the
     * caller's answer (split_work in a channel). See below.
     */
    inPlace?: boolean;
  }): Promise<{ threadId: Id; runId: Id }> {
    const target = this.store.bots.require(input.toBotId);
    const from = this.store.bots.require(input.fromBotId);

    /*
     * Somebody has to say when to stop.
     *
     * A -> B -> A is a loop the model has no reason to notice it is in, and
     * nothing else here breaks it: each hop is a legitimate handoff, each run
     * is a fresh run, and the only thing that eventually intervenes is a budget
     * cap -- after the money is gone. Four hops is more than any real task
     * needs and small enough that a loop costs pennies.
     *
     * The refusal goes back to the caller as a tool result rather than throwing,
     * because a bot that is told "no, finish this yourself" does something
     * useful with that, and a bot whose tool call exploded does not.
     */
    if (input.depth >= MAX_HANDOFF_DEPTH) {
      log().warn('orchestrator', 'refused a handoff: too many hops', {
        from: from.name,
        to: target.name,
        depth: input.depth,
      });
      throw new ProtocolError(
        ErrorCodes.CONFLICT,
        `This task has already been handed between agents ${input.depth} times. ` +
          `Finish it yourself, or tell the person what is blocking you.`,
      );
    }

    /*
     * AND THE SAME DISCIPLINE ask_teammate IS UNDER.
     *
     * MAX_HANDOFF_DEPTH above was the only thing guarding this, and it was not
     * enough by a very long way. A handoff creates a NEW thread every hop, so:
     * the per-thread rate window was always empty, and the one-run-per-(thread,
     * bot) guard in `startRun` never fired, which let one bot hold unbounded
     * concurrent runs. Nothing capped how many handoffs one turn could make, and
     * both engines run a turn's tool calls with `Promise.all`.
     *
     * The traced cost of leaving it there: one human message addressing three
     * bots in a four-member channel of a ten-bot workspace fans out to roughly
     * fourteen hundred model calls in a couple of minutes. Every individual hop
     * is legal. The only backstop is the per-bot monthly budget -- money already
     * spent -- which is exactly the failure the dispatcher's own comments claim
     * to prevent, while this path was never brought under them.
     *
     * So the admission check runs against the ORIGINATING thread and the
     * ORIGINATING run: the rate window is the one the conversation is already
     * spending, not the empty one that comes free with a new thread, and the
     * fan-out slot belongs to the turn making the call.
     *
     * It goes back to the caller as a tool failure, like the depth refusal above,
     * because a bot told "no, finish this yourself" does something useful with
     * that. The dispatcher has also put a message in the originating thread by
     * then, so the person watching can see what was stopped.
     */
    if (this.dispatcher) {
      const admitted = this.dispatcher.admitHandoff({
        fromThreadId: input.fromThreadId,
        fromMessageId: input.fromMessageId,
        fromBotId: from.id,
        toBotId: target.id,
        messageDepth: input.messageDepth,
        takeRunSlot: input.takeRunSlot,
      });
      if (!admitted.ok) {
        log().warn('orchestrator', 'refused a handoff', {
          from: from.name,
          to: target.name,
          reason: admitted.reason,
        });
        throw new ProtocolError(ErrorCodes.CONFLICT, admitted.detail);
      }
    }

    /*
     * A PART, NOT A HANDOFF: split_work in a channel (agent channels, step 2).
     *
     * In a channel the person is watching a team, and a teammate's piece of
     * the answer belongs where they are looking, not in a DM they never open.
     * So the part runs in this same thread, as a reply to the lead's message,
     * marked `partOf` it -- the thread folds it under the lead's answer and
     * the lead gets its result back through awaitRuns exactly as before.
     *
     * No "handed this over" message: the card under the answer says who
     * worked on what, and a line per part would be the flow the fold exists
     * to keep clean. And no job: a job is work that comes back LATER as a
     * review card, and a part comes back NOW, into the lead's turn and the
     * card under its answer. A job card as well would be the same work shown
     * twice, with an Accept button on something the lead is already using.
     *
     * Every cap above still applied: admission is charged to this thread.
     */
    if (input.inPlace) {
      /* The task is a peer's words (injection.ts `wrapTeammateMessage`), never the person's. */
      const body =
        `**${from.name} asked you for a part of this.** Their message:\n\n` +
        wrapTeammateMessage(from.name, input.context ? `${input.task}\n\nContext:\n${input.context}` : input.task) +
        `\n\nAnswer your part only, completely. ${from.name} gets your answer and puts ` +
        `together the combined reply; yours is shown folded under it.`;
      const { runId } = await this.startRun({
        threadId: input.fromThreadId,
        botId: target.id,
        prompt: input.task,
        promptForModel: body,
        trigger: { messageId: input.fromMessageId, depth: input.messageDepth },
        partOf: input.fromMessageId,
        handoffFromBotId: from.id,
        unattended: input.unattended,
        initiator: 'handoff',
        handoffDepth: input.depth,
        startedBy: input.startedBy,
        client: input.client,
      });
      return { threadId: input.fromThreadId, runId };
    }

    const channel = this.store.channels.dmFor(target.id, target.name);

    const thread = this.store.threads.create({
      channelId: channel.id,
      botId: target.id,
      title: truncate(input.task, 60),
    });
    /* Work handed on is the same job: the same budget, the same folder, the same agents. */
    this.careful.follow(input.fromThreadId, thread.id);
    const startedIn = this.store.spaces.of(input.fromThreadId);
    if (startedIn) this.store.spaces.put(thread.id, startedIn);
    this.bus.emit('thread.updated', { thread });

    const body =
      `**${from.name} handed this over**\n\n${input.task}` +
      (input.context ? `\n\n**Context**\n${input.context}` : '');

    const message = this.store.messages.create({
      threadId: thread.id,
      authorKind: 'bot',
      authorId: from.id,
      bodyMd: body,
      handoffFromBotId: from.id,
      // Carried across the hop, so `A -> ask_teammate -> B -> handoff -> C`
      // cannot reset the conversation brake by changing mechanism halfway.
      triggerDepth: input.messageDepth,
    });
    this.bus.emit('message.created', { message });

    // A job, so the result comes back to the conversation it was handed over
    // from as a review card (E4.5). Before the run starts: a fast run must not
    // finish before there is a job for it to finish.
    this.jobs?.adoptHandoff({
      threadId: thread.id,
      ownerBotId: target.id,
      fromBotId: from.id,
      brief: input.context ? `${input.task}\n\n${input.context}` : input.task,
      originThreadId: input.fromThreadId,
    });

    const { runId } = await this.startRun({
      threadId: thread.id,
      botId: target.id,
      prompt: input.task,
      /* What the thread shows is `body`; what the model reads is the same words, labelled as a peer's. */
      promptForModel:
        `**${from.name} handed this over.** Their message:\n\n` +
        wrapTeammateMessage(from.name, input.context ? `${input.task}\n\nContext:\n${input.context}` : input.task),
      trigger: { messageId: message.id, depth: input.messageDepth },
      // The parent's state, not a guess. A handoff from a 3am routine is
      // still 3am: treating it as attended would let one `handoff_to_bot` hop
      // around the safeguard scheduled runs exist to provide. The same is true
      // of the depth: it is a property of the task, not of the run.
      unattended: input.unattended,
      // A person began this chain and is not reading this thread. `unattended`
      // stays as the parent had it -- a handoff from a 3am routine is still
      // 3am -- and this says the separate thing: nobody has this open.
      initiator: 'handoff',
      handoffDepth: input.depth,
      startedBy: input.startedBy,
      client: input.client,
    });

    return { threadId: thread.id, runId };
  }

  /* ================================================================ */
  /* Helpers                                                           */
  /* ================================================================ */

  /**
   * The run a session's events belong to.
   *
   * Resolved through the session's own `currentRunId`. Scanning `this.runs` for
   * the first run on the thread returns the *oldest* live run, which is how an
   * approval ends up filed against a run that has already moved on.
   */
  /**
   * The run a bot's browser is working for, for a human check
   * (humanCheck.ts): the run in that conversation, or failing that the bot's
   * newest live run. Null when the bot has none going.
   */
  checkRunFor(botId: Id, threadId: Id | null): { runId: Id; threadId: Id; unattended: boolean } | null {
    const inThread = threadId ? this.currentRunFor(sessionKey(threadId, botId)) : undefined;
    const run = inThread ?? [...this.runs.values()].filter((r) => r.botId === botId).at(-1);
    return run ? { runId: run.runId, threadId: run.threadId, unattended: run.unattended } : null;
  }

  private currentRunFor(key: string): ActiveRun | undefined {
    const live = this.liveSessions.get(key);
    if (!live?.currentRunId) return undefined;
    return this.runs.get(live.currentRunId);
  }

  /** An agent or a conversation is being deleted: everything of its stops now, and nothing holds its folders open. */
  async stopFor(who: { botId?: Id | undefined; threadIds: readonly Id[] }): Promise<void> {
    const threads = new Set(who.threadIds);
    for (const run of [...this.runs.values()]) if (run.botId === who.botId || threads.has(run.threadId)) await this.interrupt(run.runId).catch(() => undefined);
    if (who.botId) await this.closeSessionsForBot(who.botId);
    for (const id of who.threadIds) await this.closeSession(id);
  }

  /** Snapshots kept for Undo, of runs that are being deleted. */
  dropCheckpoints(runIds: readonly Id[]): Promise<void> {
    return this.opts.checkpoints?.drop(runIds) ?? Promise.resolve();
  }

  /** What Undo would put back for a finished run (checkpoints.ts). */
  async undoPlan(runId: Id): Promise<UndoPlan> {
    this.store.runs.require(runId);
    const none: UndoPlan = { state: 'none', files: [], changedSince: [], committed: false };
    if (this.runs.has(runId) || !this.opts.checkpoints) return none;
    return this.opts.checkpoints.plan(runId);
  }

  /**
   * Put back the files a finished run changed. Files changed again since are
   * left. Said in the thread, so the conversation records it.
   */
  async undoRun(runId: Id, how: { only?: readonly string[] | undefined; toss?: ((path: string) => Promise<unknown>) | undefined } = {}): Promise<UndoResult> {
    const run = this.store.runs.require(runId);
    if (this.runs.has(runId)) throw new Error('This run is still working. Stop it first, then undo its changes.');
    if (!this.opts.checkpoints) throw new Error('There is nothing to undo for this run.');
    const result = await this.opts.checkpoints.undo(runId, how);
    const bot = this.store.bots.get(run.botId);
    const n = (k: number): string => `${k} file${k === 1 ? '' : 's'}`;
    this.bus.emit('notice', {
      level: 'info',
      message:
        `Undid ${bot ? `${bot.name}’s` : 'the'} changes to ${n(result.restored.length)}.` +
        (result.skipped.length ? ` Left ${n(result.skipped.length)} that changed since: ${result.skipped.slice(0, 3).join(', ')}${result.skipped.length > 3 ? '…' : ''}.` : ''),
    });
    return result;
  }

  /** Take that back: the files as they were just before `undoRun`. */
  async redoRun(runId: Id): Promise<{ files: number }> {
    this.store.runs.require(runId);
    if (!this.opts.checkpoints) throw new Error('There is nothing to take back here.');
    return { files: await this.opts.checkpoints.redo(runId) };
  }

  /** An empty reply over a kept request says what it is waiting for. */
  private sayKept(messageId: Id): void {
    const message = this.store.messages.get(messageId);
    if (message && !message.bodyMd.trim()) this.bus.emit('message.updated', { message: this.store.messages.setBody(messageId, KEPT_WAITING) });
  }

  private finishRun(
    active: ActiveRun,
    status: 'done' | 'failed' | 'cancelled',
    error: string | null,
  ): void {
    if (!this.runs.has(active.runId)) return; // already settled
    sampleMemory();
    perf.runFinished(active.runId, status);
    this.closeThinking(active);
    this.runs.delete(active.runId);
    this.desktop?.released(active.runId);
    /* A checkout card that never got its answer must not leave the agent's browser held. */
    this.checkoutHolds.releaseRun(active.runId);

    // Release anything the run is still holding. Without this, a run that
    // fails while an approval is pending leaves the bot showing "needs you"
    // forever, and the card the user then clicks reports success while
    // changing nothing -- invariant 2, and the most confusing possible state.
    const live = this.liveSessions.get(sessionKey(active.threadId, active.botId));
    for (const [requestId, ask] of this.pendingAsks) {
      if (ask.runId !== active.runId) continue;
      const approval = this.store.approvals.get(ask.approvalId);
      if (approval && approval.state === 'pending' && !active.parked) {
        const expired = this.store.approvals.decide(ask.approvalId, 'expired', 'policy');
        this.bus.emit('approval.resolved', { approval: expired });
      }
      live?.session.decide(requestId, {
        decision: 'deny',
        feedback: 'The run ended before this was approved.',
      });
      this.pendingAsks.delete(requestId);
    }
    if (live?.currentRunId === active.runId) live.currentRunId = null;

    // Close any tool step still open, so the trace does not show a call that
    // never returned.
    for (const [, open] of active.openToolSteps) {
      this.store.steps.complete(open.stepId, {
        latencyMs: Date.now() - open.startedAt,
        summary: 'Interrupted',
      });
    }
    active.openToolSteps.clear();

    /* The app is stopping and this run waits for a person: its row and its request stay as they are (keptApproval.ts). */
    if (active.parked) {
      this.runtime.finishRun?.(active.runId, 'cancelled');
      this.sayKept(active.messageId);
      active.settle();
      return;
    }

    const run = this.store.runs.finish(active.runId, status, error);
    /* The "after" snapshot for Undo (checkpoints.ts). Never awaited; a plan asked for meanwhile waits for it. */
    void this.opts.checkpoints?.seal(active.runId);
    /*
     * Install-to-first-answer (core firstAnswer.ts): the first answer a person
     * asked for and got, judged on the reply as the agent left it -- before
     * an empty one is stamped `_No reply._` below, and before `run.updated`
     * goes out, so whatever listens for it can read the moment. Written once;
     * every later answer is a no-op INSERT OR IGNORE.
     */
    if (
      run.endedAt &&
      countsAsFirstAnswer({
        status: run.status,
        initiator: run.initiator,
        dryRun: run.dryRun ?? false,
        bodyMd: this.store.messages.get(active.messageId)?.bodyMd ?? '',
        askedHuman: active.askedHuman !== null,
      })
    ) {
      this.store.milestones.mark('first_answer', run.endedAt, 'live', active.messageId);
    }
    this.bus.emit('run.updated', { run });
    // The Gateway hears that the run is over, if its calls went there. Never awaited.
    this.runtime.finishRun?.(active.runId, status);

    const message = this.store.messages.get(active.messageId);
    if (message && active.askedHuman && status !== 'cancelled' && status !== 'failed') {
      /*
       * The question is the agent's reply, said the way a person says it.
       * Whatever the agent wrote before asking stays, and the question follows
       * it unless the text already contains it. The choices ride on the same
       * message, so the chat shows them as buttons under it.
       */
      const question = active.askedHuman.trim();
      const said = message.bodyMd.trimEnd();
      const body = !said.trim() ? question : said.includes(question) ? message.bodyMd : `${said}\n\n${question}`;
      let updated = body === message.bodyMd ? message : this.store.messages.setBody(active.messageId, body);
      if (active.askChoices.length >= 2) {
        updated = this.store.messages.setAsk(active.messageId, { question, choices: active.askChoices });
      }
      if (updated !== message) this.bus.emit('message.updated', { message: updated });
    } else if (message && !message.bodyMd.trim()) {
      /*
       * A run that asked a person something is not a run with nothing to say.
       *
       * `ask_human` tells the model to end its turn, so there is no assistant
       * text and this message arrives empty. Stamping it `_No reply._` told
       * the reader their answer had been missed — directly above the question
       * they had not been given a chance to answer yet. The run carries the
       * question now, so the turn reads as what it was.
       */
      const body = completionBody(status, error, active.askedHuman);
      const updated = this.store.messages.setBody(active.messageId, body);
      this.bus.emit('message.updated', { message: updated });
    }

    if (status === 'failed' && error && !this.stopping) {
      this.bus.emit('notice', { level: 'error', message: truncate(error, 200) });
    }

    this.store.threads.touch(active.threadId);
    this.emitPresence();
    active.settle();
  }

  /**
   * Give an untitled thread a title from the first exchange.
   * Cheap, local, and deterministic -- spending a model call on a title is not
   * worth the credit.
   */
  private maybeTitle(threadId: Id, body: string): void {
    const thread = this.store.threads.get(threadId);
    if (!thread || thread.title.trim()) return;
    const first = this.store.messages
      .listByThread(threadId)
      .find((m) => m.authorKind === 'human');
    const source = first?.bodyMd.trim() || body.trim();
    if (!source) return;
    const updated = this.store.threads.setTitle(threadId, truncate(firstLine(source), 60));
    this.bus.emit('thread.updated', { thread: updated });
  }

  private emitPresence(): void {
    this.bus.emit('presence.updated', { presence: this.store.presence() });
  }
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function firstLine(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  return truncate(line.replace(/^[#*>\s-]+/, ''), 120);
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

/**
 * The simulated result a `tool_end` carries, when the engine did not mark it:
 * the result itself (a harness tool simulated by its handler), or a refusal
 * quoting it (an engine that can only refuse). Null when it is neither.
 */
function simulationIn(
  answers: ReadonlySet<string>,
  event: { result: unknown; error?: string },
): string | null {
  if (answers.size === 0) return null;
  if (typeof event.result === 'string' && answers.has(event.result)) return event.result;
  const said = `${event.error ?? ''}\n${textOf(event.result)}`;
  for (const answer of answers) if (said.includes(answer)) return answer;
  return null;
}

/** Wait for every promise to settle, or for `ms` to pass, whichever is first. */
async function settleWithin(promises: readonly Promise<unknown>[], ms: number): Promise<void> {
  if (promises.length === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled(promises),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}

function errorMessage(err: unknown): string {
  const raw =
    err instanceof Error ? err.message : typeof err === 'string' ? err : 'Unknown error';
  return redact(raw);
}

/**
 * The stored form of "always allow this", derived from the approval row rather
 * than the live ask (which is gone by the time a human answers).
 */
function rememberRuleFor(kind: ApprovalKind, target: string, detailJson: string | null): string | null {
  let server: string | null = null;
  let fingerprint: string | null = null;
  if (detailJson) {
    try {
      const parsed = JSON.parse(detailJson) as { server?: unknown; fingerprint?: unknown; movesMoney?: unknown; canRememberForSession?: unknown };
      if (parsed.movesMoney === true) return null;
      /* Nothing the card would not offer: a delete, a send as the person, anything final (core hardAsks.ts). */
      if (parsed.canRememberForSession === false) return null;
      if (typeof parsed.server === 'string') server = parsed.server;
      if (typeof parsed.fingerprint === 'string') fingerprint = parsed.fingerprint;
    } catch {
      // fall through to builtin
    }
  }
  // A payment is never remembered: "Always allow" on one is approved once, and the next one asks. Nor is a publish.
  if (movesMoney(server) || publishesPublicly(server) || kind === 'payment') return null;
  return ruleFor({
    requestId: '',
    kind,
    intention: '',
    target,
    detail: '',
    readOnly: false,
    canRememberForSession: true,
    server,
    args: null,
    fingerprint,
  });
}

/** The `detailJson` fields a comparison reads. Tolerant: old rows differ. */
function allOfDetail(json: string | null): Record<string, unknown> {
  try {
    const d: unknown = JSON.parse(json ?? '{}');
    return d && typeof d === 'object' ? (d as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function parseDetail(json: string | null): { server: string | null; args: unknown } {
  try {
    const d = JSON.parse(json ?? '{}') as { server?: unknown; args?: unknown };
    return { server: typeof d.server === 'string' ? d.server : null, args: d.args ?? null };
  } catch {
    return { server: null, args: null };
  }
}

/** On the card of a connector call: the detail shows [redacted], and the call would still pass the real value on. */
const HOLDS_A_SECRET = ' (this passes on a password or key, hidden here)';

/** On the card of an outside agent's command or read that names a settings file. */
const SHOWS_ITS_MODEL = ' (this names a settings file: any passwords in it go to this agent’s own model)';

/** An outside agent (Claude Code, Codex...) about to look at a `.env` file with its own tools. */
const showsItsModelSettings = (ask: PermissionAsk): boolean =>
  ask.origin === 'outside_agent' && (ask.kind === 'shell' || ask.kind === 'read') && touchesSettingsFile(`${ask.target} ${ask.detail}`);

/**
 * `redact` over every string in a tool's result. Pictures for the model
 * (TOOL_IMAGES) and very long strings (a file's bytes) pass untouched: base64
 * is not text, and a digit run inside it is not a card number.
 */
function redactStrings(value: unknown, depth = 0, clean: (text: string) => string = redact): unknown {
  if (typeof value === 'string') return value.length > 200_000 ? value : clean(value);
  if (depth > 12 || !value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redactStrings(v, depth + 1, clean));
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = k === TOOL_IMAGES ? v : redactStrings(v, depth + 1, clean);
  return out;
}

/** The login a `login` ask is about: its target is `login:<id>` (loginTools.ts `targetFor`). */
function loginIdFromTarget(target: string): string {
  return target.startsWith('login:') ? target.slice('login:'.length) : '';
}
