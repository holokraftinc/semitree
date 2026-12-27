//! Synchronization of projects with the person's Semitree account, the same as the website uses (docs/CHIP_LAB_SYNC.md; this
//! app's side is docs/CHIP_LAB_MAC_SYNC.md). Only projects the person turned it on for are sent; the rest never leave this Mac.
//!
//! - queue.rs: the durable list of single changes and downloads, and what came of each
//! - merge.rs: puts two copies together, file by file, or says what is in conflict
//! - text_merge.rs: puts two texts of one file together line by line, to offer to the person
//! - records.rs: what the project records know about it; every decision is made there, in one transaction
//! - api.rs, upload.rs: the account's side: database functions, and resumable uploads of large files
//! - notices.rs: hears that something changed in the account. A hint only: it says when to look
//! - results.rs: compiles and simulations made here that the person wants in the account too
//! - service.rs: the thread that keeps going, and what the pages can ask for
//! - this file: one round for one project
//!
//! A change is written down with an operation id before it is sent, and sent like that until there is an answer, so an
//! interruption anywhere loses nothing and nothing is carried out twice.
mod api;
pub mod merge;
mod notices;
mod queue;
mod records;
pub mod results;
pub mod service;
mod text_merge;
mod upload;

pub use queue::RECOVERY_DAYS;
pub use service::{Nudge, Sync};
use service::Later;

use crate::{account::{health::Part, Failure}, store::Store};
use api::{Answer, Remote};
use records::Taken;
use serde_json::json;
use std::{
    collections::{HashMap, HashSet},
    sync::{Mutex, MutexGuard},
};
use uuid::Uuid;

type Result<T> = std::result::Result<T, Failure>;

/// How often a round may find that the account has moved on meanwhile before it is left for later.
const ROUNDS: usize = 8;
/// Changes that one round sends at most, for a project whose changes have to go one by one.
const STEPS: usize = 1_000;

