//! The synchronization service as this app sees it: the requests and answers of the functions in migration
//! 20261227002500_chip_lab_sync.sql. The website's side of the same contract is src/features/chip-lab/sync/contract.ts, and
//! docs/CHIP_LAB_SYNC.md describes the rules.
use crate::account::{health::Part, session::Identity, Failure, Session};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Mutex;
use uuid::Uuid;

type Result<T> = std::result::Result<T, Failure>;

/// What one download call takes (chip_lab_sync_download).
const DOWNLOAD_FILES: usize = 64;
const DOWNLOAD_BYTES: i64 = 4_000_000;

#[derive(Clone, Debug, Deserialize)]
pub struct ManifestFile {
    pub file_id: String,
    pub revision_id: String,
    pub path: String,
    pub sha256: String,
    pub bytes: i64,
    /// None for text. Otherwise the object in the private bucket chip-lab-sources.
    pub storage_path: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Manifest {
    pub project_id: String,
    pub revision: i64,
    pub name: String,
    pub description: String,
    pub kind: String,
    pub language: String,
    pub top_module: Option<String>,
    pub template_id: Option<String>,
    pub deleted_at: Option<String>,
    pub files: Vec<ManifestFile>,
}

#[derive(Debug, Deserialize)]
pub struct Changes {
    pub files: Vec<ChangedFile>,
}
#[derive(Debug, Deserialize)]
pub struct ChangedFile {
    pub file_id: String,
    pub revision_id: String,
    pub deleted: bool,
}

#[derive(Debug, Deserialize)]
struct Download {
    files: Vec<Downloaded>,
}
#[derive(Debug, Deserialize)]
struct Downloaded {
    revision_id: String,
    content: Option<String>,
}

/// Each names the revision it was made from. `base_revision_id` is null for a new file.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum Change {
    Put {
        file_id: String,
        revision_id: String,
        base_revision_id: Option<String>,
        path: String,
        sha256: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        content: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bytes: Option<i64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        storage_path: Option<String>,
    },
    Rename { file_id: String, revision_id: String, base_revision_id: String, path: String },
    Delete { file_id: String, revision_id: String, base_revision_id: String },
}

