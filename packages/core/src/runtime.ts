/**
 * The AgentRuntime interface.
 *
 * This is the most important file in the repository, and it exists for one
 * reason: no vendor type may leak above this line. The daemon, the store and
 * the UI know about `AgentRuntime`; they do not know that GitHub Copilot
 * exists. Swapping the engine -- to a BYOK Anthropic or OpenAI key, to a local
 * model, to whatever comes next -- is then an adapter, not a rewrite.
 *
 * Written before any SDK import, deliberately.
 */

import type { AstacPlace } from './astacAgent.js';
import type { ApprovalKind, BaselineReason, Id } from './domain.js';
import type { CallRoute, RouteInfo } from './modelRouting.js';

/* ------------------------------------------------------------------ */
/* Configuration                                                       */
/* ------------------------------------------------------------------ */

/**
 * `lobstack` routes inference through the Lobstack Gateway, so every call is
 * priced and metered by the platform this product belongs to. `copilot` is
 * unchanged and remains the default. `byok` talks to a model vendor directly
 * with the user's own key: nothing is metered by us and nothing can be, which
 * is the whole point of it and the reason its costs are only ever `estimated`.
 * `acp` runs an outside agent (Claude Code, Codex, Hermes, ...) over the Agent
 * Client Protocol. It is never the daemon's engine: a person picks it for one
 * agent in that agent's model picker (outsideAgent.ts), and the daemon routes
 * that agent's sessions to it.
 * `local` runs an open model on this computer, through an OpenAI-compatible
 * server on loopback (the llama-server the daemon manages, or an Ollama the
 * person already runs). No key, no bill: its cost basis is `local`, a true $0.
 */
export type RuntimeEngine = 'copilot' | 'lobstack' | 'byok' | 'mock' | 'acp' | 'local';

export interface McpServerSpec {
  /** Stable name; becomes the `server` field on a tool call. */
  name: string;
  transport: 'stdio' | 'http';
  /** stdio */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  /**
   * Part of the app itself. Set only where the app writes the command, never
   * from a saved connector: on a cloud computer it runs outside the room
   * other programs are kept in (runtime room.ts).
   */
  own?: true;
  /** http */
  url?: string;
  headers?: Record<string, string>;
  /** Restrict to these tool names. Undefined means all. */
  tools?: string[];
  /**
   * Never offer these tool names, whatever `tools` says: the ones a person
   * turned off for this agent. An engine that can only take an allow-list
   * leaves them to the approval gate, which refuses them too.
   */
  excludeTools?: string[];
  /**
   * Tools reviewed by us that only read, though their server doesn't say so.
   * Set only for a run of an Astac program, whose reads are fixed when a
   * person installs it. For every other agent a tool that doesn't say still asks.
   */
  reads?: readonly string[];
  /**
   * How long to wait for this server to start, when it should differ from the
   * caller's default. The first start of an `npx` connector downloads it, which
   * can take a minute on a slow line; once it has started here, the ordinary
   * timeout applies.
   */
  startTimeoutMs?: number;
  /**
   * The longest one tool call may take, when it should be longer than the
   * caller's default -- the browser's, which can wait on a person passing a
   * human check. While it waits it sends progress, and a caller that
   * understands progress resets its own shorter timeout on each.
   */
  callTimeoutMs?: number;
}

/**
 * A tool the harness itself implements, exposed to the agent.
 * These are how a bot hands off, saves a routine, or writes to its own memory.
 */
