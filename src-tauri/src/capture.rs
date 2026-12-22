// Taking a screenshot. At the key every monitor is grabbed first, before anything else can make the moment late, and
// shown at once on the freeze screen (freeze.rs). The capture overlays (one borderless window per monitor, at that
// monitor's own pixel size, which keeps mixed-DPI setups sharp) are made once, kept loaded and hidden, and wait for
// the next capture: they take the picture, paint it, and show over the freeze screen. The person drags a region (or
// clicks a window); the page sends back the finished PNG with what to do with it. When a capture ends its pictures
// are dropped, and the overlays hide and reload, ready for the next one.
use serde::Serialize;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

use crate::library::{self, Captured, ShotInfo};

#[derive(Serialize, Clone)]
pub struct WinRect {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub title: String,
    pub app: String,
    /// Its program (0: not known). Only used here, to look up the version of the one captured.
    #[serde(skip)]
    pub pid: u32,
}

#[derive(Serialize, Clone)]
pub struct FrameInfo {
    /// Which capture this is. A page says it back with everything it asks for: one that was cancelled may still be busy
    /// when the next capture has begun, and must not show itself over it, end it or take its press.
    pub gen: u32,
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
    /// When the key was pressed and when the pictures were taken (ms since 1970), for the speed figures in Settings.
    pub pressed: u64,
    pub grabbed: u64,
}

struct Frame {
    info: FrameInfo,
    rgba: Arc<Vec<u8>>,
}

/// A press on the freeze screen before the overlay showed, in that monitor's picture pixels; `up` once let go.
#[derive(Serialize, Clone)]
pub struct Press {
    pub m: usize,
    pub x: i32,
    pub y: i32,
    pub up: Option<(i32, i32)>,
}

#[derive(Default)]
pub struct CaptureState {
    frames: Vec<Frame>,
    busy: bool,
    last: Option<(usize, i32, i32, u32, u32)>,
    pins: Vec<(u32, Vec<u8>)>,
    next_pin: u32,
    /// Counts captures, so a watchdog from an earlier one cannot end the next.
    gen: u32,
    /// An overlay of this capture has its pictures; one has shown itself (see `watch`).
    given: bool,
    ready: bool,
    /// Overlays loaded and waiting for a capture (by monitor).
    waiting: Vec<usize>,
    press: Option<Press>,
}

impl CaptureState {
    /// An overlay page has loaded (each load says so once). True: this capture is for it. It does not matter that the
    /// capture was already sent to this monitor: a page that is asking has just loaded, so that went to the page
    /// before it, which a cancelled capture was still reloading. Turning this one down would leave nobody to show it.
    fn arm(&mut self, m: usize) -> bool {
        self.waiting.retain(|&w| w != m);
        let now = self.frames.iter().any(|f| f.info.index == m);
        if !now {
            self.waiting.push(m);
        }
        self.given |= now;
        now
    }

    /// Whether capture `gen` is still going.
    fn on(&self, gen: u32) -> bool {
        self.busy && self.gen == gen
    }
}

/// A monitor's number, and where it is (screen pixels: x, y, width, height).
type Place = (usize, (i32, i32, u32, u32));

pub type State = Mutex<CaptureState>;

fn label(index: usize) -> String {
    format!("overlay-{index}")
}

/// Starts a capture. `mode` is "region", "window" or "screen". Never on the main thread: the overlays need it free.
pub fn start(app: &AppHandle, mode: &str) {
    let pressed = library::now_ms();
    let (app, mode) = (app.clone(), mode.to_string());
    std::thread::spawn(move || run(&app, &mode, pressed));
}

