//! Semitree Chip Lab for macOS. The pages are the website's Chip Lab, bundled in the app; this side keeps projects on the
//! Mac (store.rs, folder.rs) and gives them windows, menus and file dialogs. See docs/CHIP_LAB_MAC_APP.md.
mod account;
mod bookmark;
mod commands;
mod db;
mod diagnostics;
mod engine;
mod folder;
mod git;
mod jobs;
mod library;
mod local;
mod menu;
mod offline;
mod process;
mod release;
mod schema;
#[cfg(feature = "self-test")]
mod self_test;
mod storage;
mod store;
mod sync;
mod transfer;
mod updates;
mod watch;
mod windows;

use std::{
    sync::{atomic::Ordering::Relaxed, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager, RunEvent};

/// Confirms the session after the start, renews it before it runs out, and notices when the internet is back.
fn watch_session(app: AppHandle) {
    std::thread::spawn(move || loop {
        if app.state::<account::Session>().check(false) {
            windows::tell_all(&app, "account");
        }
        std::thread::sleep(Duration::from_secs(if cfg!(feature = "self-test") { 1 } else { 15 }));
    });
}

/// Opens the records and the first window. If they were last used by a newer version, the person can go on with the copy from
/// before that update.
fn open_projects(app: &AppHandle) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let data = app.path().app_data_dir()?;
    let opened = account::Session::open(&data, &app.config().identifier, account::cloud::Cloud::from_build()).map_err(|e| e.message).and_then(|session| {
        let (account, folder) = session.workspace();
        Ok((session, commands::Workspace { store: store::Store::open(&folder)?, account }))
    });
    match opened {
        Ok((session, workspace)) => {
            app.manage(session);
            app.manage(commands::AppState { workspace: Mutex::new(workspace), pending: Mutex::default() });
            windows::open(app)?;
            watch_session(app.clone());
            watch::Watch::start(app);
            sync::Sync::start(app);
            updates::start(app);
            engine::watch(app.clone());
            offline::check_at_start(app.clone());
            #[cfg(feature = "self-test")]
            self_test::start(app);
        }
        Err(message) => {
            use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
            log::error!("{message}");
            let handle = app.clone();
            let dialog = app.dialog().message(&message).title("Semitree Chip Lab can't open its projects").kind(MessageDialogKind::Error);
            if !message.starts_with(db::NEWER) || db::GO_BACK.load(Relaxed) {
                dialog.show(move |_| handle.exit(1));
                return Ok(());
            }
            app.dialog()
                .message(format!("{} This is version {}.\n\nYou can quit and install the newer version again. Or go on with this version and the copy of the app's records made before the update: your project files stay as they are now, and the newer records are kept beside them.", db::NEWER, app.package_info().version))
                .title("Go back to an older version?")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom("Go On with This Version".into(), "Quit".into()))
                .show(move |yes| {
                    db::GO_BACK.store(yes, Relaxed);
                    if !yes || open_projects(&handle).is_err() {
                        handle.exit(1);
                    }
                });
        }
    }
    Ok(())
}

