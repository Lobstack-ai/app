/**
 * A model for this computer: the best open one that fits its memory, fetched
 * from Hugging Face when the person asks and never before.
 *
 * Each file is pinned to a commit, a size and a SHA-256. It arrives beside
 * its place as `.part`, goes on from where it stopped after a restart or a
 * lost connection, and moves in only once every byte is proven.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { totalmem } from 'node:os';
import { join } from 'node:path';
import type { LocalOffer } from '@harness/core';
import { log } from '../logger.js';
import { readJson, writeJson } from '../smallFile.js';
import type { Hardware } from './hardware.js';

export interface ModelFile {
  id: string;
  name: string;
  by: string;
  /** Hugging Face repository and commit. */
  repo: string;
  rev: string;
  file: string;
  bytes: number;
  sha256: string;
  /** Gigabytes of memory a computer needs to run it and still do other things. */
  needsGb: number;
  /** Gigabytes a graphics card needs, for a model too slow without one. Absent: ordinary memory is enough. */
  graphicsGb?: number;
  /** How much it reads at once, when it was tested with more than the default (sidecar.ts). */
  contextSize?: number;
}
/** The biggest first. Their sizes and sums are Hugging Face's own, read 2026-12-26. */
export const MODEL_FILES: readonly ModelFile[] = [
  {
    /* The best local model we have tested at the app's own hard tasks, with exactly this file and these limits (scripts/local-eval, December 2026). */
    id: 'qwen3.8-27b', name: 'Qwen3.8 27B', by: 'Qwen', needsGb: 30, graphicsGb: 22, contextSize: 32_768,
    repo: 'unsloth/Qwen3.8-27B-GGUF', rev: '4af51b3542f775b0a8e4b310bfb3f17e01c306c9', file: 'Qwen3.8-27B-UD-Q4_K_XL.gguf',
    bytes: 17_659_407_264, sha256: '2a5f3565f39cf885103da591182c1266da64745737b42b452fd3e675369f1211',
  },
  {
    id: 'nemotron-3.5-lightning', name: 'Nemotron 3.5 Lightning', by: 'NVIDIA', needsGb: 30,
    repo: 'ggml-org/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-GGUF', rev: '75d8aba6a80eb9481ae3802f39ed8abb06d6e2e0', file: 'NVIDIA-Nemotron-3.5-Lightning-30B-A3B-Q4_0.gguf',
    bytes: 18_898_091_616, sha256: 'b09a3de2c7459c63590e23f4ddc52670d12dc7c28fd834e71cb6c917423b133b',
  },
  {
    id: 'nemotron-3.5-bolt', name: 'Nemotron 3.5 Bolt', by: 'NVIDIA', needsGb: 14,
    repo: 'unsloth/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF', rev: 'b738967d6da3441a7d1c71fcec15e49e32e16ecd', file: 'NVIDIA-Nemotron-3.5-Bolt-E4B-UD-Q4_K_XL.gguf',
    bytes: 5_060_482_240, sha256: '84ff34f5834b929043f5ae74799e8d562d4056998f6a5923ceb44831e8ad84d6',
  },
  {
    id: 'nemotron-3-nano', name: 'Nemotron 3 Nano', by: 'NVIDIA', needsGb: 7,
    repo: 'nvidia/NVIDIA-Nemotron-3-Nano-4B-GGUF', rev: 'ba223d14e45525f7fae81db77ea8cabeb2fc6c25', file: 'NVIDIA-Nemotron3-Nano-4B-Q4_K_M.gguf',
    bytes: 2_837_072_864, sha256: 'be5d9a656a51922f24f1f09a759cebb694e1f5d9728bf0ef9f8c972c5a0b5ef2',
  },
];

const GB = 1024 ** 3;
/** A 32 GB computer says it has a little less, so gigabytes are rounded. */
export const memoryGb = (bytes: number): number => Math.round(bytes / GB);
export const fitting = (gb: number, files: readonly ModelFile[] = MODEL_FILES, graphicsGb = 0): ModelFile | null =>
  files.find((f) => gb >= f.needsGb && graphicsGb >= (f.graphicsGb ?? 0)) ?? null;
