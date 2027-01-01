//! A project's source files on disk. Reads and writes stay inside one folder: names are checked against the same rule
//! as the website's, links are never followed, and a file the project doesn't know about is never replaced.
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::Write,
    path::{Path, PathBuf},
};

pub type Files = BTreeMap<String, String>;

/// The settings the workspace keeps with a project's files (project-files.ts).
pub const PROJECT_FILE: &str = "chiplab.project.json";
/// Larger than an account's project (64 files, 1 MB), because nothing here has to fit in the website's database. The pages
/// use the same numbers (project-files.ts).
pub const MAX_FILES: usize = 1_000;
pub const MAX_FILE_CHARS: usize = 500_000;
pub const MAX_PROJECT_BYTES: usize = 10_000_000;
const MAX_FILE_BYTES: u64 = 4 * MAX_FILE_CHARS as u64;
const MAX_DEPTH: usize = 8;
/// Stops a mistaken choice, such as the home folder, from being read through.
pub const MAX_ENTRIES: usize = 50_000;
/// The website's list (file-types.ts, HDL_UPLOAD_EXTENSIONS).
pub const EXTENSIONS: [&str; 10] = ["v", "sv", "vh", "svh", "vhd", "vhdl", "md", "txt", "json", "tcl"];

/// letters, digits, _ . - in names that start with a letter, digit or _; folders separated by /. As SAFE_PATH in compile-core.ts.
pub fn is_safe_path(p: &str) -> bool {
    let parts: Vec<&str> = p.split('/').collect();
    p.len() <= 128
        && parts.len() <= 9
        && parts.iter().all(|s| {
            let b = s.as_bytes();
            !b.is_empty() && b.len() <= 100 && (b[0].is_ascii_alphanumeric() || b[0] == b'_') && b.iter().all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(c))
        })
}

/// A relative path with no way out of its folder and no control characters. Looser than is_safe_path: spaces and other
/// letters are fine for files the project only carries along.
pub fn is_inside(p: &str) -> bool {
    p.len() <= 1024 && !p.is_empty() && !p.contains('\\') && !p.chars().any(char::is_control) && p.split('/').all(|s| !s.is_empty() && s != "." && s != ".." && s.len() <= 255)
}

pub fn has_project_extension(p: &str) -> bool {
    Path::new(p).extension().and_then(|e| e.to_str()).is_some_and(|e| EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

fn ending(p: &str) -> String {
    Path::new(p).extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase()
}
/// As languageOf in project-files.ts.
pub fn language_of(p: &str) -> &'static str {
    match ending(p).as_str() {
        "v" | "vh" => "verilog",
        "sv" | "svh" => "systemverilog",
        "vhd" | "vhdl" => "vhdl",
        "md" => "markdown",
        "json" => "json",
        "tcl" => "tcl",
        _ => "text",
    }
}
/// As roleOf in project-files.ts.
pub fn role_of(p: &str) -> &'static str {
    let base = p.rsplit('/').next().unwrap_or(p).to_ascii_lowercase();
    let is_test = base.contains("testbench") || base.split(['_', '-', '.']).any(|w| w == "tb");
    match (p, ending(p).as_str()) {
        (PROJECT_FILE, _) => "config",
        (_, "vh" | "svh") => "include",
        (_, "v" | "sv" | "vhd" | "vhdl") => if is_test { "testbench" } else { "source" },
        (_, "md" | "txt") => "spec",
        _ => "other",
    }
}
/// The language a project of these files is shown as.
pub fn language_for<'a>(paths: impl Iterator<Item = &'a String>) -> &'static str {
    let found: HashSet<&str> = paths.map(|p| language_of(p)).collect();
    if found.contains("systemverilog") {
        "systemverilog"
    } else if found.contains("vhdl") && !found.contains("verilog") {
        "vhdl"
    } else {
        "verilog"
    }
}

pub const RESULTS_FOLDER: &str = "semitree-results";

