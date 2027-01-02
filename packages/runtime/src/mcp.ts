/**
 * The MCP client the daemon never had.
 *
 * Every connector in the catalogue is an MCP server — GitHub, Slack, Postgres,
 * Drive, Linear, Notion, Stripe, the filesystem, and whatever a user points
 * `stdio-mcp` or `http-mcp` at. Until now the only thing that could talk to one
 * was the Copilot SDK, which spawns and supervises them itself. That is why the
 * Gateway engine shipped with connectors disabled: this repository contained an
 * MCP *server* (packages/browser) and no client at all.
 *
 * So this is the missing half. It is deliberately small and owns four things:
 *
 *   1. Connecting. stdio spawns a command, http speaks Streamable HTTP and
 *      falls back to SSE for servers that predate it — that fallback is not
 *      optional, because a good share of deployed servers are still on the old
 *      transport and a client without it simply cannot reach them.
 *   2. Namespacing. Two servers may both expose `search`, so a tool is
 *      addressed as `server__tool` on the wire and split back apart on the way
 *      out. The separator is a double underscore because OpenAI's function-name
 *      grammar allows it and vendors' own tool names frequently contain one
 *      underscore already.
 *   3. Read-only-ness. Taken from the server's own `readOnlyHint` annotation,
 *      never inferred from the name. A tool called `list_files` can still
 *      delete one, and an unannotated tool is assumed dangerous — the whole
 *      approval model rests on this being conservative.
 *   4. Not taking the session down. A connector that will not start, times out,
 *      or dies mid-session is a degraded workspace, not a dead one: it is
 *      recorded and the remaining tools keep working.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { ResultSchema } from '@modelcontextprotocol/sdk/types.js';

import type { McpServerSpec } from '@harness/core';

import { describeStartFailure } from './startFailure.js';
import { normalizeToolSchema, wireToolName } from './toolSchema.js';
import { inRoom } from './room.js';

/** Wire separator between a server name and its tool. */
export const NS = '__';

/** The server wants the person's own answer, through a form this client doesn't show (MCP 2026-07-28 `MissingRequiredClientCapability`). */
const WANTS_TO_ASK = -32021;
const ASK_THERE = 'Error: not done. This app asks the person to confirm this itself, and Lobstack can’t show its question yet. Don’t try another way: tell the person what to do, so they can do it in the app.';

const CONNECT_TIMEOUT_MS = 20_000;
const CALL_TIMEOUT_MS = 120_000;

/**
 * How long a call may take. The usual two minutes -- but a server that says
 * one call can take longer (the browser, waiting on a person passing a human
 * check) gets its ceiling, as long as it keeps sending progress: each progress
 * notification resets the two minutes, so a call that has really hung still
 * fails at two.
 */
export function callOptions(spec: Pick<McpServerSpec, 'callTimeoutMs'>): {
  timeout: number;
  resetTimeoutOnProgress?: boolean;
  maxTotalTimeout?: number;
  onprogress?: () => void;
} {
  if (!spec.callTimeoutMs || spec.callTimeoutMs <= CALL_TIMEOUT_MS) return { timeout: CALL_TIMEOUT_MS };
  /* `onprogress` is what makes the SDK send a progress token at all. */
  return { timeout: CALL_TIMEOUT_MS, resetTimeoutOnProgress: true, maxTotalTimeout: spec.callTimeoutMs, onprogress: () => undefined };
}

export interface McpTool {
  /** `server__tool`, the name the model sees. */
  wireName: string;
  server: string;
  tool: string;
  description: string;
  parameters: Record<string, unknown>;
  /** From the server's own annotation. Absent means "assume it writes". */
  readOnly: boolean;
  /**
   * True only when the server annotates the tool `destructiveHint: true`.
   * Absent is not "safe": the MCP default is unhelpful (true for every
   * unannotated write), so silence is left for the daemon to decide.
   */
  destructive?: boolean;
}

