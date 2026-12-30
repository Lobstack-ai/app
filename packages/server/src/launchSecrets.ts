import { Buffer } from 'node:buffer';

/**
 * What the desktop shell hands the daemon when it starts it.
 *
 * WHY NOT THE ENVIRONMENT
 *
 * The vault key used to arrive as `HARNESS_VAULT_KEY`. An environment variable
 * is the worst place for a secret a process means to keep: every child it
 * spawns inherits it unless someone remembers to strip it at every spawn site
 * (one of them did not -- the browser installer), it is readable in
 * `/proc/<pid>/environ` for the life of the process, and it lands in crash
 * dumps and `ps e`.
 *
 * WHY STDIN
 *
 * It is the one channel that works the same way on Windows, macOS and Linux
 * with nothing but `std::process::Command`: a pipe only the child holds, read
 * once and then empty. An inherited file descriptor is POSIX-only, and a
 * `0600` file is a file on disk for however long it takes the daemon to read
 * and delete it. The shell writes ONE line of JSON and keeps its end of the
 * pipe open; see `watchForShellExit` for why it keeps it.
 *
 * `HARNESS_SECRETS=stdin` says the line is coming. It is not a secret -- it
 * only tells a daemon started by hand (`pnpm daemon`, a container) not to
 * wait for a line that never arrives.
 */

/** One key the vault may be encrypted under, and where the shell got it. */
export interface VaultKeyCandidate {
  key: Buffer;
  /**
   * `keychain` is the current key, kept only in the OS credential store.
   * `keychain-legacy` is the one older builds kept there, which was also
   * written to `vault.key`; it is offered so a vault still under it can be
   * re-encrypted. `file` is a key file the shell found somewhere the daemon
   * would not look (a data directory under a previous name). `env` is
   * `HARNESS_VAULT_KEY`, still honoured, never written.
   */
  source: 'keychain' | 'keychain-legacy' | 'file' | 'env';
}

export interface LaunchSecrets {
  /**
   * The socket's owner token for this run. From the shell, it is new on every
   * launch and never written to disk. Null means "use `HARNESS_TOKEN` or the
   * `token` file", which is what a daemon not started by the shell does.
   */
  token: string | null;
  /** Preferred first. Empty means the daemon keeps its key in `vault.key`. */
  vaultKeys: VaultKeyCandidate[];
  /** True when these came down a pipe from the shell, which then owns our lifetime. */
  fromShell: boolean;
}

/** Long enough for a cold start on a slow disk; short enough to fail visibly. */
const STDIN_TIMEOUT_MS = 15_000;
/** Bigger than any line the shell writes, by a lot. */
const MAX_LINE = 64 * 1024;

/**
 * Read a variable and delete it, so nothing this process spawns can inherit it.
 *
 * Deleting is the point. `cleanEnv()` strips `HARNESS_*` at the spawn sites
 * that remember to call it; this makes the ones that forget harmless too.
 */
export function takeEnv(name: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env[name];
  delete env[name];
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function decodeKey(raw: unknown, what: string): Buffer {
  if (typeof raw !== 'string') throw new Error(`${what} is not a string.`);
  const key = Buffer.from(raw.trim(), 'base64');
  // Wrong length means this is not our key. Carrying on with a different one
  // would decrypt nothing and then quietly re-encrypt everything under it.
  if (key.length !== 32) throw new Error(`${what} is ${key.length} bytes, expected 32. Refusing to open the vault.`);
  return key;
}

/** Parse the shell's line. Exported for the tests; throws a sentence, never the secret. */
export function parseLaunchLine(line: string): Omit<LaunchSecrets, 'fromShell'> {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    throw new Error('The desktop app sent the daemon something that is not JSON on its standard input.');
  }
  const r = (raw ?? {}) as { v?: unknown; token?: unknown; vaultKeys?: unknown };
  if (r.v !== 1) throw new Error('The desktop app and the daemon disagree about how secrets are handed over. Reinstall the app.');

  let token: string | null = null;
  if (r.token !== undefined && r.token !== null) {
    if (typeof r.token !== 'string' || r.token.trim().length < 32) {
      throw new Error('The desktop app sent a socket token that is too short to be one.');
    }
    token = r.token.trim();
  }

  const vaultKeys: VaultKeyCandidate[] = [];
  if (Array.isArray(r.vaultKeys)) {
    r.vaultKeys.forEach((entry, i) => {
      const e = (entry ?? {}) as { key?: unknown; from?: unknown };
      // Named exactly, or refused: an unknown source must never be taken for
      // the keychain, because "keychain" is what lets the key file be deleted.
      if (e.from !== 'keychain' && e.from !== 'keychain-legacy' && e.from !== 'file') {
        throw new Error(`Vault key ${i + 1} from the desktop app does not say where it came from.`);
      }
      vaultKeys.push({ key: decodeKey(e.key, `Vault key ${i + 1} from the desktop app`), source: e.from });
    });
  }
  return { token, vaultKeys };
}