/// Folders that tools fill: simulator and synthesis output, never a project's own sources.
pub fn is_output_folder(dir: &Path, name: &str) -> bool {
    matches!(name, "node_modules" | "obj_dir" | "sim_build" | "xsim.dir" | "incremental_db" | "__pycache__" | "build" | "csrc" | RESULTS_FOLDER)
        || [".runs", ".cache", ".sim", ".hw", ".ip_user_files", ".gen", ".daidir"].iter().any(|e| name.ends_with(e))
        // A ModelSim or Questa library.
        || dir.join("_info").is_file()
}

/// The rules every stored project meets, whoever sends it.
pub fn check_files(files: &Files) -> Result<(), String> {
    if files.is_empty() || files.len() > MAX_FILES || files.keys().any(|p| !is_safe_path(p)) {
        return Err("These files can't be saved (1 to 1,000 text files with simple names).".into());
    }
    if let Some((p, _)) = files.iter().find(|(_, t)| t.chars().count() > MAX_FILE_CHARS || t.contains('\0')) {
        return Err(format!("These files can't be saved: {p} is too long or isn't text."));
    }
    if files.iter().map(|(p, t)| p.len() + t.len()).sum::<usize>() > MAX_PROJECT_BYTES {
        return Err("These files can't be saved: the project is over 10 MB of text.".into());
    }
    let mut seen = HashSet::new();
    if let Some(p) = files.keys().find(|p| !seen.insert(p.to_ascii_lowercase())) {
        return Err(format!("These files can't be saved: two of them are called {p} when capitals are ignored, and a Mac keeps only one."));
    }
    Ok(())
}

pub struct Text {
    pub text: String,
    crlf: bool,
    bom: bool,
}

/// Plain UTF-8 text with \n line endings, or None.
pub fn decode(bytes: &[u8]) -> Option<Text> {
    let (bom, body) = match bytes.strip_prefix(b"\xef\xbb\xbf") {
        Some(rest) => (true, rest),
        None => (false, bytes),
    };
    let raw = std::str::from_utf8(body).ok()?;
    if raw.contains('\0') {
        return None;
    }
    Some(Text { text: raw.replace("\r\n", "\n").replace('\r', "\n"), crlf: raw.contains("\r\n"), bom })
}

#[derive(Debug, Default)]
pub struct Scan {
    pub files: Files,
    /// Files with a project extension that were left out, and why.
    pub skipped: Vec<String>,
}

fn read_into(scan: &mut Scan, root: &Path, rel: &str, size: u64) -> Result<(), String> {
    if !is_safe_path(rel) {
        scan.skipped.push(format!("{rel} (its name has characters a project can't use)"));
    } else if size > MAX_FILE_BYTES {
        scan.skipped.push(format!("{rel} (too big)"));
    } else {
        let bytes = fs::read(root.join(rel)).map_err(|e| unreadable(&root.join(rel), &e))?;
        match decode(&bytes) {
            Some(t) => drop(scan.files.insert(rel.to_owned(), t.text)),
            None => scan.skipped.push(format!("{rel} (not plain UTF-8 text)")),
        }
    }
    Ok(())
}

/// Which files under a folder are the project's.
#[derive(Default)]
pub struct Look<'a> {
    /// Just these (a project opened from single files).
    pub only: Option<&'a [String]>,
    /// Files the project already has: read even inside a tool's output folder.
    pub known: Option<&'a BTreeMap<String, String>>,
    pub skip_output: bool,
}

/// Whether a disk is there. Its empty folder can stay for a moment after the disk has gone. The startup disk's is a link.
fn is_mounted(disk: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let device = |p: &Path| fs::symlink_metadata(p).map(|m| m.dev()).ok();
    fs::exists(disk).unwrap_or(false) && (disk.is_symlink() || device(disk) != disk.parent().and_then(device))
}

