//! Windows and their life: opening, keeping work before closing, quitting, and where links may go.
use crate::{commands::AppState, menu};
use std::{
    collections::HashSet,
    path::Path,
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{webview::NewWindowResponse, AppHandle, DragDropEvent, Manager, Runtime, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent};

/// How long a page may take to save its work before its window closes anyway. Every keystroke is already in its draft.
const CLOSE_WAIT: Duration = Duration::from_secs(10);

#[derive(Default)]
pub struct Windows {
    opened: AtomicUsize,
    quitting: AtomicBool,
    /// Windows whose page was asked to keep its work.
    closing: Mutex<HashSet<String>>,
    /// Windows with a project open.
    projects: Mutex<HashSet<String>>,
}

fn is_own(url: &Url) -> bool {
    url.scheme() == "tauri" || (url.scheme() == "http" && url.host_str() == Some("tauri.localhost")) || url.scheme() == "blob" || url.as_str() == "about:blank"
}

/// Web links open in the person's browser; the app's window only ever shows the app.
fn open_outside(url: &Url) {
    if url.scheme() != "https" {
        return log::warn!("a link of the kind {} was not opened", url.scheme());
    }
    let program = if cfg!(target_os = "macos") { "/usr/bin/open" } else { "xdg-open" };
    if let Err(e) = Command::new(program).arg(url.as_str()).spawn() {
        log::warn!("a link couldn't be opened: {e}");
    }
}

/// Shows a folder or file in Finder.
pub fn reveal(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err("That folder can't be found.".into());
    }
    let mut command = if cfg!(target_os = "macos") { Command::new("/usr/bin/open") } else { Command::new("xdg-open") };
    if cfg!(target_os = "macos") {
        // -R selects the item instead of opening it.
        command.arg("-R");
    }
    command.arg(path).spawn().map(|_| ()).map_err(|e| e.to_string())
}

pub fn open(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let state = app.state::<Windows>();
    let n = state.opened.fetch_add(1, Ordering::Relaxed);
    let label = if n == 0 { "main".to_owned() } else { format!("window-{n}") };
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()));
    #[cfg(feature = "self-test")]
    let builder = builder.initialization_script(crate::self_test::script());
    let window = builder
        .title("Semitree Chip Lab")
        .inner_size(1280.0, 840.0)
        .min_inner_size(900.0, 600.0)
        .on_navigation(|url| {
            let own = is_own(url);
            if !own {
                open_outside(url);
            }
            own
        })
        .on_new_window(|url, _| {
            if !is_own(&url) {
                open_outside(&url);
            }
            NewWindowResponse::Deny
        })
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(if title.is_empty() { "Semitree Chip Lab" } else { &title });
        })
        .build()?;
    log::info!("window {label} opened");
    Ok(window)
}

/// Sends one of the app's own events to a page. `name` is always a word from the source code, never outside text.
pub fn tell<R: Runtime>(window: &WebviewWindow<R>, name: &'static str) {
    if let Err(e) = window.eval(format!("window.dispatchEvent(new CustomEvent('semitree:app', {{ detail: '{name}' }}))")) {
        log::warn!("a window didn't get {name}: {e}");
    }
}

pub fn focused(app: &AppHandle) -> Option<WebviewWindow> {
    app.webview_windows().into_values().find(|w| w.is_focused().unwrap_or(false))
}

pub fn set_project_open(window: &WebviewWindow, open: bool) {
    let state = window.state::<Windows>();
    let mut projects = state.projects.lock().unwrap_or_else(|e| e.into_inner());
    if open {
        projects.insert(window.label().into());
    } else {
        projects.remove(window.label());
    }
    if window.is_focused().unwrap_or(false) || window.app_handle().webview_windows().len() == 1 {
        menu::project_commands(window.app_handle(), open);
    }
}

pub fn finish_close(window: &WebviewWindow) {
    let state = window.state::<Windows>();
    if state.closing.lock().unwrap_or_else(|e| e.into_inner()).contains(window.label()) {
        let _ = window.destroy();
    }
}

/// Asks every page to keep its work; the app ends when the last window has gone.
pub fn quit(app: &AppHandle) {
    app.state::<Windows>().quitting.store(true, Ordering::Relaxed);
    let windows = app.webview_windows();
    if windows.is_empty() {
        return app.exit(0);
    }
    for w in windows.into_values() {
        let _ = w.close();
    }
}

pub fn is_quitting(app: &AppHandle) -> bool {
    app.state::<Windows>().quitting.load(Ordering::Relaxed)
}

pub fn on_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    let state = app.state::<Windows>();
    let label = window.label().to_owned();
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            if !state.closing.lock().unwrap_or_else(|e| e.into_inner()).insert(label.clone()) {
                return;
            }
            let Some(page) = app.get_webview_window(&label) else { return };
            tell(&page, "closing");
            std::thread::spawn(move || {
                std::thread::sleep(CLOSE_WAIT);
                if page.is_visible().is_ok() {
                    log::warn!("{} didn't answer before closing", page.label());
                    let _ = page.destroy();
                }
            });
        }
        WindowEvent::Destroyed => {
            state.closing.lock().unwrap_or_else(|e| e.into_inner()).remove(&label);
            state.projects.lock().unwrap_or_else(|e| e.into_inner()).remove(&label);
            log::info!("window {label} closed");
            if app.webview_windows().is_empty() {
                menu::project_commands(app, false);
                if is_quitting(app) {
                    app.exit(0);
                }
            }
        }
        WindowEvent::Focused(true) => {
            menu::project_commands(app, state.projects.lock().unwrap_or_else(|e| e.into_inner()).contains(&label));
        }
        WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) if !paths.is_empty() => {
            app.state::<AppState>().pending().dropped.insert(label.clone(), paths.clone());
            if let Some(page) = app.get_webview_window(&label) {
                tell(&page, "dropped");
            }
        }
        _ => {}
    }
}