impl Change {
    /// (the file, the revision it will be)
    pub fn names(&self) -> (String, String) {
        match self {
            Self::Put { file_id, revision_id, .. } | Self::Rename { file_id, revision_id, .. } | Self::Delete { file_id, revision_id, .. } => (file_id.clone(), revision_id.clone()),
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct Committed {
    pub revision: i64,
    pub tree_sha256: String,
    pub name: String,
    pub deleted_at: Option<String>,
}
pub enum Answer {
    Committed(Committed),
    /// The account has moved on. Nothing was written.
    Conflict,
}

#[derive(Debug, Deserialize)]
pub struct Reconciled {
    pub projects: Vec<ReconciledProject>,
    pub gone: Vec<String>,
}
#[derive(Debug, Deserialize)]
pub struct ReconciledProject {
    pub project_id: String,
    #[cfg_attr(not(test), allow(dead_code))]
    pub known_revision: Option<i64>,
    pub revision: i64,
    pub name: String,
    pub language: String,
    pub kind: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

fn read<T: for<'a> Deserialize<'a>>(v: Value) -> Result<T> {
    serde_json::from_value(v).map_err(|_| Failure::new("unknown", "Semitree's answer couldn't be read. Update the app if this goes on."))
}

/// The account's side of synchronization, as one person on one device.
pub struct Remote<'a> {
    pub session: &'a Session,
    pub who: Identity,
}

/// Accounts that know this device since the app started.
static REGISTERED: Mutex<Vec<Uuid>> = Mutex::new(vec![]);

impl<'a> Remote<'a> {
    pub fn new(session: &'a Session) -> Result<Self> {
        let who = session.identity().ok_or_else(|| Failure::new("signed_out", "Sign in first."))?;
        Ok(Self { session, who })
    }

    fn rpc(&self, name: &str, args: &Value) -> Result<Value> {
        self.session.ask(self.who.account, |cloud, token| cloud.rpc(name, args, token))
    }

    /// A write, by a device that the account knows.
    fn write(&self, name: &str, args: &Value) -> Result<Value> {
        let known = || REGISTERED.lock().unwrap_or_else(|e| e.into_inner());
        for again in [true, false] {
            if !known().contains(&self.who.account) {
                self.rpc("chip_lab_sync_register_device", &json!({ "p_device": self.who.device, "p_platform": "macos", "p_name": device_name(), "p_app_version": env!("CARGO_PKG_VERSION") }))?;
                known().push(self.who.account);
            }
            match self.rpc(name, args) {
                // Forgotten: an account keeps its hundred latest devices.
                Err(e) if again && e.code == "unknown_device" => known().retain(|a| *a != self.who.account),
                out => return out,
            }
        }
        unreachable!("the second answer is always returned")
    }

    pub fn manifest(&self, project: &str) -> Result<Manifest> {
        read(self.rpc("chip_lab_sync_manifest", &json!({ "p_project": project }))?)
    }
    pub fn changes(&self, project: &str, since: i64) -> Result<Changes> {
        read(self.rpc("chip_lab_sync_changes", &json!({ "p_project": project, "p_since": since }))?)
    }
    /// Of the projects in `known` ({ project id: revision }): which are at another revision, and which are gone.
    pub fn reconcile(&self, known: &Value) -> Result<Reconciled> {
        read(self.rpc("chip_lab_sync_reconcile", &json!({ "p_known": known }))?)
    }
    /// Sends a create or a commit. The same request may be sent any number of times: it is carried out once.
    pub fn send(&self, function: &str, request: &Value) -> Result<Answer> {
        let v = self.write(function, request)?;
        if v["status"] == "conflict" { Ok(Answer::Conflict) } else { read(v).map(Answer::Committed) }
    }
    pub fn acknowledge(&self, project: &str, revision: i64) -> Result<()> {
        self.write("chip_lab_sync_ack", &json!({ "p_device": self.who.device, "p_project": project, "p_revision": revision })).map(|_| ())
    }

    /// Gets the contents of file revisions, and hands over each as it arrives, so that an interruption loses only what was on
    /// its way. `keep` checks the hash. A file that can't be had doesn't keep the others from arriving.
    pub fn contents(&self, project: &str, files: &[&ManifestFile], mut keep: impl FnMut(&ManifestFile, &[u8]) -> Result<()>) -> Result<()> {
        let mut trouble = None;
        let mut note = |r: Result<()>| match r {
            Err(e) if e.is_network() || ["signed_out", "session_expired"].contains(&e.code.as_str()) => Err(e),
            Err(e) => {
                trouble.get_or_insert(e);
                Ok(())
            }
            Ok(()) => Ok(()),
        };
        let mut texts = files.iter().filter(|f| f.storage_path.is_none()).peekable();
        while texts.peek().is_some() {
            let (mut batch, mut bytes) = (vec![], 0);
            while let Some(f) = texts.next_if(|f| batch.is_empty() || (batch.len() < DOWNLOAD_FILES && bytes + f.bytes <= DOWNLOAD_BYTES)) {
                bytes += f.bytes;
                batch.push(*f);
            }
            let ids: Vec<_> = batch.iter().map(|f| &f.revision_id).collect();
            let got: Download = read(self.rpc("chip_lab_sync_download", &json!({ "p_project": project, "p_revisions": ids }))?)?;
            let mut got: std::collections::HashMap<_, _> = got.files.into_iter().filter_map(|f| Some((f.revision_id, f.content?))).collect();
            for f in batch {
                let text = got.remove(&f.revision_id).ok_or_else(|| Failure::new("content_missing", format!("The account's copy of {} couldn't be read. It is tried again.", f.path)));
                note(text.and_then(|t| keep(f, t.as_bytes())))?;
            }
        }
        for f in files {
            if let Some(path) = &f.storage_path {
                note(self.session.ask_of(Part::Storage, self.who.account, |cloud, token| super::upload::download(cloud, token, path)).and_then(|bytes| keep(f, &bytes)))?;
            }
        }
        trouble.map_or(Ok(()), Err)
    }

    /// Who made a file's revision in the account, and when. Only shown, so a failure is no trouble.
    pub fn about(&self, revision: &str) -> Option<(String, String)> {
        let rows = self.session.ask(self.who.account, |cloud, token| cloud.get("/rest/v1/chip_lab_file_revisions", &[("select", "created_at,source_client"), ("id", &format!("eq.{revision}"))], token)).ok()?;
        Some((rows[0]["created_at"].as_str()?.to_owned(), rows[0]["source_client"].as_str()?.to_owned()))
    }

    /// The runs kept with a project in the account, newest first: from the website, each with the source state it ran on.
    /// Adds a run made here, by the website's own function. Answers which old files the account doesn't need any more.
    pub(super) fn record_run(&self, project: &str, mut run: serde_json::Map<String, Value>) -> Result<Value> {
        run.insert("device_id".into(), json!(self.who.device));
        self.write("chip_lab_record_run", &json!({ "p_design_id": project, "p_run": run }))
    }
    pub fn runs(&self, project: &str) -> Result<Value> {
        const COLUMNS: &str = "id,design_id,design_revision,kind,engine_version,status,verdict,top_module,duration_ms,errors,warnings,created_at,tree_sha256,manifest_id,source_client,git_commit";
        self.session.ask(self.who.account, |cloud, token| cloud.get("/rest/v1/chip_lab_runs", &[("select", COLUMNS), ("design_id", &format!("eq.{project}")), ("order", "created_at.desc"), ("limit", "50")], token))
    }
}

/// Shown on the website next to what this Mac changed. The Mac's own name often has the person's name in it, so it isn't sent.
fn device_name() -> &'static str {
    if cfg!(target_os = "macos") { "Chip Lab for Mac" } else { "Chip Lab (test build)" }
}