/// Why a folder can't be read, in words that say what to do about it.
pub fn missing(root: &Path) -> String {
    let mut parts = root.components().skip(1);
    if parts.next().is_some_and(|p| p.as_os_str() == "Volumes") {
        if let Some(disk) = parts.next().filter(|d| !is_mounted(&Path::new("/Volumes").join(d))) {
            return format!("The disk {} isn't connected. Connect it and try again.", disk.as_os_str().to_string_lossy());
        }
    }
    format!("The folder {} can't be found. If it was moved or renamed, choose it again with Locate Folder.", root.display())
}
pub fn unreadable(dir: &Path, e: &std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::PermissionDenied => format!(
            "This Mac doesn't let Chip Lab read {}. Choose the folder again with Locate Folder, or allow it in System Settings, Privacy & Security, Files and Folders.",
            dir.display()
        ),
        _ => format!("{} couldn't be read: {e}", dir.display()),
    }
}

/// Reads the project files under `root`.
pub fn scan(root: &Path, look: &Look) -> Result<Scan, String> {
    if !root.is_dir() {
        return Err(missing(root));
    }
    let mut out = Scan::default();
    if let Some(names) = look.only {
        for rel in names {
            if let Some(meta) = plain_file(root, rel)? {
                read_into(&mut out, root, rel, meta.len())?;
            }
        }
        return Ok(out);
    }
    let mut entries = 0;
    let mut todo = vec![(root.to_path_buf(), String::new(), 0)];
    while let Some((dir, prefix, depth)) = todo.pop() {
        for entry in fs::read_dir(&dir).map_err(|e| unreadable(&dir, &e))? {
            let entry = entry.map_err(|e| unreadable(&dir, &e))?;
            entries += 1;
            if entries > MAX_ENTRIES {
                return Err("That folder holds too many files. Choose the folder that has just the project's own files.".into());
            }
            let kind = entry.file_type().map_err(|e| e.to_string())?;
            let name = entry.file_name().to_string_lossy().into_owned();
            let rel = format!("{prefix}{name}");
            // Results that an export carried along are files to look at, not sources.
            if name.starts_with('.') || rel == RESULTS_FOLDER {
                continue;
            } else if kind.is_symlink() {
                if has_project_extension(&name) || entry.path().is_dir() {
                    out.skipped.push(format!("{rel} (a link to another place, which isn't followed)"));
                }
            } else if kind.is_dir() {
                if look.skip_output && is_output_folder(&entry.path(), &name) {
                    out.skipped.push(format!("{rel}/ (a tool's output)"));
                } else if depth < MAX_DEPTH {
                    todo.push((entry.path(), format!("{rel}/"), depth + 1));
                }
            } else if kind.is_file() && has_project_extension(&name) {
                read_into(&mut out, root, &rel, entry.metadata().map_err(|e| e.to_string())?.len())?;
            }
        }
    }
    for rel in look.known.into_iter().flat_map(|k| k.keys()) {
        if !out.files.contains_key(rel) {
            if let Ok(Some(meta)) = plain_file(root, rel) {
                read_into(&mut out, root, rel, meta.len())?;
            }
        }
    }
    if out.files.len() > MAX_FILES {
        return Err(format!("That folder has {} source files. A project can hold {MAX_FILES}, so choose a smaller folder.", out.files.len()));
    }
    if !out.files.is_empty() {
        check_files(&out.files)?;
    }
    Ok(out)
}

/// Changes whenever a source file in the folder does, by its size and time. Much cheaper than reading them all, for a look
/// now and then. None if the folder can't be read now.
pub fn fingerprint(root: &Path, look: &Look) -> Option<u64> {
    use std::hash::{Hash, Hasher};
    let mut all = vec![];
    let about = |rel: String, m: &fs::Metadata| (rel, m.len(), m.modified().ok());
    if let Some(names) = look.only {
        for rel in names {
            if let Ok(m) = fs::symlink_metadata(root.join(rel)) {
                all.push(about(rel.clone(), &m));
            }
        }
    } else {
        let mut todo = vec![(root.to_path_buf(), String::new(), 0)];
        while let Some((dir, prefix, depth)) = todo.pop() {
            for entry in fs::read_dir(&dir).ok()? {
                let entry = entry.ok()?;
                let name = entry.file_name().to_string_lossy().into_owned();
                let (rel, m) = (format!("{prefix}{name}"), entry.metadata().ok()?);
                if name.starts_with('.') || rel == RESULTS_FOLDER {
                    continue;
                } else if m.is_dir() && depth < MAX_DEPTH && !(look.skip_output && is_output_folder(&entry.path(), &name)) {
                    todo.push((entry.path(), format!("{rel}/"), depth + 1));
                } else if m.is_file() {
                    all.push(about(rel, &m));
                }
                if all.len() > MAX_ENTRIES {
                    return None;
                }
            }
        }
    }
    all.sort();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    all.hash(&mut h);
    Some(h.finish())
}

