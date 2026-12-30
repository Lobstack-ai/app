//! The desktop shell.
//!
//! Deliberately almost empty. Its whole job is to open a window, start the
//! daemon as a child process, keep it alive for as long as the app is running,
//! and stop it again on quit. All product behaviour is in the daemon and the
//! web UI, reached over a local WebSocket -- which is Fork A from the plan made
//! concrete: the same daemon binary runs here as a child process today and in a
//! container in Phase 3, and the client cannot tell the difference because it
//! only ever speaks the protocol.
//!
//! "For as long as the app is running" is doing work in that sentence. Closing
//! the window used to end the process, which ended the daemon, which stopped
//! every bot and every scheduled routine -- a 7am sweep that silently does not
//! happen is worse than no scheduling at all. So the window now closes to a
//! tray icon and the app keeps running; `Quit` in that tray menu is the only
//! thing that ends it. See `RunEvent::ExitRequested` in `run` below.
//!
//! That also means the escape hatch stays open. If WebKitGTK on Linux turns
//! into a week of rendering bugs, swapping this shell for Electron is a
//! two-day job: nothing above `platform.ts` in the UI touches a Tauri API, and
//! nothing in the daemon knows a window exists.

use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

mod chrome;
mod data_folder;
mod login_page;
mod stand_in;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::{Manager, RunEvent, WindowEvent};

/// Set exactly once, by `Quit` in the tray menu, and never unset.
///
/// Everything else that looks like an exit -- the window's close button, the
/// last window going away on macOS -- is now a request to hide, so both the
/// close handler and the exit handler refuse it. This flag is how the one
/// genuine quit gets past them. A process-wide fact with exactly one instance,
/// so it is a static rather than managed state: there is no app handle in
/// scope at every point that has to read it, and nothing to keep in sync.
pub(crate) static QUITTING: AtomicBool = AtomicBool::new(false);

/// The daemon we spawned, so it can be stopped when the app quits.
///
/// Quits, not closes. Closing the window hides it; see `close_to_tray`.
///
/// The `Child` also holds the write end of the daemon's stdin, and holding it
/// is deliberate: the daemon stops when that pipe closes, so the kernel ends
/// it whenever this process ends, however it ends. See `spawn_daemon`.
struct DaemonProcess(Mutex<Option<Child>>);

/// The socket token made for the daemon this launch started, if it started one.
///
/// Never written to disk: it lives in this process and the daemon's, and goes
/// to the window through `daemon_info`. A new launch makes a new one.
struct DaemonToken(Mutex<Option<String>>);

/// 256 random bits, URL-safe base64 without padding: 43 characters, every one
/// of them legal in a `Sec-WebSocket-Protocol` header, which is where the
/// window puts it.
fn new_socket_token() -> Option<String> {
    use base64::Engine as _;
    let mut raw = [0u8; 32];
    getrandom::fill(&mut raw).ok()?;
    Some(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw))
}

/// A vault key for the daemon, and where it came from. See `vault_keys`.
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
struct VaultKeyLine {
    key: String,
    from: &'static str,
}

/// The one line the daemon reads from its stdin at startup. See
/// `packages/server/src/launchSecrets.ts`, which parses it.
fn launch_line(token: &str, vault_keys: &[VaultKeyLine]) -> String {
    let mut line =
        serde_json::json!({ "v": 1, "token": token, "vaultKeys": vault_keys }).to_string();
    line.push('\n');
    line
}

#[derive(serde::Serialize)]
struct DaemonInfo {
    url: String,
    /// The socket's token: the one made for the daemon this launch started,
    /// or the stored remote token. `None` when we attached to a daemon somebody
    /// else started (`pnpm dev`), which runs in development mode.
    token: Option<String>,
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

/*
 * RUNNING SOMEWHERE ELSE.
 *
 * `daemon_info` has carried the comment "so a future remote runner is a config
 * change rather than a code change" since it was written, and the config did
 * not exist: the URL was a literal two lines above it. So the answer to "how do
 * I keep my bots working with the laptop shut" was to open the container's web
 * UI in a browser and leave the app behind, which is the same app with none of
 * the tray, the updater or the file dialogs.
 *
 * WHAT IS AND IS NOT POSSIBLE HERE. One daemon per data directory -- see the
 * non-goal in `tasks/2026-09-multi-workspace.md`: "Concurrent daemons over one
 * data directory. That was already unsupported and still is." So this is not
 * two daemons syncing. It is one daemon, in the container, holding the
 * workspace, and this app attaching to it instead of starting its own. The
 * Settings copy says exactly that, because a reader who assumes sync will
 * assume their local threads are being uploaded.
 *
 * THE SPLIT BETWEEN HERE AND THE UI. The shell stores and reads; the UI is what
 * proves a URL works before the shell is asked to keep it. That is not laziness
 * about writing Rust -- the thing worth proving is "a socket at this address
 * accepts this token", and the only honest test of that is opening one. A TCP
 * connect from here (what `port_is_open` does) proves something is listening,
 * which is the check that would let a typo'd port be saved and then fail at
 * every launch afterwards.
 *
 * THE TOKEN IS A CREDENTIAL AND GOES IN THE KEYRING, next to the vault key and
 * for the same reasons. The URL is not, and goes in a plain file -- keeping the
 * two together would mean a keychain prompt to answer "where does this app
 * connect", and a URL is not a secret.
 */

/// The file holding the remote daemon's URL, or `None` if there is nowhere to
/// put one.
///
/// Under `data_root()/data_dir_name()`, the same way `log_dir` does it and for
/// the same reason recorded there: Tauri's own app-data directory is keyed on
/// the bundle identifier, the daemon keys its directory on `dataDirName`, and
/// two answers to "where is my data" is how one of them goes stale.
fn remote_config_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    Some(data_root()?.join(data_dir_name(app)).join("remote.json"))
}

/// The configured remote daemon URL, if this install has one.
///
/// Validated on the way out as well as on the way in. A file on disk is not an
/// input this process controls -- an edit by hand, a half-written file, a synced
/// copy from another machine -- and the URL ends up in `new WebSocket(...)`, so
/// the scheme check happens at every read rather than once at the write.
fn remote_url(app: &tauri::AppHandle) -> Option<String> {
    let path = remote_config_path(app)?;
    let text = std::fs::read_to_string(path).ok()?;
    let parsed: serde_json::Value = serde_json::from_str(&text).ok()?;
    let url = parsed.get("url")?.as_str()?.trim().to_string();
    if url.starts_with("ws://") || url.starts_with("wss://") {
        Some(url)
    } else {
        eprintln!("[shell] ignoring remote.json: {url:?} is not a ws:// or wss:// URL");
        None
    }
}

/// The remote daemon's token, from the OS credential store.
fn remote_token(app: &tauri::AppHandle) -> Option<String> {
    let entry = keyring::Entry::new(&credential_name(app), "remote-token").ok()?;
    match entry.get_password() {
        Ok(token) if !token.trim().is_empty() => Some(token.trim().to_string()),
        _ => None,
    }
}

/// The UI asks for this on boot instead of hardcoding a URL.
///
/// The token travels beside the URL, not in it. The window sends it in the
/// `Sec-WebSocket-Protocol` header (`auth.<token>`), which a browser
/// WebSocket CAN set; a `?token=` in a URL ends up in logs.
#[tauri::command]
fn daemon_info(
    app: tauri::AppHandle,
    state: tauri::State<'_, DaemonProcess>,
    token: tauri::State<'_, DaemonToken>,
) -> DaemonInfo {
    let spawned = state.0.lock().map(|g| g.is_some()).unwrap_or(false);
    let (url, token) = match remote_url(&app) {
        Some(url) => (url, remote_token(&app)),
        None => (
            format!("ws://{DAEMON_HOST}:{DAEMON_PORT}"),
            token.0.lock().ok().and_then(|t| t.clone()),
        ),
    };

    DaemonInfo {
        url,
        token,
        spawned,
        log_dir: log_dir(&app).map(|p| p.display().to_string()),
        last_output: last_daemon_output(&app),
    }
}

/// Where this app is pointed, for the Settings screen to render.
///
/// Separate from `daemon_info` because that one carries a token and this one
/// must not: it feeds a screen, and the screen has no use for the secret. The
/// UI can say "a token is stored" without being handed it, which is the same
/// rule the daemon follows for connector credentials.
#[derive(serde::Serialize)]
struct RemoteInfo {
    /// The stored URL without its token, or `None` when this app runs its own.
    url: Option<String>,
    has_token: bool,
}

#[tauri::command]
fn remote_daemon(app: tauri::AppHandle) -> RemoteInfo {
    RemoteInfo {
        url: remote_url(&app),
        has_token: remote_token(&app).is_some(),
    }
}

