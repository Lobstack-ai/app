/**
 * The machinery every HTTP-and-a-loop adapter needs, and none of it vendor-specific.
 *
 * `lobstack.ts` was written as the first engine that is an inference endpoint
 * rather than an agent runtime, so it had to grow its own SSE reader, its own
 * approval plumbing and its own crash-survivable transcript. `byok.ts` is the
 * second, and copying those into it would have created the worst kind of
 * duplicate: two files whose bugs are identical on the day they are written and
 * divergent the first time one of them is fixed. The SSE reader in particular
 * has a subtle correctness requirement (see `sseEvents`) that was already got
 * wrong once; it must exist exactly once.
 *
 * So the rule for this file is narrow: something belongs here when it is true
 * of any OpenAI-compatible-or-adjacent engine. The Gateway's metering
 * extension, its redirect handling and its rate card are NOT here, because they
 * are facts about one seller. What is here is the wire grammar, the approval
 * vocabulary, and the session record that lets an approval outlive its process.
 *
 * `SessionState` is generic over its message type on purpose. Every engine
 * needs the same envelope -- ids, model, approvals granted for the session,
 * asks that were open when the process died -- but the transcript inside it is
 * shaped by whoever has to be handed it back, and Anthropic's Messages API
 * wants a genuinely different shape from Chat Completions. Generic here, so the
 * envelope stays one implementation and no adapter has to re-derive "a file on
 * disk is untrusted input, even one we wrote".
 */

import type { ApprovalKind, ConnectorResult, LocalToolSpec, PermissionAsk, PermissionDecision, RuntimeEvent, StartSessionSpec } from '@harness/core';
import { TOOL_FAMILIES, UNTRUSTED_LOCAL_TOOLS, wrapSavedNotes, wrapToolOutput } from '@harness/core';

import type { McpTool } from './mcp.js';
import { argProblems, strictParameters } from './toolArgs.js';
import { createHash } from 'node:crypto';

/* ------------------------------------------------------------------ */
/* Wire types                                                          */
/* ------------------------------------------------------------------ */

/**
 * One tool call, in the shape Chat Completions puts it on the wire.
 *
 * Also used as the internal, engine-neutral record of "the model asked for a
 * tool": `byok.ts` translates Anthropic's `tool_use` blocks into this on the
 * way in and back out on the way out, so the approval gate, the persisted
 * pending-ask record and the re-offer path are written once rather than twice.
 * `arguments` is a JSON *string* for the same reason the wire uses one -- it
 * arrives in fragments and is only parseable when the last one has landed.
 */
export interface WireToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** The delta on one streamed Chat Completions choice. */
export interface StreamChoiceDelta {
  content?: string | null;
  /**
   * Reasoning, from the OpenAI-compatible providers that stream it
   * (`reasoning_content` on some hosts, `reasoning` on OpenRouter). Shown in
   * the run's Thinking block; never part of the reply.
   */
  reasoning_content?: string | null;
  reasoning?: string | null;
  tool_calls?: {
    index: number;
    id?: string;
    function?: { name?: string; arguments?: string };
  }[];
}

/* ------------------------------------------------------------------ */
/* SSE                                                                 */
/* ------------------------------------------------------------------ */

/**
 * Yield `data:` payloads from an SSE body.
 *
 * Buffered across chunk boundaries on purpose: a network chunk lands wherever
 * TCP decides, and a boundary inside a JSON object silently drops tokens if you
 * parse per chunk. That is the bug the Gateway's own check script was written
 * for; the same one applies to whoever reads it.
 *
 * Named SSE events (`event: content_block_delta`) are deliberately ignored
 * rather than surfaced. Anthropic sends them, but it also repeats the same name
 * in the payload's own `type` field, so a reader that used the event line would
 * be relying on the one part of the frame that a buffering proxy is free to
 * drop. One line shape in, one string out.
 */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl = buffer.indexOf('\n');
      while (nl !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line.startsWith('data:')) yield line.slice(5).trim();
        nl = buffer.indexOf('\n');
      }
    }
    /* The last line, when the body ended without a newline after it: `data: [DONE]` is still the end. */
    const last = (buffer + decoder.decode()).trim();
    if (last.startsWith('data:')) yield last.slice(5).trim();
  } finally {
    reader.releaseLock();
  }
}

/* ------------------------------------------------------------------ */
/* Tools and approvals                                                 */
/* ------------------------------------------------------------------ */

/** A tool that declares no parameters is offered, and checked, as taking none. */
export const NO_PARAMETERS: Record<string, unknown> = Object.freeze({ type: 'object', properties: {} }) as Record<string, unknown>;

/**
 * Local tools and connector tools, in the `tools` array Chat Completions wants.
 *
 * `strict` asks the provider to decode each call against its schema (OpenAI
 * Structured Outputs), for every tool whose schema strict mode can express;
 * the rest are sent as before. Only for a host known to accept the field --
 * see `strictTools` on each engine -- because a host that does not know it may
 * refuse the whole request.
 */
