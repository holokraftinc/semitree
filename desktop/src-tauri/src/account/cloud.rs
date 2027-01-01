//! Requests to Semitree's Supabase project, over HTTPS, with the same public key the website uses. What a request may read
//! or change is decided by the database (Row Level Security) from the person's own token, never by an id sent from here.
use super::{random, Failure, Result, Secret};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tauri::Url;
use ureq::{
    http::{Response, StatusCode},
    tls::{RootCerts, TlsConfig},
    Agent, Body,
};

/// Where a sign-in link in an email leads if it is clicked instead of typing the code. The site's page explains that the
/// sign-in was started elsewhere; it can't be finished there, because only this app holds the verifier.
const EMAIL_LINK: &str = "https://semitree.in/account/callback/";

pub struct Cloud {
    base: Url,
    key: String,
    agent: Agent,
}

/// The most one answer may take: 4 MB of text (chip_lab_sync_download), written as JSON.
const MAX_ANSWER: u64 = 32 * 1024 * 1024;

/// Proof Key for Code Exchange: whoever sees the code in the browser can't use it without the verifier, which stays here.
pub struct Pkce {
    pub verifier: Secret,
    pub challenge: String,
}
impl Pkce {
    pub fn new() -> Result<Self> {
        let verifier = random(48)?;
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        Ok(Self { verifier: Secret::new(verifier), challenge })
    }
}

/// A session as Supabase gives it.
pub struct Tokens {
    pub access: Secret,
    pub refresh: Secret,
    /// Seconds since 1970, by this Mac's clock.
    pub expires_at: i64,
    pub user: User,
}

#[derive(Deserialize, Clone)]
pub struct User {
    pub id: String,
    #[serde(default)]
    pub email: Option<String>,
}

impl Cloud {
    /// The public address and key are put in when the app is built. None if this build has none.
    pub fn from_build() -> Option<Self> {
        #[cfg(feature = "self-test")]
        if let (Ok(url), Ok(key)) = (std::env::var("SEMITREE_TEST_SUPABASE_URL"), std::env::var("SEMITREE_TEST_SUPABASE_KEY")) {
            return Self::new(&url, &key);
        }
        Self::new(option_env!("SEMITREE_SUPABASE_URL")?, option_env!("SEMITREE_SUPABASE_ANON_KEY")?)
    }

