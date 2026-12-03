// Studio is the full workspace. It is made only when opened and destroyed when closed, so the tray stays a penny app.
use std::sync::Mutex;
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
        /* the page handles drops itself: Windows' file-drop handler would also stop dragging scenes and cards */
        .disable_drag_drop_handler()
        .build();
}

/// Window creation from a command must not run on the main thread (WebView2 can deadlock), hence `async`.
#[tauri::command(async)]
pub fn open_studio(app: AppHandle, route: Option<String>) {
    open(&app, route);
}

/// A message for the person when no page may be there to show it (the overlay just closed, Studio is shut): an open
/// Studio shows it at once; a closed one is opened and shows it as it starts.
static NOTICES: Mutex<Vec<String>> = Mutex::new(Vec::new());

pub fn notify(app: &AppHandle, msg: String) {
    if app.get_webview_window("studio").is_some() {
        let _ = app.emit("toast", msg);
        return;
    }
    NOTICES.lock().unwrap().push(msg);
    let a = app.clone();
    let _ = app.run_on_main_thread(move || open(&a, None));
}

#[tauri::command]
pub fn take_notices() -> Vec<String> {
    std::mem::take(&mut *NOTICES.lock().unwrap())
}

/// Files waiting for Studio: the ones SceneBrick was started with, then any a second launch hands over. Studio takes
/// them once, so closing and reopening it never opens the same file again, and a file sent while Studio is still
/// loading is not lost.
pub static PENDING: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Paths the person chose (start files, a second launch, the Open dialog): only these may be read, and only those
/// read may be saved over. A page can't make SceneBrick read or write any other file.
static ALLOWED: Mutex<Vec<String>> = Mutex::new(Vec::new());
static OPENED: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// Edited copies saved beside a picture in a collection folder outside the screenshots folder: only these may be
/// saved over there.
static EDITED: Mutex<Vec<String>> = Mutex::new(Vec::new());

pub fn allow(paths: &[String]) {
    ALLOWED.lock().unwrap().extend(paths.iter().cloned());
}

#[tauri::command]
pub fn start_files() -> Vec<String> {
    let files = std::mem::take(&mut *PENDING.lock().unwrap());
    allow(&files);
    files
}

pub fn allowed(path: &str) -> bool {
    ALLOWED.lock().unwrap().iter().any(|p| p == path)
}

/// An Open dialog run here, so every path it gives back is one the person picked: only those may be read.
/// `kind`: picture, drawing (pictures and SVG), project, audio, folder (where screenshots go).
#[tauri::command]
pub async fn pick(app: AppHandle, kind: String, multiple: bool) -> Vec<String> {
    use tauri_plugin_dialog::DialogExt;
    if kind == "folder" {
        let p: Vec<String> = app.dialog().file().set_title("Where should screenshots go?").blocking_pick_folder().and_then(|p| p.into_path().ok()).map(|p| vec![p.to_string_lossy().to_string()]).unwrap_or_default();
        allow(&p);
        return p;
    }
    let (title, name, ext): (&str, &str, &[&str]) = match kind.as_str() {
        "drawing" => ("Add a picture or an SVG", "Pictures and SVG", &["png", "jpg", "jpeg", "bmp", "gif", "webp", "svg"]),
        "project" => ("Open a SceneBrick project", "SceneBrick project", &["scenebrick"]),
        "audio" => ("Pick a voice recording", "Sound", &["mp3", "wav", "m4a", "aac", "ogg", "opus"]),
        _ => ("Open a picture", "Pictures", &["png", "jpg", "jpeg", "bmp", "gif", "webp", "ico"]),
    };
    let d = app.dialog().file().set_title(title).add_filter(name, ext);
    let paths: Vec<String> = if multiple {
        d.blocking_pick_files().unwrap_or_default().into_iter().filter_map(|p| p.into_path().ok()).map(|p| p.to_string_lossy().to_string()).collect()
    } else {
        d.blocking_pick_file().and_then(|p| p.into_path().ok()).map(|p| vec![p.to_string_lossy().to_string()]).unwrap_or_default()
    };
    allow(&paths);
    paths
}

/// Files the app was started with ("Edit with SceneBrick", Open with) or picked in a dialog: their bytes, read once.
#[tauri::command(async)]
pub fn read_start_file(path: String) -> Result<tauri::ipc::Response, String> {
    if !allowed(&path) {
        return Err("Open that file from Edit or with Windows' Open with.".into());
    }
    let lower = path.to_lowercase();
    let ok = [".png", ".jpg", ".jpeg", ".bmp", ".gif", ".webp", ".ico", ".svg", ".scene", ".scenebrick"].iter().any(|e| lower.ends_with(e));
    if !ok {
        return Err("SceneBrick opens pictures and .scene projects.".into());
    }
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    let cap: u64 = if lower.ends_with(".scenebrick") { 1024 } else { 200 };
    if meta.len() > cap * 1024 * 1024 {
        return Err("That file is too big to open.".into());
    }
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    if ![".scene", ".scenebrick", ".svg"].iter().any(|e| lower.ends_with(e)) {
        /* fully read once, so a damaged file is turned away here with a plain message */
        crate::library::decode(&bytes)?;
        OPENED.lock().unwrap().push(path);
    }
    Ok(tauri::ipc::Response::new(bytes))
}