export interface LocalToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>;
  /** True when the tool cannot change anything, so it never needs approval. */
  readOnly: boolean;
  /**
   * True when a call cannot be taken back: it deletes something, or it sends
   * something out of the app. Shown on the approval card as "This can't be
   * undone." Omitted means it can be (a harness tool is the authority on its
   * own effect, so its name is never read for this).
   */
  irreversible?: boolean;
  /** True when a call puts a question to the person: what the same message does next waits for the answer. */
  asksPerson?: boolean;
  /**
   * What the approval card should call this, when "a tool ran" is not specific
   * enough to decide on.
   *
   * Local tools were all `custom_tool`, which was true of the first five --
   * `remember`, `ask_teammate` and the rest act on this workspace and a card
   * saying so is enough. `shell` is not like them: it runs a command, the UI
   * has a `shell` card for exactly that, and `applyApprovalPolicy` has a rule
   * that turns on this value. A tool that can execute has to be able to say so.
   *
   * Omitted means the old behaviour, which stays correct for those five.
   */
  kind?: ApprovalKind;
  /**
   * The specific thing this call acts on, derived from its arguments.
   *
   * `ruleFor` keys "always allow for this session" on the target, and its own
   * comment is the reason this exists: *"An adapter that reports a coarser
   * target silently widens every rule minted from it, so that field is
   * load-bearing."* A local tool's target defaults to its NAME, so one "always
   * allow" on a tool like `shell` would grant every future command in the
   * session rather than the one on screen.
   *
   * Returning the command text keeps one click meaning one thing.
   */
  targetFor?: (args: unknown) => string;
  /**
   * The approval card's heading, in words a person would use.
   *
   * Omitted, an engine falls back to `Run <tool name>`, which is accurate and
   * tells a reader nothing: every `shell` card said "Run shell" while the tool's
   * own description promised the model its `why` would be shown. A tool whose
   * arguments carry the reason for the call says so here.
   *
   * Model text, so it is display only: the daemon redacts it before it is
   * stored, and nothing may key a decision on it.
   */
  intentionFor?: (args: unknown) => string;
  /**
   * What the card's body shows: the command for `shell`, a unified diff for a
   * file change. Omitted, it is the pretty-printed arguments.
   *
   * May read the disk -- a diff is only true of the file as it is now -- so it
   * may be async. It runs when the ask is built, before anybody sees it.
   *
   * THROWING MEANS THE CALL CANNOT BE SHOWN, SO IT DOES NOT RUN. A change whose
   * diff cannot be computed (no such file, the text to replace is not there)
   * has nothing a person could approve, so an engine returns the error to the
   * model as the call's result without asking anyone and without calling
   * `handler`. Failing closed, and without spending a person's click on a call
   * that was always going to fail.
   */
  detailFor?: (args: unknown) => string | Promise<string>;
  /**
   * `shown` is the `detail` the person approved, when this call went through
   * an approval card. A tool whose effect depends on state that can move
   * between the card and the click -- a file on disk -- recomputes its detail
   * and refuses when the two differ, rather than doing something other than
   * what was on screen. Absent when nothing was shown (a read-only call, or an
   * engine that did not ask).
   */
  handler: (args: unknown, shown?: { detail: string }) => Promise<unknown>;
}

/** A turn that changes files in a project: it reads, edits, runs the tests and fixes what they find. */
export const PROJECT_TOOL_ROUNDS = 120;

