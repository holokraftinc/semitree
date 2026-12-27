//! Results that the person wants in their account too. Nothing generated is sent unless they said so: for one run, or for
//! all new runs of a project (its storage rule). A waveform is only ever sent when that was chosen as well, and never one
//! that is over the account's own limit. What is to be sent is a row in run_uploads, so it survives the end of the app.
//! The account's side is the function the website records its runs with, chip_lab_record_run.
use super::{api::Remote, lock, Later, Result, Shelf, ONE};
use crate::{
    account::{health::Part, Failure},
    commands::Projects,
    store::{checked_id, now, sql, RunFile, Store, MAX_WAVES},
};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::{collections::HashMap, time::Duration};
use tauri::State;

/// What the account's bucket for waveforms takes, packed.
const MOST_WAVE: usize = 8 * 1024 * 1024;
/// A run's record in the account is at most 40,000 bytes, as the database counts them.
const MOST_RECORD: usize = 36_000;
const MOST_TRIES: i64 = 12;

#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Send {
    Nothing,
    Reports,
    Waveforms,
}
impl Send {
    fn word(self) -> &'static str {
        match self {
            Self::Nothing => "nothing",
            Self::Reports => "reports",
            Self::Waveforms => "waveforms",
        }
    }
}

/// A run on its way to the account.
struct Parcel {
    project: String,
    row: Map<String, Value>,
    log: Option<Vec<u8>>,
    wave: Option<Vec<u8>>,
    inputs: Option<Vec<u8>>,
}

