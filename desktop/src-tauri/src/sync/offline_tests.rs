//! Working without a connection for long, and everything that can go wrong on the way back: the queue on the disk, restarts,
//! interruptions, single files that are refused, conflicts that wait, deletions, and what may be removed from this Mac.
//! Against the same test copy of the account and the website's own code as tests.rs. Run by desktop/test-accounts.mjs.
use super::{
    records::Choice,
    service::{Awake, Typing},
    tests::{ask, files, shared, text, Files, Mac, Service},
    *,
};
use crate::{
    folder,
    store::{NewProject, Source},
};
use rusqlite::params;
use serde_json::Value;
use std::{
    fs,
    path::PathBuf,
    time::{Duration, Instant, SystemTime},
};

impl Mac<'_> {
    /// The app ends, however it ends, and is started again.
    fn restart(&self) {
        let root = self.desk.with(|s| Ok(s.root.clone())).unwrap();
        *lock(&self.desk.0) = Store::open(&root).unwrap();
        self.session.check(true);
    }
    /// The open rows of a project as "type path status", in the order of their paths.
    fn open_rows(&self, id: &str) -> Vec<String> {
        let mut l: Vec<_> = self.rows(id).iter().filter(|o| o["finishedAt"].is_null()).map(|o| format!("{} {} {}", o["type"].as_str().unwrap(), o["path"].as_str().unwrap_or("-"), o["status"].as_str().unwrap())).collect();
        l.sort();
        l
    }
    fn rows(&self, id: &str) -> Vec<Value> {
        self.desk.with(|s| s.operations(500)).unwrap().into_iter().filter(|o| o["project"] == id).collect()
    }
    fn exec(&self, sql: &str) {
        self.desk.with(|s| s.db.execute_batch(sql).map_err(|e| e.to_string())).unwrap();
    }
    fn dir_of(&self, id: &str) -> PathBuf {
        self.desk.with(|s| Ok(s.source_dir(&s.find(id)?.unwrap()))).unwrap()
    }
    /// As the watcher or a look at the disk does.
    fn look_at_disk(&self, id: &str) -> std::result::Result<(), String> {
        self.desk.with(|s| s.refreshed(id, Source::Outside)).map(|_| ())
    }
    fn web_edit(&self, id: &str, change: impl FnOnce(&mut Files)) {
        let (revision, mut f) = self.web_open(id);
        change(&mut f);
        assert_eq!(self.web_save(id, revision, &f)["status"], "saved");
    }
    /// One round of the service: everything that has something to do, and everything that is new in the account.
    fn sync_all(&self) {
        let (known, waiting) = self.desk.with(|s| s.synchronized()).unwrap();
        let there = self.remote().reconcile(&Value::Object(known)).unwrap();
        let moved = self.desk.with(|s| s.note_reconciled(&there)).unwrap();
        for id in waiting.into_iter().chain(moved).collect::<HashSet<_>>() {
            self.sync(&id).unwrap();
        }
    }
    fn standing(&self, id: &str) -> Value {
        self.desk.with(|s| s.standing()).unwrap().into_iter().find(|p| p["id"] == id).unwrap_or_default()
    }
    fn conflicts(&self, id: &str) -> Vec<Value> {
        self.state(id)["conflicts"].as_array().unwrap().clone()
    }
}
impl Service {
    fn requests(&self) -> Vec<(String, i64)> {
        ask(&format!("{}/__test/requests", self.cloud), &json!({})).as_array().unwrap().iter().map(|r| (r["what"].as_str().unwrap().to_owned(), r["bytes"].as_i64().unwrap())).collect()
    }
}
fn count(requests: &[(String, i64)], what: &str) -> usize {
    requests.iter().filter(|(r, _)| r.contains(what)).count()
}

#[test]
fn every_change_is_queued_on_the_disk_with_what_it_was_made_from() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "queue@example.test");
    // Asked for without a connection: the project itself and each of its files wait.
    let id = mac.create(&[("rtl/top.sv", "module top; endmodule\n"), ("rtl/sub.sv", "module sub; endmodule\n"), ("tb/t.sv", "module t; endmodule\n"), ("notes.md", "notes\n")]);
    mac.desk.with(|s| s.link(&id)).unwrap();
    assert_eq!(mac.open_rows(&id), ["add notes.md pending", "add rtl/sub.sv pending", "add rtl/top.sv pending", "add tb/t.sv pending", "create-project - pending"]);
    let ids = |mac: &Mac| mac.rows(&id).iter().map(|o| (o["path"].clone(), o["file"].clone(), o["id"].clone(), o["revisionId"].clone())).collect::<Vec<_>>();
    let made = ids(&mac);
    mac.restart();
    assert_eq!(ids(&mac), made, "the same rows, files and revisions after a restart");
    mac.sync(&id).unwrap();
    assert!(mac.open_rows(&id).is_empty());
    for (path, file, _, revision) in made.iter().filter(|(p, ..)| p.is_string()) {
        let r = &mac.revisions(&id, path.as_str().unwrap())[0];
        assert_eq!((&r["file"], &r["id"]), (file, revision), "the ids it was queued with");
    }

    // One of each kind, a whole folder and the project's settings among them.
    mac.edit(&id, |f| {
        f.insert("rtl/top.sv".into(), text("top", "edited"));
        f.insert("rtl/new.sv".into(), text("new", "new"));
        f.remove("notes.md");
        let t = f.remove("tb/t.sv").unwrap();
        f.insert("sim/bench/t.sv".into(), t);
    });
    mac.edit(&id, |f| {
        let t = f.remove("rtl/sub.sv").unwrap();
        f.insert("rtl/part.sv".into(), t);
    });
    mac.desk.with(|s| s.rename(&id, "Counter two", None)).unwrap();
    assert_eq!(mac.open_rows(&id), ["add rtl/new.sv pending", "delete notes.md pending", "move sim/bench/t.sv pending", "rename rtl/part.sv pending", "settings - pending", "update rtl/top.sv pending"]);
    let rows = mac.rows(&id);
    let row = |path: &str| rows.iter().find(|o| o["path"] == path && o["finishedAt"].is_null()).unwrap();
    assert_eq!((row("sim/bench/t.sv")["previous"].as_str(), row("sim/bench/t.sv")["folder"].as_str()), (Some("tb/t.sv"), Some("tb → sim/bench")));
    // What the brief asks to be known of each: ids, hash, base, revision, time, device, state.
    let top = row("rtl/top.sv");
    let before = mac.revisions(&id, "rtl/top.sv");
    assert_eq!((&top["file"], &top["baseRevisionId"], &top["baseRevision"], &top["device"]), (&before[0]["file"], &before[0]["id"], &json!(mac.linked(&id).revision), &json!(mac.remote().who.device)));
    assert_eq!(top["sha256"], crate::schema::sha256(text("top", "edited").as_bytes()));
    assert!(["id", "revisionId", "modifiedAt", "createdAt"].iter().all(|k| top[k].is_string()) && top["localRevision"].is_i64() && top["tries"] == 0);
    // Edited again: the same row, another revision. Undone: nothing left to do.
    mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "edited again"))));
    let again = mac.rows(&id);
    let now = again.iter().find(|o| o["path"] == "rtl/top.sv" && o["finishedAt"].is_null()).unwrap();
    assert!(now["id"] == top["id"] && now["revisionId"] != top["revisionId"]);
    mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), "module top; endmodule\n".into())));
    assert!(!mac.open_rows(&id).iter().any(|r| r.contains("rtl/top.sv")));
    // The trash is a request to the account too.
    mac.desk.with(|s| s.trash(&id, true)).unwrap();
    assert!(mac.open_rows(&id).contains(&"trash - pending".into()));
    mac.desk.with(|s| s.trash(&id, false)).unwrap();
    assert!(!mac.open_rows(&id).iter().any(|r| r.starts_with("trash")));

    // A failed request keeps its rows, with the try and the reason, over a restart.
    service.faults(json!([{ "match": "chip_lab_sync_commit", "action": "lose-request", "times": 1 }]));
    assert!(mac.sync(&id).is_err());
    let failed = mac.rows(&id).into_iter().find(|o| o["path"] == "rtl/new.sv" && o["finishedAt"].is_null()).unwrap();
    assert_eq!((failed["status"].as_str(), failed["tries"].as_i64(), failed["error"].is_string(), failed["attemptedAt"].is_string()), (Some("retry"), Some(1), true, true));
    mac.restart();
    assert_eq!(mac.open_rows(&id).len(), 5);
    mac.sync(&id).unwrap();
    mac.agreed(&id);
    assert!(mac.open_rows(&id).is_empty());
    let done = mac.rows(&id).into_iter().find(|o| o["id"] == failed["id"]).unwrap();
    assert_eq!((done["status"].as_str(), done["tries"].as_i64()), (Some("committed"), Some(2)));
    assert_eq!(mac.revisions(&id, "sim/bench/t.sv").len(), 2);
    assert_eq!(mac.web(json!({ "do": "open", "id": id }))["name"], "Counter two");
}

