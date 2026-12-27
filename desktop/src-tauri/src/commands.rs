//! Everything the pages can ask of the Mac. There is no general file, shell or network command: files are named by
//! project and run id, folders are chosen in the Mac's own dialogs, and every argument is checked here or in store.rs.
use crate::{
    account::{Failure, Session},
    folder,
    store::{NewProject, Patch, RunFile, SaveMode, Store},
    sync::{Nudge, Sync},
    windows,
};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{
    ipc::{CommandArg, CommandItem, InvokeBody, InvokeError, Request, Response},
    AppHandle, Manager, State, WebviewWindow, Wry,
};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;

#[derive(Default)]
pub struct Pending {
    /// Dropped on a window, waiting for its page to be ready for them.
    pub dropped: HashMap<String, Vec<PathBuf>>,
    /// A folder or ZIP to show in a window's import preview.
    pub archive: HashMap<String, PathBuf>,
}

/// The projects that are open: one account's, or those made without an account.
pub struct Workspace {
    pub store: Store,
    pub account: Option<Uuid>,
}

pub struct AppState {
    pub workspace: Mutex<Workspace>,
    pub pending: Mutex<Pending>,
}

impl AppState {
    pub fn workspace(&self) -> std::sync::MutexGuard<'_, Workspace> {
        self.workspace.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn pending(&self) -> std::sync::MutexGuard<'_, Pending> {
        self.pending.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// The projects as one window may use them. A window belongs to the account it was opened for: once another account's
/// projects are open, a late request from it is refused, never carried out on them.
pub struct Projects<'a> {
    state: &'a AppState,
    account: Option<Uuid>,
}
impl Projects<'_> {
    pub fn account(&self) -> Option<Uuid> {
        self.account
    }
    pub fn with<T>(&self, f: impl FnOnce(&Store) -> Result<T>) -> Result<T> {
        let open = self.state.workspace();
        if open.account != self.account {
            return Err("Another account's projects are open now.".into());
        }
        f(&open.store).inspect_err(|e| log::warn!("{e}"))
    }
}
impl<'a> CommandArg<'a, Wry> for Projects<'a> {
    fn from_command(item: CommandItem<'a, Wry>) -> std::result::Result<Self, InvokeError> {
        let view = item.message.webview_ref();
        let account = windows::account_of(view.app_handle(), view.label()).ok_or_else(|| InvokeError::from("This window is closing."))?;
        Ok(Self { state: view.state::<AppState>().inner(), account })
    }
}

// Async, so that disk work never holds up the window.
#[tauri::command(async)]
pub fn list_projects(projects: Projects, trash: bool) -> Result<Vec<Value>> {
    projects.with(|s| s.list(trash))
}
#[tauri::command(async)]
pub fn get_project(projects: Projects, id: String) -> Result<Option<Value>> {
    projects.with(|s| s.get(&id))
}
#[tauri::command(async)]
pub fn project_revision(projects: Projects, id: String) -> Result<Option<i64>> {
    projects.with(|s| s.revision(&id))
}
#[tauri::command(async)]
pub fn create_project(projects: Projects, project: NewProject) -> Result<String> {
    projects.with(|s| s.create(project))
}
#[tauri::command(async)]
pub fn save_project(sync: State<Sync>, projects: Projects, id: String, expected: i64, mode: SaveMode, patch: Patch) -> Result<Value> {
    let out = projects.with(|s| s.save(&id, expected, mode, patch));
    sync.nudge(Nudge::Saved);
    out
}
#[tauri::command(async)]
pub fn rename_project(sync: State<Sync>, projects: Projects, id: String, name: String, description: Option<String>) -> Result<Value> {
    let out = projects.with(|s| s.rename(&id, &name, description));
    sync.nudge(Nudge::Saved);
    out
}
#[tauri::command(async)]
pub fn duplicate_project(projects: Projects, id: String) -> Result<Option<String>> {
    projects.with(|s| s.duplicate(&id))
}
#[tauri::command(async)]
pub fn trash_project(sync: State<Sync>, projects: Projects, id: String, trash: bool) -> Result<()> {
    let out = projects.with(|s| s.trash(&id, trash));
    sync.nudge(Nudge::Saved);
    out
}
#[tauri::command(async)]
pub fn purge_project(projects: Projects, id: String, confirm: String) -> Result<()> {
    projects.with(|s| s.purge(&id, &confirm))
}
#[tauri::command(async)]
pub fn list_versions(projects: Projects, id: String) -> Result<Vec<Value>> {
    projects.with(|s| s.versions(&id))
}
#[tauri::command(async)]
pub fn get_version(projects: Projects, id: String) -> Result<Option<Value>> {
    projects.with(|s| s.version(&id))
}
#[tauri::command(async)]
pub fn restore_version(sync: State<Sync>, projects: Projects, id: String, expected: i64) -> Result<Value> {
    let out = projects.with(|s| s.restore(&id, expected));
    sync.nudge(Nudge::Saved);
    out
}