export interface StartSessionSpec {
  /**
   * Whether to ask about a call that only reads.
   *
   * An engine that gates calls itself asks only before a write -- a read runs
   * without anybody being asked. That made the agent's own approval rules a
   * promise the Lobstack and own-key engines did not keep: "Anything on Gmail
   * -- Don't allow" still let a Gmail search run, because a search is a read
   * and was never put to the rules. The daemon answers true when an Ask or
   * Don't allow rule covers the call; the engine then sends the ask as usual
   * and the rules decide it. Absent: reads are not asked about (the mock and
   * Copilot ask about everything anyway).
   */
  askAboutRead?: (ask: PermissionAsk) => boolean;
  /**
   * Awaited before each step inside a turn: a model call, and a tool about to
   * run. It returns at once unless the person has paused their agents; then it
   * returns when they turn them back on, and rejects when the turn is stopped
   * first. The multiplexer supplies it (runtime multiplex.ts), so nobody who
   * opens a session has to.
   */
  hold?: () => Promise<void>;
  /** Our thread id. For correlation, and for what this conversation has read (server careful.ts). */
  threadId: Id;
  /** Other conversations whose words are in the prompt, for a side job that reads several (server careful.ts). */
  alsoFrom?: readonly Id[];
  botId: Id;
  /** Fully composed: base prompt + bot profile + workspace knowledge. */
  systemPrompt: string;
  model: string;
  mcpServers: McpServerSpec[];
  localTools: LocalToolSpec[];
  /** Absolute path the agent may treat as its working directory. */
  workingDirectory?: string;
  /**
   * How many times a turn may go back to the model, when this work needs more
   * than an ordinary conversation does. An engine with a loop of its own reads it.
   */
  rounds?: number;
  /**
   * The model the person's plans chose for an outside agent (server
   * models/resolver.ts), set in the program itself when its session opens.
   * Null: the program's own choice. Absent: this agent is not run through the
   * plans, and a limit it hits is said in the conversation as before.
   */
  agentModel?: string | null;
  /** A small job on the side (sorting a message): never worth starting an agent program for. */
  side?: true;
  /** Set for an agent written in Astac: where its program and notes are (astacAgent.ts). */
  astac?: AstacPlace;
  /**
   * The Gateway client tag for the model call about to be made, or null.
   *
   * A function, read at EVERY call, because a session outlives the run that
   * opened it: the next message in the thread reuses it, and that run may be
   * billed to a different client. Only the Lobstack engine sends it (as
   * `x-lobstack-client-tag`); the others have no ledger to tag, and the run
   * records its client locally either way. See clients.ts.
   */
  clientTag?: () => string | null;
  /**
   * The id of the run this model call belongs to (`run_...`), or null.
   *
   * A function, read at every call, for the same reason as `clientTag`: a
   * session outlives the run that opened it. Only the Lobstack engine sends it
   * (as `x-lobstack-run-id`), and only to the Lobstack Gateway, so the server
   * can group a run's calls the way the local ledger already does. Nothing
   * else about the run goes with it. The other engines never read it.
   */
  runId?: () => string | null;
  /**
   * The team this agent is answering in -- the channel's id when the thread is
   * in a channel set up as a team (`ch_...`) -- or null when it works alone.
   * Only the Lobstack engine sends it, with the agent's own `botId`, as
   * `x-lobstack-agent` / `x-lobstack-team` (runtime agentIds.ts), so the
   * Console can show usage per agent and per team. Ids only, never names.
   */
  teamId?: () => string | null;
  /**
   * Called after every connector (MCP) tool call returns, with the RAW result
   * -- content blocks and all -- before the model reads it. Resolves to a note
   * the engine appends to the result as app-trusted output, or null.
   *
   * It exists so the daemon can bring media a connector made (an image URL in
   * a generation result) into the conversation and tell the model the file's
   * name, instead of the model seeing a bare link and drawing a substitute
   * (2026-10-04). Awaited: the note has to land in the same tool result. An
   * engine catches anything it throws and carries on without a note.
   */
  onConnectorResult?: (r: ConnectorResult) => Promise<string | null>;
  /**
   * Snapshot the working copy for Undo before this run changes it
   * (server checkpoints.ts). Idempotent per run and never throws, so it can be
   * called freely. Absent: there is nothing to snapshot (no working copy).
   *
   * The native engines never need it: every file-changing tool they can call
   * is one of ours, and ours snapshot first. An outside agent changes files
   * with its own tools, so the engine that runs one calls this before each
   * turn -- before the agent could change anything, asked or not.
   */
  beforeChange?: () => Promise<unknown>;
  /**
   * Take secrets out of text an engine hands the agent that did not come
   * through a local tool's handler (the daemon redacts those itself): a file
   * an outside agent asks the engine to read. `path` is that file, because a
   * `.env` file has all its values hidden. Absent: nothing to redact with.
   */
  redact?: (text: string, path?: string) => string;
  /**
   * The project this session works in, for what an outside agent remembers
   * per project (runtime acp.ts): a person's yes to running it where the
   * repository limits the network, or to the folder's own agent settings.
   * `key` is stable across threads (the repository's id), unlike the working
   * copy's path. `networkPolicy` names exactly which allowed-sites list a
   * yes was given for (a hash), so a changed list asks again. Absent:
   * nothing is remembered beyond the session.
   */
  project?: { key: string; name: string; networkLimited: boolean; networkPolicy?: string };
  /**
   * Open the app's own terminal panel and run one command in it, for an
   * outside agent's sign-in that happens in a terminal. The person types
   * into it themselves; nothing they type comes back to the engine. Resolves
   * false when the app has no terminal. Absent: there is none.
   */
  openTerminal?: (command: string, args: readonly string[], title: string) => Promise<boolean>;
}

/** One connector call's outcome, as `StartSessionSpec.onConnectorResult` is given it. */
export interface ConnectorResult {
  toolCallId: string;
  /** The server name as the engine reports it on `tool_start`. */
  server: string;
  tool: string;
  args: unknown;
  ok: boolean;
  /** The MCP `CallToolResult` (`content`, `structuredContent`), or the text when that is all an engine has. */
  result: unknown;
}

/* ------------------------------------------------------------------ */
/* Permission requests                                                 */
/* ------------------------------------------------------------------ */

/**
 * A tool call the runtime has suspended, waiting on a decision.
 *
 * Normalised out of the vendor's discriminated union so the UI renders one
 * shape. `detail` is already pretty-printed -- a unified diff for a write, the
 * command text for a shell call, a JSON argument dump for an MCP tool. For a
 * local tool it comes from the tool's own `detailFor` when it has one.
 */
/** Where one part of a request came from. `decides`: it is who, how much or where to, not only what is said. */
export interface CameFrom {
  what: string;
  words: string;
  decides: boolean;
}

export interface ProgramAsk {
  /** "Pay Ben Oak $40.00": never the program's own words. */
  does: string;
  /** The question it asks with it. Null when it asks none of its own. */
  says: string | null;
  /** The one act a yes does, as the program names it: `pay.send` with who, how much and why. Absent when a yes does more than one. */
  act?: { do: string; args: string[] };
  /** Nobody here has paid them before. Said by the daemon. */
  firstTime?: true;
  /** One of several it asks about at once. Each is a request of its own, answered by itself; a screen can put them on one card. */
  list?: { id: string; at: number; of: number };
}