fn main() {
    let log = tauri_plugin_log::Builder::new()
        .level(log::LevelFilter::Info)
        // Requests are never logged, whatever the level above.
        .level_for("ureq", log::LevelFilter::Off)
        .level_for("ureq_proto", log::LevelFilter::Off)
        .level_for("reqwest", log::LevelFilter::Off)
        .max_file_size(1_000_000)
        .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
        .build();
    let builder = tauri::Builder::default()
        .plugin(log)
        .plugin(tauri_plugin_dialog::init())
        // Its own commands are given to no page (capabilities/main.json); only updates.rs uses it.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_window_state::Builder::default().with_filter(|label| !label.starts_with(engine::PREFIX)).build())
        .manage(windows::Windows::default())
        .manage(jobs::Jobs::default())
        .manage(engine::Engines::default())
        .manage(offline::Checked::default())
        .manage(Mutex::<transfer::Plans>::default())
        .manage(watch::Watch::default())
        .manage(sync::Sync::default())
        .manage(updates::Updates::default())
        .manage(diagnostics::Shown::default())
        .menu(menu::build)
        .on_menu_event(menu::on_event)
        .on_window_event(windows::on_event)
        .setup(|app| {
            log::info!("Semitree Chip Lab {} (build {}, {}) started on {}", app.package_info().version, release::BUILD, release::CHANNEL, release::system());
            open_projects(app.handle())
        });
    // An engine's process that ended is a failed run. A page's is loaded again: every keystroke is in its draft.
    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(|view| {
        if !engine::process_ended(view.app_handle(), view.label()) {
            log::warn!("the page of {} ended and is loaded again", view.label());
            let _ = view.reload();
        }
    });
    let builder = builder.invoke_handler(tauri::generate_handler![
        commands::list_projects,
        commands::get_project,
        commands::project_revision,
        commands::create_project,
        commands::save_project,
        commands::rename_project,
        commands::duplicate_project,
        commands::trash_project,
        commands::purge_project,
        commands::list_versions,
        commands::get_version,
        commands::restore_version,
        commands::put_run_file,
        commands::record_run,
        commands::list_runs,
        commands::get_run,
        commands::run_assertions,
        commands::run_coverage,
        commands::read_run_file,
        commands::delete_run,
        commands::open_folder,
        commands::open_files,
        commands::open_dropped,
        commands::save_file,
        commands::account_status,
        commands::sign_in_google,
        commands::cancel_sign_in,
        commands::send_code,
        commands::verify_code,
        commands::check_session,
        commands::sign_out,
        commands::remove_account,
        commands::move_projects_here,
        commands::cloud_projects,
        commands::cloud_projects_kept,
        commands::show_project,
        commands::show_logs,
        commands::app_info,
        commands::project_open,
        commands::close_ready,
        local::mark_project,
        local::save_tabs,
        local::recent_files,
        local::project_activity,
        local::records_status,
        local::back_up_records,
        local::show_backups,
        local::project_trouble,
        local::locate_folder,
        local::other_files,
        local::read_other_file,
        local::peek_dropped,
        local::forget_dropped,
        local::choose_import,
        local::plan_import,
        local::run_import,
        local::job_progress,
        local::stop_job,
        local::export_project,
        local::git_status,
        local::git_init,
        local::git_diff,
        local::git_commit_diff,
        local::git_stage,
        local::git_identity,
        local::git_commit,
        local::git_log,
        local::git_branches,
        local::git_create_branch,
        local::git_switch,
        local::git_merge,
        local::git_cancel_merge,
        local::git_set_remote,
        local::git_sync,
        local::git_clone,
        local::git_sign_in,
        local::git_sign_out,
        local::read_wave_file,
        engine::engine_start,
        engine::engine_post,
        engine::engine_end,
        engine::engine_jobs,
        engine::engine_ready,
        engine::engine_reply,
        engine::engine_failed,
        offline::offline_check,
        sync::service::sync_status,
        sync::service::sync_link,
        sync::service::sync_pause,
        sync::service::sync_now,
        sync::service::sync_resolve,
        sync::service::sync_put_back,
        sync::service::sync_conflict,
        sync::service::sync_copy_here,
        sync::service::sync_runs,
        sync::service::project_files_at,
        sync::service::sync_overview,
        sync::service::sync_pause_all,
        sync::service::sync_all,
        sync::service::sync_undecide,
        sync::service::sync_retry,
        sync::service::sync_deletions,
        sync::service::sync_restore_deleted,
        sync::service::storage_remove_copy,
        storage::storage_report,
        storage::storage_keep_offline,
        storage::storage_remove_artifacts,
        storage::storage_clear_caches,
        storage::storage_only_here,
        updates::update_status,
        updates::update_check,
        updates::update_download,
        updates::update_automatic,
        updates::update_note_read,
        updates::update_install,
        diagnostics::diagnostics_preview,
        diagnostics::diagnostics_save,
        sync::results::run_history,
        sync::results::send_run,
        sync::results::set_storage_rule,
        commands::close_window,
        #[cfg(feature = "self-test")]
        self_test::self_test_report,
    ]);
    let app = builder.build(tauri::generate_context!()).expect("the app couldn't start");
    app.run(|app, event| match event {
        // As Mac apps do: closing the last window leaves the app in the Dock, and a click there opens one again.
        RunEvent::ExitRequested { code: None, api, .. } if windows::is_changing(app) => api.prevent_exit(),
        RunEvent::ExitRequested { code: None, api, .. } if cfg!(target_os = "macos") && !windows::is_quitting(app) => api.prevent_exit(),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { has_visible_windows: false, .. } => {
            let _ = windows::open(app);
        }
        // A folder or file opened from Finder, on the Dock icon or with Open With. The page asks how to open a folder.
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => windows::opened(app, urls.iter().filter_map(|u| u.to_file_path().ok()).collect()),
        RunEvent::Exit => log::info!("Semitree Chip Lab ended"),
        _ => {}
    });
}