fn plain_file(root: &Path, rel: &str) -> Result<Option<fs::Metadata>, String> {
    if !is_safe_path(rel) {
        return Err(format!("{rel} isn't a name a project can use."));
    }
    plain_entry(root, rel)
}

/// The file's details if it is a plain file reached without following a link. None if nothing is there. `rel` must not
/// lead out of the folder: callers check it with is_safe_path or is_inside.
pub fn plain_entry(root: &Path, rel: &str) -> Result<Option<fs::Metadata>, String> {
    let mut at = root.to_path_buf();
    let parts: Vec<&str> = rel.split('/').collect();
    for (i, part) in parts.iter().enumerate() {
        at.push(part);
        let meta = match fs::symlink_metadata(&at) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("{rel} couldn't be checked: {e}")),
        };
        let last = i + 1 == parts.len();
        if if last { !meta.is_file() } else { !meta.is_dir() } {
            return Err(format!("{rel} can't be written: {} is not a plain {}.", at.display(), if last { "file" } else { "folder" }));
        }
        if last {
            return Ok(Some(meta));
        }
    }
    Ok(None)
}

/// Writes through a temporary file beside the target, so a crash leaves the old or the new text, never half of one.
fn write_file(root: &Path, rel: &str, text: &str) -> Result<(), String> {
    let fail = |e: std::io::Error| format!("{rel} couldn't be written: {e}");
    let target = root.join(rel);
    let old = fs::read(&target).ok();
    let style = old.as_deref().and_then(decode);
    let mut body = Vec::with_capacity(text.len() + 3);
    if style.as_ref().is_some_and(|s| s.bom) {
        body.extend_from_slice(b"\xef\xbb\xbf");
    }
    if style.is_some_and(|s| s.crlf) {
        body.extend_from_slice(text.replace('\n', "\r\n").as_bytes());
    } else {
        body.extend_from_slice(text.as_bytes());
    }
    let dir = target.parent().ok_or("No folder")?;
    fs::create_dir_all(dir).map_err(fail)?;
    let temp = dir.join(format!(".semitree-{}.tmp", uuid::Uuid::new_v4()));
    let write = || -> std::io::Result<()> {
        let mut f = fs::OpenOptions::new().write(true).create_new(true).open(&temp)?;
        f.write_all(&body)?;
        if let Ok(meta) = fs::metadata(&target) {
            f.set_permissions(meta.permissions())?;
        }
        f.sync_all()?;
        fs::rename(&temp, &target)
    };
    write().map_err(|e| {
        let _ = fs::remove_file(&temp);
        fail(e)
    })
}

/// Changes the folder from `old` (what is on disk now) to `new`. Checks everything first, writes, then removes.
pub fn apply(root: &Path, old: &Files, new: &Files) -> Result<(), String> {
    check_files(new)?;
    let old_lower: HashMap<String, &String> = old.keys().map(|p| (p.to_ascii_lowercase(), p)).collect();
    let changed: Vec<&String> = new.iter().filter(|(p, t)| old.get(*p) != Some(t)).map(|(p, _)| p).collect();
    for p in &changed {
        let there = plain_file(root, p)?.is_some();
        if there && !old_lower.contains_key(&p.to_ascii_lowercase()) {
            return Err(format!("These files can't be saved: the folder already has a file called {p} that isn't part of this project. Nothing was changed."));
        }
    }
    for p in &changed {
        // Only its capitals changed: move the file, so the old name doesn't come back on a Mac's disk.
        if let Some(before) = old_lower.get(&p.to_ascii_lowercase()).filter(|b| b != &p) {
            if !new.contains_key(*before) {
                let _ = fs::rename(root.join(before), root.join(p));
            }
        }
        write_file(root, p, &new[*p])?;
    }
    let kept: HashSet<String> = new.keys().map(|p| p.to_ascii_lowercase()).collect();
    for p in old.keys().filter(|p| !kept.contains(&p.to_ascii_lowercase())) {
        if plain_file(root, p)?.is_some() {
            fs::remove_file(root.join(p)).map_err(|e| format!("{p} couldn't be removed: {e}"))?;
        }
    }
    Ok(())
}