export interface PermissionAsk {
  /** Opaque runtime request id. Pass back verbatim to resolve. */
  requestId: string;
  kind: ApprovalKind;
  /** Human-readable statement of intent, from the model. */
  intention: string;
  /** The thing being acted on: a tool name, a file path, a command. */
  target: string;
  detail: string;
  /** The runtime's own read-only determination. Never guessed from the name. */
  readOnly: boolean;
  /**
   * The tool's own word on whether the call can be taken back: always set for
   * a harness tool, set for a connector tool only when its server annotates it
   * `destructiveHint: true`. Undefined when the tool said nothing; the daemon
   * then decides from the kind of request (`irreversibleFor`).
   */
  irreversible?: boolean;
  /** True when the runtime says a session-wide "always allow" is meaningful. */
  canRememberForSession: boolean;
  /** A person decides this one, whatever else would let it through: a program marked it permanent, or a workspace rule says to ask. */
  mustAsk?: true;
  /** MCP server name when applicable. */
  server: string | null;
  /**
   * The engine's id for the tool call this asks about, the same as its
   * `tool_start`, when the engine knows it. Lets the daemon tie what it knew
   * at the ask (a send, a delete) to the call's result (core taint.ts
   * `isWriteReply`). Absent: the result is judged as a read.
   */
  toolCallId?: string;
  /**
   * The call's arguments, structured.
   *
   * `detail` is a pretty-printed string for a human to read; this is the same
   * information as data, so the approval card can render a table rather than
   * re-parsing text the runtime already stringified.
   *
   * It lives on the ask -- not looked up afterwards from whichever tool call
   * happens to be open -- because that lookup is only correct when exactly one
   * call is in flight. Two parallel calls and the card could show one call's
   * arguments above the other call's Approve button, which is the one failure
   * this product must not have.
   *
   * Null when the runtime genuinely has no arguments to give.
   */
  args: unknown;
  /**
   * What "always allow this" is allowed to match, beyond the target.
   *
   * Set by the runtime for a connector call, where the target is only the
   * tool's NAME and a rule keyed on it alone would grant the tool with any
   * arguments at all. Derived from the canonical arguments and the tool's
   * declared schema, so the rule matches the call that was shown and stops
   * matching when the server changes the tool underneath it.
   *
   * Absent for `shell` and `write`, whose targets already are the specific
   * act. See `ruleFor`.
   */
  fingerprint?: string | null;
  /**
   * `outside_agent`: the ask came from an outside agent's own tool (runtime
   * acp.ts), not from one of ours. The daemon then treats an MCP call as one
   * that may move money, whatever its server is called -- an agent names its
   * own MCP servers, so `movesMoney(server)` cannot be trusted for it.
   * Absent: one of our tools or connectors, judged as before.
   */
  origin?: 'outside_agent';
  /**
   * Which parts of it a program took from something it read, and what that
   * was: "Who gets it", "an email from ana@oak.example". Followed by the
   * language itself (Astac), value by value, so it is about this call and not
   * about the run. Absent: nothing did, or the engine can't tell.
   */
  cameFrom?: CameFrom[];
  /** A program asks (Astac): exactly what a yes does, worked out from its code, and what it says itself. */
  program?: ProgramAsk;
  /** This engine can run the call with words the person changed (`PermissionDecision.edits`). */
  takesEdits?: boolean;
}

export type PermissionDecision =
  /** `edits`: arguments the person changed on the card, to put over the call's own. Only when the ask said `takesEdits`. `by`: a person answered the card; absent, a rule did. */
  | { decision: 'approve_once'; edits?: Record<string, string>; by?: 'person' }
  | { decision: 'approve_for_session' }
  /**
   * `by: 'person'`: a person answered the card, and `feedback` is what they
   * typed. Absent: a rule, a setting or a timeout refused it and `feedback` is
   * the reason. The model is told which: "send it to Ana instead" is an
   * instruction from the person, and only text of unknown origin otherwise.
   */
  | { decision: 'deny'; feedback?: string; by?: 'person' }
  /** No human is available (unattended run with ask_on_write). */
  | { decision: 'no_user' }
  /**
   * A dry run (canvas.ts): do NOT make the call -- no handler, no connector,
   * no command -- and hand the model `result` as the call's output, as if it
   * had succeeded. The `tool_end` that follows carries `simulated: true`.
   *
   * An engine that can only refuse (Copilot's SDK has no way to answer a call
   * on the tool's behalf) refuses with `result` as the reason, which is what
   * the model reads; the adapter still marks the `tool_end`.
   */
  | { decision: 'simulate'; result: string };

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