#[test]
fn a_damaged_queue_is_made_again_and_nothing_is_sent_twice() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "damage@example.test");
    let id = shared(&mac);
    let revisions = |path: &str| mac.revisions(&id, path).len();
    for (n, damage) in [
        "delete from sync_operations",
        "update sync_pending set request = '{\"half\": '",
        "update sync_pending set files = 'x'",
        "update sync_operations set batch = 'nobody', status = 'uploading'",
        "update sync_operations set payload = 'gone', path = 'elsewhere.sv', status = 'failed'",
        "delete from sync_pending",
    ]
    .iter()
    .enumerate()
    {
        let before = (revisions("rtl/top.sv"), revisions("rtl/sub.sv"));
        // Interrupted in the middle of being sent. In every second round the account has carried it out already.
        mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", &format!("before damage {n}")))));
        service.faults(json!([{ "match": "chip_lab_sync_commit", "action": if n % 2 == 0 { "lose-answer" } else { "lose-request" }, "times": 1 }]));
        assert!(mac.sync(&id).is_err());
        mac.edit(&id, |f| drop(f.insert("rtl/sub.sv".into(), text("sub", &format!("after the request {n}")))));
        mac.exec(damage);
        mac.restart();
        assert!(!mac.open_rows(&id).is_empty(), "{damage}");
        mac.sync(&id).unwrap();
        let f = mac.agreed(&id);
        assert!(f["rtl/top.sv"].contains(&format!("damage {n}")) && f["rtl/sub.sv"].contains(&format!("request {n}")), "{damage}");
        assert_eq!((revisions("rtl/top.sv"), revisions("rtl/sub.sv")), (before.0 + 1, before.1 + 1), "{damage}");
    }
    // A text the records lost is read from the project's own file again.
    mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "still on the disk"))));
    mac.exec(&format!("pragma foreign_keys = off; delete from texts where sha256 = '{}'", crate::schema::sha256(text("top", "still on the disk").as_bytes())));
    mac.restart();
    assert!(mac.desk.with(|s| s.setting("repaired")).unwrap().is_some());
    mac.sync(&id).unwrap();
    assert!(mac.agreed(&id)["rtl/top.sv"].contains("still on the disk"));
}

#[test]
fn a_long_time_offline_with_several_projects_and_restarts() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "train@example.test");
    let ids: Vec<String> = (0..4).map(|_| shared(&mac)).collect();
    let before = service.number(&format!("select count(*) from public.chip_lab_file_revisions r join public.chip_lab_designs d on d.id = r.project_id where d.user_id = '{}'", mac.user()));
    service.requests();
    // Three sittings without a connection, with the Mac switched off in between. Nothing is asked of anybody.
    let root = mac.desk.with(|s| Ok(s.root.clone())).unwrap();
    for day in 0..3 {
        *lock(&mac.desk.0) = Store::open(&root).unwrap();
        for id in &ids[..3] {
            for n in 0..5 {
                mac.edit(id, |f| drop(f.insert("rtl/top.sv".into(), text("top", &format!("day {day}, save {n}")))));
            }
        }
    }
    let new = mac.create(&[("rtl/fresh.sv", "module fresh; endmodule\n")]);
    mac.desk.with(|s| s.link(&new)).unwrap();
    // As if it had been last week.
    mac.exec("update sync_operations set created_at = '2026-01-01T00:00:00.000Z', modified_at = '2026-01-01T00:00:00.000Z' where finished_at is null");
    *lock(&mac.desk.0) = Store::open(&root).unwrap();
    assert_eq!(service.requests().len(), 0);
    assert_eq!((mac.open_rows(&ids[0]), mac.open_rows(&ids[3])), (vec!["update rtl/top.sv pending".to_owned()], vec![]));
    // Meanwhile, on the website: another file of the second, the same file of the third, the fourth renamed.
    mac.web_edit(&ids[1], |f| drop(f.insert("rtl/sub.sv".into(), text("sub", "website"))));
    mac.web_edit(&ids[2], |f| drop(f.insert("rtl/top.sv".into(), text("top", "website"))));
    mac.web(json!({ "do": "name", "id": ids[3], "name": "Renamed meanwhile" }));
    service.requests();

    mac.sync_all();
    let sent = service.requests();
    for id in [&ids[0], &ids[1], &ids[3], &new] {
        mac.agreed(id);
        assert_eq!(mac.standing(id)["state"], "synced");
    }
    assert!(mac.files(&ids[1])["rtl/sub.sv"].contains("website") && mac.files(&ids[1])["rtl/top.sv"].contains("day 2, save 4"));
    assert_eq!(mac.standing(&ids[2])["state"], "conflict");
    assert!(mac.files(&ids[2])["rtl/top.sv"].contains("day 2, save 4"));
    // Fifteen saves of one file are one revision, and nothing else of the project was sent again: two edits here, one new file,
    // and the website's two.
    let after = service.number(&format!("select count(*) from public.chip_lab_file_revisions r join public.chip_lab_designs d on d.id = r.project_id where d.user_id = '{}'", mac.user()));
    assert_eq!(after - before, 5);
    assert_eq!((count(&sent, "chip_lab_sync_commit"), count(&sent, "chip_lab_sync_create")), (2, 1), "{sent:?}");
    // Nothing is left to do, and asking again sends nothing.
    mac.resolve(&ids[2], Choice::Mine);
    mac.sync_all();
    service.requests();
    mac.sync_all();
    let idle = service.requests();
    assert_eq!(idle.iter().filter(|(r, _)| r.contains("/rpc/")).count(), 1, "one comparison for all projects: {idle:?}");
}

