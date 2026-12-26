//! Copying projects in and out: a folder or a ZIP into the app's own workspace, and a project out as a ZIP. The source is
//! only ever read. Nothing is copied before the person has seen what would be, and a stopped copy leaves nothing behind.
use crate::{
    folder,
    jobs::Job,
    schema::sha256,
    store::{io, now, Result, RunFile, Store},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{BufReader, Read, Write},
    path::{Path, PathBuf},
};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

pub const MANIFEST: &str = "semitree-export.json";
const RESULTS: &str = "semitree-results/";
const MAX_ARCHIVE: u64 = 1024 * 1024 * 1024;
/// Everything in one import, unpacked. Stops an archive made to fill the disk.
const MAX_BYTES: u64 = 4 * 1024 * 1024 * 1024;
const MAX_DEPTH: usize = 40;
const STOPPED: &str = "Stopped. Nothing was imported.";

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Hdl,
    /// Project settings: Chip Lab's own, or another tool's, kept as a file.
    Config,
    Text,
    /// Kept beside the project. The editor doesn't hold it.
    Other,
    Git,
}

#[derive(Clone, Serialize)]
pub struct Item {
    /// Its path in the folder or archive.
    from: String,
    /// Its path in the project.
    to: String,
    kind: Kind,
    bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<String>,
    #[serde(skip)]
    entry: usize,
}

#[derive(Serialize)]
pub struct Left {
    path: String,
    why: String,
}

/// What an import would do. Changes nothing.
#[derive(Serialize)]
pub struct Plan {
    pub name: String,
    description: String,
    language: String,
    top: Option<String>,
    items: Vec<Item>,
    left: Vec<Left>,
    /// Why it can't be imported as it is.
    problem: Option<String>,
    /// It was exported by Chip Lab.
    exported: bool,
    #[serde(skip)]
    source: PathBuf,
    #[serde(skip)]
    zip: bool,
}

fn is_clutter(rel: &str) -> bool {
    let last = rel.rsplit('/').next().unwrap_or(rel);
    rel.split('/').any(|p| p == "__MACOSX") || matches!(last, ".DS_Store" | "Thumbs.db" | "desktop.ini") || last.starts_with("._")
}
fn is_tool_settings(rel: &str) -> bool {
    let last = rel.rsplit('/').next().unwrap_or(rel).to_ascii_lowercase();
    rel == folder::PROJECT_FILE
        || matches!(last.as_str(), "makefile" | "fusesoc.conf" | "config.mk" | "config.json" | "config.tcl")
        || [".f", ".core", ".xpr", ".qpf", ".qsf", ".xdc", ".sdc", ".ucf", ".mk", ".tcl"].iter().any(|e| last.ends_with(e))
}

/// As cleanPath in project-import.ts: characters a project path can't have become _.
fn cleaned(rel: &str) -> Option<String> {
    let parts: Vec<String> = rel
        .split('/')
        .map(|s| {
            let t: String = s.chars().map(|c| if c.is_ascii_alphanumeric() || "_.-".contains(c) { c } else { '_' }).collect();
            let rest = t.trim_start_matches(['.', '-']);
            if rest.len() < t.len() { format!("_{rest}") } else { t }
        })
        .collect();
    Some(parts.join("/")).filter(|p| folder::is_safe_path(p))
}
fn numbered(rel: &str, n: usize) -> String {
    let (dir, base) = rel.rsplit_once('/').map_or(("", rel), |(d, b)| (d, b));
    let (stem, ext) = base.rsplit_once('.').filter(|(s, _)| !s.is_empty()).map_or((base, String::new()), |(s, e)| (s, format!(".{e}")));
    format!("{dir}{}{stem}-{n}{ext}", if dir.is_empty() { "" } else { "/" })
}

