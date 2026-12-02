// The screenshots folder itself: where it is, opening it in Explorer, and whether it syncs to the cloud.
use super::*;

/// True when the folder looks like it syncs to the cloud (every screenshot would upload too).
pub(super) fn is_cloud(p: &Path) -> bool {
    let s = p.to_string_lossy().to_lowercase();
    if s.contains("onedrive") || s.contains("dropbox") || s.contains("google drive") || s.contains("icloud") {
        return true;
    }
    ["OneDrive", "OneDriveCommercial", "OneDriveConsumer"].iter().any(|k| {
        std::env::var(k).map(|v| !v.is_empty() && s.starts_with(&v.to_lowercase())).unwrap_or(false)
    })
}

#[tauri::command(async)]
pub fn lib_open_folder(app: AppHandle, collection: Option<String>) -> Result<(), String> {
    let p = match collection {
        Some(c) if !c.is_empty() => existing_dir(&app, &c)?,
        _ => {
            let r = root(&app);
            std::fs::create_dir_all(&r).map_err(|e| e.to_string())?;
            r
        }
    };
    open_path(&p)
}

pub fn open_path(p: &Path) -> Result<(), String> {
    #[cfg(windows)]
    let cmd = "explorer";
    #[cfg(target_os = "macos")]
    let cmd = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let cmd = "xdg-open";
    std::process::Command::new(cmd).arg(p).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// A new screenshots folder. It must be a full path (a relative one would move with the working folder).
#[tauri::command(async)]
pub fn lib_set_root(app: AppHandle, path: String) -> Result<(), String> {
    /* only a folder the person picked in the app's own dialog: a page can't point the library somewhere else */
    if !crate::studio::allowed(&path) {
        return Err("Pick the folder with the Change button.".into());
    }
    let p = PathBuf::from(path.trim());
    if !p.is_absolute() {
        return Err("Pick a folder with its full path, for example C:\\Users\\you\\Pictures\\SceneBrick.".into());
    }
    std::fs::create_dir_all(&p).map_err(|e| format!("Can't use that folder: {e}"))?;
    let mut s = settings::load(&app);
    s.root = p.to_string_lossy().to_string();
    s.cloud_ok = false;
    settings::save(&app, &s)
}
