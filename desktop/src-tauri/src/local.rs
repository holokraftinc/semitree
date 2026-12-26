//! What the pages can ask about projects on this Mac beyond opening and saving: imports and exports, the person's folders,
//! what the app remembers, and Git. As in commands.rs, a page never names a path outside a project.
use crate::{
    account::{keychain::Keychain, Failure, Secret},
    commands::{AppState, Projects},
    folder, git,
    jobs::{Job, Jobs},
    library::Mark,
    store::{Result, Source},
    transfer::{self, Choices, ExportChoices, Plans},
    watch::Watch,
    windows,
};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::{ipc::Response, AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

type Answer<T> = std::result::Result<T, Failure>;

// ---------------------------------------------------------------------------------------------------- what is remembered

#[tauri::command(async)]
pub fn mark_project(projects: Projects, id: String, mark: Mark, on: bool) -> Result<()> {
    projects.with(|s| s.mark(&id, mark, on))
}
#[tauri::command(async)]
pub fn save_tabs(projects: Projects, id: String, open: Vec<String>, active: Option<String>) -> Result<()> {
    projects.with(|s| s.save_tabs(&id, &open, active.as_deref()))
}
#[tauri::command(async)]
pub fn recent_files(projects: Projects) -> Result<Vec<Value>> {
    projects.with(|s| s.recent_files())
}
#[tauri::command(async)]
pub fn project_activity(projects: Projects, id: String) -> Result<Vec<Value>> {
    projects.with(|s| s.activity(&id))
}
/// The size and backups of the records, and what had to be repaired when they were opened.
#[tauri::command(async)]
pub fn records_status(projects: Projects) -> Result<Value> {
    projects.with(|s| Ok(s.records()))
}
#[tauri::command(async)]
pub fn back_up_records(projects: Projects) -> Result<()> {
    projects.with(|s| s.back_up()).map(|_| ())
}
#[tauri::command(async)]
pub fn show_backups(projects: Projects) -> Result<()> {
    windows::reveal(&projects.with(|s| Ok(s.root.join("backups")))?)
}

// ---------------------------------------------------------------------------------------------------- the person's folder

/// Why the project's files can't be reached now, or null.
#[tauri::command(async)]
pub fn project_trouble(projects: Projects, id: String) -> Result<Option<String>> {
    projects.with(|s| s.trouble(&id))
}
/// Shows the Open dialog to choose the project's folder again. False if it was cancelled.
#[tauri::command(async)]
pub fn locate_folder(app: AppHandle, window: WebviewWindow, projects: Projects, id: String) -> Result<bool> {
    #[cfg(feature = "self-test")]
    let given = crate::self_test::chosen();
    #[cfg(not(feature = "self-test"))]
    let given: Option<PathBuf> = None;
    let chosen = match given {
        Some(p) => Some(p),
        None => app.dialog().file().set_parent(&window).set_title("Choose the project's folder").blocking_pick_folder().map(|p| p.into_path().map_err(|e| e.to_string())).transpose()?,
    };
    let Some(chosen) = chosen else { return Ok(false) };
    projects.with(|s| s.relocate(&id, &chosen))?;
    show_in(&app, &window, &projects, Some(&id))?;
    Ok(true)
}
#[tauri::command(async)]
pub fn other_files(projects: Projects, id: String) -> Result<Vec<Value>> {
    projects.with(|s| s.other_files(&id))
}
#[tauri::command(async)]
pub fn read_other_file(projects: Projects, id: String, path: String) -> Result<Option<String>> {
    projects.with(|s| s.read_other(&id, &path))
}

/// A waveform file of the project, as it is.
#[tauri::command(async)]
pub fn read_wave_file(projects: Projects, id: String, path: String) -> Result<Response> {
    projects.with(|s| s.read_wave(&id, &path)).map(Response::new)
}

/// From now on, changes to this project's folder are told to this window.
pub fn show_in(app: &AppHandle, window: &WebviewWindow, projects: &Projects, id: Option<&str>) -> Result<()> {
    let project = match id {
        Some(id) => projects.with(|s| Ok(s.find(id)?.map(|p| (p.id.clone(), s.source_dir(&p)))))?,
        None => None,
    };
    app.state::<Watch>().show(window.label(), project);
    Ok(())
}

// ---------------------------------------------------------------------------------------------------- import and export

/// What was dropped on this window or opened from Finder, without taking it: its name and "folder", "zip" or "files".
#[tauri::command(async)]
pub fn peek_dropped(window: WebviewWindow, state: State<AppState>) -> Option<Value> {
    let pending = state.pending();
    let paths = pending.dropped.get(window.label())?;
    let first = paths.first()?;
    let kind = match paths.as_slice() {
        [one] if one.is_dir() => "folder",
        [one] if one.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")) => "zip",
        _ => "files",
    };
    Some(json!({ "kind": kind, "name": first.file_name().map(|n| n.to_string_lossy()) }))
}
#[tauri::command(async)]
pub fn forget_dropped(window: WebviewWindow, state: State<AppState>) {
    state.pending().dropped.remove(window.label());
}

/// Chooses what to import: "folder" or "zip" in the Open dialog, or "dropped". False if nothing was chosen.
#[tauri::command(async)]
pub fn choose_import(app: AppHandle, window: WebviewWindow, state: State<AppState>, from: String) -> Result<bool> {
    let dialog = app.dialog().file().set_parent(&window);
    let chosen: Option<PathBuf> = match from.as_str() {
        "folder" => dialog.set_title("Import a copy of a folder").blocking_pick_folder().map(|p| p.into_path().map_err(|e| e.to_string())).transpose()?,
        "zip" => dialog.set_title("Import a project ZIP").add_filter("ZIP archive", &["zip"]).blocking_pick_file().map(|p| p.into_path().map_err(|e| e.to_string())).transpose()?,
        _ => state.pending().dropped.remove(window.label()).and_then(|p| p.into_iter().next()),
    };
    let Some(path) = chosen else { return Ok(false) };
    state.pending().archive.insert(window.label().into(), path);
    Ok(true)
}

/// Reads what was chosen and says what an import would do. Nothing is copied yet.
#[tauri::command(async)]
pub fn plan_import(window: WebviewWindow, projects: Projects, state: State<AppState>, jobs: State<Jobs>, plans: State<std::sync::Mutex<Plans>>, job: Uuid) -> Result<Value> {
    let path = state.pending().archive.remove(window.label()).ok_or("Nothing was chosen to import.")?;
    let path = path.canonicalize().map_err(|e| folder::unreadable(&path, &e))?;
    projects.with(|s| s.not_our_own(&path))?;
    let plan = jobs.run(job, |j| transfer::plan(&path, j))?;
    let answer = serde_json::to_value(&plan).map_err(|e| e.to_string())?;
    plans.lock().unwrap_or_else(|e| e.into_inner()).0.insert(window.label().into(), plan);
    Ok(answer)
}
/// Carries out the plan this window was shown. Answers the new project's id.
#[tauri::command(async)]
pub fn run_import(window: WebviewWindow, projects: Projects, jobs: State<Jobs>, plans: State<std::sync::Mutex<Plans>>, job: Uuid, choices: Choices) -> Result<String> {
    let plan = plans.lock().unwrap_or_else(|e| e.into_inner()).0.remove(window.label()).ok_or("Choose what to import again.")?;
    let root = projects.with(|s| Ok(s.root.clone()))?;
    // The records stay free for other windows while files are copied.
    let filled = jobs.run(job, |j| transfer::fill(&root, &plan, &choices, j)).inspect_err(|e| log::warn!("an import ended: {e}"));
    match filled {
        Ok(filled) => projects.with(|s| s.finish_import(&plan, &choices, &filled)).inspect_err(|_| drop(std::fs::remove_dir_all(&filled))),
        Err(e) => {
            // So that the person can try again from the same preview.
            plans.lock().unwrap_or_else(|e| e.into_inner()).0.insert(window.label().into(), plan);
            Err(e)
        }
    }
}
#[tauri::command(async)]
pub fn job_progress(jobs: State<Jobs>, job: Uuid) -> Option<Value> {
    jobs.progress(job)
}
#[tauri::command(async)]
pub fn stop_job(jobs: State<Jobs>, job: Uuid) {
    jobs.stop(job);
}

/// Shows the Save dialog and writes the project there as a ZIP. False if it was cancelled.
#[tauri::command(async)]
pub fn export_project(app: AppHandle, window: WebviewWindow, projects: Projects, id: String, choices: ExportChoices) -> Result<bool> {
    let name = projects.with(|s| Ok(s.find(&id)?.map(|p| p.name)))?.ok_or("That project isn't here any more.")?;
    let name: String = name.chars().map(|c| if c.is_control() || "/\\:".contains(c) { '-' } else { c }).collect();
    #[cfg(feature = "self-test")]
    if let Some(to) = crate::self_test::save_to(&name) {
        return projects.with(|s| s.export(&id, &choices, &to)).map(|()| true);
    }
    let Some(to) = app.dialog().file().set_parent(&window).set_title("Export the project").set_file_name(format!("{}.zip", name.trim_start_matches('.'))).blocking_save_file() else { return Ok(false) };
    let to = to.into_path().map_err(|e| e.to_string())?;
    projects.with(|s| s.export(&id, &choices, &to)).map(|()| true)
}

// ---------------------------------------------------------------------------------------------------- Git

fn repository(projects: &Projects, id: &str) -> Answer<PathBuf> {
    let p = projects.with(|s| Ok(s.find(id)?.map(|p| (s.source_dir(&p), p.only.is_some()))))?;
    match p {
        None => Err(Failure::new("local", "That project isn't here any more.")),
        Some((_, true)) => Err(Failure::new("single", "Git works with a project opened from its folder, not from single files.")),
        Some((dir, _)) if !dir.is_dir() => Err(Failure::new("folder", folder::missing(&dir))),
        Some((dir, _)) => Ok(dir),
    }
}

/// Runs Git work that may change the project's files, and takes those changes in as Git's.
fn changing<T>(app: &AppHandle, window: &WebviewWindow, projects: &Projects, id: &str, work: impl FnOnce(&Path) -> Answer<T>) -> Answer<T> {
    let root = repository(projects, id)?;
    let done = app.state::<Watch>().during(id, || {
        let done = work(&root);
        // After a failure too: it may have come half-way.
        let taken = projects.with(|s| s.refreshed(id, Source::Git));
        done.and_then(|v| taken.map(|_| v).map_err(Failure::from))
    });
    windows::tell(window, "files-changed");
    done
}

/// Tokens for Git servers, one per server, apart for each account of this app.
struct Saved {
    keychain: Keychain,
    account: Option<Uuid>,
}
impl Saved {
    fn new(app: &AppHandle, account: Option<Uuid>) -> Self {
        Self { keychain: Keychain::for_git(&app.config().identifier), account }
    }
    fn name(&self, host: &str) -> String {
        format!("{}/{host}", self.account.map_or_else(|| "no-account".into(), |a| a.to_string()))
    }
}
impl git::Tokens for Saved {
    fn get(&self, host: &str) -> Answer<Option<(String, Secret)>> {
        Ok(self.keychain.get(&self.name(host))?.and_then(|s| s.expose().split_once('\n').map(|(u, t)| (u.to_owned(), Secret::new(t)))))
    }
}

#[tauri::command(async)]
pub fn git_status(projects: Projects, id: String) -> Answer<Value> {
    git::status(&repository(&projects, &id)?)
}
#[tauri::command(async)]
pub fn git_init(projects: Projects, id: String) -> Answer<()> {
    git::init(&repository(&projects, &id)?)?;
    Ok(projects.with(|s| s.log(&id, "git-started", ""))?)
}
#[tauri::command(async)]
pub fn git_diff(projects: Projects, id: String, path: String, staged: bool) -> Answer<Value> {
    git::diff(&repository(&projects, &id)?, &path, staged)
}
#[tauri::command(async)]
pub fn git_commit_diff(projects: Projects, id: String, commit: String) -> Answer<Value> {
    git::commit_diff(&repository(&projects, &id)?, &commit)
}
#[tauri::command(async)]
pub fn git_stage(projects: Projects, id: String, paths: Vec<String>, on: bool) -> Answer<()> {
    let root = repository(&projects, &id)?;
    if on {
        git::stage(&root, &paths)
    } else {
        git::unstage(&root, &paths)
    }
}
#[tauri::command(async)]
pub fn git_identity(projects: Projects, id: String, name: String, email: String) -> Answer<()> {
    git::set_identity(&repository(&projects, &id)?, &name, &email)
}
/// Commits what is staged. Each file whose text is the committed one gets the commit in its revisions.
#[tauri::command(async)]
pub fn git_commit(projects: Projects, id: String, message: String) -> Answer<String> {
    let made = git::commit(&repository(&projects, &id)?, &message)?;
    projects.with(|s| {
        s.committed(&id, &made.id, &made.texts)?;
        s.log(&id, "committed", &format!("{} {}", &made.id[..7], message.lines().next().unwrap_or_default()))
    })?;
    Ok(made.id)
}
#[tauri::command(async)]
pub fn git_log(projects: Projects, id: String, from: usize) -> Answer<Vec<Value>> {
    git::log(&repository(&projects, &id)?, from)
}
#[tauri::command(async)]
pub fn git_branches(projects: Projects, id: String) -> Answer<Value> {
    git::branches(&repository(&projects, &id)?)
}
#[tauri::command(async)]
pub fn git_create_branch(projects: Projects, id: String, name: String) -> Answer<()> {
    git::create_branch(&repository(&projects, &id)?, name.trim())
}
#[tauri::command(async)]
pub fn git_switch(app: AppHandle, window: WebviewWindow, projects: Projects, id: String, name: String) -> Answer<()> {
    changing(&app, &window, &projects, &id, |root| git::switch(root, &name))?;
    Ok(projects.with(|s| s.log(&id, "switched", &name))?)
}
#[tauri::command(async)]
pub fn git_merge(app: AppHandle, window: WebviewWindow, projects: Projects, id: String, name: String) -> Answer<&'static str> {
    let how = changing(&app, &window, &projects, &id, |root| git::merge(root, &name))?;
    projects.with(|s| s.log(&id, "merged", &format!("{name} ({how})")))?;
    Ok(how)
}
#[tauri::command(async)]
pub fn git_cancel_merge(app: AppHandle, window: WebviewWindow, projects: Projects, id: String) -> Answer<()> {
    changing(&app, &window, &projects, &id, git::cancel_merge)
}
#[tauri::command(async)]
pub fn git_set_remote(projects: Projects, id: String, name: String, url: String) -> Answer<()> {
    git::set_remote(&repository(&projects, &id)?, name.trim(), url.trim())
}