/// Sorts what a source holds into what would be copied, and as what.
#[derive(Default)]
struct Sorter {
    items: Vec<Item>,
    left: Vec<Left>,
    taken: HashSet<String>,
    settings: Option<Value>,
    keep_names: bool,
}
impl Sorter {
    fn leave(&mut self, path: impl Into<String>, why: impl Into<String>) {
        self.left.push(Left { path: path.into(), why: why.into() });
    }
    /// `text`: the file's bytes, read only for files that a project could hold.
    fn add(&mut self, from: &str, bytes: u64, entry: usize, text: impl FnOnce() -> Result<Vec<u8>>) -> Result<()> {
        let mut item = Item { from: from.into(), to: from.into(), kind: Kind::Other, bytes, note: None, entry };
        if from.starts_with(".git/") {
            item.kind = Kind::Git;
        } else if from == MANIFEST {
            self.settings = serde_json::from_slice(&text()?).ok().filter(|v: &Value| v["format"] == "semitree-export");
            if self.settings.is_some() {
                return Ok(());
            }
        } else if from.starts_with(RESULTS) {
            item.note = Some("a kept result".into());
        } else if folder::has_project_extension(from) {
            let safe = folder::is_safe_path(from).then(|| from.to_owned()).or_else(|| if self.keep_names { None } else { cleaned(from) });
            match safe {
                None => item.note = Some("its name can't be used in the editor, so it is only kept beside the project".into()),
                Some(_) if bytes > 4 * folder::MAX_FILE_CHARS as u64 => item.note = Some("too big for the editor, so it is only kept beside the project".into()),
                Some(to) => match folder::decode(&text()?) {
                    Some(t) if t.text.chars().count() <= folder::MAX_FILE_CHARS => {
                        item.kind = match folder::language_of(&to) {
                            _ if is_tool_settings(&to) => Kind::Config,
                            "verilog" | "systemverilog" | "vhdl" => Kind::Hdl,
                            _ => Kind::Text,
                        };
                        if to != from {
                            item.note = Some(format!("named {to} in the project"));
                        }
                        item.to = to;
                    }
                    Some(_) => item.note = Some("too long for the editor, so it is only kept beside the project".into()),
                    None => item.note = Some("not UTF-8 text, so the editor can't hold it".into()),
                },
            }
        } else if is_tool_settings(from) {
            item.kind = Kind::Config;
            item.note = Some("another tool's settings, kept as a file and never run".into());
        }
        // Two names that differ only in capitals are one file on most Mac disks.
        let mut n = 2;
        let first = item.to.clone();
        while !self.taken.insert(item.to.to_lowercase()) {
            item.to = numbered(&first, n);
            item.note = Some(format!("named {} in the project, because another file has its name", item.to));
            n += 1;
        }
        self.items.push(item);
        Ok(())
    }
    fn plan(mut self, name: String, source: &Path, zip: bool) -> Plan {
        self.items.sort_by(|a, b| a.to.cmp(&b.to));
        let in_editor = |i: &&Item| matches!(i.kind, Kind::Hdl | Kind::Text) || (i.kind == Kind::Config && folder::has_project_extension(&i.to));
        let count = self.items.iter().filter(in_editor).count();
        let text: u64 = self.items.iter().filter(in_editor).map(|i| i.bytes).sum();
        let hdl: Vec<String> = self.items.iter().filter(|i| i.kind == Kind::Hdl).map(|i| i.to.clone()).collect();
        let problem = if count == 0 {
            Some(format!("There is nothing here that Chip Lab can open. It opens: {}.", folder::EXTENSIONS.map(|e| format!(".{e}")).join(", ")))
        } else if count > folder::MAX_FILES {
            Some(format!("It has {count} source and text files, and a project can hold {}. Import a smaller folder.", folder::MAX_FILES))
        } else if text > folder::MAX_PROJECT_BYTES as u64 {
            Some("Its source and text files hold over 10 MB, the most a project can hold. Import a smaller folder.".into())
        } else if self.items.iter().map(|i| i.bytes).sum::<u64>() > MAX_BYTES {
            Some("It is over 4 GB. Import a smaller folder.".into())
        } else {
            None
        };
        let about = self.settings.as_ref().map_or(Value::Null, |m| m["project"].clone());
        let said = |k: &str| about[k].as_str().map(str::to_owned);
        if let Some(files) = self.settings.as_ref().and_then(|m| m["files"].as_array()) {
            let there: HashSet<&str> = self.items.iter().map(|i| i.from.as_str()).collect();
            let gone: Vec<Left> = files.iter().filter_map(|f| f["path"].as_str()).filter(|p| !there.contains(p)).map(|p| Left { path: p.into(), why: "named in the export's list, but not in it".into() }).collect();
            self.left.extend(gone);
        }
        Plan {
            name: said("name").unwrap_or(name),
            description: said("description").unwrap_or_default(),
            language: said("language").filter(|l| ["verilog", "systemverilog", "vhdl"].contains(&l.as_str())).unwrap_or_else(|| folder::language_for(hdl.iter()).into()),
            top: said("top_module"),
            exported: self.settings.is_some(),
            items: self.items,
            left: self.left,
            problem,
            source: source.into(),
            zip,
        }
    }
}

