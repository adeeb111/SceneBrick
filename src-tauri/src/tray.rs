// The tray icon: the only thing SceneBrick keeps running. Left-click takes a screenshot; right-click
// opens Studio, where everything else lives (capture modes, Steps, the folder, settings, Quit).
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter};

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let mut tb = TrayIconBuilder::with_id("main").tooltip("SceneBrick");
    if let Some(icon) = app.default_window_icon() {
        tb = tb.icon(icon.clone());
    }
    tb.on_tray_icon_event(|tray, ev| {
        if let TrayIconEvent::Click { button, button_state: MouseButtonState::Up, .. } = ev {
            match button {
                MouseButton::Left => crate::capture::start_from(tray.app_handle(), "region", false),
                MouseButton::Right => crate::studio::open(tray.app_handle(), None),
                _ => {}
            }
        }
    })
    .build(app)?;
    Ok(())
}

#[tauri::command]
pub fn set_steps(app: AppHandle, on: bool) -> Result<(), String> {
    crate::settings::update(&app, |s| s.steps = on)?;
    let _ = app.emit("steps-changed", on);
    Ok(())
}

pub fn set_hotkey_label(app: &AppHandle, key: &str) {
    if let Some(tray) = app.tray_by_id("main") {
        let tip = if key.is_empty() { "SceneBrick: click to capture".to_string() } else { format!("SceneBrick: click or {key} to capture, right-click to open") };
        let _ = tray.set_tooltip(Some(tip));
    }
}

/// Studio's Quit: the only way the app ends.
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    crate::clip::quitting();
    std::thread::spawn(move || {
        /* a capture still being copied or saved is finished first; ten seconds at most */
        for _ in 0..200 {
            if !crate::capture::is_saving() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        app.exit(0);
    });
}

/// Studio's "Repeat last region".
#[tauri::command]
pub fn repeat_last(app: AppHandle) {
    crate::capture::repeat_from_studio(&app);
}