// ---------------------------------------------------------------------------------------------------- runs

fn header<'a>(request: &'a Request, name: &str) -> Result<&'a str> {
    request.headers().get(name).and_then(|v| v.to_str().ok()).ok_or_else(|| format!("{name} is missing"))
}
fn body<'a>(request: &'a Request) -> Result<&'a [u8]> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err("Bytes were expected.".into()),
    }
}
fn run_file(kind: &str) -> Result<RunFile> {
    serde_json::from_value(json!(kind)).map_err(|_| "That isn't a run's file.".into())
}

/// The body is the file; project, run and kind are headers.
#[tauri::command(async)]
pub fn put_run_file(projects: Projects, request: Request) -> Result<()> {
    let kind = run_file(header(&request, "kind")?)?;
    projects.with(|s| s.put_run_file(header(&request, "project")?, header(&request, "run")?, kind, body(&request)?))
}
#[tauri::command(async)]
pub fn record_run(projects: Projects, project: String, run: String, record: Map<String, Value>) -> Result<()> {
    projects.with(|s| s.record_run(&project, &run, record))
}
#[tauri::command(async)]
pub fn list_runs(projects: Projects, project: String, limit: i64, kind: Option<String>) -> Result<Vec<Value>> {
    projects.with(|s| s.runs(&project, limit, kind.as_deref()))
}
#[tauri::command(async)]
pub fn get_run(projects: Projects, id: String) -> Result<Option<Value>> {
    projects.with(|s| s.run(&id))
}
#[tauri::command(async)]
pub fn run_assertions(projects: Projects, id: String) -> Result<Value> {
    projects.with(|s| s.assertions(&id))
}
#[tauri::command(async)]
pub fn run_coverage(projects: Projects, project: Option<String>, run: Option<String>) -> Result<Vec<Value>> {
    projects.with(|s| s.coverage(project.as_deref(), run.as_deref()))
}
/// The file's bytes; none at all if it isn't kept any more.
#[tauri::command(async)]
pub fn read_run_file(projects: Projects, id: String, kind: RunFile) -> Result<Response> {
    projects.with(|s| s.read_run_file(&id, kind)).map(|b| Response::new(b.unwrap_or_default()))
}
#[tauri::command(async)]
pub fn delete_run(projects: Projects, id: String) -> Result<()> {
    projects.with(|s| s.delete_run(&id))
}

// ---------------------------------------------------------------------------------------------------- files

#[derive(Serialize, Default)]
pub struct Opened {
    project: Option<String>,
    /// Files in the folder that the project can't hold, and why.
    skipped: Vec<String>,
    /// A ZIP was chosen: show the import preview (plan_import).
    archive: bool,
}

fn open_paths(window: &WebviewWindow, projects: &Projects, paths: Vec<PathBuf>) -> Result<Opened> {
    let is_zip = |p: &Path| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip"));
    let (project, skipped) = match paths.as_slice() {
        [] => return Ok(Opened::default()),
        [dir] if dir.is_dir() => projects.with(|s| s.open_folder(dir, None))?,
        [zip] if is_zip(zip) => {
            projects.state.pending().archive.insert(window.label().into(), zip.clone());
            return Ok(Opened { archive: true, ..Opened::default() });
        }
        _ => {
            let (dir, names) = folder::siblings(&paths)?;
            projects.with(|s| s.open_folder(&dir, Some(names)))?
        }
    };
    log::info!("opened {} item(s) from this Mac", paths.len());
    Ok(Opened { project: Some(project), skipped, archive: false })
}

