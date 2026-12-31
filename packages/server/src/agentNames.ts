/**
 * The names of this computer's agents and teams, for the person's own Console.
 *
 * A call to Lobstack carries the agent's id and never its name (runtime
 * agentIds.ts), so the Console had nothing to call it but `bot_f5b4…`. This
 * tells it. It asks which ids lobstack.ai already has calls from, and answers
 * with the names of the ones that live here, so an agent on another engine or
 * a plan of the person's own is never named to anyone. Only a name that is new
 * or different is sent.
 *
 * Asked when this computer is logged in, when an agent or a team is renamed,
 * and after the first run of an agent lobstack.ai had not seen. Nothing waits
 * for it and nothing fails because of it.
 */
import type { Bot, Channel, Run } from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { lobstackDeviceHeaders } from './device.js';
import { log } from './logger.js';

export const NAMES_PATH = '/api/v1/agents/names';
/** What the site takes for one name, and in one call (lobstack.ai lib/gateway/agent-names.ts). */
const NAME_MAX = 80;
export const MAX_NAMES = 500;
/** Long enough that a first call is on the ledger before it is asked about, and that typing a name is one send. */
const SOON_MS = 15_000;
export const RETRY_AFTER_MS = 5 * 60_000;

interface Named {
  id: string;
  name: string | null;
}
type Stores = Pick<Store, 'bots' | 'channels'>;

export interface AgentNamesOptions {
  /** The Lobstack sign-in, read at each send; null when logged out. */
  site: () => Promise<{ baseUrl: string; apiKey: string } | null>;
  /** Every workspace on this computer. */
  stores: () => Stores[];
  fetch?: typeof fetch;
  /** For the tests: null sends only when told to. */
  soonMs?: number | null;
  timeoutMs?: number;
}

/** 1-80 characters with nothing invisible in them, which is what the site takes. */
export function cleanAgentName(name: string): string {
  const clean = name.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  let out = '';
  for (const { segment } of new Intl.Segmenter().segment(clean)) {
    if (out.length + segment.length > NAME_MAX) break;
    out += segment;
  }
  return out.trim();
}

const namedList = (v: unknown): Named[] | null =>
  Array.isArray(v) ? v.filter((x): x is Named => typeof (x as Named | null)?.id === 'string' && (typeof (x as Named).name === 'string' || (x as Named).name === null)) : null;

export class AgentNamesService {
  /** Ids lobstack.ai has, and agents it was asked about and did not: neither is a reason to ask again. */
  #asked = new Set<string>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #sending: Promise<void> | null = null;
  #again = false;
  #stopped = false;

  constructor(private readonly opts: AgentNamesOptions) {}

  attach(bus: EventBus): () => void {
    return bus.onAny((event, data) => {
      if (event === 'bot.updated' || event === 'channel.updated') {
        const it = event === 'bot.updated' ? (data as { bot?: Bot }).bot : (data as { channel?: Channel }).channel;
        if (it && this.#asked.has(it.id)) this.soon();
      } else if (event === 'run.updated') {
        const run = (data as { run?: Run }).run;
        if (run && (run.status === 'done' || run.status === 'failed') && !this.#asked.has(run.botId)) this.soon();
      }
    });
  }

  /** In a little while, once, however often it is asked for. */
  soon(ms = SOON_MS): void {
    if (this.opts.soonMs === null || this.#stopped || this.#timer) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.send();
    }, this.opts.soonMs ?? ms);
    this.#timer.unref?.();
  }

  /** Someone else logged in: another account has other ids. */
  forget(): void {
    this.#asked.clear();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** One at a time; a name changed while one is on its way goes in the next. Never throws. */
  send(): Promise<void> {
    if (this.#sending) {
      this.#again = true;
      return this.#sending;
    }
    this.#sending = this.#send()
      .catch((err: unknown) => {
        log().info('agent-names', 'could not be sent; trying later', { err: err instanceof Error ? err.name : 'unknown' });
        this.soon(RETRY_AFTER_MS);
      })
      .finally(() => {
        this.#sending = null;
        if (this.#again) this.soon();
        this.#again = false;
      });
    return this.#sending;
  }

  async #send(): Promise<void> {
    const site = await this.opts.site();
    if (!site?.apiKey) return;
    const res = await this.#call(site, 'GET');
    if (!res) return;
    const body = (await res.json()) as { agents?: unknown; teams?: unknown } | null;
    const agents = namedList(body?.agents);
    const teams = namedList(body?.teams);
    if (!agents || !teams) return;

    const stores = this.opts.stores();
    for (const { id } of [...agents, ...teams]) this.#asked.add(id);
    for (const s of stores) for (const b of s.bots.list()) this.#asked.add(b.id);

    /* An archived agent keeps its name: what it did is still in the Console. */
    const changed = (list: Named[], nameOf: (s: Stores, id: string) => string | undefined) =>
      list.flatMap(({ id, name }) => {
        const here = stores.map((s) => nameOf(s, id)).find((n) => n !== undefined);
        const now = here === undefined ? '' : cleanAgentName(here);
        return now && now !== name ? [{ id, name: now }] : [];
      });
    const mine = { agents: changed(agents, (s, id) => s.bots.get(id)?.name).slice(0, MAX_NAMES), teams: [] as { id: string; name: string }[] };
    mine.teams = changed(teams, (s, id) => s.channels.get(id)?.name).slice(0, MAX_NAMES - mine.agents.length);
    if (mine.agents.length + mine.teams.length === 0) return;
    const put = await this.#call(site, 'PUT', mine);
    await put?.body?.cancel();
  }

  /** Null when the site does not do this, or not for this key: asking again would not change that. */
  async #call(site: { baseUrl: string; apiKey: string }, method: 'GET' | 'PUT', body?: unknown): Promise<Response | null> {
    const res = await (this.opts.fetch ?? fetch)(`${site.baseUrl.replace(/\/+$/, '')}${NAMES_PATH}`, {
      method,
      headers: { authorization: `Bearer ${site.apiKey}`, accept: 'application/json', ...lobstackDeviceHeaders(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
    });
    if (res.ok) return res;
    const said = await res.text().catch(() => '');
    if (res.status === 429 || (res.status >= 500 && !said.includes('NAMES_NOT_MIGRATED'))) throw new Error(`lobstack.ai answered ${res.status}`);
    log().info('agent-names', 'not taken', { status: res.status });
    return null;
  }
}
