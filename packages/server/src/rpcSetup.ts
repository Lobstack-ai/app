/** Setting up LobstackOS, a model for this computer, a forgotten PIN, and bringing things from another one. The owner's alone. */
import { readdirSync } from 'node:fs';
import { homedir, platform, userInfo } from 'node:os';
import { join } from 'node:path';
import { ErrorCodes, MOVE_FROM, ProtocolError, type MethodName, type MethodParams, type MethodResults, type SetupState } from '@harness/core';
import { CantDo } from './computer/index.js';
import { bookmarksIn, passwordsIn } from './moveFiles.js';
import type { RpcDeps } from './rpc.js';
import { readJson, writeJson } from './smallFile.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];
type Methods = Extract<MethodName, `setup.${string}` | `move.${string}` | 'local.offer' | 'local.get' | 'local.drop' | 'lock.forgot' | 'machine.switchPerson' | 'machine.screenOff'>;

const no = (code: (typeof ErrorCodes)[keyof typeof ErrorCodes], message: string): ProtocolError => new ProtocolError(code, message);
const mine = (deps: RpcDeps): void => {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') throw no(ErrorCodes.FORBIDDEN, 'Only the person whose computer this is can do that, on it.');
};
function have<K extends 'modelGetter' | 'moveIn' | 'lock' | 'backups' | 'setup' | 'computer'>(deps: RpcDeps, k: K): NonNullable<RpcDeps[K]> {
  mine(deps);
  const got = deps[k];
  if (!got) throw no(ErrorCodes.CONFLICT, 'That isn’t available here.');
  return got;
}
async function plainly(work: Promise<void>): Promise<{ ok: true }> {
  try {
    await work;
    return { ok: true };
  } catch (err) {
    if (err instanceof CantDo) throw no(ErrorCodes.CONFLICT, err.message);
    throw err;
  }
}

/** A folder every account here can read: one small file for each person who set LobstackOS up, holding a first name and nothing else. */
function sharedFolder(): string {
  if (platform() === 'win32') return join(process.env['ProgramData'] ?? 'C:\\ProgramData', 'LobstackOS', 'people');
  return platform() === 'darwin' ? '/Users/Shared/LobstackOS/people' : join('/var/tmp', 'lobstackos-people');
}

export class SetupFile {
  constructor(
    private readonly file: string,
    private readonly shared = sharedFolder(),
    private readonly who = { user: userInfo().username, home: homedir() },
  ) {}

