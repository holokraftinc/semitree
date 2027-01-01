//! Notices changes that other programs make to an open project's folder. Changes are gathered until the disk has been
//! quiet for a moment, so an editor's temporary files and a tool's burst of writes are one change.
use crate::{
    commands::AppState,
    store::Source,
    sync::{Nudge, Sync},
    windows,
};
use notify::{RecommendedWatcher, RecursiveMode, Watcher as _};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        mpsc::{channel, Receiver, RecvTimeoutError, Sender},
        Mutex, MutexGuard,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

const QUIET: Duration = Duration::from_millis(400);
/// Changes that never stop are looked at this often.
const AT_MOST: Duration = Duration::from_secs(3);
/// How often to see whether a folder went away or came back: a disk that is taken out sends no event of its own.
const PRESENCE: Duration = Duration::from_secs(3);

struct Watched {
    project: String,
    folder: PathBuf,
    there: bool,
}

pub struct Watch {
    changed: Mutex<Sender<PathBuf>>,
    receive: Mutex<Option<Receiver<PathBuf>>>,
    system: Mutex<Option<RecommendedWatcher>>,
    /// By window: each shows one project at most.
    open: Mutex<HashMap<String, Watched>>,
    /// Projects whose files the app itself is changing (Git): their changes are taken in by that work, with its name.
    busy: Mutex<HashSet<String>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// What a changed path means for a project in `folder`.
#[derive(PartialEq, Debug, Clone, Copy, Eq, Hash)]
enum Means {
    Files,
    Git,
}
fn means(folder: &Path, path: &Path) -> Option<Means> {
    let rel = path.strip_prefix(folder).ok()?;
    let mut parts = rel.components().map(|c| c.as_os_str().to_string_lossy());
    match parts.next() {
        // The branch, what is staged, and the commits. Not the objects, which come in thousands.
        Some(p) if p == ".git" => parts.next().is_some_and(|n| ["HEAD", "index", "refs", "packed-refs", "MERGE_HEAD", "config"].contains(&&*n)).then_some(Means::Git),
        // The app's own half-written files.
        _ if path.file_name().is_some_and(|n| n.to_string_lossy().starts_with(".semitree-")) => None,
        _ => Some(Means::Files),
    }
}

impl Default for Watch {
    fn default() -> Self {
        let (changed, receive) = channel();
        Self { changed: Mutex::new(changed), receive: Mutex::new(Some(receive)), system: Mutex::default(), open: Mutex::default(), busy: Mutex::default() }
    }
}

impl Watch {
    /// Watches the project a window shows, instead of what it showed before.
    pub fn show(&self, window: &str, project: Option<(String, PathBuf)>) {
        let mut open = lock(&self.open);
        open.remove(window);
        if let Some((project, folder)) = project {
            open.insert(window.into(), Watched { project, there: folder.is_dir(), folder });
        }
        self.renew(&open);
    }

