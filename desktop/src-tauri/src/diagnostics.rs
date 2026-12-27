//! A report for Semitree's support: what the app and this Mac are, how the engines, the records and synchronization are
//! doing, and the last lines of the log. The person reads the whole text before anything is written, and it goes only
//! into a file that they choose; the app sends it nowhere. It holds no source code, no result, no name of a project, file,
//! folder or person, no address and no token: numbers and fixed words are put in one by one, and the log goes through
//! `clean` line by line.
use crate::{account::Session, commands::Projects, engine::Engines, offline::Checked, process, release, store::Store, updates::Updates};
use regex::Regex;
use serde_json::Value;
use std::{fmt::Write as _, path::Path, sync::Mutex};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

type Result<T> = std::result::Result<T, String>;

const LOG_LINES: usize = 300;
const MAX_STEPS: usize = 4000;

/// The text the person was shown last. Only this can be saved.
#[derive(Default)]
pub struct Shown(Mutex<Option<String>>);

/// Takes out of a line of the log what could name somebody or something. `names` are the ones this Mac knows.
struct Cleaner {
    names: Vec<String>,
    rules: Vec<(Regex, &'static str)>,
}
impl Cleaner {
    fn new(mut names: Vec<String>) -> Self {
        // The longest first, so that no part of one is left over. One or two letters would only cut words apart.
        names.retain(|n| n.trim().chars().count() > 2);
        names.sort_by_key(|n| std::cmp::Reverse(n.len()));
        names.dedup();
        let rule = |r: &str, to| (Regex::new(r).expect("a fixed pattern"), to);
        let rules = vec![
            rule(r"(?i)\b(?:https?|wss?|file|ssh|git)://\S+", "<address>"),
            rule(r"[\w.+%-]+@[\w-]+(?:\.[\w-]+)+", "<email>"),
            rule(r"\beyJ[\w-]+(?:\.[\w-]+)*", "<token>"),
            rule(r"(?i)\b(?:bearer|token|key|password|secret|code)\b[\s:=]+\S+", "<secret>"),
            rule(r"\b(?:sb_|gh[opsu]_|github_pat_|glpat-)[\w-]+", "<token>"),
            // A quoted text is a name somebody gave.
            rule("\"[^\"]*\"|“[^”]*”|‘[^’]*’|`[^`]*`", "<name>"),
            rule(r"(?:~|/[\w.@+-]+)/[^\s:,;)]*(?: [^\s:,;/)]+/[^\s:,;)]*)*", "<path>"),
            rule(r"(?i)\b[\w./+-]+\.(?:sv|svh|v|vh|vhd|vhdl|mem|hex|json|tcl|sdc|f|txt|md|zip|vcd|fst|gz|lib|lef|def)\b", "<file>"),
            rule(r"\b[0-9A-Za-z+/_-]{32,}={0,2}", "<removed>"),
        ];
        Self { names, rules }
    }
    fn clean(&self, line: &str) -> String {
        // Ids first of all: they are random, and tie the lines to a job. They would count as long secrets below.
        let id = Regex::new(r"\b([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b").expect("a fixed pattern");
        let mut out = id.replace_all(line, "id:$1").into_owned();
        for (rule, to) in &self.rules {
            out = rule.replace_all(&out, *to).into_owned();
        }
        for n in &self.names {
            let r = Regex::new(&format!("(?i){}", regex::escape(n))).expect("an escaped name");
            out = r.replace_all(&out, "<name>").into_owned();
        }
        out
    }
}

/// Names that must not get out: of the projects, their folders, the account, the person and the Mac.
fn names(store: &Store, session: &Session) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for p in store.list(false).unwrap_or_default().iter().chain(&store.list(true).unwrap_or_default()) {
        out.extend(["name", "top_module"].iter().filter_map(|k| p[*k].as_str().map(str::to_owned)));
        out.extend(p["folder"].as_str().and_then(|f| Path::new(f).file_name()).map(|n| n.to_string_lossy().into_owned()));
    }
    let status = session.status();
    for a in std::iter::once(&status["account"]).chain(status["others"].as_array().into_iter().flatten()) {
        for k in ["email", "name", "username"] {
            out.extend(a[k].as_str().map(str::to_owned));
        }
        out.extend(a["name"].as_str().into_iter().flat_map(str::split_whitespace).map(str::to_owned));
    }
    out.extend(["USER", "LOGNAME", "HOSTNAME"].iter().filter_map(|k| std::env::var(k).ok()));
    out.extend(release::system_value("kern.hostname").map(|h| h.trim_end_matches(".local").to_owned()));
    out
}

