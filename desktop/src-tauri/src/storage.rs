//! What Chip Lab takes on this Mac's disk, and what of it can be given back. Three rules: nothing that the account doesn't
//! have goes without the person's own word for it, a folder of the person's is never deleted from, and nothing here ever
//! changes the account.
use crate::{
    commands::Projects,
    db,
    store::{checked_id, io, now, sql, stamp, Result, Store},
};
use chrono::{Duration, Utc};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::{fs, path::Path};

/// Enough of a project's last states to compare an open editor with.
const SNAPSHOTS_KEPT: i64 = 5;

fn size(path: &Path) -> u64 {
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() => fs::read_dir(path).into_iter().flatten().flatten().map(|e| size(&e.path())).sum(),
        Ok(m) if m.is_file() => m.len(),
        _ => 0,
    }
}
/// What is free on the disk that `path` is on, for this person.
fn free(path: &Path) -> Option<u64> {
    let path = std::ffi::CString::new(path.to_str()?).ok()?;
    let mut s = std::mem::MaybeUninit::<libc::statvfs>::zeroed();
    // SAFETY: the path ends in a zero byte, and statvfs fills the whole struct when it answers 0.
    let s = unsafe { (libc::statvfs(path.as_ptr(), s.as_mut_ptr()) == 0).then(|| s.assume_init())? };
    #[allow(clippy::unnecessary_cast)]
    Some(s.f_bavail as u64 * s.f_frsize as u64)
}

