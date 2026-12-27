//! What the app remembers about projects besides their files: pins, the archive, tabs, recent files, activity, conflicts,
//! backups, and the last list of the account's projects.
use crate::{
    bookmark, db, folder,
    store::{checked_id, cut, io, now, sql, Result, Store},
};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MAX_HISTORY: i64 = 500;
const MAX_RECENT_FILES: i64 = 12;

impl Store {
    pub(crate) fn log(&self, id: &str, event: &str, detail: &str) -> Result<()> {
        self.db.execute("insert into project_history (project_id, event, detail, created_at) values (?, ?, ?, ?)", params![id, event, cut(detail, 1000), now()]).map_err(sql)?;
        self.db
            .execute("delete from project_history where project_id = ?1 and id <= (select id from project_history where project_id = ?1 order by id desc limit 1 offset ?2)", params![id, MAX_HISTORY])
            .map(|_| ())
            .map_err(sql)
    }

    /// Pinned projects are shown first; archived ones only in the archive.
    pub fn mark(&self, id: &str, mark: Mark, on: bool) -> Result<()> {
        let (column, events) = match mark {
            Mark::Pinned => ("pinned_at", None),
            Mark::Archived => ("archived_at", Some(["unarchived", "archived"])),
        };
        let id = checked_id(id)?;
        if self.db.execute(&format!("update projects set {column} = ? where id = ?"), params![on.then(now), id]).map_err(sql)? == 0 {
            return Err("That project isn't here any more.".into());
        }
        events.map_or(Ok(()), |e| self.log(&id, e[usize::from(on)], ""))
    }

    // ------------------------------------------------------------------------------------------------ tabs and files

    pub fn save_tabs(&self, id: &str, open: &[String], active: Option<&str>) -> Result<()> {
        let id = checked_id(id)?;
        if open.len() > folder::MAX_FILES || open.iter().map(String::as_str).chain(active).any(|p| !folder::is_safe_path(p)) {
            return Err("Those aren't a project's files.".into());
        }
        db::atomic(&self.db, || {
            self.db
                .execute(
                    "insert into editor_tabs select id, ?2, ?3, ?4 from projects where id = ?1 on conflict (project_id) do update set open = ?2, active = ?3, updated_at = ?4",
                    params![id, json!(open).to_string(), active, now()],
                )
                .map_err(sql)?;
            // Only a file the project has: a tab can outlive its file for a moment.
            self.db
                .execute(
                    "insert into recent_files select project_id, path, ?3 from project_files where project_id = ?1 and path = ?2 on conflict (project_id, path) do update set opened_at = ?3",
                    params![id, active, now()],
                )
                .map(|_| ())
                .map_err(sql)
        })
    }
    pub(crate) fn tabs(&self, id: &str) -> Result<Value> {
        self.db
            .query_row("select open, active from editor_tabs where project_id = ?", [id], |r| {
                Ok(json!({ "open": serde_json::from_str::<Value>(&r.get::<_, String>(0)?).unwrap_or_default(), "active": r.get::<_, Option<String>>(1)? }))
            })
            .optional()
            .map(|t| t.unwrap_or(Value::Null))
            .map_err(sql)
    }

    pub fn recent_files(&self) -> Result<Vec<Value>> {
        let mut q = self
            .db
            .prepare(
                "select f.project_id, p.name, f.path, f.opened_at from recent_files f join projects p on p.id = f.project_id
                 where p.deleted_at is null and p.archived_at is null order by f.opened_at desc limit ?",
            )
            .map_err(sql)?;
        let rows = q
            .query_map([MAX_RECENT_FILES], |r| Ok(json!({ "project": r.get::<_, String>(0)?, "project_name": r.get::<_, String>(1)?, "path": r.get::<_, String>(2)?, "opened_at": r.get::<_, String>(3)? })))
            .map_err(sql)?;
        rows.map(|r| r.map_err(sql)).collect()
    }

    // ------------------------------------------------------------------------------------------------ activity and conflicts

    /// What happened to the project and its files, newest first. `source` says who changed a file.
    pub fn activity(&self, id: &str) -> Result<Vec<Value>> {
        let mut q = self
            .db
            .prepare(
                "select created_at, 'file' as kind, change, path, previous_path, source, git_commit, revision, id from file_revisions where project_id = ?1
                 union all select created_at, 'project', event, detail, null, null, null, null, id from project_history where project_id = ?1
                 order by 1 desc, 9 desc limit 200",
            )
            .map_err(sql)?;
        let rows = q
            .query_map([checked_id(id)?], |r| {
                Ok(json!({
                    "at": r.get::<_, String>(0)?, "kind": r.get::<_, String>(1)?, "change": r.get::<_, String>(2)?, "what": r.get::<_, String>(3)?,
                    "previous": r.get::<_, Option<String>>(4)?, "source": r.get::<_, Option<String>>(5)?, "commit": r.get::<_, Option<String>>(6)?, "revision": r.get::<_, Option<i64>>(7)?,
                }))
            })
            .map_err(sql)?;
        rows.map(|r| r.map_err(sql)).collect()
    }

