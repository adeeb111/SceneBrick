// Live Draw's windows on Windows: on top, clicked through or not, and who gets the keyboard back.
use crate::livedraw::How;
use std::sync::atomic::Ordering;
use tauri::{Manager, WebviewWindow};

/// The window that had the keyboard before drawing took it.
static FRONT: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

pub fn show_live(w: &WebviewWindow, how: How) {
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

/// Live Draw closed: nobody waits for the keyboard any more.
pub fn forget_front() {
    FRONT.store(0, Ordering::SeqCst);
}