impl Store {
    pub fn storage(&self) -> Result<Value> {
        let mut q = self
            .db
            .prepare(
                "select p.id, p.name, p.folder, p.deleted_at is not null, s.project_id is not null, coalesce(s.keep_offline, 0), (select count(*) from runs r where r.project_id = p.id),
                   (select coalesce(sum(bytes), 0) from project_files f where f.project_id = p.id), coalesce(s.cloud_revision, 0) > 0
                 from projects p left join sync_state s on s.project_id = p.id order by p.name collate nocase",
            )
            .map_err(sql)?;
        let rows = q
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, bool>(3)?, r.get::<_, bool>(4)?, r.get::<_, bool>(5)?, r.get::<_, i64>(6)?, r.get::<_, i64>(7)? as u64, r.get::<_, bool>(8)?)))
            .map_err(sql)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(sql)?;
        let (mut source, mut waves, mut artifacts, mut other, mut local, mut cached) = (0, 0, 0, 0, 0, 0);
        let mut projects = vec![];
        for (id, name, folder, trashed, linked, keep, runs, own, there) in rows {
            let dir = self.project_dir(&id);
            let (mut w, mut a) = (0, 0);
            for run in fs::read_dir(dir.join("runs")).into_iter().flatten().flatten() {
                let wave = size(&run.path().join("wave.vcd.gz"));
                w += wave;
                a += size(&run.path()) - wave;
            }
            let files = dir.join("files");
            // Files in the person's own folder are theirs, not something Chip Lab takes up.
            let git = size(&files.join(".git"));
            let rest = if folder.is_none() { size(&files).saturating_sub(own + git) } else { 0 };
            let bytes = if folder.is_none() { own } else { 0 };
            if there { cached += 1 } else { local += 1 }
            (source, waves, artifacts, other) = (source + bytes, waves + w, artifacts + a, other + rest + git);
            projects.push(json!({
                "id": id, "name": name, "folder": folder, "trashed": trashed, "linked": linked, "inAccount": there, "keepOffline": keep, "runs": runs, "source": bytes, "waves": w, "artifacts": a, "otherFiles": rest,
                "git": git, "hasGit": files.join(".git").exists(),
            }));
        }
        let count = |what: &str| self.db.query_row(what, [], |r| r.get::<_, i64>(0)).map_err(sql);
        let pending = count("select coalesce(sum(bytes), 0) from sync_operations where finished_at is null and type <> 'download'")?;
        let disposable = count(
            "select coalesce(sum(length(cast(text as blob))), 0) from texts where sha256 in (select local_sha256 from downloads)
               and sha256 not in (select j.value from projects, json_each(projects.files) j) and sha256 not in (select local_sha256 from sync_files)",
        )?;
        let records = ["chip-lab.sqlite3", "chip-lab.sqlite3-wal", "chip-lab.sqlite3-shm"].iter().map(|f| size(&self.root.join(f))).sum::<u64>();
        let backups = size(&self.root.join("backups"));
        Ok(json!({
            "localProjects": local, "cachedProjects": cached, "source": source, "waves": waves, "artifacts": artifacts, "otherFiles": other, "pending": pending, "pendingChanges": count("select count(*) from sync_operations where finished_at is null and type <> 'download'")?,
            "disposable": disposable, "records": records, "backups": backups, "total": source + waves + artifacts + other + records + backups, "free": free(&self.root), "projects": projects,
        }))
    }

    /// An important project stays on this Mac: its copy can't be removed until this is taken back.
    pub fn keep_offline(&self, id: &str, on: bool) -> Result<()> {
        match self.db.execute("update sync_state set keep_offline = ? where project_id = ?", params![on, checked_id(id)?]).map_err(sql)? {
            0 => Err("That project is only on this Mac, so it always stays here.".into()),
            _ => Ok(()),
        }
    }

    /// Removes the waveforms, netlists and saved inputs of runs older than `days`. The results themselves stay in the list, and the
    /// newest run of each kind keeps everything. Answers the bytes that came free.
    pub fn remove_old_artifacts(&self, days: i64) -> Result<u64> {
        let before = stamp(Utc::now() - Duration::days(days.clamp(0, 3650)));
        let mut q = self
            .db
            .prepare(
                "select id, project_id from (select id, project_id, created_at, row_number() over (partition by project_id, json_extract(row, '$.kind') order by created_at desc, rowid desc) n from runs)
                 where n > 1 and created_at < ? order by created_at",
            )
            .map_err(sql)?;
        let runs: Vec<(String, String)> = q.query_map([before], |r| Ok((r.get(0)?, r.get(1)?))).map_err(sql)?.collect::<rusqlite::Result<_>>().map_err(sql)?;
        let mut freed = 0;
        for (run, project) in runs {
            let dir = self.project_dir(&checked_id(&project)?).join("runs").join(checked_id(&run)?);
            // The record first: a file without one is swept up later, a record without its file would promise something.
            self.db.execute("update runs set wave_path = null, netlist_path = null, inputs_path = null where id = ?", [&run]).map_err(sql)?;
            for name in ["wave.vcd.gz", "netlist.json.gz", "inputs.json.gz"] {
                let file = dir.join(name);
                let bytes = size(&file);
                if fs::remove_file(&file).is_ok() {
                    freed += bytes;
                }
            }
        }
        Ok(freed)
    }

    /// Forgets what can be had again or has served its purpose. No project, version, result or unsent change is touched.
    pub fn clear_caches(&self) -> Result<u64> {
        let size_now = || ["chip-lab.sqlite3", "chip-lab.sqlite3-wal"].iter().map(|f| size(&self.root.join(f))).sum::<u64>();
        let before = size_now();
        db::atomic(&self.db, || {
            // An interrupted download starts again with these gone; it isn't lost.
            self.db.execute("delete from downloads", []).map_err(sql)?;
            self.db.execute("delete from snapshots where revision <= (select revision from projects p where p.id = project_id) - ?", [SNAPSHOTS_KEPT]).map_err(sql)?;
            self.db.execute("delete from sync_operations where finished_at is not null", []).map(|_| ()).map_err(sql)
        })?;
        self.tidy()?;
        self.db.execute_batch("vacuum; pragma wal_checkpoint(truncate);").map_err(sql)?;
        Ok(before.saturating_sub(size_now()))
    }

    /// What would be lost with this Mac's copy of a project, in the person's words. Empty: the account has all of it.
    pub(crate) fn only_here(&self, id: &str) -> Result<Vec<String>> {
        let p = self.current(id)?.ok_or("That project isn't here any more.")?;
        let mut out = vec![];
        let open: i64 = self.db.query_row("select count(*) from sync_operations where project_id = ? and finished_at is null and type <> 'download'", [&p.id], |r| r.get(0)).map_err(sql)?;
        if open > 0 {
            out.push(format!("{open} change{} that your account doesn't have", if open == 1 { "" } else { "s" }));
        }
        let files = self.project_dir(&p.id).join("files");
        if files.join(".git").exists() {
            out.push("its Git history".into());
        }
        let other = self.other_files(&p.id)?.len();
        if other > 0 {
            out.push(format!("{other} other file{} in its folder", if other == 1 { "" } else { "s" }));
        }
        Ok(out)
    }

    /// Takes the project's own copy off this Mac. The caller has made sure that the account has it.
    pub(crate) fn drop_copy(&self, id: &str, name: &str, language: &str, revision: i64) -> Result<()> {
        let id = checked_id(id)?;
        let dir = self.project_dir(&id);
        // Out of the way first, and deleted at the next start if the app ends in between.
        let aside = self.root.join("importing").join(format!("removed-{id}"));
        fs::create_dir_all(self.root.join("importing")).map_err(io)?;
        let _ = fs::remove_dir_all(&aside);
        if dir.exists() {
            fs::rename(&dir, &aside).map_err(io)?;
        }
        let done = db::atomic(&self.db, || {
            let updated: Option<String> = self.db.query_row("select updated_at from projects where id = ?", [&id], |r| r.get(0)).optional().map_err(sql)?;
            self.db.execute("delete from projects where id = ?", [&id]).map_err(sql)?;
            self.db
                .execute("insert into cloud_projects values (?1, ?2, ?3, ?4, ?5, ?6) on conflict (id) do update set name = ?2, revision = ?4", params![id, name, language, revision, updated.unwrap_or_else(now), now()])
                .map(|_| ())
                .map_err(sql)
        });
        if done.is_err() {
            let _ = fs::rename(&aside, &dir);
        }
        done?;
        let _ = fs::remove_dir_all(&aside);
        self.tidy()
    }
}

#[tauri::command(async)]
pub fn storage_report(projects: Projects) -> Result<Value> {
    projects.with(Store::storage)
}
#[tauri::command(async)]
pub fn storage_keep_offline(projects: Projects, id: String, on: bool) -> Result<()> {
    projects.with(|s| s.keep_offline(&id, on))
}
#[tauri::command(async)]
pub fn storage_remove_artifacts(projects: Projects, days: i64) -> Result<u64> {
    projects.with(|s| s.remove_old_artifacts(days))
}
#[tauri::command(async)]
pub fn storage_clear_caches(projects: Projects) -> Result<u64> {
    projects.with(Store::clear_caches)
}
/// What only this Mac has of a project, to say before its copy is removed.
#[tauri::command(async)]
pub fn storage_only_here(projects: Projects, id: String) -> Result<Vec<String>> {
    projects.with(|s| s.only_here(&id))
}
