//! Synchronization of projects with the person's Semitree account, the same as the website uses (docs/CHIP_LAB_SYNC.md).
//! Only projects the person turned it on for are sent; the rest never leave this Mac.
//!
//! - merge.rs: puts two copies together, file by file, or says what is in conflict
//! - records.rs: what the project records know about it; every decision is made there, in one transaction
//! - api.rs, upload.rs: the account's side: database functions, and resumable uploads of large files
//! - notices.rs: hears that something changed in the account. A hint only: it says when to look
//! - this file: one round for one project, the thread that keeps going, and what the pages can ask for
//!
//! A change is written down with an operation id before it is sent, and sent like that until there is an answer, so an
//! interruption anywhere loses nothing and nothing is carried out twice.
mod api;
pub mod merge;
mod notices;
mod records;
mod upload;

use crate::{
    account::{Failure, Session},
    commands::{AppState, Projects},
    store::Store,
    windows,
};
use api::{Answer, Remote};
use records::{Choice, Taken};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        mpsc::{channel, Receiver, RecvTimeoutError, Sender},
        Mutex, MutexGuard,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

type Result<T> = std::result::Result<T, Failure>;

/// How often a round may find that the account has moved on meanwhile before it is left for later.
const ROUNDS: usize = 8;

/// The records, taken for a moment at a time: never while something is asked of the account.
pub trait Shelf {
    fn with<T>(&self, f: impl FnOnce(&Store) -> std::result::Result<T, String>) -> std::result::Result<T, String>;
}
impl Shelf for Projects<'_> {
    fn with<T>(&self, f: impl FnOnce(&Store) -> std::result::Result<T, String>) -> std::result::Result<T, String> {
        Projects::with(self, f)
    }
}
struct Account<'a> {
    state: &'a AppState,
    id: Uuid,
}
impl Shelf for Account<'_> {
    fn with<T>(&self, f: impl FnOnce(&Store) -> std::result::Result<T, String>) -> std::result::Result<T, String> {
        let open = self.state.workspace();
        if open.account != Some(self.id) {
            return Err("Another account's projects are open now.".into());
        }
        f(&open.store)
    }
}

/// Definitely not carried out, so there is no use in sending the same again.
fn is_refused(f: &Failure) -> bool {
    f.status.is_none() && !["network", "local", "signed_out", "session_expired", "not_configured", "rate_limited", "unavailable", "keychain", "unknown", "unknown_device"].contains(&f.code.as_str())
}

/// One project at a time: a round, a copy and a choice of the person's never mix.
static ONE: Mutex<()> = Mutex::new(());

/// Brings a project and the account to the same state, or leaves both as they are and says what is to be decided.
fn round(shelf: &impl Shelf, remote: &Remote, id: &str, choices: Option<(i64, HashMap<String, Choice>)>) -> Result<()> {
    let out = go(shelf, remote, id, choices);
    if let Err(e) = &out {
        // No connection is nothing to report: it is tried again.
        let (status, message) = match e.code.as_str() {
            "gone" => ("gone", None),
            _ if e.is_network() || ["signed_out", "session_expired", "busy"].contains(&e.code.as_str()) => ("waiting", None),
            _ => ("error", Some(e.message.as_str())),
        };
        shelf.with(|s| if s.is_linked(id)? { s.set_status(id, status, message) } else { Ok(()) })?;
    }
    out
}

