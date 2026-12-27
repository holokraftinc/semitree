//! Windows and their life: opening, keeping work before closing, quitting, and where links may go.
use crate::{
    commands::{AppState, Pending, Workspace},
    engine, menu,
};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Mutex,
    },
    time::Duration,
};
use uuid::Uuid;
use tauri::{webview::{NewWindowResponse, PageLoadEvent}, AppHandle, DragDropEvent, Manager, Runtime, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent};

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
    /// The account each window was opened for.
    accounts: Mutex<HashMap<String, Option<Uuid>>>,
    /// Waits for every window to close, then opens another account's projects.
    change: Mutex<Option<Change>>,
    /// From then until the new window is open: having no window isn't the end of the app.
    changing: AtomicBool,
}
type Change = Box<dyn FnOnce(&AppHandle) + Send>;

pub fn is_own(url: &Url) -> bool {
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

/// Opens the sign-in page. The address isn't logged.
pub fn show_sign_in(url: &Url) {
    #[cfg(feature = "self-test")]
    if crate::self_test::browse(url) {
        return;
    }
    // http only ever for the self-test's own server.
    if url.scheme() == "https" {
        open_outside(url);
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
    let account = app.state::<AppState>().workspace().account;
    state.accounts.lock().unwrap_or_else(|e| e.into_inner()).insert(label.clone(), account);
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()));
    // Drafts, open tabs and preferences that the pages keep are apart for each account too.
    let builder = match account {
        Some(id) if cfg!(target_os = "macos") => builder.profile_identifier(*id.as_bytes()),
        Some(id) => builder.data_directory(app.path().app_local_data_dir()?.join("pages").join(id.to_string())),
        None => builder,
    };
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
        // Another page has nobody to answer to for what this one started.
        .on_page_load(|window, load| {
            if load.event() == PageLoadEvent::Started {
                engine::end_all_of(window.app_handle(), window.label());
            }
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

/// The windows people see. The engines' windows (engine.rs) are not among them.
pub fn pages(app: &AppHandle) -> HashMap<String, WebviewWindow> {
    let mut all = app.webview_windows();
    all.retain(|label, _| !label.starts_with(engine::PREFIX));
    all
}

/// Sends one of the app's own events to a page. `name` is always a word from the source code, never outside text.
pub fn tell<R: Runtime>(window: &WebviewWindow<R>, name: &'static str) {
    if let Err(e) = window.eval(format!("window.dispatchEvent(new CustomEvent('semitree:app', {{ detail: '{name}' }}))")) {
        log::warn!("a window didn't get {name}: {e}");
    }
}

pub fn tell_all(app: &AppHandle, name: &'static str) {
    pages(app).values().for_each(|w| tell(w, name));
}

/// The account a window was opened for (None inside: no account), or None if there is no such window.
pub fn account_of(app: &AppHandle, label: &str) -> Option<Option<Uuid>> {
    app.state::<Windows>().accounts.lock().unwrap_or_else(|e| e.into_inner()).get(label).copied()
}

/// After the browser, brings the app back in front.
pub fn come_forward(app: &AppHandle) {
    if let Some(w) = pages(app).into_values().next() {
        let _ = w.set_focus();
    }
}

/// Opens another account's projects: every window keeps its work and closes, the projects change, `then` runs, and one new
/// window opens. No page of one account is ever shown with another's projects.
pub fn change_workspace(app: &AppHandle, to: Workspace, then: impl FnOnce(&AppHandle) + Send + 'static) {
    when_all_closed(app, move |app| {
        *app.state::<AppState>().workspace() = to;
        *app.state::<AppState>().pending() = Pending::default();
        then(app);
    });
}

/// Lets every window keep its work and close, does the work, and opens one new window.
pub fn when_all_closed(app: &AppHandle, work: impl FnOnce(&AppHandle) + Send + 'static) {
    let change: Change = Box::new(move |app| {
        work(app);
        if let Err(e) = open(app) {
            log::error!("a window couldn't be opened: {e}");
        }
        app.state::<Windows>().changing.store(false, Ordering::Relaxed);
    });
    app.state::<Windows>().changing.store(true, Ordering::Relaxed);
    let windows = pages(app);
    if windows.is_empty() {
        return change(app);
    }
    *app.state::<Windows>().change.lock().unwrap_or_else(|e| e.into_inner()) = Some(change);
    for w in windows.into_values() {
        let _ = w.close();
    }
}

pub fn is_changing(app: &AppHandle) -> bool {
    app.state::<Windows>().changing.load(Ordering::Relaxed)
}

/// Deletes what the pages kept for an account that is being removed. Its windows are closed.
pub fn forget_pages(app: &AppHandle, id: Uuid) {
    #[cfg(target_os = "macos")]
    {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            // WebKit lets go of a closed window's data a moment later.
            for wait in [1, 5, 20] {
                let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(Duration::from_secs(wait))).await;
                if app.remove_profile(*id.as_bytes()).await.is_ok() {
                    return;
                }
            }
            log::warn!("the pages' own data of a removed account couldn't be deleted");
        });
    }
    #[cfg(not(target_os = "macos"))]
    if let Ok(d) = app.path().app_local_data_dir() {
        let _ = std::fs::remove_dir_all(d.join("pages").join(id.to_string()));
    }
}