/// Splits chosen files into their folder and names, if they are plain files in one folder that a project can hold.
pub fn siblings(paths: &[PathBuf]) -> Result<(PathBuf, Vec<String>), String> {
    let first = paths.first().and_then(|p| p.parent()).ok_or("Nothing was chosen.")?;
    let mut names = Vec::new();
    for p in paths {
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_owned();
        if p.parent() != Some(first) || !p.is_file() {
            return Err("Open files from one folder at a time, or open the folder.".into());
        }
        if !has_project_extension(&name) {
            return Err(format!("{name} isn't a file Chip Lab opens. It opens: {}.", EXTENSIONS.map(|e| format!(".{e}")).join(", ")));
        }
        if !is_safe_path(&name) {
            return Err(format!("{name} can't be opened with that name. Use letters, digits, _ . and - only."));
        }
        names.push(name);
    }
    names.sort();
    Ok((first.canonicalize().map_err(|e| e.to_string())?, names))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn files(list: &[(&str, &str)]) -> Files {
        list.iter().map(|(p, t)| (p.to_string(), t.to_string())).collect()
    }

    #[cfg(unix)]
    #[test]
    fn a_disk_that_left_its_folder_behind_is_gone() {
        let dir = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink("/", dir.path().join("startup")).unwrap();
        fs::create_dir(dir.path().join("left")).unwrap();
        assert!(is_mounted(Path::new("/dev")) && is_mounted(&dir.path().join("startup")));
        assert!(!is_mounted(&dir.path().join("left")) && !is_mounted(&dir.path().join("none")));
    }

    #[test]
    fn names_are_checked() {
        for ok in ["a.v", "rtl/core/alu.sv", "_x.md", "chiplab.project.json"] {
            assert!(is_safe_path(ok), "{ok}");
        }
        for bad in ["", "/etc/passwd", "../a.v", "a/../b.v", ".git/config", "a//b.v", "a b.v", "a\\b.v", "rtl/", "é.v"] {
            assert!(!is_safe_path(bad), "{bad}");
        }
    }

    #[test]
    fn writes_changes_and_removes_only_what_it_knew() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("keep.pdf"), "x").unwrap();
        let a = files(&[("rtl/a.v", "one\n"), ("b.v", "two\n")]);
        apply(root, &Files::new(), &a).unwrap();
        assert_eq!(scan(root, &Look::default()).unwrap().files, a);
        let b = files(&[("rtl/a.v", "changed\n")]);
        apply(root, &a, &b).unwrap();
        assert_eq!(scan(root, &Look::default()).unwrap().files, b);
        assert!(root.join("keep.pdf").exists());
        assert_eq!(fs::read_dir(root.join("rtl")).unwrap().count(), 1, "no temporary file is left");
    }

    #[test]
    fn never_replaces_a_file_outside_the_project() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("b.v"), [0xff, 0xfe]).unwrap();
        let e = apply(dir.path(), &Files::new(), &files(&[("a.v", "x"), ("b.v", "y")])).unwrap_err();
        assert!(e.contains("isn't part of this project"));
        assert!(!dir.path().join("a.v").exists(), "nothing is written when the check fails");
    }

    #[cfg(unix)]
    #[test]
    fn links_are_not_followed() {
        let out = tempfile::tempdir().unwrap();
        let dir = tempfile::tempdir().unwrap();
        fs::write(out.path().join("secret.v"), "s").unwrap();
        std::os::unix::fs::symlink(out.path(), dir.path().join("rtl")).unwrap();
        std::os::unix::fs::symlink(out.path().join("secret.v"), dir.path().join("s.v")).unwrap();
        assert!(scan(dir.path(), &Look::default()).unwrap().files.is_empty());
        assert!(apply(dir.path(), &Files::new(), &files(&[("rtl/x.v", "x")])).is_err());
        assert!(apply(dir.path(), &Files::new(), &files(&[("s.v", "x")])).is_err());
        assert_eq!(fs::read_to_string(out.path().join("secret.v")).unwrap(), "s");
    }

    #[test]
    fn keeps_windows_line_endings_and_marks() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("w.v"), b"\xef\xbb\xbfa\r\nb\r\n").unwrap();
        let old = scan(dir.path(), &Look::default()).unwrap().files;
        assert_eq!(old["w.v"], "a\nb\n");
        apply(dir.path(), &old, &files(&[("w.v", "a\nc\n")])).unwrap();
        assert_eq!(fs::read(dir.path().join("w.v")).unwrap(), b"\xef\xbb\xbfa\r\nc\r\n");
    }

    #[test]
    fn a_change_of_capitals_keeps_one_file() {
        let dir = tempfile::tempdir().unwrap();
        let a = files(&[("Alu.v", "x")]);
        apply(dir.path(), &Files::new(), &a).unwrap();
        let b = files(&[("alu.v", "x")]);
        apply(dir.path(), &a, &b).unwrap();
        let names: Vec<_> = fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(names, ["alu.v"]);
        assert!(check_files(&files(&[("a.v", ""), ("A.v", "")])).is_err());
    }

    #[test]
    fn single_files_leave_their_neighbours_alone() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.v"), "a").unwrap();
        fs::write(dir.path().join("other.v"), "o").unwrap();
        let (root, names) = siblings(&[dir.path().join("a.v")]).unwrap();
        assert_eq!(scan(&root, &Look { only: Some(&names), ..Look::default() }).unwrap().files, files(&[("a.v", "a")]));
        assert!(siblings(&[dir.path().join("nothing.v")]).is_err());
    }

    #[test]
    fn tools_output_is_left_out_unless_the_project_has_it() {
        let dir = tempfile::tempdir().unwrap();
        for (p, t) in [("rtl/a.v", "a"), ("obj_dir/Va.v", "x"), ("work/_info", "m"), ("work/b.v", "x"), ("prj.runs/impl/c.v", "x"), ("build/kept.v", "k"), ("runs/d.v", "d")] {
            fs::create_dir_all(dir.path().join(p).parent().unwrap()).unwrap();
            fs::write(dir.path().join(p), t).unwrap();
        }
        let look = Look { skip_output: true, ..Look::default() };
        let s = scan(dir.path(), &look).unwrap();
        assert_eq!(s.files, files(&[("rtl/a.v", "a"), ("runs/d.v", "d")]));
        assert_eq!(s.skipped.len(), 4);
        let known = files(&[("build/kept.v", "")]);
        assert!(scan(dir.path(), &Look { known: Some(&known), ..look }).unwrap().files.contains_key("build/kept.v"));
    }

    #[test]
    fn kinds_and_paths_are_told_apart() {
        assert_eq!(["a.v", "tb/a_tb.sv", "defs.svh", "README.md", PROJECT_FILE, "run.tcl", "stub.v"].map(role_of), ["source", "testbench", "include", "spec", "config", "other", "source"]);
        assert_eq!(language_for(["a.vhd".to_owned(), "b.md".to_owned()].iter()), "vhdl");
        assert_eq!(language_for(["a.vhd".to_owned(), "b.sv".to_owned()].iter()), "systemverilog");
        for bad in ["", "/a", "a/", "../a", "a/../../b", "a\\b", "a\nb", "./a"] {
            assert!(!is_inside(bad), "{bad}");
        }
        assert!(is_inside("docs/Data sheet é.pdf"));
    }
}