    pub fn new(url: &str, key: &str) -> Option<Self> {
        let base = Url::parse(url.trim()).ok()?;
        let test = cfg!(any(test, feature = "self-test")) && base.host_str() == Some("127.0.0.1");
        if key.trim().is_empty() || (base.scheme() != "https" && !test) || is_privileged(key.trim()) {
            return None;
        }
        let agent = Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(20)))
            .timeout_connect(Some(Duration::from_secs(8)))
            .https_only(!test)
            .http_status_as_error(false)
            .max_redirects(0)
            // The Mac's own trusted certificates.
            .tls_config(TlsConfig::builder().root_certs(RootCerts::PlatformVerifier).build())
            .user_agent("SemitreeChipLab")
            .build()
            .into();
        Some(Self { base, key: key.trim().into(), agent })
    }

    /// Which Supabase project this is, so that an account of one is never taken for an account of another.
    pub fn project(&self) -> String {
        self.base.host_str().unwrap_or_default().to_owned()
    }

    fn url(&self, path: &str, query: &[(&str, &str)]) -> Url {
        let mut u = self.base.clone();
        u.set_path(path);
        if !query.is_empty() {
            u.query_pairs_mut().extend_pairs(query);
        }
        u
    }

    fn answer(sent: std::result::Result<Response<Body>, ureq::Error>) -> Result<Value> {
        // The error may name the address, never a token; it is still not logged.
        let mut r = sent.map_err(|_| Failure::unreachable())?;
        let status = r.status();
        let text = r.body_mut().with_config().limit(MAX_ANSWER).read_to_string().map_err(|_| Failure::unreachable())?;
        let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        if status.is_success() {
            return Ok(body);
        }
        let word = |names: &[&str]| names.iter().find_map(|n| body[*n].as_str()).unwrap_or_default().chars().take(200).collect::<String>();
        let code = word(&["error_code", "code", "error"]);
        Err(Failure { code: if code.is_empty() { "unknown".into() } else { code }, message: word(&["msg", "message", "error_description"]), status: Some(status.as_u16()) })
    }

    /// Calls a database function as the person. An answer { status: "error", code, message } is a failure with that code.
    pub fn rpc(&self, name: &str, args: &Value, token: &Secret) -> Result<Value> {
        let out = self.post(&format!("/rest/v1/rpc/{name}"), &[], Some(token), args.clone());
        match out {
            Ok(v) if v["status"] == "error" => Err(Failure::new(v["code"].as_str().unwrap_or("unknown"), v["message"].as_str().unwrap_or_default())),
            Err(e) if e.code == "PGRST202" => Err(Failure::new("unavailable", "Your Semitree account can't synchronize projects yet. They stay on this Mac.")),
            out => out,
        }
    }

    /// For the requests of an upload, which have headers of their own and take longer (sync/upload.rs).
    pub(crate) fn headers(&self, token: &Secret) -> [(&'static str, String); 2] {
        [("apikey", self.key.clone()), ("Authorization", format!("Bearer {}", token.expose()))]
    }
    pub(crate) fn agent(&self) -> &Agent {
        &self.agent
    }
    pub(crate) fn address(&self, path: &str) -> Url {
        self.url(path, &[])
    }

    fn post(&self, path: &str, query: &[(&str, &str)], token: Option<&Secret>, body: Value) -> Result<Value> {
        let bearer = format!("Bearer {}", token.map_or(self.key.as_str(), Secret::expose));
        Self::answer(self.agent.post(self.url(path, query).as_str()).header("apikey", &self.key).header("Authorization", &bearer).send_json(body))
    }

    pub(crate) fn get(&self, path: &str, query: &[(&str, &str)], token: &Secret) -> Result<Value> {
        let bearer = format!("Bearer {}", token.expose());
        Self::answer(self.agent.get(self.url(path, query).as_str()).header("apikey", &self.key).header("Authorization", &bearer).call())
    }

    fn tokens(v: Value) -> Result<Tokens> {
        let bad = || Failure::new("unknown", "Semitree's answer wasn't a session.");
        let text = |k: &str| v[k].as_str().filter(|s| !s.is_empty()).map(Secret::new).ok_or_else(bad);
        let user: User = serde_json::from_value(v["user"].clone()).map_err(|_| bad())?;
        uuid::Uuid::parse_str(&user.id).map_err(|_| bad())?;
        // From the lifetime, not the server's clock: this Mac's clock is the one it is compared with.
        let life = v["expires_in"].as_i64().unwrap_or(3600);
        Ok(Tokens { access: text("access_token")?, refresh: text("refresh_token")?, expires_at: chrono::Utc::now().timestamp() + life, user })
    }

    /// Whether anything outside this service can be reached: Semitree's own website, which another company hosts. Nothing
    /// about the person is sent. None in a test that names no other address.
    pub fn internet(&self) -> Option<bool> {
        let test = if cfg!(any(test, feature = "self-test")) { std::env::var("SEMITREE_TEST_INTERNET_URL").ok() } else { None };
        let to = match test {
            Some(t) => t,
            None if cfg!(any(test, feature = "self-test")) => return None,
            None => "https://semitree.in/".into(),
        };
        Some(self.agent.head(to).config().timeout_global(Some(Duration::from_secs(8))).build().call().is_ok())
    }

    // ------------------------------------------------------------------------------------------------ signing in

    /// The page to open in the person's browser. It holds nothing secret.
    pub fn google_page(&self, pkce: &Pkce, back_to: &str) -> Url {
        self.url(
            "/auth/v1/authorize",
            &[("provider", "google"), ("redirect_to", back_to), ("code_challenge", &pkce.challenge), ("code_challenge_method", "s256"), ("prompt", "select_account")],
        )
    }

    pub fn exchange(&self, code: &Secret, pkce: &Pkce) -> Result<Tokens> {
        let body = json!({ "auth_code": code.expose(), "code_verifier": pkce.verifier.expose() });
        self.post("/auth/v1/token", &[("grant_type", "pkce")], None, body).and_then(Self::tokens)
    }

    /// Asks Supabase to email a code. With `create` false, an address without an account is refused (otp_disabled).
    pub fn send_code(&self, email: &str, create: bool) -> Result<()> {
        let body = json!({ "email": email, "create_user": create, "data": {}, "code_challenge": Pkce::new()?.challenge, "code_challenge_method": "s256" });
        self.post("/auth/v1/otp", &[("redirect_to", EMAIL_LINK)], None, body).map(|_| ())
    }

    pub fn verify_code(&self, email: &str, code: &str) -> Result<Tokens> {
        self.post("/auth/v1/verify", &[], None, json!({ "email": email, "token": code, "type": "email" })).and_then(Self::tokens)
    }

    // ------------------------------------------------------------------------------------------------ the session

    pub fn refresh(&self, refresh: &Secret) -> Result<Tokens> {
        self.post("/auth/v1/token", &[("grant_type", "refresh_token")], None, json!({ "refresh_token": refresh.expose() })).and_then(Self::tokens)
    }

    /// Asks the auth server, which also notices a session that was ended elsewhere.
    pub fn user(&self, access: &Secret) -> Result<User> {
        serde_json::from_value(self.get("/auth/v1/user", &[], access)?).map_err(|_| Failure::new("unknown", "Semitree's answer wasn't an account."))
    }

    /// Ends this session only; the website and other Macs stay signed in.
    pub fn sign_out(&self, access: &Secret) -> Result<()> {
        self.post("/auth/v1/logout", &[("scope", "local")], Some(access), json!({})).map(|_| ())
    }

    // ------------------------------------------------------------------------------------------------ reading as the person

    /// The person's profile, or null. The same first step as the website's Chip Lab: it makes the account's Chip Lab
    /// profile if there is none yet.
    pub fn profile(&self, access: &Secret, user: &str) -> Result<Value> {
        self.post("/rest/v1/rpc/ensure_chip_lab_profile", &[], Some(access), json!({}))?;
        let rows = self.get("/rest/v1/profiles", &[("select", "first_name,last_name,username,user_type,onboarding_completed"), ("id", &format!("eq.{user}"))], access)?;
        Ok(rows.get(0).cloned().unwrap_or(Value::Null))
    }

    /// The projects kept in the account. No user is named: the database answers with the caller's own rows. Working copies for
    /// courses and examinations are only on the website.
    pub fn projects(&self, access: &Secret) -> Result<Value> {
        self.get(
            "/rest/v1/chip_lab_designs",
            &[("select", "id,name,language,revision,updated_at"), ("deleted_at", "is.null"), ("origin", "neq.assignment"), ("order", "updated_at.desc"), ("limit", "200")],
            access,
        )
    }
}