fn run(app: &AppHandle, mode: &str, pressed: u64) {
    let st = app.state::<State>();
    let gen = {
        let mut s = st.lock().unwrap();
        if s.busy {
            return;
        }
        s.busy = true;
        /* never 0: that is no capture */
        s.gen = s.gen.wrapping_add(1).max(1);
        s.given = false;
        s.ready = false;
        s.press = None;
        s.gen
    };
    /* from the first moment, so whatever goes wrong below, the key works again */
    watch(app, gen);
    /* the pictures first; the windows that can be picked are listed alongside */
    let list = std::thread::spawn(window_list);
    let shots = match grab_monitors() {
        Ok(s) if !s.is_empty() => s,
        Ok(_) => return fail(app, "no monitor answered."),
        Err(e) => return fail(app, &e),
    };
    let grabbed = library::now_ms();
    let shots: Vec<(Shot, Arc<Vec<u8>>)> = shots
        .into_iter()
        .map(|mut s| {
            let p = Arc::new(std::mem::take(&mut s.img).into_raw());
            (s, p)
        })
        .collect();
    let cursor = cursor_now(app);
    crate::freeze::show(
        app,
        gen,
        shots
            .iter()
            .map(|(s, p)| crate::freeze::Pane { index: s.index, x: s.x, y: s.y, w: s.w, h: s.h, iw: s.iw, ih: s.ih, rgba: p.clone() })
            .collect(),
    );
    let wins = list.join().unwrap_or_default();
    let set = crate::settings::load(app);
    let steps = set.steps;
    let ocr_lang = if set.ocr_lang.is_empty() { "eng".to_string() } else { set.ocr_lang.clone() };
    let geo: Vec<Place> = shots.iter().map(|(s, _)| (s.index, (s.x, s.y, s.w, s.h))).collect();
    let last = st.lock().unwrap().last;
    let mut frames = vec![];
    for (shot, rgba) in shots {
        let Shot { index, x, y, w, h, scale, primary, iw, ih, .. } = shot;
        /* the image can come back at a different size than the monitor reports (scaling); use the image's own size */
        let kx = iw as f32 / w.max(1) as f32;
        let ky = ih as f32 / h.max(1) as f32;
        let local = |px: i32, py: i32| (((px - x) as f32 * kx) as i32, ((py - y) as f32 * ky) as i32);
        let on = |px: i32, py: i32| px >= x && py >= y && px < x + w as i32 && py < y + h as i32;
        let windows = wins
            .iter()
            .filter(|r| r.x < x + w as i32 && r.y < y + h as i32 && r.x + r.w as i32 > x && r.y + r.h as i32 > y)
            .map(|r| {
                let (lx, ly) = local(r.x, r.y);
                WinRect { x: lx, y: ly, w: (r.w as f32 * kx) as u32, h: (r.h as f32 * ky) as u32, title: r.title.clone(), app: r.app.clone(), pid: r.pid }
            })
            .collect();
        let info = FrameInfo {
            gen,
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
            grabbed,
        };
        frames.push(Frame { info, rgba });
    }
    /* overlays already waiting get the capture now; one still loading asks for it when it is ready (capture_armed) */
    let go: Vec<usize> = {
        let mut s = st.lock().unwrap();
        /* Esc on the freeze screen while this was being put together: it is over */
        if !s.on(gen) {
            return;
        }
        s.frames = frames;
        let ready: Vec<usize> = s.waiting.iter().copied().filter(|m| geo.iter().any(|g| g.0 == *m)).collect();
        s.waiting.retain(|m| !ready.contains(m));
        s.given = !ready.is_empty();
        ready
    };
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        place(&a, &geo);
        for m in go {
            let _ = a.emit_to(label(m).as_str(), "capture-go", m);
        }
    });
}

/// A capture whose overlay never shows must not keep the freeze screen up or the key busy. A page that has its pictures
/// gets 8 seconds; one that is still loading (just after signing in, when Windows is slowest) gets 30, as the picture is
/// safe on the freeze screen and Esc ends it any time. The overlays are then made anew: a page whose browser has died
/// does not come back by reloading.
fn watch(app: &AppHandle, gen: u32) {
    const STEP: u64 = 500;
    let a = app.clone();
    std::thread::spawn(move || {
        let (mut all, mut given) = (0, 0);
        while all < 30_000 && given < 8_000 {
            std::thread::sleep(std::time::Duration::from_millis(STEP));
            let st = a.state::<State>();
            let s = st.lock().unwrap();
            if !s.on(gen) || s.ready {
                return;
            }
            all += STEP;
            given += if s.given { STEP } else { 0 };
        }
        close_overlays(&a);
        for (label, w) in a.webview_windows() {
            if label.starts_with("overlay-") {
                let _ = w.destroy();
            }
        }
        warm(&a);
        crate::studio::notify(&a, "The capture screen did not open. Press Print Screen to try again.".into());
    });
}

/// Where the mouse is, asked from Windows itself: through the app it would wait for the main thread, which can be busy
/// for seconds just after SceneBrick starts.
#[cfg(windows)]
fn cursor_now(_app: &AppHandle) -> Option<(i32, i32)> {
    let mut p = windows::Win32::Foundation::POINT::default();
    unsafe { windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut p) }.ok()?;
    Some((p.x, p.y))
}
#[cfg(not(windows))]
fn cursor_now(app: &AppHandle) -> Option<(i32, i32)> {
    app.cursor_position().ok().map(|p| (p.x as i32, p.y as i32))
}

