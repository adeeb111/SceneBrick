// The person's settings: one small JSON file in the app's own config folder. Nothing else is remembered.
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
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
    /// Closing Studio hides it instead of closing it, so it opens at once next time (uses more memory).
    pub keep_warm: bool,
    pub autostart: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            root: String::new(),
            active: String::new(),
            steps: false,
            autoclean_days: 0,
            hotkey: "PrintScreen".into(),
            job: String::new(),
            default_mode: "creative".into(),
            scatter: false,
            cloud_ok: false,
            theme: "system".into(),
            accent: "teal".into(),
            ocr_lang: "eng".into(),
            recipes: None,
            looks: None,
            keep_warm: false,
            autostart: false,
        }
    }
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

pub fn load(app: &AppHandle) -> Settings {
    file(app)
        .and_then(|f| std::fs::read_to_string(f).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save(app: &AppHandle, s: &Settings) -> Result<(), String> {
    let f = file(app).ok_or("no settings folder")?;
    if let Some(dir) = f.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = f.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &f).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_settings(app: AppHandle) -> Settings {
    load(&app)
}

#[tauri::command]
pub fn set_settings(app: AppHandle, settings: Settings) -> Result<(), String> {
    let old = load(&app);
    /* the page's copy can be out of date on what other commands own: the folder, the active collection and Steps */
    let settings = Settings { root: old.root.clone(), active: old.active.clone(), steps: old.steps, ..settings };
    save(&app, &settings)?;
    if old.hotkey != settings.hotkey {
        crate::hotkey::register(&app);
    }
    Ok(())
}
