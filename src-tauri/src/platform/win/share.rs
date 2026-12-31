// Windows' own Share panel (Nearby sharing, Phone Link, Mail and the apps that take pictures), and dragging files out.
use std::path::PathBuf;
use tauri::WebviewWindow;

pub fn share(window: &WebviewWindow, title: &str, paths: Vec<std::path::PathBuf>) -> Result<(), String> {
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

/// Must run on the window's own thread.
pub fn start_drag(window: &WebviewWindow, paths: Vec<PathBuf>, icon: PathBuf, done: impl Fn(drag::DragResult, drag::CursorPosition) + Send + 'static) -> drag::Result<()> {
    drag::start_drag(window, drag::DragItem::Files(paths), drag::Image::File(icon), done, drag::Options::default())
}
