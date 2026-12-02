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

/// Files the app was started with ("Edit with SceneBrick", Open with): their bytes, read once.
#[tauri::command]
pub fn read_start_file(path: String) -> Result<tauri::ipc::Response, String> {
    let lower = path.to_lowercase();
    let ok = [".png", ".jpg", ".jpeg", ".bmp", ".gif", ".webp", ".ico", ".scene"].iter().any(|e| lower.ends_with(e));
    if !ok {
        return Err("SceneBrick opens pictures and .scene projects.".into());
    }
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 512 * 1024 * 1024 {
        return Err("That file is too big to open.".into());
    }
    std::fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// Saves an export the page made (a Word file, a PDF, a long picture …) where the person picks. Returns the path, or
/// an empty string when they cancel.
#[tauri::command]
pub async fn save_file(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    use tauri_plugin_dialog::DialogExt;
    let name = request.headers().get("x-name").and_then(|v| v.to_str().ok()).unwrap_or("export").to_string();
    let name = crate::library::clean_name(&name);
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

pub fn file_args(args: impl Iterator<Item = String>) -> Vec<String> {
    args.filter(|a| !a.starts_with("--") && std::path::Path::new(a).is_file()).collect()
}

#[tauri::command]
pub fn start_files() -> Vec<String> {
    file_args(std::env::args().skip(1))
}
