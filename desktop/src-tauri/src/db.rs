//! Opening the app's SQLite files: schema changes in order, a check for damage, daily copies, and going back to one.
//! No password, token or key is ever written to them; those are only in the Keychain.
use chrono::{Duration, Utc};
use rusqlite::{Connection, ErrorCode};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering::Relaxed},
};

/// How the message begins when the records were last used by a newer version of the app.
pub const NEWER: &str = "These projects were last used by a newer version of Semitree Chip Lab.";
/// The person went back to an older version of the app and chose to go on with the copy made before the update. The newer
/// file is kept. Project files are not in the records: they are as they were last saved.
pub static GO_BACK: AtomicBool = AtomicBool::new(false);

type Result<T> = std::result::Result<T, String>;
/// One step of the schema. A released step is never edited: a change is a new step at the end.
pub type Step = fn(&Connection) -> rusqlite::Result<()>;

/// Daily copies kept.
const COPIES: usize = 7;

pub struct Opened {
    pub db: Connection,
    /// What happened, for the person, when the file was damaged.
    pub recovered: Option<String>,
}

fn sql(e: rusqlite::Error) -> String {
    format!("The app's records couldn't be opened: {e}")
}
fn io(e: std::io::Error) -> String {
    format!("The app's records couldn't be opened: {e}")
}

/// Runs `f` whole or not at all. Safe inside another one.
pub fn atomic<T, E: From<String>>(db: &Connection, f: impl FnOnce() -> std::result::Result<T, E>) -> std::result::Result<T, E> {
    const UNDO: &str = "rollback to work; release work";
    let outermost = db.is_autocommit();
    db.execute_batch("savepoint work").map_err(sql)?;
    let out = f();
    let ended = db.execute_batch(if out.is_ok() { "release work" } else { UNDO }).map_err(sql);
    if ended.is_err() {
        // Writing it out failed, as on a full disk, and SQLite keeps the transaction open. Everything done after that would
        // seem to be saved and be gone at the end.
        let _ = db.execute_batch(UNDO);
        if outermost && !db.is_autocommit() {
            let _ = db.execute_batch("rollback");
        }
    }
    let out = out?;
    ended?;
    Ok(out)
}

enum Trouble {
    /// The file itself is broken: a copy can take its place.
    Damaged(String),
    /// Written by a newer version of the app.
    Newer,
    /// Anything else (no permission, a full disk): the file is left as it is.
    Other(String),
}
impl From<rusqlite::Error> for Trouble {
    fn from(e: rusqlite::Error) -> Self {
        match e.sqlite_error_code() {
            Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => Self::Damaged(e.to_string()),
            _ => Self::Other(sql(e)),
        }
    }
}

/// These name people and projects, so other users of the Mac have no business with them. SQLite gives its side files the same rights.
#[cfg(unix)]
fn only_mine(file: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
    fs::OpenOptions::new().append(true).create(true).mode(0o600).open(file)?;
    fs::set_permissions(file, fs::Permissions::from_mode(0o600))
}
#[cfg(not(unix))]
fn only_mine(_: &Path) -> std::io::Result<()> {
    Ok(())
}

fn connect(file: &Path) -> std::result::Result<Connection, Trouble> {
    only_mine(file).map_err(|e| Trouble::Other(io(e)))?;
    let db = Connection::open(file)?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    db.pragma_update(None, "journal_mode", "WAL")?;
    db.pragma_update(None, "foreign_keys", true)?;
    let answer: String = db.query_row("pragma quick_check(1)", [], |r| r.get(0))?;
    if answer != "ok" {
        return Err(Trouble::Damaged(answer));
    }
    Ok(db)
}

fn migrate(db: &Connection, steps: &[Step], file: &Path, copies: &Path) -> std::result::Result<(), Trouble> {
    let version = db.query_row("pragma user_version", [], |r| r.get::<_, u32>(0))? as usize;
    if version > steps.len() {
        return Err(Trouble::Newer);
    }
    if version > 0 && version < steps.len() {
        copy(db, file, copies, &format!("before-schema-{}", steps.len())).map_err(Trouble::Other)?;
    }
    for (i, step) in steps.iter().enumerate().skip(version) {
        // Changing a table's shape needs its links unchecked meanwhile; they are checked before the step counts.
        db.pragma_update(None, "foreign_keys", false)?;
        let done = (|| {
            db.execute_batch("begin immediate")?;
            step(db)?;
            if db.prepare("pragma foreign_key_check")?.exists([])? {
                return Err(rusqlite::Error::InvalidQuery);
            }
            db.pragma_update(None, "user_version", (i + 1) as u32)?;
            db.execute_batch("commit")
        })();
        if done.is_err() {
            let _ = db.execute_batch("rollback");
        }
        db.pragma_update(None, "foreign_keys", true)?;
        done?;
    }
    Ok(())
}

