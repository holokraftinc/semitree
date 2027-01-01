//! Everything the pages can ask of the Mac. There is no general file, shell or network command: files are named by
//! project and run id, folders are chosen in the Mac's own dialogs, and every argument is checked here or in store.rs.
use crate::{
    folder,
    store::{NewProject, Patch, RunFile, SaveMode, Store},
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
    ipc::{InvokeBody, Request, Response},
    AppHandle, Manager, State, WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;

type Result<T> = std::result::Result<T, String>;

#[derive(Default)]
pub struct Pending {
    /// Dropped on a window, waiting for its page to be ready for them.
    pub dropped: HashMap<String, Vec<PathBuf>>,
    /// A ZIP to show in a window's import dialog.
    archive: HashMap<String, PathBuf>,
}

pub struct AppState {
    pub store: Mutex<Store>,
    pub pending: Mutex<Pending>,
}

impl AppState {
    fn with<T>(&self, f: impl FnOnce(&Store) -> Result<T>) -> Result<T> {
        let store = self.store.lock().unwrap_or_else(|e| e.into_inner());
        f(&store).inspect_err(|e| log::warn!("{e}"))
    }
    pub fn pending(&self) -> std::sync::MutexGuard<'_, Pending> {
        self.pending.lock().unwrap_or_else(|e| e.into_inner())
    }
}

