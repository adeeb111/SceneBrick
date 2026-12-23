// The person's settings: one small JSON file in the app's own config folder. Nothing else is remembered.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Settings {
    /// Where screenshots go. Empty: Pictures\SceneBrick.
    pub root: String,
    /// The collection new captures go into.
    pub active: String,
    /// Steps mode: every capture is numbered, marked where the mouse was and given a caption line.
    pub steps: bool,
    /// Move captures older than this many days to the Recycle bin (0 = never). Evidence collections are never moved.
    pub autoclean_days: u32,
    /// The capture hotkey, in Tauri's shortcut words.
    pub hotkey: String,
    /// The key that opens Desk; empty: none.
    pub desk_hotkey: String,
    /// The key that starts Live Draw; empty: none.
    pub draw_hotkey: String,
    /// "What do you do?" from the first run: decides which device icons Draw shows first.
    pub job: String,
    /// New projects start in Evidence or Creative mode.
    pub default_mode: String,
    /// Folder view: neat cards or scattered instant photos.
    pub scatter: bool,
    /// The person has been told the folder is synced to the cloud and chose to keep it there.
    pub cloud_ok: bool,
    pub theme: String,
    /// The accent colour: teal, blue, green, amber, rose or graphite.
    pub accent: String,
    /// The language OCR reads ("eng", or two joined: "ben+eng").
    pub ocr_lang: String,
    /// Automate's recipes, as the page wrote them. None until the person changes them: the page shows its starters.
    pub recipes: Option<Vec<serde_json::Value>>,
    /// Looks the person saved in Edit (each a name and an edit list).
    pub looks: Option<Vec<serde_json::Value>>,
    /// Batch presets: a name, the steps and where the results go.
    pub batch: Option<Vec<serde_json::Value>>,
    /// Closing Studio hides it instead of closing it, so it opens at once next time (uses more memory).
    pub keep_warm: bool,
    pub autostart: bool,
    /// A picture opened from Windows (double-click, Open with): "view" (Quick view) or "edit".
    pub open_with: String,
    /// A small note in the corner after a capture is saved while Studio is not on screen.
    pub note_after_save: bool,
    /// Save in Edit no longer asks before it writes over a screenshot for the first time.
    pub replace_ok: bool,
    /// The first-start question about Print Screen has been answered (it is asked once).
    pub prtsc_asked: bool,
    /// SceneBrick took Print Screen from Windows (so a reinstall that gave it back can ask again).
    pub prtsc_taken: bool,
    /// Private details are covered in pictures and taken out of text before an AI app gets them.
    pub mcp_hide: bool,
    /// Words never shown to AI apps, one a line, whatever `mcp_hide` says.
    pub mcp_words: String,
    /// Draw offers the tools of the programs below. Off until the person turns it on.
    pub mcp_client: bool,
    /// The tool programs the person added (only `mcp_set_servers` changes them).
    pub mcp_servers: Vec<crate::mcp::Server>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            root: String::new(),
            active: String::new(),
            steps: false,
            autoclean_days: 0,
            hotkey: "PrintScreen".into(),
            desk_hotkey: "Shift+PrintScreen".into(),
            draw_hotkey: "Ctrl+Shift+D".into(),
            job: String::new(),
            default_mode: "creative".into(),
            scatter: false,
            cloud_ok: false,
            theme: "system".into(),
            accent: "teal".into(),
            ocr_lang: "eng".into(),
            recipes: None,
            looks: None,
            batch: None,
            keep_warm: false,
            open_with: "view".into(),
            note_after_save: true,
            replace_ok: false,
            prtsc_asked: false,
            prtsc_taken: false,
            autostart: false,
            mcp_hide: true,
            mcp_words: String::new(),
            mcp_client: false,
            mcp_servers: vec![],
        }
    }
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

/// One change to the settings at a time: two commands changing different settings can't undo each other.
static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub fn load(app: &AppHandle) -> Settings {
    file(app).map(|f| load_from(&f)).unwrap_or_default()
}

fn load_from(f: &Path) -> Settings {
    read(f).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

/// A backup or sync program can hold the file for a moment: a few quick tries.
fn read(f: &Path) -> std::io::Result<Vec<u8>> {
    let mut tries = 0;
    loop {
        match std::fs::read(f) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound && tries < 5 => tries += 1,
            r => return r,
        }
        std::thread::sleep(std::time::Duration::from_millis(30));
    }
}

/// For Studio, which saves what it was given with one thing changed: never the defaults in place of a file that is there.
fn for_studio(f: &Path) -> Result<Settings, String> {
    match read(f) {
        Ok(b) => Ok(serde_json::from_slice(&b).unwrap_or_default()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Settings::default()),
        Err(e) => Err(format!("The settings could not be read: {e}")),
    }
}

