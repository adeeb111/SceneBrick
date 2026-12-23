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
    let (w, h) = fits(app);
    let _ = WebviewWindowBuilder::new(app, "studio", url)
        .title("SceneBrick")
        .inner_size(w, h)
        .min_inner_size(900.0, 600.0)
        .center()
        /* the page handles drops itself: Windows' file-drop handler would also stop dragging scenes and cards */
        .disable_drag_drop_handler()
        .build();
}

/// Studio's size: 1280 × 800, or what the screen has room for. A laptop at 125 or 150% has less than that, and the
/// bottom of the window (Quit) would be under the taskbar.
fn fits(app: &AppHandle) -> (f64, f64) {
    let Some(m) = app.cursor_position().ok().and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten()).or_else(|| app.primary_monitor().ok().flatten()) else { return (1280.0, 800.0) };
    let area = m.work_area().size.to_logical::<f64>(m.scale_factor());
    /* 40: the title bar and a little air */
    (1280f64.min(area.width - 16.0).max(900.0), 800f64.min(area.height - 40.0).max(600.0))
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
    if let Some(w) = app.get_webview_window("studio") {
        /* hidden ("Open faster") or minimized for the capture: it comes back first, or nobody would see the message */
        if w.is_visible().unwrap_or(true) && !w.is_minimized().unwrap_or(false) {
            let _ = app.emit("toast", msg);
        } else {
            let a = app.clone();
            let _ = app.run_on_main_thread(move || {
                open(&a, None);
                let _ = a.emit("toast", msg);
            });
        }
        return;
    }
    NOTICES.lock().unwrap().push(msg);
    let a = app.clone();
    let _ = app.run_on_main_thread(move || open(&a, None));
}

/// Something the person should know, but not worth opening Studio for: shown now if it is there, else when it next opens.
pub fn tell(app: &AppHandle, msg: String) {
    if app.get_webview_window("studio").is_some() {
        let _ = app.emit("toast", msg);
        return;
    }
    let mut n = NOTICES.lock().unwrap();
    if !n.contains(&msg) {
        n.push(msg);
    }
}

/// The same for the keys, all in one: only the last message is seen. What was said of them before counts no more.
pub fn tell_keys(app: &AppHandle, msgs: &[String]) {
    let mut last = KEYS_SAID.lock().unwrap();
    NOTICES.lock().unwrap().retain(|n| *n != *last);
    *last = msgs.join(" ");
    if !msgs.is_empty() {
        tell(app, last.clone());
    }
}
static KEYS_SAID: Mutex<String> = Mutex::new(String::new());

/// Asked once by each Studio page as it opens.
#[tauri::command]
pub fn take_notices() -> Vec<String> {
    /* a page that was there before and is not now (it crashed, or was loaded anew) can't end its recording: it is kept */
    crate::clip::studio_gone();
    std::mem::take(&mut *NOTICES.lock().unwrap())
}

/// Files waiting for Studio: the ones SceneBrick was started with, then any a second launch hands over. Studio takes
/// them once, so closing and reopening it never opens the same file again, and a file sent while Studio is still
/// loading is not lost.
pub static PENDING: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Paths the person chose (start files, a second launch, the Open dialog): only these may be read, and only those
/// read may be saved over. A page can't make SceneBrick read or write any other file.
/* a set: stepping through a folder of thousands allows the same names again and again */
static ALLOWED: Mutex<std::collections::BTreeSet<String>> = Mutex::new(std::collections::BTreeSet::new());
static OPENED: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Remembers a file opened here, once: opened again and again it stays one entry.
fn opened(path: String) {
    let mut o = OPENED.lock().unwrap();
    if !o.contains(&path) {
        o.push(path);
    }
}
/// Folders picked in the app's own dialog as somewhere Batch may write its results.
static OUT_DIRS: Mutex<Vec<std::path::PathBuf>> = Mutex::new(Vec::new());

const PICTURE_EXTS: [&str; 6] = ["png", "jpg", "jpeg", "bmp", "gif", "webp"];

