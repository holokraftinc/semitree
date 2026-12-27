//! The session and its states. Local projects never wait for any of this: they open with the account's folder, online or not.
use super::{
    callback::{Callback, WAIT},
    cloud::{is_session_over, Cloud, Pkce, Tokens},
    health::{self, Found, Health, Part, View},
    keychain::Keychain,
    registry::{now, Profile, Registry},
    Failure, Result, Secret,
};
use crate::store::Store;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard,
    },
    time::{Duration, Instant},
};
use tauri::Url;
use uuid::Uuid;

/// The access token is renewed when it has less than this left, and the auth server is asked this often whether the session
/// still stands (the website's times, src/lib/chip-lab/session.ts).
const MARGIN_S: i64 = 5 * 60;
const REVALIDATE: Duration = Duration::from_secs(5 * 60);
/// Without a confirmation for this long, the account is shown as needing one. Local projects stay open.
const OFFLINE_DAYS: i64 = 30;

const RESEND: Duration = Duration::from_secs(60);
const HOUR: Duration = Duration::from_secs(60 * 60);
const SENDS_PER_HOUR: usize = 5;
const TRIES_PER_CODE: u32 = 5;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Link {
    /// Not asked yet since the app started.
    Unknown,
    Online,
    Offline,
    Expired,
}

struct Live {
    link: Link,
    refresh: Option<Secret>,
    access: Option<(Secret, i64)>,
    checked: Option<Instant>,
    /// How often in a row the auth server had trouble, and until when it is left alone.
    trouble: (u32, Option<Instant>),
    /// The Keychain refused: the session can't be read, or won't be there after a restart.
    keychain: Option<Failure>,
    /// Said once, on the next page that asks.
    note: Option<String>,
}
impl Live {
    fn new() -> Self {
        Self { link: Link::Unknown, refresh: None, access: None, checked: None, trouble: (0, None), keychain: None, note: None }
    }
}

#[derive(Default)]
struct Codes {
    sent: Vec<Instant>,
    wrong: u32,
}

#[derive(Clone)]
pub struct Identity {
    pub account: Uuid,
    pub user: String,
    pub device: Uuid,
}

pub struct Session {
    cloud: Option<Cloud>,
    keychain: Keychain,
    registry: Mutex<Registry>,
    live: Mutex<Live>,
    /// Held while the session itself is being changed, so that a refresh token is used once.
    changing: Mutex<()>,
    /// Set to cancel the sign-in that is waiting for the browser.
    waiting: Mutex<Option<Arc<AtomicBool>>>,
    codes: Mutex<HashMap<String, Codes>>,
    health: Mutex<Health>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Session {
    pub fn open(root: &Path, app: &str, cloud: Option<Cloud>) -> Result<Self> {
        let registry = Registry::open(root)?;
        let keychain = Keychain::new(app);
        // Only the account in use keeps a session; one may be left if the app ended while accounts were switched.
        let active = registry.active().map(|p| p.id);
        if cloud.is_some() {
            for p in registry.all().iter().filter(|p| Some(p.id) != active) {
                let _ = keychain.delete(&p.id.to_string());
            }
        }
        Ok(Self { cloud, keychain, registry: Mutex::new(registry), live: Mutex::new(Live::new()), changing: Mutex::default(), waiting: Mutex::default(), codes: Mutex::default(), health: Mutex::default() })
    }

    fn cloud(&self) -> Result<&Cloud> {
        self.cloud.as_ref().ok_or_else(|| Failure::new("not_configured", "This build of the app has no sign-in. Download a build made by Semitree's own workflow, or see desktop/README.md."))
    }

    /// Whose projects are open, and the folder they are in.
    pub fn workspace(&self) -> (Option<Uuid>, PathBuf) {
        let r = lock(&self.registry);
        let id = r.active().map(|p| p.id);
        (id, r.workspace(id))
    }

    /// The folder of the projects made without an account.
    pub fn root(&self) -> PathBuf {
        lock(&self.registry).workspace(None)
    }

    // ------------------------------------------------------------------------------------------------ what the pages see

    fn state(&self) -> &'static str {
        let r = lock(&self.registry);
        let Some(p) = r.active() else { return if r.signed_out() { "logged-out" } else { "not-signed-in" } };
        let live = lock(&self.live);
        match live.link {
            Link::Online => "online",
            Link::Expired => "expired",
            Link::Unknown | Link::Offline => {
                let old = chrono::DateTime::parse_from_rfc3339(&p.last_validated).map_or(true, |t| chrono::Utc::now().signed_duration_since(t).num_days() >= OFFLINE_DAYS);
                if old || (live.keychain.is_some() && live.refresh.is_none()) {
                    "revalidate"
                } else {
                    "offline"
                }
            }
        }
    }

