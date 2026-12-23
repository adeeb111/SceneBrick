// Send to phone, without a server: Windows' own Share panel (Nearby sharing, Phone Link, Mail and the apps that take
// pictures). Nothing listens on the network, so there is no firewall prompt, and SceneBrick itself uploads nothing.
// The other way round, the phone sends to the PC with its own sharing and "Add pictures" brings the files in.
use crate::library;
use tauri::{AppHandle, WebviewWindow};

/// Pictures that may be shared: inside the screenshots folder, one collection at a time.
fn item_paths(app: &AppHandle, collection: &str, files: &[String]) -> Result<Vec<std::path::PathBuf>, String> {
    if files.is_empty() || files.len() > 100 {
        return Err("Pick between 1 and 100 pictures.".into());
    }
    files.iter().map(|f| library::item_path(app, collection, f)).collect()
}

/// Drags pictures out of Collect into another app or a folder. Like Send to phone, what leaves is a pixels-only copy
/// named like the picture. The drag itself runs on the main thread, where Windows wants it.
#[tauri::command(async)]
pub fn drag_items(app: AppHandle, window: WebviewWindow, collection: String, files: Vec<String>) -> Result<(), String> {
    let paths = clean_copies(&app, &item_paths(&app, &collection, &files)?, "drag")?;
    let icon = library::item_path(&app, &collection, &files[0]).ok().map(|p| p.with_file_name(library::THUMBS).join(format!("{}.jpg", files[0]))).filter(|p| p.exists()).unwrap_or_else(|| paths[0].clone());
    drag(&app, window, paths, icon)
}

/// Drags the picture Quick view is showing: the file itself, as Explorer would.
#[tauri::command(async)]
pub fn drag_file(app: AppHandle, window: WebviewWindow, path: String) -> Result<(), String> {
    if !crate::studio::allowed(&path) || !crate::viewer::is_picture(&path) {
        return Err("Only the picture shown can be dragged.".into());
    }
    let p = std::path::PathBuf::from(&path);
    drag(&app, window, vec![p.clone()], p)
}

