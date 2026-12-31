// The capture screen on Linux: its keys, the picture handed to its page, the mouse, and the windows that can be picked.
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

use super::desktop::{run, wayland};
use crate::capture::{label, own_window, FrameInfo, WinRect};

pub fn keys_to_page(w: &tauri::WebviewWindow) {
    super::windows::keys_to(w);
}

/// The web view here has no such call.
pub fn ease(_app: &AppHandle, _rest: bool) {}

/// The page asks for its picture itself (`capture_frame`).
pub fn give(app: &AppHandle, info: FrameInfo, _rgba: Arc<Vec<u8>>) {
    let _ = app.emit_to(label(info.index).as_str(), "capture-go", info.index);
}

/// On Wayland it is only known over SceneBrick's own windows; anywhere else it is where it was last.
pub fn cursor_now(app: &AppHandle) -> Option<(i32, i32)> {
    if wayland() {
        return None;
    }
    app.cursor_position().ok().map(|p| (p.x as i32, p.y as i32))
}

/// Nothing to turn off: windows here don't fade by themselves.
pub fn still(_w: &tauri::WebviewWindow) {}

/// A page whose web process ends can't end its capture: `failed` is told, with `m`.
pub fn watch_page(w: &tauri::WebviewWindow, m: usize, failed: fn(&AppHandle, usize, bool)) {
    let app = w.app_handle().clone();
    let _ = w.with_webview(move |v| {
        use webkit2gtk::WebViewExt;
        v.inner().connect_web_process_terminated(move |_, _| {
            let a = app.clone();
            /* not from inside its own event */
            std::thread::spawn(move || failed(&a, m, false));
        });
    });
}

pub fn window_list() -> Vec<WinRect> {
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
            Some(WinRect { x, y, w: ww, h: hh, title, app, pid: w.pid().unwrap_or(0), hwnd: w.id().unwrap_or(0) as isize })
        })
        .collect()
}

/// The version of the package a program came with ("128.0-1"), empty when it came another way.
pub fn app_version(pid: u32) -> String {
    let Ok(exe) = std::fs::read_link(format!("/proc/{pid}/exe")) else { return String::new() };
    let exe = exe.to_string_lossy().to_string();
    if pid == 0 || exe.ends_with("(deleted)") {
        return String::new();
    }
    let from = |e: &str| run("dpkg-query", &["-S", e]).and_then(|o| o.split(':').next().map(str::to_string)).and_then(|p| run("dpkg-query", &["-W", "-f=${Version}", &p]));
    /* /usr/bin and /bin are one place, and the list may know it by the other name */
    from(&exe).or_else(|| exe.strip_prefix("/usr").and_then(from)).or_else(|| run("rpm", &["-qf", "--qf", "%{VERSION}", &exe])).filter(|v| v.len() < 60 && !v.contains(' ')).unwrap_or_default()
}

/// No freeze screen here that would hand the keys over.
pub fn handle(_w: &tauri::WebviewWindow) -> isize {
    0
}

/// Nothing keeps a window out of a picture here: the note goes first.
pub fn before_grab(app: &AppHandle) {
    if app.get_webview_window("note").is_some() {
        crate::note::hide(app);
        std::thread::sleep(std::time::Duration::from_millis(90));
    }
}

/// The yes card is a window of SceneBrick's own here (door.rs).
pub fn card_window() -> bool {
    super::card::up()
}
