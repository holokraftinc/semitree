//! A Mac and the website on one account: the brief's scenarios A to J against the test copy of the website's database (the
//! real migrations, Row Level Security and storage rules) and the website's own project code as the other device
//! (desktop/test-website-client.mts). Run by desktop/test-accounts.mjs.
use super::{
    records::{Choice, Decision, Linked},
    *,
};
use crate::{
    account::{cloud::Cloud, Session},
    store::{NewProject, Patch, RunFile, SaveMode},
};
use serde_json::Value;
use std::{collections::BTreeMap, sync::mpsc::channel, time::Duration};

pub(super) struct Desk(pub(super) Mutex<Store>);
impl Shelf for Desk {
    fn with<T>(&self, f: impl FnOnce(&Store) -> std::result::Result<T, String>) -> std::result::Result<T, String> {
        f(&lock(&self.0))
    }
}

pub(super) fn ask(url: &str, body: &Value) -> Value {
    let mut r = ureq::post(url).config().http_status_as_error(false).build().send_json(body).unwrap();
    let v: Value = r.body_mut().read_json().unwrap();
    assert!(r.status().is_success(), "{v}");
    v
}
/// One test at a time: the faults are the whole service's.
static TURN: Mutex<()> = Mutex::new(());
pub(super) struct Service {
    pub(super) cloud: String,
    site: String,
    _turn: MutexGuard<'static, ()>,
}
impl Service {
    pub(super) fn new() -> Option<Self> {
        let get = |n| std::env::var(n).ok();
        let (Some(cloud), Some(site)) = (get("SEMITREE_TEST_SYNC_URL"), get("SEMITREE_TEST_WEBSITE_URL")) else {
            eprintln!("skipped: run desktop/test-accounts.mjs");
            return None;
        };
        let service = Self { cloud, site, _turn: lock(&TURN) };
        service.faults(json!([]));
        Some(service)
    }
    pub(super) fn sql(&self, sql: &str) -> Value {
        ask(&format!("{}/__test/sql", self.cloud), &json!({ "sql": sql }))
    }
    pub(super) fn faults(&self, faults: Value) {
        ask(&format!("{}/__test/faults", self.cloud), &faults);
    }
    pub(super) fn number(&self, sql: &str) -> i64 {
        self.sql(&format!("select ({sql})::int as n"))[0]["n"].as_i64().unwrap()
    }
}

/// One Mac, signed in.
pub(super) struct Mac<'a> {
    service: &'a Service,
    pub(super) session: Session,
    pub(super) desk: Desk,
    pub(super) dir: tempfile::TempDir,
}
pub(super) type Files = BTreeMap<String, String>;
pub(super) fn files(list: &[(&str, &str)]) -> Files {
    list.iter().map(|(p, t)| (p.to_string(), t.to_string())).collect()
}

