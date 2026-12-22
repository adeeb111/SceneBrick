//! The card's own window on Windows (consent.rs): a top-level window of the core, painted with GDI on the asking thread, per-monitor DPI-aware,
//! in the system's light or dark (or the app's choice), with high contrast honoured. Nothing on it is markup: every text is drawn with no
//! prefix or format processing except the core's own button names. Screen readers get the whole card through MSAA (WM_GETOBJECT): a dialog
//! whose children are each text, the bands, the facts, who asks, the time left and the buttons, Don't allow marked default. A screen reader's
//! own "press" works on Don't allow and on the details, never on Allow: software can't be told from a person there, so Allow takes a key or a click.
use super::{allowed, on_key, press_counts, Act, Brand, Button, Card, End, Glyph, Icon, Key, Theme, FIRST_FOCUS};
use std::cell::{Cell, RefCell};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicU32, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use windows::core::{implement, w, Interface, BSTR, HRESULT, HSTRING, VARIANT};
use windows::Foundation::IAsyncOperation;
use windows::Security::Credentials::UI::{UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability};
use windows::Win32::Foundation::{BOOL, COLORREF, DISP_E_MEMBERNOTFOUND, E_ACCESSDENIED, E_NOTIMPL, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, S_FALSE, WPARAM};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, IDispatch, IDispatch_Impl, ITypeInfo, COINIT_APARTMENTTHREADED, DISPATCH_FLAGS, DISPPARAMS, EXCEPINFO};
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::{GetModuleFileNameW, GetModuleHandleW};
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::System::WinRT::IUserConsentVerifierInterop;
use windows::Win32::UI::Accessibility::{CreateStdAccessibleObject, IAccessible, IAccessible_Impl, LresultFromObject, NotifyWinEvent, HCF_HIGHCONTRASTON, HIGHCONTRASTW, NAVDIR_DOWN, NAVDIR_FIRSTCHILD, NAVDIR_LASTCHILD, NAVDIR_NEXT, NAVDIR_PREVIOUS, NAVDIR_UP, ROLE_SYSTEM_DIALOG, ROLE_SYSTEM_PUSHBUTTON, ROLE_SYSTEM_STATICTEXT, ROLE_SYSTEM_TEXT};
use windows::Win32::UI::HiDpi::{AdjustWindowRectExForDpi, GetDpiForMonitor, GetDpiForWindow, SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, ReleaseCapture, SetCapture, TrackMouseEvent, TME_LEAVE, TRACKMOUSEEVENT, VIRTUAL_KEY, VK_DOWN, VK_ESCAPE, VK_NEXT, VK_PRIOR, VK_RETURN, VK_SHIFT, VK_SPACE, VK_TAB, VK_UP};
use windows::Win32::UI::Input::{GetCurrentInputMessageSource, IMO_HARDWARE, INPUT_MESSAGE_SOURCE};
use windows::Win32::UI::WindowsAndMessaging::*;

/* the thread whose card is on the screen; 0 for none */
static CARD: AtomicU32 = AtomicU32::new(0);
thread_local! {
    static ST: RefCell<Option<S>> = const { RefCell::new(None) };
    static BROKE: Cell<bool> = const { Cell::new(false) };
}

pub fn card(c: &Card, brand: &Brand, until: Instant, open: bool, contrast: bool) -> bool {
    CARD.store(unsafe { GetCurrentThreadId() }, SeqCst);
    BROKE.with(|b| b.set(false));
    let r = catch_unwind(AssertUnwindSafe(|| unsafe { run(c, brand, until, open, contrast) }));
    ST.with(|s| { if let Ok(mut s) = s.try_borrow_mut() { *s = None; } });
    let yes = match r {
        Ok(Ok(e)) => allowed(e),
        /* (the card's own window could not be made: the answer is no. Windows' message box was asked here once, but any program on the
           desktop can press its Yes; the card guards against that, a message box can't) */
        Ok(Err(())) => false,
        Err(_) => false,
    };
    CARD.store(0, SeqCst);
    yes
}
unsafe extern "system" fn say_no(w: HWND, _: LPARAM) -> BOOL { let _ = PostMessageW(w, WM_COMMAND, WPARAM(IDNO.0 as usize), LPARAM(0)); BOOL(1) }
pub fn dismiss() { let t = CARD.load(SeqCst); if t != 0 { let _ = unsafe { EnumThreadWindows(t, Some(say_no), LPARAM(0)) }; } }
pub fn hello(message: &str) -> bool {
    let ready = UserConsentVerifier::CheckAvailabilityAsync().and_then(|o| o.get());
    if !matches!(ready, Ok(UserConsentVerifierAvailability::Available)) { return false; }
    let Ok(f) = windows::core::factory::<UserConsentVerifier, IUserConsentVerifierInterop>() else { return false };
    let op: windows::core::Result<IAsyncOperation<UserConsentVerificationResult>> = unsafe { f.RequestVerificationForWindowAsync(GetForegroundWindow(), &HSTRING::from(message)) };
    matches!(op.and_then(|o| o.get()), Ok(UserConsentVerificationResult::Verified))
}

const STYLE: WINDOW_STYLE = WINDOW_STYLE(WS_POPUP.0 | WS_CAPTION.0 | WS_SYSMENU.0);
const EXSTYLE: WINDOW_EX_STYLE = WINDOW_EX_STYLE(WS_EX_TOPMOST.0 | WS_EX_DLGMODALFRAME.0 | WS_EX_APPWINDOW.0);
const WIDTH: i32 = 480;
const TICK: usize = 1;
const WM_MOUSELEAVE: u32 = 0x02A3;
/* asked by a screen reader's press, posted to the card: open or close the details; Don't allow */
const WM_TOGGLE: u32 = WM_APP + 1;
const WM_DENY: u32 = WM_APP + 2;
const FOCUSABLE: u32 = 0x0010_0000;

#[derive(Clone, Copy)]
struct Pal { bg: u32, foot: u32, text: u32, sub: u32, line: u32, accent: u32, on_accent: u32, btn: u32, btn_text: u32, btn_line: u32, warn_bg: u32, warn_mark: u32, tint_bg: u32, pane: u32, hc: bool, dark: bool }
struct Fonts { name: HFONT, sub: HFONT, head: HFONT, body: HFONT, strong: HFONT, small: HFONT, link: HFONT, btn: HFONT, glyph: HFONT, glyph_s: HFONT, mono: HFONT, glyphs: bool }
impl Drop for Fonts {
    fn drop(&mut self) {
        for f in [self.name, self.sub, self.head, self.body, self.strong, self.small, self.link, self.btn, self.glyph, self.glyph_s, self.mono] { unsafe { let _ = DeleteObject(f); } }
    }
}
#[derive(Clone, Copy, Default)]
struct L { w: i32, h: i32, details: RECT, allow: RECT, deny: RECT, timer: RECT, pane: RECT, pane_total: i32 }
/// One thing on the card, as a screen reader is told of it.
#[derive(Clone, Default)]
struct Item { role: u32, name: String, value: String, rect: RECT, button: Option<Button>, timer: bool }
/// What the screen reader's object reads: kept by the card, read on the card's own thread.
#[derive(Default)]
struct Snap { title: String, summary: String, items: Vec<Item>, focus: Option<Button>, open: bool, strong: bool }
struct S { snap: Arc<Mutex<Snap>>, acc: Option<IAccessible>, contrast: bool, card: Card, brand: Brand, pal: Pal, dpi: u32, fonts: Option<Fonts>, icon: HICON, focus: Button, hover: Option<Button>, down: Option<Button>, open: bool, scroll: i32, shown: Instant, until: Instant, end: Option<End>, l: L, left: u64 }
impl Drop for S { fn drop(&mut self) { if !self.icon.is_invalid() { unsafe { let _ = DestroyIcon(self.icon); } } } }