fn fail(app: &AppHandle, why: &str) {
    close_overlays(app);
    /* Studio is usually closed when the key is pressed: the reason must not go nowhere */
    crate::studio::notify(app, format!("Can't take a screenshot: {why}"));
}

/// Makes sure each monitor has its overlay, hidden, at that monitor's place and size. Main thread only.
fn place(app: &AppHandle, geo: &[Place]) {
    for (index, (x, y, w, h)) in geo {
        let l = label(*index);
        let win = match app.get_webview_window(&l) {
            Some(w) => w,
            None => {
                let url = WebviewUrl::App(format!("index.html?view=overlay&m={index}").into());
                let Ok(w) = WebviewWindowBuilder::new(app, &l, url)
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
                w
            }
        };
        let _ = win.set_position(PhysicalPosition::new(*x, *y));
        let _ = win.set_size(PhysicalSize::new(*w, *h));
    }
}

/// Loads the overlays ahead, soon after SceneBrick starts, so the first capture is as quick as the rest.
pub fn warm(app: &AppHandle) {
    let a = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(1500));
        let geo: Vec<Place> = xcap::Monitor::all()
            .unwrap_or_default()
            .iter()
            .enumerate()
            .filter_map(|(i, m)| Some((i, (m.x().ok()?, m.y().ok()?, m.width().ok()?, m.height().ok()?))))
            .collect();
        let b = a.clone();
        let _ = a.run_on_main_thread(move || place(&b, &geo));
    });
}

/// An overlay page has loaded. True: there is a capture for it, start now. False: it waits for "capture-go".
#[tauri::command]
pub fn capture_armed(state: tauri::State<State>, m: usize) -> bool {
    state.lock().unwrap().arm(m)
}

