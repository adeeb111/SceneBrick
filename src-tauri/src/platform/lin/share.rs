// No common Share panel here: the files are shown, to be sent with the desktop's own tools. And dragging files out.
use std::path::PathBuf;
use tauri::WebviewWindow;

pub fn share(_window: &WebviewWindow, _title: &str, paths: Vec<PathBuf>) -> Result<(), String> {
    super::start::open_path(paths[0].parent().unwrap_or(&paths[0]))
}

/// Must run on the window's own thread.
pub fn start_drag(window: &WebviewWindow, paths: Vec<PathBuf>, icon: PathBuf, done: impl Fn(drag::DragResult, drag::CursorPosition) + Send + 'static) -> drag::Result<()> {
    let g = window.gtk_window().map_err(|_| drag::Error::FailedToStartDrag)?;
    drag::start_drag(&g, drag::DragItem::Files(paths), drag::Image::File(icon), done, drag::Options::default())
}