impl Store {
    fn storage_rule(&self, project: &str) -> std::result::Result<(Send, i64), String> {
        let row: Option<(String, i64)> = self.db.query_row("select send, keep_waves from project_storage where project_id = ?", [project], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(sql)?;
        Ok(row.map_or((Send::Nothing, MAX_WAVES), |(s, n)| (serde_json::from_value(json!(s)).unwrap_or(Send::Nothing), n)))
    }
    pub(crate) fn waves_kept(&self, project: &str) -> std::result::Result<i64, String> {
        self.storage_rule(project).map(|r| r.1)
    }
    pub fn set_storage_rule(&self, project: &str, send: Send, keep_waves: i64) -> std::result::Result<(), String> {
        let project = checked_id(project)?;
        if send != Send::Nothing && !self.is_linked(&project)? {
            return Err("Results can only go to your account for a project that is kept there. Turn on Sync for it first.".into());
        }
        self.db
            .execute(
                "insert into project_storage select id, ?2, ?3, ?4 from projects where id = ?1 on conflict (project_id) do update set send = ?2, keep_waves = ?3, updated_at = ?4",
                params![project, send.word(), keep_waves.clamp(0, MAX_WAVES), now()],
            )
            .map(|_| ())
            .map_err(sql)
    }

    /// Whether the account takes this kind of run. It has no place for synthesis results.
    fn can_be_sent(row: &Value) -> bool {
        ["compile", "simulate"].contains(&row["kind"].as_str().unwrap_or_default())
    }
    /// Follows the project's rule for a run that was just recorded.
    pub(crate) fn want_sent_by_rule(&self, project: &str, run: &str) -> std::result::Result<(), String> {
        let (send, _) = self.storage_rule(project)?;
        if send != Send::Nothing && self.is_linked(project)? && self.run(run)?.is_some_and(|r| Self::can_be_sent(&r)) {
            self.want_sent(run, send == Send::Waveforms)?;
        }
        Ok(())
    }
    fn want_sent(&self, run: &str, wave: bool) -> std::result::Result<(), String> {
        self.db
            .execute("insert into run_uploads (run_id, wave, asked_at) values (?1, ?2, ?3) on conflict (run_id) do update set wave = ?2, asked_at = ?3, tries = 0, last_error = null where done_at is null", params![run, wave, now()])
            .map(|_| ())
            .map_err(sql)
    }
    /// The person asked for this one.
    pub fn send_run(&self, run: &str, wave: bool) -> std::result::Result<(), String> {
        let run = checked_id(run)?;
        let row = self.run(&run)?.ok_or("That run isn't here any more.")?;
        if !Self::can_be_sent(&row) {
            return Err("Your Semitree account has no place for synthesis results yet. This one stays on this Mac.".into());
        }
        if !self.is_linked(row["design_id"].as_str().unwrap_or_default())? {
            return Err("This project is only on this Mac. Turn on Sync for it first, and its results can be kept in your account too.".into());
        }
        self.want_sent(&run, wave)
    }

    /// Every run with what is kept of it, where it is, and the project's rule: for the list of runs.
    pub fn run_history(&self, project: &str) -> std::result::Result<Value, String> {
        let project = checked_id(project)?;
        let (send, keep) = self.storage_rule(&project)?;
        let mut q = self.db.prepare("select u.run_id, u.wave, u.done_at, u.wave_sent, u.last_error, u.tries from run_uploads u join runs r on r.id = u.run_id where r.project_id = ?").map_err(sql)?;
        let sent: HashMap<String, Value> = q
            .query_map([&project], |r| {
                let (done, tries): (Option<String>, i64) = (r.get(2)?, r.get(5)?);
                let state = if done.is_some() { "sent" } else if tries >= MOST_TRIES { "failed" } else { "waiting" };
                Ok((r.get(0)?, json!({ "state": state, "wave": r.get::<_, bool>(1)?, "waveSent": r.get::<_, Option<bool>>(3)?, "problem": r.get::<_, Option<String>>(4)? })))
            })
            .map_err(sql)?
            .collect::<rusqlite::Result<_>>()
            .map_err(sql)?;
        let mut runs = self.runs(&project, 100, Some("all"))?;
        for r in &mut runs {
            let id = r["id"].as_str().unwrap_or_default().to_owned();
            let dir = self.run_dir(&project, &id)?;
            let size = |k: RunFile| std::fs::metadata(dir.join(k.name())).ok().map(|m| m.len());
            r["kept"] = json!({ "log": size(RunFile::Log), "wave": size(RunFile::Wave), "inputs": size(RunFile::Inputs), "netlist": size(RunFile::Netlist) });
            r["account"] = sent.get(&id).cloned().unwrap_or(Value::Null);
        }
        Ok(json!({ "send": send, "keepWaves": keep, "linked": self.is_linked(&project)?, "runs": runs }))
    }

    /// Runs to send now: only of projects that the account has, and that aren't paused.
    fn to_send(&self) -> std::result::Result<Vec<String>, String> {
        let mut q = self
            .db
            .prepare(
                "select u.run_id from run_uploads u join runs r on r.id = u.run_id join sync_state s on s.project_id = r.project_id
                 where u.done_at is null and u.tries < ? and coalesce(s.cloud_revision, 0) > 0 and not s.paused and not s.trashed order by u.asked_at limit 50",
            )
            .map_err(sql)?;
        let rows = q.query_map([MOST_TRIES], |r| r.get(0)).map_err(sql)?;
        rows.collect::<rusqlite::Result<_>>().map_err(sql)
    }

    fn parcel(&self, run: &str) -> std::result::Result<Option<Parcel>, String> {
        let Some(Value::Object(mut row)) = self.run(run)? else { return Ok(None) };
        let project = row["design_id"].as_str().unwrap_or_default().to_owned();
        let Some(revision) = self.linked(&project)?.and_then(|l| l.revision) else { return Ok(None) };
        let wanted: bool = self.db.query_row("select wave from run_uploads where run_id = ?", [run], |r| r.get(0)).map_err(sql)?;
        let read = |k| self.read_run_file(run, k);
        let (log, inputs) = (read(RunFile::Log)?, read(RunFile::Inputs)?);
        let wave = if wanted { read(RunFile::Wave)?.filter(|b| b.len() <= MOST_WAVE) } else { None };
        // This Mac's own names for its files, and what only it can show.
        for k in ["log_path", "wave_path", "inputs_path", "netlist_path", "execution", "design_id", "created_at"] {
            row.remove(k);
        }
        // The account counts its own revisions; the hash of the tree says exactly which files ran.
        row.insert("design_revision".into(), json!(revision));
        row.insert("assertions".into(), self.assertions(run)?);
        let coverage: Vec<Value> = self.coverage(None, Some(run))?.into_iter().map(|c| json!({ "category": c["category"], "metric": c["metric"], "covered": c["covered"], "total": c["total"], "source": c["source"], "items": c["items"] })).collect();
        row.insert("coverage".into(), json!(coverage));
        row.retain(|_, v| !v.is_null());
        Ok(Some(Parcel { project, row, log, wave, inputs }))
    }

    fn note_sent(&self, run: &str, wave_sent: bool) -> std::result::Result<(), String> {
        self.db.execute("update run_uploads set done_at = ?2, wave_sent = ?3, last_error = null where run_id = ?1", params![run, now(), wave_sent]).map(|_| ()).map_err(sql)
    }
    fn note_not_sent(&self, run: &str, why: &Failure) -> std::result::Result<(), String> {
        // No connection isn't the run's fault, and a run the account refuses isn't sent again and again.
        let tries = if why.is_network() || ["signed_out", "session_expired"].contains(&why.code.as_str()) { 0 } else if why.status.is_none() || ["23514", "42501"].contains(&why.code.as_str()) { MOST_TRIES } else { 1 };
        self.db.execute("update run_uploads set tries = tries + ?2, last_error = ?3 where run_id = ?1", params![run, tries, why.message]).map(|_| ()).map_err(sql)
    }
}

/// Makes the record fit: first without the lists behind the coverage numbers, then without the single assertions.
fn fit(row: &mut Map<String, Value>) {
    let long = |row: &Map<String, Value>| Value::Object(row.clone()).to_string().len() > MOST_RECORD;
    if long(row) {
        for c in row.get_mut("coverage").and_then(Value::as_array_mut).into_iter().flatten() {
            c["items"] = json!([]);
        }
    }
    if long(row) {
        row.remove("assertions");
    }
}

fn send(shelf: &impl Shelf, remote: &Remote, run: &str) -> Result<()> {
    let Some(mut p) = shelf.with(|s| s.parcel(run))? else { return Ok(()) };
    let base = format!("{}/{}/{run}", remote.who.user, p.project);
    let mut there = vec![];
    for (bucket, end, kind, bytes, path, size) in [
        ("chip-lab-logs", "log", "text/plain", &p.log, "log_path", Some("log_bytes")),
        ("chip-lab-waves", "vcd.gz", "application/gzip", &p.wave, "wave_path", None),
        ("chip-lab-sim-inputs", "src.json.gz", "application/gzip", &p.inputs, "inputs_path", Some("inputs_bytes")),
    ] {
        for k in [Some(path), size].into_iter().flatten() {
            p.row.remove(k);
        }
        let Some(bytes) = bytes else { continue };
        let name = format!("{base}.{end}");
        remote.put_object(bucket, &name, kind, bytes)?;
        p.row.insert(path.into(), json!(name));
        if let Some(k) = size {
            p.row.insert(k.into(), json!(bytes.len()));
        }
        there.push((bucket, name));
    }
    fit(&mut p.row);
    match remote.record_run(&p.project, p.row) {
        Ok(gone) => {
            // The account keeps a number of runs for each project and leaves the files of the oldest to whoever adds one.
            for (bucket, list) in [("chip-lab-logs", "removed_logs"), ("chip-lab-waves", "removed_waves"), ("chip-lab-sim-inputs", "removed_inputs")] {
                let names: Vec<&str> = gone[list].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
                if !names.is_empty() {
                    let _ = remote.remove_objects(bucket, &names);
                }
            }
        }
        // It was recorded before, and only the answer was lost.
        Err(e) if e.code == "23505" => {}
        Err(e) => {
            if !e.is_network() {
                for (bucket, name) in &there {
                    let _ = remote.remove_objects(bucket, &[name]);
                }
            }
            return Err(e);
        }
    }
    shelf.with(|s| s.note_sent(run, p.wave.is_some()))?;
    Ok(())
}

/// Sends what is waiting. Answers whether anything changed.
pub(super) fn send_waiting(shelf: &impl Shelf, remote: &Remote, later: &mut HashMap<String, Later>, most: Duration) -> Result<bool> {
    let mut changed = false;
    for run in shelf.with(Store::to_send)?.into_iter().filter(|id| later.get(id).is_none_or(Later::is_due)).collect::<Vec<_>>() {
        let _one = lock(&ONE);
        match send(shelf, remote, &run) {
            Ok(()) => {
                later.remove(&run);
                changed = true;
            }
            Err(e) => {
                log::info!("a result wasn't sent to the account ({})", e.code);
                shelf.with(|s| s.note_not_sent(&run, &e))?;
                later.entry(run).or_default().put_off(most);
                if e.is_network() {
                    return Err(e);
                }
            }
        }
    }
    Ok(changed)
}

impl Remote<'_> {
    fn put_object(&self, bucket: &str, name: &str, kind: &str, bytes: &[u8]) -> Result<()> {
        self.session.ask_of(Part::Storage, self.who.account, |cloud, token| super::upload::put(cloud, token, bucket, name, kind, bytes))
    }
    fn remove_objects(&self, bucket: &str, names: &[&str]) -> Result<()> {
        self.session.ask_of(Part::Storage, self.who.account, |cloud, token| super::upload::remove(cloud, token, bucket, names))
    }
}

