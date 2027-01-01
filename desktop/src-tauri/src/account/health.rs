//! What is known about the connection. A Mac that says it has Wi-Fi may still reach nothing, and the internet may be fine
//! while Semitree isn't, so this goes by what the services themselves last answered.
use serde::Serialize;
use std::{collections::BTreeMap, time::Instant};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Part {
    /// Sign-in and sessions.
    Auth,
    /// Projects and their revisions.
    Database,
    /// Large files.
    Storage,
    /// Live notices. Only a convenience, so trouble there is no trouble of synchronization.
    Notices,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Found {
    Fine,
    /// It answered that something is wrong on its side.
    Trouble,
    /// No answer.
    Unreachable,
}
impl Found {
    pub fn of<T>(r: &super::Result<T>) -> Self {
        match r {
            Err(e) if e.status.is_some_and(|s| s >= 500) => Self::Trouble,
            Err(e) if e.code == "network" => Self::Unreachable,
            _ => Self::Fine,
        }
    }
}

#[derive(Default)]
pub struct Health {
    parts: BTreeMap<Part, Found>,
    /// Whether anything outside Semitree's service could be reached, asked only when the service couldn't.
    pub internet: Option<(bool, Instant)>,
}
impl Health {
    pub fn note(&mut self, part: Part, found: Found) {
        if found != Found::Unreachable {
            // There is a connection again. What the others say is only known when they are asked.
            self.parts.retain(|_, f| *f != Found::Unreachable);
        }
        self.parts.insert(part, found);
        if found != Found::Unreachable && part != Part::Notices {
            self.internet = Some((true, Instant::now()));
        }
    }
    pub fn parts(&self) -> &BTreeMap<Part, Found> {
        &self.parts
    }
    fn is(&self, found: Found) -> bool {
        self.parts.iter().any(|(p, f)| *p != Part::Notices && *f == found)
    }
}

/// What the state is made from.
#[derive(Clone, Copy, Default)]
pub struct View {
    pub signed_in: bool,
    /// The session has ended, or is too old to trust without asking.
    pub needs_sign_in: bool,
    /// Nothing was asked yet since the start.
    pub checking: bool,
    pub online: bool,
    pub paused: bool,
    pub syncing: bool,
    /// Projects with an error.
    pub errors: bool,
    /// Changes that wait to be sent.
    pub waiting: bool,
}

/// One word for all of it.
pub fn state(v: &View, h: &Health) -> &'static str {
    let internet = h.internet.map(|(on, _)| on);
    let service = if h.is(Found::Unreachable) { internet == Some(true) } else { h.is(Found::Trouble) };
    match () {
        () if !v.signed_in => "local",
        () if v.needs_sign_in => "sign-in",
        () if v.checking => "connecting",
        () if service => "service",
        () if !v.online && v.waiting => "local-work",
        () if !v.online => "offline",
        () if v.paused => "paused",
        () if v.syncing => "syncing",
        () if v.errors => "error",
        () => "online",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_what_is_wrong_and_not_only_whether_there_is_a_network() {
        let on = View { signed_in: true, online: true, ..View::default() };
        let off = View { online: false, ..on };
        let with = |internet: Option<bool>, parts: &[(Part, Found)]| {
            let mut h = Health::default();
            for (p, f) in parts {
                h.note(*p, *f);
            }
            h.internet = internet.map(|i| (i, Instant::now()));
            h
        };
        let fine = with(Some(true), &[(Part::Auth, Found::Fine), (Part::Database, Found::Fine)]);
        for (view, health, want) in [
            (View::default(), &fine, "local"),
            (View { needs_sign_in: true, ..off }, &fine, "sign-in"),
            (View { checking: true, ..off }, &Health::default(), "connecting"),
            (off, &with(Some(false), &[(Part::Auth, Found::Unreachable)]), "offline"),
            (View { waiting: true, ..off }, &with(Some(false), &[(Part::Auth, Found::Unreachable)]), "local-work"),
            // The internet is there, and the service isn't.
            (off, &with(Some(true), &[(Part::Auth, Found::Unreachable)]), "service"),
            (on, &with(Some(true), &[(Part::Auth, Found::Fine), (Part::Database, Found::Trouble)]), "service"),
            (on, &with(Some(true), &[(Part::Storage, Found::Trouble)]), "service"),
            // Notices are only a convenience.
            (on, &with(Some(true), &[(Part::Notices, Found::Unreachable)]), "online"),
            (View { paused: true, syncing: true, ..on }, &fine, "paused"),
            (View { syncing: true, errors: true, ..on }, &fine, "syncing"),
            (View { errors: true, ..on }, &fine, "error"),
            (View { waiting: true, ..on }, &fine, "online"),
        ] {
            assert_eq!(state(&view, health), want);
        }
    }
}
