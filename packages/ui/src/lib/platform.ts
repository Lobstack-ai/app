/**
 * The platform seam.
 *
 * This is the only file in the UI that knows a desktop shell might exist, and
 * it deliberately does not import a Tauri package. That keeps two promises the
 * plan makes:
 *
 *  - The UI runs unchanged in a plain browser (`pnpm ui`), which is how it is
 *    developed, tested and screenshotted.
 *  - Swapping Tauri for Electron is a change to this file, not to the app. The
 *    escape hatch in the README is only credible if it stays this small.
 *
 * It also carries the Phase 3 story: when the daemon moves into a container,
 * the shell reports a different URL here and nothing else in the client
 * changes, because the client only ever speaks the protocol.
 */

/** Tauri v2 injects this on the window inside the shell. Absent in a browser. */
interface TauriInternals {
  invoke?: (cmd: string, args?: unknown) => Promise<unknown>;
}

function internals(): TauriInternals | null {
  const w = globalThis as { __TAURI_INTERNALS__?: TauriInternals };
  return w.__TAURI_INTERNALS__ ?? null;
}

export function isDesktopShell(): boolean {
  return typeof internals()?.invoke === 'function';
}

/**
 * Ask the shell where the daemon is.
 *
 * Returns null in a browser, or when the shell answers with something
 * unusable — the caller then falls back to the ordinary resolution order
 * (query param, build-time env, local default), so a broken or future shell
 * degrades to "assume localhost" rather than to a blank window.
 */
export async function daemonUrlFromShell(): Promise<string | null> {
  return (await shellDaemonInfo())?.url ?? null;
}

export interface ShellDaemonInfo {
  url: string;
  /** Where the daemon writes its log. Null outside the desktop shell. */
  logDir: string | null;
  /** The tail of what the daemon printed, when it printed anything. */
  lastOutput: string | null;
}

/**
 * What the desktop shell knows about the daemon it started.
 *
 * The log directory matters in exactly the case where nothing else works: the
 * daemon never came up, so there is no socket to ask and no bootstrap to read,
 * and the window would otherwise say "can't reach the daemon" and stop. The
 * shell can still answer, because it computed the path before it tried to
 * spawn anything.
 */
export async function shellDaemonInfo(): Promise<ShellDaemonInfo | null> {
  const invoke = internals()?.invoke;
  if (typeof invoke !== 'function') return null;
  try {
    const info = (await invoke('daemon_info')) as
      | { url?: unknown; log_dir?: unknown; last_output?: unknown }
      | null;
    const url = info && typeof info.url === 'string' ? info.url : null;
    if (!url || !/^wss?:\/\//.test(url)) return null;
    return {
      url,
      logDir: info && typeof info.log_dir === 'string' ? info.log_dir : null,
      lastOutput: info && typeof info.last_output === 'string' ? info.last_output : null,
    };
  } catch {
    return null;
  }
}

/**
 * Does this build have an update channel?
 *
 * Asked of the shell rather than assumed, because the endpoint and key are
 * written at release time and a developer build genuinely has neither. A
 * "Check for updates" button that always fails is worse than no button: it
 * teaches people to ignore the one that eventually matters.
 */
export async function hasUpdateChannel(): Promise<boolean> {
  const invoke = internals()?.invoke;
  if (typeof invoke !== 'function') return false;
  try {
    return (await invoke('update_channel')) === true;
  } catch {
    return false;
  }
}

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'available'; version: string }
  | { kind: 'installing' }
  | { kind: 'restart' }
  | { kind: 'failed'; message: string };

/**
 * Check, download, install.
 *
 * The plugin is reached through its JS binding, which only exists inside the
 * shell -- hence the dynamic import and the honest failure outside it. Nothing
 * happens without the user pressing something: an app that installs a new
 * version of itself while somebody is mid-approval is not being helpful.
 */
export async function runUpdate(
  onState: (state: UpdateState) => void,
): Promise<void> {
  try {
    onState({ kind: 'checking' });
    // Imported lazily: the binding only works inside the shell, and a browser
    // tab should not pay for it on load.
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check();
    if (!update) {
      onState({ kind: 'current' });
      return;
    }
    onState({ kind: 'available', version: update.version });
    onState({ kind: 'installing' });
    await update.downloadAndInstall();
    onState({ kind: 'restart' });
  } catch (err) {
    onState({ kind: 'failed', message: err instanceof Error ? err.message : String(err) });
  }
}
