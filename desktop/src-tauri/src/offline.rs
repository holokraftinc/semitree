//! Whether everything Chip Lab needs without the internet is really here: every bundled file against the list made when the app was built
//! (offline-manifest.json, by desktop/build-web.mjs), and that this Mac lets the app keep its work. Nothing is ever downloaded to repair it.
use crate::{
    commands::{AppState, Projects},
    schema::sha256,
    windows,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
pub struct Checked(Mutex<Option<Value>>);
impl Checked {
    pub fn found(&self) -> Option<Value> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

#[derive(Deserialize)]
struct Manifest {
    app: String,
    parts: Vec<Part>,
}
#[derive(Deserialize)]
struct Part {
    id: String,
    label: String,
    version: Option<String>,
    files: Vec<File>,
}
#[derive(Deserialize)]
struct File {
    path: String,
    bytes: usize,
    sha256: String,
}

fn row(id: &str, label: &str, problem: Option<String>, detail: String) -> Value {
    json!({ "id": id, "label": label, "ok": problem.is_none(), "detail": problem.unwrap_or(detail) })
}

/// The first few of what is wrong with a part's files.
fn faults(files: &[File], have: &HashSet<String>, read: impl Fn(&str) -> Option<Vec<u8>>) -> Vec<String> {
    let wrong = |f: &File| {
        if !have.contains(f.path.trim_start_matches('/')) {
            return Some(format!("{} is missing", f.path));
        }
        // The app adds its content policy to pages, so those only have to be there.
        if f.path.ends_with(".html") {
            return None;
        }
        match read(&f.path) {
            Some(b) if b.len() == f.bytes && sha256(&b) == f.sha256 => None,
            _ => Some(format!("{} is damaged", f.path)),
        }
    };
    if files.is_empty() { vec!["it has no files".into()] } else { files.iter().filter_map(wrong).take(3).collect() }
}

fn can_write(folder: &Path) -> Result<(), String> {
    let probe = folder.join(format!(".check-{}", std::process::id()));
    std::fs::write(&probe, b"ok").and_then(|()| std::fs::read(&probe)).map_err(|e| format!("The app's folder can't be written: {e}"))?;
    std::fs::remove_file(&probe).map_err(|e| e.to_string())
}

fn free_space(folder: &Path) -> Option<u64> {
    let path = std::ffi::CString::new(folder.to_str()?).ok()?;
    // SAFETY: a plain system call that fills the structure it is given.
    unsafe {
        let mut s: libc::statvfs = std::mem::zeroed();
        (libc::statvfs(path.as_ptr(), &raw mut s) == 0).then(|| s.f_bavail as u64 * s.f_frsize as u64)
    }
}

fn check(app: &AppHandle, workspace: &Path, records: Result<(), String>) -> Value {
    let started = Instant::now();
    let assets = app.asset_resolver();
    let have: HashSet<String> = assets.iter().map(|(name, _)| name.trim_start_matches('/').to_owned()).collect();
    let mut rows = vec![];
    let mut versions = serde_json::Map::new();
    match assets.get("offline-manifest.json".into()).and_then(|a| serde_json::from_slice::<Manifest>(a.bytes()).ok()) {
        Some(m) => {
            let version = app.package_info().version.to_string();
            rows.push(row("app", "The app", (m.app != version).then(|| format!("Its parts are of version {}, and the app is {version}", m.app)), format!("Version {version}, built for {}", std::env::consts::ARCH)));
            for p in &m.parts {
                let faults = faults(&p.files, &have, |path| assets.get(path.into()).map(|a| a.bytes().to_vec()));
                let bytes: usize = p.files.iter().map(|f| f.bytes).sum();
                let detail = format!(
                    "{}{} {}, {}, all as built",
                    p.version.as_ref().map_or(String::new(), |v| format!("Version {v}. ")),
                    p.files.len(),
                    if p.files.len() == 1 { "file" } else { "files" },
                    if bytes < 100_000 { format!("{} KB", bytes.div_ceil(1000)) } else { format!("{:.1} MB", bytes as f64 / 1e6) }
                );
                rows.push(row(&p.id, &p.label, (!faults.is_empty()).then(|| format!("{}. Install Chip Lab again", faults.join(", "))), detail));
                if let Some(v) = &p.version {
                    versions.insert(p.id.clone(), json!(v));
                }
            }
        }
        None => rows.push(row("app", "The app", Some("The list of its parts is missing. Install Chip Lab again".into()), String::new())),
    }
    rows.push(row("folder", "Your projects' folder", can_write(workspace).and(records).err(), "Can be read and written".into()));
    let free = free_space(workspace);
    rows.push(row("space", "Free space", free.filter(|f| *f < 200_000_000).map(|f| format!("Only {} MB is free, too little to keep results", f / 1_000_000)), free.map_or("Not known".into(), |f| format!("{:.1} GB", f as f64 / 1e9))));
    let ready = rows.iter().all(|r| r["ok"] == true);
    log::info!("offline check: {} in {} ms", if ready { "ready" } else { "NOT ready" }, started.elapsed().as_millis());
    json!({ "ready": ready, "rows": rows, "versions": versions, "at": crate::store::now(), "system": format!("{} {}", std::env::consts::OS, std::env::consts::ARCH), "ms": started.elapsed().as_millis() as u64 })
}

/// One check at a time: it reads every file of the app, and several windows and pages may ask together.
static CHECKING: Mutex<()> = Mutex::new(());

/// The answer there is, or a new one if there is none yet or `again` asks for it.
fn answer(app: &AppHandle, checked: &Checked, again: bool, workspace: impl FnOnce() -> Result<(PathBuf, Result<(), String>), String>) -> Result<Value, String> {
    let _one = CHECKING.lock().unwrap_or_else(|e| e.into_inner());
    if !again {
        if let Some(v) = &*checked.0.lock().unwrap_or_else(|e| e.into_inner()) {
            return Ok(v.clone());
        }
    }
    let (root, records) = workspace()?;
    let found = check(app, &root, records);
    *checked.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(found.clone());
    Ok(found)
}

#[tauri::command(async)]
pub fn offline_check(app: AppHandle, projects: Projects, checked: State<Checked>, again: bool) -> Result<Value, String> {
    answer(&app, &checked, again, || projects.with(|s| Ok((s.root.clone(), s.can_write()))))
}

pub fn check_at_start(app: AppHandle) {
    std::thread::spawn(move || {
        // After the window: this reads every engine file.
        std::thread::sleep(Duration::from_secs(2));
        let state = app.state::<AppState>();
        let found = answer(&app, &app.state::<Checked>(), false, || {
            let open = state.inner().workspace();
            Ok((open.store.root.clone(), open.store.can_write()))
        });
        if found.is_ok() {
            windows::tell_all(&app, "offline-checked");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_and_damaged_files_are_named() {
        let file = |path: &str, text: &str| File { path: path.into(), bytes: text.len(), sha256: sha256(text.as_bytes()) };
        let files = [file("a.wasm", "engine"), file("gone.wasm", "x"), file("cut.wasm", "whole"), file("page.html", "any")];
        let have = ["a.wasm", "cut.wasm", "page.html"].map(String::from).into();
        let read = |p: &str| Some(if p == "a.wasm" { b"engine".to_vec() } else { b"whol".to_vec() });
        assert_eq!(faults(&files, &have, read), ["gone.wasm is missing", "cut.wasm is damaged"]);
        assert!(faults(&files[..1], &have, read).is_empty() && faults(&[], &have, read).len() == 1);
    }

    #[test]
    fn a_folder_that_cannot_be_written_is_said() {
        let d = tempfile::tempdir().unwrap();
        assert!(can_write(d.path()).is_ok() && std::fs::read_dir(d.path()).unwrap().next().is_none());
        assert!(can_write(&d.path().join("nowhere")).is_err());
        assert!(free_space(d.path()).unwrap() > 0);
    }
}