/**
 * Where a dollar figure came from, which decides how the UI is allowed to
 * present it.
 *
 * These are not degrees of confidence in one number; they are four different
 * kinds of number that happen to share a unit, and showing them identically is
 * how the Spend view came to disagree with the bill:
 *
 *   `metered`    the seller's own charge for this exact request. Only the
 *                Lobstack Gateway can produce one, because only the seller
 *                knows the rate it actually applied.
 *   `estimated`  our arithmetic over reported tokens and a published rate
 *                card. Close, until the rate card moves or the model is one we
 *                do not have a price for.
 *   `unpriced`   tokens were spent and we cannot say what they cost. Distinct
 *                from zero, which a UI renders as free.
 *   `local`      a model on this computer answered. Nobody bills for it, so
 *                the zero is a true zero and the UI says "Local · free".
 */
export type CostBasis = 'metered' | 'estimated' | 'unpriced' | 'local';

export interface UsageDelta {
  model: string;
  tokensIn: number;
  tokensOut: number;
  /** Input read back from the vendor's prompt cache. Not part of `tokensIn`. */
  tokensCached: number;
  /**
   * Input written INTO the vendor's prompt cache on this call (Anthropic's
   * `cache_creation_input_tokens`). Not part of `tokensIn`, billed above the
   * input rate, and on a long agent turn usually the largest line of the bill:
   * every round writes the transcript it just grew. Optional only so an older
   * adapter still type-checks; absent reads as zero.
   */
  tokensCacheWrite?: number;
  /** The part of `tokensCacheWrite` kept for an hour, which is billed higher again. */
  tokensCacheWrite1h?: number;
  /**
   * The call ended before the vendor finished -- an error mid-stream, or the
   * person pressed stop -- and these are the tokens it had already counted.
   * The vendor bills a call it read, whether or not it answered.
   */
  incomplete?: boolean;
  /**
   * The server sent no token counts, so these were counted from the request
   * and the reply (about four characters a token). Only a model server on
   * this computer is ever estimated this way; a vendor's own count is never
   * replaced.
   */
  tokensEstimated?: boolean;
  /**
   * Cost in USD. Read `costBasis` before displaying it: only `metered` is a
   * charge, and `unpriced` means this zero is missing information rather than
   * a free request.
   */
  costUsd: number;
  costBasis: CostBasis;
  /**
   * What the engine says this call would otherwise have cost, and against what.
   *
   * Optional because only the Lobstack Gateway reports it: Copilot bills a
   * subscription with nothing to compare against, and a Gateway older than the
   * baseline fields sends `savings_usd` alone. An adapter that cannot say
   * leaves these out, and every reader must then treat the saving as unnamed —
   * `describeSaving` in `pricing.ts` is the only place allowed to decide that.
   */
  savingsUsd?: number | null;
  baselineModel?: string | null;
  baselineReason?: BaselineReason | null;
  baselineCostUsd?: number | null;
  latencyMs: number;
  /**
   * Which model answered this call and why, as far as the engine says
   * (modelRouting.ts). Optional: an engine that says nothing leaves it out and
   * the orchestrator records just the model.
   */
  route?: RouteInfo;
}

/**
 * What an engine had to do with a tool call's arguments before it could run,
 * recorded on the call so we can see how often models get them wrong. Absent
 * means they were right first time.
 *
 *   `repaired`  the JSON needed one of the unambiguous repairs in jsonRepair.ts
 *               (a code fence, a trailing comma, a missing last bracket, an
 *               object sent as a string), and was then valid. It ran.
 *   `invalid`   unreadable, cut off, or not what the tool's schema allows. It
 *               did NOT run; the model was told exactly what was wrong.
 *   `retried`   the model's next call to the same tool after an `invalid` one,
 *               and this time valid. It ran.
 */
export type ArgCheck = 'repaired' | 'invalid' | 'retried';

/**
 * Why the plan, key or program behind this turn could not serve it, when that
 * is something another way to pay gets round (server models/resolver.ts).
 * Only what the company or its program said: `until` is null when it gave no
 * time.
 */
export interface WayStop {
  why: 'ran_out' | 'not_offered' | 'logged_out';
  until: string | null;
}

