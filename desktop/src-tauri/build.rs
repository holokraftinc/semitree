/// The commands a page may be allowed to call. A command missing here or in capabilities/main.json is refused.
const COMMANDS: &[&str] = &[
    "list_projects", "get_project", "project_revision", "create_project", "save_project", "rename_project", "duplicate_project", "trash_project",
    "purge_project", "list_versions", "get_version", "restore_version", "put_run_file", "record_run", "list_runs", "get_run", "run_assertions",
    "run_coverage", "read_run_file", "delete_run", "open_folder", "open_files", "open_dropped", "take_archive", "save_file", "show_project",
    "show_logs", "app_info", "project_open", "close_ready", "self_test_report",
];

fn main() {
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).expect("the build script failed");
}