impl<'a> Mac<'a> {
    pub(super) fn new(service: &'a Service, email: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let session = Session::open(dir.path(), &format!("in.semitree.chiplab.sync-test.{}", Uuid::new_v4()), Cloud::new(&service.cloud, "test-anon-key")).unwrap();
        session.send_code(email, true).unwrap();
        let mails = ask(&format!("{}/__test/emails", service.cloud), &json!({}));
        let code = mails.as_array().unwrap().iter().rev().find(|m| m["to"] == email && m["kind"] == "otp").unwrap()["code"].as_str().unwrap().to_owned();
        let (_, store) = session.adopt(session.verify_code(email, &code).unwrap()).unwrap().unwrap();
        Self { service, session, desk: Desk(Mutex::new(store)), dir }
    }
    pub(super) fn remote(&self) -> Remote<'_> {
        Remote::new(&self.session).unwrap()
    }
    pub(super) fn user(&self) -> String {
        self.remote().who.user
    }
    /// The website, signed in as the same person.
    pub(super) fn web(&self, mut what: Value) -> Value {
        what["token"] = self.session.ask(self.remote().who.account, |_, t| Ok(t.expose().to_owned())).unwrap().into();
        ask(&self.service.site, &what)
    }
    pub(super) fn web_open(&self, id: &str) -> (i64, Files) {
        let d = self.web(json!({ "do": "open", "id": id }));
        (d["revision"].as_i64().unwrap(), serde_json::from_value(d["files"].clone()).unwrap())
    }
    pub(super) fn web_save(&self, id: &str, revision: i64, files: &Files) -> Value {
        self.web(json!({ "do": "save", "id": id, "revision": revision, "files": files }))
    }
    pub(super) fn sync(&self, id: &str) -> Result<()> {
        round(&self.desk, &self.remote(), id)
    }
    pub(super) fn resolve(&self, id: &str, choice: Choice) {
        for c in self.state(id)["conflicts"].as_array().unwrap() {
            self.choose(id, c, choice, None);
        }
        self.sync(id).unwrap();
    }
    /// As the conflict screen does: with the two copies that were looked at.
    pub(super) fn choose(&self, id: &str, c: &Value, choice: Choice, text: Option<String>) {
        let word = |v: &Value| v.as_str().map(str::to_owned);
        let d = Decision { choice, there: word(&c["thereRevision"]), mine: word(&c["mine"]), text, merged: None };
        self.desk.with(|s| s.decide(id, HashMap::from([(c["file"].as_str().unwrap().to_owned(), d)]))).unwrap();
    }
    pub(super) fn state(&self, id: &str) -> Value {
        self.desk.with(|s| s.sync_states()).unwrap().into_iter().find(|s| s["project"] == id).unwrap_or_default()
    }
    pub(super) fn linked(&self, id: &str) -> Linked {
        self.desk.with(|s| s.linked(id)).unwrap().unwrap()
    }
    pub(super) fn files(&self, id: &str) -> Files {
        self.desk.with(|s| s.current(id)).unwrap().unwrap().files
    }
    pub(super) fn create(&self, list: &[(&str, &str)]) -> String {
        let new = NewProject { name: "Counter".into(), language: "systemverilog".into(), description: String::new(), files: files(list), top: Some("top".into()), template_id: None, simulation_summary: None };
        self.desk.with(|s| s.create(new)).unwrap()
    }
    pub(super) fn edit(&self, id: &str, change: impl FnOnce(&mut Files)) {
        self.edit_renaming(id, &[], change);
    }
    pub(super) fn edit_renaming(&self, id: &str, renamed: &[(&str, &str)], change: impl FnOnce(&mut Files)) {
        let saved = self.desk.with(|s| {
            let p = s.current(id)?.unwrap();
            let mut f = p.files.clone();
            change(&mut f);
            s.save(id, p.revision, SaveMode::Autosave, Patch { files: Some(f), renamed: renamed.iter().map(|(new, old)| (new.to_string(), old.to_string())).collect(), ..Patch::default() })
        });
        assert_eq!(saved.unwrap()["status"], "saved");
    }
    /// Both have it, and agree.
    pub(super) fn agreed(&self, id: &str) -> Files {
        let mine = self.files(id);
        let (revision, theirs) = self.web_open(id);
        assert_eq!(mine, theirs);
        assert_eq!((self.state(id)["status"].as_str(), self.linked(id).revision), (Some("synced"), Some(revision)));
        assert_eq!(self.state(id)["waiting"], 0);
        mine
    }
    /// The revisions of a file (by its present or last path), oldest first.
    pub(super) fn revisions(&self, id: &str, path: &str) -> Vec<Value> {
        self.service
            .sql(&format!(
                "select r.id, r.parent_id, r.change, r.path, r.sha256, r.source_client, r.device_id, r.user_id, f.id as file, f.deleted_at from public.chip_lab_file_revisions r join public.chip_lab_files f on f.id = r.file_id
                 where f.project_id = '{id}' and f.path = '{path}' order by r.project_revision"
            ))
            .as_array()
            .unwrap()
            .clone()
    }
}
pub(super) fn shared(mac: &Mac) -> String {
    let id = mac.create(&[("rtl/top.sv", "module top; endmodule\n"), ("rtl/sub.sv", "module sub; endmodule\n")]);
    mac.desk.with(|s| s.link(&id)).unwrap();
    mac.sync(&id).unwrap();
    mac.agreed(&id);
    id
}
pub(super) fn text(f: &str, more: &str) -> String {
    format!("module {f}; endmodule\n// {more}\n")
}

#[test]
fn a_and_b_a_project_made_on_one_side_is_the_same_project_on_the_other() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "ab@example.test");
    // A. Made on the website, copied here: the same id, and a second copy can't come about.
    let made = mac.web(json!({ "do": "create", "name": "From the website", "files": { "rtl/top.sv": "module top; endmodule\n", "tb/top_tb.sv": "module top_tb; endmodule\n" } }));
    let id = made["id"].as_str().unwrap().to_owned();
    for _ in 0..2 {
        copy_here(&mac.desk, &mac.remote(), &id).unwrap();
    }
    assert_eq!(mac.agreed(&id).len(), 2);
    assert_eq!(mac.desk.with(|s| s.list(false)).unwrap().len(), 1);
    assert_eq!(mac.desk.with(|s| s.list(false)).unwrap()[0]["name"], "From the website");
    // Edited here, seen there.
    mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "from the Mac"))));
    assert_eq!(mac.state(&id)["waiting"], 1);
    mac.sync(&id).unwrap();
    assert!(mac.agreed(&id)["rtl/top.sv"].contains("from the Mac"));
    let r = mac.revisions(&id, "rtl/top.sv");
    assert_eq!(r.iter().map(|r| r["source_client"].as_str().unwrap()).collect::<Vec<_>>(), ["web", "macos"]);
    assert_eq!((&r[1]["parent_id"], &r[1]["device_id"], &r[1]["user_id"]), (&r[0]["id"], &json!(mac.remote().who.device), &json!(mac.user())));

    // B. Made here, opened and edited there.
    let mine = shared(&mac);
    let (revision, mut f) = mac.web_open(&mine);
    f.insert("rtl/sub.sv".into(), text("sub", "from the website"));
    assert_eq!(mac.web_save(&mine, revision, &f)["status"], "saved");
    mac.sync(&mine).unwrap();
    assert!(mac.agreed(&mine)["rtl/sub.sv"].contains("from the website"));
    assert_eq!(service.number(&format!("select count(*) from public.chip_lab_designs where user_id = '{}'", mac.user())), 2);
    // What was replaced here is in this Mac's own history, and who changed it is said.
    let seen = mac.desk.with(|s| s.activity(&mine)).unwrap();
    assert!(seen.iter().any(|e| e["source"] == "cloud" && e["what"] == "rtl/sub.sv"));
    // The settings go both ways too.
    mac.web(json!({ "do": "name", "id": mine, "name": "Named on the website" }));
    mac.sync(&mine).unwrap();
    assert_eq!(mac.desk.with(|s| s.list(false)).unwrap().iter().find(|p| p["id"] == mine.as_str()).unwrap()["name"], "Named on the website");
    mac.desk.with(|s| s.rename(&mine, "Named on the Mac", None)).unwrap();
    mac.sync(&mine).unwrap();
    assert_eq!(mac.web(json!({ "do": "open", "id": mine }))["name"], "Named on the Mac");
    mac.agreed(&mine);
}