export type RuntimeEvent =
  /** A chunk of assistant text. Accumulate into the message body. */
  | { type: 'text_delta'; text: string }
  /** The assistant's completed message for this turn. */
  | { type: 'message'; text: string }
  /** Model reasoning summary, when the model emits one. */
  | { type: 'thinking'; text: string }
  /**
   * A piece of reasoning as it streams (Anthropic extended thinking, a
   * Gateway model that returns `reasoning_content`). Consecutive deltas are
   * one block: the orchestrator appends them to one `think` step, which a
   * text delta or a tool call closes.
   */
  | { type: 'thinking_delta'; text: string }
  /** A tool call started. */
  | {
      type: 'tool_start';
      toolCallId: string;
      server: string;
      tool: string;
      args: unknown;
      /** What checking the call's arguments took, when it took anything (see ArgCheck). */
      argCheck?: ArgCheck;
      /**
       * The engine knows the call only reads (an outside agent's read or
       * search, a read-only tool): recorded so a receipt doesn't count it as
       * a change. Absent is not read-only, the safe direction.
       */
      readOnly?: boolean;
    }
  /** A tool call finished. */
  | {
      type: 'tool_end';
      toolCallId: string;
      ok: boolean;
      result: unknown;
      error?: string;
      /** The call was answered with a `simulate` decision and never made. */
      simulated?: boolean;
      /**
       * The tool never ran: its arguments were cut off or invalid, it does
       * not exist, it could not say what it would do, or it was refused. The
       * model read only the engine's own words, so nothing from outside came
       * back (core taint.ts).
       */
      notRun?: boolean;
    }
  /**
   * A tool returned an image, and here are its bytes.
   *
   * Its own event rather than a field on `tool_end`, because `tool_end.result`
   * is TEXT that goes through `redactValue` and into the database. Base64 must
   * never go near that path: it is megabytes per screenshot, it is not
   * redactable in any meaningful sense, and it would be rewritten on every
   * read of the run trace.
   *
   * The bytes are carried decoded, so the consumer does not have to know they
   * arrived as base64 on an MCP wire.
   */
  | {
      type: 'tool_image';
      toolCallId: string;
      server: string;
      tool: string;
      mediaType: string;
      data: Uint8Array;
      /**
       * An outside agent's program made this for the person, with a picture or
       * video tool of its own (runtime acpMade.ts): it is the work, not
       * something the agent looked at. What was asked for, when it says.
       */
      made?: { prompt: string | null };
    }
  /** Token accounting for one model call. */
  | { type: 'usage'; usage: UsageDelta }
  /** The runtime suspended a call and wants a decision. */
  | { type: 'permission'; ask: PermissionAsk }
  /** The turn is complete and the agent is idle. */
  | { type: 'idle' }
  /** Something went wrong. The run is over. */
  | { type: 'error'; message: string; stop?: WayStop };

export type RuntimeEventHandler = (event: RuntimeEvent) => void;

/* ------------------------------------------------------------------ */
/* The interface                                                       */
/* ------------------------------------------------------------------ */

export interface RuntimeSession {
  /** The runtime's session id. Persist this to resume after a restart. */
  readonly sessionId: string;
  /**
   * Send a turn. Resolves when it reaches idle, error, or is cancelled.
   *
   * `images` is separate from the prompt because it is the one thing an engine
   * can refuse. Text attachments never arrive here — the orchestrator folds
   * them into `prompt` before this is called, so they work on every engine
   * including the ones with no multimodal support at all. Images cannot be
   * folded into anything, so they travel as themselves and an adapter that
   * cannot carry them says so through `capabilities` rather than dropping them.
   *
   * Optional, and every existing caller still compiles: a turn with no images
   * is exactly the turn this took before.
   */
  send(prompt: string, images?: readonly RuntimeImage[], opts?: TurnOptions): Promise<void>;
  /** Resolve a suspended permission request. */
  decide(requestId: string, decision: PermissionDecision): void;
  /** Ask the agent to stop the current turn. */
  interrupt(): Promise<void>;
  /** Release in-memory resources. Session data survives for resume. */
  close(): Promise<void>;
  /** Subscribe to the event stream. Returns an unsubscribe function. */
  on(handler: RuntimeEventHandler): () => void;
}