/// An overlay window closed for good (a crash): a capture in progress ends, and it is made again next time.
pub fn window_gone(app: &AppHandle, label: &str) {
    if let Some(m) = label.strip_prefix("overlay-").and_then(|n| n.parse::<usize>().ok()) {
        let busy = {
            let st = app.state::<State>();
            let mut s = st.lock().unwrap();
            s.waiting.retain(|&w| w != m);
            s.busy
        };
        if busy {
            close_overlays(app);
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
    /// The picture's own size, which can differ from the monitor's.
    iw: u32,
    ih: u32,
    img: image::RgbaImage,
}

/// Every monitor's picture, at the moment of the key.
fn grab_monitors() -> Result<Vec<Shot>, String> {
    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let mut why = None;
    let shots: Vec<Shot> = monitors
        .iter()
        .enumerate()
        .filter_map(|(index, m)| {
            let (x, y, w, h) = (m.x().ok()?, m.y().ok()?, m.width().ok()?, m.height().ok()?);
            let img = m.capture_image().map_err(|e| why = Some(e.to_string())).ok()?;
            Some(Shot { index, x, y, w, h, scale: m.scale_factor().unwrap_or(1.0), primary: m.is_primary().unwrap_or(false), iw: img.width(), ih: img.height(), img })
        })
        .collect();
    match why {
        Some(e) if shots.is_empty() => Err(e),
        _ => Ok(shots),
    }
}

/// Windows that can be picked, front to back (screen pixels, the window as drawn, title bar included). Only calls that
/// never wait on the window's app: a hung app can't hold up the capture.
#[cfg(windows)]
fn window_list() -> Vec<WinRect> {
    use std::collections::HashMap;
    use std::ffi::c_void;
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowLongPtrW, GetWindowThreadProcessId, InternalGetWindowText, IsIconic, IsWindowVisible,
        GWL_EXSTYLE, WS_EX_TOOLWINDOW,
    };
    unsafe extern "system" fn each(h: HWND, lp: LPARAM) -> BOOL {
        let all = unsafe { &mut *(lp.0 as *mut Vec<isize>) };
        all.push(h.0 as isize);
        true.into()
    }
    let mut all: Vec<isize> = vec![];
    let _ = unsafe { EnumWindows(Some(each), LPARAM(&mut all as *mut Vec<isize> as isize)) };
    let mut names: HashMap<u32, String> = HashMap::new();
    let mut out = vec![];
    for raw in all {
        let h = HWND(raw as *mut c_void);
        unsafe {
            if !IsWindowVisible(h).as_bool() || IsIconic(h).as_bool() {
                continue;
            }
            let mut cls = [0u16; 64];
            let n = GetClassNameW(h, &mut cls).max(0) as usize;
            let class = String::from_utf16_lossy(&cls[..n]);
            if class == "Progman" || class == "Button" || class == "SceneBrickFreeze" {
                continue;
            }
            let mut cloaked = 0u32;
            if DwmGetWindowAttribute(h, DWMWA_CLOAKED, &mut cloaked as *mut u32 as *mut c_void, 4).is_ok() && cloaked != 0 {
                continue;
            }
            let mut r = RECT::default();
            if DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS, &mut r as *mut RECT as *mut c_void, std::mem::size_of::<RECT>() as u32).is_err() {
                continue;
            }
            let (ww, hh) = ((r.right - r.left).max(0) as u32, (r.bottom - r.top).max(0) as u32);
            if ww < 40 || hh < 30 {
                continue;
            }
            let mut buf = [0u16; 256];
            let n = InternalGetWindowText(h, &mut buf).max(0) as usize;
            let title = String::from_utf16_lossy(&buf[..n]);
            let ex = GetWindowLongPtrW(h, GWL_EXSTYLE) as u32;
            if (ex & WS_EX_TOOLWINDOW.0 != 0 && title.is_empty()) || title == "SceneBrick capture" {
                continue;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(h, Some(&mut pid as *mut u32));
            let app = names.entry(pid).or_insert_with(|| exe_name(pid)).clone();
            out.push(WinRect { x: r.left, y: r.top, w: ww, h: hh, title, app, pid });
        }
    }
    out
}

/// A process's program name ("chrome" for chrome.exe), without opening the program file.
#[cfg(windows)]
fn exe_name(pid: u32) -> String {
    std::path::Path::new(&exe_path(pid)).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

#[cfg(windows)]
fn exe_path(pid: u32) -> String {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    unsafe {
        let Ok(p) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return String::new() };
        let mut buf = [0u16; 520];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(p, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
        let _ = CloseHandle(p);
        if !ok {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..len as usize])
    }
}

/// A program's version ("12.3.4.0"), read from its file once the capture is over. Empty when it has none.
#[cfg(windows)]
fn app_version(pid: u32) -> String {
    use std::ffi::c_void;
    use windows::core::{w, HSTRING};
    use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, VS_FIXEDFILEINFO};
    let path = if pid == 0 { String::new() } else { exe_path(pid) };
    /* a program run from the network could keep the save waiting */
    if path.is_empty() || path.starts_with(r"\\") {
        return String::new();
    }
    let path = HSTRING::from(path);
    unsafe {
        let size = GetFileVersionInfoSizeW(&path, None);
        if size == 0 {
            return String::new();
        }
        /* u32s, so the block is aligned for what is read out of it */
        let mut block = vec![0u32; (size as usize).div_ceil(4)];
        let at = block.as_mut_ptr() as *mut c_void;
        let (mut found, mut len) = (std::ptr::null_mut::<c_void>(), 0u32);
        if GetFileVersionInfoW(&path, None, size, at).is_err()
            || !VerQueryValueW(at, w!("\\"), &mut found, &mut len).as_bool()
            || found.is_null()
            || (len as usize) < std::mem::size_of::<VS_FIXEDFILEINFO>()
        {
            return String::new();
        }
        let v = std::ptr::read_unaligned(found as *const VS_FIXEDFILEINFO);
        format!("{}.{}.{}.{}", v.dwFileVersionMS >> 16, v.dwFileVersionMS & 0xFFFF, v.dwFileVersionLS >> 16, v.dwFileVersionLS & 0xFFFF)
    }
}
#[cfg(not(windows))]
fn app_version(_pid: u32) -> String {
    String::new()
}

/// The window a region shows: the frontmost one over its middle, if it fills at least half of the region.
fn shown_window<'a>(windows: &'a [WinRect], region: &[i32]) -> Option<&'a WinRect> {
    let [x, y, w, h] = *region else { return None };
    let (cx, cy) = (x + w / 2, y + h / 2);
    let r = windows.iter().find(|r| cx >= r.x && cy >= r.y && cx < r.x + r.w as i32 && cy < r.y + r.h as i32)?;
    let over = |a: i32, al: i32, b: i32, bl: i32| ((a + al).min(b + bl) - a.max(b)).max(0) as i64;
    let part = over(x, w, r.x, r.w as i32) * over(y, h, r.y, r.h as i32);
    (part * 2 >= w as i64 * h as i64).then_some(r)
}

