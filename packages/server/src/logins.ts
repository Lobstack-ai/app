/**
 * Saved logins (core logins.ts): the list, the vault, and the secure form.
 *
 * WHERE THINGS LIVE
 *
 *   the password    the vault (vault.ts), under `login:<id>`, encrypted with
 *                   the same key as every connector secret -- the one the
 *                   desktop app keeps in the system keychain.
 *   everything else `<dataDir>/logins.json`, owner-only: the site, the user
 *                   name, the two switches, whose it is, and which agents the
 *                   person said "Always" to. Not secret -- the agent is told
 *                   the site and the user name -- but kept out of the
 *                   workspace database, so it never rides along with a synced
 *                   or exported workspace, and a login works in every
 *                   workspace on this computer, as a person expects.
 *
 * Nothing this class returns carries a password, except `reveal` (Settings'
 * Reveal button, for the login's own person) and `secret` (the daemon's own
 * call, made only to send it down the live socket to the browser that types
 * it). No log line names one: errors here are sentences about sites.
 *
 * WHOSE A LOGIN IS
 *
 * On a server several people use (people.ts), a login is the person's who
 * saved it: only they see it in the list, only their runs can sign in with
 * it, and a run with nobody recorded as starting it can use nobody's. A
 * single-person install has one person, and every login is theirs.
 *
 * THE SECURE FORM
 *
 * An agent calls `request_login` (loginTools.ts) and its run WAITS, like
 * `request_help`, while a card in the conversation says "Sign in to <site> —
 * Opens a secure form". The person fills it in the window; the window sends
 * the password to `login.submit` and nowhere else -- not into the thread, not
 * into the run -- and the agent is told the new login's id, site and user
 * name. Or the person skips it, or nobody comes in ten minutes.
 */

import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ErrorCodes,
  MAX_LOGIN_PASSWORD,
  MAX_LOGIN_USERNAME,
  MIN_LOGIN_PASSWORD,
  ProtocolError,
  approveRefusal,
  newId,
  nowIso,
  samePerson,
  type Caller,
  type Id,
  type LoginInput,
  type LoginRequest,
  type LoginRequestOutcome,
  type SavedLogin,
} from '@harness/core';
import { parseLoginSite, subdomainsRefusal } from '@harness/browser/login-site';
import type { EventBus } from './bus.js';
import { log } from './logger.js';
import { serialQueue } from './serial.js';
import { writeFileAtomic, type SecretVault } from './vault.js';

export const LOGINS_FILE = 'logins.json';
/** How long an agent waits for the person to fill the secure form. */
export const LOGIN_REQUEST_TTL_MS = 10 * 60_000;
/** The most logins one install keeps: a list longer than this is not one anybody manages. */
const MAX_LOGINS = 500;
const MAX_REASON = 300;

interface StoredLogin extends SavedLogin {
  /** The person who saved it: a name on a shared server, the owner's name otherwise. Null before anyone was named. */
  owner: string | null;
  /** When the person said "Always" for each agent (Settings › Permissions › Without asking). Absent: before this was kept. */
  agentSince?: Record<Id, string>;
  /** Sign-ins each agent did on that "Always", without asking. */
  agentUses?: Record<Id, number>;
}

/** One agent's "Always" on one login, for Settings › Permissions (core standing.ts). */
export interface LoginStanding {
  loginId: Id;
  botId: Id;
  site: string;
  username: string;
  since: string | null;
  uses: number | null;
}

/** Kept in Recently Deleted this long, then gone for good. */
export const LOGIN_KEEP_MS = 30 * 24 * 60 * 60_000;

interface LoginsFile {
  version: 1;
  logins: StoredLogin[];
  /** Recently Deleted: nothing signs in with these. */
  deleted?: Array<StoredLogin & { deletedAt: string }>;
}

const vaultRef = (id: Id): string => `login:${id}`;

/** The run a login would be used in, as the orchestrator knows it. */
export interface LoginRun {
  botId: Id;
  startedBy: string | null;
  unattended: boolean;
}

