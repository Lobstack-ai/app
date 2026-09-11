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

import type {
  Approval,
  Artifact,
  Bot,
  BotPresence,
  Channel,
  Connector,
  Id,
  Message,
  Routine,
  Run,
  SpendSummary,
  Step,
  Thread,
  ToolCall,
  Workspace,
} from './domain.js';
import type { AuthStatus, ModelDescriptor, RuntimeEngine } from './runtime.js';

export const PROTOCOL_VERSION = 1;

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

/** Everything the client needs on connect, in one round trip. */
export interface Bootstrap {
  protocolVersion: number;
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
  bots: Bot[];
  channels: Channel[];
  presence: BotPresence[];
  connectors: Connector[];
  routines: Routine[];
  auth: AuthStatus;
  models: ModelDescriptor[];
  engine: string;
  /**
   * Engine settings the user owns, as opposed to the operator's flags.
   *
   * Sent on connect so Settings can render the picker without a second round
   * trip, and so the engine section can say plainly whether a key is present.
   * The key itself is never here: it goes into the vault and comes back only as
   * `keySet`.
   */
  engineSettings: EngineSettings;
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
  };
}

/**
 * What Settings may change about the engine, and what it may see.
 *
 * `keySet` rather than the key. A credential that has been written to the vault
 * has no business coming back out over a socket to be redrawn in a text field:
 * the only questions the UI needs answered are whether one is there and which
 * gateway it points at.
 */
export interface EngineSettings {
  /** The engine in use right now. */
  engine: RuntimeEngine;
  /**
   * The engine stored as this workspace's choice, if any.
   *
   * Differs from `engine` between the moment someone picks a new one and the
   * next restart, which is exactly when the UI has to say so.
   */
  chosenEngine: RuntimeEngine | null;
  /** Everything the picker may offer. */
  available: readonly RuntimeEngine[];
  gatewayBaseUrl: string;
  /** True when a Lobstack API key is in the vault or the environment. */
  gatewayKeySet: boolean;
  /** Where the key came from, so "it works but I never typed it" is explicable. */
  gatewayKeySource: 'vault' | 'environment' | 'none';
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
}

/** The expanded step drawer for one run. */
export interface RunDetail {
  run: Run;
  steps: Step[];
  toolCalls: ToolCall[];
}

export interface MethodParams {
  'system.bootstrap': Record<string, never>;
  'system.auth': Record<string, never>;

  'bot.create': {
    name: string;
    role: string;
    systemPrompt: string;
    approvalPolicy?: Bot['approvalPolicy'];
    connectorIds?: Id[];
  };
  'bot.update': { botId: Id; patch: Partial<Omit<Bot, 'id' | 'workspaceId' | 'createdAt'>> };
  'bot.archive': { botId: Id };

  'channel.create': { name: string; memberBotIds: Id[] };
  'channel.update': { channelId: Id; memberBotIds: Id[] };

  'thread.list': { channelId: Id };
  'thread.get': { threadId: Id };
  'thread.create': { channelId: Id; botId: Id; title?: string };
  'thread.archive': { threadId: Id };

  /**
   * Post a human message and start a run.
   * `botId` is optional in a channel -- omitted means "route by @mention".
   */
  'message.send': { threadId: Id; body: string; botId?: Id };

