// Pins: a picture or a text floating above every window, as a reference while you work. Each is a small window of its
// own, made on demand and destroyed on close. A pin can let clicks through (Desk turns that off again, as the pin itself
// can't be clicked then), and pins that move together keep their places to each other. Live pins are in live.rs.
use serde::Serialize;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

enum What {
    Picture(Vec<u8>),
    Text(String),
}

struct Pin {
    id: u32,
    what: What,
    through: bool,
    group: bool,
    /// Where it was last seen, to know how far it moved.
    at: Option<(i32, i32)>,
}

static PINS: Mutex<Vec<Pin>> = Mutex::new(Vec::new());
static NEXT: AtomicU32 = AtomicU32::new(0);
/// The longest text a pin holds.
const MAX_TEXT: usize = 100_000;

pub fn next_id() -> u32 {
    NEXT.fetch_add(1, Ordering::Relaxed) + 1
}

fn all() -> std::sync::MutexGuard<'static, Vec<Pin>> {
    PINS.lock().unwrap_or_else(|e| e.into_inner())
}

fn label(id: u32) -> String {
    format!("pin-{id}")
}

pub fn changed(app: &AppHandle) {
    let _ = app.emit("pins-changed", ());
}

fn add(app: &AppHandle, what: What, w: f64, h: f64) {
    let id = next_id();
    all().push(Pin { id, what, through: false, group: false, at: None });
    let made = WebviewWindowBuilder::new(app, label(id), WebviewUrl::App(format!("index.html?view=pin&id={id}").into()))
        .title("SceneBrick pin")
        .decorations(false)
        .minimizable(false)
        /* a double-click on it must not fill the screen */
        .maximizable(false)
        /* so a faded pin shows what is under it */
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(true)
        .inner_size(w, h)
        .build();
    if made.is_err() {
        all().retain(|p| p.id != id);
    }
    changed(app);
}

pub fn picture(app: &AppHandle, png: Vec<u8>) {
    let (w, h) = crate::library::dims(&png).unwrap_or((400, 300));
    let scale = app.primary_monitor().ok().flatten().map(|m| m.scale_factor()).unwrap_or(1.0);
    let (w, h) = (w as f64 / scale, h as f64 / scale);
    let k = (w.min(900.0) / w).min(h.min(700.0) / h);
    add(app, What::Picture(png), w * k, h * k);
}

fn text(app: &AppHandle, t: String) -> Result<(), String> {
    let t = t.trim_end().to_string();
    if t.trim().is_empty() {
        return Err("There is no text to pin.".into());
    }
    if t.len() > MAX_TEXT {
        return Err("That text is too long for a pin.".into());
    }
    let (w, h) = text_size(&t);
    add(app, What::Text(t), w, h);
    Ok(())
}

/// A window about as big as its text.
fn text_size(t: &str) -> (f64, f64) {
    let longest = t.lines().map(|l| l.chars().count()).max().unwrap_or(0) as f64;
    let w = (longest * 7.6 + 40.0).clamp(220.0, 640.0);
    let rows: f64 = t.lines().map(|l| (l.chars().count() as f64 * 7.6 / (w - 40.0)).ceil().max(1.0)).sum();
    (w, (rows * 19.0 + 60.0).clamp(90.0, 560.0))
}

/// A pin moved: the ones that move together go the same way. Moves made here come back as events too; those find the
/// pin where it was put, so they end there.
pub fn moved(app: &AppHandle, name: &str, x: i32, y: i32) {
    let Some(id) = name.strip_prefix("pin-").and_then(|n| n.parse::<u32>().ok()) else { return };
    /* where Windows puts a window it has minimized: nobody moved it there */
    if x <= -32000 || y <= -32000 {
        return;
    }
    let go = follow(&mut all(), id, x, y);
    for (id, x, y) in go {
        if let Some(w) = app.get_webview_window(&label(id)) {
            let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
        }
    }
}

fn follow(pins: &mut [Pin], id: u32, x: i32, y: i32) -> Vec<(u32, i32, i32)> {
    let Some(p) = pins.iter_mut().find(|p| p.id == id) else { return vec![] };
    let was = p.at.replace((x, y));
    let Some((dx, dy)) = was.map(|w| (x - w.0, y - w.1)).filter(|d| p.group && *d != (0, 0)) else { return vec![] };
    pins.iter_mut()
        .filter(|q| q.id != id && q.group)
        .filter_map(|q| {
            let at = q.at?;
            let to = (at.0 + dx, at.1 + dy);
            q.at = Some(to);
            Some((q.id, to.0, to.1))
        })
        .collect()
}

pub fn gone(app: &AppHandle, id: u32) {
    all().retain(|p| p.id != id);
    changed(app);
}

/// What a pin's page shows, and what Desk lists.
#[derive(Serialize)]
pub struct Info {
    id: u32,
    /// "picture", "text" or "live".
    kind: &'static str,
    /// The text itself for its own page; its first line in Desk's list.
    text: String,
    through: bool,
    group: bool,
}