#[test]
fn c_and_d_different_files_are_put_together_and_the_same_file_is_a_conflict() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "cd@example.test");
    let id = shared(&mac);
    // C. A different file on each side.
    let (revision, mut f) = mac.web_open(&id);
    f.insert("rtl/top.sv".into(), text("top", "website"));
    mac.web_save(&id, revision, &f);
    mac.edit(&id, |f| drop(f.insert("rtl/sub.sv".into(), text("sub", "Mac"))));
    mac.sync(&id).unwrap();
    let both = mac.agreed(&id);
    assert!(both["rtl/top.sv"].contains("website") && both["rtl/sub.sv"].contains("Mac"));

    // D. The same file, the website first. The Mac gets a conflict; nothing is overwritten on either side.
    for (n, choice) in [Choice::Mine, Choice::Theirs, Choice::Both].into_iter().enumerate() {
        let (revision, mut f) = mac.web_open(&id);
        let (theirs, ours) = (text("top", &format!("website {n}")), text("top", &format!("Mac {n}")));
        f.insert("rtl/top.sv".into(), theirs.clone());
        mac.web_save(&id, revision, &f);
        mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), ours.clone())));
        for _ in 0..2 {
            mac.sync(&id).unwrap();
            let state = mac.state(&id);
            assert_eq!((state["status"].as_str(), state["conflicts"][0]["kind"].as_str(), state["conflicts"][0]["path"].as_str()), (Some("conflict"), Some("changed-both"), Some("rtl/top.sv")));
            assert_eq!((&mac.files(&id)["rtl/top.sv"], &mac.web_open(&id).1["rtl/top.sv"]), (&ours, &theirs));
            let c = mac.desk.with(|s| s.conflict(&id, state["conflicts"][0]["file"].as_str().unwrap())).unwrap();
            assert_eq!((c["mine"]["text"].as_str(), c["theirs"]["text"].as_str(), c["theirs"]["client"].as_str()), (Some(&*ours), Some(&*theirs), Some("web")));
            assert!(["mine", "theirs"].iter().all(|s| c[s]["modifiedAt"].is_string() && c[s]["revision"].is_i64()) && c["base"]["text"].is_string() && c["base"]["revisionId"].is_string(), "{c}");
        }
        mac.resolve(&id, choice);
        let now = mac.agreed(&id);
        assert_eq!(now["rtl/top.sv"], if choice == Choice::Mine { ours.clone() } else { theirs.clone() });
        assert_eq!(now.get("rtl/top_this_mac.sv"), (choice == Choice::Both).then_some(&ours));
        // Whichever was chosen, the other text can still be had: here, or in the account.
        let versions = |sql: &str| service.number(&format!("select count(*) from ({sql}) x"));
        if choice == Choice::Mine {
            assert_eq!(versions(&format!("select 1 from public.chip_lab_design_versions where design_id = '{id}' and files ->> 'rtl/top.sv' = '{theirs}' and reason in ('save', 'before-overwrite')")).min(1), 1);
        } else {
            let kept = mac.desk.with(|s| s.versions(&id)?.iter().map(|v| s.version(v["id"].as_str().unwrap())).collect::<std::result::Result<Vec<_>, _>>()).unwrap();
            assert!(kept.iter().flatten().any(|v| v["files"]["rtl/top.sv"] == ours.as_str()));
        }
        assert_eq!(service.number(&format!("select count(*) from public.chip_lab_file_contents where project_id = '{id}' and content = '{theirs}'")), 1);
    }

    // D, the other way round: the Mac first. The website is told, with its text still in the editor.
    let (revision, mut f) = mac.web_open(&id);
    mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "Mac first"))));
    mac.sync(&id).unwrap();
    f.insert("rtl/top.sv".into(), text("top", "website second"));
    let answer = mac.web_save(&id, revision, &f);
    assert_eq!((answer["status"].as_str(), answer["conflicts"][0]["kind"].as_str()), (Some("conflict"), Some("changed-both")));
    assert!(mac.agreed(&id)["rtl/top.sv"].contains("Mac first"));
    assert_eq!(mac.web(json!({ "do": "save", "id": id, "revision": revision, "files": f, "mine": true }))["status"], "saved");
    mac.sync(&id).unwrap();
    assert!(mac.agreed(&id)["rtl/top.sv"].contains("website second"));

    // A choice made while the account changed once more is asked for again.
    let (revision, mut f) = mac.web_open(&id);
    f.insert("rtl/top.sv".into(), text("top", "seen"));
    let saved = mac.web_save(&id, revision, &f);
    mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "mine"))));
    mac.sync(&id).unwrap();
    f.insert("rtl/top.sv".into(), text("top", "not seen"));
    mac.web_save(&id, saved["revision"].as_i64().unwrap(), &f);
    mac.resolve(&id, Choice::Mine);
    assert_eq!(mac.state(&id)["status"], "conflict");
    assert!(mac.web_open(&id).1["rtl/top.sv"].contains("not seen"));
    mac.resolve(&id, Choice::Mine);
    assert!(mac.agreed(&id)["rtl/top.sv"].contains("mine"));
}

