//! Local Git, through libgit2 built into the app: nothing has to be installed, and nothing a repository names is ever run
//! (no hooks, filters, credential helpers or external programs). Only the repository in the project's own folder is used.
//! It has nothing to do with the versions Chip Lab keeps: neither ever changes the other's history.
use crate::{account::Failure, folder, jobs::Job, schema::sha256};
use git2::{
    build::{CheckoutBuilder, RepoBuilder},
    AttrCheckFlags, AutotagOption, BranchType, CheckoutNotificationType, Commit, Cred, CredentialType, Delta, DiffOptions, ErrorClass, ErrorCode, FetchOptions, Oid,
    PushOptions, RemoteCallbacks, Repository, RepositoryOpenFlags, RepositoryState, ResetType, Signature, Status, StatusOptions,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    ffi::OsStr,
    path::Path,
    rc::Rc,
};

pub type Result<T> = std::result::Result<T, Failure>;

/// More changed files than this are counted, not listed.
const MAX_LISTED: usize = 2_000;
const MAX_DIFF_LINES: usize = 5_000;

impl From<git2::Error> for Failure {
    fn from(e: git2::Error) -> Self {
        let text = e.message().trim_end_matches('.').to_owned();
        match (e.code(), e.class()) {
            (ErrorCode::Locked, _) => Failure::new("locked", "Another program is using this repository. Try again when it has finished."),
            (ErrorCode::Owner, _) => Failure::new("owner", "This repository belongs to another user of this Mac, so Chip Lab doesn't use it."),
            (ErrorCode::NotFastForward, _) => behind(),
            (ErrorCode::User, _) => Failure::new("cancelled", "Stopped."),
            (ErrorCode::Certificate, _) | (_, ErrorClass::Ssl) => Failure::new("tls", format!("The server's identity couldn't be confirmed: {text}.")),
            (_, ErrorClass::Net | ErrorClass::Http | ErrorClass::Os) => Failure::new("network", format!("The Git server couldn't be reached: {text}.")),
            _ => Failure::new("git", format!("Git: {text}.")),
        }
    }
}
fn refuse<T>(code: &str, message: impl Into<String>) -> Result<T> {
    Err(Failure::new(code, message))
}

/// Whether the folder has a repository of its own.
pub fn is_repository(root: &Path) -> bool {
    root.join(".git").exists()
}

fn open(root: &Path) -> Result<Repository> {
    let data = root.join(".git");
    match std::fs::symlink_metadata(&data) {
        Err(_) => return refuse("none", "This project's folder has no Git repository."),
        Ok(m) if !m.is_dir() => {
            return refuse("elsewhere", "This folder is a Git worktree or submodule: its history is kept in another folder, which Chip Lab wasn't given. Open the main repository's folder instead.")
        }
        Ok(_) => {}
    }
    let repo = Repository::open_ext(root, RepositoryOpenFlags::NO_SEARCH, std::iter::empty::<&OsStr>())?;
    let same = repo.workdir().and_then(|w| w.canonicalize().ok()) == root.canonicalize().ok();
    if !same {
        return refuse("elsewhere", "This repository's settings name another working folder, which Chip Lab wasn't given.");
    }
    Ok(repo)
}

fn relative(path: &str) -> Result<&Path> {
    if !folder::is_inside(path) || path.split('/').next().is_some_and(|p| p.eq_ignore_ascii_case(".git")) {
        return refuse("path", "That isn't a file of this repository.");
    }
    Ok(Path::new(path))
}

