//! The synchronization service: a thread of its own that doesn't depend on any page being open, and what the pages can ask
//! of it. It only decides when to do something. What there is to do is in the records (queue.rs), so ending the app at any
//! moment costs nothing but time.
use super::{copy_here, lock, put_back, records::Decision, results, round, Remote, Result, Shelf, ONE};
use crate::{
    account::{Failure, Session},
    commands::{AppState, Projects},
    store::Store,
    watch::Watch,
    windows,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        mpsc::{channel, Receiver, RecvTimeoutError, Sender},
        Mutex,
    },
    time::{Duration, Instant, SystemTime},
};
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

const TEST: bool = cfg!(feature = "self-test");
const TICK: Duration = Duration::from_secs(if TEST { 1 } else { 5 });
/// Without any notice, the account is asked this often whether something changed.
const ASK: Duration = Duration::from_secs(if TEST { 2 } else { 60 });
/// A saved change waits until nothing was saved for this long, so that a stretch of typing isn't sent letter by letter…
const QUIET: Duration = Duration::from_secs(if TEST { 1 } else { 3 });
/// …but no longer than this.
const AT_MOST: Duration = Duration::from_secs(if TEST { 3 } else { 30 });
/// How often the folders are compared with the records, whatever the file system told or didn't.
const DISK: Duration = Duration::from_secs(if TEST { 10 } else { 300 });
const MAX_BACKOFF: Duration = Duration::from_secs(15 * 60);
/// The service as a whole is asked again sooner than one project that has trouble.
const MAX_SERVICE_BACKOFF: Duration = Duration::from_secs(5 * 60);
/// More of the clock than of the running time went by: the Mac slept.
const SLEPT: Duration = Duration::from_secs(30);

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

pub enum Nudge {
    /// Something was saved here.
    Saved,
    /// A project was closed: what it left is sent without waiting for more.
    Closed,
    /// The account says that something changed, or the connection to its notices is new, so some may have been missed.
    Look,
    /// The person asked.
    Now,
}

pub struct Sync {
    nudge: Mutex<Sender<Nudge>>,
    nudges: Mutex<Option<Receiver<Nudge>>>,
    /// The project that is being worked on.
    working: Mutex<Option<String>>,
}
impl Default for Sync {
    fn default() -> Self {
        let (nudge, nudges) = channel();
        Self { nudge: Mutex::new(nudge), nudges: Mutex::new(Some(nudges)), working: Mutex::default() }
    }
}

/// When something that failed is tried again: soon at first, and then less and less often.
#[derive(Default)]
pub(super) struct Later {
    tries: u32,
    at: Option<Instant>,
}
impl Later {
    pub(super) fn put_off(&mut self, most: Duration) {
        self.tries = (self.tries + 1).min(10);
        self.at = Some(Instant::now() + (Duration::from_secs(if TEST { 1 } else { 5 }) * 2u32.pow(self.tries)).min(most));
    }
    pub(super) fn is_due(&self) -> bool {
        self.at.is_none_or(|t| t <= Instant::now())
    }
}

/// Saves that haven't been sent yet.
#[derive(Default)]
pub(super) struct Typing {
    first: Option<Instant>,
    last: Option<Instant>,
}
impl Typing {
    pub(super) fn saved(&mut self, at: Instant) {
        self.first.get_or_insert(at);
        self.last = Some(at);
    }
    /// How long to wait still. None: there is nothing to wait for.
    pub(super) fn wait(&self, now: Instant) -> Option<Duration> {
        let until = (self.last? + QUIET).min(self.first? + AT_MOST);
        until.checked_duration_since(now).filter(|d| !d.is_zero())
    }
}

/// Notices that the Mac was asleep: the running time stands still then, and the clock doesn't.
pub(super) struct Awake {
    clock: SystemTime,
    running: Instant,
}
impl Awake {
    pub(super) fn new() -> Self {
        Self { clock: SystemTime::now(), running: Instant::now() }
    }
    pub(super) fn slept(&mut self, clock: SystemTime, running: Instant) -> bool {
        let gone = clock.duration_since(self.clock).unwrap_or_default();
        let ran = running.saturating_duration_since(self.running);
        *self = Self { clock, running };
        gone.saturating_sub(ran) > SLEPT
    }
}

impl Sync {
    pub fn nudge(&self, n: Nudge) {
        let _ = lock(&self.nudge).send(n);
    }
    fn while_working<T>(&self, id: &str, f: impl FnOnce() -> T) -> T {
        *lock(&self.working) = Some(id.into());
        let out = f();
        *lock(&self.working) = None;
        out
    }