#[test]
fn one_file_that_is_refused_does_not_hold_up_the_others() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "refused@example.test");
    let id = shared(&mac);
    for sql in [
        "create or replace function public.test_refuse() returns trigger language plpgsql as $f$ begin if new.path like '%refused%' then raise exception 'That name is taken by the test' using errcode = 'check_violation'; end if; return new; end $f$",
        "create or replace trigger test_refuse before insert or update on public.chip_lab_files for each row execute function public.test_refuse()",
    ] {
        service.sql(sql);
    }
    mac.edit(&id, |f| {
        f.insert("rtl/refused.sv".into(), text("refused", "x"));
        f.insert("rtl/good.sv".into(), text("good", "x"));
        f.insert("rtl/top.sv".into(), text("top", "goes on"));
    });
    mac.sync(&id).unwrap();
    assert_eq!(mac.open_rows(&id), ["add rtl/refused.sv failed"]);
    let state = mac.state(&id);
    assert_eq!(state["status"], "error");
    assert!(state["message"].as_str().unwrap().contains("rtl/refused.sv: That name is taken by the test"), "{state}");
    let there = mac.web_open(&id).1;
    assert!(there["rtl/top.sv"].contains("goes on") && there.contains_key("rtl/good.sv") && !there.contains_key("rtl/refused.sv"));
    // Later changes go on too, together, and the refused one isn't sent again and again.
    mac.edit(&id, |f| {
        f.insert("rtl/top.sv".into(), text("top", "further"));
        f.insert("rtl/sub.sv".into(), text("sub", "further"));
    });
    service.requests();
    mac.sync(&id).unwrap();
    assert_eq!(count(&service.requests(), "chip_lab_sync_commit"), 1);
    assert!(mac.web_open(&id).1["rtl/sub.sv"].contains("further"));
    mac.restart();
    assert_eq!(mac.open_rows(&id), ["add rtl/refused.sv failed"]);
    // The reason is gone: once asked to, it goes.
    service.sql("drop function public.test_refuse() cascade");
    mac.desk.with(|s| s.retry_failed(Some(&id))).unwrap();
    mac.sync(&id).unwrap();
    assert_eq!(mac.agreed(&id).len(), 4);

    // The same for the storage of large files: refused for good, or in trouble for a while.
    let rom = |c: &str| format!("// {}\n", c.repeat(480_000));
    let big = mac.create(&[("rtl/top.sv", "module top; endmodule\n"), ("rtl/a.sv", &rom("a")), ("rtl/b.sv", &rom("b")), ("rtl/c.sv", &rom("c"))]);
    mac.desk.with(|s| s.link(&big)).unwrap();
    for (action, status) in [("error", "retry"), ("refuse", "failed")] {
        service.faults(json!([{ "match": "/storage/v1/upload/resumable", "action": action, "times": 99 }]));
        let _ = mac.sync(&big);
        mac.edit(&big, |f| drop(f.insert("rtl/top.sv".into(), text("top", action))));
        let _ = mac.sync(&big);
        assert_eq!(mac.open_rows(&big).iter().filter(|r| r.ends_with(status)).count(), 1, "{:?}", mac.open_rows(&big));
        assert_eq!(mac.open_rows(&big).len(), 1);
        assert!(mac.web_open(&big).1["rtl/top.sv"].contains(action));
    }
    service.faults(json!([]));
    mac.desk.with(|s| s.retry_failed(None)).unwrap();
    mac.sync(&big).unwrap();
    assert_eq!((mac.state(&big)["status"].as_str(), mac.open_rows(&big).len(), mac.state(&big)["largeFiles"].as_i64()), (Some("synced"), 0, Some(1)));
}