fn head_commit(repo: &Repository) -> Result<Option<Commit<'_>>> {
    match repo.head() {
        Ok(h) => Ok(Some(h.peel_to_commit()?)),
        Err(e) if matches!(e.code(), ErrorCode::UnbornBranch | ErrorCode::NotFound) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// The branch, also before its first commit. None: a commit is checked out by itself ("detached").
fn branch_name(repo: &Repository) -> Option<String> {
    let head = repo.find_reference("HEAD").ok()?;
    let target = head.symbolic_target().ok()??;
    target.strip_prefix("refs/heads/").map(str::to_owned)
}

pub fn init(root: &Path) -> Result<()> {
    if root.join(".git").exists() {
        return refuse("exists", "This folder already has a Git repository.");
    }
    let mut o = git2::RepositoryInitOptions::new();
    // No template: a template's hooks would be copied into the repository.
    o.no_reinit(true).external_template(false).initial_head("main");
    Repository::init_opts(root, &o)?;
    Ok(())
}

/// What a run was made from.
pub struct Stamp {
    pub branch: Option<String>,
    pub commit: String,
    pub dirty: bool,
}
pub fn stamp(root: &Path) -> Option<Stamp> {
    let repo = is_repository(root).then(|| open(root).ok()).flatten()?;
    let commit = head_commit(&repo).ok()??.id().to_string();
    let mut o = StatusOptions::new();
    o.include_untracked(true).exclude_submodules(true);
    let dirty = !repo.statuses(Some(&mut o)).ok()?.is_empty();
    Some(Stamp { branch: branch_name(&repo), commit, dirty })
}

// ---------------------------------------------------------------------------------------------------- status and diff

#[derive(Serialize)]
pub struct Change {
    path: String,
    /// The name it had, for a renamed file.
    previous: Option<String>,
    staged: Option<&'static str>,
    unstaged: Option<&'static str>,
    conflict: bool,
}

fn changes(repo: &Repository) -> Result<(Vec<Change>, usize)> {
    let mut o = StatusOptions::new();
    o.include_untracked(true).recurse_untracked_dirs(true).renames_head_to_index(true).renames_index_to_workdir(true).exclude_submodules(true);
    let all = repo.statuses(Some(&mut o))?;
    let mut out = vec![];
    for e in all.iter().take(MAX_LISTED) {
        let s = e.status();
        let pick = |list: &[(Status, &'static str)]| list.iter().find(|(f, _)| s.contains(*f)).map(|(_, w)| *w);
        let staged = pick(&[(Status::INDEX_NEW, "added"), (Status::INDEX_RENAMED, "renamed"), (Status::INDEX_DELETED, "deleted"), (Status::INDEX_MODIFIED, "modified"), (Status::INDEX_TYPECHANGE, "modified")]);
        let unstaged = pick(&[(Status::WT_NEW, "untracked"), (Status::WT_RENAMED, "renamed"), (Status::WT_DELETED, "deleted"), (Status::WT_MODIFIED, "modified"), (Status::WT_TYPECHANGE, "modified")]);
        let delta = e.index_to_workdir().or_else(|| e.head_to_index());
        let name = |p: Option<&Path>| p.map(|p| p.to_string_lossy().into_owned());
        let new = delta.as_ref().and_then(|d| name(d.new_file().path())).unwrap_or_else(|| String::from_utf8_lossy(e.path_bytes()).into_owned());
        let old = [e.head_to_index(), e.index_to_workdir()].into_iter().flatten().find(|d| d.status() == Delta::Renamed).and_then(|d| name(d.old_file().path()));
        out.push(Change { path: new, previous: old, staged, unstaged, conflict: s.contains(Status::CONFLICTED) });
    }
    Ok((out, all.len()))
}

fn state_word(repo: &Repository) -> &'static str {
    match repo.state() {
        RepositoryState::Clean => "clean",
        RepositoryState::Merge => "merging",
        // Begun by another program, which has to finish it.
        _ => "busy",
    }
}

pub fn status(root: &Path) -> Result<Value> {
    if !is_repository(root) {
        // A repository around the folder is only named: using it would reach outside what the person chose.
        let around = root.ancestors().skip(1).find(|a| a.join(".git").exists()).map(|a| a.display().to_string());
        return Ok(json!({ "repository": false, "around": around }));
    }
    let repo = open(root)?;
    let (list, total) = changes(&repo)?;
    let branch = branch_name(&repo);
    let head = head_commit(&repo)?;
    let config = repo.config()?.snapshot()?;
    let upstream = branch.as_ref().and_then(|b| repo.find_branch(b, BranchType::Local).ok()).and_then(|b| b.upstream().ok());
    let ahead_behind = upstream.as_ref().and_then(|u| repo.graph_ahead_behind(head.as_ref()?.id(), u.get().target()?).ok());
    let remotes: Vec<Value> = repo
        .remotes()?
        .iter()
        .filter_map(|n| n.ok().flatten())
        .filter_map(|n| repo.find_remote(n).ok().map(|r| json!({ "name": n, "url": r.url().map(without_password).unwrap_or_default() })))
        .collect();
    let identity = repo.signature().ok().map(|s| format!("{} <{}>", s.name().unwrap_or_default(), s.email().unwrap_or_default()));
    let hooks = ["pre-commit", "commit-msg", "prepare-commit-msg", "post-commit", "pre-push"].iter().any(|h| repo.path().join("hooks").join(h).exists()) || config.get_string("core.hookspath").is_ok();
    Ok(json!({
        "repository": true, "branch": branch, "head": head.as_ref().map(|c| c.id().to_string()), "state": state_word(&repo),
        "changes": list, "total": total, "remotes": remotes, "identity": identity,
        "upstream": upstream.and_then(|u| u.name().ok().flatten().map(str::to_owned)),
        "ahead": ahead_behind.map(|a| a.0), "behind": ahead_behind.map(|a| a.1),
        // What this app does differently from the git command, said where it matters.
        "hooks": hooks, "signing": config.get_bool("commit.gpgsign").unwrap_or(false), "submodules": root.join(".gitmodules").exists(),
        "merging": std::fs::read_to_string(repo.path().join("MERGE_MSG")).ok().filter(|_| repo.state() == RepositoryState::Merge),
    }))
}

/// One file's changes, line by line: what is staged, or what isn't yet.
pub fn diff(root: &Path, path: &str, staged: bool) -> Result<Value> {
    let repo = open(root)?;
    let rel = relative(path)?;
    let index = repo.index()?;
    if !staged && index.has_conflicts() && index.conflict_get(rel).is_ok() {
        let text = std::fs::read(root.join(rel)).ok().and_then(|b| folder::decode(&b)).map(|t| t.text);
        let lines: Vec<_> = text.iter().flat_map(|t| t.lines()).take(MAX_DIFF_LINES).enumerate().map(|(i, l)| json!([" ", null, i + 1, l])).collect();
        return Ok(json!({ "conflict": true, "binary": text.is_none(), "cut": lines.len() == MAX_DIFF_LINES, "lines": lines }));
    }
    let mut o = DiffOptions::new();
    o.pathspec(rel).disable_pathspec_match(true).include_untracked(true).recurse_untracked_dirs(true).show_untracked_content(true).context_lines(3);
    let diff = if staged {
        let tree = head_commit(&repo)?.map(|c| c.tree()).transpose()?;
        repo.diff_tree_to_index(tree.as_ref(), Some(&index), Some(&mut o))?
    } else {
        repo.diff_index_to_workdir(Some(&index), Some(&mut o))?
    };
    shown(&diff)
}

/// What a commit changed, against its first parent.
pub fn commit_diff(root: &Path, id: &str) -> Result<Value> {
    let repo = open(root)?;
    let c = repo.find_commit(Oid::from_str(id)?)?;
    let before = c.parent(0).ok().map(|p| p.tree()).transpose()?;
    let mut diff = repo.diff_tree_to_tree(before.as_ref(), Some(&c.tree()?), None)?;
    diff.find_similar(None)?;
    shown(&diff)
}

fn shown(diff: &git2::Diff) -> Result<Value> {
    let mut lines = vec![];
    let mut binary = false;
    let done = diff.print(git2::DiffFormat::Patch, |d, _, l| {
        binary |= d.flags().is_binary();
        let kind = match l.origin() {
            '+' | '-' | ' ' => l.origin().to_string(),
            'H' => "@".into(),
            'F' => {
                let name = |p: Option<&Path>| p.map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
                let (old, new) = (name(d.old_file().path()), name(d.new_file().path()));
                lines.push(json!(["F", null, null, if old == new || old.is_empty() { new } else { format!("{old} → {new}") }]));
                return true;
            }
            _ => return true,
        };
        lines.push(json!([kind, l.old_lineno(), l.new_lineno(), String::from_utf8_lossy(l.content()).trim_end_matches(['\n', '\r'])]));
        lines.len() < MAX_DIFF_LINES
    });
    let cut = lines.len() >= MAX_DIFF_LINES;
    match done {
        Err(e) if !cut => Err(e.into()),
        _ => Ok(json!({ "conflict": false, "binary": binary, "cut": cut, "lines": lines })),
    }
}

// ---------------------------------------------------------------------------------------------------- staging and commits

/// Stages each path as it is on disk now, a deletion included. Staging a file with a conflict marks it as settled.
pub fn stage(root: &Path, paths: &[String]) -> Result<()> {
    let repo = open(root)?;
    let mut index = repo.index()?;
    for path in paths {
        let rel = relative(path)?;
        // The program behind a filter (Git LFS, for one) isn't run, so the file would be stored in the wrong form.
        if let Ok(Some(filter)) = repo.get_attr(rel, "filter", AttrCheckFlags::default()) {
            if !["false", "true", "unspecified"].contains(&filter) {
                return refuse("filter", format!("{path} is kept through the Git filter \"{filter}\", which Chip Lab doesn't run. Stage it with Git in Terminal."));
            }
        }
        match std::fs::symlink_metadata(root.join(rel)) {
            Ok(_) => index.add_path(rel)?,
            Err(_) => index.remove_path(rel)?,
        }
    }
    Ok(index.write()?)
}

pub fn unstage(root: &Path, paths: &[String]) -> Result<()> {
    let repo = open(root)?;
    let list = paths.iter().map(|p| relative(p)).collect::<Result<Vec<_>>>()?;
    let head = head_commit(&repo)?;
    match head {
        Some(c) => Ok(repo.reset_default(Some(c.as_object()), list)?),
        None => {
            let mut index = repo.index()?;
            for p in list {
                index.remove_path(p)?;
            }
            Ok(index.write()?)
        }
    }
}

/// Who commits are by, for this repository only.
pub fn set_identity(root: &Path, name: &str, email: &str) -> Result<()> {
    let (name, email) = (name.trim(), email.trim());
    if Signature::now(name, email).is_err() || !email.contains('@') || name.is_empty() {
        return refuse("identity", "Give a name and an email address.");
    }
    let mut c = open(root)?.config()?.open_level(git2::ConfigLevel::Local)?;
    c.set_str("user.name", name)?;
    Ok(c.set_str("user.email", email)?)
}

fn signature(repo: &Repository) -> Result<Signature<'static>> {
    repo.signature().map_err(|_| Failure::new("identity", "Git doesn't know who you are yet. Give the name and email address for your commits."))
}

/// A new commit, and the text of each file in it that the project can compare with its own.
pub struct Made {
    pub id: String,
    pub texts: Vec<(String, String)>,
}

pub fn commit(root: &Path, message: &str) -> Result<Made> {
    let mut repo = open(root)?;
    let message = git2::message_prettify(message, None)?;
    if message.is_empty() {
        return refuse("message", "Write what the commit changes.");
    }
    if state_word(&repo) == "busy" {
        return refuse("busy", "Another Git operation, such as a rebase, was begun in another program. Finish it there first.");
    }
    let mut parents = vec![];
    if repo.state() == RepositoryState::Merge {
        repo.mergehead_foreach(|id| {
            parents.push(*id);
            true
        })?;
    }
    let repo = repo;
    let me = signature(&repo)?;
    let mut index = repo.index()?;
    if index.has_conflicts() {
        return refuse("conflicts", "Some files still have conflicts. Settle and stage them first.");
    }
    let head = head_commit(&repo)?;
    let tree = repo.find_tree(index.write_tree()?)?;
    if parents.is_empty() && head.as_ref().map_or(tree.is_empty(), |h| h.tree_id() == tree.id()) {
        return refuse("nothing", "Nothing is staged. Stage the files to commit first.");
    }
    let others = parents.iter().map(|p| repo.find_commit(*p)).collect::<std::result::Result<Vec<_>, _>>()?;
    let all: Vec<&Commit> = head.iter().chain(&others).collect();
    let id = repo.commit(Some("HEAD"), &me, &me, &message, &tree, &all)?;
    repo.cleanup_state()?;
    let before = head.as_ref().map(|h| h.tree()).transpose()?;
    let diff = repo.diff_tree_to_tree(before.as_ref(), Some(&tree), None)?;
    let texts = diff
        .deltas()
        .filter(|d| d.status() != Delta::Deleted)
        .filter_map(|d| {
            let text = folder::decode(repo.find_blob(d.new_file().id()).ok()?.content())?.text;
            Some((d.new_file().path()?.to_str()?.to_owned(), sha256(text.as_bytes())))
        })
        .collect();
    Ok(Made { id: id.to_string(), texts })
}

pub fn log(root: &Path, from: usize) -> Result<Vec<Value>> {
    const PAGE: usize = 100;
    let repo = open(root)?;
    if head_commit(&repo)?.is_none() {
        return Ok(vec![]);
    }
    let mut names: HashMap<Oid, Vec<String>> = HashMap::new();
    for r in repo.references()?.flatten() {
        if let (Ok(n), Ok(c)) = (r.shorthand(), r.peel_to_commit()) {
            if r.is_branch() || r.is_remote() || r.is_tag() {
                names.entry(c.id()).or_default().push(if r.is_tag() { format!("tag: {n}") } else { n.to_owned() });
            }
        }
    }
    let mut walk = repo.revwalk()?;
    walk.push_head()?;
    walk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)?;
    walk.skip(from)
        .take(PAGE)
        .map(|id| {
            let c = repo.find_commit(id?)?;
            let when = chrono::DateTime::<chrono::Utc>::from_timestamp(c.time().seconds(), 0).unwrap_or_default();
            Ok(json!({
                "id": c.id().to_string(), "message": String::from_utf8_lossy(c.message_bytes()).trim_end(), "author": String::from_utf8_lossy(c.author().name_bytes()),
                "at": when.to_rfc3339(), "parents": c.parent_count(), "names": names.get(&c.id()).cloned().unwrap_or_default(),
            }))
        })
        .collect()
}