    pub fn start(app: &AppHandle) {
        let Some(nudges) = lock(&app.state::<Self>().nudges).take() else { return };
        super::notices::listen(app.clone());
        let app = app.clone();
        std::thread::spawn(move || {
            let mut later: HashMap<String, Later> = HashMap::new();
            let mut service = Later::default();
            let mut asked: Option<(Uuid, Instant)> = None;
            let (mut look, mut typing, mut awake) = (true, Typing::default(), Awake::new());
            let mut disk = Disk::default();
            loop {
                let mut hurry = false;
                let wait = typing.wait(Instant::now()).unwrap_or(TICK).min(TICK);
                let mut take = |n: Nudge| match n {
                    Nudge::Saved => typing.saved(Instant::now()),
                    Nudge::Closed => hurry = true,
                    Nudge::Look => look = true,
                    Nudge::Now => (hurry, look) = (true, true),
                };
                match nudges.recv_timeout(wait) {
                    Ok(n) => {
                        take(n);
                        while let Ok(n) = nudges.try_recv() {
                            take(n);
                        }
                    }
                    Err(RecvTimeoutError::Timeout) => {}
                    Err(RecvTimeoutError::Disconnected) => return,
                }
                let session = app.state::<Session>();
                if awake.slept(SystemTime::now(), Instant::now()) {
                    log::info!("the Mac was asleep; the projects are compared again");
                    (look, hurry) = (true, true);
                    disk.at = None;
                    if session.check(true) {
                        windows::tell_all(&app, "account");
                    }
                }
                // What other programs did to the files is taken in with or without a connection.
                if disk.compare(&app) {
                    windows::tell_all(&app, "sync");
                    windows::tell_all(&app, "files-changed");
                }
                if !session.is_online() {
                    // Whatever was missed meanwhile is asked for when the connection is back.
                    look = true;
                    later.clear();
                    service = Later::default();
                    continue;
                }
                if hurry {
                    later.clear();
                    service = Later::default();
                } else if typing.wait(Instant::now()).is_some() || !service.is_due() {
                    continue;
                }
                typing = Typing::default();
                let Ok(remote) = Remote::new(&session) else { continue };
                let account = remote.who.account;
                look |= asked.is_none_or(|(a, t)| a != account || t.elapsed() >= ASK);
                match pass(&app, &remote, look, &mut later) {
                    Ok(changed) => {
                        service = Later::default();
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
                        // A database without the service, or trouble there, isn't asked at every tick.
                        service.put_off(MAX_SERVICE_BACKOFF);
                        windows::tell_all(&app, "sync");
                        windows::tell_all(&app, "account");
                    }
                }
            }
        });
    }
}

/// Compares the folders of synchronized projects with the records, now and then.
#[derive(Default)]
struct Disk {
    at: Option<Instant>,
    account: Option<Uuid>,
    /// { project: what its folder looked like when it was last read }
    seen: HashMap<String, u64>,
}
impl Disk {
    /// Answers whether anything was found.
    fn compare(&mut self, app: &AppHandle) -> bool {
        let state = app.state::<AppState>();
        let account = state.workspace().account;
        if self.account != account {
            *self = Self { account, ..Self::default() };
        }
        if account.is_none() || self.at.is_some_and(|t| t.elapsed() < DISK) {
            return false;
        }
        self.at = Some(Instant::now());
        let ids: Vec<String> = state.workspace().store.linked_ids().unwrap_or_default();
        let mut found = false;
        for id in ids.into_iter().filter(|id| !app.state::<Watch>().is_busy(id)) {
            let open = state.workspace();
            if open.account != account {
                return found;
            }
            found |= open.store.compare_with_disk(&id, &mut self.seen);
        }
        found
    }
}