    pub fn status(&self) -> Value {
        let state = self.state();
        let r = lock(&self.registry);
        let count = |id: Option<Uuid>| Store::count_in(&r.workspace(id));
        let show = |p: &Profile| {
            json!({
                "id": p.id, "email": p.email, "name": p.name, "username": p.username, "role": p.role, "onboarded": p.onboarded, "projects": count(Some(p.id)),
                "lastAuthenticated": p.last_authenticated, "lastValidated": p.last_validated, "lastSynchronized": p.last_synchronized,
                "workspace": r.workspace(Some(p.id)),
            })
        };
        let active = r.active();
        let mut live = lock(&self.live);
        json!({
            "state": state,
            "available": self.cloud.is_some(),
            "checking": active.is_some() && live.link == Link::Unknown && self.cloud.is_some(),
            "account": active.map(show),
            "others": r.all().iter().filter(|p| active.is_none_or(|a| a.id != p.id)).map(show).collect::<Vec<_>>(),
            "withoutAccount": active.map(|_| count(None)),
            "keychain": live.keychain.as_ref().map(|k| k.message.clone()),
            "note": live.note.take(),
        })
    }

    // ------------------------------------------------------------------------------------------------ the session

    fn take(&self, t: &Tokens) {
        let id = lock(&self.registry).active().map(|p| p.id.to_string());
        // Kept before it is used: the old refresh token no longer works.
        let kept = id.map_or(Ok(()), |id| self.keychain.set(&id, &t.refresh));
        let mut live = lock(&self.live);
        live.keychain = kept.err();
        live.refresh = Some(t.refresh.clone());
        live.access = Some((t.access.clone(), t.expires_at));
    }

    fn expire(&self) {
        log::info!("the session has ended; signing in again is needed");
        if let Some(id) = lock(&self.registry).active().map(|p| p.id.to_string()) {
            let _ = self.keychain.delete(&id);
        }
        let mut live = lock(&self.live);
        *live = Live { link: Link::Expired, note: live.note.take(), ..Live::new() };
    }

    /// A token for a request as the signed-in person, renewed if it is about to run out.
    fn access(&self) -> Result<Secret> {
        let cloud = self.cloud()?;
        let _changing = lock(&self.changing);
        let id = lock(&self.registry).active().map(|p| p.id.to_string()).ok_or_else(|| Failure::new("signed_out", "Sign in first."))?;
        let known = {
            let live = lock(&self.live);
            if live.link == Link::Expired {
                return Err(ended());
            }
            if let Some((token, until)) = &live.access {
                if until - chrono::Utc::now().timestamp() > MARGIN_S {
                    return Ok(token.clone());
                }
            }
            live.refresh.clone()
        };
        // The Keychain may ask the person first, so nothing else waits for it.
        let refresh = match known.map_or_else(|| self.keychain.get(&id), |r| Ok(Some(r))) {
            Ok(Some(r)) => r,
            Ok(None) => {
                self.expire();
                return Err(ended());
            }
            Err(e) => {
                lock(&self.live).keychain = Some(e.clone());
                return Err(e);
            }
        };
        match cloud.refresh(&refresh) {
            Ok(t) => {
                self.take(&t);
                Ok(t.access)
            }
            Err(e) => {
                self.failed(&e);
                Err(e)
            }
        }
    }

    /// Notes what a failed request to the auth server says about the session.
    fn failed(&self, e: &Failure) {
        if is_session_over(e) {
            self.expire();
        } else {
            let mut live = lock(&self.live);
            if live.link != Link::Expired {
                live.link = Link::Offline;
            }
        }
    }

