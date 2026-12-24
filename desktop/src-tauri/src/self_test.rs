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

/// What the page script may ask of the test: press a menu item, drop the test folder, or finish.
#[tauri::command]
pub fn self_test_report(app: AppHandle, window: WebviewWindow, action: String, value: Value) -> Result<Value, String> {
    match action.as_str() {
        "phase" => return Ok(json!(setting("SEMITREE_SELF_TEST").unwrap_or_default())),
        "menu" => menu::run(&app, value.as_str().unwrap_or_default()),
        "drop" => {
            let folder = PathBuf::from(setting("SEMITREE_SELF_TEST_FOLDER").ok_or("no folder")?);
            app.state::<AppState>().pending().dropped.insert(window.label().into(), vec![folder]);
            windows::tell(&window, "dropped");
        }
        "new-window" => drop(windows::open(&app).map_err(|e| e.to_string())?),
        "close-others" => app.webview_windows().into_values().filter(|w| w.label() != window.label()).for_each(|w| drop(w.close())),
        "windows" => return Ok(json!(app.webview_windows().len())),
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
        std::thread::sleep(Duration::from_secs(150));
        log::error!("the self-test took too long");
        app.exit(3);
    });
}
