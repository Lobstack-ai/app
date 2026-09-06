//! The desktop shell.
//!
//! Deliberately almost empty. Its whole job is to open a window, start the
//! daemon as a child process, and stop it again on exit. All product behaviour
//! is in the daemon and the web UI, reached over a local WebSocket -- which is
//! Fork A from the plan made concrete: the same daemon binary runs here as a
//! child process today and in a container in Phase 3, and the client cannot
//! tell the difference because it only ever speaks the protocol.
//!
//! That also means the escape hatch stays open. If WebKitGTK on Linux turns
//! into a week of rendering bugs, swapping this shell for Electron is a
//! two-day job: nothing above `platform.ts` in the UI touches a Tauri API, and
//! nothing in the daemon knows a window exists.

use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{Manager, RunEvent};

/// The daemon we spawned, so it can be killed when the window closes.
struct DaemonProcess(Mutex<Option<Child>>);

#[derive(serde::Serialize)]
struct DaemonInfo {
    url: String,
    /// False when we attached to a daemon someone else started (`pnpm daemon`).
    spawned: bool,
    /// Where the daemon writes its log, so a window that never connects can
    /// name the file instead of telling the user to open a terminal.
    log_dir: Option<String>,
}

const DAEMON_HOST: &str = "127.0.0.1";
const DAEMON_PORT: u16 = 8787;

/// The UI asks for this on boot instead of hardcoding a URL, so a future
/// remote runner is a config change rather than a code change.
#[tauri::command]
fn daemon_info(app: tauri::AppHandle, state: tauri::State<'_, DaemonProcess>) -> DaemonInfo {
    DaemonInfo {
        url: format!("ws://{DAEMON_HOST}:{DAEMON_PORT}"),
        spawned: state.0.lock().map(|g| g.is_some()).unwrap_or(false),
        log_dir: log_dir(&app).map(|p| p.display().to_string()),
    }
}

/// The daemon's log directory, worked out the same way the daemon works it out.
///
/// The shell needs this for the case where the daemon never came up at all:
/// there is no socket to ask, so the window would otherwise say "can't reach
/// the daemon" and leave the user with nowhere to look. It cannot use Tauri's
/// own app-data directory, which is keyed on the bundle identifier -- the
/// daemon keys its directory on `dataDirName` from product.config.json, and two
/// answers to "where is my data" is how one of them goes stale.
fn log_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    let config = app
        .path()
        .resource_dir()
        .ok()?
        .join("daemon")
        .join("product.config.json");
    let parsed: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(config).ok()?).ok()?;
    let name = parsed.get("dataDirName")?.as_str()?;

    let base = if cfg!(target_os = "windows") {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library").join("Application Support"))
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share")))
    }?;
    Some(base.join(name).join("logs"))
}

/// Whether this build has somewhere to look for updates.
///
/// The endpoint and the public key are written by
/// `scripts/configure-updater.mjs` at release time rather than committed, so a
/// development build genuinely has no channel. The window asks rather than
/// assuming, because the alternative is a "Check for updates" button that
/// always fails and teaches people to distrust the one that matters.
#[tauri::command]
fn update_channel(app: tauri::AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|v| v.get("endpoints"))
        .and_then(|v| v.as_array())
        .is_some_and(|list| !list.is_empty())
}

fn port_is_open() -> bool {
    TcpStream::connect_timeout(
        &format!("{DAEMON_HOST}:{DAEMON_PORT}").parse().expect("valid address"),
        Duration::from_millis(150),
    )
    .is_ok()
}

/// Block until the daemon answers, or give up.
///
/// A window that renders before the socket is listening shows a connection
/// error on first launch, which reads as a broken app rather than a slow one.
fn wait_for_daemon(timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if port_is_open() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    false
}