fn plan_folder(root: &Path, job: &Job) -> Result<Plan> {
    let mut s = Sorter { keep_names: root.join(".git").is_dir(), ..Sorter::default() };
    let mut todo = vec![(root.to_path_buf(), String::new(), 0)];
    let mut seen = 0u64;
    while let Some((dir, prefix, depth)) = todo.pop() {
        for entry in fs::read_dir(&dir).map_err(|e| folder::unreadable(&dir, &e))? {
            if job.stopped() {
                return Err(STOPPED.into());
            }
            let entry = entry.map_err(io)?;
            let Ok(name) = entry.file_name().into_string() else {
                s.leave(format!("{prefix}{}", entry.file_name().to_string_lossy()), "its name can't be read");
                continue;
            };
            let rel = format!("{prefix}{name}");
            let kind = entry.file_type().map_err(io)?;
            seen += 1;
            job.at(seen, 0);
            let in_git = rel == ".git" || rel.starts_with(".git/");
            if seen > folder::MAX_ENTRIES as u64 * 4 {
                return Err("That folder holds too many files. Choose the folder that has just the project's own files.".into());
            } else if is_clutter(&rel) {
            } else if kind.is_symlink() {
                s.leave(rel, "a link to another place, which isn't followed");
            } else if !folder::is_inside(&rel) {
                s.leave(rel, "its name can't be used");
            } else if kind.is_dir() {
                if !in_git && name == ".git" {
                    s.leave(rel, "a repository inside another one");
                } else if !in_git && !(prefix.is_empty() && name == folder::RESULTS_FOLDER) && folder::is_output_folder(&entry.path(), &name) {
                    s.leave(format!("{rel}/"), "a tool's output");
                } else if depth >= MAX_DEPTH {
                    s.leave(format!("{rel}/"), "too many folders inside each other");
                } else {
                    todo.push((entry.path(), format!("{rel}/"), depth + 1));
                }
            } else if rel == ".git" {
                s.leave(rel, "it names a repository kept in another folder");
            } else if kind.is_file() {
                let path = entry.path();
                s.add(&rel, entry.metadata().map_err(io)?.len(), 0, || fs::read(&path).map_err(|e| folder::unreadable(&path, &e)))?;
            } else {
                s.leave(rel, "not an ordinary file");
            }
        }
    }
    let name = root.file_name().map_or_else(|| "Imported project".into(), |n| n.to_string_lossy().into_owned());
    Ok(s.plan(name, root, false))
}

type Archive = ZipArchive<BufReader<File>>;
fn archive(path: &Path) -> Result<Archive> {
    let file = File::open(path).map_err(|e| folder::unreadable(path, &e))?;
    if file.metadata().map_err(io)?.len() > MAX_ARCHIVE {
        return Err("This archive is over 1 GB. Unpack it and import the folder.".into());
    }
    ZipArchive::new(BufReader::new(file)).map_err(|e| format!("This archive can't be read: {e}"))
}
/// At most `max` bytes of one entry, whatever size the archive says it has.
fn unpacked(zip: &mut Archive, entry: usize, max: u64) -> Result<Vec<u8>> {
    let f = zip.by_index(entry).map_err(|e| format!("The archive is damaged: {e}"))?;
    let mut out = vec![];
    f.take(max + 1).read_to_end(&mut out).map_err(|e| format!("The archive is damaged: {e}"))?;
    if out.len() as u64 > max {
        return Err("The archive is damaged: a file in it is longer than it says.".into());
    }
    Ok(out)
}

/// A folder that only wraps the project, as archives often have. One that means something in a project stays.
fn wrapper(names: &[String]) -> Option<String> {
    let first = names.first()?.split_once('/')?.0.to_owned();
    let means = ["rtl", "src", "source", "sources", "hdl", "include", "inc", "headers", "tb", "test", "tests", "testbench", "sim", "doc", "docs", "config", "script", "scripts", "ip", "lib"];
    let around = format!("{first}/");
    (!first.starts_with('.') && !means.contains(&first.to_ascii_lowercase().as_str()) && names.iter().all(|n| n.starts_with(&around))).then_some(first)
}