/// Saves an edited picture over the file it was opened from (Edit's Save, like Paint). A picture in a collection goes
/// through the collection's rules (Evidence originals are never changed). PNG stays PNG; JPEG is written as JPEG;
/// other kinds become a new PNG beside the original, never over an existing file. Returns where it went.
#[tauri::command]
pub async fn write_start_file(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let path = crate::library::pct_decode(request.headers().get("x-path").and_then(|v| v.to_str().ok()).unwrap_or(""));
    if !OPENED.lock().unwrap().contains(&path) {
        return Err("That file was not opened here.".into());
    }
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else { return Err("Nothing to save.".into()) };
    let p = std::path::Path::new(&path);
    if let Some(it) = crate::library::replace_by_path(&app, p, png)? {
        let _ = app.emit("library-changed", ());
        return Ok(p.with_file_name(&it.file).to_string_lossy().to_string());
    }
    /* a picture in a collection folder SceneBrick is not using now (an old screenshots folder, a copy): its list and
       its Evidence originals can't be kept right from here, so the edit is saved as a new picture beside it */
    if crate::library::in_collection_folder(p) && !EDITED.lock().unwrap().contains(&path) {
        let t = crate::library::edited_beside(p);
        crate::library::write_atomic(&t, &crate::library::as_png(png)?)?;
        let s = t.to_string_lossy().to_string();
        OPENED.lock().unwrap().push(s.clone());
        /* saving again updates this copy, not a new one each time */
        EDITED.lock().unwrap().push(s.clone());
        return Ok(s);
    }
    let lower = path.to_lowercase();
    let (target, bytes) = if lower.ends_with(".png") {
        (p.to_path_buf(), crate::library::as_png(png)?)
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        let img = crate::library::decode(png)?.to_rgb8();
        let mut out = vec![];
        image::DynamicImage::ImageRgb8(img).write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Jpeg).map_err(|e| e.to_string())?;
        (p.to_path_buf(), out)
    } else {
        let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or("picture".into());
        let mut t = p.with_file_name(format!("{stem}.png"));
        let mut k = 2;
        while t.exists() {
            t = p.with_file_name(format!("{stem} ({k}).png"));
            k += 1;
        }
        (t, crate::library::as_png(png)?)
    };
    crate::library::write_atomic(&target, &bytes)?;
    let s = target.to_string_lossy().to_string();
    OPENED.lock().unwrap().push(s.clone());
    Ok(s)
}

/// Saves an export the page made (a Word file, a PDF, a long picture …) where the person picks. Returns the path, or
/// an empty string when they cancel.
#[tauri::command]
pub async fn save_file(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    use tauri_plugin_dialog::DialogExt;
    let name = request.headers().get("x-name").and_then(|v| v.to_str().ok()).unwrap_or("export").to_string();
    let raw = crate::library::pct_decode(&name);
    let (stem, ext) = crate::library::split_ext(&raw);
    let ext = ext.to_lowercase();
    let name = crate::library::clean_file_name(stem, &ext, "export");
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Nothing to save.".into()) };
    let mut d = app.dialog().file().set_file_name(&name);
    if !ext.is_empty() {
        d = d.add_filter(ext.to_uppercase(), &[ext.as_str()]);
    }
    let Some(path) = d.blocking_save_file().and_then(|p| p.into_path().ok()) else { return Ok(String::new()) };
    crate::library::write_atomic(&path, bytes)?;
    Ok(path.to_string_lossy().to_string())
}

/// One of Windows' own fonts, for PDFs with text the standard PDF fonts can't show (Bengali, Greek, Arabic …). Only
/// these names are served, read from the Windows Fonts folder; nothing is downloaded.
#[tauri::command(async)]
pub fn system_font(name: String) -> Result<tauri::ipc::Response, String> {
    const ALLOWED: [&str; 15] = [
        "segoeui.ttf", "segoeuib.ttf", "Nirmala.ttf", "NirmalaB.ttf", "Nirmala.ttc", "seguisym.ttf", "seguiemj.ttf", "arial.ttf", "arialbd.ttf",
        "msyh.ttc", "msyhbd.ttc", "YuGothM.ttc", "YuGothB.ttc", "malgun.ttf", "malgunbd.ttf",
    ];
    if !ALLOWED.contains(&name.as_str()) {
        return Err("Unknown font.".into());
    }
    let dir = std::env::var_os("WINDIR").map(std::path::PathBuf::from).unwrap_or_else(|| "C:\\Windows".into()).join("Fonts");
    std::fs::read(dir.join(&name)).map(tauri::ipc::Response::new).map_err(|_| format!("{name} is not on this PC."))
}

/// A sound file for Story's voiceover, picked with `pick`.
#[tauri::command(async)]
pub fn read_audio(path: String) -> Result<tauri::ipc::Response, String> {
    let lower = path.to_lowercase();
    if !allowed(&path) || ![".mp3", ".wav", ".m4a", ".aac", ".ogg", ".opus"].iter().any(|e| lower.ends_with(e)) {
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