#[test]
fn files_in_conflict_wait_while_the_others_go_on() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "apart@example.test");
    let start: Vec<(String, String)> = ["top", "sub", "alu", "old", "gone"].iter().map(|n| (format!("rtl/{n}.sv"), format!("module {n};\n  wire a;\n  wire b;\n  wire c;\n  wire d;\nendmodule\n"))).collect();
    let id = mac.create(&start.iter().map(|(p, t)| (p.as_str(), t.as_str())).collect::<Vec<_>>());
    mac.desk.with(|s| s.link(&id)).unwrap();
    mac.sync(&id).unwrap();
    let first = mac.agreed(&id);
    // Both sides, far apart in one file, on the same line of another, a deletion each way, and one file each alone.
    mac.web_edit(&id, |f| {
        f.insert("rtl/top.sv".into(), first["rtl/top.sv"].replace("wire a;", "logic a;"));
        f.insert("rtl/sub.sv".into(), first["rtl/sub.sv"].replace("wire b;", "logic b;"));
        f.remove("rtl/old.sv");
        f.insert("rtl/gone.sv".into(), text("gone", "website"));
        f.insert("rtl/from_web.sv".into(), text("from_web", "website"));
    });
    mac.edit(&id, |f| {
        f.insert("rtl/top.sv".into(), first["rtl/top.sv"].replace("wire d;", "wire [7:0] d;"));
        f.insert("rtl/sub.sv".into(), first["rtl/sub.sv"].replace("wire b;", "wire [7:0] b;"));
        f.insert("rtl/old.sv".into(), text("old", "written here"));
        f.remove("rtl/gone.sv");
        f.insert("rtl/alu.sv".into(), text("alu", "written here"));
    });
    mac.sync(&id).unwrap();
    let kinds = |mac: &Mac| mac.conflicts(&id).iter().map(|c| format!("{} {}", c["kind"].as_str().unwrap(), c["path"].as_str().unwrap())).collect::<Vec<_>>();
    let all = ["deleted-here rtl/gone.sv", "deleted-there rtl/old.sv", "changed-both rtl/sub.sv", "changed-both rtl/top.sv"];
    assert_eq!(kinds(&mac).into_iter().collect::<HashSet<_>>(), all.map(str::to_owned).into());
    // The rest is in step on both sides, and each copy of the four is as it was.
    let (here, there) = (mac.files(&id), mac.web_open(&id).1);
    assert!(here.contains_key("rtl/from_web.sv") && there["rtl/alu.sv"].contains("written here"));
    assert!(here["rtl/sub.sv"].contains("wire [7:0] b") && there["rtl/sub.sv"].contains("logic b"));
    assert!(here["rtl/old.sv"].contains("written here") && !there.contains_key("rtl/old.sv") && !here.contains_key("rtl/gone.sv") && there["rtl/gone.sv"].contains("website"));
    assert_eq!(mac.open_rows(&id), ["delete rtl/gone.sv conflict", "update rtl/old.sv conflict", "update rtl/sub.sv conflict", "update rtl/top.sv conflict"]);
    assert_eq!((mac.state(&id)["status"].as_str(), mac.standing(&id)["state"].as_str()), (Some("conflict"), Some("conflict")));
    // They wait as long as it takes: through restarts, lost connections and other changes in both directions.
    for n in 0..3 {
        mac.restart();
        mac.edit(&id, |f| drop(f.insert("rtl/alu.sv".into(), text("alu", &format!("meanwhile {n}")))));
        mac.web_edit(&id, |f| drop(f.insert("rtl/from_web.sv".into(), text("from_web", &format!("meanwhile {n}")))));
        service.faults(json!([{ "match": "chip_lab_sync_commit", "action": "lose-answer", "times": 1 }]));
        assert!(mac.sync(&id).is_err());
        assert_eq!(mac.state(&id)["status"], "conflict");
        mac.session.check(true);
        mac.sync(&id).unwrap();
        assert_eq!(kinds(&mac).len(), 4);
        assert!(mac.files(&id)["rtl/from_web.sv"].contains(&format!("meanwhile {n}")) && mac.web_open(&id).1["rtl/alu.sv"].contains(&format!("meanwhile {n}")));
        assert!(mac.files(&id)["rtl/sub.sv"].contains("wire [7:0] b") && mac.web_open(&id).1["rtl/sub.sv"].contains("logic b"));
    }

    // What the conflict screen gets, and the merge it offers.
    let of = |path: &str| mac.conflicts(&id).into_iter().find(|c| c["path"] == path).unwrap();
    let look = |path: &str| {
        let c = of(path);
        mac.desk.with(|s| s.conflict(&id, c["file"].as_str().unwrap())).unwrap()
    };
    let c = look("rtl/top.sv");
    assert_eq!((c["base"]["text"].as_str(), c["merge"]["clean"].as_bool(), c["merge"]["why"].is_null()), (Some(&*first["rtl/top.sv"]), Some(true), true));
    assert!(c["base"]["revision"] == 1 && c["theirs"]["revision"].as_i64() > Some(1), "{} {}", c["base"], c["theirs"]);
    let merged: String = c["merge"]["pieces"].as_array().unwrap().iter().map(|p| ["text", "mine", "theirs"].iter().find_map(|k| p[k].as_str()).unwrap()).collect();
    assert_eq!(merged, first["rtl/top.sv"].replace("wire a;", "logic a;").replace("wire d;", "wire [7:0] d;"));
    assert_eq!((look("rtl/sub.sv")["merge"]["clean"].as_bool(), look("rtl/sub.sv")["merge"]["why"].as_str(), look("rtl/old.sv")["merge"]["why"].as_str()), (Some(false), Some("overlap"), Some("deleted")));
    assert!(kinds(&mac).len() == 4, "looking changes nothing");

    // The merged text is confirmed without a connection. It is kept, and carried out when there is one.
    let theirs = look("rtl/top.sv")["theirs"]["revisionId"].clone();
    mac.choose(&id, &of("rtl/top.sv"), Choice::Merged, Some(merged.clone()));
    service.faults(json!([{ "match": "chip_lab_sync_manifest", "action": "lose-request", "times": 1 }]));
    assert!(mac.sync(&id).is_err());
    mac.restart();
    assert_eq!(of("rtl/top.sv")["chosen"], "merged");
    mac.sync(&id).unwrap();
    assert_eq!((mac.files(&id)["rtl/top.sv"].as_str(), mac.web_open(&id).1["rtl/top.sv"].as_str(), kinds(&mac).len()), (merged.as_str(), merged.as_str(), 3));
    // It is a revision made from the account's, and neither side's text is lost.
    assert_eq!(mac.revisions(&id, "rtl/top.sv").last().unwrap()["parent_id"], theirs);
    let has = |t: &str| service.number(&format!("select count(*) from public.chip_lab_file_contents where project_id = '{id}' and content = '{t}'"));
    assert_eq!((has(&first["rtl/top.sv"].replace("wire a;", "logic a;")), has(&merged)), (1, 1));
    let kept = |t: &str| mac.desk.with(|s| s.versions(&id)?.iter().map(|v| s.version(v["id"].as_str().unwrap())).collect::<std::result::Result<Vec<_>, _>>()).unwrap().iter().flatten().any(|v| v["files"].as_object().unwrap().values().any(|x| x == t));
    assert!(kept(&first["rtl/top.sv"].replace("wire d;", "wire [7:0] d;")));

    // The others one at a time, each in another way.
    mac.choose(&id, &of("rtl/sub.sv"), Choice::Both, None);
    mac.sync(&id).unwrap();
    assert!(mac.files(&id)["rtl/sub_this_mac.sv"].contains("wire [7:0] b") && mac.files(&id)["rtl/sub.sv"].contains("logic b"));
    mac.choose(&id, &of("rtl/gone.sv"), Choice::Theirs, None);
    mac.choose(&id, &of("rtl/old.sv"), Choice::Mine, None);
    mac.sync(&id).unwrap();
    let f = mac.agreed(&id);
    assert!(f["rtl/gone.sv"].contains("website") && f["rtl/old.sv"].contains("written here") && kinds(&mac).is_empty());
    assert_eq!(mac.revisions(&id, "rtl/old.sv").iter().map(|r| r["change"].as_str().unwrap()).collect::<Vec<_>>(), ["created", "deleted", "restored"]);
    let settled: Vec<String> = mac.desk.with(|s| s.db.prepare("select kept from conflicts where project_id = ? and settled_at is not null order by path").unwrap().query_map([&id], |r| r.get(0)).unwrap().collect::<rusqlite::Result<_>>().map_err(|e| e.to_string())).unwrap();
    assert_eq!(settled, ["other", "mine", "both", "merged"]);

    // Edited after the choice, before it could be carried out: asked again.
    mac.web_edit(&id, |f| drop(f.insert("rtl/alu.sv".into(), text("alu", "website"))));
    mac.edit(&id, |f| drop(f.insert("rtl/alu.sv".into(), text("alu", "Mac"))));
    mac.sync(&id).unwrap();
    mac.choose(&id, &of("rtl/alu.sv"), Choice::Theirs, None);
    mac.edit(&id, |f| drop(f.insert("rtl/alu.sv".into(), text("alu", "Mac, after choosing"))));
    mac.sync(&id).unwrap();
    assert_eq!((mac.state(&id)["status"].as_str(), of("rtl/alu.sv")["chosen"].is_null()), (Some("conflict"), true));
    assert!(mac.files(&id)["rtl/alu.sv"].contains("after choosing"));
    // Both sides came to the same text by themselves.
    mac.edit(&id, |f| drop(f.insert("rtl/alu.sv".into(), text("alu", "website"))));
    mac.sync(&id).unwrap();
    mac.agreed(&id);
}

