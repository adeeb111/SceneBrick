// Live Draw: drawing over the live desktop while programs keep running. One clear window per monitor holds the drawings
// (src/livedraw/livedraw.ts); the toolbar is a small window of its own, because in mouse mode the drawing windows let
// every click through and the toolbar must still work. The state is kept here and sent to all of them, so they agree.
// The screen is never captured continuously: Freeze and Capture take one picture each, when asked.
//
// An approved AI app can point at things (`guide`): click-through, never focused, marked as its own, gone by themselves.
//
// Nothing here runs while it is closed: the windows are destroyed and the one thread (`tick`) ends. The drawing windows
// stay hidden until their page has answered, and all of them go when a page fails, so a dead one can't swallow clicks.
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::capture::{self, Shot};
use crate::library::now_ms;

/// The window titles. The capture's window picker leaves these out (capture.rs, `own_window`).
pub const PAGE_TITLE: &str = "SceneBrick Live Draw";
pub const BAR_TITLE: &str = "SceneBrick Live Draw tools";

const TOOLS: [&str; 9] = ["pen", "marker", "arrow", "box", "ellipse", "text", "num", "laser", "eraser"];
/// How long the pages get to load. They are hidden until then, so nothing is in the way meanwhile.
const LOAD: Duration = Duration::from_secs(15);

/* ---------- what an AI app points at ---------- */

const KINDS: [&str; 6] = ["pointer", "region", "arrow", "text", "step", "spotlight"];
const MOST: usize = 20;
const MAX_TEXT: usize = 200;

/// One thing an AI app shows. Places are physical pixels within that monitor; for an arrow w, h is the way to its tip.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Guide {
    pub monitor: usize,
    /// pointer, region, arrow, text, step or spotlight.
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub text: String,
    /// The number of a step.
    pub n: u32,
    /// 1 to 60; 0 is the usual 15.
    pub seconds: u32,
}

impl Default for Guide {
    fn default() -> Self {
        Guide { monitor: 0, kind: String::new(), x: 0.0, y: 0.0, w: 0.0, h: 0.0, text: String::new(), n: 1, seconds: 15 }
    }
}

#[derive(Serialize, Clone, Debug)]
struct Shown {
    id: u32,
    from: String,
    #[serde(flatten)]
    guide: Guide,
    /// When it goes (ms since 1970).
    until: u64,
}

/// A text from outside: no control characters, and none that turn the reading direction around to look like another text.
fn plain(t: &str, lines: bool) -> String {
    t.chars()
        .filter(|c| !matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}'))
        .map(|c| if c.is_control() && !(lines && c == '\n') { ' ' } else { c })
        .collect::<String>()
        .trim()
        .to_string()
}

fn who(from: &str) -> String {
    let t: String = plain(from, false).chars().take(40).collect();
    if t.trim().is_empty() { "an AI app".into() } else { t }
}

/// Checks what an AI app sent against the monitors there are. All of it is fine, or none of it is shown.
fn check(screens: &[Screen], items: Vec<Guide>) -> Result<Vec<Guide>, String> {
    if items.is_empty() {
        return Err("Nothing to show.".into());
    }
    if items.len() > MOST {
        return Err(format!("{MOST} things at most."));
    }
    items.into_iter().map(|g| check_one(screens, g)).collect()
}

fn check_one(screens: &[Screen], mut g: Guide) -> Result<Guide, String> {
    if !KINDS.contains(&g.kind.as_str()) {
        return Err(format!("kind is one of {}.", KINDS.join(", ")));
    }
    let s = screens.iter().find(|s| s.m == g.monitor).ok_or_else(|| format!("There is no monitor {}.", g.monitor))?;
    let (mw, mh) = (f64::from(s.w), f64::from(s.h));
    if [g.x, g.y, g.w, g.h].iter().any(|v| !v.is_finite()) {
        return Err("x, y, w and h must be numbers.".into());
    }
    let on = |x: f64, y: f64| x >= 0.0 && y >= 0.0 && x <= mw && y <= mh;
    if !on(g.x, g.y) {
        return Err(format!("x, y must be on the monitor ({mw} by {mh})."));
    }
    match g.kind.as_str() {
        "region" | "spotlight" if g.w < 1.0 || g.h < 1.0 || !on(g.x + g.w, g.y + g.h) => {
            return Err(format!("A {} needs a w and h that stay on the monitor ({mw} by {mh}).", g.kind));
        }
        "arrow" if g.w.hypot(g.h) < 1.0 || !on(g.x + g.w, g.y + g.h) => return Err("An arrow's w, h is the way to its tip, on the monitor.".into()),
        "pointer" | "text" | "step" => (g.w, g.h) = (0.0, 0.0),
        _ => {}
    }
    g.text = plain(&g.text, true);
    if g.text.chars().count() > MAX_TEXT {
        return Err(format!("A text has {MAX_TEXT} characters at most."));
    }
    if g.kind == "text" && g.text.is_empty() {
        return Err("A text needs its text.".into());
    }
    if g.seconds > 60 {
        return Err("seconds is 1 to 60.".into());
    }
    if g.seconds == 0 {
        g.seconds = 15;
    }
    g.n = g.n.clamp(1, 999);
    Ok(g)
}

/* ---------- the state ---------- */

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
struct Screen {
    m: usize,
    #[serde(skip)]
    x: i32,
    #[serde(skip)]
    y: i32,
    w: u32,
    h: u32,
}

/// What every window is told, each time it changes.
#[derive(Serialize, Clone)]
struct View {
    /// Opened by the person; false while only an AI app's guides are shown.
    person: bool,
    /// Drawing; false is mouse mode, where clicks go to the programs.
    draw: bool,
    tool: String,
    color: String,
    /// Seconds a drawing stays; 0 keeps it.
    ink: u32,
    spot: bool,
    /// A white board over the programs while drawing.
    board: bool,
    /// How thick lines are: 1 is the usual pen.
    width: f64,
    /// The light's radius, as a part of the screen's height.
    spot_r: f64,
    /// Which still is shown; 0 is the live screen.
    frozen: u32,
    lens: bool,
    zoom: f64,
    /// The next numbered step.
    num: u32,
    /// When the countdown ends (ms since 1970; 0 none) and the monitor that shows it.
    timer_end: u64,
    timer_on: usize,
    guides: Vec<Shown>,
}

struct Live {
    /// Counts openings, so a thread from an earlier one can't act on this one.
    gen: u32,
    /// The monitors that have a window. Empty: closed.
    screens: Vec<Screen>,
    made: Option<Instant>,
    /// Loading since then, unseen, because the mouse rests on the pen in the tray.
    early: Option<Instant>,
    ready: Vec<usize>,
    bar_ready: bool,
    /// A capture is going on: the toolbar stays away.
    quiet: bool,
    view: View,
    stills: Vec<(usize, u32, u32, Vec<u8>)>,
    still_no: u32,
    /// Which monitor each drawing step was on, for Undo.
    steps: Vec<usize>,
    guide_no: u32,
    /// The mouse from the toolbar's corner, while it is dragged.
    grab: Option<(i32, i32)>,
}

