//! The durable queue: one row for each change of a file or of a project's settings that the account doesn't have yet, one
//! for each download, and what came of them. A row is written in the same transaction as the change itself, so there is no
//! moment in which a change is saved and not queued.
//!
//! Which rows there have to be always follows from two things that are kept apart from the queue: the project's files, and
//! the account's files when both last agreed (sync_files). `requeue` compares the two and corrects the rows. That is how a
//! change is noticed that no event told of, and how a damaged queue is made again.
//!
//! Rows travel together: a request to the account (sync_pending) carries all changes of a project that are ready, and its
//! id is their `batch`. The account carries a request out once, however often it is sent.
use super::{
    merge::FileState,
    records::{beside, BaseFile, Pending},
};
use crate::{
    db,
    folder::Files,
    schema::sha256,
    store::{checked_id, now, sql, stamp, Project, Result, Source, Store},
};
use chrono::{Duration, Utc};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use uuid::Uuid;

/// Not carried out and not on its way.
const OPEN: &str = "batch is null and type <> 'download' and status in ('pending', 'retry', 'failed', 'conflict')";
/// How long finished rows are kept to look at, and how many of a project.
const KEEP_DAYS: i64 = 30;
const KEEP_ROWS: i64 = 500;
/// A refused change is tried again by itself this often, a few times. The person can ask for it at once.
const TRY_REFUSED_AGAIN: Duration = Duration::hours(1);
const TRIES: i64 = 5;
/// Deleted files can be brought back for this long.
pub const RECOVERY_DAYS: i64 = 30;

/// What `requeue` finds is to be done.
struct Wanted {
    kind: &'static str,
    file: Option<String>,
    path: Option<String>,
    previous: Option<String>,
    folder: Option<String>,
    base: Option<String>,
    payload: Option<String>,
    detail: Option<String>,
}

fn dir(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(d, _)| d)
}
fn name(path: &str) -> &str {
    path.rsplit_once('/').map_or(path, |(_, n)| n)
}

/// { old folder: new folder } where every file of a folder moved to another one under the same name.
fn moved_folders(base: &[BaseFile], mine: &[FileState]) -> HashMap<String, String> {
    let now_at: HashMap<&str, &str> = mine.iter().map(|f| (f.id.as_str(), f.path.as_str())).collect();
    let mut out: HashMap<String, Option<String>> = HashMap::new();
    for f in base.iter().filter(|f| !f.deleted && !dir(&f.path).is_empty()) {
        let to = now_at.get(f.file_id.as_str()).filter(|p| name(p) == name(&f.path) && dir(p) != dir(&f.path)).map(|p| dir(p).to_owned());
        out.entry(dir(&f.path).to_owned()).and_modify(|seen| if *seen != to { *seen = None }).or_insert(to);
    }
    out.into_iter().filter_map(|(from, to)| Some((from, to?))).filter(|(from, _)| !mine.iter().any(|f| dir(&f.path) == from)).collect()
}

impl Store {
    pub(crate) fn setting(&self, name: &str) -> Result<Option<String>> {
        self.db.query_row("select value from sync_settings where name = ?", [name], |r| r.get(0)).optional().map_err(sql)
    }
    pub(crate) fn set_setting(&self, name: &str, value: Option<&str>) -> Result<()> {
        match value {
            Some(v) => self.db.execute("insert into sync_settings values (?1, ?2) on conflict (name) do update set value = ?2", [name, v]),
            None => self.db.execute("delete from sync_settings where name = ?", [name]),
        }
        .map(|_| ())
        .map_err(sql)
    }

    /// Which installation makes the changes, as the account knows it.
    pub(crate) fn known_as(&self, who: &crate::account::session::Identity) -> Result<()> {
        let device = who.device.to_string();
        if self.setting("device")?.as_ref() != Some(&device) {
            self.set_setting("device", Some(&device))?;
            self.db.execute("update sync_operations set device_id = ? where finished_at is null", [&device]).map_err(sql)?;
        }
        Ok(())
    }

    /// Files made here that the account hasn't heard of, by the ids they were given when they were queued.
    pub(crate) fn queued_new(&self, id: &str) -> Result<Vec<FileState>> {
        let mut q = self.db.prepare(&format!("select file_id, path, payload from sync_operations where project_id = ? and type = 'add' and {OPEN}")).map_err(sql)?;
        let rows = q.query_map([id], |r| Ok(FileState { id: r.get(0)?, path: r.get(1)?, sha256: r.get(2)? })).map_err(sql)?;
        rows.collect::<rusqlite::Result<_>>().map_err(sql)
    }

