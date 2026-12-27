//! The menu bar. Each command is a word sent to the page in front (windows::tell) or handled here.
use crate::{release, windows};
use tauri::{
    menu::{AboutMetadata, Menu, MenuBuilder, MenuEvent, MenuItem, MenuItemBuilder, SubmenuBuilder},
    AppHandle, Manager, Wry,
};

/// Menu ids that are sent to the page as they are. `true` for those that need an open project.
const PAGE_COMMANDS: [(&str, &str, &str, bool); 38] = [
    ("settings", "Settings…", "Cmd+,", false),
    ("sign-in", "Semitree Account…", "", false),
    ("new-project", "New Project…", "Cmd+N", false),
    ("open-files", "Open File…", "Cmd+O", false),
    ("import-folder", "Import Folder…", "Shift+Cmd+I", false),
    ("import-zip", "Import ZIP…", "", false),
    ("clone", "Clone Git Repository…", "", false),
    ("open-folder", "Open Folder in Place…", "Shift+Cmd+O", false),
    ("save", "Save", "Cmd+S", true),
    ("export", "Export…", "Shift+Cmd+E", true),
    ("home", "Home", "Shift+Cmd+H", false),
    ("projects", "Projects", "Cmd+0", false),
    ("sync-centre", "Sync Centre", "Cmd+3", false),
    ("sync-all", "Sync Now", "Shift+Cmd+Y", false),
    ("rtl-studio", "RTL Studio", "Cmd+1", false),
    ("simulation-studio", "Simulation Studio", "Cmd+2", false),
    ("reload", "Check for Changes on Disk", "Cmd+R", true),
    ("git", "Git…", "Shift+Cmd+K", true),
    ("activity", "Files and Activity…", "", true),
    ("compile", "Compile", "Cmd+B", true),
    ("simulate", "Simulate", "Cmd+Enter", true),
    ("check-updates", "Check for Updates…", "", false),
    ("quick-open", "Quick Open…", "Cmd+P", false),
    ("find", "Find…", "Cmd+F", true),
    ("replace", "Find and Replace…", "Alt+Cmd+F", true),
    ("find-in-project", "Find in Project…", "Shift+Cmd+F", true),
    ("go-line", "Go to Line…", "Cmd+L", true),
    ("declaration", "Go to Declaration", "F12", true),
    ("next-problem", "Next Problem", "F8", true),
    ("next-tab", "Next File", "Shift+Cmd+]", true),
    ("prev-tab", "Previous File", "Shift+Cmd+[", true),
    ("close-tab", "Close File", "Cmd+W", false),
    ("runs", "Runs and Results…", "Cmd+4", true),
    ("project-settings", "Project Settings", "", true),
    ("help", "Chip Lab Help", "", false),
    ("report-problem", "Report a Problem…", "", false),
    ("licences", "Third-Party Licences", "", false),
    ("show-in-finder", "Show in Finder", "Shift+Cmd+R", true),
];

