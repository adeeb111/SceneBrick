// Taking a screenshot. On the hotkey every monitor is grabbed at once (so the overlay shows a frozen screen), then one
// borderless overlay window per monitor opens over it at that monitor's own pixel size, which keeps mixed-DPI setups
// sharp. The person drags a region (or clicks a window) in the overlay; the page then sends back the finished PNG with
// what to do with it. Nothing runs between captures: the frames are dropped as soon as the overlays close.
use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

use crate::library;

#[derive(Serialize, Clone)]
pub struct WinRect {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub title: String,
    pub app: String,
}

#[derive(Serialize, Clone)]
pub struct FrameInfo {
    pub index: usize,
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub scale: f32,
    pub primary: bool,
    /// Windows on this monitor, front to back, in this monitor's pixels.
    pub windows: Vec<WinRect>,
    /// The mouse, in this monitor's pixels, if it is on this monitor.
    pub cursor: Option<(i32, i32)>,
    pub mode: String,
    pub steps: bool,
    pub ocr_lang: String,
    /// The last region taken on this monitor (for "repeat last region").
    pub last: Option<(i32, i32, u32, u32)>,
    /// When the key was pressed (ms since 1970): the overlay works out how long it took to show.
    pub pressed: u64,
}

struct Frame {
    info: FrameInfo,
    rgba: Vec<u8>,
}

#[derive(Default)]
pub struct CaptureState {
    frames: Vec<Frame>,
    busy: bool,
    last: Option<(usize, i32, i32, u32, u32)>,
    pins: Vec<(u32, Vec<u8>)>,
    next_pin: u32,
    /// Counts captures, so a window closing late from the previous one cannot end the next.
    gen: u32,
    /// An overlay of this capture has shown itself (see the watchdog in `start`).
    ready: bool,
}

pub type State = Mutex<CaptureState>;