/// Hands files from Finder to a window, as if they were dropped on it. At a launch the page asks for them when it is ready.
#[cfg(target_os = "macos")]
pub fn opened(app: &AppHandle, paths: Vec<std::path::PathBuf>) {
    let app = app.clone();
    // Not on this thread: opening a window from inside an event would wait for itself.
    std::thread::spawn(move || {
        for _ in 0..100 {
            if app.try_state::<AppState>().is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let window = match focused(&app).or_else(|| pages(&app).into_values().next()) {
            Some(w) => w,
            None => match open(&app) {
                Ok(w) => w,
                Err(e) => return log::error!("a window couldn't be opened: {e}"),
            },
        };
        app.state::<AppState>().pending().dropped.insert(window.label().into(), paths);
        let _ = window.set_focus();
        tell(&window, "dropped");
    });
}

pub fn focused(app: &AppHandle) -> Option<WebviewWindow> {
    pages(app).into_values().find(|w| w.is_focused().unwrap_or(false))
}

pub fn set_project_open(window: &WebviewWindow, open: bool) {
    {
        let state = window.state::<Windows>();
        let mut projects = state.projects.lock().unwrap_or_else(|e| e.into_inner());
        if open {
            projects.insert(window.label().into());
        } else {
            projects.remove(window.label());
        }
    }
    // Without the lock: this asks the main thread, which may be waiting for the lock because a window came to the front.
    if window.is_focused().unwrap_or(false) || pages(window.app_handle()).len() == 1 {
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
    let windows = pages(app);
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
    if label.starts_with(engine::PREFIX) {
        return;
    }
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
            state.accounts.lock().unwrap_or_else(|e| e.into_inner()).remove(&label);
            app.state::<crate::watch::Watch>().show(&label, None);
            app.state::<crate::sync::Sync>().nudge(crate::sync::Nudge::Closed);
            engine::end_all_of(app, &label);
            log::info!("window {label} closed");
            if pages(app).is_empty() {
                menu::project_commands(app, false);
                let change = state.change.lock().unwrap_or_else(|e| e.into_inner()).take();
                if is_quitting(app) {
                    app.exit(0);
                } else if let Some(change) = change {
                    let app = app.clone();
                    // Not on this thread: opening a window from inside an event would wait for itself.
                    std::thread::spawn(move || change(&app));
                }
            }
        }
        WindowEvent::Focused(true) => {
            let open = state.projects.lock().unwrap_or_else(|e| e.into_inner()).contains(&label);
            menu::project_commands(app, open);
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
