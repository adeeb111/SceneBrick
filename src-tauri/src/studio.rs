// Studio is the full workspace. It is made only when opened and destroyed when closed, so the tray stays a penny app.
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

/// Opens Studio (or brings it forward) and sends it to a place: "collect", "edit/<collection>/<file>", "draw" …
pub fn open(app: &AppHandle, route: Option<String>) {
    if let Some(w) = app.get_webview_window("studio") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        if let Some(r) = route {
            let _ = w.emit("route", r);
        }
        return;
    }
    let r = route.unwrap_or_default();
    let url = WebviewUrl::App(format!("index.html?view=studio#{r}").into());
    let _ = WebviewWindowBuilder::new(app, "studio", url)
        .title("SceneBrick")
        .inner_size(1280.0, 800.0)
        .min_inner_size(900.0, 600.0)
        .center()
        .build();
}

#[tauri::command]
pub fn open_studio(app: AppHandle, route: Option<String>) {
    open(&app, route);
}

/// Pictures opened from disk this session: only these may be saved back over themselves.
pub static OPENED: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// Saves an edited picture over the file it was opened from (Edit's Save, like Paint). PNG stays PNG; JPEG is written
/// as JPEG; other kinds are written as PNG beside the original.
#[tauri::command]
pub fn write_start_file(request: tauri::ipc::Request) -> Result<String, String> {
    let path = crate::library::pct_decode(request.headers().get("x-path").and_then(|v| v.to_str().ok()).unwrap_or(""));
    if !OPENED.lock().unwrap().contains(&path) {
        return Err("That file was not opened here.".into());
    }
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else { return Err("Nothing to save.".into()) };
    let lower = path.to_lowercase();
    let (target, bytes) = if lower.ends_with(".png") {
        (path.clone(), png.clone())
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        let img = crate::library::decode(png)?.to_rgb8();
        let mut out = vec![];
        image::DynamicImage::ImageRgb8(img).write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Jpeg).map_err(|e| e.to_string())?;
        (path.clone(), out)
    } else {
        let p = std::path::Path::new(&path).with_extension("png").to_string_lossy().to_string();
        (p, png.clone())
    };
    let tmp = format!("{target}.scenebrick-tmp");
    std::fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &target).map_err(|e| e.to_string())?;
    Ok(target)
}

/// Files the app was started with ("Edit with SceneBrick", Open with): their bytes, read once.
#[tauri::command]
pub fn read_start_file(path: String) -> Result<tauri::ipc::Response, String> {
    let lower = path.to_lowercase();
    let ok = [".png", ".jpg", ".jpeg", ".bmp", ".gif", ".webp", ".ico", ".scene", ".scenebrick"].iter().any(|e| lower.ends_with(e));
    if !ok {
        return Err("SceneBrick opens pictures and .scene projects.".into());
    }
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    let cap: u64 = if lower.ends_with(".scenebrick") { 1024 } else { 200 };
    if meta.len() > cap * 1024 * 1024 {
        return Err("That file is too big to open.".into());
    }
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    if !lower.ends_with(".scene") && !lower.ends_with(".scenebrick") {
        crate::library::dims(&bytes)?;
        OPENED.lock().unwrap().push(path);
    }
    Ok(tauri::ipc::Response::new(bytes))
}

/// Saves an export the page made (a Word file, a PDF, a long picture …) where the person picks. Returns the path, or
/// an empty string when they cancel.
#[tauri::command]
pub async fn save_file(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    use tauri_plugin_dialog::DialogExt;
    let name = request.headers().get("x-name").and_then(|v| v.to_str().ok()).unwrap_or("export").to_string();
    let name = crate::library::clean_name(&crate::library::pct_decode(&name));
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default();
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Nothing to save.".into()) };
    let mut d = app.dialog().file().set_file_name(&name);
    if !ext.is_empty() {
        d = d.add_filter(ext.to_uppercase(), &[ext.as_str()]);
    }
    let Some(path) = d.blocking_save_file().and_then(|p| p.into_path().ok()) else { return Ok(String::new()) };
    let tmp = path.with_extension("scenebrick-tmp");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

/// Shows a saved export in Explorer.
#[tauri::command]
pub fn reveal(path: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    crate::library::open_path(p.parent().unwrap_or(p))
}

/// A sound file for Story's voiceover.
#[tauri::command]
pub fn read_audio(path: String) -> Result<tauri::ipc::Response, String> {
    let lower = path.to_lowercase();
    if ![".mp3", ".wav", ".m4a", ".aac", ".ogg", ".opus"].iter().any(|e| lower.ends_with(e)) {
        return Err("Pick an MP3, WAV, M4A, AAC or OGG file.".into());
    }
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > 100 * 1024 * 1024 {
        return Err("That sound file is too big (100 MB at most).".into());
    }
    std::fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

pub fn file_args(args: impl Iterator<Item = String>) -> Vec<String> {
    args.filter(|a| !a.starts_with("--") && std::path::Path::new(a).is_file()).collect()
}

/// Files waiting for Studio: the ones SceneBrick was started with, then any a second launch hands over. Studio takes
/// them once, so closing and reopening it never opens the same file again, and a file sent while Studio is still
/// loading is not lost.
pub static PENDING: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

#[tauri::command]
pub fn start_files() -> Vec<String> {
    std::mem::take(&mut *PENDING.lock().unwrap())
}