    fn renew(&self, open: &HashMap<String, Watched>) {
        let send = lock(&self.changed).clone();
        let made = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
            for path in event.into_iter().filter(|e| !e.kind.is_access()).flat_map(|e| e.paths) {
                let _ = send.send(path);
            }
        });
        let mut system = lock(&self.system);
        *system = None;
        if open.is_empty() {
            return;
        }
        match made {
            Ok(mut w) => {
                let folders: HashSet<&PathBuf> = open.values().filter(|o| o.there).map(|o| &o.folder).collect();
                for f in folders {
                    if let Err(e) = w.watch(f, RecursiveMode::Recursive) {
                        log::warn!("a folder can't be watched: {:?}", e.kind);
                    }
                }
                *system = Some(w);
            }
            Err(e) => log::warn!("folders can't be watched: {:?}", e.kind),
        }
    }

    pub fn is_busy(&self, project: &str) -> bool {
        lock(&self.busy).contains(project)
    }
    /// Whether any window shows it.
    pub fn is_open(&self, project: &str) -> bool {
        lock(&self.open).values().any(|o| o.project == project)
    }

    /// Runs work that changes the project's files itself.
    pub fn during<T>(&self, project: &str, work: impl FnOnce() -> T) -> T {
        lock(&self.busy).insert(project.into());
        let out = work();
        lock(&self.busy).remove(project);
        out
    }

    pub fn start(app: &AppHandle) {
        let watch = app.state::<Self>();
        let Some(receive) = lock(&watch.receive).take() else { return };
        let app = app.clone();
        std::thread::spawn(move || {
            let mut waiting: Vec<PathBuf> = vec![];
            let mut since = Instant::now();
            let mut looked = Instant::now();
            loop {
                match receive.recv_timeout(if waiting.is_empty() { PRESENCE } else { QUIET }) {
                    Ok(path) => {
                        if waiting.is_empty() {
                            since = Instant::now();
                        }
                        // Enough to know which projects changed.
                        if waiting.len() < 10_000 {
                            waiting.push(path);
                        }
                        if since.elapsed() < AT_MOST {
                            continue;
                        }
                    }
                    Err(RecvTimeoutError::Timeout) => {}
                    Err(RecvTimeoutError::Disconnected) => return,
                }
                if !waiting.is_empty() {
                    app.state::<Self>().settle(&app, &std::mem::take(&mut waiting));
                }
                if looked.elapsed() >= PRESENCE {
                    looked = Instant::now();
                    app.state::<Self>().look_for_folders(&app);
                }
            }
        });
    }

    fn settle(&self, app: &AppHandle, paths: &[PathBuf]) {
        let changed: Vec<(String, String, HashSet<Means>)> = lock(&self.open)
            .iter()
            .filter(|(_, o)| !lock(&self.busy).contains(&o.project))
            .map(|(w, o)| (w.clone(), o.project.clone(), paths.iter().filter_map(|p| means(&o.folder, p)).collect::<HashSet<_>>()))
            .filter(|(_, _, m)| !m.is_empty())
            .collect();
        for (window, project, what) in changed {
            let Some(page) = tauri::Manager::get_webview_window(app, &window) else { continue };
            if what.contains(&Means::Files) {
                take_in(app, &window, &project);
                app.state::<Sync>().nudge(Nudge::Saved);
                windows::tell(&page, "files-changed");
            } else {
                windows::tell(&page, "git-changed");
            }
        }
    }

    /// Folders that went away (a disk taken out, a folder moved) or came back.
    fn look_for_folders(&self, app: &AppHandle) {
        let mut open = lock(&self.open);
        let mut moved = vec![];
        for (window, o) in open.iter_mut() {
            let there = o.folder.is_dir();
            if there != o.there {
                o.there = there;
                moved.push(window.clone());
            }
        }
        if !moved.is_empty() {
            self.renew(&open);
            drop(open);
            for window in moved {
                if let Some(page) = app.get_webview_window(&window) {
                    windows::tell(&page, "folder-changed");
                }
            }
        }
    }
}

/// Reads the project again. What changed is a new revision, which the page then asks for.
fn take_in(app: &AppHandle, window: &str, project: &str) {
    let state = app.state::<AppState>();
    let open = state.workspace();
    if windows::account_of(app, window) == Some(open.account) {
        if let Err(e) = open.store.refreshed(project, Source::Outside) {
            log::warn!("a change on disk couldn't be taken in: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_sources_from_git_and_from_its_own_files() {
        let f = Path::new("/w/chip");
        for (path, want) in [
            ("/w/chip/rtl/a.v", Some(Means::Files)), ("/w/chip", Some(Means::Files)), ("/w/chip/.git/HEAD", Some(Means::Git)), ("/w/chip/.git/refs/heads/x", Some(Means::Git)),
            ("/w/chip/.git/objects/ab/cd", None), ("/w/chip/.git/index.lock", None), ("/w/chip/rtl/.semitree-1.tmp", None), ("/w/other/a.v", None),
        ] {
            assert_eq!(means(f, Path::new(path)), want, "{path}");
        }
    }

    #[test]
    fn a_change_on_disk_is_heard() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir(root.join("rtl")).unwrap();
        let w = Watch::default();
        w.show("main", Some(("p".into(), root.clone())));
        std::thread::sleep(Duration::from_millis(500));
        let heard = lock(&w.receive).take().unwrap();
        for step in ["write", "rename", "delete"] {
            while heard.try_recv().is_ok() {}
            match step {
                "write" => std::fs::write(root.join("rtl/a.v"), "x").unwrap(),
                "rename" => std::fs::rename(root.join("rtl/a.v"), root.join("rtl/b.v")).unwrap(),
                _ => std::fs::remove_file(root.join("rtl/b.v")).unwrap(),
            }
            let end = Instant::now() + Duration::from_secs(10);
            loop {
                let path = heard.recv_timeout(end.saturating_duration_since(Instant::now())).unwrap_or_else(|_| panic!("{step} wasn't heard"));
                if means(&root, &path) == Some(Means::Files) && path.starts_with(root.join("rtl")) {
                    break;
                }
            }
            std::thread::sleep(Duration::from_millis(300));
        }
    }
}
