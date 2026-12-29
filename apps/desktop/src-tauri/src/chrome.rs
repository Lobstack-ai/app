//! Window chrome: the menu bar and the window buttons (2026-10-01).
//!
//! Brandon asked for the top of the window to work like Antigravity's: menus
//! (Lobstack, File, Edit, View, Go, Window, Help) where the Lobstack logo and
//! wordmark were. The menu model lives in the UI (`packages/ui/src/lib/menu.ts`)
//! so there is one list, and each platform shows it the way its users expect:
//!
//! - Windows: the window is frameless and the UI draws the title bar -- menus,
//!   a drag region, minimise / maximise / close. Close still hides to the tray.
//! - Linux: the system frame stays. Undecorated GTK windows lose their resize
//!   edges on several window managers, which is a worse trade than a second
//!   bar. The UI draws the menus under the frame.
//! - macOS: the system frame and the real menu bar at the top of the screen,
//!   built here from the UI's model by `set_native_menu`. Edit is the system's
//!   own (copy and paste depend on it), and so are Hide and Quit.

use std::sync::atomic::Ordering;

use serde::Deserialize;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};

use crate::QUITTING;

/// Which furniture the UI should draw. See `ChromeKind` in lib/platform.ts.
#[tauri::command]
pub fn chrome_kind() -> &'static str {
    if cfg!(target_os = "windows") {
        "custom"
    } else if cfg!(target_os = "macos") {
        "native"
    } else {
        "framed"
    }
}

/// Make the window frameless where the UI draws the title bar, and open it
/// over the whole screen. Called from
/// `setup`, before the first frame anyone looks at for long.
pub fn apply(app: &AppHandle) {
    #[cfg(target_os = "windows")]
    if let Some(window) = app.get_webview_window("main") {
        if let Err(err) = window.set_decorations(false) {
            eprintln!("[shell] could not remove the title bar: {err}");
        } else {
            // Frameless windows lose the system shadow (and with it the visible
            // edge on a light desktop) unless it is asked for back.
            let _ = window.set_shadow(true);
        }
    }
    open_full(app);
}

/// Where "leave full screen" is remembered, beside the workspace's own files.
fn window_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    Some(crate::data_root()?.join(crate::data_dir_name(app)).join("window.json"))
}

/// Full screen unless the person left it that way last time. Anything that
/// cannot be read counts as never having chosen.
fn opens_full(saved: Option<&str>) -> bool {
    saved
        .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
        .and_then(|v| v.get("fullScreen")?.as_bool())
        .unwrap_or(true)
}

/// LobstackOS opens over the whole screen, before its first frame, so the
/// setup, the lock screen and the desktop are all there from the start.
fn open_full(app: &AppHandle) {
    let saved = window_file(app).and_then(|p| std::fs::read_to_string(p).ok());
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let full = opens_full(saved.as_deref());
    /* On Windows it is one or the other: see `set_full`. */
    let mut done = Ok(());
    if !full || !cfg!(target_os = "windows") {
        done = window.maximize();
    }
    if full {
        done = set_full(&window, true);
    }
    if let Err(err) = done {
        eprintln!("[shell] could not open over the screen: {err}");
    }
}

fn set_full(window: &WebviewWindow, on: bool) -> tauri::Result<()> {
    /*
     * A frameless window that can be resized has an invisible strip along its
     * edges to drag (tauri-runtime-wry, undecorated_resizing.rs). It goes away
     * when the window is maximised but not when it is full screen, where it
     * would sit over the menu bar and swallow the presses at the very top.
     */
    #[cfg(target_os = "windows")]
    if on {
        window.set_resizable(false)?;
        /*
         * Windows keeps a maximised frameless window's contents clear of the
         * taskbar, and goes on doing it when the same window is full screen:
         * the window covers the screen and a blank band is left along the
         * bottom (tao, WM_NCCALCSIZE). So it is one or the other.
         */
        if window.is_maximized()? {
            window.unmaximize()?;
        }
    }
    let done = window.set_fullscreen(on);
    #[cfg(target_os = "windows")]
    if !on || done.is_err() {
        window.set_resizable(true)?;
    }
    /* Out of full screen it fills what the taskbar leaves, as it always has. */
    #[cfg(target_os = "windows")]
    if !on && done.is_ok() {
        window.maximize()?;
    }
    done
}

