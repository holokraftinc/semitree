//! Updates of the app itself. Tauri's updater checks each package against the public key in this build and against the
//! version the package was signed for, so neither a changed package nor an older release under a newer number gets in.
//! Only this file talks to it: the pages can ask to look, to download and to install, and can name no address, file or
//! key. Nothing is installed until the person says so, and then only after every window has kept its work and the records
//! were copied. See docs/CHIP_LAB_MAC_RELEASE.md.
use crate::{commands::AppState, engine::Engines, release, windows};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Manager, State, Url};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

type Result<T> = std::result::Result<T, String>;

const LOOK_EVERY_HOURS: i64 = 24;
/// A download that brings nothing for this long has failed. One that goes on may take as long as it needs.
const STALLED: Duration = Duration::from_secs(if cfg!(feature = "self-test") { 4 } else { 60 });
/// Many times what the app takes. More than this isn't it.
const TOO_LARGE: u64 = 500_000_000;
const FIRST_LOOK: Duration = Duration::from_secs(if cfg!(feature = "self-test") { 2 } else { 20 });

/// Kept in updates.json next to the projects: whether to look by itself, and an installation that was begun.
#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
struct Kept {
    automatic: bool,
    checked_at: Option<String>,
    /// Written before the app is replaced, so the next start can say whether it worked: (from, to).
    installing: Option<(String, String)>,
}
impl Default for Kept {
    fn default() -> Self {
        Self { automatic: true, checked_at: None, installing: None }
    }
}

#[derive(Default)]
enum Stage {
    #[default]
    Idle,
    Checking,
    Current,
    /// The channel has no release yet.
    NoRelease,
    Available,
    Downloading {
        done: u64,
        total: Option<u64>,
    },
    /// Downloaded, and its signature is good.
    Ready(Vec<u8>),
    Installing,
}

#[derive(Default)]
struct Inner {
    stage: Stage,
    update: Option<Update>,
    /// Why the last thing that was tried didn't work.
    problem: Option<String>,
    /// What the last start found out about an installation.
    note: Option<String>,
}

#[derive(Default)]
pub struct Updates(Mutex<Inner>);
impl Updates {
    fn now(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn word(&self) -> &'static str {
        match self.now().stage {
            Stage::Idle => "idle",
            Stage::Checking => "checking",
            Stage::Current => "current",
            Stage::NoRelease => "no-release",
            Stage::Available => "available",
            Stage::Downloading { .. } => "downloading",
            Stage::Ready(_) => "ready",
            Stage::Installing => "installing",
        }
    }
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("updates.json"))
}
fn kept(app: &AppHandle) -> Kept {
    file(app).and_then(|f| fs::read(f).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}
fn keep(app: &AppHandle, change: impl FnOnce(&mut Kept)) -> Result<()> {
    let mut k = kept(app);
    change(&mut k);
    let to = file(app).ok_or("The app's folder isn't known.")?;
    let new = to.with_extension("new");
    fs::write(&new, serde_json::to_vec(&k).unwrap_or_default()).and_then(|()| fs::rename(&new, &to)).map_err(|e| format!("The settings of the updater couldn't be kept: {e}"))
}

/// The app's own bundle.
fn bundle() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    exe.ancestors().find(|p| p.extension().is_some_and(|e| e == "app")).map(Path::to_owned)
}

/// Why the app can't be replaced where it is, in the person's words. macOS runs an app that was never moved out of its
/// download from a read-only copy ("translocation"), and one opened inside the disk image is gone with the image.
fn obstacle(app: &Path) -> Option<&'static str> {
    let path = app.to_string_lossy();
    if path.contains("/AppTranslocation/") || path.starts_with("/Volumes/") {
        return Some("Chip Lab isn't in your Applications folder yet. Quit it, drag it from the disk image to Applications, and open it there. Then it can update itself.");
    }
    None
}

/// What went wrong, for people. The addresses are not named.
fn words(e: &Error) -> String {
    log::warn!("updates: {e}");
    match e {
        Error::Minisign(_) | Error::SignatureUtf8(_) | Error::Base64(_) | Error::MissingSignedVersion | Error::SignedVersionMismatch { .. } => {
            "The update wasn't signed by Semitree, or was changed on its way. It was thrown away, and nothing was installed.".into()
        }
        Error::Reqwest(_) | Error::Network(_) => "The update service couldn't be reached. Check your internet connection and try again.".into(),
        Error::TargetsNotFound(_) | Error::TargetNotFound(_) => format!("The newest version isn't available for {} yet.", if cfg!(target_arch = "aarch64") { "Macs with Apple silicon" } else { "Intel Macs" }),
        Error::Io(_) => format!("The update couldn't be written to the disk ({e}). Your projects are as they were."),
        _ => "The update couldn't be carried out. Your projects are as they were.".into(),
    }
}

