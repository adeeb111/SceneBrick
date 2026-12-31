// Live pins on Linux (what they are: win/live.rs). Nothing draws one window in another by itself here: the part is looked at
// a few times a second and drawn when it changed. Nothing is kept. Only on Xorg: Wayland shows no program another one's
// window without asking each time.
use gtk::prelude::*;
use gtk::{cairo, gdk, glib};
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use tauri::AppHandle;

const MOST: usize = 6;
const EDGE: i32 = 2;
/// Its number, what it shows, and whether it is to go.
static LIVE: Mutex<Vec<(u32, String, Arc<AtomicBool>)>> = Mutex::new(Vec::new());
fn all() -> std::sync::MutexGuard<'static, Vec<(u32, String, Arc<AtomicBool>)>> {
    LIVE.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn list() -> Vec<(u32, String)> {
    all().iter().map(|l| (l.0, l.1.clone())).collect()
}

pub fn close(id: u32) {
    for l in all().iter().filter(|l| l.0 == id) {
        l.2.store(true, SeqCst);
    }
}

fn find(id: isize) -> Option<xcap::Window> {
    xcap::Window::all().ok()?.into_iter().find(|w| w.id().is_ok_and(|i| i as isize == id))
}

type Shown = Arc<Mutex<Option<image::RgbaImage>>>;

/// `region`: x, y, width and height on the screen.
pub fn start(app: &AppHandle, id: isize, region: (i32, i32, i32, i32), name: String) -> Result<(), String> {
    if super::desktop::wayland() {
        return Err("Live pins need a desktop on Xorg.".into());
    }
    if all().len() >= MOST {
        return Err(format!("{MOST} live pins at most. Close one first."));
    }
    let err = |e: xcap::XCapError| e.to_string();
    let source = find(id).ok_or("Pick a part of one window for a live pin.")?;
    let at = (source.x().map_err(err)?, source.y().map_err(err)?);
    let size = (source.width().map_err(err)? as i32, source.height().map_err(err)? as i32);
    let Some((l, t, r, b)) = crate::platform::inside(region, (at.0, at.1, size.0, size.1)) else {
        return Err("Pick a part inside the window.".into());
    };
    let pin = crate::pins::next_id();
    let (stop, shown): (Arc<AtomicBool>, Shown) = (Default::default(), Default::default());
    let cut = move |w: &xcap::Window| {
        let i = w.capture_image().ok()?;
        let (w, h) = ((r - l) as u32, (b - t) as u32);
        /* the window became smaller: what is left of the part, and grey where there is nothing any more */
        let mut out = image::RgbaImage::from_pixel(w, h, image::Rgba([120, 126, 134, 255]));
        if i.width() as i32 > l && i.height() as i32 > t {
            image::imageops::replace(&mut out, &*image::imageops::crop_imm(&i, l as u32, t as u32, w.min(i.width() - l as u32), h.min(i.height() - t as u32)), 0, 0);
        }
        Some(out)
    };
    *shown.lock().unwrap_or_else(|e| e.into_inner()) = Some(cut(&source).ok_or("That window can't be shown live.")?);
    all().push((pin, name, stop.clone()));
    /* looks at the window; ends with it */
    let (s, to, fresh) = (stop.clone(), shown.clone(), Arc::new(AtomicBool::new(true)));
    let new = fresh.clone();
    std::thread::spawn(move || {
        let mut lost = 0;
        while !s.load(SeqCst) {
            std::thread::sleep(std::time::Duration::from_millis(120));
            match cut(&source) {
                Some(i) => {
                    lost = 0;
                    let mut was = to.lock().unwrap_or_else(|e| e.into_inner());
                    if was.as_ref() != Some(&i) {
                        *was = Some(i);
                        new.store(true, SeqCst);
                    }
                }
                /* minimized: it stays as it was. Gone: so does the pin */
                None => {
                    lost += 1;
                    if lost % 8 == 0 && find(id).is_none() {
                        s.store(true, SeqCst);
                    }
                }
            }
        }
    });
    let a = app.clone();
    let at = beside(at, size, (l, t, r, b));
    app.run_on_main_thread(move || window(a, pin, at, (r - l, b - t), stop, shown, fresh)).map_err(|e| e.to_string())?;
    crate::pins::changed(app);
    Ok(())
}

/// Where the pin begins: a little beside its part. Without a compositor what lies over a window is missing in its picture, the
/// pin itself too: there it begins outside the window.
fn beside(at: (i32, i32), size: (i32, i32), part: (i32, i32, i32, i32)) -> (i32, i32) {
    if super::desktop::composited() {
        return (at.0 + part.0 + 24, at.1 + part.1 + 24);
    }
    let wide = part.2 - part.0;
    /* right of it, or left when there is no room on any monitor */
    let edge = crate::platform::monitors().unwrap_or_default().iter().map(|m| m.x + m.w as i32).max().unwrap_or(i32::MAX);
    let right = at.0 + size.0 + 16;
    (if right + wide <= edge { right } else { (at.0 - wide - 16).max(0) }, at.1 + part.1)
}