/// The three window buttons the frameless window draws for itself.
#[tauri::command]
pub fn window_action(window: WebviewWindow, action: String) -> Result<(), String> {
    match action.as_str() {
        "minimize" => window.minimize().map_err(|e| e.to_string()),
        "toggle_maximize" => {
            let max = window.is_maximized().map_err(|e| e.to_string())?;
            if max { window.unmaximize() } else { window.maximize() }.map_err(|e| e.to_string())
        }
        // LobstackOS over the whole screen, taskbar and all, and back.
        "toggle_fullscreen" => {
            let full = !window.is_fullscreen().map_err(|e| e.to_string())?;
            set_full(&window, full).map_err(|e| e.to_string())?;
            if let Some(path) = window_file(window.app_handle()) {
                if let Some(dir) = path.parent() {
                    let _ = std::fs::create_dir_all(dir);
                }
                if let Err(err) = std::fs::write(&path, serde_json::json!({ "fullScreen": full }).to_string()) {
                    eprintln!("[shell] could not remember full screen: {err}");
                }
            }
            Ok(())
        }
        // `close` raises CloseRequested, which `close_to_tray` turns into a
        // hide -- the same thing the system's own close button did.
        "close" => window.close().map_err(|e| e.to_string()),
        other => Err(format!("unknown window action {other}")),
    }
}

#[tauri::command]
pub fn window_is_maximized(window: WebviewWindow) -> bool {
    window.is_maximized().unwrap_or(false)
}

#[tauri::command]
pub fn window_is_fullscreen(window: WebviewWindow) -> bool {
    window.is_fullscreen().unwrap_or(false)
}

/// Lobstack → Quit Lobstack. Closing only hides to the tray; this stops the
/// bots and leaves, exactly like the tray's own Quit.
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    QUITTING.store(true, Ordering::SeqCst);
    app.exit(0);
}

/// View → Zoom In / Zoom Out / Actual Size. The whole webview scales.
#[tauri::command]
pub fn set_zoom(window: WebviewWindow, scale: f64) -> Result<(), String> {
    if !(0.25..=4.0).contains(&scale) {
        return Err(format!("zoom {scale} is out of range"));
    }
    window.set_zoom(scale).map_err(|e| e.to_string())
}

/* ------------------------------------------------------------------ */
/* The Mac menu bar, from the UI's model                               */
/* ------------------------------------------------------------------ */

#[derive(Deserialize)]
pub struct NativeMenu {
    label: String,
    items: Vec<NativeItem>,
}

/// `MenuItemSpec` in lib/menu.ts. Fields the menu bar does not use there
/// (a note, the ↗ for external links) are ignored here.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum NativeItem {
    Item {
        id: String,
        label: String,
        accel: Option<String>,
        enabled: Option<bool>,
        checked: Option<bool>,
    },
    Sep,
    Sub {
        label: String,
        items: Vec<NativeItem>,
    },
    Role {
        role: String,
        label: String,
    },
}

/// Ids go out prefixed, so a tray item (`open`, `quit`) can never be mistaken
/// for a menu command on the way back.
const PREFIX: &str = "menu:";

/// "Mod+," → "CmdOrCtrl+,", Tauri's spelling. A backquote and a backslash
/// are spelled by their key names, the form Tauri's accelerator parser is sure
/// to read.
fn accel(a: &str) -> String {
    a.replace("Mod", "CmdOrCtrl").replace('`', "Backquote").replace('\\', "Backslash")
}

fn fill<R: Runtime>(app: &AppHandle<R>, menu: &Submenu<R>, items: &[NativeItem]) -> tauri::Result<()> {
    for item in items {
        match item {
            NativeItem::Item { id, label, accel: a, enabled, checked } => {
                let id = format!("{PREFIX}{id}");
                let enabled = enabled.unwrap_or(true);
                let a = a.as_deref().map(accel);
                if let Some(checked) = checked {
                    let it = CheckMenuItem::with_id(app, id, label, enabled, *checked, a.as_deref())?;
                    menu.append(&it)?;
                } else {
                    let it = MenuItem::with_id(app, id, label, enabled, a.as_deref())?;
                    menu.append(&it)?;
                }
            }
            NativeItem::Sep => menu.append(&PredefinedMenuItem::separator(app)?)?,
            NativeItem::Sub { label, items } => {
                let sub = Submenu::new(app, label, true)?;
                fill(app, &sub, items)?;
                menu.append(&sub)?;
            }
            NativeItem::Role { role, label } => {
                let text = Some(label.as_str());
                let it = match role.as_str() {
                    "undo" => PredefinedMenuItem::undo(app, text)?,
                    "redo" => PredefinedMenuItem::redo(app, text)?,
                    "cut" => PredefinedMenuItem::cut(app, text)?,
                    "copy" => PredefinedMenuItem::copy(app, text)?,
                    "paste" => PredefinedMenuItem::paste(app, text)?,
                    "selectAll" => PredefinedMenuItem::select_all(app, text)?,
                    "minimize" => PredefinedMenuItem::minimize(app, text)?,
                    "zoom" => PredefinedMenuItem::maximize(app, text)?,
                    "hide" => PredefinedMenuItem::hide(app, text)?,
                    "hideOthers" => PredefinedMenuItem::hide_others(app, text)?,
                    "showAll" => PredefinedMenuItem::show_all(app, text)?,
                    "quit" => PredefinedMenuItem::quit(app, text)?,
                    other => {
                        eprintln!("[shell] unknown menu role {other}");
                        continue;
                    }
                };
                menu.append(&it)?;
            }
        }
    }
    Ok(())
}

