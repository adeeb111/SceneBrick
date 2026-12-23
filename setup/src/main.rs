// SceneBrick's own setup: one small window in our look, in front of the installer it carries. The installer (built by
// `tauri build`) is appended to this exe by `npm run setup:pack` and run silently from here, so everything it does
// stays as tested: per user, no admin, WebView2 offline, Explorer's entries, Print Screen given back on uninstall.
// Plain Win32, so it runs before WebView2 is there. `/S` installs without the window (for scripts).
#![windows_subsystem = "windows"]

use std::cell::RefCell;
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::Controls::{DRAWITEMSTRUCT, ODS_DISABLED, ODS_FOCUS, ODS_NOFOCUSRECT};
use windows_sys::Win32::UI::HiDpi::{AdjustWindowRectExForDpi, GetDpiForSystem, GetDpiForWindow};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::EnableWindow;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

const VERSION: &str = env!("SB_VERSION");
const MAGIC: &[u8; 8] = b"SBSETUP1";
const UNINSTALL: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SceneBrick";
/* the running app's single-instance window */
const RUNNING_CLASS: &str = "io.github.adeeb111.scenebrick-sic";
const PRIMARY: i32 = 1;
const SECONDARY: i32 = 2;
const WM_DONE: u32 = WM_APP + 1;

/* the app's light palette: one accent, the rest greys */
const BG: u32 = rgb(0xff, 0xff, 0xff);
const INK: u32 = rgb(0x1d, 0x20, 0x2b);
const MUTED: u32 = rgb(0x5d, 0x63, 0x73);
const LINE: u32 = rgb(0xc9, 0xce, 0xd8);
const ACCENT: u32 = rgb(0x0b, 0x7a, 0x75);
const ACCENT_OFF: u32 = rgb(0x9c, 0xc9, 0xc6);

const fn rgb(r: u8, g: u8, b: u8) -> u32 {
    r as u32 | (g as u32) << 8 | (b as u32) << 16
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

#[derive(Clone, PartialEq)]
enum Stage {
    Ready,
    Busy,
    Done,
    Failed(String),
}

struct Ui {
    stage: Stage,
    installed: Option<String>,
    dpi: u32,
    title: HFONT,
    body: HFONT,
    small: HFONT,
    icon: HICON,
    primary: HWND,
    secondary: HWND,
}

thread_local! {
    static UI: RefCell<Option<Ui>> = const { RefCell::new(None) };
}

/* Never call a Win32 function that sends a message to this window (SetWindowText, EnableWindow, SetWindowPos …) from
   inside `with`: the buttons are drawn by us, so Windows calls back at once and finds the state in use. */
fn with<R>(f: impl FnOnce(&mut Ui) -> R) -> Option<R> {
    UI.with(|u| u.try_borrow_mut().ok()?.as_mut().map(f))
}

/* ---------- what is installed ---------- */

fn installed_version() -> Option<String> {
    let k = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(UNINSTALL).ok()?;
    k.get_value::<String, _>("DisplayVersion").ok().filter(|v| !v.is_empty())
}

/// "1.2.3" as numbers; what follows ("-beta") is left out.
fn numbers(v: &str) -> [u32; 3] {
    let mut n = v.split(|c: char| !c.is_ascii_digit()).map(|p| p.parse().unwrap_or(0));
    [n.next().unwrap_or(0), n.next().unwrap_or(0), n.next().unwrap_or(0)]
}

/// The version inside a program file; none when it has none.
fn exe_version(exe: &std::path::Path) -> Option<[u32; 3]> {
    use windows_sys::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, VS_FIXEDFILEINFO};
    let path = wide(&exe.to_string_lossy());
    unsafe {
        let n = GetFileVersionInfoSizeW(path.as_ptr(), std::ptr::null_mut());
        /* in 8-byte steps, so the numbers inside are aligned */
        let mut buf = vec![0u64; n as usize / 8 + 1];
        if n == 0 || GetFileVersionInfoW(path.as_ptr(), 0, n, buf.as_mut_ptr().cast()) == 0 {
            return None;
        }
        let (mut at, mut len) = (std::ptr::null_mut(), 0);
        if VerQueryValueW(buf.as_ptr().cast(), wide("\\").as_ptr(), &mut at, &mut len) == 0 || at.is_null() || (len as usize) < std::mem::size_of::<VS_FIXEDFILEINFO>() {
            return None;
        }
        let f = &*(at as *const VS_FIXEDFILEINFO);
        Some([f.dwFileVersionMS >> 16, f.dwFileVersionMS & 0xffff, f.dwFileVersionLS >> 16])
    }
}

