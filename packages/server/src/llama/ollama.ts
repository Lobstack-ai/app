/**
 * An Ollama the person already runs, offered instead of downloading our own.
 *
 * Asked on its own port on loopback only, with a short timeout, and only its
 * version and model list: nothing is installed or started here. Using it is
 * `provider.set({ engine: 'local', baseUrl: url, model })`, through the same
 * OpenAI-compatible path as the llama-server Lobstack runs (`/v1` on Ollama).
 */

export const OLLAMA_URL = 'http://127.0.0.1:11434';

export interface OllamaInfo {
  running: boolean;
  url: string;
  version: string | null;
  /** Model names as Ollama lists them, e.g. "qwen3:8b". */
  models: string[];
}

export async function detectOllama(fetchImpl: typeof fetch = fetch, url = OLLAMA_URL): Promise<OllamaInfo> {
  const none: OllamaInfo = { running: false, url, version: null, models: [] };
  try {
    const v = await fetchImpl(`${url}/api/version`, { signal: AbortSignal.timeout(1500) });
    if (!v.ok) return none;
    const version = ((await v.json()) as { version?: unknown }).version;
    let models: string[] = [];
    try {
      const tags = await fetchImpl(`${url}/api/tags`, { signal: AbortSignal.timeout(3000) });
      if (tags.ok) {
        const body = (await tags.json()) as { models?: { name?: unknown }[] };
        models = (body.models ?? []).map((m) => (typeof m.name === 'string' ? m.name : '')).filter(Boolean);
      }
    } catch {
      /* running, but would not list: offered with no models named */
    }
    return { running: true, url, version: typeof version === 'string' ? version : null, models };
  } catch {
    return none;
  }
}
