// Windows on Linux: over a whole monitor, on top of everything, small ones in their corner, and who has the keyboard.
//
// A desktop moves, tiles or maximizes a window as it likes. The capture screen has to be exactly over its monitor. So on
// Xorg, and on the Wayland desktops made like it (Sway, labwc, Hyprland ...), it is a window the desktop leaves alone
// ("override redirect"), and it takes the keyboard itself. GNOME and KDE on Wayland give such a window no keyboard: there it
// is an ordinary one, full screen on its monitor.
use super::desktop::{composited, wayland};
use gtk::{gdk, glib, prelude::*};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::SeqCst};
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

/// Whether the desktop leaves a window alone and still lets it have the keyboard.
fn alone() -> bool {
    static A: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *A.get_or_init(|| {
        let d = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default().to_lowercase();
        !wayland() || ["sway", "labwc", "hyprland", "river", "wayfire", "wlroots", "niri"].iter().any(|n| d.contains(n))
    })
}

fn x11(g: &gtk::ApplicationWindow) -> Option<gdk::Window> {
    g.window().filter(|d| d.type_().name().starts_with("GdkX11"))
}

/// The windows the desktop leaves alone, by their X numbers.
static OWN: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());

/// Main thread only, and only for a window of the X11 kind.
fn number(d: &gdk::Window) -> u32 {
    use glib::translate::ToGlibPtr;
    extern "C" {
        fn gdk_x11_window_get_xid(window: *mut std::ffi::c_void) -> std::ffi::c_ulong;
    }
    let at: *mut gdk::ffi::GdkWindow = d.to_glib_none().0;
    unsafe { gdk_x11_window_get_xid(at.cast()) as u32 }
}

/// The desktop's parts are only touched on the main thread, and the caller goes on when it is done. There already: at once.
fn there(w: &WebviewWindow, f: impl FnOnce(&WebviewWindow) + Send + 'static) {
    let (tx, rx) = std::sync::mpsc::channel();
    let v = w.clone();
    if w.run_on_main_thread(move || {
        f(&v);
        let _ = tx.send(());
    }).is_ok() {
        let _ = rx.recv_timeout(std::time::Duration::from_secs(5));
    }
}

/// Made for a whole monitor, before it is shown for the first time.
pub fn cover(w: &WebviewWindow) {
    there(w, |w| {
        let Ok(g) = w.gtk_window() else { return };
        g.realize();
        /* Live Draw's toolbar never has the keys */
        if !w.label().starts_with("livebar") {
            follow_mouse(w);
        }
        if alone() {
            if let Some(d) = x11(&g) {
                d.set_override_redirect(true);
                let mut own = OWN.lock().unwrap_or_else(|e| e.into_inner());
                let id = number(&d);
                if !own.contains(&id) {
                    own.push(id);
                }
            }
        } else {
            g.set_keep_above(true);
            if super::desktop::desktop() == super::desktop::Desktop::Gnome {
                /* its kind for the ones over everything, or a pin or another program's window on top would cover it */
                g.set_type_hint(gdk::WindowTypeHint::Notification);
            }
        }
    });
}

/// The drawing window just below this one of Live Draw's.
fn under(w: &WebviewWindow) -> Option<gtk::ApplicationWindow> {
    use tauri::Manager;
    let number = |l: &str| l.strip_prefix("livedraw-").and_then(|n| n.parse::<usize>().ok());
    let mine = number(w.label()).unwrap_or(usize::MAX);
    let all = w.app_handle().webview_windows();
    let (_, l) = all.keys().filter_map(|l| number(l).map(|n| (n, l))).filter(|(n, _)| *n < mine).max()?;
    all.get(l)?.gtk_window().ok()
}

/// Live Draw's windows: they stay on top of whatever the person clicks.
pub fn above(w: &WebviewWindow) {
    there(w, |w| {
        let Ok(g) = w.gtk_window() else { return };
        if !alone() {
            /* the one kind of window GNOME keeps on top, leaves in its place and still lets have the keyboard */
            g.set_type_hint(gdk::WindowTypeHint::Notification);
            /* a click brings the drawing window up, over the toolbar, unless each one belongs to the one below it: the
               drawing windows in their order, then the toolbar and the names */
            if let Some(below) = under(w) {
                g.set_transient_for(Some(&below));
            }
        }
        cover(w);
    });
}

/// A small one (a note, a pin, Desk): a tiling desktop leaves this kind where it was put. Shown here, as the desktop looks at
/// its kind only then.
pub fn small(w: &WebviewWindow) {
    there(w, |w| {
        if let Ok(g) = w.gtk_window() {
            /* GNOME would keep it over all of SceneBrick's others, the capture screen too */
            if alone() {
                g.set_type_hint(gdk::WindowTypeHint::Utility);
            }
            /* comes up without taking the keyboard from the person's program; one that needs it asks for it */
            g.set_focus_on_map(false);
            g.show_all();
        }
    });
}

/// Exactly over a monitor.
pub fn over(w: &WebviewWindow, (x, y, wide, high): (i32, i32, u32, u32)) {
    there(w, move |w| {
        let _ = w.set_position(PhysicalPosition::new(x, y));
        let _ = w.set_size(PhysicalSize::new(wide, high));
        if alone() {
            return;
        }
        let (Ok(g), Some(screen)) = (w.gtk_window(), gdk::Screen::default()) else { return };
        let display = screen.display();
        let at = (0..display.n_monitors()).find(|i| {
            display.monitor(*i).is_some_and(|m| {
                let (r, k) = (m.geometry(), m.scale_factor());
                (r.x() * k, r.y() * k) == (x, y)
            })
        });
        g.fullscreen_on_monitor(&screen, at.unwrap_or(0));
    });
}

