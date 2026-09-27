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
 * Does this window look like a shell, whether or not the bridge has arrived?
 *
 * The shell serves the packaged UI from its own origin, and that is true from
 * the first byte of the document -- unlike `__TAURI_INTERNALS__`, which is
 * injected by a separate init script. So this answers "am I in a shell" even in
 * the window between the page parsing and the bridge existing.
 */
function looksLikeShell(): boolean {
  const loc = globalThis.location;
  if (!loc) return false;
  return loc.protocol === 'tauri:' || loc.hostname === 'tauri.localhost';
}

/** How long to wait for the shell's bridge before giving up on it. */
const BRIDGE_TIMEOUT_MS = 3000;
const BRIDGE_POLL_MS = 25;

/**
 * Wait for the shell's bridge, but only if we are plainly inside a shell.
 *
 * `__TAURI_INTERNALS__` is injected by an init script, and the UI is an ES
 * module with a top-level await -- so whether the bridge exists when this
 * module evaluates is a race, not a guarantee. Losing that race used to mean
 * falling through to the browser resolution order and connecting to the
 * window's own origin, which in a shell is not a daemon at all.
 *
 * In a real browser `looksLikeShell()` is false and this returns immediately,
 * so nothing waits for a bridge that is never coming.
 */
export async function waitForBridge(): Promise<TauriInternals | null> {
  if (isDesktopShell()) return internals();
  if (!looksLikeShell()) return null;

  const deadline = Date.now() + BRIDGE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => globalThis.setTimeout(resolve, BRIDGE_POLL_MS));
    if (isDesktopShell()) return internals();
  }
  return null;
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
  const invoke = (await waitForBridge())?.invoke;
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
 * What kind of update story does this window have?
 *
 * Three answers, not two, because "no button" and "a button that cannot work"
 * are different situations and only one of them is worth explaining:
 *
 *  - `browser` — a plain tab. There is no app here to replace, so there is
 *    nothing to say and Settings shows nothing.
 *  - `unconfigured` — the desktop shell, built without the release secrets.
 *    The endpoint and the public key are written by
 *    `scripts/configure-updater.mjs` at release time, so this is every local
 *    build and every release cut before those secrets existed. Saying so is
 *    the whole point: an update control that silently does nothing teaches
 *    people to distrust the one that eventually matters.
 *  - `ready` — the shell, with somewhere to ask and a key to verify with.
 */
export type UpdateChannel = 'browser' | 'unconfigured' | 'ready';

/**
 * Was this build code-signed by the operating system's rules?
 *
 * Baked in at build time: `scripts/configure-signing.mjs` writes
 * `VITE_CODE_SIGNED` for the release build to read, because only the build
 * knows whether a certificate was there. Anything else -- a local build, a
 * release cut before the certificates exist -- is `unsigned`, which is true of
 * it. `not-applicable` is Linux, where nothing refuses an unsigned package.
 *
 * The point is that the app can say so itself. Without this, the only signal
 * a person gets is SmartScreen or Gatekeeper, which reads as "this is unsafe"
 * rather than "this has not been through a certificate authority yet".
 */
export type CodeSigning = 'signed' | 'unsigned' | 'not-applicable';

export function codeSigning(flag: unknown = import.meta.env?.VITE_CODE_SIGNED): CodeSigning {
  if (flag === 'true') return 'signed';
  if (flag === 'n/a') return 'not-applicable';
  return 'unsigned';
}

/**
 * Ask the shell which of the three it is.
 *
 * Through `waitForBridge` rather than `internals()` directly: the bridge is
 * injected by a separate init script, so reading it the instant a component
 * mounts is a race. Losing that race used to answer `browser` inside a real
 * shell, which hid the section on exactly the builds it was written for.
 */
export async function updateChannel(): Promise<UpdateChannel> {
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke !== 'function') return 'browser';
  try {
    return (await invoke('update_channel')) === true ? 'ready' : 'unconfigured';
  } catch {
    // A shell that does not know the command is a shell that cannot have a
    // channel. Report the honest state rather than the flattering one.
    return 'unconfigured';
  }
}

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'available'; version: string }
  | { kind: 'downloading' }
  | { kind: 'installing' }
  | { kind: 'restart' }
  /** `phase` is what was being attempted, so the copy can say which failed. */
  | { kind: 'failed'; phase: 'checking' | 'downloading' | 'installing'; message: string };

/**
 * Turn whatever the plugin threw into something a person can act on.
 *
 * The updater's errors arrive as plain strings as often as `Error`s, and two of
 * them are routinely mistaken for bugs in the app. Both are translated; the
 * original text is kept, because a message a user cannot paste into an issue is
 * only half a message.
 */