// ---------------------------------------------------------------------------------------------------- branches and merging

pub fn branches(root: &Path) -> Result<Value> {
    let repo = open(root)?;
    let mut list = vec![];
    for b in repo.branches(None)? {
        let (b, kind) = b?;
        let Ok(Some(name)) = b.name() else { continue };
        if kind == BranchType::Remote && name.ends_with("/HEAD") {
            continue;
        }
        list.push(json!({ "name": name, "remote": kind == BranchType::Remote, "current": b.is_head(), "upstream": b.upstream().ok().and_then(|u| u.name().ok().flatten().map(str::to_owned)) }));
    }
    let tags: Vec<String> = repo.tag_names(None)?.iter().filter_map(|t| t.ok().flatten().map(str::to_owned)).collect();
    Ok(json!({ "branches": list, "tags": tags }))
}

pub fn create_branch(root: &Path, name: &str) -> Result<()> {
    let repo = open(root)?;
    if !git2::Branch::name_is_valid(name).unwrap_or(false) {
        return refuse("name", "That name can't be used for a branch. Try letters, digits, - and /.");
    }
    let Some(head) = head_commit(&repo)? else { return refuse("empty", "Make a first commit before making branches.") };
    if repo.find_branch(name, BranchType::Local).is_ok() {
        return refuse("exists", format!("There already is a branch called {name}."));
    }
    repo.branch(name, &head, false)?;
    Ok(())
}