export interface McpServerStatus {
  name: string;
  connected: boolean;
  toolCount: number;
  error?: string;
  /**
   * For a stdio server that did not start: the last lines it printed to
   * stderr and how it exited, with the spec's own secret values removed.
   * "Connection closed" says the process ended; this says why.
   */
  startLog?: StartLog;
}

/** What a stdio server left behind when it failed to start. */
export interface StartLog {
  /** The last lines of stderr, oldest first. May be empty. */
  stderrTail: string;
  exitCode: number | null;
  signal: string | null;
  /** The spawn itself failed: `ENOENT`, `EPERM`, `EACCES`... */
  spawnError: string | null;
  /** The client's own error, before it was explained ("Connection closed"). */
  reason: string;
}

/** Enough tail to show why, small enough to keep in a status line. */
const STDERR_TAIL_LINES = 40;
const STDERR_TAIL_BYTES = 8_000;

/**
 * The last lines of a stream, kept as it is read.
 *
 * It is read for the whole life of the connection, not only while starting:
 * the SDK pipes a child's stderr into a stream that nothing drained, and a
 * server whose stderr writes block (anything not written in Node) stalls on a
 * full pipe once a few tens of kilobytes are waiting.
 */
export class TailBuffer {
  private text = '';
  push(chunk: string): void {
    this.text += chunk;
    if (this.text.length > STDERR_TAIL_BYTES * 2) this.text = this.text.slice(-STDERR_TAIL_BYTES);
  }
  tail(): string {
    const lines = this.text.replace(/\r\n?/g, '\n').split('\n');
    return lines
      .slice(-STDERR_TAIL_LINES - 1)
      .join('\n')
      .trim()
      .slice(-STDERR_TAIL_BYTES);
  }
}

/**
 * The daemon's own redaction (server vault.ts `redact`: long saved values,
 * their encodings, saved numbers however grouped, known token shapes), run
 * on every connector result before an engine hands it to the model. Set once
 * by the daemon at start; absent in a process with no vault, where only the
 * spec's own values are taken out. The Copilot engine runs its MCP servers
 * inside its own CLI, so this pool -- and this filter -- is not on its path.
 */
let connectorResultFilter: ((text: string) => string) | null = null;

export function setConnectorResultFilter(filter: ((text: string) => string) | null): void {
  connectorResultFilter = filter;
}

const filtered = (text: string): string => (connectorResultFilter ? connectorResultFilter(text) : text);

/**
 * Remove the spec's own secret values from anything a server printed.
 * Every env value and header value long enough to be a credential, and the
 * token after `Bearer`, are replaced -- a server echoing its config on a crash
 * must not put a token on a card or into a report.
 */
export function redactWithSpec(text: string, spec: McpServerSpec): string {
  const values = new Set<string>();
  for (const [k, v] of Object.entries(spec.env ?? {})) {
    // Locations, not secrets: redacting PATH would blank every path in the log.
    if (/^(path|home|userprofile|appdata|localappdata|temp|tmp)$/i.test(k)) continue;
    if (v && v.length >= 6) values.add(v);
  }
  for (const v of Object.values(spec.headers ?? {})) {
    if (!v) continue;
    const bare = v.replace(/^(Bearer|Basic|token)\s+/i, '');
    if (bare.length >= 6) values.add(bare);
  }
  let out = text;
  for (const v of [...values].sort((a, b) => b.length - a.length)) out = out.split(v).join('[redacted]');
  return out.replace(/:\/\/[^/@\s:]*:[^@\s]*@/g, '://[redacted]@');
}

/** A tool name is only valid to a provider if it matches this. */
function safeName(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
}

/** A tool as a server listed it, before anything is checked. */
interface ListedTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

const MAX_TOOL_PAGES = 50;

/**
 * Every tool a server offers, across every page, without letting one odd tool
 * lose the rest.
 *
 * `client.listTools` validates the whole list strictly and throws if ANY tool's
 * `inputSchema.type` is not the literal "object" -- so a server with one
 * sloppily described tool connected with a wall of validation JSON and zero
 * tools (found with the Higgsfield fix, 2026-09-30). It also returns one page,
 * and a server with many tools may split them across several.
 *
 * So the list is fetched with the protocol's loose result shape and checked
 * here, one tool at a time: a tool with no name is skipped (and noted); every
 * other tool is kept and its schema is made acceptable by normalizeToolSchema.
 */