/// Point this app at a daemon somewhere else.
///
/// The UI has already opened a socket to this URL with this token before
/// calling here; this only persists what was proved. Returns an error string
/// rather than panicking on a failed write, because "could not save" is
/// something the screen has to be able to say.
#[tauri::command]
fn set_remote_daemon(app: tauri::AppHandle, url: String, token: String) -> Result<(), String> {
    let url = url.trim().to_string();
    if !(url.starts_with("ws://") || url.starts_with("wss://")) {
        return Err("A daemon URL has to start with ws:// or wss://.".into());
    }
    if url.contains("token=") {
        // The token has its own field and its own storage. Accepting one in the
        // URL would write a credential into a plaintext file whose whole design
        // note says it holds no credential.
        return Err("Put the token in its own field, not in the URL.".into());
    }
    if token.trim().is_empty() {
        return Err("A remote daemon requires a token.".into());
    }

    let entry = keyring::Entry::new(&credential_name(&app), "remote-token")
        .map_err(|err| format!("This machine's credential store is unavailable ({err}), so the token cannot be stored."))?;
    entry
        .set_password(token.trim())
        .map_err(|err| format!("The token could not be stored ({err})."))?;

    let path = remote_config_path(&app).ok_or("There is nowhere to store this setting.")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|err| format!("{}: {err}", dir.display()))?;
    }
    std::fs::write(&path, serde_json::json!({ "url": url }).to_string())
        .map_err(|err| format!("{}: {err}", path.display()))?;

    /*
     * Stop the daemon this app started, if it started one.
     *
     * Not tidiness. It holds the local workspace's SQLite file and goes on
     * running its own routines -- so leaving it up means two daemons firing two
     * copies of the same schedule from two workspaces, while the window shows
     * only one of them. The one nobody is watching is the one that surprises
     * somebody.
     */
    stop_daemon_now(&app);
    Ok(())
}

/// Go back to running the daemon on this machine.
///
/// Deletes the URL and the token. It takes effect on the next launch, like
/// setting one does, because `spawn_daemon` runs at startup -- the screen says
/// so rather than leaving a person to notice.
#[tauri::command]
fn clear_remote_daemon(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(path) = remote_config_path(&app) {
        match std::fs::remove_file(&path) {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(format!("{}: {err}", path.display())),
        }
    }
    // A leftover token is a credential with nothing pointing at it, so it goes
    // even though nothing would read it. A failure here is not worth refusing
    // the change for -- the URL is gone, which is what decides where the app
    // connects.
    if let Ok(entry) = keyring::Entry::new(&credential_name(&app), "remote-token") {
        let _ = entry.delete_credential();
    }
    Ok(())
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

/// What the folder was called before it had the product's name. See data_folder.rs.
const LEGACY_DATA_DIR_NAME: &str = data_folder::OLD_NAME;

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

/// One word out of the product.config.json that ships beside the daemon.
fn product_word(app: &tauri::AppHandle, key: &str) -> Option<String> {
    let config = resource_dir(app)?.join("daemon").join("product.config.json");
    let parsed: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(config).ok()?).ok()?;
    Some(parsed.get(key)?.as_str()?.to_string())
}

/// The one name every on-disk location is keyed on.
///
/// It comes from product.config.json rather than a literal, in EVERY place, and
/// the first time it is asked for, a folder that still has the old name is
/// moved to the new one. Whatever that settles on is the answer for as long as
/// this process runs, and the daemon is told the same (`HARNESS_DATA_DIR_NAME`):
/// two answers to "where is my data" is how a person ends up with an empty app.
///
/// First asked for in `setup`, after the single instance lock is held, so no
/// other copy of the app has the folder open.
fn data_dir_name(app: &tauri::AppHandle) -> String {
    static SETTLED: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    SETTLED
        .get_or_init(|| {
            let Some(name) = product_word(app, "dataDirName") else {
                return LEGACY_DATA_DIR_NAME.to_string();
            };
            match data_root() {
                Some(root) => data_folder::settle(&root, &name, &data_folder::Disk),
                None => name,
            }
        })
        .clone()
}

/// The name of our entries in the system credential store.
///
/// Its own setting, because the folder's name changed and this must not: under
/// another name the vault key would not be found, a fresh one would be made,
/// and every secret already stored would be unreadable from then on.
fn credential_name(app: &tauri::AppHandle) -> String {
    product_word(app, "credentialName").unwrap_or_else(|| data_dir_name(app))
}

/// Whether this build has somewhere to look for updates.
///
/// The endpoint and the public key are written by
/// `scripts/configure-updater.mjs` at release time rather than committed, so a
/// development build genuinely has no channel. The window asks rather than
/// assuming, because the alternative is a "Check for updates" button that
/// always fails and teaches people to distrust the one that matters.
///
/// Both halves, deliberately. `run` below registers the plugin only when
/// `pubkey` is present, so answering `true` on an endpoint alone would offer a
/// live button whose first press reaches a command that was never registered.
/// The two conditions have to be the same condition.
#[tauri::command]
fn update_channel(app: tauri::AppHandle) -> bool {
    let plugins = &app.config().plugins.0;
    let section = plugins.get("updater");
    let has_endpoint = section
        .and_then(|v| v.get("endpoints"))
        .and_then(|v| v.as_array())
        .is_some_and(|list| !list.is_empty());
    let has_key = section
        .and_then(|v| v.get("pubkey"))
        .and_then(|v| v.as_str())
        .is_some_and(|key| !key.trim().is_empty());
    has_endpoint && has_key
}

/*
 * Showing somebody a file the bot made.
 *
 * WHY THIS HAS TO BE RUST. The window is a webview with
 * `default-src 'self'`, no download handler registered on it, and no `fs`
 * plugin. So the three obvious JavaScript answers are all dead ends here:
 *
 *   · `<a download>` on a blob does nothing at all on WKWebView and
 *     WebKitGTK, because nothing is listening for a download. That is what
 *     shipped, and it is why clicking an artifact chip in the desktop app was
 *     silently inert while the same code worked in a browser tab.
 *   · `<embed>`/`<iframe>` of a PDF is refused by the CSP.
 *   · Nothing in the window can write a byte to disk.
 *
 * Doing it from Rust also keeps the JS side's permissions where they are. The
 * alternative -- granting `shell:allow-open` to the webview -- hands every
 * script in the window the ability to ask the operating system to open an
 * arbitrary path or URL, which is a much larger thing to grant than "this
 * button saves a file".
 */

/// The filename a model-chosen name becomes: its last segment, with nothing
/// in it that a filesystem treats as more than a name.
///
/// The name arrives from a database row a model wrote, so it is used as a
/// FILENAME and never as a path. Beyond separators: `:` is stripped because on
/// NTFS `report.pdf:payload.exe` is an alternate data stream, and the other
/// characters Windows reserves go with it; trailing dots and spaces go because
/// Windows drops them, which would turn `x.exe.` into `x.exe` AFTER the
/// extension check had seen `x.exe.`.
fn safe_file_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("file");
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '"' | '\'' | ':' | '<' | '>' | '|' | '?' | '*'))
        .collect();
    let trimmed = cleaned
        .trim_start_matches(['.', ' '])
        .trim_end_matches(['.', ' '])
        .to_string();
    if trimmed.is_empty() {
        "file".into()
    } else {
        trimmed
    }
}

/// Where a file goes on its way to being saved: only the suggested name.
fn scratch_for(name: &str) -> Result<PathBuf, String> {
    Ok(PathBuf::from(safe_file_name(name)))
}

/*
 * WHAT "OPEN IN ITS OWN APP" WILL OPEN.
 *
 * The bytes and the name both come from a model, and the operating system
 * picks the program from the extension. Without a list, a bot that wrote
 * `notes.command`, `setup.bat`, `run.desktop` or `x.jar` had a button that ran
 * it. So: documents, images, audio, video and text, and nothing else.
 *
 * Left out on purpose, with Save As still offered for every one of them:
 *   html, htm, svg  open in a browser, where they are pages with script, from a
 *                   file: origin that can read other local files in some
 *                   browsers. The app already shows both, sandboxed.
 *   docm, xlsm, pptm and every other macro format.
 *   everything executable or launchable, by not being on the list.
 *
 * csv stays: it is the most common thing a bot hands over. Spreadsheet
 * formulas in a CSV are a known risk; the mark of the web below is what puts
 * Excel into Protected View for it.
 */
const OPENABLE: &[&str] = &[
    "pdf", "png", "jpg", "jpeg", "gif", "webp", "bmp", "mp3", "m4a", "wav", "ogg", "mp4", "mov",
    "webm", "csv", "txt", "md", "json", "docx", "xlsx", "pptx",
];

/// The lower-case extension, if the name has one this button may open.
fn openable_extension(file_name: &str) -> Option<String> {
    let (_, ext) = file_name.rsplit_once('.')?;
    let ext = ext.to_ascii_lowercase();
    OPENABLE.contains(&ext.as_str()).then_some(ext)
}

/// A directory only this user can write to, for files on their way to the OS.
///
/// It used to be a fixed name in the shared temp directory, which on Linux is
/// `/tmp` -- where another user could create the directory first, or leave a
/// symlink at the file's name for our write to follow.
fn open_dir() -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join(scratch_dir_name());
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let meta = std::fs::symlink_metadata(&dir).map_err(|e| e.to_string())?;
        // SAFETY: getuid cannot fail.
        let me = unsafe { libc::getuid() };
        if !meta.is_dir() || meta.uid() != me {
            return Err("the temporary folder for opening files is not this user's; use Save As".into());
        }
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|e| e.to_string())?;
    }
    Ok(dir)
}

#[cfg(unix)]
fn scratch_dir_name() -> String {
    // SAFETY: getuid cannot fail.
    format!("lob-bot-files-{}", unsafe { libc::getuid() })
}

#[cfg(not(unix))]
fn scratch_dir_name() -> String {
    // %TEMP% on Windows is already per user.
    "lob-bot-files".into()
}