fn go(shelf: &impl Shelf, remote: &Remote, id: &str, choices: Option<(i64, HashMap<String, Choice>)>) -> Result<()> {
    for _ in 0..ROUNDS {
        // 1. What was sent, or was about to be, comes first.
        if let Some(pending) = shelf.with(|s| s.pending(id))? {
            let answer = shelf.with(|s| s.uploads(&pending)).map_err(Failure::from).and_then(|files| {
                for f in files {
                    deliver(shelf, remote, f)?;
                }
                remote.send(pending.function(), &pending.request)
            });
            match answer {
                Ok(Answer::Committed(done)) => shelf.with(|s| s.delivered(id, &pending, &done))?,
                Ok(Answer::Conflict) => shelf.with(|s| s.drop_pending(id))?,
                Err(e) if is_refused(&e) => {
                    shelf.with(|s| s.drop_pending(id))?;
                    match e.code.as_str() {
                        "project_exists" => shelf.with(|s| s.already_there(id))?,
                        "content_missing" => shelf.with(|s| s.drop_uploads(id))?,
                        "not_found" => return Err(Failure::new("gone", "")),
                        // Moved to the trash there a moment ago: found out by reading the manifest.
                        "project_deleted" => {}
                        _ => return Err(e),
                    }
                }
                Err(e) => return Err(e),
            }
            continue;
        }
        let Some(linked) = shelf.with(|s| s.linked(id))?.filter(|l| !l.paused) else { return Ok(()) };
        // 2. What the account has now.
        if let Some(have) = linked.revision {
            let m = remote.manifest(id).map_err(|e| if e.code == "not_found" { Failure::new("gone", "") } else { e })?;
            if m.revision != have || linked.status == "conflict" || linked.status == "deleted" {
                let missing = shelf.with(|s| s.missing(&m))?;
                let got = missing.iter().map(|f| f.sha256.clone()).zip(remote.contents(id, &missing)?).collect();
                // Only says which revision marks a deletion, for a file that is deleted there and kept here.
                let gone = match remote.changes(id, have) {
                    Ok(c) => c.files.into_iter().filter(|f| f.deleted).map(|f| (f.file_id, f.revision_id)).collect(),
                    Err(e) if e.code == "revision_unknown" => HashMap::new(),
                    Err(e) => return Err(e),
                };
                if shelf.with(|s| s.take_in(&m, &got, &gone, choices.as_ref()))? == Taken::Undecided {
                    return Ok(());
                }
            }
        }
        // 3. What this Mac has besides.
        if shelf.with(|s| s.prepare(id, &remote.who))?.is_none() {
            let revision = shelf.with(|s| {
                s.set_status(id, "synced", None)?;
                Ok(s.linked(id)?.and_then(|l| l.revision))
            })?;
            if let Some(r) = revision.filter(|r| Some(*r) != linked.revision || linked.status != "synced") {
                // Only for the list of devices: nothing depends on it.
                let _ = remote.acknowledge(id, r);
            }
            return Ok(());
        }
    }
    Err(Failure::new("busy", "The project is being changed on another device. It is tried again in a moment."))
}

/// Uploads one large file, going on from where an earlier try stopped.
fn deliver(shelf: &impl Shelf, remote: &Remote, f: records::Upload) -> Result<()> {
    let mut url = f.url;
    for _ in 0..3 {
        match remote.session.ask(remote.who.account, |cloud, token| upload::step(cloud, token, &f.path, &f.bytes, url.as_deref()))? {
            upload::Step::Done => return Ok(shelf.with(|s| s.upload_at(&f.revision_id, None))?),
            upload::Step::At(at) => {
                shelf.with(|s| s.upload_at(&f.revision_id, Some(&at)))?;
                url = Some(at);
            }
        }
    }
    Err(Failure::new("storage", "The account's storage didn't take a file."))
}

/// Copies a project of the account to this Mac, under the same id. One that is here already is only brought up to date.
fn copy_here(shelf: &impl Shelf, remote: &Remote, id: &str) -> Result<()> {
    if shelf.with(|s| s.find(id))?.is_some() {
        shelf.with(|s| s.link(id))?;
        return round(shelf, remote, id, None);
    }
    let m = remote.manifest(id)?;
    if m.kind != "hdl" || !["verilog", "systemverilog", "vhdl"].contains(&m.language.as_str()) {
        return Err(Failure::new("local", "That project was made with the logic circuit editor, which this app doesn't have. It opens on the website."));
    }
    if m.deleted_at.is_some() {
        return Err(Failure::new("local", "That project is in your account's trash. Restore it on the website first."));
    }
    let missing = shelf.with(|s| s.missing(&m))?;
    let got = missing.iter().map(|f| f.sha256.clone()).zip(remote.contents(id, &missing)?).collect();
    shelf.with(|s| s.take_new(&m, &got))?;
    round(shelf, remote, id, None)
}

/// The project was moved to the trash in the account while it was edited here, and the person wants it back there.
fn put_back(shelf: &impl Shelf, remote: &Remote, id: &str) -> Result<()> {
    let m = remote.manifest(id)?;
    if m.deleted_at.is_some() {
        let request = json!({ "p_operation": Uuid::new_v4(), "p_device": remote.who.device, "p_project": id, "p_base_revision": m.revision, "p_changes": [], "p_settings": { "trashed": false } });
        if let Answer::Conflict = remote.send("chip_lab_sync_commit", &request)? {
            return Err(Failure::new("busy", "The project is being changed on another device. Try again."));
        }
    }
    round(shelf, remote, id, None)
}

// ---------------------------------------------------------------------------------------------------- the thread