    /// Asks Supabase whether the session still stands. Answers whether what the pages show has changed.
    pub fn check(&self, now_please: bool) -> bool {
        if self.cloud.is_none() || lock(&self.registry).active().is_none() {
            return false;
        }
        {
            let live = lock(&self.live);
            let soon = live.access.as_ref().is_none_or(|(_, until)| until - chrono::Utc::now().timestamp() <= MARGIN_S);
            let due = live.checked.is_none_or(|c| c.elapsed() >= REVALIDATE);
            if live.link == Link::Expired || (live.link == Link::Online && !soon && !due && !now_please) {
                return false;
            }
            if !now_please && live.trouble.1.is_some_and(|t| t > Instant::now()) {
                return false;
            }
        }
        let seen = || (self.state(), self.connection(false, false, false, false));
        let before = seen();
        let was_new = lock(&self.live).link == Link::Unknown;
        let answer = self.access().and_then(|token| self.cloud()?.user(&token).inspect_err(|e| self.failed(e)));
        self.note_part(Part::Auth, &answer);
        {
            let mut live = lock(&self.live);
            // No connection is found out about cheaply. A service that has trouble is asked less and less often.
            let elsewhere = lock(&self.health).internet.is_some_and(|(on, _)| on);
            live.trouble = match Found::of(&answer) {
                f if f == Found::Trouble || (f == Found::Unreachable && elsewhere) => {
                    let n = (live.trouble.0 + 1).min(5);
                    (n, Some(Instant::now() + (Duration::from_secs(15) * 2u32.pow(n)).min(REVALIDATE)))
                }
                _ => (0, None),
            };
        }
        match answer {
            Ok(user) => {
                let mut r = lock(&self.registry);
                let active = r.active().map(|p| (p.id, p.user_id.clone()));
                match active {
                    Some((id, known)) if known == user.id => {
                        let kept = r.update(id, |p| {
                            p.last_validated = now();
                            p.email = user.email.unwrap_or_default();
                        });
                        if let Err(e) = kept {
                            log::warn!("{}", e.message);
                        }
                        let mut live = lock(&self.live);
                        (live.link, live.checked) = (Link::Online, Some(Instant::now()));
                    }
                    // The accounts were switched while this was under way, or the answer is about someone else.
                    _ => return true,
                }
            }
            Err(e) => {
                let mut live = lock(&self.live);
                if live.link == Link::Unknown {
                    live.link = Link::Offline;
                }
                log::info!("the session wasn't confirmed ({})", e.code);
            }
        }
        was_new || before != seen()
    }

    // ------------------------------------------------------------------------------------------------ signing in

    /// Signs in with Google in the person's own browser. `show` opens a page there.
    pub fn google(&self, show: impl FnOnce(&Url)) -> Result<Tokens> {
        let cloud = self.cloud()?;
        self.cancel();
        let cancelled = Arc::new(AtomicBool::new(false));
        *lock(&self.waiting) = Some(cancelled.clone());
        let callback = Callback::open()?;
        let pkce = Pkce::new()?;
        show(&cloud.google_page(&pkce, &callback.address()));
        let code = callback.wait(&cancelled, WAIT)?;
        cloud.exchange(&code, &pkce)
    }

    pub fn cancel(&self) {
        if let Some(w) = lock(&self.waiting).take() {
            w.store(true, Ordering::Relaxed);
        }
    }

    pub fn send_code(&self, email: &str, create: bool) -> Result<()> {
        let cloud = self.cloud()?;
        let email = address(email)?;
        {
            let mut codes = lock(&self.codes);
            let c = codes.entry(email.clone()).or_default();
            c.sent.retain(|t| t.elapsed() < HOUR);
            if c.sent.last().is_some_and(|t| t.elapsed() < RESEND) || c.sent.len() >= SENDS_PER_HOUR {
                return Err(Failure::new("over_email_send_rate_limit", "Too many emails were sent just now."));
            }
        }
        cloud.send_code(&email, create)?;
        let mut codes = lock(&self.codes);
        let c = codes.entry(email).or_default();
        c.sent.push(Instant::now());
        c.wrong = 0;
        Ok(())
    }

