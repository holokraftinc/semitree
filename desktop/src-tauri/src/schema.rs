//! The tables of a workspace's records (chip-lab.sqlite3). Described for people in docs/CHIP_LAB_MAC_PROJECTS.md.
use crate::{db::Step, folder::Files};
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const STEPS: [Step; 3] = [projects_versions_runs, local_workspace, synthesis_runs];

pub fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

fn projects_versions_runs(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "create table projects (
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
         create index runs_by_project on runs (project_id, created_at desc);",
    )
}

/// Each text is stored once, under its SHA-256; projects and versions name their files' texts. The rest is what a local
/// workspace needs: file metadata and revisions, tabs, pins, history, conflicts, and the queue for synchronization.
/// Synthesis results are runs too, with their netlists in a file of their own.
fn synthesis_runs(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "alter table runs add column netlist_path text;
         drop view compile_history;
         create view compile_history as select id, project_id, created_at, json_extract(row, '$.status') as status, json_extract(row, '$.git_commit') as git_commit from runs where json_extract(row, '$.kind') = 'compile';
         create view synthesis_history as select id, project_id, created_at, json_extract(row, '$.status') as status, json_extract(row, '$.top_module') as top_module, json_extract(row, '$.git_commit') as git_commit from runs where json_extract(row, '$.kind') = 'synthesize';",
    )
}

fn local_workspace(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "create table texts (sha256 text primary key, text text not null) without rowid;
         alter table projects add column pinned_at text;
         alter table projects add column archived_at text;
         alter table projects add column bookmark blob;
         create unique index projects_by_folder on projects (folder, coalesce(only_files, '')) where folder is not null;
         create index projects_by_change on projects (updated_at desc);

         create table project_config (
           project_id text primary key references projects on delete cascade, language text not null, top_module text,
           settings text not null, updated_at text not null);
         create table project_files (
           project_id text not null references projects on delete cascade, path text not null, language text not null, role text not null,
           bytes integer not null, sha256 text not null, revision integer not null, modified_at text not null,
           primary key (project_id, path)) without rowid;
         create table file_revisions (
           id integer primary key, project_id text not null references projects on delete cascade, path text not null, revision integer not null,
           change text not null check (change in ('added', 'modified', 'renamed', 'deleted')), previous_path text, sha256 text,
           source text not null check (source in ('app', 'outside', 'import', 'restore', 'git', 'cloud')), git_commit text, created_at text not null);
         create index file_revisions_by_file on file_revisions (project_id, path, id desc);
         create table project_history (
           id integer primary key, project_id text not null references projects on delete cascade, event text not null, detail text not null, created_at text not null);
         create index project_history_by_project on project_history (project_id, id desc);
         create table editor_tabs (
           project_id text primary key references projects on delete cascade, open text not null, active text, updated_at text not null);
         create table recent_files (
           project_id text not null references projects on delete cascade, path text not null, opened_at text not null, primary key (project_id, path)) without rowid;
         create index recent_files_by_time on recent_files (opened_at desc);
         create table conflicts (
           id integer primary key, project_id text not null references projects on delete cascade, path text not null,
           other text not null check (other in ('outside', 'git', 'cloud')), mine_sha256 text, other_sha256 text, found_at text not null,
           settled_at text, kept text check (kept in ('mine', 'other', 'both')));
         create unique index one_open_conflict on conflicts (project_id, path, other) where settled_at is null;

         create table cloud_projects (id text primary key, name text not null, language text not null, revision integer not null, updated_at text not null, fetched_at text not null);
         create table sync_state (
           project_id text primary key references projects on delete cascade, cloud_id text not null, cloud_revision integer, local_revision integer, git_commit text, synced_at text);
         create table sync_queue (
           id integer primary key, project_id text not null references sync_state on delete cascade, path text not null, operation text not null check (operation in ('put', 'delete')),
           sha256 text, revision integer not null, queued_at text not null, tries integer not null default 0, last_error text, unique (project_id, path));

         create view compile_history as select id, project_id, created_at, json_extract(row, '$.status') as status, json_extract(row, '$.git_commit') as git_commit from runs where json_extract(row, '$.kind') <> 'simulate';
         create view simulation_history as select id, project_id, created_at, json_extract(row, '$.verdict') as verdict, json_extract(row, '$.git_commit') as git_commit from runs where json_extract(row, '$.kind') = 'simulate';",
    )?;
    let mut keep = db.prepare("insert or ignore into texts values (?, ?)")?;
    for table in ["projects", "versions"] {
        let rows: Vec<(String, String)> = db.prepare(&format!("select id, files from {table}"))?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        for (id, files) in rows {
            let files: Files = serde_json::from_str(&files).unwrap_or_default();
            let mut names = BTreeMap::new();
            for (path, text) in files {
                let sha = sha256(text.as_bytes());
                keep.execute(params![sha, text])?;
                names.insert(path, sha);
            }
            db.execute(&format!("update {table} set files = ? where id = ?"), params![serde_json::to_string(&names).unwrap_or_default(), id])?;
        }
    }
    Ok(())
}
