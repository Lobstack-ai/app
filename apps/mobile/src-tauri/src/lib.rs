//! Lobstack for iPhone: a window around the phone screens in `packages/ui`
//! (`phone.html`), and nothing else yet.
//!
//! No sidecar, tray, single-instance or updater: the phone runs no daemon and
//! the App Store does the updating. The Secure Enclave plugin, SQLite and push
//! come in later PRs (the Phase 2 iPhone spec, N2, N3 and N5).

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running Lobstack");
}