fn idle(repo: &Repository) -> Result<()> {
    match state_word(repo) {
        "clean" => Ok(()),
        "merging" => refuse("merging", "Finish or cancel the merge first."),
        _ => refuse("busy", "Another Git operation, such as a rebase, was begun in another program. Finish it there first."),
    }
}

/// Puts a commit's files in the folder, but never over a change that isn't committed: then nothing at all is changed.
fn put_files(repo: &Repository, to: &Commit) -> Result<()> {
    let blocked = RefCell::new(vec![]);
    let mut o = CheckoutBuilder::new();
    o.safe().notify_on(CheckoutNotificationType::CONFLICT).notify(|_, path, _, _, _| {
        blocked.borrow_mut().extend(path.map(|p| p.to_string_lossy().into_owned()));
        true
    });
    let done = repo.checkout_tree(to.as_object(), Some(&mut o));
    drop(o);
    let blocked = blocked.into_inner();
    if !blocked.is_empty() {
        let names = blocked.iter().take(5).cloned().collect::<Vec<_>>().join(", ");
        return refuse("changes", format!("Your changes that aren't committed would be overwritten in {names}{}. Commit them first. Nothing was changed.", if blocked.len() > 5 { " and other files" } else { "" }));
    }
    Ok(done?)
}

/// Switches to a branch. A remote's branch ("origin/x") gets a local branch that follows it.
pub fn switch(root: &Path, name: &str) -> Result<()> {
    let repo = open(root)?;
    idle(&repo)?;
    let local = if let Ok(b) = repo.find_branch(name, BranchType::Local) {
        b
    } else {
        let there = repo.find_branch(name, BranchType::Remote).map_err(|_| Failure::new("name", format!("There is no branch called {name}.")))?;
        let short = name.split_once('/').map_or(name, |(_, s)| s);
        match repo.find_branch(short, BranchType::Local) {
            Ok(b) => b,
            Err(_) => {
                let mut b = repo.branch(short, &there.get().peel_to_commit()?, false)?;
                b.set_upstream(Some(name))?;
                b
            }
        }
    };
    put_files(&repo, &local.get().peel_to_commit()?)?;
    Ok(repo.set_head(local.get().name()?)?)
}

/// Brings another branch into this one. Answers "same", "forward", "merged" or "conflicts".
pub fn merge(root: &Path, name: &str) -> Result<&'static str> {
    let repo = open(root)?;
    let other = [BranchType::Local, BranchType::Remote].into_iter().find_map(|k| repo.find_branch(name, k).ok()).ok_or_else(|| Failure::new("name", format!("There is no branch called {name}.")))?;
    let commit = other.get().peel_to_commit()?;
    merge_commit(&repo, &commit, name)
}

fn merge_commit(repo: &Repository, other: &Commit, name: &str) -> Result<&'static str> {
    idle(repo)?;
    let from = repo.find_annotated_commit(other.id())?;
    let (what, _) = repo.merge_analysis(&[&from])?;
    if what.is_up_to_date() {
        return Ok("same");
    }
    if what.is_unborn() || what.is_fast_forward() {
        put_files(repo, other)?;
        match repo.head() {
            Ok(mut h) if h.is_branch() => drop(h.set_target(other.id(), "merge: fast-forward")?),
            Ok(_) => repo.set_head_detached(other.id())?,
            Err(_) => {
                let b = branch_name(repo).ok_or_else(|| Failure::new("git", "The repository has no branch."))?;
                repo.reference(&format!("refs/heads/{b}"), other.id(), false, "merge: fast-forward")?;
            }
        }
        return Ok("forward");
    }
    // Cancelling a merge puts the last commit's files back, so nothing uncommitted may be mixed into it.
    let mut o = StatusOptions::new();
    if !repo.statuses(Some(o.include_untracked(false).exclude_submodules(true)))?.is_empty() {
        return refuse("changes", "Commit your changes before merging, so that a merge can be cancelled without losing them.");
    }
    let me = signature(repo)?;
    let mut o = CheckoutBuilder::new();
    o.safe().allow_conflicts(true).conflict_style_merge(true).our_label("yours").their_label(name);
    repo.merge(&[&from], None, Some(&mut o))?;
    let mut index = repo.index()?;
    let into = branch_name(repo).unwrap_or_else(|| "HEAD".into());
    let message = format!("Merge {name} into {into}\n");
    if index.has_conflicts() {
        std::fs::write(repo.path().join("MERGE_MSG"), message).map_err(|e| Failure::new("git", e.to_string()))?;
        return Ok("conflicts");
    }
    let tree = repo.find_tree(index.write_tree()?)?;
    let head = head_commit(repo)?.ok_or_else(|| Failure::new("git", "There is no commit to merge into."))?;
    repo.commit(Some("HEAD"), &me, &me, &message, &tree, &[&head, other])?;
    repo.cleanup_state()?;
    Ok("merged")
}