static LIVE: Mutex<Live> = Mutex::new(Live {
    gen: 0,
    screens: Vec::new(),
    made: None,
    early: None,
    ready: Vec::new(),
    bar_ready: false,
    quiet: false,
    view: View {
        person: false,
        draw: false,
        tool: String::new(),
        color: String::new(),
        ink: 0,
        spot: false,
        board: false,
        width: 1.0,
        spot_r: 0.16,
        frozen: 0,
        lens: false,
        zoom: 2.0,
        num: 1,
        timer_end: 0,
        timer_on: 0,
        guides: Vec::new(),
    },
    stills: Vec::new(),
    still_no: 0,
    steps: Vec::new(),
    guide_no: 0,
    grab: None,
});
/// Wakes `tick` when something changed.
static WAKE: Condvar = Condvar::new();
/// One opening or closing at a time. Never taken on the main thread: making a window waits for that one.
static MAKE: Mutex<()> = Mutex::new(());
/// One round of `apply` at a time, so an older state never lands after a newer one. Not on the main thread either.
static APPLY: Mutex<()> = Mutex::new(());

/* never held while asking a window something: the answer comes from the main thread, which can be waiting for this */
fn live() -> MutexGuard<'static, Live> {
    LIVE.lock().unwrap_or_else(|e| e.into_inner())
}

impl Live {
    fn open(&self) -> bool {
        !self.screens.is_empty()
    }

    fn loaded(&self) -> bool {
        self.screens.iter().all(|s| self.ready.contains(&s.m)) && (self.bar_ready || !self.view.person)
    }

    /// Loaded, or loading, for a click that may come.
    fn waits(&self) -> bool {
        !self.view.person && self.early.is_some_and(|t| t.elapsed() < HOLD)
    }

    /// Nothing to show and nobody to wait for: its windows go.
    fn over(&self) -> bool {
        self.view.guides.is_empty() && !self.view.person && !self.waits()
    }

    /// The person opened it: the pen, on the live screen. The colour, how long ink stays and the sizes are kept.
    fn begin(&mut self) {
        self.early = None;
        let v = &mut self.view;
        v.person = true;
        v.draw = true;
        v.tool = "pen".into();
        if v.color.is_empty() {
            v.color = "#e5484d".into();
        }
        (v.spot, v.board, v.lens, v.frozen, v.num, v.timer_end) = (false, false, false, 0, 1, 0);
        self.steps.clear();
    }

    fn end(&mut self) -> Vec<Screen> {
        self.gen = self.gen.wrapping_add(1);
        let was = std::mem::take(&mut self.screens);
        self.ready.clear();
        self.bar_ready = false;
        self.quiet = false;
        self.early = None;
        self.grab = None;
        self.stills = vec![];
        self.steps = vec![];
        let v = &mut self.view;
        (v.person, v.draw, v.spot, v.board, v.lens, v.frozen, v.timer_end) = (false, false, false, false, false, 0, 0);
        v.guides.clear();
        was
    }

    /// Takes over what a window asked for. Returns whether a still of the screens is wanted.
    fn change(&mut self, c: Change, now: u64) -> bool {
        let v = &mut self.view;
        if let Some(t) = c.tool.filter(|t| TOOLS.contains(&t.as_str())) {
            v.tool = t;
            v.draw = true;
        }
        if let Some(k) = c.color.filter(|k| k.len() == 7 && k.starts_with('#') && k[1..].bytes().all(|b| b.is_ascii_hexdigit())) {
            v.color = k;
        }
        v.ink = c.ink.unwrap_or(v.ink).min(60);
        v.num = c.num.unwrap_or(v.num).clamp(1, 999);
        v.draw = c.draw.unwrap_or(v.draw);
        v.spot_r = c.spot_r.filter(|r| r.is_finite()).unwrap_or(v.spot_r).clamp(0.04, 0.6);
        v.width = c.width.filter(|w| w.is_finite()).unwrap_or(v.width).clamp(0.5, 4.0);
        v.board = c.board.unwrap_or(v.board);
        if c.board == Some(true) {
            v.draw = true;
        }
        v.zoom = c.zoom.filter(|z| z.is_finite()).unwrap_or(v.zoom).clamp(2.0, 4.0);
        /* one thing follows the pointer at a time */
        if let Some(on) = c.spot {
            v.spot = on;
            v.lens &= !on;
        }
        if let Some(on) = c.lens {
            v.lens = on && v.frozen > 0;
            v.spot &= !v.lens;
        }
        if let Some(min) = c.timer {
            v.timer_end = if min == 0 { 0 } else { now + u64::from(min.min(600)) * 60_000 };
        }
        let freeze = c.freeze == Some(true) && v.frozen == 0;
        if freeze {
            v.draw = true;
            v.board = false;
        }
        /* a click on a still would land in a program nobody sees: mouse mode always shows the live screen */
        if !v.draw {
            v.board = false;
        }
        if c.freeze == Some(false) || !v.draw || v.board {
            v.frozen = 0;
            v.lens = false;
            self.stills = vec![];
        }
        freeze
    }
}

/// What a window asks to change; what is left out stays.
#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Change {
    tool: Option<String>,
    draw: Option<bool>,
    color: Option<String>,
    ink: Option<u32>,
    spot: Option<bool>,
    board: Option<bool>,
    width: Option<f64>,
    spot_r: Option<f64>,
    freeze: Option<bool>,
    lens: Option<bool>,
    zoom: Option<f64>,
    num: Option<u32>,
    /// Minutes; 0 stops the countdown.
    timer: Option<u32>,
}

/* ---------- the windows ---------- */

fn label(m: usize) -> String {
    format!("livedraw-{m}")
}

fn screens_now() -> Vec<Screen> {
    let all = xcap::Monitor::all().unwrap_or_default();
    all.iter().enumerate().filter_map(|(m, s)| Some(Screen { m, x: s.x().ok()?, y: s.y().ok()?, w: s.width().ok()?, h: s.height().ok()? })).collect()
}

/// The screen a point is on, and where on it.
fn place(screens: &[Screen], at: (i32, i32)) -> Option<(Screen, i32, i32)> {
    screens.iter().find(|s| at.0 >= s.x && at.1 >= s.y && at.0 < s.x + s.w as i32 && at.1 < s.y + s.h as i32).map(|s| (*s, at.0 - s.x, at.1 - s.y))
}

/// The screen the mouse is on, else the first one.
fn mouse_screen(app: &AppHandle, screens: &[Screen]) -> Option<Screen> {
    capture::cursor_now(app).and_then(|c| place(screens, c)).map(|p| p.0).or_else(|| screens.first().copied())
}