/// Write `data` as a new file at `path`, never through whatever was there.
fn write_fresh(path: &std::path::Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write as _;
    match std::fs::remove_file(path) {
        Ok(()) => {}
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => return Err(err),
    }
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    file.write_all(data)?;
    file.sync_all()
}

/// Say where the file came from, so the OS treats it as from the internet.
///
/// Windows: the `Zone.Identifier` stream with ZoneId=3 (Internet) -- what a
/// browser download carries, and what puts Office in Protected View and has
/// SmartScreen look at it. macOS: the `com.apple.quarantine` attribute, which
/// Gatekeeper and Preview's own warnings read. Linux has no equivalent.
/// Best-effort: a filesystem that cannot carry the mark (FAT, a network share)
/// still gets the file, and the extension list above is the real control.
fn mark_from_internet(path: &std::path::Path) {
    #[cfg(windows)]
    {
        let mut stream = path.as_os_str().to_owned();
        stream.push(":Zone.Identifier");
        if let Err(err) = std::fs::write(&stream, "[ZoneTransfer]\r\nZoneId=3\r\n") {
            eprintln!("[shell] could not mark {} as downloaded: {err}", path.display());
        }
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::ffi::OsStrExt;
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        // flags;timestamp;agent;uuid -- 0081 is "downloaded, not yet opened".
        let value = format!("0081;{secs:x};Lobstack;");
        let Ok(c_path) = std::ffi::CString::new(path.as_os_str().as_bytes()) else {
            return;
        };
        let name = c"com.apple.quarantine";
        // SAFETY: both strings are NUL-terminated and outlive the call; the
        // value pointer and length describe one live buffer.
        let rc = unsafe {
            libc::setxattr(
                c_path.as_ptr(),
                name.as_ptr(),
                value.as_ptr() as *const libc::c_void,
                value.len(),
                0,
                0,
            )
        };
        if rc != 0 {
            eprintln!("[shell] could not quarantine {}", path.display());
        }
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = path;
    }
}

/// Write the bytes somewhere temporary and hand the file to the OS.
///
/// This is what "show me the PDF" means on a desktop: Preview, Acrobat,
/// Evince, whatever the person has already chosen for that type. It works for
/// every format, on all three platforms, without this app having to become a
/// viewer for any of them.
/// Print the page -- which is how a document becomes a PDF.
///
/// `window.print()` from the page does nothing in WKWebView (macOS) and is
/// unreliable across the embedded engines, so the page asks the shell and the
/// shell asks the webview. What prints is decided by the page's print
/// stylesheet: only the document being viewed, not the app around it. The
/// system dialog that opens has "Save as PDF" on every platform.
#[tauri::command]
fn print_page(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| format!("could not open the print dialog: {e}"))
}

#[tauri::command]
async fn open_artifact(app: tauri::AppHandle, name: String, data: Vec<u8>) -> Result<(), String> {
    /* `opener`, not `shell().open()`: the latter is deprecated in Tauri 2 and
       points here. Same effect, still driven from Rust so the webview gains no
       new permission. */
    use tauri_plugin_opener::OpenerExt;
    let file_name = safe_file_name(&name);
    if openable_extension(&file_name).is_none() {
        return Err(format!(
            "{file_name} is not a kind of file this app opens for you. Use Save As to keep a copy, \
             and open it yourself if you trust it."
        ));
    }
    let path = open_dir()?.join(&file_name);
    write_fresh(&path, &data).map_err(|e| format!("could not write the file: {e}"))?;
    mark_from_internet(&path);
    app.opener()
        .open_path(path.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| format!("could not open it: {e}"))
}

/// Open a web page in the person's browser -- a pull request, a link in a
/// bot's message.
///
/// http and https only, checked here rather than trusted from the page: this
/// is the one command that hands a string from the webview to the operating
/// system's "open", and a `file:` or custom-scheme URL through it would launch
/// whatever the OS maps that to. Plain http is allowed because a bot's links
/// are not all https, and the browser it opens in is the one that warns.
#[tauri::command]
async fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    web_url(&url)?;
    app.opener()
        .open_url(url.trim(), None::<&str>)
        .map_err(|e| format!("could not open it: {e}"))
}

/// The microphone and the camera, for Lobstack's own window and no other.
///
/// It opens them only when somebody presses the button for it, so that press is
/// the yes, and the system's own question (a Mac asks one) still comes after.
/// Without this, a Linux window is refused before anybody is asked, and Windows
/// asks on behalf of "tauri.localhost", where one wrong click can't be undone.
/// A company's page in a window of ours gets what its system does by itself.
fn may_use(window: &str, kind: tauri::webview::PermissionKind) -> tauri::webview::PermissionResponse {
    use tauri::webview::{PermissionKind, PermissionResponse};
    match (window, kind) {
        ("main", PermissionKind::Microphone | PermissionKind::Camera) => PermissionResponse::Allow,
        _ => PermissionResponse::Default,
    }
}

/// The window label of Lobstack's own browser. One window, reused.
const WEB_WINDOW: &str = "web";

/// A web address the shell will open, or why not: http and https only, no
/// control characters or spaces. Shared by both openers.
fn web_url(url: &str) -> Result<tauri::Url, String> {
    let trimmed = url.trim();
    if trimmed.chars().any(|c| c.is_control() || c == ' ') {
        return Err("only http and https links can be opened".into());
    }
    let parsed: tauri::Url = trimmed
        .parse()
        .map_err(|_| "only http and https links can be opened".to_string())?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        _ => Err("only http and https links can be opened".into()),
    }
}

/// Open a web page in Lobstack's own browser (2026-10-08): a link in a bot's
/// message, or any other web link clicked in the app.
///
/// A window of the app's own, not the person's default browser and not a
/// bot's. A bot's browser has the bot's profile and cookies, and a click is
/// the person's, not the bot's; the default browser takes them out of the
/// app for every link. ⌘/Ctrl-click still goes to their own browser.
///
/// What keeps it safe to point at a stranger's page:
/// - It has no IPC. Capabilities (`capabilities/default.json`) name the
///   `main` window only and allow no remote origin, so a page here can call
///   no command -- not this one, not `open_url`.
/// - It only ever shows http and https. A navigation to any other scheme is
///   refused (`file:`, a custom scheme an installed app registered).
/// - It is one window. A page that opens a new window (`target="_blank"`,
///   `window.open`) gets this one navigated instead, so a page cannot fill the
///   screen with windows.
/// - The one script it adds is the keys for Back, Forward and Reload, which
///   a window with no toolbar would otherwise not have.
#[tauri::command]
async fn open_in_app(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let target = web_url(&url)?;
    if let Some(window) = app.get_webview_window(WEB_WINDOW) {
        window
            .navigate(target)
            .map_err(|e| format!("could not open it: {e}"))?;
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }

    let for_new = app.clone();
    tauri::WebviewWindowBuilder::new(&app, WEB_WINDOW, tauri::WebviewUrl::External(target))
        .title("Lobstack Browser")
        .inner_size(1180.0, 820.0)
        .min_inner_size(420.0, 320.0)
        .on_navigation(|url| matches!(url.scheme(), "http" | "https" | "about"))
        .on_new_window(move |url, _features| {
            if matches!(url.scheme(), "http" | "https") {
                let app = for_new.clone();
                /* Off this callback: it runs inside the webview's own handler. */
                std::thread::spawn(move || {
                    if let Some(window) = app.get_webview_window(WEB_WINDOW) {
                        let _ = window.navigate(url);
                    }
                });
            }
            tauri::webview::NewWindowResponse::Deny
        })
        .on_document_title_changed(|window, title| {
            let title = title.trim();
            let _ = window.set_title(if title.is_empty() {
                "Lobstack Browser".to_string()
            } else {
                format!("{title} — Lobstack Browser")
            }
            .as_str());
        })
        .initialization_script(WEB_WINDOW_KEYS)
        .build()
        .map(|window| {
            let _ = window.set_focus();
        })
        .map_err(|e| format!("could not open Lobstack's browser: {e}"))
}

/// Back, Forward and Reload for a window with no toolbar: ⌘[ ⌘] ⌘R on macOS,
/// Alt+← Alt+→ Ctrl+R / F5 elsewhere. Page script only -- it calls no command.
const WEB_WINDOW_KEYS: &str = r#"
(function () {
  if (window.top !== window) return;
  var mac = /Mac/.test(navigator.platform || '');
  window.addEventListener('keydown', function (e) {
    var mod = mac ? e.metaKey : e.ctrlKey;
    if ((mod && e.key === '[') || (!mac && e.altKey && e.key === 'ArrowLeft')) { history.back(); e.preventDefault(); }
    else if ((mod && e.key === ']') || (!mac && e.altKey && e.key === 'ArrowRight')) { history.forward(); e.preventDefault(); }
    else if ((mod && (e.key === 'r' || e.key === 'R')) || e.key === 'F5') { location.reload(); e.preventDefault(); }
  }, true);
})();
"#;

/// Ask where to keep it, then write it there.
///
/// `Ok(false)` is a cancelled dialog, which is not an error and must not be
/// reported as one -- a toast saying "could not save" after somebody pressed
/// Cancel is the app arguing with them.
#[tauri::command]
async fn save_artifact(
    app: tauri::AppHandle,
    name: String,
    data: Vec<u8>,
) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    let suggested = scratch_for(&name)?
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".into());

    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_file_name(&suggested)
        .save_file(move |chosen| {
            let _ = tx.send(chosen);
        });
    let chosen = rx.recv().map_err(|e| e.to_string())?;
    let Some(target) = chosen else { return Ok(false) };
    let path = target
        .into_path()
        .map_err(|e| format!("that location cannot be written to: {e}"))?;
    std::fs::write(&path, &data).map_err(|e| format!("could not save it: {e}"))?;
    Ok(true)
}

