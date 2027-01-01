//! The person's Semitree account in the Mac app. It is the website's account: the same Supabase project, the same user.
//! Everything that holds a token is on this side; the pages only ever learn who is signed in and how that stands.
//!
//! - cloud.rs: the requests to Supabase (sign-in, sessions, and reading as the signed-in person)
//! - callback.rs: brings a sign-in back from the person's browser
//! - health.rs: which of the services can be reached
//! - keychain.rs: where the session is kept between launches
//! - registry.rs: which accounts have projects on this Mac (no secrets)
//! - session.rs: the session's states, and signing in and out
mod callback;
pub mod cloud;
pub mod health;
pub mod keychain;
mod registry;
pub mod session;

pub use session::Session;

use serde::Serialize;

/// A value that must not be printed: it has no Debug or Display.
#[derive(Clone)]
pub struct Secret(String);
impl Secret {
    pub fn new(s: impl Into<String>) -> Self {
        Self(s.into())
    }
    /// For a request or the Keychain only.
    pub fn expose(&self) -> &str {
        &self.0
    }
}

/// Why something didn't work. The pages turn `code` into the website's own wording.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Failure {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
}
impl Failure {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.into(), message: message.into(), status: None }
    }
    fn unreachable() -> Self {
        Self::new("network", "Semitree couldn't be reached. Check your internet connection and try again.")
    }
    /// Nothing was learned about the session: no connection, or the service has trouble of its own.
    pub fn is_network(&self) -> bool {
        self.code == "network" || self.status.is_some_and(|s| s == 429 || s >= 500)
    }
}
impl From<String> for Failure {
    fn from(message: String) -> Self {
        Self::new("local", message)
    }
}

type Result<T> = std::result::Result<T, Failure>;

fn random(bytes: usize) -> Result<String> {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    let mut b = vec![0; bytes];
    getrandom::fill(&mut b).map_err(|_| Failure::new("local", "This Mac couldn't make a random number."))?;
    Ok(URL_SAFE_NO_PAD.encode(b))
}