export function toWireTools(local: LocalToolSpec[], mcp: McpTool[], opts: { strict?: boolean } = {}): unknown[] {
  const fn = (name: string, description: string, parameters: Record<string, unknown>) => {
    const strict = opts.strict ? strictParameters(parameters) : null;
    return {
      type: 'function',
      function: strict ? { name, description, parameters: strict, strict: true } : { name, description, parameters },
    };
  };
  return [
    ...local.map((t) => fn(t.name, t.description, t.parameters ?? NO_PARAMETERS)),
    // Namespaced: two connectors may both expose `search`, and a collision
    // would silently route one server's call to the other.
    ...mcp.map((t) => fn(t.wireName, t.description, t.parameters)),
  ];
}

/**
 * What the model reads when a call was refused: the reason, and whose it is.
 *
 * The daemon sends a reason when a rule, a switched-off tool or an unattended
 * run refused the call, and a person can type one with their no. Both used to
 * be dropped here and read as "Denied by the user.", so an agent told people
 * they had declined something nobody asked them, and never saw what they
 * wanted instead.
 *
 * WHY IT NAMES THE PERSON. Given only "Denied: send it to Ana instead", a
 * strong model asked "which address should I use?" about half the time: it
 * could not tell the person's words from a setting's. (Astacor's hard test,
 * 2026-12-26.)
 */
export function deniedText(decision: PermissionDecision | null | undefined): string {
  if (!decision) return 'Denied by the user.';
  if (decision.decision === 'no_user') return 'Denied: nobody was there to approve this.';
  const why = decision.decision === 'deny' ? decision.feedback?.trim() : undefined;
  if (!why) return 'Denied by the user.';
  return decision.decision === 'deny' && decision.by === 'person' ? `Denied by the user, who said: ${why}` : `Denied: ${why}`;
}

/**
 * Which approval a call needs.
 *
 * Taken from the tool's own `readOnly` flag, never inferred from its name — a
 * tool called `list_files` can still delete one, and that rule is the whole
 * reason this product exists. An unknown tool is treated as dangerous.
 */
export function kindFor(tool: LocalToolSpec | undefined): ApprovalKind {
  if (!tool) return 'other';
  // A tool that knows what it is outranks the guess. `shell` needs this: the
  // UI has a card for it and `applyApprovalPolicy` has a rule keyed on it.
  if (tool.kind) return tool.kind;
  return tool.readOnly ? 'read' : 'custom_tool';
}

/**
 * The tool's own word on whether a call can be taken back, for the ask.
 *
 * A harness tool is the authority on its own effect, so it always answers
 * (unset means it can be undone). A connector tool answers only when its
 * server annotates it destructive; otherwise nothing is said and the daemon
 * decides from the kind of request (core `irreversibleFor`).
 */
export function irreversibleWord(
  local: LocalToolSpec | undefined,
  remote: { destructive?: boolean } | undefined,
): { irreversible?: boolean } {
  if (local) return { irreversible: local.irreversible === true };
  return remote?.destructive === true ? { irreversible: true } : {};
}

/**
 * What the approval card, and any "always allow" minted from it, act on.
 *
 * Defaults to the tool's name, which is right for a tool whose every call is
 * the same act (`remember`, `ask_human`). It is wrong for `shell`, where the
 * command IS the thing being approved -- see `targetFor` on `LocalToolSpec`
 * and the comment on `ruleFor`. A throwing or empty derivation falls back to
 * the name rather than producing a blank card.
 */
export function targetForCall(tool: LocalToolSpec | undefined, name: string, args: unknown): string {
  if (!tool?.targetFor) return name;
  try {
    const t = tool.targetFor(args);
    return typeof t === 'string' && t.trim() ? t.trim() : name;
  } catch {
    return name;
  }
}

/**
 * The approval card's heading for a local tool.
 *
 * `Run <name>` when the tool has no `intentionFor`, or when it throws or comes
 * back empty -- a blank heading is worse than a vague one.
 */
export function intentionForCall(tool: LocalToolSpec | undefined, name: string, args: unknown): string {
  const fallback = `Run ${name}`;
  if (!tool?.intentionFor) return fallback;
  try {
    const t = tool.intentionFor(args);
    return typeof t === 'string' && t.trim() ? t.trim() : fallback;
  } catch {
    return fallback;
  }
}

/**
 * The approval card's body for a local tool, or the reason there cannot be one.
 *
 * Unlike the heading, a throwing `detailFor` does NOT fall back: it means the
 * tool could not say what the call would do -- the file is not there, the text
 * to replace is not in it -- and a card that cannot show the act must not be
 * approvable. The caller returns `error` to the model as the call's result and
 * asks nobody. An empty answer is a tool with nothing to add, so that one does
 * fall back to the arguments.
 */