/// Wall-clock milliseconds since 1970: the one clock the shell, the daemon and
/// the window share, so the moments of a launch can be put in order.
fn epoch_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// When `run()` began, for the launch time shown in Settings › Updates.
static SHELL_STARTED_MS: std::sync::OnceLock<u128> = std::sync::OnceLock::new();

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
    /*
     * A configured remote means this machine does not run one at all.
     *
     * Checked before the port, because the two answers are different: the port
     * check means "something is already here, attach to it", and this means
     * "the workspace is not here". Starting a local daemon anyway would open
     * the local SQLite file and run the local copy of every routine, on a
     * schedule nobody is looking at, while the window shows the remote.
     */
    if let Some(url) = remote_url(app) {
        println!("[shell] configured to use the daemon at {url}; not starting one here");
        return None;
    }

    if port_is_open() {
        println!("[shell] a daemon is already listening on {DAEMON_PORT}; attaching to it");
        return None;
    }

    let packaged = packaged_daemon(app);
    /*
     * Only the packaged daemon is given a key from the credential store. One
     * run from source (`tauri dev`) keeps its key file, as it always has: a
     * development build should not write to the keychain entry that the
     * installed app's secrets depend on.
     */
    let vault_keys = if packaged.is_some() {
        vault_keys(app)
    } else {
        Vec::new()
    };
    let mut command = match packaged {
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
            hide_console(&mut c);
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

    /*
     * The socket token, made fresh for this launch.
     *
     * Every connection to the daemon has to present it, loopback included:
     * an allowed `Origin` used to be enough, and any program on the machine
     * can send any Origin it likes. It goes down the daemon's stdin rather
     * than its environment, because an environment is inherited by every
     * child and readable in /proc for the life of the process.
     */
    let Some(token) = new_socket_token() else {
        eprintln!("[shell] no randomness for the socket token; not starting the daemon");
        return None;
    };
    command.env("HARNESS_DATA_DIR_NAME", data_dir_name(app));
    // `HARNESS_SECRETS` is not a secret: it tells the daemon a line is coming.
    command.env("HARNESS_SECRETS", "stdin");
    /*
     * Two times and nothing else: when this app opened, and when it started
     * the daemon. The daemon adds its own and the window's, and Settings ›
     * Updates shows how long opening took. They stay on this computer
     * (packages/core/src/perf.ts).
     */
    if let Some(started) = SHELL_STARTED_MS.get() {
        command.env("HARNESS_SHELL_STARTED_MS", started.to_string());
    }
    command.env("HARNESS_SHELL_SPAWN_MS", epoch_ms().to_string());
    // This program, for a log-in that asks for a browser by name (login_page.rs, `caught`).
    #[cfg(windows)]
    if let Ok(me) = std::env::current_exe() {
        command.env("HARNESS_PAGE_CATCHER", me);
    }
    // A debug build serves the window from Vite (http://localhost:5173), an
    // origin a packaged daemon refuses. Development mode allows it.
    if cfg!(debug_assertions) {
        command.env("HARNESS_DEV", "1");
    } else {
        // A shell or launcher that exports HARNESS_DEV must not turn a release
        // build into development mode, which lets a page on localhost:5173 in
        // without the token.
        command.env_remove("HARNESS_DEV");
    }

    match command
        .stdin(Stdio::piped())
        .stdout(out)
        .stderr(err)
        .spawn()
    {
        Ok(mut child) => {
            tie_to_this_process(&child);
            /*
             * Write the line and KEEP the pipe open. It stays in the `Child`,
             * which `DaemonProcess` holds for the life of the app; the daemon
             * shuts itself down when it reads end-of-file, which the kernel
             * delivers however this process ends.
             */
            let sent = child.stdin.as_mut().map(|stdin| {
                use std::io::Write as _;
                stdin
                    .write_all(launch_line(&token, &vault_keys).as_bytes())
                    .and_then(|_| stdin.flush())
            });
            if !matches!(sent, Some(Ok(()))) {
                eprintln!("[shell] could not hand the daemon its token; stopping it");
                stop_daemon(child);
                return None;
            }
            if let Some(state) = app.try_state::<DaemonToken>() {
                if let Ok(mut guard) = state.0.lock() {
                    *guard = Some(token);
                }
            }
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
    hide_console(&mut c);
    c.current_dir(&resources);
    /*
     * `--disable-sigusr1`: on POSIX, SIGUSR1 opens Node's inspector, and an
     * inspector attached to this process can read the vault key out of its
     * memory. Any process of the same user can send the signal. The packager
     * refuses a Node too old to know the flag (scripts/package-daemon.mjs).
     */
    c.arg("--disable-sigusr1");
    c.arg("daemon.mjs");
    c.env("HARNESS_RESOURCES", &resources);
    // The bundle decides whether to start itself by comparing `import.meta.url`
    // with argv[1]. That comparison is correct here, but it is a string match
    // across two path spellings and this costs nothing to be sure of.
    c.env("HARNESS_AUTOSTART", "1");
    Some(c)
}

/// Make the operating system kill the daemon whenever this process ends.
///
/// `stop_daemon` handles the ordinary quit, and until now it was the only thing
/// that did. That is a promise the shell cannot keep on its own, because it is
/// not always the shell that decides to exit:
///
///   * `tauri-plugin-updater` calls `std::process::exit(0)` after handing the
///     NSIS installer to `ShellExecuteW` (plugins/updater/src/updater.rs:882).
///     `std::process::exit` does not unwind and does not reach
///     `RunEvent::Exit`, so `stop_daemon` never ran on an update -- not once,
///     on any platform.
///   * Task Manager's "End task", a crash, and the installer's own
///     `CheckIfAppIsRunning` all terminate the shell without asking it anything.
///
/// In every one of those the daemon survived its parent, holding an open handle
/// on `daemon\runtime\node.exe`'s working set -- including the mapped section
/// for `better_sqlite3.node`. That is what stopped an update: NSIS got as far as
///
///     Error opening file for writing:
///     ...\daemon\node_modules\better-sqlite3\build\Release\better_sqlite3.node
///
/// and offered Abort / Retry / Ignore, where Ignore silently produces an install
/// with no SQLite binding in it.
///
/// A job object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` makes it the kernel's
/// problem instead. The handle is held for the life of this process and never
/// closed explicitly; when the process ends -- cleanly, abruptly, or killed --
/// its handles are closed by the kernel, the job's last reference goes, and
/// every process in it is terminated. The daemon cannot outlive the shell by
/// construction, so no later code has to remember to stop it.
///
/// It covers the daemon's own children too: engine sessions and connector MCP
/// servers are spawned by the daemon and inherit its job, so an orphaned daemon
/// no longer leaves a tail of orphaned node processes behind it.
///
/// Best-effort. A failure here loses nothing that worked before -- the clean
/// path is still `stop_daemon` -- so it is logged and not propagated.
///
/// Nothing to do off Windows: `stop_daemon` sends SIGTERM and the process group
/// dies with the session.
#[cfg(windows)]
fn tie_to_this_process(child: &Child) {
    use std::os::windows::io::AsRawHandle;
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, SetInformationJobObject,
        JobObjectExtendedLimitInformation, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    /// Created once and deliberately never closed. See above: the handle's
    /// lifetime IS the guarantee, so there is nothing to drop it into.
    static JOB: OnceLock<Option<isize>> = OnceLock::new();

    let job = *JOB.get_or_init(|| unsafe {
        // SAFETY: an unnamed job object with default security. A null return is
        // the documented failure and is checked before the handle is used.
        let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if handle.is_null() {
            return None;
        }

        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

        // SAFETY: `limits` is a correctly sized, fully initialised struct of the
        // class named, and outlives the call.
        let ok = SetInformationJobObject(
            handle,
            JobObjectExtendedLimitInformation,
            &limits as *const _ as *const core::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        if ok == 0 {
            // A job without the limit set would silently do nothing at all,
            // which is worse than not having one: it reads as protection.
            eprintln!("[shell] could not set the job object limit; the daemon is not tied to this process");
            return None;
        }
        Some(handle as isize)
    });

    let Some(job) = job else { return };

    // SAFETY: `child` has not been reaped, so the handle `Command::spawn` gave
    // us is live and carries PROCESS_SET_QUOTA | PROCESS_TERMINATE.
    let assigned = unsafe { AssignProcessToJobObject(job as HANDLE, child.as_raw_handle() as HANDLE) };
    if assigned == 0 {
        eprintln!("[shell] could not assign the daemon to the job object; it may outlive this process");
    }
}

#[cfg(not(windows))]
fn tie_to_this_process(_child: &Child) {}

/// Spawn without handing the child a console window.
///
/// `main.rs` sets `windows_subsystem = "windows"`, which stops the SHELL from
/// getting a console. It says nothing about what the shell spawns. `node.exe`
/// and `pnpm.cmd` are console-subsystem programs, so Windows allocates a fresh
/// console for each one — and because the parent has none to inherit, that
/// console is a black window that appears beside the app and sits there for as
/// long as the daemon runs. Every installed copy has done this.
///
/// `CREATE_NO_WINDOW` (0x08000000) is the flag that suppresses it. The child
/// keeps its stdout and stderr, which are already redirected to the log file,
/// so nothing is lost but the window.
///
/// A no-op everywhere else: Unix has no such concept and needs none.
fn hide_console(c: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = c;
    }
}

/*
 * THE VAULT KEY (2026-10-17).
 *
 * Until this version the key lived in the credential store AND in
 * `<data>/vault.key`: the shell adopted the file into the keychain and
 * deliberately left it there "for a downgrade". So a copied home directory, a
 * backup or a synced folder carried both the vault and its key, and the
 * keychain protected nothing on any machine that had ever had the file.
 *
 * Now there is a second keychain account, `vault-key-v2`, holding a key that
 * is minted here and never written anywhere else. The daemon re-encrypts every
 * entry under it and, once that write has landed, overwrites and deletes
 * `vault.key` (packages/server/src/vault.ts). This side's whole job is to hand
 * over the right keys in the right order:
 *
 *   1. `vault-key-v2`, labelled `keychain` -- the one to encrypt under. Minted
 *      on first launch of this version, and used only if it READS BACK equal
 *      to what was written: a store that accepts a write and returns something
 *      else would otherwise have the daemon delete the only working key file.
 *   2. The old `vault-key`, labelled `keychain-legacy`, so a vault still under
 *      it can be read and re-encrypted. Kept in the keychain, where it weakens
 *      nothing.
 *   3. A key file under the pre-branding data directory, labelled `file`, on
 *      the machine where that differs from the current one.
 *
 * The daemon reads its own `vault.key` itself, so it is not in this list.
 *
 * FAIL SOFT, STILL. No secret service, a locked keychain, a denied prompt: the
 * list comes back without a `keychain` key, the daemon runs on its key file,
 * and Settings says that is where the key is. A workspace that will not open is
 * worse than one whose key is less well protected -- but the person is told.
 *
 * DOWNGRADE. An older build cannot read entries written by this one (v2, under
 * a key it does not know). People who downgrade re-enter their keys. That is
 * the price of the key file no longer being there, and it is in the release
 * notes.
 */

/// The keychain account holding the current vault key. See above.
const VAULT_KEY_ACCOUNT: &str = "vault-key-v2";
/// The account older builds used, whose key was also written to `vault.key`.
const LEGACY_VAULT_KEY_ACCOUNT: &str = "vault-key";

/// The credential store, as far as the vault key needs one. A trait so the
/// decisions in `plan_vault_keys` can be tested without a keychain.
trait KeyStore {
    /// `Ok(None)` is "no such entry"; `Err` is "the store did not answer".
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String>;
    fn set(&self, service: &str, account: &str, value: &str) -> Result<(), String>;
}

struct OsKeyStore;

impl KeyStore for OsKeyStore {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        let entry = keyring::Entry::new(service, account).map_err(|e| e.to_string())?;
        match entry.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(err.to_string()),
        }
    }
    fn set(&self, service: &str, account: &str, value: &str) -> Result<(), String> {
        keyring::Entry::new(service, account)
            .and_then(|entry| entry.set_password(value))
            .map_err(|e| e.to_string())
    }
}

