// The capture hotkey. Tauri's global shortcut uses Windows' own RegisterHotKey: no keyboard hook, nothing watching the
// keyboard, no admin. If the chosen key is taken we fall back to Ctrl+Shift+X and say so in the tray.
//
// Print Screen needs more: when Windows' "Use the Print screen key to open screen capture" is on (the Windows 11
// default), Windows can hand the key to its own capture tool even though registering it worked, so nothing tells us it
// is lost. Then Ctrl+Shift+X is kept as well, and Print Screen still works whenever Windows passes it on.
use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const FALLBACK: &str = "Ctrl+Shift+X";

/// Whether the fallback is kept as well as the chosen key. `windows_capture` is Windows' Print Screen setting: Some(0)
/// off, Some(1) on, None not set (on by default in Windows 11).
pub fn keep_fallback(want: &str, windows_capture: Option<u32>) -> bool {
    want.eq_ignore_ascii_case("PrintScreen") && windows_capture != Some(0)
}

/// Windows' "Use the Print screen key to open screen capture" setting, if it has been set.
fn windows_capture_setting() -> Option<u32> {
    #[cfg(windows)]
    {
        let key = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey("Control Panel\\Keyboard").ok()?;
        key.get_value::<u32, _>("PrintScreenKeyForSnippingEnabled").ok()
    }
    #[cfg(not(windows))]
    {
        Some(0)
    }
}

/// A line for Settings when Windows may take Print Screen for its own capture tool.
#[tauri::command]
pub fn hotkey_note(app: AppHandle) -> Option<String> {
    keep_fallback(&crate::settings::load(&app).hotkey, windows_capture_setting()).then(|| {
        format!("Windows may open its own capture tool on Print Screen. {FALLBACK} always works, or turn that off in Windows Settings, Accessibility, Keyboard.")
    })
}

pub fn register(app: &AppHandle) {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let want = crate::settings::load(app).hotkey;
    let valid = want.parse::<Shortcut>().is_ok();
    let take = |key: &str| {
        key.parse::<Shortcut>().is_ok_and(|sc| {
            gs.on_shortcut(sc, |app, _sc, ev| {
                if ev.state == ShortcutState::Pressed {
                    crate::capture::start(app, "region");
                }
            })
            .is_ok()
        })
    };
    let mut used: Vec<&str> = vec![];
    if valid && take(&want) {
        used.push(&want);
    }
    if (used.is_empty() || keep_fallback(&want, windows_capture_setting())) && take(FALLBACK) {
        used.push(FALLBACK);
    }
    let shown: Vec<String> = used.iter().map(|k| k.replace("PrintScreen", "Print Screen")).collect();
    crate::tray::set_hotkey_label(app, &shown.join(" or "));
    if !valid {
        let _ = app.emit("toast", format!("{want} can't be used as a key. Captures use {FALLBACK} for now."));
    } else if used.is_empty() {
        let _ = app.emit("toast", format!("{want} and {FALLBACK} are both taken. Click the tray icon to capture."));
    } else if !used.contains(&want.as_str()) {
        let _ = app.emit("toast", format!("{want} is taken by another app. Captures use {FALLBACK} for now."));
    }
}

#[cfg(test)]
mod tests {
    use super::keep_fallback;

    #[test]
    fn print_screen_keeps_a_second_key_while_windows_may_take_it() {
        assert!(keep_fallback("PrintScreen", None));
        assert!(keep_fallback("PrintScreen", Some(1)));
        assert!(!keep_fallback("PrintScreen", Some(0)));
        assert!(!keep_fallback("Ctrl+Alt+S", None));
    }
}