export async function detailForCall(
  tool: LocalToolSpec | undefined,
  args: unknown,
  fallback: string,
): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
  if (!tool?.detailFor) return { ok: true, detail: fallback };
  try {
    const d = await tool.detailFor(args);
    return { ok: true, detail: typeof d === 'string' && d.trim() ? d : fallback };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

/**
 * What a remembered "always allow" on a connector tool is permitted to match.
 *
 * WHY A CONNECTOR CALL NEEDS ONE AND A SHELL CALL DOES NOT
 *
 * `ruleFor` keys a session rule on `kind:server:target`, and for `shell` the
 * target is the whole command, so the rule is already exactly as narrow as the
 * card that minted it. For a connector tool the target is the tool's NAME. One
 * click on a card reading "send_email to alex@acme.com" produced the rule
 * `mcp:gmail:send_email`, which then matched `send_email` to anybody, with any
 * body, for the rest of the session. The card showed one act and authorised a
 * category.
 *
 * TWO HASHES, NOT ONE
 *
 * The arguments say which call was approved. The schema says what the tool was
 * when it was approved -- and an MCP server is another process, free to
 * redefine a tool under the same name between one call and the next. A rule
 * pinned only to arguments would carry a human's consent across that change
 * without anybody being asked again, which is the more dangerous of the two
 * failures because nothing on screen would look different.
 *
 * CANONICAL, OR IT IS NOT A FINGERPRINT
 *
 * `{a:1,b:2}` and `{b:2,a:1}` are the same call and a model emits either. Keys
 * are sorted at every depth before hashing; arrays keep their order, because
 * in an argument list order is meaning. Twelve hex characters of SHA-256 is
 * ~48 bits -- these are compared for equality inside one session, never used
 * as a secret, and a rule string that fits on one line stays greppable.
 */
export function callFingerprint(args: unknown, schema: unknown): string {
  const a = createHash('sha256').update(canonical(args)).digest('hex').slice(0, 12);
  const s = createHash('sha256').update(canonical(schema)).digest('hex').slice(0, 12);
  return `a${a}.s${s}`;
}

/**
 * A call re-offered after a restart, checked against the tool as it is now
 * (`reoffer` on the Gateway and BYOK engines).
 *
 * The person approved one call: these arguments, to this tool as it was then.
 * A connector is another process, and the one running after the restart may
 * have a different tool under the same name. So the call runs with exactly
 * the arguments on the card (`ask.args`), only if they still fit the tool's
 * current schema, and, for a connector, only if the fingerprint the card was
 * approved against (`callFingerprint`: arguments and schema) still matches.
 * Otherwise it is not made, and the model and the trace say why. Refusing,
 * not asking again: the turn the card belonged to is over.
 */
export function recheckReoffered(
  ask: Pick<PermissionAsk, 'args' | 'fingerprint'>,
  tool: { name: string; local?: LocalToolSpec | undefined; remote?: Pick<McpTool, 'server' | 'tool' | 'parameters'> | undefined },
): { ok: true; args: unknown } | { ok: false; message: string } {
  const label = tool.remote ? `${tool.remote.tool} on ${tool.remote.server}` : tool.name;
  if (ask.args === undefined || ask.args === null) {
    return { ok: false, message: `Not run: what was approved for ${label} was not kept across the restart. Ask again if it is still wanted.` };
  }
  const schema = tool.local ? (tool.local.parameters ?? NO_PARAMETERS) : tool.remote?.parameters;
  const problems = argProblems(schema, ask.args);
  if (problems.length > 0) {
    return { ok: false, message: `Not run: ${label} no longer takes the approved arguments (${problems.join('; ')}). Ask again if it is still wanted.` };
  }
  if (tool.remote && !ask.fingerprint) {
    /* An approval from before fingerprints were kept: there is nothing to compare, which is not the same as a change. */
    return { ok: false, message: `Not run: this was approved before the app could check that ${label} has not changed since. Ask again if it is still wanted.` };
  }
  if (tool.remote && callFingerprint(ask.args, tool.remote.parameters) !== ask.fingerprint) {
    return { ok: false, message: `Not run: ${label} changed since it was approved, so that approval no longer covers it. Ask again if it is still wanted.` };
  }
  return { ok: true, args: ask.args };
}

/** Stable JSON: object keys sorted at every depth, array order preserved. */
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}

/**
 * The call's arguments twice over: as data for the approval card, as text for a
 * human. Unparseable JSON is shown verbatim rather than swallowed, because a
 * model that emitted malformed arguments is exactly when someone wants to see
 * what it actually said.
 */
export function prettyArgs(raw: string): { parsed: unknown; detail: string } {
  try {
    const parsed: unknown = JSON.parse(raw || '{}');
    return { parsed, detail: JSON.stringify(parsed, null, 2) };
  } catch {
    return { parsed: null, detail: raw };
  }
}