/// A service-role or secret key must never be in the app. A build given one by mistake has no sign-in at all.
fn is_privileged(key: &str) -> bool {
    if key.starts_with("sb_secret_") {
        return true;
    }
    let claims = key.split('.').nth(1).and_then(|p| URL_SAFE_NO_PAD.decode(p).ok()).and_then(|b| serde_json::from_slice::<Value>(&b).ok());
    claims.is_some_and(|c| c["role"].as_str().is_some_and(|r| r != "anon"))
}

/// True when the auth server's answer means that the session is over (the website's rule, src/lib/chip-lab/session.ts).
pub fn is_session_over(f: &Failure) -> bool {
    const CODES: [&str; 8] =
        ["session_not_found", "refresh_token_not_found", "refresh_token_already_used", "user_not_found", "user_banned", "bad_jwt", "session_expired", "invalid_grant"];
    CODES.contains(&f.code.as_str()) || f.status.is_some_and(|s| s == StatusCode::UNAUTHORIZED || s == StatusCode::FORBIDDEN)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_challenge_is_the_hash_of_its_verifier() {
        // RFC 7636, appendix B.
        let hash = URL_SAFE_NO_PAD.encode(Sha256::digest(b"dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"));
        assert_eq!(hash, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        let (a, b) = (Pkce::new().unwrap(), Pkce::new().unwrap());
        assert_eq!(a.verifier.expose().len(), 64);
        assert_ne!(a.verifier.expose(), b.verifier.expose());
    }

    #[test]
    fn privileged_keys_and_plain_http_are_refused() {
        let jwt = |role: &str| format!("x.{}.y", URL_SAFE_NO_PAD.encode(json!({ "role": role }).to_string()));
        assert!(Cloud::new("https://a.supabase.co", &jwt("anon")).is_some());
        assert!(Cloud::new("https://a.supabase.co", "sb_publishable_x").is_some());
        assert!(Cloud::new("https://a.supabase.co", &jwt("service_role")).is_none());
        assert!(Cloud::new("https://a.supabase.co", "sb_secret_x").is_none());
        assert!(Cloud::new("http://a.supabase.co", "k").is_none());
        assert!(Cloud::new("https://a.supabase.co", " ").is_none());
    }

    /// One read of the live project's public settings, as any visitor's browser could make: the address, the key and this
    /// Mac's trusted certificates work together. Only where the workflow gives them.
    #[test]
    fn the_live_project_answers() {
        let given = |n: &str| std::env::var(n).ok().filter(|v| !v.is_empty());
        let (Some(url), Some(key)) = (given("SEMITREE_LIVE_SUPABASE_URL"), given("SEMITREE_LIVE_SUPABASE_ANON_KEY")) else { return eprintln!("skipped: no live address") };
        let c = Cloud::new(&url, &key).expect("a public address and key");
        let s = c.get("/auth/v1/settings", &[], &Secret::new(key)).unwrap();
        println!("live sign-in: google {}, email {}, new accounts {}", s["external"]["google"], s["external"]["email"], s["disable_signup"] != true);
        assert!(s["external"]["google"] == true && s["external"]["email"] == true);
        assert!(is_session_over(&c.user(&Secret::new("not.a.token")).err().unwrap()));
    }

    #[test]
    fn the_browser_page_carries_the_challenge_and_not_the_verifier() {
        let c = Cloud::new("https://a.supabase.co", "k").unwrap();
        let p = Pkce::new().unwrap();
        let page = c.google_page(&p, "http://127.0.0.1:5000/callback/abc").to_string();
        assert!(page.contains(&p.challenge) && !page.contains(p.verifier.expose()));
        assert!(page.contains("redirect_to=http%3A%2F%2F127.0.0.1%3A5000%2Fcallback%2Fabc"), "{page}");
    }
}