/// A key the daemon will accept: standard base64 of exactly 32 bytes.
///
/// Checked here because the daemon refuses to start on a malformed key, and a
/// damaged keychain entry must cost the person that entry, not the app.
fn usable_key(text: &str) -> Option<String> {
    use base64::Engine as _;
    let trimmed = text.trim();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(trimmed)
        .ok()?;
    (bytes.len() == 32).then(|| trimmed.to_string())
}

fn mint_vault_key() -> Option<String> {
    use base64::Engine as _;
    let mut raw = [0u8; 32];
    getrandom::fill(&mut raw).ok()?;
    Some(base64::engine::general_purpose::STANDARD.encode(raw))
}

/// The keys to hand the daemon, preferred first. See the note above.
fn plan_vault_keys(
    store: &dyn KeyStore,
    name: &str,
    legacy_dir_key: Option<String>,
    mint: &mut dyn FnMut() -> Option<String>,
) -> Vec<VaultKeyLine> {
    let read = |service: &str, account: &str| -> Option<String> {
        match store.get(service, account) {
            Ok(Some(value)) => {
                let usable = usable_key(&value);
                if usable.is_none() {
                    eprintln!("[shell] the keychain entry {service}/{account} is not a vault key; ignoring it");
                }
                usable
            }
            Ok(None) => None,
            Err(err) => {
                eprintln!("[shell] credential store unavailable reading {account} ({err})");
                None
            }
        }
    };

    // The old key, under the current name or the pre-branding one.
    let old = read(name, LEGACY_VAULT_KEY_ACCOUNT).or_else(|| {
        (name != LEGACY_DATA_DIR_NAME)
            .then(|| read(LEGACY_DATA_DIR_NAME, LEGACY_VAULT_KEY_ACCOUNT))
            .flatten()
    });

    let current = match store.get(name, VAULT_KEY_ACCOUNT) {
        Ok(Some(value)) => {
            // Present but damaged: not used, and NOT overwritten -- replacing
            // it would make anything it ever encrypted unrecoverable.
            let usable = usable_key(&value);
            if usable.is_none() {
                eprintln!("[shell] the stored vault key is damaged; leaving it and falling back");
            }
            usable
        }
        Ok(None) => mint().and_then(|fresh| {
            if let Err(err) = store.set(name, VAULT_KEY_ACCOUNT, &fresh) {
                eprintln!("[shell] could not store the vault key ({err}); the daemon will use its key file");
                return None;
            }
            match store.get(name, VAULT_KEY_ACCOUNT) {
                Ok(Some(back)) if back.trim() == fresh => Some(fresh),
                _ => {
                    eprintln!("[shell] the vault key did not read back from the credential store; not using it");
                    None
                }
            }
        }),
        Err(err) => {
            eprintln!("[shell] credential store unavailable ({err}); the daemon will use its key file");
            None
        }
    };

    let mut keys = Vec::new();
    match (current, old) {
        (Some(current), old) => {
            keys.push(VaultKeyLine {
                key: current.clone(),
                from: "keychain",
            });
            if let Some(old) = old.filter(|o| *o != current) {
                keys.push(VaultKeyLine {
                    key: old,
                    from: "keychain-legacy",
                });
            }
        }
        // No new key could be kept, but the old one is in the keychain and
        // readable: it is still a keychain key, and better than the file.
        (None, Some(old)) => keys.push(VaultKeyLine {
            key: old,
            from: "keychain",
        }),
        (None, None) => {}
    }
    if let Some(file_key) = legacy_dir_key.as_deref().and_then(usable_key) {
        if !keys.iter().any(|k| k.key == file_key) {
            keys.push(VaultKeyLine {
                key: file_key,
                from: "file",
            });
        }
    }
    keys
}

/// The vault keys to hand the packaged daemon, preferred first.
fn vault_keys(app: &tauri::AppHandle) -> Vec<VaultKeyLine> {
    let legacy_dir_key =
        legacy_dir_key_file(&data_dir_name(app)).and_then(|p| std::fs::read_to_string(p).ok());
    plan_vault_keys(
        &OsKeyStore,
        &credential_name(app),
        legacy_dir_key,
        &mut mint_vault_key,
    )
}

/// A key file left under the pre-branding data directory, on a machine where
/// that is not the current one.
///
/// The daemon reads `vault.key` in its own data directory itself. This is for
/// the one it would never look in: after a rename of `dataDirName`, the file
/// that protects a machine's secrets must be found wherever a previous version
/// of this app left it.
fn legacy_dir_key_file(name: &str) -> Option<PathBuf> {
    if name == LEGACY_DATA_DIR_NAME {
        return None;
    }
    let legacy = data_root()?.join(LEGACY_DATA_DIR_NAME).join("vault.key");
    legacy.exists().then_some(legacy)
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

/// Bring the window back, from the tray or from a second launch.
///
/// `show` alone is not enough: a window hidden while minimised comes back
/// minimised, and one that comes back behind the browser you were reading has
/// not, from the user's point of view, opened at all.
fn show_main_window(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        // Only reachable if the window was destroyed, which `close_to_tray`
        // below exists to prevent. Say so rather than failing silently.
        eprintln!("[shell] asked to show the main window, but there isn't one");
        return;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    login_page::back(app);
}

/// Bring the window to the front from the page.
///
/// Called when "Sign in with Lobstack" finishes: the person approved in their
/// browser, and the app they came from is behind it. The same three steps the
/// tray's `Open` takes. Windows may refuse a background process the
/// foreground, in which case it flashes the taskbar button instead -- which is
/// still the right signal.
#[tauri::command]
fn focus_main_window(app: tauri::AppHandle) {
    show_main_window(&app);
}

/// The window's own icons, at the sizes this monitor wants, from the .exe.
///
/// Left to itself the window carries ONE icon: tauri-codegen decodes the first
/// entry of `icon.ico` into a bitmap and tao sets it as the small icon, with no
/// big one. The taskbar then scales that single bitmap to whatever it needs --
/// 24, 30, 36 or 48 pixels depending on the scale factor -- and until 0.9.1 the
/// first entry was the 16px one. That was the blurry taskbar icon.
///
/// The .exe carries the whole .ico as resource 32512 (tauri-build puts it
/// there), with every size a scale factor asks for. So both icons are loaded
/// from it at exactly `SM_CXSMICON` / `SM_CXICON` for the window's DPI.
/// `LR_SHARED` matters beyond caching: an icon loaded that way remembers its
/// resource, so the shell can go back to it for other sizes instead of
/// scaling this one. Re-applied when the window changes monitor or scale.
#[cfg(windows)]
fn apply_window_icons(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        LoadImageW, SendMessageW, ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_SHARED, SM_CXICON, SM_CXSMICON,
        WM_SETICON,
    };

    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as HWND;
    // SAFETY: plain Win32 calls on our own window and our own module. The
    // resource id is tauri-build's; a missing resource returns null, which
    // is checked, and shared icons are never destroyed by us.
    unsafe {
        let module = GetModuleHandleW(std::ptr::null());
        let dpi = match GetDpiForWindow(hwnd) {
            0 => 96,
            d => d,
        };
        for (kind, metric) in [(ICON_SMALL, SM_CXSMICON), (ICON_BIG, SM_CXICON)] {
            let px = GetSystemMetricsForDpi(metric, dpi);
            let icon = LoadImageW(module, 32512 as *const u16, IMAGE_ICON, px, px, LR_SHARED);
            if icon.is_null() {
                eprintln!("[shell] no icon resource at {px}px; keeping the default");
                continue;
            }
            SendMessageW(hwnd, WM_SETICON, kind as WPARAM, icon as LPARAM);
        }
    }
}

