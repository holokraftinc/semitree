//! Projects, versions and runs on this Mac: SQLite for the records, a folder per project for its files.
//! Saving follows the same rules as the account's database (supabase/migrations: chip_lab_save_design and friends), so
//! the shared workspace behaves the same, and a later synchronization has the same revisions and versions to compare.
use crate::folder::{self, Files};
use chrono::{DateTime, Duration, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};
use uuid::Uuid;

const MAX_PROJECTS: i64 = 200;
const MAX_VERSIONS: i64 = 30;
const MAX_RUNS: i64 = 100;
const MAX_WAVES: i64 = 20;
const MAX_LOG_BYTES: usize = 2 * 1024 * 1024 + 1024;
const SCHEMA: i64 = 1;

type Result<T> = std::result::Result<T, String>;

fn sql(e: rusqlite::Error) -> String {
    format!("The project records couldn't be read or written: {e}")
}
fn io(e: std::io::Error) -> String {
    format!("The project's files couldn't be read or written: {e}")
}
fn stamp(t: DateTime<Utc>) -> String {
    t.to_rfc3339_opts(SecondsFormat::Millis, true)
}
fn now() -> String {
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
fn cut(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}
fn files_of(v: &str) -> Files {
    serde_json::from_str(v).unwrap_or_default()
}

pub struct Store {
    db: Connection,
    /// Holds projects/<id>/files and projects/<id>/runs/<run>.
    root: PathBuf,
}

#[derive(Clone)]
struct Project {
    id: String,
    name: String,
    description: String,
    language: String,
    files: Files,
    top_module: Option<String>,
    template_id: Option<String>,
    simulation_summary: Option<String>,
    origin: String,
    revision: i64,
    version_number: i64,
    created_at: String,
    updated_at: String,
    deleted_at: Option<String>,
    opened_at: Option<String>,
    /// The person's own folder, for a project opened from this Mac.
    folder: Option<String>,
    only: Option<Vec<String>>,
}

const PROJECT_COLUMNS: &str = "id, name, description, language, files, top_module, template_id, simulation_summary, origin, revision, version_number, created_at, updated_at, deleted_at, opened_at, folder, only_files";

impl Project {
    fn read(r: &Row) -> rusqlite::Result<Self> {
        Ok(Self {
            id: r.get(0)?,
            name: r.get(1)?,
            description: r.get(2)?,
            language: r.get(3)?,
            files: files_of(&r.get::<_, String>(4)?),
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
        })
    }
    fn json(&self, with_files: bool) -> Value {
        let mut v = json!({
            "id": self.id, "user_id": "local", "client_id": self.id, "name": self.name, "description": self.description, "kind": "hdl",
            "language": self.language, "top_module": self.top_module, "template_id": self.template_id, "origin": self.origin,
            "revision": self.revision, "version_number": self.version_number, "created_at": self.created_at, "updated_at": self.updated_at,
            "client_updated_at": self.updated_at, "deleted_at": self.deleted_at, "opened_at": self.opened_at, "folder": self.folder,
            "single_files": self.only.is_some(),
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
}
impl RunFile {
    fn name(self) -> &'static str {
        match self {
            Self::Log => "run.log",
            Self::Wave => "wave.vcd.gz",
            Self::Inputs => "inputs.json.gz",
        }
    }
    fn column(self) -> &'static str {
        match self {
            Self::Log => "log_path",
            Self::Wave => "wave_path",
            Self::Inputs => "inputs_path",
        }
    }
    fn max(self) -> usize {
        match self {
            Self::Log => MAX_LOG_BYTES,
            Self::Wave => 8 * 1024 * 1024,
            Self::Inputs => 1024 * 1024,
        }
    }
}

/// Every column the shared history reads, so a missing value is null and not absent.
const RUN_COLUMNS: [&str; 36] = [
    "design_revision", "kind", "engine", "engine_version", "status", "verdict", "top_module", "exit_code", "duration_ms", "errors", "warnings", "summary",
    "config", "files_sha256", "log_bytes", "testbench", "wave_bytes", "git_repo", "git_branch", "git_commit", "git_dirty", "started_at", "finished_at",
    "config_name", "design_top", "design_sha256", "testbench_sha256", "sim_state", "functional_status", "stages", "environment", "rerun_of", "inputs_bytes",
    "log_path", "wave_path", "inputs_path",
];

impl Store {
    pub fn open(root: &Path) -> Result<Self> {
        fs::create_dir_all(root.join("projects")).map_err(io)?;
        let db = Connection::open(root.join("chip-lab.sqlite3")).map_err(sql)?;
        db.pragma_update(None, "journal_mode", "WAL").map_err(sql)?;
        db.pragma_update(None, "foreign_keys", true).map_err(sql)?;
        let version: i64 = db.query_row("pragma user_version", [], |r| r.get(0)).map_err(sql)?;
        if version > SCHEMA {
            return Err("These projects were last used by a newer version of Semitree Chip Lab. Update the app to open them.".into());
        }
        if version < 1 {
            db.execute_batch(
                "begin;
                 create table projects (
                   id text primary key, name text not null, description text not null, language text not null, files text not null,
                   top_module text, template_id text, simulation_summary text, origin text not null, revision integer not null,
                   version_number integer not null, created_at text not null, updated_at text not null, deleted_at text, opened_at text,
                   folder text, only_files text);
                 create table versions (
                   id text primary key, project_id text not null references projects on delete cascade, version_number integer not null,
                   reason text not null, label text, name text not null, description text not null, files text not null, top_module text,
                   template_id text, simulation_summary text, project_revision integer not null, created_at text not null,
                   unique (project_id, version_number));
                 create table runs (
                   id text primary key, project_id text not null references projects on delete cascade, created_at text not null,
                   row text not null, assertions text not null, coverage text not null, log_path text, wave_path text, inputs_path text);
                 create index runs_by_project on runs (project_id, created_at desc);
                 pragma user_version = 1;
                 commit;",
            )
            .map_err(sql)?;
        }
        Ok(Self { db, root: root.to_path_buf() })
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
            let copy = |table: &str, column: &str| format!("insert or ignore into main.{table} select * from other.{table} where {column} = '{id}';");
            let id = &checked_id(id)?;
            self.db
                .execute_batch(&format!("begin; {} {} {} commit;", copy("projects", "id"), copy("versions", "project_id"), copy("runs", "project_id")))
                .map_err(|e| {
                    let _ = self.db.execute_batch("rollback");
                    sql(e)
                })?;
            if from.project_dir(id).exists() && !self.project_dir(id).exists() {
                fs::rename(from.project_dir(id), self.project_dir(id)).map_err(io)?;
            }
            from.db.execute("delete from projects where id = ?", [id]).map(|_| ()).map_err(sql)
        });
        self.db.execute("detach database other", []).map_err(sql)?;
        moved.map(|()| ids.len())
    }

    // ------------------------------------------------------------------------------------------------ projects

    fn project_dir(&self, id: &str) -> PathBuf {
        self.root.join("projects").join(id)
    }
    fn source_dir(&self, p: &Project) -> PathBuf {
        p.folder.as_ref().map_or_else(|| self.project_dir(&p.id).join("files"), PathBuf::from)
    }
    fn find(&self, id: &str) -> Result<Option<Project>> {
        let id = checked_id(id)?;
        self.db.query_row(&format!("select {PROJECT_COLUMNS} from projects where id = ?"), [id], Project::read).optional().map_err(sql)
    }

    /// The project, after taking in any change made to its files by another program. Such a change is a new revision, so
    /// an editor still holding the older text is told about it instead of replacing it.
    fn current(&self, id: &str) -> Result<Option<Project>> {
        let Some(mut p) = self.find(id)? else { return Ok(None) };
        let dir = self.source_dir(&p);
        if p.folder.is_none() && !dir.is_dir() {
            fs::create_dir_all(&dir).map_err(io)?;
            folder::apply(&dir, &Files::new(), &p.files)?;
            return Ok(Some(p));
        }
        let on_disk = folder::scan(&dir, p.only.as_deref())?.files;
        if on_disk != p.files {
            self.keep_if_unsaved(&p, "Kept before a change made outside Chip Lab")?;
            p = self.find(id)?.ok_or("The project is gone.")?;
            p.files = on_disk;
            p.revision += 1;
            p.updated_at = now();
            self.write(&p)?;
        }
        Ok(Some(p))
    }

    /// Adds a version of what is stored now, unless the newest version already holds the same files.
    fn keep_if_unsaved(&self, p: &Project, label: &str) -> Result<()> {
        let latest: Option<String> = self
            .db
            .query_row("select files from versions where project_id = ? order by version_number desc limit 1", [&p.id], |r| r.get(0))
            .optional()
            .map_err(sql)?;
        if latest.is_none_or(|f| files_of(&f) != p.files) {
            let n = self.next_version(&p.id)?;
            self.add_version(p, n, "autosave", Some(label))?;
            self.db.execute("update projects set version_number = ? where id = ?", params![n, p.id]).map_err(sql)?;
        }
        Ok(())
    }

    fn write(&self, p: &Project) -> Result<()> {
        self.db
            .execute(
                "insert into projects (id, name, description, language, files, top_module, template_id, simulation_summary, origin, revision, version_number, created_at, updated_at, deleted_at, opened_at, folder, only_files)
                 values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
                 on conflict (id) do update set name = ?2, description = ?3, files = ?5, top_module = ?6, simulation_summary = ?8, revision = ?10,
                   version_number = ?11, updated_at = ?13, deleted_at = ?14, opened_at = ?15, only_files = ?17",
                params![
                    p.id, p.name, p.description, p.language, json!(p.files).to_string(), p.top_module, p.template_id, p.simulation_summary, p.origin,
                    p.revision, p.version_number, p.created_at, p.updated_at, p.deleted_at, p.opened_at, p.folder, p.only.as_ref().map(|o| json!(o).to_string())
                ],
            )
            .map(|_| ())
            .map_err(sql)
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
        Ok(Some(p.json(true)))
    }

    pub fn revision(&self, id: &str) -> Result<Option<i64>> {
        Ok(self.current(id)?.map(|p| p.revision))
    }

    fn room_for_one_more(&self) -> Result<()> {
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
            folder,
            only,
        };
        if p.folder.is_none() {
            let dir = self.source_dir(&p);
            fs::create_dir_all(&dir).map_err(io)?;
            folder::apply(&dir, &Files::new(), &p.files)?;
        }
        self.write(&p)?;
        self.add_version(&p, 1, reason, label)?;
        Ok(p.id)
    }

    pub fn create(&self, new: NewProject) -> Result<String> {
        self.add(new, None, "created", None)
    }

    /// Opens a folder (or single files in it) where it is: saving writes to those files. The same choice again opens the
    /// same project.
    pub fn open_folder(&self, folder: &Path, only: Option<Vec<String>>) -> Result<(String, Vec<String>)> {
        let folder = folder.canonicalize().map_err(io)?;
        // An account's records are in <the app's folder>/accounts/<id>: no account's can be opened as a folder from another.
        let root = self.root.canonicalize().map_err(io)?;
        let own = root.parent().filter(|p| p.ends_with("accounts")).and_then(Path::parent).unwrap_or(&root);
        if folder.starts_with(own) || own.starts_with(&folder) {
            return Err("That folder holds Chip Lab's own records. Open the project from the Projects page instead.".into());
        }
        let only_json = only.as_ref().map(|o| json!(o).to_string());
        let known: Option<String> = self
            .db
            .query_row("select id from projects where folder = ? and only_files is ? limit 1", params![folder.to_str(), only_json], |r| r.get(0))
            .optional()
            .map_err(sql)?;
        if let Some(id) = known {
            self.db.execute("update projects set deleted_at = null where id = ?", [&id]).map_err(sql)?;
            return Ok((id, vec![]));
        }
        let scan = folder::scan(&folder, only.as_deref())?;
        if scan.files.is_empty() {
            return Err(format!("There is nothing Chip Lab can open there. It opens: {}.", folder::EXTENSIONS.map(|e| format!(".{e}")).join(", ")));
        }
        let has = |exts: &[&str]| scan.files.keys().any(|p| exts.iter().any(|e| p.to_ascii_lowercase().ends_with(e)));
        let language = if has(&[".sv", ".svh"]) {
            "systemverilog"
        } else if has(&[".vhd", ".vhdl"]) && !has(&[".v"]) {
            "vhdl"
        } else {
            "verilog"
        };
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
            return Ok(before.state("conflict"));
        }
        if stale {
            let n = self.next_version(&before.id)?;
            self.add_version(&before, n, "before-overwrite", Some("Kept before \"keep my version\""))?;
        }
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
        self.write(&p)?;
        if version {
            self.add_version(&p, p.version_number, if mode == SaveMode::Autosave { "autosave" } else { "save" }, patch.label.as_deref())?;
        }
        let mut out = p.state("saved");
        out["version_created"] = json!(version);
        Ok(out)
    }

    pub fn rename(&self, id: &str, name: &str, description: Option<String>) -> Result<Value> {
        let name = checked_name(name)?;
        let Some(mut p) = self.current(id)? else { return Ok(json!({ "status": "not_found" })) };
        p.name = name;
        if let Some(d) = description {
            p.description = cut(&d, 2000);
        }
        p.revision += 1;
        p.updated_at = now();
        self.write(&p)?;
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
        match self.db.execute("update projects set deleted_at = ? where id = ?", params![at, checked_id(id)?]).map_err(sql)? {
            0 => Err("That project isn't here any more.".into()),
            _ => Ok(()),
        }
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

    fn next_version(&self, id: &str) -> Result<i64> {
        self.db
            .query_row("select max(coalesce((select max(version_number) from versions where project_id = ?1), 0), (select version_number from projects where id = ?1)) + 1", [id], |r| r.get(0))
            .map_err(sql)
    }

    fn add_version(&self, p: &Project, n: i64, reason: &str, label: Option<&str>) -> Result<()> {
        self.db
            .execute(
                "insert into versions values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    Uuid::new_v4().to_string(), p.id, n, reason, label.map(|l| cut(l, 120)), p.name, p.description, json!(p.files).to_string(),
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
                v["files"] = json!(files_of(&r.get::<_, String>("files")?));
                v["simulation_summary"] = r.get::<_, Option<String>>("simulation_summary")?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null);
                Ok(v)
            })
            .optional()
            .map_err(sql)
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
        self.write(&p)?;
        self.add_version(&p, p.version_number, "restore", Some(&format!("Restored version {number}")))?;
        let mut out = p.state("saved");
        out["version_created"] = json!(true);
        Ok(out)
    }

    // ------------------------------------------------------------------------------------------------ runs

    fn run_dir(&self, project: &str, run: &str) -> Result<PathBuf> {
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
        let path = |k: RunFile| dir.join(k.name()).is_file().then(|| format!("{project}/{run}"));
        let (log, wave, inputs) = (path(RunFile::Log), path(RunFile::Wave), path(RunFile::Inputs));
        for (k, p) in [("log_path", &log), ("wave_path", &wave), ("inputs_path", &inputs)] {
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
            .execute("insert into runs values (?, ?, ?, ?, ?, ?, ?, ?, ?)", params![run, project, at, row, assertions.to_string(), coverage.to_string(), log, wave, inputs])
            .map_err(sql)?;
        for old in self.run_ids(&project, "wave_path is not null", MAX_WAVES)? {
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

    pub fn runs(&self, project: &str, limit: i64) -> Result<Vec<Value>> {
        let mut q = self.db.prepare("select * from runs where project_id = ? order by created_at desc, rowid desc limit ?").map_err(sql)?;
        let rows = q.query_map(params![checked_id(project)?, limit.clamp(1, MAX_RUNS)], Self::run_json).map_err(sql)?;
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
        let runs = s.runs(&id, 100).unwrap();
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
        assert!(none.get(&id).unwrap().is_none() && none.runs(&id, 5).unwrap().is_empty());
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
}