/// Puts everything back to the last commit, as it was before the merge began.
pub fn cancel_merge(root: &Path) -> Result<()> {
    let repo = open(root)?;
    if repo.state() != RepositoryState::Merge {
        return refuse("state", "No merge is under way.");
    }
    let head = head_commit(&repo)?.ok_or_else(|| Failure::new("git", "There is no commit to go back to."))?;
    repo.reset(head.as_object(), ResetType::Hard, None)?;
    Ok(repo.cleanup_state()?)
}

// ---------------------------------------------------------------------------------------------------- remotes

/// Where a person's tokens for Git servers come from (the Keychain). Asked only for the server being spoken to.
pub trait Tokens {
    fn get(&self, host: &str) -> Result<Option<(String, crate::account::Secret)>>;
}

fn without_password(url: &str) -> String {
    match url.split_once("://").map(|(s, rest)| (s, rest.split_once('/').unwrap_or((rest, "")))) {
        Some((scheme, (at, path))) if at.contains('@') => format!("{scheme}://{}/{path}", at.rsplit('@').next().unwrap_or(at)),
        _ => url.to_owned(),
    }
}

/// The server of an address this app may speak to: https only, and no name or password inside the address.
pub fn host(url: &str) -> Result<String> {
    let local = cfg!(any(test, feature = "self-test")).then(|| url.strip_prefix("http://")).flatten().filter(|r| r.starts_with("127.0.0.1:"));
    let Some(rest) = url.strip_prefix("https://").or(local) else {
        let secure = url.strip_prefix("git@").and_then(|r| r.split_once(':')).map(|(h, p)| format!(" Use https://{h}/{p} instead."));
        return refuse("scheme", format!("Chip Lab reaches Git servers with https addresses only.{}", secure.unwrap_or_default()));
    };
    let host = rest.split('/').next().unwrap_or_default();
    if host.contains('@') {
        return refuse("scheme", "Leave the name and password out of the address. Chip Lab asks for them and keeps them in the Keychain.");
    }
    if host.is_empty() || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return refuse("scheme", "That isn't the address of a Git server.");
    }
    Ok(host.to_ascii_lowercase())
}

/// Runs a network operation with the person's token, and says who has to sign in when the server wants one.
fn speaking<T>(url: &str, tokens: &dyn Tokens, job: &Job, run: impl FnOnce(RemoteCallbacks) -> std::result::Result<T, git2::Error>) -> Result<T> {
    let host = host(url)?;
    let (tried, trouble) = (Cell::new(false), RefCell::new(None));
    let mut cb = RemoteCallbacks::new();
    cb.credentials(|to, _, kinds| {
        let no = |code: &str, message: String| {
            *trouble.borrow_mut() = Some(Failure::new(code, message));
            Err(git2::Error::new(ErrorCode::Auth, ErrorClass::Callback, "no credentials"))
        };
        // After a redirect the server asking may be another one. It gets nothing.
        if self::host(to).ok().as_deref() != Some(&host) || !kinds.contains(CredentialType::USER_PASS_PLAINTEXT) {
            return no("auth-kind", format!("{host} asks for a kind of sign-in that Chip Lab doesn't have."));
        }
        if tried.replace(true) {
            return no("auth", format!("{host} didn't accept the saved name and token. Give them again."));
        }
        match tokens.get(&host) {
            Ok(Some((user, token))) => Cred::userpass_plaintext(&user, token.expose()),
            Ok(None) => no("auth", format!("{host} asks who you are.")),
            Err(e) => no(&e.code, e.message),
        }
    });
    cb.transfer_progress(|p| {
        job.at(p.received_objects() as u64, p.total_objects() as u64);
        !job.stopped()
    });
    cb.sideband_progress(|_| !job.stopped());
    let done = run(cb);
    match (done, trouble.into_inner()) {
        (Ok(v), _) => Ok(v),
        (Err(_), _) if job.stopped() => refuse("cancelled", "Stopped."),
        (Err(_), Some(f)) => Err(f),
        (Err(e), None) if e.code() == ErrorCode::Auth => refuse("auth", format!("{host} asks who you are.")),
        (Err(e), None) => Err(e.into()),
    }
}

pub fn clone(url: &str, into: &Path, tokens: &dyn Tokens, job: &Job) -> Result<()> {
    let made = speaking(url, tokens, job, |cb| {
        let mut f = FetchOptions::new();
        f.remote_callbacks(cb).download_tags(AutotagOption::All);
        RepoBuilder::new().fetch_options(f).clone(url, into).map(|_| ())
    });
    if made.is_err() {
        // `into` was new, so everything in it is this clone's.
        let _ = std::fs::remove_dir_all(into);
    }
    made
}

/// Adds a remote or changes its address.
pub fn set_remote(root: &Path, name: &str, url: &str) -> Result<()> {
    host(url)?;
    let repo = open(root)?;
    if !git2::Remote::is_valid_name(name) {
        return refuse("name", "That name can't be used for a remote. \"origin\" is the usual one.");
    }
    if repo.find_remote(name).is_ok() {
        Ok(repo.remote_set_url(name, url)?)
    } else {
        repo.remote(name, url).map(|_| ()).map_err(Failure::from)
    }
}

/// The remote this branch follows, else "origin", else the only one.
fn remote_for(repo: &Repository) -> Result<String> {
    let followed = branch_name(repo).and_then(|b| repo.branch_upstream_remote(&format!("refs/heads/{b}")).ok()).and_then(|b| b.as_str().ok().map(str::to_owned));
    let names: Vec<String> = repo.remotes()?.iter().filter_map(|n| n.ok().flatten().map(str::to_owned)).collect();
    followed
        .filter(|f| names.contains(f))
        .or_else(|| names.iter().find(|n| *n == "origin").cloned())
        .or_else(|| names.first().filter(|_| names.len() == 1).cloned())
        .ok_or_else(|| Failure::new("remote", "Add a remote first: the address of the repository on a Git server."))
}