/// The tray's image at exactly the size the tray draws it.
///
/// The Windows tray takes one bitmap and draws it at `SM_CXSMICON`: 16 pixels
/// at 100%, 20 at 125%, 24 at 150%, 32 at 200%. Any single image is scaled at
/// every other factor, so gen-app-icons.mjs draws all four, pixel-hinted, and
/// this picks the one for the primary monitor. Raw RGBA, so the shell needs no
/// PNG decoder for it.
#[cfg(windows)]
fn apply_tray_icon(tray: &tauri::tray::TrayIcon) {
    use windows_sys::Win32::UI::HiDpi::{GetDpiForSystem, GetSystemMetricsForDpi};
    use windows_sys::Win32::UI::WindowsAndMessaging::SM_CXSMICON;

    const TRAY: [(u32, &[u8]); 4] = [
        (16, include_bytes!("../icons/tray/win-16.rgba")),
        (20, include_bytes!("../icons/tray/win-20.rgba")),
        (24, include_bytes!("../icons/tray/win-24.rgba")),
        (32, include_bytes!("../icons/tray/win-32.rgba")),
    ];
    // SAFETY: two side-effect-free queries.
    let px = unsafe { GetSystemMetricsForDpi(SM_CXSMICON, GetDpiForSystem()) }.max(16) as u32;
    // The exact size, else the smallest bigger one: shrinking a little is
    // kinder than stretching.
    let (size, rgba) = TRAY
        .iter()
        .find(|(s, _)| *s >= px)
        .copied()
        .unwrap_or(TRAY[TRAY.len() - 1]);
    let image = tauri::image::Image::new(rgba, size, size);
    if let Err(err) = tray.set_icon(Some(image)) {
        eprintln!("[shell] could not set the {size}px tray icon: {err}");
    }
}

/// Hide the window instead of closing it, so the daemon keeps running.
///
/// This is the whole tray feature from the window's side. The close button is
/// the ordinary way people put an app away, and it has to stop meaning "stop
/// my bots" -- but only while there is a tray icon to get the window back
/// from. `QUITTING` is the tray's `Quit` saying it means it.
fn close_to_tray(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let handle = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            if !QUITTING.load(Ordering::SeqCst) {
                api.prevent_close();
                let _ = handle.hide();
                login_page::hide(handle.app_handle());
            }
        }
    });
}

/// Attach a menu and a click handler to the tray icon.
///
/// The icon itself comes from `app.trayIcon` in tauri.conf.json, which Tauri
/// builds during `Builder::build` -- this only fills in the parts the config
/// cannot express. Doing it the other way round, building the icon here, would
/// give two tray icons the moment the config block stayed behind.
///
/// The menu is deliberately two items. Showing live daemon state here is the
/// obvious third, and it is not cheap: the shell has no push channel from the
/// daemon, so it would mean a timer opening a TCP connection to the daemon's
/// WebSocket port every few seconds and dropping it without ever speaking
/// HTTP -- recurring noise in the daemon's own logs to render a line that
/// `Open` answers properly in one click.
fn setup_tray(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let open = MenuItem::with_id(app, "open", "Open Lobstack", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Lobstack", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &separator, &quit])?;

    // No tray means `app.trayIcon` went missing from tauri.conf.json, or this
    // build was compiled without tauri's `tray-icon` feature. Either way the
    // window would close to nothing, so the caller leaves closing alone.
    let tray = app
        .tray_by_id("main")
        .ok_or("no tray icon with id `main`; check `app.trayIcon` in tauri.conf.json")?;

    #[cfg(windows)]
    apply_tray_icon(&tray);

    tray.set_menu(Some(menu))?;
    tray.on_menu_event(|app, event| match event.id().as_ref() {
        "open" => show_main_window(app),
        "quit" => {
            // The order matters. `exit` unwinds the event loop, which fires
            // ExitRequested, which is refused unless this is already set.
            QUITTING.store(true, Ordering::SeqCst);
            app.exit(0);
        }
        other => eprintln!("[shell] unknown tray menu item {other}"),
    });

    tray.on_tray_icon_event(|tray, event| {
        // Windows only -- macOS opens the menu on a left click and Linux emits
        // no tray events at all, so on both of those `Open` in the menu is the
        // path. This is here because on Windows double-clicking a tray icon is
        // what people try first.
        if let tauri::tray::TrayIconEvent::DoubleClick { .. } = event {
            show_main_window(tray.app_handle());
        }
    });

    Ok(())
}

/// Stop the daemon because an update is about to overwrite the files it holds
/// open. Called by the window between downloading an update and installing it.
///
/// THE BUG THIS EXISTS FOR
///
/// `tauri-plugin-updater` installs on Windows by handing the NSIS installer to
/// `ShellExecuteW` and then calling `std::process::exit(0)`
/// (plugins/updater/src/updater.rs:882). `std::process::exit` does not unwind:
/// no destructor runs, and `RunEvent::Exit` -- the one place that stopped the
/// daemon -- is never reached. So the daemon was still running when NSIS began
/// overwriting the install directory, with `better_sqlite3.node` mapped into
/// its address space, and the installer stopped on
///
///     Error opening file for writing:
///     ...\daemon\node_modules\better-sqlite3\build\Release\better_sqlite3.node
///
/// offering Abort, Retry and Ignore -- where Abort loses the update and Ignore
/// installs an app with no SQLite binding in it. No Windows update had ever
/// succeeded.
///
/// WHY A COMMAND AND NOT A HOOK
///
/// Tauri grew a hook for exactly this -- `Builder::on_cleanup_before_exit`,
/// documented as the place to "release OS resources such as child processes" --
/// and `AppHandle::cleanup_before_exit`, which the updater calls before
/// exiting, runs every plugin's copy of it. Neither exists here: on 2.11.5 that
/// method clears tray icons and resource tables and nothing else
/// (tauri-2.11.5/src/app.rs:1108), and the plugin builder offers only
/// `on_drop`, which is a destructor and so is skipped by `exit` along with
/// everything else. The hook landed after this release.
///
/// So the window does it, in the gap the JS API already has: `download()` and
/// `install()` are separate calls, and between them the update is on disk and
/// nothing has exited yet. That is the only moment where stopping the daemon
/// costs nothing -- before the download it would sit dead for the length of a
/// transfer that might still fail.
///
/// `tie_to_this_process` is the backstop underneath this and covers the paths
/// no window can reach: a crash, Task Manager, the installer's own kill. This
/// is the graceful half, and it is worth having both -- the kernel terminates
/// the daemon at some point during process teardown, and NSIS waits only for
/// `Lobstack.exe` (`Lob Bot.exe` before 0.8.0).
#[tauri::command]
fn stop_daemon_for_update(app: tauri::AppHandle) {
    eprintln!("[shell] update downloaded; stopping the daemon before the installer runs");
    stop_daemon_now(&app);
}

/// "Restart Lobstack" on the screen a failed start shows (approved design,
/// 2026-12-15): stop the background service this app started, if it is still
/// there, and start it again, exactly as a launch does.
///
/// Blocking work -- the stop waits up to three seconds and the start up to
/// twenty for the port -- so it runs off the main thread, and the window stays
/// responsive while it waits. `true` when something is listening afterwards:
/// the service this started, or one somebody else started (`pnpm dev`), which
/// `spawn_daemon` attaches to rather than fighting. The start makes a fresh
/// socket token, so the window reloads after this to read it again.
///
/// A configured remote is not ours to restart, and says so.
#[tauri::command]
async fn restart_daemon(app: tauri::AppHandle) -> Result<bool, String> {
    if remote_url(&app).is_some() {
        return Err("This app uses a workspace on another computer, so there is nothing on this one to restart.".into());
    }
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        eprintln!("[shell] restarting the daemon at the person's request");
        stop_daemon_now(&handle);
        let child = spawn_daemon(&handle);
        let started = child.is_some();
        if let Some(state) = handle.try_state::<DaemonProcess>() {
            if let Ok(mut guard) = state.0.lock() {
                *guard = child;
            }
        }
        started || port_is_open()
    })
    .await
    .map_err(|err| format!("The restart did not finish ({err})."))
}