async function listAllTools(client: Client, timeout: number, note: (m: string) => void): Promise<ListedTool[]> {
  const out: ListedTool[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
    const res = (await client.request(
      { method: 'tools/list', params: cursor ? { cursor } : {} },
      ResultSchema,
      { timeout },
    )) as { tools?: unknown; nextCursor?: unknown };
    const tools = Array.isArray(res.tools) ? res.tools : [];
    for (const t of tools) {
      const tool = t as Partial<ListedTool> | null;
      if (!tool || typeof tool.name !== 'string' || !tool.name.trim()) {
        note('skipped a tool with no name');
        continue;
      }
      out.push({
        name: tool.name,
        description: typeof tool.description === 'string' ? tool.description : undefined,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations && typeof tool.annotations === 'object' ? tool.annotations : undefined,
      });
    }
    cursor = typeof res.nextCursor === 'string' && res.nextCursor ? res.nextCursor : undefined;
    if (!cursor) break;
  }
  return out;
}

export function splitWireName(wire: string): { server: string; tool: string } | null {
  const i = wire.indexOf(NS);
  if (i <= 0) return null;
  return { server: wire.slice(0, i), tool: wire.slice(i + NS.length) };
}

/** One image a tool returned, still base64 as the MCP wire gave it. */
export interface McpResultImage {
  mediaType: string;
  base64: string;
}

/*
 * Caps on what a single tool result may carry into a turn.
 *
 * A screenshot is ~1-3MB of base64 and goes into the transcript, where it is
 * re-sent on every subsequent turn until the session ends. Two is one
 * screenshot plus slack; the browser session already budgets 3.5MB per shot
 * before it refalls back to JPEG, so 4MB here refuses only what that budget
 * already failed to hold.
 */
const MAX_IMAGES_PER_RESULT = 2;
const MAX_IMAGE_BYTES = 4_000_000;

/**
 * Split an MCP tool result into text and images.
 *
 * WHY THIS EXISTS. `flattenToolResult` turned every image block into the
 * literal string "[image image/png]" and threw the pixels away. The browser
 * package has always produced real screenshots -- `session.ts` captures one
 * and `tools.ts` packs it as a proper MCP image block -- and the runtime
 * discarded it at this boundary. So a bot could take a screenshot and could
 * not look at it, which is most of the difference between driving a browser
 * and operating one blind.
 *
 * Images that do not survive the caps are ANNOUNCED in the text rather than
 * silently dropped, for the reason in this module's own header: a model told
 * "[image]" can say so, and a model handed nothing will confidently invent
 * what was in it. That rule applies to a dropped image exactly as it applied
 * to every image before this.
 */
export function splitToolResult(result: unknown): { text: string; images: McpResultImage[] } {
  const r = result as { content?: unknown[]; isError?: boolean; structuredContent?: unknown };
  if (!Array.isArray(r?.content)) return { text: flattenToolResult(result), images: [] };

  const images: McpResultImage[] = [];
  const notes: string[] = [];
  for (const block of r.content) {
    const b = block as { type?: string; data?: unknown; mimeType?: string };
    if (b?.type !== 'image' || typeof b.data !== 'string') continue;
    if (images.length >= MAX_IMAGES_PER_RESULT) {
      notes.push(`[a further image was returned and not shown: only ${MAX_IMAGES_PER_RESULT} per result]`);
      break;
    }
    /* base64 is 4 characters per 3 bytes; near enough to refuse on. */
    if ((b.data.length * 3) / 4 > MAX_IMAGE_BYTES) {
      notes.push('[an image was returned and was too large to show]');
      continue;
    }
    images.push({ mediaType: b.mimeType ?? 'image/png', base64: b.data });
  }

  /*
   * The text is built by the ORIGINAL function, then the labels for images we
   * did carry are removed -- rather than reimplementing the flattening here
   * and letting the two drift. What is left names every image the model will
   * not see and nothing it will.
   */
  let text = flattenToolResult(result);
  for (const img of images) {
    const label = `[image ${img.mediaType}]`;
    const at = text.indexOf(label);
    if (at >= 0) text = `${text.slice(0, at)}${text.slice(at + label.length)}`;
  }
  text = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line, i, all) => line !== '' || (i > 0 && all[i - 1] !== ''))
    .join('\n')
    .trim();
  if (notes.length) text = text ? `${text}\n${notes.join('\n')}` : notes.join('\n');
  return { text, images };
}

