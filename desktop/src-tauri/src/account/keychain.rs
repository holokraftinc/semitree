//! Where secrets are kept between launches: the person's login Keychain. For a session, one item per account with only the
//! refresh token (access tokens live in memory); for Git, one item per server. An item isn't synced to iCloud and isn't shared with other apps.
use super::{Failure, Result, Secret};

fn failed(what: &str, why: impl std::fmt::Display) -> Failure {
    log::warn!("the Keychain couldn't be {what}: {why}");
    Failure::new("keychain", format!("The Mac's Keychain couldn't be {what}."))
}

#[cfg(target_os = "macos")]
mod store {
    use security_framework::passwords;
    pub use security_framework::base::Error;
    const NOT_FOUND: i32 = -25300; // errSecItemNotFound

    pub fn set(service: &str, account: &str, value: &str) -> Result<(), Error> {
        passwords::set_generic_password(service, account, value.as_bytes())
    }
    pub fn get(service: &str, account: &str) -> Result<Option<Vec<u8>>, Error> {
        match passwords::get_generic_password(service, account) {
            Ok(v) => Ok(Some(v)),
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(e) => Err(e),
        }
    }
    pub fn delete(service: &str, account: &str) -> Result<(), Error> {
        match passwords::delete_generic_password(service, account) {
            Err(e) if e.code() != NOT_FOUND => Err(e),
            _ => Ok(()),
        }
    }
}

/// Other systems are for development only, and no app is made for them: the session lasts as long as the app runs. The
/// self-test keeps it in the folder it names, to test a restart.
#[cfg(not(target_os = "macos"))]
mod store {
    use std::{collections::HashMap, io::Error, path::PathBuf, sync::Mutex};
    static MEMORY: Mutex<Option<HashMap<String, Vec<u8>>>> = Mutex::new(None);

    fn file(name: &str) -> Option<PathBuf> {
        cfg!(feature = "self-test").then(|| std::env::var_os("SEMITREE_TEST_KEYCHAIN")).flatten().map(|d| PathBuf::from(d).join(name.replace('/', "_")))
    }
    fn with<T>(f: impl FnOnce(&mut HashMap<String, Vec<u8>>) -> T) -> T {
        f(MEMORY.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_default())
    }
    pub fn set(service: &str, account: &str, value: &str) -> Result<(), Error> {
        let name = format!("{service}.{account}");
        if let Some(f) = file(&name) {
            return std::fs::write(f, value);
        }
        with(|m| m.insert(name, value.into()));
        Ok(())
    }
    pub fn get(service: &str, account: &str) -> Result<Option<Vec<u8>>, Error> {
        let name = format!("{service}.{account}");
        match file(&name) {
            Some(f) => Ok(std::fs::read(f).ok()),
            None => Ok(with(|m| m.get(&name).cloned())),
        }
    }
    pub fn delete(service: &str, account: &str) -> Result<(), Error> {
        let name = format!("{service}.{account}");
        if let Some(f) = file(&name) {
            let _ = std::fs::remove_file(f);
        }
        with(|m| m.remove(&name));
        Ok(())
    }
}

pub struct Keychain {
    service: String,
}
impl Keychain {
    pub fn new(app: &str) -> Self {
        Self { service: format!("{app}.session") }
    }
    /// Tokens for Git servers, apart from the person's own session.
    pub fn for_git(app: &str) -> Self {
        Self { service: format!("{app}.git") }
    }
    /// `account` is the local profile's id.
    pub fn set(&self, account: &str, secret: &Secret) -> Result<()> {
        store::set(&self.service, account, secret.expose()).map_err(|e| failed("written", e))
    }
    pub fn get(&self, account: &str) -> Result<Option<Secret>> {
        let bytes = store::get(&self.service, account).map_err(|e| failed("read", e))?;
        Ok(bytes.and_then(|b| String::from_utf8(b).ok()).filter(|s| !s.is_empty()).map(Secret::new))
    }
    pub fn delete(&self, account: &str) -> Result<()> {
        store::delete(&self.service, account).map_err(|e| failed("changed", e))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_replaces_and_forgets_a_session() {
        let k = Keychain::new(&format!("in.semitree.chiplab.test-{}", uuid::Uuid::new_v4()));
        assert!(k.get("a").unwrap().is_none());
        k.set("a", &Secret::new("one")).unwrap();
        k.set("a", &Secret::new("two")).unwrap();
        k.set("b", &Secret::new("other")).unwrap();
        assert_eq!(k.get("a").unwrap().unwrap().expose(), "two");
        k.delete("a").unwrap();
        k.delete("a").unwrap();
        assert!(k.get("a").unwrap().is_none());
        assert_eq!(k.get("b").unwrap().unwrap().expose(), "other");
        k.delete("b").unwrap();
    }
}