// ---------------------------------------------------------------------------------------------------- the pages

#[tauri::command(async)]
pub fn run_history(projects: Projects, id: String) -> std::result::Result<Value, String> {
    projects.with(|s| s.run_history(&id))
}
#[tauri::command(async)]
pub fn send_run(sync: State<super::Sync>, projects: Projects, id: String, wave: bool) -> std::result::Result<(), String> {
    projects.with(|s| s.send_run(&id, wave))?;
    sync.nudge(super::Nudge::Closed);
    Ok(())
}
#[tauri::command(async)]
pub fn set_storage_rule(projects: Projects, id: String, send: Send, keep_waves: i64) -> std::result::Result<(), String> {
    projects.with(|s| s.set_storage_rule(&id, send, keep_waves))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_record_that_is_too_long_loses_its_details_first() {
        let mut row = json!({ "id": "x", "coverage": [{ "metric": "line", "items": vec!["a line of source"; 3000] }], "assertions": [{ "label": "a" }] }).as_object().unwrap().clone();
        fit(&mut row);
        assert_eq!((row["coverage"][0]["items"].as_array().unwrap().len(), row["coverage"][0]["metric"].as_str(), row["assertions"].as_array().unwrap().len()), (0, Some("line"), 1));
        row.insert("assertions".into(), json!(vec![json!({ "message": "m".repeat(200) }); 400]));
        fit(&mut row);
        assert!(row.get("assertions").is_none());
    }
}