    pub fn verify_code(&self, email: &str, code: &str) -> Result<Tokens> {
        let cloud = self.cloud()?;
        let email = address(email)?;
        let code: String = code.chars().filter(|c| !c.is_whitespace() && *c != '-').collect();
        if !(6..=10).contains(&code.len()) || !code.bytes().all(|b| b.is_ascii_digit()) {
            return Err(Failure::new("invalid_code", "Enter the code from the email. It is 6 digits."));
        }
        if lock(&self.codes).get(&email).is_some_and(|c| c.wrong >= TRIES_PER_CODE) {
            return Err(Failure::new("too_many_tries", "That code was tried too many times. Send a new one."));
        }
        match cloud.verify_code(&email, &code) {
            Ok(t) => {
                lock(&self.codes).remove(&email);
                Ok(t)
            }
            Err(e) => {
                if !e.is_network() {
                    lock(&self.codes).entry(email).or_default().wrong += 1;
                }
                Err(e)
            }
        }
    }

    /// Makes the person who has just signed in the one whose projects are open. Answers with their projects if they aren't
    /// already open. Nothing is moved or merged; the account used until now keeps its folder and loses its session.
    pub fn adopt(&self, t: Tokens) -> Result<Option<(Uuid, Store)>> {
        let cloud = self.cloud()?;
        let before = lock(&self.registry).active().map(|p| p.id);
        let profile = lock(&self.registry).signed_in(&cloud.project(), &t.user)?;
        let same = before == Some(profile.id);
        let store = if same { None } else { Some(Store::open(&lock(&self.registry).workspace(Some(profile.id)))?) };
        if !same && before.is_some() {
            self.end();
        }
        {
            let _changing = lock(&self.changing);
            if !same {
                lock(&self.registry).activate(Some(profile.id))?;
            }
            self.take(&t);
            let mut live = lock(&self.live);
            (live.link, live.checked) = (Link::Online, Some(Instant::now()));
            lock(&self.health).note(Part::Auth, Found::Fine);
        }
        match cloud.profile(&t.access, &t.user.id) {
            Ok(v) => {
                let text = |k: &str| v[k].as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned);
                let name = [text("first_name"), text("last_name")].into_iter().flatten().collect::<Vec<_>>().join(" ");
                lock(&self.registry).update(profile.id, |p| {
                    p.name = name;
                    p.username = text("username");
                    p.role = text("user_type");
                    p.onboarded = v["onboarding_completed"].as_bool().unwrap_or(false);
                })?;
            }
            Err(e) => log::warn!("the account's profile wasn't read ({})", e.code),
        }
        log::info!("signed in{}", if same { " again" } else { "" });
        Ok(store.map(|s| (profile.id, s)))
    }

    // ------------------------------------------------------------------------------------------------ signing out

    /// Ends the active account's session here and at Supabase. Answers with what couldn't be done.
    fn end(&self) -> Option<String> {
        let told = match self.access() {
            Ok(token) => self.cloud().and_then(|c| c.sign_out(&token)),
            Err(e) => Err(e),
        };
        let _changing = lock(&self.changing);
        let id = lock(&self.registry).active().map(|p| p.id.to_string())?;
        let forgotten = self.keychain.delete(&id);
        *lock(&self.live) = Live::new();
        match (told, forgotten) {
            (Err(e), Err(_)) if !is_session_over(&e) && e.code != "session_expired" => {
                Some("Signed out in the app, but the saved session couldn't be removed from the Keychain or ended at Semitree. Remove it in Keychain Access, or use \"Sign out everywhere\" on the website.".into())
            }
            (Err(e), _) if e.is_network() => {
                Some("Signed out on this Mac. Semitree couldn't be reached to end the session there too, so use \"Sign out everywhere\" on the website if this Mac isn't yours.".into())
            }
            _ => None,
        }
    }

    /// Signs out. The account's projects stay in its folder, closed until the same account signs in again.
    pub fn sign_out(&self) -> Result<Store> {
        self.cancel();
        let store = Store::open(&lock(&self.registry).workspace(None))?;
        let note = self.end();
        lock(&self.registry).activate(None)?;
        lock(&self.live).note = note;
        log::info!("signed out");
        Ok(store)
    }

    /// Checks a request to delete an account's projects from this Mac: the person typed its address.
    pub fn confirm_removal(&self, id: Uuid, typed: &str) -> Result<()> {
        let r = lock(&self.registry);
        let p = r.get(id).ok_or_else(|| Failure::new("local", "That account isn't on this Mac any more."))?;
        if p.email.is_empty() || !p.email.eq_ignore_ascii_case(typed.trim()) {
            return Err(Failure::new("not_confirmed", "Type the account's email address to confirm."));
        }
        Ok(())
    }

    /// Deletes a signed-out account's folder. Folders the person opened from elsewhere are not in it.
    pub fn remove(&self, id: Uuid) -> Result<()> {
        let mut r = lock(&self.registry);
        if r.active().is_some_and(|p| p.id == id) {
            return Err(Failure::new("local", "Sign out of that account first."));
        }
        if r.get(id).is_none() {
            return Err(Failure::new("local", "That account isn't on this Mac any more."));
        }
        let _ = self.keychain.delete(&id.to_string());
        match fs::remove_dir_all(r.workspace(Some(id))) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("The account's projects couldn't be deleted: {e}").into()),
            _ => {}
        }
        log::info!("an account's projects were deleted from this Mac");
        r.forget(id)
    }

    pub fn note(&self, text: String) {
        lock(&self.live).note = Some(text);
    }

    // ------------------------------------------------------------------------------------------------ the account's data

    /// Who the account's requests are made for: the account's id on this Mac, the user's id there, and this installation.
    pub fn identity(&self) -> Option<Identity> {
        let r = lock(&self.registry);
        let device = r.installation();
        r.active().map(|p| Identity { account: p.id, user: p.user_id.clone(), device })
    }

    /// Keeps what a request says about a part of the service. When the service doesn't answer, whether anything else does
    /// tells no connection from trouble at Semitree.
    fn note_part<T>(&self, part: Part, r: &Result<T>) {
        let found = Found::of(r);
        let ask = {
            let mut h = lock(&self.health);
            h.note(part, found);
            found == Found::Unreachable && part != Part::Notices && h.internet.is_none_or(|(on, at)| on || at.elapsed() >= Duration::from_secs(60))
        };
        if ask {
            let on = self.cloud().ok().and_then(Cloud::internet);
            lock(&self.health).internet = on.map(|on| (on, Instant::now()));
        }
    }
    /// How the connection stands, in one word and by its parts.
    pub fn connection(&self, paused: bool, syncing: bool, errors: bool, waiting: bool) -> Value {
        let session = self.state();
        let link = lock(&self.live).link;
        let view = View {
            signed_in: !matches!(session, "not-signed-in" | "logged-out"), needs_sign_in: matches!(session, "expired" | "revalidate"), checking: link == Link::Unknown && self.cloud.is_some(), online: link == Link::Online,
            paused, syncing, errors, waiting,
        };
        let h = lock(&self.health);
        json!({ "state": health::state(&view, &h), "parts": h.parts(), "internet": h.internet.map(|(on, _)| on) })
    }

    pub fn is_online(&self) -> bool {
        lock(&self.live).link == Link::Online
    }

    pub fn synchronized(&self, account: Uuid) {
        if let Err(e) = lock(&self.registry).update(account, |p| p.last_synchronized = Some(now())) {
            log::warn!("{}", e.message);
        }
    }

    /// A request as the person `account` stands for. A token that is refused although it should still be good is renewed,
    /// once. Nothing is sent once another account is in use.
    pub fn ask<T>(&self, account: Uuid, f: impl Fn(&Cloud, &Secret) -> Result<T>) -> Result<T> {
        self.ask_of(Part::Database, account, f)
    }
    pub fn ask_of<T>(&self, part: Part, account: Uuid, f: impl Fn(&Cloud, &Secret) -> Result<T>) -> Result<T> {
        let mut again = true;
        loop {
            let token = self.access()?;
            if self.workspace().0 != Some(account) {
                return Err(Failure::new("signed_out", "Sign in first."));
            }
            match f(self.cloud()?, &token) {
                Err(e) if again && (e.status == Some(401) || e.code == "PGRST301" || e.code == "42501") => {
                    again = false;
                    lock(&self.live).access = None;
                }
                out => {
                    self.note_part(part, &out);
                    if part != Part::Notices && out.as_ref().is_err_and(|e| e.code == "network") && lock(&self.live).link == Link::Online {
                        // The next look at the session says when the connection is back.
                        lock(&self.live).link = Link::Offline;
                    }
                    return out;
                }
            }
        }
    }

    /// `account` is the one the asking window belongs to; its list is never filled from another account.
    pub fn projects(&self, account: Option<Uuid>) -> Result<Value> {
        let token = self.access()?;
        if account.is_none() || account != self.workspace().0 {
            return Err(Failure::new("signed_out", "Sign in first."));
        }
        self.cloud()?.projects(&token)
    }
}

