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
    /// What the daemon said on its way out, if it said anything.
    ///
    /// Naming a log file is what you do when you cannot do better. This is
    /// better: a window that did not open shows the error that stopped it,
    /// without the user finding a directory, and without us asking them to run
    /// something in a terminal to find out what we already know.
    last_output: Option<String>,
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
        last_output: last_daemon_output(&app),
    }
}

/// The tail of the daemon's output, for showing in the window.
///
/// Capped at the last 40 lines and 4000 characters: enough for a stack trace,
/// short enough to render, and bounded so a daemon stuck in a logging loop
/// cannot hand the UI a hundred megabytes.
fn last_daemon_output(app: &tauri::AppHandle) -> Option<String> {
    let text = std::fs::read_to_string(log_dir(app)?.join("daemon-output.log")).ok()?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }

    let tail: Vec<&str> = trimmed.lines().rev().take(40).collect();
    let mut out = tail.into_iter().rev().collect::<Vec<_>>().join("\n");
    if out.len() > 4000 {
        // Keep the end: the last thing it said is why it stopped.
        let cut = out.len() - 4000;
        let start = (cut..out.len()).find(|i| out.is_char_boundary(*i))?;
        out = format!("…\n{}", &out[start..]);
    }
    Some(out)
}

/// Where per-user application data lives on this platform.
///
/// One definition, because three copies of it is how the shell and the daemon
/// end up disagreeing about where the workspace is.
fn data_root() -> Option<PathBuf> {
    if cfg!(target_os = "windows") {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library").join("Application Support"))
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share")))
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
    Some(data_root()?.join(data_dir_name(app)).join("logs"))
}

/// The one name every on-disk location is keyed on.
///
/// It has to come from product.config.json rather than a literal, and it has to
/// come from there in EVERY place, which is the part that was wrong: log_dir
/// read the config while the vault key and the legacy key file used the string
/// "agent-harness" directly. Renaming `dataDirName` would therefore have moved
/// the workspace database and the key file while the shell went on looking for
/// the key under the old name, found nothing, and minted a fresh one --
/// silently making every connector secret already stored undecryptable, on the
/// first launch after the rename.
///
/// LEGACY_DATA_DIR_NAME is what shipped before branding. `adopt` below reads it
/// so a machine that predates a rename keeps its vault.
const LEGACY_DATA_DIR_NAME: &str = "agent-harness";

/// The resource directory, spelled the way the rest of Windows spells it.
///
/// Tauri returns the extended-length form -- `\\?\C:\Users\...`. It is a valid
/// path to the Win32 API and a valid path to Rust, and it is a trap for
/// everything downstream: it goes into the child's argv, into its environment,
/// into `lpCurrentDirectory`, and each of those is parsed by something with its
/// own idea of what a drive letter looks like.
///
/// It cost a week. The packaged daemon died before executing a line with
///
///     Error: EISDIR: illegal operation on a directory, lstat 'C:'
///         at resolveMainPath (node:internal/modules/run_main)
///
/// which is Node reporting a *drive-relative* main path -- `C:Users\...` rather
/// than `C:\Users\...`. The same node.exe ran the same daemon.mjs perfectly from
/// a console, because a console hands it the ordinary spelling. `current_dir`
/// is the worse half of the same problem: it is the one Win32 path that is
/// still MAX_PATH-bound and does not reliably accept the prefix at all.
///
/// So it is stripped once, here, and nothing below this line ever sees it.
/// `dunce::simplified` returns the plain form when one exists and the original
/// otherwise, and is a no-op on every other platform.
fn resource_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    let dir = app.path().resource_dir().ok()?;
    Some(dunce::simplified(&dir).to_path_buf())
}

fn data_dir_name(app: &tauri::AppHandle) -> String {
    (|| {
        let config = resource_dir(app)?
            .join("daemon")
            .join("product.config.json");
        let parsed: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(config).ok()?).ok()?;
        Some(parsed.get("dataDirName")?.as_str()?.to_string())
    })()
    .unwrap_or_else(|| LEGACY_DATA_DIR_NAME.to_string())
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