#[test]
fn where_names_are_disputed_the_whole_project_waits_and_choices_add_up() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "names@example.test");
    let id = shared(&mac);
    mac.web_edit(&id, |f| {
        f.insert("rtl/fifo.sv".into(), text("fifo", "website"));
        f.insert("rtl/top.sv".into(), text("top", "website"));
    });
    mac.edit(&id, |f| {
        f.insert("rtl/fifo.sv".into(), text("fifo", "Mac"));
        f.insert("rtl/top.sv".into(), text("top", "Mac"));
        f.insert("rtl/other.sv".into(), text("other", "Mac"));
    });
    mac.sync(&id).unwrap();
    assert_eq!(mac.conflicts(&id).len(), 2);
    assert!(!mac.web_open(&id).1.contains_key("rtl/other.sv"));
    let of = |path: &str| mac.conflicts(&id).into_iter().find(|c| c["path"] == path).unwrap();
    mac.choose(&id, &of("rtl/top.sv"), Choice::Mine, None);
    mac.sync(&id).unwrap();
    assert_eq!((of("rtl/top.sv")["chosen"].as_str(), mac.state(&id)["status"].as_str()), (Some("mine"), Some("conflict")));
    mac.choose(&id, &of("rtl/fifo.sv"), Choice::Both, None);
    mac.sync(&id).unwrap();
    let f = mac.agreed(&id);
    assert!(f["rtl/top.sv"].contains("Mac") && f["rtl/fifo.sv"].contains("website") && f["rtl/fifo_this_mac.sv"].contains("Mac") && f.contains_key("rtl/other.sv"));
}

#[test]
fn files_that_disappear_are_not_simply_deleted() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "disappear@example.test");
    // In a folder of the person's, on a disk that can be taken out.
    let disk = tempfile::tempdir().unwrap();
    let chip = disk.path().join("disk/chip");
    fs::create_dir_all(&chip).unwrap();
    for n in 0..5 {
        fs::write(chip.join(format!("m{n}.sv")), format!("module m{n}; endmodule\n")).unwrap();
    }
    let (id, _) = mac.desk.with(|s| s.open_folder(&chip, None)).unwrap();
    mac.desk.with(|s| s.link(&id)).unwrap();
    mac.sync(&id).unwrap();
    assert_eq!(mac.agreed(&id).len(), 5);
    let there = |mac: &Mac| mac.web_open(&id).1.len();
    // The disk is taken out: no deletion, here or there, and it goes on when it is back.
    // A renamed folder stands in for the disk, and a Mac may find that again through its bookmark, unlike a disk that isn't there.
    mac.exec("update projects set bookmark = null");
    fs::rename(disk.path().join("disk"), disk.path().join("out")).unwrap();
    assert!(mac.look_at_disk(&id).is_err() && mac.sync(&id).is_err());
    let mut seen = HashMap::new();
    assert!(!mac.desk.with(|s| Ok(s.compare_with_disk(&id, &mut seen))).unwrap());
    assert_eq!((mac.open_rows(&id).len(), there(&mac)), (0, 5));
    fs::rename(disk.path().join("out"), disk.path().join("disk")).unwrap();
    mac.sync(&id).unwrap();
    assert_eq!(mac.agreed(&id).len(), 5);
    // The folder is there and empty: that isn't believed without asking.
    for n in 0..5 {
        fs::rename(chip.join(format!("m{n}.sv")), disk.path().join(format!("m{n}.sv"))).unwrap();
    }
    assert!(mac.desk.with(|s| Ok(s.compare_with_disk(&id, &mut seen))).unwrap(), "no event told of it");
    mac.sync(&id).unwrap();
    assert_eq!((mac.state(&id)["held"].as_i64(), mac.state(&id)["status"].as_str(), there(&mac)), (Some(5), Some("waiting"), 5));
    mac.restart();
    assert_eq!(mac.state(&id)["held"], 5);
    mac.desk.with(|s| s.settle_deletions(&id, false)).unwrap();
    mac.sync(&id).unwrap();
    assert_eq!((mac.agreed(&id).len(), fs::read_dir(&chip).unwrap().count()), (5, 5));
    // They come back by themselves: nothing to ask any more.
    fs::rename(&chip, disk.path().join("aside")).unwrap();
    fs::create_dir(&chip).unwrap();
    mac.look_at_disk(&id).unwrap();
    assert_eq!(mac.state(&id)["held"], 5);
    fs::remove_dir(&chip).unwrap();
    fs::rename(disk.path().join("aside"), &chip).unwrap();
    mac.look_at_disk(&id).unwrap();
    assert_eq!((mac.state(&id)["held"].as_i64(), mac.open_rows(&id).len()), (Some(0), 0));

    // One file deleted in Finder is a deletion. The project stays, and so does the text, to be brought back.
    fs::remove_file(chip.join("m0.sv")).unwrap();
    mac.look_at_disk(&id).unwrap();
    mac.sync(&id).unwrap();
    assert_eq!(mac.agreed(&id).len(), 4);
    assert!(!mac.revisions(&id, "m0.sv").last().unwrap()["deleted_at"].is_null(), "a marker is left in the account");
    mac.restart();
    let gone = mac.desk.with(|s| s.deleted_files()).unwrap();
    assert_eq!((gone.len(), gone[0]["path"].as_str(), gone[0]["sent"].as_bool(), gone[0]["source"].as_str()), (1, Some("m0.sv"), Some(true), Some("outside")));
    fs::write(chip.join("m0.sv"), "module other; endmodule\n").unwrap();
    mac.desk.with(|s| s.restore_deleted(gone[0]["id"].as_i64().unwrap())).unwrap();
    mac.sync(&id).unwrap();
    let f = mac.agreed(&id);
    assert_eq!((f["m0.sv"].as_str(), f["m0_restored.sv"].as_str()), ("module other; endmodule\n", "module m0; endmodule\n"));
    assert!(mac.desk.with(|s| s.deleted_files()).unwrap().is_empty());
    // All of them, and the person means it: the account keeps at least one file of a project, so the last one stays and says why.
    for f in fs::read_dir(&chip).unwrap().flatten().filter(|f| f.file_name() != "m1.sv") {
        fs::remove_file(f.path()).unwrap();
    }
    mac.look_at_disk(&id).unwrap();
    mac.sync(&id).unwrap();
    assert_eq!(there(&mac), 6);
    mac.desk.with(|s| s.settle_deletions(&id, true)).unwrap();
    mac.sync(&id).unwrap();
    assert_eq!(mac.agreed(&id).len(), 1);
}