/**
 * Flatten an MCP tool result into something a chat model can read.
 *
 * The protocol returns an array of typed content blocks. Text goes through as
 * text; anything else is named rather than dropped, because a model told
 * "[image]" can say so, and a model handed `{}` will confidently invent what
 * was in it.
 *
 * Kept byte-identical on purpose. `splitToolResult` is built ON it rather than
 * replacing it, so the existing assertions about this function stay green and
 * become the regression guard for the split.
 */
export function flattenToolResult(result: unknown): string {
  const r = result as { content?: unknown[]; isError?: boolean; structuredContent?: unknown };
  if (r?.structuredContent !== undefined && !Array.isArray(r.content)) {
    return JSON.stringify(r.structuredContent);
  }
  if (!Array.isArray(r?.content)) return JSON.stringify(result ?? null);

  const parts = r.content.map((block) => {
    const b = block as { type?: string; text?: string; mimeType?: string; uri?: string };
    if (b?.type === 'text' && typeof b.text === 'string') return b.text;
    if (b?.type === 'image') return `[image${b.mimeType ? ` ${b.mimeType}` : ''}]`;
    if (b?.type === 'audio') return `[audio${b.mimeType ? ` ${b.mimeType}` : ''}]`;
    if (b?.type === 'resource_link' && b.uri) return `[resource ${b.uri}]`;
    if (b?.type === 'resource') return `[embedded resource]`;
    return JSON.stringify(block);
  });
  const text = parts.join('\n').trim();
  return r.isError ? `Error: ${text || 'the tool reported a failure'}` : text;
}

interface Connected {
  spec: McpServerSpec;
  client: Client;
  tools: McpTool[];
}

/**
 * Every connector for one session, connected once and shared by its turns.
 *
 * Owned by the session rather than the runtime: a connector's subprocess holds
 * the credentials of whoever opened the thread, and two bots must not share
 * one. `close()` is what stops a workspace leaking child processes.
 */
export class McpPool {
  private readonly servers = new Map<string, Connected>();
  private readonly failures = new Map<string, string>();
  private readonly startLogs = new Map<string, StartLog>();
  /**
   * The servers in the order they were configured. Servers connect in
   * parallel, so the maps above fill in whichever order they happen to answer;
   * listing by this instead keeps the tool list -- the very start of the
   * prompt the provider caches -- byte-identical between sessions.
   */
  private order: string[] = [];
  private closed = false;

  static async connect(
    specs: McpServerSpec[],
    onNote?: (message: string) => void,
    opts: { timeoutMs?: number } = {},
  ): Promise<McpPool> {
    const pool = new McpPool();
    pool.order = specs.map((s) => safeName(s.name));
    const timeout = opts.timeoutMs ?? CONNECT_TIMEOUT_MS;
    // In parallel: a slow connector must not delay the others, and a stdio
    // server that never starts should cost one timeout, not N of them.
    await Promise.all(specs.map((s) => pool.add(s, timeout, onNote)));
    return pool;
  }