/// Loads the settings, changes them and saves them, under one lock. Returns what was saved.
pub fn update(app: &AppHandle, change: impl FnOnce(&mut Settings)) -> Result<Settings, String> {
    update_at(&file(app).ok_or("no settings folder")?, change)
}

fn update_at(f: &Path, change: impl FnOnce(&mut Settings)) -> Result<Settings, String> {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(dir) = f.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    /* a settings file that can't be read is kept beside it before it is ever written over */
    let mut s = match read(f) {
        Ok(old) => match serde_json::from_slice(&old) {
            Ok(s) => s,
            Err(_) => {
                crate::library::keep_damaged(f, &old)?;
                Settings::default()
            }
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Settings::default(),
        /* there, but held by another program for a moment: the defaults must not be written over it */
        Err(e) => return Err(format!("The settings could not be read, so nothing was changed: {e}")),
    };
    change(&mut s);
    /* a name of its own, so a second SceneBrick saving at the same moment never shares the file */
    let tmp = f.with_file_name(format!(".settings.{}-{}.tmp", std::process::id(), crate::library::now_ms()));
    let bytes = serde_json::to_vec_pretty(&s).map_err(|e| e.to_string())?;
    let put = || -> std::io::Result<()> {
        use std::io::Write;
        let mut t = std::fs::File::create(&tmp)?;
        t.write_all(&bytes)?;
        /* on the disk before the rename, or a power cut can leave an empty file under the right name */
        t.sync_all()?;
        drop(t);
        std::fs::rename(&tmp, f)
    };
    put().map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(s)
}

#[tauri::command]
pub fn get_settings(app: AppHandle) -> Result<Settings, String> {
    let s = for_studio(&file(&app).ok_or("no settings folder")?)?;
    /* what Windows has, not what was picked once: an uninstall or another program can have taken it out */
    Ok(Settings { autostart: crate::extra::autostart_on().unwrap_or(s.autostart), ..s })
}

#[tauri::command]
pub fn set_settings(app: AppHandle, settings: Settings) -> Result<(), String> {
    let (mut old, mut hid) = ((String::new(), String::new(), String::new()), (false, String::new()));
    let saved = update(&app, |s| {
        old = (s.hotkey.clone(), s.desk_hotkey.clone(), s.draw_hotkey.clone());
        hid = (s.mcp_hide, s.mcp_words.clone());
        /* the page's copy can be out of date on what other commands own: the folder, the active collection, Steps and the
           AI tool programs */
        *s = Settings { root: s.root.clone(), active: s.active.clone(), steps: s.steps, mcp_servers: s.mcp_servers.clone(), ..settings };
    })?;
    if hid != (saved.mcp_hide, saved.mcp_words) {
        crate::door::forget_answers();
    }
    if old != (saved.hotkey, saved.desk_hotkey, saved.draw_hotkey) {
        crate::hotkey::register(&app);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_that_cannot_be_read_are_never_replaced_by_defaults() {
        /* a folder in its place: there, and not readable as a file */
        let f = std::env::temp_dir().join(format!("sb-held-{}", crate::library::now_ms())).join("settings.json");
        std::fs::create_dir_all(&f).unwrap();
        assert!(update_at(&f, |s| s.steps = true).unwrap_err().contains("nothing was changed"));
        assert!(f.is_dir());
        assert!(for_studio(&f).is_err() && for_studio(&f.with_file_name("none")).is_ok());
        let _ = std::fs::remove_dir_all(f.parent().unwrap());
    }

    #[test]
    fn a_damaged_settings_file_is_kept_before_it_is_written_over() {
        let d = std::env::temp_dir().join(format!("sb-set-{}", crate::library::now_ms()));
        let f = d.join("settings.json");
        update_at(&f, |s| s.steps = true).unwrap();
        assert!(load_from(&f).steps);
        std::fs::write(&f, b"{ broken").unwrap();
        assert!(!load_from(&f).steps, "unreadable: the defaults are used");
        update_at(&f, |s| s.accent = "blue".into()).unwrap();
        update_at(&f, |s| s.accent = "rose".into()).unwrap();
        let names: Vec<String> = std::fs::read_dir(&d).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        let bad: Vec<&String> = names.iter().filter(|n| n.starts_with("settings.json.bad-")).collect();
        assert_eq!(bad.len(), 1);
        assert_eq!(std::fs::read(d.join(bad[0])).unwrap(), b"{ broken");
        assert!(!names.iter().any(|n| n.ends_with(".tmp")));
        assert_eq!(load_from(&f).accent, "rose");
        let _ = std::fs::remove_dir_all(&d);
    }
}
