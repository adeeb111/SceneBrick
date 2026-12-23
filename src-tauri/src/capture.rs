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
    /// Its handle, for a live pin (0: not known).
    #[serde(skip)]
    pub hwnd: isize,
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
    /// The mouse was on what is captured, not on the button that started this: a step may point at it.
    pub pointing: bool,
    pub mode: String,
    pub steps: bool,
    pub ocr_lang: String,
    /// The person's own words that are always hidden (Settings), one a line.
    pub words: String,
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
    /// Counts captures, so a watchdog from an earlier one cannot end the next.
    gen: u32,
    /// The monitors whose overlay has its picture, and those whose overlay has shown itself (see `watch`).
    given: Vec<usize>,
    ready: Vec<usize>,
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
        if now {
            self.given.push(m);
        }
        now
    }

    /// Whether the keys go to this monitor's overlay: the one the mouse is on, or any of them while that is not known.
    fn keys_go_to(&self, m: usize) -> bool {
        let with = self.frames.iter().find(|f| f.info.cursor.is_some());
        with.is_none_or(|f| f.info.index == m)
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

/// Between captures the hidden pages give back what memory they can, and take it again at the key.
/// The keys go into the page, not only to its window. Shown again right after Esc, the window was in front and still the
/// page had no keys until it was clicked: Windows gives them to the window, and WebView2 keeps them outside its page.
#[cfg(windows)]
fn keys_to_page(w: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC;
    let _ = w.with_webview(|v| unsafe {
        let _ = v.controller().MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    });
}
#[cfg(not(windows))]
fn keys_to_page(_w: &tauri::WebviewWindow) {}

#[cfg(windows)]
fn ease(app: &AppHandle, rest: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL};
    use windows_core::Interface;
    for (_, w) in app.webview_windows().into_iter().filter(|(l, _)| l.starts_with("overlay-")) {
        let _ = w.with_webview(move |v| unsafe {
            let page = v.controller().CoreWebView2().and_then(|c| c.cast::<ICoreWebView2_19>());
            if let Ok(page) = page {
                let _ = page.SetMemoryUsageTargetLevel(if rest { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL });
            }
        });
    }
}
#[cfg(not(windows))]
fn ease(_app: &AppHandle, _rest: bool) {}

/// Once the pages have loaded again and nobody has pressed the key meanwhile.
fn rest_soon(app: &AppHandle) {
    let a = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(4));
        let st = a.state::<State>();
        /* held while asking: a key press right now waits its turn and wakes them after this */
        let s = st.lock().unwrap();
        if !s.busy {
            ease(&a, true);
        }
    });
}

/// Starts a capture. `mode` is "region", "window" or "screen". Never on the main thread: the overlays need it free.
pub fn start(app: &AppHandle, mode: &str) {
    start_from(app, mode, true);
}

/// `pointing` false: started with a click on SceneBrick itself, so where the mouse is says nothing about the picture.
pub fn start_from(app: &AppHandle, mode: &str, pointing: bool) {
    let pressed = library::now_ms();
    let (app, mode) = (app.clone(), mode.to_string());
    std::thread::spawn(move || run(&app, &mode, pressed, pointing));
}

fn run(app: &AppHandle, mode: &str, pressed: u64, pointing: bool) {
    let st = app.state::<State>();
    let gen = {
        let mut s = st.lock().unwrap();
        if s.busy {
            return;
        }
        s.busy = true;
        /* never 0: that is no capture */
        s.gen = s.gen.wrapping_add(1).max(1);
        s.given.clear();
        s.ready.clear();
        s.press = None;
        s.gen
    };
    crate::livedraw::during_capture(app, true);
    ease(app, false);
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
                WinRect { x: lx, y: ly, w: (r.w as f32 * kx) as u32, h: (r.h as f32 * ky) as u32, title: r.title.clone(), app: r.app.clone(), pid: r.pid, hwnd: r.hwnd }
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
            pointing,
            mode: mode.to_string(),
            steps,
            ocr_lang: ocr_lang.clone(),
            words: set.mcp_words.clone(),
            last: last.filter(|l| l.0 == index).map(|l| (l.1, l.2, l.3, l.4)),
            pressed,
            grabbed,
        };
        frames.push(Frame { info, rgba });
    }
    /* overlays already waiting get the capture now; one still loading asks for it when it is ready (capture_armed) */
    let mut hand: Vec<(FrameInfo, Arc<Vec<u8>>)> = vec![];
    let go: Vec<usize> = {
        let mut s = st.lock().unwrap();
        /* Esc on the freeze screen while this was being put together: it is over */
        if !s.on(gen) {
            return;
        }
        for f in &frames {
            hand.push((f.info.clone(), f.rgba.clone()));
        }
        s.frames = frames;
        let ready: Vec<usize> = s.waiting.iter().copied().filter(|m| geo.iter().any(|g| g.0 == *m)).collect();
        s.waiting.retain(|m| !ready.contains(m));
        s.given = ready.clone();
        ready
    };
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        /* the overlays that are there start first: making one for a new monitor takes a while */
        put(&a, &geo);
        for (info, rgba) in hand.into_iter().filter(|h| go.contains(&h.0.index)) {
            give(&a, info, rgba);
        }
        place(&a, &geo);
    });
}