#[test]
fn e_and_f_deletions_and_renames() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "ef@example.test");
    // E. Deleted on the website, edited here without a connection.
    let id = shared(&mac);
    let file = mac.revisions(&id, "rtl/sub.sv")[0]["file"].clone();
    let (revision, mut f) = mac.web_open(&id);
    f.remove("rtl/sub.sv");
    mac.web_save(&id, revision, &f);
    mac.edit(&id, |f| drop(f.insert("rtl/sub.sv".into(), text("sub", "written on the train"))));
    mac.sync(&id).unwrap();
    assert_eq!((mac.state(&id)["status"].as_str(), mac.state(&id)["conflicts"][0]["kind"].as_str()), (Some("conflict"), Some("deleted-there")));
    assert!(mac.files(&id)["rtl/sub.sv"].contains("on the train"));
    assert!(!mac.revisions(&id, "rtl/sub.sv").last().unwrap()["deleted_at"].is_null());
    mac.resolve(&id, Choice::Mine);
    assert!(mac.agreed(&id)["rtl/sub.sv"].contains("on the train"));
    let r = mac.revisions(&id, "rtl/sub.sv");
    assert_eq!(r.iter().map(|r| r["change"].as_str().unwrap()).collect::<Vec<_>>(), ["created", "deleted", "restored"]);
    assert!(r.iter().all(|r| r["file"] == file && r["deleted_at"].is_null()), "the same file came back");
    // Deleted there and not touched here: gone here as well, and in the history.
    let (revision, mut f) = mac.web_open(&id);
    f.remove("rtl/sub.sv");
    mac.web_save(&id, revision, &f);
    mac.sync(&id).unwrap();
    assert_eq!(mac.agreed(&id).len(), 1);
    // Deleted here, edited there; the account's is taken.
    let id = shared(&mac);
    let (revision, mut f) = mac.web_open(&id);
    f.insert("rtl/sub.sv".into(), text("sub", "website"));
    mac.web_save(&id, revision, &f);
    mac.edit(&id, |f| drop(f.remove("rtl/sub.sv")));
    mac.sync(&id).unwrap();
    assert_eq!(mac.state(&id)["conflicts"][0]["kind"], "deleted-here");
    mac.resolve(&id, Choice::Theirs);
    assert!(mac.agreed(&id)["rtl/sub.sv"].contains("website"));

    // F. Renamed on the website, edited here under the old name.
    let id = shared(&mac);
    let file = mac.revisions(&id, "rtl/sub.sv")[0]["file"].clone();
    let (revision, mut f) = mac.web_open(&id);
    let t = f.remove("rtl/sub.sv").unwrap();
    f.insert("rtl/part.sv".into(), t);
    mac.web(json!({ "do": "save", "id": id, "revision": revision, "files": f, "renamed": [["rtl/sub.sv", "rtl/part.sv"]] }));
    mac.edit(&id, |f| drop(f.insert("rtl/sub.sv".into(), text("sub", "under the old name"))));
    mac.sync(&id).unwrap();
    let now = mac.agreed(&id);
    assert!(now["rtl/part.sv"].contains("under the old name") && !now.contains_key("rtl/sub.sv"));
    let r = mac.revisions(&id, "rtl/part.sv");
    assert_eq!(r.iter().map(|r| r["change"].as_str().unwrap()).collect::<Vec<_>>(), ["created", "updated", "updated"]);
    // Which of the two was the new name, and which the new text, can be told apart.
    assert_eq!((r[0]["sha256"] == r[1]["sha256"], r[1]["path"] == r[2]["path"], r[1]["sha256"] == r[2]["sha256"]), (true, true, false));
    assert_eq!((r[0]["path"].as_str(), r[1]["path"].as_str()), (Some("rtl/sub.sv"), Some("rtl/part.sv")));
    assert!(r.iter().all(|r| r["file"] == file));
    // The other way round, and renamed twice and edited here before anything was sent.
    let (revision, mut f) = mac.web_open(&id);
    f.insert("rtl/part.sv".into(), text("sub", "website"));
    mac.web_save(&id, revision, &f);
    mac.edit(&id, |f| {
        let t = f.remove("rtl/part.sv").unwrap();
        f.insert("rtl/one.sv".into(), t);
    });
    mac.edit(&id, |f| {
        let t = f.remove("rtl/one.sv").unwrap();
        f.insert("rtl/two.sv".into(), t);
    });
    mac.sync(&id).unwrap();
    assert!(mac.agreed(&id)["rtl/two.sv"].contains("website"));
    assert!(mac.revisions(&id, "rtl/two.sv").iter().all(|r| r["file"] == file));
    // Renamed and edited in one save.
    mac.edit_renaming(&id, &[("rtl/three.sv", "rtl/two.sv")], |f| {
        f.remove("rtl/two.sv");
        f.insert("rtl/three.sv".into(), text("three", "all at once"));
    });
    mac.sync(&id).unwrap();
    mac.agreed(&id);
    assert!(mac.revisions(&id, "rtl/three.sv").iter().all(|r| r["file"] == file));
}

