//! What the project records know about synchronization: how far a project agrees with the account, what changed here since,
//! and the change that is on its way. Everything that decides is done here, in one transaction with the records, and never
//! waits for the network (mod.rs does that in between).
use super::{
    api::{Change, Committed, Manifest},
    merge::{self, Conflict, ConflictKind, FileState, Side},
};
use crate::{
    account::session::Identity,
    db,
    folder::{self, Files},
    git,
    schema::sha256,
    store::{checked_id, now, sql, Names, Project, Result, Source, Store},
};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use uuid::Uuid;

/// What a project's row in the account takes as text (the website's limits). What doesn't fit is stored as large files.
const MAX_ROW_FILES: usize = 64;
const MAX_ROW_BYTES: usize = 1_000_000;
/// Large ones included.
const MAX_ACCOUNT_FILES: usize = 128;

/// A file as the account had it when this Mac last agreed with it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BaseFile {
    pub file_id: String,
    pub path: String,
    pub sha256: String,
    /// Of the text as it is on this Mac, which has no \r\n and no byte order mark.
    pub local_sha256: String,
    pub bytes: i64,
    pub revision_id: String,
    pub storage_path: Option<String>,
    /// Deleted in the account and kept here: the next change brings the same file back.
    pub deleted: bool,
}
impl BaseFile {
    fn state(&self) -> FileState {
        FileState { id: self.file_id.clone(), path: self.path.clone(), sha256: self.sha256.clone() }
    }
}

#[derive(Debug)]
pub struct Linked {
    pub paused: bool,
    /// None until the account has the project. 0: the account has it, and nothing was compared yet.
    pub revision: Option<i64>,
    pub trashed: bool,
    pub status: String,
    keep_replaced: bool,
    pub(crate) name: Option<String>,
    pub(crate) description: Option<String>,
    pub(crate) top_module: Option<String>,
    /// The account's files, where they aren't what sync_files says because some are in conflict and the rest went on.
    there: Option<Vec<BaseFile>>,
    /// A request with several changes was refused, so they are sent singly until it is known which one it was.
    one_by_one: bool,
    decisions: HashMap<String, Decision>,
}
impl Linked {
    /// Some files are in conflict while the others are in step.
    pub fn is_partly_open(&self) -> bool {
        self.there.is_some()
    }
}

/// A change on its way to the account, kept until there is an answer. The request is sent exactly like this each time.
#[derive(Clone, Debug)]
pub struct Pending {
    pub operation: String,
    /// "create" or "commit".
    pub kind: String,
    pub request: Value,
    /// The common state once it is done.
    pub(crate) files: Vec<BaseFile>,
    /// All of the account's files once it is done, where that isn't the same.
    there: Option<Vec<BaseFile>>,
}
impl Pending {
    /// Which file one of its revisions is of.
    pub fn file_of(&self, revision: &str) -> String {
        self.files.iter().find(|f| f.revision_id == revision).map(|f| f.file_id.clone()).unwrap_or_default()
    }
    pub fn function(&self) -> &'static str {
        if self.kind == "create" { "chip_lab_sync_create" } else { "chip_lab_sync_commit" }
    }
}

pub struct Upload {
    pub revision_id: String,
    pub path: String,
    pub bytes: Vec<u8>,
    pub url: Option<String>,
}

/// What the person chose for one file.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Choice {
    Mine,
    Theirs,
    /// The account's copy keeps the name; this Mac's is kept beside it.
    Both,
    /// Neither as it is: a text made of both, which the person has seen.
    Merged,
}

/// The person's answer to a conflict, and the two copies they were looking at. It is written down before anything is asked
/// of the account, so it can be given without a connection, and it is only carried out while both are still the same.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Decision {
    pub choice: Choice,
    /// The account's revision of the file. None if it is deleted there.
    #[serde(default)]
    pub there: Option<String>,
    /// The hash of this Mac's copy. None if it is deleted here.
    #[serde(default)]
    pub mine: Option<String>,
    /// The merged text: given as `text`, kept as its hash.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub merged: Option<String>,
}

#[derive(Debug, PartialEq)]
pub enum Taken {
    Done,
    /// Nothing was changed. The person has to choose.
    Undecided,
}

/// What kept the files apart: only these wait, where both sides still call the file the same.
fn can_wait(c: &Conflict, base: &[BaseFile]) -> bool {
    let was = base.iter().find(|b| b.file_id == c.file() && !b.deleted).map(|b| &b.path);
    match (c.kind, &c.mine, &c.theirs) {
        (ConflictKind::ChangedBoth, Some(x), Some(y)) => x.path == y.path && was == Some(&y.path),
        (ConflictKind::DeletedThere, Some(x), None) => was == Some(&x.path),
        (ConflictKind::DeletedHere, None, Some(y)) => was == Some(&y.path),
        _ => false,
    }
}

fn text(e: serde_json::Error) -> String {
    format!("The synchronization records couldn't be read: {e}")
}
fn hashes(files: &[BaseFile]) -> String {
    let mut lines: Vec<_> = files.iter().filter(|f| !f.deleted).map(|f| format!("{}\n{}\n", f.path, f.sha256)).collect();
    lines.sort_unstable();
    sha256(lines.concat().as_bytes())
}
/// "rtl/top.sv" becomes "rtl/top_this_mac.sv" for the word "this_mac", or with a number if that is taken.
pub(crate) fn beside(path: &str, word: &str, taken: &BTreeMap<String, String>) -> String {
    let (stem, ending) = path.rsplit_once('.').unwrap_or((path, "txt"));
    let stem: String = stem.chars().take(100).collect();
    (1..).map(|n| if n == 1 { format!("{stem}_{word}.{ending}") } else { format!("{stem}_{word}_{n}.{ending}") }).find(|p| !taken.keys().any(|t| t.eq_ignore_ascii_case(p))).unwrap_or_default()
}

impl Store {
    pub(crate) fn is_linked(&self, id: &str) -> Result<bool> {
        self.db.query_row("select exists (select 1 from sync_state where project_id = ?)", [id], |r| r.get(0)).map_err(sql)
    }