    /// Records each file that an editor and the disk both changed. Nothing is overwritten; the person chooses.
    pub(crate) fn found_conflicts(&self, stored: &crate::store::Project, mine: &folder::Files) -> Result<()> {
        let hash = |t: Option<&String>| t.map(|t| crate::schema::sha256(t.as_bytes()));
        let paths: std::collections::BTreeSet<&String> = stored.files.keys().chain(mine.keys()).collect();
        for path in paths.into_iter().filter(|p| stored.files.get(*p) != mine.get(*p)) {
            if let Some(text) = mine.get(path) {
                self.db.execute("insert or ignore into texts values (?, ?)", params![hash(Some(text)), text]).map_err(sql)?;
            }
            self.db
                .execute(
                    "insert into conflicts (project_id, path, other, mine_sha256, other_sha256, found_at) values (?1, ?2, 'outside', ?3, ?4, ?5)
                     on conflict (project_id, path, other) where settled_at is null do update set mine_sha256 = ?3, other_sha256 = ?4",
                    params![stored.id, path, hash(mine.get(path)), hash(stored.files.get(path)), now()],
                )
                .map_err(sql)?;
        }
        Ok(())
    }
    pub(crate) fn settle_conflicts(&self, id: &str, kept: &str) -> Result<()> {
        self.db.execute("update conflicts set settled_at = ?, kept = ? where project_id = ? and settled_at is null and other <> 'cloud'", params![now(), kept, id]).map(|_| ()).map_err(sql)
    }

    /// Marks the newest revision of each committed file with its commit, where the commit holds exactly that text.
    pub(crate) fn committed(&self, id: &str, commit: &str, texts: &[(String, String)]) -> Result<()> {
        for (path, sha) in texts {
            self.db
                .execute(
                    "update file_revisions set git_commit = ?3 where id = (select id from file_revisions where project_id = ?1 and path = ?2 order by id desc limit 1) and sha256 = ?4 and git_commit is null",
                    params![id, path, commit, sha],
                )
                .map_err(sql)?;
        }
        Ok(())
    }

    // ------------------------------------------------------------------------------------------------ the person's folder

    /// Whether the project's files can be reached, in the words to show when they can't.
    pub fn trouble(&self, id: &str) -> Result<Option<String>> {
        let Some(p) = self.find(id)? else { return Ok(None) };
        let dir = self.source_dir(&p);
        if p.folder.is_none() || p.bookmark.as_deref().is_some_and(|b| !dir.is_dir() && bookmark::folder(b).is_some()) {
            return Ok(None);
        }
        if !dir.is_dir() {
            return Ok(Some(folder::missing(&dir)));
        }
        Ok(std::fs::read_dir(&dir).err().map(|e| folder::unreadable(&dir, &e)))
    }

    /// The person chose the project's folder again: after it moved, its disk changed, or the Mac asked anew.
    pub fn relocate(&self, id: &str, chosen: &Path) -> Result<()> {
        let mut p = self.find(id)?.filter(|p| p.folder.is_some()).ok_or("This project isn't in a folder of yours.")?;
        let chosen = chosen.canonicalize().map_err(io)?;
        self.not_our_own(&chosen)?;
        let known = self.names(&p.id)?;
        let there = known.iter().filter(|n| chosen.join(n).is_file()).count();
        if there == 0 && !known.is_empty() {
            return Err(format!("None of this project's files are in {}. Choose the folder that has them, or open that folder as a new project.", chosen.display()));
        }
        let old = p.folder.clone().unwrap_or_default();
        self.set_folder(&mut p, &chosen)?;
        self.log(&p.id, "moved", &format!("{old} is now {}", chosen.display()))
    }
    fn names(&self, id: &str) -> Result<Vec<String>> {
        let mut q = self.db.prepare("select path from project_files where project_id = ?").map_err(sql)?;
        let rows = q.query_map([id], |r| r.get(0)).map_err(sql)?;
        rows.map(|r| r.map_err(sql)).collect()
    }

