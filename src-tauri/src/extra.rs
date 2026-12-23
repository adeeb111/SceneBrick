// Small things around the app: crash recovery files, starting with Windows, and handing a PDF to PDFBrick.
use tauri::{AppHandle, Manager};

fn recovery_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("recovery");
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

/// Unsaved work, written a few seconds after a change by Edit, Draw and Story. `key` names the piece of work.
#[tauri::command(async)]
pub fn recovery_write(app: AppHandle, key: String, json: String) -> Result<(), String> {
    let name = crate::library::clean_name(&key);
    if name.is_empty() || json.len() > 300 * 1024 * 1024 {
        return Err("Can't keep that.".into());
    }
    let d = recovery_dir(&app)?;
    crate::library::write_atomic(&d.join(format!("{name}.json")), json.as_bytes())
}

/// Work a crash left behind, asked for once as Studio opens. Each is put aside under a name of its own ("story-old1"), so
/// new work, which is kept as "story", never writes over it or clears it.
#[tauri::command]
pub fn recovery_list(app: AppHandle) -> Vec<(String, u64)> {
    recovery_dir(&app).map(|d| set_aside(&d)).unwrap_or_default()
}

/// Work put aside is opened: it is the kept work of its page again. Returns that page's key.
#[tauri::command]
pub fn recovery_take(app: AppHandle, key: String) -> Result<String, String> {
    take_back(&recovery_dir(&app)?, &crate::library::clean_name(&key))
}

fn take_back(d: &std::path::Path, key: &str) -> Result<String, String> {
    let kind = key.split("-old").next().unwrap_or(key).to_string();
    if kind == key {
        return Ok(kind);
    }
    /* a newer one was written meanwhile: it is set aside too, not overwritten (a rename here replaces without asking) */
    let now = d.join(format!("{kind}.json"));
    if now.exists() {
        let to = (1..1000).map(|k| d.join(format!("{kind}-old{k}.json"))).find(|p| !p.exists()).ok_or("Too many kept edits.")?;
        std::fs::rename(&now, to).map_err(|e| e.to_string())?;
    }
    std::fs::rename(d.join(format!("{key}.json")), d.join(format!("{kind}.json"))).map_err(|e| e.to_string())?;
    Ok(kind)
}

fn set_aside(d: &std::path::Path) -> Vec<(String, u64)> {
    for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
        let n = e.file_name().to_string_lossy().to_string();
        if let Some(key) = n.strip_suffix(".json").filter(|k| !k.starts_with('.') && !k.contains("-old")) {
            if let Some(to) = (1..1000).map(|k| d.join(format!("{key}-old{k}.json"))).find(|p| !p.exists()) {
                let _ = std::fs::rename(e.path(), to);
            }
        }
    }
    std::fs::read_dir(d)
        .map(|rd| {
            rd.flatten()
                .filter_map(|e| {
                    let n = e.file_name().to_string_lossy().to_string();
                    let key = n.strip_suffix(".json")?.to_string();
                    let t = e.metadata().ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
                    Some((key, t))
                })
                .collect()
        })
        .unwrap_or_default()
}

