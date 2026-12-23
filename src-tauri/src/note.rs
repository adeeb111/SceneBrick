// The saved note: after a capture is saved (or pictures are added from Explorer) while Studio is not on screen, a
// small note in the corner says so, with Edit and the collection one click away. It closes itself after a few
// seconds and is destroyed, so nothing stays running. It can be turned off in Settings.
use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Serialize, Clone, Default)]
pub struct Note {
    pub text: String,
    pub collection: String,
    /// The picture to show and to open in Edit; empty for a note about several pictures.
    pub file: String,
    /// A capture that starts in this many seconds: they are counted down here.
    pub secs: u64,
}

static NOTE: Mutex<Option<Note>> = Mutex::new(None);

/// Shows the note, unless Studio is on screen (its own message says it) or the person turned notes off.
pub fn show(app: &AppHandle, note: Note) {
    if !crate::settings::load(app).note_after_save {
        return;
    }
    put(app, note, false);
}

/// "In 3 seconds": counts them down in the corner. The note is never in a picture (see content_protected).
pub fn count(app: &AppHandle, secs: u64) {
    put(app, Note { text: "Capture in".into(), secs, ..Default::default() }, true);
}

pub fn hide(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("note") {
        let _ = w.close();
    }
}

fn put(app: &AppHandle, note: Note, always: bool) {
    let studio_up = !always && app.get_webview_window("studio").is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false));
    if studio_up {
        return;
    }
    *NOTE.lock().unwrap() = Some(note.clone());
    if let Some(w) = app.get_webview_window("note") {
        let _ = w.emit("note", note);
        return;
    }
    let (w, h) = (360.0, 92.0);
    let mon = app.primary_monitor().ok().flatten();
    let scale = mon.as_ref().map(|m| m.scale_factor()).unwrap_or(1.0);
    let (sw, sh) = mon.as_ref().map(|m| (m.size().width as f64 / scale, m.size().height as f64 / scale)).unwrap_or((1600.0, 900.0));
    /* above the taskbar, in the corner where Windows shows its own notes */
    let _ = WebviewWindowBuilder::new(app, "note", WebviewUrl::App("index.html?view=note".into()))
        .title("SceneBrick")
        .inner_size(w, h)
        .position(sw - w - 16.0, sh - h - 64.0)
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        /* the next capture never shows it */
        .content_protected(true)
        .focused(false)
        .shadow(true)
        .build();
}

#[tauri::command]
pub fn note_take() -> Option<Note> {
    NOTE.lock().unwrap().take()
}

/// "edit" opens the picture in Edit, "show" opens its collection; either way the note goes.
#[tauri::command(async)]
pub fn note_act(app: AppHandle, action: String, collection: String, file: String) {
    let c = crate::library::pct_encode(&collection);
    match action.as_str() {
        "edit" if !file.is_empty() => crate::studio::open(&app, Some(format!("edit/{c}/{}", crate::library::pct_encode(&file)))),
        "show" => crate::studio::open(&app, Some(format!("collect/{c}"))),
        _ => {}
    }
    if let Some(w) = app.get_webview_window("note") {
        let _ = w.close();
    }
}