/**
 * One line from `input`, or null if it ended or went quiet first.
 *
 * Leaves the stream paused rather than destroyed: the shell keeps its end open
 * and `watchForShellExit` listens for it closing.
 */
export function readLine(input: NodeJS.ReadableStream, timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    let buffer = '';
    let done = false;
    const finish = (value: string | null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      input.removeListener('data', onData);
      input.removeListener('end', onEnd);
      input.removeListener('error', onEnd);
      input.pause();
      resolve(value);
    };
    const onData = (chunk: Buffer | string): void => {
      buffer += chunk.toString();
      const nl = buffer.indexOf('\n');
      if (nl >= 0) finish(buffer.slice(0, nl));
      else if (buffer.length > MAX_LINE) finish(null);
    };
    const onEnd = (): void => finish(buffer.trim() ? buffer : null);
    const timer = setTimeout(() => finish(null), timeoutMs);
    timer.unref?.();
    input.on('data', onData);
    input.once('end', onEnd);
    input.once('error', onEnd);
    input.resume();
  });
}

/**
 * Everything the shell handed over, and nothing left in the environment.
 *
 * Runs first in `main`, before the config is read and long before anything is
 * spawned, so no child can ever see `HARNESS_VAULT_KEY` or `HARNESS_TOKEN`.
 */
export async function readLaunchSecrets(
  env: NodeJS.ProcessEnv = process.env,
  input: NodeJS.ReadableStream = process.stdin,
  timeoutMs = STDIN_TIMEOUT_MS,
): Promise<LaunchSecrets> {
  const channel = takeEnv('HARNESS_SECRETS', env);
  // Legacy and container paths. Read and deleted either way.
  const envKey = takeEnv('HARNESS_VAULT_KEY', env);
  const envToken = takeEnv('HARNESS_TOKEN', env);

  const fallbackKeys: VaultKeyCandidate[] = envKey ? [{ key: decodeKey(envKey, 'HARNESS_VAULT_KEY'), source: 'env' }] : [];

  if (channel !== 'stdin') {
    return { token: envToken, vaultKeys: fallbackKeys, fromShell: false };
  }

  const line = await readLine(input, timeoutMs);
  if (line === null) {
    throw new Error(
      'The desktop app started the daemon but never sent it its secrets. ' +
        'Quit the app completely and open it again.',
    );
  }
  const parsed = parseLaunchLine(line);
  return {
    token: parsed.token ?? envToken,
    vaultKeys: parsed.vaultKeys.length > 0 ? parsed.vaultKeys : fallbackKeys,
    fromShell: true,
  };
}

/**
 * Stop when the shell does.
 *
 * The shell keeps its end of our stdin open for as long as it runs. When it
 * goes -- a quit, a crash, Task Manager, `std::process::exit` from the updater
 * -- the kernel closes that end and we read end-of-file. That makes "the
 * daemon dies with the app" the kernel's job on every platform, which
 * `tasks/lessons.md` says is the only place it can live: a daemon left behind
 * now would hold port 8787 with a token no new window knows, which is worse
 * than the stale-daemon bug that lesson is about.
 */
export function watchForShellExit(input: NodeJS.ReadableStream, onGone: () => void): void {
  let fired = false;
  const once = (): void => {
    if (fired) return;
    fired = true;
    onGone();
  };
  input.on('end', once);
  input.on('close', once);
  input.on('error', once);
  // Drain anything else; only the close matters.
  input.on('data', () => undefined);
  input.resume();
}