  state(): SetupState {
    const s = readJson<{ done?: boolean; hasWords?: boolean }>(this.file);
    return { ...this.who, before: this.before(), hasWords: s?.hasWords === true, done: s?.done === true };
  }
  /** What another account wrote is only ever shown as a name, so only letters are taken from it. */
  private before(): string | null {
    try {
      for (const f of readdirSync(this.shared).slice(0, 50)) {
        if (!f.endsWith('.json') || f === `${this.who.user}.json`) continue;
        const name = readJson<{ name?: unknown }>(join(this.shared, f))?.name;
        const first = typeof name === 'string' ? (/^[\p{L}\p{M}'’-]{1,30}/u.exec(name.trim())?.[0] ?? '') : '';
        if (first) return first;
      }
    } catch {
      /* Nobody did yet. */
    }
    return null;
  }
  finish(name: string, hasWords: boolean): SetupState {
    writeJson(this.file, { done: true, hasWords });
    try {
      writeJson(join(this.shared, `${this.who.user.replace(/[^\w.-]/g, '_')}.json`), { name: name.trim().split(/\s+/)[0]?.slice(0, 30) ?? '' });
    } catch {
      /* The next person is asked everything, then. */
    }
    return this.state();
  }
}

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;

export const setupHandlers: { [M in Methods]: Handler<M> } = {
  'setup.state': (_p, deps) => {
    const s = have(deps, 'setup').state();
    /* Agents in any workspace: somebody used Lobstack here before there was a setup to finish. */
    return { ...s, done: s.done || (deps.workspaces?.list() ?? []).some((w) => w.bots > 0) };
  },
  'setup.done': (p, deps) => have(deps, 'setup').finish(String(p.name ?? ''), p.hasWords === true),

  'machine.switchPerson': (_p, deps) => plainly(have(deps, 'computer').switchPerson()),
  'machine.screenOff': (_p, deps) => plainly(have(deps, 'computer').screenOff()),

  'lock.forgot': async (p, deps) => {
    const lock = have(deps, 'lock');
    const right = await have(deps, 'backups')
      .knows(String(p.words ?? ''))
      .catch((err: unknown) => {
        throw no(ErrorCodes.BAD_REQUEST, err instanceof Error ? err.message.replace(/\.$/, '') : 'Those aren’t recovery words');
      });
    if (!right) throw no(ErrorCodes.NOT_AUTHENTICATED, 'Those are recovery words, but not this computer’s');
    if (p.pin !== undefined) {
      const done = await lock.newPin(String(p.pin));
      if (done === 'digits') throw no(ErrorCodes.BAD_REQUEST, 'A PIN is six digits.');
      if (done === 'weak') throw no(ErrorCodes.BAD_REQUEST, 'That one is easy to guess. Pick another.');
    }
    return { hasPin: lock.hasPin, locked: lock.locked, waitMs: lock.waitMs, deviceCheck: deps.computer?.deviceCheck ?? null, approvals: 0, working: 0 };
  },

  'local.offer': (_p, deps) => have(deps, 'modelGetter').offer(),
  'local.get': (_p, deps) => have(deps, 'modelGetter').get(),
  'local.drop': (_p, deps) => have(deps, 'modelGetter').drop(),

  'move.state': (_p, deps) => have(deps, 'moveIn').state(),
  'move.start': (p, deps) => {
    if (!MOVE_FROM.includes(p.from)) throw no(ErrorCodes.BAD_REQUEST, 'From which kind of computer?');
    return have(deps, 'moveIn').start(p.from);
  },
  'move.agree': (_p, deps) => have(deps, 'moveIn').agree(),
  'move.stop': (_p, deps) => have(deps, 'moveIn').stop(),
  'move.file': async (p, deps) => {
    mine(deps);
    const name = String(p.name ?? '').toLowerCase();
    const text = String(p.text ?? '');
    if (text.length > 20_000_000) return { kind: 'none', count: 0, said: 'This file is too big' };
    if (name.endsWith('.csv')) {
      const list = passwordsIn(text);
      if (!list) return { kind: 'none', count: 0, said: 'This one doesn’t look like saved passwords' };
      if (!deps.logins) throw no(ErrorCodes.CONFLICT, 'Passwords can’t be kept here.');
      let kept = 0;
      for (const x of list) {
        /* One the vault won't take (no user name, a site that isn't one) is counted, not a reason to stop. */
        await deps.logins.save(deps.caller ?? null, { site: x.site, username: x.username, password: x.password }).then(() => (kept += 1), () => undefined);
      }
      const left = list.length - kept;
      if (kept === 0) return { kind: 'none', count: 0, said: list.length ? 'None of these could be kept. Each needs a website, a user name and a password' : 'No passwords in this file' };
      return { kind: 'passwords', count: kept, said: `${many(kept, 'password', 'passwords')}, now in Passwords${left ? `. ${left} had no user name or website` : ''}. Delete this file, because anyone can read it` };
    }
    if (name.endsWith('.ics')) {
      if (!deps.calendar) throw no(ErrorCodes.CONFLICT, 'Calendar isn’t available here.');
      let n: number;
      try {
        n = deps.calendar.bring(text);
      } catch (err) {
        if (err instanceof ProtocolError) throw err;
        return { kind: 'none', count: 0, said: 'This one doesn’t look like a calendar' };
      }
      return n ? { kind: 'calendar', count: n, said: `${many(n, 'event', 'events')}, now in Calendar` } : { kind: 'none', count: 0, said: /BEGIN:VEVENT/.test(text) ? 'Everything in this file is in Calendar already' : 'No events in this file' };
    }
    const marks = bookmarksIn(text).slice(0, 5_000);
    if (marks.length === 0) return { kind: 'none', count: 0, said: 'No bookmarks in this file' };
    if (!deps.webBrowser) throw no(ErrorCodes.CONFLICT, 'Browser isn’t available here.');
    deps.webBrowser.addMarks(marks);
    return { kind: 'bookmarks', count: marks.length, said: `${many(marks.length, 'bookmark', 'bookmarks')}, now in Browser` };
  },
};