export interface ModelDescriptor {
  id: string;
  name: string;
  /** Rough tier so the router and the UI can talk about cost without a table. */
  tier: 'light' | 'balanced' | 'heavy';
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  cachedInputUsdPerMTok: number;
  /**
   * Writing input into the vendor's prompt cache, per million tokens: the
   * five-minute cache and the one-hour cache. Anthropic bills both above the
   * plain input rate; vendors that cache for free never report a write. Left
   * out, they are 1.25x and 2x the input rate, which is Anthropic's published
   * ratio for every model it sells.
   */
  cacheWriteUsdPerMTok?: number;
  cacheWrite1hUsdPerMTok?: number;
  /**
   * This "model" chooses a model. Optional, and false everywhere it is absent.
   *
   * It exists so the UI does not quote a price for something that has none.
   * A router's cost is whichever engine it lands on, which is not knowable
   * until the request is scored — and the price fields above are plain
   * numbers with no way to express that. They are 0 on a router, and every
   * surface renders 0 as free, which is the single most misleading thing that
   * could be said about it. A flag lets the reader be told the truth instead.
   */
  router?: boolean;
  /**
   * This entry is an outside agent (Claude Code, Codex, Hermes, ...), not a
   * model: picking it runs that agent's own program, signed in with the
   * person's own account, under Lobstack's approvals, Undo and receipts
   * (outsideAgent.ts). Optional, and false everywhere it is absent.
   *
   * It is in the catalogue so it appears in the existing model picker, and
   * it is never chosen FOR anybody: "best" and "fast" picks skip it
   * (modelRouting.ts `allowedModels`), because its prices are zero only
   * because Lobstack does not bill it, not because it is free.
   */
  outsideAgent?: boolean;
  /**
   * An outside agent's: whose account it runs on ("Anthropic" for Claude
   * Code, "OpenAI" for Codex), from the catalogue (runtime acpAgents.ts), so
   * the picker says "Runs on your own Anthropic account" rather than a tier
   * and a $0 rate. Absent for one with no single vendor (Hermes, OpenCode):
   * "Runs on your own account".
   */
  ownAccountVendor?: string;
  /** An outside agent that isn't on this computer yet and that Lobstack installs, after a card, the first time it's used. */
  installsOnFirstUse?: boolean;
  /** An outside agent that isn't on this computer (and may or may not be one Lobstack installs: see `installsOnFirstUse`). */
  notInstalled?: boolean;
  /** About how big Lobstack's install of it is, in MB, when Lobstack installs it. */
  installSizeMb?: number;
  /** Where a person gets an outside agent Lobstack can't install for them: its own page. */
  installUrl?: string;
  /**
   * What went wrong the last time this outside agent was started here, in one
   * plain line, until it next starts cleanly: it asked to be signed in, or it
   * couldn't start. Absent: nothing known to be wrong.
   */
  agentProblem?: { kind: 'sign_in' | 'error'; reason: string };
}

export interface AuthStatus {
  authenticated: boolean;
  /**
   * 'copilot' when signed in with GitHub, 'lobstack' for a Gateway key,
   * 'byok' for a direct vendor key (and the mock, which needs none),
   * 'local' for a model on this computer, which needs no sign-in at all.
   */
  method: 'copilot' | 'lobstack' | 'byok' | 'local' | 'none';
  detail: string;
}

/**
 * The six methods everything above this line is allowed to know about.
 */
/**
 * One image on its way to a model, already read off disk.
 *
 * Bytes rather than a path, because the adapter that consumes this may be
 * talking to a vendor over HTTP and has no business reading the data
 * directory. `name` is carried for the error message when an engine refuses —
 * "Repo Watcher cannot see chart.png" names the thing the person attached.
 */
export interface RuntimeImage {
  name: string;
  mediaType: string;
  /** Raw content. The adapter base64s it if its wire format wants that. */
  data: Uint8Array;
}

/**
 * What an engine can be given, so a refusal happens before the run.
 *
 * Declared rather than discovered. The alternative is sending an image and
 * finding out from a 400 — by which point the person has waited, the tokens
 * are spent, and the error names a vendor's schema rather than the thing they
 * attached.
 */
export interface RuntimeCapabilities {
  /** Whether `send` may be given images at all. */
  images: boolean;
  /** Media types this engine accepts, when it accepts any. */
  imageMediaTypes: readonly string[];
  /**
   * Whether the thinking dial means anything here: the engine takes a model
   * per turn (`TurnOptions.model`). False for Copilot, which picks for itself,
   * so the UI does not offer a control that would do nothing. Absent: false.
   */
  effort?: boolean;
}

/**
 * How one turn should be run, from the thinking dial (effort.ts). Both
 * optional: absent means the session's own model and no extended reasoning,
 * which is how every turn ran before the dial.
 */
export interface TurnOptions {
  /** The model for this turn and the tool calls inside it. */
  model?: string;
  /** Ask for extended reasoning where the engine can do it safely. */
  reasoning?: boolean;
  /**
   * The agent's routing limits for every model call in this turn: the price
   * limit, the fallback order and the allowed list (modelRouting.ts
   * `planCall`). Absent: none, which is how every turn ran before them.
   */
  route?: CallRoute | null;
}

/** What every vendor in this repo supports, where it supports anything. */
export const COMMON_IMAGE_MEDIA_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
];