/// The records, taken for a moment at a time: never while something is asked of the account.
pub trait Shelf {
    fn with<T>(&self, f: impl FnOnce(&Store) -> std::result::Result<T, String>) -> std::result::Result<T, String>;
}
/// Definitely not carried out, so there is no use in sending the same again.
fn is_refused(f: &Failure) -> bool {
    f.status.is_none() && !["network", "local", "signed_out", "session_expired", "not_configured", "rate_limited", "unavailable", "keychain", "unknown", "unknown_device"].contains(&f.code.as_str())
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
/// One project at a time: a round, a copy and a choice of the person's never mix.
static ONE: Mutex<()> = Mutex::new(());

/// Brings a project and the account to the same state, or leaves both as they are and says what is to be decided.
fn round(shelf: &impl Shelf, remote: &Remote, id: &str) -> Result<()> {
    let out = go(shelf, remote, id);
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

fn go(shelf: &impl Shelf, remote: &Remote, id: &str) -> Result<()> {
    // Files whose upload the storage can't take just now. The others go on without them.
    let mut later: HashSet<String> = HashSet::new();
    let mut trouble = None;
    let mut overtaken = 0;
    for _ in 0..STEPS {
        // 1. What was sent, or was about to be, comes first.
        if let Some(pending) = shelf.with(|s| s.pending(id))? {
            match send(shelf, remote, id, &pending)? {
                Sent::Done => {}
                Sent::Overtaken => overtaken += 1,
                Sent::Without(file, e) => {
                    if e.status.is_some_and(|s| s >= 500) {
                        later.insert(file);
                        trouble = Some(e);
                    }
                }
            }
            if overtaken >= ROUNDS {
                break;
            }
            continue;
        }
        let Some(linked) = shelf.with(|s| s.linked(id))?.filter(|l| !l.paused) else { return Ok(()) };
        // 2. What the account has now.
        if let Some(have) = linked.revision {
            let m = remote.manifest(id).map_err(|e| if e.code == "not_found" { Failure::new("gone", "") } else { e })?;
            shelf.with(|s| s.seen_there(id, m.revision))?;
            if m.revision != have || linked.is_partly_open() || linked.status == "conflict" || linked.status == "deleted" {
                fetch(shelf, remote, &m)?;
                // Only says which revision marks a deletion, for a file that is deleted there and kept here.
                let gone = match remote.changes(id, have) {
                    Ok(c) => c.files.into_iter().filter(|f| f.deleted).map(|f| (f.file_id, f.revision_id)).collect(),
                    Err(e) if e.code == "revision_unknown" => HashMap::new(),
                    Err(e) => return Err(e),
                };
                let taken = shelf.with(|s| s.take_in(&m, &gone))?;
                // Who made the other copy, and when: shown with a conflict.
                for revision in shelf.with(|s| s.unknown_revisions(id))? {
                    if let Some((at, client)) = remote.about(&revision) {
                        shelf.with(|s| s.know_revision(&revision, &at, &client))?;
                    }
                }
                if taken == Taken::Undecided {
                    return Ok(());
                }
            }
        }
        // 3. What this Mac has besides.
        if shelf.with(|s| s.prepare(id, &remote.who, &later))?.is_none() {
            if let Some(e) = trouble {
                return Err(e);
            }
            let now = shelf.with(|s| {
                s.rest(id)?;
                s.linked(id)
            })?;
            if let Some(r) = now.and_then(|l| l.revision).filter(|r| Some(*r) != linked.revision || linked.status != "synced") {
                // Only for the list of devices: nothing depends on it.
                let _ = remote.acknowledge(id, r);
            }
            return Ok(());
        }
    }
    Err(Failure::new("busy", "The project is being changed on another device. It is tried again in a moment."))
}

enum Sent {
    Done,
    /// Nothing was changed there. What is to be sent has to be worked out again.
    Overtaken,
    /// The storage didn't take this file.
    Without(String, Failure),
}

fn send(shelf: &impl Shelf, remote: &Remote, id: &str, pending: &records::Pending) -> Result<Sent> {
    shelf.with(|s| s.trying(&pending.operation))?;
    let mut answer = Ok(());
    for f in shelf.with(|s| s.uploads(pending))? {
        answer = deliver(shelf, remote, &f);
        // Answered, and it wasn't about who is asking or how often: it is this one file.
        let this_file = |e: &Failure| e.code.starts_with("storage") && !e.status.is_some_and(|s| [401, 408, 429].contains(&s));
        if let Some(e) = answer.as_ref().err().filter(|e| this_file(e)) {
            shelf.with(|s| s.without_upload(id, pending, &f.revision_id, &e.message, e.status.is_some_and(|s| s >= 500)))?;
            return Ok(Sent::Without(pending.file_of(&f.revision_id), e.clone()));
        }
        if answer.is_err() {
            break;
        }
    }
    match answer.and_then(|()| remote.send(pending.function(), &pending.request)) {
        Ok(Answer::Committed(done)) => {
            shelf.with(|s| s.delivered(id, pending, &done))?;
            return Ok(Sent::Done);
        }
        Ok(Answer::Conflict) => shelf.with(|s| s.drop_pending(id))?,
        Err(e) if is_refused(&e) => match e.code.as_str() {
            "project_exists" => shelf.with(|s| s.drop_pending(id).and_then(|()| s.already_there(id)))?,
            "content_missing" => shelf.with(|s| s.drop_uploads(id).and_then(|()| s.drop_pending(id)))?,
            // Moved to the trash there a moment ago: found out by reading the manifest.
            "project_deleted" | "operation_mismatch" => shelf.with(|s| s.drop_pending(id))?,
            "not_found" => {
                shelf.with(|s| s.drop_pending(id))?;
                return Err(Failure::new("gone", ""));
            }
            // The account is full, not this file wrong.
            "limit_exceeded" if pending.kind == "create" => {
                shelf.with(|s| s.drop_pending(id))?;
                return Err(e);
            }
            _ => {
                shelf.with(|s| s.refused(id, pending, &e.message))?;
                return Ok(Sent::Done);
            }
        },
        Err(e) => {
            shelf.with(|s| s.not_reached(&pending.operation, &e.message))?;
            return Err(e);
        }
    }
    Ok(Sent::Overtaken)
}

/// Gets the contents of a revision that this Mac doesn't have. Each is kept as it arrives, so an interruption costs little.
fn fetch(shelf: &impl Shelf, remote: &Remote, m: &api::Manifest) -> Result<()> {
    let id = &m.project_id;
    let missing = shelf.with(|s| s.missing(m))?;
    let linked = shelf.with(|s| {
        let linked = s.is_linked(id)?;
        if linked {
            s.drop_downloads(id, &missing.iter().map(|f| f.revision_id.as_str()).collect())?;
            s.note_downloads(id, &missing, m.revision)?;
        }
        Ok(linked)
    })?;
    let out = remote.contents(id, &missing, |f, bytes| Ok(shelf.with(|s| s.keep_download(f, bytes))?));
    if let Err(e) = &out {
        if linked {
            shelf.with(|s| s.downloads_stopped(id, &e.message))?;
        }
    }
    out
}

/// Uploads one large file, going on from where an earlier try stopped.
fn deliver(shelf: &impl Shelf, remote: &Remote, f: &records::Upload) -> Result<()> {
    let mut url = f.url.clone();
    for _ in 0..3 {
        match remote.session.ask_of(Part::Storage, remote.who.account, |cloud, token| upload::step(cloud, token, &f.path, &f.bytes, url.as_deref()))? {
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
        return round(shelf, remote, id);
    }
    let m = remote.manifest(id)?;
    if m.kind != "hdl" || !["verilog", "systemverilog", "vhdl"].contains(&m.language.as_str()) {
        return Err(Failure::new("local", "That project was made with the logic circuit editor, which this app doesn't have. It opens on the website."));
    }
    if m.deleted_at.is_some() {
        return Err(Failure::new("local", "That project is in your account's trash. Restore it on the website first."));
    }
    fetch(shelf, remote, &m)?;
    shelf.with(|s| s.take_new(&m))?;
    round(shelf, remote, id)
}

/// Takes a project's copy off this Mac, after making sure at this moment that the account has the same files. What only this
/// Mac has goes only if the person typed the project's name.
fn remove_copy(shelf: &impl Shelf, remote: &Remote, id: &str, confirm: Option<&str>) -> Result<()> {
    let refuse = |m: &str| Err(Failure::new("local", m));
    let p = shelf.with(|s| s.find(id))?.ok_or_else(|| Failure::new("local", "That project isn't here any more."))?;
    let Some(l) = shelf.with(|s| s.linked(id))? else { return refuse("This project is only on this Mac. Nothing else has a copy of it.") };
    if p.folder.is_some() {
        return refuse("This project is in a folder of yours. Chip Lab doesn't delete from your own folders.");
    }
    if shelf.with(|s| Ok(s.sync_states()?.iter().any(|x| x["project"] == id && x["keepOffline"] == true)))? {
        return refuse("This project is kept on this Mac. Turn that off first.");
    }
    if !l.paused {
        round(shelf, remote, id)?;
    }
    let m = remote.manifest(id).map_err(|e| if e.code == "not_found" { Failure::new("local", "Your account doesn't have this project any more, so this is the only copy.") } else { e })?;
    if m.deleted_at.is_some() {
        return refuse("In your account this project is in the trash. Restore it there first, or this would be the last copy.");
    }
    shelf.with(|s| {
        let mut lost = s.only_here(id)?;
        if !s.is_same_as(&m)? && lost.is_empty() {
            lost.push("files that are different from those in your account".into());
        }
        if !lost.is_empty() && confirm.map(str::trim) != Some(p.name.trim()) {
            return Err(format!("Only this Mac has {}. Type the project's name to remove it anyway.", lost.join(", ")));
        }
        s.drop_copy(id, &m.name, &m.language, m.revision)
    })?;
    Ok(())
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
    round(shelf, remote, id)
}

#[cfg(test)]
mod offline_tests;
#[cfg(test)]
mod tests;