/// Take the daemon out of state and stop it, wherever the quit came from.
///
/// Two callers, and the second is the reason this is a function rather than a
/// block inside `RunEvent::Exit`:
///
///   * `RunEvent::Exit` -- the ordinary quit.
///   * `tauri-plugin-updater`'s `on_before_exit` -- which runs after the
///     installer has been extracted and BEFORE `ShellExecuteW` launches it, so
///     the daemon is already gone by the time NSIS starts writing files.
///
/// `take()` is what makes calling it twice safe: whichever path runs first
/// leaves `None` behind, and the second finds nothing to do. On an update only
/// the first runs, because `std::process::exit(0)` never reaches
/// `RunEvent::Exit` -- which is precisely the bug.
fn stop_daemon_now(app: &tauri::AppHandle) {
    let Some(state) = app.try_state::<DaemonProcess>() else {
        return;
    };
    let Ok(mut guard) = state.0.lock() else {
        return;
    };
    if let Some(child) = guard.take() {
        stop_daemon(child);
    }
}

/// Stop the daemon the way the daemon expects to be stopped.
///
/// `Child::kill` is SIGKILL on Unix and TerminateProcess on Windows, so the
/// daemon's own shutdown -- `packages/server/src/main.ts`, registered for
/// SIGINT and SIGTERM -- never ran once. That shutdown stops the scheduler,
/// closes the WebSocket server, shuts down the orchestrator so engine sessions
/// end rather than leak, and closes the SQLite handle. Skipping it is how you
/// get a stale lock and a half-written run.
///
/// So: ask first, insist second. Three seconds is chosen to be longer than the
/// shutdown path takes and shorter than a person will wait staring at a window
/// that has already gone.
///
/// On Windows there is no SIGTERM, but there is the pipe: the daemon reads its
/// stdin until end-of-file and shuts itself down when it gets there
/// (`watchForShellExit`, main.ts). So every platform closes stdin first, and
/// Windows then waits the same three seconds before TerminateProcess. That is
/// what lets the daemon stop its own children before an update -- above all
/// the local model server (llama-server), which holds its DLLs open and is not
/// the installer's to find (lesson #1 of the local models plan). Unix gets
/// SIGTERM as well; the daemon's shutdown runs once whichever arrives first.
fn stop_daemon(mut child: Child) {
    drop(child.stdin.take());

    #[cfg(unix)]
    {
        // SAFETY: `kill(2)` with a pid this process owns and a valid signal
        // number. The child has not been reaped -- `wait` is only called below
        // -- so the pid cannot have been reused. A failure (already exited) is
        // reported in the return value, which is why it is not checked: the
        // wait loop below is the thing that decides what happens next.
        unsafe {
            libc::kill(child.id() as libc::pid_t, libc::SIGTERM);
        }
    }

    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match child.try_wait() {
            // Exited on its own: the shutdown handler ran. Done, and
            // already reaped by `try_wait`.
            Ok(Some(_)) => return,
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(50));
            }
            Ok(None) => {
                eprintln!("[shell] the daemon did not stop within 3s; killing it");
                break;
            }
            // We cannot tell whether it is still there. Make sure.
            Err(err) => {
                eprintln!("[shell] could not wait on the daemon ({err}); killing it");
                break;
            }
        }
    }

    let _ = child.kill();
    let _ = child.wait();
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
    let root = data_root()?;
    let name = data_folder::now(&root, parsed.get("dataDirName")?.as_str()?);
    Some(root.join(name).join("logs").join("startup-error.log"))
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
/// Ctrl+Alt+Esc: the desktop-control kill switch (E8.2).
///
/// A global shortcut, so it works while a bot is driving another app and this
/// window does not have focus. It tells the window, which calls the daemon's
/// `computer.stop`: every run using the computer is interrupted and every
/// further action refused until the person resumes it in Settings → Labs. The
/// window is the one place that already holds the daemon connection; a second
/// path from Rust would be a second thing to keep right.
fn kill_switch() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut, ShortcutState};
    let combo = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Escape);
    tauri_plugin_global_shortcut::Builder::new()
        .with_shortcuts([combo])
        .unwrap_or_else(|_| tauri_plugin_global_shortcut::Builder::new())
        .with_handler(move |app, shortcut, event| {
            if event.state() == ShortcutState::Pressed && shortcut == &combo {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.eval("window.dispatchEvent(new CustomEvent('lobstack:computer-stop'))");
                }
            }
        })
        .build()
}