/// The file the daemon's stdout and stderr go to, created fresh each launch.
///
/// Two handles to the same file rather than one shared handle, because
/// `Stdio::from` consumes what it is given and both streams need one. Returning
/// None means we could not open it, and inheriting -- which is nothing, in a
/// GUI process -- is still better than refusing to start the daemon.
fn daemon_output(app: &tauri::AppHandle, command: &Command) -> Option<(std::fs::File, std::fs::File)> {
    use std::io::Write as _;

    let dir = log_dir(app)?;
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join("daemon-output.log");
    let mut out = std::fs::File::create(&path).ok()?;

    /*
     * Write down what we are about to run, before we run it.
     *
     * An evening went into an error that named neither the program nor its
     * arguments. Three lines here would have answered it in a minute, and they
     * cost nothing on a path that already opens the file.
     */
    let _ = writeln!(out, "--- spawning the daemon ---");
    let _ = writeln!(out, "program : {:?}", command.get_program());
    let _ = writeln!(
        out,
        "args    : {:?}",
        command.get_args().collect::<Vec<_>>()
    );
    let _ = writeln!(out, "cwd     : {:?}", command.get_current_dir());
    let _ = writeln!(out, "---");

    let err = out.try_clone().ok()?;
    Some((out, err))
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

    /*
     * Send the daemon's output to a file, not to a console we do not have.
     *
     * `Stdio::inherit()` was the obvious thing and it is wrong here: an
     * installed GUI app on Windows has no console, so everything the daemon
     * said on its way out went nowhere. The window showed "the workspace did
     * not start" and there was no way -- for the user or for us -- to find out
     * why. Under `tauri dev` there IS a console, which is exactly why this
     * survived: it only failed where nobody could see it.
     *
     * This is the daemon's own stream, separate from the structured log it
     * writes once it is up. A daemon that dies before it can open that log
     * still lands here.
     */
    let (out, err) = match daemon_output(app, &command) {
        Some((o, e)) => (Stdio::from(o), Stdio::from(e)),
        None => (Stdio::inherit(), Stdio::inherit()),
    };

    match command.stdout(out).stderr(err).spawn() {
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

    let resources = resource_dir(app)?.join("daemon");
    let entry = resources.join("daemon.mjs");
    let node = resources.join(node_relative_path());
    if !entry.exists() || !node.exists() {
        return None;
    }

    println!("[shell] starting the packaged daemon at {}", entry.display());

    /*
     * Run from the daemon's own directory and name the script.
     *
     * The EISDIR crash this used to work around is fixed at its source now --
     * see `resource_dir` above, which strips the `\\?\` prefix that was
     * mangling the drive letter. This shape is kept anyway, on its own merits:
     * a daemon should run from its own directory, and a bare filename is one
     * fewer path spelling to get wrong.
     */
    let mut c = Command::new(&node);
    c.current_dir(&resources);
    c.arg("daemon.mjs");
    c.env("HARNESS_RESOURCES", &resources);
    if let Some(key) = vault_key(app) {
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
fn vault_key(app: &tauri::AppHandle) -> Option<String> {
    use base64::Engine as _;

    let name = data_dir_name(app);
    let entry = keyring::Entry::new(&name, "vault-key").ok()?;

    match entry.get_password() {
        Ok(existing) if !existing.trim().is_empty() => return Some(existing),
        Err(keyring::Error::NoEntry) => {
            // Nothing under the current name. A machine set up before a rename
            // has it under the old one, and adopting it is the difference
            // between keeping every configured connector and silently losing
            // all of them.
            if name != LEGACY_DATA_DIR_NAME {
                if let Ok(legacy) = keyring::Entry::new(LEGACY_DATA_DIR_NAME, "vault-key") {
                    if let Ok(found) = legacy.get_password() {
                        if !found.trim().is_empty() {
                            let _ = entry.set_password(&found);
                            return Some(found);
                        }
                    }
                }
            }
        }
        Err(err) => {
            // No secret service, a locked keychain, a denied prompt.
            eprintln!("[shell] credential store unavailable ({err}); the daemon will use its key file");
            return None;
        }
        Ok(_) => {}
    }

    // Nothing stored yet. Adopt the daemon's existing key if there is one, so
    // credentials configured before this change keep working.
    let adopted = existing_key_file(app).and_then(|p| std::fs::read_to_string(p).ok());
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
///
/// Checks the current data directory first and the pre-branding one second, for
/// the same reason vault_key does: the file that protects a machine's secrets
/// must be found wherever a previous version of this app left it.
fn existing_key_file(app: &tauri::AppHandle) -> Option<PathBuf> {
    let base = data_root()?;
    let name = data_dir_name(app);
    let current = base.join(&name).join("vault.key");
    if current.exists() {
        return Some(current);
    }
    let legacy = base.join(LEGACY_DATA_DIR_NAME).join("vault.key");
    (name != LEGACY_DATA_DIR_NAME && legacy.exists()).then_some(legacy)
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
    let file = resource_dir(app)?.join("workspace.json");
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

/// Say why the app could not start, somewhere a person will find it.
///
/// This function exists because of a bug it would have caught in a minute.
/// `Builder::build()` returned an error, the code called `.expect()` on it, the
/// release profile is `panic = "abort"`, and a Windows GUI binary has no
/// console -- so the whole failure was one number: exit code 0xC0000409. No
/// dialog, no log, nothing to search for. The app had never started once.
///
/// So: a message box, because the user is looking at a window that did not
/// open, and a file, because a message box cannot be pasted into an issue.
/// Neither can use Tauri -- there is no app -- so the path is worked out from
/// the executable's own directory.
fn fatal(what: &str) {
    let message = format!(
        "The workspace could not start.\n\n{what}\n\nThis is a bug in the app, not \
         something you did. The same text is in the log file named below."
    );

    if let Some(path) = startup_log_path() {
        let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
        let stamped = format!("{what}\n");
        let _ = std::fs::write(&path, stamped);
        eprintln!("[shell] {what}");
        eprintln!("[shell] written to {}", path.display());
        show_dialog(&format!("{message}\n\n{}", path.display()));
        return;
    }

    eprintln!("[shell] {what}");
    show_dialog(&message);
}

/// `<dataDir>/logs/startup-error.log`, found without Tauri's help.
///
/// `product.config.json` ships beside the daemon, one directory down from the
/// executable, and holds the same `dataDirName` the daemon uses. Reading it
/// here rather than guessing is what keeps the shell and the daemon pointing at
/// one directory instead of two.
fn startup_log_path() -> Option<PathBuf> {
    let exe_dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    let text = std::fs::read_to_string(exe_dir.join("daemon").join("product.config.json")).ok()?;
    let parsed: serde_json::Value = serde_json::from_str(&text).ok()?;
    let name = parsed.get("dataDirName")?.as_str()?;
    Some(data_root()?.join(name).join("logs").join("startup-error.log"))
}

#[cfg(windows)]
fn show_dialog(message: &str) {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};

    fn wide(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    let body = wide(message);
    let title = wide("Workspace");

    // SAFETY: both pointers are to null-terminated UTF-16 buffers held in
    // locals that outlive the call, and a null owner window is valid for a
    // process-modal box.
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            body.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
}

#[cfg(not(windows))]
fn show_dialog(_message: &str) {
    // macOS and Linux builds are launched from a terminal often enough, and
    // both write a crash report of their own. The log file is the contract.
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();

    /*
     * Register the updater only when this build was actually configured for a
     * channel.
     *
     * `tauri-plugin-updater`'s config has a required `pubkey` field with no
     * serde default, and Tauri hands a plugin `Value::Null` when its section is
     * absent. So registering it on a build that has no `plugins.updater` --
     * which is every local build, because `scripts/configure-updater.mjs`
     * deliberately strips the section when the release secrets are not in the
     * environment -- fails deserialization, fails `build()`, and aborts.
     *
     * The plugin is optional. The check is not.
     */
    let has_update_channel = context
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|v| v.get("pubkey"))
        .and_then(|v| v.as_str())
        .is_some_and(|key| !key.trim().is_empty());

    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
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
        });

    if has_update_channel {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    let app = match builder.build(context) {
        Ok(app) => app,
        Err(err) => return fatal(&format!("{err}")),
    };

    app.run(|app, event| {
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
