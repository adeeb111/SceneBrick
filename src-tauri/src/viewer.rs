// Quick view: SceneBrick as the picture viewer. A double-clicked picture opens in one small window of its own (Studio
// is not started), with the arrow keys going through its folder. E hands the picture to Edit; Delete moves it to the
// Windows Recycle Bin. One viewer window at a time, destroyed when closed, so only the tray stays running.
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

/// The picture the viewer window shows first, with when it was asked for (for the speed figure in Settings).
static PENDING: Mutex<Option<(String, u64)>> = Mutex::new(None);

pub fn is_picture(path: &str) -> bool {
    let l = path.to_lowercase();
    [".png", ".jpg", ".jpeg", ".bmp", ".gif", ".webp"].iter().any(|e| l.ends_with(e))
}

/// Opens (or reuses) the viewer for a picture.
pub fn open(app: &AppHandle, path: String) {
    let asked = crate::library::now_ms();
    crate::studio::allow(std::slice::from_ref(&path));
    /* always kept here: the page takes it when told, or when it has loaded if it was still loading */
    *PENDING.lock().unwrap() = Some((path.clone(), asked));
    if let Some(w) = app.get_webview_window("view") {
        let _ = w.emit("view-open", ());
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    /* sized to the picture, at most most of the screen: only the header is read here */
    let (pw, ph) = image::image_dimensions(&path).unwrap_or((1200, 800));
    let mon = app.primary_monitor().ok().flatten();
    let scale = mon.as_ref().map(|m| m.scale_factor()).unwrap_or(1.0);
    let (sw, sh) = mon.as_ref().map(|m| (m.size().width as f64 / scale, m.size().height as f64 / scale)).unwrap_or((1600.0, 900.0));
    let (w, h) = (pw as f64 / scale, ph as f64 / scale + 40.0);
    let k = (sw * 0.8 / w).min(sh * 0.8 / h).min(1.0);
    let title = std::path::Path::new(&path).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let _ = WebviewWindowBuilder::new(app, "view", WebviewUrl::App("index.html?view=viewer".into()))
        .title(title)
        .inner_size((w * k).max(520.0), (h * k).max(380.0))
        .min_inner_size(360.0, 260.0)
        .center()
        .disable_drag_drop_handler()
        .build();
}

/// The picture to show first, taken once by the viewer page.
#[tauri::command]
pub fn view_take() -> Option<(String, u64)> {
    PENDING.lock().unwrap().take()
}

/// A picture's bytes for the viewer. Not decoded here (Edit's open does that): the window shows it as an image, and
/// a damaged file simply shows a message there. At most 200 MB.
#[tauri::command(async)]
pub fn view_read(path: String) -> Result<tauri::ipc::Response, String> {
    if !crate::studio::allowed(&path) || !is_picture(&path) {
        return Err("Open that picture with Windows first.".into());
    }
    if std::fs::metadata(&path).map_err(|_| "That picture is gone.".to_string())?.len() > 200 * 1024 * 1024 {
        return Err("That picture is too big to show (200 MB at most).".into());
    }
    std::fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// "Edit": the picture goes to Studio's Edit, the viewer closes.
#[tauri::command(async)]
pub fn view_edit(app: AppHandle, path: String) -> Result<(), String> {
    if !crate::studio::allowed(&path) {
        return Err("Open that file with Windows first.".into());
    }
    crate::studio::PENDING.lock().unwrap().push(path);
    crate::studio::open(&app, None);
    let _ = app.emit("open-files", ());
    if let Some(w) = app.get_webview_window("view") {
        let _ = w.close();
    }
    Ok(())
}

/// Moves a picture the viewer is showing to the Windows Recycle Bin (it can be put back from there). Never one in
/// the screenshots folder or in any collection: those are deleted in Studio, which keeps the list (and Evidence) right.
#[tauri::command(async)]
pub fn view_trash(app: AppHandle, path: String) -> Result<(), String> {
    if !crate::studio::allowed(&path) || !is_picture(&path) {
        return Err("Only a picture shown here can be deleted.".into());
    }
    let p = std::path::Path::new(&path);
    /* resolved, not compared as text: another letter case or a junction must not get past it */
    let root = crate::library::root(&app);
    if crate::library::in_collection_folder(p) || p.starts_with(&root) || crate::library::inside(&root, p) {
        return Err("This picture is in a collection: delete it in Studio.".into());
    }
    recycle(&path)
}

#[cfg(windows)]
fn recycle(path: &str) -> Result<(), String> {
    use windows::Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW};
    /* the list of files ends with two zeros */
    let mut from: Vec<u16> = path.encode_utf16().collect();
    from.extend([0, 0]);
    /* a network folder or a USB stick may have no Recycle Bin: Windows then asks, it never deletes for good quietly */
    let mut op = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: windows::core::PCWSTR(from.as_ptr()),
        fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOF_WANTNUKEWARNING).0 as u16,
        ..Default::default()
    };
    let r = unsafe { SHFileOperationW(&mut op) };
    if r != 0 || op.fAnyOperationsAborted.as_bool() || std::path::Path::new(path).exists() {
        return Err("That picture could not be moved to the Recycle Bin.".into());
    }
    Ok(())
}

#[cfg(not(windows))]
fn recycle(_path: &str) -> Result<(), String> {
    Err("The Recycle Bin is only on Windows.".into())
}