fn plan_zip(path: &Path, job: &Job) -> Result<Plan> {
    let mut zip = archive(path)?;
    if zip.len() > folder::MAX_ENTRIES * 4 {
        return Err("This archive holds too many files.".into());
    }
    let mut s = Sorter::default();
    let mut found = vec![];
    for i in 0..zip.len() {
        let (name, bytes, dir, link, locked) = match zip.by_index_raw(i) {
            Ok(f) => (f.name().map(|n| n.replace('\\', "/")).unwrap_or_default(), f.size(), f.is_dir(), f.is_symlink(), f.encrypted()),
            Err(e) => return Err(format!("The archive is damaged: {e}")),
        };
        let name = name.trim_start_matches("./").to_owned();
        let drive = name.as_bytes().get(1) == Some(&b':');
        if dir || is_clutter(&name) {
        } else if link {
            s.leave(name, "a link to another place, which isn't followed");
        } else if locked {
            s.leave(name, "locked with a password");
        } else if drive || !folder::is_inside(&name) {
            s.leave(name, "its path could point outside the project");
        } else {
            found.push((name, bytes, i));
        }
    }
    let names: Vec<String> = found.iter().map(|f| f.0.clone()).collect();
    let outer = wrapper(&names);
    let strip = outer.as_ref().map_or(0, |o| o.len() + 1);
    s.keep_names = names.iter().any(|n| n[strip..].starts_with(".git/"));
    let total = found.len() as u64;
    let mut size = 0;
    let mut outputs = HashSet::new();
    for (n, (name, bytes, i)) in found.into_iter().enumerate() {
        if job.stopped() {
            return Err(STOPPED.into());
        }
        job.at(n as u64, total);
        size += bytes;
        if size > MAX_BYTES {
            return Err("This archive holds over 4 GB. Unpack it and import a part.".into());
        }
        let rel = &name[strip..];
        let folders: Vec<&str> = rel.split('/').rev().skip(1).collect::<Vec<_>>().into_iter().rev().collect();
        let output = (!rel.starts_with(RESULTS) && !rel.starts_with(".git/")).then(|| folders.iter().position(|f| folder::is_output_folder(Path::new(""), f))).flatten();
        if let Some(at) = output {
            let dir = format!("{}/", folders[..=at].join("/"));
            if outputs.insert(dir.clone()) {
                s.leave(dir, "a tool's output");
            }
            continue;
        }
        s.add(rel, bytes, i, || unpacked(&mut zip, i, bytes.min(4 * folder::MAX_FILE_CHARS as u64)))?;
    }
    let name = outer.unwrap_or_else(|| path.file_stem().map_or_else(|| "Imported project".into(), |n| n.to_string_lossy().into_owned()));
    Ok(s.plan(name, path, true))
}

pub fn plan(source: &Path, job: &Job) -> Result<Plan> {
    if source.is_dir() {
        plan_folder(source, job)
    } else {
        plan_zip(source, job)
    }
}

#[derive(Deserialize)]
pub struct Choices {
    pub name: String,
    /// Files the editor doesn't hold, such as data sheets and waveforms.
    pub others: bool,
    pub git: bool,
}