#[tauri::command]
pub fn recovery_read(app: AppHandle, key: String) -> Result<String, String> {
    std::fs::read_to_string(recovery_dir(&app)?.join(format!("{}.json", crate::library::clean_name(&key)))).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn recovery_clear(app: AppHandle, key: String) {
    if let Ok(d) = recovery_dir(&app) {
        let _ = std::fs::remove_file(d.join(format!("{}.json", crate::library::clean_name(&key))));
    }
}

/// Starts SceneBrick with Windows, in the tray (HKCU Run: per user, no admin). Off by default.
#[tauri::command]
pub fn set_autostart(on: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        if crate::packaged::yes() {
            return crate::packaged::start_with_windows(on);
        }
        use winreg::enums::HKEY_CURRENT_USER;
        let run = winreg::RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey_with_flags("Software\\Microsoft\\Windows\\CurrentVersion\\Run", winreg::enums::KEY_SET_VALUE)
            .map_err(|e| e.to_string())?;
        if on {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            run.set_value("SceneBrick", &format!("\"{}\" --tray", exe.display())).map_err(|e| e.to_string())?;
        } else {
            let _ = run.delete_value("SceneBrick");
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = on;
        Err("Starting with the computer is set up on Windows only.".into())
    }
}

/// Whether Windows starts SceneBrick at sign-in (None: not known here).
pub fn autostart_on() -> Option<bool> {
    #[cfg(windows)]
    {
        if crate::packaged::yes() {
            return crate::packaged::starts_with_windows();
        }
        let run = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run").ok()?;
        Some(run.get_value::<String, _>("SceneBrick").is_ok())
    }
    #[cfg(not(windows))]
    None
}

/// Where PDFBrick is installed for this user, if it is.
fn pdfbrick_exe() -> Option<std::path::PathBuf> {
    let local = dirs::data_local_dir()?;
    ["PDFBrick\\PDFBrick.exe", "PDFBrick\\pdfbrick.exe", "Programs\\PDFBrick\\PDFBrick.exe", "Programs\\PDFBrick\\pdfbrick.exe"]
        .iter()
        .map(|p| local.join(p))
        .find(|p| p.is_file())
}

/// Removes PDFs handed to PDFBrick more than a day ago (PDFBrick has saved its own copy by then). Runs at start.
pub fn cleanup_temp() {
    let cut = std::time::SystemTime::now() - std::time::Duration::from_secs(86_400);
    if let Ok(rd) = std::fs::read_dir(std::env::temp_dir()) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            let old = e.metadata().and_then(|m| m.modified()).map(|t| t < cut).unwrap_or(false);
            if n.starts_with("SceneBrick ") && n.ends_with(".pdf") && old {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

/// Opens a PDF SceneBrick made in PDFBrick (a temporary copy; PDFBrick saves it wherever the person chooses).
#[tauri::command]
pub fn open_in_pdfbrick(request: tauri::ipc::Request) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(pdf) = request.body() else { return Err("Nothing to open.".into()) };
    let exe = pdfbrick_exe().ok_or("PDFBrick isn't installed on this PC.")?;
    let f = std::env::temp_dir().join(format!("SceneBrick {}.pdf", crate::library::now_ms()));
    std::fs::write(&f, pdf).map_err(|e| e.to_string())?;
    std::process::Command::new(exe).arg(crate::packaged::real(f)).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Opens Windows' Default apps page, where the person can make SceneBrick their picture editor (Windows does not let
/// apps set this themselves).
#[tauri::command]
pub fn open_default_apps() -> Result<(), String> {
    #[cfg(windows)]
    /* Windows 11 opens SceneBrick's own page there (its name in RegisteredApplications); older Windows shows the list */
    return std::process::Command::new("explorer")
        .arg(crate::packaged::app_id().map_or("ms-settings:defaultapps?registeredAppUser=SceneBrick".into(), |id| format!("ms-settings:defaultapps?registeredAUMID={id}")))
        .spawn().map(|_| ()).map_err(|e| e.to_string());
    #[cfg(not(windows))]
    Err("This is a Windows setting.".into())
}

#[cfg(test)]
mod recovery_tests {
    use super::*;

    #[test]
    fn work_left_for_later_is_not_touched_by_new_work() {
        let d = std::env::temp_dir().join(format!("sb-rec-{}", crate::library::now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("story.json"), "old").unwrap();
        assert_eq!(set_aside(&d)[0].0, "story-old1");
        /* "Later", then a new story crashes too */
        std::fs::write(d.join("story.json"), "new").unwrap();
        let mut keys: Vec<String> = set_aside(&d).into_iter().map(|x| x.0).collect();
        keys.sort();
        assert_eq!(keys, ["story-old1", "story-old2"]);
        assert_eq!(take_back(&d, "story-old1").unwrap(), "story");
        assert_eq!(std::fs::read_to_string(d.join("story.json")).unwrap(), "old");
        assert!(d.join("story-old2.json").exists());
        let _ = std::fs::remove_dir_all(&d);
    }
}
