/*
 * The shape every built-in connector tool has, and the two helpers they share.
 *
 * Kept deliberately small: a name, a description the model reads, a JSON
 * schema for its arguments, whether it only reads, and a function that
 * returns text. `server.ts` turns a list of these into an MCP server.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface BuiltinTool {
  name: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties?: false };
  /**
   * Sent as the tool's `readOnlyHint`, which is what the approval gate reads:
   * a read runs without asking, anything else asks a person first.
   */
  readOnly: boolean;
  /**
   * Sent as the tool's `destructiveHint`: true when a call cannot be taken
   * back (a message sent). The approval card says "This can't be undone."
   */
  irreversible?: boolean;
  run(args: Record<string, unknown>): Promise<string>;
}

/**
 * A failure worth showing as it is: bad arguments, a service that refused, an
 * endpoint that did not answer. Anything else thrown by a tool is reported as
 * a generic failure, so an unexpected error cannot carry a secret out.
 */
export class ToolError extends Error {}

export interface HttpOptions {
  fetch: FetchLike;
  timeoutMs: number;
}

export function defaultHttp(): HttpOptions {
  return { fetch: (input, init) => fetch(input, init), timeoutMs: 10_000 };
}

/** Why a request did not complete, in words, without the URL (which may hold a token). */
export function networkReason(err: unknown, timeoutMs: number): string {
  const e = err as { name?: string; cause?: { code?: string } };
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return `no answer within ${Math.round(timeoutMs / 1000)}s`;
  const code = e?.cause?.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'the host name did not resolve (offline?)';
  if (code === 'ECONNREFUSED') return 'the connection was refused';
  if (code === 'ECONNRESET') return 'the connection was reset';
  return code ?? 'the request failed';
}

export const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function intArg(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}