pub fn build_menu<R: Runtime>(app: &AppHandle<R>, menus: &[NativeMenu]) -> tauri::Result<Menu<R>> {
    let bar = Menu::new(app)?;
    for m in menus {
        let sub = Submenu::new(app, &m.label, true)?;
        fill(app, &sub, &m.items)?;
        bar.append(&sub)?;
    }
    Ok(bar)
}

/// The UI hands over its model; on a Mac it becomes the menu bar. Elsewhere
/// the UI draws the menus itself and this does nothing.
#[tauri::command]
pub fn set_native_menu(app: AppHandle, menus: Vec<NativeMenu>) -> Result<(), String> {
    if !cfg!(target_os = "macos") {
        return Ok(());
    }
    let bar = build_menu(&app, &menus).map_err(|e| e.to_string())?;
    app.set_menu(bar).map(|_| ()).map_err(|e| e.to_string())
}

/// A native menu item was chosen: run it in the UI, which owns what it does.
pub fn forward_menu_event<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let Some(cmd) = id.strip_prefix(PREFIX) else {
        return;
    };
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let arg = serde_json::to_string(cmd).unwrap_or_else(|_| "\"\"".into());
    let _ = window.eval(format!("window.__lobstackMenu && window.__lobstackMenu({arg})"));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_ui_model() {
        let json = r#"[{"id":"file","label":"File","items":[
            {"kind":"item","id":"file.newBot","label":"New Agent…","accel":"Mod+Shift+N"},
            {"kind":"sep"},
            {"kind":"sub","label":"Switch Workspace","items":[
              {"kind":"item","id":"file.workspace.w1","label":"Acme","checked":true,"note":"ignored"}]},
            {"kind":"role","role":"copy","label":"Copy","accel":"Mod+C"}]}]"#;
        let menus: Vec<NativeMenu> = serde_json::from_str(json).expect("parses");
        assert_eq!(menus.len(), 1);
        assert_eq!(menus[0].label, "File");
        assert_eq!(menus[0].items.len(), 4);
        assert!(matches!(&menus[0].items[2], NativeItem::Sub { items, .. } if items.len() == 1));
    }

    #[test]
    fn spells_accelerators_the_way_tauri_reads_them() {
        assert_eq!(accel("Mod+Shift+Z"), "CmdOrCtrl+Shift+Z");
        assert_eq!(accel("Mod+,"), "CmdOrCtrl+,");
        assert_eq!(accel("Ctrl+`"), "Ctrl+Backquote");
        assert_eq!(accel("Mod+\\"), "CmdOrCtrl+Backslash");
        // File › New Conversation and New Agent (UX 11).
        assert_eq!(accel("Mod+N"), "CmdOrCtrl+N");
        assert_eq!(accel("Mod+Shift+N"), "CmdOrCtrl+Shift+N");
    }

    /// The File menu's ⌘N and ⇧⌘N, as the UI sends them, reach the Mac menu
    /// bar as accelerators on their items (UX 11).
    #[test]
    fn file_menu_carries_new_conversation_and_new_agent_keys() {
        let json = r#"[{"id":"file","label":"File","items":[
            {"kind":"item","id":"file.newThread","label":"New Conversation","accel":"Mod+N"},
            {"kind":"item","id":"file.newBot","label":"New Agent…","accel":"Mod+Shift+N"}]}]"#;
        let menus: Vec<NativeMenu> = serde_json::from_str(json).expect("parses");
        let keys: Vec<(String, String)> = menus[0]
            .items
            .iter()
            .filter_map(|i| match i {
                NativeItem::Item { id, accel: Some(a), .. } => Some((id.clone(), accel(a))),
                _ => None,
            })
            .collect();
        assert_eq!(
            keys,
            vec![
                ("file.newThread".to_string(), "CmdOrCtrl+N".to_string()),
                ("file.newBot".to_string(), "CmdOrCtrl+Shift+N".to_string()),
            ]
        );
    }

    #[test]
    fn opens_full_screen_unless_it_was_left() {
        assert!(opens_full(None));
        assert!(opens_full(Some("not json")));
        assert!(opens_full(Some("{}")));
        assert!(opens_full(Some(r#"{"fullScreen":true}"#)));
        assert!(!opens_full(Some(r#"{"fullScreen":false}"#)));
    }

    #[test]
    fn only_windows_draws_its_own_buttons() {
        let k = chrome_kind();
        assert!(["custom", "framed", "native"].contains(&k));
        #[cfg(target_os = "linux")]
        assert_eq!(k, "framed");
    }
}
