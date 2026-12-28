/**
 * Local models, as the daemon runs them: what this computer has, the pinned
 * llama.cpp build for it, and the llama-server that serves the local engine.
 *
 * In the daemon (packages/server), not the desktop shell, so the desktop, the
 * cloud runner and the box get the same thing.
 *
 * Nothing is downloaded or started until a person turns local models on
 * (`local.start` / `local.install`); after that, `resume` starts it again
 * with the daemon. Settings is A3: these are the RPCs it uses.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

import { log } from '../logger.js';
import { installedRuntime, installRuntime, type InstalledRuntime, type Progress } from './download.js';
import { detectHardware, systemProbe, type Hardware, type Probe } from './hardware.js';
import { LLAMA_RELEASE_TAG, type LlamaBackend } from './manifest.js';
import { detectOllama, type OllamaInfo } from './ollama.js';
import { ModelPulls } from './pulls.js';
import { freePort, LlamaSidecar, stopOrphan, type SidecarOptions, type SidecarStatus } from './sidecar.js';

export { LLAMA_RELEASE_TAG } from './manifest.js';
export type { LlamaBackend } from './manifest.js';

export interface LocalModelsStatus {
  /** A person turned local models on (and has not turned them off). */
  enabled: boolean;
  tag: string;
  backend: LlamaBackend | null;
  runtime: InstalledRuntime | null;
  server: SidecarStatus | null;
  /** A download in progress. */
  downloading: Progress | null;
  model: string | null;
}

interface SavedState {
  enabled: boolean;
  backend: LlamaBackend | null;
  model: string | null;
  alias: string | null;
  /** The part of this computer the person chose (Settings › Models and Plans). Null: Lobstack picks. */
  chosen: LlamaBackend | null;
}

export interface LocalModelsOptions {
  dataDir: string;
  logDir: string;
  probe?: Probe;
  fetchImpl?: typeof fetch;
  /** Test seam: what install and start use instead of the real download and server. */
  install?: typeof installRuntime;
  sidecar?: Partial<SidecarOptions>;
}

/** The name a model is listed under: its file name without `.gguf`. */
export function aliasFor(model: string): string {
  return basename(model, extname(model)).slice(0, 120) || 'local-model';
}

export class LocalModels {
  private sidecar: LlamaSidecar | null = null;
  private port = 0;
  private downloading: Progress | null = null;
  private hardware: Hardware | null = null;
  private busy: Promise<unknown> = Promise.resolve();
  /** Told when the server's address changes, so the engine can be rebuilt on it. */
  onUrlChange: ((url: string) => void) | null = null;
  /** Told whenever the status changes, for `local.changed`. */
  onChange: ((status: LocalModelsStatus) => void) | null = null;

  /** Models got through the person's own Ollama. */
  readonly pulls: ModelPulls;

  constructor(private readonly opts: LocalModelsOptions) {
    this.pulls = new ModelPulls(opts.fetchImpl ?? fetch);
  }

  private get root(): string {
    return join(this.opts.dataDir, 'llama');
  }

  private get stateFile(): string {
    return join(this.root, 'state.json');
  }

  get pidFile(): string {
    return join(this.root, 'llama-server.pid');
  }

  private read(): SavedState {
    try {
      const raw = JSON.parse(readFileSync(this.stateFile, 'utf8')) as Partial<SavedState>;
      return {
        enabled: raw.enabled === true,
        backend: typeof raw.backend === 'string' ? (raw.backend as LlamaBackend) : null,
        model: typeof raw.model === 'string' ? raw.model : null,
        alias: typeof raw.alias === 'string' ? raw.alias : null,
        chosen: typeof raw.chosen === 'string' ? (raw.chosen as LlamaBackend) : null,
      };
    } catch {
      return { enabled: false, backend: null, model: null, alias: null, chosen: null };
    }
  }

