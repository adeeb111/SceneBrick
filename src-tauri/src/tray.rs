// The tray icon: the only thing SceneBrick keeps running. A click takes a screenshot; the menu has the rest.
use std::sync::Mutex;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};

pub struct TrayItems {
    region: MenuItem<Wry>,
    steps: CheckMenuItem<Wry>,
}

pub type State = Mutex<Option<TrayItems>>;

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let steps_on = crate::settings::load(app).steps;
    let region = MenuItem::with_id(app, "region", "Capture region", true, None::<&str>)?;
    let window = MenuItem::with_id(app, "window", "Capture window", true, None::<&str>)?;
    let screen = MenuItem::with_id(app, "screen", "Capture screen", true, None::<&str>)?;
    let delay = MenuItem::with_id(app, "delay", "Capture in 3 seconds", true, None::<&str>)?;
    let repeat = MenuItem::with_id(app, "repeat", "Repeat last region", true, None::<&str>)?;
    let steps = CheckMenuItem::with_id(app, "steps", "Steps mode", true, steps_on, None::<&str>)?;
    let studio = MenuItem::with_id(app, "studio", "Open Studio", true, None::<&str>)?;
    let folder = MenuItem::with_id(app, "folder", "Open screenshots folder", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit SceneBrick", true, None::<&str>)?;
    let sep = || PredefinedMenuItem::separator(app);
    let menu = Menu::with_items(
        app,
        &[&region, &window, &screen, &delay, &repeat, &sep()?, &steps, &sep()?, &studio, &folder, &sep()?, &quit],
    )?;
    let mut tb = TrayIconBuilder::with_id("main").menu(&menu).show_menu_on_left_click(false).tooltip("SceneBrick");
    if let Some(icon) = app.default_window_icon() {
        tb = tb.icon(icon.clone());
    }
    tb.on_menu_event(|app, ev| match ev.id().as_ref() {
        "region" => crate::capture::start(app, "region"),
        "window" => crate::capture::start(app, "window"),
        "screen" => crate::capture::start(app, "screen"),
        "delay" => {
            let a = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(3));
                let b = a.clone();
                let _ = a.run_on_main_thread(move || crate::capture::start(&b, "region"));
            });
        }
        "repeat" => crate::capture::repeat_last(app),
        "steps" => toggle_steps(app),
        "studio" => crate::studio::open(app, None),
        "folder" => {
            let _ = crate::library::lib_open_folder(app.clone(), None);
        }
        "quit" => app.exit(0),
        _ => {}
    })
    .on_tray_icon_event(|tray, ev| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
            crate::capture::start(tray.app_handle(), "region");
        }
    })
    .build(app)?;
    *app.state::<State>().lock().unwrap() = Some(TrayItems { region, steps });
    Ok(())
}

fn toggle_steps(app: &AppHandle) {
    let mut s = crate::settings::load(app);
    s.steps = !s.steps;
    let _ = crate::settings::save(app, &s);
    sync_steps(app, s.steps);
    let _ = app.emit("steps-changed", s.steps);
}

pub fn sync_steps(app: &AppHandle, on: bool) {
    if let Some(t) = app.state::<State>().lock().unwrap().as_ref() {
        let _ = t.steps.set_checked(on);
    }
}

#[tauri::command]
pub fn set_steps(app: AppHandle, on: bool) -> Result<(), String> {
    let mut s = crate::settings::load(&app);
    s.steps = on;
    crate::settings::save(&app, &s)?;
    sync_steps(&app, on);
    let _ = app.emit("steps-changed", on);
    Ok(())
}

pub fn set_hotkey_label(app: &AppHandle, key: &str) {
    if let Some(t) = app.state::<State>().lock().unwrap().as_ref() {
        let _ = t.region.set_text(if key.is_empty() { "Capture region".to_string() } else { format!("Capture region\t{key}") });
    }
    if let Some(tray) = app.tray_by_id("main") {
        let tip = if key.is_empty() { "SceneBrick".to_string() } else { format!("SceneBrick: {key} to capture") };
        let _ = tray.set_tooltip(Some(tip));
    }
}