/// How a window is shown, without the side effects the usual calls have on Windows: there every change of a shown window
/// also activates it, and going to mouse mode must leave the keyboard with the person's program.
#[derive(Clone, Copy, PartialEq)]
enum How {
    /// On top; the mouse and the keyboard go through it.
    Through,
    /// On top, and it takes clicks.
    Solid,
    /// The same, and it gets the keyboard.
    Focus,
    /// On top of the others, for a window that never takes the keyboard.
    Raise,
    Hide,
}

/// On the main thread, in the order asked.
fn show(app: &AppHandle, label: &str, how: How) {
    let (a, l) = (app.clone(), label.to_string());
    let _ = app.run_on_main_thread(move || {
        /* a picture is being taken: what was asked for before it, or meanwhile, must not put a window back into it */
        if how != How::Hide && AWAY.lock().unwrap_or_else(|e| e.into_inner()).contains(&l) {
            return;
        }
        /* asked before a new capture began (Esc, then the key again at once): it would take the keys from its screen */
        if how != How::Hide && live().quiet {
            return;
        }
        if let Some(w) = a.get_webview_window(&l) {
            show_now(&w, how);
        }
    });
}

/// The window that had the keyboard before drawing took it.
#[cfg(windows)]
static FRONT: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

#[cfg(windows)]
fn show_now(w: &WebviewWindow, how: How) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowLongPtrW, IsWindow, IsWindowVisible, SetForegroundWindow, SetWindowLongPtrW, SetWindowPos, ShowWindow, GWL_EXSTYLE, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TRANSPARENT,
    };
    let Ok(h) = w.hwnd() else { return };
    let h = HWND(h.0 as _);
    unsafe {
        if how == How::Hide {
            let _ = ShowWindow(h, SW_HIDE);
            return;
        }
        let front = GetForegroundWindow();
        if how == How::Focus && front != h {
            /* what the person works in (Studio too): it gets the keyboard back with mouse mode. Never Live Draw's own windows
               or the capture screen: then what is known already stays */
            let ours = w.app_handle().webview_windows().into_iter().any(|(l, o)| ["live", "overlay-", "agent"].iter().any(|p| l.starts_with(p)) && o.hwnd().is_ok_and(|o| o.0 as isize == front.0 as isize));
            if !front.is_invalid() && !ours && IsWindowVisible(front).as_bool() {
                FRONT.store(front.0 as isize, Ordering::SeqCst);
            }
        }
        if how != How::Raise {
            /* no-activate as well: Windows must not hand it the keyboard when another window closes */
            let through = (WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0 | WS_EX_NOACTIVATE.0) as isize;
            let was = GetWindowLongPtrW(h, GWL_EXSTYLE);
            let now = if how == How::Through { was | through } else { was & !through };
            if was != now {
                SetWindowLongPtrW(h, GWL_EXSTYLE, now);
            }
        }
        let _ = SetWindowPos(h, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED);
        if how == How::Focus {
            let _ = SetForegroundWindow(h);
        }
        let was = HWND(FRONT.load(Ordering::SeqCst) as _);
        if how == How::Through && front == h && IsWindow(Some(was)).as_bool() {
            let _ = SetForegroundWindow(was);
        }
    }
}
/// When a window was last raised by hiding and showing it.
#[cfg(not(windows))]
static RAISED: Mutex<Option<Instant>> = Mutex::new(None);
/// Raising hands the focus back to the drawing, which asks for the toolbar on top again: answering that would never end.
/// On Windows raising leaves the focus alone.
fn just_raised() -> bool {
    #[cfg(not(windows))]
    return RAISED.lock().unwrap_or_else(|e| e.into_inner()).is_some_and(|t| t.elapsed() < Duration::from_millis(700));
    #[cfg(windows)]
    false
}
#[cfg(not(windows))]
fn show_now(w: &WebviewWindow, how: How) {
    if how == How::Hide {
        let _ = w.hide();
        return;
    }
    if how == How::Raise {
        /* here a window comes up only when it shows anew */
        *RAISED.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
        let _ = w.hide();
    }
    let _ = w.show();
    if how != How::Raise {
        let _ = w.set_ignore_cursor_events(how == How::Through);
    }
    if how == How::Focus {
        let _ = w.set_focus();
    }
}

fn builder<'a>(app: &'a AppHandle, label: &str, view: &str, title: &str) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(format!("index.html?view={view}").into()))
        .title(title)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        /* on Linux a window that can't be resized by hand can't be by the program either */
        .resizable(cfg!(not(windows)))
        .maximizable(false)
        .minimizable(false)
        .shadow(false)
        .visible(false)
        .focused(false)
}

/// Makes the windows that are missing. With MAKE held.
fn make(app: &AppHandle) -> Result<(), String> {
    let (screens, bar, fresh, gen) = {
        let mut s = live();
        let fresh = !s.open();
        if fresh {
            drop(s);
            let found = screens_now();
            s = live();
            s.screens = found;
            s.gen = s.gen.wrapping_add(1);
        }
        s.made = Some(Instant::now());
        (s.screens.clone(), s.view.person || s.waits(), fresh, s.gen)
    };
    if screens.is_empty() {
        return Err("no monitor answered.".into());
    }
    if fresh {
        let a = app.clone();
        std::thread::spawn(move || tick(&a, gen));
    }
    for s in screens.iter().filter(|s| app.get_webview_window(&label(s.m)).is_none()) {
        let w = builder(app, &label(s.m), &format!("livedraw&m={}", s.m), PAGE_TITLE).build().map_err(|e| e.to_string())?;
        fit(&w, s);
        capture::still(&w);
        capture::watch_page(&w, s.m, page_failed);
    }
    if bar && app.get_webview_window("livebar").is_none() {
        let w = builder(app, "livebar", "livebar", BAR_TITLE)
            /* its buttons leave the keyboard where it is, and it is not in anyone's picture of the screen */
            .focusable(false)
            .content_protected(true)
            .inner_size(860.0, 48.0)
            .min_inner_size(20.0, 20.0)
            .build()
            .map_err(|e| e.to_string())?;
        if let Some(s) = mouse_screen(app, &screens) {
            let k = w.scale_factor().unwrap_or(1.0);
            let _ = w.set_position(PhysicalPosition::new(s.x + ((f64::from(s.w) - 860.0 * k) / 2.0).max(8.0) as i32, s.y + (14.0 * k) as i32));
        }
        capture::still(&w);
        capture::watch_page(&w, 0, page_failed);
    }
    Ok(())
}

