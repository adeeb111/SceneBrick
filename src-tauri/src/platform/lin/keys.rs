// Print Screen on Linux: the desktop's own screenshot tool holds it. How that is changed: desktop.rs.
use super::desktop as d;
use crate::settings::Settings;
use tauri::AppHandle;

pub fn system_has_it() -> bool {
    d::desktop_has_print()
}
pub fn taken() -> bool {
    d::taken()
}
/// A desktop lets go at once.
pub fn waiting() -> bool {
    false
}
pub fn by_hand() -> bool {
    !d::can_take()
}
/// The desktop lets go of the key a moment after its setting changed: it is asked for again until then.
pub fn tries() -> u32 {
    12
}
/// A desktop that has Print Screen itself may keep it without a word, so another one is kept then.
pub fn second_too(want: &str) -> bool {
    want.eq_ignore_ascii_case("PrintScreen") && system_has_it()
}
pub fn take(keys: &[&str]) -> Result<bool, String> {
    if by_hand() {
        return d::open_key_settings().map(|_| false);
    }
    d::take(keys).map(|_| true)
}
pub fn give_back() -> Result<(), String> {
    d::give_back()
}
pub fn ask_again(_s: &Settings) -> bool {
    false
}

/// On Wayland every key goes through the desktop, so it is asked whichever key captures.
pub fn question(s: &Settings) -> Option<(String, &'static str)> {
    let through = d::wayland() && d::desktop_keys();
    if taken() || by_hand() || !(through || s.hotkey.eq_ignore_ascii_case("PrintScreen") && system_has_it()) {
        return None;
    }
    Some(("Your desktop's own screenshot tool has Print Screen now. Use it for SceneBrick instead?\n\nYou can give it back in Settings at any time.".into(), "Use Print Screen"))
}

/// On Wayland no program hears a key that is pressed over another one: the desktop starts SceneBrick at its keys, and that
/// start hands what it was asked to the one that runs (launch.rs). Only once the person said yes: they are the desktop's
/// settings.
pub fn through_desktop(app: &AppHandle) -> bool {
    if !d::wayland() {
        return false;
    }
    /* its settings are changed by small programs: never on the window's thread, and one change after the other */
    let a = app.clone();
    std::thread::spawn(move || {
        static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        set_keys(&a);
    });
    true
}

fn set_keys(app: &AppHandle) {
    let set = crate::settings::load(app);
    let mut used = vec![];
    let mut draw = false;
    if d::taken() && d::desktop_keys() {
        let mut want: Vec<(&str, &str, &str)> = vec![("scenebrick-capture", "--capture", &set.hotkey)];
        let (desk, live) = crate::hotkey::others(&set.desk_hotkey, &set.draw_hotkey, &[&set.hotkey]);
        want.extend(desk.map(|k| ("scenebrick-desk", "--desk", k)));
        want.extend(live.map(|k| ("scenebrick-livedraw", "--livedraw", k)));
        let got = d::set_desktop_keys(&want);
        draw = got.contains(&set.draw_hotkey);
        used = got.into_iter().filter(|k| *k == set.hotkey).collect();
    }
    *crate::hotkey::IN_USE.lock().unwrap() = used.clone();
    crate::tray::set_hotkey_label(app, &used.join("").replace("PrintScreen", "Print Screen"));
    crate::tray::set_draw_label(app, if draw { &set.draw_hotkey } else { "" });
    let said = if used.is_empty() && by_hand() { vec!["In your desktop's keyboard settings, add a key that runs: scenebrick --capture".to_string()] } else { vec![] };
    crate::studio::tell_keys(app, &said);
}