fn info(p: &Pin, whole: bool) -> Info {
    let (kind, text) = match &p.what {
        What::Picture(_) => ("picture", String::new()),
        What::Text(t) if whole => ("text", t.clone()),
        What::Text(t) => ("text", t.trim().lines().next().unwrap_or("").chars().take(60).collect()),
    };
    Info { id: p.id, kind, text, through: p.through, group: p.group }
}

#[tauri::command]
pub fn pin_info(id: u32) -> Result<Info, String> {
    all().iter().find(|p| p.id == id).map(|p| info(p, true)).ok_or("Gone.".into())
}

#[tauri::command]
pub fn pin_image(id: u32) -> Result<tauri::ipc::Response, String> {
    let pins = all();
    match pins.iter().find(|p| p.id == id).map(|p| &p.what) {
        Some(What::Picture(png)) => Ok(tauri::ipc::Response::new(png.clone())),
        _ => Err("Gone.".into()),
    }
}

#[tauri::command]
pub fn pin_close(app: AppHandle, id: u32) {
    crate::live::close(id);
    gone(&app, id);
    if let Some(w) = app.get_webview_window(&label(id)) {
        let _ = w.destroy();
    }
}

#[tauri::command]
pub fn pins_list() -> Vec<Info> {
    let mut l: Vec<Info> = all().iter().map(|p| info(p, false)).collect();
    l.extend(crate::live::list().into_iter().map(|(id, text)| Info { id, kind: "live", text, through: false, group: false }));
    l.sort_by_key(|i| i.id);
    l
}

/// Clicks go through a pin or not; it moves with the others or not.
#[tauri::command]
pub fn pin_set(app: AppHandle, id: u32, through: Option<bool>, group: Option<bool>) -> Result<(), String> {
    let w = app.get_webview_window(&label(id)).ok_or("Gone.")?;
    if let Some(on) = through {
        w.set_ignore_cursor_events(on).map_err(|e| e.to_string())?;
    }
    let at = w.outer_position().ok().map(|p| (p.x, p.y));
    if let Some(p) = all().iter_mut().find(|p| p.id == id) {
        p.through = through.unwrap_or(p.through);
        p.group = group.unwrap_or(p.group);
        p.at = at.or(p.at);
    }
    changed(&app);
    Ok(())
}

/// Pins a picture that is already in the screenshots folder.
#[tauri::command(async)]
pub fn pin_bytes(app: AppHandle, request: tauri::ipc::Request) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else { return Err("No picture.".into()) };
    picture(&app, png.clone());
    Ok(())
}

#[tauri::command(async)]
pub fn pin_text(app: AppHandle, text: String) -> Result<(), String> {
    self::text(&app, text)
}

/// Pins what is on the clipboard now: a picture, else text. It is read only when the person asks, never watched.
#[tauri::command(async)]
pub fn pin_clipboard(app: AppHandle) -> Result<(), String> {
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    if let Ok(i) = cb.get_image() {
        let img = image::RgbaImage::from_raw(i.width as u32, i.height as u32, i.bytes.into_owned()).ok_or("That picture can't be read.")?;
        let mut png = vec![];
        image::DynamicImage::ImageRgba8(img).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).map_err(|e| e.to_string())?;
        picture(&app, png);
        return Ok(());
    }
    match cb.get_text() {
        Ok(t) => text(&app, t),
        Err(_) => Err("Copy a picture or some text first.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pin(id: u32, group: bool, at: (i32, i32)) -> Pin {
        Pin { id, what: What::Text("a".into()), through: false, group, at: Some(at) }
    }

    #[test]
    fn grouped_pins_move_together_and_the_echo_ends_it() {
        let mut p = vec![pin(1, true, (0, 0)), pin(2, true, (100, 50)), pin(3, false, (9, 9))];
        assert_eq!(follow(&mut p, 1, 10, -5), [(2, 110, 45)]);
        assert!(follow(&mut p, 2, 110, 45).is_empty(), "the move made here is not a new one");
        assert!(follow(&mut p, 3, 50, 50).is_empty(), "a pin on its own takes nobody along");
        assert_eq!(follow(&mut p, 2, 111, 45), [(1, 11, -5)]);
    }

    #[test]
    fn desk_lists_a_line_and_the_pin_shows_it_all() {
        let p = Pin { id: 1, what: What::Text("\nfirst line\nsecond".into()), through: false, group: false, at: None };
        assert_eq!(info(&p, false).text, "first line");
        assert!(info(&p, true).text.contains("second"));
        let (w, h) = text_size("short");
        assert!(w >= 220.0 && h >= 90.0);
        let (w, h) = text_size(&"x".repeat(9000));
        assert!(w <= 640.0 && h <= 560.0);
    }
}