    /// Makes the project's rows say what has to be done from where things are now.
    pub(crate) fn requeue(&self, id: &str) -> Result<()> {
        db::atomic(&self.db, || {
            let (Some(p), Some(l)) = (self.find(id)?, self.linked(id)?) else { return Ok(()) };
            let pending = self.pending(id)?;
            // What is on its way counts as done here: a row for it exists already.
            let base = match &pending {
                Some(n) => n.files.clone(),
                None => self.base(id)?,
            };
            let mine = self.mine(id, &p.names, &base)?;
            let told = |k: &str| pending.as_ref().map(|n| n.settings()[k].clone()).unwrap_or_default();
            let trashed_there = told("trashed").as_bool().unwrap_or(l.trashed);
            let trashed_here = p.deleted_at.is_some();
            let mut wanted = vec![];
            let project = |kind, detail: Option<Value>| Wanted { kind, file: None, path: None, previous: None, folder: None, base: None, payload: None, detail: detail.map(|d| d.to_string()) };
            if l.revision.is_none() && pending.is_none() {
                wanted.push(project("create-project", None));
            }
            if l.revision.is_some() {
                let mut settings = serde_json::Map::new();
                for (key, here, there) in [("name", Some(&p.name), &l.name), ("description", Some(&p.description), &l.description), ("top_module", p.top_module.as_ref().filter(|t| !t.is_empty()), &l.top_module)] {
                    let there = told(key).as_str().map(str::to_owned).or_else(|| there.clone());
                    if let Some(v) = here.filter(|v| there.as_ref() != Some(*v)) {
                        settings.insert(key.into(), json!(v));
                    }
                }
                if !settings.is_empty() && l.revision != Some(0) {
                    wanted.push(project("settings", Some(Value::Object(settings))));
                }
                if trashed_here != trashed_there {
                    wanted.push(project(if trashed_here { "trash" } else { "restore" }, None));
                }
            }
            if !(trashed_here && trashed_there) {
                let folders = moved_folders(&base, &mine);
                let known: HashMap<&str, &BaseFile> = base.iter().map(|f| (f.file_id.as_str(), f)).collect();
                for f in &mine {
                    let was = known.get(f.id.as_str());
                    let live = was.filter(|w| !w.deleted);
                    let previous = live.filter(|w| w.path != f.path).map(|w| w.path.clone());
                    let kind = match live {
                        None => "add",
                        Some(w) if w.sha256 != f.sha256 => "update",
                        Some(w) if dir(&w.path) != dir(&f.path) => "move",
                        Some(w) if w.path != f.path => "rename",
                        Some(_) => continue,
                    };
                    let folder = previous.as_deref().and_then(|w| folders.get(dir(w)).map(|to| format!("{} → {to}", dir(w))));
                    wanted.push(Wanted { kind, file: Some(f.id.clone()), path: Some(f.path.clone()), previous, folder, base: was.map(|w| w.revision_id.clone()), payload: p.names.get(&f.path).cloned(), detail: None });
                }
                for w in base.iter().filter(|w| !w.deleted && !mine.iter().any(|f| f.id == w.file_id)) {
                    wanted.push(Wanted { kind: "delete", file: Some(w.file_id.clone()), path: Some(w.path.clone()), previous: None, folder: None, base: Some(w.revision_id.clone()), payload: None, detail: None });
                }
            }
            self.set_open(&p, l.revision, &wanted)?;
            // A name that no file of the account has is the first name of a new file, which its row knows by now.
            self.db
                .execute("delete from sync_renames where project_id = ?1 and was not in (select path from sync_files where project_id = ?1 and not deleted)", [id])
                .map(|_| ())
                .map_err(sql)
        })
    }

