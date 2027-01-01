//! Mac proof: a window, and one command. The web view gets no file, shell or network access.

/// Prints the result of the checks. With SEMITREE_PROOF_REPORT set (automated runs), it is also written to that file
/// and the app quits, with an error code if a check failed.
#[tauri::command]
fn proof_report(app: tauri::AppHandle, report: serde_json::Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?;
    println!("{text}");
    if let Some(path) = std::env::var_os("SEMITREE_PROOF_REPORT") {
        std::fs::write(path, text).map_err(|e| e.to_string())?;
        app.exit(i32::from(report["passed"] != report["total"]));
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![proof_report])
        .run(tauri::generate_context!())
        .expect("the app couldn't start");
}
