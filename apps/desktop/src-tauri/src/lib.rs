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
}

const DAEMON_HOST: &str = "127.0.0.1";
const DAEMON_PORT: u16 = 8787;

/// The UI asks for this on boot instead of hardcoding a URL, so a future
/// remote runner is a config change rather than a code change.
#[tauri::command]
fn daemon_info(state: tauri::State<'_, DaemonProcess>) -> DaemonInfo {
    DaemonInfo {
        url: format!("ws://{DAEMON_HOST}:{DAEMON_PORT}"),
        spawned: state.0.lock().map(|g| g.is_some()).unwrap_or(false),
    }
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

    // Packaged builds ship the daemon as a sidecar binary next to the
    // executable. In development it runs from source under tsx.
    let resource_daemon = app
        .path()
        .resource_dir()
        .ok()
        .map(|dir| dir.join("daemon").join(daemon_binary_name()));

    let mut command = match resource_daemon {
        Some(path) if path.exists() => {
            println!("[shell] starting packaged daemon at {}", path.display());
            Command::new(path)
        }
        _ => {
            // No sidecar, so run it from source with pnpm.
            //
            // The subtlety that matters: an *installed* app inherits the
            // working directory of whatever launched it -- the Start menu, an
            // Explorer double-click -- which is not the workspace. So
            // `pnpm --filter` would run in the wrong place, find no workspace,
            // and the window would sit on "Connecting…" forever with nothing
            // saying why. The build writes the workspace path into a bundled
            // `workspace.json`; we read it back and spawn there.
            let root = workspace_root(app);
            match &root {
                Some(dir) => println!("[shell] starting the daemon from source in {}", dir.display()),
                None => println!("[shell] no workspace path recorded; trying the current directory"),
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

fn daemon_binary_name() -> &'static str {
    if cfg!(windows) {
        "harness-daemon.exe"
    } else {
        "harness-daemon"
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(DaemonProcess(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![daemon_info])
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