fn megabytes(bytes: u64) -> String {
    format!("{:.1} MB", bytes as f64 / 1e6)
}

fn numbers(out: &mut String, store: &Store) {
    let count = |sql: &str| store.db.query_row(sql, [], |r| r.get::<_, i64>(0)).map_or_else(|e| format!("not known ({e})"), |n| n.to_string());
    let _ = writeln!(out, "Schema: {}", count("pragma user_version"));
    let check = store.db.query_row("pragma quick_check(1)", [], |r| r.get::<_, String>(0)).unwrap_or_else(|e| e.to_string());
    let _ = writeln!(out, "Check of the records: {}", if check == "ok" { "ok" } else { "damaged" });
    for (label, sql) in [
        ("Projects", "select count(*) from projects where deleted_at is null"),
        ("Projects opened in their own folder", "select count(*) from projects where folder is not null and deleted_at is null"),
        ("Results", "select count(*) from runs"),
        ("Synchronized projects", "select count(*) from sync_state"),
        ("Changes waiting for the account", "select count(*) from sync_operations where finished_at is null and type <> 'download'"),
        ("Open conflicts", "select count(*) from conflicts where settled_at is null"),
    ] {
        let _ = writeln!(out, "{label}: {}", count(sql));
    }
    for (label, sql) in [
        ("Projects by sync status", "select status, count(*) from sync_state group by 1"),
        ("Changes by status", "select status, count(*) from sync_operations group by 1"),
        ("Results by outcome", "select coalesce(json_extract(row, '$.kind'), '?') || ' ' || coalesce(json_extract(row, '$.status'), '?'), count(*) from runs group by 1"),
    ] {
        let rows: Vec<String> = store
            .db
            .prepare(sql)
            .and_then(|mut q| q.query_map([], |r| Ok(format!("{} {}", r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?.collect())
            .unwrap_or_default();
        let _ = writeln!(out, "{label}: {}", if rows.is_empty() { "none".into() } else { rows.join(", ") });
    }
    let records = store.records_quietly();
    let _ = writeln!(out, "Size of the records: {}, {} backups", megabytes(records["bytes"].as_u64().unwrap_or(0)), records["backups"].as_array().map_or(0, Vec::len));
}

/// The end of the app's log, cleaned.
fn log_lines(app: &AppHandle, cleaner: &Cleaner) -> Vec<String> {
    let Ok(dir) = app.path().app_log_dir() else { return vec![] };
    let mut files: Vec<_> = std::fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "log")).map(|e| e.path()).collect();
    files.sort_by_key(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok());
    let text: String = files.iter().filter_map(|p| std::fs::read(p).ok()).map(|b| String::from_utf8_lossy(&b).into_owned()).collect();
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(LOG_LINES)..].iter().map(|l| cleaner.clean(l)).collect()
}

