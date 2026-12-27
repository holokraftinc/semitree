//! The tables of a workspace's records (chip-lab.sqlite3). Described for people in docs/CHIP_LAB_MAC_PROJECTS.md.
use crate::{db::Step, folder::Files};
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const STEPS: [Step; 6] = [projects_versions_runs, local_workspace, synthesis_runs, synchronization, offline_sync, kept_results];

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

/// What synchronization with the account needs (sync/). sync_state, one row for each project that is kept in the account
/// too, says how far they agree: sync_files is the account's project at that revision. sync_queue lists what changed here
/// since. sync_pending is the change on its way: it is sent again, as the same operation, until there is an answer.
/// snapshots are the last states of a project, so that an editor's copy can be compared with a newer one.
fn synchronization(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "alter table sync_state add column paused integer not null default 0;
         alter table sync_state add column status text not null default 'waiting' check (status in ('waiting', 'synced', 'conflict', 'deleted', 'gone', 'error'));
         alter table sync_state add column message text;
         alter table sync_state add column conflicts text not null default '[]';
         alter table sync_state add column seen_revision integer;
         alter table sync_state add column keep_replaced integer not null default 0;
         alter table sync_state add column trashed integer not null default 0;
         alter table sync_state add column name text;
         alter table sync_state add column description text;
         alter table sync_state add column top_module text;
         create table sync_files (
           project_id text not null references sync_state on delete cascade, file_id text not null, path text not null, sha256 text not null, local_sha256 text not null, bytes integer not null,
           revision_id text not null, storage_path text, deleted integer not null default 0, primary key (project_id, file_id)) without rowid;
         create table sync_renames (project_id text not null references sync_state on delete cascade, path text not null, was text not null, primary key (project_id, path)) without rowid;
         create table sync_pending (
           project_id text primary key references sync_state on delete cascade, operation text not null, kind text not null check (kind in ('create', 'commit')),
           request text not null, files text not null, made_at text not null);
         create table sync_uploads (
           revision_id text primary key, project_id text not null references sync_state on delete cascade, file_id text not null, sha256 text not null, bytes integer not null,
           storage_path text not null, url text, done integer not null default 0, made_at text not null);
         create table snapshots (
           project_id text not null references projects on delete cascade, revision integer not null, files text not null, primary key (project_id, revision)) without rowid;
         insert into snapshots select id, revision, files from projects;",
    )
}

/// The queue of single operations, and what working offline for long needs (docs/CHIP_LAB_MAC_SYNC.md).
/// sync_operations has a row for every change of a file or of a project's settings, and for every download. It takes the
/// place of sync_queue. The rows say what is to be done and what came of it; which they are follows from the project's
/// files and sync_files, so the queue can be made again if it is ever damaged (sync/queue.rs).
/// deleted_files are the texts of deleted files, for the time they can be brought back.
/// downloads are contents that arrived and were checked, before the whole project revision they belong to is taken in.
fn offline_sync(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "drop table sync_queue;
         create table sync_operations (
           id text primary key, project_id text not null references sync_state on delete cascade,
           type text not null check (type in ('create-project', 'settings', 'trash', 'restore', 'add', 'update', 'rename', 'move', 'delete', 'download')),
           file_id text, path text, previous_path text, folder text,
           base_revision integer, base_revision_id text, revision_id text, payload text, bytes integer, detail text,
           local_revision integer, device_id text, source text, modified_at text not null,
           batch text, held text check (held in ('confirm')),
           status text not null default 'pending' check (status in ('pending', 'uploading', 'downloading', 'committed', 'conflict', 'retry', 'failed', 'cancelled')),
           tries integer not null default 0, created_at text not null, attempted_at text, finished_at text, last_error text);
         create index sync_operations_by_project on sync_operations (project_id, status);
         create unique index one_open_operation on sync_operations (project_id, coalesce(file_id, type)) where batch is null and type <> 'download' and status in ('pending', 'retry', 'failed', 'conflict');

         alter table sync_state add column there_revision integer;
         alter table sync_state add column there_files text;
         alter table sync_state add column keep_offline integer not null default 0;
         alter table sync_state add column one_by_one integer not null default 0;
         alter table sync_state add column decisions text not null default '{}';

         alter table conflicts rename to conflicts_before;
         drop index one_open_conflict;
         create table conflicts (
           id integer primary key, project_id text not null references projects on delete cascade, path text not null,
           other text not null check (other in ('outside', 'git', 'cloud')), mine_sha256 text, other_sha256 text, found_at text not null,
           settled_at text, kept text check (kept in ('mine', 'other', 'both', 'merged')),
           file_id text, kind text, mine_path text, other_path text, base_path text, base_sha256 text, merged_sha256 text,
           mine_revision integer, mine_modified_at text, base_revision_id text, base_revision integer, other_revision_id text, other_revision integer, other_modified_at text, other_client text);
         insert into conflicts (id, project_id, path, other, mine_sha256, other_sha256, found_at, settled_at, kept) select id, project_id, path, other, mine_sha256, other_sha256, found_at, settled_at, kept from conflicts_before;
         drop table conflicts_before;
         create unique index one_open_conflict on conflicts (project_id, path, other) where settled_at is null;

         create table deleted_files (
           id integer primary key, project_id text not null references projects on delete cascade, path text not null, sha256 text not null, bytes integer not null,
           file_id text, source text not null, deleted_at text not null, sent_at text, restored_at text);
         create index deleted_files_by_project on deleted_files (project_id, id desc);
         create table downloads (sha256 text primary key, local_sha256 text not null, at text not null) without rowid;
         create table sync_settings (name text primary key, value text not null) without rowid;",
    )
}

/// Which generated files a project keeps and sends (sync/results.rs). Without a row nothing generated leaves this Mac.
fn kept_results(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "create table project_storage (
           project_id text primary key references projects on delete cascade,
           send text not null check (send in ('nothing', 'reports', 'waveforms')), keep_waves integer not null check (keep_waves between 0 and 20), updated_at text not null) without rowid;
         create table run_uploads (
           run_id text primary key references runs on delete cascade, wave integer not null, asked_at text not null, tries integer not null default 0,
           done_at text, wave_sent integer, last_error text) without rowid;",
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