fn ended() -> Failure {
    Failure::new("session_expired", "Your session has ended. Please sign in again.")
}

fn address(email: &str) -> Result<String> {
    let e = email.trim().to_lowercase();
    let ok = e.len() <= 254 && !e.chars().any(|c| c.is_whitespace() || c.is_control()) && e.split_once('@').is_some_and(|(a, b)| !a.is_empty() && b.contains('.') && !b.contains('@'));
    ok.then_some(e).ok_or_else(|| Failure::new("invalid_email", "That doesn't look like an email address."))
}

/// The whole of signing in against the test copy of the website's database (scripts/e2e/mock-supabase.cjs: the real
/// migrations and Row Level Security, with stand-ins for Google and email). Run by desktop/test-accounts.mjs.
#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::NewProject;

    struct Server(String);
    impl Server {
        fn ask(&self, path: &str, body: Value) -> Value {
            ureq::post(format!("{}{path}", self.0)).send_json(body).unwrap().body_mut().read_json().unwrap()
        }
        fn sql(&self, sql: &str) -> Value {
            self.ask("/__test/sql", json!({ "sql": sql }))
        }
        /// The code in the last email to an address.
        fn code(&self, to: &str) -> String {
            let mails = self.ask("/__test/emails", json!({}));
            let last = mails.as_array().unwrap().iter().rev().find(|m| m["to"] == to && m["kind"] == "otp").unwrap().clone();
            last["code"].as_str().unwrap().into()
        }
        fn session(&self, root: &Path) -> Session {
            Session::open(root, "in.semitree.chiplab.test", Cloud::new(&self.0, "test-anon-key")).unwrap()
        }
    }
    fn google(s: &Session) -> Result<Tokens> {
        s.google(|page| {
            let page = page.to_string();
            std::thread::spawn(move || ureq::get(page).call().map(|_| ()));
        })
    }
    fn state(s: &Session) -> String {
        s.state().into()
    }
    fn project(name: &str) -> NewProject {
        serde_json::from_value(json!({ "name": name, "language": "verilog", "files": { "a.v": "module a; endmodule" } })).unwrap()
    }
    const GOOGLE: &str = "google.learner@example.test";

    #[test]
    fn signing_in_and_out_with_the_websites_accounts() {
        let Ok(url) = std::env::var("SEMITREE_TEST_SUPABASE_URL") else { return eprintln!("skipped: run desktop/test-accounts.mjs") };
        let server = Server(url);
        let dir = tempfile::tempdir().unwrap();
        let s = server.session(dir.path());
        assert_eq!(state(&s), "not-signed-in");
        assert!(s.projects(None).is_err() && !s.check(true));

        // 1. A new account through Google: one user, one profile, made by the website's own trigger.
        let (a, a_store) = s.adopt(google(&s).unwrap()).unwrap().unwrap();
        let count = |table: &str| server.sql(&format!("select count(*)::int as n from {table}"))[0]["n"].as_i64().unwrap();
        assert_eq!((state(&s).as_str(), count("auth.users"), count("public.profiles"), count("public.chip_lab_profiles")), ("online", 1, 1, 1));
        let user = server.sql(&format!("select id from auth.users where email = '{GOOGLE}'"))[0]["id"].clone();
        assert_eq!(s.status()["account"]["name"], "Gita Learner");
        a_store.create(project("A's own")).unwrap();

        // 2. and 3. The same person again, through Google and through an email code: the same user and folder.
        assert!(s.adopt(google(&s).unwrap()).unwrap().is_none());
        s.send_code(GOOGLE, false).unwrap();
        assert_eq!(s.send_code(GOOGLE, false).unwrap_err().code, "over_email_send_rate_limit", "a second code at once");
        assert!(s.adopt(s.verify_code(GOOGLE, &server.code(GOOGLE)).unwrap()).unwrap().is_none());
        assert_eq!((count("auth.users"), &lock(&s.registry).active().unwrap().user_id), (1, &user.as_str().unwrap().to_owned()));

        // An address without an account is refused, and made into one only when asked.
        let other = "other@example.test";
        assert_eq!(s.send_code(other, false).unwrap_err().code, "otp_disabled");
        assert_eq!(count("auth.users"), 1);
        s.send_code(other, true).unwrap();
        assert_eq!(count("auth.users"), 2);

        // 4. Wrong codes, and no more than five of them.
        let right = server.code(other);
        let wrong = if right == "000000" { "111111" } else { "000000" };
        assert_eq!(s.verify_code(other, "12").err().unwrap().code, "invalid_code");
        assert_eq!(s.verify_code(other, wrong).err().unwrap().code, "otp_expired");
        lock(&s.codes).get_mut(other).unwrap().wrong = TRIES_PER_CODE;
        assert_eq!(s.verify_code(other, &right).err().unwrap().code, "too_many_tries");
        lock(&s.codes).clear();

        // 5. An old code.
        server.ask("/__test/age-codes", json!({}));
        assert_eq!(s.verify_code(other, &right).err().unwrap().code, "otp_expired");
        assert_eq!(state(&s), "online", "a failed sign-in leaves the open account alone");
        lock(&s.codes).clear();
        s.send_code(other, false).unwrap();

        // 13. The account's projects: its own, and nobody else's whatever is asked for.
        server.sql("insert into public.chip_lab_designs (user_id, client_id, name, kind, files) select id, 'c-' || left(email, 5), 'Cloud ' || email, 'hdl', '{}' from auth.users");
        let names = |s: &Session, id| s.projects(id).unwrap().as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        assert_eq!(names(&s, Some(a)), [format!("Cloud {GOOGLE}")]);
        assert!(s.projects(Some(Uuid::new_v4())).is_err() && s.projects(None).is_err());
        let theirs = server.sql(&format!("select id from public.chip_lab_designs where name = 'Cloud {other}'"))[0]["id"].as_str().unwrap().to_owned();
        let token = s.access().unwrap();
        let cloud = s.cloud.as_ref().unwrap();
        assert_eq!(cloud.get("/rest/v1/chip_lab_designs", &[("select", "id"), ("id", &format!("eq.{theirs}"))], &token).unwrap(), json!([]));
        assert!(cloud.get("/rest/v1/chip_lab_designs", &[("select", "id")], &Secret::new("not.a.token")).is_err());

        // 6. and 7. A restart brings the session back from the Keychain, with a new token each time.
        let old = lock(&s.live).refresh.clone().unwrap();
        let before = lock(&s.registry).active().unwrap().last_validated.clone();
        drop(s);
        let s = server.session(dir.path());
        assert_eq!((state(&s).as_str(), s.workspace().0), ("offline", Some(a)), "open before anything is asked");
        assert!(s.check(false));
        assert_eq!(state(&s), "online");
        assert_ne!(lock(&s.live).refresh.as_ref().unwrap().expose(), old.expose());
        assert!(lock(&s.registry).active().unwrap().last_validated > before);
        lock(&s.live).access.as_mut().unwrap().1 = 0;
        assert!(s.access().is_ok(), "renewed when it runs out");

        // 9. and 14. Another account: a folder of its own, and the first one's session is over here and at Supabase.
        let sessions = |s: &Session| s.keychain.get(&a.to_string()).unwrap().is_some();
        assert!(sessions(&s));
        let (first_access, _) = lock(&s.live).access.clone().unwrap();
        let (b, b_store) = s.adopt(s.verify_code(other, &server.code(other)).unwrap()).unwrap().unwrap();
        assert!(b != a && !sessions(&s) && b_store.list(false).unwrap().is_empty());
        assert!(is_session_over(&s.cloud.as_ref().unwrap().user(&first_access).err().unwrap()));
        assert_eq!(names(&s, Some(b)), [format!("Cloud {other}")]);
        assert!(s.projects(Some(a)).is_err(), "a window of the first account");
        assert_eq!(s.status()["others"][0]["projects"], 1);

        // Taking the first account's place in the list of accounts is not enough to be it.
        lock(&s.registry).activate(Some(a)).unwrap();
        drop(s);
        let s = server.session(dir.path());
        s.check(false);
        assert_eq!(state(&s), "expired");
        assert_eq!(s.projects(Some(a)).unwrap_err().code, "session_expired");

        // Ended elsewhere ("sign out everywhere"): noticed at the next check, and the projects stay.
        s.adopt(google(&s).unwrap()).unwrap();
        server.ask("/__test/expire-sessions", json!({}));
        assert!(s.check(true));
        assert_eq!((state(&s).as_str(), sessions(&s), s.workspace().0), ("expired", false, Some(a)));
        assert_eq!(a_store.list(false).unwrap().len(), 1);

        // 8. Signing out: the session is gone, the projects are kept, and signing in again opens them.
        s.adopt(google(&s).unwrap()).unwrap();
        let (access, _) = lock(&s.live).access.clone().unwrap();
        assert!(s.sign_out().unwrap().list(false).unwrap().is_empty());
        assert_eq!((state(&s).as_str(), sessions(&s), s.workspace().0), ("logged-out", false, None));
        assert!(is_session_over(&s.cloud.as_ref().unwrap().user(&access).err().unwrap()));
        assert!(s.status()["note"].is_null());
        assert_eq!(s.adopt(google(&s).unwrap()).unwrap().unwrap().1.list(false).unwrap()[0]["name"], "A's own");

        // Deleting needs the address typed, and leaves the other account alone.
        assert!(s.confirm_removal(a, "yes").is_err() && s.remove(a).is_err());
        s.sign_out().unwrap();
        s.confirm_removal(a, GOOGLE).unwrap();
        s.remove(a).unwrap();
        assert!(!dir.path().join("accounts").join(a.to_string()).exists() && dir.path().join("accounts").join(b.to_string()).exists());
        assert_eq!(count("public.chip_lab_designs"), 2, "nothing in the cloud is deleted");
    }

    #[test]
    fn without_a_connection_the_projects_stay_and_the_session_waits() {
        let dir = tempfile::tempdir().unwrap();
        // A port that nothing listens on.
        let gone = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        let open = || Session::open(dir.path(), "in.semitree.chiplab.offline-test", Cloud::new(&format!("http://{gone}"), "k")).unwrap();
        let s = open();
        assert!(s.send_code("a@example.test", false).unwrap_err().is_network());
        let user = super::super::cloud::User { id: Uuid::new_v4().to_string(), email: Some("a@example.test".into()) };
        let p = lock(&s.registry).signed_in("127.0.0.1", &user).unwrap();
        lock(&s.registry).activate(Some(p.id)).unwrap();
        s.keychain.set(&p.id.to_string(), &Secret::new("kept")).unwrap();
        let s = open();
        assert!(s.check(false));
        assert_eq!((state(&s).as_str(), s.workspace().0), ("offline", Some(p.id)));
        assert_eq!(s.keychain.get(&p.id.to_string()).unwrap().unwrap().expose(), "kept", "a failed request ends nothing");
        lock(&s.registry).update(p.id, |p| p.last_validated = "2020-01-01T00:00:00.000Z".into()).unwrap();
        assert_eq!(state(&s), "revalidate");
        s.sign_out().unwrap();
        assert_eq!(state(&s), "logged-out");
        assert!(s.status()["note"].as_str().unwrap().contains("couldn't be reached"));
        assert!(s.keychain.get(&p.id.to_string()).unwrap().is_none());
    }

    #[test]
    fn a_build_without_an_address_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let s = Session::open(dir.path(), "in.semitree.chiplab.none-test", None).unwrap();
        assert_eq!(s.send_code("a@example.test", false).unwrap_err().code, "not_configured");
        assert_eq!(s.status()["available"], false);
    }

    #[test]
    fn addresses_are_checked() {
        assert_eq!(address(" A@Example.test ").unwrap(), "a@example.test");
        for bad in ["", "a", "a@b", "@b.c", "a b@c.d", "a@b@c.d"] {
            assert!(address(bad).is_err(), "{bad}");
        }
    }
}