/** The memory of the card a model would run on. Only NVIDIA's own build counts: nothing else was tested. */
export const graphicsGb = (h: Pick<Hardware, 'backend' | 'gpus'>): number =>
  h.backend === 'cuda' ? memoryGb(Math.max(0, ...h.gpus.filter((g) => g.vendor === 'nvidia').map((g) => g.memoryMb ?? 0)) * 1024 ** 2) : 0;

export interface ModelGetterOptions {
  dataDir: string;
  /** Told as it comes in, at most twice a second, and when it ends. */
  changed: (o: LocalOffer) => void;
  /** It is here and whole: use it. */
  ready: (path: string, m: ModelFile) => Promise<void>;
  files?: readonly ModelFile[];
  memory?: () => number;
  /** Asked once, and only if a file here needs a graphics card. */
  graphics?: () => Promise<number>;
  fetchImpl?: typeof fetch;
  room?: () => Promise<number | null>;
}

export class ModelGetter {
  private stop: AbortController | null = null;
  private going: Promise<void> | null = null;
  private received = 0;
  private problem: string | null = null;
  private told = 0;
  private card: Promise<number> | null = null;

  constructor(private readonly o: ModelGetterOptions) {}

  private get dir(): string {
    return join(this.o.dataDir, 'llama', 'models');
  }
  /** Which one the person asked for, so a restart goes on with it. */
  private get askedFile(): string {
    return join(this.dir, 'getting.json');
  }
  private async model(): Promise<ModelFile | null> {
    const files = this.o.files ?? MODEL_FILES;
    if (files.some((f) => f.graphicsGb) && this.o.graphics) this.card ??= this.o.graphics().catch(() => 0);
    return fitting(memoryGb((this.o.memory ?? totalmem)()), files, (await this.card) ?? 0);
  }
  pathOf(m: ModelFile): string {
    return join(this.dir, m.file);
  }
  private async whole(m: ModelFile): Promise<boolean> {
    return (await stat(this.pathOf(m)).catch(() => null))?.size === m.bytes;
  }
  private async room(): Promise<number | null> {
    if (this.o.room) return this.o.room();
    const s = await statfs(this.o.dataDir).catch(() => null);
    return s ? s.bavail * s.bsize : null;
  }

  async offer(): Promise<LocalOffer> {
    const gb = memoryGb((this.o.memory ?? totalmem)());
    const m = await this.model();
    const have = m !== null && (await this.whole(m));
    const smallest = (this.o.files ?? MODEL_FILES).at(-1)!;
    return {
      model: m && { id: m.id, name: m.name, by: m.by, bytes: m.bytes, needsGb: m.needsGb },
      memoryGb: gb,
      freeBytes: await this.room(),
      have,
      getting: this.going && m ? { received: this.received, total: m.bytes } : null,
      problem: m ? this.problem : `This computer has ${gb} GB of memory. The smallest model needs ${smallest.needsGb + 1} GB`,
    };
  }

  private tell(now = false): void {
    if (!now && Date.now() - this.told < 500) return;
    this.told = Date.now();
    void this.offer().then(this.o.changed, () => undefined);
  }