    /// Puts `wanted` in the place of the project's open rows. A row that still says the same is left alone, with its tries.
    fn set_open(&self, p: &Project, base_revision: Option<i64>, wanted: &[Wanted]) -> Result<()> {
        type Row = (String, String, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>);
        let mut open: HashMap<String, Row> = {
            let mut q = self.db.prepare(&format!("select coalesce(file_id, type), id, type, path, previous_path, base_revision_id, payload, detail from sync_operations where project_id = ? and {OPEN}")).map_err(sql)?;
            let rows = q.query_map([&p.id], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)))).map_err(sql)?;
            rows.collect::<rusqlite::Result<_>>().map_err(sql)?
        };
        let device = self.setting("device")?;
        let at = now();
        for w in wanted {
            let key = w.file.clone().unwrap_or_else(|| w.kind.into());
            let seen: Option<(String, String)> = match &w.path {
                Some(path) => self.db.query_row("select source, created_at from file_revisions where project_id = ? and path = ? order by id desc limit 1", [&p.id, path], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(sql)?,
                None => None,
            };
            let (source, modified) = seen.unwrap_or_else(|| ("app".into(), p.updated_at.clone()));
            let bytes: Option<i64> = match &w.payload {
                Some(sha) => self.db.query_row("select length(cast(text as blob)) from texts where sha256 = ?", [sha], |r| r.get(0)).optional().map_err(sql)?,
                None => None,
            };
            let new = (w.kind.to_owned(), w.path.clone(), w.previous.clone(), w.base.clone(), w.payload.clone(), w.detail.clone());
            match open.remove(&key) {
                Some((id, kind, path, previous, base, payload, detail)) if (&kind, &path, &previous, &base, &payload, &detail) == (&new.0, &new.1, &new.2, &new.3, &new.4, &new.5) => {
                    self.db.execute("update sync_operations set base_revision = ?, folder = ? where id = ?", params![base_revision, w.folder, id]).map_err(sql)?;
                }
                // Another state of the same file: it has a revision of its own, and what was refused before may be fine now.
                Some((id, ..)) => {
                    self.db
                        .execute(
                            "update sync_operations set type = ?2, path = ?3, previous_path = ?4, folder = ?5, base_revision = ?6, base_revision_id = ?7, revision_id = ?8, payload = ?9, bytes = ?10, detail = ?11, local_revision = ?12,
                               device_id = ?13, source = ?14, modified_at = ?15, tries = 0, last_error = null, held = case when ?2 = 'delete' then held end, status = case status when 'conflict' then status else 'pending' end where id = ?1",
                            params![id, w.kind, w.path, w.previous, w.folder, base_revision, w.base, Uuid::new_v4().to_string(), w.payload, bytes, w.detail, p.revision, device, source, modified],
                        )
                        .map_err(sql)?;
                }
                None => {
                    self.db
                        .execute(
                            "insert into sync_operations (id, project_id, type, file_id, path, previous_path, folder, base_revision, base_revision_id, revision_id, payload, bytes, detail, local_revision, device_id, source, modified_at, created_at)
                             values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
                            params![Uuid::new_v4().to_string(), p.id, w.kind, w.file, w.path, w.previous, w.folder, base_revision, w.base, Uuid::new_v4().to_string(), w.payload, bytes, w.detail, p.revision, device, source, modified, at],
                        )
                        .map_err(sql)?;
                }
            }
        }
        for (id, ..) in open.into_values() {
            self.db.execute("update sync_operations set status = 'cancelled', finished_at = ?, held = null where id = ?", [&at, &id]).map_err(sql)?;
        }
        Ok(())
    }

    // ------------------------------------------------------------------------------------------------ a request's rows

    /// The files whose changes aren't sent now: in conflict, refused, or waiting for the person's word.
    pub(crate) fn set_aside(&self, id: &str) -> Result<HashSet<String>> {
        let again = stamp(Utc::now() - TRY_REFUSED_AGAIN);
        self.db.execute("update sync_operations set status = 'pending' where project_id = ? and status = 'failed' and tries < ? and attempted_at < ?", params![id, TRIES, again]).map_err(sql)?;
        let mut q = self.db.prepare(&format!("select coalesce(file_id, type) from sync_operations where project_id = ? and {OPEN} and (status in ('conflict', 'failed') or held is not null)")).map_err(sql)?;
        let rows = q.query_map([id], |r| r.get(0)).map_err(sql)?;
        rows.collect::<rusqlite::Result<_>>().map_err(sql)
    }
    /// The revision each queued change will be, so that it has one name from the moment it is made.
    pub(crate) fn queued_revisions(&self, id: &str) -> Result<HashMap<String, String>> {
        let mut q = self.db.prepare(&format!("select file_id, revision_id from sync_operations where project_id = ? and file_id is not null and revision_id is not null and {OPEN}")).map_err(sql)?;
        let rows = q.query_map([id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(sql)?;
        rows.collect::<rusqlite::Result<_>>().map_err(sql)
    }
    /// `files` ({ file: revision }) and `kinds` of project changes go into the request `batch`.
    pub(crate) fn put_in_batch(&self, id: &str, batch: &str, files: &HashMap<String, String>, kinds: &[&str]) -> Result<()> {
        for (file, revision) in files {
            self.db.execute(&format!("update sync_operations set batch = ?1, revision_id = ?2 where project_id = ?3 and file_id = ?4 and {OPEN}"), [batch, revision, id, file]).map_err(sql)?;
        }
        for kind in kinds {
            self.db.execute(&format!("update sync_operations set batch = ?1 where project_id = ?2 and type = ?3 and {OPEN}"), [batch, id, kind]).map_err(sql)?;
        }
        Ok(())
    }
    pub(crate) fn trying(&self, batch: &str) -> Result<()> {
        self.db.execute("update sync_operations set status = 'uploading', tries = tries + 1, attempted_at = ? where batch = ? and finished_at is null", [&now(), batch]).map(|_| ()).map_err(sql)
    }
    pub(crate) fn not_reached(&self, batch: &str, why: &str) -> Result<()> {
        self.db.execute("update sync_operations set status = 'retry', last_error = ? where batch = ? and finished_at is null", [why, batch]).map(|_| ()).map_err(sql)
    }
    /// The account has confirmed the request. Only now are its changes done.
    pub(crate) fn batch_done(&self, id: &str, batch: &str) -> Result<()> {
        let at = now();
        self.db
            .execute(
                "update deleted_files set sent_at = ?1 where project_id = ?2 and sent_at is null and path in (select path from sync_operations where batch = ?3 and type = 'delete')",
                [&at, id, batch],
            )
            .map_err(sql)?;
        self.db.execute("update sync_operations set status = 'committed', finished_at = ?1, last_error = null, held = null where batch = ?2 and finished_at is null", [&at, batch]).map(|_| ()).map_err(sql)
    }
    /// The request wasn't carried out and won't be sent again: its changes are open once more.
    pub(crate) fn release_batch(&self, id: &str, batch: Option<&str>) -> Result<()> {
        // A file that was changed again meanwhile has a newer row.
        self.db
            .execute(
                &format!(
                    "update sync_operations set status = 'cancelled', finished_at = ?1 where project_id = ?2 and batch is not null and batch is coalesce(?3, batch) and finished_at is null
                       and coalesce(file_id, type) in (select coalesce(file_id, type) from sync_operations where project_id = ?2 and {OPEN})"
                ),
                params![now(), id, batch],
            )
            .map_err(sql)?;
        self.db.execute("update sync_operations set batch = null, status = 'pending' where project_id = ?1 and batch is not null and batch is coalesce(?2, batch) and finished_at is null", params![id, batch]).map(|_| ()).map_err(sql)
    }

    /// The account or its storage refused one file for good. The others go on without it.
    pub(crate) fn refuse(&self, id: &str, file: &str, why: &str) -> Result<()> {
        self.db
            .execute(
                &format!("update sync_operations set status = 'failed', last_error = ?1, attempted_at = ?2, tries = max(tries, 1) where project_id = ?3 and coalesce(file_id, type) = ?4 and {OPEN}"),
                [why, &now(), id, file],
            )
            .map(|_| ())
            .map_err(sql)
    }
    /// The person asks for what was refused to be tried again now.
    pub fn retry_failed(&self, id: Option<&str>) -> Result<()> {
        self.db.execute("update sync_operations set status = 'pending', tries = 0, last_error = null where status = 'failed' and project_id = coalesce(?1, project_id)", [id]).map_err(sql)?;
        self.db.execute("update sync_state set one_by_one = 0 where project_id = coalesce(?1, project_id)", [id]).map(|_| ()).map_err(sql)
    }

    // ------------------------------------------------------------------------------------------------ downloads

    pub(crate) fn note_downloads(&self, id: &str, files: &[&super::api::ManifestFile], revision: i64) -> Result<()> {
        let at = now();
        for f in files {
            let known = self
                .db
                .execute("update sync_operations set status = 'downloading', tries = tries + 1, attempted_at = ?1 where project_id = ?2 and type = 'download' and revision_id = ?3 and finished_at is null", [&at, id, &f.revision_id])
                .map_err(sql)?;
            if known == 0 {
                self.db
                    .execute(
                        "insert into sync_operations (id, project_id, type, file_id, path, base_revision, revision_id, payload, bytes, device_id, source, modified_at, status, tries, created_at, attempted_at)
                         values (?1, ?2, 'download', ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'cloud', ?10, 'downloading', 1, ?10, ?10)",
                        params![Uuid::new_v4().to_string(), id, f.file_id, f.path, revision, f.revision_id, f.sha256, f.bytes, self.setting("device")?, at],
                    )
                    .map_err(sql)?;
            }
        }
        Ok(())
    }
    /// Keeps a content of the account's that has just arrived. Its hash is checked here, before anything can use it.
    pub(crate) fn keep_download(&self, file: &super::api::ManifestFile, bytes: &[u8]) -> Result<()> {
        if sha256(bytes) != file.sha256 {
            return Err(format!("The account's copy of {} didn't arrive whole. It is tried again.", file.path));
        }
        let text = crate::folder::decode(bytes).ok_or_else(|| format!("{} in your account isn't plain text, so it can't be kept on this Mac.", file.path))?.text;
        let local = sha256(text.as_bytes());
        db::atomic(&self.db, || {
            self.db.execute("insert or ignore into texts values (?, ?)", [&local, &text]).map_err(sql)?;
            self.db.execute("insert or replace into downloads values (?, ?, ?)", [&file.sha256, &local, &now()]).map_err(sql)?;
            self.db.execute("update sync_operations set status = 'committed', finished_at = ?, last_error = null where type = 'download' and revision_id = ? and finished_at is null", [&now(), &file.revision_id]).map(|_| ()).map_err(sql)
        })
    }
    pub(crate) fn downloads_stopped(&self, id: &str, why: &str) -> Result<()> {
        self.db.execute("update sync_operations set status = 'retry', last_error = ? where project_id = ? and type = 'download' and finished_at is null", [why, id]).map(|_| ()).map_err(sql)
    }
    /// Those of a revision that is no longer wanted: the project has newer ones.
    pub(crate) fn drop_downloads(&self, id: &str, wanted: &HashSet<&str>) -> Result<()> {
        let mut q = self.db.prepare("select id, revision_id from sync_operations where project_id = ? and type = 'download' and finished_at is null").map_err(sql)?;
        let rows: Vec<(String, String)> = q.query_map([id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(sql)?.collect::<rusqlite::Result<_>>().map_err(sql)?;
        for (row, _) in rows.iter().filter(|(_, r)| !wanted.contains(r.as_str())) {
            self.db.execute("update sync_operations set status = 'cancelled', finished_at = ? where id = ?", [&now(), row]).map_err(sql)?;
        }
        Ok(())
    }
    pub(crate) fn downloaded(&self) -> Result<HashMap<String, String>> {
        let mut q = self.db.prepare("select d.sha256, d.local_sha256 from downloads d join texts t on t.sha256 = d.local_sha256").map_err(sql)?;
        let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(sql)?;
        rows.collect::<rusqlite::Result<_>>().map_err(sql)
    }

    // ------------------------------------------------------------------------------------------------ repair

    /// After the start: makes sure that the queue says what has to be done, whatever state it was left in. Answers what had
    /// to be repaired.
    pub(crate) fn check_queue(&self) -> Result<usize> {
        let ids: Vec<String> = {
            let mut q = self.db.prepare("select project_id from sync_state").map_err(sql)?;
            let rows = q.query_map([], |r| r.get(0)).map_err(sql)?;
            rows.collect::<rusqlite::Result<_>>().map_err(sql)?
        };
        let mut repaired = 0;
        for id in &ids {
            let done = db::atomic(&self.db, || {
                let texts: i64 = self
                    .db
                    .query_row("select count(*) from projects p, json_each(p.files) j where p.id = ? and not exists (select 1 from texts t where t.sha256 = j.value)", [id], |r| r.get(0))
                    .map_err(sql)?;
                if texts > 0 {
                    self.texts_from_disk(id)?;
                }
                let pending = self.pending(id)?;
                let lost: i64 = self
                    .db
                    .query_row("select count(*) from sync_operations where project_id = ?1 and batch is not null and finished_at is null and batch is not ?2", params![id, pending.as_ref().map(|p| &p.operation)], |r| r.get(0))
                    .map_err(sql)?;
                if lost > 0 {
                    let mut q = self.db.prepare("select distinct batch from sync_operations where project_id = ?1 and batch is not null and finished_at is null and batch is not ?2").map_err(sql)?;
                    let batches: Vec<String> = q.query_map(params![id, pending.as_ref().map(|p| &p.operation)], |r| r.get(0)).map_err(sql)?.collect::<rusqlite::Result<_>>().map_err(sql)?;
                    for b in batches {
                        self.release_batch(id, Some(&b))?;
                    }
                }
                self.db.execute("update sync_operations set status = 'retry' where project_id = ? and status in ('uploading', 'downloading')", [id]).map_err(sql)?;
                self.requeue(id)?;
                Ok::<_, String>(usize::from(texts > 0 || lost > 0))
            });
            match done {
                Ok(n) => repaired += n,
                // One project's trouble is said with that project, and the others go on.
                Err(e) => self.set_status(id, "error", Some(&e))?,
            }
        }
        repaired += self.setting("unreadable")?.map_or(0, |n| n.parse().unwrap_or(1));
        self.set_setting("unreadable", None)?;
        if repaired > 0 {
            log::warn!("the queue of changes was repaired for {repaired} project(s)");
            self.set_setting("repaired", Some(&now()))?;
        }
        let old = stamp(Utc::now() - Duration::days(KEEP_DAYS));
        self.db.execute("delete from sync_operations where finished_at < ?", [&old]).map_err(sql)?;
        self.db
            .execute("delete from sync_operations where id in (select id from (select id, row_number() over (partition by project_id order by finished_at desc) n from sync_operations where finished_at is not null) where n > ?)", [KEEP_ROWS])
            .map_err(sql)?;
        Ok(repaired)
    }

    /// The records lost a text that a file on the disk still has.
    fn texts_from_disk(&self, id: &str) -> Result<()> {
        let Some(p) = self.find(id)? else { return Ok(()) };
        let there = crate::folder::scan(&self.source_dir(&p), &crate::folder::Look { only: p.only.as_deref(), known: Some(&p.names), skip_output: p.folder.is_some() })?.files;
        self.keep_texts(&there).map(|_| ())
    }

    /// A request that can't be read any more. What it was about is found again by comparing.
    pub(crate) fn forget_pending(&self, id: &str) -> Result<()> {
        log::warn!("a request to the account couldn't be read; it is made again");
        self.db.execute("delete from sync_pending where project_id = ?", [id]).map_err(sql)?;
        let n: i64 = self.setting("unreadable")?.and_then(|n| n.parse().ok()).unwrap_or(0);
        self.set_setting("unreadable", Some(&(n + 1).to_string()))?;
        self.release_batch(id, None)
    }

    // ------------------------------------------------------------------------------------------------ deletions

    pub(crate) fn note_deleted(&self, id: &str, path: &str, sha: &str, source: Source) -> Result<()> {
        // What another device deleted is in the account's history already.
        let sent = (source == Source::Cloud).then(now);
        self.db
            .execute(
                "insert into deleted_files (project_id, path, sha256, bytes, file_id, source, deleted_at, sent_at)
                 select ?1, ?2, ?3, coalesce((select length(cast(text as blob)) from texts where sha256 = ?3), 0), (select file_id from sync_files where project_id = ?1 and path = ?2 and not deleted), ?4, ?5, ?6",
                params![id, path, sha, source.word(), now(), sent],
            )
            .map(|_| ())
            .map_err(sql)
    }

    /// Files that went away outside the app are deletions like any other, unless most of the project went at once: that is
    /// also what a folder looks like that is being moved, or a disk that isn't quite there. Then the person is asked.
    pub(crate) fn hold_deletions(&self, id: &str, had: usize) -> Result<()> {
        let gone: usize = self.db.query_row(&format!("select count(*) from sync_operations where project_id = ? and type = 'delete' and source = 'outside' and {OPEN}"), [id], |r| r.get::<_, i64>(0)).map_err(sql)? as usize;
        if gone > 0 && (gone >= had || (gone >= 3 && gone * 2 > had)) {
            self.db.execute(&format!("update sync_operations set held = 'confirm' where project_id = ? and type = 'delete' and source = 'outside' and {OPEN}"), [id]).map_err(sql)?;
        }
        Ok(())
    }
    /// The person's word on them: `delete` them in the account too, or put them back here.
    pub fn settle_deletions(&self, id: &str, delete: bool) -> Result<()> {
        let id = &checked_id(id)?;
        if delete {
            return self.db.execute("update sync_operations set held = null where project_id = ? and held = 'confirm'", [id]).map(|_| ()).map_err(sql);
        }
        let rows: Vec<(String, String)> = {
            let mut q = self.db.prepare(&format!("select o.path, f.local_sha256 from sync_operations o join sync_files f on f.project_id = o.project_id and f.file_id = o.file_id where o.project_id = ? and held = 'confirm' and {OPEN}").replace("type", "o.type").replace("status in", "o.status in")).map_err(sql)?;
            let rows = q.query_map([id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(sql)?;
            rows.collect::<rusqlite::Result<_>>().map_err(sql)?
        };
        // The text as it was last seen here, which may be newer than the account's.
        let mut back = BTreeMap::new();
        for (path, sha) in rows {
            let last: Option<String> = self.db.query_row("select sha256 from deleted_files where project_id = ? and path = ? and restored_at is null order by id desc limit 1", [id, &path], |r| r.get(0)).optional().map_err(sql)?;
            back.insert(path, last.unwrap_or(sha));
        }
        self.put_back_files(id, back)
    }

    /// The deleted files that can still be brought back, newest first.
    pub fn deleted_files(&self) -> Result<Vec<Value>> {
        let mut q = self
            .db
            .prepare(
                "select d.id, d.project_id, p.name, d.path, d.bytes, d.source, d.deleted_at, d.sent_at from deleted_files d join projects p on p.id = d.project_id
                 where d.restored_at is null and p.deleted_at is null and d.deleted_at >= ? order by d.id desc limit 200",
            )
            .map_err(sql)?;
        let since = stamp(Utc::now() - Duration::days(RECOVERY_DAYS));
        let rows = q
            .query_map([since], |r| {
                Ok(json!({ "id": r.get::<_, i64>(0)?, "project": r.get::<_, String>(1)?, "projectName": r.get::<_, String>(2)?, "path": r.get::<_, String>(3)?, "bytes": r.get::<_, i64>(4)?,
                    "source": r.get::<_, String>(5)?, "deletedAt": r.get::<_, String>(6)?, "sent": r.get::<_, Option<String>>(7)?.is_some() }))
            })
            .map_err(sql)?;
        rows.map(|r| r.map_err(sql)).collect()
    }
    /// Brings one back, beside a file that has its name by now.
    pub fn restore_deleted(&self, row: i64) -> Result<String> {
        let (project, path, sha): (String, String, String) =
            self.db.query_row("select project_id, path, sha256 from deleted_files where id = ? and restored_at is null", [row], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(sql)?.ok_or("That file can't be brought back any more.")?;
        let p = self.current(&project)?.ok_or("That project isn't here any more.")?;
        let path = if p.names.keys().any(|k| k.eq_ignore_ascii_case(&path)) { beside(&path, "restored", &p.names) } else { path };
        self.put_back_files(&project, BTreeMap::from([(path, sha)]))?;
        self.db.execute("update deleted_files set restored_at = ? where id = ?", params![now(), row]).map_err(sql)?;
        Ok(project)
    }
    fn put_back_files(&self, id: &str, files: BTreeMap<String, String>) -> Result<()> {
        let mut p = self.current(id)?.ok_or("That project isn't here any more.")?;
        let had: Files = p.files.clone();
        for (path, text) in self.texts(&files)? {
            p.files.entry(path).or_insert(text);
        }
        db::atomic(&self.db, || {
            crate::folder::apply(&self.source_dir(&p), &had, &p.files)?;
            if p.only.is_some() {
                p.only = Some(p.files.keys().cloned().collect());
            }
            p.revision += 1;
            p.updated_at = now();
            self.write(&p, Source::Restore)?;
            for path in files.keys() {
                self.db.execute("update deleted_files set restored_at = ? where project_id = ? and path = ? and restored_at is null", [&now(), &p.id, path]).map_err(sql)?;
            }
            Ok(())
        })
    }

    // ------------------------------------------------------------------------------------------------ to look at

    /// The rows of the queue for the Sync Centre: what is open first, then what was done last.
    pub fn operations(&self, finished: i64) -> Result<Vec<Value>> {
        let mut q = self
            .db
            .prepare(
                "select * from (select o.id, o.project_id, p.name, o.type, o.file_id, o.path, o.previous_path, o.folder, o.base_revision, o.base_revision_id, o.revision_id, o.payload, o.bytes, o.local_revision, o.device_id, o.modified_at,
                   o.held, o.status, o.tries, o.created_at, o.attempted_at, o.finished_at, o.last_error, o.batch
                 from sync_operations o join projects p on p.id = o.project_id where o.finished_at is null order by o.created_at limit 500)
                 union all select * from (select o.id, o.project_id, p.name, o.type, o.file_id, o.path, o.previous_path, o.folder, o.base_revision, o.base_revision_id, o.revision_id, o.payload, o.bytes, o.local_revision, o.device_id, o.modified_at,
                   o.held, o.status, o.tries, o.created_at, o.attempted_at, o.finished_at, o.last_error, o.batch
                 from sync_operations o join projects p on p.id = o.project_id where o.finished_at is not null and o.status = 'committed' order by o.finished_at desc limit ?)",
            )
            .map_err(sql)?;
        let rows = q
            .query_map([finished], |r| {
                Ok(json!({
                    "id": r.get::<_, String>(0)?, "project": r.get::<_, String>(1)?, "projectName": r.get::<_, String>(2)?, "type": r.get::<_, String>(3)?, "file": r.get::<_, Option<String>>(4)?,
                    "path": r.get::<_, Option<String>>(5)?, "previous": r.get::<_, Option<String>>(6)?, "folder": r.get::<_, Option<String>>(7)?, "baseRevision": r.get::<_, Option<i64>>(8)?, "baseRevisionId": r.get::<_, Option<String>>(9)?,
                    "revisionId": r.get::<_, Option<String>>(10)?, "sha256": r.get::<_, Option<String>>(11)?, "bytes": r.get::<_, Option<i64>>(12)?, "localRevision": r.get::<_, Option<i64>>(13)?, "device": r.get::<_, Option<String>>(14)?,
                    "modifiedAt": r.get::<_, String>(15)?, "held": r.get::<_, Option<String>>(16)?, "status": r.get::<_, String>(17)?, "tries": r.get::<_, i64>(18)?, "createdAt": r.get::<_, String>(19)?,
                    "attemptedAt": r.get::<_, Option<String>>(20)?, "finishedAt": r.get::<_, Option<String>>(21)?, "error": r.get::<_, Option<String>>(22)?, "batch": r.get::<_, Option<String>>(23)?,
                }))
            })
            .map_err(sql)?;
        rows.map(|r| r.map_err(sql)).collect()
    }
}

impl Pending {
    /// What the request says about the project itself.
    pub(crate) fn settings(&self) -> &Value {
        &self.request[if self.kind == "create" { "p_project" } else { "p_settings" }]
    }
}

// ---------------------------------------------------------------------------------------------------- the service's notes

impl Store {
    pub(crate) fn linked_ids(&self) -> Result<Vec<String>> {
        let mut q = self.db.prepare("select s.project_id from sync_state s join projects p on p.id = s.project_id where p.deleted_at is null").map_err(sql)?;
        let rows = q.query_map([], |r| r.get(0)).map_err(sql)?;
        rows.collect::<rusqlite::Result<_>>().map_err(sql)
    }

    /// Takes in what happened to a project's files without the app hearing of it. A folder that can't be read now is not a
    /// project whose files are gone, so nothing is changed then. Answers whether anything was found.
    pub(crate) fn compare_with_disk(&self, id: &str, seen: &mut HashMap<String, u64>) -> bool {
        let Ok(Some(p)) = self.find(id) else { return false };
        let dir = self.source_dir(&p);
        let look = crate::folder::Look { only: p.only.as_deref(), known: None, skip_output: p.folder.is_some() };
        let print = crate::folder::fingerprint(&dir, &look);
        if print.is_some() && print.as_ref() == seen.get(id) {
            return false;
        }
        match self.refreshed(id, Source::Outside) {
            Ok(now) => {
                if let Some(f) = print {
                    seen.insert(id.into(), f);
                }
                now.is_some_and(|n| n.revision != p.revision)
            }
            Err(e) => {
                log::warn!("a project's files couldn't be compared: {e}");
                false
            }
        }
    }

    /// Projects of the account that the person wants on this Mac and that aren't here yet.
    pub(crate) fn wanted_copies(&self) -> Result<Vec<String>> {
        let mut q = self.db.prepare("select substr(name, 6) from sync_settings where name like 'copy:%'").map_err(sql)?;
        let rows = q.query_map([], |r| r.get(0)).map_err(sql)?;
        rows.collect::<rusqlite::Result<_>>().map_err(sql)
    }
    pub(crate) fn want_copy(&self, id: &str, on: bool) -> Result<()> {
        self.set_setting(&format!("copy:{}", checked_id(id)?), on.then_some(&now()))
    }

    /// Keeps what the account said about all of its projects. Answers which of those here have something new there.
    pub(crate) fn note_reconciled(&self, r: &super::api::Reconciled) -> Result<Vec<String>> {
        db::atomic(&self.db, || {
            let mut out = vec![];
            for p in &r.projects {
                match self.linked(&p.project_id)? {
                    Some(l) => {
                        self.seen_there(&p.project_id, p.revision)?;
                        if !l.paused {
                            out.push(p.project_id.clone());
                        }
                    }
                    None if p.deleted_at.is_some() || p.kind != "hdl" => drop(self.db.execute("delete from cloud_projects where id = ?", [&p.project_id]).map_err(sql)?),
                    None => {}
                }
                if p.deleted_at.is_none() && p.kind == "hdl" {
                    self.db.execute("insert or replace into cloud_projects values (?, ?, ?, ?, ?, ?)", params![p.project_id, p.name, p.language, p.revision, p.updated_at, now()]).map_err(sql)?;
                }
            }
            for id in &r.gone {
                self.db.execute("delete from cloud_projects where id = ?", [id]).map_err(sql)?;
                if self.linked(id)?.is_some_and(|l| !l.paused) {
                    out.push(id.clone());
                }
            }
            Ok(out)
        })
    }

    /// Each project in one word, on this Mac and in the account, with what else is true of it:
    /// local-only, cloud-only, synced, pending, cloud-changes, conflict or error.
    pub fn standing(&self) -> Result<Vec<Value>> {
        let states: HashMap<String, Value> = self.sync_states()?.into_iter().filter_map(|s| Some((s["project"].as_str()?.to_owned(), s))).collect();
        let mut here = HashSet::new();
        let mut out = vec![];
        for (p, trashed) in self.list(false)?.into_iter().map(|p| (p, false)).chain(self.list(true)?.into_iter().map(|p| (p, true))) {
            let id = p["id"].as_str().unwrap_or_default().to_owned();
            here.insert(id.clone());
            let s = states.get(&id);
            if trashed && s.is_none() {
                continue;
            }
            let (state, pending, newer) = s.map_or(("local-only", 0, false), |s| {
                let (pending, revision) = (s["waiting"].as_i64().unwrap_or(0), s["revision"].as_i64());
                let newer = s["thereRevision"].as_i64() > revision && revision.is_some();
                let state = match s["status"].as_str().unwrap_or_default() {
                    "conflict" | "deleted" => "conflict",
                    "error" | "gone" => "error",
                    _ if pending > 0 || revision.is_none() || s["sending"] == true => "pending",
                    _ if newer => "cloud-changes",
                    "synced" => "synced",
                    _ => "pending",
                };
                (state, pending, newer)
            });
            out.push(json!({
                "id": id, "name": p["name"], "state": state, "pending": pending, "cloudChanges": newer, "offline": true, "archived": !p["archived_at"].is_null(), "trashed": trashed, "folder": p["folder"], "updatedAt": p["updated_at"],
                "keepOffline": s.is_some_and(|s| s["keepOffline"] == true), "paused": s.is_some_and(|s| s["paused"] == true), "message": s.map(|s| s["message"].clone()), "syncedAt": s.map(|s| s["syncedAt"].clone()),
            }));
        }
        for c in self.cloud_list()?.as_array().into_iter().flatten().filter(|c| !here.contains(c["id"].as_str().unwrap_or_default())) {
            out.push(json!({ "id": c["id"], "name": c["name"], "state": "cloud-only", "pending": 0, "cloudChanges": false, "offline": false, "archived": false, "trashed": false, "folder": null, "updatedAt": c["updated_at"], "keepOffline": false, "paused": false }));
        }
        Ok(out)
    }
}
