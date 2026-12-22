//! Baak desktop app: a window over the local server, which goes on in the background with a tray icon.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod server;

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use server::{Event, Server};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent, Wry};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

/// Started with the system: only the tray icon shows.
const MINIMIZED: &str = "--minimized";
const QUIT: &str = "--quit";
/// Link of the viewer that opens the folder picker (apps/web/src/views/home/ProjectsView.tsx).
const ADD_FOLDER: &str = "/desktop/add-folder";

struct Texts {
    open: &'static str,
    browser: &'static str,
    folder: &'static str,
    folder_failed: &'static str,
    agents: &'static str,
    autostart: &'static str,
    quit: &'static str,
    failed: &'static str,
    confirm: &'static str,
    connect: &'static str,
    cancel: &'static str,
    connected: &'static str,
    not_connected: &'static str,
}

const PT: Texts = Texts {
    open: "Abrir o Baak",
    browser: "Abrir no navegador",
    folder: "Adicionar pasta…",
    folder_failed: "Não foi possível adicionar a pasta.",
    agents: "Conectar agentes…",
    autostart: "Iniciar com o sistema",
    quit: "Encerrar",
    failed: "O serviço do Baak não iniciou. Uma nova tentativa será feita em instantes.\nDetalhes em:",
    confirm: "O Baak vai se registrar como servidor MCP nos agentes encontrados neste computador (Claude Code, Codex, Cursor e OpenCode), com a skill e os hooks de sessão. Os arquivos alterados ganham uma cópia de segurança.",
    connect: "Conectar",
    cancel: "Cancelar",
    connected: "Agentes conectados. Reinicie as sessões abertas para usar o Baak.",
    not_connected: "Não foi possível conectar os agentes.",
};

const EN: Texts = Texts {
    open: "Open Baak",
    browser: "Open in browser",
    folder: "Add folder…",
    folder_failed: "The folder could not be added.",
    agents: "Connect agents…",
    autostart: "Start with the system",
    quit: "Quit",
    failed: "The Baak service did not start. It will be tried again shortly.\nDetails in:",
    confirm: "Baak will register itself as an MCP server in the agents found on this computer (Claude Code, Codex, Cursor and OpenCode), with its skill and session hooks. Changed files get a backup copy.",
    connect: "Connect",
    cancel: "Cancel",
    connected: "Agents connected. Restart open sessions to use Baak.",
    not_connected: "The agents could not be connected.",
};

struct Items {
    open: MenuItem<Wry>,
    browser: MenuItem<Wry>,
    folder: MenuItem<Wry>,
    agents: MenuItem<Wry>,
    autostart: CheckMenuItem<Wry>,
    quit: MenuItem<Wry>,
}

struct State {
    server: Arc<Server>,
    english: AtomicBool,
    address: std::sync::Mutex<Option<String>>,
}

impl State {
    fn texts(&self) -> &'static Texts {
        if self.english.load(Ordering::Relaxed) { &EN } else { &PT }
    }
}

fn main() {
    // NVIDIA's driver and WebKitGTK disagree on Wayland's explicit sync ("no acquire point is set"): the compositor
    // disconnects the app as soon as the window opens. Only that driver reads this variable.
    #[cfg(target_os = "linux")]
    if std::env::var_os("__NV_DISABLE_EXPLICIT_SYNC").is_none() {
        // SAFETY: nothing else runs yet, so no other thread reads the environment
        unsafe { std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1") };
    }
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if args.iter().any(|a| a == QUIT) {
                app.exit(0);
            } else if !args.iter().any(|a| a == MINIMIZED) {
                show(app);
            }
        }))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![MINIMIZED])))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| Ok(setup(app.handle())?))
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
                #[cfg(target_os = "macos")]
                let _ = window.app_handle().set_activation_policy(tauri::ActivationPolicy::Accessory);
            }
        })
        .build(tauri::generate_context!())
        .expect("the desktop app could not start");
    app.run(|app, event| match event {
        RunEvent::Exit => {
            if let Some(state) = app.try_state::<State>() {
                state.server.stop();
            }
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show(app),
        _ => {}
    });
}