/// Start the daemon unless one is already listening.
///
/// In development the daemon is usually already running under `pnpm dev`, and
/// spawning a second one would fight over the same SQLite file. Checking the
/// port first is cruder than a lockfile and much harder to get wrong.
fn spawn_daemon(app: &tauri::AppHandle) -> Option<Child> {
    if port_is_open() {
        println!("[shell] a daemon is already listening on {DAEMON_PORT}; attaching to it");
        return None;
    }

    let mut command = match packaged_daemon(app) {
        Some(cmd) => cmd,
        None => {
            /*
             * No packaged daemon: this is a development build.
             *
             * `tauri dev` runs with the workspace as its working directory, so
             * pnpm finds it. An *installed* app inherits the working directory
             * of whatever launched it -- the Start menu, an Explorer
             * double-click -- which is not the workspace, so the build writes
             * the path into a bundled `workspace.json` and we spawn there.
             *
             * This path used to be the only one, which is what made a release
             * build a launcher for the machine it was built on. It is now the
             * fallback, and `scripts/package-daemon.mjs` is what stops a real
             * build ever reaching it.
             */
            let root = workspace_root(app);
            match &root {
                Some(dir) => println!("[shell] no packaged daemon; running from source in {}", dir.display()),
                None => println!("[shell] no packaged daemon and no workspace recorded; trying the current directory"),
            }
            let mut c = Command::new(if cfg!(windows) { "pnpm.cmd" } else { "pnpm" });
            c.args(["--filter", "@harness/server", "start"]);
            if let Some(dir) = root {
                c.current_dir(dir);
            }
            c
        }
    };

    match command.stdout(Stdio::inherit()).stderr(Stdio::inherit()).spawn() {
        Ok(child) => {
            if !wait_for_daemon(Duration::from_secs(20)) {
                eprintln!("[shell] the daemon did not start listening within 20s");
            }
            Some(child)
        }
        Err(err) => {
            // Not fatal: the UI shows a "cannot reach the workspace" state and
            // keeps retrying, which is more useful than a dead window.
            eprintln!("[shell] could not start the daemon: {err}");
            None
        }
    }
}

/// The daemon that ships inside the app, if this build has one.
///
/// `scripts/package-daemon.mjs` puts a bundled daemon, a Node runtime and the
/// one native module under `resources/daemon`. Everything is addressed relative
/// to that directory and handed to the daemon in `HARNESS_RESOURCES`, so an app
/// installed anywhere finds its own files -- including `npx`, which every
/// connector in the catalogue needs and which we can no longer assume is on the
/// user's PATH.
fn packaged_daemon(app: &tauri::AppHandle) -> Option<Command> {
    /*
     * A debug build runs from source, always.
     *
     * `tauri dev` resolves the resource directory to `target/debug`, and the
     * packager writes into the same tree a release build reads -- so after one
     * `build-app.ps1`, every subsequent `tauri dev` would silently run the
     * *packaged* daemon instead of the source you are editing. Nothing would
     * look wrong; your changes just would not appear. Set
     * HARNESS_USE_PACKAGED_DAEMON=1 to test the packaged path in a dev build.
     */
    if cfg!(debug_assertions) && std::env::var_os("HARNESS_USE_PACKAGED_DAEMON").is_none() {
        return None;
    }

    let resources = app.path().resource_dir().ok()?.join("daemon");
    let entry = resources.join("daemon.mjs");
    let node = resources.join(node_relative_path());
    if !entry.exists() || !node.exists() {
        return None;
    }

    println!("[shell] starting the packaged daemon at {}", entry.display());
    let mut c = Command::new(&node);
    c.arg(&entry);
    c.env("HARNESS_RESOURCES", &resources);
    if let Some(key) = vault_key() {
        c.env("HARNESS_VAULT_KEY", key);
    }
    // The bundle decides whether to start itself by comparing `import.meta.url`
    // with argv[1]. That comparison is correct here, but it is a string match
    // across two path spellings and this costs nothing to be sure of.
    c.env("HARNESS_AUTOSTART", "1");
    Some(c)
}