/// Copies what the plan lists into `into`, which is new.
fn copy(plan: &Plan, c: &Choices, into: &Path, job: &Job) -> Result<()> {
    let wanted: Vec<&Item> = plan
        .items
        .iter()
        .filter(|i| match i.kind {
            Kind::Other => c.others,
            Kind::Git => c.git,
            Kind::Config => c.others || folder::has_project_extension(&i.to),
            _ => true,
        })
        .collect();
    job.at(0, wanted.iter().map(|i| i.bytes).sum::<u64>().max(1));
    let mut zip = if plan.zip { Some(archive(&plan.source)?) } else { None };
    let mut buffer = vec![0; 256 * 1024];
    for item in wanted {
        let to = into.join(&item.to);
        fs::create_dir_all(to.parent().ok_or("No folder")?).map_err(io)?;
        let mut out = fs::OpenOptions::new().write(true).create_new(true).open(&to).map_err(io)?;
        let mut left = item.bytes;
        let mut pour = |from: &mut dyn Read| -> Result<()> {
            loop {
                if job.stopped() {
                    return Err(STOPPED.into());
                }
                let n = from.read(&mut buffer).map_err(|e| format!("{} couldn't be read: {e}", item.from))?;
                if n == 0 {
                    return Ok(());
                }
                if plan.zip {
                    left = left.checked_sub(n as u64).ok_or("The archive is damaged: a file in it is longer than it says.")?;
                }
                out.write_all(&buffer[..n]).map_err(io)?;
                job.add(n as u64);
            }
        };
        match zip.as_mut() {
            Some(z) => pour(&mut z.by_index(item.entry).map_err(|e| format!("The archive is damaged: {e}"))?)?,
            None => {
                // Looked at again, because time has passed since the plan.
                folder::plain_entry(&plan.source, &item.from)?.ok_or_else(|| format!("{} isn't there any more. Nothing was imported.", item.from))?;
                pour(&mut File::open(plan.source.join(&item.from)).map_err(|e| folder::unreadable(&plan.source.join(&item.from), &e))?)?;
            }
        }
    }
    Ok(())
}

/// A copy of the source as a new project. The records aren't touched until everything is copied.
pub fn fill(root: &Path, plan: &Plan, c: &Choices, job: &Job) -> Result<PathBuf> {
    if let Some(p) = &plan.problem {
        return Err(p.clone());
    }
    let staging = root.join("importing").join(uuid::Uuid::new_v4().to_string());
    fs::create_dir_all(&staging).map_err(io)?;
    copy(plan, c, &staging, job).map(|()| staging.clone()).inspect_err(|_| drop(fs::remove_dir_all(&staging)))
}

impl Store {
    pub fn finish_import(&self, plan: &Plan, c: &Choices, filled: &Path) -> Result<String> {
        let from = if plan.zip { "a ZIP" } else { "a folder" };
        let name = plan.source.file_name().unwrap_or_default().to_string_lossy();
        self.adopt(filled, &c.name, &plan.description, &plan.language, plan.top.clone(), &format!("Imported from {from}, {name}")).inspect_err(|_| drop(fs::remove_dir_all(filled)))
    }