#[test]
fn downloads_are_checked_and_go_on_where_they_stopped() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "download@example.test");
    // Two answers' worth of text, and a large file in storage.
    let rom = |c: usize| format!("module rom{c};\n// {}\nendmodule\n", "x".repeat(3_000) + &c.to_string());
    let id = shared(&mac);
    let other = Mac::new(&service, "download@example.test");
    copy_here(&other.desk, &other.remote(), &id).unwrap();
    for part in 0..2 {
        mac.edit(&id, |f| f.extend((0..45).map(|n| (format!("rtl/rom{}.sv", part * 45 + n), rom(part * 45 + n)))));
        mac.sync(&id).unwrap();
    }
    // The second of two answers never arrives. What came is kept, over a restart too, and only the rest is asked for again.
    service.requests();
    service.faults(json!([{ "match": "GET /storage/v1/object", "action": "lose-request", "times": 1 }]));
    assert_eq!(other.sync(&id).unwrap_err().code, "network");
    let got = service.requests();
    assert!(other.files(&id).len() == 2, "no half of a revision is shown as the project");
    let open = other.open_rows(&id);
    assert!(!open.is_empty() && open.iter().all(|r| r.starts_with("download ") && r.ends_with(" retry")), "{open:?}");
    let texts = count(&got, "chip_lab_sync_download");
    assert!(texts >= 1);
    other.restart();
    other.sync(&id).unwrap();
    assert_eq!(count(&service.requests(), "chip_lab_sync_download"), 0, "no text is downloaded twice");
    assert_eq!((other.files(&id), other.open_rows(&id).len()), (mac.files(&id), 0));
    // Only what changed is downloaded.
    mac.edit(&id, |f| drop(f.insert("rtl/rom3.sv".into(), rom(1003))));
    mac.sync(&id).unwrap();
    other.sync(&id).unwrap();
    assert_eq!(other.rows(&id).iter().filter(|o| o["type"] == "download" && o["path"] == "rtl/rom3.sv").count(), 2);
    assert_eq!(other.rows(&id).iter().filter(|o| o["type"] == "download").count(), 91);
    // An answer that was changed on its way is noticed, and never becomes a file.
    mac.edit(&id, |f| {
        f.insert("rtl/top.sv".into(), text("top", "whole"));
        f.insert("rtl/sub.sv".into(), text("sub", "whole"));
    });
    mac.sync(&id).unwrap();
    service.faults(json!([{ "match": "chip_lab_sync_download", "action": "corrupt", "times": 1 }]));
    let e = other.sync(&id).unwrap_err();
    assert!(e.message.contains("didn't arrive whole"), "{}", e.message);
    assert!(!other.files(&id)["rtl/top.sv"].contains("whole") && other.state(&id)["status"] == "error");
    other.sync(&id).unwrap();
    assert_eq!(other.files(&id), mac.files(&id));
    // A copy that was asked for and interrupted is still wanted after a restart.
    let third = Mac::new(&service, "download@example.test");
    third.desk.with(|s| s.want_copy(&id, true)).unwrap();
    third.restart();
    assert_eq!(third.desk.with(|s| s.wanted_copies()).unwrap(), [id.clone()]);
}

#[test]
fn the_session_ends_while_working_offline_and_accounts_stay_apart() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "expired@example.test");
    let id = shared(&mac);
    mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "written after the session ended"))));
    // Ended everywhere while the Mac was away.
    ask(&format!("{}/__test/expire-sessions", service.cloud), &json!({}));
    mac.session.check(true);
    assert_eq!(mac.session.connection(false, false, false, true)["state"], "sign-in");
    assert!(mac.sync(&id).is_err());
    assert_eq!((mac.open_rows(&id), mac.files(&id)["rtl/top.sv"].contains("after the session ended")), (vec!["update rtl/top.sv pending".to_owned()], true));
    mac.edit(&id, |f| drop(f.insert("rtl/sub.sv".into(), text("sub", "still editable"))));

    // Somebody else signs in on this Mac: another folder, an empty queue, and nothing of the first account's to be had.
    let sign_in = |email: &str| {
        mac.session.send_code(email, true).unwrap();
        let mails = ask(&format!("{}/__test/emails", service.cloud), &json!({}));
        let code = mails.as_array().unwrap().iter().rev().find(|m| m["to"] == email && m["kind"] == "otp").unwrap()["code"].as_str().unwrap().to_owned();
        mac.session.adopt(mac.session.verify_code(email, &code).unwrap()).unwrap()
    };
    let first = mac.desk.with(|s| Ok(s.root.clone())).unwrap();
    let was = mac.remote().who;
    let (_, store) = sign_in("someone.else2@example.test").unwrap();
    let theirs = std::mem::replace(&mut *lock(&mac.desk.0), store);
    assert_ne!(mac.desk.with(|s| Ok(s.root.clone())).unwrap(), first);
    for sql in ["select count(*) from sync_operations", "select count(*) from projects", "select count(*) from sync_settings", "select count(*) from cloud_projects"] {
        assert_eq!(mac.desk.with(|s| s.db.query_row(sql, [], |r| r.get::<_, i64>(0)).map_err(|e| e.to_string())).unwrap(), 0, "{sql}");
    }
    // A round begun for the first account can't go out with the second one's session, and the first one's request says no
    // more to the account of the second.
    let old = Remote { session: &mac.session, who: was };
    assert_eq!(old.manifest(&id).unwrap_err().code, "signed_out");
    assert_eq!(mac.remote().manifest(&id).unwrap_err().code, "not_found");
    service.requests();
    mac.sync_all();
    assert_eq!(count(&service.requests(), "chip_lab_sync_commit"), 0);

    // The first person is back: what was written meanwhile goes to their account.
    drop(theirs);
    let (_, store) = sign_in("expired@example.test").unwrap();
    *lock(&mac.desk.0) = store;
    assert_eq!(mac.desk.with(|s| Ok(s.root.clone())).unwrap(), first);
    mac.sync(&id).unwrap();
    let f = mac.agreed(&id);
    assert!(f["rtl/top.sv"].contains("after the session ended") && f["rtl/sub.sv"].contains("still editable"));
}