pub fn fetch(root: &Path, tokens: &dyn Tokens, job: &Job) -> Result<()> {
    let repo = open(root)?;
    let mut remote = repo.find_remote(&remote_for(&repo)?)?;
    let url = remote.url()?.to_owned();
    speaking(&url, tokens, job, |cb| {
        let mut f = FetchOptions::new();
        f.remote_callbacks(cb);
        remote.fetch(&[] as &[&str], Some(&mut f), None)
    })
}

/// Fetches, then brings in the branch this one follows.
pub fn pull(root: &Path, tokens: &dyn Tokens, job: &Job) -> Result<&'static str> {
    let repo = open(root)?;
    idle(&repo)?;
    let Some(name) = branch_name(&repo) else { return refuse("detached", "Switch to a branch before pulling.") };
    fetch(root, tokens, job)?;
    let remote = remote_for(&repo)?;
    let upstream = repo.find_branch(&name, BranchType::Local).ok().and_then(|b| b.upstream().ok()).or_else(|| repo.find_branch(&format!("{remote}/{name}"), BranchType::Remote).ok());
    let Some(upstream) = upstream else { return refuse("upstream", format!("{remote} has no branch called {name} yet. Push yours first.")) };
    let label = upstream.name()?.unwrap_or("the remote").to_owned();
    let commit = upstream.get().peel_to_commit()?;
    merge_commit(&repo, &commit, &label)
}

