//! Projects, versions and runs on this Mac: SQLite for the records, a folder per project for its files.
//! Saving follows the same rules as the account's database (supabase/migrations: chip_lab_save_design and friends), so
//! the shared workspace behaves the same, and a later synchronization has the same revisions and versions to compare.
use crate::{
    bookmark, db,
    folder::{self, Files, Look},
    git,
    schema::{self, sha256},
};
use chrono::{DateTime, Duration, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};
use uuid::Uuid;

const MAX_PROJECTS: i64 = 200;
const MAX_VERSIONS: i64 = 30;
const MAX_RUNS: i64 = 100;
pub(crate) const MAX_WAVES: i64 = 20;
const MAX_LOG_BYTES: usize = 2 * 1024 * 1024 + 1024;
/// States of a project kept to compare an editor's copy with.
const MAX_SNAPSHOTS: i64 = 40;
/// Changes of one file kept, besides those in the versions.
const MAX_FILE_REVISIONS: i64 = 50;
/// How long a downloaded content is kept that no project has taken in yet.
const DOWNLOAD_DAYS: i64 = 7;

pub type Result<T> = std::result::Result<T, String>;
/// A project's files by the SHA-256 of their texts.
pub(crate) type Names = BTreeMap<String, String>;

pub(crate) fn sql(e: rusqlite::Error) -> String {
    format!("The project records couldn't be read or written: {e}")
}
pub(crate) fn io(e: std::io::Error) -> String {
    format!("The project's files couldn't be read or written: {e}")
}
pub(crate) fn stamp(t: DateTime<Utc>) -> String {
    t.to_rfc3339_opts(SecondsFormat::Millis, true)
}
pub(crate) fn now() -> String {
    stamp(Utc::now())
}
/// Ids become folder names, so only a real id is accepted.
pub fn checked_id(id: &str) -> Result<String> {
    Uuid::parse_str(id).map(|u| u.hyphenated().to_string()).map_err(|_| "That isn't a valid id.".into())
}
fn checked_name(name: &str) -> Result<String> {
    let n = name.trim();
    if n.is_empty() || n.chars().count() > 120 || n.chars().any(char::is_control) {
        return Err("Give the design a name of 1 to 120 characters.".into());
    }
    Ok(n.to_owned())
}
pub(crate) fn cut(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}
pub(crate) fn names_of(files: &Files) -> Names {
    files.iter().map(|(p, t)| (p.clone(), sha256(t.as_bytes()))).collect()
}

/// Who changed a file: said in the project's activity, and what a later synchronization has to tell apart.
#[derive(Clone, Copy, PartialEq)]
pub enum Source {
    App,
    Outside,
    Import,
    Restore,
    Git,
    /// Another device, through the account (sync/).
    Cloud,
}
impl Source {
    pub(crate) fn word(self) -> &'static str {
        match self {
            Self::App => "app",
            Self::Outside => "outside",
            Self::Import => "import",
            Self::Restore => "restore",
            Self::Git => "git",
            Self::Cloud => "cloud",
        }
    }
}

pub struct Store {
    pub(crate) db: Connection,
    /// Holds projects/<id>/files and projects/<id>/runs/<run>.
    pub(crate) root: PathBuf,
    /// Said once, when the records had to be repaired.
    pub(crate) note: std::cell::Cell<Option<String>>,
}

#[derive(Clone)]
pub(crate) struct Project {
    pub id: String,
    pub name: String,
    pub description: String,
    pub language: String,
    /// The stored files, by the SHA-256 of their texts.
    pub names: Names,
    /// Their texts. Only filled by `current`; empty in a list.
    pub files: Files,
    pub top_module: Option<String>,
    pub template_id: Option<String>,
    pub simulation_summary: Option<String>,
    pub origin: String,
    pub revision: i64,
    pub version_number: i64,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    pub opened_at: Option<String>,
    /// The person's own folder, for a project opened from this Mac.
    pub folder: Option<String>,
    pub only: Option<Vec<String>>,
    pub pinned_at: Option<String>,
    pub archived_at: Option<String>,
    /// What finds the folder again after it was moved or renamed (macOS).
    pub bookmark: Option<Vec<u8>>,
}

const PROJECT_COLUMNS: &str = "id, name, description, language, files, top_module, template_id, simulation_summary, origin, revision, version_number, created_at, updated_at, deleted_at, opened_at, folder, only_files, pinned_at, archived_at, bookmark";

impl Project {
    fn read(r: &Row) -> rusqlite::Result<Self> {
        Ok(Self {
            id: r.get(0)?,
            name: r.get(1)?,
            description: r.get(2)?,
            language: r.get(3)?,
            names: serde_json::from_str(&r.get::<_, String>(4)?).unwrap_or_default(),
            files: Files::new(),
            top_module: r.get(5)?,
            template_id: r.get(6)?,
            simulation_summary: r.get(7)?,
            origin: r.get(8)?,
            revision: r.get(9)?,
            version_number: r.get(10)?,
            created_at: r.get(11)?,
            updated_at: r.get(12)?,
            deleted_at: r.get(13)?,
            opened_at: r.get(14)?,
            folder: r.get(15)?,
            only: r.get::<_, Option<String>>(16)?.and_then(|s| serde_json::from_str(&s).ok()),
            pinned_at: r.get(17)?,
            archived_at: r.get(18)?,
            bookmark: r.get(19)?,
        })
    }
    fn json(&self, with_files: bool) -> Value {
        let mut v = json!({
            "id": self.id, "user_id": "local", "client_id": self.id, "name": self.name, "description": self.description, "kind": "hdl",
            "language": self.language, "top_module": self.top_module, "template_id": self.template_id, "origin": self.origin,
            "revision": self.revision, "version_number": self.version_number, "created_at": self.created_at, "updated_at": self.updated_at,
            "client_updated_at": self.updated_at, "deleted_at": self.deleted_at, "opened_at": self.opened_at, "folder": self.folder,
            "single_files": self.only.is_some(), "file_count": self.names.len(), "pinned_at": self.pinned_at, "archived_at": self.archived_at,
        });
        if with_files {
            v["files"] = json!(self.files);
            v["simulation_summary"] = self.simulation_summary.as_deref().and_then(|s| serde_json::from_str(s).ok()).unwrap_or(Value::Null);
        }
        v
    }
    fn state(&self, status: &str) -> Value {
        json!({ "status": status, "revision": self.revision, "updated_at": self.updated_at, "version_number": self.version_number })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewProject {
    pub name: String,
    pub language: String,
    #[serde(default)]
    pub description: String,
    pub files: Files,
    pub top: Option<String>,
    pub template_id: Option<String>,
    pub simulation_summary: Option<Value>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Patch {
    pub name: Option<String>,
    pub description: Option<String>,
    pub files: Option<Files>,
    pub top: Option<String>,
    pub simulation_summary: Option<Value>,
    pub clear_simulation: bool,
    pub label: Option<String>,
    /// { new name: old name } of files renamed in the editor since the last save, for those that were edited as well.
    pub renamed: BTreeMap<String, String>,
    /// The person chose these files over what is stored, so that is kept as a version.
    pub keep_replaced: bool,
}

#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SaveMode {
    Save,
    Autosave,
    Overwrite,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RunFile {
    Log,
    Wave,
    Inputs,
    /// What synthesis wrote: the netlist, and the two the gate diagram traces it with.
    Netlist,
}
impl RunFile {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Log => "run.log",
            Self::Wave => "wave.vcd.gz",
            Self::Inputs => "inputs.json.gz",
            Self::Netlist => "netlist.json.gz",
        }
    }
    fn column(self) -> &'static str {
        match self {
            Self::Log => "log_path",
            Self::Wave => "wave_path",
            Self::Inputs => "inputs_path",
            Self::Netlist => "netlist_path",
        }
    }
    fn max(self) -> usize {
        match self {
            Self::Log => MAX_LOG_BYTES,
            Self::Wave => 32 * 1024 * 1024,
            Self::Inputs => 1024 * 1024,
            Self::Netlist => 16 * 1024 * 1024,
        }
    }
}

/// Every column the shared history reads, so a missing value is null and not absent.
const RUN_COLUMNS: [&str; 39] = [
    "design_revision", "kind", "engine", "engine_version", "status", "verdict", "top_module", "exit_code", "duration_ms", "errors", "warnings", "summary",
    "config", "files_sha256", "log_bytes", "testbench", "wave_bytes", "git_repo", "git_branch", "git_commit", "git_dirty", "started_at", "finished_at",
    "config_name", "design_top", "design_sha256", "testbench_sha256", "sim_state", "functional_status", "stages", "environment", "rerun_of", "inputs_bytes",
    "log_path", "wave_path", "inputs_path", "netlist_path",
    // Which state of the project's files it ran on, wherever that state is kept (docs/CHIP_LAB_SYNC.md).
    "tree_sha256",
    // Only on this Mac: what the execution manager measured (engine.rs).
    "execution",
];

impl Store {
    pub fn open(root: &Path) -> Result<Self> {
        fs::create_dir_all(root.join("projects")).map_err(io)?;
        let file = root.join("chip-lab.sqlite3");
        let opened = db::open(&file, &root.join("backups"), &schema::STEPS)?;
        let s = Self { db: opened.db, root: root.to_path_buf(), note: std::cell::Cell::new(None) };
        if let Some(note) = opened.recovered {
            let found = s.take_in_unlisted()?;
            s.note.set(Some(if found > 0 { format!("{note} {found} project(s) made since then were found by their files.") } else { note }));
        }
        s.tidy()?;
        s.check_queue()?;
        s.sweep_runs()?;
        if let Err(e) = db::copy_daily(&s.db, &file, &root.join("backups")) {
            log::warn!("{e}");
        }
        Ok(s)
    }