/// The details of a picture taken without the overlay: which window it shows is not known.
pub fn from_screen(how: &str, scale: f32) -> Captured {
    Captured { cursor: None, shot: Some(ShotInfo { taken: library::now_ms(), how: how.into(), scale, ..Default::default() }) }
}

#[cfg(not(windows))]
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
            Some(WinRect { x, y, w: ww, h: hh, title, app, pid: 0 })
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

/// The overlay has drawn its picture: show it over the freeze screen, then close that. Returns a press made on the
/// freeze screen of this monitor, for the overlay to carry on with.
#[tauri::command]
pub fn capture_ready(app: AppHandle, m: usize, gen: u32) -> Option<Press> {
    let press = {
        let st = app.state::<State>();
        let mut s = st.lock().unwrap();
        /* cancelled while the page was painting: it is about to reload, and showing it would leave a blank screen up */
        if !s.on(gen) {
            return None;
        }
        s.ready = true;
        s.press.take_if(|p| p.m == m)
    };
    if let Some(w) = app.get_webview_window(&label(m)) {
        let _ = w.show();
        let _ = w.set_focus();
    }
    /* a moment later, so the overlay is on screen before the picture under it goes */
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(60));
        crate::freeze::close(m, gen);
    });
    press
}

/// The freeze screen was pressed (picture pixels of monitor `m`).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn freeze_press(app: &AppHandle, m: usize, x: i32, y: i32) {
    let st = app.state::<State>();
    let mut s = st.lock().unwrap();
    if s.busy {
        s.press = Some(Press { m, x, y, up: None });
    }
}

/// ...and let go (picture pixels of the monitor it was pressed on).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn freeze_release(app: &AppHandle, x: i32, y: i32) {
    let st = app.state::<State>();
    let mut s = st.lock().unwrap();
    if let Some(p) = s.press.as_mut() {
        p.up = Some((x, y));
    }
}

/// Ends the capture: the freeze screen goes, the pictures are dropped, and the overlays hide and reload, ready for the
/// next one (a reload also clears anything the last capture left in the page).
fn close_overlays(app: &AppHandle) {
    crate::freeze::close_all();
    {
        let st = app.state::<State>();
        let mut s = st.lock().unwrap();
        s.frames.clear();
        s.frames.shrink_to_fit();
        s.waiting.clear();
        s.press = None;
        s.busy = false;
    }
    for (label, w) in app.webview_windows() {
        if label.starts_with("overlay-") {
            let _ = w.hide();
            let _ = w.reload();
        }
    }
}

/// Esc on the freeze screen, Alt+F4 on an overlay.
pub fn cancel(app: &AppHandle) {
    close_overlays(app);
}

#[tauri::command]
pub fn capture_cancel(app: AppHandle, gen: Option<u32>) {
    /* none: a page that could not start at all, so it knows no capture */
    let on = gen.is_none_or(|g| app.state::<State>().lock().unwrap().on(g));
    if on {
        close_overlays(&app);
    }
}

