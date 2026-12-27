//! The accounts that have projects on this Mac: app.sqlite3, next to their folders. It holds no secret and proves nothing; a session comes only from Supabase and the Keychain.
use super::{cloud::User, Result};
use crate::db;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};
use uuid::Uuid;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    /// This Mac's own id for the account; also the name of its folder.
    pub id: Uuid,
    /// The Supabase project and the user's id there: together, the identity.
    pub project: String,
    pub user_id: String,
    pub email: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub username: Option<String>,
    /// The role the person chose on the website (student, professional and so on).
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub onboarded: bool,
    /// When the person last signed in, and when Supabase last confirmed the session.
    pub last_authenticated: String,
    pub last_validated: String,
    /// When the projects kept in the account were last compared with it.
    pub last_synchronized: Option<String>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Record {
    /// Tells this copy of the app from others: the device's identity. It identifies no person. The account learns it when
    /// projects are synchronized: every change says which device it came from.
    installation: Uuid,
    /// The account whose projects are open. None: nobody is signed in.
    active: Option<Uuid>,
    #[serde(default)]
    signed_out: bool,
    profiles: Vec<Profile>,
}

const STEPS: &[db::Step] = &[|db| {
    db.execute_batch(
        "create table accounts (id text primary key, position integer not null, profile text not null check (json_valid(profile))) strict;
         create table device (only_row integer primary key check (only_row = 1), installation text not null, active text references accounts (id) on delete set null, signed_out integer not null) strict;",
    )
}];

pub struct Registry {
    root: PathBuf,
    record: Record,
    db: Connection,
}

fn sql(e: rusqlite::Error) -> String {
    format!("The list of accounts on this Mac couldn't be used: {e}")
}

impl Registry {
    pub fn open(root: &Path) -> Result<Self> {
        let (file, before) = (root.join("app.sqlite3"), root.join("accounts.json"));
        fs::create_dir_all(root).map_err(|e| format!("The app's folder couldn't be made: {e}"))?;
        let db = db::open(&file, &root.join("backups"), STEPS)?.db;
        let kept = db.query_row("select installation, active, signed_out from device", [], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get(2)?))).optional().map_err(sql)?;
        let mut r = Self { root: root.to_path_buf(), record: Record::default(), db };
        if let Some((installation, active, signed_out)) = kept {
            let id = |t: String| Uuid::parse_str(&t).map_err(|e| e.to_string());
            let rows: Vec<String> = r.db.prepare("select profile from accounts order by position").map_err(sql)?.query_map([], |r| r.get(0)).map_err(sql)?.collect::<rusqlite::Result<_>>().map_err(sql)?;
            let profiles = rows.iter().map(|t| serde_json::from_str(t)).collect::<std::result::Result<_, _>>().map_err(|e| e.to_string())?;
            r.record = Record { installation: id(installation)?, active: active.map(id).transpose()?, signed_out, profiles };
            return Ok(r);
        }
        // Versions before the database kept the list in a file.
        r.record = match fs::read(&before) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "The list of accounts on this Mac (accounts.json) can't be read. Your projects are still in the accounts folder.".to_owned())?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Record { installation: Uuid::new_v4(), ..Record::default() },
            Err(e) => return Err(format!("The list of accounts on this Mac couldn't be read: {e}").into()),
        };
        r.save()?;
        let _ = fs::remove_file(before);
        Ok(r)
    }

    /// Whole or not at all, with a copy beside it: this list says whose folder is whose.
    fn save(&self) -> Result<()> {
        db::atomic(&self.db, || {
            self.db.execute_batch("delete from device; delete from accounts;").map_err(sql)?;
            for (i, p) in self.record.profiles.iter().enumerate() {
                self.db.execute("insert into accounts values (?, ?, ?)", params![p.id.to_string(), i as i64, serde_json::to_string(p).map_err(|e| e.to_string())?]).map_err(sql)?;
            }
            let active = self.active().map(|p| p.id.to_string());
            self.db.execute("insert into device values (1, ?, ?, ?)", params![self.record.installation.to_string(), active, self.record.signed_out]).map_err(sql)?;
            Ok::<_, String>(())
        })?;
        db::copy(&self.db, &self.root.join("app.sqlite3"), &self.root.join("backups"), "accounts")?;
        Ok(())
    }

    pub fn installation(&self) -> Uuid {
        self.record.installation
    }
    pub fn active(&self) -> Option<&Profile> {
        self.record.active.and_then(|id| self.get(id))
    }
    pub fn signed_out(&self) -> bool {
        self.record.signed_out
    }
    pub fn get(&self, id: Uuid) -> Option<&Profile> {
        self.record.profiles.iter().find(|p| p.id == id)
    }
    pub fn all(&self) -> &[Profile] {
        &self.record.profiles
    }

    /// The profile of a person who has just signed in: the one they already have on this Mac, or a new one.
    pub fn signed_in(&mut self, project: &str, user: &User) -> Result<Profile> {
        let at = now();
        let email = user.email.clone().unwrap_or_default();
        let known = self.record.profiles.iter_mut().find(|p| p.project == project && p.user_id == user.id);
        let profile = match known {
            Some(p) => {
                p.email = email;
                (p.last_authenticated, p.last_validated) = (at.clone(), at);
                p.clone()
            }
            None => {
                let p = Profile {
                    id: Uuid::new_v4(),
                    project: project.into(),
                    user_id: user.id.clone(),
                    email,
                    name: String::new(),
                    username: None,
                    role: None,
                    onboarded: false,
                    last_authenticated: at.clone(),
                    last_validated: at,
                    last_synchronized: None,
                };
                self.record.profiles.push(p.clone());
                p
            }
        };
        self.save()?;
        Ok(profile)
    }

    pub fn update(&mut self, id: Uuid, change: impl FnOnce(&mut Profile)) -> Result<()> {
        if let Some(p) = self.record.profiles.iter_mut().find(|p| p.id == id) {
            change(p);
        }
        self.save()
    }

    /// Whose projects are open from now on. `None` after signing out.
    pub fn activate(&mut self, id: Option<Uuid>) -> Result<()> {
        self.record.active = id;
        self.record.signed_out = id.is_none();
        self.save()
    }

    pub fn forget(&mut self, id: Uuid) -> Result<()> {
        self.record.profiles.retain(|p| p.id != id);
        self.save()?;
        // The copies from before still name that person.
        for old in db::copies(&self.root.join("app.sqlite3"), &self.root.join("backups")).into_iter().skip(1) {
            let _ = fs::remove_file(old);
        }
        Ok(())
    }

    /// Each account has a folder of its own, with its own records. Without an account it is the app's own folder.
    pub fn workspace(&self, id: Option<Uuid>) -> PathBuf {
        id.map_or_else(|| self.root.clone(), |id| self.root.join("accounts").join(id.to_string()))
    }
}

