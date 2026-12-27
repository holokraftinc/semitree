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
    name: Option<String>,
    description: Option<String>,
    top_module: Option<String>,
}

/// A change on its way to the account, kept until there is an answer. The request is sent exactly like this each time.
#[derive(Clone, Debug)]
pub struct Pending {
    pub operation: String,
    /// "create" or "commit".
    pub kind: String,
    pub request: Value,
    /// The account's files once it is done.
    files: Vec<BaseFile>,
}
impl Pending {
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
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Choice {
    Mine,
    Theirs,
    /// The account's copy keeps the name; this Mac's is kept beside it.
    Both,
}

#[derive(Debug, PartialEq)]
pub enum Taken {
    Done,
    /// Nothing was changed. The person has to choose.
    Undecided,
}

fn text(e: serde_json::Error) -> String {
    format!("The synchronization records couldn't be read: {e}")
}
fn hashes(files: &[BaseFile]) -> String {
    let mut lines: Vec<_> = files.iter().filter(|f| !f.deleted).map(|f| format!("{}\n{}\n", f.path, f.sha256)).collect();
    lines.sort_unstable();
    sha256(lines.concat().as_bytes())
}
/// "rtl/top.sv" becomes "rtl/top_this_mac.sv", or with a number if that is taken.
fn beside(path: &str, taken: &BTreeMap<String, String>) -> String {
    let (stem, ending) = path.rsplit_once('.').unwrap_or((path, "txt"));
    let stem: String = stem.chars().take(100).collect();
    (1..).map(|n| if n == 1 { format!("{stem}_this_mac.{ending}") } else { format!("{stem}_this_mac_{n}.{ending}") }).find(|p| !taken.keys().any(|t| t.eq_ignore_ascii_case(p))).unwrap_or_default()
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
            .query_row("select paused, cloud_revision, trashed, status, keep_replaced, name, description, top_module from sync_state where project_id = ?", [id], |r| {
                Ok(Linked { paused: r.get(0)?, revision: r.get(1)?, trashed: r.get(2)?, status: r.get(3)?, keep_replaced: r.get(4)?, name: r.get(5)?, description: r.get(6)?, top_module: r.get(7)? })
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
        self.db.execute("insert into sync_state (project_id, cloud_id) values (?1, ?1) on conflict (project_id) do update set paused = 0, status = 'waiting', message = null", [&id]).map_err(sql)?;
        self.log(&id, "sync-on", "")
    }
    /// Stops here only: the account keeps its copy, and so does this Mac.
    pub fn pause(&self, id: &str) -> Result<()> {
        let id = checked_id(id)?;
        let gone = self.linked(&id)?.is_some_and(|l| l.status == "gone" || l.revision.is_none());
        // Nothing to go on from: the account doesn't have it.
        self.db.execute(if gone { "delete from sync_state where project_id = ?" } else { "update sync_state set paused = 1 where project_id = ?" }, [&id]).map_err(sql)?;
        self.log(&id, "sync-off", "")
    }

    /// { project: the account's revision this Mac has }, and which of them have changes to send.
    pub(crate) fn synchronized(&self) -> Result<(Map<String, Value>, HashSet<String>)> {
        let mut q = self
            .db
            .prepare(
                "select s.project_id, coalesce(s.cloud_revision, -1), s.cloud_revision is null or s.status <> 'synced' or (p.deleted_at is not null) <> s.trashed
                   or p.name is not s.name or p.description is not s.description or p.top_module is not s.top_module
                   or exists (select 1 from sync_queue q where q.project_id = s.project_id) or exists (select 1 from sync_pending n where n.project_id = s.project_id)
                 from sync_state s join projects p on p.id = s.project_id where not s.paused",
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

    pub(crate) fn set_status(&self, id: &str, status: &str, message: Option<&str>) -> Result<()> {
        self.db.execute("update sync_state set status = ?, message = ?, synced_at = case when ?1 = 'synced' then ? else synced_at end where project_id = ?", params![status, message, now(), id]).map(|_| ()).map_err(sql)
    }

    /// How each synchronized project stands, for the pages.
    pub fn sync_states(&self) -> Result<Vec<Value>> {
        let mut q = self
            .db
            .prepare(
                "select s.project_id, s.paused, s.status, s.message, s.synced_at, s.cloud_revision, s.conflicts, s.seen_revision, (select count(*) from sync_queue q where q.project_id = s.project_id),
                   exists (select 1 from sync_pending n where n.project_id = s.project_id), (select count(*) from sync_files f where f.project_id = s.project_id and f.storage_path is not null and not f.deleted)
                 from sync_state s",
            )
            .map_err(sql)?;
        let rows = q
            .query_map([], |r| {
                Ok(json!({
                    "project": r.get::<_, String>(0)?, "paused": r.get::<_, bool>(1)?, "status": r.get::<_, String>(2)?, "message": r.get::<_, Option<String>>(3)?,
                    "syncedAt": r.get::<_, Option<String>>(4)?, "revision": r.get::<_, Option<i64>>(5)?, "conflicts": serde_json::from_str::<Value>(&r.get::<_, String>(6)?).unwrap_or_else(|_| json!([])),
                    "seenRevision": r.get::<_, Option<i64>>(7)?, "waiting": r.get::<_, i64>(8)?, "sending": r.get::<_, bool>(9)?, "largeFiles": r.get::<_, i64>(10)?,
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

    /// This Mac's files with their ids in the account, by the hashes the account has.
    fn mine(&self, id: &str, names: &Names, base: &[BaseFile]) -> Result<Vec<FileState>> {
        let as_there: HashMap<&String, &String> = base.iter().filter(|f| f.local_sha256 != f.sha256).map(|f| (&f.local_sha256, &f.sha256)).collect();
        let files = names.iter().map(|(p, sha)| (p.clone(), as_there.get(sha).map_or_else(|| sha.clone(), |s| (*s).clone()))).collect();
        let live: Vec<_> = base.iter().filter(|f| !f.deleted).map(BaseFile::state).collect();
        let mut mine = merge::identify(&live, &files, &self.renames(id)?, || Uuid::new_v4().to_string());
        let known: HashSet<String> = live.into_iter().map(|f| f.id).collect();
        for f in mine.iter_mut().filter(|f| !known.contains(&f.id)) {
            if let Some(back) = base.iter().find(|b| b.deleted && b.path == f.path) {
                f.id.clone_from(&back.file_id);
            }
        }
        Ok(mine)
    }

    /// Lists what differs from the account again.
    fn requeue(&self, p: &Project) -> Result<()> {
        let base = self.base(&p.id)?;
        let there: HashMap<&String, &String> = base.iter().filter(|f| !f.deleted).map(|f| (&f.path, &f.local_sha256)).collect();
        self.db.execute("delete from sync_queue where project_id = ?", [&p.id]).map_err(sql)?;
        let put = p.names.iter().filter(|(path, sha)| there.get(path) != Some(sha)).map(|(path, sha)| (path, Some(sha)));
        let gone = there.keys().filter(|path| !p.names.contains_key(**path)).map(|path| (*path, None));
        for (path, sha) in put.chain(gone) {
            self.db
                .execute(
                    "insert into sync_queue (project_id, path, operation, sha256, revision, queued_at) values (?, ?, ?, ?, ?, ?)",
                    params![p.id, path, if sha.is_some() { "put" } else { "delete" }, sha, p.revision, now()],
                )
                .map_err(sql)?;
        }
        Ok(())
    }

    // ------------------------------------------------------------------------------------------------ from the account

    /// Which files of `m` this Mac doesn't have the content of.
    pub(crate) fn missing<'a>(&self, m: &'a Manifest) -> Result<Vec<&'a super::api::ManifestFile>> {
        let base: HashSet<String> = self.base(&m.project_id)?.into_iter().filter(|f| f.local_sha256 != f.sha256).map(|f| f.sha256).collect();
        let mut q = self.db.prepare("select exists (select 1 from texts where sha256 = ?)").map_err(sql)?;
        let mut out = vec![];
        for f in &m.files {
            if !base.contains(&f.sha256) && !q.query_row([&f.sha256], |r| r.get::<_, bool>(0)).map_err(sql)? {
                out.push(f);
            }
        }
        Ok(out)
    }

    /// The account's files as they are kept here. `got`: the contents that weren't here yet, by their hash in the account.
    fn as_kept(&self, m: &Manifest, got: &HashMap<String, Vec<u8>>, known: &[BaseFile]) -> Result<Vec<BaseFile>> {
        let local: HashMap<&String, &String> = known.iter().map(|f| (&f.sha256, &f.local_sha256)).collect();
        m.files
            .iter()
            .map(|f| {
                let local_sha256 = match (got.get(&f.sha256), local.get(&f.sha256)) {
                    (Some(bytes), _) => {
                        let t = folder::decode(bytes).ok_or_else(|| format!("{} in your account isn't plain text, so it can't be kept on this Mac.", f.path))?.text;
                        let sha = sha256(t.as_bytes());
                        self.db.execute("insert or ignore into texts values (?, ?)", [&sha, &t]).map_err(sql)?;
                        sha
                    }
                    (None, Some(l)) => (*l).clone(),
                    _ => f.sha256.clone(),
                };
                Ok(BaseFile { file_id: f.file_id.clone(), path: f.path.clone(), sha256: f.sha256.clone(), local_sha256, bytes: f.bytes, revision_id: f.revision_id.clone(), storage_path: f.storage_path.clone(), deleted: false })
            })
            .collect()
    }

    /// A project of the account that this Mac doesn't have yet, under the same id.
    pub(crate) fn take_new(&self, m: &Manifest, got: &HashMap<String, Vec<u8>>) -> Result<()> {
        self.room_for_one_more()?;
        db::atomic(&self.db, || {
            let kept = self.as_kept(m, got, &[])?;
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
            self.agree(&p, m.revision, &m.name, &m.description, m.top_module.as_deref(), false, &kept)?;
            self.log(&id, "from-account", "")
        })
        .inspect_err(|_| {
            if self.find(&m.project_id).is_ok_and(|p| p.is_none()) {
                let _ = std::fs::remove_dir_all(self.project_dir(&m.project_id));
            }
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn agree(&self, p: &Project, revision: i64, name: &str, description: &str, top: Option<&str>, trashed: bool, files: &[BaseFile]) -> Result<()> {
        self.set_base(&p.id, files)?;
        self.db
            .execute(
                "update sync_state set cloud_revision = ?2, local_revision = ?3, name = ?4, description = ?5, top_module = ?6, trashed = ?7, conflicts = '[]', seen_revision = null, status = 'waiting', message = null where project_id = ?1",
                params![p.id, revision, p.revision, name, description, top, trashed],
            )
            .map_err(sql)?;
        let p = self.find(&p.id)?.ok_or("The project is gone.")?;
        self.requeue(&p)
    }

    /// Puts the account's newer state and this Mac's together. `gone`: { file: the revision that marks its deletion there }.
    /// Without a choice for every file that both changed, nothing at all is changed, and both copies stay readable.
    pub(crate) fn take_in(&self, m: &Manifest, got: &HashMap<String, Vec<u8>>, gone: &HashMap<String, String>, choices: Option<&(i64, HashMap<String, Choice>)>) -> Result<Taken> {
        db::atomic(&self.db, || {
            let p = self.current(&m.project_id)?.ok_or("The project is gone.")?;
            let l = self.linked(&p.id)?.ok_or("The project isn't synchronized any more.")?;
            let base = self.base(&p.id)?;
            let there = self.as_kept(m, got, &base)?;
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
            // A choice was made looking at one revision of the account. Another one since then may need another choice.
            let chosen = choices.filter(|(seen, _)| *seen == m.revision).map(|(_, c)| c);
            let choice = |id: &str| chosen.and_then(|c| c.get(id)).copied();
            let live: Vec<_> = base.iter().filter(|f| !f.deleted).map(BaseFile::state).collect();
            let merged = merge::merge(&live, &mine, &theirs, |id| {
                choice(id).map(|c| if c == Choice::Mine { Side::Mine } else { Side::Theirs })
            });
            let trashed_there = m.deleted_at.is_some() && !l.trashed;
            let edited = mine != live || Some(&p.name) != l.name.as_ref();
            if trashed_there && edited && p.deleted_at.is_none() {
                self.db.execute("update sync_state set status = 'deleted', seen_revision = ?2, message = null where project_id = ?1", params![p.id, m.revision]).map_err(sql)?;
                return Ok(Taken::Undecided);
            }
            if merged.conflicts.iter().any(|c| choice(c.file()).is_none()) {
                self.found(&p, m.revision, &merged.conflicts, &there)?;
                return Ok(Taken::Undecided);
            }
            let local: HashMap<&String, &String> = there.iter().chain(&base).map(|f| (&f.sha256, &f.local_sha256)).collect();
            let kept_as = |sha: &String| local.get(sha).map_or_else(|| sha.clone(), |s| (*s).clone());
            let mut names: Names = merged.files.iter().map(|f| (f.path.clone(), kept_as(&f.sha256))).collect();
            for c in merged.conflicts.iter().filter(|c| choice(c.file()) == Some(Choice::Both)) {
                // A file that is gone on one side has only one text, and two names for one file are no reason for a copy.
                let copy = match (&c.mine, &c.theirs, c.kind) {
                    (Some(x), Some(_), ConflictKind::ChangedBoth | ConflictKind::SameName) => Some((beside(&c.path, &names), x)),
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
            let mut base_now = there.clone();
            for f in &merged.files {
                if let Some(revision) = gone.get(&f.id).filter(|_| !theirs.iter().any(|t| t.id == f.id)) {
                    base_now.push(BaseFile { file_id: f.id.clone(), path: f.path.clone(), sha256: f.sha256.clone(), local_sha256: kept_as(&f.sha256), bytes: 0, revision_id: revision.clone(), storage_path: None, deleted: true });
                }
            }
            self.agree(&new, m.revision, &m.name, &m.description, m.top_module.as_deref(), m.deleted_at.is_some(), &base_now)?;
            for c in &merged.conflicts {
                let how = choice(c.file());
                let kept = match how {
                    Some(Choice::Mine) => "mine",
                    Some(Choice::Both) => "both",
                    _ => "other",
                };
                self.db.execute("update conflicts set settled_at = ?, kept = ? where project_id = ? and path = ? and other = 'cloud' and settled_at is null", params![now(), kept, p.id, c.path]).map_err(sql)?;
                if how == Some(Choice::Mine) {
                    // The account keeps the copy that is about to be replaced as a version of its own.
                    self.db.execute("update sync_state set keep_replaced = 1 where project_id = ?", [&p.id]).map_err(sql)?;
                }
            }
            // Those that went away by themselves, because both sides came to agree.
            self.db.execute("update conflicts set settled_at = ?, kept = 'both' where project_id = ? and other = 'cloud' and settled_at is null", params![now(), p.id]).map_err(sql)?;
            Ok(Taken::Done)
        })
    }

    fn found(&self, p: &Project, revision: i64, conflicts: &[Conflict], there: &[BaseFile]) -> Result<()> {
        let list: Vec<_> = conflicts.iter().map(|c| json!({ "file": c.file(), "kind": c.kind, "path": c.path, "here": c.mine.as_ref().map(|f| &f.path), "there": c.theirs.as_ref().map(|f| &f.path) })).collect();
        for c in conflicts {
            let here = c.mine.as_ref().and_then(|f| p.names.get(&f.path));
            let other = c.theirs.as_ref().and_then(|f| there.iter().find(|t| t.path == f.path)).map(|f| &f.local_sha256);
            self.db
                .execute(
                    "insert into conflicts (project_id, path, other, mine_sha256, other_sha256, found_at) values (?1, ?2, 'cloud', ?3, ?4, ?5)
                     on conflict (project_id, path, other) where settled_at is null do update set mine_sha256 = ?3, other_sha256 = ?4",
                    params![p.id, c.path, here, other, now()],
                )
                .map_err(sql)?;
        }
        self.db.execute("update sync_state set status = 'conflict', seen_revision = ?, conflicts = ?, message = null where project_id = ?", params![revision, json!(list).to_string(), p.id]).map(|_| ()).map_err(sql)
    }

    /// Both texts of a file that is in conflict with the account. None where a side deleted it.
    pub fn conflict_texts(&self, id: &str, path: &str) -> Result<Value> {
        self.db
            .query_row(
                "select (select text from texts where sha256 = mine_sha256), (select text from texts where sha256 = other_sha256) from conflicts where project_id = ? and path = ? and other = 'cloud' and settled_at is null",
                [checked_id(id)?, path.to_owned()],
                |r| Ok(json!({ "mine": r.get::<_, Option<String>>(0)?, "theirs": r.get::<_, Option<String>>(1)? })),
            )
            .optional()
            .map_err(sql)?
            .ok_or_else(|| "That conflict is settled already.".into())
    }

    /// The account has this project under this id already (made by a request whose answer was lost long ago).
    pub(crate) fn already_there(&self, id: &str) -> Result<()> {
        self.db.execute("update sync_state set cloud_revision = 0 where project_id = ? and cloud_revision is null", [id]).map(|_| ()).map_err(sql)
    }

    // ------------------------------------------------------------------------------------------------ to the account

    pub(crate) fn pending(&self, id: &str) -> Result<Option<Pending>> {
        let row: Option<(String, String, String, String)> = self.db.query_row("select operation, kind, request, files from sync_pending where project_id = ?", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).optional().map_err(sql)?;
        row.map(|(operation, kind, request, files)| Ok(Pending { operation, kind, request: serde_json::from_str(&request).map_err(text)?, files: serde_json::from_str(&files).map_err(text)? })).transpose()
    }
    pub(crate) fn drop_pending(&self, id: &str) -> Result<()> {
        self.db.execute("delete from sync_pending where project_id = ?", [id]).map(|_| ()).map_err(sql)
    }
    /// An upload the account doesn't know: the file is sent again as a new revision.
    pub(crate) fn drop_uploads(&self, id: &str) -> Result<()> {
        self.db.execute("delete from sync_uploads where project_id = ?", [id]).map(|_| ()).map_err(sql)
    }

    /// What to send so that the account has this Mac's state, written down before anything is sent. None if they agree.
    pub(crate) fn prepare(&self, id: &str, who: &Identity) -> Result<Option<Pending>> {
        db::atomic(&self.db, || {
            let p = self.current(id)?.ok_or("The project is gone.")?;
            let l = self.linked(id)?.ok_or("The project isn't synchronized any more.")?;
            let base = self.base(id)?;
            let mine = self.mine(id, &p.names, &base)?;
            let trash_only = l.revision.is_some() && l.trashed && p.deleted_at.is_none();
            let (large, sizes) = self.split(&p, &mine, &base)?;
            let known: HashMap<&String, &BaseFile> = base.iter().map(|f| (&f.file_id, f)).collect();
            let local = |f: &FileState| p.names.get(&f.path).cloned().unwrap_or_default();
            let mut changes = vec![];
            let mut after = vec![];
            for f in &mine {
                let was = known.get(&f.id);
                let to_storage = large.contains(&f.path);
                if let Some(w) = was.filter(|w| !w.deleted && w.sha256 == f.sha256 && w.storage_path.is_some() == to_storage) {
                    if w.path == f.path {
                        after.push((*w).clone());
                        continue;
                    }
                    let revision_id = Uuid::new_v4().to_string();
                    changes.push(Change::Rename { file_id: f.id.clone(), revision_id: revision_id.clone(), base_revision_id: w.revision_id.clone(), path: f.path.clone() });
                    after.push(BaseFile { path: f.path.clone(), revision_id, ..(*w).clone() });
                    continue;
                }
                if l.revision.is_none() && to_storage {
                    // Added by the next change: the project has to exist first.
                    continue;
                }
                let bytes = sizes[&f.path];
                let (revision_id, storage_path) = if to_storage { self.upload_for(id, who, &f.id, &local(f), bytes)? } else { (Uuid::new_v4().to_string(), None) };
                let text = if to_storage { None } else { p.files.get(&f.path).cloned() };
                // The text as it is here: a \r\n the account had is gone for good once the file is changed.
                let sha = local(f);
                changes.push(Change::Put {
                    file_id: f.id.clone(), revision_id: revision_id.clone(), base_revision_id: was.map(|w| w.revision_id.clone()), path: f.path.clone(), sha256: sha.clone(), content: text,
                    bytes: to_storage.then_some(bytes), storage_path: storage_path.clone(),
                });
                after.push(BaseFile { file_id: f.id.clone(), path: f.path.clone(), sha256: sha.clone(), local_sha256: sha, bytes, revision_id, storage_path, deleted: false });
            }
            for w in base.iter().filter(|w| !w.deleted && !mine.iter().any(|f| f.id == w.file_id)) {
                changes.push(Change::Delete { file_id: w.file_id.clone(), revision_id: Uuid::new_v4().to_string(), base_revision_id: w.revision_id.clone() });
            }
            let commit = git::stamp(&self.source_dir(&p)).filter(|g| !g.dirty).map(|g| g.commit);
            let operation = Uuid::new_v4().to_string();
            let (kind, request) = if l.revision.is_none() {
                let files: Vec<_> = changes.iter().filter_map(|c| if let Change::Put { file_id, revision_id, path, sha256, content, .. } = c { Some(json!({ "file_id": file_id, "revision_id": revision_id, "path": path, "sha256": sha256, "content": content })) } else { None }).collect();
                let summary = p.simulation_summary.as_deref().and_then(|s| serde_json::from_str::<Value>(s).ok());
                let project = json!({ "name": p.name, "language": p.language, "description": p.description, "top_module": p.top_module, "template_id": p.template_id, "simulation_summary": summary, "git_commit": commit });
                ("create", json!({ "p_operation": operation, "p_device": who.device, "p_id": p.id, "p_project": project, "p_files": files }))
            } else {
                let mut settings = Map::new();
                if trash_only || (changes.is_empty() && p.deleted_at.is_some() && !l.trashed && Some(&p.name) == l.name.as_ref()) {
                    // The trash is a change of its own.
                    settings.insert("trashed".into(), json!(p.deleted_at.is_some()));
                    changes.clear();
                    after = base.clone();
                } else if l.trashed {
                    return Ok(None);
                } else {
                    if Some(&p.name) != l.name.as_ref() {
                        settings.insert("name".into(), json!(p.name));
                    }
                    if Some(&p.description) != l.description.as_ref() {
                        settings.insert("description".into(), json!(p.description));
                    }
                    if let Some(top) = p.top_module.as_ref().filter(|t| !t.is_empty() && Some(*t) != l.top_module.as_ref()) {
                        settings.insert("top_module".into(), json!(top));
                    }
                    if changes.is_empty() && settings.is_empty() {
                        // An emptied top module can't be told: the website has no way to clear it either. The account's stands.
                        self.db.execute("update sync_state set top_module = ? where project_id = ?", params![p.top_module, id]).map_err(sql)?;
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
                ("commit", json!({ "p_operation": operation, "p_device": who.device, "p_project": p.id, "p_base_revision": l.revision, "p_changes": changes, "p_settings": settings }))
            };
            let pending = Pending { operation, kind: kind.into(), request, files: after };
            self.db
                .execute("insert into sync_pending values (?, ?, ?, ?, ?, ?)", params![id, pending.operation, pending.kind, pending.request.to_string(), serde_json::to_string(&pending.files).map_err(text)?, now()])
                .map_err(sql)?;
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
    fn upload_for(&self, project: &str, who: &Identity, file: &str, sha: &str, bytes: i64) -> Result<(String, Option<String>)> {
        let begun: Option<(String, String)> = self.db.query_row("select revision_id, storage_path from sync_uploads where project_id = ? and file_id = ? and sha256 = ?", [project, file, sha], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(sql)?;
        if let Some((revision, path)) = begun {
            return Ok((revision, Some(path)));
        }
        let revision = Uuid::new_v4().to_string();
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
            self.drop_pending(id)?;
            self.db.execute("update sync_state set keep_replaced = 0 where project_id = ?", [id]).map_err(sql)?;
            if hashes(&pending.files) != done.tree_sha256 {
                // Not what was sent. The account's state is read and compared like anybody else's change.
                log::warn!("the account's state after a change isn't the expected one; it is read again");
                return if l.revision.is_none() { self.already_there(id) } else { Ok(()) };
            }
            // Files may have been renamed again while this was on its way.
            let before: HashMap<String, String> = self.base(id)?.into_iter().map(|f| (f.path, f.file_id)).collect();
            for (path, was) in self.renames(id)? {
                let now_there = before.get(&was).and_then(|file| pending.files.iter().find(|f| f.file_id == *file)).map(|f| f.path.clone());
                self.db.execute("delete from sync_renames where project_id = ? and path = ?", [id, &path]).map_err(sql)?;
                if let Some(there) = now_there.filter(|t| *t != path) {
                    self.db.execute("insert into sync_renames values (?, ?, ?)", [id, &path, &there]).map_err(sql)?;
                }
            }
            for f in pending.files.iter().filter(|f| f.storage_path.is_some()) {
                self.db.execute("delete from sync_uploads where revision_id = ?", [&f.revision_id]).map_err(sql)?;
            }
            let settings = &pending.request[if pending.kind == "create" { "p_project" } else { "p_settings" }];
            let told = |k: &str, was: Option<String>| settings[k].as_str().map(str::to_owned).or(was);
            let made_from: i64 = self.db.query_row("select coalesce(local_revision, 1) from sync_state where project_id = ?", [id], |r| r.get(0)).map_err(sql)?;
            let (description, top) = (told("description", l.description).unwrap_or_default(), told("top_module", l.top_module));
            let state = Project { revision: made_from, ..p };
            self.agree(&state, done.revision, &done.name, &description, top.as_deref(), done.deleted_at.is_some(), &pending.files)
        })
    }

    // ------------------------------------------------------------------------------------------------ comparing in the editor

    /// The project's files as they were at one of its last revisions, for an editor that still has that copy.
    pub fn files_at(&self, id: &str, revision: i64) -> Result<Option<Files>> {
        let names: Option<String> = self.db.query_row("select files from snapshots where project_id = ? and revision = ?", params![checked_id(id)?, revision], |r| r.get(0)).optional().map_err(sql)?;
        names.map(|n| self.texts(&serde_json::from_str(&n).map_err(text)?)).transpose()
    }
}