fn fit(w: &WebviewWindow, s: &Screen) {
    let _ = w.set_position(PhysicalPosition::new(s.x, s.y));
    /* one pixel short of the monitor: a window on top that covers all of it is full screen to Windows, which then puts
       the taskbar behind it for as long as Live Draw is open. The page scales by its width, so nothing moves */
    let _ = w.set_size(PhysicalSize::new(s.w, s.h.saturating_sub(1).max(1)));
}

/// What `apply` does with the windows besides telling them.
#[derive(Clone, Copy, PartialEq)]
enum Put {
    /// Nothing: only what they show changed.
    Stay,
    /// On top, taking clicks or letting them through as the mode says.
    Top,
    /// The same, and while drawing the one under the mouse gets the keyboard. Only right after the person did something
    /// here: at any other moment it would be taken from the program they went back to.
    Focus,
}

/// Tells every window the state as it is now, and puts them as it asks.
fn apply(app: &AppHandle, put: Put) {
    let _one = APPLY.lock().unwrap_or_else(|e| e.into_inner());
    let (view, screens, quiet, ready) = {
        let s = live();
        (s.view.clone(), s.screens.clone(), s.quiet, s.ready.clone())
    };
    WAKE.notify_all();
    if screens.is_empty() {
        return;
    }
    for l in screens.iter().map(|s| label(s.m)).chain(["livebar".to_string()]) {
        let _ = app.emit_to(l.as_str(), "livedraw", &view);
    }
    /* loaded ahead: nothing is shown before the click */
    let any = view.person || !view.guides.is_empty();
    if any && !quiet && put != Put::Stay {
        let at = mouse_screen(app, &screens).filter(|_| put == Put::Focus);
        for s in screens.iter().filter(|s| ready.contains(&s.m)) {
            show(app, &label(s.m), if !view.draw { How::Through } else if at.is_some_and(|a| a.m == s.m) { How::Focus } else { How::Solid });
        }
        raise_bar(app);
    }
    if view.spot {
        tell_mouse(app, &screens, capture::cursor_now(app));
    }
}

/// The toolbar on top of the drawing windows, or a click for it would draw.
fn raise_bar(app: &AppHandle) {
    let (bar, guides) = {
        let s = live();
        (s.bar_ready && s.view.person && !s.quiet, !s.view.guides.is_empty())
    };
    if bar {
        show(app, "livebar", How::Raise);
    }
    if guides {
        show(app, "livefrom", How::Raise);
    }
}

fn tell_mouse(app: &AppHandle, screens: &[Screen], at: Option<(i32, i32)>) {
    let p = at.and_then(|a| place(screens, a));
    for s in screens {
        let here = p.filter(|p| p.0.m == s.m).map(|p| (p.1, p.2));
        let _ = app.emit_to(label(s.m).as_str(), "livedraw-at", here);
    }
}

/// The key: opens it with the pen; open, it changes between drawing and the mouse.
pub fn key(app: &AppHandle) {
    let a = app.clone();
    std::thread::spawn(move || {
        /* the capture screen has the keyboard and the mouse */
        if capture::is_busy(&a) {
            return;
        }
        let flip = {
            let s = live();
            (s.open() && s.view.person).then_some(!s.view.draw)
        };
        match flip {
            Some(draw) => set(&a, Change { draw: Some(draw), ..Default::default() }),
            None => open(&a),
        }
    });
}

/// The pen in the tray: opens it, or gives the pen back. Never the mouse, or a double-click would.
pub fn pen(app: &AppHandle) {
    let a = app.clone();
    std::thread::spawn(move || {
        if capture::is_busy(&a) {
            return;
        }
        let on = live().view.person;
        if on {
            set(&a, Change { draw: Some(true), ..Default::default() });
        } else {
            open(&a);
        }
    });
}

/// The mouse is on the pen in the tray.
static OVER_PEN: AtomicBool = AtomicBool::new(false);
static WARMING: AtomicBool = AtomicBool::new(false);
/// How long the mouse has to stay there, so that passing over it loads nothing.
const REST: Duration = Duration::from_millis(60);
/// How long it waits loaded. Windows does not always say that the mouse has left.
const HOLD: Duration = Duration::from_secs(6);

/// The mouse came to the pen in the tray, moves on it, or left it: its windows load before the click, unseen, and go
/// again when no click comes. Called on the main thread.
pub fn near(app: &AppHandle, on: bool) {
    OVER_PEN.store(on, Ordering::SeqCst);
    if !on {
        live().early = None;
        WAKE.notify_all();
        return;
    }
    if live().open() || WARMING.swap(true, Ordering::SeqCst) {
        return;
    }
    let a = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(REST);
        if OVER_PEN.load(Ordering::SeqCst) && !capture::is_busy(&a) {
            let _one = MAKE.lock().unwrap_or_else(|e| e.into_inner());
            let free = {
                let mut s = live();
                let free = !s.open() && !s.view.person;
                if free {
                    s.early = Some(Instant::now());
                }
                free
            };
            /* a click tries again, and says so if it can't */
            if free && make(&a).is_err() {
                shut(&a);
            }
        }
        WARMING.store(false, Ordering::SeqCst);
    });
}

fn open(app: &AppHandle) {
    let made = {
        let _one = MAKE.lock().unwrap_or_else(|e| e.into_inner());
        {
            let mut s = live();
            if s.view.person {
                return;
            }
            s.begin();
        }
        make(app)
    };
    match made {
        Ok(()) => apply(app, Put::Focus),
        Err(e) => failed(app, &e),
    }
}

/// Everything goes, whatever state it is in.
fn close(app: &AppHandle) {
    let _one = MAKE.lock().unwrap_or_else(|e| e.into_inner());
    shut(app);
}

fn shut(app: &AppHandle) {
    let was = live().end();
    WAKE.notify_all();
    drop_esc(app);
    #[cfg(windows)]
    FRONT.store(0, Ordering::SeqCst);
    for l in was.iter().map(|s| label(s.m)).chain(["livebar".to_string(), "livefrom".to_string()]) {
        if let Some(w) = app.get_webview_window(&l) {
            let _ = w.destroy();
        }
    }
}

fn failed(app: &AppHandle, why: &str) {
    let person = live().view.person;
    close(app);
    if person {
        crate::studio::notify(app, format!("Live Draw stopped: {why}"));
    }
}

/// A page whose browser died or hangs, called from capture.rs: a clear window nobody sees must not swallow clicks.
fn page_failed(app: &AppHandle, _m: usize, _hung: bool) {
    if live().open() {
        failed(app, "its page did not answer. Press its key to start again.");
    }
}