#[test]
fn g_a_large_upload_that_is_interrupted_goes_on() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "g@example.test");
    // Together more than a project's row in the account takes: the largest goes to storage.
    let rom = |c: &str| format!("// {}\n", c.repeat(480_000));
    let id = mac.create(&[("rtl/top.sv", "module top; endmodule\n"), ("rtl/rom_a.sv", &rom("a")), ("rtl/rom_b.sv", &rom("b")), ("rtl/rom_c.sv", &(rom("é").replace("\n", "") + "\n"))]);
    mac.desk.with(|s| s.link(&id)).unwrap();
    // The connection breaks in the middle of the upload, again and again.
    service.faults(json!([{ "match": "PATCH /storage/v1/upload/resumable", "action": "cut-body", "times": 2 }]));
    for _ in 0..2 {
        assert_eq!(mac.sync(&id).unwrap_err().code, "network");
        assert_eq!(mac.state(&id)["status"], "waiting");
    }
    // Meanwhile the account has a whole project without the large file, not a broken one.
    assert_eq!(service.number(&format!("select count(*) from public.chip_lab_files where project_id = '{id}'")), 3);
    // The app is started again: the upload is known, and goes on.
    let begun = mac.desk.with(|s| s.db.query_row("select revision_id, url from sync_uploads", [], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(|e| e.to_string())).unwrap();
    let root = mac.desk.with(|s| Ok(s.root.clone())).unwrap();
    *lock(&mac.desk.0) = Store::open(&root).unwrap();
    mac.session.check(true);
    mac.sync(&id).unwrap();
    assert_eq!(mac.state(&id)["status"], "synced");
    let stored = service.sql(&format!("select id, bytes, sha256, storage_path from public.chip_lab_file_revisions where project_id = '{id}' and storage_path is not null"));
    assert_eq!((stored.as_array().unwrap().len(), stored[0]["id"].as_str()), (1, Some(begun.0.as_str())), "the upload that was begun, and no second one");
    assert_eq!(service.number(&format!("select count(*) from storage.objects where bucket_id = 'chip-lab-sources' and name like '%{id}%'")), 1);
    assert_eq!(mac.state(&id)["largeFiles"], 1);
    // Its answer is lost after the last part, or its address has expired: it still ends in one revision.
    service.faults(json!([{ "match": "PATCH /storage/v1/upload/resumable", "action": "lose-answer", "times": 1 }]));
    mac.edit(&id, |f| drop(f.insert("rtl/rom_c.sv".into(), rom("ü"))));
    assert!(mac.sync(&id).is_err());
    mac.session.check(true);
    mac.sync(&id).unwrap();
    service.faults(json!([{ "match": "PATCH /storage/v1/upload/resumable", "action": "cut-body", "times": 1 }]));
    mac.edit(&id, |f| drop(f.insert("rtl/rom_c.sv".into(), rom("ß"))));
    assert!(mac.sync(&id).is_err());
    ask(&format!("{}/__test/expire-uploads", service.cloud), &json!({}));
    mac.session.check(true);
    mac.sync(&id).unwrap();
    assert_eq!(mac.revisions(&id, "rtl/rom_c.sv").len(), 3);
    // Another Mac gets the same bytes, checked against their hash.
    let other = Mac::new(&service, "g@example.test");
    copy_here(&other.desk, &other.remote(), &id).unwrap();
    assert_eq!(other.files(&id), mac.files(&id));
    // A website save leaves the large file alone, and it follows a rename here.
    let (revision, mut f) = mac.web_open(&id);
    assert!(!f.contains_key("rtl/rom_c.sv"));
    f.insert("rtl/top.sv".into(), text("top", "website"));
    assert_eq!(mac.web_save(&id, revision, &f)["status"], "saved");
    mac.edit(&id, |f| {
        let t = f.remove("rtl/rom_c.sv").unwrap();
        f.insert("rtl/rom_d.sv".into(), t);
    });
    mac.sync(&id).unwrap();
    other.sync(&id).unwrap();
    assert_eq!(other.files(&id), mac.files(&id));
    assert!(mac.files(&id)["rtl/top.sv"].contains("website") && mac.files(&id).contains_key("rtl/rom_d.sv"));
}