interface Pending {
  request: LoginRequest;
  startedBy: string | null;
  timer: ReturnType<typeof setTimeout>;
  finish: (outcome: LoginRequestOutcome) => void;
  /**
   * Set while the form's save is waiting on the vault. A skip, a cancelled run
   * or the time running out in that moment is kept here, not acted on: if the
   * save lands the answer is "saved", and only if it fails is this one given.
   */
  held?: { later: LoginRequestOutcome | null };
}

const view = (l: StoredLogin): SavedLogin => ({
  id: l.id,
  site: l.site,
  includeSubdomains: l.includeSubdomains,
  username: l.username,
  allowUnattended: l.allowUnattended,
  agents: [...l.agents],
  ...(l.never ? { never: true } : {}),
  createdAt: l.createdAt,
  updatedAt: l.updatedAt,
  lastUsedAt: l.lastUsedAt,
});

const COMMON = /pass(word|w0rd)|qwert|letmein|welcome|admin|iloveyou|dragon|monkey|football|abc123|12345|1111|0000/i;

/** Easy to guess: short, all of one kind, a word everybody uses, or the site's own name with a year after it. */
export function easyToGuess(password: string, about: readonly string[] = []): boolean {
  if (password.length < 10 || new Set(password).size < 6 || COMMON.test(password)) return true;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((k) => k.test(password)).length;
  if (kinds < 2 && password.length < 20) return true;
  const words = about.flatMap((a) => a.toLowerCase().split(/[^a-z]+/)).filter((w) => w.length > 3 && !/^(https?|example|mail|login|gmail)$/.test(w));
  const rest = words.reduce((left, w) => left.replace(w, ''), password.toLowerCase().replace(/(19|20)\d\d/, ''));
  return password.length - rest.length > 4 && rest.replace(/[^a-z0-9]/g, '').length < 6;
}

export class LoginVault {
  readonly file: string;
  private cache: LoginsFile = { version: 1, logins: [] };
  private readonly pending = new Map<Id, Pending>();
  private readonly ttlMs: number;
  /** Saves and removals, one at a time: each reads the list, waits for the vault, then writes the list (serial.ts). */
  private readonly serial = serialQueue();

  constructor(
    dataDir: string,
    private readonly vault: SecretVault,
    private readonly bus: Pick<EventBus, 'emit'>,
    private readonly opts: {
      /** True once the server has people of its own (people.ts): logins are then per person. */
      shared?: () => boolean;
      ttlMs?: number;
    } = {},
  ) {
    this.file = join(dataDir, LOGINS_FILE);
    this.ttlMs = opts.ttlMs ?? LOGIN_REQUEST_TTL_MS;
    this.load();
  }

  /* ---------------------------------------------------------------- */
  /* The list                                                          */
  /* ---------------------------------------------------------------- */

