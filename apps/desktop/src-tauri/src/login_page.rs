//! A company's own log-in page, shown inside LobstackOS (2026-12-28).
//!
//! Brandon: "it needs to open browser within LobstackOS for user to login."
//! Connecting a plan opened the page in another program or, for ChatGPT and
//! OpenRouter, nowhere at all.
//!
//! It is a web view of its own, laid exactly over the empty frame the Connect
//! sheet draws and kept there as the window moves. What the person types goes
//! from the system's web view to the company; nothing here reads it:
//!
//! - No command answers to it. `capabilities/default.json` names the `main`
//!   window only, so a page here can call nothing in the app.
//! - No script of ours runs in it.
//! - It is private: its cookies are gone when it closes.
//! - It opens https, and this computer's own address over http, because that
//!   is where a program waits for the log in to come back. Never the daemon.
//! - The window learns one thing about it, which site is showing, so the
//!   sheet can say so honestly.

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{Manager, PhysicalPosition, PhysicalSize, Url, WebviewWindow};

const LABEL: &str = "login";

/// Where the frame is, in the page's own pixels, and how wide the page is in
/// them: that ratio carries the display's scale and the app's zoom at once.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
pub struct Area {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    view: f64,
}

/// `None` while there is no page, or while something covers the frame.
#[derive(Default)]
pub struct Place(Mutex<Option<Area>>);

#[derive(Serialize)]
pub struct Showing {
    open: bool,
    host: Option<String>,
    secure: bool,
}

/// A frame in the page, as a rectangle inside the window in real pixels.
fn inside(area: Area, inner_width: u32) -> Option<(i32, i32, u32, u32)> {
    let all = [area.x, area.y, area.width, area.height, area.view];
    if all.iter().any(|n| !n.is_finite()) || area.view < 1.0 || area.width < 1.0 || area.height < 1.0 {
        return None;
    }
    let k = f64::from(inner_width) / area.view;
    Some((
        (area.x * k).round() as i32,
        (area.y * k).round() as i32,
        (area.width * k).round() as u32,
        (area.height * k).round() as u32,
    ))
}

/// Which addresses this page may go to.
fn may_open(url: &Url) -> bool {
    match url.scheme() {
        "https" => true,
        "about" => true,
        "http" => {
            matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
                && url.port_or_known_default() != Some(super::DAEMON_PORT)
        }
        _ => false,
    }
}

fn put(main: &WebviewWindow, page: &WebviewWindow, area: Area) {
    let (Ok(at), Ok(size)) = (main.inner_position(), main.inner_size()) else {
        return;
    };
    let Some((x, y, width, height)) = inside(area, size.width) else {
        return;
    };
    let _ = page.set_size(PhysicalSize::new(width, height));
    let _ = page.set_position(PhysicalPosition::new(at.x + x, at.y + y));
}

/// The window moved or changed size: the page goes with it.
pub fn follow(app: &tauri::AppHandle) {
    let area = app.state::<Place>().0.lock().ok().and_then(|p| *p);
    if let (Some(area), Some(main), Some(page)) = (area, app.get_webview_window("main"), app.get_webview_window(LABEL)) {
        put(&main, &page, area);
    }
}

/// The window was put away: a page of its own must not stay on the screen.
pub fn hide(app: &tauri::AppHandle) {
    if let Some(page) = app.get_webview_window(LABEL) {
        let _ = page.hide();
    }
}

/// And it is back.
pub fn back(app: &tauri::AppHandle) {
    let there = app.state::<Place>().0.lock().map(|p| p.is_some()).unwrap_or(false);
    if let (true, Some(page)) = (there, app.get_webview_window(LABEL)) {
        follow(app);
        let _ = page.show();
    }
}