fn window(app: AppHandle, id: u32, at: (i32, i32), part: (i32, i32), stop: Arc<AtomicBool>, shown: Shown, fresh: Arc<AtomicBool>) {
    let w = gtk::Window::new(gtk::WindowType::Toplevel);
    w.set_title("SceneBrick live pin");
    w.set_decorated(false);
    w.set_keep_above(true);
    w.set_skip_taskbar_hint(true);
    w.set_skip_pager_hint(true);
    w.set_type_hint(gdk::WindowTypeHint::Utility);
    /* GTK counts in its own points, which are several pixels each on a sharp screen */
    let k = w.scale_factor().max(1);
    let size = Rc::new(Cell::new((part.0 / k + 2 * EDGE, part.1 / k + 2 * EDGE)));
    let area = gtk::DrawingArea::new();
    area.set_size_request(size.get().0, size.get().1);
    area.add_events(gdk::EventMask::BUTTON_PRESS_MASK | gdk::EventMask::SCROLL_MASK | gdk::EventMask::SMOOTH_SCROLL_MASK);
    w.add(&area);
    w.set_resizable(false);
    w.move_(at.0 / k, at.1 / k);
    let pic: Rc<RefCell<Option<cairo::ImageSurface>>> = Rc::default();
    let p = pic.clone();
    area.connect_draw(move |a, c| {
        /* the teal edge says it is live */
        c.set_source_rgb(11.0 / 255.0, 122.0 / 255.0, 117.0 / 255.0);
        let _ = c.paint();
        if let Some(s) = p.borrow().as_ref() {
            let (aw, ah, e) = (f64::from(a.allocated_width()), f64::from(a.allocated_height()), f64::from(EDGE));
            c.translate(e, e);
            c.scale((aw - 2.0 * e) / f64::from(s.width()), (ah - 2.0 * e) / f64::from(s.height()));
            let _ = c.set_source_surface(s, 0.0, 0.0);
            let _ = c.paint();
        }
        glib::Propagation::Stop
    });
    let s = stop.clone();
    let win = w.clone();
    area.connect_button_press_event(move |_, ev| {
        if ev.event_type() == gdk::EventType::DoubleButtonPress {
            s.store(true, SeqCst);
        } else if ev.button() == 1 {
            let (x, y) = ev.root();
            win.begin_move_drag(1, x as i32, y as i32, ev.time());
        }
        glib::Propagation::Stop
    });
    let (sz, ar, win) = (size.clone(), area.clone(), w.clone());
    area.connect_scroll_event(move |_, ev| {
        let up = match ev.direction() {
            gdk::ScrollDirection::Up => 1.0,
            gdk::ScrollDirection::Down => -1.0,
            _ => -ev.delta().1.clamp(-1.0, 1.0),
        };
        if up == 0.0 {
            return glib::Propagation::Stop;
        }
        if ev.state().contains(gdk::ModifierType::CONTROL_MASK) {
            win.set_opacity((win.opacity() + up * 0.1).clamp(60.0 / 255.0, 1.0));
        } else {
            let f = 1.1f64.powf(up);
            let was = sz.get();
            let wide = (f64::from(was.0 - 2 * EDGE) * f).clamp(80.0, 3000.0);
            let high = wide * f64::from(part.1) / f64::from(part.0);
            sz.set((wide.round() as i32 + 2 * EDGE, high.round().max(8.0) as i32 + 2 * EDGE));
            ar.set_size_request(sz.get().0, sz.get().1);
        }
        glib::Propagation::Stop
    });
    let s = stop.clone();
    w.connect_key_press_event(move |_, ev| {
        if ev.keyval() == gdk::keys::constants::Escape {
            s.store(true, SeqCst);
        }
        glib::Propagation::Proceed
    });
    let s = stop.clone();
    w.connect_delete_event(move |_, _| {
        s.store(true, SeqCst);
        glib::Propagation::Stop
    });
    w.show_all();
    glib::timeout_add_local(std::time::Duration::from_millis(60), move || {
        if stop.load(SeqCst) {
            unsafe { w.destroy() };
            all().retain(|l| l.0 != id);
            crate::pins::changed(&app);
            return glib::ControlFlow::Break;
        }
        if fresh.swap(false, SeqCst) {
            if let Some(i) = shown.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
                *pic.borrow_mut() = surface(i);
            }
            area.queue_draw();
        }
        glib::ControlFlow::Continue
    });
}

/// The picture as cairo keeps one.
fn surface(i: &image::RgbaImage) -> Option<cairo::ImageSurface> {
    let (w, h) = (i.width() as i32, i.height() as i32);
    cairo::ImageSurface::create_for_data(crate::platform::to_bgra(i.as_raw()), cairo::Format::Rgb24, w, h, w * 4).ok()
}