  private write(patch: Partial<SavedState>): SavedState {
    const next = { ...this.read(), ...patch };
    mkdirSync(this.root, { recursive: true });
    writeFileSync(this.stateFile, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    return next;
  }

  /** One thing at a time: an install and a start must not race over the same files. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.busy.then(fn, fn);
    this.busy = run.catch(() => undefined);
    return run;
  }

  /**
   * The address the local engine is built with. Chosen once, before the
   * server exists, so the engine and the server agree on it from the start.
   */
  async reserveUrl(): Promise<string> {
    if (!this.port) this.port = await freePort();
    return `http://127.0.0.1:${this.port}`;
  }

  url(): string | null {
    return this.sidecar?.url() ?? (this.port ? `http://127.0.0.1:${this.port}` : null);
  }

  async detect(): Promise<{ hardware: Hardware; ollama: OllamaInfo }> {
    const [hardware, ollama] = await Promise.all([
      detectHardware(this.opts.probe ?? systemProbe()),
      detectOllama(this.opts.fetchImpl ?? fetch),
    ]);
    this.hardware = hardware;
    return { hardware, ollama };
  }

  private async backend(asked?: LlamaBackend | null): Promise<LlamaBackend> {
    if (asked) return asked;
    const saved = this.read().chosen ?? this.read().backend;
    if (saved) return saved;
    this.hardware ??= await detectHardware(this.opts.probe ?? systemProbe());
    return this.hardware.backend;
  }

  async status(): Promise<LocalModelsStatus> {
    const saved = this.read();
    const backend = saved.backend;
    return {
      enabled: saved.enabled,
      tag: LLAMA_RELEASE_TAG,
      backend,
      runtime: backend ? await installedRuntime(this.opts.dataDir, backend) : null,
      server: this.sidecar?.status() ?? null,
      downloading: this.downloading,
      model: saved.model,
    };
  }

  private changed(): void {
    if (!this.onChange) return;
    void this.status().then((s) => this.onChange?.(s), () => undefined);
  }

  /**
   * Download the pinned build for `backend` (or the one this computer
   * should use). The running server is stopped first: its files are about to
   * be replaced, and Windows will not replace a DLL that is in use.
   */
  installRuntime(asked?: LlamaBackend | null): Promise<InstalledRuntime> {
    return this.serial(async () => {
      const backend = await this.backend(asked);
      const already = await installedRuntime(this.opts.dataDir, backend);
      if (already) {
        this.write({ enabled: true, backend });
        return already;
      }
      await this.stopServer();
      this.write({ enabled: true, backend });
      try {
        const installed = await (this.opts.install ?? installRuntime)({
          dataDir: this.opts.dataDir,
          backend,
          ...(this.opts.fetchImpl ? { fetchImpl: this.opts.fetchImpl } : {}),
          onProgress: (p) => {
            this.downloading = p;
            this.changed();
          },
        });
        log().info('local', 'installed the local model server', { tag: installed.tag, backend });
        return installed;
      } finally {
        this.downloading = null;
        this.changed();
      }
    });
  }

  /**
   * Turn local models on with this model file, installing the server first
   * when it is not there. Resolves when the model answers.
   */
  async start(input: { model: string; backend?: LlamaBackend | null; alias?: string }): Promise<LocalModelsStatus> {
    const model = input.model.trim();
    if (extname(model).toLowerCase() !== '.gguf') throw new Error('A local model is a .gguf file.');
    if (!existsSync(model)) throw new Error(`There is no model file at ${model}.`);
    const runtime = await this.installRuntime(input.backend);
    await this.serial(async () => {
      await this.stopServer();
      const alias = input.alias?.trim() || aliasFor(model);
      this.write({ enabled: true, backend: runtime.backend, model, alias });
      await this.reserveUrl();
      const sidecar = new LlamaSidecar({
        server: runtime.server,
        libDirs: runtime.libDirs,
        model,
        alias,
        logFile: join(this.opts.logDir, 'llama-server.log'),
        pidFile: this.pidFile,
        port: this.port,
        // The CPU build has no GPU to offload to.
        gpuLayers: runtime.backend === 'cpu' ? 0 : 999,
        ...(this.opts.fetchImpl ? { fetchImpl: this.opts.fetchImpl } : {}),
        ...this.opts.sidecar,
      });
      sidecar.on('status', (s: SidecarStatus) => {
        log().info('local', `llama-server: ${s.state}`, { restarts: s.restarts, ...(s.error ? { error: s.error } : {}) });
        this.changed();
      });
      this.sidecar = sidecar;
      const before = this.url();
      await sidecar.start();
      const now = sidecar.url();
      if (now && now !== before) this.onUrlChange?.(now);
    });
    return this.status();
  }

  /** The model that is on, by the name it is listed under, and what the person chose to run it on. */
  chosen(): { alias: string | null; backend: LlamaBackend | null } {
    const s = this.read();
    return { alias: s.enabled && s.model ? (s.alias ?? aliasFor(s.model)) : null, backend: s.chosen };
  }

  /** The parts of this computer a model can run on, as this computer has them. */
  async backends(): Promise<LlamaBackend[]> {
    this.hardware ??= await detectHardware(this.opts.probe ?? systemProbe());
    return [this.hardware.backend, ...this.hardware.alternatives];
  }

  /** Run models on this part from now on (null: Lobstack picks). A model that is on is started again there. */
  async runOn(backend: LlamaBackend | null): Promise<LocalModelsStatus> {
    this.write({ chosen: backend, backend });
    const { enabled, model, alias } = this.read();
    if (enabled && model) return this.start({ model, backend, ...(alias ? { alias } : {}) });
    this.changed();
    return this.status();
  }

  /** At daemon start: run again what a person turned on last time. Never throws. */
  async resume(): Promise<void> {
    const saved = this.read();
    // A server a killed daemon left behind goes first, whatever happens next.
    await stopOrphan(this.pidFile).catch(() => false);
    if (!saved.enabled || !saved.model) return;
    try {
      await this.start({ model: saved.model, backend: saved.backend, ...(saved.alias ? { alias: saved.alias } : {}) });
    } catch (err) {
      log().warn('local', 'the local model did not start', { err });
    }
  }

  private async stopServer(): Promise<void> {
    const s = this.sidecar;
    this.sidecar = null;
    if (s) await s.stop();
  }

  /** Stop the server and wait until it has exited. Shutdown and before an update; the setting is kept. */
  stop(): Promise<void> {
    return this.stopServer().finally(() => this.changed());
  }

  /** Turn local models off: stop the server, and do not start it with the daemon again. */
  async turnOff(): Promise<LocalModelsStatus> {
    await this.serial(() => this.stopServer());
    this.write({ enabled: false });
    this.changed();
    return this.status();
  }
}