fn setup(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    // `--quit` with no app running: nothing to end
    if std::env::args().any(|a| a == QUIT) {
        std::process::exit(0);
    }
    let baak = std::env::current_exe()?.with_file_name(if cfg!(windows) { "baak.exe" } else { "baak" });
    let logs = app.path().app_log_dir()?;
    std::fs::create_dir_all(&logs)?;
    let log = logs.join("server.log");
    if log.metadata().is_ok_and(|m| m.len() > 1_000_000) {
        std::fs::rename(&log, logs.join("server.old.log"))?;
    }
    let server = Arc::new(Server::new(baak, app.path().resource_dir()?.join("web"), log));
    let english = !sys_locale::get_locale().is_some_and(|l| l.to_lowercase().starts_with("pt"));
    app.manage(State {
        server: server.clone(),
        english: AtomicBool::new(english),
        address: Default::default(),
    });

    let minimized = std::env::args().any(|a| a == MINIMIZED);
    window(app, !minimized)?;
    #[cfg(target_os = "macos")]
    if minimized {
        app.set_activation_policy(tauri::ActivationPolicy::Accessory)?;
    }
    start_with_system_once(app);
    // without a tray (some Linux desktops) the app still works: opening it again shows the window
    let items = match tray(app) {
        Ok(items) => Some(items),
        Err(e) => {
            eprintln!("baak-desktop: tray icon unavailable: {e}");
            None
        }
    };

    let handle = app.clone();
    std::thread::spawn(move || {
        server.supervise(|event| match event {
            Event::Ready(port) => ready(&handle, items.as_ref(), port),
            Event::Failed => failed(&handle),
        })
    });
    Ok(())
}

/// The first run turns on starting with the system; afterwards the person's choice in the tray menu holds.
fn start_with_system_once(app: &AppHandle) {
    let Ok(dir) = app.path().app_config_dir() else { return };
    let marker = dir.join("autostart-offered");
    if !marker.exists() && app.autolaunch().enable().is_ok() {
        let _ = std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(&marker, ""));
    }
}

fn window(app: &AppHandle, visible: bool) -> tauri::Result<()> {
    let (links, popups) = (app.clone(), app.clone());
    WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Baak")
        .inner_size(1280.0, 820.0)
        .min_inner_size(420.0, 480.0)
        .visible(visible)
        .initialization_script("window.__BAAK_DESKTOP__ = true")
        .on_navigation(move |url| {
            let local = ["tauri", "blob"].contains(&url.scheme())
                || url.scheme() == "about"
                || matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "tauri.localhost"));
            if local && url.path() == ADD_FOLDER {
                add_folder(&links);
                return false;
            }
            if !local {
                let _ = links.opener().open_url(url.as_str(), None::<&str>);
            }
            local
        })
        .on_new_window(move |url, _| {
            let _ = popups.opener().open_url(url.as_str(), None::<&str>);
            NewWindowResponse::Deny
        })
        .on_download(|webview, event| {
            if let DownloadEvent::Requested { destination, .. } = event
                && let Ok(dir) = webview.path().download_dir()
                && let Some(name) = destination.file_name()
            {
                *destination = dir.join(name);
            }
            true
        })
        .build()?;
    Ok(())
}