/// Tells a waiting overlay to start, with its picture in memory both sides can read: through the normal way 8 MB took
/// longer than everything else together. Where that is not possible the page asks for the picture itself.
#[cfg(windows)]
fn give(app: &AppHandle, info: FrameInfo, rgba: Arc<Vec<u8>>) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment12, ICoreWebView2_17, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY};
    use windows_core::Interface;
    let m = info.index;
    let Some(w) = app.get_webview_window(&label(m)) else { return };
    let a = app.clone();
    let asked = w.with_webview(move |v| {
        let post = || -> windows_core::Result<()> {
            let said = windows_core::HSTRING::from(serde_json::to_string(&info).unwrap_or_default());
            unsafe {
                let page = v.controller().CoreWebView2()?.cast::<ICoreWebView2_17>()?;
                let buf = v.environment().cast::<ICoreWebView2Environment12>()?.CreateSharedBuffer(rgba.len() as u64)?;
                let mut at = std::ptr::null_mut();
                buf.Buffer(&mut at)?;
                std::ptr::copy_nonoverlapping(rgba.as_ptr(), at, rgba.len());
                page.PostSharedBufferToScript(&buf, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY, &said)?;
                /* this side is done with it; the page lets go of its own */
                let _ = buf.Close();
            }
            Ok(())
        };
        if post().is_err() {
            let _ = a.emit_to(label(m).as_str(), "capture-go", m);
        }
    });
    if asked.is_err() {
        let _ = app.emit_to(label(m).as_str(), "capture-go", m);
    }
}
#[cfg(not(windows))]
fn give(app: &AppHandle, info: FrameInfo, _rgba: Arc<Vec<u8>>) {
    let _ = app.emit_to(label(info.index).as_str(), "capture-go", info.index);
}

/// What the watchdog does about a capture at one of its looks.
#[derive(Debug, PartialEq)]
enum Look {
    Done,
    Wait,
    /// These monitors never showed their overlay; others did and go on.
    Drop(Vec<usize>),
    End,
}

const STEP: u64 = 500;

impl CaptureState {
    /// `all`: how long it has been. `had`: how long each monitor's page has had its picture.
    fn look(&self, all: u64, had: &mut std::collections::HashMap<usize, u64>) -> Look {
        let late: Vec<usize> = self.frames.iter().map(|f| f.info.index).filter(|m| !self.ready.contains(m)).collect();
        if late.is_empty() && !self.frames.is_empty() {
            return Look::Done;
        }
        for m in late.iter().filter(|m| self.given.contains(m)) {
            *had.entry(*m).or_default() += STEP;
        }
        let dead: Vec<usize> = late.into_iter().filter(|m| all >= 30_000 || had.get(m).is_some_and(|t| *t >= 8_000)).collect();
        match (dead.is_empty(), self.ready.is_empty()) {
            (true, _) if all < 30_000 => Look::Wait,
            (false, false) => Look::Drop(dead),
            _ => Look::End,
        }
    }
}

/// A capture whose overlay never shows must not keep the freeze screen up or the key busy. A page that has its picture
/// gets 8 seconds; one that is still loading (just after signing in, when Windows is slowest) gets 30, as the picture is
/// safe on the freeze screen and Esc ends it any time. Each monitor is watched by itself: one that stays frozen is let
/// go while the others go on. Such an overlay is made anew: a page whose browser has died does not come back by
/// reloading.
fn watch(app: &AppHandle, gen: u32) {
    let a = app.clone();
    std::thread::spawn(move || {
        let (mut all, mut had) = (0, std::collections::HashMap::new());
        loop {
            std::thread::sleep(std::time::Duration::from_millis(STEP));
            all += STEP;
            let dead = {
                let st = a.state::<State>();
                let mut s = st.lock().unwrap();
                if !s.on(gen) {
                    return;
                }
                match s.look(all, &mut had) {
                    Look::Done => return,
                    Look::Wait => continue,
                    Look::End => vec![],
                    Look::Drop(dead) => {
                        /* no longer part of this capture, so closing its overlay does not end it */
                        s.frames.retain(|f| !dead.contains(&f.info.index));
                        s.press.take_if(|p| dead.contains(&p.m));
                        dead
                    }
                }
            };
            let ended = dead.is_empty();
            if ended {
                close_overlays(&a);
            }
            for m in &dead {
                crate::freeze::close(*m, gen);
            }
            for (l, w) in a.webview_windows() {
                if l.strip_prefix("overlay-").and_then(|n| n.parse::<usize>().ok()).is_some_and(|m| ended || dead.contains(&m)) {
                    let _ = w.destroy();
                }
            }
            warm(&a);
            if ended {
                crate::studio::notify(&a, "The capture screen did not open. Press Print Screen to try again.".into());
                return;
            }
        }
    });
}