/// Whether windows can be see-through. Without that Live Draw would be a black screen.
pub fn see_through() -> bool {
    composited()
}

/// The window that had the keyboard before SceneBrick took it itself.
static BEFORE: AtomicU32 = AtomicU32::new(0);

/// The keyboard goes to this window. A desktop turns that down for a window that can't say when the person last did
/// something here, as after a click in the tray or a start by the desktop's own key: the time is asked from the screen. And
/// it hears nothing about a window that is not up yet, so it is asked again until it is done, for a second at most.
/// Main thread only.
pub fn keys_to(w: &WebviewWindow) {
    there(w, |w| {
        let Ok(g) = w.gtk_window() else { return };
        let w = w.clone();
        let mut tries = 0;
        let mut ask = move || {
            tries += 1;
            if g.is_active() || !g.is_visible() && tries > 1 || tries > 20 {
                return glib::ControlFlow::Break;
            }
            let done = ask_front(&g);
            /* the page inside gets them as well */
            let _ = w.set_focus();
            if done { glib::ControlFlow::Break } else { glib::ControlFlow::Continue }
        };
        if ask() == glib::ControlFlow::Continue {
            glib::timeout_add_local(std::time::Duration::from_millis(50), ask);
        }
    });
}

/// Whether it surely has them now; else GTK hears it.
fn ask_front(g: &gtk::ApplicationWindow) -> bool {
    use glib::translate::ToGlibPtr;
    extern "C" {
        fn gdk_x11_get_server_time(window: *mut std::ffi::c_void) -> u32;
    }
    let Some(d) = x11(g) else {
        g.present();
        return false;
    };
    let id = number(&d);
    if OWN.lock().unwrap_or_else(|e| e.into_inner()).contains(&id) {
        if !d.is_viewable() {
            return false;
        }
        if wayland() {
            /* the compositor undoes a focus it did not give; keys asked for the way a menu does stay */
            return d.display().default_seat().is_some_and(|seat| seat.grab(&d, gdk::SeatCapabilities::KEYBOARD, false, None, None, None) == gdk::GrabStatus::Success);
        }
        take(id);
        return false;
    }
    /* the call needs a window that hears about its own changes */
    d.set_events(d.events() | gdk::EventMask::PROPERTY_CHANGE_MASK);
    let at: *mut gdk::ffi::GdkWindow = d.to_glib_none().0;
    /* a window of the X11 kind, asked on the thread that owns it */
    let now = unsafe { gdk_x11_get_server_time(at.cast()) };
    g.present_with_time(now);
    d.focus(now);
    false
}

/// The person clicked one of them: the keys stay there.
static PICKED: AtomicBool = AtomicBool::new(false);

/// With more monitors the keys go to the one that is clicked, and before that, on Wayland, to the one the mouse is on:
/// nobody says there where the mouse was when it began.
fn follow_mouse(w: &WebviewWindow) {
    let v = w.clone();
    let _ = w.with_webview(move |page| {
        let page = page.inner();
        let to = v.clone();
        page.connect_button_press_event(move |_, _| {
            PICKED.store(true, SeqCst);
            if alone() {
                keys_to(&to);
            }
            glib::Propagation::Proceed
        });
        page.connect_enter_notify_event(move |_, _| {
            if wayland() && !PICKED.load(SeqCst) {
                keys_to(&v);
            }
            glib::Propagation::Proceed
        });
    });
}

/// No desktop gives the keyboard to a window it leaves alone: it is taken, and who had it is remembered.
fn take(id: u32) {
    use x11rb::{connection::Connection, protocol::xproto::{ConnectionExt, InputFocus}};
    let Ok((c, _)) = x11rb::connect(None) else { return };
    let had = c.get_input_focus().ok().and_then(|f| f.reply().ok()).map_or(0, |f| f.focus);
    /* 0 and 1 are nobody and whatever the mouse is on; SceneBrick's own other windows of this kind don't count */
    if had > 1 && !ours(&c, had) {
        BEFORE.store(had, SeqCst);
    }
    let _ = c.set_input_focus(InputFocus::POINTER_ROOT, id, x11rb::CURRENT_TIME);
    let _ = c.flush();
}

/// Whether it is one of SceneBrick's that the desktop leaves alone, or a part of one.
fn ours(c: &x11rb::rust_connection::RustConnection, id: u32) -> bool {
    use x11rb::protocol::xproto::ConnectionExt;
    let own = OWN.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let mut at = id;
    for _ in 0..8 {
        if own.contains(&at) {
            return true;
        }
        match c.query_tree(at).ok().and_then(|t| t.reply().ok()) {
            Some(t) if t.parent != t.root && t.parent != 0 => at = t.parent,
            _ => return false,
        }
    }
    false
}

/// The capture is over, or Live Draw went to the mouse: the person's program has the keyboard again.
pub fn keys_back() {
    use x11rb::{connection::Connection, protocol::xproto::{ConnectionExt, InputFocus}};
    PICKED.store(false, SeqCst);
    if wayland() && alone() {
        /* the main thread's part; from another one it is done a moment later */
        glib::MainContext::default().invoke(|| {
            if let Some(seat) = gdk::Display::default().and_then(|d| d.default_seat()) {
                seat.ungrab();
            }
        });
    }
    let to = BEFORE.swap(0, SeqCst);
    if to == 0 {
        return;
    }
    let Ok((c, _)) = x11rb::connect(None) else { return };
    /* only from SceneBrick itself: the person may have gone somewhere else meanwhile */
    let had = c.get_input_focus().ok().and_then(|f| f.reply().ok()).map_or(0, |f| f.focus);
    if had <= 1 || ours(&c, had) {
        let _ = c.set_input_focus(InputFocus::PARENT, to, x11rb::CURRENT_TIME);
        let _ = c.flush();
    }
}
