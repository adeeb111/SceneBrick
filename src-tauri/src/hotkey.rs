// The capture hotkey. Tauri's global shortcut uses Windows' own RegisterHotKey: no keyboard hook, nothing watching the
// keyboard, no admin. If the chosen key is taken we fall back to Ctrl+Shift+X and say so in the tray.
//
// Print Screen needs more: when Windows' "Use the Print screen key to open screen capture" is on (the Windows 11
// default), Windows can hand the key to its own capture tool even though registering it worked, so nothing tells us it
// is lost. Then Ctrl+Shift+X is kept as well, and Print Screen still works whenever Windows passes it on.
use tauri::AppHandle;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const FALLBACK: &str = "Ctrl+Shift+X";

/* set once Print Screen is taken from Windows in this run (the sign-out mark below is the lasting one; this covers a PC
   where it can't be written) */
static TOOK_THIS_RUN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Whether the fallback is kept as well as the chosen key. `windows_capture` is Windows' Print Screen setting: Some(0)
/// off, Some(1) on, None not set (on by default in Windows 11). `before_sign_out`: SceneBrick took the key in this
/// sign-in, and Windows only lets go of it at the next one, so Print Screen does nothing until then.
pub fn keep_fallback(want: &str, windows_capture: Option<u32>, before_sign_out: bool) -> bool {
    want.eq_ignore_ascii_case("PrintScreen") && (windows_capture != Some(0) || before_sign_out)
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

/* ---------- Print Screen: one click to have it open SceneBrick, and one to give it back ---------- */
/* Windows keeps "Use the Print screen key to open screen capture" in the person's own registry (no admin). What it was
   before is kept beside it, so giving the key back (or uninstalling, see hooks.nsh) puts it exactly as it was. */
#[cfg_attr(not(windows), allow(dead_code))]
const KEYBOARD: &str = "Control Panel\\Keyboard";
#[cfg_attr(not(windows), allow(dead_code))]
const VALUE: &str = "PrintScreenKeyForSnippingEnabled";
#[cfg_attr(not(windows), allow(dead_code))]
const OURS: &str = "Software\\SceneBrick";
#[cfg_attr(not(windows), allow(dead_code))]
const WAS: &str = "PrintScreenWas";
/* a volatile key: Windows removes it at sign-out, which is when Print Screen starts reaching SceneBrick. Until then
   Ctrl+Shift+X stays, even if SceneBrick is restarted or updated in between. */
#[cfg_attr(not(windows), allow(dead_code))]
const UNTIL_SIGN_OUT: &str = "Software\\SceneBrick\\UntilSignOut";

#[cfg(windows)]
fn mark_until_sign_out() {
    use winreg::enums::*;
    let _ = winreg::RegKey::predef(HKEY_CURRENT_USER).create_subkey_with_options_flags(UNTIL_SIGN_OUT, REG_OPTION_VOLATILE, KEY_WRITE);
}

fn before_sign_out() -> bool {
    #[cfg(windows)]
    if winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(UNTIL_SIGN_OUT).is_ok() {
        return true;
    }
    TOOK_THIS_RUN.load(std::sync::atomic::Ordering::Relaxed)
}

/// What Settings shows: whether Windows has the key, whether SceneBrick took it (so it can give it back), and whether
/// it still waits for a sign-out before Print Screen reaches SceneBrick.
#[derive(serde::Serialize)]
pub struct PrintScreen {
    windows: bool,
    taken: bool,
    waiting: bool,
    /// A Store copy: it can't change Windows' setting, it opens the page where the person can.
    by_hand: bool,
}

/// The keys that take a capture now: the one chosen, the one used instead of it, or none.
static IN_USE: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

#[tauri::command]
pub fn capture_keys() -> Vec<String> {
    IN_USE.lock().unwrap().clone()
}

#[tauri::command]
pub fn printscreen_state() -> PrintScreen {
    let windows = windows_capture_setting() != Some(0);
    PrintScreen { windows, taken: was().is_some(), waiting: !windows && before_sign_out(), by_hand: crate::packaged::yes() }
}

#[cfg(windows)]
fn was() -> Option<String> {
    /* what setup's copy took is setup's to give back: Windows keeps a Store copy's registry writes to itself */
    if crate::packaged::yes() {
        return None;
    }
    let k = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(OURS).ok()?;
    k.get_value::<String, _>(WAS).ok()
}
#[cfg(not(windows))]
fn was() -> Option<String> {
    None
}

/// Print Screen opens SceneBrick: Windows' setting is turned off, and what it was is kept.
#[tauri::command]
pub fn printscreen_take(app: AppHandle) -> Result<PrintScreen, String> {
    #[cfg(windows)]
    {
        if crate::packaged::yes() {
            std::process::Command::new("explorer").arg("ms-settings:easeofaccess-keyboard").spawn().map_err(|e| e.to_string())?;
            return Ok(printscreen_state());
        }
        use winreg::{enums::*, RegKey};
        let cu = RegKey::predef(HKEY_CURRENT_USER);
        let before = windows_capture_setting().map(|v| v.to_string()).unwrap_or_else(|| "unset".into());
        if was().is_none() {
            let (ours, _) = cu.create_subkey(OURS).map_err(|e| e.to_string())?;
            ours.set_value(WAS, &before).map_err(|e| e.to_string())?;
        }
        let (kb, _) = cu.create_subkey(KEYBOARD).map_err(|e| e.to_string())?;
        kb.set_value(VALUE, &0u32).map_err(|e| e.to_string())?;
        if before != "0" {
            mark_until_sign_out();
        }
    }
    TOOK_THIS_RUN.store(true, std::sync::atomic::Ordering::Relaxed);
    let _ = crate::settings::update(&app, |s| {
        s.hotkey = "PrintScreen".into();
        s.prtsc_taken = true;
    });
    /* on the main thread, where the keys arrive: changing them from another one can lock against a key pressed just then */
    let (tx, rx) = std::sync::mpsc::channel();
    let h = app.clone();
    app.run_on_main_thread(move || {
        register(&h);
        let _ = tx.send(());
    })
    .map_err(|e| e.to_string())?;
    let _ = rx.recv_timeout(std::time::Duration::from_secs(5));
    Ok(printscreen_state())
}

/// Windows' setting as it was before SceneBrick took the key.
#[tauri::command]
pub fn printscreen_give_back(app: AppHandle) -> Result<PrintScreen, String> {
    #[cfg(windows)]
    if let Some(before) = was() {
        use winreg::{enums::*, RegKey};
        let cu = RegKey::predef(HKEY_CURRENT_USER);
        let kb = cu.open_subkey_with_flags(KEYBOARD, KEY_SET_VALUE).map_err(|e| e.to_string())?;
        match before.as_str() {
            "unset" => {
                let _ = kb.delete_value(VALUE);
            }
            v => kb.set_value(VALUE, &v.parse::<u32>().unwrap_or(1)).map_err(|e| e.to_string())?,
        }
        if let Ok(ours) = cu.open_subkey_with_flags(OURS, KEY_ALL_ACCESS) {
            let _ = ours.delete_value(WAS);
            let _ = ours.delete_subkey("UntilSignOut");
        }
    }
    let _ = crate::settings::update(&app, |s| s.prtsc_taken = false);
    register(&app);
    Ok(printscreen_state())
}

/// Asked once, on the first start where Windows has Print Screen: a small question, Yes takes the key.
pub fn ask_once(app: &AppHandle) {
    let mut s = crate::settings::load(app);
    /* taken before, but an uninstall (as a reinstall over the top does) gave it back: ask again */
    if !crate::packaged::yes() && s.prtsc_taken && was().is_none() && windows_capture_setting() != Some(0) {
        s = crate::settings::update(app, |s| {
            s.prtsc_taken = false;
            s.prtsc_asked = false;
        })
        .unwrap_or(s);
    }
    if s.prtsc_asked || !s.hotkey.eq_ignore_ascii_case("PrintScreen") || windows_capture_setting() == Some(0) {
        return;
    }
    let _ = crate::settings::update(app, |s| s.prtsc_asked = true);
    let a = app.clone();
    std::thread::spawn(move || {
        use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
        let store = crate::packaged::yes();
        let ask = if store {
            format!("Print Screen opens Windows' own capture tool now. To use it for SceneBrick, turn off \"Use the Print screen key to open screen capture\" in Windows' settings, then sign out and in once.\n\n{FALLBACK} works at any time.")
        } else {
            format!("Print Screen opens Windows' own capture tool now. Use it for SceneBrick instead?\n\nIt works after you sign out and in once; {FALLBACK} works until then. You can give it back in Settings at any time.")
        };
        let yes = a
            .dialog()
            .message(ask)
            .title("SceneBrick")
            .buttons(MessageDialogButtons::OkCancelCustom(if store { "Open Windows' settings" } else { "Use Print Screen" }.into(), "Not now".into()))
            .blocking_show();
        if yes {
            let _ = printscreen_take(a);
        }
    });
}

pub fn register(app: &AppHandle) {
    let mut said: Vec<String> = vec![];
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let set = crate::settings::load(app);
    let want = set.hotkey.clone();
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
    let keep = keep_fallback(&want, windows_capture_setting(), before_sign_out() || crate::packaged::yes());
    if (used.is_empty() || keep) && take(FALLBACK) {
        used.push(FALLBACK);
    }
    /* Desk's key, unless it is the capture's: that one goes first */
    let desk = set.desk_hotkey.clone();
    if !desk.is_empty() && !used.iter().any(|u| u.eq_ignore_ascii_case(&desk)) {
        let took = desk.parse::<Shortcut>().is_ok_and(|sc| {
            gs.on_shortcut(sc, |app, _sc, ev| {
                if ev.state == ShortcutState::Pressed {
                    crate::desk::toggle(app);
                }
            })
            .is_ok()
        });
        if !took {
            said.push(format!("{desk} is taken by another app. Pick another key for Desk in Settings."));
        }
    }
    /* Live Draw's key comes last: never the capture's or Desk's */
    let draw = &set.draw_hotkey;
    let mut draw_works = false;
    if !draw.is_empty() {
        let own = draw.eq_ignore_ascii_case(&desk) || used.iter().any(|u| u.eq_ignore_ascii_case(draw));
        let took = !own
            && draw.parse::<Shortcut>().is_ok_and(|sc| {
                gs.on_shortcut(sc, |app, _sc, ev| {
                    if ev.state == ShortcutState::Pressed {
                        crate::livedraw::key(app);
                    }
                })
                .is_ok()
            });
        draw_works = took;
        if !took {
            let by = if own { "in use for captures or Desk" } else { "taken by another app" };
            said.push(format!("{draw} is {by}. Pick another key for Live Draw in Settings."));
        }
    }
    *IN_USE.lock().unwrap() = used.iter().map(|k| k.to_string()).collect();
    let shown: Vec<String> = used.iter().map(|k| k.replace("PrintScreen", "Print Screen")).collect();
    crate::tray::set_hotkey_label(app, &shown.join(" or "));
    crate::tray::set_draw_label(app, if draw_works { draw } else { "" });
    if !valid {
        said.push(format!("{want} can't be used as a key. Captures use {FALLBACK} for now."));
    } else if used.is_empty() {
        said.push(format!("{want} and {FALLBACK} are both taken. Click the bird in the tray to capture."));
    } else if !used.contains(&want.as_str()) {
        said.push(format!("{want} is taken by another app. Captures use {FALLBACK} for now."));
    }
    let said: Vec<String> = said.iter().map(|s| s.replace("PrintScreen", "Print Screen")).collect();
    crate::studio::tell_keys(app, &said);
}

#[cfg(test)]
mod tests {
    use super::keep_fallback;

    #[test]
    fn print_screen_keeps_a_second_key_while_windows_may_take_it() {
        assert!(keep_fallback("PrintScreen", None, false));
        assert!(keep_fallback("PrintScreen", Some(1), false));
        assert!(!keep_fallback("PrintScreen", Some(0), false));
        assert!(!keep_fallback("Ctrl+Alt+S", None, false));
    }

    #[test]
    fn taken_print_screen_keeps_the_second_key_until_the_next_sign_in() {
        /* Windows' setting is already off, but it only lets go of the key at sign-in: a restart or an update before
           then must not leave SceneBrick with no key that works */
        assert!(keep_fallback("PrintScreen", Some(0), true));
        assert!(!keep_fallback("Ctrl+Alt+S", Some(0), true));
    }
}