export interface AgentRuntime {
  readonly engine: RuntimeEngine;
  /**
   * What this engine can be handed, checked before a turn rather than after.
   *
   * A property rather than a method: it is a fact about the adapter, not about
   * the connection, and making it async would mean the orchestrator has to
   * await something before it can tell somebody their image will not be looked
   * at.
   */
  readonly capabilities: RuntimeCapabilities;
  /** Connect to the engine. Idempotent. */
  start(): Promise<void>;
  /** Tear down. Sessions on disk survive. */
  stop(): Promise<void>;
  /** Is there a usable credential? Drives the onboarding screen. */
  auth(): Promise<AuthStatus>;
  /** Models this engine will accept, with pricing for the router and spend UI. */
  models(): Promise<ModelDescriptor[]>;
  /**
   * The models this account can really use, or null when nobody could say
   * (offline, not logged in). Unlike `models()` it never fills in a list of
   * ours: the person's plans are matched against it. Optional.
   */
  offered?(): Promise<ModelDescriptor[] | null>;
  /** What the company says about the plan behind this engine: whose it is, and how much is used. Optional. */
  plan?(): Promise<PlanFacts>;
  /** Open a fresh session. */
  startSession(spec: StartSessionSpec): Promise<RuntimeSession>;
  /**
   * Reattach to an existing session by its id.
   *
   * This is the method the P0 spike exists to prove: a thread interrupted by an
   * approval must be able to finish after the process restarts.
   */
  resumeSession(sessionId: string, spec: StartSessionSpec): Promise<RuntimeSession>;
  /**
   * A run has ended. Optional: only the Lobstack engine implements it, and
   * only for a run whose model calls went to the Gateway (it tells the Gateway
   * the run is over, so its own view of the run can close). Fire-and-forget:
   * it returns at once, never throws, and nothing waits on it.
   */
  finishRun?(runId: string, status: RunFinishStatus): void;
  /**
   * What a session for this model can be handed. Optional: an engine that
   * serves one kind of session has only `capabilities`. The daemon's engine
   * router implements it, because there an outside agent (`acp:...`) and a
   * Gateway model are served by different engines with different abilities.
   */
  capabilitiesFor?(model: string): RuntimeCapabilities;
  /**
   * Set up another agent program from Settings › Runtime: look
   * for it again, install it (Lobstack's pinned copy), or run its own
   * sign-in. Optional: only the outside-agent engine has it, and the router
   * passes it on for an `acp:<id>`. The person's press of the button is the
   * yes; it never runs on its own.
   */
  setupAgent?(model: string, action: RuntimeSetupAction, ctx?: RuntimeSetupContext): Promise<RuntimeSetupOutcome>;
}

/** What a company or its program says about a plan. Null is "it didn't say", never a guess. */
export interface PlanFacts {
  loggedIn: boolean;
  account: string | null;
  planName: string | null;
  used: { share: number; resetsAt: string | null } | null;
  /** It says there is none left. */
  out: boolean;
}

/** What Settings can ask an agent program's setup to do. */
export type RuntimeSetupAction = 'check' | 'install' | 'sign_in';

export interface RuntimeSetupContext {
  /** Run a terminal sign-in in the app's terminal panel; false when there is none. */
  openTerminal?: (command: string, args: readonly string[], title: string) => Promise<boolean>;
}

/** How a setup step went, in one plain sentence for the row. */
export interface RuntimeSetupOutcome {
  ok: boolean;
  /** Where it stands now. */
  state: 'ready' | 'not_installed' | 'signing_in' | 'error';
  message: string;
  /**
   * The terminal panel tab the sign-in is running in. The window brings the
   * panel up on it: Settings covers the panel, so "finish in the terminal
   * panel" with the panel shut was a press that showed nothing (0.11.32).
   */
  terminalId?: string;
  /** The sign-in opened in a window of its own, outside the app (no terminal panel in this build). */
  window?: boolean;
  /** What "Copy details" copies when it didn't work: the step, the reason, the agent's last words, the command to run by hand. Never a token. */
  detail?: string;
}

/** How a run ended, as `AgentRuntime.finishRun` reports it. */
export type RunFinishStatus = 'done' | 'failed' | 'cancelled';

/**
 * A local tool's result may carry pictures for the model to look at (the
 * desktop's screenshot, E8.2) under this key: `{ ..., [TOOL_IMAGES]: [...] }`.
 * The engines that take images move them out of the text result and in front
 * of the model, the same way an MCP tool's images go; the rest of the result
 * is the tool's text as usual. They never reach the database: `tool_end`
 * carries the result without them.
 */
export const TOOL_IMAGES = '__images';

export interface ToolImage {
  mediaType: string;
  base64: string;
}

/** Separate a local tool's result from the pictures it carries. */
export function splitToolImages(out: unknown): { result: unknown; images: ToolImage[] } {
  if (!out || typeof out !== 'object' || !(TOOL_IMAGES in out)) return { result: out, images: [] };
  const { [TOOL_IMAGES]: raw, ...rest } = out as Record<string, unknown>;
  const images = (Array.isArray(raw) ? raw : []).filter(
    (i): i is ToolImage => Boolean(i) && typeof (i as ToolImage).mediaType === 'string' && typeof (i as ToolImage).base64 === 'string',
  );
  return { result: rest, images };
}