fn app_exe() -> PathBuf {
    let from_key = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey(UNINSTALL)
        .and_then(|k| k.get_value::<String, _>("DisplayIcon"))
        .ok()
        .map(|s| PathBuf::from(s.trim_matches('"').split(',').next().unwrap_or("").trim_matches('"')))
        .filter(|p| p.is_file());
    from_key.unwrap_or_else(|| PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_default()).join("SceneBrick").join("scenebrick.exe"))
}

fn app_running() -> bool {
    let class = wide(RUNNING_CLASS);
    !unsafe { FindWindowW(class.as_ptr(), std::ptr::null()) }.is_null()
}

/* ---------- the installer this exe carries ---------- */

/// Where the carried installer starts and how long it is, from the exe's size and its last 16 bytes (the installer's
/// length, then the marker). A setup cut short by a download has no marker at its end.
fn locate(len: u64, tail: &[u8; 16]) -> Result<(u64, u64), String> {
    if len < 16 || &tail[8..] != MAGIC {
        return Err("this setup is incomplete: download it again".into());
    }
    let n = u64::from_le_bytes(tail[..8].try_into().unwrap());
    if n == 0 || n > len - 16 {
        return Err("this setup is damaged: download it again".into());
    }
    Ok((len - 16 - n, n))
}

