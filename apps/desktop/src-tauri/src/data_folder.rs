//! Lobstack's own folder, and its move to the name people know.
//!
//! The same rules as packages/server/src/dataFolder.ts, which says why: one
//! rename or nothing, the old name left behind as a link, and the old folder
//! used as it is when it can't be moved. Here because the app looks in the
//! folder before it starts the daemon.

use std::path::Path;

/// What it was called until 0.13.
pub const OLD_NAME: &str = "agent-harness";

pub trait Moves {
    fn rename(&self, from: &Path, to: &Path) -> std::io::Result<()>;
    fn link(&self, to: &Path, at: &Path) -> std::io::Result<()>;
}

pub struct Disk;

impl Moves for Disk {
    fn rename(&self, from: &Path, to: &Path) -> std::io::Result<()> {
        std::fs::rename(from, to)
    }

    #[cfg(unix)]
    fn link(&self, to: &Path, at: &Path) -> std::io::Result<()> {
        std::os::unix::fs::symlink(to, at)
    }

    /// A junction, which unlike a symbolic link needs no administrator. Hidden,
    /// because it is there for programs and not for people.
    #[cfg(windows)]
    fn link(&self, to: &Path, at: &Path) -> std::io::Result<()> {
        use std::os::windows::{ffi::OsStrExt, process::CommandExt};
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let done = std::process::Command::new("cmd")
            .raw_arg(format!(
                "/d /c mklink /J \"{}\" \"{}\"",
                at.display(),
                to.display()
            ))
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .status()?;
        if !done.success() || !at.join(".").exists() {
            return Err(std::io::Error::other("the link was not made"));
        }
        let wide: Vec<u16> = at.as_os_str().encode_wide().chain(Some(0)).collect();
        // SAFETY: a null-terminated path that outlives the call. If it can't be hidden, it is only seen.
        unsafe {
            windows_sys::Win32::Storage::FileSystem::SetFileAttributesW(
                wide.as_ptr(),
                windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_HIDDEN,
            );
        }
        Ok(())
    }
}

/// A folder of its own, not a link to one.
fn real(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink())
}

/// More in it than the logs and the window's place, which are written before
/// anything else is known.
fn used(path: &Path) -> bool {
    std::fs::read_dir(path).is_ok_and(|mut files| {
        files.any(|f| f.is_ok_and(|f| f.file_name() != "logs" && f.file_name() != "window.json"))
    })
}

/// The name in use now, without changing anything.
pub fn now(root: &Path, name: &str) -> String {
    let old = name != OLD_NAME && !used(&root.join(name)) && real(&root.join(OLD_NAME));
    if old { OLD_NAME } else { name }.to_string()
}

/// Move it if it hasn't been, and say which name to use.
pub fn settle(root: &Path, name: &str, moves: &dyn Moves) -> String {
    if now(root, name) == name {
        return name.to_string();
    }
    let (from, to) = (root.join(OLD_NAME), root.join(name));
    // What an unlucky start left there: logs, and nothing else.
    let cleared = !real(&to) || std::fs::remove_dir_all(&to).is_ok();
    if let Err(err) = cleared
        .then_some(())
        .ok_or_else(|| std::io::Error::other("the new folder is in the way"))
        .and_then(|()| moves.rename(&from, &to))
    {
        eprintln!("[shell] the data folder keeps its old name for now ({err})");
        return OLD_NAME.to_string();
    }
    if let Err(err) = moves.link(&to, &from) {
        eprintln!("[shell] the old name could not be linked ({err})");
        if moves.rename(&to, &from).is_ok() {
            return OLD_NAME.to_string();
        }
    }
    name.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    const NAME: &str = "LobstackOS";

    fn root(test: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("lob-folder-{test}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn old(root: &Path) {
        fs::create_dir_all(root.join(OLD_NAME).join("workspaces")).unwrap();
        fs::write(root.join(OLD_NAME).join("vault.json"), "secret").unwrap();
    }

    #[test]
    fn a_new_computer_gets_the_new_name_and_nothing_is_made() {
        let r = root("new");
        assert_eq!(settle(&r, NAME, &Disk), NAME);
        assert!(!r.join(NAME).exists());
    }

    #[test]
    fn it_moves_whole_and_the_old_name_still_leads_there() {
        let r = root("whole");
        old(&r);
        fs::create_dir_all(r.join(NAME).join("logs")).unwrap();
        assert_eq!(now(&r, NAME), OLD_NAME);
        assert_eq!(settle(&r, NAME, &Disk), NAME);
        assert_eq!(fs::read_to_string(r.join(NAME).join("vault.json")).unwrap(), "secret");
        assert!(!real(&r.join(OLD_NAME)));
        fs::write(r.join(OLD_NAME).join("later.txt"), "an old path").unwrap();
        assert_eq!(fs::read_to_string(r.join(NAME).join("later.txt")).unwrap(), "an old path");
        assert_eq!(settle(&r, NAME, &Disk), NAME);
    }

    struct Stuck {
        renames: bool,
    }
    impl Moves for Stuck {
        fn rename(&self, from: &Path, to: &Path) -> std::io::Result<()> {
            if self.renames { fs::rename(from, to) } else { Err(std::io::Error::other("in use")) }
        }
        fn link(&self, _: &Path, _: &Path) -> std::io::Result<()> {
            Err(std::io::Error::other("no links here"))
        }
    }

    #[test]
    fn it_stays_or_goes_back_when_it_cannot_be_done_whole() {
        for renames in [false, true] {
            let r = root(if renames { "back" } else { "stays" });
            old(&r);
            assert_eq!(settle(&r, NAME, &Stuck { renames }), OLD_NAME);
            assert!(r.join(OLD_NAME).join("vault.json").exists());
            assert!(!r.join(NAME).exists());
        }
    }

    #[test]
    fn a_folder_in_use_is_never_replaced() {
        let r = root("used");
        old(&r);
        fs::create_dir_all(r.join(NAME).join("workspaces")).unwrap();
        assert_eq!(settle(&r, NAME, &Disk), NAME);
        assert!(r.join(OLD_NAME).join("vault.json").exists());
        assert!(!r.join(NAME).join("vault.json").exists());
    }
}