fn updater(app: &AppHandle) -> Result<tauri_plugin_updater::Updater> {
    let (Some(key), Some(address)) = (release::updater_key(), release::updates_address()) else {
        return Err("This is a test build. It doesn't update itself.".into());
    };
    let address = Url::parse(&address).map_err(|e| e.to_string())?;
    app.updater_builder()
        .pubkey(key)
        .target(format!("{}-{}", if cfg!(target_os = "macos") { "darwin" } else { std::env::consts::OS }, std::env::consts::ARCH))
        .timeout(Duration::from_secs(30))
        .endpoints(vec![address])
        .and_then(|b| b.build())
        .map_err(|e| words(&e))
}

/// Asks the channel for its newest release.
async fn look(app: &AppHandle) {
    let state = app.state::<Updates>();
    {
        let mut s = state.now();
        if !matches!(s.stage, Stage::Idle | Stage::Current | Stage::NoRelease | Stage::Available) {
            return;
        }
        (s.stage, s.problem) = (Stage::Checking, None);
    }
    windows::tell_all(app, "updates");
    let found = match updater(app) {
        Ok(u) => u.check().await.map_err(|e| if matches!(e, Error::ReleaseNotFound) { None } else { Some(words(&e)) }),
        Err(e) => Err(Some(e)),
    };
    if !matches!(found, Err(Some(_))) {
        let _ = keep(app, |k| k.checked_at = Some(crate::store::now()));
    }
    {
        let mut s = state.now();
        (s.stage, s.update, s.problem) = match found {
            Ok(Some(u)) => {
                log::info!("version {} is available", u.version);
                (Stage::Available, Some(u), None)
            }
            Ok(None) => (Stage::Current, None, None),
            Err(None) => (Stage::NoRelease, None, None),
            Err(Some(e)) => (Stage::Idle, None, Some(e)),
        };
    }
    windows::tell_all(app, "updates");
}

async fn download(app: &AppHandle) {
    let state = app.state::<Updates>();
    let mut update = {
        let mut s = state.now();
        if !matches!(s.stage, Stage::Available) {
            return;
        }
        let Some(u) = s.update.clone() else { return };
        (s.stage, s.problem) = (Stage::Downloading { done: 0, total: None }, None);
        u
    };
    windows::tell_all(app, "updates");
    // The time given to the question "is there a newer one" would cut off every slow connection.
    update.timeout = None;
    let so_far = || if let Stage::Downloading { done, .. } = state.now().stage { done } else { 0 };
    let got = if update.download_url.scheme() == "https" || cfg!(feature = "self-test") {
        let mut last = 0;
        let getting = update.download(
            |more, of| {
                let mut s = state.now();
                if let Stage::Downloading { done, total } = &mut s.stage {
                    (*done, *total) = (*done + more as u64, of);
                    let now = *done / 2_000_000;
                    drop(s);
                    if now != last {
                        last = now;
                        windows::tell_all(app, "updates");
                    }
                }
            },
            || {},
        );
        let mut getting = std::pin::pin!(getting);
        let mut before = 0;
        loop {
            match tokio::time::timeout(STALLED, &mut getting).await {
                Ok(done) => break done.map_err(|e| words(&e)),
                Err(_) if so_far() == before => break Err("The download stopped partway. Check your internet connection and try again.".into()),
                Err(_) if so_far() > TOO_LARGE => break Err("What came is far too large to be Chip Lab, so it was thrown away.".into()),
                Err(_) => before = so_far(),
            }
        }
    } else {
        Err("The update's address isn't safe, so it wasn't downloaded.".into())
    };
    {
        let mut s = state.now();
        match got {
            Ok(bytes) => {
                log::info!("version {} was downloaded, and its signature is good", update.version);
                s.stage = Stage::Ready(bytes);
            }
            // Nothing is left of it: the next try starts anew.
            Err(e) => (s.stage, s.problem) = (Stage::Available, Some(e)),
        }
    }
    windows::tell_all(app, "updates");
}

/// Says what became of an installation, and looks for updates: soon after the start, and once a day.
pub fn start(app: &AppHandle) {
    let version = app.package_info().version.to_string();
    if let Some((from, to)) = kept(app).installing {
        let note = if version == to {
            format!("Chip Lab was updated from {from} to {to}.")
        } else {
            format!("The update to {to} didn't finish, so this is still version {version}. Your projects are as they were. You can try again, or download the installer.")
        };
        log::info!("{note}");
        app.state::<Updates>().now().note = Some(note);
        let _ = keep(app, |k| k.installing = None);
    }
    if release::updater_key().is_none() || release::updates_address().is_none() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(FIRST_LOOK);
        loop {
            let k = kept(&app);
            let due = k.checked_at.and_then(|t| chrono::DateTime::parse_from_rfc3339(&t).ok()).is_none_or(|t| (chrono::Utc::now() - t.to_utc()).num_hours().abs() >= LOOK_EVERY_HOURS);
            if k.automatic && (due || cfg!(feature = "self-test")) {
                tauri::async_runtime::block_on(look(&app));
            }
            std::thread::sleep(Duration::from_secs(3600));
        }
    });
}

