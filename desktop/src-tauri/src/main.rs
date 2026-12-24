//! Semitree Chip Lab for macOS. The pages are the website's Chip Lab, bundled in the app; this side keeps projects on the
//! Mac (store.rs, folder.rs) and gives them windows, menus and file dialogs. See docs/CHIP_LAB_MAC_APP.md.
mod account;
mod commands;
mod folder;
mod menu;
#[cfg(feature = "self-test")]
mod self_test;
mod store;
mod windows;

use std::{sync::Mutex, time::Duration};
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

fn main() {
    let log = tauri_plugin_log::Builder::new()
        .level(log::LevelFilter::Info)
        // Requests are never logged, whatever the level above.
        .level_for("ureq", log::LevelFilter::Off)
        .level_for("ureq_proto", log::LevelFilter::Off)
        .max_file_size(1_000_000)
        .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
        .build();
    let builder = tauri::Builder::default()
        .plugin(log)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(windows::Windows::default())
        .menu(menu::build)
        .on_menu_event(menu::on_event)
        .on_window_event(windows::on_event)
        .setup(|app| {
            log::info!("Semitree Chip Lab {} started", app.package_info().version);
            let data = app.path().app_data_dir()?;
            let opened = account::Session::open(&data, &app.config().identifier, account::cloud::Cloud::from_build()).map_err(|e| e.message).and_then(|session| {
                let (account, folder) = session.workspace();
                Ok((session, commands::Workspace { store: store::Store::open(&folder)?, account }))
            });
            match opened {
                Ok((session, workspace)) => {
                    app.manage(session);
                    app.manage(commands::AppState { workspace: Mutex::new(workspace), pending: Mutex::default() });
                    windows::open(app.handle())?;
                    watch_session(app.handle().clone());
                    #[cfg(feature = "self-test")]
                    self_test::start(app.handle());
                }
                Err(message) => {
                    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
                    log::error!("{message}");
                    let handle = app.handle().clone();
                    app.dialog().message(message).title("Semitree Chip Lab can't open its projects").kind(MessageDialogKind::Error).show(move |_| handle.exit(1));
                }
            }
            Ok(())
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
        commands::take_archive,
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
        commands::show_project,
        commands::show_logs,
        commands::app_info,
        commands::project_open,
        commands::close_ready,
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
        RunEvent::Exit => log::info!("Semitree Chip Lab ended"),
        _ => {}
    });
}
