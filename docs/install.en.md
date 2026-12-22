# Install Baak

[Back to the README](../README.md) · [Português (Brasil)](install.pt-BR.md)

Download the installer for your system from the
[releases page](https://github.com/imrafaeldev/baak/releases). It brings
the app, the local service and the `baak` command. Rust and Node.js are not needed.

| System | File | How to install |
| --- | --- | --- |
| Debian 12+, Ubuntu 22.04+ | `BAAK_<version>_amd64.deb` | open it, or `sudo apt install ./BAAK_*.deb` |
| Fedora | `Baak-<version>-1.x86_64.rpm` | open it, or `sudo dnf install ./Baak-*.rpm` |
| Windows 10 and 11 | `BAAK_<version>_x64-setup.exe` | open it; no administrator rights needed |
| macOS 11+, Apple silicon | `BAAK_<version>_aarch64.dmg` | open it and drag Baak to Applications |
| macOS 11+, Intel | `BAAK_<version>_x64.dmg` | open it and drag Baak to Applications |

## First run

Open **Baak**. The app starts the service with a SQLite database in your home folder.
Use **Choose folder** to create a project from your code.
Then use **Connect agents…** in the tray menu to register Baak in Claude Code, Codex,
Cursor and OpenCode. To use PostgreSQL or Turso instead, run `baak wizard`.

- Closing the window leaves Baak running next to the clock.
- Baak starts with the system, minimized. Turn it off in **Start with the system**.
- **Quit** in the tray menu ends the app and the service.
- A Baak service already answering on port 7420 is reused instead of starting another.

GNOME, the default desktop on Fedora and Debian, only shows tray icons with the
*AppIndicator* extension. Without it, open Baak again to bring the window back, and use
**Quit Baak** in the menu of the app icon to end it.

## Unsigned installers

The installers do not have a paid Windows or Apple certificate yet, so the first
opening shows a warning:

- **Windows**: in the SmartScreen notice choose *More info*, then *Run anyway*.
- **macOS**: try to open Baak once, then go to *System Settings → Privacy & Security*
  and choose *Open Anyway*.

`SHA256SUMS.txt` on the release lists the hash of each file.

## Files

Data and settings are in `.local/share/baak` and `.config/baak` in your home folder, on
every system, and remain after uninstalling. Before uninstalling, `baak uninstall`
removes Baak from the agents.

## Build the installers

On the system the installer is for, with Rust, Node.js and the
[Tauri requirements](https://v2.tauri.app/start/prerequisites/):

```sh
cd apps/desktop
npm ci
npm run build
```

The files are written to `src-tauri/target/release/bundle`.
