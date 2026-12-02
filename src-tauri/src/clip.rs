// Screen video: the page sends the recording in one-second pieces and they go straight to a file, so a long take never
// sits in memory. At the end the person picks where it goes; a cancelled save removes the file.
use std::io::Write;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

/// The recording being written: its temporary file and how many bytes it holds.
static CURRENT: std::sync::Mutex<Option<(PathBuf, std::fs::File, u64)>> = std::sync::Mutex::new(None);

/// 32 GB is several hours of 1080p; past it the recording stops rather than fill the disk.
const MAX_BYTES: u64 = 32 * 1024 * 1024 * 1024;

fn part_path(app: &AppHandle, ext: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(format!("recording.{ext}.part")))
}

#[tauri::command]
pub fn clip_begin(app: AppHandle, ext: String) -> Result<(), String> {
    let ext = if ext == "mp4" { "mp4" } else { "webm" };
    let mut cur = CURRENT.lock().unwrap();
    if let Some((p, _, _)) = cur.take() {
        let _ = std::fs::remove_file(p);
    }
    cleanup(&app);
    let path = part_path(&app, ext)?;
    let file = std::fs::File::create(&path).map_err(|e| e.to_string())?;
    *cur = Some((path, file, 0));
    Ok(())
}

/// Removes a recording left behind when Studio closed mid-take (it can be gigabytes). Runs at start and before a take.
pub fn cleanup(app: &AppHandle) {
    for ext in ["mp4", "webm"] {
        if let Ok(p) = part_path(app, ext) {
            let _ = std::fs::remove_file(p);
        }
    }
}

#[tauri::command]
pub fn clip_append(request: tauri::ipc::Request) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("No video data.".into()) };
    let mut cur = CURRENT.lock().unwrap();
    let Some((_, file, len)) = cur.as_mut() else { return Err("Nothing is recording.".into()) };
    if *len + bytes.len() as u64 > MAX_BYTES {
        return Err("The recording is too big for this disk budget (32 GB).".into());
    }
    file.write_all(bytes).map_err(|e| format!("Could not write the video: {e}"))?;
    *len += bytes.len() as u64;
    Ok(())
}

/// Closes the file and asks where to keep it. Returns the saved path, or an empty string when the person cancels.
#[tauri::command]
pub async fn clip_finish(app: AppHandle, name: String) -> Result<String, String> {
    use tauri_plugin_dialog::DialogExt;
    let Some((part, file, len)) = CURRENT.lock().unwrap().take() else { return Err("Nothing was recorded.".into()) };
    file.sync_all().map_err(|e| e.to_string())?;
    drop(file);
    if len == 0 {
        let _ = std::fs::remove_file(&part);
        return Err("Nothing was recorded.".into());
    }
    let ext = if part.to_string_lossy().contains(".mp4.") { "mp4" } else { "webm" };
    let name = crate::library::clean_name(&format!("{name}.{ext}"));
    let pick = app
        .dialog()
        .file()
        .set_file_name(&name)
        .add_filter(ext.to_uppercase(), &[ext])
        .blocking_save_file()
        .and_then(|p| p.into_path().ok());
    let Some(dest) = pick else {
        let _ = std::fs::remove_file(&part);
        return Ok(String::new());
    };
    if std::fs::rename(&part, &dest).is_err() {
        /* another drive: copy, then remove the temporary file */
        std::fs::copy(&part, &dest).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(&part);
    }
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
pub fn clip_abort() {
    if let Some((p, _, _)) = CURRENT.lock().unwrap().take() {
        let _ = std::fs::remove_file(p);
    }
}