/// Where the mouse is, asked from Windows itself: through the app it would wait for the main thread, which can be busy
/// for seconds just after SceneBrick starts.
#[cfg(windows)]
pub(crate) fn cursor_now(_app: &AppHandle) -> Option<(i32, i32)> {
    let mut p = windows::Win32::Foundation::POINT::default();
    unsafe { windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut p) }.ok()?;
    Some((p.x, p.y))
}
#[cfg(not(windows))]
pub(crate) fn cursor_now(app: &AppHandle) -> Option<(i32, i32)> {
    app.cursor_position().ok().map(|p| (p.x as i32, p.y as i32))
}

fn fail(app: &AppHandle, why: &str) {
    close_overlays(app);
    /* Studio is usually closed when the key is pressed: the reason must not go nowhere */
    crate::studio::notify(app, format!("Can't take a screenshot: {why}"));
}

/// Puts the overlays that are there at their monitor's place and size.
fn put(app: &AppHandle, geo: &[Place]) {
    for (index, (x, y, w, h)) in geo {
        if let Some(win) = app.get_webview_window(&label(*index)) {
            let _ = win.set_position(PhysicalPosition::new(*x, *y));
            let _ = win.set_size(PhysicalSize::new(*w, *h));
        }
    }
}

/// Makes sure each monitor has its overlay, hidden, and that one of a monitor that is gone does not stay loaded. Main
/// thread only.
fn place(app: &AppHandle, geo: &[Place]) {
    if geo.is_empty() {
        return;
    }
    for (label, w) in app.webview_windows() {
        if label.strip_prefix("overlay-").and_then(|n| n.parse::<usize>().ok()).is_some_and(|m| geo.iter().all(|g| g.0 != m)) {
            let _ = w.destroy();
        }
    }
    let missing: Vec<Place> = geo.iter().copied().filter(|g| app.get_webview_window(&label(g.0)).is_none()).collect();
    for (index, _) in &missing {
        let url = WebviewUrl::App(format!("index.html?view=overlay&m={index}").into());
        let _ = WebviewWindowBuilder::new(app, label(*index), url)
            .title("SceneBrick capture")
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .visible(false)
            .focused(true)
            .build()
            .map(|w| {
                still(&w);
                watch_page(&w, *index, page_failed);
            });
    }
    put(app, &missing);
}

/// Windows fades and shrinks a window as it goes. The next capture, taken a moment later, would hold that: a small faint
/// copy of the screen.
#[cfg(windows)]
pub(crate) fn still(w: &tauri::WebviewWindow) {
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED};
    let on = windows::core::BOOL::from(true);
    if let Ok(h) = w.hwnd() {
        let _ = unsafe { DwmSetWindowAttribute(windows::Win32::Foundation::HWND(h.0), DWMWA_TRANSITIONS_FORCEDISABLED, &on as *const _ as *const std::ffi::c_void, 4) };
    }
}
#[cfg(not(windows))]
pub(crate) fn still(_w: &tauri::WebviewWindow) {}

/// A capture page whose browser dies or hangs can't end its capture: nothing would answer Esc or the key. `failed` is
/// told, with `m` and whether it only hangs. Live Draw's windows are watched the same way.
#[cfg(windows)]
pub(crate) fn watch_page(w: &tauri::WebviewWindow, m: usize, failed: fn(&AppHandle, usize, bool)) {
    use webview2_com::{Microsoft::Web::WebView2::Win32::*, ProcessFailedEventHandler};
    let app = w.app_handle().clone();
    let _ = w.with_webview(move |v| unsafe {
        let Ok(page) = v.controller().CoreWebView2() else { return };
        let on = ProcessFailedEventHandler::create(Box::new(move |_, args| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(a) = args {
                let _ = a.ProcessFailedKind(&mut kind);
            }
            let hung = kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE;
            if hung || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                let a = app.clone();
                /* not from inside its own event */
                std::thread::spawn(move || failed(&a, m, hung));
            }
            Ok(())
        }));
        let mut token = Default::default();
        let _ = page.add_ProcessFailed(&on, &mut token);
    });
}
#[cfg(not(windows))]
pub(crate) fn watch_page(_w: &tauri::WebviewWindow, _m: usize, _failed: fn(&AppHandle, usize, bool)) {}

#[cfg_attr(not(windows), allow(dead_code))]
fn page_failed(app: &AppHandle, m: usize, hung: bool) {
    /* before it is shown, the watchdog looks after it: a page may only be slow then */
    let shown = {
        let st = app.state::<State>();
        let s = st.lock().unwrap();
        s.busy && s.ready.contains(&m) && s.frames.iter().any(|f| f.info.index == m)
    };
    if hung && !shown {
        return;
    }
    if shown {
        close_overlays(app);
    }
    if let Some(w) = app.get_webview_window(&label(m)) {
        let _ = w.destroy();
    }
    warm(app);
    if shown {
        crate::studio::notify(app, "The capture screen stopped working. Press Print Screen to try again.".into());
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
        rest_soon(&a);
    });
}