pub fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_person_has_one_profile_and_a_folder_of_their_own() {
        let dir = tempfile::tempdir().unwrap();
        let user = |id: &str, email: &str| User { id: id.into(), email: Some(email.into()) };
        let mut r = Registry::open(dir.path()).unwrap();
        let a = r.signed_in("x", &user("1", "a@example.test")).unwrap();
        let again = r.signed_in("x", &user("1", "new@example.test")).unwrap();
        assert_eq!((again.id, again.email.as_str()), (a.id, "new@example.test"), "the id is the identity, not the address");
        let b = r.signed_in("x", &user("2", "a@example.test")).unwrap();
        let elsewhere = r.signed_in("y", &user("1", "a@example.test")).unwrap();
        assert!(b.id != a.id && elsewhere.id != a.id);
        r.activate(Some(b.id)).unwrap();
        let installation = r.record.installation;
        let r = Registry::open(dir.path()).unwrap();
        assert_eq!((r.active().unwrap().id, r.record.installation, r.all().len()), (b.id, installation, 3));
        assert_ne!(r.workspace(Some(a.id)), r.workspace(Some(b.id)));
        assert_eq!(r.workspace(None), dir.path());
    }

    #[test]
    fn a_damaged_list_is_not_replaced() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("accounts.json"), "{").unwrap();
        assert!(Registry::open(dir.path()).is_err());
        assert_eq!(fs::read(dir.path().join("accounts.json")).unwrap(), b"{");
    }

    #[test]
    fn an_older_list_moves_into_the_database() {
        let dir = tempfile::tempdir().unwrap();
        let (id, installation) = (Uuid::new_v4(), Uuid::new_v4());
        let old = serde_json::json!({ "installation": installation, "active": id, "signedOut": false, "profiles": [{ "id": id, "project": "x", "userId": "1", "email": "a@example.test", "lastAuthenticated": "a", "lastValidated": "b", "lastSynchronized": null }] });
        fs::write(dir.path().join("accounts.json"), old.to_string()).unwrap();
        for _ in 0..2 {
            let r = Registry::open(dir.path()).unwrap();
            assert_eq!((r.active().unwrap().user_id.as_str(), r.record.installation), ("1", installation));
        }
        assert!(!dir.path().join("accounts.json").exists());
    }

    #[test]
    fn a_damaged_database_comes_back_and_a_forgotten_account_does_not() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = Registry::open(dir.path()).unwrap();
        let user = |id: &str| User { id: id.into(), email: Some(format!("person-{id}@example.test")) };
        let (a, b) = (r.signed_in("x", &user("1")).unwrap(), r.signed_in("x", &user("2")).unwrap());
        r.activate(Some(b.id)).unwrap();
        r.forget(a.id).unwrap();
        drop(r);
        let file = dir.path().join("app.sqlite3");
        let _ = fs::remove_file(dir.path().join("app.sqlite3-wal"));
        fs::write(&file, "not a database, and long enough to be looked at").unwrap();
        for f in fs::read_dir(dir.path().join("backups")).unwrap().flatten() {
            assert!(!String::from_utf8_lossy(&fs::read(f.path()).unwrap()).contains("person-1@"), "{f:?}");
        }
        let r = Registry::open(dir.path()).unwrap();
        assert_eq!((r.active().map(|p| p.id), r.all().len()), (Some(b.id), 1));
    }
}
