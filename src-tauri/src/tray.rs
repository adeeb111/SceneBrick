// The two tray icons: the only thing SceneBrick keeps running. Left-click on the bird takes a screenshot, on the pen
// starts Live Draw; right-click on either opens Studio, where everything else lives (capture modes, Steps, Quit).
use tauri::image::Image;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter};

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    one(app, "main", app.default_window_icon().cloned(), |a| crate::capture::start_from(a, "region", false))?;
    /* without the pen SceneBrick still works: Live Draw has its key and its tile */
    let _ = one(app, "draw", Some(tauri::include_image!("icons/livedraw.png")), crate::livedraw::pen);
    set_draw_label(app, "");
    Ok(())
}

fn one(app: &AppHandle, id: &str, icon: Option<Image<'_>>, left: fn(&AppHandle)) -> tauri::Result<()> {
    let draw = id == "draw";
    let mut tb = TrayIconBuilder::with_id(id).tooltip("SceneBrick");
    if let Some(icon) = icon {
        tb = tb.icon(icon);
    }
    tb.on_tray_icon_event(move |tray, ev| {
        let app = tray.app_handle();
        match ev {
            TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } => left(app),
            TrayIconEvent::Click { button: MouseButton::Right, button_state: MouseButtonState::Up, .. } => crate::studio::open(app, None),
            /* the capture screen is always loaded; Live Draw loads while the mouse is on its way to the click */
            TrayIconEvent::Enter { .. } | TrayIconEvent::Move { .. } if draw => crate::livedraw::near(app, true),
            TrayIconEvent::Leave { .. } if draw => crate::livedraw::near(app, false),
            _ => {}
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
    label(app, "main", tip("SceneBrick", key, "take a screenshot"));
}

/// `key` is empty when Live Draw has none, or another app has it.
pub fn set_draw_label(app: &AppHandle, key: &str) {
    label(app, "draw", tip("Live Draw", key, "draw on the screen"));
}

fn label(app: &AppHandle, id: &str, tip: String) {
    if let Some(tray) = app.tray_by_id(id) {
        let _ = tray.set_tooltip(Some(tip));
    }
}

/// Windows shows 127 characters at most.
fn tip(name: &str, key: &str, does: &str) -> String {
    let or = if key.is_empty() { String::new() } else { format!(" or {key}") };
    format!("{name}: click{or} to {does}, right-click for Studio")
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tip_says_the_key_and_fits() {
        assert_eq!(tip("Live Draw", "", "draw on the screen"), "Live Draw: click to draw on the screen, right-click for Studio");
        assert_eq!(tip("Live Draw", "Ctrl+Shift+D", "draw on the screen"), "Live Draw: click or Ctrl+Shift+D to draw on the screen, right-click for Studio");
        assert!(tip("SceneBrick", "Print Screen or Ctrl+Shift+X or Ctrl+Shift+S", "take a screenshot").encode_utf16().count() < 128);
    }
}