/// Grabs every monitor and opens the overlays. `mode` is "region", "window" or "screen".
pub fn start(app: &AppHandle, mode: &str) {
    let pressed = crate::library::now_ms();
    let st = app.state::<State>();
    {
        let mut s = st.lock().unwrap();
        if s.busy {
            return;
        }
        s.busy = true;
        s.gen = s.gen.wrapping_add(1);
        s.ready = false;
    }
    let gen = st.lock().unwrap().gen;
    let set = crate::settings::load(app);
    let steps = set.steps;
    let ocr_lang = if set.ocr_lang.is_empty() { "eng".to_string() } else { set.ocr_lang.clone() };
    let cursor = app.cursor_position().ok().map(|p| (p.x as i32, p.y as i32));
    /* Building the windows is the slow part (WebView2 starts from cold: only the tray runs between captures), so the
       screens are grabbed on their own thread at the same moment, not before it. The overlays stay hidden until
       their page has drawn the picture, so they never show up in it. */
    let grab = std::thread::spawn(grab_screens);
    let geo: Vec<(usize, (i32, i32, u32, u32))> = xcap::Monitor::all()
        .unwrap_or_default()
        .iter()
        .enumerate()
        .filter_map(|(i, m)| Some((i, (m.x().ok()?, m.y().ok()?, m.width().ok()?, m.height().ok()?))))
        .collect();
    let mut opened = 0;
    for (index, (x, y, w, h)) in &geo {
        let label = format!("overlay-{gen}-{index}");
        let url = WebviewUrl::App(format!("index.html?view=overlay&m={index}").into());
        let Ok(win) = WebviewWindowBuilder::new(app, &label, url)
            .title("SceneBrick capture")
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .visible(false)
            .focused(true)
            .build()
        else {
            continue;
        };
        let _ = win.set_position(PhysicalPosition::new(*x, *y));
        let _ = win.set_size(PhysicalSize::new(*w, *h));
        opened += 1;
    }
    let (shots, wins) = match grab.join() {
        Ok(Ok(g)) => g,
        Ok(Err(e)) => {
            close_overlays(app);
            st.lock().unwrap().busy = false;
            let _ = app.emit("toast", format!("Can't take a screenshot: {e}"));
            return;
        }
        Err(_) => {
            close_overlays(app);
            st.lock().unwrap().busy = false;
            let _ = app.emit("toast", "Can't take a screenshot: no monitor answered.");
            return;
        }
    };
    let last = st.lock().unwrap().last;
    let mut frames = vec![];
    for shot in shots {
        let Shot { index, x, y, w, h, scale, primary, img } = shot;
        // the image can come back at a different size than the monitor reports (scaling); use the image's own size
        let (iw, ih) = (img.width(), img.height());
        let kx = iw as f32 / w.max(1) as f32;
        let ky = ih as f32 / h.max(1) as f32;
        let local = |px: i32, py: i32| (((px - x) as f32 * kx) as i32, ((py - y) as f32 * ky) as i32);
        let on = |px: i32, py: i32| px >= x && py >= y && px < x + w as i32 && py < y + h as i32;
        let windows = wins
            .iter()
            .filter(|r| r.x < x + w as i32 && r.y < y + h as i32 && r.x + r.w as i32 > x && r.y + r.h as i32 > y)
            .map(|r| {
                let (lx, ly) = local(r.x, r.y);
                WinRect { x: lx, y: ly, w: (r.w as f32 * kx) as u32, h: (r.h as f32 * ky) as u32, title: r.title.clone(), app: r.app.clone() }
            })
            .collect();
        let info = FrameInfo {
            index,
            x,
            y,
            w: iw,
            h: ih,
            scale,
            primary,
            windows,
            cursor: cursor.filter(|c| on(c.0, c.1)).map(|c| local(c.0, c.1)),
            mode: mode.to_string(),
            steps,
            ocr_lang: ocr_lang.clone(),
            last: last.filter(|l| l.0 == index).map(|l| (l.1, l.2, l.3, l.4)),
            pressed,
        };
        frames.push(Frame { info, rgba: img.into_raw() });
    }
    if frames.is_empty() || opened == 0 {
        close_overlays(app);
        st.lock().unwrap().busy = false;
        let msg = if frames.is_empty() { "Can't take a screenshot: no monitor answered." } else { "Can't take a screenshot: the capture window did not open." };
        crate::studio::notify(app, msg.into());
        return;
    }
    /* an overlay whose monitor gave no picture finds no frame, says the capture is over and closes */
    st.lock().unwrap().frames = frames;
    /* watchdog: an overlay that never shows (its page failed) must not keep the hotkey busy for good */
    let a = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(6));
        let stuck = {
            let st = a.state::<State>();
            let s = st.lock().unwrap();
            s.gen == gen && s.busy && !s.ready
        };
        if stuck {
            close_overlays(&a);
            crate::studio::notify(&a, "The capture screen did not open. Press Print Screen to try again.".into());
        }
    });
}

/// A window closed. When the last overlay goes, the capture is over (frames freed, hotkey free again); a pin's picture
/// is dropped with its window.
pub fn window_gone(app: &AppHandle, label: &str) {
    if let Some(rest) = label.strip_prefix("overlay-") {
        let st = app.state::<State>();
        let gen = st.lock().unwrap().gen;
        let mine = rest.split('-').next().and_then(|g| g.parse::<u32>().ok()) == Some(gen);
        let prefix = format!("overlay-{gen}-");
        let others = app.webview_windows().keys().any(|l| l.starts_with(&prefix) && l != label);
        if mine && !others {
            let mut s = st.lock().unwrap();
            s.frames.clear();
            s.frames.shrink_to_fit();
            s.busy = false;
        }
    } else if let Some(id) = label.strip_prefix("pin-").and_then(|n| n.parse::<u32>().ok()) {
        app.state::<State>().lock().unwrap().pins.retain(|p| p.0 != id);
    }
}

/// One monitor's picture, taken on the grab thread.
struct Shot {
    index: usize,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    scale: f32,
    primary: bool,
    img: image::RgbaImage,
}

/// Every monitor's picture and the windows that can be picked, at the moment of the key.
fn grab_screens() -> Result<(Vec<Shot>, Vec<WinRect>), String> {
    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let wins = window_list();
    let shots = monitors
        .iter()
        .enumerate()
        .filter_map(|(index, m)| {
            let (x, y, w, h) = (m.x().ok()?, m.y().ok()?, m.width().ok()?, m.height().ok()?);
            let img = m.capture_image().ok()?;
            Some(Shot { index, x, y, w, h, scale: m.scale_factor().unwrap_or(1.0), primary: m.is_primary().unwrap_or(false), img })
        })
        .collect();
    Ok((shots, wins))
}

