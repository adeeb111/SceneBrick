// Bringing a window to the front.
/// The keyboard goes to this window. A desktop turns that down for a window that can't say when the person last did
/// something here, as after a click in the tray or a start by the desktop's own key: the time is asked from the screen. And
/// it hears nothing about a window that is not up yet, so it is asked again until it is done, for a second at most.
/// Main thread only.
pub fn keys_to(w: &tauri::WebviewWindow) {
    use gtk::{glib, prelude::*};
    let Ok(g) = w.gtk_window() else { return };
    let w = w.clone();
    let mut tries = 0;
    let mut ask = move || {
        tries += 1;
        if g.is_active() || !g.is_visible() && tries > 1 || tries > 20 {
            return glib::ControlFlow::Break;
        }
        ask_front(&g);
        /* the page inside gets them as well */
        let _ = w.set_focus();
        glib::ControlFlow::Continue
    };
    if ask() == glib::ControlFlow::Continue {
        glib::timeout_add_local(std::time::Duration::from_millis(50), ask);
    }
}

fn ask_front(g: &gtk::ApplicationWindow) {
    use gtk::{glib::translate::ToGlibPtr, prelude::*};
    extern "C" {
        fn gdk_x11_get_server_time(window: *mut std::ffi::c_void) -> u32;
    }
    let Some(d) = g.window().filter(|d| d.type_().name().starts_with("GdkX11")) else { return g.present() };
    /* the call needs a window that hears about its own changes */
    d.set_events(d.events() | gtk::gdk::EventMask::PROPERTY_CHANGE_MASK);
    let at: *mut gtk::gdk::ffi::GdkWindow = d.to_glib_none().0;
    /* a window of the X11 kind, asked on the thread that owns it */
    let now = unsafe { gdk_x11_get_server_time(at.cast()) };
    g.present_with_time(now);
    d.focus(now);
}