pub fn run() {
    // Run as a log-in program's browser: write the page down and stop. Or run Copilot so that it can't open one. Before anything else is an app.
    if stand_in::alone() || stand_in::caught() {
        return;
    }
    // The first thing, so the launch time counts everything after it.
    let _ = SHELL_STARTED_MS.set(epoch_ms());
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
        /*
         * Single instance, registered first because the plugin has to claim
         * the lock before anything else in this process starts doing work.
         *
         * This closes a bug that predates the tray. `spawn_daemon` attaches to
         * an already-listening port instead of starting a second daemon, and
         * records `None` for the child -- correct for `pnpm daemon` in
         * development, wrong for a second copy of the app, which then had two
         * windows sharing one daemon that only the first window would ever
         * stop. Quitting the first took the daemon out from under the second,
         * and nothing would start another, because spawning only happens in
         * `setup`. A window that hides rather than closes makes that far more
         * likely, because "reopen the app" is what people will do.
         */
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // OS notifications and their permission prompt (UX 19). When to show one
        // is the window's call (lib/notify.ts): only while you are elsewhere.
        .plugin(tauri_plugin_notification::init())
        .plugin(kill_switch())
        .on_permission_request(|webview, kind| may_use(webview.label(), kind))
        .manage(DaemonProcess(Mutex::new(None)))
        .manage(DaemonToken(Mutex::new(None)))
        .manage(login_page::Place::default())
        .invoke_handler(tauri::generate_handler![
            daemon_info,
            remote_daemon,
            set_remote_daemon,
            clear_remote_daemon,
            update_channel,
            stop_daemon_for_update,
            restart_daemon,
            open_artifact,
            save_artifact,
            open_url,
            open_in_app,
            login_page::login_page_open,
            login_page::login_page_place,
            login_page::login_page_showing,
            login_page::login_page_close,
            focus_main_window,
            print_page,
            chrome::chrome_kind,
            chrome::window_action,
            chrome::window_is_maximized,
            chrome::window_is_fullscreen,
            chrome::quit_app,
            chrome::set_zoom,
            chrome::set_native_menu
        ])
        // The Mac menu bar's clicks (see chrome.rs). Tray items carry no
        // `menu:` prefix and are ignored here; the tray handles its own.
        .on_menu_event(|app, event| chrome::forward_menu_event(app, event.id().as_ref()))
        .setup(|app| {
            chrome::apply(app.handle());
            let child = spawn_daemon(app.handle());
            if let Some(state) = app.try_state::<DaemonProcess>() {
                if let Ok(mut guard) = state.0.lock() {
                    *guard = child;
                }
            }

            /*
             * No tray means no close-to-tray.
             *
             * Hiding a window the user has no way to bring back is worse than
             * quitting, so the two are wired together: `close_to_tray` is only
             * installed once there is a tray icon holding a working `Open`.
             * `RunEvent::ExitRequested` reads the same flag for the same
             * reason.
             */
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                apply_window_icons(&window);
                let again = window.clone();
                window.on_window_event(move |event| {
                    if let WindowEvent::ScaleFactorChanged { .. } = event {
                        apply_window_icons(&again);
                    }
                    if matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }) {
                        login_page::follow(again.app_handle());
                    }
                });
            }

            match setup_tray(app.handle()) {
                Ok(()) => close_to_tray(app.handle()),
                Err(err) => {
                    eprintln!("[shell] no tray icon ({err}); closing will quit");
                    QUITTING.store(true, Ordering::SeqCst);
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

    app.run(|app, event| match event {
        /*
         * Closing the window is not quitting.
         *
         * This used to be the whole story: the last window closed, the process
         * exited, and `RunEvent::Exit` below killed the daemon -- because a
         * background process that outlives its window is the kind of thing
         * users find in Activity Monitor a week later and never trust again.
         *
         * That reasoning still holds and the kill below still happens. What
         * changed is what counts as the window being gone. A process that
         * silently outlives its window is untrustworthy; a tray icon is not
         * silent. It is a visible, clickable statement that the app is still
         * there, with `Quit` one click away -- which is the difference between
         * a background process and a hidden one. Scheduled routines are the
         * reason it is worth making: a 7am sweep that does not run because a
         * laptop lid closed at midnight is a promise the app was not keeping.
         *
         * `code` is `Some` only for a programmatic exit -- our own `Quit`, or
         * the updater restarting the app. Those are never refused. A `None`
         * code is the user closing the last window, and that is what the tray
         * is for.
         */
        RunEvent::ExitRequested { code, api, .. }
            if code.is_none() && !QUITTING.load(Ordering::SeqCst) =>
        {
            api.prevent_exit();
        }

        /*
         * Stop the daemon we started -- and only the one we started.
         *
         * `spawn_daemon` records `None` when it attached to a daemon somebody
         * else is running (`pnpm daemon` in development). Killing that one
         * would take down a process this app does not own, so `take()` on a
         * `None` does nothing, which is exactly right.
         */
        RunEvent::Exit => stop_daemon_now(app),

        /*
         * Clicking the dock icon on macOS, with the window hidden.
         *
         * `applicationShouldHandleReopen` is the only signal for it, and
         * without this the dock icon of a running app does nothing at all --
         * the one macOS-specific way the tray change would otherwise make the
         * app feel broken rather than better.
         */
        #[cfg(target_os = "macos")]
        RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } => show_main_window(app),

        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::cell::RefCell;
    use std::collections::HashMap;

    /// A keychain in memory, with the failures a real one has.
    #[derive(Default)]
    struct MemStore {
        entries: RefCell<HashMap<(String, String), String>>,
        unavailable: bool,
        refuse_writes: bool,
        /// Answers reads of this account with something else after a write.
        garble_reads_of: Option<&'static str>,
    }

    impl KeyStore for MemStore {
        fn get(&self, service: &str, account: &str) -> Result<Option<String>, String> {
            if self.unavailable {
                return Err("no secret service".into());
            }
            let key = (service.to_string(), account.to_string());
            // Only once something was written: a store that accepts a write
            // and then returns something else.
            if self.garble_reads_of == Some(account) && self.entries.borrow().contains_key(&key) {
                return Ok(Some(KEY_C.into()));
            }
            Ok(self
                .entries
                .borrow()
                .get(&(service.to_string(), account.to_string()))
                .cloned())
        }
        fn set(&self, service: &str, account: &str, value: &str) -> Result<(), String> {
            if self.unavailable || self.refuse_writes {
                return Err("denied".into());
            }
            self.entries
                .borrow_mut()
                .insert((service.to_string(), account.to_string()), value.to_string());
            Ok(())
        }
    }

    const KEY_A: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    const KEY_B: &str = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA=";
    const KEY_C: &str = "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCA=";
    const NAME: &str = "agent-harness";

    fn with_old(old: &str) -> MemStore {
        let store = MemStore::default();
        store.entries.borrow_mut().insert(
            (NAME.into(), LEGACY_VAULT_KEY_ACCOUNT.into()),
            old.into(),
        );
        store
    }

    fn plan(store: &MemStore, minted: &mut u32) -> Vec<VaultKeyLine> {
        plan_vault_keys(store, NAME, None, &mut || {
            *minted += 1;
            Some(KEY_B.to_string())
        })
    }

    #[test]
    fn upgrade_mints_a_keychain_only_key_and_offers_the_old_one_to_rekey_from() {
        let store = with_old(KEY_A);
        let mut minted = 0;
        let keys = plan(&store, &mut minted);
        assert_eq!(minted, 1);
        assert_eq!(
            keys,
            vec![
                VaultKeyLine { key: KEY_B.into(), from: "keychain" },
                VaultKeyLine { key: KEY_A.into(), from: "keychain-legacy" },
            ]
        );
        // The new key is in the keychain and nowhere else this function knows of.
        assert_eq!(
            store.get(NAME, VAULT_KEY_ACCOUNT).unwrap().as_deref(),
            Some(KEY_B)
        );
        // And the next launch uses it rather than minting another.
        let again = plan(&store, &mut minted);
        assert_eq!(minted, 1, "a key that is regenerated strands every secret");
        assert_eq!(again[0].key, KEY_B);
    }

    #[test]
    fn a_fresh_install_gets_one_keychain_key() {
        let store = MemStore::default();
        let mut minted = 0;
        assert_eq!(
            plan(&store, &mut minted),
            vec![VaultKeyLine { key: KEY_B.into(), from: "keychain" }]
        );
    }

    #[test]
    fn no_credential_store_means_the_daemon_keeps_its_file() {
        let store = MemStore {
            unavailable: true,
            ..Default::default()
        };
        let mut minted = 0;
        assert!(plan(&store, &mut minted).is_empty());
    }

    #[test]
    fn a_key_that_does_not_read_back_is_not_used() {
        // The daemon deletes vault.key once everything is under the keychain
        // key; handing it one the keychain will not give back would lose it all.
        let mut store = with_old(KEY_A);
        store.garble_reads_of = Some(VAULT_KEY_ACCOUNT);
        let mut minted = 0;
        let keys = plan(&store, &mut minted);
        // KEY_C is what reads back, not KEY_B that was written: the new key is
        // refused, and the old one carries on as the keychain key.
        assert_eq!(minted, 1);
        assert_eq!(keys, vec![VaultKeyLine { key: KEY_A.into(), from: "keychain" }]);

        let refusing = MemStore {
            refuse_writes: true,
            ..with_old(KEY_A)
        };
        let mut minted = 0;
        assert_eq!(
            plan(&refusing, &mut minted),
            vec![VaultKeyLine { key: KEY_A.into(), from: "keychain" }]
        );
    }

    #[test]
    fn a_damaged_entry_is_neither_used_nor_overwritten() {
        let store = with_old(KEY_A);
        store.entries.borrow_mut().insert(
            (NAME.into(), VAULT_KEY_ACCOUNT.into()),
            "not-a-key".into(),
        );
        let mut minted = 0;
        let keys = plan(&store, &mut minted);
        assert_eq!(minted, 0);
        assert_eq!(keys, vec![VaultKeyLine { key: KEY_A.into(), from: "keychain" }]);
        assert_eq!(
            store.get(NAME, VAULT_KEY_ACCOUNT).unwrap().as_deref(),
            Some("not-a-key")
        );
    }

    #[test]
    fn a_key_file_under_a_previous_name_is_offered_too() {
        let store = MemStore::default();
        let keys = plan_vault_keys(&store, "renamed", Some(format!("{KEY_C}\n")), &mut || {
            Some(KEY_B.to_string())
        });
        assert_eq!(keys[1], VaultKeyLine { key: KEY_C.into(), from: "file" });
    }

    #[test]
    fn only_our_own_window_may_listen() {
        use tauri::webview::{PermissionKind, PermissionResponse};
        for kind in [PermissionKind::Microphone, PermissionKind::Camera] {
            assert!(matches!(may_use("main", kind), PermissionResponse::Allow));
            assert!(matches!(may_use(WEB_WINDOW, kind), PermissionResponse::Default));
            assert!(matches!(may_use("login", kind), PermissionResponse::Default));
        }
        assert!(matches!(may_use("main", PermissionKind::Geolocation), PermissionResponse::Default));
    }

    #[test]
    fn opens_documents_and_media_only() {
        for ok in ["report.pdf", "Chart.PNG", "a.b.csv", "song.mp3", "deck.pptx", "notes.md"] {
            assert!(openable_extension(&safe_file_name(ok)).is_some(), "{ok}");
        }
        for refused in [
            "setup.exe", "run.bat", "x.cmd", "a.ps1", "notes.command", "app.desktop", "x.jar",
            "page.html", "page.htm", "logo.svg", "budget.xlsm", "letter.docm", "deck.pptm",
            "x.app", "lib.dll", "script.sh", "shortcut.lnk", "README", "x.scr",
        ] {
            assert!(openable_extension(&safe_file_name(refused)).is_none(), "{refused}");
        }
    }

    #[test]
    fn a_name_cannot_smuggle_another_extension_or_a_path() {
        // Windows drops trailing dots and spaces after we have checked.
        assert!(openable_extension(&safe_file_name("x.exe.")).is_none());
        assert!(openable_extension(&safe_file_name("x.exe . ")).is_none());
        // An NTFS stream: report.pdf:evil.exe is not report.pdf.
        assert_eq!(safe_file_name("report.pdf:evil.exe"), "report.pdfevil.exe");
        assert!(openable_extension(&safe_file_name("report.pdf:evil.exe")).is_none());
        assert_eq!(safe_file_name("../../etc/passwd.txt"), "passwd.txt");
        assert_eq!(safe_file_name("..\\..\\x.pdf"), "x.pdf");
        assert_eq!(safe_file_name(".hidden.pdf"), "hidden.pdf");
        assert_eq!(safe_file_name("..."), "file");
    }

    #[test]
    fn writes_fresh_rather_than_through_a_link() {
        let dir = std::env::temp_dir().join(format!("lob-open-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let target = dir.join("victim.txt");
        std::fs::write(&target, b"keep").unwrap();
        let path = dir.join("out.pdf");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&target, &path).unwrap();
        write_fresh(&path, b"new").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"keep");
        assert_eq!(std::fs::read(&path).unwrap(), b"new");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_open_folder_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = open_dir().unwrap();
        let mode = std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700);
    }

    #[test]
    fn socket_token_is_256_bits_and_header_safe() {
        let a = new_socket_token().expect("randomness");
        let b = new_socket_token().expect("randomness");
        assert_eq!(a.len(), 43, "32 bytes of URL-safe base64 without padding");
        assert_ne!(a, b, "a new token every launch");
        assert!(a
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
    }

    #[test]
    fn launch_line_is_one_line_of_json() {
        let keys = [VaultKeyLine {
            key: "a2V5".into(),
            from: "keychain",
        }];
        let line = launch_line("tok", &keys);
        assert!(line.ends_with('\n'));
        assert_eq!(line.matches('\n').count(), 1);
        let parsed: serde_json::Value = serde_json::from_str(line.trim()).unwrap();
        assert_eq!(parsed["v"], 1);
        assert_eq!(parsed["token"], "tok");
        assert_eq!(parsed["vaultKeys"][0]["key"], "a2V5");
        assert_eq!(parsed["vaultKeys"][0]["from"], "keychain");
    }
}
