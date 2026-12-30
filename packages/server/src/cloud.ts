/**
 * This app on a Lobstack Cloud computer: one that sleeps when nobody needs it.
 *
 * The host puts the computer to sleep 30 seconds after the last person's
 * connection closes. A job that is running does not count, so without this an
 * agent would be stopped mid-sentence. Three things, all from one short timer:
 *
 *   awake  while agents work, or something is due within the minute, a short
 *          lease is held and renewed. It is short so that an app that crashes
 *          does not keep the computer on, and costing, for an hour.
 *   next   when the computer must next be awake is told to lobstack.ai, which
 *          sets the alarm. Until it has been taken down the lease is held: a
 *          computer that slept without an alarm would sleep through the job.
 *   woke   the clock jumped, so the computer slept. Timers were stopped with
 *          it and would fire up to a minute late; what is due is done now.
 *
 * An agent waiting for a yes is not working. It can wait asleep: the request
 * is saved, and opening the computer to answer wakes it.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { log } from './logger.js';
import { takeEnv } from './launchSecrets.js';

export interface CloudSettings {
  /** Where the next alarm is told. */
  alarmUrl: string;
  /** This computer's own key for that and nothing else. */
  alarmKey: string;
}

/** Null anywhere but a cloud computer. Read and deleted, so no program an agent runs inherits the key. */
export function cloudSettings(env: NodeJS.ProcessEnv = process.env): CloudSettings | null {
  const alarmUrl = takeEnv('LOBSTACK_CLOUD_ALARM_URL', env);
  const alarmKey = takeEnv('LOBSTACK_CLOUD_ALARM_KEY', env);
  if (!alarmUrl && !alarmKey) return null;
  if (!alarmUrl || !alarmKey) throw new Error('LOBSTACK_CLOUD_ALARM_URL and LOBSTACK_CLOUD_ALARM_KEY go together.');
  if (!alarmUrl.startsWith('https://') && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(alarmUrl)) throw new Error('LOBSTACK_CLOUD_ALARM_URL must be https.');
  return { alarmUrl, alarmKey };
}

/** What a new computer is told on its first start. */
export interface CloudWelcome {
  name: string;
  login: { apiKey: string; orgName: string } | null;
  /** An agents file. */
  agents: string | null;
}