/// "fetch", "pull" or "push". Pull answers how it went, as git_merge does.
#[tauri::command(async)]
pub fn git_sync(app: AppHandle, window: WebviewWindow, projects: Projects, jobs: State<Jobs>, id: String, what: String, job: Uuid) -> Answer<Option<&'static str>> {
    let saved = Saved::new(&app, projects.account());
    jobs.run(job, |j: &Job| match what.as_str() {
        "fetch" => git::fetch(&repository(&projects, &id)?, &saved, j).map(|()| None),
        "push" => git::push(&repository(&projects, &id)?, &saved, j).map(|()| None),
        "pull" => changing(&app, &window, &projects, &id, |root| git::pull(root, &saved, j)).map(Some),
        _ => Err(Failure::new("local", "Unknown.")),
    })
}

/// Asks where to put a copy of a repository, clones it there and opens it in place. Null if no place was chosen.
#[tauri::command(async)]
pub fn git_clone(app: AppHandle, window: WebviewWindow, projects: Projects, jobs: State<Jobs>, url: String, job: Uuid) -> Answer<Option<String>> {
    let url = url.trim();
    git::host(url)?;
    let name = url.trim_end_matches('/').rsplit('/').next().unwrap_or_default().trim_end_matches(".git");
    if !folder::is_inside(name) || name.starts_with('.') || name.is_empty() {
        return Err(Failure::new("scheme", "That isn't the address of a repository."));
    }
    #[cfg(feature = "self-test")]
    let given = crate::self_test::save_to("clones");
    #[cfg(not(feature = "self-test"))]
    let given: Option<PathBuf> = None;
    let parent = match given {
        Some(p) => p,
        None => {
            let Some(p) = app.dialog().file().set_parent(&window).set_title(format!("Choose where to put {name}")).blocking_pick_folder() else { return Ok(None) };
            p.into_path().map_err(|e| e.to_string())?
        }
    };
    projects.with(|s| s.not_our_own(&parent))?;
    let into = parent.join(name);
    if into.exists() {
        return Err(Failure::new("exists", format!("{} is already there. Choose another place, or open that folder.", into.display())));
    }
    let saved = Saved::new(&app, projects.account());
    jobs.run(job, |j| git::clone(url, &into, &saved, j))?;
    match projects.with(|s| s.open_folder(&into, None)) {
        Ok((id, _)) => Ok(Some(id)),
        Err(e) => Err(Failure::new("empty", format!("The repository is now in {}. {e}", into.display()))),
    }
}

/// Keeps the name and token for one Git server in the Keychain.
#[tauri::command(async)]
pub fn git_sign_in(app: AppHandle, projects: Projects, host: String, user: String, token: String) -> Answer<()> {
    let (user, token) = (user.trim(), token.trim());
    if git::host(&format!("https://{host}/"))? != host || user.is_empty() || token.is_empty() || user.chars().chain(token.chars()).any(char::is_control) {
        return Err(Failure::new("auth", "Give your name on that server and a token."));
    }
    let saved = Saved::new(&app, projects.account());
    saved.keychain.set(&saved.name(&host), &Secret::new(format!("{user}\n{token}")))
}
#[tauri::command(async)]
pub fn git_sign_out(app: AppHandle, projects: Projects, host: String) -> Answer<()> {
    let saved = Saved::new(&app, projects.account());
    saved.keychain.delete(&saved.name(&host.to_ascii_lowercase()))
}