/// Windows that can be picked, front to back (screen pixels).
fn window_list() -> Vec<WinRect> {
    let Ok(all) = xcap::Window::all() else { return vec![] };
    all.iter()
        .filter(|w| !w.is_minimized().unwrap_or(true))
        .filter_map(|w| {
            let title = w.title().unwrap_or_default();
            let app = w.app_name().unwrap_or_default();
            let (x, y, ww, hh) = (w.x().ok()?, w.y().ok()?, w.width().ok()?, w.height().ok()?);
            if ww < 40 || hh < 30 || title == "SceneBrick capture" {
                return None;
            }
            Some(WinRect { x, y, w: ww, h: hh, title, app })
        })
        .collect()
}

#[tauri::command]
pub fn capture_info(state: tauri::State<State>, m: usize) -> Result<FrameInfo, String> {
    let s = state.lock().unwrap();
    s.frames.iter().find(|f| f.info.index == m).map(|f| f.info.clone()).ok_or("This capture is over.".into())
}

/// The frozen picture of one monitor: 8 bytes (width, height, little-endian) then RGBA.
#[tauri::command]
pub fn capture_frame(state: tauri::State<State>, m: usize) -> Result<tauri::ipc::Response, String> {
    let s = state.lock().unwrap();
    let f = s.frames.iter().find(|f| f.info.index == m).ok_or("This capture is over.")?;
    let mut out = Vec::with_capacity(8 + f.rgba.len());
    out.extend_from_slice(&f.info.w.to_le_bytes());
    out.extend_from_slice(&f.info.h.to_le_bytes());
    out.extend_from_slice(&f.rgba);
    Ok(tauri::ipc::Response::new(out))
}

