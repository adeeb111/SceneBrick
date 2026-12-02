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
    let dir = library::collection_dir(app, collection)?;
    let root = library::root(app);
    files
        .iter()
        .map(|f| {
            let p = dir.join(library::clean_name(f));
            if !library::inside(&root, &p) || !p.is_file() {
                return Err(format!("{f} is not in the screenshots folder."));
            }
            Ok(p)
        })
        .collect()
}

#[tauri::command]
pub async fn share_items(app: AppHandle, window: WebviewWindow, collection: String, files: Vec<String>) -> Result<(), String> {
    let paths = item_paths(&app, &collection, &files)?;
    show(&window, &collection, paths)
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
            .and_then(|op| op.get())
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
        let lower = path.to_lowercase();
        if ![".png", ".jpg", ".jpeg", ".bmp", ".gif", ".webp", ".ico"].iter().any(|e| lower.ends_with(e)) {
            return Err(format!("{path} is not a picture."));
        }
        if std::fs::metadata(path).map_err(|e| e.to_string())?.len() > 200 * 1024 * 1024 {
            return Err(format!("{path} is too big."));
        }
        let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
        let png = if lower.ends_with(".png") {
            library::decode(&bytes)?;
            bytes
        } else {
            let img = library::decode(&bytes)?;
            let mut v = vec![];
            img.write_to(&mut std::io::Cursor::new(&mut v), image::ImageFormat::Png).map_err(|e| e.to_string())?;
            v
        };
        let it = library::save_png(&app, &collection, &png, None)?;
        let name = std::path::Path::new(path).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        library::lib_caption(app.clone(), collection.clone(), it.file.clone(), format!("From {name}"))?;
        out.push(library::Item { caption: format!("From {name}"), ..it });
    }
    Ok(out)
}
