// The capture hotkey. Tauri's global shortcut uses Windows' own RegisterHotKey: no keyboard hook, nothing watching the
// keyboard, no admin. If the chosen key is taken (Windows' Snipping Tool can own Print Screen) we fall back to
// Ctrl+Shift+X and say so in the tray.
use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const FALLBACK: &str = "Ctrl+Shift+X";

pub fn register(app: &AppHandle) {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let want = crate::settings::load(app).hotkey;
    let mut used = String::new();
    let valid = want.parse::<Shortcut>().is_ok();
    for key in [want.as_str(), FALLBACK] {
        let Ok(sc) = key.parse::<Shortcut>() else { continue };
        let ok = gs
            .on_shortcut(sc, |app, _sc, ev| {
                if ev.state == ShortcutState::Pressed {
                    crate::capture::start(app, "region");
                }
            })
            .is_ok();
        if ok {
            used = key.to_string();
            break;
        }
    }
    crate::tray::set_hotkey_label(app, &used);
    if !valid {
        let _ = app.emit("toast", format!("{want} can't be used as a key. Captures use {used} for now."));
    } else if used.is_empty() {
        let _ = app.emit("toast", format!("{want} and {FALLBACK} are both taken. Click the tray icon to capture."));
    } else if used != want {
        let _ = app.emit("toast", format!("{want} is taken by another app. Captures use {used} for now."));
    }
}
