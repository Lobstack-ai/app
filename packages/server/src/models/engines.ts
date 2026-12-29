/**
 * Every engine the person's plans can pay for, side by side.
 *
 * The daemon still has its one default engine (runtimeHost.ts), unchanged for
 * anybody who never opens Models and Plans. Beside it, this pool holds the
 * others: the Gateway, Copilot, each saved key, the models on this computer.
 * An engine is made the first time a run needs it and stopped with the
 * daemon. A run reaches one through a model id only the daemon writes,
 * `via:<engine>:<model>`, which the multiplexer routes here by its prefix.
 */

import type {
  AgentRuntime,
  AuthStatus,
  ModelDescriptor,
  PermissionDecision,
  RunFinishStatus,
  RuntimeCapabilities,
  RuntimeEventHandler,
  RuntimeImage,
  RuntimeSession,
  StartSessionSpec,
  TurnOptions,
} from '@harness/core';
import { MODELS_STAY_HERE } from '@harness/runtime';

export const VIA_PREFIX = 'via:';

export const POOL_ENGINES = ['gateway', 'copilot', 'local', 'ollama', 'openai', 'anthropic', 'xai', 'gemini', 'mistral', 'openrouter'] as const;
/** A company in the catalog the person has a key for (catalog.ts): `at-groq`. */
export type SellerEngine = `at-${string}`;
export type PoolEngine = (typeof POOL_ENGINES)[number] | SellerEngine;
export const sellerEngine = (seller: string): SellerEngine => `at-${seller}`;
export const sellerOf = (engine: string): string | null => (/^at-[a-z0-9][a-z0-9.-]{0,60}$/.test(engine) ? engine.slice(3) : null);

export const viaModel = (engine: PoolEngine, model: string): string => `${VIA_PREFIX}${engine}:${model}`;

export function parseVia(id: string): { engine: PoolEngine; rest: string } | null {
  if (!id.startsWith(VIA_PREFIX)) return null;
  const body = id.slice(VIA_PREFIX.length);
  const cut = body.indexOf(':');
  const name = body.slice(0, cut);
  const engine = POOL_ENGINES.find((e) => e === name) ?? (sellerOf(name) ? (name as SellerEngine) : undefined);
  return engine && cut < body.length - 1 ? { engine, rest: body.slice(cut + 1) } : null;
}

const isHere = (e: PoolEngine): boolean => e === 'local' || e === 'ollama';
const UNTIL_KNOWN: RuntimeCapabilities = { images: false, imageMediaTypes: [], effort: false };

/** A pooled engine's session, under an id that says which engine it is. */
class PoolSession implements RuntimeSession {
  readonly sessionId: string;
  constructor(
    private readonly inner: RuntimeSession,
    engine: PoolEngine,
    private readonly check: () => void,
  ) {
    this.sessionId = `${engine}:${inner.sessionId}`;
  }
  async send(prompt: string, images?: readonly RuntimeImage[], opts?: TurnOptions): Promise<void> {
    this.check();
    return this.inner.send(prompt, images, opts);
  }
  decide(requestId: string, decision: PermissionDecision): void {
    this.inner.decide(requestId, decision);
  }
  interrupt(): Promise<void> {
    return this.inner.interrupt();
  }
  close(): Promise<void> {
    return this.inner.close();
  }
  on(handler: RuntimeEventHandler): () => void {
    return this.inner.on(handler);
  }
}

export interface EnginePoolOptions {
  /** Make one. Throws in plain words when it can't be made (no key, nothing installed). */
  make: (engine: PoolEngine) => Promise<AgentRuntime>;
  /** The daemon's own engine when it already is this one: used as it is, and never stopped from here. */
  shared?: (engine: PoolEngine) => AgentRuntime | null;
  /** The person's switch: agents only think with models on this computer. */
  hereOnly: () => boolean;
}