function describeUpdateError(err: unknown): string {
  const raw = (err instanceof Error ? err.message : String(err)).trim();
  if (raw === '') return 'the updater failed without saying why';
  if (/plugin .*updater.* not found|not allowed|forbidden/i.test(raw)) {
    return `this build has no updater to ask (${raw})`;
  }
  if (/signature|verif/i.test(raw)) {
    return `the download did not match its signature and was refused (${raw})`;
  }
  return raw;
}

/**
 * Check, download, install.
 *
 * The plugin is reached through its JS binding, which only exists inside the
 * shell -- hence the dynamic import and the honest failure outside it. Nothing
 * happens without the user pressing something: an app that installs a new
 * version of itself while somebody is mid-approval is not being helpful.
 *
 * Every exit reports a state. The one thing this must never do is finish
 * quietly, which is what a "Check for updates" button that appears to do
 * nothing actually is.
 */
/**
 * Is there a newer version? Ask, and do nothing else.
 *
 * `runUpdate` is check-download-install in one flow, which is right for a
 * button somebody pressed and wrong for a background poll: a check that
 * downloads 90MB because it happened to run at launch is not a check. This
 * asks and returns.
 *
 * `null` means "nothing newer", and so does every failure. A background poll
 * that cannot reach the internet is the normal state of a laptop on a train,
 * and it is not something to put in front of anybody -- the Settings button is
 * still there, still says what went wrong, and is still the surface for
 * someone who actively wants to know.
 */
export async function checkForUpdate(): Promise<{ version: string; notes?: string } | null> {
  if (!isDesktopShell()) return null;
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check();
    if (!update) return null;
    const notes = typeof update.body === 'string' ? update.body.trim() : '';
    return notes ? { version: update.version, notes } : { version: update.version };
  } catch {
    return null;
  }
}

export async function runUpdate(
  onState: (state: UpdateState) => void,
): Promise<void> {
  if (!isDesktopShell()) {
    onState({
      kind: 'failed',
      phase: 'checking',
      message: 'updates are only available in the desktop app',
    });
    return;
  }

  // Carried so a failure can say which part of the job it was doing. The same
  // catch covers all three, and "could not check" on a failed install is a lie.
  let phase: 'checking' | 'downloading' | 'installing' = 'checking';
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

    /*
     * Download and install are two calls, not `downloadAndInstall`, because
     * something has to happen in between them.
     *
     * `install()` on Windows hands the NSIS installer to `ShellExecuteW` and
     * then calls `std::process::exit(0)`, which runs no destructor and never
     * reaches the shell's `RunEvent::Exit`. That is the only place the daemon
     * was ever stopped -- so the daemon was still running, with
     * `better_sqlite3.node` mapped into it, when NSIS started overwriting the
     * install directory. The installer stopped on "Error opening file for
     * writing", where Abort loses the update and Ignore installs an app with
     * no SQLite binding. No Windows update had ever succeeded.
     *
     * The gap between these two calls is the one moment where stopping the
     * daemon costs nothing: the update is already on disk, and nothing has
     * exited yet. Before the download it would sit dead for the length of a
     * transfer that might still fail.
     *
     * The window loses its connection to the daemon here and does not get it
     * back -- which is correct, because the next thing that happens is the
     * process exiting. `installing` is already on screen.
     */
    phase = 'downloading';
    onState({ kind: 'downloading' });
    await update.download();

    phase = 'installing';
    onState({ kind: 'installing' });
    await stopDaemonForUpdate();
    await update.install();

    onState({ kind: 'restart' });
  } catch (err) {
    onState({ kind: 'failed', phase, message: describeUpdateError(err) });
  }
}

/**
 * Ask the shell to stop the daemon before the installer runs.
 *
 * Best-effort on purpose. A shell too old to know the command, or one that
 * fails to stop the daemon, must not turn a working update into a failed one:
 * the job object in `tie_to_this_process` still makes the operating system kill
 * the daemon when this process exits, and the installer's own retry is still
 * there. Refusing to install because the tidy path was unavailable would be
 * strictly worse than what this replaced.
 */
async function stopDaemonForUpdate(): Promise<void> {
  try {
    const invoke = (await waitForBridge())?.invoke;
    if (typeof invoke === 'function') await invoke('stop_daemon_for_update');
  } catch {
    // Reported by the installer if it turns out to matter.
  }
}

/**
 * Ask the shell for a native "choose a folder" dialog.
 *
 * Returns null both when the person cancels and when there is no shell to ask
 * — the caller in `Repos.tsx` only ever offers the button that leads here once
 * `isDesktopShell()` is true, so the second case is defensive rather than a
 * path anyone should hit.
 *
 * Imported lazily for the same reason `runUpdate` imports the updater lazily:
 * the binding only works inside the shell, and a plain browser tab (which is
 * how this package is developed and tested) should not pay to load it.
 */
export async function pickFolder(): Promise<string | null> {
  if (!isDesktopShell()) return null;
  try {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const picked = await open({ directory: true, multiple: false });
    return typeof picked === 'string' ? picked : null;
  } catch {
    return null;
  }
}