/// Without any notice, the account is asked this often whether something changed.
const ASK: Duration = Duration::from_secs(if cfg!(feature = "self-test") { 2 } else { 60 });
/// A saved change waits this long, so that a stretch of typing isn't sent letter by letter.
const SETTLE: Duration = Duration::from_secs(if cfg!(feature = "self-test") { 1 } else { 3 });
const MAX_BACKOFF: Duration = Duration::from_secs(15 * 60);

pub enum Nudge {
    /// Something was saved here.
    Saved,
    /// The account says that something changed, or the connection to its notices is new, so some may have been missed.
    Look,
}

pub struct Sync {
    nudge: Mutex<Sender<Nudge>>,
    nudges: Mutex<Option<Receiver<Nudge>>>,
}
impl Default for Sync {
    fn default() -> Self {
        let (nudge, nudges) = channel();
        Self { nudge: Mutex::new(nudge), nudges: Mutex::new(Some(nudges)) }
    }
}
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Default)]
struct Later {
    tries: u32,
    at: Option<Instant>,
}
impl Later {
    fn put_off(&mut self) {
        self.tries = (self.tries + 1).min(10);
        self.at = Some(Instant::now() + (Duration::from_secs(5) * 2u32.pow(self.tries)).min(MAX_BACKOFF));
    }
    fn is_due(&self) -> bool {
        self.at.is_none_or(|t| t <= Instant::now())
    }
}

impl Sync {
    pub fn nudge(&self, n: Nudge) {
        let _ = lock(&self.nudge).send(n);
    }

    pub fn start(app: &AppHandle) {
        let Some(nudges) = lock(&app.state::<Self>().nudges).take() else { return };
        notices::listen(app.clone());
        let app = app.clone();
        std::thread::spawn(move || {
            let mut later: HashMap<String, Later> = HashMap::new();
            let mut asked: Option<(Uuid, Instant)> = None;
            let mut look = true;
            loop {
                match nudges.recv_timeout(if cfg!(feature = "self-test") { Duration::from_secs(1) } else { Duration::from_secs(5) }) {
                    Ok(n) => {
                        look |= matches!(n, Nudge::Look);
                        if matches!(n, Nudge::Saved) {
                            std::thread::sleep(SETTLE);
                        }
                        while let Ok(n) = nudges.try_recv() {
                            look |= matches!(n, Nudge::Look);
                        }
                    }
                    Err(RecvTimeoutError::Timeout) => {}
                    Err(RecvTimeoutError::Disconnected) => return,
                }
                let session = app.state::<Session>();
                if !session.is_online() {
                    // Whatever was missed meanwhile is asked for when the connection is back.
                    look = true;
                    later.clear();
                    continue;
                }
                let Ok(remote) = Remote::new(&session) else { continue };
                let account = remote.who.account;
                look |= asked.is_none_or(|(a, t)| a != account || t.elapsed() >= ASK);
                match pass(&app.state::<AppState>(), &remote, look, &mut later) {
                    Ok(changed) => {
                        if look {
                            asked = Some((account, Instant::now()));
                            session.synchronized(account);
                        }
                        look = false;
                        if changed {
                            windows::tell_all(&app, "sync");
                            windows::tell_all(&app, "files-changed");
                        }
                    }
                    Err(e) => {
                        log::info!("synchronization waits ({})", e.code);
                        // Not in every round: a database without the service, or trouble there.
                        if !e.is_network() {
                            asked = Some((account, Instant::now()));
                            look = false;
                        }
                    }
                }
            }
        });
    }
}

/// Goes through the projects that need it. Answers whether anything the pages show has changed.
fn pass(state: &AppState, remote: &Remote, look: bool, later: &mut HashMap<String, Later>) -> Result<bool> {
    let shelf = Account { state, id: remote.who.account };
    let states = || shelf.with(|s| Ok(json!([s.sync_states()?, s.list(false)?.iter().chain(&s.list(true)?).map(|p| p["revision"].clone()).collect::<Vec<_>>()])));
    let before = states()?;
    let (known, waiting) = shelf.with(|s| s.synchronized())?;
    let mut due: Vec<String> = waiting.into_iter().filter(|id| later.get(id).is_none_or(Later::is_due)).collect();
    if look && !known.is_empty() {
        let r = remote.reconcile(&Value::Object(known))?;
        // Those this Mac doesn't have are only listed (Cloud projects): copying one is the person's choice.
        let moved = r.projects.into_iter().filter(|p| p.known_revision.is_some()).map(|p| p.project_id).chain(r.gone);
        for id in moved {
            later.remove(&id);
            if !due.contains(&id) {
                due.push(id);
            }
        }
    }
    for id in due {
        let _one = lock(&ONE);
        let done = round(&shelf, remote, &id, None);
        let settled = shelf.with(|s| Ok(s.linked(&id)?.is_none_or(|l| l.status == "synced")))?;
        match done {
            Ok(()) if settled => drop(later.remove(&id)),
            // The person has to choose, or it can't be done as it is: looked at again now and then.
            Ok(()) => later.entry(id).or_default().put_off(),
            Err(e) => {
                log::info!("a project wasn't synchronized ({})", e.code);
                later.entry(id).or_default().put_off();
                if e.is_network() || ["signed_out", "session_expired", "unavailable"].contains(&e.code.as_str()) {
                    return Err(e);
                }
            }
        }
    }
    Ok(before != states()?)
}

