/**
 * The room agents work in on a cloud computer.
 *
 * On a person's own machine an agent's commands run as the person, which is
 * the deal they made. A cloud computer is different: the app's own key, its
 * vault and its databases are on the same disk, and the host's control socket
 * answers anyone. An agent that could read the key could say yes to its own
 * requests. A second Linux user would not be enough, because that socket and
 * `sudo` are open to every user, so every program an agent can choose is
 * started in a room of its own:
 *
 *   the system    can be read, not changed, and there is no way to become root
 *   the home      is the person's, as they see it in Files
 *   `hide`        looks empty: the app's data, the host's socket
 *   `show`        the few places under it that are the agents' own work
 *   other work    the app's own programs cannot be seen or signalled
 *
 * Made with bubblewrap, which needs no rights of its own. `setRoom` is called
 * once, at start, and only on a cloud computer; without it `inRoom` changes
 * nothing. With it a program that cannot be put in the room does not start.
 */
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';

export interface RoomSettings {
  /** Looks empty from inside. Absolute. */
  hide: readonly string[];
  /** Under `hide`, but the agents' own. Asked each time: a workspace made later has a folder of its own. */
  show: () => readonly string[];
  /** Can be changed from inside, besides what is shown. */
  home?: string;
  bwrap?: string;
}

let room: RoomSettings | null = null;

/** Throws when this computer cannot make a room, so the app does not start with agents loose in it. */
export function setRoom(settings: RoomSettings | null): void {
  room = settings;
  if (!settings) return;
  /*
   * Inside a folder agents can change, a hidden one is not hidden: they could
   * move the folder above it, and next time it would be somewhere else.
   */
  const open = [real(settings.home ?? homedir()), '/tmp', '/var/tmp'];
  const loose = settings.hide.find((p) => open.some((o) => inside(real(p), o)));
  if (loose) {
    room = null;
    throw new Error(`${loose} is inside a folder agents can change, so it can’t be kept from them. Keep the app’s data somewhere else.`);
  }
  const plan = inRoom('/bin/sh', ['-c', 'test -r /proc/self/status']);
  try {
    execFileSync(plan.file, plan.args, { cwd: '/', stdio: ['ignore', 'ignore', 'pipe'], timeout: 10_000 });
  } catch (err) {
    room = null;
    const said = String((err as { stderr?: unknown }).stderr ?? '').trim() || (err instanceof Error ? err.message : String(err));
    throw new Error(`This computer can’t keep agents apart from the app’s own keys, so the app won’t start. ${said}`);
  }
}

export const haveRoom = (): boolean => room !== null;

/**
 * Where an agent's own installs go is on its PATH only in the room. The app's
 * PATH must not have it: an agent could leave a program there with the name of
 * one the app starts for itself.
 */
export function roomPath(path: string | undefined): string | undefined {
  return room ? [join(room.home ?? homedir(), '.local', 'bin'), path ?? '/usr/local/bin:/usr/bin:/bin'].join(':') : path;
}

const real = (p: string): string => {
  try {
    return realpathSync.native(p);
  } catch {
    return resolve(p);
  }
};
const inside = (p: string, dir: string): boolean => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);

/** What to start instead of `file args`, so that it runs in the room. */
export function inRoom(file: string, args: readonly string[]): { file: string; args: string[] } {
  if (!room) return { file, args: [...args] };
  const home = real(room.home ?? homedir());
  const hide = room.hide.map(real);
  const bind: string[] = [];
  for (const p of [home, '/tmp', '/var/tmp']) if (existsSync(p)) bind.push('--bind', p, p);
  for (const p of hide) if (existsSync(p)) bind.push('--tmpfs', p);
  /* The real place: a link among them that leads to the vault would be shown as the vault. */
  for (const asked of room.show()) {
    if (!existsSync(asked)) continue;
    const p = real(asked);
    if (p !== resolve(asked) && hide.some((h) => inside(p, h))) continue;
    bind.push('--bind', p, p);
  }
  return {
    file: room.bwrap ?? '/usr/bin/bwrap',
    args: [
      '--ro-bind', '/', '/',
      '--dev-bind', '/dev', '/dev',
      '--proc', '/proc',
      ...bind,
      '--unshare-pid',
      '--unshare-ipc',
      '--die-with-parent',
      '--',
      file,
      ...args,
    ],
  };
}

/** The agents' own folders under the app's data (server workspaces/registry.ts, main.ts). */
export function agentPlaces(dataDir: string, workDir: string): string[] {
  const out = [workDir, join(dataDir, 'sessions', 'acp'), join(dataDir, 'sessions', 'acp-adapters')];
  const spaces = join(dataDir, 'workspaces');
  try {
    for (const d of readdirSync(spaces, { withFileTypes: true })) if (d.isDirectory()) out.push(join(spaces, d.name, 'repos'), join(spaces, d.name, 'checkpoints'));
  } catch {
    /* none yet */
  }
  return out;
}