// ---------------------------------------------------------------------------------------------------- the pages

#[tauri::command(async)]
pub fn update_status(app: AppHandle, updates: State<Updates>) -> Value {
    let k = kept(&app);
    let word = updates.word();
    let s = updates.now();
    let (done, total) = if let Stage::Downloading { done, total } = s.stage { (Some(done), total) } else { (None, None) };
    json!({
        "stage": word, "version": app.package_info().version.to_string(), "build": release::BUILD, "channel": release::CHANNEL,
        "on": release::updater_key().is_some() && release::updates_address().is_some(), "automatic": k.automatic, "checkedAt": k.checked_at,
        "latest": s.update.as_ref().map(|u| json!({ "version": u.version, "notes": u.body, "date": u.date.map(|d| d.to_string()) })),
        "done": done, "total": total, "problem": s.problem, "note": s.note, "obstacle": bundle().and_then(|b| obstacle(&b)), "page": release::DOWNLOAD_PAGE,
    })
}
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<()> {
    look(&app).await;
    Ok(())
}
#[tauri::command]
pub async fn update_download(app: AppHandle) -> Result<()> {
    download(&app).await;
    Ok(())
}
#[tauri::command(async)]
pub fn update_automatic(app: AppHandle, on: bool) -> Result<()> {
    keep(&app, |k| k.automatic = on)
}
#[tauri::command(async)]
pub fn update_note_read(updates: State<Updates>) {
    updates.now().note = None;
}

/// Installs the downloaded update: only when the person asks, never while an engine works. Every window keeps its work and
/// closes first; then the app is replaced and starts again. If that fails, the old one goes on.
#[tauri::command(async)]
pub fn update_install(app: AppHandle, updates: State<Updates>) -> Result<()> {
    if let Some(why) = bundle().and_then(|b| obstacle(&b)) {
        return Err(why.into());
    }
    if app.state::<Engines>().is_busy() {
        return Err("A compile, simulation or synthesis is running. Wait for it to end, or stop it, and then install the update.".into());
    }
    if updates.word() != "ready" {
        return Err("The update isn't downloaded yet.".into());
    }
    // Before anything is closed: a newer version may change the records' layout, and going back needs the old ones.
    app.state::<AppState>().workspace().store.back_up().map_err(|e| format!("The records couldn't be copied first, so nothing was installed. {e}"))?;
    let (update, bytes) = {
        let mut s = updates.now();
        let Some(update) = s.update.clone() else { return Err("There is no update to install.".into()) };
        match std::mem::replace(&mut s.stage, Stage::Installing) {
            Stage::Ready(bytes) => (update, bytes),
            other => {
                s.stage = other;
                return Err("The update isn't downloaded yet.".into());
            }
        }
    };
    let from = app.package_info().version.to_string();
    if let Err(e) = keep(&app, |k| k.installing = Some((from, update.version.clone()))) {
        updates.now().stage = Stage::Ready(bytes);
        return Err(e);
    }
    windows::when_all_closed(&app, move |app| {
        log::info!("installing version {}", update.version);
        match update.install(&bytes) {
            Ok(()) => {
                log::info!("version {} is in place", update.version);
                app.restart()
            }
            Err(e) => {
                let _ = keep(app, |k| k.installing = None);
                let state = app.state::<Updates>();
                let mut s = state.now();
                (s.stage, s.problem) = (Stage::Ready(bytes), Some(words(&e)));
            }
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_app_outside_applications_is_told_to_move() {
        assert!(obstacle(Path::new("/private/var/folders/x/AppTranslocation/1/d/Semitree Chip Lab.app")).is_some());
        assert!(obstacle(Path::new("/Volumes/Semitree Chip Lab/Semitree Chip Lab.app")).is_some());
        assert!(obstacle(Path::new("/Applications/Semitree Chip Lab.app")).is_none());
        assert!(obstacle(Path::new("/Users/a/Applications/Semitree Chip Lab.app")).is_none());
    }

    #[test]
    fn a_build_without_a_key_has_no_updates_and_is_a_test_build() {
        if option_env!("SEMITREE_UPDATER_PUBKEY").is_none() && option_env!("SEMITREE_CHANNEL").is_none() {
            assert_eq!((release::CHANNEL, release::updater_key(), release::updates_address()), ("test", None, None));
        }
        assert!(release::DOWNLOAD_PAGE.starts_with("https://semitree.in/"));
    }

    #[test]
    fn settings_from_a_damaged_file_are_the_usual_ones() {
        let k: Kept = serde_json::from_str("{}").unwrap();
        assert!(k.automatic && k.checked_at.is_none() && k.installing.is_none());
    }
}