#[test]
fn h_a_request_that_is_sent_twice_is_carried_out_once() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "h@example.test");
    let fault = |what: &str, action: &str| service.faults(json!([{ "match": what, "action": action, "times": 1 }]));
    let again = |id: &str| {
        mac.session.check(true);
        mac.sync(id).unwrap();
        mac.agreed(id);
    };
    // The answer to the very first request is lost: one project.
    let id = mac.create(&[("rtl/top.sv", "module top; endmodule\n")]);
    mac.desk.with(|s| s.link(&id)).unwrap();
    fault("chip_lab_sync_create", "lose-answer");
    assert_eq!(mac.sync(&id).unwrap_err().code, "network");
    again(&id);
    assert_eq!(service.number(&format!("select count(*) from public.chip_lab_designs where user_id = '{}'", mac.user())), 1);
    // A commit's answer is lost, and the file is edited again before the next try: two revisions, in order.
    for action in ["lose-answer", "lose-request", "error"] {
        let before = mac.revisions(&id, "rtl/top.sv").len();
        mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", &format!("first {action}")))));
        fault("chip_lab_sync_commit", action);
        assert!(mac.sync(&id).unwrap_err().is_network());
        mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", &format!("second {action}")))));
        again(&id);
        assert_eq!(mac.revisions(&id, "rtl/top.sv").len(), before + 2, "{action}");
        assert!(mac.files(&id)["rtl/top.sv"].contains("second"));
    }
    // The session ends in the middle: renewed, and the same request goes through.
    mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "renewed"))));
    fault("chip_lab_sync_commit", "signed-out");
    mac.sync(&id).unwrap();
    mac.agreed(&id);
    // The website saved between the lost answer and the next try.
    mac.edit(&id, |f| drop(f.insert("rtl/new.sv".into(), text("new", "Mac"))));
    fault("chip_lab_sync_commit", "lose-answer");
    assert!(mac.sync(&id).is_err());
    let (revision, mut f) = mac.web_open(&id);
    f.insert("rtl/top.sv".into(), text("top", "website"));
    mac.web_save(&id, revision, &f);
    again(&id);
    assert_eq!(mac.files(&id).len(), 2);
    assert_eq!(service.number(&format!("select count(*) - count(distinct (file_id, project_revision)) from public.chip_lab_file_revisions where project_id = '{id}'")), 0);
}

#[test]
fn i_another_account_gets_nothing() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "i@example.test");
    let id = shared(&mac);
    let other = Mac::new(&service, "someone.else@example.test");
    let there = other.remote();
    assert_eq!(copy_here(&other.desk, &there, &id).unwrap_err().code, "not_found");
    assert_eq!(there.manifest(&id).unwrap_err().code, "not_found");
    assert_eq!(there.changes(&id, 1).unwrap_err().code, "not_found");
    assert_eq!(there.runs(&id).unwrap(), json!([]));
    assert_eq!(there.reconcile(&json!({ (id.as_str()): 1 })).unwrap().gone, [id.clone()]);
    // The very same project under this account, or a change by a device that isn't its own.
    let request = json!({ "p_operation": Uuid::new_v4(), "p_device": there.who.device, "p_project": id, "p_base_revision": 1, "p_changes": [], "p_settings": { "name": "stolen" } });
    assert_eq!(there.send("chip_lab_sync_commit", &request).err().unwrap().code, "not_found");
    let mut request = request;
    (request["p_device"], request["p_project"]) = (json!(mac.remote().who.device), json!(Uuid::new_v4()));
    assert_eq!(there.send("chip_lab_sync_commit", &request).err().unwrap().code, "unknown_device");
    // Its own folder in storage only.
    let path = format!("{}/{id}/{}/{}", mac.user(), Uuid::new_v4(), Uuid::new_v4());
    let up = there.session.ask(there.who.account, |c, t| upload::step(c, t, &path, b"x", None));
    assert!(up.err().unwrap().status.is_some_and(|s| s == 400 || s == 403));
    mac.agreed(&id);
}

#[test]
fn j_a_design_from_before_synchronization() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "j@example.test");
    // As the account had it: a row written by the old site, taken in by the migration.
    let id = service.sql(&format!(
        "with d as (insert into public.chip_lab_designs (user_id, client_id, name, kind, language, files, top_module) values ('{}', 'legacy', 'Old adder', 'hdl', 'verilog', '{{\"adder.v\": \"module adder;\\r\\nendmodule\\r\\n\", \"adder_tb.v\": \"module adder_tb; endmodule\\n\"}}', 'adder') returning id) select id from d",
        mac.user()
    ))[0]["id"].as_str().unwrap().to_owned();
    copy_here(&mac.desk, &mac.remote(), &id).unwrap();
    // The line endings are the account's until the file is changed here: looking at a project changes nothing.
    assert_eq!((mac.files(&id)["adder.v"].as_str(), mac.linked(&id).revision), ("module adder;\nendmodule\n", Some(1)));
    mac.sync(&id).unwrap();
    assert_eq!(mac.web_open(&id).0, 1);
    mac.edit(&id, |f| drop(f.insert("adder.v".into(), "module adder;\n// edited on the Mac\nendmodule\n".into())));
    mac.sync(&id).unwrap();
    assert!(mac.agreed(&id)["adder.v"].contains("edited on the Mac"));
    let r = mac.revisions(&id, "adder.v");
    assert_eq!(r.len(), 2);
    assert_eq!(service.sql(&format!("select c.content from public.chip_lab_file_revisions r join public.chip_lab_file_contents c on c.project_id = r.project_id and c.sha256 = r.sha256 where r.id = {}", r[0]["id"].to_string().replace('"', "'")))[0]["content"], "module adder;\r\nendmodule\r\n");
    // The old version can be restored on the website, and arrives here.
    let (revision, _) = mac.web_open(&id);
    mac.web(json!({ "do": "restore", "id": id, "version": 1, "revision": revision }));
    mac.sync(&id).unwrap();
    assert_eq!(mac.files(&id)["adder.v"], "module adder;\nendmodule\n");
    assert_eq!(mac.state(&id)["status"], "synced");
}

