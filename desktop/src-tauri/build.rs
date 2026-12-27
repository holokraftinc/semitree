/// The commands a page may be allowed to call. A command missing here or in capabilities/main.json is refused.
const COMMANDS: &[&str] = &[
    "list_projects", "get_project", "project_revision", "create_project", "save_project", "rename_project", "duplicate_project", "trash_project",
    "purge_project", "list_versions", "get_version", "restore_version", "put_run_file", "record_run", "list_runs", "get_run", "run_assertions",
    "run_coverage", "read_run_file", "delete_run", "open_folder", "open_files", "open_dropped", "save_file", "show_project",
    "show_logs", "app_info", "project_open", "close_ready", "account_status",
    "sign_in_google", "cancel_sign_in", "send_code", "verify_code", "check_session", "sign_out", "remove_account", "move_projects_here", "cloud_projects", "cloud_projects_kept",
    "mark_project", "save_tabs", "recent_files", "project_activity", "records_status", "back_up_records", "show_backups", "project_trouble", "locate_folder", "other_files", "read_other_file", "peek_dropped", "forget_dropped", "choose_import", "plan_import", "run_import", "job_progress", "stop_job", "export_project",
    "git_status", "git_init", "git_diff", "git_commit_diff", "git_stage", "git_identity", "git_commit", "git_log", "git_branches", "git_create_branch", "git_switch", "git_merge", "git_cancel_merge", "git_set_remote", "git_sync", "git_clone", "git_sign_in", "git_sign_out",
    "read_wave_file", "engine_start", "engine_post", "engine_end", "engine_jobs", "engine_ready", "engine_reply", "engine_failed", "offline_check",
    "sync_status", "sync_link", "sync_pause", "sync_now", "sync_resolve", "sync_put_back", "sync_conflict", "sync_copy_here", "sync_runs", "project_files_at",
    "sync_overview", "sync_pause_all", "sync_all", "sync_undecide", "sync_retry", "sync_deletions", "sync_restore_deleted", "storage_remove_copy", "storage_report", "storage_keep_offline", "storage_remove_artifacts", "storage_clear_caches", "storage_only_here",
    "update_status", "update_check", "update_download", "update_automatic", "update_note_read", "update_install", "diagnostics_preview", "diagnostics_save", "run_history", "send_run", "set_storage_rule", "close_window",
    "self_test_report",
];

fn main() {
    for name in ["SUPABASE_URL", "SUPABASE_ANON_KEY", "CHANNEL", "BUILD", "UPDATER_PUBKEY"] {
        println!("cargo:rerun-if-env-changed=SEMITREE_{name}");
    }
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).expect("the build script failed");
}