/// Shows the Mac's Open dialog for a folder. Nothing is opened if it is cancelled.
#[tauri::command(async)]
pub fn open_folder(app: AppHandle, window: WebviewWindow, projects: Projects) -> Result<Opened> {
    let chosen = app.dialog().file().set_parent(&window).set_title("Open a folder of HDL files").blocking_pick_folder();
    let paths = chosen.into_iter().map(|p| p.into_path().map_err(|e| e.to_string())).collect::<Result<_>>()?;
    open_paths(&window, &projects, paths)
}

/// Shows the Mac's Open dialog for HDL files (edited where they are) or one ZIP (imported after a preview).
#[tauri::command(async)]
pub fn open_files(app: AppHandle, window: WebviewWindow, projects: Projects) -> Result<Opened> {
    let mut kinds = folder::EXTENSIONS.to_vec();
    kinds.push("zip");
    let chosen = app.dialog().file().set_parent(&window).set_title("Open HDL files or a project ZIP").add_filter("HDL files and ZIP", &kinds).blocking_pick_files();
    let paths = chosen.unwrap_or_default().into_iter().map(|p| p.into_path().map_err(|e| e.to_string())).collect::<Result<_>>()?;
    open_paths(&window, &projects, paths)
}

/// Opens what was dropped on this window. The page only learns that something was dropped, never its path.
#[tauri::command(async)]
pub fn open_dropped(window: WebviewWindow, projects: Projects) -> Result<Opened> {
    let paths = projects.state.pending().dropped.remove(window.label()).unwrap_or_default();
    open_paths(&window, &projects, paths)
}

/// Shows the Mac's Save dialog and writes the body there. The page suggests a name; the person chooses the place.
/// Answers false if it was cancelled.
#[tauri::command(async)]
pub fn save_file(app: AppHandle, window: WebviewWindow, request: Request) -> Result<bool> {
    let bytes = body(&request)?;
    let name = percent_encoding::percent_decode_str(header(&request, "name")?).decode_utf8_lossy().into_owned();
    let name: String = name.chars().map(|c| if c.is_control() || "/\\:".contains(c) { '-' } else { c }).take(120).collect();
    let Some(path) = app.dialog().file().set_parent(&window).set_file_name(name.trim_start_matches('.')).blocking_save_file() else { return Ok(false) };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map(|()| true).map_err(|e| format!("The file couldn't be saved: {e}"))
}

// ---------------------------------------------------------------------------------------------------- the account

type Account<T> = std::result::Result<T, Failure>;

#[tauri::command(async)]
pub fn account_status(session: State<Session>) -> Value {
    session.status()
}