/// The page is told when the drag is over ("drag-done"), so a drop of our own file back onto SceneBrick is ignored.
fn drag(app: &AppHandle, window: WebviewWindow, paths: Vec<std::path::PathBuf>, icon: std::path::PathBuf) -> Result<(), String> {
    use tauri::Emitter;
    app.run_on_main_thread(move || {
        let w = window.clone();
        let done = move |_: drag::DragResult, _: drag::CursorPosition| {
            let _ = w.emit_to(w.label(), "drag-done", ());
        };
        #[cfg(windows)]
        let r = drag::start_drag(&window, drag::DragItem::Files(paths), drag::Image::File(icon), done, drag::Options::default());
        #[cfg(not(windows))]
        let r = match window.gtk_window() {
            Ok(g) => drag::start_drag(&g, drag::DragItem::Files(paths), drag::Image::File(icon), done, drag::Options::default()),
            Err(_) => Err(drag::Error::FailedToStartDrag),
        };
        if r.is_err() {
            let _ = window.emit_to(window.label(), "drag-done", ());
        }
    })
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn share_items(app: AppHandle, window: WebviewWindow, collection: String, files: Vec<String>) -> Result<(), String> {
    let paths = clean_copies(&app, &item_paths(&app, &collection, &files)?, "share")?;
    show(&window, &collection, paths)
}

/// Removes copies handed over more than a day ago.
pub fn clean_old(app: &AppHandle) {
    use tauri::Manager;
    let Ok(cache) = app.path().app_cache_dir() else { return };
    let cut = std::time::SystemTime::now() - std::time::Duration::from_secs(86_400);
    for sub in ["share", "drag"] {
        for e in std::fs::read_dir(cache.join(sub)).into_iter().flatten().flatten() {
            if e.metadata().and_then(|m| m.modified()).is_ok_and(|t| t < cut) {
                let _ = if e.path().is_dir() { std::fs::remove_dir_all(e.path()) } else { std::fs::remove_file(e.path()) };
            }
        }
    }
}

/// What is shared is a copy with the pixels only: a picture brought in from elsewhere can carry where and when it was
/// taken, and that must not leave with it. The copies live in the app's own temporary folder, each time in a folder of
/// their own: the other app gets only their paths, and may still be reading (an upload) when the next drag begins.
fn clean_copies(app: &AppHandle, paths: &[std::path::PathBuf], sub: &str) -> Result<Vec<std::path::PathBuf>, String> {
    use tauri::Manager;
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join(sub).join(library::now_ms().to_string());
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    paths
        .iter()
        .zip(share_names(paths))
        .map(|(p, name)| {
            let png = library::pixels_only(&std::fs::read(p).map_err(|e| e.to_string())?)?;
            let out = dir.join(name);
            std::fs::write(&out, png).map_err(|e| e.to_string())?;
            Ok(crate::packaged::real(out))
        })
        .collect()
}

/// The copies' names: each picture's own name as PNG, with " (2)", " (3)" … when two would be the same (a.jpg and
/// a.png both become a.png), so one never replaces another.
fn share_names(paths: &[std::path::PathBuf]) -> Vec<String> {
    let mut used = std::collections::HashSet::new();
    paths
        .iter()
        .map(|p| {
            let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or("picture".into());
            let mut name = format!("{stem}.png");
            let mut k = 2;
            while !used.insert(name.to_lowercase()) {
                name = format!("{stem} ({k}).png");
                k += 1;
            }
            name
        })
        .collect()
}

#[cfg(windows)]
fn show(window: &WebviewWindow, title: &str, paths: Vec<std::path::PathBuf>) -> Result<(), String> {
    use windows::core::{AgileReference, Interface, HSTRING};
    use windows::Storage::{IStorageItem, StorageFile};

    /* Files are looked up here, off the window's thread, so the Share panel never waits on the disk. Agile references
       carry them to the window's thread. */
    let mut items: Vec<AgileReference<IStorageItem>> = vec![];
    for p in &paths {
        let f = StorageFile::GetFileFromPathAsync(&HSTRING::from(p.as_os_str()))
            .and_then(|op| op.join())
            .map_err(|e| format!("Windows could not open {}: {e}", p.display()))?;
        let it = f.cast::<IStorageItem>().map_err(|e| e.to_string())?;
        items.push(AgileReference::new(&it).map_err(|e| e.to_string())?);
    }
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let title = if paths.len() == 1 {
        paths[0].file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
    } else {
        format!("{} pictures from {title}", paths.len())
    };
    let (tx, rx) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(open_panel(hwnd, &title, items));
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(std::time::Duration::from_secs(10)).map_err(|_| "The Share panel did not open.".to_string())?
}

/// Must run on the window's own thread. Each share replaces the previous handler, so one window has one at a time.
#[cfg(windows)]
fn open_panel(hwnd: isize, title: &str, items: Vec<windows::core::AgileReference<windows::Storage::IStorageItem>>) -> Result<(), String> {
    use windows::core::HSTRING;
    use windows::ApplicationModel::DataTransfer::{DataRequestedEventArgs, DataTransferManager};
    use windows::Foundation::TypedEventHandler;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Shell::IDataTransferManagerInterop;

    static TOKEN: std::sync::Mutex<Option<(isize, i64)>> = std::sync::Mutex::new(None);
    let hwnd = HWND(hwnd as *mut core::ffi::c_void);
    let err = |e: windows::core::Error| format!("Windows Share is not available here: {}", e.message());
    let interop = windows::core::factory::<DataTransferManager, IDataTransferManagerInterop>().map_err(err)?;
    let dtm: DataTransferManager = unsafe { interop.GetForWindow(hwnd) }.map_err(err)?;
    if let Some((h, t)) = TOKEN.lock().unwrap().take() {
        if h == hwnd.0 as isize {
            let _ = dtm.RemoveDataRequested(t);
        }
    }
    let title = HSTRING::from(title);
    let token = dtm
        .DataRequested(&TypedEventHandler::<DataTransferManager, DataRequestedEventArgs>::new(move |_, args| {
            if let Some(args) = args.as_ref() {
                let data = args.Request()?.Data()?;
                data.Properties()?.SetTitle(&title)?;
                let files = items.iter().map(|r| r.resolve().map(Some)).collect::<windows::core::Result<Vec<_>>>()?;
                let list: windows_collections::IIterable<windows::Storage::IStorageItem> = files.into();
                data.SetStorageItemsReadOnly(&list)?;
            }
            Ok(())
        }))
        .map_err(err)?;
    *TOKEN.lock().unwrap() = Some((hwnd.0 as isize, token));
    unsafe { interop.ShowShareUIForWindow(hwnd) }.map_err(err)
}

#[cfg(not(windows))]
fn show(_window: &WebviewWindow, _title: &str, paths: Vec<std::path::PathBuf>) -> Result<(), String> {
    /* No common Share panel elsewhere: show the files so they can be sent with the system's own tools. */
    library::open_path(paths[0].parent().unwrap_or(&paths[0]))
}

/// Pictures from anywhere on the PC (for example what the phone sent to Downloads) added to a collection as the next
/// numbers. Each is checked like every other picture and saved as PNG; the original file is left where it was.
#[tauri::command]
pub async fn lib_import(app: AppHandle, collection: String, paths: Vec<String>) -> Result<Vec<library::Item>, String> {
    if paths.len() > 500 {
        return Err("Add 500 pictures at most at a time.".into());
    }
    let mut out = vec![];
    for path in &paths {
        if !crate::studio::allowed(path) {
            return Err("Add pictures with the Add button.".into());
        }
        let name = std::path::Path::new(path).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        picture_name(&name)?;
        if std::fs::metadata(path).map_err(|e| e.to_string())?.len() > MAX_BYTES {
            return Err(format!("{name} is too big."));
        }
        let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
        out.push(add_one(&app, &collection, &name, &bytes)?);
    }
    Ok(out)
}

const MAX_BYTES: u64 = 200 * 1024 * 1024;

fn picture_name(name: &str) -> Result<(), String> {
    let lower = name.to_lowercase();
    if [".png", ".jpg", ".jpeg", ".bmp", ".gif", ".webp", ".ico"].iter().any(|e| lower.ends_with(e)) {
        Ok(())
    } else {
        Err(format!("{name} is not a picture."))
    }
}

pub fn add_one(app: &AppHandle, collection: &str, name: &str, bytes: &[u8]) -> Result<library::Item, String> {
    let png = library::as_png_checked(bytes)?;
    /* the history keeps the SHA-256 of the file as it was on the PC, before it became a PNG */
    let it = library::save_png_from(app, collection, &png, "added from the PC", &library::sha(bytes))?;
    library::lib_caption(app.clone(), collection.to_string(), it.file.clone(), format!("From {name}"))?;
    Ok(library::Item { caption: format!("From {name}"), ..it })
}

/// A picture dropped on Studio from Explorer: the page has its contents, never its path, so nothing on the PC is read
/// here. Checked and saved like `lib_import`. Headers: x-collection, x-name.
#[tauri::command]
pub async fn lib_import_bytes(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<library::Item, String> {
    let h = request.headers();
    let get = |k: &str| library::pct_decode(h.get(k).and_then(|v| v.to_str().ok()).unwrap_or_default());
    let (collection, name) = (get("x-collection"), get("x-name"));
    let name = std::path::Path::new(&name).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    picture_name(&name)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("No picture.".into()) };
    if bytes.len() as u64 > MAX_BYTES {
        return Err(format!("{name} is too big."));
    }
    add_one(&app, &collection, &name, bytes)
}

#[cfg(test)]
mod tests {
    #[test]
    fn shared_copies_never_share_a_name() {
        let p = |n: &str| std::path::PathBuf::from(n);
        assert_eq!(super::share_names(&[p("a.jpg"), p("a.png"), p("A.png"), p("b.png")]), ["a.png", "a (2).png", "A (3).png", "b.png"]);
    }
}
