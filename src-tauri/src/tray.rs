// The two tray icons: the only thing SceneBrick keeps running. Left-click on the bird takes a screenshot, on the pen
// starts Live Draw; right-click on either opens Studio, where everything else lives (capture modes, Steps, Quit).
use crate::platform;
use tauri::{AppHandle, Emitter};

#[tauri::command]
pub fn set_steps(app: AppHandle, on: bool) -> Result<(), String> {
    crate::settings::update(&app, |s| s.steps = on)?;
    let _ = app.emit("steps-changed", on);
    Ok(())
}

pub fn set_hotkey_label(app: &AppHandle, key: &str) {
    platform::tray_key("main", key);
    label(app, "main", tip("SceneBrick", key, "take a screenshot"));
}

/// `key` is empty when Live Draw has none, or another app has it.
pub fn set_draw_label(app: &AppHandle, key: &str) {
    platform::tray_key("draw", key);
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