/// Overlays closed here to be loaded anew: a capture that began at that very moment goes on (`warm` makes them again).
static RENEWED: Mutex<Vec<usize>> = Mutex::new(Vec::new());

/// Studio is closed: what its pages left behind in the browser underneath (about 140 MB) goes only when that browser
/// ends, and it ends with its last page. So once nothing else is open and nobody is capturing, the hidden overlays are
/// closed too and loaded anew, as after a start.
pub fn fresh_soon(app: &AppHandle) {
    static TURN: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    use std::sync::atomic::Ordering::SeqCst;
    let mine = TURN.fetch_add(1, SeqCst) + 1;
    let a = app.clone();
    std::thread::spawn(move || loop {
        /* closed only for a moment, or a capture right after it: not yet */
        std::thread::sleep(std::time::Duration::from_secs(20));
        let open = a.webview_windows();
        /* Studio is back: it asks again when it closes */
        if TURN.load(SeqCst) != mine || open.contains_key("studio") {
            return;
        }
        if open.keys().any(|l| !l.starts_with("overlay-")) || a.state::<State>().lock().unwrap().busy {
            continue;
        }
        let b = a.clone();
        let _ = a.run_on_main_thread(move || {
            {
                let st = b.state::<State>();
                let mut s = st.lock().unwrap();
                if s.busy || b.webview_windows().keys().any(|l| !l.starts_with("overlay-")) {
                    drop(s);
                    /* a capture or a window came at this very moment: try again later, or it was never done */
                    fresh_soon(&b);
                    return;
                }
                s.waiting.clear();
            }
            for (l, w) in b.webview_windows() {
                if let Some(m) = l.strip_prefix("overlay-").and_then(|n| n.parse().ok()) {
                    RENEWED.lock().unwrap().push(m);
                    let _ = w.destroy();
                }
            }
            warm(&b);
        });
        return;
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
            let mut anew = RENEWED.lock().unwrap();
            if let Some(i) = anew.iter().position(|&r| r == m) {
                anew.remove(i);
                return;
            }
            /* the overlay of a monitor that was taken away is no part of this capture */
            s.busy && s.frames.iter().any(|f| f.info.index == m)
        };
        if busy {
            close_overlays(app);
        }
    } else if let Some(id) = label.strip_prefix("pin-").and_then(|n| n.parse::<u32>().ok()) {
        crate::pins::gone(app, id);
    }
}

/// One monitor's picture, taken on the grab thread.
pub(crate) struct Shot {
    pub(crate) index: usize,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    pub(crate) scale: f32,
    primary: bool,
    /// The picture's own size, which can differ from the monitor's.
    pub(crate) iw: u32,
    pub(crate) ih: u32,
    pub(crate) img: image::RgbaImage,
}

/// Every monitor's picture, at the moment of the key.
pub(crate) fn grab_monitors() -> Result<Vec<Shot>, String> {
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

/// Windows laid over the whole screen by SceneBrick itself: never what the person means to pick.
fn own_window(title: &str) -> bool {
    ["SceneBrick capture", crate::livedraw::PAGE_TITLE, crate::livedraw::BAR_TITLE].contains(&title)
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
            if class == "Progman" || class == "Button" || class == "SceneBrickFreeze" || class == "SceneBrickLive" {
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
            if (ex & WS_EX_TOOLWINDOW.0 != 0 && title.is_empty()) || own_window(&title) {
                continue;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(h, Some(&mut pid as *mut u32));
            let app = names.entry(pid).or_insert_with(|| exe_name(pid)).clone();
            out.push(WinRect { x: r.left, y: r.top, w: ww, h: hh, title, app, pid, hwnd: raw });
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
    Captured { shot: Some(ShotInfo { taken: library::now_ms(), how: how.into(), scale, ..Default::default() }), ..Default::default() }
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
            if ww < 40 || hh < 30 || own_window(&title) {
                return None;
            }
            Some(WinRect { x, y, w: ww, h: hh, title, app, pid: 0, hwnd: 0 })
        })
        .collect()
}

#[tauri::command]
pub fn capture_info(state: tauri::State<State>, m: usize) -> Result<FrameInfo, String> {
    let s = state.lock().unwrap();
    s.frames.iter().find(|f| f.info.index == m).map(|f| f.info.clone()).ok_or("This capture is over.".into())
}

/// The frozen picture of one monitor: 8 bytes (width, height, little-endian) then RGBA.
#[tauri::command(async)]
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
    let (press, here) = {
        let st = app.state::<State>();
        let mut s = st.lock().unwrap();
        /* cancelled while the page was painting: it is about to reload, and showing it would leave a blank screen up */
        if !s.on(gen) {
            return None;
        }
        s.ready.push(m);
        (s.press.take_if(|p| p.m == m), s.keys_go_to(m))
    };
    /* the overlay that is to get the keys: the freeze window, which has them, hands them over as it closes, and the page
       inside is given them too (`keys_to_page`): right after Esc the window had them and its page did not, so Esc did
       nothing until a click */
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut keys_to = 0isize;
    if let Some(w) = app.get_webview_window(&label(m)) {
        let _ = w.show();
        if here {
            let _ = w.set_focus();
            keys_to_page(&w);
            #[cfg(windows)]
            if let Ok(h) = w.hwnd() {
                keys_to = h.0 as isize;
            }
        }
    }
    /* a moment later, so the overlay is on screen before the picture under it goes */
    let a = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(60));
        crate::freeze::close_to(m, gen, keys_to);
        /* and once more after the freeze window, which had the keys, is gone */
        if keys_to != 0 {
            std::thread::sleep(std::time::Duration::from_millis(40));
            if a.state::<State>().lock().unwrap().on(gen) {
                if let Some(w) = a.get_webview_window(&label(m)) {
                    keys_to_page(&w);
                }
            }
        }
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
    crate::livedraw::during_capture(app, false);
    rest_soon(app);
}