export class EnginePool implements AgentRuntime {
  /* What the multiplexer reads for a route; each session's real engine is behind it. */
  readonly engine = 'byok' as const;
  readonly capabilities = UNTIL_KNOWN;
  private readonly made = new Map<PoolEngine, Promise<AgentRuntime>>();
  private readonly ready = new Map<PoolEngine, AgentRuntime>();
  private readonly generation = new Map<PoolEngine, number>();
  private stopped = false;

  constructor(private readonly opts: EnginePoolOptions) {}

  /** The engine, made now if it has to be. */
  async get(engine: PoolEngine): Promise<AgentRuntime> {
    const shared = this.opts.shared?.(engine);
    if (shared) return shared;
    if (this.stopped) throw new Error('Lobstack is closing.');
    let made = this.made.get(engine);
    if (!made) {
      made = (async () => {
        const e = await this.opts.make(engine);
        await e.start();
        return e;
      })();
      this.made.set(engine, made);
      made.then(
        (e) => void (this.made.get(engine) === made && this.ready.set(engine, e)),
        () => void (this.made.get(engine) === made && this.made.delete(engine)),
      );
    }
    return made;
  }

  /** Changes when an engine is replaced, so a session opened on the old key or address is not used again. */
  revision(engine: PoolEngine): number {
    return this.generation.get(engine) ?? 0;
  }

  /** Let go of an engine: its key changed or was forgotten. The next run makes it afresh. */
  async drop(engine: PoolEngine): Promise<void> {
    this.generation.set(engine, this.revision(engine) + 1);
    const was = this.made.get(engine);
    this.made.delete(engine);
    this.ready.delete(engine);
    await (await was?.catch(() => null))?.stop().catch(() => undefined);
  }

  private guard(engine: PoolEngine): () => void {
    return () => {
      if (!isHere(engine) && this.opts.hereOnly()) throw new Error(MODELS_STAY_HERE);
    };
  }

  capabilitiesFor(model: string): RuntimeCapabilities {
    const via = parseVia(model);
    if (!via) return this.capabilities;
    const e = this.opts.shared?.(via.engine) ?? this.ready.get(via.engine);
    return e?.capabilities ?? UNTIL_KNOWN;
  }

  async start(): Promise<void> {}

  async stop(): Promise<void> {
    this.stopped = true;
    const all = [...this.made.values()];
    this.made.clear();
    this.ready.clear();
    await Promise.allSettled(all.map(async (e) => (await e).stop()));
  }

  async auth(): Promise<AuthStatus> {
    return { authenticated: true, method: 'byok', detail: 'Settings › Models and Plans says which plans are connected.' };
  }

  /** Never listed as engine models: Models and Plans has its own list. */
  async models(): Promise<ModelDescriptor[]> {
    return [];
  }

  async startSession(spec: StartSessionSpec): Promise<RuntimeSession> {
    const via = parseVia(spec.model);
    if (!via) throw new Error(`"${spec.model}" doesn't say which engine runs it.`);
    const check = this.guard(via.engine);
    check();
    const engine = await this.get(via.engine);
    return new PoolSession(await engine.startSession({ ...spec, model: via.rest }), via.engine, check);
  }

  async resumeSession(sessionId: string, spec: StartSessionSpec): Promise<RuntimeSession> {
    const via = parseVia(spec.model);
    const cut = sessionId.indexOf(':');
    if (!via || sessionId.slice(0, cut) !== via.engine) {
      throw new Error('That conversation was with a different engine, so a new one starts.');
    }
    const check = this.guard(via.engine);
    check();
    const engine = await this.get(via.engine);
    return new PoolSession(await engine.resumeSession(sessionId.slice(cut + 1), { ...spec, model: via.rest }), via.engine, check);
  }

  /** The Gateway is the only one that wants to know, and only when it was used from here. */
  finishRun(runId: string, status: RunFinishStatus): void {
    this.ready.get('gateway')?.finishRun?.(runId, status);
  }
}