  private load(): void {
    if (!existsSync(this.file)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as LoginsFile;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.logins)) this.cache = parsed;
    } catch (err) {
      log().error('logins', 'the saved logins file could not be read; the list is empty until it is fixed', { err });
    }
  }

  private persist(): void {
    writeFileAtomic(this.file, JSON.stringify(this.cache, null, 2));
    try {
      chmodSync(this.file, 0o600);
    } catch {
      /* Windows: the profile directory's ACLs apply */
    }
    this.bus.emit('logins.changed', {});
  }

  private shared(): boolean {
    return this.opts.shared?.() === true;
  }

  /** The caller's name as a login's owner. */
  private ownerFor(caller: Caller | null | undefined): string | null {
    return caller?.name ?? null;
  }

  /** Whether `name` (a caller's, or a run's starter) may see and use this login. */
  private belongs(login: StoredLogin, name: string | null): boolean {
    if (!this.shared()) return true;
    return samePerson(login.owner, name);
  }

  private mine(caller: Caller | null | undefined, id: Id): StoredLogin {
    const login = this.cache.logins.find((l) => l.id === id);
    if (!login || !this.belongs(login, this.ownerFor(caller))) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That login is not in your list.');
    return login;
  }

  list(caller?: Caller | null): SavedLogin[] {
    const name = this.ownerFor(caller);
    return this.cache.logins
      .filter((l) => this.belongs(l, name))
      .sort((a, b) => a.site.localeCompare(b.site) || a.username.localeCompare(b.username))
      .map(view);
  }

  /** One login by id, for the approval card's words. No ownership check: callers check `usable`. */
  describe(id: Id): Pick<SavedLogin, 'id' | 'site' | 'username'> | null {
    const l = this.cache.logins.find((x) => x.id === id);
    return l ? { id: l.id, site: l.site, username: l.username } : null;
  }

  /**
   * Save a new login, or change one. An edit with a password encrypts the new
   * one afresh; an edit without one keeps the saved password, re-encrypted
   * under a new IV all the same, so "edit" never leaves an old ciphertext.
   */
  save(caller: Caller | null | undefined, input: LoginInput): Promise<SavedLogin> {
    return this.serial(() => this.saveNow(caller, input));
  }

  /** `save`, for a caller already inside the queue (`submit`). */
  private async saveNow(caller: Caller | null | undefined, input: LoginInput): Promise<SavedLogin> {
    const owner = this.ownerFor(caller);
    const parsed = parseLoginSite(String(input.site ?? ''));
    if (!parsed.ok) throw new ProtocolError(ErrorCodes.BAD_REQUEST, parsed.reason);
    const username = String(input.username ?? '').trim();
    if (!username) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Type the user name or email you sign in with.');
    if (username.length > MAX_LOGIN_USERNAME) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That user name is too long.');
    const includeSubdomains = input.includeSubdomains === true;
    if (includeSubdomains) {
      const why = subdomainsRefusal(parsed.site);
      if (why) throw new ProtocolError(ErrorCodes.BAD_REQUEST, why);
    }
    const password = typeof input.password === 'string' ? input.password : undefined;
    if (password !== undefined && password.length > 0) {
      if (password.length < MIN_LOGIN_PASSWORD) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `A saved password needs at least ${MIN_LOGIN_PASSWORD} characters.`);
      if (password.length > MAX_LOGIN_PASSWORD) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That password is too long.');
    }

    const now = nowIso();
    const existing = input.id
      ? this.mine(caller, input.id)
      : /* The same site and user name again is an edit: a new password for it, not a second row. */
        this.cache.logins.find((l) => this.belongs(l, owner) && l.site === parsed.label && l.username.toLowerCase() === username.toLowerCase());

    if (!existing && !password) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Type the password.');
    if (!existing && this.cache.logins.length >= MAX_LOGINS) throw new ProtocolError(ErrorCodes.CONFLICT, `This computer keeps at most ${MAX_LOGINS} logins.`);

    const id = existing?.id ?? newId('lgn');
    const secret = password || (existing ? (await this.vault.get(vaultRef(existing.id))).password : undefined);
    if (!secret) throw new ProtocolError(ErrorCodes.CONFLICT, 'The saved password for this login cannot be read any more. Type it again.');
    await this.vault.put(vaultRef(id), { password: secret });

    const keepAgents = existing
      ? Array.isArray(input.agents)
        ? existing.agents.filter((a) => input.agents!.includes(a))
        : existing.agents
      : [];
    const next: StoredLogin = {
      id,
      site: parsed.label,
      includeSubdomains,
      username,
      allowUnattended: input.allowUnattended === true,
      agents: keepAgents,
      owner: existing?.owner ?? owner,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastUsedAt: existing?.lastUsedAt ?? null,
      ...((input.never ?? existing?.never) ? { never: true } : {}),
      ...(existing?.agentSince ? { agentSince: existing.agentSince } : {}),
      ...(existing?.agentUses ? { agentUses: existing.agentUses } : {}),
    };
    if (next.never) next.agents = [];
    /* A login moved to another site is not the login the agents were allowed: they ask again. */
    if (existing && (existing.site !== next.site || existing.includeSubdomains !== next.includeSubdomains || existing.username !== next.username)) next.agents = [];
    this.cache = { ...this.cache, logins: [...this.cache.logins.filter((l) => l.id !== id), next] };
    try {
      this.persist();
    } catch (err) {
      if (!existing) await this.vault.remove(vaultRef(id));
      throw err;
    }
    log().info('logins', existing ? 'a saved login changed' : 'a login was saved', { site: next.site });
    return view(next);
  }

  /** Gone: from the list and from the vault, both. With `keep`, into Recently Deleted instead, where no agent finds it. */
  remove(caller: Caller | null | undefined, id: Id, keep = false): Promise<boolean> {
    return this.serial(async () => {
      const login = this.mine(caller, id);
      if (!keep) await this.vault.remove(vaultRef(login.id));
      this.cache = {
        ...this.cache,
        logins: this.cache.logins.filter((l) => l.id !== login.id),
        ...(keep ? { deleted: [{ ...login, agents: [], deletedAt: nowIso() }, ...(this.cache.deleted ?? [])] } : {}),
      };
      this.persist();
      log().info('logins', 'a saved login was removed', { site: login.site });
      return true;
    });
  }

  /** Recently Deleted. Looking also clears out what has been there too long. */
  deleted(caller: Caller | null | undefined): Promise<Array<SavedLogin & { deletedAt: string }>> {
    return this.serial(async () => {
      const all = this.cache.deleted ?? [];
      const old = all.filter((l) => Date.now() - Date.parse(l.deletedAt) > LOGIN_KEEP_MS);
      if (old.length) {
        for (const l of old) await this.vault.remove(vaultRef(l.id));
        this.cache = { ...this.cache, deleted: all.filter((l) => !old.includes(l)) };
        this.persist();
      }
      const name = this.ownerFor(caller);
      return (this.cache.deleted ?? []).filter((l) => this.belongs(l, name)).map((l) => ({ ...view(l), deletedAt: l.deletedAt }));
    });
  }

  restore(caller: Caller | null | undefined, id: Id): Promise<SavedLogin> {
    return this.serial(async () => {
      const name = this.ownerFor(caller);
      const found = (this.cache.deleted ?? []).find((l) => l.id === id && this.belongs(l, name));
      if (!found) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That login is not in Recently Deleted any more.');
      const { deletedAt: _gone, ...login } = found;
      this.cache = { ...this.cache, logins: [...this.cache.logins, { ...login, updatedAt: nowIso() }], deleted: this.cache.deleted!.filter((l) => l !== found) };
      this.persist();
      return view(login);
    });
  }

  /** Which passwords are easy to guess, and which are on more than one login. Read here, and only the ids leave. */
  async check(caller: Caller | null | undefined): Promise<{ weak: Id[]; reused: Id[] }> {
    const name = this.ownerFor(caller);
    const weak: Id[] = [];
    const uses = new Map<string, Id[]>();
    for (const l of this.cache.logins.filter((x) => this.belongs(x, name))) {
      const { password } = await this.vault.get(vaultRef(l.id));
      if (!password) continue;
      if (easyToGuess(password, [l.site, l.username])) weak.push(l.id);
      uses.set(password, [...(uses.get(password) ?? []), l.id]);
    }
    return { weak, reused: [...uses.values()].filter((ids) => ids.length > 1).flat() };
  }

  /** The password, for its own person's Settings. Never logged. */
  async reveal(caller: Caller | null | undefined, id: Id): Promise<string> {
    const login = this.mine(caller, id);
    const password = (await this.vault.get(vaultRef(login.id))).password;
    if (!password) throw new ProtocolError(ErrorCodes.CONFLICT, 'The saved password for this login cannot be read. Type it again.');
    return password;
  }

  /* ---------------------------------------------------------------- */
  /* In a run                                                          */
  /* ---------------------------------------------------------------- */

  /** The login, if this run may use it at all. Null: not there, or somebody else's. */
  usable(id: Id, run: Pick<LoginRun, 'startedBy'>): SavedLogin | null {
    const login = this.cache.logins.find((l) => l.id === id);
    if (!login || login.never || !this.belongs(login, run.startedBy)) return null;
    return view(login);
  }

  /** What the approval gate reads (core `applyApprovalPolicy`, `login`). */
  policy(id: Id, run: LoginRun): { always: boolean; allowUnattended: boolean } | null {
    const login = this.usable(id, run);
    if (!login) return null;
    return { always: login.agents.includes(run.botId), allowUnattended: login.allowUnattended };
  }

  /** The logins a run's agent may use, for `list_logins`. Ids, sites and user names. */
  forRun(run: Pick<LoginRun, 'startedBy'>): Array<Pick<SavedLogin, 'id' | 'site' | 'username' | 'includeSubdomains'>> {
    return this.cache.logins
      .filter((l) => !l.never && this.belongs(l, run.startedBy))
      .map((l) => ({ id: l.id, site: l.site, username: l.username, includeSubdomains: l.includeSubdomains }));
  }

  /** Sites the person said agents never log in to: not offered, and not asked about. */
  never(site: string, run: Pick<LoginRun, 'startedBy'>): boolean {
    return this.cache.logins.some((l) => l.never && l.site === site && this.belongs(l, run.startedBy));
  }

  /** "Always for this agent", from the approval card. */
  allowAgent(id: Id, botId: Id): void {
    const login = this.cache.logins.find((l) => l.id === id);
    if (!login || login.agents.includes(botId)) return;
    login.agents = [...login.agents, botId];
    login.updatedAt = nowIso();
    login.agentSince = { ...(login.agentSince ?? {}), [botId]: login.updatedAt };
    login.agentUses = { ...(login.agentUses ?? {}), [botId]: 0 };
    this.persist();
  }

  /** A sign-in that went ahead on "Always" without asking: counted for "used N times". */
  usedAlways(id: Id, botId: Id): void {
    const login = this.cache.logins.find((l) => l.id === id);
    if (!login || !login.agents.includes(botId)) return;
    login.agentUses = { ...(login.agentUses ?? {}), [botId]: (login.agentUses?.[botId] ?? 0) + 1 };
    this.persist();
  }

  /** Every "Always" on the caller's own logins. */
  standing(caller?: Caller | null): LoginStanding[] {
    const name = this.ownerFor(caller);
    return this.cache.logins
      .filter((l) => this.belongs(l, name))
      .flatMap((l) =>
        l.agents.map((botId) => ({
          loginId: l.id,
          botId,
          site: l.site,
          username: l.username,
          since: l.agentSince?.[botId] ?? null,
          uses: l.agentSince?.[botId] ? (l.agentUses?.[botId] ?? 0) : null,
        })),
      );
  }

  /** "Ask again" on one: the agent asks before its next sign-in with this login. Null when it was not there. */
  forgetAgent(caller: Caller | null, id: Id, botId: Id): LoginStanding | null {
    const login = this.mine(caller, id);
    const was = this.standing(caller).find((s) => s.loginId === id && s.botId === botId) ?? null;
    if (!was) return null;
    login.agents = login.agents.filter((a) => a !== botId);
    login.updatedAt = nowIso();
    this.persist();
    return was;
  }

  /** Undo of "Ask again": the same yes back, with its date and count. */
  restoreAgent(caller: Caller | null, was: LoginStanding): LoginStanding | null {
    const login = this.mine(caller, was.loginId);
    if (!login.agents.includes(was.botId)) login.agents = [...login.agents, was.botId];
    if (was.since) login.agentSince = { ...(login.agentSince ?? {}), [was.botId]: was.since };
    if (was.uses !== null) login.agentUses = { ...(login.agentUses ?? {}), [was.botId]: was.uses };
    login.updatedAt = nowIso();
    this.persist();
    return this.standing(caller).find((s) => s.loginId === was.loginId && s.botId === was.botId) ?? null;
  }

  /**
   * The password, for the one call that sends it to the browser. The vault
   * registers it for redaction as it is read, so from here on the daemon's
   * own logs and transcripts cannot carry it either.
   */
  async secret(id: Id): Promise<string | null> {
    return (await this.vault.get(vaultRef(id))).password ?? null;
  }

  touch(id: Id): void {
    const login = this.cache.logins.find((l) => l.id === id);
    if (!login) return;
    login.lastUsedAt = nowIso();
    try {
      this.persist();
    } catch (err) {
      log().warn('logins', 'could not note when a login was last used', { err });
    }
  }

  /* ---------------------------------------------------------------- */
  /* The secure form                                                   */
  /* ---------------------------------------------------------------- */

  requests(): LoginRequest[] {
    return [...this.pending.values()].map((p) => p.request).sort((a, b) => (a.at < b.at ? -1 : 1));
  }

  private announce(): void {
    this.bus.emit('login.requests', { requests: this.requests() });
  }

  /** Ask the person for a login, and wait. */
  ask(input: { botId: Id; runId: Id; threadId: Id; site: string; reason: string; startedBy: string | null }): Promise<LoginRequestOutcome> {
    const now = Date.now();
    const request: LoginRequest = {
      id: newId('lgq'),
      botId: input.botId,
      runId: input.runId,
      threadId: input.threadId,
      site: input.site.slice(0, 2048),
      reason: input.reason.slice(0, MAX_REASON),
      at: new Date(now).toISOString(),
      expiresAt: new Date(now + this.ttlMs).toISOString(),
    };
    return new Promise<LoginRequestOutcome>((resolve) => {
      const p: Pending = {
        request,
        startedBy: input.startedBy,
        timer: setTimeout(() => p.finish({ outcome: 'expired' }), this.ttlMs),
        finish: (outcome) => {
          if (this.pending.get(request.id) !== p) return;
          if (p.held && outcome.outcome !== 'saved') {
            p.held.later ??= outcome;
            return;
          }
          clearTimeout(p.timer);
          this.pending.delete(request.id);
          this.announce();
          resolve(outcome);
        },
      };
      this.pending.set(request.id, p);
      this.announce();
    });
  }

  private waiting(caller: Caller | null | undefined, requestId: Id): Pending {
    const p = this.pending.get(requestId);
    if (!p) throw new ProtocolError(ErrorCodes.CONFLICT, 'That request has ended: the agent stopped waiting for it.');
    /* The person who started the run fills its form, as they approve its cards. */
    if (caller) {
      const refusal = approveRefusal(p.startedBy, caller);
      if (refusal) throw new ProtocolError(ErrorCodes.FORBIDDEN, refusal.replace('approve this', 'save a login for this run'));
    }
    return p;
  }

  /** The secure form, filled: saved to the vault, and the waiting agent told the id, site and user name. */
  submit(
    caller: Caller | null | undefined,
    input: { requestId: Id; site: string; username: string; password: string; includeSubdomains?: boolean; allowUnattended?: boolean },
  ): Promise<SavedLogin> {
    const held = this.hold(input.requestId);
    /* In the queue from the first line: the same form sent twice finds, the second time, no request waiting. */
    return this.serial(async () => {
      let p: Pending;
      let login: SavedLogin;
      try {
        p = this.waiting(caller, input.requestId);
        if (typeof input.password !== 'string' || !input.password) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Type the password.');
        login = await this.saveNow(caller, {
          site: input.site,
          username: input.username,
          password: input.password,
          includeSubdomains: input.includeSubdomains === true,
          allowUnattended: input.allowUnattended === true,
        });
      } catch (err) {
        if (held) this.release(held);
        throw err;
      }
      p.finish({ outcome: 'saved', login: { id: login.id, site: login.site, username: login.username } });
      return login;
    });
  }

  /**
   * Mark a request as having a save under way, from the moment the form is
   * sent, before the queue is entered: a skip in the same instant comes after
   * the form, and waits for it. Null when another send already holds it.
   */
  private hold(requestId: Id): Pending | null {
    const p = this.pending.get(requestId);
    if (!p || p.held) return null;
    p.held = { later: null };
    return p;
  }

  /** The form's save failed: the request waits again, unless it was skipped, cancelled or timed out meanwhile. */
  private release(p: Pending): void {
    const later = p.held?.later ?? null;
    delete p.held;
    if (later) p.finish(later);
  }

  /** Not saved: they would rather not, or (`done`) they logged in on the page themselves. */
  skip(caller: Caller | null | undefined, requestId: Id, done = false): boolean {
    const p = this.pending.get(requestId);
    if (!p) return false;
    this.waiting(caller, requestId);
    p.finish({ outcome: done ? 'logged_in' : 'skipped' });
    return true;
  }

  /** The run ended without an answer. */
  cancel(runId: Id): void {
    for (const p of [...this.pending.values()]) if (p.request.runId === runId) p.finish({ outcome: 'cancelled' });
  }
}