/// Whether a capture is going on.
pub(crate) fn is_busy(app: &AppHandle) -> bool {
    app.state::<State>().lock().unwrap().busy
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
        back_to_studio(&app);
    }
}

/// A capture asked for in Studio: Studio is minimized out of the way, and comes back when the capture is over.
static FROM_STUDIO: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
fn leave_studio(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("studio") {
        FROM_STUDIO.store(w.is_visible().unwrap_or(false), std::sync::atomic::Ordering::SeqCst);
        let _ = w.minimize();
    }
}
fn back_to_studio(app: &AppHandle) {
    if FROM_STUDIO.swap(false, std::sync::atomic::Ordering::SeqCst) {
        if let Some(w) = app.get_webview_window("studio") {
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    }
}

/// Where the last region is kept, so "Last region" works after a restart.
fn last_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("last-region.json"))
}
type Last = (usize, i32, i32, u32, u32);
fn remember_last(app: &AppHandle, last: Last) {
    let was = app.state::<State>().lock().unwrap().last.replace(last);
    if was == Some(last) {
        return;
    }
    if let (Some(f), Ok(b)) = (last_file(app), serde_json::to_vec(&last)) {
        std::thread::spawn(move || library::write_atomic(&f, &b));
    }
}
/// At the start.
pub fn recall_last(app: &AppHandle) {
    let kept = last_file(app).and_then(|f| std::fs::read(f).ok()).and_then(|b| serde_json::from_slice::<Last>(&b).ok()).filter(|l| l.3 > 0 && l.4 > 0);
    app.state::<State>().lock().unwrap().last = kept;
}