/// The key that encrypts the connector vault, from the OS credential store.
///
/// Until now that key sat in a 0600 file next to the data it protects, which
/// means anything able to read the user's home directory had both halves. The
/// vault file is still AES-GCM on disk and still encrypted the same way; what
/// changes is where the key lives.
///
/// Three things this has to get right, and the third is the one that would ruin
/// somebody's afternoon:
///
///   1. Create the key on first run, and only then. A key that is regenerated
///      makes every stored credential undecryptable.
///   2. Fail soft. On a Linux box with no secret service, or a locked keychain,
///      returning None lets the daemon fall back to the key file rather than
///      refusing to start. A workspace that will not open is worse than one
///      whose key is less well protected.
///   3. Adopt the existing key rather than replacing it. An installed app that
///      has been running with a key file must keep using that exact key, or
///      every connector the user has already configured stops working. So the
///      file is read first and imported; it is not overwritten and not deleted,
///      because a user who downgrades needs it to still be there.
///
/// The key reaches the daemon as an environment variable. On Linux and macOS
/// another user cannot read that; the same user can, which is the same
/// exposure as the file it replaces and is not the attacker this defends
/// against. What it defends against is a copied home directory, a backup, or a
/// synced folder.
fn vault_key() -> Option<String> {
    use base64::Engine as _;

    let entry = keyring::Entry::new("agent-harness", "vault-key").ok()?;

    match entry.get_password() {
        Ok(existing) if !existing.trim().is_empty() => return Some(existing),
        Err(keyring::Error::NoEntry) => {}
        Err(err) => {
            // No secret service, a locked keychain, a denied prompt.
            eprintln!("[shell] credential store unavailable ({err}); the daemon will use its key file");
            return None;
        }
        Ok(_) => {}
    }

    // Nothing stored yet. Adopt the daemon's existing key if there is one, so
    // credentials configured before this change keep working.
    let adopted = existing_key_file().and_then(|p| std::fs::read_to_string(p).ok());
    let key = match adopted {
        Some(text) if !text.trim().is_empty() => text.trim().to_string(),
        _ => {
            let mut raw = [0u8; 32];
            getrandom::fill(&mut raw).ok()?;
            base64::engine::general_purpose::STANDARD.encode(raw)
        }
    };

    if let Err(err) = entry.set_password(&key) {
        eprintln!("[shell] could not store the vault key ({err}); falling back to the key file");
        return None;
    }
    Some(key)
}

/// The pre-keychain key file, if this machine has one.
fn existing_key_file() -> Option<PathBuf> {
    let base = if cfg!(target_os = "windows") {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library").join("Application Support"))
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share")))
    }?;
    let file = base.join("agent-harness").join("vault.key");
    file.exists().then_some(file)
}

fn node_relative_path() -> PathBuf {
    if cfg!(windows) {
        PathBuf::from("runtime").join("node.exe")
    } else {
        PathBuf::from("runtime").join("bin").join("node")
    }
}

/// Where the workspace this app was built from lives.
///
/// Written at build time into a bundled resource, because a packaged app has no
/// other way to find the source it needs to run the daemon from. Absent in a
/// `tauri dev` run, where the working directory is already the workspace.
fn workspace_root(app: &tauri::AppHandle) -> Option<PathBuf> {
    let file = app.path().resource_dir().ok()?.join("workspace.json");
    let text = std::fs::read_to_string(file).ok()?;
    let parsed: serde_json::Value = serde_json::from_str(&text).ok()?;
    let root = parsed.get("workspaceRoot")?.as_str()?;
    let path = PathBuf::from(root);
    // A recorded path that no longer exists is worse than none: it would send
    // pnpm somewhere arbitrary. Fall through to the current directory instead.
    if path.join("pnpm-workspace.yaml").exists() {
        Some(path)
    } else {
        eprintln!("[shell] recorded workspace {root} is gone or moved");
        None
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        // Registered always; only *used* when this build was configured for a
        // release channel. See `update_channel` for how the window finds out.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(DaemonProcess(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![daemon_info, update_channel])
        .setup(|app| {
            let child = spawn_daemon(app.handle());
            if let Some(state) = app.try_state::<DaemonProcess>() {
                if let Ok(mut guard) = state.0.lock() {
                    *guard = child;
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the application")
        .run(|app, event| {
            // Kill the daemon on exit. A background process that outlives its
            // window is the kind of thing users find in Activity Monitor a
            // week later and never trust again.
            if let RunEvent::Exit = event {
                if let Some(state) = app.try_state::<DaemonProcess>() {
                    if let Ok(mut guard) = state.0.lock() {
                        if let Some(mut child) = guard.take() {
                            let _ = child.kill();
                            let _ = child.wait();
                        }
                    }
                }
            }
        });
}
