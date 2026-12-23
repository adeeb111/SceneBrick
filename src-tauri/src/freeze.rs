// The freeze screen. At the key, a plain Windows window per monitor shows the picture just taken, a few milliseconds
// after it was taken, while the capture overlay (a web page, so slower) gets ready under it. A press here is kept and
// handed to the overlay (see `capture::capture_ready`), so a drag started early still counts. Esc cancels. Each window
// closes once its monitor's overlay shows. Nothing here runs between captures.
use std::sync::Arc;

#[cfg(windows)]
pub use win::{close, close_all, close_to, show};

/// One monitor's picture for the freeze screen: where the monitor is (screen pixels) and its picture (RGBA).
#[cfg_attr(not(windows), allow(dead_code))]
pub struct Pane {
    pub index: usize,
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub iw: u32,
    pub ih: u32,
    /// Shared with the capture, so nothing is copied before the first window shows.
    pub rgba: Arc<Vec<u8>>,
}

/// Red and blue change places, in one pass over whole pixels.
#[cfg_attr(not(windows), allow(dead_code))]
fn to_bgra(rgba: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; rgba.len()];
    for (o, p) in out.as_chunks_mut::<4>().0.iter_mut().zip(rgba.as_chunks::<4>().0) {
        *o = [p[2], p[1], p[0], p[3]];
    }
    out
}

#[cfg(not(windows))]
pub fn show(_app: &tauri::AppHandle, _gen: u32, _panes: Vec<Pane>) {}
#[cfg(not(windows))]
pub fn close(_index: usize, _gen: u32) {}
#[cfg(not(windows))]
pub fn close_to(_index: usize, _gen: u32, _keys_to: isize) {}
#[cfg(not(windows))]
pub fn close_all() {}