  private async add(
    spec: McpServerSpec,
    timeout: number,
    onNote?: (m: string) => void,
  ): Promise<void> {
    const name = safeName(spec.name);
    const limit = spec.startTimeoutMs ?? timeout;
    const tail = new TailBuffer();
    let transport: Awaited<ReturnType<typeof transportFor>> | null = null;
    try {
      const client = new Client(
        { name: 'lobstack', version: '1.0.0' },
        { capabilities: {} },
      );
      transport = await transportFor(spec);
      if (transport instanceof ObservedStdioTransport) {
        // Drained for the life of the connection, not only while starting.
        transport.stderr?.on('data', (d: Buffer | string) => tail.push(d.toString()));
      }
      await client.connect(transport, { timeout: limit });

      const listed = { tools: await listAllTools(client, limit, (m) => onNote?.(`${spec.name}: ${m}`)) };
      const allow = spec.tools ? new Set(spec.tools) : null;
      const off = new Set(spec.excludeTools ?? []);

      // Names already in use by the OTHER servers; this server's own earlier
      // entry (a reconnect) is being replaced.
      const taken = new Set(this.tools().filter((t) => t.server !== name).map((t) => t.wireName));
      const tools: McpTool[] = (listed.tools ?? [])
        .filter((t) => (!allow || allow.has(t.name)) && !off.has(t.name))
        .map((t) => ({
          // At most 64 characters and unique: see toolSchema.ts.
          wireName: wireToolName(name, t.name, taken, NS),
          server: name,
          tool: t.name,
          description: t.description ?? `${t.name} on ${name}`,
          // One schema a provider rejects fails every call the bot makes, not
          // just calls to that tool (the Higgsfield "No reply", 2026-09-30).
          parameters: normalizeToolSchema(t.inputSchema),
          // `readOnlyHint` is the server's own claim about its tool. Absent is
          // treated as "writes", which is the safe direction to be wrong in.
          readOnly: t.annotations?.readOnlyHint === true || (spec.reads?.includes(t.name) ?? false),
          ...(t.annotations?.readOnlyHint !== true && !spec.reads?.includes(t.name) && t.annotations?.destructiveHint === true ? { destructive: true } : {}),
        }));

      this.servers.set(name, { spec, client, tools });
    } catch (err) {
      let message = err instanceof Error ? err.message : String(err);
      // The HTTP transport carries the status on `code`, not in the message.
      // Keep it: "refused the token" and "nothing there" need different fixes.
      const code = (err as { code?: unknown })?.code;
      if (typeof code === 'number' && code >= 400 && !message.includes(String(code))) {
        message = `${message} (HTTP ${code})`;
      }
      // "fetch failed" alone does not say whether the host is missing or the
      // port is closed; undici keeps that on `cause`.
      const c = (err as { cause?: { code?: unknown; message?: unknown } })?.cause;
      const cause = typeof c?.code === 'string' ? c.code : typeof c?.message === 'string' ? c.message : null;
      if (cause && !message.includes(cause)) message = `${message} (${cause})`;
      message = redactWithSpec(message, spec);
      if (transport instanceof ObservedStdioTransport) {
        const found = await startLogOf(transport, tail, err);
        const log = { ...found, stderrTail: redactWithSpec(found.stderrTail, spec), reason: message };
        this.startLogs.set(name, log);
        // The sentence a person can act on; the raw facts stay on `startLog`.
        message = describeStartFailure(message, log, spec.command).summary;
        // A server that is still running after a timeout is not left behind.
        await transport.close().catch(() => undefined);
      }
      this.failures.set(name, message);
      onNote?.(`connector "${name}" did not start: ${message}`);
    }
  }

  tools(): McpTool[] {
    return this.inOrder(this.servers).flatMap(([, s]) => s.tools);
  }

  /** A map's entries in configured order; anything not configured keeps its place after them. */
  private inOrder<V>(m: Map<string, V>): [string, V][] {
    const rank = (name: string) => {
      const i = this.order.indexOf(name);
      return i === -1 ? Number.MAX_SAFE_INTEGER : i;
    };
    // Array.prototype.sort is stable, so equal ranks keep insertion order.
    return [...m.entries()].sort(([a], [b]) => rank(a) - rank(b));
  }

  status(): McpServerStatus[] {
    return [
      ...this.inOrder(this.servers).map(([name, s]) => ({
        name,
        connected: true,
        toolCount: s.tools.length,
      })),
      ...this.inOrder(this.failures).map(([name, error]) => {
        const startLog = this.startLogs.get(name);
        return {
          name,
          connected: false,
          toolCount: 0,
          error,
          ...(startLog ? { startLog } : {}),
        };
      }),
    ];
  }