    /// Follows a rename since the last agreement: { the name now: the name in the account }.
    pub(crate) fn note_rename(&self, id: &str, from: &str, to: &str) -> Result<()> {
        let first: Option<String> = self.db.query_row("select was from sync_renames where project_id = ? and path = ?", [id, from], |r| r.get(0)).optional().map_err(sql)?;
        let was = first.unwrap_or_else(|| from.to_owned());
        self.db.execute("delete from sync_renames where project_id = ? and path in (?, ?)", [id, from, to]).map_err(sql)?;
        if was != to {
            self.db.execute("insert into sync_renames values (?, ?, ?)", [id, to, &was]).map_err(sql)?;
        }
        Ok(())
    }
    fn renames(&self, id: &str) -> Result<BTreeMap<String, String>> {
        let mut q = self.db.prepare("select path, was from sync_renames where project_id = ?").map_err(sql)?;
        let rows = q.query_map([id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(sql)?;
        rows.collect::<rusqlite::Result<_>>().map_err(sql)
    }

    pub(crate) fn linked(&self, id: &str) -> Result<Option<Linked>> {
        self.db
            .query_row("select paused, cloud_revision, trashed, status, keep_replaced, name, description, top_module, there_files, one_by_one, decisions from sync_state where project_id = ?", [id], |r| {
                Ok(Linked {
                    paused: r.get(0)?, revision: r.get(1)?, trashed: r.get(2)?, status: r.get(3)?, keep_replaced: r.get(4)?, name: r.get(5)?, description: r.get(6)?, top_module: r.get(7)?,
                    there: r.get::<_, Option<String>>(8)?.and_then(|t| serde_json::from_str(&t).ok()), one_by_one: r.get(9)?, decisions: serde_json::from_str(&r.get::<_, String>(10)?).unwrap_or_default(),
                })
            })
            .optional()
            .map_err(sql)
    }

    /// Keeps the project in the account too, from now on; or goes on after a pause, from where it stopped.
    pub fn link(&self, id: &str) -> Result<()> {
        let id = checked_id(id)?;
        if self.find(&id)?.is_none_or(|p| p.deleted_at.is_some()) {
            return Err("That project isn't here any more.".into());
        }
        db::atomic(&self.db, || {
            self.db.execute("insert into sync_state (project_id, cloud_id) values (?1, ?1) on conflict (project_id) do update set paused = 0", [&id]).map_err(sql)?;
            self.set_status(&id, "waiting", None)?;
            self.requeue(&id)?;
            self.log(&id, "sync-on", "")
        })
    }
    /// Stops here only: the account keeps its copy, and so does this Mac.
    pub fn pause(&self, id: &str) -> Result<()> {
        let id = checked_id(id)?;
        let gone = self.linked(&id)?.is_some_and(|l| l.status == "gone" || l.revision.is_none());
        // Nothing to go on from: the account doesn't have it.
        self.db.execute(if gone { "delete from sync_state where project_id = ?" } else { "update sync_state set paused = 1 where project_id = ?" }, [&id]).map_err(sql)?;
        self.log(&id, "sync-off", "")
    }

    /// { project: the account's revision this Mac has }, and which of them have something to do. Paused ones are only known.
    pub(crate) fn synchronized(&self) -> Result<(Map<String, Value>, HashSet<String>)> {
        let mut q = self
            .db
            .prepare(
                "select s.project_id, coalesce(s.cloud_revision, -1), not s.paused and (s.cloud_revision is null or s.status <> 'synced' or (p.deleted_at is not null) <> s.trashed
                   or exists (select 1 from sync_operations o where o.project_id = s.project_id and o.finished_at is null) or exists (select 1 from sync_pending n where n.project_id = s.project_id))
                 from sync_state s join projects p on p.id = s.project_id",
            )
            .map_err(sql)?;
        let rows = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, bool>(2)?))).map_err(sql)?;
        let (mut known, mut waiting) = (Map::new(), HashSet::new());
        for row in rows {
            let (id, revision, changed) = row.map_err(sql)?;
            if changed {
                waiting.insert(id.clone());
            }
            if revision >= 0 {
                known.insert(id, json!(revision));
            }
        }
        Ok((known, waiting))
    }
    /// The account says that a project is at this revision now.
    pub(crate) fn seen_there(&self, id: &str, revision: i64) -> Result<()> {
        self.db.execute("update sync_state set there_revision = ? where project_id = ?", params![revision, id]).map(|_| ()).map_err(sql)
    }

    /// A conflict stays one until it is settled, whatever else is said about the project.
    pub(crate) fn set_status(&self, id: &str, status: &str, message: Option<&str>) -> Result<()> {
        self.db
            .execute(
                "update sync_state set status = case when ?1 in ('waiting', 'synced') and conflicts <> '[]' then 'conflict' else ?1 end, message = ?2, synced_at = case when ?1 = 'synced' then ?3 else synced_at end where project_id = ?4",
                params![status, message, now(), id],
            )
            .map(|_| ())
            .map_err(sql)
    }
    /// Everything that can be done now is done. Says what is left.
    pub(crate) fn rest(&self, id: &str) -> Result<()> {
        self.db.execute("update sync_state set one_by_one = 0 where project_id = ?", [id]).map_err(sql)?;
        let (failed, open, why): (i64, i64, Option<String>) = self
            .db
            .query_row(
                "select coalesce(sum(status = 'failed'), 0), count(*), max(case when status = 'failed' then coalesce(path || ': ', '') || last_error end) from sync_operations where project_id = ? and finished_at is null",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(sql)?;
        match (failed, open) {
            (0, 0) => self.set_status(id, "synced", None),
            (0, _) => self.set_status(id, "waiting", None),
            (1, _) => self.set_status(id, "error", why.as_deref()),
            (n, _) => self.set_status(id, "error", Some(&format!("{n} changes weren't taken by your account. {}", why.unwrap_or_default()))),
        }
    }

    /// How each synchronized project stands, for the pages.
    pub fn sync_states(&self) -> Result<Vec<Value>> {
        let mut q = self
            .db
            .prepare(
                "select s.project_id, s.paused, s.status, s.message, s.synced_at, s.cloud_revision, s.conflicts, s.there_revision,
                   (select count(*) from sync_operations o where o.project_id = s.project_id and o.finished_at is null and o.type <> 'download'),
                   exists (select 1 from sync_pending n where n.project_id = s.project_id), (select count(*) from sync_files f where f.project_id = s.project_id and f.storage_path is not null and not f.deleted),
                   (select count(*) from sync_operations o where o.project_id = s.project_id and o.finished_at is null and o.type = 'download'),
                   (select count(*) from sync_operations o where o.project_id = s.project_id and o.finished_at is null and o.held is not null), s.keep_offline, s.decisions
                 from sync_state s",
            )
            .map_err(sql)?;
        let list = |s: String| serde_json::from_str::<Value>(&s).unwrap_or_else(|_| json!([]));
        let rows = q
            .query_map([], |r| {
                let mut conflicts = list(r.get(6)?);
                let decided = list(r.get(14)?);
                for c in conflicts.as_array_mut().into_iter().flatten() {
                    c["chosen"] = c["file"].as_str().map_or(Value::Null, |f| decided[f]["choice"].clone());
                }
                Ok(json!({
                    "project": r.get::<_, String>(0)?, "paused": r.get::<_, bool>(1)?, "status": r.get::<_, String>(2)?, "message": r.get::<_, Option<String>>(3)?,
                    "syncedAt": r.get::<_, Option<String>>(4)?, "revision": r.get::<_, Option<i64>>(5)?, "conflicts": conflicts, "thereRevision": r.get::<_, Option<i64>>(7)?,
                    "waiting": r.get::<_, i64>(8)?, "sending": r.get::<_, bool>(9)?, "largeFiles": r.get::<_, i64>(10)?, "downloads": r.get::<_, i64>(11)?, "held": r.get::<_, i64>(12)?, "keepOffline": r.get::<_, bool>(13)?,
                }))
            })
            .map_err(sql)?;
        rows.map(|r| r.map_err(sql)).collect()
    }

    // ------------------------------------------------------------------------------------------------ the common state

    pub(crate) fn base(&self, id: &str) -> Result<Vec<BaseFile>> {
        let mut q = self.db.prepare("select file_id, path, sha256, local_sha256, bytes, revision_id, storage_path, deleted from sync_files where project_id = ? order by path").map_err(sql)?;
        let rows = q
            .query_map([id], |r| {
                Ok(BaseFile { file_id: r.get(0)?, path: r.get(1)?, sha256: r.get(2)?, local_sha256: r.get(3)?, bytes: r.get(4)?, revision_id: r.get(5)?, storage_path: r.get(6)?, deleted: r.get(7)? })
            })
            .map_err(sql)?;
        rows.map(|r| r.map_err(sql)).collect()
    }
    fn set_base(&self, id: &str, files: &[BaseFile]) -> Result<()> {
        self.db.execute("delete from sync_files where project_id = ?", [id]).map_err(sql)?;
        for f in files {
            self.db
                .execute(
                    "insert into sync_files (project_id, file_id, path, sha256, local_sha256, bytes, revision_id, storage_path, deleted) values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    params![id, f.file_id, f.path, f.sha256, f.local_sha256, f.bytes, f.revision_id, f.storage_path, f.deleted],
                )
                .map_err(sql)?;
        }
        Ok(())
    }

    /// This Mac's files with their ids in the account, by the hashes the account has. `base` is the common state, or what
    /// it will be when the request that is on its way has been carried out.
    pub(crate) fn mine(&self, id: &str, names: &Names, base: &[BaseFile]) -> Result<Vec<FileState>> {
        let as_there: HashMap<&String, &String> = base.iter().filter(|f| f.local_sha256 != f.sha256).map(|f| (&f.local_sha256, &f.sha256)).collect();
        let files = names.iter().map(|(p, sha)| (p.clone(), as_there.get(sha).map_or_else(|| sha.clone(), |s| (*s).clone()))).collect();
        let mut live: Vec<_> = base.iter().filter(|f| !f.deleted).map(BaseFile::state).collect();
        // Renames are told from the account's present names.
        let there: HashMap<String, String> = self.base(id)?.into_iter().filter(|f| !f.deleted).map(|f| (f.path, f.file_id)).collect();
        let renames = self.renames(id)?.into_iter().map(|(path, was)| {
            let now_called = there.get(&was).and_then(|file| base.iter().find(|b| b.file_id == *file)).map(|b| b.path.clone());
            (path, now_called.unwrap_or(was))
        });
        let renames = renames.collect();
        // A new file keeps the id it was given when it was queued.
        for f in self.queued_new(id)? {
            if !live.iter().any(|l| l.id == f.id || l.path == f.path) {
                live.push(f);
            }
        }
        let known: HashSet<String> = live.iter().map(|f| f.id.clone()).collect();
        let mut mine = merge::identify(&live, &files, &renames, || Uuid::new_v4().to_string());
        for f in mine.iter_mut().filter(|f| !known.contains(&f.id)) {
            if let Some(back) = base.iter().find(|b| b.deleted && b.path == f.path) {
                f.id.clone_from(&back.file_id);
            }
        }
        Ok(mine)
    }

    // ------------------------------------------------------------------------------------------------ from the account

    /// Which files of `m` this Mac doesn't have the content of.
    pub(crate) fn missing<'a>(&self, m: &'a Manifest) -> Result<Vec<&'a super::api::ManifestFile>> {
        let mut base: HashSet<String> = self.base(&m.project_id)?.into_iter().filter(|f| f.local_sha256 != f.sha256).map(|f| f.sha256).collect();
        base.extend(self.downloaded()?.into_keys());
        let mut q = self.db.prepare("select exists (select 1 from texts where sha256 = ?)").map_err(sql)?;
        let mut out = vec![];
        for f in &m.files {
            if !base.contains(&f.sha256) && !q.query_row([&f.sha256], |r| r.get::<_, bool>(0)).map_err(sql)? {
                out.push(f);
            }
        }
        Ok(out)
    }

    /// The account's files as they are kept here. Contents that weren't here have been downloaded before.
    fn as_kept(&self, m: &Manifest, known: &[BaseFile]) -> Result<Vec<BaseFile>> {
        let got = self.downloaded()?;
        let local: HashMap<&String, &String> = got.iter().chain(known.iter().map(|f| (&f.sha256, &f.local_sha256))).collect();
        Ok(m.files
            .iter()
            .map(|f| BaseFile {
                file_id: f.file_id.clone(), path: f.path.clone(), sha256: f.sha256.clone(), local_sha256: local.get(&f.sha256).map_or_else(|| f.sha256.clone(), |l| (*l).clone()), bytes: f.bytes,
                revision_id: f.revision_id.clone(), storage_path: f.storage_path.clone(), deleted: false,
            })
            .collect())
    }

    /// A project of the account that this Mac doesn't have yet, under the same id.
    pub(crate) fn take_new(&self, m: &Manifest) -> Result<()> {
        self.room_for_one_more()?;
        db::atomic(&self.db, || {
            let kept = self.as_kept(m, &[])?;
            let files = self.texts(&kept.iter().map(|f| (f.path.clone(), f.local_sha256.clone())).collect())?;
            let id = checked_id(&m.project_id)?;
            let at = now();
            let p = Project {
                id: id.clone(), name: m.name.clone(), description: m.description.clone(), language: m.language.clone(), names: Names::new(), files, top_module: m.top_module.clone(), template_id: m.template_id.clone(),
                simulation_summary: None, origin: "cloud".into(), revision: 1, version_number: 1, created_at: at.clone(), updated_at: at, deleted_at: None, opened_at: None, folder: None, only: None, pinned_at: None, archived_at: None, bookmark: None,
            };
            folder::check_files(&p.files)?;
            let dir = self.source_dir(&p);
            if dir.exists() {
                return Err("This Mac has files of that project already. Restore it from the trash, or open it from Projects.".into());
            }
            std::fs::create_dir_all(&dir).map_err(crate::store::io)?;
            folder::apply(&dir, &Files::new(), &p.files)?;
            self.write(&p, Source::Cloud)?;
            self.add_version(&p, 1, "created", Some("Copied from your Semitree account"))?;
            self.db.execute("insert into sync_state (project_id, cloud_id) values (?1, ?1)", [&id]).map_err(sql)?;
            self.agree(&p, m.revision, &m.name, &m.description, m.top_module.as_deref(), false, &kept, None)?;
            self.log(&id, "from-account", "")
        })
        .inspect_err(|_| {
            if self.find(&m.project_id).is_ok_and(|p| p.is_none()) {
                let _ = std::fs::remove_dir_all(self.project_dir(&m.project_id));
            }
        })
    }

    /// Notes that both have the same now. `there`: the account's files, where some of them are still in conflict.
    #[allow(clippy::too_many_arguments)]
    fn agree(&self, p: &Project, revision: i64, name: &str, description: &str, top: Option<&str>, trashed: bool, files: &[BaseFile], there: Option<&[BaseFile]>) -> Result<()> {
        self.set_base(&p.id, files)?;
        let there = there.map(|t| json!(t).to_string());
        self.db
            .execute(
                "update sync_state set cloud_revision = ?2, there_revision = ?2, local_revision = ?3, name = ?4, description = ?5, top_module = ?6, trashed = ?7, there_files = ?8,
                   conflicts = case when ?8 is null then '[]' else conflicts end, status = case when ?8 is null then 'waiting' else 'conflict' end, message = null where project_id = ?1",
                params![p.id, revision, p.revision, name, description, top, trashed, there],
            )
            .map_err(sql)?;
        self.requeue(&p.id)
    }

    /// Keeps what the person chose, by the file's id. It is carried out by the next round.
    pub(crate) fn decide(&self, id: &str, decisions: HashMap<String, Decision>) -> Result<()> {
        let id = checked_id(id)?;
        db::atomic(&self.db, || {
            let mut all = self.linked(&id)?.ok_or("The project isn't synchronized any more.")?.decisions;
            for (file, mut d) in decisions {
                if let Some(t) = d.text.take().filter(|_| d.choice == Choice::Merged) {
                    if t.contains('\r') || t.contains('\0') {
                        return Err("The merged text has characters a source file can't have.".into());
                    }
                    let sha = sha256(t.as_bytes());
                    self.db.execute("insert or ignore into texts values (?, ?)", [&sha, &t]).map_err(sql)?;
                    self.db.execute("update conflicts set merged_sha256 = ? where project_id = ? and file_id = ? and settled_at is null", [&sha, &id, &file]).map_err(sql)?;
                    d.merged = Some(sha);
                }
                if d.choice == Choice::Merged && d.merged.is_none() {
                    return Err("The merged text is missing.".into());
                }
                all.insert(file, d);
            }
            self.db.execute("update sync_state set decisions = ? where project_id = ?", [&json!(all).to_string(), &id]).map(|_| ()).map_err(sql)
        })
    }
    /// The person wants to look again.
    pub(crate) fn undecide(&self, id: &str, file: &str) -> Result<()> {
        self.db.execute("update sync_state set decisions = json_remove(decisions, '$.\"' || ?2 || '\"') where project_id = ?1", [&checked_id(id)?, &checked_id(file)?]).map(|_| ()).map_err(sql)
    }

    /// Puts the account's newer state and this Mac's together. `gone`: { file: the revision that marks its deletion there }.
    /// Files that both changed wait for the person's choice, with both copies readable. The others go on, unless names are
    /// part of the disagreement: then nothing at all is changed until every choice is made.
    pub(crate) fn take_in(&self, m: &Manifest, gone: &HashMap<String, String>) -> Result<Taken> {
        db::atomic(&self.db, || {
            let p = self.current(&m.project_id)?.ok_or("The project is gone.")?;
            let l = self.linked(&p.id)?.ok_or("The project isn't synchronized any more.")?;
            let base = self.base(&p.id)?;
            let there = self.as_kept(m, &base)?;
            let theirs: Vec<_> = there.iter().map(BaseFile::state).collect();
            let mut mine = self.mine(&p.id, &p.names, &base)?;
            if l.revision == Some(0) {
                // Never compared: files with one name are one file.
                for f in &mut mine {
                    if let Some(t) = theirs.iter().find(|t| t.path == f.path) {
                        f.id.clone_from(&t.id);
                    }
                }
            }
            let live: Vec<_> = base.iter().filter(|f| !f.deleted).map(BaseFile::state).collect();
            let trashed_there = m.deleted_at.is_some() && !l.trashed;
            let edited = mine != live || Some(&p.name) != l.name.as_ref();
            if trashed_there && edited && p.deleted_at.is_none() {
                self.db.execute("update sync_state set status = 'deleted', there_revision = ?2, message = null where project_id = ?1", params![p.id, m.revision]).map_err(sql)?;
                return Ok(Taken::Undecided);
            }
            // A choice was made looking at two copies. Another one since then may need another choice.
            let here = |f: Option<&FileState>| f.and_then(|f| p.names.get(&f.path));
            let still = |c: &Conflict| {
                let d = l.decisions.get(c.file())?;
                let copy = c.theirs.as_ref().and_then(|t| there.iter().find(|x| x.path == t.path)).map(|x| &x.revision_id);
                (d.there.as_ref() == copy && d.mine.as_ref() == here(c.mine.as_ref())).then_some(d)
            };
            let all = merge::merge(&live, &mine, &theirs, |_| None).conflicts;
            let decided: HashMap<&str, &Decision> = all.iter().filter_map(|c| Some((c.file(), still(c)?))).collect();
            let choice = |id: &str| decided.get(id).map(|d| d.choice);
            let waiting: HashSet<&str> = all.iter().filter(|c| choice(c.file()).is_none()).map(Conflict::file).collect();
            let apart = !waiting.is_empty() && !all.iter().filter(|c| waiting.contains(c.file())).all(|c| can_wait(c, &base));
            if apart || (!waiting.is_empty() && l.revision == Some(0)) {
                self.found(&p, m, &all, &there, &base, l.revision, gone)?;
                return Ok(Taken::Undecided);
            }
            let merged = merge::merge(&live, &mine, &theirs, |id| Some(if waiting.contains(id) || choice(id) == Some(Choice::Mine) { Side::Mine } else { Side::Theirs }));
            let local: HashMap<&String, &String> = there.iter().chain(&base).map(|f| (&f.sha256, &f.local_sha256)).collect();
            let kept_as = |sha: &String| local.get(sha).map_or_else(|| sha.clone(), |s| (*s).clone());
            let mut names: Names = merged.files.iter().map(|f| (f.path.clone(), kept_as(&f.sha256))).collect();
            for c in &merged.conflicts {
                if let Some(sha) = decided.get(c.file()).filter(|d| d.choice == Choice::Merged).and_then(|d| d.merged.clone()) {
                    let path = merged.files.iter().find(|f| f.id == c.file()).map_or(&c.path, |f| &f.path);
                    names.insert(path.clone(), sha);
                }
                if choice(c.file()) != Some(Choice::Both) {
                    continue;
                }
                // A file that is gone on one side has only one text, and two names for one file are no reason for a copy.
                let copy = match (&c.mine, &c.theirs, c.kind) {
                    (Some(x), Some(_), ConflictKind::ChangedBoth | ConflictKind::SameName) => Some((beside(&c.path, "this_mac", &names), x)),
                    (Some(x), None, _) => Some((x.path.clone(), x)),
                    _ => None,
                };
                if let Some((path, x)) = copy {
                    names.insert(path, kept_as(&x.sha256));
                }
            }
            // The name and the rest of the settings: each side's change is taken, and the account's if both changed one.
            let pick = |now: &Option<String>, was: &Option<String>, there: Option<String>| if there == *was && l.revision != Some(0) { now.clone() } else { there };
            let mut new = p.clone();
            new.name = pick(&Some(p.name.clone()), &l.name, Some(m.name.clone())).unwrap_or_else(|| p.name.clone());
            new.description = pick(&Some(p.description.clone()), &l.description, Some(m.description.clone())).unwrap_or_default();
            new.top_module = pick(&p.top_module, &l.top_module, m.top_module.clone());
            if m.deleted_at.is_some() != l.trashed {
                new.deleted_at = if m.deleted_at.is_some() { p.deleted_at.clone().or_else(|| Some(now())) } else { None };
            }
            let changed = names != p.names;
            if changed {
                new.files = self.texts(&names)?;
                self.keep_if_unsaved(&p, "Kept before changes from your account")?;
                folder::apply(&self.source_dir(&p), &p.files, &new.files)?;
                if new.only.is_some() {
                    new.only = Some(new.files.keys().cloned().collect());
                }
            }
            if changed || new.name != p.name || new.description != p.description || new.top_module != p.top_module || new.deleted_at != p.deleted_at {
                new.version_number = self.db.query_row("select version_number from projects where id = ?", [&p.id], |r| r.get(0)).map_err(sql)?;
                new.revision += 1;
                new.updated_at = now();
                self.write(&new, Source::Cloud)?;
            }
            // Renames made here are told against the account's present names from now on.
            self.db.execute("delete from sync_renames where project_id = ?", [&p.id]).map_err(sql)?;
            for f in &merged.files {
                if let Some(t) = theirs.iter().find(|t| t.id == f.id && t.path != f.path) {
                    self.db.execute("insert or replace into sync_renames values (?, ?, ?)", [&p.id, &f.path, &t.path]).map_err(sql)?;
                }
            }
            // What waits stays as it was when both last agreed on it.
            let mut base_now: Vec<BaseFile> = there.iter().filter(|f| !waiting.contains(f.file_id.as_str())).chain(base.iter().filter(|f| waiting.contains(f.file_id.as_str()))).cloned().collect();
            for f in merged.files.iter().filter(|f| !waiting.contains(f.id.as_str()) && !theirs.iter().any(|t| t.id == f.id)) {
                let revision = match gone.get(&f.id) {
                    Some(r) => Some(r.clone()),
                    // Seen by an earlier round, when the conflict was found.
                    None => self.db.query_row("select other_revision_id from conflicts where project_id = ? and file_id = ? and kind = 'deleted-there' and settled_at is null", [&p.id, &f.id], |r| r.get(0)).optional().map_err(sql)?.flatten(),
                };
                if let Some(revision_id) = revision {
                    base_now.push(BaseFile { file_id: f.id.clone(), path: f.path.clone(), sha256: f.sha256.clone(), local_sha256: kept_as(&f.sha256), bytes: 0, revision_id, storage_path: None, deleted: true });
                }
            }
            self.db.execute("update sync_operations set status = 'pending' where project_id = ? and status = 'conflict' and finished_at is null", [&p.id]).map_err(sql)?;
            self.agree(&new, m.revision, &m.name, &m.description, m.top_module.as_deref(), m.deleted_at.is_some(), &base_now, (!waiting.is_empty()).then_some(&there))?;
            for c in merged.conflicts.iter().filter(|c| !waiting.contains(c.file())) {
                let how = choice(c.file());
                let kept = match how {
                    Some(Choice::Mine) => "mine",
                    Some(Choice::Both) => "both",
                    Some(Choice::Merged) => "merged",
                    _ => "other",
                };
                self.db.execute("update conflicts set settled_at = ?, kept = ? where project_id = ? and path = ? and other = 'cloud' and settled_at is null", params![now(), kept, p.id, c.path]).map_err(sql)?;
                self.log(&p.id, "conflict-settled", &format!("{}: {kept}", c.path))?;
                if matches!(how, Some(Choice::Mine | Choice::Merged)) {
                    // The account keeps the copy that is about to be replaced as a version of its own.
                    self.db.execute("update sync_state set keep_replaced = 1 where project_id = ?", [&p.id]).map_err(sql)?;
                }
            }
            let left: Vec<_> = merged.conflicts.into_iter().filter(|c| waiting.contains(c.file())).collect();
            self.found(&p, m, &left, &there, &base, l.revision, gone)?;
            Ok(Taken::Done)
        })
    }

    /// Writes down what is in conflict: which copies, and what they were made from. Those no longer named are settled,
    /// because both sides came to agree. `agreed`: the account's revision that `base` is from.
    fn found(&self, p: &Project, m: &Manifest, conflicts: &[Conflict], there: &[BaseFile], base: &[BaseFile], agreed: Option<i64>, gone: &HashMap<String, String>) -> Result<()> {
        let l = self.linked(&p.id)?.ok_or("The project isn't synchronized any more.")?;
        let mut list = vec![];
        for c in conflicts {
            let here = c.mine.as_ref().and_then(|f| p.names.get(&f.path));
            let other = c.theirs.as_ref().and_then(|f| there.iter().find(|t| t.path == f.path));
            let was = base.iter().find(|b| b.file_id == c.file() && !b.deleted);
            let revision = other.map(|o| &o.revision_id).or_else(|| gone.get(c.file()));
            let edited: Option<String> = match &c.mine {
                Some(f) => self.db.query_row("select created_at from file_revisions where project_id = ? and path = ? order by id desc limit 1", [&p.id, &f.path], |r| r.get(0)).optional().map_err(sql)?,
                None => self.db.query_row("select max(deleted_at) from deleted_files where project_id = ? and path = ?", [&p.id, &c.path], |r| r.get(0)).map_err(sql)?,
            };
            self.db
                .execute(
                    "insert into conflicts (project_id, path, other, mine_sha256, other_sha256, found_at, file_id, kind, mine_path, other_path, base_path, base_sha256, mine_revision, mine_modified_at, base_revision_id, base_revision, other_revision_id, other_revision)
                     values (?1, ?2, 'cloud', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
                     on conflict (project_id, path, other) where settled_at is null do update set mine_sha256 = ?3, other_sha256 = ?4, file_id = ?6, kind = ?7, mine_path = ?8, other_path = ?9, base_path = ?10, base_sha256 = ?11, mine_revision = ?12,
                       mine_modified_at = ?13,
                       base_revision = case when ?14 is base_revision_id then base_revision else ?15 end, base_revision_id = ?14, other_revision = case when ?16 is null or ?16 is other_revision_id then other_revision else ?17 end,
                       other_modified_at = case when ?16 is null or ?16 is other_revision_id then other_modified_at end, other_revision_id = coalesce(?16, other_revision_id)",
                    params![
                        p.id, c.path, here, other.map(|o| &o.local_sha256), now(), c.file(), json!(c.kind).as_str(), c.mine.as_ref().map(|f| &f.path), c.theirs.as_ref().map(|f| &f.path), was.map(|b| &b.path), was.map(|b| &b.local_sha256),
                        p.revision, edited, was.map(|b| &b.revision_id), agreed, revision, m.revision
                    ],
                )
                .map_err(sql)?;
            self.db.execute("update sync_operations set status = 'conflict' where project_id = ? and file_id = ? and batch is null and type <> 'download' and finished_at is null", [&p.id, c.file()]).map_err(sql)?;
            list.push(json!({ "file": c.file(), "kind": c.kind, "path": c.path, "here": c.mine.as_ref().map(|f| &f.path), "there": c.theirs.as_ref().map(|f| &f.path), "thereRevision": other.map(|o| &o.revision_id), "mine": here }));
        }
        let paths = json!(conflicts.iter().map(|c| &c.path).collect::<Vec<_>>()).to_string();
        self.db
            .execute("update conflicts set settled_at = ?, kept = 'both' where project_id = ? and other = 'cloud' and settled_at is null and path not in (select value from json_each(?))", params![now(), p.id, paths])
            .map_err(sql)?;
        // Of the choices, only those for what is still open have any use.
        let decisions: HashMap<_, _> = l.decisions.into_iter().filter(|(file, d)| list.iter().any(|c| c["file"] == file.as_str() && c["thereRevision"].as_str() == d.there.as_deref() && c["mine"].as_str() == d.mine.as_deref())).collect();
        self.db
            .execute(
                "update sync_state set conflicts = ?2, decisions = ?3, there_revision = ?4, status = case when ?2 = '[]' then status else 'conflict' end, message = null where project_id = ?1",
                params![p.id, json!(list).to_string(), json!(decisions).to_string(), m.revision],
            )
            .map(|_| ())
            .map_err(sql)
    }

    /// Everything about one conflict: the three texts where there are any, and when and at which revision each was made.
    pub fn conflict(&self, id: &str, file: &str) -> Result<Value> {
        let (id, file) = (checked_id(id)?, checked_id(file)?);
        let mut out = self
            .db
            .query_row(
                "select path, kind, mine_path, other_path, base_path, (select text from texts where sha256 = mine_sha256), (select text from texts where sha256 = other_sha256), (select text from texts where sha256 = base_sha256),
                   mine_sha256, mine_revision, mine_modified_at, other_revision_id, other_revision, other_modified_at, other_client, base_revision_id, base_revision, found_at, (select text from texts where sha256 = merged_sha256), other_sha256
                 from conflicts where project_id = ? and file_id = ? and other = 'cloud' and settled_at is null",
                [&id, &file],
                |r| {
                    let text = |i| r.get::<_, Option<String>>(i);
                    Ok(json!({
                        "project": id, "file": file, "path": text(0)?, "kind": text(1)?,
                        "mine": { "path": text(2)?, "text": text(5)?, "sha256": text(8)?, "revision": r.get::<_, Option<i64>>(9)?, "modifiedAt": text(10)? },
                        "theirs": { "path": text(3)?, "text": text(6)?, "sha256": text(19)?, "revisionId": text(11)?, "revision": r.get::<_, Option<i64>>(12)?, "modifiedAt": text(13)?, "client": text(14)? },
                        "base": { "path": text(4)?, "text": text(7)?, "revisionId": text(15)?, "revision": r.get::<_, Option<i64>>(16)? },
                        "foundAt": text(17)?, "draft": text(18)?,
                    }))
                },
            )
            .optional()
            .map_err(sql)?
            .ok_or("That conflict is settled already.")?;
        let t = |side: &str| out[side]["text"].as_str().map(str::to_owned);
        let (mine, theirs, base) = (t("mine"), t("theirs"), t("base"));
        out["merge"] = json!(super::text_merge::offer(out["path"].as_str().unwrap_or_default(), base.as_deref(), mine.as_deref(), theirs.as_deref()));
        Ok(out)
    }
    /// The account's revisions in open conflicts that nothing is known about yet.
    pub(crate) fn unknown_revisions(&self, id: &str) -> Result<Vec<String>> {
        let mut q = self.db.prepare("select other_revision_id from conflicts where project_id = ? and other = 'cloud' and settled_at is null and other_revision_id is not null and other_modified_at is null").map_err(sql)?;
        let rows = q.query_map([id], |r| r.get(0)).map_err(sql)?;
        rows.collect::<rusqlite::Result<_>>().map_err(sql)
    }
    pub(crate) fn know_revision(&self, revision: &str, at: &str, client: &str) -> Result<()> {
        self.db.execute("update conflicts set other_modified_at = ?, other_client = ? where other_revision_id = ? and settled_at is null", [at, client, revision]).map(|_| ()).map_err(sql)
    }

    /// The account has this project under this id already (made by a request whose answer was lost long ago).
    pub(crate) fn already_there(&self, id: &str) -> Result<()> {
        self.db.execute("update sync_state set cloud_revision = 0 where project_id = ? and cloud_revision is null", [id]).map(|_| ()).map_err(sql)
    }

    // ------------------------------------------------------------------------------------------------ to the account

    pub(crate) fn pending(&self, id: &str) -> Result<Option<Pending>> {
        let row: Option<(String, String, String, String)> = self.db.query_row("select operation, kind, request, files from sync_pending where project_id = ?", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).optional().map_err(sql)?;
        let Some((operation, kind, request, files)) = row else { return Ok(None) };
        let list = |v: &Value| serde_json::from_value::<Vec<BaseFile>>(v.clone()).ok();
        let read = || {
            let request: Value = serde_json::from_str(&request).ok().filter(|r: &Value| r["p_operation"] == operation.as_str())?;
            let v: Value = serde_json::from_str(&files).ok()?;
            // An older version of the app kept only the list.
            let common = list(if v.is_array() { &v } else { &v["files"] })?;
            Some(Pending { operation: operation.clone(), kind, request, files: common, there: list(&v["there"]) })
        };
        let pending = read();
        if pending.is_none() {
            self.forget_pending(id)?;
        }
        Ok(pending)
    }
    pub(crate) fn drop_pending(&self, id: &str) -> Result<()> {
        db::atomic(&self.db, || {
            self.db.execute("delete from sync_pending where project_id = ?", [id]).map_err(sql)?;
            self.release_batch(id, None)?;
            self.requeue(id)
        })
    }
    /// The storage didn't take a file of this request, so the request is made again without it: until `soon`, or for good.
    pub(crate) fn without_upload(&self, id: &str, pending: &Pending, revision: &str, why: &str, soon: bool) -> Result<()> {
        db::atomic(&self.db, || {
            self.drop_pending(id)?;
            self.refuse(id, &pending.file_of(revision), why)?;
            if soon {
                self.db.execute("update sync_operations set status = 'retry' where project_id = ? and file_id = ? and status = 'failed'", [id, &pending.file_of(revision)]).map_err(sql)?;
            }
            Ok(())
        })
    }
    /// The account said no to the whole request. With several changes in it, they are sent one by one from now on, and the
    /// one that is refused alone stays behind with the reason.
    pub(crate) fn refused(&self, id: &str, pending: &Pending, why: &str) -> Result<()> {
        db::atomic(&self.db, || {
            let mut q = self.db.prepare("select coalesce(file_id, type) from sync_operations where batch = ? and finished_at is null and type <> 'create-project'").map_err(sql)?;
            let of: Vec<String> = q.query_map([&pending.operation], |r| r.get(0)).map_err(sql)?.collect::<rusqlite::Result<_>>().map_err(sql)?;
            self.drop_pending(id)?;
            // Its revision may be what was refused.
            self.db.execute("update sync_operations set revision_id = null where project_id = ? and type <> 'download' and finished_at is null", [id]).map_err(sql)?;
            if let [one] = of.as_slice() {
                return self.refuse(id, one, why);
            }
            self.db.execute("update sync_state set one_by_one = 1 where project_id = ?", [id]).map(|_| ()).map_err(sql)
        })
    }
    /// An upload the account doesn't know: the file is sent again as a new revision.
    pub(crate) fn drop_uploads(&self, id: &str) -> Result<()> {
        self.db.execute("delete from sync_uploads where project_id = ?", [id]).map(|_| ()).map_err(sql)
    }

    /// What to send so that the account has this Mac's state, written down before anything is sent. None if they agree.
    /// `later`: files to leave out this time.
    pub(crate) fn prepare(&self, id: &str, who: &Identity, later: &HashSet<String>) -> Result<Option<Pending>> {
        db::atomic(&self.db, || {
            self.known_as(who)?;
            self.requeue(id)?;
            let p = self.current(id)?.ok_or("The project is gone.")?;
            let l = self.linked(id)?.ok_or("The project isn't synchronized any more.")?;
            let base = self.base(id)?;
            let mine = self.mine(id, &p.names, &base)?;
            // Files that wait for something stay as the account has them.
            let mut aside = self.set_aside(id)?;
            aside.extend(later.iter().cloned());
            let kept = |aside: &HashSet<String>| base.iter().filter(|b| !b.deleted && aside.contains(&b.file_id)).map(|b| b.path.to_lowercase()).collect::<HashSet<_>>();
            loop {
                // A name that one of them still has can't be given to another file.
                let taken = kept(&aside);
                let more: Vec<_> = mine.iter().filter(|f| !aside.contains(&f.id) && taken.contains(&f.path.to_lowercase())).map(|f| f.id.clone()).collect();
                if more.is_empty() {
                    break;
                }
                aside.extend(more);
            }
            let trash_only = l.revision.is_some() && l.trashed && p.deleted_at.is_none();
            let (large, sizes) = self.split(&p, &mine, &base)?;
            let known: HashMap<&String, &BaseFile> = base.iter().map(|f| (&f.file_id, f)).collect();
            let revisions = self.queued_revisions(id)?;
            let new_revision = |file: &String| revisions.get(file).cloned().unwrap_or_else(|| Uuid::new_v4().to_string());
            let local = |f: &FileState| p.names.get(&f.path).cloned().unwrap_or_default();
            // Each change with what the account has of the file afterwards.
            let mut changes: Vec<(Change, Option<BaseFile>)> = vec![];
            let going = base.iter().filter(|w| !w.deleted && !mine.iter().any(|f| f.id == w.file_id) && !aside.contains(&w.file_id));
            changes.extend(going.map(|w| (Change::Delete { file_id: w.file_id.clone(), revision_id: new_revision(&w.file_id), base_revision_id: w.revision_id.clone() }, None)));
            for f in mine.iter().filter(|f| !aside.contains(&f.id)) {
                let was = known.get(&f.id);
                let to_storage = large.contains(&f.path);
                if let Some(w) = was.filter(|w| !w.deleted && w.sha256 == f.sha256 && w.storage_path.is_some() == to_storage) {
                    if w.path != f.path {
                        let revision_id = new_revision(&f.id);
                        let change = Change::Rename { file_id: f.id.clone(), revision_id: revision_id.clone(), base_revision_id: w.revision_id.clone(), path: f.path.clone() };
                        changes.push((change, Some(BaseFile { path: f.path.clone(), revision_id, ..(*w).clone() })));
                    }
                    continue;
                }
                if l.revision.is_none() && to_storage {
                    // Added by the next change: the project has to exist first.
                    continue;
                }
                let bytes = sizes[&f.path];
                let (revision_id, storage_path) = if to_storage { self.upload_for(id, who, &f.id, &local(f), bytes, new_revision(&f.id))? } else { (new_revision(&f.id), None) };
                let text = if to_storage { None } else { p.files.get(&f.path).cloned() };
                // The text as it is here: a \r\n the account had is gone for good once the file is changed.
                let sha = local(f);
                let change = Change::Put {
                    file_id: f.id.clone(), revision_id: revision_id.clone(), base_revision_id: was.map(|w| w.revision_id.clone()), path: f.path.clone(), sha256: sha.clone(), content: text,
                    bytes: to_storage.then_some(bytes), storage_path: storage_path.clone(),
                };
                changes.push((change, Some(BaseFile { file_id: f.id.clone(), path: f.path.clone(), sha256: sha.clone(), local_sha256: sha, bytes, revision_id, storage_path, deleted: false })));
            }
            let several = changes.len();
            if l.one_by_one {
                changes.truncate(1);
            }
            let commit = git::stamp(&self.source_dir(&p)).filter(|g| !g.dirty).map(|g| g.commit);
            let operation = Uuid::new_v4().to_string();
            let mut kinds = vec![];
            let (kind, request) = if l.revision.is_none() {
                if changes.is_empty() {
                    return if aside.is_empty() { Err("There is nothing in this project that your account could keep.".into()) } else { Ok(None) };
                }
                kinds.push("create-project");
                let files: Vec<_> = changes.iter().filter_map(|(c, _)| if let Change::Put { file_id, revision_id, path, sha256, content, .. } = c { Some(json!({ "file_id": file_id, "revision_id": revision_id, "path": path, "sha256": sha256, "content": content })) } else { None }).collect();
                let summary = p.simulation_summary.as_deref().and_then(|s| serde_json::from_str::<Value>(s).ok());
                let project = json!({ "name": p.name, "language": p.language, "description": p.description, "top_module": p.top_module, "template_id": p.template_id, "simulation_summary": summary, "git_commit": commit });
                ("create", json!({ "p_operation": operation, "p_device": who.device, "p_id": p.id, "p_project": project, "p_files": files }))
            } else {
                let mut settings = Map::new();
                if trash_only || (changes.is_empty() && p.deleted_at.is_some() && !l.trashed && Some(&p.name) == l.name.as_ref()) {
                    // The trash is a change of its own.
                    let what = if p.deleted_at.is_some() { "trash" } else { "restore" };
                    if aside.contains(what) {
                        return Ok(None);
                    }
                    kinds.push(what);
                    settings.insert("trashed".into(), json!(p.deleted_at.is_some()));
                    changes.clear();
                } else if l.trashed {
                    return Ok(None);
                } else {
                    let tell = !aside.contains("settings") && !(l.one_by_one && several > 0);
                    if tell && Some(&p.name) != l.name.as_ref() {
                        settings.insert("name".into(), json!(p.name));
                    }
                    if tell && Some(&p.description) != l.description.as_ref() {
                        settings.insert("description".into(), json!(p.description));
                    }
                    if let Some(top) = p.top_module.as_ref().filter(|t| tell && !t.is_empty() && Some(*t) != l.top_module.as_ref()) {
                        settings.insert("top_module".into(), json!(top));
                    }
                    if !settings.is_empty() {
                        kinds.push("settings");
                    }
                    if changes.is_empty() && settings.is_empty() {
                        if tell {
                            // An emptied top module can't be told: the website has no way to clear it either. The account's stands.
                            self.db.execute("update sync_state set top_module = ? where project_id = ?", params![p.top_module, id]).map_err(sql)?;
                        }
                        return Ok(None);
                    }
                    let saved: bool = self.db.query_row("select exists (select 1 from versions v join sync_state s on s.project_id = v.project_id where v.project_id = ? and v.reason in ('save', 'restore', 'before-overwrite') and v.project_revision > s.local_revision)", [id], |r| r.get(0)).map_err(sql)?;
                    settings.insert("mode".into(), json!(if saved { "save" } else { "autosave" }));
                    if let Some(c) = commit {
                        settings.insert("git_commit".into(), json!(c));
                    }
                    if l.keep_replaced {
                        settings.insert("keep_replaced".into(), json!(true));
                    }
                }
                ("commit", json!({ "p_operation": operation, "p_device": who.device, "p_project": p.id, "p_base_revision": l.revision, "p_changes": changes.iter().map(|(c, _)| c).collect::<Vec<_>>(), "p_settings": settings }))
            };
            // Both lists after the request: what is common then, and all that the account has.
            let sent: HashMap<String, String> = changes.iter().map(|(c, _)| c.names()).collect();
            let after = |before: &[BaseFile]| before.iter().filter(|b| !sent.contains_key(&b.file_id)).chain(changes.iter().filter_map(|(_, f)| f.as_ref())).cloned().collect::<Vec<_>>();
            let pending = Pending { operation, kind: kind.into(), request, files: after(&base), there: l.there.as_deref().map(after) };
            self.db
                .execute("insert into sync_pending values (?, ?, ?, ?, ?, ?)", params![id, pending.operation, pending.kind, pending.request.to_string(), json!({ "files": pending.files, "there": pending.there }).to_string(), now()])
                .map_err(sql)?;
            self.put_in_batch(id, &pending.operation, &sent, &kinds)?;
            // What the request was made from: anything later is a change of its own.
            self.db.execute("update sync_state set local_revision = ? where project_id = ?", params![p.revision, id]).map_err(sql)?;
            Ok(Some(pending))
        })
    }

    /// Which files are too much for the project's row in the account, largest first, and every file's size.
    fn split(&self, p: &Project, mine: &[FileState], base: &[BaseFile]) -> Result<(HashSet<String>, HashMap<String, i64>)> {
        if p.files.len() > MAX_ACCOUNT_FILES {
            return Err(format!("This project has {} files. A project in your account can have {MAX_ACCOUNT_FILES}, so it stays on this Mac only.", p.files.len()));
        }
        let sizes: HashMap<String, i64> = p.files.iter().map(|(path, t)| (path.clone(), t.len() as i64)).collect();
        // A large file that wasn't changed stays where it is.
        let mut large: HashSet<String> = mine.iter().filter(|f| base.iter().any(|b| b.file_id == f.id && !b.deleted && b.sha256 == f.sha256 && b.storage_path.is_some())).map(|f| f.path.clone()).collect();
        let mut rest: Vec<(&String, &String)> = p.files.iter().filter(|(path, _)| !large.contains(*path)).collect();
        rest.sort_by_key(|(path, t)| (path.as_str() == folder::PROJECT_FILE, std::cmp::Reverse(t.len())));
        // As the row counts it: names and texts written as JSON.
        let size = |(path, t): &(&String, &String)| path.len() + t.len() + t.bytes().filter(|b| matches!(b, b'\n' | b'\t' | b'"' | b'\\')).count() / 16 + 8;
        let mut total: usize = rest.iter().map(size).sum();
        let mut left = rest.len();
        for f in &rest {
            if total <= MAX_ROW_BYTES && left <= MAX_ROW_FILES {
                break;
            }
            total -= size(f);
            left -= 1;
            large.insert(f.0.clone());
        }
        Ok((large, sizes))
    }

    /// The revision a large file is uploaded as. An upload of the same content that was begun before is gone on with.
    fn upload_for(&self, project: &str, who: &Identity, file: &str, sha: &str, bytes: i64, revision: String) -> Result<(String, Option<String>)> {
        let begun: Option<(String, String)> = self.db.query_row("select revision_id, storage_path from sync_uploads where project_id = ? and file_id = ? and sha256 = ?", [project, file, sha], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(sql)?;
        if let Some((revision, path)) = begun {
            return Ok((revision, Some(path)));
        }
        let path = format!("{}/{project}/{file}/{revision}", who.user);
        self.db.execute("insert into sync_uploads (revision_id, project_id, file_id, sha256, bytes, storage_path, made_at) values (?, ?, ?, ?, ?, ?, ?)", params![revision, project, file, sha, bytes, path, now()]).map_err(sql)?;
        Ok((revision, Some(path)))
    }
    /// The files a change needs in storage that aren't there yet.
    pub(crate) fn uploads(&self, pending: &Pending) -> Result<Vec<Upload>> {
        let mut out = vec![];
        for f in pending.files.iter().filter(|f| f.storage_path.is_some()) {
            let row = self.db.query_row("select u.storage_path, t.text, u.url from sync_uploads u join texts t on t.sha256 = u.sha256 where u.revision_id = ? and not u.done", [&f.revision_id], |r| {
                Ok(Upload { revision_id: f.revision_id.clone(), path: r.get(0)?, bytes: r.get::<_, String>(1)?.into_bytes(), url: r.get(2)? })
            });
            out.extend(row.optional().map_err(sql)?);
        }
        Ok(out)
    }
    pub(crate) fn upload_at(&self, revision: &str, url: Option<&str>) -> Result<()> {
        self.db.execute("update sync_uploads set url = ?2, done = ?2 is null where revision_id = ?1", params![revision, url]).map(|_| ()).map_err(sql)
    }

    /// The account has carried the change out.
    pub(crate) fn delivered(&self, id: &str, pending: &Pending, done: &Committed) -> Result<()> {
        db::atomic(&self.db, || {
            let p = self.find(id)?.ok_or("The project is gone.")?;
            let l = self.linked(id)?.ok_or("The project isn't synchronized any more.")?;
            self.db.execute("delete from sync_pending where project_id = ?", [id]).map_err(sql)?;
            self.batch_done(id, &pending.operation)?;
            self.db.execute("update sync_state set keep_replaced = 0 where project_id = ?", [id]).map_err(sql)?;
            if hashes(pending.there.as_ref().unwrap_or(&pending.files)) != done.tree_sha256 {
                // Not what was sent. The account's state is read and compared like anybody else's change.
                log::warn!("the account's state after a change isn't the expected one; it is read again");
                if l.revision.is_none() {
                    self.already_there(id)?;
                }
                return self.requeue(id);
            }
            // Files may have been renamed again while this was on its way.
            let before: HashMap<String, String> = self.base(id)?.into_iter().map(|f| (f.path, f.file_id)).collect();
            for (path, was) in self.renames(id)? {
                let now_there = before.get(&was).and_then(|file| pending.files.iter().find(|f| f.file_id == *file)).map(|f| f.path.clone());
                self.db.execute("delete from sync_renames where project_id = ? and path = ?", [id, &path]).map_err(sql)?;
                // Or it was made here, and the account has it since this request.
                let now_there = now_there.or_else(|| pending.files.iter().find(|f| f.path == was).map(|f| f.path.clone()));
                if let Some(there) = now_there.filter(|t| *t != path) {
                    self.db.execute("insert into sync_renames values (?, ?, ?)", [id, &path, &there]).map_err(sql)?;
                }
            }
            for f in pending.files.iter().filter(|f| f.storage_path.is_some()) {
                self.db.execute("delete from sync_uploads where revision_id = ?", [&f.revision_id]).map_err(sql)?;
            }
            let settings = pending.settings();
            let told = |k: &str, was: Option<String>| settings[k].as_str().map(str::to_owned).or(was);
            let made_from: i64 = self.db.query_row("select coalesce(local_revision, 1) from sync_state where project_id = ?", [id], |r| r.get(0)).map_err(sql)?;
            let (description, top) = (told("description", l.description).unwrap_or_default(), told("top_module", l.top_module));
            let state = Project { revision: made_from, ..p };
            self.agree(&state, done.revision, &done.name, &description, top.as_deref(), done.deleted_at.is_some(), &pending.files, pending.there.as_deref())
        })
    }

    /// Whether this Mac's files are the account's at this moment, by their hashes.
    pub(crate) fn is_same_as(&self, m: &Manifest) -> Result<bool> {
        let Some(p) = self.current(&m.project_id)? else { return Ok(false) };
        let there: Names = self.as_kept(m, &self.base(&p.id)?)?.into_iter().map(|f| (f.path, f.local_sha256)).collect();
        Ok(there == p.names)
    }

    // ------------------------------------------------------------------------------------------------ comparing in the editor

    /// The project's files as they were at one of its last revisions, for an editor that still has that copy.
    pub fn files_at(&self, id: &str, revision: i64) -> Result<Option<Files>> {
        let names: Option<String> = self.db.query_row("select files from snapshots where project_id = ? and revision = ?", params![checked_id(id)?, revision], |r| r.get(0)).optional().map_err(sql)?;
        names.map(|n| self.texts(&serde_json::from_str(&n).map_err(text)?)).transpose()
    }
}