  /** Starts, or goes on. Doesn't wait for it to be here. */
  async get(): Promise<LocalOffer> {
    const m = await this.model();
    if (!m || this.going) return this.offer();
    this.problem = null;
    if (!(await this.whole(m))) {
      const free = await this.room();
      const got = (await stat(`${this.pathOf(m)}.part`).catch(() => null))?.size ?? 0;
      if (free !== null && free < m.bytes - got + 2 * GB) {
        this.problem = `${m.name} needs ${((m.bytes - got) / 1e9).toFixed(1)} GB and this disk has ${(free / 1e9).toFixed(1)} GB free`;
        return this.offer();
      }
    }
    await mkdir(this.dir, { recursive: true });
    writeJson(this.askedFile, { id: m.id });
    const stop = (this.stop = new AbortController());
    this.going = this.fetchAll(m, stop.signal)
      .then(async () => {
        await rm(this.askedFile, { force: true });
        await this.o.ready(this.pathOf(m), m);
      })
      .catch((err: unknown) => {
        if (stop.signal.aborted) return;
        this.problem = err instanceof Error ? err.message : String(err);
        log().warn('local', 'the model did not come', { model: m.id, err });
      })
      .finally(() => {
        this.going = null;
        this.tell(true);
      });
    return this.offer();
  }

  /** "Don't Download". */
  async drop(): Promise<LocalOffer> {
    const m = await this.model();
    this.stop?.abort();
    await this.going;
    this.problem = null;
    await rm(this.askedFile, { force: true });
    if (m) await rm(`${this.pathOf(m)}.part`, { force: true });
    return this.offer();
  }

  /** At start: go on with what was asked for before. */
  async resume(): Promise<void> {
    const asked = readJson<{ id?: string }>(this.askedFile)?.id;
    if (asked && asked === (await this.model())?.id) await this.get();
  }
  /** The app is closing. What came is kept. */
  async close(): Promise<void> {
    this.stop?.abort();
    await this.going;
  }

  private async fetchAll(m: ModelFile, signal: AbortSignal): Promise<void> {
    if (await this.whole(m)) return;
    const part = `${this.pathOf(m)}.part`;
    /* A connection that drops is tried again, a little later each time. Any byte that comes starts the count over. */
    for (let miss = 0; ; miss += 1) {
      const had = (await stat(part).catch(() => null))?.size ?? 0;
      this.received = had;
      if (had >= m.bytes) break;
      try {
        await this.fetchFrom(m, part, had, signal);
        break;
      } catch (err) {
        if (signal.aborted) throw err;
        if (this.received > had) miss = 0;
        if (miss >= 5) throw new Error('The download keeps stopping. Check the internet, then try again', { cause: err });
        await new Promise((r) => setTimeout(r, Math.min(30_000, 1_000 * 2 ** miss)));
        if (signal.aborted) throw err;
      }
    }
    const sum = createHash('sha256');
    for await (const b of createReadStream(part, { highWaterMark: 1 << 20, signal })) sum.update(b as Buffer);
    if (sum.digest('hex') !== m.sha256) {
      await rm(part, { force: true });
      throw new Error(`${m.name} didn’t arrive whole, so it was deleted. Try again`);
    }
    await rename(part, this.pathOf(m));
  }

  private async fetchFrom(m: ModelFile, part: string, from: number, signal: AbortSignal): Promise<void> {
    const res = await (this.o.fetchImpl ?? fetch)(`https://huggingface.co/${m.repo}/resolve/${m.rev}/${m.file}`, { signal, ...(from > 0 ? { headers: { range: `bytes=${from}-` } } : {}) });
    if (!res.ok || !res.body) throw new Error(`Hugging Face answered ${res.status}.`);
    /* It may send the whole file again. */
    const at = res.status === 206 ? from : 0;
    this.received = at;
    const out = createWriteStream(part, { flags: at > 0 ? 'a' : 'w' });
    const broke = new Promise<never>((_, reject) => out.once('error', reject));
    broke.catch(() => undefined);
    try {
      for await (const b of res.body) {
        const chunk = b as Uint8Array;
        this.received += chunk.byteLength;
        if (this.received > m.bytes) throw new Error('More came than there should be.');
        if (!out.write(chunk)) await Promise.race([new Promise<void>((r) => out.once('drain', () => r())), broke]);
        this.tell();
      }
    } finally {
      await new Promise<void>((r) => out.end(() => r()));
    }
    if (this.received < m.bytes) throw new Error('It stopped early.');
  }
}