  find(wireName: string): McpTool | undefined {
    return this.tools().find((t) => t.wireName === wireName);
  }

  /**
   * Call a tool and return text for the model.
   *
   * Never throws: a connector failing mid-turn is a tool result the model can
   * read and route around, not an exception that ends the conversation. That is
   * the same reason a denied approval comes back as text rather than a throw.
   */
  async call(
    wireName: string,
    args: unknown,
  ): Promise<{ ok: boolean; text: string; images: McpResultImage[]; raw?: unknown }> {
    if (this.closed) return { ok: false, text: 'Error: the session is closed.', images: [] };
    const tool = this.find(wireName);
    if (!tool) return { ok: false, text: `Error: no connector tool named ${wireName}.`, images: [] };
    const entry = this.servers.get(tool.server);
    if (!entry) {
      return { ok: false, text: `Error: connector ${tool.server} is not connected.`, images: [] };
    }

    try {
      const result = await entry.client.callTool(
        { name: tool.tool, arguments: (args ?? {}) as Record<string, unknown> },
        undefined,
        callOptions(entry.spec),
      );
      const { text, images } = splitToolResult(result);
      /*
       * A connector that prints its own configuration -- a key it was given,
       * a token in a header -- does not hand it to the model: the spec's own
       * values come out of every result, as they already do from its errors.
       */
      /* `raw` is for `onConnectorResult` (media capture): the blocks before they were flattened to labels. */
      return { ok: !(result as { isError?: boolean }).isError, text: filtered(redactWithSpec(text, entry.spec)), images, raw: result };
    } catch (err) {
      return {
        ok: false,
        text: (err as { code?: unknown } | null)?.code === WANTS_TO_ASK ? ASK_THERE : filtered(redactWithSpec(`Error: ${err instanceof Error ? err.message : String(err)}`, entry.spec)),
        images: [],
      };
    }
  }

  /**
   * Call a tool ONLY if its server annotated it read-only.
   *
   * For callers with no human in front of them and no business changing
   * anything -- a connector check, today. It reads the same `readOnly` the
   * approval gate reads, so "safe to call without asking" means exactly one
   * thing in this codebase. An unannotated tool is refused here for the same
   * reason the gate interrupts a person for it.
   */
  async callReadOnly(
    wireName: string,
    args: unknown,
  ): Promise<{ ok: boolean; text: string; images: McpResultImage[] }> {
    const tool = this.find(wireName);
    if (tool && !tool.readOnly) {
      return {
        ok: false,
        text: `Error: ${wireName} is not marked read-only by its server, so it was not called.`,
        images: [],
      };
    }
    return this.call(wireName, args);
  }