#[test]
fn trash_pause_and_projects_that_are_gone() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "trash@example.test");
    let in_trash = |id: &str| mac.desk.with(|s| s.list(true)).unwrap().iter().any(|p| p["id"] == id);
    let there = |id: &str| service.number(&format!("select count(*) from public.chip_lab_designs where id = '{id}' and deleted_at is not null"));
    // Trash and back again, from both sides.
    let id = shared(&mac);
    mac.desk.with(|s| s.trash(&id, true)).unwrap();
    mac.sync(&id).unwrap();
    assert_eq!(there(&id), 1);
    mac.web(json!({ "do": "trash", "id": id, "trash": false }));
    mac.sync(&id).unwrap();
    assert!(!in_trash(&id));
    mac.web(json!({ "do": "trash", "id": id, "trash": true }));
    mac.sync(&id).unwrap();
    assert!(in_trash(&id));
    mac.desk.with(|s| s.trash(&id, false)).unwrap();
    mac.sync(&id).unwrap();
    assert_eq!(there(&id), 0);
    mac.agreed(&id);
    // To the trash there while it was edited here: it stays, and the person decides.
    mac.web(json!({ "do": "trash", "id": id, "trash": true }));
    mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "still working on it"))));
    mac.sync(&id).unwrap();
    assert_eq!((mac.state(&id)["status"].as_str(), in_trash(&id)), (Some("deleted"), false));
    assert!(mac.files(&id)["rtl/top.sv"].contains("still working"));
    put_back(&mac.desk, &mac.remote(), &id).unwrap();
    assert!(mac.agreed(&id)["rtl/top.sv"].contains("still working"));
    // Paused: neither side hears of the other, and then it goes on as if after a long time offline.
    mac.desk.with(|s| s.pause(&id)).unwrap();
    let (revision, mut f) = mac.web_open(&id);
    f.insert("rtl/sub.sv".into(), text("sub", "website"));
    mac.web_save(&id, revision, &f);
    mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "Mac"))));
    mac.sync(&id).unwrap();
    assert!(!mac.files(&id)["rtl/sub.sv"].contains("website"));
    mac.desk.with(|s| s.link(&id)).unwrap();
    mac.sync(&id).unwrap();
    let f = mac.agreed(&id);
    assert!(f["rtl/sub.sv"].contains("website") && f["rtl/top.sv"].contains("Mac"));
    // Deleted there forever: the copy here stays.
    service.sql(&format!("delete from public.chip_lab_designs where id = '{id}'"));
    assert!(mac.sync(&id).is_err());
    assert_eq!((mac.state(&id)["status"].as_str(), mac.files(&id).len()), (Some("gone"), 2));
    // Nothing leaves the Mac unless it was asked to.
    let own = mac.create(&[("secret.sv", "module secret; endmodule\n")]);
    mac.sync(&own).unwrap();
    assert!(mac.state(&own).is_null());
    assert_eq!(service.number(&format!("select count(*) from public.chip_lab_designs where id = '{own}'")), 0);
    drop(mac.dir);
}

#[test]
fn notices_say_when_to_look_and_missing_them_loses_nothing() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "notices@example.test");
    let id = shared(&mac);
    let (say, heard) = channel();
    std::thread::scope(|scope| {
        let session = &mac.session;
        scope.spawn(move || {
            let _ = notices::stay(session, |p| drop(say.send(p.map(str::to_owned))));
        });
        let next = |s| heard.recv_timeout(Duration::from_secs(s));
        assert_eq!(next(10), Ok(None), "connected");
        // A change of this Mac's own says nothing to it; the website's does.
        mac.edit(&id, |f| drop(f.insert("rtl/top.sv".into(), text("top", "Mac"))));
        mac.sync(&id).unwrap();
        assert!(next(1).is_err());
        let (revision, mut f) = mac.web_open(&id);
        f.insert("rtl/sub.sv".into(), text("sub", "website"));
        mac.web_save(&id, revision, &f);
        assert_eq!(next(10), Ok(Some(id.clone())));
        ask(&format!("{}/__test/drop-realtime", service.cloud), &json!({}));
        assert!(next(10).is_err(), "it ends, and the thread connects again");
    });
    // Nobody listens now. The comparison of revisions finds the change all the same.
    let (revision, mut f) = mac.web_open(&id);
    f.insert("rtl/top.sv".into(), text("top", "while nobody listened"));
    mac.web_save(&id, revision, &f);
    let (known, waiting) = mac.desk.with(|s| s.synchronized()).unwrap();
    assert!(waiting.is_empty());
    let r = mac.remote().reconcile(&Value::Object(known)).unwrap();
    assert!(r.gone.is_empty() && r.projects.iter().any(|p| p.project_id == id && p.known_revision.is_some()));
    mac.sync(&id).unwrap();
    assert!(mac.agreed(&id)["rtl/top.sv"].contains("while nobody"));
    // The runs made on the website, each with the state it ran on.
    let (revision, f) = mac.web_open(&id);
    mac.web(json!({ "do": "run", "id": id, "revision": revision, "files": f }));
    let runs = mac.remote().runs(&id).unwrap();
    assert_eq!((runs[0]["verdict"].as_str(), runs[0]["source_client"].as_str(), runs[0]["tree_sha256"].is_null()), (Some("PASS"), Some("web"), false));
}

