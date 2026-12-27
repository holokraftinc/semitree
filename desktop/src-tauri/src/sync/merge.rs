//! What two devices did to one project since the revision both had, put together file by file. The rules are the website's
//! (src/features/chip-lab/sync/merge.ts), and merge-cases.json there holds the cases both are tested with: a file that only
//! one side touched is taken from that side; one that both touched differently is a conflict. Lines are never mixed, and
//! nothing is chosen by date.
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FileState {
    /// The file's id in the account.
    pub id: String,
    pub path: String,
    /// The SHA-256 of its bytes.
    pub sha256: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ConflictKind {
    ChangedBoth,
    /// Both renamed it, each to another name.
    RenamedBoth,
    /// Changed here, deleted in the other copy.
    DeletedThere,
    DeletedHere,
    /// Two different files with one name.
    SameName,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Conflict {
    pub kind: ConflictKind,
    pub path: String,
    pub mine: Option<FileState>,
    pub theirs: Option<FileState>,
}
impl Conflict {
    /// The file it is about, for the person's choice.
    pub fn file(&self) -> &str {
        self.theirs.as_ref().or(self.mine.as_ref()).map_or("", |f| &f.id)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Mine,
    Theirs,
}

pub struct Merged {
    /// In the order of their paths. Where nothing was chosen, what is undecided is as in `theirs`.
    pub files: Vec<FileState>,
    pub conflicts: Vec<Conflict>,
}

/// `prefer` settles a conflict of a file (by its id) for one side; everything else is merged as usual.
pub fn merge(base: &[FileState], mine: &[FileState], theirs: &[FileState], prefer: impl Fn(&str) -> Option<Side>) -> Merged {
    let by_id = |l: &[FileState]| l.iter().map(|f| (f.id.clone(), f.clone())).collect::<HashMap<_, _>>();
    let (b, m, t) = (by_id(base), by_id(mine), by_id(theirs));
    let mut conflicts = vec![];
    let mut pick = |kind, x: Option<&FileState>, y: Option<&FileState>| -> Option<FileState> {
        let c = Conflict { kind, path: y.or(x).map(|f| f.path.clone()).unwrap_or_default(), mine: x.cloned(), theirs: y.cloned() };
        let mine = prefer(c.file()) == Some(Side::Mine);
        conflicts.push(c);
        if mine { x } else { y }.cloned()
    };
    let same = |a: Option<&FileState>, b: Option<&FileState>| match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => a.path == b.path && a.sha256 == b.sha256,
        _ => false,
    };
    let mut out: Vec<FileState> = vec![];
    let mut seen = HashSet::new();
    for id in base.iter().chain(mine).chain(theirs).map(|f| &f.id).filter(|id| seen.insert(*id)) {
        let (was, x, y) = (b.get(id), m.get(id), t.get(id));
        let result = if same(x, was) || same(x, y) {
            y.cloned()
        } else if same(y, was) {
            x.cloned()
        } else if let (Some(x), Some(y)) = (x, y) {
            // Both have it, and both did something: the name and the content are settled one by one.
            let (was_sha, was_path) = (was.map(|w| &w.sha256), was.map(|w| &w.path));
            let sha256 = if x.sha256 == y.sha256 || Some(&x.sha256) == was_sha {
                y.sha256.clone()
            } else if Some(&y.sha256) == was_sha {
                x.sha256.clone()
            } else {
                pick(ConflictKind::ChangedBoth, Some(x), Some(y)).map_or_else(String::new, |f| f.sha256)
            };
            let path = if x.path == y.path || Some(&x.path) == was_path {
                y.path.clone()
            } else if Some(&y.path) == was_path {
                x.path.clone()
            } else {
                pick(ConflictKind::RenamedBoth, Some(x), Some(y)).map_or_else(String::new, |f| f.path)
            };
            Some(FileState { id: id.clone(), path, sha256 })
        } else {
            pick(if y.is_some() { ConflictKind::DeletedHere } else { ConflictKind::DeletedThere }, x, y)
        };
        out.extend(result);
    }
    // Two files that ended up with one name. The one that has it in the account keeps its id.
    let holder = |f: &FileState| t.get(&f.id).is_some_and(|x| x.path == f.path);
    out.sort_by(|p, q| p.path.cmp(&q.path).then(holder(q).cmp(&holder(p))));
    let mut files: Vec<FileState> = vec![];
    for f in out {
        match files.last_mut() {
            Some(there) if there.path == f.path => {
                if there.sha256 != f.sha256 {
                    if let Some(kept) = pick(ConflictKind::SameName, Some(&f), Some(there)) {
                        there.sha256 = kept.sha256;
                    }
                }
            }
            _ => files.push(f),
        }
    }
    Merged { files, conflicts }
}

/// Gives the files of a folder, which has only names, their ids: the same name is the same file, `renamed` ({ new name: old
/// name }) says which one was renamed, and a file whose very text is now under another name was renamed too. The rest is new.
pub fn identify(base: &[FileState], files: &BTreeMap<String, String>, renamed: &BTreeMap<String, String>, mut new_id: impl FnMut() -> String) -> Vec<FileState> {
    let mut left: Vec<&FileState> = base.iter().collect();
    let mut ids: HashMap<String, String> = HashMap::new();
    let mut take = |path: &String, found: &dyn Fn(&FileState) -> bool, ids: &mut HashMap<String, String>| {
        if let Some(i) = left.iter().position(|f| found(f)) {
            ids.insert(path.clone(), left.remove(i).id.clone());
        }
    };
    for p in files.keys() {
        if let Some(old) = renamed.get(p) {
            take(p, &|f| f.path == *old, &mut ids);
        }
    }
    for p in files.keys() {
        if !ids.contains_key(p) {
            take(p, &|f| f.path == *p, &mut ids);
        }
    }
    for (p, sha) in files {
        if !ids.contains_key(p) {
            take(p, &|f| f.sha256 == *sha, &mut ids);
        }
    }
    files.iter().map(|(path, sha)| FileState { id: ids.remove(path).unwrap_or_else(&mut new_id), path: path.clone(), sha256: sha.clone() }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Case {
        name: String,
        prefer: Option<Side>,
        base: Vec<String>,
        mine: Vec<String>,
        theirs: Vec<String>,
        merged: Vec<String>,
        conflicts: Vec<String>,
    }
    fn state(line: &String) -> FileState {
        let mut w = line.split(' ').map(str::to_owned);
        FileState { id: w.next().unwrap(), path: w.next().unwrap(), sha256: w.next().unwrap() }
    }

    #[test]
    fn puts_copies_together_as_the_website_does() {
        let cases: Vec<Case> = serde_json::from_str(include_str!("../../../../src/features/chip-lab/sync/merge-cases.json")).unwrap();
        assert!(cases.len() > 15);
        for c in cases {
            let all = |l: &[String]| l.iter().map(state).collect::<Vec<_>>();
            let m = merge(&all(&c.base), &all(&c.mine), &all(&c.theirs), |_| c.prefer);
            assert_eq!(m.files.iter().map(|f| format!("{} {} {}", f.id, f.path, f.sha256)).collect::<Vec<_>>(), c.merged, "{}", c.name);
            let kind = |c: &Conflict| serde_json::to_value(c.kind).unwrap().as_str().unwrap().to_owned();
            assert_eq!(m.conflicts.iter().map(|x| format!("{} {}", kind(x), x.path)).collect::<Vec<_>>(), c.conflicts, "{}", c.name);
        }
    }

    #[test]
    fn finds_out_which_file_is_which() {
        let base: Vec<_> = ["1 a.v A", "2 b.v B"].iter().map(|l| state(&l.to_string())).collect();
        let map = |l: &[(&str, &str)]| l.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect::<BTreeMap<_, _>>();
        let ids = |files: &[(&str, &str)], renamed: &[(&str, &str)]| {
            let mut l: Vec<_> = identify(&base, &map(files), &map(renamed), || "new".into()).into_iter().map(|f| format!("{} {}", f.id, f.path)).collect();
            l.sort();
            l
        };
        assert_eq!(ids(&[("a.v", "A2"), ("b.v", "B")], &[]), ["1 a.v", "2 b.v"]);
        assert_eq!(ids(&[("x.v", "A"), ("b.v", "B")], &[]), ["1 x.v", "2 b.v"]);
        assert_eq!(ids(&[("x.v", "changed too"), ("b.v", "B")], &[("x.v", "a.v")]), ["1 x.v", "2 b.v"]);
        assert_eq!(ids(&[("x.v", "other"), ("b.v", "B")], &[]), ["2 b.v", "new x.v"]);
        assert_eq!(ids(&[("a.v", "B"), ("b.v", "A")], &[("a.v", "b.v"), ("b.v", "a.v")]), ["1 b.v", "2 a.v"]);
        assert_eq!(ids(&[("a.v", "A"), ("copy.v", "A"), ("b.v", "B")], &[]), ["1 a.v", "2 b.v", "new copy.v"]);
    }
}