    /// Writes the project as an ordinary ZIP: its files as they are on disk, and a readable list of them.
    pub fn export(&self, id: &str, o: &ExportChoices, to: &Path) -> Result<()> {
        let p = self.current(id)?.ok_or("That project isn't here any more.")?;
        let root = self.source_dir(&p);
        let mut names: Vec<String> = p.files.keys().filter(|f| o.config || *f != folder::PROJECT_FILE).cloned().collect();
        if o.others {
            names.extend(self.other_files(&p.id)?.iter().filter_map(|f| f["path"].as_str().map(str::to_owned)).filter(|n| n != MANIFEST));
        }
        names.sort();
        let part = to.with_file_name(format!(".{}.part", uuid::Uuid::new_v4()));
        let write = || -> Result<()> {
            let bad = |e: zip::result::ZipError| format!("The export couldn't be written: {e}");
            let mut zip = ZipWriter::new(File::create_new(&part).map_err(|e| format!("The export couldn't be written: {e}"))?);
            let mut put = |name: &str, bytes: &[u8]| -> Result<()> {
                zip.start_file(name, SimpleFileOptions::default().large_file(bytes.len() as u64 > u32::MAX as u64)).map_err(bad)?;
                zip.write_all(bytes).map_err(|e| format!("The export couldn't be written: {e}"))
            };
            let mut list = vec![];
            for name in &names {
                folder::plain_entry(&root, name)?.ok_or_else(|| format!("{name} isn't there any more."))?;
                let bytes = fs::read(root.join(name)).map_err(|e| folder::unreadable(&root.join(name), &e))?;
                list.push(json!({ "path": name, "bytes": bytes.len(), "sha256": sha256(&bytes) }));
                put(name, &bytes)?;
            }
            let mut results = vec![];
            // Results that an earlier import brought along keep their numbers.
            let numbered = |n: &String| n.strip_prefix(RESULTS)?.get(..2)?.parse::<usize>().ok();
            let taken = names.iter().filter_map(numbered).max().unwrap_or(0);
            for (n, run) in o.results.iter().enumerate() {
                let row = self.run(run)?.filter(|r| r["design_id"] == json!(p.id)).ok_or("One of the chosen results isn't here any more.")?;
                let dir = format!("{RESULTS}{:02}-{}/", taken + n + 1, row["kind"].as_str().unwrap_or("run"));
                for (kind, file) in [(RunFile::Log, "run.log"), (RunFile::Wave, "wave.vcd"), (RunFile::Inputs, "inputs.json"), (RunFile::Netlist, "netlist.json")] {
                    if let Some(mut bytes) = self.read_run_file(run, kind)? {
                        if !matches!(kind, RunFile::Log) {
                            let mut plain = vec![];
                            flate2::read::GzDecoder::new(bytes.as_slice()).take(512 * 1024 * 1024).read_to_end(&mut plain).map_err(io)?;
                            bytes = plain;
                        }
                        put(&format!("{dir}{file}"), &bytes)?;
                    }
                }
                put(&format!("{dir}run.json"), &serde_json::to_vec_pretty(&row).map_err(|e| e.to_string())?)?;
                results.push(json!({ "folder": dir, "kind": row["kind"], "status": row["status"], "verdict": row["verdict"], "created_at": row["created_at"] }));
            }
            let git = crate::git::stamp(&root).map(|g| json!({ "branch": g.branch, "commit": g.commit, "uncommitted_changes": g.dirty }));
            let manifest = json!({
                "format": "semitree-export", "version": 1, "exported_at": now(), "app": format!("Semitree Chip Lab {}", env!("CARGO_PKG_VERSION")),
                "project": { "name": p.name, "description": p.description, "language": p.language, "top_module": p.top_module },
                "files": list, "results": results, "git": git,
            });
            put(MANIFEST, &serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?)?;
            zip.finish().map_err(bad)?.sync_all().map_err(io)?;
            fs::rename(&part, to).map_err(|e| format!("The export couldn't be written: {e}"))
        };
        write().inspect_err(|_| drop(fs::remove_file(&part)))?;
        self.log(&p.id, "exported", &to.file_name().unwrap_or_default().to_string_lossy())
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct ExportChoices {
    pub config: bool,
    pub others: bool,
    pub results: Vec<String>,
}

/// Plans that a page has been shown, until it goes ahead or closes the dialog.
#[derive(Default)]
pub struct Plans(pub HashMap<String, Plan>);

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn tree(files: &[(&str, &[u8])]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (p, t) in files {
            fs::create_dir_all(dir.path().join(p).parent().unwrap()).unwrap();
            fs::write(dir.path().join(p), t).unwrap();
        }
        dir
    }
    fn listing(root: &Path) -> Vec<(String, Vec<u8>)> {
        let mut out = vec![];
        let mut todo = vec![root.to_path_buf()];
        while let Some(d) = todo.pop() {
            for e in fs::read_dir(d).unwrap().flatten() {
                if e.path().is_dir() {
                    todo.push(e.path());
                } else {
                    out.push((e.path().strip_prefix(root).unwrap().to_str().unwrap().to_owned(), fs::read(e.path()).unwrap()));
                }
            }
        }
        out.sort();
        out
    }
    fn zipped(files: &[(&str, &[u8])]) -> tempfile::NamedTempFile {
        let mut z = ZipWriter::new(Cursor::new(vec![]));
        for (n, t) in files {
            z.start_file(*n, SimpleFileOptions::default()).unwrap();
            z.write_all(t).unwrap();
        }
        let f = tempfile::Builder::new().suffix(".zip").tempfile().unwrap();
        fs::write(f.path(), z.finish().unwrap().into_inner()).unwrap();
        f
    }
    fn import(s: &Store, source: &Path, git: bool) -> (Plan, String) {
        let job = Job::default();
        let plan = plan(source, &job).unwrap();
        let c = Choices { name: plan.name.clone(), others: true, git };
        let filled = fill(&s.root, &plan, &c, &job).unwrap();
        let id = s.finish_import(&plan, &c, &filled).unwrap();
        (plan, id)
    }
    fn kind(p: &Plan, to: &str) -> Option<Kind> {
        p.items.iter().find(|i| i.to == to).map(|i| i.kind)
    }

    #[test]
    fn a_folder_is_copied_whole_and_left_as_it_was() {
        let src = tree(&[
            ("rtl/core/alu.sv", b"module alu; endmodule\r\n"), ("tb/alu_tb.sv", b"module alu_tb; endmodule\n"), ("rtl/my file.v", b"x"), ("docs/data sheet.pdf", b"%PDF"), ("latin.v", b"// caf\xe9\n"),
            ("Makefile", b"all:\n"), ("obj_dir/Valu.v", b"out"), (".git/HEAD", b"ref: refs/heads/main\n"), (".gitignore", b"obj_dir\n"), (".DS_Store", b"x"), ("run.tcl", b"exit\n"),
        ]);
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc/passwd", src.path().join("link.v")).unwrap();
        let before = listing(src.path());
        let home = tempfile::tempdir().unwrap();
        let s = Store::open(home.path()).unwrap();
        let (p, id) = import(&s, src.path(), true);
        assert_eq!(listing(src.path()), before, "the source is untouched");
        assert_eq!([kind(&p, "rtl/core/alu.sv"), kind(&p, "Makefile"), kind(&p, "run.tcl"), kind(&p, ".git/HEAD"), kind(&p, "latin.v")], [Some(Kind::Hdl), Some(Kind::Config), Some(Kind::Config), Some(Kind::Git), Some(Kind::Other)]);
        let left: Vec<_> = p.left.iter().map(|l| l.path.as_str()).collect();
        assert!(left.contains(&"obj_dir/") && left.contains(&"link.v"), "{left:?}");
        let v = s.get(&id).unwrap().unwrap();
        assert_eq!((v["origin"].as_str(), v["language"].as_str(), v["file_count"].as_u64()), (Some("import"), Some("systemverilog"), Some(3)));
        let copied = listing(&s.location(&id).unwrap());
        // With its history beside it, no file may be renamed.
        assert!(copied.contains(&("rtl/my file.v".into(), b"x".to_vec())) && copied.contains(&("rtl/core/alu.sv".into(), b"module alu; endmodule\r\n".to_vec())));
        assert_eq!(copied.len(), 9);
        assert!(!home.path().join("importing").read_dir().is_ok_and(|mut d| d.next().is_some()), "nothing is left in between");
        s.save(&id, 1, crate::store::SaveMode::Save, serde_json::from_value(json!({ "files": { "rtl/core/alu.sv": "changed" } })).unwrap()).unwrap();
        assert_eq!(listing(src.path()), before, "editing the copy doesn't reach it");
    }

    #[test]
    fn a_stopped_import_leaves_nothing() {
        let src = tree(&[("a.v", b"a"), ("b.v", b"b")]);
        let home = tempfile::tempdir().unwrap();
        let s = Store::open(home.path()).unwrap();
        let jobs = crate::jobs::Jobs::default();
        let id = uuid::Uuid::new_v4();
        let plan = plan(src.path(), &Job::default()).unwrap();
        let c = Choices { name: "x".into(), others: true, git: false };
        let r = jobs.run(id, |job| {
            jobs.stop(id);
            fill(&s.root, &plan, &c, job)
        });
        assert!(r.unwrap_err().starts_with("Stopped"));
        assert_eq!(fs::read_dir(home.path().join("importing")).unwrap().count(), 0);
        assert!(s.list(false).unwrap().is_empty() && jobs.progress(id).is_none());
        fs::remove_file(src.path().join("b.v")).unwrap();
        assert!(fill(&s.root, &plan, &c, &Job::default()).unwrap_err().contains("b.v"));
        assert_eq!(fs::read_dir(home.path().join("importing")).unwrap().count(), 0);
    }

    #[test]
    fn an_archive_cant_reach_outside_and_same_names_are_kept_apart() {
        let z = zipped(&[
            ("chip-main/rtl/a.v", b"a"), ("chip-main/rtl/A.v", b"A"), ("chip-main/rtl/b c.v", b"b"), ("chip-main/build/out.v", b"o"), ("chip-main/x.fst", b"\0\0"), ("__MACOSX/chip-main/._a.v", b""),
        ]);
        let home = tempfile::tempdir().unwrap();
        let s = Store::open(home.path()).unwrap();
        let (p, id) = import(&s, z.path(), false);
        assert_eq!(p.name, "chip-main");
        let files = s.get(&id).unwrap().unwrap()["files"].clone();
        assert_eq!(files, json!({ "rtl/a.v": "a", "rtl/A-2.v": "A", "rtl/b_c.v": "b" }));
        assert!(p.left.iter().any(|l| l.path == "build/"));

        let bad = zipped(&[("ok.v", b"k"), ("../out.v", b"x"), ("/abs.v", b"x"), ("C:/w.v", b"x"), ("a/../../b.v", b"x")]);
        let p = plan(bad.path(), &Job::default()).unwrap();
        assert_eq!((p.items.len(), p.left.len()), (1, 4));
        let broken = tempfile::NamedTempFile::new().unwrap();
        fs::write(broken.path(), b"PK not really").unwrap();
        assert!(plan_zip(broken.path(), &Job::default()).is_err());
    }

    #[test]
    fn an_export_comes_back_the_same() {
        let src = tree(&[("rtl/a.v", b"module a;\r\nendmodule\r\n"), ("notes.md", b"# n\n"), ("ref/wave.fst", b"\0\x01"), ("chiplab.project.json", b"{}")]);
        let home = tempfile::tempdir().unwrap();
        let s = Store::open(home.path()).unwrap();
        let (id, _) = s.open_folder(src.path(), None).unwrap();
        s.rename(&id, "My chip", Some("What it does".into())).unwrap();
        let run = uuid::Uuid::new_v4().to_string();
        let mut gz = flate2::write::GzEncoder::new(vec![], flate2::Compression::fast());
        gz.write_all(b"$end").unwrap();
        s.put_run_file(&id, &run, RunFile::Log, b"PASS").unwrap();
        s.put_run_file(&id, &run, RunFile::Wave, &gz.finish().unwrap()).unwrap();
        s.record_run(&id, &run, json!({ "kind": "simulate", "status": "ok" }).as_object().unwrap().clone()).unwrap();
        let out = tempfile::tempdir().unwrap();
        let to = out.path().join("chip.zip");
        s.export(&id, &ExportChoices { config: false, others: true, results: vec![run.clone()] }, &to).unwrap();
        assert_eq!(fs::read_dir(out.path()).unwrap().count(), 1, "no half-written file");
        assert!(s.export(&s.duplicate(&id).unwrap().unwrap(), &ExportChoices { results: vec![run], ..ExportChoices::default() }, &out.path().join("no.zip")).is_err(), "another project's result");

        let (p, back) = import(&s, &to, false);
        assert!(p.exported && p.left.is_empty());
        let v = s.get(&back).unwrap().unwrap();
        assert_eq!((v["name"].as_str(), v["description"].as_str()), (Some("My chip"), Some("What it does")));
        assert_eq!(v["files"], json!({ "rtl/a.v": "module a;\nendmodule\n", "notes.md": "# n\n" }));
        let copied: HashMap<_, _> = listing(&s.location(&back).unwrap()).into_iter().collect();
        assert_eq!(copied["rtl/a.v"], b"module a;\r\nendmodule\r\n", "byte for byte");
        assert_eq!(copied["semitree-results/01-simulate/wave.vcd"], b"$end");
        assert!(!copied.contains_key("chiplab.project.json") && copied.contains_key("ref/wave.fst"));
        assert!(!src.path().join("semitree-export.json").exists());
    }

    #[test]
    fn a_large_folder_imports_and_too_large_a_one_says_so() {
        let dir = tempfile::tempdir().unwrap();
        for i in 0..900 {
            let d = dir.path().join(format!("rtl/block{}", i % 30));
            fs::create_dir_all(&d).unwrap();
            fs::write(d.join(format!("m{i}.v")), format!("module m{i};\n{}endmodule\n", "// a line of comment\n".repeat(200))).unwrap();
        }
        let home = tempfile::tempdir().unwrap();
        let s = Store::open(home.path()).unwrap();
        let (_, id) = import(&s, dir.path(), false);
        assert_eq!(s.get(&id).unwrap().unwrap()["files"].as_object().unwrap().len(), 900);
        for i in 900..1100 {
            fs::write(dir.path().join(format!("m{i}.v")), "x").unwrap();
        }
        assert!(plan(dir.path(), &Job::default()).unwrap().problem.unwrap().contains("1100"));
    }
}