/// The one thread while it is open: guides that are over, pages that never came, monitors that changed, and the mouse
/// for the light in mouse mode (the pages see it themselves while drawing).
fn tick(app: &AppHandle, gen: u32) {
    let (mut seen, mut checked) = (None, Instant::now());
    let mut s = live();
    loop {
        if s.gen != gen || !s.open() {
            return;
        }
        let now = now_ms();
        let had = s.view.guides.len();
        s.view.guides.retain(|g| g.until > now);
        let gone = s.view.guides.len() < had;
        let none = s.view.guides.is_empty();
        let over = s.over();
        let late = !s.loaded() && s.made.is_some_and(|t| t.elapsed() > LOAD);
        let follow = s.view.person && s.view.spot && !s.view.draw;
        let screens = s.screens.clone();
        drop(s);
        if late {
            return failed(app, "it did not open in time. Press its key to try again.");
        }
        if over {
            /* asked again with the door held: the key or another guide can have come meanwhile */
            let _one = MAKE.lock().unwrap_or_else(|e| e.into_inner());
            let still = {
                let s = live();
                s.gen == gen && s.over()
            };
            if still {
                shut(app);
                return;
            }
        } else if gone {
            if none {
                guides_gone(app);
            }
            apply(app, Put::Stay);
        }
        if follow {
            let at = capture::cursor_now(app);
            if at != seen {
                seen = at;
                tell_mouse(app, &screens, at);
            }
        } else {
            seen = None;
        }
        if checked.elapsed() > Duration::from_secs(3) {
            checked = Instant::now();
            let now = screens_now();
            if !now.is_empty() && now != screens {
                return failed(app, "the monitors changed. Press its key to start again.");
            }
        }
        s = live();
        let next = s.view.guides.iter().map(|g| g.until.saturating_sub(now_ms()) + 5).min().unwrap_or(1000);
        let wait = if s.view.person && s.view.spot && !s.view.draw { 16 } else { next.clamp(16, 1000) };
        s = WAKE.wait_timeout(s, Duration::from_millis(wait)).unwrap_or_else(|e| e.into_inner()).0;
    }
}

/// From main.rs: a window closed by hand (Alt+F4), and the toolbar kept above a drawing window that was clicked.
pub fn window_event(w: &tauri::Window, ev: &tauri::WindowEvent) {
    let (app, l) = (w.app_handle(), w.label());
    let page = l.starts_with("livedraw-");
    if !page && l != "livebar" && l != "livefrom" {
        return;
    }
    match ev {
        tauri::WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let (a, guides) = (app.clone(), l == "livefrom");
            std::thread::spawn(move || if guides { guide_clear(&a) } else { close(&a) });
        }
        tauri::WindowEvent::Focused(true) if page && !just_raised() => raise_bar(app),
        tauri::WindowEvent::Destroyed if l != "livefrom" && live().open() => {
            let a = app.clone();
            std::thread::spawn(move || close(&a));
        }
        _ => {}
    }
}

/// From capture.rs, at the key and when the capture is over: the toolbar is not in the picture, nor over its screen.
pub fn during_capture(app: &AppHandle, on: bool) {
    {
        let mut s = live();
        if !s.open() || s.quiet == on {
            return;
        }
        s.quiet = on;
    }
    if on {
        show(app, "livebar", How::Hide);
        /* Esc is the capture's now */
        drop_esc(app);
    } else {
        let a = app.clone();
        std::thread::spawn(move || apply(&a, Put::Focus));
    }
}

/// What the person picked on the capture screen needs the mouse (a dialog, Studio, scrolling): the drawings stay, and
/// clicks go through them.
pub fn step_back() {
    let mut s = live();
    if s.open() {
        s.change(Change { draw: Some(false), ..Default::default() }, 0);
    }
}

/* ---------- Freeze and Capture: one picture each ---------- */

fn set(app: &AppHandle, c: Change) {
    /* the countdown shows where it was started: the mouse is on the toolbar then */
    let known = live().screens.clone();
    let on = c.timer.and_then(|_| mouse_screen(app, &known)).map(|s| s.m);
    let (still, gen, put) = {
        let mut s = live();
        if !s.view.person {
            return;
        }
        let (was, picked) = (s.view.draw, c.tool.is_some());
        let still = s.change(c, now_ms());
        s.view.timer_on = on.unwrap_or(s.view.timer_on);
        (still, s.gen, if still || picked || was != s.view.draw { Put::Focus } else { Put::Stay })
    };
    if still {
        if let Err(e) = freeze(app, gen) {
            say(app, &format!("Can't freeze the screen: {e}"));
        }
    }
    apply(app, put);
}

/// Only one of them at a time, and never two of the same.
static BUSY: AtomicBool = AtomicBool::new(false);
struct Busy;
fn busy() -> Option<Busy> {
    (!BUSY.swap(true, Ordering::SeqCst)).then_some(Busy)
}
impl Drop for Busy {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::SeqCst);
    }
}

/// The windows that stay away while a picture is taken.
static AWAY: Mutex<Vec<String>> = Mutex::new(vec![]);
struct Away;
/// Takes these windows off the screen, and comes back once they are: the main thread can be busy painting a still. They
/// stay away until the result is dropped, whatever asks for them; the caller shows them again after that.
fn away(app: &AppHandle, all: Vec<String>) -> Away {
    *AWAY.lock().unwrap_or_else(|e| e.into_inner()) = all.clone();
    let gone = Away;
    for l in &all {
        show(app, l, How::Hide);
    }
    let (done, wait) = std::sync::mpsc::channel();
    let _ = app.run_on_main_thread(move || {
        let _ = done.send(());
    });
    let _ = wait.recv_timeout(Duration::from_secs(3));
    /* and the screen has drawn itself without them */
    std::thread::sleep(Duration::from_millis(150));
    gone
}
impl Drop for Away {
    fn drop(&mut self) {
        AWAY.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }
}

/// The still is without the drawings (they are drawn over it), so every window goes for a moment.
fn freeze(app: &AppHandle, gen: u32) -> Result<(), String> {
    let Some(_busy) = busy() else { return Ok(()) };
    let all: Vec<String> = live().screens.iter().map(|s| label(s.m)).chain(["livebar".into(), "livefrom".into()]).collect();
    let gone = away(app, all);
    let shots = capture::grab_monitors();
    drop(gone);
    let shots = shots?;
    let mut s = live();
    if s.gen != gen || !s.view.person || !s.view.draw {
        return Ok(());
    }
    s.stills = shots.into_iter().map(|p| (p.index, p.iw, p.ih, p.img.into_raw())).collect();
    s.still_no = s.still_no.wrapping_add(1).max(1);
    s.view.frozen = s.still_no;
    Ok(())
}