/// Sends this branch. Never by force: a server with commits this Mac lacks refuses, and they have to be pulled first.
pub fn push(root: &Path, tokens: &dyn Tokens, job: &Job) -> Result<()> {
    let repo = open(root)?;
    let Some(name) = branch_name(&repo).filter(|_| head_commit(&repo).is_ok_and(|h| h.is_some())) else { return refuse("detached", "Make a commit on a branch before pushing.") };
    let remote_name = remote_for(&repo)?;
    let mut remote = repo.find_remote(&remote_name)?;
    let url = match remote.pushurl()? {
        Some(u) => u.to_owned(),
        None => remote.url()?.to_owned(),
    };
    let mut local = repo.find_branch(&name, BranchType::Local)?;
    let there = local.upstream().ok().and_then(|u| u.name().ok().flatten().and_then(|n| n.strip_prefix(&format!("{remote_name}/")).map(str::to_owned))).unwrap_or_else(|| name.clone());
    let refused = Rc::new(RefCell::new(None));
    let answer = refused.clone();
    speaking(&url, tokens, job, |mut cb| {
        cb.push_update_reference(move |_, why| {
            *answer.borrow_mut() = why.map(str::to_owned);
            Ok(())
        });
        let mut o = PushOptions::new();
        o.remote_callbacks(cb);
        remote.push(&[format!("refs/heads/{name}:refs/heads/{there}")], Some(&mut o))
    })?;
    if let Some(why) = refused.take() {
        return if why.contains("fast-forward") || why.contains("fetch first") { Err(behind()) } else { refuse("refused", format!("The server refused the push: {why}.")) };
    }
    if local.upstream().is_err() {
        local.set_upstream(Some(&format!("{remote_name}/{there}")))?;
    }
    Ok(())
}
fn behind() -> Failure {
    Failure::new("behind", "The server has commits that this Mac doesn't. Pull first, then push again.")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::account::Secret;
    use std::fs;

    struct Known(Option<(&'static str, &'static str)>);
    impl Tokens for Known {
        fn get(&self, _: &str) -> Result<Option<(String, Secret)>> {
            Ok(self.0.map(|(u, t)| (u.to_owned(), Secret::new(t))))
        }
    }

    fn repo(files: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        init(dir.path()).unwrap();
        set_identity(dir.path(), "Test Person", "test@example.test").unwrap();
        write(dir.path(), files);
        dir
    }
    fn write(root: &Path, files: &[(&str, &str)]) {
        for (p, t) in files {
            fs::create_dir_all(root.join(p).parent().unwrap()).unwrap();
            fs::write(root.join(p), t).unwrap();
        }
    }
    fn save(root: &Path, files: &[(&str, &str)], message: &str) -> String {
        write(root, files);
        stage(root, &files.iter().map(|f| f.0.to_owned()).collect::<Vec<_>>()).unwrap();
        commit(root, message).unwrap().id
    }
    fn seen(root: &Path) -> Vec<(String, Option<String>, Option<String>, bool)> {
        let text = |v: &Value| v.as_str().map(str::to_owned);
        status(root).unwrap()["changes"].as_array().unwrap().iter().map(|c| (text(&c["path"]).unwrap(), text(&c["staged"]), text(&c["unstaged"]), c["conflict"] == true)).collect()
    }
    fn code<T>(r: Result<T>) -> String {
        r.err().expect("a refusal").code
    }

    #[test]
    fn stages_shows_and_commits() {
        let d = repo(&[("rtl/a.v", "one\ntwo\n"), ("b.v", "b\n")]);
        let root = d.path();
        let s = status(root).unwrap();
        assert_eq!((s["branch"].as_str(), s["head"].is_null(), s["identity"].as_str()), (Some("main"), true, Some("Test Person <test@example.test>")));
        assert_eq!(code(commit(root, "x")), "nothing");
        stage(root, &["rtl/a.v".into(), "b.v".into()]).unwrap();
        unstage(root, &["b.v".into()]).unwrap();
        assert_eq!(seen(root), [("b.v".into(), None, Some("untracked".into()), false), ("rtl/a.v".into(), Some("added".into()), None, false)]);
        assert_eq!(code(commit(root, "  \n")), "message");
        let made = commit(root, "First\n\nwith a body").unwrap();
        assert_eq!(made.texts, [("rtl/a.v".into(), sha256(b"one\ntwo\n"))]);

        write(root, &[("rtl/a.v", "one\n2\n")]);
        let lines = |staged| diff(root, "rtl/a.v", staged).unwrap()["lines"].clone();
        assert_eq!(lines(false).as_array().unwrap()[1..].to_vec(), [json!(["@", null, null, "@@ -1,2 +1,2 @@"]), json!([" ", 1, 1, "one"]), json!(["-", 2, null, "two"]), json!(["+", null, 2, "2"])]);
        assert_eq!(lines(true), json!([]));
        stage(root, &["rtl/a.v".into()]).unwrap();
        assert_eq!(lines(true).as_array().unwrap().len(), 5);
        assert!(diff(root, "b.v", false).unwrap()["lines"].to_string().contains("\"b\""), "a new file is shown whole");
        fs::remove_file(root.join("rtl/a.v")).unwrap();
        stage(root, &["rtl/a.v".into()]).unwrap();
        assert_eq!(seen(root)[1].1.as_deref(), Some("deleted"));
        unstage(root, &["rtl/a.v".into()]).unwrap();
        assert_eq!(seen(root)[1], ("rtl/a.v".into(), None, Some("deleted".into()), false));
        let l = log(root, 0).unwrap();
        assert_eq!((l.len(), l[0]["message"].as_str(), l[0]["names"].clone()), (1, Some("First\n\nwith a body"), json!(["main"])));
        assert!(commit_diff(root, &made.id).unwrap()["lines"].to_string().contains("two"));
        for bad in ["../x", ".git/config", ".GIT/config", "/etc/passwd"] {
            assert_eq!(code(stage(root, &[bad.into()])), "path", "{bad}");
        }
    }

    #[test]
    fn switching_never_loses_uncommitted_work() {
        let d = repo(&[]);
        let root = d.path();
        assert_eq!(code(create_branch(root, "early")), "empty");
        save(root, &[("a.v", "main\n")], "one");
        create_branch(root, "feature/x").unwrap();
        assert_eq!((code(create_branch(root, "feature/x")), code(create_branch(root, "a b"))), ("exists".into(), "name".into()));
        switch(root, "feature/x").unwrap();
        save(root, &[("a.v", "feature\n")], "two");
        write(root, &[("a.v", "not committed\n"), ("new.v", "n")]);
        let e = switch(root, "main").unwrap_err();
        assert!(e.code == "changes" && e.message.contains("a.v"), "{e:?}");
        assert_eq!((fs::read_to_string(root.join("a.v")).unwrap(), status(root).unwrap()["branch"].as_str()), ("not committed\n".into(), Some("feature/x")));
        write(root, &[("a.v", "feature\n")]);
        switch(root, "main").unwrap();
        assert_eq!((fs::read_to_string(root.join("a.v")).unwrap(), root.join("new.v").exists()), ("main\n".into(), true));
        let b = branches(root).unwrap();
        assert_eq!(b["branches"].as_array().unwrap().len(), 2);
        assert_eq!(code(switch(root, "nothing")), "name");
        assert_eq!(merge(root, "feature/x").unwrap(), "forward");
        assert_eq!(merge(root, "feature/x").unwrap(), "same");
    }

    #[test]
    fn a_conflict_is_shown_settled_or_cancelled() {
        let d = repo(&[]);
        let root = d.path();
        save(root, &[("a.v", "base\n"), ("b.v", "b\n")], "base");
        create_branch(root, "other").unwrap();
        save(root, &[("a.v", "mine\n")], "mine");
        switch(root, "other").unwrap();
        save(root, &[("a.v", "theirs\n")], "theirs");
        switch(root, "main").unwrap();
        write(root, &[("b.v", "edited\n")]);
        assert_eq!(code(merge(root, "other")), "changes");
        write(root, &[("b.v", "b\n")]);

        assert_eq!(merge(root, "other").unwrap(), "conflicts");
        assert_eq!(status(root).unwrap()["state"], "merging");
        assert!(seen(root)[0].3, "{:?}", seen(root));
        let shown = diff(root, "a.v", false).unwrap();
        assert!(shown["conflict"] == true && shown["lines"].to_string().contains("<<<<<<< yours"), "{shown}");
        assert_eq!((code(commit(root, "x")), code(switch(root, "other"))), ("conflicts".into(), "merging".into()));
        cancel_merge(root).unwrap();
        assert_eq!((fs::read_to_string(root.join("a.v")).unwrap(), seen(root).len(), code(cancel_merge(root))), ("mine\n".into(), 0, "state".into()));

        merge(root, "other").unwrap();
        write(root, &[("a.v", "both\n")]);
        stage(root, &["a.v".into()]).unwrap();
        commit(root, "Merge other").unwrap();
        let l = log(root, 0).unwrap();
        assert_eq!((l[0]["parents"].as_u64(), l.len(), status(root).unwrap()["state"].as_str()), (Some(2), 4, Some("clean")));
    }

    #[test]
    fn stays_inside_the_folder_and_runs_nothing() {
        let d = repo(&[]);
        let root = d.path().canonicalize().unwrap();
        save(&root, &[("rtl/a.v", "a\n")], "one");
        let s = status(&root.join("rtl")).unwrap();
        assert_eq!((s["repository"].as_bool(), s["around"].as_str()), (Some(false), root.to_str()));
        assert_eq!(code(log(&root.join("rtl"), 0)), "none");

        // A hook and a filter that would leave a mark.
        let mark = root.join("ran");
        let hook = root.join(".git/hooks/pre-commit");
        fs::create_dir_all(hook.parent().unwrap()).unwrap();
        fs::write(&hook, format!("#!/bin/sh\ntouch '{}'\nexit 1\n", mark.display())).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
        }
        let config = fs::read_to_string(root.join(".git/config")).unwrap();
        fs::write(root.join(".git/config"), format!("{config}[filter \"lfs\"]\n\tclean = touch '{}'\n[core]\n\tfsmonitor = touch '{0}'\n", mark.display())).unwrap();
        fs::write(root.join(".gitattributes"), "*.bin filter=lfs\n").unwrap();
        fs::write(root.join("big.bin"), "x").unwrap();
        assert_eq!(code(stage(&root, &["big.bin".into()])), "filter");
        save(&root, &[("rtl/a.v", "b\n")], "two");
        assert!(status(&root).unwrap()["hooks"] == true && !mark.exists());

        fs::write(root.join(".git/config"), format!("{config}[core]\n\tworktree = {}\n", d.path().parent().unwrap().display())).unwrap();
        assert_eq!(code(log(&root, 0)), "elsewhere");
        let linked = tempfile::tempdir().unwrap();
        fs::write(linked.path().join(".git"), format!("gitdir: {}/.git\n", root.display())).unwrap();
        assert_eq!(code(status(linked.path())), "elsewhere");
    }

    #[test]
    fn speaks_only_to_https_servers() {
        assert_eq!(host("https://GitHub.com/a/b.git").unwrap(), "github.com");
        for bad in ["http://github.com/a", "git://x/y", "file:///etc", "/etc", "ssh://git@github.com/a", "https://me:secret@github.com/a", "https://", "ext::sh -c touch"] {
            assert_eq!(code(host(bad)), "scheme", "{bad}");
        }
        assert!(host("git@github.com:a/b.git").unwrap_err().message.contains("https://github.com/a/b.git"));
        assert_eq!(without_password("https://me:secret@h.test/a/b"), "https://h.test/a/b");
    }

    /// The program people use, when there is one: both must read what the other wrote.
    #[test]
    fn agrees_with_the_git_command() {
        let git = |root: &Path, args: &[&str]| {
            let o = std::process::Command::new("git").arg("-C").arg(root).args(["-c", "user.name=T", "-c", "user.email=t@example.test"]).args(args).output().ok()?;
            assert!(o.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&o.stderr));
            Some(String::from_utf8(o.stdout).unwrap())
        };
        let d = repo(&[]);
        let root = d.path();
        save(root, &[("a.v", "one\n"), ("rtl/b.v", "b\n")], "By the app");
        if git(root, &["fsck", "--strict"]).is_none() {
            return println!("no git command here");
        }
        assert_eq!(git(root, &["log", "--format=%s %an"]).unwrap(), "By the app Test Person\n");
        assert_eq!(git(root, &["status", "--porcelain"]).unwrap(), "");
        git(root, &["mv", "rtl/b.v", "rtl/c.v"]);
        assert_eq!(seen(root), [("rtl/c.v".into(), Some("renamed".into()), None, false)]);
        git(root, &["commit", "-qm", "By git"]);
        git(root, &["tag", "v1"]);
        git(root, &["gc", "-q"]);
        let l = log(root, 0).unwrap();
        assert!(l[0]["message"] == "By git" && l[0]["names"].to_string().contains("tag: v1"));
        git(root, &["checkout", "-q", "--detach"]);
        assert!(status(root).unwrap()["branch"].is_null());
        // A rebase that stopped half-way belongs to the program that began it.
        git(root, &["checkout", "-q", "main"]);
        fs::create_dir(root.join(".git/rebase-merge")).unwrap();
        assert_eq!((status(root).unwrap()["state"].as_str(), code(commit(root, "x"))), (Some("busy"), "busy".into()));
    }

    /// desktop/test-accounts.mjs starts a Git server that wants the name "dev" and a token.
    #[test]
    fn clones_pulls_and_pushes_with_a_token() {
        let Ok(server) = std::env::var("SEMITREE_TEST_GIT_URL") else { return println!("no Git server") };
        let url = format!("{server}/chip.git");
        let place = tempfile::tempdir().unwrap();
        let (one, two, job) = (place.path().join("one"), place.path().join("two"), Job::default());
        assert_eq!(code(clone(&url, &one, &Known(None), &job)), "auth");
        assert_eq!(code(clone(&url, &one, &Known(Some(("dev", "wrong"))), &job)), "auth");
        assert!(!one.exists(), "nothing is left of a failed clone");
        let me = Known(Some(("dev", "token-of-the-test")));
        clone(&url, &one, &me, &job).unwrap();
        clone(&url, &two, &me, &job).unwrap();
        for r in [&one, &two] {
            set_identity(r, "T", "t@example.test").unwrap();
            assert!(!fs::read_to_string(r.join(".git/config")).unwrap().contains("token-of-the-test"));
        }
        let start = fs::read_to_string(one.join("top.v")).unwrap();
        save(&one, &[("top.v", "// one\n")], "from one");
        assert_eq!(status(&one).unwrap()["ahead"], 1);
        push(&one, &me, &job).unwrap();
        assert_eq!((status(&one).unwrap()["ahead"].clone(), fs::read_to_string(two.join("top.v")).unwrap()), (json!(0), start));

        save(&two, &[("other.v", "// two\n")], "from two");
        let e = push(&two, &me, &job).unwrap_err();
        assert_eq!(e.code, "behind", "never by force: {}", e.message);
        assert_eq!(pull(&two, &me, &job).unwrap(), "merged");
        push(&two, &me, &job).unwrap();
        fetch(&one, &me, &job).unwrap();
        assert_eq!(status(&one).unwrap()["behind"], 2);
        assert_eq!(pull(&one, &me, &job).unwrap(), "forward");
        assert_eq!(fs::read_to_string(one.join("other.v")).unwrap(), "// two\n");

        create_branch(&one, "new").unwrap();
        switch(&one, "new").unwrap();
        push(&one, &me, &job).unwrap();
        assert_eq!(status(&one).unwrap()["upstream"], "origin/new");
        fetch(&two, &me, &job).unwrap();
        switch(&two, "origin/new").unwrap();
        assert_eq!((status(&two).unwrap()["branch"].as_str(), status(&two).unwrap()["upstream"].as_str()), (Some("new"), Some("origin/new")));

        let stopped = crate::jobs::Jobs::default();
        let id = uuid::Uuid::new_v4();
        let r = stopped.run(id, |j| {
            stopped.stop(id);
            clone(&url, &place.path().join("three"), &me, j)
        });
        assert_eq!(code(r), "cancelled");
        assert!(!place.path().join("three").exists());
    }

    /// Over the internet with the Mac's own TLS. Reads a small public repository, only where the test says so.
    #[test]
    fn clones_over_https() {
        let Ok(url) = std::env::var("SEMITREE_LIVE_GIT_URL") else { return println!("no public repository named") };
        let place = tempfile::tempdir().unwrap();
        clone(&url, &place.path().join("c"), &Known(None), &Job::default()).unwrap();
        assert!(!log(&place.path().join("c"), 0).unwrap().is_empty());
    }
}