#[test]
fn only_chosen_results_go_to_the_account() {
    let Some(service) = Service::new() else { return };
    let mac = Mac::new(&service, "results@example.test");
    let id = shared(&mac);
    let run = |project: &str, kind: &str, wave: &[u8]| {
        let run = Uuid::new_v4().to_string();
        let tree = service.sql(&format!("select tree_sha256 as t from public.chip_lab_manifests where project_id = '{project}' order by revision desc limit 1"));
        let record = json!({
            "kind": kind, "engine": "icarus", "engine_version": "1", "status": if kind == "simulate" { "completed" } else { "success" }, "duration_ms": 5, "errors": 0, "warnings": 1, "summary": {}, "config": { "top": "top" },
            "design_revision": 99, "tree_sha256": tree[0]["t"], "execution": { "process": 4242 }, "verdict": if kind == "simulate" { json!("PASS") } else { Value::Null },
        });
        mac.desk
            .with(|s| {
                s.put_run_file(project, &run, RunFile::Log, b"the log")?;
                s.put_run_file(project, &run, RunFile::Wave, wave)?;
                s.record_run(project, &run, record.as_object().unwrap().clone())
            })
            .unwrap();
        run
    };
    let send = || results::send_waiting(&mac.desk, &mac.remote(), &mut HashMap::new(), Duration::from_secs(1));
    let there = || service.number(&format!("select count(*) from public.chip_lab_runs where design_id = '{id}'"));
    let objects = |bucket: &str| service.number(&format!("select count(*) from storage.objects where bucket_id = '{bucket}' and name like '%/{id}/%'"));
    let state = |run: &str| mac.desk.with(|s| s.run_history(&id)).unwrap()["runs"].as_array().unwrap().iter().find(|r| r["id"] == *run).unwrap()["account"].clone();

    // Without a word from the person nothing generated leaves the Mac, though the project is synchronized.
    let first = run(&id, "simulate", b"wave");
    assert!(!send().unwrap() && there() == 0 && objects("chip-lab-waves") == 0 && state(&first).is_null());
    // One run, without its waveform.
    mac.desk.with(|s| s.send_run(&first, false)).unwrap();
    assert_eq!(state(&first)["state"], "waiting");
    assert!(send().unwrap());
    assert_eq!((there(), objects("chip-lab-logs"), objects("chip-lab-waves"), state(&first)["state"].as_str(), state(&first)["waveSent"].as_bool()), (1, 1, 0, Some("sent"), Some(false)));
    // The account ties it to the revision that ran, and gets nothing that is only about this Mac.
    let row = &service.sql(&format!("select r.manifest_id is not null as tied, r.source_client, r.design_revision, r.verdict, to_jsonb(r)::text like '%4242%' as told from public.chip_lab_runs r where id = '{first}'"))[0];
    assert_eq!((row["tied"].as_bool(), row["source_client"].as_str(), row["verdict"].as_str(), row["told"].as_bool()), (Some(true), Some("macos"), Some("PASS"), Some(false)));
    assert_ne!(row["design_revision"], 99);

    // The rule for all new ones, an interruption, and a waveform that the account wouldn't take.
    mac.desk.with(|s| s.set_storage_rule(&id, results::Send::Waveforms, 20)).unwrap();
    let (small, big, gates) = (run(&id, "simulate", b"wave"), run(&id, "simulate", &vec![7; 9 << 20]), run(&id, "synthesize", b""));
    service.faults(json!([{ "match": "chip_lab_record_run", "action": "lose-answer", "times": 1 }]));
    let _ = send();
    service.faults(json!([]));
    for _ in 0..3 {
        let _ = send();
    }
    assert_eq!((there(), objects("chip-lab-waves"), state(&small)["waveSent"].as_bool(), state(&big)["waveSent"].as_bool()), (3, 1, Some(true), Some(false)), "{} {}", state(&small), state(&big));
    assert!(state(&gates).is_null() && mac.desk.with(|s| s.send_run(&gates, false)).is_err(), "the account has no place for these");
    // A project that is only on this Mac.
    let own = mac.create(&[("a.v", "module a; endmodule\n")]);
    assert!(mac.desk.with(|s| s.set_storage_rule(&own, results::Send::Reports, 20)).is_err());
    // Fewer waveforms kept here.
    mac.desk.with(|s| s.set_storage_rule(&id, results::Send::Nothing, 1)).unwrap();
    let last = run(&id, "simulate", b"wave");
    let kept: Vec<_> = mac.desk.with(|s| s.run_history(&id)).unwrap()["runs"].as_array().unwrap().iter().filter(|r| !r["kept"]["wave"].is_null()).map(|r| r["id"].as_str().unwrap().to_owned()).collect();
    assert_eq!((kept, state(&last).is_null()), (vec![last.clone()], true));
}