/** Appended when a connector this session wanted could not be reached. */
export function unavailableNote(failed: { name: string; error?: string }[]): string {
  const list = failed.map((f) => `${f.name} (${f.error ?? 'unavailable'})`).join('; ');
  return (
    `Note: these connectors did not start and their tools cannot be called: ${list}. ` +
    'Say so plainly if a request needs one of them rather than guessing at the answer.'
  );
}

/** Tool names named per connector in `connectorsNote`; the rest are counted. */
const NAMED_TOOLS_PER_CONNECTOR = 6;

/**
 * What this session's connectors are, for the end of the system prompt: the
 * ones that started (with their tools) and the ones that did not (and why).
 *
 * It used to name only failures, on the theory that a connector that started
 * needs no comment because its tools are simply there. That theory fails on a
 * resumed conversation. A thread whose earlier turns say "Tavily isn't in my
 * toolset" is believed over the tool list (website lessons.md, "A bot believes
 * its own transcript"), so after the connector is fixed the bot goes on saying
 * it has none. The system prompt is rebuilt from the newest session on every
 * resume, so this is the one place a current, accurate statement always lands.
 */
export function connectorsNote(
  status: ReadonlyArray<{ name: string; connected: boolean; error?: string }>,
  tools: ReadonlyArray<{ server: string; wireName: string }>,
): string {
  const started = status.filter((s) => s.connected);
  const failed = status.filter((s) => !s.connected);
  const parts: string[] = [];
  if (started.length > 0) {
    const list = started
      .map((s) => {
        const mine = tools.filter((t) => t.server === s.name).map((t) => t.wireName);
        const named = mine.slice(0, NAMED_TOOLS_PER_CONNECTOR).join(', ');
        const more = mine.length > NAMED_TOOLS_PER_CONNECTOR ? ` and ${mine.length - NAMED_TOOLS_PER_CONNECTOR} more` : '';
        return `${s.name} (${mine.length} tool${mine.length === 1 ? '' : 's'}${mine.length ? `: ${named}${more}` : ''})`;
      })
      .join('; ');
    parts.push(
      `Connectors started for this session: ${list}. Their tools are in your tool list now and can be called, ` +
        'whatever earlier messages in this conversation said.',
    );
  }
  if (failed.length > 0) parts.push(unavailableNote(failed));
  return parts.join('\n\n');
}

/* ------------------------------------------------------------------ */
/* Persisted state                                                     */
/* ------------------------------------------------------------------ */

export interface PendingAskState {
  ask: PermissionAsk;
  call: WireToolCall;
}

/**
 * One session on disk.
 *
 * `M` is the transcript's message type, which is the only part an engine owns:
 * Chat Completions wants a flat `role`/`content` list and Anthropic's Messages
 * API wants content blocks, and neither can be handed the other's.
 */
export interface SessionState<M = unknown> {
  sessionId: string;
  threadId: string;
  botId: string;
  model: string;
  /** The full transcript, in the shape this engine wants it back. */
  messages: M[];
  sessionApprovals: ApprovalKind[];
  pending: PendingAskState[];
  turns: number;
  updatedAt: string;
}

export function freshState<M>(sessionId: string, spec: StartSessionSpec): SessionState<M> {
  return {
    sessionId,
    threadId: spec.threadId,
    botId: spec.botId,
    model: spec.model,
    messages: [],
    sessionApprovals: [],
    pending: [],
    turns: 0,
    updatedAt: new Date().toISOString(),
  };
}