fn cr(x: u32) -> COLORREF { COLORREF(((x & 0xFF) << 16) | (x & 0xFF00) | ((x >> 16) & 0xFF)) }
fn from_cr(c: u32) -> u32 { ((c & 0xFF) << 16) | (c & 0xFF00) | ((c >> 16) & 0xFF) }
fn lum(x: u32) -> f64 {
    let ch = |v: u32| { let c = v as f64 / 255.0; if c <= 0.03928 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) } };
    0.2126 * ch((x >> 16) & 0xFF) + 0.7152 * ch((x >> 8) & 0xFF) + 0.0722 * ch(x & 0xFF)
}
fn contrast(a: u32, b: u32) -> f64 { let (x, y) = (lum(a), lum(b)); (x.max(y) + 0.05) / (x.min(y) + 0.05) }
fn mix(a: u32, b: u32, t: f64) -> u32 {
    let m = |s: u32| { let (p, q) = (((a >> s) & 0xFF) as f64, ((b >> s) & 0xFF) as f64); ((p + (q - p) * t).round() as u32) << s };
    m(16) | m(8) | m(0)
}
fn high_contrast() -> bool {
    let mut hc = HIGHCONTRASTW { cbSize: std::mem::size_of::<HIGHCONTRASTW>() as u32, ..Default::default() };
    unsafe { SystemParametersInfoW(SPI_GETHIGHCONTRAST, hc.cbSize, Some(&mut hc as *mut _ as *mut core::ffi::c_void), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)).is_ok() && (hc.dwFlags.0 & HCF_HIGHCONTRASTON.0) != 0 }
}
fn system_dark() -> bool {
    let (mut v, mut n) = (1u32, 4u32);
    let r = unsafe { RegGetValueW(HKEY_CURRENT_USER, w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"), w!("AppsUseLightTheme"), RRF_RT_REG_DWORD, None, Some(&mut v as *mut u32 as *mut core::ffi::c_void), Some(&mut n)) };
    r.is_ok() && v == 0
}
fn palette(b: &Brand, forced: bool) -> Pal {
    if forced {
        let (bg, text, hi, hi_text) = (0x000000, 0xFFFFFF, 0x1AEBFF, 0x000000);
        return Pal { bg, foot: bg, text, sub: text, line: text, accent: hi, on_accent: hi_text, btn: bg, btn_text: text, btn_line: text, warn_bg: bg, warn_mark: 0xFFFF00, tint_bg: bg, pane: bg, hc: true, dark: true };
    }
    if high_contrast() {
        let c = |i: SYS_COLOR_INDEX| from_cr(unsafe { GetSysColor(i) });
        let (bg, text, hi, hi_text) = (c(COLOR_WINDOW), c(COLOR_WINDOWTEXT), c(COLOR_HIGHLIGHT), c(COLOR_HIGHLIGHTTEXT));
        return Pal { bg, foot: bg, text, sub: text, line: text, accent: hi, on_accent: hi_text, btn: c(COLOR_BTNFACE), btn_text: c(COLOR_BTNTEXT), btn_line: text, warn_bg: bg, warn_mark: text, tint_bg: bg, pane: bg, hc: true, dark: lum(bg) < 0.2 };
    }
    let dark = match b.theme { Theme::Light => false, Theme::Dark => true, Theme::Auto => system_dark() };
    let (bg, foot, text, sub, line, btn, btn_line, warn_bg, warn_mark, pane) = if dark {
        (0x2B2B2B, 0x202020, 0xFFFFFF, 0xC8C8C8, 0x3D3D3D, 0x373737, 0x4A4A4A, 0x433519, 0xFCE100, 0x242424)
    } else {
        (0xFFFFFF, 0xF3F3F3, 0x1A1A1A, 0x5C5C5C, 0xE3E3E3, 0xFBFBFB, 0xD0D0D0, 0xFFF4CE, 0x9D5D00, 0xF7F7F7)
    };
    let mut accent = b.accent.unwrap_or(if dark { 0x60CDFF } else { 0x005FB8 });
    /* (the app's colour is kept, made lighter or darker only as much as it needs to be read on this background) */
    for _ in 0..12 { if contrast(accent, bg) >= 4.5 { break; } accent = mix(accent, if dark { 0xFFFFFF } else { 0x000000 }, 0.15); }
    let on_accent = if contrast(0xFFFFFF, accent) >= contrast(0x000000, accent) { 0xFFFFFF } else { 0x000000 };
    Pal { bg, foot, text, sub, line, accent, on_accent, btn, btn_text: text, btn_line, warn_bg, warn_mark, tint_bg: mix(bg, accent, if dark { 0.18 } else { 0.10 }), pane, hc: false, dark }
}

unsafe fn font(dc: HDC, faces: &[&str], px: i32, weight: i32) -> (HFONT, bool) {
    for (n, face) in faces.iter().enumerate() {
        let f = CreateFontW(-px, 0, 0, 0, weight, 0, 0, 0, DEFAULT_CHARSET.0 as u32, OUT_DEFAULT_PRECIS.0 as u32, CLIP_DEFAULT_PRECIS.0 as u32, CLEARTYPE_QUALITY.0 as u32, (DEFAULT_PITCH.0 | FF_DONTCARE.0) as u32, &HSTRING::from(*face));
        let old = SelectObject(dc, f);
        let mut got = [0u16; 64];
        let k = GetTextFaceW(dc, Some(&mut got)).max(0) as usize;
        SelectObject(dc, old);
        let same = String::from_utf16_lossy(&got[..k.min(64)]).trim_end_matches('\0').eq_ignore_ascii_case(face);
        if same || n + 1 == faces.len() { return (f, same); }
        let _ = DeleteObject(f);
    }
    (HFONT::default(), false)
}
unsafe fn fonts(dc: HDC, dpi: u32) -> Fonts {
    let k = |v: i32| v * dpi as i32 / 96;
    let (text, display) = (["Segoe UI Variable Text", "Segoe UI"], ["Segoe UI Variable Display", "Segoe UI"]);
    let (glyph, glyphs) = font(dc, &["Segoe Fluent Icons", "Segoe MDL2 Assets"], k(16), 400);
    Fonts {
        name: font(dc, &display, k(20), 600).0, sub: font(dc, &text, k(13), 400).0, head: font(dc, &display, k(17), 600).0, body: font(dc, &text, k(14), 400).0,
        strong: font(dc, &text, k(14), 600).0, small: font(dc, &text, k(12), 400).0, link: font(dc, &text, k(13), 600).0, btn: font(dc, &text, k(14), 400).0,
        glyph, glyph_s: font(dc, &["Segoe Fluent Icons", "Segoe MDL2 Assets"], k(11), 400).0, mono: font(dc, &["Cascadia Mono", "Consolas"], k(12), 400).0, glyphs,
    }
}
unsafe fn load_icon(b: &Brand, size: i32) -> HICON {
    let mut exe = [0u16; 260];
    let n = GetModuleFileNameW(None, &mut exe) as usize;
    if n == 0 || n >= exe.len() { return HICON::default(); }
    if let Icon::File(p) = &b.icon {
        if crate::manifest::icon_path_ok(p) {
            let path = std::path::PathBuf::from(String::from_utf16_lossy(&exe[..n]));
            if let Some(dir) = path.parent() {
                let full = HSTRING::from(dir.join(p.replace('/', "\\")).as_os_str());
                if let Ok(h) = LoadImageW(None, &full, IMAGE_ICON, size, size, LR_LOADFROMFILE) { if !h.is_invalid() { return HICON(h.0); } }
            }
        }
    }
    let mut got = [HICON::default()];
    let k = PrivateExtractIconsW(&exe, 0, size, size, Some(&mut got), None, 0);
    if k != 0 && k != u32::MAX { got[0] } else { HICON::default() }
}

unsafe fn text(dc: HDC, draw: bool, t: &str, f: HFONT, color: u32, r: RECT, flags: DRAW_TEXT_FORMAT) -> i32 {
    let old = SelectObject(dc, f);
    let mut wv: Vec<u16> = t.encode_utf16().collect();
    if wv.is_empty() { wv.push(b' ' as u16); }
    let mut m = r;
    DrawTextW(dc, &mut wv, &mut m, flags | DT_CALCRECT);
    let h = m.bottom - m.top;
    if draw {
        SetTextColor(dc, cr(color));
        SetBkMode(dc, TRANSPARENT);
        let mut d = RECT { bottom: r.top + h, ..r };
        DrawTextW(dc, &mut wv, &mut d, flags);
    }
    SelectObject(dc, old);
    h
}
const WRAP: DRAW_TEXT_FORMAT = DRAW_TEXT_FORMAT(DT_WORDBREAK.0 | DT_NOPREFIX.0 | DT_EDITCONTROL.0);
unsafe fn line(dc: HDC, t: &str, f: HFONT, color: u32, mut r: RECT, flags: DRAW_TEXT_FORMAT) {
    let old = SelectObject(dc, f);
    let mut wv: Vec<u16> = t.encode_utf16().collect();
    SetTextColor(dc, cr(color));
    SetBkMode(dc, TRANSPARENT);
    DrawTextW(dc, &mut wv, &mut r, flags | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);
    SelectObject(dc, old);
}
unsafe fn width(dc: HDC, t: &str, f: HFONT) -> i32 {
    let old = SelectObject(dc, f);
    let wv: Vec<u16> = t.encode_utf16().collect();
    let mut s = SIZE::default();
    let _ = GetTextExtentPoint32W(dc, &wv, &mut s);
    SelectObject(dc, old);
    s.cx
}
unsafe fn fill(dc: HDC, r: RECT, color: u32, radius: i32) {
    let b = CreateSolidBrush(cr(color));
    if radius <= 0 { FillRect(dc, &r, b); } else {
        let p = CreatePen(PS_SOLID, 1, cr(color));
        let (ob, op) = (SelectObject(dc, b), SelectObject(dc, p));
        let _ = RoundRect(dc, r.left, r.top, r.right, r.bottom, radius * 2, radius * 2);
        SelectObject(dc, ob);
        SelectObject(dc, op);
        let _ = DeleteObject(p);
    }
    let _ = DeleteObject(b);
}
unsafe fn outline(dc: HDC, r: RECT, color: u32, radius: i32, thick: i32) {
    let p = CreatePen(PS_SOLID, thick.max(1), cr(color));
    let (ob, op) = (SelectObject(dc, GetStockObject(NULL_BRUSH)), SelectObject(dc, p));
    let _ = RoundRect(dc, r.left, r.top, r.right, r.bottom, radius * 2, radius * 2);
    SelectObject(dc, ob);
    SelectObject(dc, op);
    let _ = DeleteObject(p);
}
fn grow(r: RECT, by: i32) -> RECT { RECT { left: r.left - by, top: r.top - by, right: r.right + by, bottom: r.bottom + by } }
fn glyph_of(g: Glyph) -> char {
    match g {
        Glyph::Files => '\u{E8A5}', Glyph::Output => '\u{E74E}', Glyph::New => '\u{E710}', Glyph::Change => '\u{E70F}', Glyph::Look => '\u{E7B3}',
        Glyph::Undo => '\u{E7A7}', Glyph::NoUndo => '\u{E7BA}', Glyph::Internet => '\u{E774}', Glyph::Network => '\u{E839}', Glyph::Time => '\u{E823}', Glyph::Input => '\u{E8EC}',
    }
}
const PERSON: char = '\u{E77B}';
const DEVICE: char = '\u{E8EA}';
const HELLO: char = '\u{E928}';
const MORE: char = '\u{E70D}';
const LESS: char = '\u{E70E}';

/* lays the card out, top to bottom, and paints it when `draw`: the same walk for both, so what is measured is what is drawn */
unsafe fn walk(dc: HDC, s: &S, draw: bool, items: &mut Vec<Item>) -> Option<L> {
    let k = |v: i32| v * s.dpi as i32 / 96;
    let (f, p, c) = (s.fonts.as_ref()?, s.pal, &s.card);
    let (w, pad) = (k(WIDTH), k(24));
    let inner = w - 2 * pad;
    let mut said = |role: u32, name: String, rect: RECT, button: Option<Button>| items.push(Item { role, name, rect, button, ..Default::default() });
    let mark = |ch: char, fallback_font: HFONT, color: u32, r: RECT| if f.glyphs { line(dc, &ch.to_string(), f.glyph, color, r, DT_CENTER | DT_NOPREFIX) } else { line(dc, "\u{2022}", fallback_font, color, r, DT_CENTER | DT_NOPREFIX) };
    if draw { fill(dc, RECT { left: 0, top: 0, right: w, bottom: s.l.h.max(k(100)) }, p.bg, 0); }
    let mut y = pad;
    /* the app: its icon and name */
    let ic = k(40);
    let tx = pad + ic + k(14);
    let sub = "An agent asks to do this";
    let (nh, sh) = (text(dc, false, &c.app, f.name, p.text, RECT { left: tx, top: 0, right: w - pad, bottom: 0 }, WRAP), text(dc, false, sub, f.sub, p.sub, RECT { left: tx, top: 0, right: w - pad, bottom: 0 }, WRAP));
    if draw {
        let r = RECT { left: pad, top: y, right: pad + ic, bottom: y + ic };
        if !s.icon.is_invalid() && DrawIconEx(dc, pad, y, s.icon, ic, ic, 0, None, DI_NORMAL).is_ok() {} else {
            fill(dc, r, p.accent, k(8));
            line(dc, &c.app.chars().next().unwrap_or('A').to_uppercase().to_string(), f.name, p.on_accent, r, DT_CENTER | DT_NOPREFIX);
        }
        let top = y + (ic - nh - sh).max(0) / 2;
        text(dc, true, &c.app, f.name, p.text, RECT { left: tx, top, right: w - pad, bottom: top }, WRAP);
        text(dc, true, sub, f.sub, p.sub, RECT { left: tx, top: top + nh, right: w - pad, bottom: top + nh }, WRAP);
    }
    said(ROLE_SYSTEM_STATICTEXT, format!("{}. {sub}.", c.app), RECT { left: pad, top: y, right: w - pad, bottom: y + ic.max(nh + sh) }, None);
    y += ic.max(nh + sh) + k(18);
    /* what will happen, in one line */
    let hh = text(dc, draw, &c.headline, f.head, p.text, RECT { left: pad, top: y, right: pad + inner, bottom: y }, WRAP);
    said(ROLE_SYSTEM_STATICTEXT, c.headline.clone(), RECT { left: pad, top: y, right: pad + inner, bottom: y + hh }, None);
    y += hh + k(14);
    /* a remote request and a strong one are told apart at a glance */
    let mut banded = false;
    for (on, ch, msg, bg, fg) in [(c.remote, DEVICE, "From another device", p.warn_bg, p.warn_mark), (c.strong, HELLO, "Windows Hello comes next", p.tint_bg, p.accent)] {
        if !on { continue; }
        banded = true;
        let th = text(dc, false, msg, f.strong, p.text, RECT { left: 0, top: 0, right: inner - k(48), bottom: 0 }, WRAP);
        let bh = th.max(k(20)) + k(12);
        if draw {
            let r = RECT { left: pad, top: y, right: pad + inner, bottom: y + bh };
            fill(dc, r, bg, k(6));
            if p.hc { outline(dc, r, p.text, k(6), k(2)); }
            mark(ch, f.strong, fg, RECT { left: pad + k(12), top: y, right: pad + k(32), bottom: y + bh });
            text(dc, true, msg, f.strong, p.text, RECT { left: pad + k(42), top: y + (bh - th) / 2, right: pad + inner - k(12), bottom: 0 }, WRAP);
        }
        said(ROLE_SYSTEM_STATICTEXT, msg.to_string(), RECT { left: pad, top: y, right: pad + inner, bottom: y + bh }, None);
        y += bh + k(8);
    }
    if banded { y += k(4); }
    /* the facts */
    for fact in &c.facts {
        let r = RECT { left: pad + k(30), top: y, right: pad + inner, bottom: y };
        let th = text(dc, false, &fact.text, f.body, p.text, r, WRAP);
        if draw {
            mark(glyph_of(fact.glyph), f.body, if fact.glyph == Glyph::NoUndo { p.warn_mark } else { p.sub }, RECT { left: pad, top: y, right: pad + k(20), bottom: y + k(20) });
            text(dc, true, &fact.text, f.body, p.text, RECT { top: y + (k(20) - th).max(0) / 2, ..r }, WRAP);
        }
        said(ROLE_SYSTEM_STATICTEXT, fact.text.clone(), RECT { left: pad, top: y, right: pad + inner, bottom: y + th.max(k(20)) }, None);
        y += th.max(k(20)) + k(8);
    }
    y += k(6);
    if draw { fill(dc, RECT { left: pad, top: y, right: pad + inner, bottom: y + k(1).max(1) }, p.line, 0); }
    y += k(16);
    /* who asks */
    let r = RECT { left: pad + k(30), top: y, right: pad + inner, bottom: y };
    let ah = text(dc, draw, &c.asker, f.strong, p.text, r, WRAP);
    if draw { mark(if c.remote { DEVICE } else { PERSON }, f.body, p.sub, RECT { left: pad, top: y, right: pad + k(20), bottom: y + ah.max(k(20)) }); }
    let nh2 = text(dc, draw, &c.asker_note, f.small, p.sub, RECT { top: y + ah + k(2), ..r }, WRAP);
    said(ROLE_SYSTEM_STATICTEXT, format!("{}. {}", c.asker, c.asker_note), RECT { left: pad, top: y, right: pad + inner, bottom: y + ah + k(2) + nh2 }, None);
    y += ah + k(2) + nh2 + k(16);
    /* the exact inputs, one press away */
    let label = if s.open { "Hide exact details" } else { "Show exact details" };
    let lh = text(dc, false, label, f.link, p.accent, RECT { left: 0, top: 0, right: inner, bottom: 0 }, WRAP);
    let details = RECT { left: pad - k(6), top: y - k(4), right: pad + k(20) + width(dc, label, f.link) + k(6), bottom: y + lh + k(4) };
    if draw {
        if s.hover == Some(Button::Details) { fill(dc, details, mix(p.bg, p.text, 0.06), k(4)); }
        line(dc, &(if s.open { LESS } else { MORE }).to_string(), if f.glyphs { f.glyph_s } else { f.small }, p.accent, RECT { left: pad, top: y, right: pad + k(14), bottom: y + lh }, DT_CENTER | DT_NOPREFIX);
        line(dc, label, f.link, p.accent, RECT { left: pad + k(20), top: y, right: pad + inner, bottom: y + lh }, DT_LEFT | DT_NOPREFIX);
        if s.focus == Button::Details { outline(dc, details, p.text, k(4), k(2)); }
    }
    said(ROLE_SYSTEM_PUSHBUTTON, label.to_string(), details, Some(Button::Details));
    y += lh + k(10);
    let mut pane = RECT::default();
    let mut pane_total = 0;
    if s.open {
        let tr = RECT { left: pad + k(12), top: 0, right: pad + inner - k(18), bottom: 0 };
        pane_total = text(dc, false, &c.details, f.mono, p.text, tr, WRAP) + k(20);
        let ph = pane_total.min(k(220));
        pane = RECT { left: pad, top: y, right: pad + inner, bottom: y + ph };
        if draw {
            fill(dc, pane, p.pane, k(6));
            outline(dc, pane, p.line, k(6), 1);
            let saved = SaveDC(dc);
            IntersectClipRect(dc, pane.left + 1, pane.top + 1, pane.right - 1, pane.bottom - 1);
            text(dc, true, &c.details, f.mono, p.text, RECT { top: y + k(10) - s.scroll, bottom: y + k(10) - s.scroll, ..tr }, WRAP);
            let _ = RestoreDC(dc, saved);
            if pane_total > ph {
                let th = (ph * ph / pane_total).max(k(16));
                let ty = pane.top + (ph - th) * s.scroll / (pane_total - ph).max(1);
                fill(dc, RECT { left: pane.right - k(7), top: ty + k(3), right: pane.right - k(4), bottom: ty + th - k(3) }, p.sub, k(1));
            }
        }
        items.push(Item { role: ROLE_SYSTEM_TEXT, name: "Exact details".into(), value: c.details.clone(), rect: pane, ..Default::default() });
        y += ph + k(10);
    }
    y += k(8);
    /* the footer: the time left, Allow, and Don't allow (the default) */
    let fh = k(68);
    let bh = k(32);
    let by = y + (fh - bh) / 2;
    let dw = k(108).max(width(dc, "Don't allow", f.btn) + k(32));
    let aw = k(96).max(width(dc, "Allow", f.btn) + k(32));
    let deny = RECT { left: w - pad - dw, top: by, right: w - pad, bottom: by + bh };
    let allow = RECT { left: deny.left - k(8) - aw, top: by, right: deny.left - k(8), bottom: by + bh };
    let timer = RECT { left: pad, top: y, right: allow.left - k(12), bottom: y + fh };
    items.push(Item { role: ROLE_SYSTEM_STATICTEXT, name: time_left(s.left), rect: timer, timer: true, ..Default::default() });
    items.push(Item { role: ROLE_SYSTEM_PUSHBUTTON, name: "Allow".into(), rect: allow, button: Some(Button::Allow), ..Default::default() });
    items.push(Item { role: ROLE_SYSTEM_PUSHBUTTON, name: "Don't allow".into(), rect: deny, button: Some(Button::DontAllow), ..Default::default() });
    if draw {
        fill(dc, RECT { left: 0, top: y, right: w, bottom: y + fh }, p.foot, 0);
        fill(dc, RECT { left: 0, top: y, right: w, bottom: y + 1 }, p.line, 0);
        line(dc, &time_left(s.left), f.small, p.sub, timer, DT_LEFT | DT_NOPREFIX);
        let shade = |b: Button, base: u32| if s.down == Some(b) { mix(base, p.text, 0.16) } else if s.hover == Some(b) { mix(base, p.text, 0.07) } else { base };
        fill(dc, allow, shade(Button::Allow, p.btn), k(4));
        outline(dc, allow, p.btn_line, k(4), 1);
        line(dc, "&Allow", f.btn, p.btn_text, allow, DT_CENTER);
        fill(dc, deny, shade(Button::DontAllow, p.accent), k(4));
        if p.hc { outline(dc, deny, p.on_accent, k(4), 1); }
        line(dc, "&Don't allow", f.btn, p.on_accent, deny, DT_CENTER);
        let ring = match s.focus { Button::Allow => Some(allow), Button::DontAllow => Some(deny), Button::Details => None };
        if let Some(r) = ring { outline(dc, grow(r, k(3)), p.text, k(6), k(2)); }
    }
    Some(L { w, h: y + fh, details, allow, deny, timer, pane, pane_total })
}

fn time_left(left: u64) -> String { format!("Closes in {}:{:02}, nothing is done", left / 60, left % 60) }

unsafe fn hardware() -> bool {
    let mut src = INPUT_MESSAGE_SOURCE::default();
    GetCurrentInputMessageSource(&mut src).is_ok() && src.originId == IMO_HARDWARE
}
fn inside(r: &RECT, x: i32, y: i32) -> bool { x >= r.left && x < r.right && y >= r.top && y < r.bottom }
fn hit(l: &L, x: i32, y: i32) -> Option<Button> {
    if inside(&l.allow, x, y) { Some(Button::Allow) } else if inside(&l.deny, x, y) { Some(Button::DontAllow) } else if inside(&l.details, x, y) { Some(Button::Details) } else { None }
}
fn xy(l: LPARAM) -> (i32, i32) { ((l.0 & 0xFFFF) as i16 as i32, ((l.0 >> 16) & 0xFFFF) as i16 as i32) }
unsafe fn redraw(h: HWND, r: RECT) { let _ = InvalidateRect(h, Some(&grow(r, 6)), false); }
unsafe fn buttons(h: HWND, s: &S) { for r in [s.l.allow, s.l.deny, s.l.details] { redraw(h, r); } }

unsafe fn relayout(h: HWND, s: &mut S, center: bool) {
    let dc = GetDC(h);
    let mut items = Vec::new();
    let l = walk(dc, s, false, &mut items);
    ReleaseDC(h, dc);
    let Some(l) = l else { s.end = Some(End::Failed); return };
    s.l = l;
    if let Ok(mut n) = s.snap.lock() { n.items = items; n.open = s.open; n.focus = Some(s.focus); }
    s.scroll = s.scroll.clamp(0, (l.pane_total - (l.pane.bottom - l.pane.top)).max(0));
    let mut r = RECT { left: 0, top: 0, right: l.w, bottom: l.h };
    let _ = AdjustWindowRectExForDpi(&mut r, STYLE, false, EXSTYLE, s.dpi);
    let (ww, wh) = (r.right - r.left, r.bottom - r.top);
    let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
    let _ = GetMonitorInfoW(MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST), &mut mi);
    let work = mi.rcWork;
    let mut now = RECT::default();
    let _ = GetWindowRect(h, &mut now);
    let (x, y) = if center { (work.left + (work.right - work.left - ww) / 2, work.top + (work.bottom - work.top - wh) / 2) } else { (now.left, now.top.min(work.bottom - wh)) };
    let _ = SetWindowPos(h, HWND_TOPMOST, x, y.max(work.top), ww, wh, SWP_NOACTIVATE);
    let _ = InvalidateRect(h, None, false);
}
unsafe fn dwm(h: HWND, p: &Pal) {
    let dark = BOOL(p.dark as i32);
    let _ = DwmSetWindowAttribute(h, DWMWA_USE_IMMERSIVE_DARK_MODE, &dark as *const _ as *const core::ffi::c_void, 4);
    let round = DWMWCP_ROUND;
    let _ = DwmSetWindowAttribute(h, DWMWA_WINDOW_CORNER_PREFERENCE, &round as *const _ as *const core::ffi::c_void, std::mem::size_of_val(&round) as u32);
    if !p.hc {
        let (bg, fg) = (cr(p.bg), cr(p.text));
        let _ = DwmSetWindowAttribute(h, DWMWA_CAPTION_COLOR, &bg as *const _ as *const core::ffi::c_void, 4);
        let _ = DwmSetWindowAttribute(h, DWMWA_TEXT_COLOR, &fg as *const _ as *const core::ffi::c_void, 4);
    }
}
unsafe fn restyle(h: HWND, s: &mut S) {
    s.pal = palette(&s.brand, s.contrast);
    s.fonts = None;
    let dc = GetDC(h);
    s.fonts = Some(fonts(dc, s.dpi));
    ReleaseDC(h, dc);
    if !s.icon.is_invalid() { let _ = DestroyIcon(s.icon); }
    s.icon = load_icon(&s.brand, 40 * s.dpi as i32 / 96);
    dwm(h, &s.pal);
}

unsafe fn press(h: HWND, s: &mut S, b: Button, hand: bool, repeat: bool) {
    match b {
        Button::DontAllow => s.end = Some(End::DontAllow),
        /* (only a person's own press, once the card was on the screen a moment) */
        Button::Allow => if press_counts(hand, repeat, s.shown.elapsed().as_millis()) { s.end = Some(End::Allow) },
        Button::Details => { s.open = !s.open; s.scroll = 0; relayout(h, s, false); }
    }
}
unsafe fn scroll(h: HWND, s: &mut S, by: i32) {
    if !s.open { return; }
    let max = (s.l.pane_total - (s.l.pane.bottom - s.l.pane.top)).max(0);
    let to = (s.scroll + by).clamp(0, max);
    if to != s.scroll { s.scroll = to; redraw(h, s.l.pane); }
}

unsafe fn on(h: HWND, s: &mut S, m: u32, wp: WPARAM, lp: LPARAM) -> Option<LRESULT> {
    let k = |v: i32| v * s.dpi as i32 / 96;
    match m {
        WM_PAINT => {
            let mut ps = PAINTSTRUCT::default();
            let dc = BeginPaint(h, &mut ps);
            let mut c = RECT::default();
            let _ = GetClientRect(h, &mut c);
            let mem = CreateCompatibleDC(dc);
            let bmp = CreateCompatibleBitmap(dc, c.right.max(1), c.bottom.max(1));
            /* (what can't be painted can't be read: a card that fails to paint is a no) */
            if mem.is_invalid() || bmp.is_invalid() { s.end = Some(End::Failed); } else {
                let old = SelectObject(mem, bmp);
                if walk(mem, s, true, &mut Vec::new()).is_none() { s.end = Some(End::Failed); }
                let r = ps.rcPaint;
                if BitBlt(dc, r.left, r.top, r.right - r.left, r.bottom - r.top, mem, r.left, r.top, SRCCOPY).is_err() { s.end = Some(End::Failed); }
                SelectObject(mem, old);
            }
            if !bmp.is_invalid() { let _ = DeleteObject(bmp); }
            if !mem.is_invalid() { let _ = DeleteDC(mem); }
            let _ = EndPaint(h, &ps);
            Some(LRESULT(0))
        }
        WM_ERASEBKGND => Some(LRESULT(1)),
        /* the card for a screen reader (only the client area: the frame stays Windows' own) */
        WM_GETOBJECT if lp.0 as i32 == OBJID_CLIENT.0 => s.acc.as_ref().map(|a| LresultFromObject(&IAccessible::IID, wp, a)),
        WM_SETFOCUS => { focused(h, s); None }
        WM_TOGGLE => { press(h, s, Button::Details, false, false); Some(LRESULT(0)) }
        WM_DENY => { s.end = Some(End::DontAllow); Some(LRESULT(0)) }
        WM_TIMER => {
            let now = Instant::now();
            if now >= s.until { s.end = Some(End::TimedOut); return Some(LRESULT(0)); }
            let left = (s.until - now).as_secs() + 1;
            if left != s.left {
                s.left = left;
                redraw(h, s.l.timer);
                if let Ok(mut n) = s.snap.lock() { for i in n.items.iter_mut().filter(|i| i.timer) { i.name = time_left(left); } }
            }
            Some(LRESULT(0))
        }
        WM_CLOSE => { s.end = Some(End::Closed); Some(LRESULT(0)) }
        /* (dismiss(), or any command at all: a no) */
        WM_COMMAND => { s.end = Some(End::Dismissed); Some(LRESULT(0)) }
        WM_KEYDOWN => {
            let repeat = (lp.0 >> 30) & 1 == 1;
            let key = match VIRTUAL_KEY(wp.0 as u16) {
                VK_RETURN => Key::Enter, VK_SPACE => Key::Space, VK_ESCAPE => Key::Escape,
                VK_TAB => if GetKeyState(VK_SHIFT.0 as i32) < 0 { Key::ShiftTab } else { Key::Tab },
                VK_UP => { scroll(h, s, -k(20)); return Some(LRESULT(0)); }
                VK_DOWN => { scroll(h, s, k(20)); return Some(LRESULT(0)); }
                VK_PRIOR => { scroll(h, s, -k(180)); return Some(LRESULT(0)); }
                VK_NEXT => { scroll(h, s, k(180)); return Some(LRESULT(0)); }
                _ => return Some(LRESULT(0)),
            };
            act(h, s, key, repeat);
            Some(LRESULT(0))
        }
        WM_SYSKEYDOWN => {
            let repeat = (lp.0 >> 30) & 1 == 1;
            match wp.0 as u8 { b'A' => act(h, s, Key::AltA, repeat), b'D' => act(h, s, Key::AltD, repeat), _ => return None }
            Some(LRESULT(0))
        }
        WM_SYSCHAR if matches!(wp.0 as u8 | 0x20, b'a' | b'd') => Some(LRESULT(0)),
        WM_MOUSEMOVE => {
            let (x, y) = xy(lp);
            let now = hit(&s.l, x, y);
            if now != s.hover { s.hover = now; buttons(h, s); }
            let mut t = TRACKMOUSEEVENT { cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE, hwndTrack: h, dwHoverTime: 0 };
            let _ = TrackMouseEvent(&mut t);
            Some(LRESULT(0))
        }
        WM_MOUSELEAVE => { if s.hover.is_some() { s.hover = None; buttons(h, s); } Some(LRESULT(0)) }
        WM_LBUTTONDOWN => {
            let (x, y) = xy(lp);
            s.down = hit(&s.l, x, y);
            if let Some(b) = s.down { if b != Button::Details { s.focus = b; focused(h, s); } SetCapture(h); buttons(h, s); }
            Some(LRESULT(0))
        }
        WM_LBUTTONUP => {
            let (x, y) = xy(lp);
            let hand = hardware();
            let was = s.down.take();
            let _ = ReleaseCapture();
            buttons(h, s);
            if let Some(b) = was.filter(|b| hit(&s.l, x, y) == Some(*b)) { press(h, s, b, hand, false); }
            Some(LRESULT(0))
        }
        WM_MOUSEWHEEL => { let d = ((wp.0 >> 16) & 0xFFFF) as i16 as i32; scroll(h, s, -d * k(40) / 120); Some(LRESULT(0)) }
        WM_SETCURSOR if s.hover.is_some() => { if let Ok(c) = LoadCursorW(None, IDC_HAND) { SetCursor(c); } Some(LRESULT(1)) }
        WM_SETTINGCHANGE | WM_THEMECHANGED | WM_SYSCOLORCHANGE => { restyle(h, s); relayout(h, s, false); None }
        WM_DPICHANGED => {
            s.dpi = (wp.0 & 0xFFFF) as u32;
            restyle(h, s);
            let r = lp.0 as *const RECT;
            if !r.is_null() { let r = *r; let _ = SetWindowPos(h, None, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE); }
            relayout(h, s, false);
            Some(LRESULT(0))
        }
        _ => None,
    }
}
/* tells a screen reader which button has the focus now */
unsafe fn focused(h: HWND, s: &S) {
    let id = s.snap.lock().ok().and_then(|n| n.items.iter().position(|i| i.button == Some(s.focus))).map(|k| k as i32 + 1).unwrap_or(0);
    if let Ok(mut n) = s.snap.lock() { n.focus = Some(s.focus); }
    NotifyWinEvent(EVENT_OBJECT_FOCUS, h, OBJID_CLIENT.0, id);
}
unsafe fn act(h: HWND, s: &mut S, key: Key, repeat: bool) {
    let hand = hardware();
    match on_key(s.focus, key) {
        Act::Press(b) => press(h, s, b, hand, repeat),
        Act::Focus(b) => { s.focus = b; buttons(h, s); focused(h, s); }
        Act::End(e) => s.end = Some(e),
    }
}
unsafe extern "system" fn proc_(h: HWND, m: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    /* (a panic in here is caught: the card ends as a no, and the app goes on) */
    let r = catch_unwind(AssertUnwindSafe(|| ST.with(|c| match c.try_borrow_mut() { Ok(mut g) => match g.as_mut() { Some(s) => on(h, s, m, wp, lp), None => None }, Err(_) => None })));
    match r {
        Ok(Some(v)) => v,
        Ok(None) => DefWindowProcW(h, m, wp, lp),
        Err(_) => { BROKE.with(|b| b.set(true)); DefWindowProcW(h, m, wp, lp) }
    }
}

/* Err: no window could be made (the caller asks with the message box instead); Ok: how the card ended */
unsafe fn run(c: &Card, brand: &Brand, until: Instant, open: bool, contrast: bool) -> Result<End, ()> {
    let old = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    /* (a screen reader's calls come in on this thread, through its messages) */
    let com = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
    let r = show(c, brand, until, open, contrast);
    if com { CoUninitialize(); }
    if !old.is_invalid() { SetThreadDpiAwarenessContext(old); }
    r
}
unsafe fn show(c: &Card, brand: &Brand, until: Instant, open: bool, contrast: bool) -> Result<End, ()> {
    let inst: HINSTANCE = GetModuleHandleW(None).map_err(|_| ())?.into();
    let class = w!("AppDoorYesCard");
    let wc = WNDCLASSEXW { cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32, lpfnWndProc: Some(proc_), hInstance: inst, hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(), lpszClassName: class, ..Default::default() };
    /* (1410: registered already, by an earlier card) */
    if RegisterClassExW(&wc) == 0 && windows::Win32::Foundation::GetLastError().0 != 1410 { return Err(()); }
    /* on the screen the person works on: the window in front, else the pointer's */
    let fg = GetForegroundWindow();
    let mon = if fg.is_invalid() { let mut pt = POINT::default(); let _ = GetCursorPos(&mut pt); MonitorFromPoint(pt, MONITOR_DEFAULTTOPRIMARY) } else { MonitorFromWindow(fg, MONITOR_DEFAULTTOPRIMARY) };
    let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
    let _ = GetMonitorInfoW(mon, &mut mi);
    let title = HSTRING::from(format!("AppDoor \u{00B7} {}: allow an agent?", c.app));
    let h = CreateWindowExW(EXSTYLE, class, &title, STYLE, mi.rcWork.left + 40, mi.rcWork.top + 40, 400, 300, None, None, inst, None).map_err(|_| ())?;
    let mut dpi = GetDpiForWindow(h);
    if dpi == 0 { let (mut x, mut y) = (96, 96); let _ = GetDpiForMonitor(mon, MDT_EFFECTIVE_DPI, &mut x, &mut y); dpi = x.max(96); }
    let mut summary = vec![c.headline.clone()];
    if c.remote { summary.push("From another device".into()); }
    if c.strong { summary.push("Windows Hello comes next".into()); }
    summary.extend(c.facts.iter().map(|f| f.text.clone()));
    summary.push(format!("{}. {}", c.asker, c.asker_note));
    let snap = Arc::new(Mutex::new(Snap { title: format!("AppDoor, {}: allow an agent?", c.app), summary: summary.join(". "), strong: c.strong, ..Default::default() }));
    let acc: IAccessible = Acc { hwnd: h, snap: snap.clone() }.into();
    let s = S { snap, acc: Some(acc), contrast, card: c.clone(), brand: brand.clone(), pal: palette(brand, contrast), dpi, fonts: None, icon: HICON::default(), focus: FIRST_FOCUS, hover: None, down: None, open, scroll: 0, shown: Instant::now(), until, end: None, l: L::default(), left: until.saturating_duration_since(Instant::now()).as_secs() + 1 };
    ST.with(|g| *g.borrow_mut() = Some(s));
    let ready = ST.with(|g| { let mut g = g.borrow_mut(); let Some(s) = g.as_mut() else { return false }; restyle(h, s); relayout(h, s, true); s.end.is_none() && s.fonts.is_some() });
    if !ready { let _ = DestroyWindow(h); ST.with(|g| *g.borrow_mut() = None); return Err(()); }
    let _ = ShowWindow(h, SW_SHOWNORMAL);
    let _ = SetForegroundWindow(h);
    let _ = BringWindowToTop(h);
    if GetForegroundWindow() != h {
        let fl = FLASHWINFO { cbSize: std::mem::size_of::<FLASHWINFO>() as u32, hwnd: h, dwFlags: FLASHW_ALL | FLASHW_TIMERNOFG, uCount: 3, dwTimeout: 0 };
        let _ = FlashWindowEx(&fl);
    }
    ST.with(|g| { if let Some(s) = g.borrow_mut().as_mut() { s.shown = Instant::now(); focused(h, s); } });
    SetTimer(h, TICK, 250, None);
    let mut msg = MSG::default();
    let end = loop {
        if BROKE.with(|b| b.get()) { break End::Failed; }
        if let Some(e) = ST.with(|g| g.borrow().as_ref().and_then(|s| s.end)) { break e; }
        if GetMessageW(&mut msg, None, 0, 0).0 <= 0 { break End::Failed; }
        let _ = TranslateMessage(&msg);
        DispatchMessageW(&msg);
    };
    let _ = KillTimer(h, TICK);
    ST.with(|g| *g.borrow_mut() = None);
    let _ = DestroyWindow(h);
    Ok(end)
}

/// The card as MSAA tells it: child 0 is the dialog (its name, and all it says as its description), 1.. each thing on it in reading order.
#[implement(IAccessible)]
struct Acc { hwnd: HWND, snap: Arc<Mutex<Snap>> }
fn no<T>(h: HRESULT) -> windows::core::Result<T> { Err(h.into()) }
impl Acc {
    fn id(v: &VARIANT) -> i32 { i32::try_from(v).unwrap_or(-1) }
    fn item(&self, v: &VARIANT) -> windows::core::Result<Item> {
        let k = Self::id(v);
        let n = self.snap.lock().map_err(|_| windows::core::Error::from(E_NOTIMPL))?;
        n.items.get((k - 1).max(0) as usize).filter(|_| k >= 1).cloned().ok_or_else(|| windows::core::Error::from(windows::Win32::Foundation::E_INVALIDARG))
    }
}
impl IDispatch_Impl for Acc_Impl {
    fn GetTypeInfoCount(&self) -> windows::core::Result<u32> { Ok(0) }
    fn GetTypeInfo(&self, _: u32, _: u32) -> windows::core::Result<ITypeInfo> { no(E_NOTIMPL) }
    fn GetIDsOfNames(&self, _: *const windows::core::GUID, _: *const windows::core::PCWSTR, _: u32, _: u32, _: *mut i32) -> windows::core::Result<()> { no(E_NOTIMPL) }
    fn Invoke(&self, _: i32, _: *const windows::core::GUID, _: u32, _: DISPATCH_FLAGS, _: *const DISPPARAMS, _: *mut VARIANT, _: *mut EXCEPINFO, _: *mut u32) -> windows::core::Result<()> { no(E_NOTIMPL) }
}
impl IAccessible_Impl for Acc_Impl {
    fn accParent(&self) -> windows::core::Result<IDispatch> {
        let mut p = std::ptr::null_mut();
        unsafe { CreateStdAccessibleObject(self.hwnd, OBJID_WINDOW.0, &IDispatch::IID, &mut p)?; Ok(IDispatch::from_raw(p)) }
    }
    fn accChildCount(&self) -> windows::core::Result<i32> { Ok(self.snap.lock().map(|n| n.items.len() as i32).unwrap_or(0)) }
    fn get_accChild(&self, _: &VARIANT) -> windows::core::Result<IDispatch> { no(S_FALSE) }
    fn get_accName(&self, v: &VARIANT) -> windows::core::Result<BSTR> {
        if Acc::id(v) == 0 { return Ok(BSTR::from(self.snap.lock().map(|n| n.title.clone()).unwrap_or_default())); }
        Ok(BSTR::from(self.item(v)?.name))
    }
    fn get_accValue(&self, v: &VARIANT) -> windows::core::Result<BSTR> {
        let i = self.item(v)?;
        if i.role == ROLE_SYSTEM_TEXT { Ok(BSTR::from(i.value)) } else { no(DISP_E_MEMBERNOTFOUND) }
    }
    fn get_accDescription(&self, v: &VARIANT) -> windows::core::Result<BSTR> {
        if Acc::id(v) == 0 { return Ok(BSTR::from(self.snap.lock().map(|n| n.summary.clone()).unwrap_or_default())); }
        let strong = self.snap.lock().map(|n| n.strong).unwrap_or(false);
        match self.item(v)?.button {
            Some(Button::DontAllow) => Ok(BSTR::from("Default. Nothing is done.")),
            Some(Button::Allow) => Ok(BSTR::from(if strong { "Lets the agent do it, after Windows Hello. Press Enter or Alt+A." } else { "Lets the agent do it. Press Enter or Alt+A." })),
            _ => no(DISP_E_MEMBERNOTFOUND),
        }
    }
    fn get_accRole(&self, v: &VARIANT) -> windows::core::Result<VARIANT> {
        if Acc::id(v) == 0 { return Ok(VARIANT::from(ROLE_SYSTEM_DIALOG as i32)); }
        Ok(VARIANT::from(self.item(v)?.role as i32))
    }
    fn get_accState(&self, v: &VARIANT) -> windows::core::Result<VARIANT> {
        if Acc::id(v) == 0 { return Ok(VARIANT::from(0)); }
        let i = self.item(v)?;
        let (focus, open) = self.snap.lock().map(|n| (n.focus, n.open)).unwrap_or((None, false));
        let mut st = match i.button { Some(_) => FOCUSABLE, None => STATE_SYSTEM_READONLY };
        if i.button.is_some() && i.button == focus { st |= STATE_SYSTEM_FOCUSED; }
        if i.button == Some(Button::DontAllow) { st |= STATE_SYSTEM_DEFAULT; }
        if i.button == Some(Button::Details) { st |= if open { STATE_SYSTEM_EXPANDED } else { STATE_SYSTEM_COLLAPSED }; }
        Ok(VARIANT::from(st as i32))
    }
    fn get_accHelp(&self, _: &VARIANT) -> windows::core::Result<BSTR> { no(DISP_E_MEMBERNOTFOUND) }
    fn get_accHelpTopic(&self, _: *mut BSTR, _: &VARIANT) -> windows::core::Result<i32> { no(DISP_E_MEMBERNOTFOUND) }
    fn get_accKeyboardShortcut(&self, v: &VARIANT) -> windows::core::Result<BSTR> {
        match self.item(v)?.button { Some(Button::Allow) => Ok(BSTR::from("Alt+A")), Some(Button::DontAllow) => Ok(BSTR::from("Alt+D")), _ => no(DISP_E_MEMBERNOTFOUND) }
    }
    fn accFocus(&self) -> windows::core::Result<VARIANT> {
        let n = self.snap.lock().map_err(|_| windows::core::Error::from(E_NOTIMPL))?;
        Ok(n.items.iter().position(|i| i.button.is_some() && i.button == n.focus).map(|k| VARIANT::from(k as i32 + 1)).unwrap_or_default())
    }
    fn accSelection(&self) -> windows::core::Result<VARIANT> { Ok(VARIANT::default()) }
    fn get_accDefaultAction(&self, v: &VARIANT) -> windows::core::Result<BSTR> {
        let open = self.snap.lock().map(|n| n.open).unwrap_or(false);
        match self.item(v)?.button {
            Some(Button::Details) => Ok(BSTR::from(if open { "Collapse" } else { "Expand" })),
            Some(_) => Ok(BSTR::from("Press")),
            None => no(DISP_E_MEMBERNOTFOUND),
        }
    }
    fn accSelect(&self, _: i32, _: &VARIANT) -> windows::core::Result<()> { no(DISP_E_MEMBERNOTFOUND) }
    fn accLocation(&self, x: *mut i32, y: *mut i32, cx: *mut i32, cy: *mut i32, v: &VARIANT) -> windows::core::Result<()> {
        let r = if Acc::id(v) == 0 { let mut c = RECT::default(); unsafe { GetClientRect(self.hwnd, &mut c)?; } c } else { self.item(v)?.rect };
        let mut p = POINT { x: r.left, y: r.top };
        unsafe { let _ = ClientToScreen(self.hwnd, &mut p); }
        if x.is_null() || y.is_null() || cx.is_null() || cy.is_null() { return no(windows::Win32::Foundation::E_POINTER); }
        unsafe { *x = p.x; *y = p.y; *cx = r.right - r.left; *cy = r.bottom - r.top; }
        Ok(())
    }
    fn accNavigate(&self, dir: i32, start: &VARIANT) -> windows::core::Result<VARIANT> {
        let n = self.snap.lock().map(|n| n.items.len() as i32).unwrap_or(0);
        let k = Acc::id(start);
        let to = match dir as u32 {
            NAVDIR_FIRSTCHILD if k == 0 => 1,
            NAVDIR_LASTCHILD if k == 0 => n,
            NAVDIR_NEXT | NAVDIR_DOWN if k >= 1 => k + 1,
            NAVDIR_PREVIOUS | NAVDIR_UP if k >= 1 => k - 1,
            _ => 0,
        };
        if (1..=n).contains(&to) { Ok(VARIANT::from(to)) } else { no(S_FALSE) }
    }
    fn accHitTest(&self, x: i32, y: i32) -> windows::core::Result<VARIANT> {
        let mut p = POINT { x, y };
        unsafe { let _ = ScreenToClient(self.hwnd, &mut p); }
        let mut c = RECT::default();
        unsafe { GetClientRect(self.hwnd, &mut c)?; }
        if !inside(&c, p.x, p.y) { return Ok(VARIANT::default()); }
        let n = self.snap.lock().map_err(|_| windows::core::Error::from(E_NOTIMPL))?;
        Ok(VARIANT::from(n.items.iter().position(|i| inside(&i.rect, p.x, p.y)).map(|k| k as i32 + 1).unwrap_or(0)))
    }
    fn accDoDefaultAction(&self, v: &VARIANT) -> windows::core::Result<()> {
        /* (posted to the card: only a no, or the details; never a yes) */
        let m = match self.item(v)?.button { Some(Button::Details) => WM_TOGGLE, Some(Button::DontAllow) => WM_DENY, Some(Button::Allow) => return no(E_ACCESSDENIED), None => return no(DISP_E_MEMBERNOTFOUND) };
        unsafe { PostMessageW(self.hwnd, m, WPARAM(0), LPARAM(0)) }
    }
    fn put_accName(&self, _: &VARIANT, _: &BSTR) -> windows::core::Result<()> { no(E_NOTIMPL) }
    fn put_accValue(&self, _: &VARIANT, _: &BSTR) -> windows::core::Result<()> { no(E_NOTIMPL) }
}