/// The pictures straight inside a folder (not its subfolders), in name order, at most 5,000.
fn pictures_in(dir: &std::path::Path) -> Result<Vec<String>, String> {
    let mut list: Vec<String> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
        .map(|e| e.path())
        .filter(|p| p.extension().and_then(|x| x.to_str()).is_some_and(|x| PICTURE_EXTS.contains(&x.to_lowercase().as_str())))
        .map(|p| p.to_string_lossy().to_string())
        .take(5000)
        .collect();
    list.sort_by(|a, b| natural(&a.to_lowercase(), &b.to_lowercase()));
    Ok(list)
}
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

/// The pictures beside one the app was opened with, in the order Explorer shows them (names, numbers counted as
/// numbers), so the arrow keys step through a folder like a picture viewer. Only for a file already opened.
#[tauri::command(async)]
pub fn start_siblings(path: String) -> Result<Vec<String>, String> {
    /* a picture file only: an allowed folder (the screenshots folder) would open up its parent */
    if !allowed(&path) || !crate::viewer::is_picture(&path) || !std::path::Path::new(&path).is_file() {
        return Err("Open that file with Windows first.".into());
    }
    let list = pictures_in(std::path::Path::new(&path).parent().ok_or("No folder.")?)?;
    allow(&list);
    Ok(list)
}

/// "shot 2" before "shot 10": runs of digits compare as numbers.
pub fn natural(a: &str, b: &str) -> std::cmp::Ordering {
    let (mut x, mut y) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (x.peek().copied(), y.peek().copied()) {
            (None, None) => return std::cmp::Ordering::Equal,
            (None, _) => return std::cmp::Ordering::Less,
            (_, None) => return std::cmp::Ordering::Greater,
            (Some(c), Some(d)) if c.is_ascii_digit() && d.is_ascii_digit() => {
                let n = |it: &mut std::iter::Peekable<std::str::Chars>| {
                    let mut s = String::new();
                    while let Some(&c) = it.peek() {
                        if !c.is_ascii_digit() { break; }
                        s.push(c);
                        it.next();
                    }
                    s
                };
                let (p, q) = (n(&mut x), n(&mut y));
                let (p0, q0) = (p.trim_start_matches('0'), q.trim_start_matches('0'));
                let o = p0.len().cmp(&q0.len()).then_with(|| p0.cmp(q0));
                if o != std::cmp::Ordering::Equal {
                    return o;
                }
            }
            (Some(c), Some(d)) => {
                if c != d {
                    return c.cmp(&d);
                }
                x.next();
                y.next();
            }
        }
    }
}

pub fn allowed(path: &str) -> bool {
    ALLOWED.lock().unwrap().contains(path)
}

