// Live pins: part of another window, shown in a small one that stays on top and keeps up with it. Windows itself draws
// it (a DWM thumbnail), so nothing is captured, kept or read here, and it costs next to nothing. The teal edge says it is
// live. Drag to move, scroll to resize, Ctrl+scroll to fade, double-click or Esc to close. It closes when its window does;
// while that window is minimized, Windows usually stops updating it.
#[cfg(windows)]
pub use win::{close, list, start};

/// The part of a window's inside a region covers: both in screen pixels, the answer from the inside's own corner.
#[cfg_attr(not(windows), allow(dead_code))]
fn inside(region: (i32, i32, i32, i32), client: (i32, i32, i32, i32)) -> Option<(i32, i32, i32, i32)> {
    let (l, t) = ((region.0 - client.0).max(0), (region.1 - client.1).max(0));
    let (r, b) = ((region.0 + region.2 - client.0).min(client.2), (region.1 + region.3 - client.1).min(client.3));
    (r - l >= 16 && b - t >= 16).then_some((l, t, r, b))
}

#[cfg(not(windows))]
pub fn start(_app: &tauri::AppHandle, _hwnd: isize, _region: (i32, i32, i32, i32), _name: String) -> Result<(), String> {
    let _ = inside;
    Err("Live pins need Windows.".into())
}
#[cfg(not(windows))]
pub fn close(_id: u32) {}
#[cfg(not(windows))]
pub fn list() -> Vec<(u32, String)> {
    vec![]
}