#[test]
fn a_service_in_trouble_is_told_from_no_connection() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "trouble@example.test");
    let id = shared(&mac);
    let state = |waiting| mac.session.connection(false, false, false, waiting)["state"].as_str().unwrap().to_owned();
    assert_eq!(state(false), "online");
    service.faults(json!([{ "match": "/rest/v1/", "action": "error", "times": 99 }]));
    mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "while the service was down"))));
    assert!(mac.sync(&id).unwrap_err().is_network());
    assert_eq!(state(true), "service");
    assert_eq!(mac.session.connection(false, false, false, false)["parts"], json!({ "auth": "fine", "database": "trouble" }));
    assert_eq!((mac.state(&id)["status"].as_str(), mac.standing(&id)["state"].as_str()), (Some("waiting"), Some("pending")), "no error of the project's");
    // The sign-in service too.
    service.faults(json!([{ "match": "/auth/v1/", "action": "error", "times": 99 }, { "match": "/rest/v1/", "action": "error", "times": 99 }]));
    mac.session.check(true);
    assert_eq!(state(true), "service");
    service.requests();
    for _ in 0..5 {
        mac.session.check(false);
    }
    assert_eq!(service.requests().len(), 0, "it isn't asked again at once");
    // Nothing answers any more.
    service.faults(json!([{ "match": "/", "action": "lose-request", "times": 1 }]));
    assert!(mac.session.ask(mac.remote().who.account, |c, t| c.get("/rest/v1/profiles", &[], t)).is_err());
    assert_eq!((state(true).as_str(), state(false).as_str()), ("local-work", "offline"));
    service.faults(json!([]));
    mac.session.check(true);
    mac.sync(&id).unwrap();
    assert_eq!(state(false), "online");
    mac.agreed(&id);
}

#[test]
fn each_project_says_where_it_is() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "states@example.test");
    let state = |id: &str| mac.standing(id)["state"].as_str().map(str::to_owned).unwrap_or_default();
    let own = mac.create(&[("a.sv", "module a; endmodule\n")]);
    let id = shared(&mac);
    let made = mac.web(json!({ "do": "create", "name": "Elsewhere", "files": { "b.sv": "module b; endmodule\n" } }))["id"].as_str().unwrap().to_owned();
    mac.sync_all();
    assert_eq!((state(&own).as_str(), state(&id).as_str(), state(&made).as_str()), ("local-only", "synced", "cloud-only"));
    assert_eq!((mac.standing(&made)["offline"].as_bool(), mac.standing(&id)["offline"].as_bool()), (Some(false), Some(true)), "a project in the cloud isn't promised offline");
    mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "x"))));
    assert_eq!((state(&id).as_str(), mac.standing(&id)["pending"].as_i64()), ("pending", Some(1)));
    mac.sync(&id).unwrap();
    // Paused: the news is told, and not taken.
    mac.desk.with(|s| s.pause(&id)).unwrap();
    mac.web_edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "website"))));
    mac.sync_all();
    assert_eq!((state(&id).as_str(), mac.standing(&id)["paused"].as_bool()), ("cloud-changes", Some(true)));
    assert!(!mac.files(&id)["rtl/top.sv"].contains("website"));
    mac.desk.with(|s| s.link(&id)).unwrap();
    mac.sync(&id).unwrap();
    assert_eq!(state(&id), "synced");
    mac.desk.with(|s| s.mark(&id, crate::library::Mark::Archived, true)).unwrap();
    assert_eq!((mac.standing(&id)["archived"].as_bool(), state(&id).as_str()), (Some(true), "synced"));
}

#[test]
fn only_what_the_account_has_leaves_this_mac() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "storage@example.test");
    let remove = |id: &str, name: Option<&str>| remove_copy(&mac.desk, &mac.remote(), id, name);
    let id = shared(&mac);
    let own = mac.create(&[("a.sv", "module a; endmodule\n")]);
    assert!(remove(&own, Some("Counter")).unwrap_err().message.contains("only on this Mac"));
    mac.desk.with(|s| s.keep_offline(&id, true)).unwrap();
    assert!(remove(&id, None).unwrap_err().message.contains("kept on this Mac"));
    mac.desk.with(|s| s.keep_offline(&id, false)).unwrap();
    assert!(mac.desk.with(|s| s.keep_offline(&own, true)).is_err());
    // A change that can't be sent first is a reason to stop.
    mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "unsent"))));
    service.faults(json!([{ "match": "chip_lab_sync_commit", "action": "error", "times": 1 }]));
    assert!(remove(&id, Some("Counter")).is_err());
    assert_eq!(mac.files(&id)["rtl/top.sv"], text("top", "unsent"));
    // Paused, so it isn't sent: named, and only gone with the project's name typed.
    mac.desk.with(|s| s.pause(&id)).unwrap();
    let e = remove(&id, Some("something")).unwrap_err().message;
    assert!(e.contains("1 change that your account doesn't have"), "{e}");
    mac.desk.with(|s| s.link(&id)).unwrap();
    // Other things that only this Mac has.
    fs::write(mac.dir_of(&id).join("sheet.pdf"), "x").unwrap();
    assert!(remove(&id, None).unwrap_err().message.contains("1 other file"));
    fs::remove_file(mac.dir_of(&id).join("sheet.pdf")).unwrap();
    // Now it goes, and the account's copy doesn't change.
    let there = mac.web_open(&id);
    let dir = mac.dir_of(&id);
    remove(&id, None).unwrap();
    assert!(!dir.exists() && mac.desk.with(|s| s.find(&id)).unwrap().is_none());
    assert_eq!((mac.web_open(&id).1, mac.standing(&id)["state"].as_str()), (there.1.clone(), Some("cloud-only")));
    assert!(there.1["rtl/top.sv"].contains("unsent"));
    copy_here(&mac.desk, &mac.remote(), &id).unwrap();
    assert_eq!(mac.agreed(&id), there.1);
    // Not when the account's copy is in the trash or gone: this is the last one.
    mac.desk.with(|s| s.pause(&id)).unwrap();
    mac.web(json!({ "do": "trash", "id": id, "trash": true }));
    assert!(remove(&id, Some("Counter")).unwrap_err().message.contains("trash"));
    service.sql(&format!("delete from public.chip_lab_designs where id = '{id}'"));
    assert!(remove(&id, Some("Counter")).unwrap_err().message.contains("only copy"));
    assert_eq!(mac.files(&id).len(), 2);
    // A folder of the person's is never deleted from.
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("m.sv"), "module m; endmodule\n").unwrap();
    let (placed, _) = mac.desk.with(|s| s.open_folder(folder.path(), None)).unwrap();
    mac.desk.with(|s| s.link(&placed)).unwrap();
    mac.sync(&placed).unwrap();
    assert!(remove(&placed, None).unwrap_err().message.contains("folder of yours"));
    // The report counts them apart, and clearing what can be had again changes no project.
    let r = mac.desk.with(|s| s.storage()).unwrap();
    assert_eq!((r["localProjects"].as_i64(), r["cachedProjects"].as_i64()), (Some(1), Some(2)));
    assert!(r["source"].as_u64().unwrap() > 0 && r["records"].as_u64().unwrap() > 0 && r["free"].as_u64().unwrap() > 0);
    mac.edit(&placed, |f| drop(f.insert("m.sv".into(), text("m", "unsent"))));
    mac.desk.with(|s| s.clear_caches()).unwrap();
    assert_eq!(mac.open_rows(&placed), ["update m.sv pending"]);
    mac.sync(&placed).unwrap();
    assert!(mac.agreed(&placed)["m.sv"].contains("unsent"));
}