// ---------------------------------------------------------------------------------------------------- the pages

fn asked(app: &AppHandle, projects: &Projects, session: &Session, work: impl FnOnce(&Remote) -> Result<()>) -> Result<()> {
    let remote = Remote::new(session)?;
    if projects.account() != Some(remote.who.account) {
        return Err(Failure::new("signed_out", "Sign in first."));
    }
    let done = {
        let _one = lock(&ONE);
        work(&remote)
    };
    windows::tell_all(app, "sync");
    windows::tell_all(app, "files-changed");
    done
}

/// How each project that is kept in the account stands.
#[tauri::command(async)]
pub fn sync_status(projects: Projects) -> std::result::Result<Vec<Value>, String> {
    projects.with(|s| s.sync_states())
}
/// Turns synchronization of a project on. It is sent now if there is a connection, and otherwise when there is one.
#[tauri::command(async)]
pub fn sync_link(app: AppHandle, projects: Projects, session: State<Session>, id: String) -> Result<()> {
    if projects.account().is_none() {
        return Err(Failure::new("signed_out", "Sign in first."));
    }
    projects.with(|s| s.link(&id))?;
    now(&app, &projects, &session, &id, None)
}
/// Turns it off again. Both copies stay as they are.
#[tauri::command(async)]
pub fn sync_pause(app: AppHandle, projects: Projects, id: String) -> std::result::Result<(), String> {
    let _one = lock(&ONE);
    projects.with(|s| s.pause(&id))?;
    windows::tell_all(&app, "sync");
    Ok(())
}
fn now(app: &AppHandle, projects: &Projects, session: &Session, id: &str, choices: Option<(i64, HashMap<String, Choice>)>) -> Result<()> {
    match asked(app, projects, session, |remote| round(projects, remote, id, choices)) {
        // It is kept, and goes out by itself.
        Err(e) if e.is_network() => Ok(()),
        out => out,
    }
}
#[tauri::command(async)]
pub fn sync_now(app: AppHandle, projects: Projects, session: State<Session>, id: String) -> Result<()> {
    asked(&app, &projects, &session, |remote| round(&projects, remote, &id, None))
}
/// The person's choice for each file in conflict, by the file's id. `seen`: the account's revision they were looking at.
#[tauri::command(async)]
pub fn sync_resolve(app: AppHandle, projects: Projects, session: State<Session>, id: String, seen: i64, choices: HashMap<String, Choice>) -> Result<()> {
    asked(&app, &projects, &session, |remote| round(&projects, remote, &id, Some((seen, choices))))
}
#[tauri::command(async)]
pub fn sync_put_back(app: AppHandle, projects: Projects, session: State<Session>, id: String) -> Result<()> {
    asked(&app, &projects, &session, |remote| put_back(&projects, remote, &id))
}
#[tauri::command(async)]
pub fn sync_conflict(projects: Projects, id: String, path: String) -> std::result::Result<Value, String> {
    projects.with(|s| s.conflict_texts(&id, &path))
}
#[tauri::command(async)]
pub fn sync_copy_here(app: AppHandle, projects: Projects, session: State<Session>, id: String) -> Result<()> {
    asked(&app, &projects, &session, |remote| copy_here(&projects, remote, &id))
}
/// The runs the account has for a project, made on the website.
#[tauri::command(async)]
pub fn sync_runs(projects: Projects, session: State<Session>, id: String) -> Result<Value> {
    let remote = Remote::new(&session)?;
    if projects.account() != Some(remote.who.account) {
        return Err(Failure::new("signed_out", "Sign in first."));
    }
    remote.runs(&crate::store::checked_id(&id)?)
}
/// The project's files at one of its last revisions on this Mac, to compare an editor's copy with.
#[tauri::command(async)]
pub fn project_files_at(projects: Projects, id: String, revision: i64) -> std::result::Result<Option<crate::folder::Files>, String> {
    projects.with(|s| s.files_at(&id, revision))
}


#[cfg(test)]
mod tests;