#[cfg(windows)]
mod win {
    use std::cell::RefCell;
    use std::ffi::c_void;
    use std::sync::{Mutex, Once};
    use tauri::AppHandle;
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows::Win32::Graphics::Dwm::{
        DwmRegisterThumbnail, DwmUnregisterThumbnail, DwmUpdateThumbnailProperties, DWM_THUMBNAIL_PROPERTIES, DWM_TNP_OPACITY, DWM_TNP_RECTDESTINATION,
        DWM_TNP_RECTSOURCE, DWM_TNP_SOURCECLIENTAREAONLY, DWM_TNP_VISIBLE,
    };
    use windows::Win32::Graphics::Gdi::{ClientToScreen, CreateSolidBrush};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::KeyboardAndMouse::VK_ESCAPE;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetClientRect, GetMessageW, IsWindow, LoadCursorW, PostMessageW, PostQuitMessage,
        RegisterClassExW, SetLayeredWindowAttributes, SetTimer, SetWindowPos, ShowWindow, TranslateMessage, CS_DBLCLKS, HTCAPTION, IDC_SIZEALL, LWA_ALPHA, MSG, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOZORDER, SW_SHOWNOACTIVATE, WM_CLOSE, WM_DESTROY, WM_KEYDOWN, WM_MOUSEWHEEL, WM_NCHITTEST, WM_NCLBUTTONDBLCLK, WM_SIZE, WM_TIMER,
        WNDCLASSEXW, WS_EX_LAYERED, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
    };

    /// The most at once: each one keeps Windows drawing.
    const MOST: usize = 6;
    const EDGE: i32 = 2;
    /// Its number, its window (a handle can't cross threads, so as a number), and what it shows.
    static LIVE: Mutex<Vec<(u32, isize, String)>> = Mutex::new(Vec::new());
    static CLASS_ONCE: Once = Once::new();

    struct View {
        id: u32,
        app: AppHandle,
        source: HWND,
        thumb: isize,
        part: RECT,
        opacity: u8,
    }
    thread_local! {
        /* one live pin a thread */
        static VIEW: RefCell<Option<View>> = const { RefCell::new(None) };
    }

    fn all() -> std::sync::MutexGuard<'static, Vec<(u32, isize, String)>> {
        LIVE.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn list() -> Vec<(u32, String)> {
        all().iter().map(|l| (l.0, l.2.clone())).collect()
    }

    pub fn close(id: u32) {
        for l in all().iter().filter(|l| l.0 == id) {
            let _ = unsafe { PostMessageW(Some(HWND(l.1 as *mut c_void)), WM_CLOSE, WPARAM(0), LPARAM(0)) };
        }
    }

    /// `region`: x, y, width and height on the screen.
    pub fn start(app: &AppHandle, hwnd: isize, region: (i32, i32, i32, i32), name: String) -> Result<(), String> {
        let source = HWND(hwnd as *mut c_void);
        if hwnd == 0 || !unsafe { IsWindow(Some(source)) }.as_bool() {
            return Err("Pick a part of one window for a live pin.".into());
        }
        if all().len() >= MOST {
            return Err(format!("{MOST} live pins at most. Close one first."));
        }
        let (mut at, mut c) = (POINT::default(), RECT::default());
        unsafe {
            let _ = ClientToScreen(source, &mut at);
            let _ = GetClientRect(source, &mut c);
        }
        let Some((l, t, r, b)) = super::inside(region, (at.x, at.y, c.right, c.bottom)) else {
            return Err("Pick a part inside the window, below its title bar.".into());
        };
        let part = RECT { left: l, top: t, right: r, bottom: b };
        let app = app.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || run(app, hwnd, part, (at.x + l, at.y + t), name, tx));
        rx.recv().unwrap_or_else(|_| Err("The live pin could not be made.".into()))
    }

    fn run(app: AppHandle, source: isize, part: RECT, at: (i32, i32), name: String, tx: std::sync::mpsc::Sender<Result<(), String>>) {
        let inst: HINSTANCE = unsafe { GetModuleHandleW(PCWSTR::null()) }.map(HINSTANCE::from).unwrap_or_default();
        CLASS_ONCE.call_once(|| unsafe {
            let class = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                style: CS_DBLCLKS,
                lpfnWndProc: Some(proc_),
                hInstance: inst,
                hCursor: LoadCursorW(None, IDC_SIZEALL).unwrap_or_default(),
                /* teal, as blue-green-red */
                hbrBackground: CreateSolidBrush(COLORREF(0x0075_7A0B)),
                lpszClassName: w!("SceneBrickLive"),
                ..Default::default()
            };
            RegisterClassExW(&class);
        });
        let (w, h) = (part.right - part.left + 2 * EDGE, part.bottom - part.top + 2 * EDGE);
        let source = HWND(source as *mut c_void);
        let made = unsafe {
            CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED, w!("SceneBrickLive"), w!("SceneBrick live pin"), WS_POPUP, at.0 + 24, at.1 + 24, w, h, None, None, Some(inst), None)
        };
        let Ok(hwnd) = made else {
            let _ = tx.send(Err("The live pin could not be made.".into()));
            return;
        };
        let thumb = match unsafe { DwmRegisterThumbnail(hwnd, source) } {
            Ok(t) => t,
            Err(e) => {
                let _ = unsafe { DestroyWindow(hwnd) };
                let _ = tx.send(Err(format!("Windows can't show that window live: {}", e.message())));
                return;
            }
        };
        let id = crate::pins::next_id();
        VIEW.with(|v| *v.borrow_mut() = Some(View { id, app: app.clone(), source, thumb, part, opacity: 255 }));
        all().push((id, hwnd.0 as isize, name));
        fit(hwnd);
        unsafe {
            /* a layered window shows nothing until it is told how solid it is */
            let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA);
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            /* the window it shows can be closed at any time */
            SetTimer(Some(hwnd), 1, 2000, None);
        }
        let _ = tx.send(Ok(()));
        crate::pins::changed(&app);
        let mut msg = MSG::default();
        while unsafe { GetMessageW(&mut msg, None, 0, 0) }.0 > 0 {
            unsafe {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }

    /// Lays the picture inside the teal edge, at the size the window is now.
    fn fit(hwnd: HWND) {
        VIEW.with(|v| {
            let v = v.borrow();
            let Some(v) = v.as_ref() else { return };
            let mut c = RECT::default();
            let _ = unsafe { GetClientRect(hwnd, &mut c) };
            let p = DWM_THUMBNAIL_PROPERTIES {
                dwFlags: DWM_TNP_RECTDESTINATION | DWM_TNP_RECTSOURCE | DWM_TNP_OPACITY | DWM_TNP_VISIBLE | DWM_TNP_SOURCECLIENTAREAONLY,
                rcDestination: RECT { left: EDGE, top: EDGE, right: c.right - EDGE, bottom: c.bottom - EDGE },
                rcSource: v.part,
                opacity: 255,
                fVisible: true.into(),
                fSourceClientAreaOnly: true.into(),
            };
            let _ = unsafe { DwmUpdateThumbnailProperties(v.thumb, &p) };
        });
    }

    unsafe extern "system" fn proc_(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        match msg {
            /* all of it is a handle to move it by */
            WM_NCHITTEST => LRESULT(HTCAPTION as isize),
            WM_NCLBUTTONDBLCLK | WM_CLOSE => {
                let _ = unsafe { DestroyWindow(hwnd) };
                LRESULT(0)
            }
            WM_KEYDOWN if wp.0 == VK_ESCAPE.0 as usize => {
                let _ = unsafe { DestroyWindow(hwnd) };
                LRESULT(0)
            }
            WM_SIZE => {
                fit(hwnd);
                LRESULT(0)
            }
            WM_MOUSEWHEEL => {
                /* one notch of a wheel is 120; a touchpad sends many small parts of one */
                let turn = f32::from((wp.0 >> 16) as u16 as i16) / 120.0;
                /* the low word says which keys are held: 8 is Ctrl */
                if wp.0 & 8 != 0 {
                    /* the whole window fades, so what is under it shows, not its own teal */
                    let to = VIEW.with(|v| {
                        v.borrow_mut().as_mut().map(|v| {
                            v.opacity = (f32::from(v.opacity) + 25.0 * turn).round().clamp(60.0, 255.0) as u8;
                            v.opacity
                        })
                    });
                    if let Some(a) = to {
                        let _ = unsafe { SetLayeredWindowAttributes(hwnd, COLORREF(0), a, LWA_ALPHA) };
                    }
                    return LRESULT(0);
                }
                let size = VIEW.with(|v| v.borrow().as_ref().map(|v| (v.part.right - v.part.left, v.part.bottom - v.part.top)));
                let mut c = RECT::default();
                let _ = unsafe { GetClientRect(hwnd, &mut c) };
                if let Some((sw, sh)) = size {
                    let w = ((c.right - 2 * EDGE) as f32 * 1.1f32.powf(turn)).clamp(80.0, 3000.0);
                    let h = (w * sh as f32 / sw as f32).max(8.0);
                    let _ = unsafe { SetWindowPos(hwnd, None, 0, 0, w as i32 + 2 * EDGE, h as i32 + 2 * EDGE, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE) };
                }
                LRESULT(0)
            }
            WM_TIMER => {
                let gone = VIEW.with(|v| v.borrow().as_ref().is_some_and(|v| !unsafe { IsWindow(Some(v.source)) }.as_bool()));
                if gone {
                    let _ = unsafe { DestroyWindow(hwnd) };
                }
                LRESULT(0)
            }
            WM_DESTROY => {
                if let Some(v) = VIEW.with(|v| v.borrow_mut().take()) {
                    let _ = unsafe { DwmUnregisterThumbnail(v.thumb) };
                    all().retain(|l| l.0 != v.id);
                    crate::pins::changed(&v.app);
                }
                unsafe { PostQuitMessage(0) };
                LRESULT(0)
            }
            _ => unsafe { DefWindowProcW(hwnd, msg, wp, lp) },
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_live_pin_shows_only_the_inside_of_its_window() {
        /* the window's inside starts at 100, 80 and is 800 by 600 */
        let c = (100, 80, 800, 600);
        assert_eq!(super::inside((150, 100, 200, 50), c), Some((50, 20, 250, 70)));
        assert_eq!(super::inside((90, 40, 200, 100), c), Some((0, 0, 190, 60)), "its title bar is left out");
        assert_eq!(super::inside((850, 640, 300, 300), c), Some((750, 560, 800, 600)));
        assert_eq!(super::inside((100, 40, 200, 40), c), None, "only the title bar");
    }
}
