// The capture screen on Windows: its keys, its memory, the picture handed to its page, the mouse, and the windows that can
// be picked.
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

use crate::capture::{label, own_window, FrameInfo, WinRect};

/// The keys go into the page, not only to its window. Shown again right after Esc, the window was in front and still the
/// page had no keys until it was clicked: Windows gives them to the window, and WebView2 keeps them outside its page.
pub fn keys_to_page(w: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC;
    let _ = w.with_webview(|v| unsafe {
        let _ = v.controller().MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    });
}

/// Between captures the hidden pages give back what memory they can, and take it again at the key.
pub fn ease(app: &AppHandle, rest: bool) {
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

/// Tells a waiting overlay to start, with its picture in memory both sides can read: through the normal way 8 MB took
/// longer than everything else together. Where that is not possible the page asks for the picture itself.
pub fn give(app: &AppHandle, info: FrameInfo, rgba: Arc<Vec<u8>>) {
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

/// Where the mouse is, asked from Windows itself: through the app it would wait for the main thread, which can be busy
/// for seconds just after SceneBrick starts.
pub fn cursor_now(_app: &AppHandle) -> Option<(i32, i32)> {
    let mut p = windows::Win32::Foundation::POINT::default();
    unsafe { windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut p) }.ok()?;
    Some((p.x, p.y))
}

/// Windows fades and shrinks a window as it goes. The next capture, taken a moment later, would hold that: a small faint
/// copy of the screen.
pub fn still(w: &tauri::WebviewWindow) {
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED};
    let on = windows::core::BOOL::from(true);
    if let Ok(h) = w.hwnd() {
        let _ = unsafe { DwmSetWindowAttribute(windows::Win32::Foundation::HWND(h.0), DWMWA_TRANSITIONS_FORCEDISABLED, &on as *const _ as *const std::ffi::c_void, 4) };
    }
}

/// A capture page whose browser dies or hangs can't end its capture: nothing would answer Esc or the key. `failed` is
/// told, with `m` and whether it only hangs. Live Draw's windows are watched the same way.
pub fn watch_page(w: &tauri::WebviewWindow, m: usize, failed: fn(&AppHandle, usize, bool)) {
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

/// Windows that can be picked, front to back (screen pixels, the window as drawn, title bar included). Only calls that
/// never wait on the window's app: a hung app can't hold up the capture.
pub fn window_list() -> Vec<WinRect> {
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
fn exe_name(pid: u32) -> String {
    std::path::Path::new(&exe_path(pid)).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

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
pub fn app_version(pid: u32) -> String {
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

/// A window's handle, for the freeze screen to give the keys to.
pub fn handle(w: &tauri::WebviewWindow) -> isize {
    w.hwnd().map_or(0, |h| h.0 as isize)
}

/// Windows leaves SceneBrick's own notes out of a picture by itself (`content_protected`).
pub fn before_grab(_app: &AppHandle) {}

/// Whether AppDoor's yes card is up.
pub fn card_window() -> bool {
    use windows::{core::{w, PCWSTR}, Win32::UI::WindowsAndMessaging::FindWindowW};
    unsafe { FindWindowW(w!("AppDoorYesCard"), PCWSTR::null()) }.is_ok_and(|h| !h.is_invalid())
}
