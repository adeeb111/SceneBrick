// The saved note: after a capture is saved (or pictures are added from Explorer), a small note in the corner says so,
// with Edit and the collection one click away. It closes itself after a few seconds and is destroyed, so nothing stays
// running. It is never in a picture, which Studio's own messages are. It can be turned off in Settings.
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
/// The note said what the last capture became, so Studio need not (its message would be in the next picture).
static TOLD: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Shows the note, unless the person turned notes off. Also while Studio is on screen: Studio's own message is in any
/// picture taken while it shows, the note never is.
pub fn show(app: &AppHandle, note: Note) {
    if !crate::settings::load(app).note_after_save {
        return;
    }
    TOLD.store(true, std::sync::atomic::Ordering::SeqCst);
    put(app, note);
}

/// Whether the note told what happened since this was last asked; asking starts again.
pub fn told() -> bool {
    TOLD.swap(false, std::sync::atomic::Ordering::SeqCst)
}

/// "In 3 seconds": counts them down in the corner. The note is never in a picture (see content_protected).
pub fn count(app: &AppHandle, secs: u64) {
    put(app, Note { text: "Capture in".into(), secs, ..Default::default() });
}

pub fn hide(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("note") {
        let _ = w.close();
    }
}

fn put(app: &AppHandle, note: Note) {
    *NOTE.lock().unwrap() = Some(note.clone());
    if let Some(w) = app.get_webview_window("note") {
        let _ = w.emit("note", note);
        return;
    }
    let (w, h) = (360.0, 92.0);
    let (sw, sh) = corner(app);
    /* above the taskbar, in the corner where Windows shows its own notes */
    let _ = WebviewWindowBuilder::new(app, "note", WebviewUrl::App("index.html?view=note".into()))
        .title("SceneBrick")
        .inner_size(w, h)
        .position(sw - w - 16.0, sh - h - 64.0)
        .decorations(false)
        .resizable(crate::platform::GROWS)
        .min_inner_size(20.0, 20.0)
        .always_on_top(true)
        .skip_taskbar(true)
        /* the next capture never shows it */
        .content_protected(true)
        .focused(false)
        .shadow(true)
        .visible(crate::platform::SHOWS)
        .build()
        .map(|w| crate::platform::small(&w));
}

/// The note that an AI app watches the screen: up for as long as it does, whatever is chosen about notes. Its Stop closes
/// it, and whoever watches stops when it is gone.
pub struct Watching(AppHandle);

const WATCH: &str = "watchnote";

pub fn watching(app: &AppHandle, text: &str) -> Result<Watching, String> {
    let (w, h) = (360.0, 92.0);
    let (sw, sh) = corner(app);
    /* above the place of the saved note, so neither hides the other */
    WebviewWindowBuilder::new(app, WATCH, WebviewUrl::App(format!("index.html?view=note&watch={}", crate::library::pct_encode(text)).into()))
        .title("SceneBrick")
        .inner_size(w, h)
        .position(sw - w - 16.0, sh - 2.0 * h - 72.0)
        .decorations(false)
        .resizable(crate::platform::GROWS)
        .min_inner_size(20.0, 20.0)
        .always_on_top(true)
        .skip_taskbar(true)
        /* what is watched is never the note, which holds the text itself */
        .content_protected(true)
        .focused(false)
        .shadow(true)
        .visible(crate::platform::SHOWS)
        .build()
        .map(|w| crate::platform::small(&w))
        .map_err(|e| format!("SceneBrick could not say that it watches, so it does not: {e}"))?;
    Ok(Watching(app.clone()))
}

impl Watching {
    pub fn up(&self) -> bool {
        self.0.get_webview_window(WATCH).is_some()
    }
}

impl Drop for Watching {
    fn drop(&mut self) {
        if let Some(w) = self.0.get_webview_window(WATCH) {
            let _ = w.destroy();
        }
    }
}

/// The main monitor's size, in the units windows are placed in.
fn corner(app: &AppHandle) -> (f64, f64) {
    let mon = app.primary_monitor().ok().flatten();
    let scale = mon.as_ref().map(|m| m.scale_factor()).unwrap_or(1.0);
    /* the first monitor need not begin at the top left */
    mon.as_ref().map(|m| ((f64::from(m.position().x) + f64::from(m.size().width)) / scale, (f64::from(m.position().y) + f64::from(m.size().height)) / scale)).unwrap_or((1600.0, 900.0))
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