/// An Open dialog run here, so every path it gives back is one the person picked: only those may be read.
/// `kind`: picture, drawing (pictures and SVG), project, audio, folder (where screenshots go).
#[tauri::command]
pub async fn pick(app: AppHandle, kind: String, multiple: bool) -> Vec<String> {
    use tauri_plugin_dialog::DialogExt;
    let folder = |title: &str| app.dialog().file().set_title(title).blocking_pick_folder().and_then(|p| p.into_path().ok());
    if kind == "folder" {
        let p: Vec<String> = folder("Where should screenshots go?").map(|p| vec![p.to_string_lossy().to_string()]).unwrap_or_default();
        allow(&p);
        return p;
    }
    /* Batch: every picture in a folder, or a folder for its results */
    if kind == "pictures-folder" {
        let p = folder("Pick a folder of pictures").and_then(|d| pictures_in(&d).ok()).unwrap_or_default();
        allow(&p);
        return p;
    }
    if kind == "output" {
        let Some(d) = folder("Where should the results go?") else { return vec![] };
        /* never into a collection's own folder: its list and Evidence records would no longer match the files */
        let root = crate::library::root(&app);
        if crate::library::in_collection_folder(&d.join("x")) || d.starts_with(&root) || crate::library::inside(&root, &d) {
            app.dialog().message("Pick a folder outside the screenshots folder: results there would mix with collections.").title("Batch").blocking_show();
            return vec![];
        }
        { let mut o = OUT_DIRS.lock().unwrap(); if !o.contains(&d) { o.push(d.clone()); } }
        return vec![d.to_string_lossy().to_string()];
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
        opened(path);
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
        opened(s.clone());
        /* saving again updates this copy, not a new one each time */
        EDITED.lock().unwrap().push(s.clone());
        return Ok(s);
    }
    let lower = path.to_lowercase();
    let (target, bytes) = if lower.ends_with(".png") {
        (p.to_path_buf(), crate::library::as_png(png)?)
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        (p.to_path_buf(), crate::library::to_jpeg(png)?)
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
    opened(s.clone());
    Ok(s)
}

/// How often X was pressed, and the last press the page has answered.
static ASKED: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static ANSWERED: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// The window's X: the page closes it, or asks first when there is unsaved work. A page that does not answer (it hangs,
/// or never loaded) does not keep the window open.
pub fn ask_close(app: &AppHandle) {
    use std::sync::atomic::Ordering;
    let mine = ASKED.fetch_add(1, Ordering::SeqCst) + 1;
    let _ = app.emit_to("studio", "closing", ());
    let a = app.clone();
    std::thread::spawn(move || {
        /* long enough for a page that is only busy: its unsaved work would be lost */
        std::thread::sleep(std::time::Duration::from_secs(8));
        /* pressed again meanwhile: that press has its own 8 seconds */
        if ASKED.load(Ordering::SeqCst) == mine && ANSWERED.load(Ordering::SeqCst) != mine {
            if let Some(w) = a.get_webview_window("studio") {
                let _ = w.destroy();
            }
        }
    });
}

#[tauri::command]
pub fn studio_close(app: AppHandle, now: bool) {
    use std::sync::atomic::Ordering::SeqCst;
    ANSWERED.store(ASKED.load(SeqCst), SeqCst);
    if let Some(w) = app.get_webview_window("studio").filter(|_| now) {
        let _ = w.destroy();
    }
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
    if crate::library::is_kept(&app, &path) {
        return Err("That file belongs to a collection. Pick another name or folder.".into());
    }
    crate::library::write_atomic(&path, bytes)?;
    *LAST_SAVED.lock().unwrap() = Some(path.clone());
    Ok(path.to_string_lossy().to_string())
}

static LAST_SAVED: std::sync::Mutex<Option<std::path::PathBuf>> = std::sync::Mutex::new(None);

/// Opens the folder of the file `save_file` wrote last. The page names no path.
#[tauri::command(async)]
pub fn show_saved() -> Result<(), String> {
    let last = LAST_SAVED.lock().unwrap().clone();
    let dir = last.as_deref().and_then(std::path::Path::parent).ok_or("Nothing was saved yet.")?;
    crate::library::open_path(dir)
}

/// One Batch result, written into a folder picked with `pick("output")`. Never over an existing file: "name (2).jpg"
/// instead. PNG, JPEG and WebP only. Returns the file's name.
#[tauri::command(async)]
pub fn batch_write(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let h = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(crate::library::pct_decode).unwrap_or_default();
    let dir = std::path::PathBuf::from(h("x-dir"));
    if !OUT_DIRS.lock().unwrap().contains(&dir) {
        return Err("Pick the folder for the results again.".into());
    }
    let raw = h("x-name");
    let (stem, ext) = crate::library::split_ext(&raw);
    let ext = ext.to_lowercase();
    if !["png", "jpg", "jpeg", "webp"].contains(&ext.as_str()) {
        return Err("Results are PNG, JPEG or WebP.".into());
    }
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Nothing to save.".into()) };
    let path = free_name(&dir, &crate::library::clean_file_name(stem, &ext, "picture"));
    crate::library::write_atomic(&path, bytes)?;
    Ok(path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default())
}

/// `name` in `dir`, or "stem (2).ext", "stem (3).ext" … when it is taken.
pub fn free_name(dir: &std::path::Path, name: &str) -> std::path::PathBuf {
    let (stem, ext) = crate::library::split_ext(name);
    let mut p = dir.join(name);
    let mut n = 1;
    while p.exists() {
        n += 1;
        p = dir.join(if ext.is_empty() { format!("{stem} ({n})") } else { format!("{stem} ({n}).{ext}") });
    }
    p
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

