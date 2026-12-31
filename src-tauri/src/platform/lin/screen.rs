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
    let edges = Edges::new();
    all.iter()
        .filter(|w| !w.is_minimized().unwrap_or(true))
        .filter_map(|w| {
            let title = w.title().unwrap_or_default();
            let app = w.app_name().unwrap_or_default();
            let (x, y, ww, hh) = (w.x().ok()?, w.y().ok()?, w.width().ok()?, w.height().ok()?);
            if ww < 40 || hh < 30 || own_window(&title) {
                return None;
            }
            let id = w.id().unwrap_or(0);
            let (x, y, ww, hh) = edges.as_ref().and_then(|e| e.around(id)).map_or((x, y, ww, hh), |e| framed((x, y, ww, hh), e));
            Some(WinRect { x, y, w: ww, h: hh, title, app, pid: w.pid().unwrap_or(0), hwnd: id as isize })
        })
        .collect()
}

/// How far a window's frame goes past its inside: left, right, top, bottom. Below 0 where a program draws its own frame with
/// a shadow around it: the shadow is not the window.
fn framed((x, y, w, h): (i32, i32, u32, u32), [l, r, t, b]: [i32; 4]) -> (i32, i32, u32, u32) {
    (x - l, y - t, (w as i32 + l + r).max(1) as u32, (h as i32 + t + b).max(1) as u32)
}

struct Edges {
    c: x11rb::rust_connection::RustConnection,
    frame: u32,
    shadow: u32,
}
impl Edges {
    fn new() -> Option<Self> {
        use x11rb::protocol::xproto::ConnectionExt;
        let (c, _) = x11rb::connect(None).ok()?;
        let name = |n: &[u8]| Some(c.intern_atom(false, n).ok()?.reply().ok()?.atom);
        let (frame, shadow) = (name(b"_NET_FRAME_EXTENTS")?, name(b"_GTK_FRAME_EXTENTS")?);
        Some(Edges { c, frame, shadow })
    }
    fn around(&self, id: u32) -> Option<[i32; 4]> {
        use x11rb::protocol::xproto::{AtomEnum, ConnectionExt};
        let read = |a: u32| {
            let v: Vec<i32> = self.c.get_property(false, id, a, AtomEnum::CARDINAL, 0, 4).ok()?.reply().ok()?.value32()?.map(|n| n.min(400) as i32).collect();
            <[i32; 4]>::try_from(v).ok()
        };
        read(self.shadow).filter(|e| e.iter().any(|n| *n > 0)).map(|e| e.map(|n| -n)).or_else(|| read(self.frame))
    }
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

#[cfg(test)]
mod tests {
    #[test]
    fn a_picked_window_has_its_title_bar_and_no_shadow() {
        assert_eq!(super::framed((101, 120, 784, 544), [1, 1, 20, 5]), (100, 100, 786, 569));
        assert_eq!(super::framed((74, 77, 852, 652), [-26, -26, -23, -29]), (100, 100, 800, 600));
    }
}