/// The finished picture comes back as the raw PNG body. Headers: x-action (copy, save, saveas, tray, pin, edit),
/// x-gen, x-monitor, x-region "x,y,w,h" (to remember for "repeat last region") and x-cursor "x,y" (in the picture).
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
    if !get("x-gen").parse().is_ok_and(|g| app.state::<State>().lock().unwrap().on(g)) {
        return Err("This capture is over.".into());
    }
    if region.len() == 4 {
        app.state::<State>().lock().unwrap().last = Some((monitor, region[0], region[1], region[2].max(1) as u32, region[3].max(1) as u32));
    }
    /* read before the capture's pictures and windows are dropped */
    let from = app.state::<State>().lock().unwrap().frames.iter().find(|f| f.info.index == monitor).map(|f| {
        let win = shown_window(&f.info.windows, &region);
        let shot = ShotInfo { taken: f.info.grabbed, app: win.map(|w| w.app.clone()).unwrap_or_default(), version: String::new(), scale: f.info.scale, how: f.info.mode.clone() };
        (shot, win.map_or(0, |w| w.pid))
    });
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
    let shot = from.map(|(s, pid)| ShotInfo { version: if action == "copy" { String::new() } else { app_version(pid) }, ..s });
    /* the overlay is gone by now, so the result (or the error) is shown in Studio, never lost */
    match deliver(&app, &action, png, Captured { cursor, shot }) {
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
pub fn deliver(app: &AppHandle, action: &str, png: Vec<u8>, at: Captured) -> Result<String, String> {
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
            let keep = move |why: &str, at: Captured, png: &[u8]| -> Result<String, String> {
                let item = library::save_png(app, &collection, png, at)?;
                let _ = app.emit("library-changed", &collection);
                Ok(format!("{why}; kept in {collection} as {}", item.label))
            };
            let Some(path) = path.and_then(|p| p.into_path().ok()) else { return keep("Not saved as a file", at, &png) };
            let lower = path.to_string_lossy().to_lowercase();
            let written = if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
                crate::library::decode(&png).and_then(|img| img.to_rgb8().save_with_format(&path, image::ImageFormat::Jpeg).map_err(|e| e.to_string()))
            } else {
                std::fs::write(&path, &png).map_err(|e| e.to_string())
            };
            match written {
                Ok(()) => Ok("Saved".into()),
                Err(e) => keep(&format!("Not saved as a file ({e})"), at, &png),
            }
        }
        "scroll" => Ok(String::new()),
        "pin" => {
            pin(app, png);
            Ok(String::new())
        }
        "edit" => {
            let item = library::save_png(app, &collection, &png, at)?;
            crate::studio::open(app, Some(format!("edit/{}/{}", library::pct_encode(&collection), library::pct_encode(&item.file))));
            Ok(String::new())
        }
        _ => {
            // "tray" and "save": into the active collection, and on the clipboard too, the way people expect
            // the clipboard first: that is what the person waits for to paste, and saving also makes the small picture
            let copied = copy_png(&png);
            let item = library::save_png(app, &collection, &png, at)?;
            let _ = app.emit("library-changed", &collection);
            let msg = match copied {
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
    let at = from_screen("repeat", mon.scale_factor().unwrap_or(0.0));
    let mut png = vec![];
    if image::DynamicImage::ImageRgba8(part).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).is_ok() {
        match deliver(app, "tray", png, at) {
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
        start(&app, &mode);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(index: usize) -> Frame {
        let info = FrameInfo {
            gen: 1, index, x: 0, y: 0, w: 1, h: 1, scale: 1.0, primary: true, windows: vec![], cursor: None, mode: "region".into(),
            steps: false, ocr_lang: "eng".into(), last: None, pressed: 0, grabbed: 0,
        };
        Frame { info, rgba: Arc::new(vec![0; 4]) }
    }

    #[test]
    fn a_region_belongs_to_the_front_window_that_fills_it() {
        let win = |x, y, w, h, app: &str| WinRect { x, y, w, h, title: String::new(), app: app.into(), pid: 1 };
        let all = [win(100, 100, 200, 200, "front"), win(0, 0, 1000, 800, "back")];
        let app = |r: &[i32]| shown_window(&all, r).map(|w| w.app.as_str());
        assert_eq!(app(&[120, 120, 50, 50]), Some("front"));
        assert_eq!(app(&[400, 400, 100, 100]), Some("back"));
        /* its middle is over the front window, which covers only a corner of it: no single window */
        assert_eq!(app(&[-100, -100, 500, 500]), None);
        assert_eq!(app(&[-600, -600, 1600, 1600]), None);
        assert_eq!(app(&[2000, 0, 10, 10]), None);
        assert_eq!(app(&[]), None);
    }

    #[test]
    fn a_loaded_overlay_waits_until_there_is_a_capture_for_its_monitor() {
        let mut s = CaptureState::default();
        assert!(!s.arm(0));
        assert!(!s.arm(0));
        assert_eq!(s.waiting, [0]);
        s.frames.push(frame(1));
        assert!(!s.arm(0));
        assert!(s.arm(1));
        assert_eq!(s.waiting, [0]);
    }

    #[test]
    fn a_page_of_an_ended_capture_is_not_listened_to() {
        let mut s = CaptureState { gen: 7, busy: true, ..Default::default() };
        assert!(s.on(7) && !s.on(6));
        s.busy = false;
        assert!(!s.on(7));
    }

    /* Esc, then the key again at once: the capture was sent to a page that was just being reloaded. The page that
       comes after it must still get the capture, or nothing shows until the watchdog ends it 8 seconds later. */
    #[test]
    fn a_capture_sent_to_a_page_that_reloaded_still_reaches_the_next_page() {
        let mut s = CaptureState::default();
        s.arm(0);
        s.frames.push(frame(0));
        s.waiting.retain(|&m| m != 0);
        assert!(s.arm(0));
        assert!(s.waiting.is_empty());
    }
}