    /// Files beside the project's own that the editor doesn't hold: data sheets, waveforms, files of unknown kinds.
    pub fn other_files(&self, id: &str) -> Result<Vec<Value>> {
        let Some(p) = self.find(id)?.filter(|p| p.only.is_none()) else { return Ok(vec![]) };
        let root = self.source_dir(&p);
        let known: std::collections::HashSet<String> = self.names(&p.id)?.into_iter().collect();
        let mut out = vec![];
        let mut todo = vec![(root, String::new())];
        while let Some((dir, prefix)) = todo.pop() {
            for entry in std::fs::read_dir(&dir).map_err(|e| folder::unreadable(&dir, &e))?.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                let rel = format!("{prefix}{name}");
                let Ok(kind) = entry.file_type() else { continue };
                if name == ".git" || name == ".DS_Store" || known.contains(&rel) || !folder::is_inside(&rel) {
                    continue;
                }
                if kind.is_dir() && (rel == folder::RESULTS_FOLDER || !folder::is_output_folder(&entry.path(), &name)) {
                    todo.push((entry.path(), format!("{rel}/")));
                } else if kind.is_file() {
                    out.push(json!({ "path": rel, "bytes": entry.metadata().map_or(0, |m| m.len()) }));
                }
                if out.len() >= 2_000 {
                    return Ok(out);
                }
            }
        }
        out.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
        Ok(out)
    }

    /// One of those files, to look at. `None`: it isn't text.
    pub fn read_other(&self, id: &str, rel: &str) -> Result<Option<String>> {
        self.other_bytes(id, rel, 20).map(|b| folder::decode(&b).map(|t| t.text))
    }
    pub fn read_wave(&self, id: &str, rel: &str) -> Result<Vec<u8>> {
        if !rel.to_ascii_lowercase().ends_with(".vcd") {
            return Err("That isn't a VCD waveform.".into());
        }
        self.other_bytes(id, rel, 256)
    }
    fn other_bytes(&self, id: &str, rel: &str, most_mb: u64) -> Result<Vec<u8>> {
        let p = self.find(id)?.ok_or("That project isn't here any more.")?;
        if !folder::is_inside(rel) || p.only.is_some() {
            return Err("That isn't a file of this project.".into());
        }
        let root = self.source_dir(&p);
        let meta = folder::plain_entry(&root, rel)?.ok_or_else(|| format!("{rel} isn't there any more."))?;
        if meta.len() > most_mb << 20 {
            return Err(format!("{rel} is too big to show here ({most_mb} MB at most). Show it in Finder instead."));
        }
        std::fs::read(root.join(rel)).map_err(|e| folder::unreadable(&root.join(rel), &e))
    }

    /// A folder that isn't the app's own records, or the reason it can't be used.
    pub(crate) fn not_our_own(&self, folder: &Path) -> Result<()> {
        // An account's records are in <the app's folder>/accounts/<id>: no account's can be opened as a folder from another.
        let root = self.root.canonicalize().map_err(io)?;
        let own = root.parent().filter(|p| p.ends_with("accounts")).and_then(Path::parent).unwrap_or(&root);
        if folder.starts_with(own) || own.starts_with(folder) {
            return Err("That folder holds Chip Lab's own records. Open the project from the Projects page instead.".into());
        }
        Ok(())
    }

    // ------------------------------------------------------------------------------------------------ the account's list, backups

    pub fn keep_cloud_list(&self, rows: &Value) -> Result<()> {
        db::atomic(&self.db, || {
            self.db.execute("delete from cloud_projects", []).map_err(sql)?;
            for r in rows.as_array().into_iter().flatten() {
                self.db
                    .execute("insert or replace into cloud_projects values (?, ?, ?, ?, ?, ?)", params![r["id"].as_str(), r["name"].as_str(), r["language"].as_str(), r["revision"].as_i64().unwrap_or(0), r["updated_at"].as_str(), now()])
                    .map_err(sql)?;
            }
            Ok(())
        })
    }
    pub fn cloud_list(&self) -> Result<Value> {
        let mut q = self.db.prepare("select id, name, language, revision, updated_at, fetched_at from cloud_projects order by updated_at desc").map_err(sql)?;
        let rows = q
            .query_map([], |r| {
                Ok(json!({ "id": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "language": r.get::<_, String>(2)?, "revision": r.get::<_, i64>(3)?, "updated_at": r.get::<_, String>(4)?, "fetched_at": r.get::<_, String>(5)? }))
            })
            .map_err(sql)?;
        rows.map(|r| r.map_err(sql)).collect::<Result<Vec<_>>>().map(Value::from)
    }

    fn files_of_records(&self) -> (PathBuf, PathBuf) {
        (self.root.join("chip-lab.sqlite3"), self.root.join("backups"))
    }
    pub fn records(&self) -> Value {
        let mut out = self.records_quietly();
        out["note"] = json!(self.note.take());
        out
    }
    /// Without taking the note, which the person hasn't read yet.
    pub(crate) fn records_quietly(&self) -> Value {
        let (file, kept) = self.files_of_records();
        let copies: Vec<_> = db::copies(&file, &kept)
            .iter()
            .filter_map(|p| {
                let m = std::fs::metadata(p).ok()?;
                Some(json!({ "name": p.file_name()?.to_str()?, "bytes": m.len(), "at": chrono::DateTime::<chrono::Utc>::from(m.modified().ok()?).to_rfc3339() }))
            })
            .collect();
        json!({ "bytes": std::fs::metadata(&file).map_or(0, |m| m.len()), "backups": copies })
    }
    pub fn back_up(&self) -> Result<PathBuf> {
        let (file, kept) = self.files_of_records();
        db::copy(&self.db, &file, &kept, "by-hand")
    }
}

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mark {
    Pinned,
    Archived,
}