/// The items that are only on while the window in front has a project.
struct ProjectItems(Vec<MenuItem<Wry>>);

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let mut project_items = vec![];
    let mut item = |id: &str| -> tauri::Result<MenuItem<Wry>> {
        let (id, text, keys, project) = PAGE_COMMANDS.into_iter().find(|c| c.0 == id).expect("a listed command");
        let mut b = MenuItemBuilder::with_id(id, text).enabled(!project);
        if !keys.is_empty() {
            b = b.accelerator(keys.replace("Cmd", "CmdOrCtrl"));
        }
        let item = b.build(app)?;
        if project {
            project_items.push(item.clone());
        }
        Ok(item)
    };
    let name = "Semitree Chip Lab";
    let about = AboutMetadata { name: Some(name.into()), version: Some(format!("{} ({}, {})", app.package_info().version, release::BUILD, release::CHANNEL)), copyright: Some("Semitree".into()), ..Default::default() };
    // Our own Quit, so that every page can keep its work first.
    let quit = MenuItemBuilder::with_id("quit", format!("Quit {name}")).accelerator("CmdOrCtrl+Q").build(app)?;
    let new_window = MenuItemBuilder::with_id("new-window", "New Window").accelerator("Shift+CmdOrCtrl+N").build(app)?;
    let close = MenuItemBuilder::with_id("close-window", "Close Window").accelerator("Shift+CmdOrCtrl+W").build(app)?;
    let logs = MenuItemBuilder::with_id("logs", "Show Logs in Finder").build(app)?;

    let app_menu = SubmenuBuilder::new(app, name).about(Some(about)).item(&item("check-updates")?).separator().item(&item("settings")?).item(&item("sign-in")?).separator().services().separator().hide().hide_others().show_all().separator().item(&quit).build()?;
    let file = SubmenuBuilder::new(app, "File")
        .item(&item("new-project")?)
        .item(&new_window)
        .separator()
        .item(&item("import-folder")?)
        .item(&item("import-zip")?)
        .item(&item("clone")?)
        .separator()
        .item(&item("open-files")?)
        .item(&item("open-folder")?)
        .separator()
        .item(&item("sync-all")?)
        .separator()
        .item(&item("close-tab")?)
        .item(&close)
        .item(&item("save")?)
        .item(&item("export")?)
        .item(&item("show-in-finder")?)
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit").undo().redo().separator().cut().copy().paste().select_all().separator().item(&item("find")?).item(&item("replace")?).item(&item("find-in-project")?).build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("home")?)
        .item(&item("projects")?)
        .item(&item("rtl-studio")?)
        .item(&item("simulation-studio")?)
        .item(&item("sync-centre")?)
        .separator()
        .item(&item("runs")?)
        .item(&item("git")?)
        .item(&item("activity")?)
        .item(&item("project-settings")?)
        .separator()
        .item(&item("reload")?)
        .separator()
        .fullscreen()
        .build()?;
    let go = SubmenuBuilder::new(app, "Go")
        .item(&item("quick-open")?)
        .item(&item("go-line")?)
        .item(&item("declaration")?)
        .item(&item("next-problem")?)
        .separator()
        .item(&item("next-tab")?)
        .item(&item("prev-tab")?)
        .build()?;
    let run = SubmenuBuilder::new(app, "Run").item(&item("compile")?).item(&item("simulate")?).build()?;
    let window = SubmenuBuilder::new(app, "Window").minimize().maximize().build()?;
    let help = SubmenuBuilder::new(app, "Help").item(&item("help")?).separator().item(&item("report-problem")?).item(&logs).separator().item(&item("licences")?).build()?;
    #[cfg(target_os = "macos")]
    {
        window.set_as_windows_menu_for_nsapp()?;
        help.set_as_help_menu_for_nsapp()?;
    }
    app.manage(ProjectItems(project_items));
    MenuBuilder::new(app).items(&[&app_menu, &file, &edit, &view, &go, &run, &window, &help]).build()
}

pub fn project_commands(app: &AppHandle, on: bool) {
    if let Some(items) = app.try_state::<ProjectItems>() {
        for i in &items.0 {
            let _ = i.set_enabled(on);
        }
    }
}

pub fn on_event(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        "quit" => windows::quit(app),
        "new-window" => {
            if let Err(e) = windows::open(app) {
                log::error!("a window couldn't be opened: {e}");
            }
        }
        "close-window" => {
            if let Some(w) = windows::focused(app) {
                let _ = w.close();
            }
        }
        "logs" => {
            let _ = app.path().app_log_dir().map(|d| windows::reveal(&d));
        }
        id => run(app, id),
    }
}

/// A page command. With no window open, one opens and shows Home.
pub fn run(app: &AppHandle, id: &str) {
    let Some((name, ..)) = PAGE_COMMANDS.into_iter().find(|c| c.0 == id) else { return };
    match windows::focused(app).or_else(|| windows::pages(app).into_values().next()) {
        Some(w) => windows::tell(&w, name),
        None => {
            let _ = windows::open(app);
        }
    }
}
