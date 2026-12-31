// The tray icon on Linux: one, with a menu.
use tauri::tray::TrayIconBuilder;
use tauri::AppHandle;

/// A Linux tray tells nobody about a click: it opens a menu, so everything the two icons do is in one.
pub fn tray(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{MenuBuilder, MenuItem};
    let shot = MenuItem::with_id(app, "shot", "Take a screenshot", true, None::<&str>)?;
    let draw = MenuItem::with_id(app, "draw", "Live Draw", true, None::<&str>)?;
    let menu = MenuBuilder::new(app).item(&shot).text("window", "A window").text("screen", "The whole screen").text("last", "Last region again").separator().item(&draw).text("desk", "Desk").separator().text("studio", "Open SceneBrick").text("quit", "Quit").build()?;
    *ITEMS.lock().unwrap_or_else(|e| e.into_inner()) = Some((shot, draw));
    let mut tb = TrayIconBuilder::with_id("main").tooltip("SceneBrick").menu(&menu);
    if let Some(icon) = app.default_window_icon().cloned() {
        tb = tb.icon(icon);
    }
    tb.on_menu_event(|app, ev| match ev.id().as_ref() {
        /* the menu has to be gone before the picture is taken */
        m @ ("shot" | "window" | "screen") => {
            let (a, m) = (app.clone(), if m == "shot" { "region" } else { m }.to_string());
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(250));
                crate::capture::start_from(&a, &m, false);
            });
        }
        "last" => crate::capture::repeat_from_studio(app),
        "draw" => crate::livedraw::pen(app),
        "desk" => crate::desk::toggle(app),
        "studio" => crate::studio::open(app, None),
        "quit" => crate::tray::quit_app(app.clone()),
        _ => {}
    })
    .build(app)?;
    Ok(())
}
type Items = Option<(tauri::menu::MenuItem<tauri::Wry>, tauri::menu::MenuItem<tauri::Wry>)>;
static ITEMS: std::sync::Mutex<Items> = std::sync::Mutex::new(None);

/// The key beside its line in the menu.
pub fn tray_key(id: &str, key: &str) {
    if let Some((shot, draw)) = ITEMS.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        let key = if key.is_empty() { String::new() } else { format!("  ({key})") };
        let _ = if id == "main" { shot.set_text(format!("Take a screenshot{key}")) } else { draw.set_text(format!("Live Draw{key}")) };
    }
}