/// Puts the report together and keeps it, to be saved exactly as it was shown.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn diagnostics_preview(app: AppHandle, projects: Projects, session: State<Session>, engines: State<Engines>, checked: State<Checked>, updates: State<Updates>, shown: State<Shown>, steps: String, job: Option<String>) -> Result<String> {
    let mut out = String::new();
    let _ = writeln!(out, "Semitree Chip Lab: diagnostic report\nMade {}\n", crate::store::now());
    let _ = writeln!(out, "== The app\nVersion {}, build {}, channel {}\nBuilt for {}{}", app.package_info().version, release::BUILD, release::CHANNEL, std::env::consts::ARCH, if release::is_translated() { ", running through Rosetta" } else { "" });
    let _ = writeln!(out, "Updates: {}\n", updates.word());
    let _ = writeln!(out, "== This Mac\n{}\nModel: {}\nMemory: {} GB\n", release::system(), release::system_value("hw.model").unwrap_or_else(|| "not known".into()), process::installed_memory() >> 30);
    let _ = writeln!(out, "== The engines");
    match checked.found() {
        Some(v) => {
            let versions = v["versions"].as_object().cloned().unwrap_or_default();
            for (k, v) in &versions {
                let _ = writeln!(out, "{k}: {}", v.as_str().unwrap_or("?"));
            }
            let wrong: Vec<&str> = v["rows"].as_array().into_iter().flatten().filter(|r| r["ok"] != true).filter_map(|r| r["id"].as_str()).collect();
            let _ = writeln!(out, "Check of the app's parts: {}", if wrong.is_empty() { "ok".into() } else { format!("a problem with {}", wrong.join(", ")) });
        }
        None => out.push_str("The app's parts weren't checked yet.\n"),
    }
    out.push_str("Last jobs, newest first:\n");
    let recent = engines.recent();
    for r in recent.iter().filter(|r| job.as_ref().is_none_or(|j| *j == r.job)).take(20) {
        let word = |v: Value| v.as_str().unwrap_or("?").to_owned();
        let _ = writeln!(
            out, "  {} {} {}: {}{}, {} ms to load, {} ms, {} at most", r.started_at, r.job, word(serde_json::json!(r.kind)), word(serde_json::json!(r.end)),
            r.outcome.as_ref().filter(|o| o.len() < 40 && o.chars().all(|c| c.is_ascii_alphanumeric() || "-_ ".contains(c))).map(|o| format!(" ({o})")).unwrap_or_default(), r.load_ms, r.run_ms, megabytes(r.peak_memory)
        );
    }
    if recent.is_empty() {
        out.push_str("  none since the app was started\n");
    }
    let status = session.status();
    let _ = writeln!(out, "\n== Account and synchronization\nState: {}\nAccounts on this Mac: {}", status["state"].as_str().unwrap_or("?"), usize::from(!status["account"].is_null()) + status["others"].as_array().map_or(0, Vec::len));
    let cleaner = projects.with(|s| {
        numbers(&mut out, s);
        Ok(Cleaner::new(names(s, &session)))
    })?;
    let steps: String = steps.trim().chars().take(MAX_STEPS).collect();
    let _ = writeln!(out, "\n== What happened, in your own words (not changed)\n{}\n", if steps.is_empty() { "(nothing written)" } else { &steps });
    let _ = writeln!(out, "== The end of the app's log. Names, files, folders, addresses and long codes were taken out.");
    for l in log_lines(&app, &cleaner) {
        let _ = writeln!(out, "{l}");
    }
    *shown.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(out.clone());
    Ok(out)
}

/// Saves the report that was shown, in a file the person chooses. False if they cancelled.
#[tauri::command(async)]
pub fn diagnostics_save(app: AppHandle, window: WebviewWindow, shown: State<Shown>) -> Result<bool> {
    let text = shown.0.lock().unwrap_or_else(|e| e.into_inner()).clone().ok_or("Look at the report first.")?;
    #[cfg(feature = "self-test")]
    let given = crate::self_test::save_to("diagnostics").map(|p| p.with_extension("txt"));
    #[cfg(not(feature = "self-test"))]
    let given: Option<std::path::PathBuf> = None;
    let path = match given {
        Some(p) => Some(p),
        None => app.dialog().file().set_parent(&window).set_file_name("chip-lab-diagnostics.txt").blocking_save_file().map(|p| p.into_path().map_err(|e| e.to_string())).transpose()?,
    };
    let Some(path) = path else { return Ok(false) };
    std::fs::write(&path, text).map(|()| true).map_err(|e| format!("The report couldn't be saved: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_that_names_someone_or_something_gets_through() {
        let c = Cleaner::new(vec!["Secret Accelerator".into(), "priya".into(), "ab".into()]);
        for (line, not) in [
            ("[WARN] secret accelerator couldn't be opened", "ccelerator"),
            ("the folder /Users/priya/Work/tape out/rtl/core.sv can't be found", "tape"),
            ("the folder ~/Chips/alu can't be found", "alu"),
            ("alu_top.sv is damaged", "alu"),
            ("rtl/alu_top.sv: No such file", "alu"),
            ("signed in as someone@example.com", "example"),
            ("GET https://abcd.supabase.co/rest/v1/x?token=1", "abcd"),
            ("sent eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc-DEF_1", "eyJ"),
            ("Authorization: Bearer abc123", "abc123"),
            ("the code 123456 was refused", "123456"),
            ("ghp_0123456789abcdef", "0123"),
            ("the file \"my design\" is there twice", "design"),
            ("hash 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", "9f86"),
        ] {
            let out = c.clean(line);
            assert!(!out.to_lowercase().contains(&not.to_lowercase()), "{line} -> {out}");
        }
        assert_eq!(c.clean("[2026-12-27][08:00:01][INFO] offline check: ready in 412 ms"), "[2026-12-27][08:00:01][INFO] offline check: ready in 412 ms");
        assert_eq!(c.clean("job 0f8fad5b-d9cb-469f-a165-70867728950e crashed"), "job id:0f8fad5b crashed");
        assert_eq!(c.clean("about ab"), "about ab", "too short to be a name");
    }
}