#[cfg(windows)]
mod win {
    use super::Pane;
    use std::cell::RefCell;
    use std::ffi::c_void;
    use std::sync::{Mutex, Once, OnceLock};
    use tauri::AppHandle;
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, POINT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        BeginPaint, EndPaint, StretchDIBits, UpdateWindow, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, PAINTSTRUCT, SRCCOPY,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture, VK_ESCAPE};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetCursorPos, GetForegroundWindow, GetMessageW, LoadCursorW, PostMessageW,
        PostQuitMessage, RegisterClassExW, SetForegroundWindow, ShowWindow, TranslateMessage, CS_HREDRAW, CS_VREDRAW,
        IDC_CROSS, MSG, SW_SHOW, WM_CLOSE, WM_DESTROY, WM_ERASEBKGND, WM_KEYDOWN, WM_LBUTTONDOWN, WM_LBUTTONUP,
        WM_PAINT, WNDCLASSEXW, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
    };

    fn class() -> PCWSTR {
        w!("SceneBrickFreeze")
    }

    /// Which capture the open windows belong to (its number in capture.rs, 0 none), the windows (monitor, handle as a number: a handle can't cross
    /// threads) and the monitors already told to close (an overlay can be ready before its window exists).
    struct Book {
        gen: u32,
        open: Vec<(usize, isize)>,
        done: Vec<usize>,
    }
    static BOOK: Mutex<Book> = Mutex::new(Book { gen: 0, open: Vec::new(), done: Vec::new() });
    static APP: OnceLock<AppHandle> = OnceLock::new();
    static CLASS_ONCE: Once = Once::new();
    thread_local! {
        /* the pictures, kept on the thread that owns the windows (window handle as a number, picture in BGRA) */
        static PICS: RefCell<Vec<(isize, Pane, Vec<u8>)>> = const { RefCell::new(Vec::new()) };
    }

    /// `keys_to`: the window that gets the keys if this one has them as it closes (0: none).
    fn post_close(h: isize, keys_to: isize) {
        unsafe {
            let _ = PostMessageW(Some(HWND(h as *mut c_void)), WM_CLOSE, WPARAM(keys_to as usize), LPARAM(0));
        }
    }

    /// Shows the pictures of capture `gen`, one window per monitor, on a thread of their own.
    pub fn show(app: &AppHandle, gen: u32, panes: Vec<Pane>) {
        let _ = APP.set(app.clone());
        {
            let mut b = BOOK.lock().unwrap();
            b.gen = gen;
            b.done.clear();
            for (_, h) in b.open.drain(..) {
                post_close(h, 0);
            }
        }
        std::thread::spawn(move || run(gen, panes));
    }

    /// Closes one monitor's window: its overlay is showing. Said a moment late, it must not close a newer capture's.
    pub fn close(index: usize, gen: u32) {
        close_to(index, gen, 0);
    }

    /// As `close`, and if this window has the keys it hands them to `keys_to` (the overlay): Windows lets the window in
    /// front give them on, where the overlay asking for them itself can be refused.
    pub fn close_to(index: usize, gen: u32, keys_to: isize) {
        let mut b = BOOK.lock().unwrap();
        if b.gen != gen {
            return;
        }
        b.done.push(index);
        b.open.retain(|&(i, h)| {
            if i == index {
                post_close(h, keys_to);
            }
            i != index
        });
    }

    /// Closes every window: the capture ended (or failed).
    pub fn close_all() {
        let mut b = BOOK.lock().unwrap();
        b.gen = 0;
        for (_, h) in b.open.drain(..) {
            post_close(h, 0);
        }
    }

    fn run(gen: u32, panes: Vec<Pane>) {
        let inst: HINSTANCE = unsafe { GetModuleHandleW(PCWSTR::null()) }.map(HINSTANCE::from).unwrap_or_default();
        CLASS_ONCE.call_once(|| unsafe {
            let class = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                style: CS_HREDRAW | CS_VREDRAW,
                lpfnWndProc: Some(proc_),
                hInstance: inst,
                hCursor: LoadCursorW(None, IDC_CROSS).unwrap_or_default(),
                lpszClassName: class(),
                ..Default::default()
            };
            RegisterClassExW(&class);
        });
        /* the one under the mouse comes to the front: its overlay is the one given the keys as it closes (`close_to`) */
        let mut at = POINT::default();
        let _ = unsafe { GetCursorPos(&mut at) };
        let inside = |p: &Pane| at.x >= p.x && at.y >= p.y && at.x < p.x + p.w as i32 && at.y < p.y + p.h as i32;
        let front = panes.iter().find(|p| inside(p)).or(panes.first()).map(|p| p.index);
        for mut pane in panes {
            if BOOK.lock().map(|b| b.gen != gen || b.done.contains(&pane.index)).unwrap_or(true) {
                continue;
            }
            /* Windows draws BGRA */
            let bgra: Vec<u8> = super::to_bgra(&std::mem::take(&mut pane.rgba));
            let (x, y, w, h, index) = (pane.x, pane.y, pane.w as i32, pane.h as i32, pane.index);
            let Ok(hwnd) = (unsafe {
                CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, class(), PCWSTR::null(), WS_POPUP, x, y, w, h, None, None, Some(inst), None)
            }) else {
                continue;
            };
            let key = hwnd.0 as isize;
            PICS.with(|p| p.borrow_mut().push((key, pane, bgra)));
            /* told to close while it was being made: never shown */
            let keep = {
                let mut b = BOOK.lock().unwrap();
                let keep = b.gen == gen && !b.done.contains(&index);
                if keep {
                    b.open.push((index, key));
                }
                keep
            };
            if !keep {
                let _ = unsafe { DestroyWindow(hwnd) };
                continue;
            }
            unsafe {
                let _ = ShowWindow(hwnd, SW_SHOW);
                /* painted now, not after the other monitors' pictures are ready */
                let _ = UpdateWindow(hwnd);
                if Some(index) == front {
                    /* for Esc; the key press gave SceneBrick the right to come to the front */
                    let _ = SetForegroundWindow(hwnd);
                }
            }
        }
        if PICS.with(|p| p.borrow().is_empty()) {
            return;
        }
        let mut msg = MSG::default();
        while unsafe { GetMessageW(&mut msg, None, 0, 0) }.0 > 0 {
            unsafe {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }

    /// A point in the window (low and high words of the message), in that monitor's picture pixels.
    fn point(hwnd: HWND, lp: LPARAM) -> Option<(usize, i32, i32)> {
        let x = (lp.0 & 0xFFFF) as u16 as i16 as i32;
        let y = ((lp.0 >> 16) & 0xFFFF) as u16 as i16 as i32;
        PICS.with(|p| {
            p.borrow().iter().find(|e| e.0 == hwnd.0 as isize).map(|(_, pane, _)| {
                let kx = pane.iw as f32 / pane.w.max(1) as f32;
                let ky = pane.ih as f32 / pane.h.max(1) as f32;
                (pane.index, (x as f32 * kx) as i32, (y as f32 * ky) as i32)
            })
        })
    }

    unsafe extern "system" fn proc_(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        match msg {
            WM_PAINT => {
                let mut ps = PAINTSTRUCT::default();
                let hdc = unsafe { BeginPaint(hwnd, &mut ps) };
                PICS.with(|p| {
                    if let Some((_, pane, bgra)) = p.borrow().iter().find(|e| e.0 == hwnd.0 as isize) {
                        let bmi = BITMAPINFO {
                            bmiHeader: BITMAPINFOHEADER {
                                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                                biWidth: pane.iw as i32,
                                /* negative: rows run top to bottom */
                                biHeight: -(pane.ih as i32),
                                biPlanes: 1,
                                biBitCount: 32,
                                biCompression: BI_RGB.0,
                                ..Default::default()
                            },
                            ..Default::default()
                        };
                        unsafe {
                            StretchDIBits(
                                hdc,
                                0,
                                0,
                                pane.w as i32,
                                pane.h as i32,
                                0,
                                0,
                                pane.iw as i32,
                                pane.ih as i32,
                                Some(bgra.as_ptr() as *const c_void),
                                &bmi,
                                DIB_RGB_COLORS,
                                SRCCOPY,
                            );
                        }
                    }
                });
                let _ = unsafe { EndPaint(hwnd, &ps) };
                LRESULT(0)
            }
            /* the picture covers the whole window: no background first, so no flash */
            WM_ERASEBKGND => LRESULT(1),
            WM_LBUTTONDOWN => {
                unsafe { SetCapture(hwnd) };
                if let (Some(app), Some((m, x, y))) = (APP.get(), point(hwnd, lp)) {
                    crate::capture::freeze_press(app, m, x, y);
                }
                LRESULT(0)
            }
            WM_LBUTTONUP => {
                let _ = unsafe { ReleaseCapture() };
                if let (Some(app), Some((_, x, y))) = (APP.get(), point(hwnd, lp)) {
                    crate::capture::freeze_release(app, x, y);
                }
                LRESULT(0)
            }
            WM_KEYDOWN if wp.0 == VK_ESCAPE.0 as usize => {
                if let Some(app) = APP.get() {
                    let a = app.clone();
                    /* not on this thread: ending the capture closes these windows */
                    std::thread::spawn(move || crate::capture::cancel(&a));
                }
                LRESULT(0)
            }
            WM_CLOSE => {
                let to = wp.0 as isize;
                if to != 0 && unsafe { GetForegroundWindow() } == hwnd {
                    let _ = unsafe { SetForegroundWindow(HWND(to as *mut c_void)) };
                }
                let _ = unsafe { DestroyWindow(hwnd) };
                LRESULT(0)
            }
            WM_DESTROY => {
                let empty = PICS.with(|p| {
                    let mut p = p.borrow_mut();
                    p.retain(|e| e.0 != hwnd.0 as isize);
                    p.is_empty()
                });
                if empty {
                    unsafe { PostQuitMessage(0) };
                }
                LRESULT(0)
            }
            _ => unsafe { DefWindowProcW(hwnd, msg, wp, lp) },
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn red_and_blue_change_places_and_nothing_else() {
        assert_eq!(super::to_bgra(&[1, 2, 3, 4, 5, 6, 7, 8]), [3, 2, 1, 4, 7, 6, 5, 8]);
    }
}