fn tray(app: &AppHandle) -> tauri::Result<Items> {
    let t = app.state::<State>().texts();
    let items = Items {
        open: MenuItem::with_id(app, "open", t.open, true, None::<&str>)?,
        browser: MenuItem::with_id(app, "browser", t.browser, true, None::<&str>)?,
        folder: MenuItem::with_id(app, "folder", t.folder, true, None::<&str>)?,
        agents: MenuItem::with_id(app, "agents", t.agents, true, None::<&str>)?,
        autostart: CheckMenuItem::with_id(
            app,
            "autostart",
            t.autostart,
            true,
            app.autolaunch().is_enabled().unwrap_or(false),
            None::<&str>,
        )?,
        quit: MenuItem::with_id(app, "quit", t.quit, true, None::<&str>)?,
    };
    let menu = Menu::with_items(
        app,
        &[
            &items.open,
            &items.browser,
            &PredefinedMenuItem::separator(app)?,
            &items.folder,
            &items.agents,
            &items.autostart,
            &PredefinedMenuItem::separator(app)?,
            &items.quit,
        ],
    )?;
    let autostart = items.autostart.clone();
    let mut tray = TrayIconBuilder::with_id("baak")
        .tooltip("Baak")
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "open" => show(app),
            "browser" => {
                if let Some(url) = app.state::<State>().address.lock().unwrap().as_deref() {
                    let _ = app.opener().open_url(url, None::<&str>);
                }
            }
            "folder" => add_folder(app),
            "agents" => connect_agents(app),
            "autostart" => {
                let launch = app.autolaunch();
                let _ = if launch.is_enabled().unwrap_or(false) { launch.disable() } else { launch.enable() };
                let _ = autostart.set_checked(launch.is_enabled().unwrap_or(false));
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if !cfg!(target_os = "macos")
                && let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event
            {
                show(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(items)
}

fn show(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn ready(app: &AppHandle, items: Option<&Items>, port: u16) {
    let state = app.state::<State>();
    state.english.store(server::english(port), Ordering::Relaxed);
    if let Some(items) = items {
        let t = state.texts();
        let _ = items.open.set_text(t.open);
        let _ = items.browser.set_text(t.browser);
        let _ = items.folder.set_text(t.folder);
        let _ = items.agents.set_text(t.agents);
        let _ = items.autostart.set_text(t.autostart);
        let _ = items.quit.set_text(t.quit);
    }
    let address = format!("http://127.0.0.1:{port}/");
    let previous = state.address.lock().unwrap().replace(address.clone());
    // a server that came back at the same address keeps the open page, which reconnects by itself
    if previous.as_ref() != Some(&address)
        && let (Some(window), Ok(url)) = (app.get_webview_window("main"), address.parse())
    {
        let _ = window.navigate(url);
    }
}

fn failed(app: &AppHandle) {
    let state = app.state::<State>();
    if state.address.lock().unwrap().is_some() {
        return;
    }
    let text = format!("{} {}", state.texts().failed, state.server.log().display());
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval(format!(
            "document.body.classList.add('failed'); document.getElementById('status').textContent = {text:?}"
        ));
    }
}

/// Picks a folder, registers it as a project and opens it.
fn add_folder(app: &AppHandle) {
    let handle = app.clone();
    app.dialog().file().pick_folder(move |picked| {
        let Some(folder) = picked.and_then(|p| p.into_path().ok()) else { return };
        std::thread::spawn(move || {
            let state = handle.state::<State>();
            let output = state.server.command().args(["project", "add"]).arg(folder).output();
            let name = output.as_ref().ok().filter(|o| o.status.success()).and_then(|o| {
                let project: serde_json::Value = serde_json::from_slice(&o.stdout).ok()?;
                project["name"].as_str().map(String::from)
            });
            let Some(name) = name else {
                let reason = output.map_or_else(|e| e.to_string(), |o| String::from_utf8_lossy(&o.stderr).into_owned());
                let text = format!("{}\n\n{}", state.texts().folder_failed, reason.trim());
                handle.dialog().message(text).title("Baak").kind(MessageDialogKind::Error).show(|_| {});
                return;
            };
            if let Some(window) = handle.get_webview_window("main") {
                // a project name is lowercase kebab-case; the reload renews the list behind the page
                let _ = window.eval(format!("location.hash = '#/p/{name}'; location.reload()"));
            }
            let main = handle.clone();
            let _ = handle.run_on_main_thread(move || show(&main));
        });
    });
}

fn connect_agents(app: &AppHandle) {
    let t = app.state::<State>().texts();
    let handle = app.clone();
    app.dialog()
        .message(t.confirm)
        .title("Baak")
        .buttons(MessageDialogButtons::OkCancelCustom(t.connect.into(), t.cancel.into()))
        .show(move |accepted| {
            if !accepted {
                return;
            }
            // off the main thread, where the callback may run
            std::thread::spawn(move || {
                let output = handle.state::<State>().server.command().arg("install").output();
                let (text, kind) = match output {
                    Ok(o) if o.status.success() => (t.connected.to_string(), MessageDialogKind::Info),
                    Ok(o) => (
                        format!("{}\n\n{}", t.not_connected, String::from_utf8_lossy(&o.stderr).trim()),
                        MessageDialogKind::Error,
                    ),
                    Err(e) => (format!("{}\n\n{e}", t.not_connected), MessageDialogKind::Error),
                };
                handle.dialog().message(text).title("Baak").kind(kind).show(|_| {});
            });
        });
}
