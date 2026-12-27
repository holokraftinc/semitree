//! Drives the real app the way a person would and writes what happened. Only in builds with the `self-test` feature
//! (desktop/test-app.sh), never in a build people get.
use crate::{commands::AppState, menu, windows};
use serde_json::{json, Value};
use std::{path::PathBuf, time::Duration};
use tauri::{AppHandle, Manager, WebviewWindow};

/// Runs on every page of the app; it keeps its place in sessionStorage. Read when a window opens, so a change to it needs
/// no new build.
pub fn script() -> String {
    setting("SEMITREE_SELF_TEST_SCRIPT").and_then(|p| std::fs::read_to_string(p).ok()).expect("SEMITREE_SELF_TEST_SCRIPT names the driver")
}

fn setting(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.is_empty())
}

/// Stands in for the Save dialog: a place in the test's own folder.
pub fn save_to(name: &str) -> Option<PathBuf> {
    let dir = PathBuf::from(setting("SEMITREE_SELF_TEST_OUT")?);
    if name == "clones" { Some(dir) } else { Some(dir.join(format!("{name}.zip"))) }
}

/// Stands in for the Open dialog: the folder that the test wrote down.
pub fn chosen() -> Option<PathBuf> {
    std::fs::read_to_string(PathBuf::from(setting("SEMITREE_SELF_TEST_OUT")?).join("choose")).ok().map(PathBuf::from)
}

/// Stands in for the person's browser: follows the sign-in page's redirects back to the app. False without a test account.
pub fn browse(url: &tauri::Url) -> bool {
    if url.host_str() != Some("127.0.0.1") {
        return false;
    }
    let url = url.to_string();
    std::thread::spawn(move || ureq::get(url).call().map(|_| ()));
    true
}

/// The script's place and results. Here and not in a page, because signing in opens a new window.
static KEPT: std::sync::Mutex<Value> = std::sync::Mutex::new(Value::Null);
static SAID: std::sync::Mutex<Value> = std::sync::Mutex::new(Value::Null);

/// What the page script may ask of the test: press a menu item, drop the test folder, or finish.
#[tauri::command(async)]
pub fn self_test_report(app: AppHandle, window: WebviewWindow, action: String, value: Value) -> Result<Value, String> {
    match action.as_str() {
        "phase" => return Ok(json!(setting("SEMITREE_SELF_TEST").unwrap_or_default())),
        "menu" => menu::run(&app, value.as_str().unwrap_or_default()),
        "drop" => {
            // A name inside the test's folder, the folder itself, or a whole path.
            let folder = PathBuf::from(setting("SEMITREE_SELF_TEST_FOLDER").ok_or("no folder")?).join(value.as_str().unwrap_or_default());
            app.state::<AppState>().pending().dropped.insert(window.label().into(), vec![folder]);
            windows::tell(&window, "dropped");
        }
        "new-window" => drop(windows::open(&app).map_err(|e| e.to_string())?),
        "close-others" => windows::pages(&app).into_values().filter(|w| w.label() != window.label()).for_each(|w| drop(w.close())),
        "windows" => return Ok(json!(windows::pages(&app).len())),
        // The execution manager: ends the busy engine's process, or runs a line of the test in an engine's page.
        "lose-engine" => *crate::engine::LOSE.lock().unwrap_or_else(|e| e.into_inner()) = value.as_str().map(str::to_owned),
        "crash-engine" => return Ok(json!(crate::engine::crash(&app))),
        "in-engine" => {
            let engine = crate::engine::any(&app).ok_or("no engine")?;
            engine.eval(value.as_str().unwrap_or_default()).map_err(|e| e.to_string())?;
        }
        // What such a line found out, for the page that asked.
        "engine-says" => *SAID.lock().unwrap_or_else(|e| e.into_inner()) = value,
        "engine-said" => return Ok(SAID.lock().unwrap_or_else(|e| e.into_inner()).take()),
        "keep" => *KEPT.lock().unwrap_or_else(|e| e.into_inner()) = value,
        "recall" => return Ok(KEPT.lock().unwrap_or_else(|e| e.into_inner()).clone()),
        // desktop/test-accounts.mjs takes the test copy of Semitree off the network and back.
        "network" => std::fs::write(setting("SEMITREE_TEST_NETWORK").ok_or("no network file")?, value.as_str().unwrap_or_default()).map_err(|e| e.to_string())?,
        "server" => {
            let url = format!("{}{}", setting("SEMITREE_TEST_SERVER_URL").or_else(|| setting("SEMITREE_TEST_SUPABASE_URL")).ok_or("no server")?, value["path"].as_str().unwrap_or_default());
            return ureq::post(url).send_json(&value["body"]).and_then(|mut r| r.body_mut().read_json()).map_err(|e| e.to_string());
        }
        "title" => return Ok(json!(window.title().map_err(|e| e.to_string())?)),
        "done" => {
            let path = setting("SEMITREE_SELF_TEST_REPORT").ok_or("no report path")?;
            std::fs::write(path, serde_json::to_string_pretty(&value).unwrap_or_default()).map_err(|e| e.to_string())?;
            // The same way out as the Quit item, so the script's last typing must be kept by it.
            windows::quit(&app);
        }
        _ => return Err("unknown".into()),
    }
    Ok(Value::Null)
}

/// Ends a run that hangs, with an error code.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(setting("SEMITREE_SELF_TEST_SECONDS").and_then(|s| s.parse().ok()).unwrap_or(150)));
        log::error!("the self-test took too long");
        app.exit(3);
    });
}