/// The monitor with the drawings, as the screen shows it, delivered like any capture.
fn shoot(app: &AppHandle) -> Result<String, String> {
    let Some(_busy) = busy() else { return Ok(String::new()) };
    let (last, screens) = {
        let s = live();
        (s.steps.last().copied(), s.screens.clone())
    };
    let m = last.or_else(|| mouse_screen(app, &screens).map(|s| s.m)).ok_or("no monitor answered.")?;
    /* the mouse is on the toolbar now, and Windows does not always say it left: the laser's dot, still where it was last,
       would be in the picture. The pages forget it first, and get a moment to paint */
    for s in &screens {
        let _ = app.emit_to(label(s.m).as_str(), "livedraw-do", "away");
    }
    std::thread::sleep(Duration::from_millis(80));
    let gone = away(app, vec!["livebar".into(), "livefrom".into()]);
    let shot = grab_one(m);
    drop(gone);
    raise_bar(app);
    let shot = shot?;
    let mut png = vec![];
    image::DynamicImage::ImageRgba8(shot.img).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).map_err(|e| e.to_string())?;
    capture::deliver(app, "tray", png, capture::from_screen("livedraw", shot.scale))
}

fn grab_one(m: usize) -> Result<Shot, String> {
    capture::grab_monitors()?.into_iter().find(|s| s.index == m).ok_or("that monitor did not answer.".into())
}

/// A short line in the toolbar.
fn say(app: &AppHandle, text: &str) {
    let _ = app.emit_to("livebar", "livedraw-said", text);
}

/* ---------- guides ---------- */

static ESC: AtomicBool = AtomicBool::new(false);

/// While guides are shown Esc dismisses them. A page can't hear it (guides never take the keyboard), so it is a key of
/// Windows for that time, and that takes Esc from the program in front. So it is given back at the first press, when the
/// last guide is gone and when a capture starts, a minute after the last guide at the latest. The small X beside the
/// name does the same, also when another program has Esc.
fn take_esc(app: &AppHandle) {
    if ESC.swap(true, Ordering::SeqCst) {
        return;
    }
    let a = app.clone();
    /* keys are changed on the main thread, where they arrive (see hotkey.rs) */
    let _ = app.run_on_main_thread(move || {
        use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
        /* gone again, or a capture began, while this waited its turn: Esc is not ours then */
        let idle = {
            let s = live();
            s.quiet || s.view.guides.is_empty()
        };
        if idle {
            ESC.store(false, Ordering::SeqCst);
        }
        if !ESC.load(Ordering::SeqCst) {
            return;
        }
        let _ = a.global_shortcut().on_shortcut("Escape", |app, _, ev| {
            if ev.state == ShortcutState::Pressed {
                let a = app.clone();
                std::thread::spawn(move || guide_clear(&a));
            }
        });
    });
}

fn drop_esc(app: &AppHandle) {
    if !ESC.swap(false, Ordering::SeqCst) {
        return;
    }
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        use tauri_plugin_global_shortcut::GlobalShortcutExt;
        if !ESC.load(Ordering::SeqCst) {
            let _ = a.global_shortcut().unregister("Escape");
        }
    });
}

/// An AI app points at things on the screen. `from` is its name, shown with them. Everything is checked first; then it
/// shows by itself over whatever is on the screen, takes no click and no key but Esc, and goes after its seconds.
pub fn guide(app: &AppHandle, from: &str, items: Vec<Guide>) -> Result<(), String> {
    let known = live().screens.clone();
    let items = check(&if known.is_empty() { screens_now() } else { known }, items)?;
    if capture::is_busy(app) {
        return Err("A capture is going on. Try again in a moment.".into());
    }
    let (a, from) = (app.clone(), who(from));
    /* the caller can be on the main thread, where a window can't be made */
    std::thread::spawn(move || {
        let made = {
            let _one = MAKE.lock().unwrap_or_else(|e| e.into_inner());
            let on = items[0].monitor;
            {
                let mut s = live();
                /* the pages still have to load: that is not taken from its seconds */
                let from_now = now_ms() + if s.open() { 0 } else { 800 };
                for guide in items {
                    s.guide_no = s.guide_no.wrapping_add(1);
                    let (id, until) = (s.guide_no, from_now + u64::from(guide.seconds) * 1000);
                    s.view.guides.push(Shown { id, from: from.clone(), guide, until });
                }
                let over = s.view.guides.len().saturating_sub(MOST);
                s.view.guides.drain(..over);
            }
            let made = make(&a).and_then(|()| make_from(&a, on));
            /* before anything can close it all: whoever does gives Esc back */
            if made.is_ok() {
                take_esc(&a);
            }
            made
        };
        match made {
            Ok(()) => apply(&a, Put::Top),
            Err(e) => failed(&a, &e),
        }
    });
    Ok(())
}

/// The X beside the name: the page's label ends at the middle of the screen, this starts there.
fn make_from(app: &AppHandle, m: usize) -> Result<(), String> {
    if app.get_webview_window("livefrom").is_some() {
        return Ok(());
    }
    let Some(s) = live().screens.iter().find(|s| s.m == m).copied() else { return Ok(()) };
    let w = builder(app, "livefrom", "livefrom", BAR_TITLE).focusable(false).inner_size(32.0, 32.0).min_inner_size(20.0, 20.0).build().map_err(|e| e.to_string())?;
    let _ = w.set_position(PhysicalPosition::new(s.x + s.w as i32 / 2, s.y + s.h as i32 - 100));
    /* the monitor it lands on can have another scale than the one it was made on */
    let k = w.scale_factor().unwrap_or(1.0);
    let _ = w.set_position(PhysicalPosition::new(s.x + s.w as i32 / 2 + (4.0 * k) as i32, s.y + s.h as i32 - (96.0 * k) as i32));
    Ok(())
}

fn guides_gone(app: &AppHandle) {
    drop_esc(app);
    if let Some(w) = app.get_webview_window("livefrom") {
        let _ = w.destroy();
    }
}

/// Takes away everything an AI app shows. The person's own drawings stay.
pub fn guide_clear(app: &AppHandle) {
    let a = app.clone();
    std::thread::spawn(move || {
        let _one = MAKE.lock().unwrap_or_else(|e| e.into_inner());
        let person = {
            let mut s = live();
            if s.view.guides.is_empty() {
                drop(s);
                drop_esc(&a);
                return;
            }
            s.view.guides.clear();
            s.view.person
        };
        if person {
            guides_gone(&a);
            apply(&a, Put::Stay);
        } else {
            shut(&a);
        }
    });
}

/* ---------- what the pages may ask ---------- */

/// Studio's tile and Settings' button. Studio gets out of the way, as for a capture.
#[tauri::command(async)]
pub fn livedraw_open(app: AppHandle) {
    if let Some(w) = app.get_webview_window("studio") {
        let _ = w.minimize();
    }
    open(&app);
}

#[derive(Serialize)]
pub struct Start {
    screen: Option<Screen>,
    view: View,
}

