//! The accounts that have projects on this Mac: accounts.json, next to their folders. It holds no secret and proves
//! nothing; a session comes only from Supabase and the Keychain.
use super::{cloud::User, Result};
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
    /// Nothing is synchronized yet in this version, so this stays empty.
    pub last_synchronized: Option<String>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Record {
    /// Tells this copy of the app from others. It identifies no person and is not sent anywhere.
    installation: Uuid,
    /// The account whose projects are open. None: nobody is signed in.
    active: Option<Uuid>,
    #[serde(default)]
    signed_out: bool,
    profiles: Vec<Profile>,
}

pub struct Registry {
    root: PathBuf,
    record: Record,
}

impl Registry {
    pub fn open(root: &Path) -> Result<Self> {
        let file = root.join("accounts.json");
        let record = match fs::read(&file) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "The list of accounts on this Mac (accounts.json) can't be read. Your projects are still in the accounts folder.".to_owned())?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Record { installation: Uuid::new_v4(), ..Record::default() },
            Err(e) => return Err(format!("The list of accounts on this Mac couldn't be read: {e}").into()),
        };
        let r = Self { root: root.to_path_buf(), record };
        r.save()?;
        Ok(r)
    }

    /// Written beside and moved into place, so a crash leaves the old list or the new one.
    fn save(&self) -> Result<()> {
        let failed = |e: std::io::Error| format!("The list of accounts on this Mac couldn't be saved: {e}");
        fs::create_dir_all(&self.root).map_err(failed)?;
        let new = self.root.join("accounts.json.tmp");
        fs::write(&new, serde_json::to_vec_pretty(&self.record).map_err(|e| e.to_string())?).map_err(failed)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&new, fs::Permissions::from_mode(0o600)).map_err(failed)?;
        }
        Ok(fs::rename(&new, self.root.join("accounts.json")).map_err(failed)?)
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
        self.save()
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
}
