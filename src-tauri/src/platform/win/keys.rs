// Print Screen on Windows.
use super::packaged;
use crate::hotkey::{keep_fallback, FALLBACK};
use crate::settings::Settings;

/* set once Print Screen is taken from Windows in this run (the sign-out mark below is the lasting one; this covers a PC
   where it can't be written) */
static TOOK_THIS_RUN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Windows' "Use the Print screen key to open screen capture" setting, if it has been set.
fn setting() -> Option<u32> {
    let key = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey("Control Panel\\Keyboard").ok()?;
    key.get_value::<u32, _>("PrintScreenKeyForSnippingEnabled").ok()
}

/// Not set: it is on by default in Windows 11.
pub fn system_has_it() -> bool {
    setting() != Some(0)
}

/* ---------- Print Screen: one click to have it open SceneBrick, and one to give it back ---------- */
/* Windows keeps "Use the Print screen key to open screen capture" in the person's own registry (no admin). What it was
   before is kept beside it, so giving the key back (or uninstalling, see hooks.nsh) puts it exactly as it was. */
const KEYBOARD: &str = "Control Panel\\Keyboard";
const VALUE: &str = "PrintScreenKeyForSnippingEnabled";
const OURS: &str = "Software\\SceneBrick";
const WAS: &str = "PrintScreenWas";
/* a volatile key: Windows removes it at sign-out, which is when Print Screen starts reaching SceneBrick. Until then
   Ctrl+Shift+X stays, even if SceneBrick is restarted or updated in between. */
const UNTIL_SIGN_OUT: &str = "Software\\SceneBrick\\UntilSignOut";

fn mark_until_sign_out() {
    use winreg::enums::*;
    let _ = winreg::RegKey::predef(HKEY_CURRENT_USER).create_subkey_with_options_flags(UNTIL_SIGN_OUT, REG_OPTION_VOLATILE, KEY_WRITE);
}

pub fn waiting() -> bool {
    if winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(UNTIL_SIGN_OUT).is_ok() {
        return true;
    }
    TOOK_THIS_RUN.load(std::sync::atomic::Ordering::Relaxed)
}

fn was() -> Option<String> {
    /* what setup's copy took is setup's to give back: Windows keeps a Store copy's registry writes to itself */
    if packaged::yes() {
        return None;
    }
    let k = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(OURS).ok()?;
    k.get_value::<String, _>(WAS).ok()
}

pub fn taken() -> bool {
    was().is_some()
}

/// A Store copy can't change Windows' setting.
pub fn by_hand() -> bool {
    packaged::yes()
}

/// Windows lets go of Print Screen at the next sign-in only: asking again changes nothing.
pub fn tries() -> u32 {
    0
}

/// Whether Ctrl+Shift+X is kept as well as the chosen key.
pub fn second_too(want: &str) -> bool {
    keep_fallback(want, setting(), waiting() || packaged::yes())
}

/// Windows' setting is turned off, and what it was is kept. False: only its page was opened.
pub fn take(_keys: &[&str]) -> Result<bool, String> {
    if packaged::yes() {
        std::process::Command::new("explorer").arg("ms-settings:easeofaccess-keyboard").spawn().map_err(|e| e.to_string())?;
        return Ok(false);
    }
    use winreg::{enums::*, RegKey};
    let cu = RegKey::predef(HKEY_CURRENT_USER);
    let before = setting().map(|v| v.to_string()).unwrap_or_else(|| "unset".into());
    if was().is_none() {
        let (ours, _) = cu.create_subkey(OURS).map_err(|e| e.to_string())?;
        ours.set_value(WAS, &before).map_err(|e| e.to_string())?;
    }
    let (kb, _) = cu.create_subkey(KEYBOARD).map_err(|e| e.to_string())?;
    kb.set_value(VALUE, &0u32).map_err(|e| e.to_string())?;
    if before != "0" {
        mark_until_sign_out();
    }
    TOOK_THIS_RUN.store(true, std::sync::atomic::Ordering::Relaxed);
    Ok(true)
}

pub fn give_back() -> Result<(), String> {
    let Some(before) = was() else { return Ok(()) };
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
    Ok(())
}

pub fn ask_again(s: &Settings) -> bool {
    !packaged::yes() && s.prtsc_taken && was().is_none() && system_has_it()
}

/// The question of the first start and what its Yes is called; None: nothing to ask.
pub fn question(s: &Settings) -> Option<(String, &'static str)> {
    if !s.hotkey.eq_ignore_ascii_case("PrintScreen") || !system_has_it() {
        return None;
    }
    Some(if packaged::yes() {
        (format!("Print Screen opens Windows' own capture tool now. To use it for SceneBrick, turn off \"Use the Print screen key to open screen capture\" in Windows' settings, then sign out and in once.\n\n{FALLBACK} works at any time."), "Open Windows' settings")
    } else {
        (format!("Print Screen opens Windows' own capture tool now. Use it for SceneBrick instead?\n\nIt works after you sign out and in once; {FALLBACK} works until then. You can give it back in Settings at any time."), "Use Print Screen")
    })
}

/// Windows lets a program have its keys itself.
pub fn through_desktop(_app: &tauri::AppHandle) -> bool {
    false
}