/// A drawing page has loaded: it gets its size and the state, and its window shows.
#[tauri::command(async)]
pub fn livedraw_ready(app: AppHandle, m: usize) -> Result<Start, String> {
    let (screen, view) = {
        let mut s = live();
        let screen = s.screens.iter().find(|s| s.m == m).copied().ok_or("Live Draw is closed.")?;
        if !s.ready.contains(&m) {
            s.ready.push(m);
        }
        (screen, s.view.clone())
    };
    if let Some(w) = app.get_webview_window(&label(m)) {
        /* again: moving to a monitor with another scale can have changed its size */
        fit(&w, &screen);
    }
    apply(&app, Put::Focus);
    Ok(Start { screen: Some(screen), view })
}

#[tauri::command(async)]
pub fn livebar_ready() -> Result<Start, String> {
    let s = live();
    if s.view.person || s.waits() { Ok(Start { screen: None, view: s.view.clone() }) } else { Err("Live Draw is closed.".into()) }
}

/// The still of one monitor: 8 bytes (width, height, little-endian) then RGBA, as `capture_frame`.
#[tauri::command(async)]
pub fn livedraw_still(m: usize) -> Result<tauri::ipc::Response, String> {
    let s = live();
    let (_, w, h, p) = s.stills.iter().find(|p| p.0 == m).ok_or("The screen is live.")?;
    let mut out = Vec::with_capacity(8 + p.len());
    out.extend_from_slice(&w.to_le_bytes());
    out.extend_from_slice(&h.to_le_bytes());
    out.extend_from_slice(p);
    Ok(tauri::ipc::Response::new(out))
}

#[tauri::command(async)]
pub fn livedraw_set(app: AppHandle, change: Change) {
    set(&app, change);
}

/// A step Undo can take back was made on this monitor.
#[tauri::command(async)]
pub fn livedraw_did(m: usize) {
    let mut s = live();
    if s.screens.iter().any(|x| x.m == m) {
        s.steps.push(m);
    }
}

/// "undo", "clear", "capture" or "close".
#[tauri::command(async)]
pub fn livedraw_act(app: AppHandle, what: String) {
    match what.as_str() {
        "undo" => {
            let m = live().steps.pop();
            if let Some(m) = m {
                let _ = app.emit_to(label(m).as_str(), "livedraw-do", "undo");
            }
        }
        "clear" => {
            let screens = live().screens.clone();
            for s in screens {
                let _ = app.emit_to(label(s.m).as_str(), "livedraw-do", "clear");
            }
            set(&app, Change { num: Some(1), ..Default::default() });
        }
        "capture" => match shoot(&app) {
            Ok(msg) => say(&app, &msg),
            Err(e) => say(&app, &format!("Not saved: {e}")),
        },
        "close" => close(&app),
        _ => {}
    }
}