/// The finished picture comes back as the raw PNG body. Headers: x-action (copy, save, saveas, tray, pin, live, edit),
/// x-gen, x-monitor, x-areas (every area picked, "x,y,w,h;..."), x-region "x,y,w,h" (to remember for "repeat last region") and x-cursor "x,y" (in the picture).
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
    {
        /* checked and claimed under one lock: a second finish of the same capture (a double click) saves nothing more */
        static FINISHED: Mutex<u32> = Mutex::new(0);
        let st = app.state::<State>();
        let s = st.lock().unwrap();
        let mut done = FINISHED.lock().unwrap_or_else(|e| e.into_inner());
        match get("x-gen").parse::<u32>() {
            Ok(g) if s.on(g) && *done != g => *done = g,
            _ => return Err("This capture is over.".into()),
        }
    }
    /* several areas joined into one picture: there is no one region to repeat */
    let areas: Vec<Vec<i32>> = get("x-areas").split(';').map(|a| nums(a.to_string())).filter(|a| a.len() == 4).collect();
    let joined = areas.len() > 1;
    if region.len() == 4 && !joined {
        remember_last(&app, (monitor, region[0], region[1], region[2].max(1) as u32, region[3].max(1) as u32));
    }
    /* read before the capture's pictures and windows are dropped */
    let from = app.state::<State>().lock().unwrap().frames.iter().find(|f| f.info.index == monitor).map(|f| {
        let win = shown_window(&f.info.windows, &region);
        /* joined areas name a program only when all of them show it */
        let win = win.filter(|w| !joined || areas.iter().all(|a| shown_window(&f.info.windows, a).is_some_and(|x| x.pid == w.pid)));
        let shot = ShotInfo { taken: f.info.grabbed, app: win.map(|w| w.app.clone()).unwrap_or_default(), version: String::new(), scale: f.info.scale, how: if joined { "areas".into() } else { f.info.mode.clone() } };
        let live = win.map(|w| (w.hwnd, f.info.x, f.info.y, if w.title.is_empty() { w.app.clone() } else { w.title.clone() }));
        let at = (region.len() == 4).then(|| (f.info.x + region[0], f.info.y + region[1]));
        (shot, win.map_or(0, |w| w.pid), live, at)
    });
    if ["saveas", "edit", "scroll"].contains(&action.as_str()) {
        crate::livedraw::step_back();
    }
    close_overlays(&app);
    /* a save dialog, Edit and a scrolling capture come first; the rest goes on beside Studio */
    if ["saveas", "scroll", "edit", "live"].contains(&action.as_str()) {
        FROM_STUDIO.fetch_and(action == "saveas", std::sync::atomic::Ordering::SeqCst);
    } else {
        back_to_studio(&app);
    }
    if action == "scroll" && region.len() == 4 {
        /* the overlay is gone by now: a refusal is shown in Studio, never lost */
        if let Err(e) = crate::scroll::start(&app, monitor, region[0], region[1], region[2].max(1) as u32, region[3].max(1) as u32) {
            crate::studio::notify(&app, e.clone());
            return Err(e);
        }
        return Ok(String::new());
    }
    if action == "live" && region.len() == 4 {
        let made = match from.and_then(|f| f.2) {
            Some((hwnd, x, y, name)) => crate::live::start(&app, hwnd, (x + region[0], y + region[1], region[2], region[3]), name),
            None => Err("Pick a part of one window for a live pin.".into()),
        };
        return made.map(|_| String::new()).inspect_err(|e| crate::studio::notify(&app, e.clone()));
    }
    if action == "pin" {
        /* over the very place it was taken from */
        crate::pins::picture(&app, png, from.and_then(|f| f.3));
        return Ok(String::new());
    }
    let cursor = if cursor.len() == 2 { Some((cursor[0], cursor[1])) } else { None };
    let shot = from.map(|(s, pid, ..)| ShotInfo { version: if action == "copy" { String::new() } else { app_version(pid) }, ..s });
    /* the overlay is gone by now, so the result (or the error) is shown in Studio, never lost */
    crate::note::told();
    let done = deliver(&app, &action, png, Captured { cursor, shot, gen: get("x-gen").parse().unwrap_or(0) });
    back_to_studio(&app);
    match done {
        Ok(msg) => {
            /* said by the note already, which no picture shows; Studio's message would be in the next one */
            if !msg.is_empty() && !crate::note::told() {
                let _ = app.emit("toast", &msg);
            }
            Ok(msg)
        }
        Err(e) => {
            *MARKS.lock().unwrap_or_else(|e| e.into_inner()) = None;
            crate::studio::notify(&app, format!("The screenshot was not saved: {e}"));
            Err(e)
        }
    }
}

/// The marks of a capture that can still be moved (JSON), and the picture without them, until that capture is saved.
struct Beside {
    gen: u32,
    json: String,
    pic: image::RgbaImage,
}
static MARKS: Mutex<Option<Beside>> = Mutex::new(None);

/// They go beside the picture that was saved. A failure changes nothing for the picture: its marks only can't be moved.
fn keep_marks(app: &AppHandle, gen: u32, collection: &str, sha: &str) {
    let Some(m) = MARKS.lock().unwrap_or_else(|e| e.into_inner()).take().filter(|m| m.gen == gen) else { return };
    let mut png = vec![];
    if image::DynamicImage::ImageRgba8(m.pic).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).is_ok() {
        let _ = library::keep_marks(app, collection, sha, &m.json, &png);
    }
}

/// From the capture screen, just before it is finished: how long the JSON is, the width and the height (4 bytes each,
/// little-endian), the marks as JSON, then the picture without them as RGBA.
#[tauri::command(async)]
pub fn capture_marks(app: AppHandle, request: tauri::ipc::Request) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(b) = request.body() else { return Err("No picture.".into()) };
    let gen: u32 = request.headers().get("x-gen").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).unwrap_or(0);
    if !app.state::<State>().lock().unwrap().on(gen) {
        return Err("This capture is over.".into());
    }
    let (json, pic) = read_marks(b).ok_or("No picture.")?;
    *MARKS.lock().unwrap_or_else(|e| e.into_inner()) = Some(Beside { gen, json, pic });
    Ok(())
}

fn read_marks(b: &[u8]) -> Option<(String, image::RgbaImage)> {
    let at = |i: usize| b.get(i..i + 4).and_then(|v| v.try_into().ok()).map(u32::from_le_bytes);
    let (n, w, h) = (at(0)? as usize, at(4)?, at(8)?);
    let end = 12usize.checked_add(n)?;
    let json = std::str::from_utf8(b.get(12..end)?).ok()?.to_string();
    let px = b.get(end..)?;
    /* exactly the pixels it says: from_raw would take more */
    (px.len() as u64 == u64::from(w) * u64::from(h) * 4).then(|| image::RgbaImage::from_raw(w, h, px.to_vec())).flatten().map(|p| (json, p))
}

