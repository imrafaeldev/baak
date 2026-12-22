//! The few places where the operating systems differ: home directory, background processes, executables and paths.

use std::path::{Path, PathBuf};
use std::process::Command;

/// The person's home directory (`HOME`; the user profile on Windows).
pub fn home_dir() -> Option<PathBuf> {
    std::env::home_dir().filter(|p| !p.as_os_str().is_empty())
}

/// Makes `command` outlive this process and never open a console window.
pub fn detach(command: &mut Command) -> &mut Command {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW);
    }
    command
}

/// `dir/name` when it can be executed; on Windows also with the usual extensions (npm installs `.cmd` shims).
pub fn executable_in(dir: &Path, name: &str) -> Option<PathBuf> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let candidate = dir.join(name);
        std::fs::metadata(&candidate)
            .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
            .then_some(candidate)
    }
    #[cfg(not(unix))]
    {
        ["exe", "cmd", "bat"]
            .iter()
            .map(|ext| dir.join(format!("{name}.{ext}")))
            .find(|candidate| candidate.is_file())
    }
}

/// `path` without the `\\?\` prefix `canonicalize` adds on Windows, which other programs do not accept.
pub fn plain_path(path: &Path) -> PathBuf {
    match path.to_str().and_then(|p| p.strip_prefix(r"\\?\")) {
        Some(rest) if !rest.starts_with("UNC") => PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

/// The web app an installer puts next to this executable: `web` beside it on Windows, the bundle resources on
/// macOS and `../lib/Baak/web` on Linux.
pub fn packaged_web_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?.canonicalize().ok()?;
    web_dir_near(exe.parent()?)
}

fn web_dir_near(dir: &Path) -> Option<PathBuf> {
    ["web", "../Resources/web", "../lib/Baak/web"]
        .iter()
        .map(|relative| dir.join(relative))
        .find(|web| web.join("index.html").is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verbatim_prefix_is_removed_only_from_drive_paths() {
        assert_eq!(
            plain_path(Path::new(r"\\?\C:\Baak\baak.exe")),
            PathBuf::from(r"C:\Baak\baak.exe")
        );
        let share = Path::new(r"\\?\UNC\server\share");
        assert_eq!(plain_path(share), share);
        assert_eq!(plain_path(Path::new("/usr/bin/baak")), Path::new("/usr/bin/baak"));
    }

    #[test]
    fn packaged_web_app_is_found_in_each_layout() {
        let root = std::env::temp_dir().join(format!("baak-platform-{}", std::process::id()));
        for (bin, web) in [
            ("win", "win/web"),
            ("mac/MacOS", "mac/Resources/web"),
            ("linux/bin", "linux/lib/Baak/web"),
        ] {
            let bin = root.join(bin);
            std::fs::create_dir_all(&bin).unwrap();
            assert!(web_dir_near(&bin).is_none());
            std::fs::create_dir_all(root.join(web)).unwrap();
            std::fs::write(root.join(web).join("index.html"), "").unwrap();
            assert!(web_dir_near(&bin).is_some());
        }
        std::fs::remove_dir_all(&root).unwrap();
    }
}