/// The overlay has drawn its picture: show it (so the person never sees a blank window).
#[tauri::command]
pub fn capture_ready(app: AppHandle, m: usize) {
    let gen = {
        let st = app.state::<State>();
        let mut s = st.lock().unwrap();
        s.ready = true;
        s.gen
    };
    if let Some(w) = app.get_webview_window(&format!("overlay-{gen}-{m}")) {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn close_overlays(app: &AppHandle) {
    for (label, w) in app.webview_windows() {
        if label.starts_with("overlay-") {
            let _ = w.destroy();
        }
    }
    let st = app.state::<State>();
    let mut s = st.lock().unwrap();
    s.frames.clear();
    s.frames.shrink_to_fit();
    s.busy = false;
}

#[tauri::command]
pub fn capture_cancel(app: AppHandle) {
    close_overlays(&app);
}

/// The finished picture comes back as the raw PNG body. Headers: x-action (copy, save, saveas, tray, pin, edit),
/// x-monitor, x-region "x,y,w,h" (to remember for "repeat last region") and x-cursor "x,y" (in the picture).
#[tauri::command]
pub async fn capture_finish(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let h = request.headers();
    let get = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).map(|s| s.to_string()).unwrap_or_default();
    let action = get("x-action");
    let nums = |s: String| s.split(',').filter_map(|v| v.trim().parse::<i32>().ok()).collect::<Vec<_>>();
    let region = nums(get("x-region"));
    let cursor = nums(get("x-cursor"));
    let monitor: usize = get("x-monitor").parse().unwrap_or(0);
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else { return Err("No picture.".into()) };
    let png = png.clone();
    if region.len() == 4 {
        app.state::<State>().lock().unwrap().last = Some((monitor, region[0], region[1], region[2].max(1) as u32, region[3].max(1) as u32));
    }
    close_overlays(&app);
    if action == "scroll" && region.len() == 4 {
        /* the overlay is gone by now: a refusal is shown in Studio, never lost */
        if let Err(e) = crate::scroll::start(&app, monitor, region[0], region[1], region[2].max(1) as u32, region[3].max(1) as u32) {
            crate::studio::notify(&app, e.clone());
            return Err(e);
        }
        return Ok(String::new());
    }
    let cursor = if cursor.len() == 2 { Some((cursor[0], cursor[1])) } else { None };
    /* the overlay is gone by now, so the result (or the error) is shown in Studio, never lost */
    match deliver(&app, &action, png, cursor) {
        Ok(msg) => {
            if !msg.is_empty() {
                let _ = app.emit("toast", &msg);
            }
            Ok(msg)
        }
        Err(e) => {
            crate::studio::notify(&app, format!("The screenshot was not saved: {e}"));
            Err(e)
        }
    }
}

/// Does what the person picked with a finished picture. Returns a short line for the toast.
pub fn deliver(app: &AppHandle, action: &str, png: Vec<u8>, cursor: Option<(i32, i32)>) -> Result<String, String> {
    let collection = library::active_name(app);
    match action {
        "copy" => {
            copy_png(&png)?;
            Ok("Copied".into())
        }
        "saveas" => {
            use tauri_plugin_dialog::DialogExt;
            let path = app
                .dialog()
                .file()
                .set_file_name("screenshot.png")
                .add_filter("PNG picture", &["png"])
                .add_filter("JPEG picture", &["jpg", "jpeg"])
                .blocking_save_file();
            /* the overlay is already gone: a cancelled dialog or a failed write keeps the picture in the collection */
            let keep = |why: &str| -> Result<String, String> {
                let item = library::save_png(app, &collection, &png, cursor)?;
                let _ = app.emit("library-changed", &collection);
                Ok(format!("{why}; kept in {collection} as {}", item.label))
            };
            let Some(path) = path.and_then(|p| p.into_path().ok()) else { return keep("Not saved as a file") };
            let lower = path.to_string_lossy().to_lowercase();
            let written = if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
                crate::library::decode(&png).and_then(|img| img.to_rgb8().save_with_format(&path, image::ImageFormat::Jpeg).map_err(|e| e.to_string()))
            } else {
                std::fs::write(&path, &png).map_err(|e| e.to_string())
            };
            match written {
                Ok(()) => Ok("Saved".into()),
                Err(e) => keep(&format!("Not saved as a file ({e})")),
            }
        }
        "scroll" => Ok(String::new()),
        "pin" => {
            pin(app, png);
            Ok(String::new())
        }
        "edit" => {
            let item = library::save_png(app, &collection, &png, cursor)?;
            crate::studio::open(app, Some(format!("edit/{}/{}", library::pct_encode(&collection), library::pct_encode(&item.file))));
            Ok(String::new())
        }
        _ => {
            // "tray" and "save": into the active collection, and on the clipboard too, the way people expect
            let item = library::save_png(app, &collection, &png, cursor)?;
            let _ = app.emit("library-changed", &collection);
            let msg = match copy_png(&png) {
                Ok(()) => format!("{} saved in {collection} and copied", item.label),
                Err(e) => format!("{} saved in {collection} (not copied: {e})", item.label),
            };
            crate::note::show(app, crate::note::Note { text: msg.clone(), collection: collection.clone(), file: item.file.clone() });
            Ok(msg)
        }
    }
}

pub fn copy_png(png: &[u8]) -> Result<(), String> {
    let img = crate::library::decode(png)?.to_rgba8();
    let (w, h) = (img.width() as usize, img.height() as usize);
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    cb.set_image(arboard::ImageData { width: w, height: h, bytes: img.into_raw().into() }).map_err(|e| e.to_string())
}

/// Takes the last region again without the overlay, straight into the active collection. Runs on its own thread, so
/// grabbing and encoding never freeze the windows.
pub fn repeat_last(app: &AppHandle) {
    let a = app.clone();
    std::thread::spawn(move || repeat_last_now(&a));
}

fn repeat_last_now(app: &AppHandle) {
    let last = app.state::<State>().lock().unwrap().last;
    let Some((m, x, y, w, h)) = last else {
        let a = app.clone();
        let _ = app.run_on_main_thread(move || start(&a, "region"));
        return;
    };
    let Ok(monitors) = xcap::Monitor::all() else { return };
    let Some(mon) = monitors.get(m) else { return };
    let Some(part) = grab_region(mon, x, y, w, h) else { return };
    let mut png = vec![];
    if image::DynamicImage::ImageRgba8(part).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).is_ok() {
        match deliver(app, "tray", png, None) {
            Ok(msg) => { let _ = app.emit("toast", msg); }
            Err(e) => crate::studio::notify(app, format!("The screenshot was not saved: {e}")),
        }
    }
}