/// Goes through the projects that need it. Answers whether anything the pages show has changed.
fn pass(app: &AppHandle, remote: &Remote, look: bool, later: &mut HashMap<String, Later>) -> Result<bool> {
    let shelf = Account { state: &app.state::<AppState>(), id: remote.who.account };
    if shelf.with(|s| s.setting("paused"))?.is_some() {
        return Ok(false);
    }
    let states = || shelf.with(|s| Ok(json!([s.sync_states()?, s.list(false)?.iter().chain(&s.list(true)?).map(|p| p["revision"].clone()).collect::<Vec<_>>()])));
    let before = states()?;
    let (known, waiting) = shelf.with(|s| s.synchronized())?;
    let mut due: Vec<String> = waiting.into_iter().filter(|id| later.get(id).is_none_or(Later::is_due)).collect();
    if look {
        let r = remote.reconcile(&Value::Object(known))?;
        // Those this Mac doesn't have are only listed (Cloud projects): copying one is the person's choice.
        let moved = shelf.with(|s| s.note_reconciled(&r))?;
        for id in moved {
            later.remove(&id);
            if !due.contains(&id) {
                due.push(id);
            }
        }
    }
    let sync = app.state::<Sync>();
    let copies: Vec<String> = shelf.with(|s| s.wanted_copies())?.into_iter().filter(|id| later.get(id).is_none_or(Later::is_due)).collect();
    if !due.is_empty() || !copies.is_empty() {
        windows::tell_all(app, "sync");
    }
    for (id, copy) in copies.into_iter().map(|id| (id, true)).chain(due.into_iter().map(|id| (id, false))) {
        let _one = lock(&ONE);
        let done = sync.while_working(&id, || if copy { copy_wanted(&shelf, remote, &id) } else { round(&shelf, remote, &id) });
        let settled = shelf.with(|s| Ok(s.linked(&id)?.is_none_or(|l| l.status == "synced")))?;
        match done {
            Ok(()) if settled => drop(later.remove(&id)),
            // The person has to choose, or it can't be done as it is: looked at again now and then.
            Ok(()) => later.entry(id).or_default().put_off(MAX_BACKOFF),
            Err(e) => {
                log::info!("a project wasn't synchronized ({})", e.code);
                later.entry(id).or_default().put_off(MAX_BACKOFF);
                // Not this project's trouble: the others would find the same. Storage is only needed by some.
                if e.code == "network" || (e.is_network() && !e.code.starts_with("storage")) || ["signed_out", "session_expired", "unavailable"].contains(&e.code.as_str()) {
                    return Err(e);
                }
            }
        }
    }
    let sent = results::send_waiting(&shelf, remote, later, MAX_BACKOFF)?;
    Ok(sent || before != states()?)
}

/// Copies a project the person asked for. The wish is written down first, so it is carried out even after a restart.
fn copy_wanted(shelf: &impl Shelf, remote: &Remote, id: &str) -> Result<()> {
    shelf.with(|s| s.want_copy(id, true))?;
    let out = copy_here(shelf, remote, id);
    // What can't be done won't be done later either. No connection is another matter.
    if out.as_ref().err().is_none_or(|e| !e.is_network() && !["signed_out", "session_expired"].contains(&e.code.as_str())) {
        shelf.with(|s| s.want_copy(id, false))?;
    }
    out
}

// ---------------------------------------------------------------------------------------------------- the pages

fn asked(app: &AppHandle, projects: &Projects, session: &Session, id: &str, work: impl FnOnce(&Remote) -> Result<()>) -> Result<()> {
    let remote = Remote::new(session)?;
    if projects.account() != Some(remote.who.account) {
        return Err(Failure::new("signed_out", "Sign in first."));
    }
    let done = {
        let _one = lock(&ONE);
        app.state::<Sync>().while_working(id, || {
            windows::tell_all(app, "sync");
            work(&remote)
        })
    };
    windows::tell_all(app, "sync");
    windows::tell_all(app, "files-changed");
    done
}
type Kept<T> = std::result::Result<T, String>;
/// Something the records alone can do. The thread takes it from there.
fn noted<T>(app: &AppHandle, projects: &Projects, f: impl FnOnce(&Store) -> Kept<T>) -> Kept<T> {
    let out = projects.with(f)?;
    app.state::<Sync>().nudge(Nudge::Now);
    windows::tell_all(app, "sync");
    Ok(out)
}

