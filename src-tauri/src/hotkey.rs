// The capture hotkey. Tauri's global shortcut uses Windows' own RegisterHotKey: no keyboard hook, nothing watching the
// keyboard, no admin. If the chosen key is taken we fall back to Ctrl+Shift+X and say so in the tray.
//
// Print Screen needs more: when Windows' "Use the Print screen key to open screen capture" is on (the Windows 11
// default), Windows can hand the key to its own capture tool even though registering it worked, so nothing tells us it
// is lost. Then Ctrl+Shift+X is kept as well, and Print Screen still works whenever Windows passes it on.
use crate::platform::keys;
use tauri::AppHandle;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const FALLBACK: &str = "Ctrl+Shift+X";

/// Whether the fallback is kept as well as the chosen key. `windows_capture` is Windows' Print Screen setting: Some(0)
/// off, Some(1) on, None not set (on by default in Windows 11). `before_sign_out`: SceneBrick took the key in this
/// sign-in, and Windows only lets go of it at the next one, so Print Screen does nothing until then.
#[cfg_attr(target_os = "linux", allow(dead_code))]
pub fn keep_fallback(want: &str, windows_capture: Option<u32>, before_sign_out: bool) -> bool {
    want.eq_ignore_ascii_case("PrintScreen") && (windows_capture != Some(0) || before_sign_out)
}

/// What Settings shows: whether Windows (or the Linux desktop) has the key, whether SceneBrick took it (so it can give it back), and whether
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
pub(crate) static IN_USE: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

#[tauri::command]
pub fn capture_keys() -> Vec<String> {
    IN_USE.lock().unwrap().clone()
}

#[tauri::command]
pub fn printscreen_state() -> PrintScreen {
    let windows = keys::system_has_it();
    PrintScreen { windows, taken: keys::taken(), waiting: !windows && keys::waiting(), by_hand: keys::by_hand() }
}

/// Print Screen opens SceneBrick: the system's own setting is changed, and what it was is kept.
#[tauri::command]
pub fn printscreen_take(app: AppHandle) -> Result<PrintScreen, String> {
    /* false: the person changes it, and the place to do that was opened */
    if !keys::take()? {
        return Ok(printscreen_state());
    }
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

/// The system's setting as it was before SceneBrick took the key.
#[tauri::command]
pub fn printscreen_give_back(app: AppHandle) -> Result<PrintScreen, String> {
    keys::give_back()?;
    let _ = crate::settings::update(&app, |s| s.prtsc_taken = false);
    register(&app);
    Ok(printscreen_state())
}

/// Asked once, on the first start where something else has Print Screen: a small question, Yes takes the key.
pub fn ask_once(app: &AppHandle) {
    let mut s = crate::settings::load(app);
    /* taken before, but an uninstall (as a reinstall over the top does) gave it back: ask again */
    if keys::ask_again(&s) {
        s = crate::settings::update(app, |s| {
            s.prtsc_taken = false;
            s.prtsc_asked = false;
        })
        .unwrap_or(s);
    }
    let Some((ask, yes)) = keys::question(&s).filter(|_| !s.prtsc_asked) else { return };
    let _ = crate::settings::update(app, |s| s.prtsc_asked = true);
    let a = app.clone();
    std::thread::spawn(move || {
        use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
        if a.dialog().message(ask).title("SceneBrick").buttons(MessageDialogButtons::OkCancelCustom(yes.into(), "Not now".into())).blocking_show() {
            let _ = printscreen_take(a);
        }
    });
}

pub fn register(app: &AppHandle) {
    if keys::through_desktop(app) {
        return;
    }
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
    let keep = keys::second_too(&want);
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
