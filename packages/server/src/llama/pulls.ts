import { OLLAMA_URL } from './ollama.js';

/**
 * Getting a model onto this computer, through the Ollama the person runs.
 *
 * Ollama keeps the files, checks them against its library's own hashes and
 * carries on where it stopped, so nothing here touches a model file. How big
 * one is comes from the library's manifest: never a number of ours.
 */

export interface ModelPull {
  model: string;
  state: 'getting' | 'ready' | 'stopped' | 'failed';
  received: number;
  total: number;
  /** In words, when it failed. */
  problem: string | null;
}

const LIBRARY = 'https://registry.ollama.ai/v2/library';
/** One name from Ollama's library, "gemma4:12b". No path, so nothing outside the library can be asked for. */
const NAME = /^[a-z0-9][a-z0-9._-]{0,63}(:[a-zA-Z0-9][a-zA-Z0-9._-]{0,63})?$/;
export const isLibraryModel = (name: unknown): name is string => typeof name === 'string' && NAME.test(name) && !name.includes('..');
const same = (a: string, b: string): boolean => a.replace(/:latest$/, '') === b.replace(/:latest$/, '');

export class ModelPulls {
  private readonly all = new Map<string, ModelPull & { stop: AbortController }>();
  private readonly sizes = new Map<string, number | null>();
  onChange: (() => void) | null = null;

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly url = OLLAMA_URL,
  ) {}

  list(): ModelPull[] {
    return [...this.all.values()].map(({ stop: _stop, ...p }) => ({ ...p }));
  }

  /** Bytes to download, from the library. Null when it won't say, or has no such model. */
  async size(model: string): Promise<number | null> {
    const known = this.sizes.get(model);
    if (known !== undefined) return known;
    const [name, tag = 'latest'] = model.split(':');
    let bytes: number | null = null;
    try {
      const r = await this.fetchImpl(`${LIBRARY}/${name}/manifests/${tag}`, { headers: { accept: 'application/vnd.docker.distribution.manifest.v2+json' }, signal: AbortSignal.timeout(8000) });
      if (r.ok) {
        const m = (await r.json()) as { layers?: Array<{ size?: unknown }> };
        const sum = (m.layers ?? []).reduce((n, l) => n + (typeof l.size === 'number' ? l.size : 0), 0);
        bytes = sum > 0 ? sum : null;
      } else if (r.status !== 404) return null;
    } catch {
      // Not online. Asked again the next time.
      return null;
    }
    this.sizes.set(model, bytes);
    return bytes;
  }

  /** Starts it and returns; how far it is comes from `list`. Asking twice is one download. */
  start(model: string): void {
    if (this.all.get(model)?.state === 'getting') return;
    const p = { model, state: 'getting' as ModelPull['state'], received: 0, total: 0, problem: null as string | null, stop: new AbortController() };
    this.all.set(model, p);
    this.onChange?.();
    void this.run(p).then(
      () => {
        p.state = 'ready';
      },
      (err: unknown) => {
        p.state = p.stop.signal.aborted ? 'stopped' : 'failed';
        p.problem = p.state === 'failed' ? (err instanceof Error ? err.message : String(err)).slice(0, 200) : null;
      },
    ).finally(() => this.onChange?.());
  }

  private async run(p: ModelPull & { stop: AbortController }): Promise<void> {
    const r = await this.fetchImpl(`${this.url}/api/pull`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: p.model, stream: true }), signal: p.stop.signal }).catch((err: unknown) => {
      if (p.stop.signal.aborted) throw err;
      throw new Error('Ollama isn’t answering. Open it and try again');
    });
    if (!r.ok || !r.body) throw new Error('Ollama wouldn’t get it. Open it and try again');
    /* Each file has its own count, so what is shown is the sum of them. */
    const files = new Map<string, { total: number; done: number }>();
    let rest = '';
    let finished = false;
    const read = (line: string): void => {
      if (!line.trim()) return;
      const m = JSON.parse(line) as { status?: string; error?: string; digest?: string; total?: number; completed?: number };
      if (m.error) throw new Error(/not found|does not exist/i.test(m.error) ? 'Ollama’s library doesn’t have it' : m.error);
      if (m.digest && m.total) files.set(m.digest, { total: m.total, done: m.completed ?? files.get(m.digest)?.done ?? 0 });
      if (m.status === 'success') finished = true;
      p.received = [...files.values()].reduce((n, f) => n + f.done, 0);
      p.total = [...files.values()].reduce((n, f) => n + f.total, 0);
    };
    const words = new TextDecoder();
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      const lines = (rest + words.decode(chunk, { stream: true })).split('\n');
      rest = lines.pop() ?? '';
      lines.forEach(read);
    }
    read(rest);
    if (!finished) throw new Error('It stopped before it was done. Get it again to carry on');
  }

  stop(model: string): void {
    this.all.get(model)?.stop.abort();
  }

  async remove(model: string): Promise<void> {
    const r = await this.fetchImpl(`${this.url}/api/delete`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }), signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!r) throw new Error('Ollama isn’t answering. Open it and try again');
    if (!r.ok && r.status !== 404) throw new Error('Ollama wouldn’t take it away. Try again in Ollama');
    for (const k of [...this.all.keys()]) if (same(k, model)) this.all.delete(k);
    this.onChange?.();
  }
}