/// Captures being copied or saved right now: Quit waits for them.
static SAVING: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
pub struct Saving;
pub fn saving() -> Saving {
    SAVING.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    Saving
}
impl Drop for Saving {
    fn drop(&mut self) {
        SAVING.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
    }
}
pub fn is_saving() -> bool {
    SAVING.load(std::sync::atomic::Ordering::SeqCst) > 0
}

/// Runs `f` with the note's "told" starting again, so `note::told` after it is about this capture only.
fn told_fresh<T>(f: impl FnOnce() -> T) -> T {
    crate::note::told();
    f()
}

/// Does what the person picked with a finished picture. Returns a short line for the toast.
pub fn deliver(app: &AppHandle, action: &str, png: Vec<u8>, at: Captured) -> Result<String, String> {
    let _saving = saving();
    let collection = library::active_name(app);
    let gen = at.gen;
    match action {
        "copy" => {
            let Err(e) = copy_png(&png) else {
                crate::note::show(app, crate::note::Note { text: "Copied, not saved".into(), collection, ..Default::default() });
                return Ok("Copied".into());
            };
            /* another program holds the clipboard: the moment is gone, so the picture is kept */
            let item = library::save_png(app, &collection, &png, at)?;
            let _ = app.emit("library-changed", &collection);
            let msg = format!("Not copied ({e}); kept in {collection} as {}", item.label);
            crate::note::show(app, crate::note::Note { text: msg.clone(), collection, file: item.file, secs: 0 });
            Ok(msg)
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
                let item = library::save_png(app, &collection, png, at).map_err(|e| on_clipboard(e, copy_png(png)))?;
                let _ = app.emit("library-changed", &collection);
                let msg = format!("{why}; kept in {collection} as {}", item.label);
                crate::note::show(app, crate::note::Note { text: msg.clone(), collection: collection.clone(), file: item.file, secs: 0 });
                Ok(msg)
            };
            let Some(path) = path.and_then(|p| p.into_path().ok()) else { return keep("Not saved as a file", at, &png) };
            if library::is_kept(app, &path) {
                return keep("That file belongs to a collection", at, &png);
            }
            let lower = path.to_string_lossy().to_lowercase();
            let written = if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
                library::to_jpeg(&png).and_then(|b| library::write_atomic(&path, &b))
            } else {
                library::write_atomic(&path, &png)
            };
            match written {
                Ok(()) => Ok("Saved".into()),
                Err(e) => keep(&format!("Not saved as a file ({e})"), at, &png),
            }
        }
        "scroll" => Ok(String::new()),
        "edit" => {
            let item = library::save_png(app, &collection, &png, at).map_err(|e| on_clipboard(e, copy_png(&png)))?;
            keep_marks(app, gen, &collection, &item.sha256);
            crate::studio::open(app, Some(format!("edit/{}/{}", library::pct_encode(&collection), library::pct_encode(&item.file))));
            Ok(String::new())
        }
        _ => {
            // "tray" and "save": into the active collection, and on the clipboard too, the way people expect
            // the clipboard first: that is what the person waits for to paste, and saving also makes the small picture
            let copied = copy_png(&png);
            let item = match library::save_png(app, &collection, &png, at) {
                Ok(i) => i,
                Err(e) => return Err(on_clipboard(e, copied)),
            };
            /* not waited for: the picture is saved */
            let (app2, coll, sha) = (app.clone(), collection.clone(), item.sha256.clone());
            std::thread::spawn(move || {
                let _saving = saving();
                keep_marks(&app2, gen, &coll, &sha);
            });
            let _ = app.emit("library-changed", &collection);
            let msg = match copied {
                Ok(()) => format!("{} saved in {collection} and copied", item.label),
                Err(e) => format!("{} saved in {collection} (not copied: {e})", item.label),
            };
            crate::note::show(app, crate::note::Note { text: msg.clone(), collection: collection.clone(), file: item.file.clone(), secs: 0 });
            Ok(msg)
        }
    }
}

/// What to say when a picture could not be saved: it may still be on the clipboard.
fn on_clipboard(why: String, copied: Result<(), String>) -> String {
    if copied.is_ok() { format!("{why} It is on the clipboard: paste it somewhere to keep it.") } else { why }
}

pub fn copy_png(png: &[u8]) -> Result<(), String> {
    let img = crate::library::decode(png)?.into_rgba8();
    let (w, h) = (img.width() as usize, img.height() as usize);
    /* a remote desktop or a clipboard program can hold it for a moment: about a second of tries */
    let mut tries = 0;
    loop {
        let put = arboard::Clipboard::new().and_then(|mut cb| cb.set_image(arboard::ImageData { width: w, height: h, bytes: img.as_raw().into() }));
        match put {
            Ok(()) => return Ok(()),
            Err(e) if tries >= 6 => return Err(e.to_string()),
            Err(_) => tries += 1,
        }
        std::thread::sleep(std::time::Duration::from_millis(150));
    }
}