fn stem(file: &Path) -> String {
    file.file_stem().unwrap_or_default().to_string_lossy().into_owned()
}

/// This file's copies in `copies`, newest first.
pub fn copies(file: &Path, copies: &Path) -> Vec<PathBuf> {
    let start = format!("{}-", stem(file));
    let mut found: Vec<(std::time::SystemTime, PathBuf)> = fs::read_dir(copies)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with(&start) && e.path().extension().is_some_and(|x| x == "sqlite3"))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    found.sort_by(|a, b| b.cmp(a));
    found.into_iter().map(|(_, p)| p).collect()
}

/// A whole, consistent copy, made while the file is in use.
pub fn copy(db: &Connection, file: &Path, to: &Path, why: &str) -> Result<PathBuf> {
    fs::create_dir_all(to).map_err(io)?;
    let target = to.join(format!("{}-{}-{why}.sqlite3", stem(file), Utc::now().format("%Y%m%d-%H%M%S%3f")));
    let part = target.with_extension("part");
    let _ = fs::remove_file(&part);
    db.execute("vacuum into ?", [part.to_str()]).map_err(|e| format!("A backup couldn't be made: {e}"))?;
    only_mine(&part).and_then(|()| fs::rename(&part, &target)).map_err(io)?;
    for old in copies(file, to).into_iter().skip(COPIES) {
        let _ = fs::remove_file(old);
    }
    Ok(target)
}

const PARTS: [&str; 3] = ["", "-wal", "-shm"];

/// Opens `file`, bringing it to the newest schema. A damaged file is set aside, never deleted, and the newest good copy
/// takes its place; without one it starts empty. The copy is tried under another name first, so that a full disk or a
/// power cut in the middle leaves either the old file or the good copy, and a file that is gone is put back as well.
pub fn open(file: &Path, copies_in: &Path, steps: &[Step]) -> Result<Opened> {
    open_or_go_back(file, copies_in, steps, GO_BACK.load(Relaxed))
}
fn open_or_go_back(file: &Path, copies_in: &Path, steps: &[Step], go_back: bool) -> Result<Opened> {
    fs::create_dir_all(file.parent().ok_or("No folder")?).map_err(io)?;
    let start = |at: &Path| connect(at).and_then(|db| migrate(&db, steps, file, copies_in).map(|()| db));
    let gone = !file.exists() && !copies(file, copies_in).is_empty();
    let (word, what) = match if gone { Err(Trouble::Damaged("it is gone".into())) } else { start(file) } {
        Ok(db) => return Ok(Opened { db, recovered: None }),
        Err(Trouble::Newer) if go_back => ("newer", "were last used by a newer version of the app"),
        Err(Trouble::Newer) => return Err(format!("{NEWER} Update the app to open them.")),
        Err(Trouble::Other(e)) => return Err(e),
        Err(Trouble::Damaged(why)) => {
            log::error!("{} is damaged: {why}", stem(file));
            ("damaged", if gone { "were gone" } else { "were damaged" })
        }
    };
    let name = file.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let named = |base: &str, part: &str| file.with_file_name(format!("{base}{part}"));
    let trial = format!("{name}.restoring");
    let sweep = || PARTS.iter().for_each(|p| drop(fs::remove_file(named(&trial, p))));
    let mut good = None;
    for copy in copies(file, copies_in) {
        sweep();
        fs::copy(&copy, named(&trial, "")).map_err(io)?;
        // Closing the last connection puts everything into the one file.
        match start(&named(&trial, "")).map(|db| db.close()) {
            Ok(Ok(())) => {
                good = Some(copy);
                break;
            }
            Err(Trouble::Other(e)) => {
                sweep();
                return Err(e);
            }
            _ => {}
        }
    }
    let aside = file.with_file_name(format!("{word}-{}", Utc::now().format("%Y%m%d-%H%M%S%3f")));
    if !gone {
        fs::create_dir_all(&aside).map_err(io)?;
        for part in PARTS {
            if named(&name, part).exists() {
                fs::rename(named(&name, part), aside.join(format!("{name}{part}"))).map_err(io)?;
            }
        }
    }
    if good.is_some() {
        fs::rename(named(&trial, ""), file).map_err(io)?;
    }
    sweep();
    let db = start(file).map_err(|t| match t {
        Trouble::Damaged(e) | Trouble::Other(e) => e,
        Trouble::Newer => NEWER.into(),
    })?;
    let kept = if gone { String::new() } else { format!(" The {word} file is kept in {}.", aside.display()) };
    let done = match good {
        Some(copy) => {
            let made = fs::metadata(&copy).and_then(|m| m.modified()).map(chrono::DateTime::<chrono::Local>::from).map(|t| t.format("%-d %B %Y, %H:%M").to_string()).unwrap_or_default();
            format!("They were put back from the backup of {made}.")
        }
        None => "There was no backup, so they were started again.".into(),
    };
    Ok(Opened { db, recovered: Some(format!("The app's records {what}. {done} Your project files were not touched.{kept}")) })
}