/// The toolbar has drawn itself at this size (its own pixels): the window becomes that big, inside its monitor.
#[tauri::command(async)]
pub fn livebar_fit(app: AppHandle, w: f64, h: f64) {
    let Some(win) = app.get_webview_window("livebar") else { return };
    if !(w.is_finite() && h.is_finite()) {
        return;
    }
    let k = win.scale_factor().unwrap_or(1.0);
    let (pw, ph) = ((w.clamp(20.0, 2000.0) * k).ceil() as i32, (h.clamp(20.0, 800.0) * k).ceil() as i32);
    let _ = win.set_size(PhysicalSize::new(pw as u32, ph as u32));
    let screens = live().screens.clone();
    if let Ok(p) = win.outer_position() {
        if let Some((x, y)) = inside(&screens, (p.x, p.y), (pw, ph)).filter(|to| *to != (p.x, p.y)) {
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
    }
    live().bar_ready = true;
    raise_bar(&app);
}

/// Where a window of this size stays whole on the monitor its middle or corner is on.
fn inside(screens: &[Screen], at: (i32, i32), size: (i32, i32)) -> Option<(i32, i32)> {
    let s = place(screens, at).or_else(|| place(screens, (at.0 + size.0 / 2, at.1 + size.1 / 2))).map(|p| p.0).or_else(|| screens.first().copied())?;
    let keep = |v: i32, from: i32, room: u32, need: i32| v.min(from + room as i32 - need).max(from);
    Some((keep(at.0, s.x, s.w, size.0), keep(at.1, s.y, s.h, size.1)))
}

/// Moves the toolbar with the mouse: "start", "move", then "end". Not by Windows' own way of moving: that shows nothing
/// until the end for a window that never takes the keyboard.
#[tauri::command(async)]
pub fn livebar_drag(app: AppHandle, step: String) {
    let (Some(win), Some(c)) = (app.get_webview_window("livebar"), capture::cursor_now(&app)) else { return };
    let from = match step.as_str() {
        "start" => {
            let Ok(p) = win.outer_position() else { return };
            live().grab = Some((c.0 - p.x, c.1 - p.y));
            return;
        }
        "move" => live().grab,
        _ => live().grab.take(),
    };
    let Some((dx, dy)) = from else { return };
    let mut to = (c.0 - dx, c.1 - dy);
    if step != "move" {
        let size = win.outer_size().map(|s| (s.width as i32, s.height as i32)).unwrap_or((40, 40));
        to = inside(&live().screens.clone(), to, size).unwrap_or(to);
    }
    let _ = win.set_position(PhysicalPosition::new(to.0, to.1));
}

/// The X beside an AI app's name.
#[tauri::command(async)]
pub fn livefrom_close(app: AppHandle) {
    guide_clear(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn two() -> Vec<Screen> {
        vec![Screen { m: 0, x: 0, y: 0, w: 1920, h: 1080 }, Screen { m: 1, x: 1920, y: -200, w: 3840, h: 2160 }]
    }
    fn g(kind: &str, x: f64, y: f64, w: f64, h: f64) -> Guide {
        Guide { kind: kind.into(), x, y, w, h, text: "a".into(), ..Default::default() }
    }
    fn why(g: Guide) -> String {
        check(&two(), vec![g]).unwrap_err()
    }

    #[test]
    fn a_guide_has_to_be_on_its_monitor() {
        for ok in [g("pointer", 0.0, 0.0, 0.0, 0.0), g("region", 10.0, 10.0, 1910.0, 1070.0), g("arrow", 100.0, 100.0, -100.0, -100.0), g("step", 1920.0, 1080.0, 0.0, 0.0)] {
            assert!(check(&two(), vec![ok.clone()]).is_ok(), "{ok:?}");
        }
        assert!(why(g("pointer", -1.0, 0.0, 0.0, 0.0)).contains("on the monitor"));
        assert!(why(g("pointer", 1921.0, 0.0, 0.0, 0.0)).contains("on the monitor"));
        assert!(why(g("region", 10.0, 10.0, 1911.0, 5.0)).contains("w and h"));
        assert!(why(g("region", 10.0, 10.0, 0.0, 5.0)).contains("w and h"));
        assert!(why(g("spotlight", 10.0, 10.0, -5.0, 5.0)).contains("w and h"));
        assert!(why(g("arrow", 10.0, 10.0, 0.0, 0.0)).contains("tip"));
        assert!(why(g("arrow", 10.0, 10.0, -11.0, 0.0)).contains("tip"));
        /* the other monitor is bigger */
        assert!(check(&two(), vec![Guide { monitor: 1, ..g("pointer", 3000.0, 2000.0, 0.0, 0.0) }]).is_ok());
        assert!(why(Guide { monitor: 2, ..g("pointer", 1.0, 1.0, 0.0, 0.0) }).contains("no monitor 2"));
    }

    #[test]
    fn only_real_numbers_known_kinds_and_a_few_at_a_time() {
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert!(why(g("pointer", bad, 1.0, 0.0, 0.0)).contains("numbers"));
            assert!(why(g("region", 1.0, 1.0, 5.0, bad)).contains("numbers"));
        }
        assert!(why(g("<script>", 1.0, 1.0, 1.0, 1.0)).contains("kind"));
        assert!(check(&two(), vec![]).is_err());
        assert!(check(&two(), vec![g("pointer", 1.0, 1.0, 0.0, 0.0); 21]).is_err());
        assert!(check(&two(), vec![g("pointer", 1.0, 1.0, 0.0, 0.0); 20]).is_ok());
        /* one bad one: none are shown */
        assert!(check(&two(), vec![g("pointer", 1.0, 1.0, 0.0, 0.0), g("pointer", 9999.0, 1.0, 0.0, 0.0)]).is_err());
    }

    #[test]
    fn a_guide_lasts_a_minute_at_most_and_its_text_is_plain() {
        let one = |g: Guide| check(&two(), vec![g]).map(|mut v| v.remove(0));
        assert_eq!(one(Guide { seconds: 0, ..g("text", 1.0, 1.0, 0.0, 0.0) }).unwrap().seconds, 15);
        assert_eq!(one(Guide { seconds: 60, ..g("text", 1.0, 1.0, 0.0, 0.0) }).unwrap().seconds, 60);
        assert!(one(Guide { seconds: 61, ..g("text", 1.0, 1.0, 0.0, 0.0) }).is_err());
        assert_eq!(one(Guide { text: " a\u{202e}b\u{0}c\nd ".into(), ..g("text", 1.0, 1.0, 0.0, 0.0) }).unwrap().text, "ab c\nd");
        assert!(one(Guide { text: "\u{200b} ".into(), ..g("text", 1.0, 1.0, 0.0, 0.0) }).is_err());
        assert!(one(Guide { text: "x".repeat(201), ..g("text", 1.0, 1.0, 0.0, 0.0) }).is_err());
        let left_out: Guide = serde_json::from_str(r#"{"kind":"step","x":5,"y":6}"#).unwrap();
        assert_eq!((left_out.seconds, left_out.n, left_out.monitor), (15, 1, 0));
        assert_eq!(who(" \n "), "an AI app");
        assert_eq!(who(&"n".repeat(99)).len(), 40);
    }

    fn fresh() -> Live {
        let mut l = live();
        let v = l.view.clone();
        l.view.guides.clear();
        Live { gen: 1, screens: two(), made: None, early: None, ready: vec![], bar_ready: false, quiet: false, view: View { guides: vec![], ..v }, stills: vec![], still_no: 0, steps: vec![], guide_no: 0, grab: None }
    }

    #[test]
    fn mouse_mode_always_shows_the_live_screen() {
        let mut l = fresh();
        l.begin();
        assert!(l.view.draw && l.view.tool == "pen");
        l.change(Change { draw: Some(false), ..Default::default() }, 0);
        assert!(l.change(Change { freeze: Some(true), ..Default::default() }, 0), "a still is taken");
        assert!(l.view.draw, "frozen: clicks must not reach a program nobody sees");
        l.view.frozen = 3;
        l.stills = vec![(0, 1, 1, vec![0; 4])];
        l.change(Change { lens: Some(true), ..Default::default() }, 0);
        assert!(l.view.lens);
        l.change(Change { draw: Some(false), ..Default::default() }, 0);
        assert!(l.view.frozen == 0 && !l.view.lens && l.stills.is_empty());
    }

    #[test]
    fn what_a_page_asks_for_is_kept_in_bounds() {
        let mut l = fresh();
        l.begin();
        let was = l.view.color.clone();
        l.change(Change { tool: Some("hammer".into()), color: Some("red;x".into()), ink: Some(9999), spot_r: Some(f64::NAN), zoom: Some(99.0), timer: Some(5), ..Default::default() }, 1000);
        let v = &l.view;
        assert_eq!((v.tool.as_str(), v.color.as_str(), v.ink, v.zoom, v.timer_end), ("pen", was.as_str(), 60, 4.0, 301_000));
        assert!(v.spot_r.is_finite());
        /* a tool draws, so picking one leaves mouse mode; the light and the lens never both follow the mouse */
        l.change(Change { draw: Some(false), ..Default::default() }, 0);
        l.change(Change { tool: Some("box".into()), spot: Some(true), ..Default::default() }, 0);
        assert!(l.view.draw && l.view.spot);
        l.change(Change { lens: Some(true), ..Default::default() }, 0);
        assert!(l.view.spot && !l.view.lens, "the lens needs a still");
    }

    #[test]
    fn loaded_ahead_it_waits_for_the_click_and_no_longer() {
        let mut l = fresh();
        l.view.person = false;
        assert!(l.over());
        l.early = Some(Instant::now());
        assert!(l.waits() && !l.over());
        l.early = Instant::now().checked_sub(HOLD);
        assert!(l.over() && !l.waits(), "no click came");
        l.early = Some(Instant::now());
        l.begin();
        assert!(l.early.is_none() && !l.over(), "the click made it the person's");
        l.end();
        assert!(l.over());
    }

    #[test]
    fn closing_leaves_nothing_behind() {
        let mut l = fresh();
        l.begin();
        l.stills = vec![(0, 1, 1, vec![0; 4])];
        l.ready = vec![0, 1];
        let gen = l.gen;
        assert_eq!(l.end().len(), 2);
        assert!(!l.open() && !l.view.person && !l.view.draw && l.stills.is_empty() && l.ready.is_empty() && l.gen != gen);
    }

    #[test]
    fn the_toolbar_stays_whole_on_its_monitor() {
        assert_eq!(inside(&two(), (1800, 1060), (400, 48)), Some((1520, 1032)));
        assert_eq!(inside(&two(), (-50, -20), (400, 48)), Some((0, 0)));
        assert_eq!(inside(&two(), (2000, -150), (400, 48)), Some((2000, -150)));
        assert_eq!(place(&two(), (1920, -200)).map(|p| (p.0.m, p.1, p.2)), Some((1, 0, 0)));
        assert!(place(&two(), (10, 1080)).is_none());
    }
}