  'run.get': { runId: Id };
  'run.interrupt': { runId: Id };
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
  };

  'connector.list': Record<string, never>;
  'connector.catalog': Record<string, never>;
  'connector.add': {
    kind: string;
    label?: string;
    config: Record<string, unknown>;
    secrets?: Record<string, string>;
  };
  'connector.remove': { connectorId: Id };
  'connector.test': { connectorId: Id };

  'routine.list': Record<string, never>;
  /** Write a routine from scratch, without a source thread to distil. */
  'routine.create': {
    botId: Id;
    name: string;
    instructionMd: string;
    scheduleCron?: string | null;
    toolAllowlist?: string[];
  };
  /** Distil a routine from a thread that already worked. */
  'routine.saveFromThread': { threadId: Id; name: string; scheduleCron?: string };
  'routine.update': { routineId: Id; patch: Partial<Omit<Routine, 'id'>> };
  'routine.run': { routineId: Id };
  'routine.remove': { routineId: Id };

  'workspace.update': { patch: Partial<Pick<Workspace, 'name' | 'knowledgeMd'>> };
  'spend.summary': Record<string, never>;

  /**
   * Change the engine, the gateway it points at, or the key it uses.
   *
   * Every field is optional and only what is present is written. `gatewayApiKey`
   * goes straight to the vault and is never echoed back; an empty string is a
   * request to forget it, which is different from omitting the field.
   */
  'engine.configure': {
    engine?: RuntimeEngine;
    gatewayBaseUrl?: string;
    gatewayApiKey?: string;
  };
  'engine.settings': Record<string, never>;
}

export interface MethodResults {
  'system.bootstrap': Bootstrap;
  'system.auth': AuthStatus;

  'bot.create': Bot;
  'bot.update': Bot;
  'bot.archive': { ok: true };

  'channel.create': Channel;
  'channel.update': Channel;

  'thread.list': Thread[];
  'thread.get': ThreadView;
  'thread.create': Thread;
  'thread.archive': { ok: true };

  /**
   * `botMessage` is the empty message the run will stream into. Returned here
   * so the client can render the pending bubble without waiting for the
   * `message.created` event to race the response.
   */
  'message.send': { message: Message; botMessage: Message; runId: Id };

  'run.get': RunDetail;
  'run.interrupt': { ok: true };
  'run.resumeFromStep': { runId: Id };

  'approval.list': Approval[];
  'approval.history': Approval[];
  'approval.decide': { ok: true };

  'connector.list': Connector[];
  'connector.catalog': ConnectorCatalogEntry[];
  'connector.add': Connector;
  'connector.remove': { ok: true };
  'connector.test': { ok: boolean; message: string };

  'routine.list': Routine[];
  'routine.create': Routine;
  'routine.saveFromThread': Routine;
  'routine.update': Routine;
  'routine.run': { runId: Id };
  'routine.remove': { ok: true };

  'workspace.update': Workspace;
  'spend.summary': SpendSummary;

  /**
   * The settings as they now stand, plus what changing them needs.
   *
   * `restartRequired` is honest rather than convenient: a live engine holds
   * sessions, and swapping it under a thread whose session id belongs to the
   * other engine would silently start a new conversation in the middle of an
   * old one. A base URL or a key take effect on the next request; the engine
   * takes effect on the next start.
   */
  'engine.configure': { settings: EngineSettings; restartRequired: boolean };
  'engine.settings': EngineSettings;
}

export type MethodName = keyof MethodParams;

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
  }>;
  /** Tools this server is expected to expose. Shown before the user commits. */
  sampleTools: string[];
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

export interface EventPayloads {
  'message.created': { message: Message };
  /** Streaming assistant text. Append to the message body in place. */
  'message.delta': { messageId: Id; threadId: Id; text: string };
  'message.updated': { message: Message };

  'run.updated': { run: Run };
  'step.created': { step: Step; toolCall: ToolCall | null };
  'step.updated': { step: Step; toolCall: ToolCall | null };

  'approval.requested': { approval: Approval };
  'approval.resolved': { approval: Approval };

  'presence.updated': { presence: BotPresence[] };
  'connector.updated': { connector: Connector };
  'routine.updated': { routine: Routine };
  'bot.updated': { bot: Bot };
  'thread.updated': { thread: Thread };
  'artifact.created': { artifact: Artifact };

  /** Non-fatal, user-visible. Rendered as a toast. */
  'notice': { level: 'info' | 'warn' | 'error'; message: string };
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
