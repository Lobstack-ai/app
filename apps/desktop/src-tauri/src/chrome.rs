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

/// Make the window frameless where the UI draws the title bar. Called from
/// `setup`, before the first frame anyone looks at for long.
pub fn apply(app: &AppHandle) {
    #[cfg(target_os = "windows")]
    if let Some(window) = app.get_webview_window("main") {
        if let Err(err) = window.set_decorations(false) {
            eprintln!("[shell] could not remove the title bar: {err}");
            return;
        }
        // Frameless windows lose the system shadow (and with it the visible
        // edge on a light desktop) unless it is asked for back.
        let _ = window.set_shadow(true);
    }
    #[cfg(not(target_os = "windows"))]
    let _ = app;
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
            let full = window.is_fullscreen().map_err(|e| e.to_string())?;
            window.set_fullscreen(!full).map_err(|e| e.to_string())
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
    fn only_windows_draws_its_own_buttons() {
        let k = chrome_kind();
        assert!(["custom", "framed", "native"].contains(&k));
        #[cfg(target_os = "linux")]
        assert_eq!(k, "framed");
    }
}
