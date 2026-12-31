// Live Draw's windows on Linux: on top, clicked through or not.
use crate::livedraw::How;
use tauri::WebviewWindow;

pub fn show_live(w: &WebviewWindow, how: How) {
    use gtk::prelude::*;
    if how == How::Hide {
        let _ = w.hide();
        return;
    }
    let up = w.is_visible().unwrap_or(false);
    if !up {
        let _ = w.show();
    }
    if how != How::Raise {
        let _ = w.set_ignore_cursor_events(how == How::Through);
    }
    if how == How::Raise || !up {
        if let Some(g) = w.gtk_window().ok().and_then(|g| g.window()) {
            g.raise();
        }
    }
    match how {
        How::Focus => super::windows::keys_to(w),
        How::Through => super::windows::keys_back(),
        _ => {}
    }
}

/// Live Draw closed: the person's program has the keyboard again.
pub fn forget_front() {
    super::windows::keys_back();
}