/// Opens the person's browser and waits for it. Answers once they are signed in; the windows then open again with the
/// account's own projects, unless those were open already.
#[tauri::command(async)]
pub fn sign_in_google(app: AppHandle, session: State<Session>) -> Account<()> {
    let tokens = session.google(windows::show_sign_in)?;
    windows::come_forward(&app);
    signed_in(&app, &session, tokens)
}
#[tauri::command(async)]
pub fn cancel_sign_in(session: State<Session>) {
    session.cancel();
}
/// `create` is true only when the person asked for a new account.
#[tauri::command(async)]
pub fn send_code(session: State<Session>, email: String, create: bool) -> Account<()> {
    session.send_code(&email, create)
}
#[tauri::command(async)]
pub fn verify_code(app: AppHandle, session: State<Session>, email: String, code: String) -> Account<()> {
    session.cancel();
    let tokens = session.verify_code(&email, &code)?;
    signed_in(&app, &session, tokens)
}
fn signed_in(app: &AppHandle, session: &Session, tokens: crate::account::cloud::Tokens) -> Account<()> {
    match session.adopt(tokens)? {
        Some((id, store)) => windows::change_workspace(app, Workspace { store, account: Some(id) }, |_| {}),
        None => windows::tell_all(app, "account"),
    }
    Ok(())
}
#[tauri::command(async)]
pub fn check_session(app: AppHandle, session: State<Session>) -> Value {
    if session.check(true) {
        windows::tell_all(&app, "account");
    }
    session.status()
}
/// The account's projects stay on this Mac, closed.
#[tauri::command(async)]
pub fn sign_out(app: AppHandle, session: State<Session>) -> Account<()> {
    let store = session.sign_out()?;
    windows::change_workspace(&app, Workspace { store, account: None }, |_| {});
    Ok(())
}
/// Deletes an account's projects from this Mac, signing it out first if it is in use. `confirm` is its address, typed.
#[tauri::command(async)]
pub fn remove_account(app: AppHandle, session: State<Session>, id: Uuid, confirm: String) -> Account<()> {
    session.confirm_removal(id, &confirm)?;
    if session.workspace().0 != Some(id) {
        session.remove(id)?;
        windows::forget_pages(&app, id);
        windows::tell_all(&app, "account");
        return Ok(());
    }
    let store = session.sign_out()?;
    windows::change_workspace(&app, Workspace { store, account: None }, move |app| {
        let session = app.state::<Session>();
        match session.remove(id) {
            Ok(()) => windows::forget_pages(app, id),
            Err(e) => session.note(format!("Signed out, but not everything was deleted. {}", e.message)),
        }
    });
    Ok(())
}
/// Moves the projects made without an account into the open account. Only ever on the person's request.
#[tauri::command(async)]
pub fn move_projects_here(projects: Projects, session: State<Session>) -> Result<usize> {
    if projects.account.is_none() {
        return Err("Sign in first.".into());
    }
    let from = Store::open(&session.root())?;
    projects.with(|s| s.take_all(&from))
}
/// The projects in the person's Semitree account, as a list. The database decides which those are.
#[tauri::command(async)]
pub fn cloud_projects(projects: Projects, session: State<Session>) -> Account<Value> {
    let list = session.projects(projects.account)?;
    projects.with(|s| s.keep_cloud_list(&list))?;
    Ok(list)
}
/// The same list as it was the last time it could be asked for.
#[tauri::command(async)]
pub fn cloud_projects_kept(projects: Projects) -> Result<Value> {
    projects.with(|s| s.cloud_list())
}

// ---------------------------------------------------------------------------------------------------- application

#[tauri::command(async)]
pub fn show_project(projects: Projects, id: String) -> Result<()> {
    let path = projects.with(|s| s.location(&id))?;
    windows::reveal(&path)
}

#[tauri::command]
pub fn show_logs(app: AppHandle) -> Result<()> {
    windows::reveal(&app.path().app_log_dir().map_err(|e| e.to_string())?)
}

#[tauri::command]
pub fn app_info(app: AppHandle) -> Value {
    json!({
        "version": app.package_info().version.to_string(),
        "build": crate::release::BUILD,
        "channel": crate::release::CHANNEL,
        "system": format!("{}, {}{}", crate::release::system(), if cfg!(target_arch = "aarch64") { "Apple silicon" } else { "Intel" }, if crate::release::is_translated() { " app through Rosetta" } else { "" }),
        "data": app.path().app_data_dir().ok(),
    })
}

/// The project the page shows, or none: turns the project commands of the menu on or off, and watches its folder.
#[tauri::command(async)]
pub fn project_open(app: AppHandle, window: WebviewWindow, projects: Projects, id: Option<String>) -> Result<()> {
    windows::set_project_open(&window, id.is_some());
    if id.is_none() {
        app.state::<Sync>().nudge(Nudge::Closed);
    }
    crate::local::show_in(&app, &window, &projects, id.as_deref())
}

/// The page has kept its work and this window can go.
#[tauri::command]
pub fn close_ready(window: WebviewWindow) {
    windows::finish_close(&window);
}

/// ⌘W with no file open, as Mac editors do.
#[tauri::command]
pub fn close_window(window: WebviewWindow) {
    let _ = window.close();
}