/// One region of a monitor (in its pixels), kept inside the monitor. Only the region is grabbed, not the whole screen
/// (a 4K screen is 33 MB a grab); if that fails, the whole screen is grabbed and cut.
pub fn grab_region(mon: &xcap::Monitor, x: i32, y: i32, w: u32, h: u32) -> Option<image::RgbaImage> {
    let (mw, mh) = (mon.width().ok()?, mon.height().ok()?);
    if mw == 0 || mh == 0 {
        return None;
    }
    let x = x.clamp(0, mw as i32 - 1) as u32;
    let y = y.clamp(0, mh as i32 - 1) as u32;
    let (w, h) = (w.clamp(1, mw - x), h.clamp(1, mh - y));
    if let Ok(img) = mon.capture_region(x, y, w, h) {
        if img.width() == w && img.height() == h {
            return Some(img);
        }
    }
    let img = mon.capture_image().ok()?;
    let x = x.min(img.width().saturating_sub(1));
    let y = y.min(img.height().saturating_sub(1));
    let (w, h) = (w.min(img.width() - x).max(1), h.min(img.height() - y).max(1));
    Some(image::imageops::crop_imm(&img, x, y, w, h).to_image())
}

/// A picture floating above every window, as a reference while you work.
pub fn pin(app: &AppHandle, png: Vec<u8>) {
    let (w, h) = crate::library::dims(&png).unwrap_or((400, 300));
    let st = app.state::<State>();
    let id = {
        let mut s = st.lock().unwrap();
        s.next_pin += 1;
        let id = s.next_pin;
        s.pins.push((id, png));
        id
    };
    let label = format!("pin-{id}");
    let url = WebviewUrl::App(format!("index.html?view=pin&id={id}").into());
    let scale = app.primary_monitor().ok().flatten().map(|m| m.scale_factor()).unwrap_or(1.0);
    let (lw, lh) = ((w as f64 / scale).min(900.0), (h as f64 / scale).min(700.0));
    let k = (lw / (w as f64 / scale)).min(lh / (h as f64 / scale));
    let _ = WebviewWindowBuilder::new(app, &label, url)
        .title("SceneBrick pin")
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(true)
        .inner_size((w as f64 / scale) * k, (h as f64 / scale) * k)
        .build();
}

#[tauri::command]
pub fn pin_image(state: tauri::State<State>, id: u32) -> Result<tauri::ipc::Response, String> {
    let s = state.lock().unwrap();
    s.pins.iter().find(|p| p.0 == id).map(|p| tauri::ipc::Response::new(p.1.clone())).ok_or("Gone.".into())
}

#[tauri::command]
pub fn pin_close(app: AppHandle, id: u32) {
    app.state::<State>().lock().unwrap().pins.retain(|p| p.0 != id);
    if let Some(w) = app.get_webview_window(&format!("pin-{id}")) {
        let _ = w.destroy();
    }
}

/// Pins a picture that is already in the screenshots folder.
#[tauri::command(async)]
pub fn pin_bytes(app: AppHandle, request: tauri::ipc::Request) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else { return Err("No picture.".into()) };
    pin(&app, png.clone());
    Ok(())
}

/// The page sends a finished picture to the clipboard (Studio's Copy).
#[tauri::command(async)]
pub fn copy_bytes(request: tauri::ipc::Request) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else { return Err("No picture.".into()) };
    copy_png(png)
}

/// The page asks for a capture (Studio's buttons). A short wait lets Studio get out of the way first.
#[tauri::command]
pub fn capture_start(app: AppHandle, mode: String, delay: u64) {
    let wait = if delay > 0 { delay.saturating_mul(1000) } else { 250 }.min(30_000);
    if let Some(w) = app.get_webview_window("studio") {
        let _ = w.minimize();
    }
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(wait));
        let a = app.clone();
        let _ = app.run_on_main_thread(move || start(&a, &mode));
    });
}