/// How each project that is kept in the account stands.
#[tauri::command(async)]
pub fn sync_status(projects: Projects) -> Kept<Vec<Value>> {
    projects.with(|s| s.sync_states())
}
/// Everything the Sync Centre shows.
#[tauri::command(async)]
pub fn sync_overview(app: AppHandle, projects: Projects, session: State<Session>) -> Kept<Value> {
    let working = lock(&app.state::<Sync>().working).clone();
    projects.with(|s| {
        let (paused, standing, operations) = (s.setting("paused")?.is_some(), s.standing()?, s.operations(50)?);
        let is = |what: &str| standing.iter().any(|p| p["state"] == what);
        let waiting = operations.iter().any(|o| o["finishedAt"].is_null());
        Ok(json!({
            "connection": session.connection(paused, working.is_some(), is("error"), waiting), "paused": paused, "working": working, "projects": standing, "operations": operations,
            "states": s.sync_states()?, "deletedFiles": s.deleted_files()?, "copying": s.wanted_copies()?, "repairedAt": s.setting("repaired")?, "device": s.setting("device")?,
            "lastSynchronized": session.status()["account"]["lastSynchronized"],
        }))
    })
}
/// Turns synchronization of a project on. It is sent now if there is a connection, and otherwise when there is one.
#[tauri::command(async)]
pub fn sync_link(app: AppHandle, projects: Projects, session: State<Session>, id: String) -> Result<()> {
    if projects.account().is_none() {
        return Err(Failure::new("signed_out", "Sign in first."));
    }
    projects.with(|s| s.link(&id))?;
    now(&app, &projects, &session, &id)
}
/// Turns it off again. Both copies stay as they are.
#[tauri::command(async)]
pub fn sync_pause(app: AppHandle, projects: Projects, id: String) -> Kept<()> {
    let _one = lock(&ONE);
    projects.with(|s| s.pause(&id))?;
    windows::tell_all(&app, "sync");
    Ok(())
}
/// Stops all synchronization of this account on this Mac, or goes on with it. Changes are still written down.
#[tauri::command(async)]
pub fn sync_pause_all(app: AppHandle, projects: Projects, on: bool) -> Kept<()> {
    noted(&app, &projects, |s| s.set_setting("paused", on.then_some("1")))
}
fn now(app: &AppHandle, projects: &Projects, session: &Session, id: &str) -> Result<()> {
    match asked(app, projects, session, id, |remote| round(projects, remote, id)) {
        // It is kept, and goes out by itself.
        Err(e) if e.is_network() => Ok(()),
        out => out,
    }
}
/// One project, now.
#[tauri::command(async)]
pub fn sync_now(app: AppHandle, projects: Projects, session: State<Session>, id: String) -> Result<()> {
    asked(&app, &projects, &session, &id, |remote| round(&projects, remote, &id))
}
/// All of them. The thread does it, one after the other.
#[tauri::command(async)]
pub fn sync_all(app: AppHandle, projects: Projects, session: State<Session>) -> Result<()> {
    if session.check(true) {
        windows::tell_all(&app, "account");
    }
    Ok(noted(&app, &projects, |s| s.set_setting("paused", None))?)
}
/// The person's choice for files in conflict, by the file's id. It is kept, and carried out now or when there is a connection.
#[tauri::command(async)]
pub fn sync_resolve(app: AppHandle, projects: Projects, session: State<Session>, id: String, choices: HashMap<String, Decision>) -> Result<()> {
    projects.with(|s| s.decide(&id, choices))?;
    now(&app, &projects, &session, &id)
}
/// Takes a choice back that wasn't carried out yet.
#[tauri::command(async)]
pub fn sync_undecide(app: AppHandle, projects: Projects, id: String, file: String) -> Kept<()> {
    projects.with(|s| s.undecide(&id, &file))?;
    windows::tell_all(&app, "sync");
    Ok(())
}
#[tauri::command(async)]
pub fn sync_put_back(app: AppHandle, projects: Projects, session: State<Session>, id: String) -> Result<()> {
    asked(&app, &projects, &session, &id, |remote| put_back(&projects, remote, &id))
}
#[tauri::command(async)]
pub fn sync_conflict(projects: Projects, id: String, file: String) -> Kept<Value> {
    projects.with(|s| s.conflict(&id, &file))
}
#[tauri::command(async)]
pub fn sync_copy_here(app: AppHandle, projects: Projects, session: State<Session>, id: String) -> Result<()> {
    asked(&app, &projects, &session, &id, |remote| copy_wanted(&projects, remote, &id))
}
/// Tries again what the account refused: for one project, or for all.
#[tauri::command(async)]
pub fn sync_retry(app: AppHandle, projects: Projects, id: Option<String>) -> Kept<()> {
    noted(&app, &projects, |s| s.retry_failed(id.as_deref()))
}
/// Files that disappeared all at once: `delete` them in the account too, or put them back here.
#[tauri::command(async)]
pub fn sync_deletions(app: AppHandle, projects: Projects, id: String, delete: bool) -> Kept<()> {
    noted(&app, &projects, |s| s.settle_deletions(&id, delete))?;
    windows::tell_all(&app, "files-changed");
    Ok(())
}
#[tauri::command(async)]
pub fn sync_restore_deleted(app: AppHandle, projects: Projects, row: i64) -> Kept<String> {
    let id = noted(&app, &projects, |s| s.restore_deleted(row))?;
    windows::tell_all(&app, "files-changed");
    Ok(id)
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
pub fn project_files_at(projects: Projects, id: String, revision: i64) -> Kept<Option<crate::folder::Files>> {
    projects.with(|s| s.files_at(&id, revision))
}
/// Takes a synchronized project's own copy off this Mac, once the account is known to have all of it. storage.rs decides.
#[tauri::command(async)]
pub fn storage_remove_copy(app: AppHandle, projects: Projects, session: State<Session>, id: String, confirm: Option<String>) -> Result<()> {
    if app.state::<Watch>().is_open(&id) {
        return Err(Failure::new("local", "That project is open. Close it first."));
    }
    asked(&app, &projects, &session, &id, |remote| super::remove_copy(&projects, remote, &id, confirm.as_deref()))
}
