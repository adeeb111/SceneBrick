// Desk: a small window for what you are working with now: the newest pictures, ready to drag into another app, and the
// pins. Its key opens it and closes it again; closed, it is gone, so nothing stays running.
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

const SIZE: (f64, f64) = (400.0, 560.0);

/// Made off the main thread: a window can't be made inside a key press on Windows.
pub fn toggle(app: &AppHandle) {
    let a = app.clone();
    std::thread::spawn(move || {
        if let Some(w) = a.get_webview_window("desk") {
            let _ = w.destroy();
        } else {
            open(&a);
        }
    });
}

fn open(app: &AppHandle) {
    let mon = app.primary_monitor().ok().flatten();
    let scale = mon.as_ref().map(|m| m.scale_factor()).unwrap_or(1.0);
    let (sw, sh) = mon.as_ref().map(|m| (m.size().width as f64 / scale, m.size().height as f64 / scale)).unwrap_or((1600.0, 900.0));
    let h = SIZE.1.min(sh - 96.0);
    let _ = WebviewWindowBuilder::new(app, "desk", WebviewUrl::App("index.html?view=desk".into()))
        .title("SceneBrick Desk")
        .inner_size(SIZE.0, h)
        .min_inner_size(300.0, 300.0)
        /* beside the work, above the taskbar */
        .position(sw - SIZE.0 - 16.0, sh - h - 64.0)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(true)
        .build();
}

#[tauri::command(async)]
pub fn desk_open(app: AppHandle) {
    if let Some(w) = app.get_webview_window("desk") {
        let _ = w.set_focus();
    } else {
        open(&app);
    }
}

#[tauri::command(async)]
pub fn desk_close(app: AppHandle) {
    if let Some(w) = app.get_webview_window("desk") {
        let _ = w.destroy();
    }
}

/// Opens an address from a QR code in the person's own browser, after they saw it and pressed Open. Only web addresses.
#[tauri::command(async)]
pub fn open_link(url: String) -> Result<(), String> {
    let url = web(&url)?;
    #[cfg(windows)]
    {
        use windows::core::{w, HSTRING, PCWSTR};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let r = unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
        if r.0 as isize > 32 { Ok(()) } else { Err("The browser could not be opened.".into()) }
    }
    #[cfg(not(windows))]
    crate::library::open_path(std::path::Path::new(url))
}

fn web(url: &str) -> Result<&str, String> {
    let u = url.trim();
    let low = u.to_ascii_lowercase();
    let ok = (low.starts_with("https://") || low.starts_with("http://")) && u.len() <= 2048 && !u.chars().any(|c| c.is_whitespace() || c.is_control() || "\"<>\\^`{|}".contains(c));
    if ok { Ok(u) } else { Err("That is not a web address.".into()) }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_web_addresses_are_opened() {
        assert_eq!(super::web(" https://example.org/a?b=1&c=2 ").unwrap(), "https://example.org/a?b=1&c=2");
        for bad in ["file:///C:/a.exe", "C:\\a.exe", "javascript:alert(1)", "https://a b", "https://a\"b", "ms-settings:", ""] {
            assert!(super::web(bad).is_err(), "{bad}");
        }
    }
}