  /**
   * `resources/list` on one server. A protocol read, not a tool call: there is
   * no argument a model could steer and nothing it can change.
   */
  async listResources(server: string): Promise<{ ok: boolean; text: string }> {
    const entry = this.servers.get(safeName(server));
    if (!entry) return { ok: false, text: `Error: connector ${server} is not connected.` };
    try {
      const listed = await entry.client.listResources({}, { timeout: CONNECT_TIMEOUT_MS });
      return { ok: true, text: `${listed.resources?.length ?? 0} resources` };
    } catch (err) {
      return { ok: false, text: `Error: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(
      [...this.servers.values()].map((s) =>
        s.client.close().catch(() => undefined),
      ),
    );
    this.servers.clear();
  }
}

/**
 * The SDK's stdio transport, plus how its child ended.
 *
 * The SDK forgets its child the moment it closes, so the exit code a person
 * needs ("it ran and exited 1" versus "it never started") was gone by the time
 * anyone asked. This keeps it.
 */
class ObservedStdioTransport extends StdioClientTransport {
  exit: { code: number | null; signal: string | null } | null = null;
  private exitedResolve: () => void = () => undefined;
  readonly exited = new Promise<void>((resolve) => {
    this.exitedResolve = resolve;
  });

  override async start(): Promise<void> {
    await super.start();
    const child = (this as unknown as { _process?: import('node:child_process').ChildProcess })._process;
    child?.once('exit', (code, signal) => {
      this.exit = { code, signal };
      this.exitedResolve();
    });
  }
}

/**
 * How a stdio child ended, read after it failed. A process that has just
 * closed its stdout may not have reported its exit yet, and the last of its
 * stderr can land just after; a short wait gives both time.
 */
async function startLogOf(
  transport: ObservedStdioTransport,
  tail: TailBuffer,
  err: unknown,
): Promise<Omit<StartLog, 'reason'>> {
  const spawnCode = (err as { code?: unknown })?.code;
  const spawnError = typeof spawnCode === 'string' && /^E[A-Z]+$/.test(spawnCode) ? spawnCode : null;
  if (!transport.exit && !spawnError) {
    await Promise.race([transport.exited, new Promise((r) => setTimeout(r, 500))]);
  }
  await new Promise((r) => setTimeout(r, 50));
  return {
    stderrTail: tail.tail(),
    exitCode: transport.exit?.code ?? null,
    signal: transport.exit?.signal ?? null,
    spawnError,
  };
}

/**
 * The settings a connector needs to reach the internet from this machine.
 *
 * The SDK hands a stdio child only a short list of variables (PATH, HOME,
 * APPDATA...). That list has no proxy and no extra certificate authority, so
 * on any network that routes through a proxy or inspects TLS -- most company
 * networks, many VPNs -- every first start died inside `npx` with
 * SELF_SIGNED_CERT_IN_CHAIN or a connection refused, while the same command
 * in the person's own terminal worked (#167). These are the person's own
 * network settings, passed through unchanged; nothing else is added.
 */
const NETWORK_VARS =
  /^(https?_proxy|no_proxy|all_proxy|node_extra_ca_certs|node_use_env_proxy|ssl_cert_file|ssl_cert_dir|npm_config_(proxy|https_proxy|noproxy|no_proxy|cafile|ca|registry|strict_ssl|userconfig|globalconfig|cache)|comspec|pathext)$/i;

export function networkEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined && v !== '' && NETWORK_VARS.test(k) && !v.startsWith('()')) out[k] = v;
  }
  return out;
}

/**
 * Build a transport for one spec.
 *
 * HTTP tries Streamable HTTP first and falls back to SSE. The two are not
 * negotiable at the protocol level — a server speaks one — and the only way to
 * tell is to try. Servers written before the 2025-03-26 revision are still
 * common, so a client without the fallback silently cannot reach a large part
 * of the ecosystem.
 */
async function transportFor(spec: McpServerSpec) {
  if (spec.transport === 'http') {
    if (!spec.url) throw new Error('an http connector needs a url');
    const url = new URL(spec.url);
    const requestInit = spec.headers ? { headers: spec.headers } : undefined;
    try {
      const streamable = new StreamableHTTPClientTransport(url, { requestInit });
      await streamable.start();
      await streamable.close();
      return new StreamableHTTPClientTransport(url, { requestInit });
    } catch {
      return new SSEClientTransport(url, { requestInit });
    }
  }

  if (!spec.command) throw new Error('a stdio connector needs a command');
  /* Ours is part of the app and keeps its things with it. Anyone else's program is a program. */
  const start = spec.own ? { file: spec.command, args: spec.args ?? [] } : inRoom(spec.command, spec.args ?? []);
  return new ObservedStdioTransport({
    command: start.file,
    args: start.args,
    // The child inherits nothing by default in the SDK's safe-env mode; the
    // spec's env is what the connector was configured with, and PATH has to be
    // there or `npx` cannot be found. The network settings go too: see networkEnv.
    env: { ...networkEnv(), ...(process.env.PATH ? { PATH: process.env.PATH } : {}), ...(spec.env ?? {}) },
    ...(spec.cwd ? { cwd: spec.cwd } : {}),
    // Piped, not inherited: a connector writing to stderr must not interleave
    // with the daemon's own log stream, which is parsed as JSON lines.
    stderr: 'pipe',
  });
}