// ---------------------------------------------------------------------------------------------------- without a service

fn store() -> (tempfile::TempDir, Store) {
    let d = tempfile::tempdir().unwrap();
    let s = Store::open(d.path()).unwrap();
    (d, s)
}
fn project(s: &Store) -> String {
    let id = s.create(NewProject { name: "p".into(), language: "verilog".into(), description: String::new(), files: files(&[("a.v", "module a; endmodule\n")]), top: None, template_id: None, simulation_summary: None }).unwrap();
    s.link(&id).unwrap();
    id
}

#[test]
fn records_from_before_the_queue_are_taken_over() {
    let (d, s) = store();
    let id = project(&s);
    // As the last version of the app left it: a synchronized project, changed since, and an older conflict.
    let old = d.path().join("old");
    fs::create_dir_all(&old).unwrap();
    let db = rusqlite::Connection::open(old.join("chip-lab.sqlite3")).unwrap();
    for step in &crate::schema::STEPS[..4] {
        step(&db).unwrap();
    }
    db.pragma_update(None, "user_version", 4).unwrap();
    let sha = crate::schema::sha256(b"module a; endmodule\n");
    db.execute("insert into texts values (?, 'module a; endmodule' || char(10))", [&sha]).unwrap();
    db.execute("insert into projects (id, name, description, language, files, origin, revision, version_number, created_at, updated_at) values (?, 'p', '', 'verilog', ?, 'chip-lab', 3, 1, 'x', 'x')", params![id, json!({ "a.v": sha }).to_string()]).unwrap();
    db.execute("insert into sync_state (project_id, cloud_id, cloud_revision, name, description) values (?1, ?1, 2, 'p', '')", [&id]).unwrap();
    db.execute("insert into sync_queue (project_id, path, operation, sha256, revision, queued_at) values (?, 'a.v', 'put', ?, 3, 'x')", [&id, &sha]).unwrap();
    db.execute("insert into conflicts (project_id, path, other, mine_sha256, found_at, settled_at, kept) values (?, 'a.v', 'outside', ?, 'x', 'x', 'mine')", [&id, &sha]).unwrap();
    drop(db);
    let files = old.join("projects").join(&id).join("files");
    fs::create_dir_all(&files).unwrap();
    fs::write(files.join("a.v"), "module a; endmodule\n").unwrap();
    let s = Store::open(&old).unwrap();
    let rows = s.operations(10).unwrap();
    assert_eq!((rows.len(), rows[0]["type"].as_str(), rows[0]["path"].as_str(), rows[0]["status"].as_str()), (1, Some("add"), Some("a.v"), Some("pending")));
    assert_eq!(s.db.query_row("select kept from conflicts", [], |r| r.get::<_, String>(0)).unwrap(), "mine");
}

#[test]
fn old_results_give_back_room_and_the_newest_stays() {
    let (_d, s) = store();
    let id = project(&s);
    let run = |days: i64| {
        let r = Uuid::new_v4().to_string();
        for (kind, bytes) in [("wave", 5_000), ("log", 100)] {
            s.put_run_file(&id, &r, serde_json::from_value(json!(kind)).unwrap(), &vec![b'x'; bytes]).unwrap();
        }
        s.record_run(&id, &r, serde_json::from_value(json!({ "kind": "simulate", "status": "success" })).unwrap()).unwrap();
        s.db.execute("update runs set created_at = ? where id = ?", [&crate::store::stamp(chrono::Utc::now() - chrono::Duration::days(days)), &r]).unwrap();
        r
    };
    let (oldest, old, new) = (run(90), run(40), run(35));
    assert_eq!((s.storage().unwrap()["waves"].as_i64(), s.storage().unwrap()["artifacts"].as_i64()), (Some(15_000), Some(300)));
    assert_eq!(s.remove_old_artifacts(60).unwrap(), 5_000);
    assert_eq!(s.remove_old_artifacts(30).unwrap(), 5_000);
    let wave = |r: &str| s.read_run_file(r, serde_json::from_value(json!("wave")).unwrap()).unwrap().is_some();
    assert_eq!((wave(&oldest), wave(&old), wave(&new)), (false, false, true));
    assert_eq!(s.runs(&id, 10, None).unwrap().len(), 3, "the results themselves stay");
}

#[test]
fn deleted_files_are_kept_for_a_month() {
    let (d, s) = store();
    let id = project(&s);
    let p = s.current(&id).unwrap().unwrap();
    s.save(&id, p.revision, crate::store::SaveMode::Autosave, crate::store::Patch { files: Some(files(&[("b.v", "module b; endmodule\n")])), ..Default::default() }).unwrap();
    let texts = |s: &Store| s.db.query_row("select count(*) from texts where text like 'module a%'", [], |r| r.get::<_, i64>(0)).unwrap();
    let forget = |s: &Store| s.db.execute_batch("delete from versions; delete from snapshots; delete from file_revisions").unwrap();
    forget(&s);
    s.db.execute("update deleted_files set deleted_at = ?", [crate::store::stamp(chrono::Utc::now() - chrono::Duration::days(29))]).unwrap();
    drop(s);
    let s = Store::open(d.path()).unwrap();
    assert_eq!((texts(&s), s.deleted_files().unwrap().len()), (1, 1));
    s.db.execute("update deleted_files set deleted_at = ?", [crate::store::stamp(chrono::Utc::now() - chrono::Duration::days(31))]).unwrap();
    drop(s);
    let s = Store::open(d.path()).unwrap();
    assert_eq!((texts(&s), s.deleted_files().unwrap().len()), (0, 0));
    assert!(folder::is_safe_path("b.v"));
}

#[test]
fn typing_is_gathered_and_sleep_is_noticed() {
    let t = Instant::now();
    let at = |s: u64| t + Duration::from_secs(s);
    let mut typing = Typing::default();
    assert_eq!(typing.wait(t), None);
    // A save each second: nothing is sent until it is quiet, or it has gone on for half a minute.
    for s in 0..29 {
        typing.saved(at(s));
        assert!(typing.wait(at(s)).is_some());
    }
    typing.saved(at(29));
    assert_eq!(typing.wait(at(29)), Some(Duration::from_secs(1)));
    assert_eq!(typing.wait(at(30)), None);
    let mut typing = Typing::default();
    typing.saved(t);
    assert_eq!((typing.wait(at(2)), typing.wait(at(3))), (Some(Duration::from_secs(1)), None));

    let clock = SystemTime::now();
    let mut awake = Awake::new();
    assert!(!awake.slept(clock + Duration::from_secs(5), at(5)));
    // The lid was closed overnight: the clock went on, the Mac didn't.
    assert!(awake.slept(clock + Duration::from_secs(8 * 3600), at(6)));
    assert!(!awake.slept(clock + Duration::from_secs(8 * 3600 + 5), at(11)));
}