/// Where the packed part of the file ends. A code signature is added after it, at the very end, and the exe's header
/// says where (the certificate table): then the trailer is just before the signature, not at the end of the file.
fn signed_end(head: &[u8], len: u64) -> u64 {
    let u16_at = |o: usize| head.get(o..o + 2).map(|b| u16::from_le_bytes([b[0], b[1]]));
    let u32_at = |o: usize| head.get(o..o + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    let Some(pe) = u32_at(0x3c).map(|v| v as usize) else { return len };
    if head.get(pe..pe + 4) != Some(b"PE\0\0") {
        return len;
    }
    let opt = pe + 24;
    let dirs = match u16_at(opt) {
        Some(0x20b) => opt + 112,
        Some(0x10b) => opt + 96,
        _ => return len,
    };
    /* the fifth entry: the certificate table, as a place in the file and a size */
    match (u32_at(dirs + 4 * 8), u32_at(dirs + 4 * 8 + 4)) {
        (Some(at), Some(size)) if at > 0 && size > 0 && at as u64 + size as u64 == len => at as u64,
        _ => len,
    }
}

/// The installer appended to this exe, written to a folder of its own under %TEMP%.
fn extract() -> Result<(PathBuf, PathBuf), String> {
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut f = std::fs::File::open(&me).map_err(|e| e.to_string())?;
    let full = f.metadata().map_err(|e| e.to_string())?.len();
    let mut head = vec![0u8; 4096.min(full as usize)];
    f.read_exact(&mut head).map_err(|e| e.to_string())?;
    let len = signed_end(&head, full);
    let mut tail = [0u8; 16];
    if len >= 16 {
        f.seek(SeekFrom::Start(len - 16)).map_err(|e| e.to_string())?;
        f.read_exact(&mut tail).map_err(|e| e.to_string())?;
    }
    let (start, n) = locate(len, &tail)?;
    f.seek(SeekFrom::Start(start)).map_err(|e| e.to_string())?;
    let dir = std::env::temp_dir().join(format!("SceneBrick-setup-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let exe = dir.join("installer.exe");
    match unpack(&mut f.take(n), n, &exe) {
        Ok(()) => Ok((dir, exe)),
        /* a full disk: the half written installer (200 MB) does not stay behind */
        Err(e) => {
            let _ = std::fs::remove_dir_all(&dir);
            Err(e)
        }
    }
}

fn unpack(from: &mut impl Read, n: u64, exe: &std::path::Path) -> Result<(), String> {
    use std::io::Write;
    let mut out = std::io::BufWriter::new(std::fs::File::create(exe).map_err(|e| e.to_string())?);
    let copied = std::io::copy(from, &mut out).map_err(|e| e.to_string())?;
    out.flush().map_err(|e| e.to_string())?;
    if copied != n {
        return Err("this setup is damaged: download it again".into());
    }
    Ok(())
}

/// Runs the carried installer silently and waits for it.
fn install() -> Result<(), String> {
    if app_running() {
        WAS_RUNNING.store(true, SeqCst);
    }
    let (dir, exe) = extract()?;
    let r = std::process::Command::new(&exe).arg("/S").status();
    let _ = std::fs::remove_dir_all(&dir);
    match r {
        Ok(s) if s.success() && app_exe().is_file() => match exe_version(&app_exe()) {
            /* the installer goes on when it could not replace a program in use */
            Some(v) if v != numbers(VERSION) => Err("SceneBrick was in use, so the old version is still there. Close SceneBrick and any AI app that uses it, then try again".into()),
            _ => Ok(()),
        },
        Ok(s) => Err(format!("the installer stopped (code {})", s.code().unwrap_or(-1))),
        Err(e) => Err(e.to_string()),
    }
}

/// The installer closes a running SceneBrick. It then comes back in the tray, or Print Screen would do nothing until the
/// person opens it again.
static WAS_RUNNING: AtomicBool = AtomicBool::new(false);
fn back_to_tray() {
    if WAS_RUNNING.swap(false, SeqCst) && !app_running() && app_exe().is_file() {
        let _ = std::process::Command::new(app_exe()).arg("--tray").spawn();
    }
}

static RESULT: std::sync::Mutex<Option<Result<(), String>>> = std::sync::Mutex::new(None);

/* ---------- the window ---------- */

fn scale(v: i32, dpi: u32) -> i32 {
    v * dpi as i32 / 96
}

unsafe fn font(pt: i32, weight: i32, dpi: u32) -> HFONT {
    let face = wide("Segoe UI");
    CreateFontW(-(pt * dpi as i32 / 72), 0, 0, 0, weight, 0, 0, 0, DEFAULT_CHARSET as u32, OUT_DEFAULT_PRECIS as u32, CLIP_DEFAULT_PRECIS as u32, CLEARTYPE_QUALITY as u32, (DEFAULT_PITCH | FF_DONTCARE) as u32, face.as_ptr())
}

unsafe fn set_fonts(u: &mut Ui) {
    for f in [u.title, u.body, u.small] {
        if !f.is_null() {
            DeleteObject(f);
        }
    }
    u.title = font(20, FW_SEMIBOLD as i32, u.dpi);
    u.body = font(10, FW_NORMAL as i32, u.dpi);
    u.small = font(9, FW_NORMAL as i32, u.dpi);
}

/* client size and button places, in 96-dpi pixels */
const W: i32 = 480;
const H: i32 = 290;

unsafe fn layout() {
    let Some((d, primary, secondary)) = with(|u| (u.dpi, u.primary, u.secondary)) else { return };
    let (bw, sw, bh, y) = (150, 96, 36, H - 28 - 36);
    SetWindowPos(primary, std::ptr::null_mut(), scale(W - 28 - bw, d), scale(y, d), scale(bw, d), scale(bh, d), SWP_NOZORDER);
    SetWindowPos(secondary, std::ptr::null_mut(), scale(W - 28 - bw - 8 - sw, d), scale(y, d), scale(sw, d), scale(bh, d), SWP_NOZORDER);
}

fn message(u: &Ui) -> String {
    match &u.stage {
        Stage::Ready => {
            let mut s = match &u.installed {
                None => "Installs SceneBrick for you only. No admin needed, and nothing goes online.".to_string(),
                Some(v) if v == VERSION => format!("SceneBrick {v} is already installed. Install it again to repair it. Your pictures and settings stay."),
                Some(v) => format!("SceneBrick {v} is installed. This updates it to {VERSION}. Your pictures and settings stay."),
            };
            if app_running() {
                s.push_str("\n\nSceneBrick closes while it installs.");
            }
            s
        }
        Stage::Busy => "Installing… This can take a minute.".into(),
        Stage::Done => "SceneBrick is installed. It is in the Start menu, and in the tray while it runs.".into(),
        Stage::Failed(e) => format!("Setup couldn't finish: {e}. Your pictures were not touched.\n\nTry again, or restart the PC and run setup again."),
    }
}

fn labels(u: &Ui) -> (&'static str, &'static str) {
    match u.stage {
        Stage::Ready | Stage::Busy => (if u.installed.as_deref().is_some_and(|v| v != VERSION) { "Update" } else { "Install" }, "Cancel"),
        Stage::Done => ("Open SceneBrick", "Close"),
        Stage::Failed(_) => ("Try again", "Close"),
    }
}

unsafe fn refresh(hwnd: HWND) {
    let Some((p, s, busy, primary, secondary)) = with(|u| {
        let (p, s) = labels(u);
        (p, s, u.stage == Stage::Busy, u.primary, u.secondary)
    }) else {
        return;
    };
    SetWindowTextW(primary, wide(p).as_ptr());
    SetWindowTextW(secondary, wide(s).as_ptr());
    EnableWindow(primary, (!busy) as i32);
    EnableWindow(secondary, (!busy) as i32);
    InvalidateRect(primary, std::ptr::null(), 1);
    InvalidateRect(secondary, std::ptr::null(), 1);
    if !busy {
        windows_sys::Win32::UI::Input::KeyboardAndMouse::SetFocus(primary);
    }
    InvalidateRect(hwnd, std::ptr::null(), 1);
}

unsafe fn text(dc: HDC, f: HFONT, color: u32, s: &str, r: &mut RECT, flags: u32) {
    SelectObject(dc, f);
    SetTextColor(dc, color);
    let w: Vec<u16> = s.encode_utf16().collect();
    DrawTextW(dc, w.as_ptr(), w.len() as i32, r, flags);
}

unsafe fn paint(hwnd: HWND) {
    let mut ps: PAINTSTRUCT = std::mem::zeroed();
    let dc = BeginPaint(hwnd, &mut ps);
    with(|u| {
        let d = u.dpi;
        let mut all: RECT = std::mem::zeroed();
        GetClientRect(hwnd, &mut all);
        let bg = CreateSolidBrush(BG);
        FillRect(dc, &all, bg);
        DeleteObject(bg);
        SetBkMode(dc, TRANSPARENT as i32);
        DrawIconEx(dc, scale(28, d), scale(28, d), u.icon, scale(56, d), scale(56, d), 0, std::ptr::null_mut(), DI_NORMAL);
        let mut r = RECT { left: scale(100, d), top: scale(30, d), right: scale(W - 28, d), bottom: scale(64, d) };
        text(dc, u.title, INK, "SceneBrick", &mut r, DT_SINGLELINE | DT_NOPREFIX);
        let mut r = RECT { left: scale(100, d), top: scale(64, d), right: scale(W - 28, d), bottom: scale(88, d) };
        text(dc, u.body, MUTED, "Capture. Create. Animate.", &mut r, DT_SINGLELINE | DT_NOPREFIX);
        let mut r = RECT { left: scale(28, d), top: scale(112, d), right: scale(W - 28, d), bottom: scale(H - 76, d) };
        text(dc, u.body, INK, &message(u), &mut r, DT_WORDBREAK | DT_NOPREFIX);
        let mut r = RECT { left: scale(28, d), top: scale(H - 28 - 36, d), right: scale(W - 300, d), bottom: scale(H - 28, d) };
        text(dc, u.small, MUTED, &format!("Version {VERSION}"), &mut r, DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX);
    });
    EndPaint(hwnd, &ps);
}

unsafe fn draw_button(di: &DRAWITEMSTRUCT) {
    with(|u| {
        let d = u.dpi;
        let primary = di.CtlID as i32 == PRIMARY;
        let off = di.itemState & ODS_DISABLED != 0;
        let dc = di.hDC;
        let bg = CreateSolidBrush(BG);
        FillRect(dc, &di.rcItem, bg);
        DeleteObject(bg);
        let (fill, edge, ink) = match (primary, off) {
            (true, false) => (ACCENT, ACCENT, BG),
            (true, true) => (ACCENT_OFF, ACCENT_OFF, BG),
            (false, false) => (BG, LINE, INK),
            (false, true) => (BG, LINE, LINE),
        };
        let brush = CreateSolidBrush(fill);
        let pen = CreatePen(PS_SOLID, scale(1, d).max(1), edge);
        let (ob, op) = (SelectObject(dc, brush), SelectObject(dc, pen));
        let r = di.rcItem;
        RoundRect(dc, r.left, r.top, r.right, r.bottom, scale(10, d), scale(10, d));
        SelectObject(dc, ob);
        SelectObject(dc, op);
        DeleteObject(brush);
        DeleteObject(pen);
        let mut buf = [0u16; 64];
        let n = GetWindowTextW(di.hwndItem, buf.as_mut_ptr(), 64);
        let mut tr = r;
        SetBkMode(dc, TRANSPARENT as i32);
        SelectObject(dc, u.body);
        SetTextColor(dc, ink);
        DrawTextW(dc, buf.as_ptr(), n, &mut tr, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
        if di.itemState & ODS_FOCUS != 0 && di.itemState & ODS_NOFOCUSRECT == 0 {
            let fr = RECT { left: r.left + scale(3, d), top: r.top + scale(3, d), right: r.right - scale(3, d), bottom: r.bottom - scale(3, d) };
            SetTextColor(dc, INK);
            DrawFocusRect(dc, &fr);
        }
    });
}

unsafe fn start(hwnd: HWND) {
    with(|u| u.stage = Stage::Busy);
    refresh(hwnd);
    let h = hwnd as isize;
    std::thread::spawn(move || {
        let r = install();
        *RESULT.lock().unwrap() = Some(r);
        PostMessageW(h as HWND, WM_DONE, 0, 0);
    });
}

unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_PAINT => {
            paint(hwnd);
            0
        }
        WM_ERASEBKGND => 1,
        WM_DRAWITEM => {
            draw_button(&*(lp as *const DRAWITEMSTRUCT));
            1
        }
        WM_COMMAND => {
            let id = (wp & 0xffff) as i32;
            let stage = with(|u| u.stage.clone()).unwrap_or(Stage::Ready);
            if stage == Stage::Busy {
                return 0;
            }
            if id == PRIMARY {
                match stage {
                    Stage::Ready | Stage::Failed(_) => start(hwnd),
                    Stage::Done => {
                        WAS_RUNNING.store(false, SeqCst);
                        let _ = std::process::Command::new(app_exe()).spawn();
                        DestroyWindow(hwnd);
                    }
                    Stage::Busy => {}
                }
            } else if id == SECONDARY {
                DestroyWindow(hwnd);
            }
            0
        }
        WM_DONE => {
            let r = RESULT.lock().unwrap().take().unwrap_or(Err("unknown".into()));
            with(|u| {
                u.stage = match r {
                    Ok(()) => Stage::Done,
                    Err(e) => Stage::Failed(e),
                };
                u.installed = installed_version();
            });
            refresh(hwnd);
            0
        }
        WM_CLOSE => {
            if with(|u| u.stage != Stage::Busy).unwrap_or(true) {
                DestroyWindow(hwnd);
            }
            0
        }
        WM_DPICHANGED => {
            with(|u| {
                u.dpi = (wp & 0xffff) as u32;
                set_fonts(u);
            });
            let r = &*(lp as *const RECT);
            SetWindowPos(hwnd, std::ptr::null_mut(), r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
            layout();
            InvalidateRect(hwnd, std::ptr::null(), 1);
            0
        }
        WM_DESTROY => {
            /* after a failed install too: the installer may have closed SceneBrick before it failed */
            if with(|u| u.stage != Stage::Busy).unwrap_or(false) {
                back_to_tray();
            }
            PostQuitMessage(0);
            0
        }
        _ => DefWindowProcW(hwnd, msg, wp, lp),
    }
}

fn main() {
    /* `/S`: install without the window, for scripts; the exit code is the installer's */
    if std::env::args().skip(1).any(|a| a.eq_ignore_ascii_case("/S")) {
        std::process::exit(match install() {
            Ok(()) => {
                back_to_tray();
                0
            }
            Err(_) => {
                back_to_tray();
                1
            }
        });
    }
    unsafe {
        let inst = GetModuleHandleW(std::ptr::null());
        let icon = LoadImageW(inst, 1 as _, IMAGE_ICON, 256, 256, LR_DEFAULTCOLOR) as HICON;
        let class = wide("SceneBrickSetup");
        let wc = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(proc),
            hInstance: inst,
            hIcon: LoadImageW(inst, 1 as _, IMAGE_ICON, 32, 32, LR_DEFAULTCOLOR) as HICON,
            hIconSm: LoadImageW(inst, 1 as _, IMAGE_ICON, 16, 16, LR_DEFAULTCOLOR) as HICON,
            hCursor: LoadCursorW(std::ptr::null_mut(), IDC_ARROW),
            lpszClassName: class.as_ptr(),
            ..std::mem::zeroed()
        };
        RegisterClassExW(&wc);
        let dpi = GetDpiForSystem();
        let style = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX;
        let mut r = RECT { left: 0, top: 0, right: scale(W, dpi), bottom: scale(H, dpi) };
        AdjustWindowRectExForDpi(&mut r, style, 0, 0, dpi);
        let (w, h) = (r.right - r.left, r.bottom - r.top);
        let mut work: RECT = std::mem::zeroed();
        SystemParametersInfoW(SPI_GETWORKAREA, 0, &mut work as *mut RECT as _, 0);
        let (x, y) = (work.left + (work.right - work.left - w) / 2, work.top + (work.bottom - work.top - h) / 2);
        let title = wide("SceneBrick Setup");
        let hwnd = CreateWindowExW(0, class.as_ptr(), title.as_ptr(), style, x, y, w, h, std::ptr::null_mut(), std::ptr::null_mut(), inst, std::ptr::null());
        let real = GetDpiForWindow(hwnd);
        let button = |id: i32| {
            let b = wide("BUTTON");
            CreateWindowExW(0, b.as_ptr(), wide("").as_ptr(), WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_OWNERDRAW as u32, 0, 0, 10, 10, hwnd, id as _, inst, std::ptr::null())
        };
        let mut ui = Ui {
            stage: Stage::Ready,
            installed: installed_version(),
            dpi: if real == 0 { dpi } else { real },
            title: std::ptr::null_mut(),
            body: std::ptr::null_mut(),
            small: std::ptr::null_mut(),
            icon,
            primary: button(PRIMARY),
            secondary: button(SECONDARY),
        };
        set_fonts(&mut ui);
        UI.with(|u| *u.borrow_mut() = Some(ui));
        layout();
        refresh(hwnd);
        ShowWindow(hwnd, SW_SHOW);
        SetForegroundWindow(hwnd);
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            /* Tab between the buttons, Enter for the main one, Esc for the other */
            if IsDialogMessageW(hwnd, &msg) == 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tail(n: u64) -> [u8; 16] {
        let mut t = [0u8; 16];
        t[..8].copy_from_slice(&n.to_le_bytes());
        t[8..].copy_from_slice(MAGIC);
        t
    }

    #[test]
    fn finds_the_installer_after_the_window() {
        assert_eq!(locate(1000 + 500 + 16, &tail(500)), Ok((1000, 500)));
    }

    /// A PE header with the certificate table at `at`, `size` long.
    fn header(magic: u16, at: u32, size: u32) -> Vec<u8> {
        let mut h = vec![0u8; 1024];
        h[0x3c..0x40].copy_from_slice(&0x80u32.to_le_bytes());
        h[0x80..0x84].copy_from_slice(b"PE\0\0");
        let opt = 0x80 + 24;
        h[opt..opt + 2].copy_from_slice(&magic.to_le_bytes());
        let d = opt + if magic == 0x20b { 112 } else { 96 } + 32;
        h[d..d + 4].copy_from_slice(&at.to_le_bytes());
        h[d + 4..d + 8].copy_from_slice(&size.to_le_bytes());
        h
    }

    #[test]
    fn a_signed_setup_finds_its_installer_before_the_signature() {
        assert_eq!(signed_end(&header(0x20b, 9000, 1000), 10_000), 9000);
        assert_eq!(signed_end(&header(0x10b, 9000, 1000), 10_000), 9000, "32-bit too");
        assert_eq!(signed_end(&header(0x20b, 0, 0), 10_000), 10_000, "not signed");
        assert_eq!(signed_end(&header(0x20b, 5000, 1000), 10_000), 10_000, "a signature not at the end is not trusted");
        assert_eq!(signed_end(&[0u8; 10], 10), 10, "not an exe header");
    }

    #[test]
    fn a_cut_or_damaged_setup_is_refused() {
        assert!(locate(10, &[0; 16]).is_err());
        assert!(locate(5000, &[7; 16]).is_err());
        assert!(locate(100, &tail(500)).is_err());
        assert!(locate(100, &tail(0)).is_err());
    }
}