// Async, so that disk work never holds up the window.
#[tauri::command(async)]
pub fn list_projects(state: State<AppState>, trash: bool) -> Result<Vec<Value>> {
    state.with(|s| s.list(trash))
}
#[tauri::command(async)]
pub fn get_project(state: State<AppState>, id: String) -> Result<Option<Value>> {
    state.with(|s| s.get(&id))
}
#[tauri::command(async)]
pub fn project_revision(state: State<AppState>, id: String) -> Result<Option<i64>> {
    state.with(|s| s.revision(&id))
}
#[tauri::command(async)]
pub fn create_project(state: State<AppState>, project: NewProject) -> Result<String> {
    state.with(|s| s.create(project))
}
#[tauri::command(async)]
pub fn save_project(state: State<AppState>, id: String, expected: i64, mode: SaveMode, patch: Patch) -> Result<Value> {
    state.with(|s| s.save(&id, expected, mode, patch))
}
#[tauri::command(async)]
pub fn rename_project(state: State<AppState>, id: String, name: String, description: Option<String>) -> Result<Value> {
    state.with(|s| s.rename(&id, &name, description))
}
#[tauri::command(async)]
pub fn duplicate_project(state: State<AppState>, id: String) -> Result<Option<String>> {
    state.with(|s| s.duplicate(&id))
}
#[tauri::command(async)]
pub fn trash_project(state: State<AppState>, id: String, trash: bool) -> Result<()> {
    state.with(|s| s.trash(&id, trash))
}
#[tauri::command(async)]
pub fn purge_project(state: State<AppState>, id: String, confirm: String) -> Result<()> {
    state.with(|s| s.purge(&id, &confirm))
}
#[tauri::command(async)]
pub fn list_versions(state: State<AppState>, id: String) -> Result<Vec<Value>> {
    state.with(|s| s.versions(&id))
}
#[tauri::command(async)]
pub fn get_version(state: State<AppState>, id: String) -> Result<Option<Value>> {
    state.with(|s| s.version(&id))
}
#[tauri::command(async)]
pub fn restore_version(state: State<AppState>, id: String, expected: i64) -> Result<Value> {
    state.with(|s| s.restore(&id, expected))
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
pub fn put_run_file(state: State<AppState>, request: Request) -> Result<()> {
    let kind = run_file(header(&request, "kind")?)?;
    state.with(|s| s.put_run_file(header(&request, "project")?, header(&request, "run")?, kind, body(&request)?))
}
#[tauri::command(async)]
pub fn record_run(state: State<AppState>, project: String, run: String, record: Map<String, Value>) -> Result<()> {
    state.with(|s| s.record_run(&project, &run, record))
}
#[tauri::command(async)]
pub fn list_runs(state: State<AppState>, project: String, limit: i64) -> Result<Vec<Value>> {
    state.with(|s| s.runs(&project, limit))
}
#[tauri::command(async)]
pub fn get_run(state: State<AppState>, id: String) -> Result<Option<Value>> {
    state.with(|s| s.run(&id))
}
#[tauri::command(async)]
pub fn run_assertions(state: State<AppState>, id: String) -> Result<Value> {
    state.with(|s| s.assertions(&id))
}
#[tauri::command(async)]
pub fn run_coverage(state: State<AppState>, project: Option<String>, run: Option<String>) -> Result<Vec<Value>> {
    state.with(|s| s.coverage(project.as_deref(), run.as_deref()))
}
/// The file's bytes; none at all if it isn't kept any more.
#[tauri::command(async)]
pub fn read_run_file(state: State<AppState>, id: String, kind: RunFile) -> Result<Response> {
    state.with(|s| s.read_run_file(&id, kind)).map(|b| Response::new(b.unwrap_or_default()))
}
#[tauri::command(async)]
pub fn delete_run(state: State<AppState>, id: String) -> Result<()> {
    state.with(|s| s.delete_run(&id))
}

// ---------------------------------------------------------------------------------------------------- files

#[derive(Serialize, Default)]
pub struct Opened {
    project: Option<String>,
    /// Files in the folder that the project can't hold, and why.
    skipped: Vec<String>,
    /// A ZIP was chosen: read it with take_archive and show the import preview.
    archive: bool,
}

fn open_paths(window: &WebviewWindow, state: &AppState, paths: Vec<PathBuf>) -> Result<Opened> {
    let is_zip = |p: &Path| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip"));
    let (project, skipped) = match paths.as_slice() {
        [] => return Ok(Opened::default()),
        [dir] if dir.is_dir() => state.with(|s| s.open_folder(dir, None))?,
        [zip] if is_zip(zip) => {
            state.pending().archive.insert(window.label().into(), zip.clone());
            return Ok(Opened { archive: true, ..Opened::default() });
        }
        _ => {
            let (dir, names) = folder::siblings(&paths)?;
            state.with(|s| s.open_folder(&dir, Some(names)))?
        }
    };
    log::info!("opened {} item(s) from this Mac", paths.len());
    Ok(Opened { project: Some(project), skipped, archive: false })
}

/// Shows the Mac's Open dialog for a folder. Nothing is opened if it is cancelled.
#[tauri::command(async)]
pub fn open_folder(app: AppHandle, window: WebviewWindow, state: State<AppState>) -> Result<Opened> {
    let chosen = app.dialog().file().set_parent(&window).set_title("Open a folder of HDL files").blocking_pick_folder();
    let paths = chosen.into_iter().map(|p| p.into_path().map_err(|e| e.to_string())).collect::<Result<_>>()?;
    open_paths(&window, &state, paths)
}

/// Shows the Mac's Open dialog for HDL files (edited where they are) or one ZIP (imported after a preview).
#[tauri::command(async)]
pub fn open_files(app: AppHandle, window: WebviewWindow, state: State<AppState>) -> Result<Opened> {
    let mut kinds = folder::EXTENSIONS.to_vec();
    kinds.push("zip");
    let chosen = app.dialog().file().set_parent(&window).set_title("Open HDL files or a project ZIP").add_filter("HDL files and ZIP", &kinds).blocking_pick_files();
    let paths = chosen.unwrap_or_default().into_iter().map(|p| p.into_path().map_err(|e| e.to_string())).collect::<Result<_>>()?;
    open_paths(&window, &state, paths)
}

/// Opens what was dropped on this window. The page only learns that something was dropped, never its path.
#[tauri::command(async)]
pub fn open_dropped(window: WebviewWindow, state: State<AppState>) -> Result<Opened> {
    let paths = state.pending().dropped.remove(window.label()).unwrap_or_default();
    open_paths(&window, &state, paths)
}

/// The chosen ZIP's bytes, once.
#[tauri::command(async)]
pub fn take_archive(window: WebviewWindow, state: State<AppState>) -> Result<Response> {
    let path = state.pending().archive.remove(window.label()).ok_or("No ZIP was chosen.")?;
    let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size > 10 * 1024 * 1024 {
        return Err("This archive is too big (10 MB at most).".into());
    }
    std::fs::read(&path).map(Response::new).map_err(|e| format!("The ZIP couldn't be read: {e}"))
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

// ---------------------------------------------------------------------------------------------------- application

#[tauri::command(async)]
pub fn show_project(state: State<AppState>, id: String) -> Result<()> {
    let path = state.with(|s| s.location(&id))?;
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
        "system": format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        "data": app.path().app_data_dir().ok(),
    })
}

/// The page has a project open (or not): turns the project commands of the menu on or off.
#[tauri::command]
pub fn project_open(window: WebviewWindow, open: bool) {
    windows::set_project_open(&window, open);
}

/// The page has kept its work and this window can go.
#[tauri::command]
pub fn close_ready(window: WebviewWindow) {
    windows::finish_close(&window);
}