/// Studio's Last region: Studio gets out of the way first, or it would be in the picture.
pub fn repeat_from_studio(app: &AppHandle) {
    let a = app.clone();
    leave_studio(app);
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(250));
        if repeat_last_now(&a) {
            back_to_studio(&a);
        }
    });
}

/// Takes the last region again without the overlay, straight into the active collection. False: there is none yet, so
/// the capture screen opens. On a thread of its own, so
/// grabbing and encoding never freeze the windows.
fn repeat_last_now(app: &AppHandle) -> bool {
    let last = app.state::<State>().lock().unwrap().last;
    let Some((m, x, y, w, h)) = last else {
        let a = app.clone();
        let _ = app.run_on_main_thread(move || start(&a, "region"));
        return false;
    };
    let taken = || -> Result<(Vec<u8>, Captured), String> {
        let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
        let mon = monitors.get(m).ok_or("that monitor is not connected.")?;
        let part = grab_region(mon, x, y, w, h).ok_or("the monitor did not answer.")?;
        let mut png = vec![];
        image::DynamicImage::ImageRgba8(part).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).map_err(|e| e.to_string())?;
        Ok((png, from_screen("repeat", mon.scale_factor().unwrap_or(0.0))))
    };
    match taken() {
        Err(why) => crate::studio::notify(app, format!("Can't take the last region: {why}")),
        Ok((png, at)) => match told_fresh(|| deliver(app, "tray", png, at)) {
            Ok(msg) => {
                if !crate::note::told() {
                    let _ = app.emit("toast", msg);
                }
            }
            Err(e) => crate::studio::notify(app, format!("The screenshot was not saved: {e}")),
        },
    }
    true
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
    leave_studio(&app);
    if delay > 0 {
        /* a window is never made on the main thread from a command (WebView2 can lock) */
        let a = app.clone();
        std::thread::spawn(move || crate::note::count(&a, delay));
    }
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(wait));
        if delay > 0 {
            crate::note::hide(&app);
        }
        /* after a wait the mouse is where the person put it */
        start_from(&app, &mode, delay > 0);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(index: usize) -> Frame {
        let info = FrameInfo {
            gen: 1, index, x: 0, y: 0, w: 1, h: 1, scale: 1.0, primary: true, windows: vec![], cursor: None, pointing: true, mode: "region".into(),
            steps: false, ocr_lang: "eng".into(), words: String::new(), last: None, pressed: 0, grabbed: 0,
        };
        Frame { info, rgba: Arc::new(vec![0; 4]) }
    }

    #[test]
    fn marks_beside_a_capture_are_read_only_when_whole() {
        let mut b = [2u32, 2, 1].iter().flat_map(|n| n.to_le_bytes()).collect::<Vec<u8>>();
        b.extend(b"{}");
        b.extend([7u8; 8]);
        let (json, pic) = read_marks(&b).unwrap();
        assert_eq!((json.as_str(), pic.dimensions()), ("{}", (2, 1)));
        assert!(read_marks(&b[..b.len() - 1]).is_none());
        b[0] = 200;
        assert!(read_marks(&b).is_none());
        assert!(read_marks(&[255; 12]).is_none());
        assert!(read_marks(&[]).is_none());
    }

    #[test]
    fn a_region_belongs_to_the_front_window_that_fills_it() {
        let win = |x, y, w, h, app: &str| WinRect { x, y, w, h, title: String::new(), app: app.into(), pid: 1, hwnd: 0 };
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
    fn each_monitor_is_watched_by_itself() {
        let mut had = std::collections::HashMap::new();
        let mut s = CaptureState { frames: vec![frame(0), frame(1)], given: vec![0, 1], ..Default::default() };
        assert_eq!(s.look(STEP, &mut had), Look::Wait);
        s.ready.push(0);
        assert_eq!(s.look(STEP, &mut had), Look::Wait, "the second one still shows a frozen picture");
        had.insert(1, 8_000);
        assert_eq!(s.look(9_000, &mut had), Look::Drop(vec![1]));
        s.frames.pop();
        assert_eq!(s.look(9_500, &mut had), Look::Done);
        /* none came up: the capture ends; one that is still loading gets longer */
        let s = CaptureState { frames: vec![frame(0)], ..Default::default() };
        assert_eq!(s.look(20_000, &mut Default::default()), Look::Wait);
        assert_eq!(s.look(30_000, &mut Default::default()), Look::End);
        assert_eq!(CaptureState::default().look(30_000, &mut Default::default()), Look::End);
    }

    #[test]
    fn the_keys_go_to_the_monitor_the_mouse_is_on() {
        let mut s = CaptureState { frames: vec![frame(0), frame(1)], ..Default::default() };
        assert!(s.keys_go_to(0) && s.keys_go_to(1));
        s.frames[1].info.cursor = Some((3, 3));
        assert!(!s.keys_go_to(0) && s.keys_go_to(1));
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