#[tauri::command]
pub async fn login_page_open(app: tauri::AppHandle, url: String, area: Area) -> Result<(), String> {
    let target = super::web_url(&url)?;
    if target.scheme() != "https" {
        return Err("a log-in page is always https".into());
    }
    let main = app.get_webview_window("main").ok_or("there is no window")?;
    if let Some(old) = app.get_webview_window(LABEL) {
        let _ = old.destroy();
        // The label is free once the event loop has let go of it.
        for _ in 0..40 {
            if app.get_webview_window(LABEL).is_none() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
    }
    let page = tauri::WebviewWindowBuilder::new(&app, LABEL, tauri::WebviewUrl::External(target))
        .title("Log In")
        .decorations(false)
        // GTK gives a window that can't be resized its own size, whatever it is told to be.
        .resizable(cfg!(target_os = "linux"))
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .shadow(false)
        .visible(false)
        .incognito(true)
        .parent(&main)
        .map_err(|e| format!("could not open the page: {e}"))?
        .on_navigation(may_open)
        /* "Continue with Google" is often a small window that has to be able to answer the page that opened it. */
        .on_new_window(|url, _| {
            if may_open(&url) {
                tauri::webview::NewWindowResponse::Allow
            } else {
                tauri::webview::NewWindowResponse::Deny
            }
        })
        .build()
        .map_err(|e| format!("could not open the page: {e}"))?;
    if let Ok(mut p) = app.state::<Place>().0.lock() {
        *p = Some(area);
    }
    put(&main, &page, area);
    let _ = page.show();
    put(&main, &page, area);
    let _ = page.set_focus();
    Ok(())
}

/// Move it with its frame. No area: something is over the frame, so it hides.
#[tauri::command]
pub async fn login_page_place(app: tauri::AppHandle, area: Option<Area>) {
    let was = {
        let state = app.state::<Place>();
        let Ok(mut p) = state.0.lock() else { return };
        std::mem::replace(&mut *p, area)
    };
    let Some(page) = app.get_webview_window(LABEL) else {
        return;
    };
    if area.is_none() {
        let _ = page.hide();
        return;
    }
    follow(&app);
    if was.is_none() {
        let _ = page.show();
    }
}

#[tauri::command]
pub async fn login_page_showing(app: tauri::AppHandle) -> Showing {
    let url = app.get_webview_window(LABEL).and_then(|p| p.url().ok());
    Showing {
        open: url.is_some(),
        secure: url.as_ref().is_some_and(|u| u.scheme() == "https"),
        host: url.and_then(|u| u.host_str().map(str::to_string)),
    }
}

#[tauri::command]
pub async fn login_page_close(app: tauri::AppHandle) {
    if let Ok(mut p) = app.state::<Place>().0.lock() {
        *p = None;
    }
    if let Some(page) = app.get_webview_window(LABEL) {
        let _ = page.destroy();
    }
}

/// The environment variable that says "you are being run as the browser".
const CATCH: &str = "LOBSTACK_PAGE_FILE";

/// Claude Code opens its log-in page with whatever `BROWSER` names, one
/// program and no arguments. On Windows that has to be an .exe, so it is this
/// one: run that way it writes the address down for the daemon that is
/// waiting for it (runtime/src/loginPage.ts), and is over before it is an app.
pub fn caught() -> bool {
    let Some(file) = std::env::var_os(CATCH) else {
        return false;
    };
    let page = std::env::args()
        .skip(1)
        .map(|a| a.trim_matches('"').to_string())
        .find(|a| a.starts_with("https://"));
    if let Some(page) = page {
        // Only ever a file the daemon made for this.
        if let Ok(mut f) = std::fs::OpenOptions::new().write(true).truncate(true).open(file) {
            use std::io::Write as _;
            let _ = f.write_all(page.as_bytes());
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        s.parse().unwrap()
    }

    #[test]
    fn it_goes_to_the_company_and_back_to_the_program_waiting_here() {
        for ok in ["https://auth.openai.com/log-in", "http://localhost:1455/auth/callback?code=x", "http://127.0.0.1:40959/callback", "about:blank"] {
            assert!(may_open(&url(ok)), "{ok}");
        }
        for no in ["http://example.com/", "file:///etc/passwd", "http://127.0.0.1:8787/", "http://tauri.localhost/", "ms-settings:privacy", "data:text/html,x"] {
            assert!(!may_open(&url(no)), "{no}");
        }
    }

    #[test]
    fn the_frame_is_scaled_by_the_display_and_the_zoom_together() {
        let area = Area { x: 100.0, y: 50.0, width: 400.0, height: 300.0, view: 1000.0 };
        assert_eq!(inside(area, 1000), Some((100, 50, 400, 300)));
        assert_eq!(inside(area, 1500), Some((150, 75, 600, 450)));
        assert_eq!(inside(Area { width: 0.0, ..area }, 1000), None);
        assert_eq!(inside(Area { x: f64::NAN, ..area }, 1000), None);
    }
}