    /// Forgets texts that nothing names any more, and what an interrupted import left behind.
    pub(crate) fn tidy(&self) -> Result<()> {
        let _ = fs::remove_dir_all(self.root.join("importing"));
        let ago = |days| stamp(Utc::now() - Duration::days(days));
        self.db.execute("delete from downloads where at < ?", [ago(DOWNLOAD_DAYS)]).map_err(sql)?;
        self.db.execute("delete from deleted_files where deleted_at < ?", [ago(crate::sync::RECOVERY_DAYS)]).map_err(sql)?;
        self.db
            .execute_batch(
                "delete from texts where sha256 not in (
                   select j.value from projects, json_each(projects.files) j union select j.value from versions, json_each(versions.files) j
                   union select sha256 from file_revisions where sha256 is not null
                   union select mine_sha256 from conflicts where mine_sha256 is not null union select other_sha256 from conflicts where other_sha256 is not null
                   union select base_sha256 from conflicts where base_sha256 is not null union select merged_sha256 from conflicts where merged_sha256 is not null
                   union select local_sha256 from sync_files union select sha256 from sync_uploads union select local_sha256 from downloads union select sha256 from deleted_files
                   union select payload from sync_operations where payload is not null and finished_at is null
                   union select j.value ->> 'local_sha256' from sync_state s, json_each(s.there_files) j where s.there_files is not null
                   union select j.value from snapshots, json_each(snapshots.files) j)",
            )
            .map_err(sql)
    }

    /// Projects whose folder is here but whose record isn't: after going back to an older backup.
    fn take_in_unlisted(&self) -> Result<usize> {
        let mut n = 0;
        for entry in fs::read_dir(self.root.join("projects")).map_err(io)?.flatten() {
            let Ok(id) = checked_id(&entry.file_name().to_string_lossy()) else { continue };
            let Some(about) = fs::read(entry.path().join("project.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else { continue };
            if self.find(&id)?.is_some() {
                continue;
            }
            let text = |k: &str| about[k].as_str().map(str::to_owned);
            let at = now();
            let p = Project {
                id,
                name: text("name").and_then(|n| checked_name(&n).ok()).unwrap_or_else(|| "Recovered project".into()),
                description: text("description").unwrap_or_default(),
                language: text("language").unwrap_or_else(|| "verilog".into()),
                names: Names::new(),
                files: Files::new(),
                top_module: text("top_module"),
                template_id: None,
                simulation_summary: None,
                origin: text("origin").unwrap_or_else(|| "chip-lab".into()),
                revision: 1,
                version_number: 0,
                created_at: text("created_at").unwrap_or_else(|| at.clone()),
                updated_at: at,
                deleted_at: None,
                opened_at: None,
                folder: text("folder"),
                only: serde_json::from_value(about["only"].clone()).ok(),
                pinned_at: None,
                archived_at: None,
                bookmark: None,
            };
            // The files are taken in by `current` when the project is opened.
            match self.write(&p, Source::Outside) {
                Ok(()) => n += 1,
                Err(e) => log::warn!("a project couldn't be taken in: {e}"),
            }
        }
        Ok(n)
    }

    /// How many projects a folder's records hold, the trash included, without opening them for use.
    pub fn count_in(root: &Path) -> i64 {
        let flags = rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY;
        Connection::open_with_flags(root.join("chip-lab.sqlite3"), flags).and_then(|db| db.query_row("select count(*) from projects", [], |r| r.get(0))).unwrap_or(0)
    }

    /// Moves every project of `from` here: records, versions, runs and files. Each project is copied into these records
    /// before it leaves the others, so an interruption can leave one in both places but never in neither.
    pub fn take_all(&self, from: &Store) -> Result<usize> {
        let ids: Vec<String> = {
            let mut q = from.db.prepare("select id from projects").map_err(sql)?;
            let rows = q.query_map([], |r| r.get(0)).map_err(sql)?;
            rows.collect::<rusqlite::Result<_>>().map_err(sql)?
        };
        let here: i64 = self.db.query_row("select count(*) from projects", [], |r| r.get(0)).map_err(sql)?;
        if here + ids.len() as i64 > MAX_PROJECTS {
            return Err("Together that is more than 200 designs, the most an account can keep. Delete some first.".into());
        }
        self.db.execute("attach database ? as other", [from.root.join("chip-lab.sqlite3").to_str()]).map_err(sql)?;
        let moved = ids.iter().try_for_each(|id| {
            // Takes in changes made outside the app first, so the copied record matches the files.
            from.current(id).or_else(|e| if from.find(id)?.is_some_and(|p| p.folder.is_some()) { Ok(None) } else { Err(e) })?;
            let id = &checked_id(id)?;
            let mut copy = "insert or ignore into main.texts select * from other.texts;".to_owned();
            for (table, column) in [("projects", "id"), ("versions", "project_id"), ("runs", "project_id"), ("project_config", "project_id"), ("project_files", "project_id"), ("editor_tabs", "project_id"), ("recent_files", "project_id"), ("snapshots", "project_id")] {
                copy += &format!("insert or ignore into main.{table} select * from other.{table} where {column} = '{id}';");
            }
            // Their row numbers mean nothing here, so each gets a new one.
            for (table, columns) in [("file_revisions", "project_id, path, revision, change, previous_path, sha256, source, git_commit, created_at"), ("project_history", "project_id, event, detail, created_at"), ("conflicts", "project_id, path, other, mine_sha256, other_sha256, found_at, settled_at, kept"), ("deleted_files", "project_id, path, sha256, bytes, source, deleted_at, restored_at")] {
                copy += &format!("insert into main.{table} ({columns}) select {columns} from other.{table} where project_id = '{id}' order by id;");
            }
            db::atomic(&self.db, || self.db.execute_batch(&copy).map_err(sql))?;
            if from.project_dir(id).exists() && !self.project_dir(id).exists() {
                fs::rename(from.project_dir(id), self.project_dir(id)).map_err(io)?;
            }
            from.db.execute("delete from projects where id = ?", [id]).map(|_| ()).map_err(sql)
        });
        self.db.execute("detach database other", []).map_err(sql)?;
        self.tidy()?;
        moved.map(|()| ids.len())
    }

    // ------------------------------------------------------------------------------------------------ projects

    pub(crate) fn project_dir(&self, id: &str) -> PathBuf {
        self.root.join("projects").join(id)
    }
    pub(crate) fn source_dir(&self, p: &Project) -> PathBuf {
        p.folder.as_ref().map_or_else(|| self.project_dir(&p.id).join("files"), PathBuf::from)
    }
    pub(crate) fn find(&self, id: &str) -> Result<Option<Project>> {
        let id = checked_id(id)?;
        self.db.query_row(&format!("select {PROJECT_COLUMNS} from projects where id = ?"), [id], Project::read).optional().map_err(sql)
    }

    pub(crate) fn texts(&self, names: &Names) -> Result<Files> {
        let mut q = self.db.prepare_cached("select text from texts where sha256 = ?").map_err(sql)?;
        names.iter().map(|(p, sha)| Ok((p.clone(), q.query_row([sha], |r| r.get(0)).map_err(sql)?))).collect()
    }
    /// The project, after taking in any change made to its files by another program. Such a change is a new revision, so
    /// an editor still holding the older text is told about it instead of replacing it.
    pub(crate) fn current(&self, id: &str) -> Result<Option<Project>> {
        self.refreshed(id, Source::Outside)
    }
    pub(crate) fn refreshed(&self, id: &str, source: Source) -> Result<Option<Project>> {
        let Some(mut p) = self.find(id)? else { return Ok(None) };
        self.follow(&mut p)?;
        let dir = self.source_dir(&p);
        if p.folder.is_none() && !dir.is_dir() {
            p.files = self.texts(&p.names)?;
            fs::create_dir_all(&dir).map_err(io)?;
            if !p.files.is_empty() {
                folder::apply(&dir, &Files::new(), &p.files)?;
            }
            return Ok(Some(p));
        }
        let on_disk = folder::scan(&dir, &Look { only: p.only.as_deref(), known: Some(&p.names), skip_output: p.folder.is_some() })?.files;
        if p.only.is_some() && on_disk.is_empty() && !p.names.is_empty() {
            return Err(format!("{} can't be found in {}. If it was moved or renamed, open it again from its new place.", p.names.keys().next().cloned().unwrap_or_default(), dir.display()));
        }
        let names = names_of(&on_disk);
        if names == p.names {
            p.files = on_disk;
            return Ok(Some(p));
        }
        db::atomic(&self.db, || {
            p.files = self.texts(&p.names)?;
            if !p.files.is_empty() {
                self.keep_if_unsaved(&p, "Kept before a change made outside Chip Lab")?;
            }
            p = self.find(id)?.ok_or("The project is gone.")?;
            p.files = on_disk;
            p.revision += 1;
            p.updated_at = now();
            self.write(&p, source)?;
            p.names = names;
            Ok(Some(p))
        })
    }

    /// A folder that was moved or renamed is found again through its bookmark.
    fn follow(&self, p: &mut Project) -> Result<()> {
        let Some(old) = p.folder.clone() else { return Ok(()) };
        if Path::new(&old).is_dir() {
            return Ok(());
        }
        if let Some(found) = p.bookmark.as_deref().and_then(bookmark::folder) {
            let new = found.canonicalize().map_err(io)?;
            self.set_folder(p, &new)?;
            self.log(&p.id, "moved", &format!("{old} is now {}", new.display()))?;
        }
        Ok(())
    }

    pub(crate) fn set_folder(&self, p: &mut Project, folder: &Path) -> Result<()> {
        p.folder = Some(folder.to_str().ok_or("That folder's name can't be used.")?.to_owned());
        p.bookmark = bookmark::make(folder);
        self.db
            .execute("update projects set folder = ?, bookmark = ? where id = ?", params![p.folder, p.bookmark, p.id])
            .map_err(|e| if e.sqlite_error_code() == Some(rusqlite::ErrorCode::ConstraintViolation) { "Another project already uses that folder.".to_owned() } else { sql(e) })?;
        self.describe(p)
    }

    /// Adds a version of what is stored now, unless the newest version already holds the same files.
    pub(crate) fn keep_if_unsaved(&self, p: &Project, label: &str) -> Result<()> {
        let latest: Option<String> = self
            .db
            .query_row("select files from versions where project_id = ? order by version_number desc limit 1", [&p.id], |r| r.get(0))
            .optional()
            .map_err(sql)?;
        if latest.is_none_or(|f| serde_json::from_str::<Names>(&f).unwrap_or_default() != names_of(&p.files)) {
            let n = self.next_version(&p.id)?;
            self.add_version(p, n, "autosave", Some(label))?;
            self.db.execute("update projects set version_number = ? where id = ?", params![n, p.id]).map_err(sql)?;
        }
        Ok(())
    }

    pub(crate) fn keep_texts(&self, files: &Files) -> Result<Names> {
        let mut q = self.db.prepare_cached("insert or ignore into texts values (?, ?)").map_err(sql)?;
        files
            .iter()
            .map(|(p, t)| {
                let sha = sha256(t.as_bytes());
                q.execute(params![sha, t]).map_err(sql)?;
                Ok((p.clone(), sha))
            })
            .collect()
    }

    /// Stores the project as it is now, with what changed in each file since it was last stored.
    pub(crate) fn write(&self, p: &Project, source: Source) -> Result<()> {
        db::atomic(&self.db, || {
            let before = self.find(&p.id)?.map(|b| b.names).unwrap_or_default();
            let names = self.keep_texts(&p.files)?;
            self.db
                .execute(
                    "insert into projects (id, name, description, language, files, top_module, template_id, simulation_summary, origin, revision, version_number, created_at, updated_at, deleted_at, opened_at, folder, only_files, pinned_at, archived_at, bookmark)
                     values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)
                     on conflict (id) do update set name = ?2, description = ?3, files = ?5, top_module = ?6, simulation_summary = ?8, revision = ?10,
                       version_number = ?11, updated_at = ?13, deleted_at = ?14, opened_at = ?15, only_files = ?17",
                    params![
                        p.id, p.name, p.description, p.language, json!(names).to_string(), p.top_module, p.template_id, p.simulation_summary, p.origin, p.revision,
                        p.version_number, p.created_at, p.updated_at, p.deleted_at, p.opened_at, p.folder, p.only.as_ref().map(|o| json!(o).to_string()), p.pinned_at,
                        p.archived_at, p.bookmark
                    ],
                )
                .map_err(sql)?;
            self.record_changes(p, &before, &names, source)?;
            self.db.execute("insert or replace into snapshots values (?, ?, ?)", params![p.id, p.revision, json!(names).to_string()]).map_err(sql)?;
            self.db.execute("delete from snapshots where project_id = ? and revision <= ?", params![p.id, p.revision - MAX_SNAPSHOTS]).map(|_| ()).map_err(sql)
        })?;
        self.describe(p)
    }

    /// Who the project is, beside its files: enough to list it again if the records are lost. Never inside the person's folder.
    fn describe(&self, p: &Project) -> Result<()> {
        let about = json!({
            "format": 1, "id": p.id, "name": p.name, "description": p.description, "language": p.language, "top_module": p.top_module,
            "origin": p.origin, "folder": p.folder, "only": p.only, "created_at": p.created_at,
        });
        let text = serde_json::to_vec_pretty(&about).map_err(|e| e.to_string())?;
        let dir = self.project_dir(&p.id);
        let file = dir.join("project.json");
        if fs::read(&file).is_ok_and(|old| old == text) {
            return Ok(());
        }
        fs::create_dir_all(&dir).map_err(io)?;
        let new = dir.join("project.json.new");
        fs::write(&new, text).map_err(io)?;
        fs::rename(&new, file).map_err(io)
    }

    fn record_changes(&self, p: &Project, before: &Names, after: &Names, source: Source) -> Result<()> {
        let at = now();
        let mut gone: Vec<(&String, &String)> = before.iter().filter(|(path, _)| !after.contains_key(*path)).collect();
        let linked: bool = self.db.query_row("select exists (select 1 from sync_state where project_id = ?)", [&p.id], |r| r.get(0)).map_err(sql)?;
        let note = |path: &str, change: &str, previous: Option<&String>, sha: Option<&String>| -> Result<()> {
            // Autosaves of one stretch of typing are one change, not hundreds.
            let last: Option<(i64, String, String, String, Option<String>)> = self
                .db
                .query_row("select id, change, source, created_at, git_commit from file_revisions where project_id = ? and path = ? order by id desc limit 1", params![p.id, path], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
                .optional()
                .map_err(sql)?;
            if let Some((id, _, _, _, None)) = last.filter(|(_, c, s, t, _)| change == "modified" && c == change && source == Source::App && s == "app" && *t > stamp(Utc::now() - Duration::minutes(2))) {
                self.db.execute("update file_revisions set sha256 = ?, revision = ? where id = ?", params![sha, p.revision, id]).map_err(sql)?;
            } else {
                self.db
                    .execute(
                        "insert into file_revisions (project_id, path, revision, change, previous_path, sha256, source, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)",
                        params![p.id, path, p.revision, change, previous, sha, source.word(), at],
                    )
                    .map_err(sql)?;
            }
            self.db
                .execute(
                    "delete from file_revisions where project_id = ?1 and path = ?2 and id <= (select id from file_revisions where project_id = ?1 and path = ?2 order by id desc limit 1 offset ?3)",
                    params![p.id, path, MAX_FILE_REVISIONS],
                )
                .map_err(sql)?;
            Ok(())
        };
        for (path, sha) in after {
            let change = match before.get(path) {
                Some(old) if old == sha => continue,
                Some(_) => note(path, "modified", None, Some(sha)),
                // The same text under another name: the file was moved or renamed.
                None => match gone.iter().position(|(_, old)| *old == sha) {
                    Some(i) => {
                        let (old, _) = gone.remove(i);
                        if linked && source != Source::Cloud {
                            self.note_rename(&p.id, old, path)?;
                        }
                        note(path, "renamed", Some(old), Some(sha))
                    }
                    None => note(path, "added", None, Some(sha)),
                },
            };
            change?;
            if !before.contains_key(path) {
                // Back by itself, or by the person's own hand.
                self.db.execute("update deleted_files set restored_at = ? where project_id = ? and path = ? and sha256 = ? and restored_at is null", params![at, p.id, path, sha]).map_err(sql)?;
            }
            self.db
                .execute(
                    "insert into project_files values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) on conflict (project_id, path) do update set bytes = ?5, sha256 = ?6, revision = ?7, modified_at = ?8",
                    params![p.id, path, folder::language_of(path), folder::role_of(path), p.files.get(path).map_or(0, String::len) as i64, sha, p.revision, at],
                )
                .map_err(sql)?;
        }
        for (path, sha) in gone {
            note(path, "deleted", None, None)?;
            self.note_deleted(&p.id, path, sha, source)?;
        }
        for path in before.keys().filter(|path| !after.contains_key(*path)) {
            for table in ["project_files", "recent_files"] {
                self.db.execute(&format!("delete from {table} where project_id = ? and path = ?"), params![p.id, path]).map_err(sql)?;
            }
        }
        self.db
            .execute(
                "insert into project_config values (?1, ?2, ?3, ?4, ?5) on conflict (project_id) do update set top_module = ?3, settings = ?4, updated_at = ?5 where top_module is not ?3 or settings <> ?4",
                params![p.id, p.language, p.top_module, p.files.get(folder::PROJECT_FILE).map_or("{}", String::as_str), at],
            )
            .map_err(sql)?;
        // What came from the account is queued by whoever took it in, once it is known what that leaves (sync/records.rs).
        if linked && source != Source::Cloud {
            self.requeue(&p.id)?;
            if source == Source::Outside {
                self.hold_deletions(&p.id, before.len())?;
            }
        }
        Ok(())
    }

    pub fn list(&self, trash: bool) -> Result<Vec<Value>> {
        let (filter, order) = if trash { ("not null", "deleted_at") } else { ("null", "updated_at") };
        let mut q = self.db.prepare(&format!("select {PROJECT_COLUMNS} from projects where deleted_at is {filter} order by {order} desc limit 200")).map_err(sql)?;
        let rows = q.query_map([], Project::read).map_err(sql)?;
        rows.map(|p| p.map(|p| p.json(false)).map_err(sql)).collect()
    }

    pub fn get(&self, id: &str) -> Result<Option<Value>> {
        let Some(p) = self.current(id)? else { return Ok(None) };
        self.db.execute("update projects set opened_at = ? where id = ?", params![now(), p.id]).map_err(sql)?;
        let mut v = p.json(true);
        v["tabs"] = self.tabs(&p.id)?;
        Ok(Some(v))
    }

    pub fn revision(&self, id: &str) -> Result<Option<i64>> {
        Ok(self.current(id)?.map(|p| p.revision))
    }

    pub(crate) fn room_for_one_more(&self) -> Result<()> {
        let n: i64 = self.db.query_row("select count(*) from projects", [], |r| r.get(0)).map_err(sql)?;
        if n >= MAX_PROJECTS {
            return Err("You can keep up to 200 designs. Delete one first.".into());
        }
        Ok(())
    }

    fn add(&self, new: NewProject, folder: Option<(PathBuf, Option<Vec<String>>)>, reason: &str, label: Option<&str>) -> Result<String> {
        self.room_for_one_more()?;
        if !["verilog", "systemverilog", "vhdl"].contains(&new.language.as_str()) {
            return Err("That isn't a language Chip Lab knows.".into());
        }
        folder::check_files(&new.files)?;
        let at = now();
        let (folder, only) = match folder {
            Some((f, only)) => (Some(f.to_str().ok_or("That folder's name can't be used.")?.to_owned()), only),
            None => (None, None),
        };
        let p = Project {
            id: Uuid::new_v4().to_string(),
            name: checked_name(&new.name)?,
            description: cut(&new.description, 2000),
            language: new.language,
            names: Names::new(),
            files: new.files,
            top_module: new.top.map(|t| cut(&t, 128)),
            template_id: new.template_id.map(|t| cut(&t, 80)),
            simulation_summary: new.simulation_summary.filter(|s| !s.is_null()).map(|s| s.to_string()),
            origin: if folder.is_some() { "folder" } else { "chip-lab" }.into(),
            revision: 1,
            version_number: 1,
            created_at: at.clone(),
            updated_at: at,
            deleted_at: None,
            opened_at: None,
            bookmark: folder.as_deref().and_then(|f| bookmark::make(Path::new(f))),
            folder,
            only,
            pinned_at: None,
            archived_at: None,
        };
        if p.folder.is_none() {
            let dir = self.source_dir(&p);
            fs::create_dir_all(&dir).map_err(io)?;
            folder::apply(&dir, &Files::new(), &p.files)?;
        }
        let source = if p.folder.is_some() { Source::Import } else { Source::App };
        db::atomic(&self.db, || {
            self.write(&p, source)?;
            self.add_version(&p, 1, reason, label)?;
            self.log(&p.id, if p.folder.is_some() { "opened-in-place" } else { reason }, p.folder.as_deref().or(label).unwrap_or_default())
        })?;
        Ok(p.id)
    }

    pub fn create(&self, new: NewProject) -> Result<String> {
        self.add(new, None, "created", None)
    }

    /// Makes a project of files that are already in the app's own folder (an import): they are moved into place.
    pub(crate) fn adopt(&self, filled: &Path, name: &str, description: &str, language: &str, top: Option<String>, label: &str) -> Result<String> {
        self.room_for_one_more()?;
        let files = folder::scan(filled, &Look::default())?.files;
        folder::check_files(&files)?;
        let at = now();
        let p = Project {
            id: Uuid::new_v4().to_string(),
            name: checked_name(name)?,
            description: cut(description, 2000),
            language: language.into(),
            names: Names::new(),
            files,
            top_module: top.map(|t| cut(&t, 128)),
            template_id: None,
            simulation_summary: None,
            origin: "import".into(),
            revision: 1,
            version_number: 1,
            created_at: at.clone(),
            updated_at: at,
            deleted_at: None,
            opened_at: None,
            folder: None,
            only: None,
            pinned_at: None,
            archived_at: None,
            bookmark: None,
        };
        let dir = self.project_dir(&p.id);
        fs::create_dir_all(&dir).map_err(io)?;
        fs::rename(filled, dir.join("files")).map_err(io)?;
        db::atomic(&self.db, || {
            self.write(&p, Source::Import)?;
            self.add_version(&p, 1, "created", Some(label))?;
            self.log(&p.id, "imported", label)
        })
        .inspect_err(|_| drop(fs::remove_dir_all(&dir)))?;
        Ok(p.id)
    }

    /// Opens a folder (or single files in it) where it is: saving writes to those files. The same choice again opens the
    /// same project.
    pub fn open_folder(&self, folder: &Path, only: Option<Vec<String>>) -> Result<(String, Vec<String>)> {
        let folder = folder.canonicalize().map_err(io)?;
        self.not_our_own(&folder)?;
        let only_json = only.as_ref().map(|o| json!(o).to_string());
        let known: Option<String> = self
            .db
            .query_row("select id from projects where folder = ? and only_files is ? limit 1", params![folder.to_str(), only_json], |r| r.get(0))
            .optional()
            .map_err(sql)?;
        if let Some(id) = known {
            self.db.execute("update projects set deleted_at = null, archived_at = null where id = ?", [&id]).map_err(sql)?;
            self.requeue(&id)?;
            return Ok((id, vec![]));
        }
        let scan = folder::scan(&folder, &Look { only: only.as_deref(), known: None, skip_output: true })?;
        if scan.files.is_empty() {
            return Err(format!("There is nothing Chip Lab can open there. It opens: {}.", folder::EXTENSIONS.map(|e| format!(".{e}")).join(", ")));
        }
        let language = folder::language_for(scan.files.keys());
        let name = match only.as_deref() {
            Some([one]) => one.clone(),
            _ => folder.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "Folder".into()),
        };
        let new = NewProject { name: cut(&name, 120), language: language.into(), description: String::new(), files: scan.files, top: None, template_id: None, simulation_summary: None };
        Ok((self.add(new, Some((folder, only)), "created", None)?, scan.skipped))
    }

    pub fn save(&self, id: &str, expected: i64, mode: SaveMode, patch: Patch) -> Result<Value> {
        let Some(before) = self.current(id)? else { return Ok(json!({ "status": "not_found" })) };
        if let Some(f) = &patch.files {
            folder::check_files(f)?;
        }
        let stale = before.revision != expected;
        if stale && mode != SaveMode::Overwrite {
            if let Some(mine) = &patch.files {
                self.found_conflicts(&before, mine)?;
            }
            return Ok(before.state("conflict"));
        }
        let replaced = stale || patch.keep_replaced;
        if replaced {
            let n = self.next_version(&before.id)?;
            self.add_version(&before, n, "before-overwrite", Some("Kept before \"keep my version\""))?;
        }
        self.settle_conflicts(&before.id, if replaced { "mine" } else { "other" })?;
        let mut p = before.clone();
        if let Some(files) = patch.files {
            // A file about to leave the disk stays in the history.
            if before.files.keys().any(|f| !files.contains_key(f)) {
                self.keep_if_unsaved(&before, "Kept before files were removed")?;
            }
            folder::apply(&self.source_dir(&p), &before.files, &files)?;
            if p.only.is_some() {
                p.only = Some(files.keys().cloned().collect());
            }
            p.files = files;
        }
        if let Some(n) = patch.name.filter(|n| !n.trim().is_empty()) {
            p.name = checked_name(&n)?;
        }
        if let Some(d) = patch.description {
            p.description = cut(&d, 2000);
        }
        if let Some(t) = patch.top {
            p.top_module = Some(cut(&t, 128));
        }
        if patch.clear_simulation {
            p.simulation_summary = None;
        } else if let Some(s) = patch.simulation_summary {
            p.simulation_summary = Some(s.to_string());
        }
        let last: Option<String> = self.db.query_row("select max(created_at) from versions where project_id = ?", [&p.id], |r| r.get(0)).map_err(sql)?;
        let version = mode != SaveMode::Autosave || last.is_none_or(|t| t < stamp(Utc::now() - Duration::minutes(10)));
        p.version_number = self.db.query_row("select version_number from projects where id = ?", [&p.id], |r| r.get(0)).map_err(sql)?;
        if version {
            p.version_number = self.next_version(&p.id)?;
        }
        p.revision += 1;
        p.updated_at = now();
        db::atomic(&self.db, || {
            for (new, old) in &patch.renamed {
                // Also when the same save put another file under the old name; a rename without an edit is noted by write.
                if p.files.contains_key(new) && before.files.contains_key(old) && !before.files.contains_key(new) && p.files.get(new) != before.files.get(old) && self.is_linked(&p.id)? {
                    self.note_rename(&p.id, old, new)?;
                }
            }
            self.write(&p, Source::App)?;
            if version {
                self.add_version(&p, p.version_number, if mode == SaveMode::Autosave { "autosave" } else { "save" }, patch.label.as_deref())?;
            }
            Ok::<_, String>(())
        })?;
        let mut out = p.state("saved");
        out["version_created"] = json!(version);
        Ok(out)
    }

    pub fn rename(&self, id: &str, name: &str, description: Option<String>) -> Result<Value> {
        let name = checked_name(name)?;
        let Some(mut p) = self.current(id)? else { return Ok(json!({ "status": "not_found" })) };
        let old = std::mem::replace(&mut p.name, name);
        if let Some(d) = description {
            p.description = cut(&d, 2000);
        }
        p.revision += 1;
        p.updated_at = now();
        self.write(&p, Source::App)?;
        if old != p.name {
            self.log(&p.id, "renamed", &old)?;
        }
        let mut out = p.state("saved");
        out["name"] = json!(p.name);
        Ok(out)
    }

    /// A copy kept with Chip Lab's own projects, whatever folder the original is in.
    pub fn duplicate(&self, id: &str) -> Result<Option<String>> {
        let Some(p) = self.current(id)? else { return Ok(None) };
        let copy = NewProject {
            name: cut(&format!("Copy of {}", p.name), 120),
            language: p.language,
            description: p.description,
            files: p.files,
            top: p.top_module,
            template_id: p.template_id,
            simulation_summary: p.simulation_summary.and_then(|s| serde_json::from_str(&s).ok()),
        };
        self.add(copy, None, "duplicate", Some(&format!("Duplicated from \"{}\"", p.name))).map(Some)
    }

    pub fn trash(&self, id: &str, trash: bool) -> Result<()> {
        let at = trash.then(now);
        let id = checked_id(id)?;
        db::atomic(&self.db, || {
            if self.db.execute("update projects set deleted_at = ? where id = ?", params![at, id]).map_err(sql)? == 0 {
                return Err("That project isn't here any more.".into());
            }
            self.requeue(&id)?;
            self.log(&id, if trash { "to-trash" } else { "from-trash" }, "")
        })
    }

    /// Deletes a trashed project's records and Chip Lab's own copy of its files. A folder the person opened is left alone.
    pub fn purge(&self, id: &str, confirm: &str) -> Result<()> {
        let p = self.find(id)?.ok_or("That project isn't here any more.")?;
        if p.deleted_at.is_none() {
            return Err("Move the project to the trash before deleting it forever.".into());
        }
        if confirm.trim() != p.name.trim() {
            return Err("Type the project's name to confirm.".into());
        }
        self.db.execute("delete from projects where id = ?", [&p.id]).map_err(sql)?;
        match fs::remove_dir_all(self.project_dir(&p.id)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(io(e)),
            _ => Ok(()),
        }
    }

    /// Where the project's files are, to show in Finder.
    pub fn location(&self, id: &str) -> Result<PathBuf> {
        let p = self.find(id)?.ok_or("That project isn't here any more.")?;
        let dir = self.source_dir(&p);
        Ok(match p.only.as_deref() {
            Some([first, ..]) => dir.join(first),
            _ => dir,
        })
    }

    // ------------------------------------------------------------------------------------------------ versions

    pub(crate) fn next_version(&self, id: &str) -> Result<i64> {
        self.db
            .query_row("select max(coalesce((select max(version_number) from versions where project_id = ?1), 0), (select version_number from projects where id = ?1)) + 1", [id], |r| r.get(0))
            .map_err(sql)
    }

    pub(crate) fn add_version(&self, p: &Project, n: i64, reason: &str, label: Option<&str>) -> Result<()> {
        self.db
            .execute(
                "insert into versions values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    Uuid::new_v4().to_string(), p.id, n, reason, label.map(|l| cut(l, 120)), p.name, p.description, json!(self.keep_texts(&p.files)?).to_string(),
                    p.top_module, p.template_id, p.simulation_summary, p.revision, now()
                ],
            )
            .map_err(sql)?;
        self.db.execute("delete from versions where project_id = ? and version_number <= ?", params![p.id, n - MAX_VERSIONS]).map_err(sql)?;
        Ok(())
    }

    fn version_json(r: &Row) -> rusqlite::Result<Value> {
        Ok(json!({
            "id": r.get::<_, String>("id")?, "design_id": r.get::<_, String>("project_id")?, "user_id": "local",
            "version_number": r.get::<_, i64>("version_number")?, "reason": r.get::<_, String>("reason")?, "label": r.get::<_, Option<String>>("label")?,
            "name": r.get::<_, String>("name")?, "description": r.get::<_, String>("description")?, "top_module": r.get::<_, Option<String>>("top_module")?,
            "template_id": r.get::<_, Option<String>>("template_id")?, "design_revision": r.get::<_, i64>("project_revision")?,
            "created_at": r.get::<_, String>("created_at")?,
        }))
    }

    pub fn versions(&self, id: &str) -> Result<Vec<Value>> {
        let mut q = self.db.prepare("select * from versions where project_id = ? order by version_number desc limit 100").map_err(sql)?;
        let rows = q.query_map([checked_id(id)?], Self::version_json).map_err(sql)?;
        rows.map(|r| r.map_err(sql)).collect()
    }

    pub fn version(&self, id: &str) -> Result<Option<Value>> {
        self.db
            .query_row("select * from versions where id = ?", [checked_id(id)?], |r| {
                let mut v = Self::version_json(r)?;
                v["files"] = serde_json::from_str(&r.get::<_, String>("files")?).unwrap_or_default();
                v["simulation_summary"] = r.get::<_, Option<String>>("simulation_summary")?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null);
                Ok(v)
            })
            .optional()
            .map_err(sql)?
            .map(|mut v| {
                let names: Names = serde_json::from_value(v["files"].take()).unwrap_or_default();
                v["files"] = json!(self.texts(&names)?);
                Ok(v)
            })
            .transpose()
    }

    pub fn restore(&self, version: &str, expected: i64) -> Result<Value> {
        let Some(v) = self.version(version)? else { return Ok(json!({ "status": "not_found" })) };
        let Some(mut p) = self.current(v["design_id"].as_str().unwrap_or_default())? else { return Ok(json!({ "status": "not_found" })) };
        if p.revision != expected {
            return Ok(p.state("conflict"));
        }
        let number = v["version_number"].as_i64().unwrap_or(0);
        let latest = self.versions(&p.id)?.first().and_then(|l| l["id"].as_str().map(str::to_owned));
        let same = match latest {
            Some(l) => self.version(&l)?.is_some_and(|l| l["files"] == json!(p.files) && l["top_module"] == json!(p.top_module)),
            None => false,
        };
        if !same {
            let n = self.next_version(&p.id)?;
            self.add_version(&p, n, "before-restore", Some(&format!("Kept before restoring version {number}")))?;
        }
        let files: Files = serde_json::from_value(v["files"].clone()).map_err(|e| e.to_string())?;
        folder::apply(&self.source_dir(&p), &p.files, &files)?;
        if p.only.is_some() {
            p.only = Some(files.keys().cloned().collect());
        }
        p.files = files;
        p.top_module = v["top_module"].as_str().map(str::to_owned);
        p.simulation_summary = Some(&v["simulation_summary"]).filter(|s| !s.is_null()).map(|s| s.to_string());
        p.version_number = self.next_version(&p.id)?;
        p.revision += 1;
        p.updated_at = now();
        self.write(&p, Source::Restore)?;
        self.add_version(&p, p.version_number, "restore", Some(&format!("Restored version {number}")))?;
        let mut out = p.state("saved");
        out["version_created"] = json!(true);
        Ok(out)
    }

    // ------------------------------------------------------------------------------------------------ runs

    pub(crate) fn run_dir(&self, project: &str, run: &str) -> Result<PathBuf> {
        Ok(self.project_dir(&checked_id(project)?).join("runs").join(checked_id(run)?))
    }

    /// Keeps one file of a run that is about to be recorded.
    pub fn put_run_file(&self, project: &str, run: &str, kind: RunFile, bytes: &[u8]) -> Result<()> {
        if self.find(project)?.is_none() {
            return Err("That project isn't here any more.".into());
        }
        if bytes.len() > kind.max() {
            return Err("That file is too big to keep.".into());
        }
        let dir = self.run_dir(project, run)?;
        fs::create_dir_all(&dir).map_err(io)?;
        fs::write(dir.join(kind.name()), bytes).map_err(io)
    }

    /// Whether the records can be written: a transaction that changes nothing.
    pub fn can_write(&self) -> Result<()> {
        self.db.execute_batch("begin immediate; rollback").map_err(sql)
    }

    /// Deletes the files of runs that were never recorded: the app ended in the middle. A day old, so none that is being written.
    fn sweep_runs(&self) -> Result<()> {
        let old = |p: &Path| fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age.as_secs() > 86_400);
        for project in fs::read_dir(self.root.join("projects")).map_err(io)?.flatten() {
            for run in fs::read_dir(project.path().join("runs")).into_iter().flatten().flatten() {
                let Ok(id) = checked_id(&run.file_name().to_string_lossy()) else { continue };
                if old(&run.path()) && self.run(&id)?.is_none() {
                    let _ = fs::remove_dir_all(run.path());
                }
            }
        }
        Ok(())
    }

    pub fn record_run(&self, project: &str, run: &str, mut record: Map<String, Value>) -> Result<()> {
        let project = self.find(project)?.ok_or("No such design")?.id;
        let run = checked_id(run)?;
        let dir = self.run_dir(&project, &run)?;
        let list = |v: Option<Value>, max: usize| v.filter(|v| v.as_array().is_some_and(|a| a.len() <= max)).unwrap_or_else(|| json!([]));
        let assertions = list(record.remove("assertions"), 500);
        let coverage = list(record.remove("coverage"), 8);
        let at = now();
        let mut row = Map::new();
        for c in RUN_COLUMNS {
            row.insert(c.into(), record.remove(c).unwrap_or(Value::Null));
        }
        if let Some(g) = self.find(&project)?.and_then(|p| git::stamp(&self.source_dir(&p))) {
            for (k, v) in [("git_branch", json!(g.branch)), ("git_commit", json!(g.commit)), ("git_dirty", json!(g.dirty))] {
                row.insert(k.into(), v);
            }
        }
        let path = |k: RunFile| dir.join(k.name()).is_file().then(|| format!("{project}/{run}"));
        let (log, wave, inputs, netlist) = (path(RunFile::Log), path(RunFile::Wave), path(RunFile::Inputs), path(RunFile::Netlist));
        for (k, p) in [("log_path", &log), ("wave_path", &wave), ("inputs_path", &inputs), ("netlist_path", &netlist)] {
            row.insert(k.into(), json!(p));
        }
        row.insert("id".into(), json!(run));
        row.insert("design_id".into(), json!(project));
        row.insert("created_at".into(), json!(at));
        let row = Value::Object(row).to_string();
        if row.len() + assertions.to_string().len() + coverage.to_string().len() > 2_000_000 {
            return Err("That run record isn't valid".into());
        }
        self.db
            .execute("insert into runs values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", params![run, project, at, row, assertions.to_string(), coverage.to_string(), log, wave, inputs, netlist])
            .map_err(sql)?;
        self.want_sent_by_rule(&project, &run)?;
        for old in self.run_ids(&project, "wave_path is not null", self.waves_kept(&project)?)? {
            let _ = fs::remove_file(self.run_dir(&project, &old)?.join(RunFile::Wave.name()));
            self.db.execute("update runs set wave_path = null where id = ?", [&old]).map_err(sql)?;
        }
        for old in self.run_ids(&project, "true", MAX_RUNS)? {
            self.delete_run(&old)?;
        }
        Ok(())
    }

    /// The runs after the newest `keep` that meet a fixed condition.
    fn run_ids(&self, project: &str, condition: &'static str, keep: i64) -> Result<Vec<String>> {
        let mut q = self.db.prepare(&format!("select id from runs where project_id = ? and {condition} order by created_at desc, rowid desc limit -1 offset ?")).map_err(sql)?;
        let rows = q.query_map(params![project, keep], |r| r.get(0)).map_err(sql)?;
        rows.map(|r| r.map_err(sql)).collect()
    }

    fn run_json(r: &Row) -> rusqlite::Result<Value> {
        let mut v: Value = serde_json::from_str(&r.get::<_, String>("row")?).unwrap_or_default();
        v["wave_path"] = json!(r.get::<_, Option<String>>("wave_path")?);
        Ok(v)
    }

    /// Newest first: the compiles and simulations, or with `kind` only the runs of that kind ("all" for every one).
    pub fn runs(&self, project: &str, limit: i64, kind: Option<&str>) -> Result<Vec<Value>> {
        const KIND: &str = "json_extract(row, '$.kind')";
        let which = match kind {
            None => format!("{KIND} is not 'synthesize'"),
            Some("all") => "?2 is not null".into(),
            Some(_) => format!("{KIND} = ?2"),
        };
        let mut q = self.db.prepare(&format!("select * from runs where project_id = ?1 and {which} and coalesce(?2, '') is not null order by created_at desc, rowid desc limit ?3")).map_err(sql)?;
        let rows = q.query_map(params![checked_id(project)?, kind, limit.clamp(1, MAX_RUNS)], Self::run_json).map_err(sql)?;
        rows.map(|r| r.map_err(sql)).collect()
    }

    pub fn run(&self, id: &str) -> Result<Option<Value>> {
        self.db.query_row("select * from runs where id = ?", [checked_id(id)?], Self::run_json).optional().map_err(sql)
    }

    pub fn assertions(&self, run: &str) -> Result<Value> {
        let text: Option<String> = self.db.query_row("select assertions from runs where id = ?", [checked_id(run)?], |r| r.get(0)).optional().map_err(sql)?;
        Ok(text.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| json!([])))
    }

    /// One run's coverage with its detail, or every run's numbers for a project.
    pub fn coverage(&self, project: Option<&str>, run: Option<&str>) -> Result<Vec<Value>> {
        let (column, id) = match (project, run) {
            (_, Some(r)) => ("id", checked_id(r)?),
            (Some(p), None) => ("project_id", checked_id(p)?),
            _ => return Err("Name a run or a project.".into()),
        };
        let mut q = self.db.prepare(&format!("select id, created_at, coverage from runs where {column} = ? order by created_at desc, rowid desc")).map_err(sql)?;
        let rows = q.query_map([id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))).map_err(sql)?;
        let mut out = vec![];
        for r in rows {
            let (id, at, text) = r.map_err(sql)?;
            for mut c in serde_json::from_str::<Vec<Value>>(&text).unwrap_or_default() {
                if let Some(o) = c.as_object_mut() {
                    o.insert("run_id".into(), json!(id));
                    o.insert("created_at".into(), json!(at));
                    if run.is_none() {
                        o.remove("items");
                    }
                    out.push(c);
                }
            }
        }
        out.truncate(400);
        Ok(out)
    }

    pub fn read_run_file(&self, run: &str, kind: RunFile) -> Result<Option<Vec<u8>>> {
        let run = checked_id(run)?;
        let found: Option<(String, Option<String>)> = self
            .db
            .query_row(&format!("select project_id, {} from runs where id = ?", kind.column()), [&run], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .map_err(sql)?;
        match found {
            Some((project, Some(_))) => Ok(fs::read(self.run_dir(&project, &run)?.join(kind.name())).ok()),
            _ => Ok(None),
        }
    }

    pub fn delete_run(&self, id: &str) -> Result<()> {
        let id = checked_id(id)?;
        let project: Option<String> = self.db.query_row("select project_id from runs where id = ?", [&id], |r| r.get(0)).optional().map_err(sql)?;
        if let Some(p) = project {
            self.db.execute("delete from runs where id = ?", [&id]).map_err(sql)?;
            let _ = fs::remove_dir_all(self.run_dir(&p, &id)?);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn new(files: &[(&str, &str)]) -> NewProject {
        NewProject {
            name: "Counter".into(),
            language: "verilog".into(),
            description: String::new(),
            files: map(files),
            top: Some("counter".into()),
            template_id: None,
            simulation_summary: None,
        }
    }
    fn map(files: &[(&str, &str)]) -> Files {
        files.iter().map(|(p, t)| (p.to_string(), t.to_string())).collect()
    }
    fn patch(files: &[(&str, &str)]) -> Patch {
        Patch { files: Some(map(files)), ..Patch::default() }
    }
    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(dir.path()).unwrap();
        (dir, s)
    }

    #[test]
    fn saves_versions_and_refuses_an_old_base() {
        let (_d, s) = store();
        let id = s.create(new(&[("a.v", "one")])).unwrap();
        let r = s.save(&id, 1, SaveMode::Save, patch(&[("a.v", "two")])).unwrap();
        assert_eq!((r["status"].as_str(), r["revision"].as_i64(), r["version_number"].as_i64()), (Some("saved"), Some(2), Some(2)));
        let old = s.save(&id, 1, SaveMode::Autosave, patch(&[("a.v", "stale")])).unwrap();
        assert_eq!(old["status"], "conflict");
        assert_eq!(s.get(&id).unwrap().unwrap()["files"]["a.v"], "two");
        let auto = s.save(&id, 2, SaveMode::Autosave, patch(&[("a.v", "three")])).unwrap();
        assert_eq!((auto["version_created"].as_bool(), auto["version_number"].as_i64()), (Some(false), Some(2)));
        s.save(&id, 1, SaveMode::Overwrite, patch(&[("a.v", "mine")])).unwrap();
        let reasons: Vec<_> = s.versions(&id).unwrap().iter().map(|v| v["reason"].as_str().unwrap().to_owned()).collect();
        assert_eq!(reasons, ["save", "before-overwrite", "save", "created"]);
    }

    #[test]
    fn restores_and_keeps_what_was_there() {
        let (_d, s) = store();
        let id = s.create(new(&[("a.v", "one")])).unwrap();
        s.save(&id, 1, SaveMode::Autosave, patch(&[("a.v", "two"), ("b.v", "new")])).unwrap();
        let first = s.versions(&id).unwrap().pop().unwrap()["id"].as_str().unwrap().to_owned();
        assert_eq!(s.restore(&first, 1).unwrap()["status"], "conflict");
        assert_eq!(s.restore(&first, 2).unwrap()["status"], "saved");
        assert_eq!(s.get(&id).unwrap().unwrap()["files"], json!({ "a.v": "one" }));
        assert!(s.versions(&id).unwrap().iter().any(|v| v["reason"] == "before-restore"));
    }

    #[test]
    fn a_change_made_by_another_program_is_a_new_revision() {
        let (_d, s) = store();
        let work = tempfile::tempdir().unwrap();
        fs::write(work.path().join("a.v"), "one").unwrap();
        let (id, _) = s.open_folder(work.path(), None).unwrap();
        assert_eq!(s.open_folder(work.path(), None).unwrap().0, id, "the same folder is the same project");
        s.save(&id, 1, SaveMode::Autosave, patch(&[("a.v", "app")])).unwrap();
        fs::write(work.path().join("a.v"), "vim").unwrap();
        assert_eq!(s.save(&id, 2, SaveMode::Save, patch(&[("a.v", "mine")])).unwrap()["status"], "conflict");
        assert_eq!(fs::read_to_string(work.path().join("a.v")).unwrap(), "vim");
        let kept: Vec<_> = s.versions(&id).unwrap().iter().map(|v| s.version(v["id"].as_str().unwrap()).unwrap().unwrap()["files"]["a.v"].clone()).collect();
        assert_eq!(kept, [json!("app"), json!("one")], "the text the other program replaced is in the history");
    }

    #[test]
    fn deleting_forever_leaves_an_opened_folder_alone() {
        let (d, s) = store();
        let work = tempfile::tempdir().unwrap();
        fs::write(work.path().join("a.v"), "one").unwrap();
        let (id, _) = s.open_folder(work.path(), None).unwrap();
        let own = s.duplicate(&id).unwrap().unwrap();
        for p in [&id, &own] {
            assert!(s.purge(p, "x").is_err(), "not in the trash");
            s.trash(p, true).unwrap();
        }
        assert!(s.purge(&own, "wrong").is_err());
        let name = s.get(&own).unwrap().unwrap()["name"].as_str().unwrap().to_owned();
        s.purge(&own, &name).unwrap();
        let name = s.get(&id).unwrap().unwrap()["name"].as_str().unwrap().to_owned();
        s.purge(&id, &name).unwrap();
        assert!(work.path().join("a.v").exists());
        assert!(!d.path().join("projects").join(&own).exists());
    }

    #[test]
    fn a_missing_folder_is_an_error_not_an_empty_project() {
        let (_d, s) = store();
        let work = tempfile::tempdir().unwrap();
        fs::write(work.path().join("a.v"), "one").unwrap();
        let (id, _) = s.open_folder(work.path(), None).unwrap();
        drop(work);
        assert!(s.get(&id).unwrap_err().contains("can't be found"));
        assert_eq!(s.list(false).unwrap().len(), 1);
    }

    #[test]
    fn its_own_records_cant_be_opened_as_a_folder() {
        let (d, s) = store();
        assert!(s.open_folder(d.path(), None).is_err());
        assert!(s.open_folder(&d.path().join("projects"), None).is_err());
        for bad in ["../x", "", "a/b", "..", "00000000"] {
            assert!(s.get(bad).is_err());
            assert!(s.run_dir(bad, bad).is_err());
        }
    }

    #[test]
    fn synthesis_runs_are_kept_apart_from_the_others() {
        let (_d, s) = store();
        let id = s.create(new(&[("a.v", "one")])).unwrap();
        let ids: Vec<String> = ["compile", "synthesize", "simulate"]
            .iter()
            .map(|kind| {
                let run = Uuid::new_v4().to_string();
                if *kind == "synthesize" {
                    s.put_run_file(&id, &run, RunFile::Netlist, b"cells").unwrap();
                }
                let record = json!({ "kind": kind, "status": "success", "execution": { "peakMemory": 5 }, "unknown": 1 });
                s.record_run(&id, &run, record.as_object().unwrap().clone()).unwrap();
                run
            })
            .collect();
        let kinds = |k: Option<&str>| s.runs(&id, 10, k).unwrap().iter().map(|r| r["kind"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        assert_eq!(kinds(None), ["simulate", "compile"]);
        assert_eq!(kinds(Some("synthesize")), ["synthesize"]);
        assert_eq!(kinds(Some("all")).len(), 3);
        let row = s.run(&ids[1]).unwrap().unwrap();
        assert_eq!((row["execution"]["peakMemory"].as_i64(), row["unknown"].is_null(), row["netlist_path"].is_null()), (Some(5), true, false));
        assert_eq!(s.read_run_file(&ids[1], RunFile::Netlist).unwrap().unwrap(), b"cells");
        assert_eq!(s.read_run_file(&ids[0], RunFile::Netlist).unwrap(), None);
        let count = |view: &str| s.db.query_row(&format!("select count(*) from {view}"), [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!((count("compile_history"), count("simulation_history"), count("synthesis_history")), (1, 1, 1));
        s.can_write().unwrap();
    }

    #[test]
    fn files_of_a_run_that_was_never_recorded_go_after_a_day() {
        let (d, s) = store();
        let id = s.create(new(&[("a.v", "one")])).unwrap();
        let (kept, fresh, stale) = (Uuid::new_v4().to_string(), Uuid::new_v4().to_string(), Uuid::new_v4().to_string());
        for run in [&kept, &fresh, &stale] {
            s.put_run_file(&id, run, RunFile::Log, b"log").unwrap();
        }
        s.record_run(&id, &kept, Map::new()).unwrap();
        let yesterday = std::time::SystemTime::now() - std::time::Duration::from_secs(90_000);
        for run in [&kept, &stale] {
            fs::File::open(s.run_dir(&id, run).unwrap()).unwrap().set_modified(yesterday).unwrap();
        }
        drop(s);
        let s = Store::open(d.path()).unwrap();
        assert_eq!([&kept, &fresh, &stale].map(|r| s.run_dir(&id, r).unwrap().exists()), [true, true, false]);
    }

    #[test]
    fn keeps_runs_within_their_limits() {
        let (_d, s) = store();
        let id = s.create(new(&[("a.v", "one")])).unwrap();
        let mut first = String::new();
        for i in 0..103 {
            let run = Uuid::new_v4().to_string();
            if i == 0 {
                first = run.clone();
            }
            s.put_run_file(&id, &run, RunFile::Log, b"log").unwrap();
            s.put_run_file(&id, &run, RunFile::Wave, b"wave").unwrap();
            let record = json!({ "kind": "simulate", "log_path": "/etc/passwd", "assertions": [{ "file": "a.v" }], "coverage": [{ "metric": "toggle", "items": [1] }] });
            s.record_run(&id, &run, record.as_object().unwrap().clone()).unwrap();
        }
        let runs = s.runs(&id, 100, None).unwrap();
        assert_eq!(runs.len(), 100);
        assert_eq!(runs.iter().filter(|r| !r["wave_path"].is_null()).count(), 20);
        let last = runs[0]["id"].as_str().unwrap();
        assert_eq!(runs[0]["log_path"], json!(format!("{id}/{last}")), "paths are the app's own");
        assert_eq!(s.read_run_file(last, RunFile::Wave).unwrap().unwrap(), b"wave");
        assert_eq!(s.read_run_file(&first, RunFile::Log).unwrap(), None);
        assert_eq!(s.assertions(last).unwrap()[0]["file"], "a.v");
        assert!(s.coverage(Some(&id), None).unwrap()[0].get("items").is_none());
        assert!(s.coverage(None, Some(last)).unwrap()[0].get("items").is_some());
    }

    #[test]
    fn accounts_are_apart_and_projects_move_whole() {
        let dir = tempfile::tempdir().unwrap();
        let none = Store::open(dir.path()).unwrap();
        let a = Store::open(&dir.path().join("accounts").join("a")).unwrap();
        let b = Store::open(&dir.path().join("accounts").join("b")).unwrap();
        let id = none.create(new(&[("a.v", "one")])).unwrap();
        none.save(&id, 1, SaveMode::Save, patch(&[("a.v", "two")])).unwrap();
        let run = Uuid::new_v4().to_string();
        none.put_run_file(&id, &run, RunFile::Log, b"log").unwrap();
        none.record_run(&id, &run, Map::new()).unwrap();
        assert!(a.get(&id).unwrap().is_none() && a.run(&run).unwrap().is_none());
        assert_eq!(a.save(&id, 2, SaveMode::Overwrite, patch(&[("a.v", "x")])).unwrap()["status"], "not_found");
        for other in [dir.path().to_path_buf(), dir.path().join("accounts"), dir.path().join("accounts/a/projects"), dir.path().join("projects").join(&id)] {
            assert!(b.open_folder(&other, None).is_err(), "{other:?}");
        }

        assert_eq!(a.take_all(&none).unwrap(), 1);
        assert_eq!(a.get(&id).unwrap().unwrap()["files"]["a.v"], "two");
        assert_eq!((a.versions(&id).unwrap().len(), a.read_run_file(&run, RunFile::Log).unwrap().unwrap()), (2, b"log".to_vec()));
        assert_eq!((Store::count_in(dir.path()), Store::count_in(&a.root), Store::count_in(&b.root)), (0, 1, 0));
        assert!(none.get(&id).unwrap().is_none() && none.runs(&id, 5, None).unwrap().is_empty());
        assert!(a.location(&id).unwrap().starts_with(dir.path().join("accounts/a")));
        assert_eq!(a.take_all(&none).unwrap(), 0);
    }

    #[test]
    fn reopens_with_everything_in_place() {
        let dir = tempfile::tempdir().unwrap();
        let id = Store::open(dir.path()).unwrap().create(new(&[("rtl/a.v", "one")])).unwrap();
        let s = Store::open(dir.path()).unwrap();
        assert_eq!(s.get(&id).unwrap().unwrap()["files"]["rtl/a.v"], "one");
        assert_eq!(fs::read_to_string(s.location(&id).unwrap().join("rtl/a.v")).unwrap(), "one");
    }

    fn revisions(s: &Store, id: &str) -> Vec<(String, String, String, Option<String>)> {
        s.activity(id).unwrap().iter().filter(|a| a["kind"] == "file").map(|a| (a["what"].as_str().unwrap().into(), a["change"].as_str().unwrap().into(), a["source"].as_str().unwrap().into(), a["previous"].as_str().map(str::to_owned))).collect()
    }

    #[test]
    fn says_who_changed_which_file() {
        let (_d, s) = store();
        let work = tempfile::tempdir().unwrap();
        fs::write(work.path().join("a.v"), "one").unwrap();
        fs::write(work.path().join("b.v"), "two").unwrap();
        let (id, _) = s.open_folder(work.path(), None).unwrap();
        s.save(&id, 1, SaveMode::Autosave, patch(&[("a.v", "1"), ("b.v", "two")])).unwrap();
        s.save(&id, 2, SaveMode::Autosave, patch(&[("a.v", "12"), ("b.v", "two")])).unwrap();
        assert_eq!(revisions(&s, &id).iter().filter(|r| r.2 == "app").count(), 1, "one stretch of typing is one change");
        fs::rename(work.path().join("b.v"), work.path().join("c.v")).unwrap();
        fs::write(work.path().join("a.v"), "vim").unwrap();
        assert_eq!(s.revision(&id).unwrap(), Some(4));
        let r = revisions(&s, &id);
        assert!(r.contains(&("c.v".into(), "renamed".into(), "outside".into(), Some("b.v".into()))) && r.contains(&("a.v".into(), "modified".into(), "outside".into(), None)), "{r:?}");
        fs::remove_file(work.path().join("c.v")).unwrap();
        s.refreshed(&id, Source::Git).unwrap();
        assert_eq!(revisions(&s, &id)[0], ("c.v".into(), "deleted".into(), "git".into(), None));
        assert_eq!(s.db.query_row("select count(*) from project_files", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    }

    #[test]
    fn both_sides_of_a_conflict_are_kept() {
        let (_d, s) = store();
        let work = tempfile::tempdir().unwrap();
        fs::write(work.path().join("a.v"), "one").unwrap();
        let (id, _) = s.open_folder(work.path(), None).unwrap();
        fs::write(work.path().join("a.v"), "theirs").unwrap();
        for _ in 0..2 {
            assert_eq!(s.save(&id, 1, SaveMode::Save, patch(&[("a.v", "mine")])).unwrap()["status"], "conflict");
        }
        let texts: (String, String) = s.db.query_row("select m.text, o.text from conflicts c join texts m on m.sha256 = mine_sha256 join texts o on o.sha256 = other_sha256 where settled_at is null", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!(texts, ("mine".into(), "theirs".into()));
        s.save(&id, 1, SaveMode::Overwrite, patch(&[("a.v", "mine")])).unwrap();
        assert_eq!(s.db.query_row("select kept from conflicts where settled_at is not null", [], |r| r.get::<_, String>(0)).unwrap(), "mine");
        assert_eq!(fs::read_to_string(work.path().join("a.v")).unwrap(), "mine");
    }

    #[test]
    fn remembers_pins_tabs_and_recent_files() {
        let (_d, s) = store();
        let id = s.create(new(&[("a.v", "one"), ("b.v", "two")])).unwrap();
        s.save_tabs(&id, &["a.v".into(), "b.v".into()], Some("b.v")).unwrap();
        s.save_tabs(&id, &["a.v".into(), "gone.v".into()], Some("gone.v")).unwrap();
        assert!(s.save_tabs(&id, &["../x".into()], None).is_err());
        assert_eq!(s.get(&id).unwrap().unwrap()["tabs"], json!({ "open": ["a.v", "gone.v"], "active": "gone.v" }));
        assert_eq!(s.recent_files().unwrap().iter().map(|f| f["path"].clone()).collect::<Vec<_>>(), [json!("b.v")]);
        s.mark(&id, crate::library::Mark::Pinned, true).unwrap();
        s.mark(&id, crate::library::Mark::Archived, true).unwrap();
        let row = s.list(false).unwrap().remove(0);
        assert!(!row["pinned_at"].is_null() && !row["archived_at"].is_null());
        assert!(s.recent_files().unwrap().is_empty(), "nothing of an archived project");
        s.save(&id, 1, SaveMode::Save, patch(&[("a.v", "x")])).unwrap();
        assert!(!s.list(false).unwrap()[0]["pinned_at"].is_null(), "saving keeps the pin");
        s.mark(&id, crate::library::Mark::Archived, false).unwrap();
        assert!(s.list(false).unwrap()[0]["archived_at"].is_null() && s.mark(&Uuid::new_v4().to_string(), crate::library::Mark::Pinned, true).is_err());
    }

    #[test]
    fn records_of_the_first_version_keep_everything() {
        let dir = tempfile::tempdir().unwrap();
        let id = Uuid::new_v4().to_string();
        fs::create_dir_all(dir.path().join("projects").join(&id).join("files")).unwrap();
        fs::write(dir.path().join("projects").join(&id).join("files/a.v"), "new").unwrap();
        let old = Connection::open(dir.path().join("chip-lab.sqlite3")).unwrap();
        schema::STEPS[0](&old).unwrap();
        old.execute_batch(&format!(
            r#"insert into projects values ('{id}', 'Old', '', 'verilog', '{{"a.v":"new"}}', 'a', null, null, 'chip-lab', 2, 2, '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z', null, null, null, null);
               insert into versions values ('{}', '{id}', 1, 'created', null, 'Old', '', '{{"a.v":"old"}}', 'a', null, null, 1, '2026-12-01T00:00:00.000Z');
               pragma user_version = 1;"#,
            Uuid::new_v4()
        ))
        .unwrap();
        drop(old);
        let s = Store::open(dir.path()).unwrap();
        let p = s.get(&id).unwrap().unwrap();
        assert_eq!((p["files"]["a.v"].as_str(), p["revision"].as_i64()), (Some("new"), Some(2)));
        let v = s.versions(&id).unwrap()[0]["id"].as_str().unwrap().to_owned();
        assert_eq!(s.version(&v).unwrap().unwrap()["files"]["a.v"], "old");
        assert!(fs::read_dir(dir.path().join("backups")).unwrap().count() >= 1, "copied before the change");
    }

    #[test]
    fn damaged_records_come_back_with_newer_projects() {
        let dir = tempfile::tempdir().unwrap();
        let s = Store::open(dir.path()).unwrap();
        let old = s.create(new(&[("a.v", "one")])).unwrap();
        s.back_up().unwrap();
        s.save(&old, 1, SaveMode::Save, patch(&[("a.v", "later")])).unwrap();
        let newer = s.create(new(&[("n.v", "new")])).unwrap();
        s.rename(&newer, "Made after the backup", None).unwrap();
        drop(s);
        let file = dir.path().join("chip-lab.sqlite3");
        let mut bytes = fs::read(&file).unwrap();
        let _ = fs::remove_file(dir.path().join("chip-lab.sqlite3-wal"));
        bytes[..200].fill(7);
        fs::write(&file, bytes).unwrap();
        let s = Store::open(dir.path()).unwrap();
        let note = s.records()["note"].as_str().unwrap().to_owned();
        assert!(note.contains("put back") && note.contains("1 project(s)"), "{note}");
        assert!(s.records()["note"].is_null(), "said once");
        assert_eq!(s.get(&old).unwrap().unwrap()["files"]["a.v"], "later", "the files are the truth");
        let p = s.get(&newer).unwrap().unwrap();
        assert_eq!((p["name"].as_str(), p["files"]["n.v"].as_str()), (Some("Made after the backup"), Some("new")));
        s.save(&newer, p["revision"].as_i64().unwrap(), SaveMode::Save, patch(&[("n.v", "edited")])).unwrap();
    }

    #[test]
    fn a_moved_folder_is_chosen_again_and_a_wrong_one_refused() {
        let (_d, s) = store();
        let place = tempfile::tempdir().unwrap();
        let (one, two, wrong) = (place.path().join("one"), place.path().join("two"), place.path().join("wrong"));
        fs::create_dir_all(&one).unwrap();
        fs::create_dir_all(&wrong).unwrap();
        fs::write(one.join("a.v"), "a").unwrap();
        let (id, _) = s.open_folder(&one, None).unwrap();
        assert_eq!(s.trouble(&id).unwrap(), None);
        // As after a move that no bookmark can follow.
        s.db.execute("update projects set bookmark = null", []).unwrap();
        fs::rename(&one, &two).unwrap();
        assert!(s.trouble(&id).unwrap().unwrap().contains("Locate Folder") && s.get(&id).is_err());
        assert!(s.save(&id, 1, SaveMode::Overwrite, patch(&[("a.v", "x")])).is_err() && !one.exists(), "nothing is made in the old place");
        assert!(s.relocate(&id, &wrong).unwrap_err().contains("None of this project's files"));
        s.relocate(&id, &two).unwrap();
        assert_eq!((s.trouble(&id).unwrap(), s.get(&id).unwrap().unwrap()["files"]["a.v"].as_str()), (None, Some("a")));
        let gone = folder::missing(Path::new("/Volumes/No Such Disk 7/chip"));
        assert!(gone.contains("No Such Disk 7") || !cfg!(target_os = "macos"));
    }

    #[cfg(unix)]
    #[test]
    fn lost_permission_is_said_and_comes_back() {
        use std::os::unix::fs::PermissionsExt;
        let (_d, s) = store();
        let work = tempfile::tempdir().unwrap();
        let dir = work.path().join("chip");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("a.v"), "a").unwrap();
        let (id, _) = s.open_folder(&dir, None).unwrap();
        let allow = |mode| fs::set_permissions(&dir, fs::Permissions::from_mode(mode)).unwrap();
        allow(0o000);
        // Root may read everything, so this only means something for an ordinary user.
        if fs::read_dir(&dir).is_err() {
            assert!(s.trouble(&id).unwrap().unwrap().contains("Privacy & Security"));
            assert!(s.get(&id).is_err() && s.list(false).unwrap().len() == 1);
        }
        allow(0o755);
        assert_eq!((s.trouble(&id).unwrap(), s.get(&id).unwrap().unwrap()["revision"].as_i64()), (None, Some(1)));
    }

    #[test]
    fn other_files_are_listed_and_read_but_only_inside() {
        let (_d, s) = store();
        let work = tempfile::tempdir().unwrap();
        for (n, t) in [("a.v", &b"a"[..]), ("list.f", b"a.v\n"), ("wave.fst", b"\0\xff")] {
            fs::write(work.path().join(n), t).unwrap();
        }
        let (id, _) = s.open_folder(work.path(), None).unwrap();
        assert_eq!(s.other_files(&id).unwrap().iter().map(|f| f["path"].as_str().unwrap().to_owned()).collect::<Vec<_>>(), ["list.f", "wave.fst"]);
        assert_eq!((s.read_other(&id, "list.f").unwrap(), s.read_other(&id, "wave.fst").unwrap()), (Some("a.v\n".into()), None));
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc/passwd", work.path().join("p.txt")).unwrap();
        for bad in ["../x", "/etc/passwd", "p.txt", "nothing"] {
            assert!(s.read_other(&id, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn only_a_linked_project_queues_changes_and_each_file_once() {
        let (_d, s) = store();
        let id = s.create(new(&[("a.v", "one")])).unwrap();
        let count = || s.db.query_row("select count(*) from sync_operations", [], |r| r.get::<_, i64>(0)).unwrap();
        s.save(&id, 1, SaveMode::Save, patch(&[("a.v", "two")])).unwrap();
        assert_eq!(count(), 0);
        s.link(&id).unwrap();
        for (i, t) in ["three", "four"].iter().enumerate() {
            s.save(&id, 2 + i as i64, SaveMode::Autosave, patch(&[("a.v", t), ("b.v", "b")])).unwrap();
        }
        s.save(&id, 4, SaveMode::Autosave, patch(&[("a.v", "four")])).unwrap();
        let rows: Vec<(String, String)> = s.db.prepare("select coalesce(path, type), status from sync_operations order by 1").unwrap().query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().collect::<rusqlite::Result<_>>().unwrap();
        // A file that was made and deleted again before anything was sent never has to go anywhere.
        assert_eq!(rows, [("a.v".into(), "pending".into()), ("b.v".into(), "cancelled".into()), ("create-project".into(), "pending".into())]);
    }
}