/** A file on disk is untrusted input, even one we wrote. */
export function parseState<M>(raw: string, sessionId: string): SessionState<M> | null {
  try {
    const v = JSON.parse(raw) as Partial<SessionState<M>>;
    if (!v || typeof v !== 'object') return null;
    return {
      sessionId,
      threadId: typeof v.threadId === 'string' ? v.threadId : '',
      botId: typeof v.botId === 'string' ? v.botId : '',
      model: typeof v.model === 'string' ? v.model : 'auto',
      messages: Array.isArray(v.messages) ? (v.messages as M[]) : [],
      sessionApprovals: Array.isArray(v.sessionApprovals)
        ? (v.sessionApprovals.filter((k) => typeof k === 'string') as ApprovalKind[])
        : [],
      pending: Array.isArray(v.pending) ? (v.pending as PendingAskState[]) : [],
      turns: typeof v.turns === 'number' ? v.turns : 0,
      updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function safeFileName(sessionId: string): string {
  return `${sessionId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
}

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export function describeError(err: unknown): string {
  /* What Node says when the other end goes away in the middle of an answer, a local model's program included. */
  if (err instanceof TypeError && err.message === 'terminated') return 'The model stopped partway through its answer. Try again.';
  if (err instanceof Error) return err.message;
  return typeof err === 'string' ? err : JSON.stringify(err);
}

/**
 * How long a control-plane call may take before we call the engine unreachable.
 *
 * WHY THIS EXISTS AT ALL
 *
 * `auth()` and `models()` sit on the critical path of a provider switch: the
 * Settings button stays on "Switching…" until both have answered. Neither had a
 * deadline, so both inherited whatever the OS decided — which on a host that
 * accepts the connection and then says nothing (a corporate proxy, a captive
 * network, a firewall that blackholes rather than resets) is minutes, or never.
 * Switching to the Gateway on such a network was a spinner with no error, no
 * timeout and nothing to click.
 *
 * Twelve seconds is chosen against the failure, not the success: these are two
 * small JSON GETs, and an engine healthy enough to run a model answers them in
 * well under a second. Anything past twelve is not slow, it is not coming.
 *
 * DELIBERATELY NOT ON THE COMPLETIONS CALL. A model legitimately takes minutes
 * to stream a long answer, and a deadline there would sever real work midway.
 * The rule is: bounded when a human is waiting on a yes/no, unbounded when the
 * thing being waited on is the product doing its job.
 *
 * Here rather than in either adapter because it is true of any engine reached
 * over HTTP, which is this file's whole admission test.
 */
export const CONTROL_TIMEOUT_MS = 12_000;

/**
 * An abort signal for one control-plane call, or `undefined` where the runtime
 * has no `AbortSignal.timeout`.
 *
 * Node has had it since 17.3 and the app ships its own Node, so the fallback is
 * for anyone embedding this package somewhere older. Losing the deadline is a
 * regression to the old behaviour, which is bad but survivable; throwing on a
 * missing global would take the adapter out entirely, which is not.
 */
export function controlSignal(): AbortSignal | undefined {
  const timeout = (AbortSignal as { timeout?: (ms: number) => AbortSignal }).timeout;
  return typeof timeout === 'function' ? timeout(CONTROL_TIMEOUT_MS) : undefined;
}

/* ------------------------------------------------------------------ */
/* Tool output, as the model sees it                                   */
/* ------------------------------------------------------------------ */

/**
 * Local tools whose output is somebody else's text. `shell` prints whatever the
 * command printed -- a test log, a README, a curl of any page -- so it is as
 * untrusted as a connector.
 *
 * `split_work` is here for a less obvious reason and a more interesting one. Its
 * JSON envelope is ours, but the `result` of each task is ANOTHER BOT'S MESSAGE
 * BODY: model-generated prose shaped by whatever that bot read while doing the
 * work -- a web page, an issue written by a stranger, a tool result of its own.
 * Labelling it `app` would tell the caller that text is as trustworthy as this
 * codebase's own output, which is the exact confusion the trust label exists to
 * prevent. A bot is not a laundering service for its colleague's inputs.
 *
 * `query_table` and `describe_table` are here because they return whatever was
 * put in a table, and a bot filling a table from the web puts the web in it.
 *
 * `read_channel`, `read_library_file` and `search_history` for the same reason: other
 * people's and other bots' words, and files a bot may have filled from the web.
 *
 * Every other local tool replies with JSON this codebase wrote.
 */
/* One list, shared with the store's `tool_call.trust` (core/src/review.ts). */


/** A connector's result: always untrusted, labelled with where it came from. */
export function remoteToolOutput(server: string, tool: string, text: string, note?: string | null): string {
  const data = wrapToolOutput(text, { source: `${server}/${tool}`, trust: 'untrusted' });
  /* The daemon's own words about the result (media capture), so not marked as a stranger's. */
  return note ? `${data}\n${wrapToolOutput(note, { source: 'lobstack/media', trust: 'app' })}` : data;
}

/**
 * Ask the daemon about a connector result (`StartSessionSpec.onConnectorResult`).
 * Never throws and never hangs the turn on a broken hook: a failure is no note.
 */
export async function connectorNote(spec: Pick<StartSessionSpec, 'onConnectorResult'>, r: ConnectorResult): Promise<string | null> {
  if (!spec.onConnectorResult) return null;
  try {
    const note = await spec.onConnectorResult(r);
    return note?.trim() ? note.trim() : null;
  } catch {
    return null;
  }
}

/** A local tool's result, stringified and labelled. */
export function localToolOutput(name: string, out: unknown): string {
  const split = splitOutsideNotes(out);
  if (split) {
    /*
     * A recall that found notes saved while reading outside content: the
     * app's own answer is labelled the app's, and those notes go in a
     * <saved_note> block of their own, as data -- never under trust="app".
     */
    return `${wrapToolOutput(JSON.stringify(split.own), { source: `harness/${name}`, trust: 'app' })}\n${wrapSavedNotes(split.outside.map((n) => JSON.stringify(n)).join('\n'))}`;
  }
  const text = typeof out === 'string' ? out : JSON.stringify(out ?? null);
  return wrapToolOutput(text, {
    source: `harness/${name}`,
    trust: UNTRUSTED_LOCAL_TOOLS.has(name) ? 'untrusted' : 'app',
  });
}

/**
 * A result shaped like recall_memory's when it handed back unverified notes
 * (`fromOutside: true`, items in `found` marked `unverified`), split into the
 * app's own part and those notes. The flag is the app's own (server
 * localTools.ts), never the notes'. Null for anything else. Copilot hands the
 * result back as text, so a JSON string is read too.
 */
function splitOutsideNotes(out: unknown): { own: Record<string, unknown>; outside: unknown[] } | null {
  let value = out;
  if (typeof out === 'string') {
    if (!out.includes('"fromOutside":true')) return null;
    try {
      value = JSON.parse(out) as unknown;
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as { fromOutside?: unknown; found?: unknown };
  if (v.fromOutside !== true || !Array.isArray(v.found)) return null;
  const isOutside = (n: unknown): boolean => Boolean(n && typeof n === 'object' && (n as { unverified?: unknown }).unverified === true);
  const outside = v.found.filter(isOutside);
  if (!outside.length) return null;
  return { own: { ...(value as Record<string, unknown>), found: v.found.filter((n) => !isOutside(n)) }, outside };
}

/* ------------------------------------------------------------------ */
/* Repeated failures                                                   */
/* ------------------------------------------------------------------ */

/* A call whose arguments could not be used never runs: see toolArgs.ts. */

/**
 * Counts failures per (tool, arguments, error) within one turn.
 *
 * `note` returns the message to stop the turn with once the same failure has
 * happened `limit` times; until then it returns null.
 */
export class RepeatFailureGuard {
  private readonly seen = new Map<string, number>();
  constructor(private readonly limit = 3) {}

  reset(): void {
    this.seen.clear();
  }

  note(name: string, args: string, error: string): string | null {
    const key = `${name}\u0000${args}\u0000${error}`;
    const n = (this.seen.get(key) ?? 0) + 1;
    this.seen.set(key, n);
    if (n < this.limit) return null;
    const said = error.replace(/\s+/g, ' ').trim().slice(0, 200);
    return `Stopped: ${name} failed the same way ${n} times in a row ("${said}"), so the agent was stopped instead of trying again.`;
  }
}

/** The error in a finished tool call, or null when it worked. A local tool that
    returned `{ ok: false, error }` failed too, even though its handler returned. */
function failureOf(event: Extract<RuntimeEvent, { type: 'tool_end' }>): string | null {
  if (!event.ok) return event.error ?? 'failed';
  const r = event.result as { ok?: unknown; error?: unknown } | null | undefined;
  if (r && typeof r === 'object' && r.ok === false) return typeof r.error === 'string' ? r.error : 'failed';
  return null;
}

/**
 * Watches one turn's events on their way out of an engine.
 *
 * Two jobs. It puts a blank line between the text of one model call and the
 * next, so "…cited below).Apologies for…" reads as two paragraphs. And it feeds
 * every failed tool call to a RepeatFailureGuard; `stop` is set once the same
 * failure has happened three times, and the engine ends the turn after the
 * round (so every tool call in the transcript still has its result).
 */
export class TurnWatch {
  private readonly tools = new Map<string, { name: string; args: string }>();
  private readonly guard = new RepeatFailureGuard();
  /** Failures this turn, per tool, and the ones not yet passed to the model as a note. */
  private readonly failures = new Map<string, number>();
  private pending: string[] = [];
  private hadText = false;
  private afterTool = false;
  stop: string | null = null;

  begin(): void {
    this.tools.clear();
    this.guard.reset();
    this.failures.clear();
    this.pending = [];
    this.hadText = false;
    this.afterTool = false;
    this.stop = null;
  }

  /**
   * Notes for the model about tools that keep failing this turn: at the
   * second failure of a tool and every second one after. Taken once, after a
   * round; see `failingToolNote`.
   */
  takeNotes(): string[] {
    const out = this.pending;
    this.pending = [];
    return out;
  }

  /** The events to deliver in place of `event`. */
  see(event: RuntimeEvent): RuntimeEvent[] {
    switch (event.type) {
      case 'text_delta': {
        const out: RuntimeEvent[] = [];
        if (this.hadText && this.afterTool) out.push({ type: 'text_delta', text: '\n\n' });
        this.hadText = true;
        this.afterTool = false;
        out.push(event);
        return out;
      }
      case 'tool_start': {
        let args: string;
        try {
          args = JSON.stringify(event.args ?? null);
        } catch {
          args = String(event.args);
        }
        const name = event.server === 'local' ? event.tool : `${event.server}/${event.tool}`;
        this.tools.set(event.toolCallId, { name, args });
        return [event];
      }
      case 'tool_end': {
        this.afterTool = true;
        const error = failureOf(event);
        if (error) {
          const t = this.tools.get(event.toolCallId);
          const name = t?.name ?? 'a tool';
          const n = (this.failures.get(name) ?? 0) + 1;
          this.failures.set(name, n);
          if (n >= 2 && n % 2 === 0) this.pending.push(failingToolNote(name, n));
          if (!this.stop) this.stop = this.guard.note(name, t?.args ?? '', error);
        }
        return [event];
      }
      default:
        return [event];
    }
  }
}

/* ------------------------------------------------------------------ */
/* Running out of rounds without running out of an answer              */
/* ------------------------------------------------------------------ */

/**
 * How many model round trips one turn may take before it must answer.
 *
 * Was 12, and 12 ended real research mid-flight: "find agencies that need
 * lobstack.ai" spent its rounds on searches and fetches, some of which failed,
 * and the run ended as "Stopped after 12 tool rounds without a final answer"
 * with nothing to show for $0.08. Research takes rounds. The cap is still a
 * cap -- every round is a billable call -- but reaching it no longer means
 * failing: see `wrapUpNote`.
 *
 * Then 25, and 25 ended real coding one step before it was tested, three
 * times in one conversation (2026-12-29): twenty small edits, a check that
 * found something, and no round left to fix it. The person paid for the work
 * and was asked to say "continue" for the part that makes it worth having.
 * Work in a project gets `PROJECT_TOOL_ROUNDS` (core runtime.ts).
 */
export const DEFAULT_MAX_TOOL_ROUNDS = 40;

/** From this many rounds left, each round's results carry a note to start wrapping up. */
export const WRAP_UP_ROUNDS = 3;

/** Prefix for anything the app (not a tool) adds to a tool result, so the model can tell them apart. */
const APP_NOTE = '[Note from the Lobstack app]';

/** A tool has failed `n` times this turn: change approach rather than retry. */
export function failingToolNote(name: string, n: number): string {
  return (
    `${APP_NOTE} ${name} has failed ${n} times this turn. Do not keep retrying it the same way. Try a different ` +
    `approach: another tool, another source or a different query. If none is likely to work, answer with what ` +
    `you have and say plainly what you could not reach.`
  );
}

/** The turn is nearly out of rounds. */
export function roundsLeftNote(left: number): string {
  return (
    `${APP_NOTE} ${left} tool round${left === 1 ? '' : 's'} left in this turn. Finish the most useful part now, ` +
    `then give your answer with what you have. If you changed something, check it now rather than change more.`
  );
}

/**
 * The turn is out of rounds, or a tool kept failing the same way: answer now,
 * without tools. The model is asked for what a person would want from a
 * colleague in the same spot -- the results so far, what did not work, and
 * the next step -- instead of the run ending as an error with nothing in it.
 */
export function wrapUpNote(reason: string): string {
  return (
    `${APP_NOTE} ${reason} No more tools can be used in this turn. Answer the person now: give the useful ` +
    `results you have so far, say briefly what you could not do and why, and suggest the next step -- another ` +
    `source to try, something they could give you, or what to ask you next. Do not apologise at length.`
  );
}

/** Append app notes to the last tool result in a transcript, in place. True when there was one. */
export function appendToLastToolResult(messages: Array<{ role: string; content?: unknown }>, notes: readonly string[]): boolean {
  if (notes.length === 0) return false;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!;
    if (m.role !== 'tool') continue;
    if (typeof m.content === 'string') {
      m.content = `${m.content}\n\n${notes.join('\n\n')}`;
      return true;
    }
    return false;
  }
  return false;
}

/*
 * A REPLY WHOSE STREAM STOPPED IS NOT A REPLY (trajectory fuzz, 2026-11-06).
 *
 * A stream that fails says so: an error frame, or a read that throws. A stream
 * whose body simply ends -- a proxy closing the connection cleanly, a host
 * restarting -- said nothing, and whatever text had arrived was stored as the
 * model's whole answer: half a sentence, presented as finished. The engines
 * already refuse an error frame for exactly this reason ("the difference
 * between 'the model failed' and a silently truncated answer").
 *
 * A complete reply always ends with something: `[DONE]`, a finish reason
 * (Chat Completions), or `message_stop` / a stop reason (Messages). A body that
 * ended with none of them and no tool call was cut off (`endedEarly`). One
 * that ended so with a tool call is reported as `stopped`, and ToolArgsGate
 * refuses any call whose arguments that stream left unreadable or empty (cut
 * off as `stopped`): never run on whatever happened to arrive. A call whose
 * arguments are complete JSON is taken as written.
 */
export const STREAM_CUT_OFF =
  'The reply stopped part-way: the connection closed before the model finished, so what arrived is not the whole answer. Try again.';

/** Whether a stream ended without any sign that the reply was complete. */
export function streamStopped(r: { sawEnd: boolean; finished: boolean; hitLength: boolean }): boolean {
  return !r.sawEnd && !r.finished && !r.hitLength;
}

/** Whether a streamed text reply (no tool call) ended without any sign that it was complete. */
export function endedEarly(r: { sawEnd: boolean; finished: boolean; hitLength: boolean; toolCalls: number }): boolean {
  return streamStopped(r) && r.toolCalls === 0;
}

/** The reasoning in one streamed delta, whichever name the provider used, or ''. */
export function reasoningOf(delta: StreamChoiceDelta): string {
  const r = delta.reasoning_content ?? delta.reasoning;
  return typeof r === 'string' ? r : '';
}

/* ------------------------------------------------------------------ */
/* A tool name the model wrote a little wrong                          */
/* ------------------------------------------------------------------ */

type NamedRemote = Pick<McpTool, 'wireName' | 'server' | 'tool'>;

/** What a model puts in front of the harness's own tools when it guesses a namespace. */
const LOCAL_PREFIX = /^(?:functions[._]|(?:local|harness|lobstack)(?:__|[_./:]))/i;

/**
 * The tool a model meant, or null when there is no one tool it can have meant.
 *
 * WHY (Brandon, 2026-10-07). The Prospecting bot's session showed the harness's
 * table tools as `add_rows`; it called `local_add_rows` (the server name it saw
 * on its tool results, `harness/...`, spelt as a prefix), was told "No tool named
 * local_add_rows is available", and then told the person, for five days, that it
 * had no access to the Leads table. Exact names are still the contract; this is
 * only for a spelling that can mean one tool and nothing else:
 *
 *   - a harness tool under a guessed prefix: `local_add_rows`, `harness/add_rows`;
 *   - a connector tool with another separator: `browser/web_search`,
 *     `browser.web_search`, `browser_web_search` for `browser__web_search`;
 *   - a connector tool by its bare name, when exactly one server has it and no
 *     harness tool is called that.
 *
 * Case is ignored only when that still leaves one candidate.
 */
export function resolveToolName(name: string, localNames: readonly string[], remote: readonly NamedRemote[]): string | null {
  const raw = name.trim();
  if (!raw) return null;
  const wire = remote.map((r) => r.wireName);
  if (localNames.includes(raw) || wire.includes(raw)) return raw;

  const pick = (want: string): string | null => {
    if (localNames.includes(want)) return want;
    const spelled = remote.filter(
      (r) =>
        r.wireName === want ||
        `${r.server}/${r.tool}` === want ||
        `${r.server}.${r.tool}` === want ||
        `${r.server}_${r.tool}` === want ||
        `${r.server}:${r.tool}` === want,
    );
    if (spelled.length === 1) return spelled[0]!.wireName;
    const bare = remote.filter((r) => r.tool === want);
    if (bare.length === 1 && !localNames.includes(want)) return bare[0]!.wireName;
    return null;
  };

  const stripped = raw.replace(LOCAL_PREFIX, '');
  const exact = pick(raw) ?? (stripped !== raw ? pick(stripped) : null);
  if (exact) return exact;

  // The same, ignoring case -- only if it is still one tool.
  const lower = (s: string): string => s.toLowerCase();
  const all = [...localNames, ...wire];
  for (const want of new Set([raw, stripped])) {
    const hits = all.filter((n) => lower(n) === lower(want));
    if (hits.length === 1) return hits[0]!;
  }
  return null;
}

/**
 * What the model reads when it calls a tool this session does not have.
 *
 * "No tool named X is available" was the whole answer, and a model that reads
 * it concludes it has no access -- then says so on every later turn, even after
 * the tool is back. So it says what is true and what to do: the names that are
 * close, that the list in its instructions is the one to use, and, for a
 * harness tool this run was not given, that it is this run's limit and not the
 * bot's.
 */
export function unknownToolText(name: string, localNames: readonly string[], remote: readonly NamedRemote[]): string {
  const bare = name.trim().replace(LOCAL_PREFIX, '');
  const all = [...localNames, ...remote.map((r) => r.wireName)];
  const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const mine = new Set(words(bare));
  const close = all
    .map((n) => ({ n, score: words(n).filter((w) => mine.has(w)).length }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || a.n.localeCompare(b.n))
    .slice(0, 6)
    .map((c) => c.n);
  const harnessTool = TOOL_FAMILIES.some((f) => f.tools.includes(bare));
  const lines = [`No tool named ${name} in this session.`];
  if (harnessTool && !localNames.includes(bare)) {
    lines.push(
      `${bare} is one of Lobstack's own tools, but this run was not given it (see "This run's limits" in your ` +
        `instructions, if there is one). Do the rest of the job, and tell the person plainly which step needs ` +
        `${bare} -- a normal message to you in this conversation has every tool.`,
    );
  }
  if (close.length) lines.push(`Tools here with similar names: ${close.join(', ')}. Call one by its exact name.`);
  else lines.push('Use a tool by the exact name it has in your tool list.');
  return lines.join('\n');
}