/** Asks for it, does it, and says so, after which the site gives this computer nothing more. False when there was nothing. */
async function firstStart(s: CloudSettings, moveIn: (it: CloudWelcome) => Promise<void>, http: typeof fetch): Promise<boolean> {
  const ask = (body: unknown): Promise<Response> =>
    http(s.alarmUrl.replace(/\/alarm$/, '/welcome'), {
      method: 'POST',
      headers: { authorization: `Bearer ${s.alarmKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  const res = await ask({});
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`lobstack.ai answered ${res.status}`);
  const b = (await res.json()) as { name?: unknown; login?: { apiKey?: unknown; orgName?: unknown } | null; agents?: unknown };
  const apiKey = b.login?.apiKey;
  await moveIn({
    name: typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 60) : 'My cloud computer',
    login: typeof apiKey === 'string' && /^\S{1,512}$/.test(apiKey) ? { apiKey, orgName: typeof b.login?.orgName === 'string' ? b.login.orgName.slice(0, 200) : '' } : null,
    agents: typeof b.agents === 'string' && b.agents ? b.agents : null,
  });
  const told = await ask({ done: true });
  await told.body?.cancel();
  if (!told.ok) throw new Error(`lobstack.ai answered ${told.status}`);
  return true;
}

export interface CloudMoveIn {
  /** Still at it: the computer is held awake. */
  busy(): boolean;
  /** Done, or given up on for this run. */
  over: Promise<void>;
}

/** Until it is done, on every start. `marker` is the file that says it was. */
export function moveInOnce(s: CloudSettings, marker: string, moveIn: (it: CloudWelcome) => Promise<void>, http: typeof fetch = fetch, waitMs = 2_000): CloudMoveIn {
  let busy = !existsSync(marker);
  const work = async (): Promise<void> => {
    for (let tries = 0; busy && tries < 12; tries += 1) {
      try {
        if (await firstStart(s, moveIn, http)) {
          mkdirSync(dirname(marker), { recursive: true });
          writeFileSync(marker, `${new Date().toISOString()}\n`);
        }
        break;
      } catch (err) {
        log().warn('cloud', 'the first start is not finished; trying again', { err, tries: tries + 1 });
        await new Promise((r) => setTimeout(r, Math.min(60_000, waitMs * 2 ** tries)));
      }
    }
    busy = false;
  };
  return { busy: () => busy, over: work() };
}

export const LOOK_MS = 5_000;
/** Longer than the minute between two catch-up runs, so the computer does not sleep in the gap. */
export const LEASE_MS = 90_000;
const RENEW_MS = 30_000;
/** The alarm wakes the computer this long before the time. Once up, it stays up for it. */
export const SOON_MS = 60_000;
/** An alarm that cannot be set does not keep the computer on for ever. */
export const GIVE_UP_MS = 30 * 60_000;
/** A clock that moved this much more than the timer did was asleep. */
const JUMP_MS = 10_000;

export interface Alarm {
  next: string | null;
  inboxes: string[];
}

export interface CloudWakeOptions {
  /** Agents at work now, not counting the ones waiting for a yes. */
  working: () => number;
  /** The next time anything is due, in ms, or null. */
  next: () => number | null;
  /** The webhook inboxes agents listen to: an event for one wakes the computer. */
  inboxes: () => string[];
  /** The computer slept: do what is due. */
  woke: () => void;
  hold: (ms: number) => Promise<void>;
  tell: (alarm: Alarm) => Promise<void>;
  now?: () => number;
}

export class CloudWake {
  readonly #o: CloudWakeOptions;
  readonly #now: () => number;
  #timer: NodeJS.Timeout | null = null;
  #lastLook = 0;
  #heldAt = 0;
  /** What lobstack.ai has been told. Null until it has been told anything this run. */
  #told: string | null = null;
  #untoldSince: number | null = null;
  #tryAt = 0;
  #tries = 0;
  #telling = false;
  #holdFailed = false;

  constructor(opts: CloudWakeOptions) {
    this.#o = opts;
    this.#now = opts.now ?? Date.now;
  }

  start(everyMs = LOOK_MS): void {
    if (this.#timer) return;
    this.#lastLook = this.#now();
    this.#timer = setInterval(() => void this.look(), everyMs);
    this.#timer.unref();
    void this.look();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  async look(): Promise<void> {
    const now = this.#now();
    if (this.#lastLook && now - this.#lastLook > LOOK_MS + JUMP_MS) {
      log().info('cloud', 'the computer was asleep', { seconds: Math.round((now - this.#lastLook) / 1000) });
      /* A lease from before the sleep is over, whatever we thought of it. */
      this.#heldAt = 0;
      this.#tryAt = 0;
      try {
        this.#o.woke();
      } catch (err) {
        log().error('cloud', 'what was due could not be started', { err });
      }
    }
    this.#lastLook = now;

    const next = this.#o.next();
    const alarm: Alarm = { next: next === null ? null : new Date(next).toISOString(), inboxes: this.#o.inboxes().sort() };
    const untold = this.#told !== JSON.stringify(alarm);
    if (!untold) this.#untoldSince = null;
    else this.#untoldSince ??= now;
    const waitForAlarm = untold && now - this.#untoldSince! < GIVE_UP_MS;

    if (this.#o.working() > 0 || (next !== null && next - now < SOON_MS) || waitForAlarm) await this.#hold(now);
    if (untold && now >= this.#tryAt) await this.#tell(alarm, now);
  }

  async #hold(now: number): Promise<void> {
    if (now - this.#heldAt < RENEW_MS) return;
    this.#heldAt = now;
    try {
      await this.#o.hold(LEASE_MS);
      this.#holdFailed = false;
    } catch (err) {
      /* Again at the next look, not in half a minute. */
      this.#heldAt = 0;
      if (!this.#holdFailed) log().error('cloud', 'the computer could not be kept awake', { err });
      this.#holdFailed = true;
    }
  }

  async #tell(alarm: Alarm, now: number): Promise<void> {
    if (this.#telling) return;
    this.#telling = true;
    try {
      await this.#o.tell(alarm);
      this.#told = JSON.stringify(alarm);
      this.#tries = 0;
      this.#tryAt = 0;
    } catch (err) {
      this.#tries += 1;
      this.#tryAt = now + Math.min(5 * 60_000, 5_000 * 2 ** (this.#tries - 1));
      log().warn('cloud', 'the next alarm could not be set; trying again', { err, tries: this.#tries });
    } finally {
      this.#telling = false;
    }
  }
}

/** The host's own command, on the computer. */
export function holdAwake(ms: number, command = '/.sprite/bin/sprite-env'): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(command, ['keep-awake', '--for', `${Math.ceil(ms / 1000)}s`], { timeout: 10_000 }, (err) => (err ? reject(err) : resolve()));
  });
}

export function tellAlarm(s: CloudSettings, http: typeof fetch = fetch): (alarm: Alarm) => Promise<void> {
  return async (alarm) => {
    const res = await http(s.alarmUrl, {
      method: 'POST',
      headers: { authorization: `Bearer ${s.alarmKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(alarm),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    await res.body?.cancel();
    if (!res.ok) throw new Error(`lobstack.ai answered ${res.status}`);
  };
}

/**
 * How often a sleeping computer is woken only to look at something: a page or
 * an app an agent watches. A look every minute would keep it on all day.
 */
export const WATCH_EVERY_MS = 30 * 60_000;

export interface CloudWorkspace {
  store: {
    runs: { active(): Array<{ status: string }> };
    routines: { scheduled(): Array<{ nextRunAt: string | null; scheduleCron: string | null }> };
    alarms?: { list(): Array<{ at: string; state: string }> };
    triggers: { list(): Array<{ enabled: boolean; source: string; nextCheckAt: string | null; inboxId?: string | null }> };
  };
  orchestrator: { inFlight: number };
}

/** Runs at work, less those waiting for a person. */
export function workingIn(workspaces: Iterable<CloudWorkspace>): number {
  let n = 0;
  for (const { store, orchestrator } of workspaces) {
    const active = store.runs.active();
    const waiting = active.filter((r) => r.status === 'awaiting_approval').length;
    n += Math.max(0, Math.max(active.length, orchestrator.inFlight) - waiting);
  }
  return n;
}

/** At most fifty, which is all a person can have (lobstack.ai trigger inboxes). */
export function inboxesIn(workspaces: Iterable<CloudWorkspace>): string[] {
  const out = new Set<string>();
  for (const { store } of workspaces) for (const t of store.triggers.list()) if (t.enabled && t.inboxId) out.add(t.inboxId);
  return [...out].slice(0, 50);
}

/**
 * The next time anything is due. What an agent watches is looked at on the
 * half hour, moved by `offset` so that every computer does not wake at once.
 */
export function nextIn(workspaces: Iterable<CloudWorkspace>, now: number, offset = 0): number | null {
  let next: number | null = null;
  const take = (at: number): void => {
    if (Number.isFinite(at) && (next === null || at < next)) next = at;
  };
  for (const { store } of workspaces) {
    for (const r of store.routines.scheduled()) if (r.nextRunAt && r.scheduleCron) take(Date.parse(r.nextRunAt));
    for (const x of store.alarms?.list() ?? []) if (x.state === 'set') take(Date.parse(x.at));
    for (const t of store.triggers.list()) {
      if (!t.enabled || (t.source !== 'web' && t.source !== 'connector')) continue;
      const from = Math.max(now, t.nextCheckAt ? Date.parse(t.nextCheckAt) : now) - offset;
      take((Math.floor(from / WATCH_EVERY_MS) + 1) * WATCH_EVERY_MS + offset);
    }
  }
  return next;
}

/** This computer's place in the half hour. */
export const watchOffset = (key: string): number => createHash('sha256').update(key).digest().readUInt32BE(0) % WATCH_EVERY_MS;
