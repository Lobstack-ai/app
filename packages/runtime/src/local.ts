/**
 * The `local` engine: an open model on this computer.
 *
 * It speaks the same OpenAI-compatible wire as the bring-your-own-key engine
 * pointed at a custom base URL -- that path already reached Ollama and LM
 * Studio -- so it is built on it (`createByokRuntime` with a `LocalWire`) and
 * not on a second client. What differs is exactly three things, and each is a
 * place a BYOK key must never be treated the same way:
 *
 *   auth      no key. "Signed in" means nothing here; whether the server on
 *             loopback answers is what there is to say. The sign-in gate never
 *             shows for this engine (`authenticated` is always true; `detail`
 *             says whether the model is running).
 *   cost      `local`: a true $0, shown as "Local · free". BYOK can never say
 *             that, because a vendor bills its key.
 *   models    agents keep their cloud model ids; each call maps the id to a
 *             model the server has (core localModels.ts), so turning local off
 *             again leaves every agent as it was.
 *
 * Loopback only. The server is llama-server, which the daemon runs on a free
 * 127.0.0.1 port, or an Ollama the person already runs; a base URL that is
 * not this computer is refused before a request is made (providers.ts refuses
 * it in the settings too), so nothing a bot writes into provider.json can send
 * a conversation off the machine.
 */

import {
  localModelPolicy,
  mapToLocalModel,
  type AgentRuntime,
  type AuthStatus,
  type LocalModelPolicy,
  type ModelDescriptor,
} from '@harness/core';

import { createByokRuntime } from './byok.js';
import { describeError } from './wire.js';

/** llama-server's own default; the daemon passes the port it actually chose. */
export const DEFAULT_LOCAL_BASE_URL = 'http://127.0.0.1:8080';

export interface LocalRuntimeOptions {
  /** The server's origin, e.g. `http://127.0.0.1:41234`. Loopback only. */
  localBaseUrl?: string;
  /**
   * The installed model's id as the server reports it. Empty: the first
   * model the server lists.
   */
  localModel?: string;
  /** Who runs the server, for the one line Settings shows: "Lobstack" or "Ollama". */
  localServerName?: string;
  /** Where transcripts are kept (shared with BYOK). */
  persistDir?: string;
  clientName?: string;
  maxToolRounds?: number;
  /** Test seam. */
  fetchImpl?: typeof fetch;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** The origin when it is http(s) on this computer, else null. */
export function loopbackOrigin(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!LOOPBACK.has(url.hostname)) return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** One `/v1/models` row, as llama-server and Ollama both send it. */
interface ServedModel {
  id?: unknown;
}

/**
 * The engine. Built on the BYOK wire; see the header for what it changes.
 */
export function createLocalRuntime(opts: LocalRuntimeOptions = {}): AgentRuntime {
  const origin = loopbackOrigin(opts.localBaseUrl || DEFAULT_LOCAL_BASE_URL);
  const base = origin ?? '';
  const f = opts.fetchImpl ?? fetch;
  const serverName = opts.localServerName?.trim() || 'Lobstack';
  /** The ids the server listed last time it was asked. Empty until then. */
  let served: string[] = [];
  const policy = (): LocalModelPolicy | null => {
    const installed = opts.localModel?.trim() || served[0] || '';
    return installed ? localModelPolicy(installed) : null;
  };

  const inner = createByokRuntime(
    {
      vendor: 'openai',
      apiKey: '',
      // An address that is not loopback becomes one nobody answers, rather
      // than the default host of a vendor.
      baseUrl: base || 'http://127.0.0.1:0',
      ...(opts.persistDir ? { persistDir: opts.persistDir } : {}),
      ...(opts.clientName ? { clientName: opts.clientName } : {}),
      ...(opts.maxToolRounds ? { maxToolRounds: opts.maxToolRounds } : {}),
      fetchImpl: f,
    },
    { mapModel: (requested) => mapToLocalModel(requested, policy(), served) },
  );

  async function listServed(): Promise<string[]> {
    const res = await f(`${base}/v1/models`, { method: 'GET', signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`The local model server answered HTTP ${res.status}.`);
    const body = (await res.json()) as { data?: ServedModel[]; models?: ServedModel[] };
    const rows = Array.isArray(body.data) ? body.data : [];
    served = rows.map((m) => (typeof m.id === 'string' ? m.id : '')).filter(Boolean);
    return served;
  }

  /**
   * llama-server answers `/health` (200 ready, 503 while the model loads).
   * Ollama has no `/health`; its `/v1/models` is the check there.
   */
  async function health(): Promise<{ ok: boolean; loading: boolean; why: string }> {
    try {
      const res = await f(`${base}/health`, { method: 'GET', signal: AbortSignal.timeout(3000) });
      if (res.status === 503) return { ok: false, loading: true, why: 'The local model is still loading.' };
      if (res.ok) return { ok: true, loading: false, why: '' };
      if (res.status !== 404) return { ok: false, loading: false, why: `The local model server answered HTTP ${res.status}.` };
    } catch (err) {
      return { ok: false, loading: false, why: describeError(err) };
    }
    try {
      await listServed();
      return { ok: true, loading: false, why: '' };
    } catch (err) {
      return { ok: false, loading: false, why: describeError(err) };
    }
  }

  return {
    ...inner,
    engine: 'local',
    // Text and tools. Images need a vision model and its projector file,
    // which the local download does not include yet; refusing them before
    // the run beats a 500 from the server after it.
    capabilities: { images: false, imageMediaTypes: [], effort: false },

    /**
     * The sidecar's health, never a sign-in. `authenticated` is true either
     * way: there is nothing to sign in to, and the gate must not stand in
     * front of the workspace while a model loads. `detail` says how it is.
     */
    async auth(): Promise<AuthStatus> {
      if (!origin) {
        return {
          authenticated: true,
          method: 'local',
          detail: 'The local model address is not on this computer, so nothing is sent to it.',
        };
      }
      const h = await health();
      if (h.ok) {
        if (served.length === 0) await listServed().catch(() => []);
        const model = policy()?.primary;
        return {
          authenticated: true,
          method: 'local',
          detail: `Running on this computer${model ? ` (${model})` : ''}, through ${serverName}. Free, and nothing leaves this computer.`,
        };
      }
      return {
        authenticated: true,
        method: 'local',
        detail: h.loading ? h.why : `The local model isn’t running. ${h.why}`.trim(),
      };
    },

    /** What the server serves, at $0. Empty when it is not running: no cloud catalogue here. */
    async models(): Promise<ModelDescriptor[]> {
      if (!origin) return [];
      try {
        const ids = await listServed();
        return ids.map((id) => ({
          id,
          name: id,
          tier: 'balanced',
          inputUsdPerMTok: 0,
          outputUsdPerMTok: 0,
          cachedInputUsdPerMTok: 0,
        }));
      } catch {
        return [];
      }
    },

    async startSession(spec) {
      // The model the agent names is mapped per call; listing first means the
      // first call already knows what the server has.
      if (served.length === 0 && origin) await listServed().catch(() => []);
      return inner.startSession(spec);
    },

    async resumeSession(sessionId, spec) {
      if (served.length === 0 && origin) await listServed().catch(() => []);
      return inner.resumeSession(sessionId, spec);
    },
  };
}