/// Makes the day's copy if the newest one is over a day old.
pub fn copy_daily(db: &Connection, file: &Path, to: &Path) -> Result<()> {
    let newest = copies(file, to).first().and_then(|p| fs::metadata(p).ok()?.modified().ok()).map(chrono::DateTime::<Utc>::from);
    if newest.is_none_or(|t| t < Utc::now() - Duration::hours(24)) {
        copy(db, file, to, "daily")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const STEPS: [Step; 2] = [|db| db.execute_batch("create table a (x text); insert into a values ('one')"), |db| db.execute_batch("alter table a add column y text")];

    fn first(db: &Connection) -> String {
        db.query_row("select x from a", [], |r| r.get(0)).unwrap()
    }

    #[cfg(unix)]
    #[test]
    fn only_the_owner_can_read_records_and_copies() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.sqlite3");
        let step: Step = |db| db.execute_batch("create table t (x)");
        let db = open(&file, &dir.path().join("copies"), &[step]).unwrap().db;
        db.execute_batch("insert into t values (1)").unwrap();
        let made = copy(&db, &file, &dir.path().join("copies"), "test").unwrap();
        for f in [file.clone(), dir.path().join("a.sqlite3-wal"), made] {
            assert_eq!(fs::metadata(&f).unwrap().permissions().mode() & 0o777, 0o600, "{f:?}");
        }
    }

    #[test]
    fn steps_run_once_and_an_older_file_is_copied_first() {
        let dir = tempfile::tempdir().unwrap();
        let (file, kept) = (dir.path().join("r.sqlite3"), dir.path().join("backups"));
        drop(open(&file, &kept, &STEPS[..1]).unwrap());
        assert!(copies(&file, &kept).is_empty());
        let db = open(&file, &kept, &STEPS).unwrap().db;
        db.execute("update a set y = 'two'", []).unwrap();
        assert_eq!((first(&db), copies(&file, &kept).len()), ("one".into(), 1));
        drop(db);
        assert!(open(&file, &kept, &STEPS[..1]).err().unwrap().contains("newer version"), "a newer file is left alone");
        assert_eq!(first(&open(&file, &kept, &STEPS).unwrap().db), "one");
    }

    #[test]
    fn a_failed_step_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let (file, kept) = (dir.path().join("r.sqlite3"), dir.path().join("backups"));
        drop(open(&file, &kept, &STEPS[..1]).unwrap());
        let bad: [Step; 2] = [STEPS[0], |db| db.execute_batch("drop table a; not sql")];
        assert!(open(&file, &kept, &bad).is_err());
        assert_eq!(first(&open(&file, &kept, &STEPS).unwrap().db), "one");
    }

    #[test]
    fn a_damaged_file_goes_back_to_its_copy_and_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let (file, kept) = (dir.path().join("r.sqlite3"), dir.path().join("backups"));
        let db = open(&file, &kept, &STEPS).unwrap().db;
        copy_daily(&db, &file, &kept).unwrap();
        copy_daily(&db, &file, &kept).unwrap();
        assert_eq!(copies(&file, &kept).len(), 1, "one a day");
        drop(db);
        fs::write(&file, "this is not a database at all, and long enough to be read as one").unwrap();
        let o = open(&file, &kept, &STEPS).unwrap();
        assert!(o.recovered.unwrap().contains("put back"));
        assert_eq!(first(&o.db), "one");
        drop(o.db);
        let aside = fs::read_dir(dir.path()).unwrap().flatten().find(|e| e.file_name().to_string_lossy().starts_with("damaged-")).unwrap();
        assert!(fs::read(aside.path().join("r.sqlite3")).unwrap().starts_with(b"this is not"));

        fs::remove_dir_all(&kept).unwrap();
        fs::write(&file, "broken again, and long enough to be read as a database file").unwrap();
        assert!(open(&file, &kept, &STEPS).unwrap().recovered.unwrap().contains("no backup"));
    }

    #[test]
    fn a_file_that_is_gone_is_put_back_and_a_full_disk_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let (file, kept) = (dir.path().join("r.sqlite3"), dir.path().join("backups"));
        let db = open(&file, &kept, &STEPS).unwrap().db;
        copy(&db, &file, &kept, "test").unwrap();
        drop(db);
        // As if the power went between setting the damaged file aside and putting the copy in its place.
        fs::remove_file(&file).unwrap();
        fs::write(dir.path().join("r.sqlite3.restoring"), "half a copy").unwrap();
        let o = open(&file, &kept, &STEPS).unwrap();
        assert_eq!((first(&o.db), o.recovered.unwrap().contains("were gone")), ("one".into(), true));
        assert!(!dir.path().join("r.sqlite3.restoring").exists());
        drop(o.db);
        // The copy can't be read into place: the damaged file is still where it was.
        fs::write(&file, "this is not a database at all, and long enough to be read as one").unwrap();
        let good = copies(&file, &kept).remove(0);
        fs::remove_file(&good).unwrap();
        fs::create_dir(&good).unwrap();
        assert!(open(&file, &kept, &STEPS).is_err());
        assert!(fs::read(&file).unwrap().starts_with(b"this is not"));
    }

    #[test]
    fn an_older_app_goes_on_with_the_copy_from_before_the_update_if_told_to() {
        let dir = tempfile::tempdir().unwrap();
        let (file, kept) = (dir.path().join("r.sqlite3"), dir.path().join("backups"));
        drop(open(&file, &kept, &STEPS[..1]).unwrap());
        let db = open(&file, &kept, &STEPS).unwrap().db;
        db.execute("update a set x = 'newer'", []).unwrap();
        copy(&db, &file, &kept, "daily").unwrap();
        drop(db);
        assert!(open_or_go_back(&file, &kept, &STEPS[..1], false).err().unwrap().starts_with(NEWER));
        let o = open_or_go_back(&file, &kept, &STEPS[..1], true).unwrap();
        assert_eq!((first(&o.db), o.recovered.unwrap().contains("newer version")), ("one".into(), true));
        drop(o.db);
        let aside = fs::read_dir(dir.path()).unwrap().flatten().find(|e| e.file_name().to_string_lossy().starts_with("newer-")).unwrap();
        assert_eq!(first(&open(&aside.path().join("r.sqlite3"), &kept, &STEPS).unwrap().db), "newer", "the newer file is kept whole");
    }

    #[test]
    fn work_inside_work_is_undone_together() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("create table a (x integer)").unwrap();
        let count = || db.query_row("select count(*) from a", [], |r| r.get::<_, i64>(0)).unwrap();
        let r: Result<()> = atomic(&db, || {
            atomic(&db, || db.execute("insert into a values (1)", []).map_err(sql))?;
            Err("no".into())
        });
        assert!(r.is_err() && count() == 0);
        atomic(&db, || db.execute("insert into a values (1)", []).map_err(sql)).unwrap();
        assert_eq!(count(), 1);
    }

    /// The last step of a transaction can fail too: a full disk, or here a link to nothing that is only checked then.
    #[test]
    fn work_that_cannot_be_written_out_leaves_nothing_open() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("pragma foreign_keys = on; create table a (x integer primary key); create table b (x integer references a deferrable initially deferred)").unwrap();
        for _ in 0..2 {
            assert!(atomic(&db, || atomic(&db, || db.execute("insert into b values (1)", []).map_err(sql))).is_err());
            assert!(db.is_autocommit());
        }
        atomic(&db, || db.execute("insert into a values (1)", []).map_err(sql)).unwrap();
        assert!(db.is_autocommit());
        assert_eq!(db.query_row("select (select count(*) from a) * 10 + (select count(*) from b)", [], |r| r.get::<_, i64>(0)).unwrap(), 10);
    }
}
