// Scrolling capture and stitching. After picking a region, SceneBrick grabs that region about every 0.6 s while you
// scroll the page yourself (nothing is sent to other apps: no fake mouse or keys), then stitches the frames where they
// overlap. The same stitcher joins overlapping screenshots picked in Collect.
use image::RgbaImage;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Default)]
pub struct ScrollState {
    active: bool,
    joined: Option<Joined>,
    /// Counts scrolling captures, so a grabbing thread from the last one stops instead of adding to the next.
    gen: u32,
}
pub type State = Mutex<ScrollState>;

fn row_hashes(img: &RgbaImage) -> Vec<u64> {
    let w = img.width() as usize * 4;
    /* the right edge is left out: a scroll bar there moves the other way */
    let used = w - (img.width() as usize / 10).min(40) * 4;
    img.as_raw()
        .chunks(w)
        .map(|row| row[..used].iter().step_by(3).fold(1469598103934665603u64, |h, b| (h ^ *b as u64).wrapping_mul(1099511628211)))
        .collect()
}

/// Pictures joined top to bottom where each one's top overlaps the one before. A header that stays put (a sticky bar)
/// is kept once. Only the joined picture is held, never the frames it came from. Stops at 16,000 pixels tall.
pub struct Joined {
    w: u32,
    data: Vec<u8>,
    /// The rows of the last picture that was added.
    prev: Vec<u64>,
    /// How many pictures added something.
    count: usize,
    cut: bool,
}

#[derive(PartialEq, Debug)]
enum Step {
    Added,
    /// The page did not move.
    Same,
    /// It overlaps nothing that was taken.
    Lost,
}

/// How many rows the page moved up between two grabs: where the most rows are the same. One row in ten may differ (a
/// caret, a highlighted line), and an overlap must hold several different rows, or blank space would match anything.
fn moved(a: &[u64], b: &[u64]) -> Option<usize> {
    let mut best: Option<(usize, usize)> = None;
    for by in 0..a.len().saturating_sub(23) {
        let n = (a.len() - by).min(b.len());
        if n < 24 || best.is_some_and(|(s, _)| s >= n) {
            break;
        }
        let mut off = 0;
        if a[by..].iter().zip(b).any(|(x, y)| {
            off += usize::from(x != y);
            off > n / 10
        }) {
            continue;
        }
        let kinds: std::collections::HashSet<u64> = a[by..by + n].iter().zip(b).filter(|(x, y)| x == y).map(|(x, _)| *x).take(2000).collect();
        let score = n.saturating_sub(off * 4);
        if kinds.len() >= 8 && best.is_none_or(|(s, _)| score > s) {
            best = Some((score, by));
        }
    }
    best.map(|(_, by)| by)
}

impl Joined {
    fn new(w: u32) -> Self {
        Joined { w: w.max(1), data: vec![], prev: vec![], count: 0, cut: false }
    }

    fn rows(&self) -> usize {
        self.data.len() / (self.w as usize * 4)
    }

    fn push(&mut self, img: &RgbaImage, from: usize) {
        let (row, line) = (img.width() as usize * 4, self.w as usize * 4);
        let room = (crate::library::MAX_SIDE as usize).saturating_sub(self.rows());
        let new = (img.height() as usize).saturating_sub(from);
        self.cut |= new > room;
        for r in img.as_raw().chunks_exact(row).skip(from).take(room) {
            self.data.extend_from_slice(&r[..line]);
        }
    }

    /// Cuts what is joined so far to a narrower width.
    fn narrow(&mut self, w: u32) {
        let (old, new) = (self.w as usize * 4, w.max(1) as usize * 4);
        for y in 0..self.rows() {
            self.data.copy_within(y * old..y * old + new, y * new);
        }
        self.data.truncate(self.data.len() / old * new);
        self.w = w.max(1);
    }

    /// Adds the next picture, at the narrowest one's width. False: it is the same again, the page did not move.
    fn add(&mut self, b: &RgbaImage) -> bool {
        self.join(b, false) == Step::Added
    }

    /// `live`: the next grab of a page being scrolled. One that overlaps nothing is left out (scrolled too far, or back
    /// up): scrolling back a little brings the overlap back. Pictures picked by hand are always added.
    fn join(&mut self, b: &RgbaImage, live: bool) -> Step {
        if b.width() < self.w {
            self.narrow(b.width());
        }
        let hb = row_hashes(b);
        if self.count == 0 {
            self.push(b, 0);
        } else {
            if self.cut {
                return Step::Same;
            }
            let ha = &self.prev;
            let h = ha.len().min(hb.len());
            let fixed = (0..h).take_while(|&i| ha[i] == hb[i]).count();
            if fixed >= h.saturating_sub(4) {
                return Step::Same;
            }
            /* a bar that stays put at the bottom (a status bar): kept once, from the last picture */
            let foot = (0..h - fixed).take_while(|&i| ha[ha.len() - 1 - i] == hb[hb.len() - 1 - i]).count();
            let (pa, pb) = (&ha[fixed..ha.len() - foot], &hb[fixed..hb.len() - foot]);
            /* only a line or so differs: a blinking caret or a clock, not a page that moved */
            if live && pa.len().max(pb.len()) <= h / 20 {
                return Step::Same;
            }
            if let Some(by) = moved(pa, pb) {
                let over = pa.len() - by;
                if by == 0 || over >= pb.len() {
                    return Step::Same;
                }
                self.data.truncate((self.rows() - foot.min(self.rows())) * self.w as usize * 4);
                self.push(b, fixed + over);
            } else if live {
                return Step::Lost;
            } else {
                /* a short overlap, exact to the row */
                let k = 24.min((h - fixed) / 3).max(4);
                let key = &hb[fixed..fixed + k];
                let found = (fixed + 1..ha.len().saturating_sub(k)).rev().find(|&p| &ha[p..p + k] == key && ha[p..].iter().zip(&hb[fixed..]).all(|(x, y)| x == y));
                let from = found.map_or(fixed, |p| fixed + (ha.len() - p));
                self.push(b, from);
            }
        }
        self.prev = hb;
        self.count += 1;
        Step::Added
    }

    /// The joined picture, and whether the end had to be left out.
    fn done(self) -> Option<(RgbaImage, bool)> {
        let h = self.rows() as u32;
        if h == 0 {
            return None;
        }
        Some((RgbaImage::from_raw(self.w, h, self.data)?, self.cut))
    }
}

/// Joins two or more pictures, at the narrowest one's width; the second value says whether the end had to be left out.
#[cfg(test)]
fn stitch(frames: &[RgbaImage]) -> Option<(RgbaImage, bool)> {
    let mut j = Joined::new(crate::library::MAX_SIDE);
    for f in frames {
        j.add(f);
    }
    j.done()
}

/// Starts grabbing the region (in that monitor's pixels) and shows the small Done window.
pub fn start(app: &AppHandle, monitor: usize, x: i32, y: i32, w: u32, h: u32) -> Result<(), String> {
    /* one at a time: a second one would replace the first one's Done window, and that window closing late would end
       the new one too */
    if app.get_webview_window("scroll").is_some() {
        return Err("A scrolling capture is still open. Press Done or Cancel on it first.".into());
    }
    let gen = {
        let st = app.state::<State>();
        let mut s = st.lock().unwrap();
        if s.active {
            return Err("A scrolling capture is still open. Press Done or Cancel on it first.".into());
        }
        s.active = true;
        s.joined = None;
        s.gen = s.gen.wrapping_add(1);
        s.gen
    };
    /* the Done window is kept out of screenshots by Windows itself (content protection), and placed inside the
       monitor: below the region when there is room, otherwise at the monitor's top */
    let mon = xcap::Monitor::all().ok().and_then(|v| v.into_iter().nth(monitor));
    let (mx, my, mh) = mon.map(|m| (m.x().unwrap_or(0), m.y().unwrap_or(0), m.height().unwrap_or(1080) as i32)).unwrap_or((0, 0, 1080));
    let below = y + h as i32 + 20;
    let wy = if y > 140 { my + 20 } else if below + 90 < mh { my + below } else { my + 20 };
    let win = match WebviewWindowBuilder::new(app, "scroll", WebviewUrl::App("index.html?view=scroll".into()))
        .title("SceneBrick scrolling capture")
        .inner_size(330.0, 64.0)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .content_protected(true)
        .visible(false)
        .build()
    {
        Ok(w) => w,
        /* without its window nobody could end it: nothing is grabbed */
        Err(e) => {
            app.state::<State>().lock().unwrap().active = false;
            return Err(e.to_string());
        }
    };
    let _ = win.set_position(tauri::PhysicalPosition::new(mx + 20, wy));
    let _ = win.show();
    let a = app.clone();
    std::thread::spawn(move || {
        /* the overlays have just been closed: give the screen a moment to show the page again */
        std::thread::sleep(std::time::Duration::from_millis(350));
        let started = std::time::Instant::now();
        loop {
            let st = a.state::<State>();
            let full = {
                let s = st.lock().unwrap();
                if !s.active || s.gen != gen {
                    break;
                }
                s.joined.as_ref().is_some_and(|j| j.cut)
            };
            if full || started.elapsed().as_secs() > 300 {
                /* said in the Done window: scrolling on would add nothing */
                let _ = a.emit("scroll-full", if full { "Full: 16,000 pixels" } else { "Stopped after 5 minutes" });
                break;
            }
            if let Some(m) = xcap::Monitor::all().ok().and_then(|v| v.into_iter().nth(monitor)) {
                if let Some(part) = crate::capture::grab_region(&m, x, y, w, h) {
                    let mut s = st.lock().unwrap();
                    if s.gen == gen && s.active {
                        let j = s.joined.get_or_insert_with(|| Joined::new(part.width()));
                        /* another width: the monitor's resolution changed under it */
                        if part.width() == j.w {
                            match j.join(&part, true) {
                                Step::Added | Step::Same => {
                                    let _ = a.emit("scroll-count", j.count);
                                }
                                Step::Lost => {
                                    let _ = a.emit("scroll-lost", ());
                                }
                            }
                        }
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(600));
        }
        let st = a.state::<State>();
        let mut s = st.lock().unwrap();
        if s.gen == gen {
            s.active = false;
        }
    });
    Ok(())
}

/// The Done window closed some other way: stop grabbing and drop the frames.
pub fn gone(app: &AppHandle) {
    let st = app.state::<State>();
    let mut s = st.lock().unwrap();
    s.active = false;
    s.joined = None;
}

/// Done: stitches what was grabbed and saves it in the active collection. `keep` false throws it away.
#[tauri::command(async)]
pub fn scroll_done(app: AppHandle, keep: bool) -> Result<String, String> {
    let joined = {
        let st = app.state::<State>();
        let mut s = st.lock().unwrap();
        s.active = false;
        s.joined.take()
    };
    if let Some(w) = app.get_webview_window("scroll") {
        let _ = w.destroy();
    }
    let Some(joined) = joined.filter(|_| keep) else { return Ok(String::new()) };
    /* the Done window is gone by now, so an error is shown in Studio, never lost */
    finish(&app, joined).map_err(|e| {
        crate::studio::notify(&app, format!("The scrolling capture was not saved: {e}"));
        e
    })
}

fn finish(app: &AppHandle, joined: Joined) -> Result<String, String> {
    let (out, cut) = joined.done().ok_or("Nothing to stitch.")?;
    let mut png = vec![];
    image::DynamicImage::ImageRgba8(out).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).map_err(|e| e.to_string())?;
    let mut msg = crate::capture::deliver(app, "tray", png, crate::capture::from_screen("scroll", 0.0))?;
    if cut {
        msg.push_str(". The page was longer than 16,000 pixels, so the end was left out.");
    }
    let _ = app.emit("toast", &msg);
    crate::studio::open(app, Some("collect".into()));
    Ok(msg)
}

/// Collect's Stitch: joins the picked pictures (in their order) into one tall picture.
#[tauri::command(async)]
pub fn lib_stitch(app: AppHandle, collection: String, files: Vec<String>) -> Result<crate::library::Item, String> {
    if files.len() < 2 || files.len() > 60 {
        return Err("Pick between 2 and 60 pictures to stitch.".into());
    }
    /* one is open at a time */
    let mut j = Joined::new(crate::library::MAX_SIDE);
    for f in &files {
        j.add(&crate::library::decode(&crate::library::read_item(&app, &collection, f)?)?.into_rgba8());
        stitch_fits(j.w, j.rows() as u32)?;
    }
    let (out, cut) = j.done().ok_or("Pick two or more pictures.")?;
    whole(cut)?;
    let mut png = vec![];
    image::DynamicImage::ImageRgba8(out).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).map_err(|e| e.to_string())?;
    crate::library::save_png_as(&app, &collection, &png, "joined from pictures")
}

/// A stitched picture with its end left out is not saved as if it were all there.
fn whole(cut: bool) -> Result<(), String> {
    if cut { Err(format!("Joined, these are taller than one picture can be ({} pixels). Pick fewer pictures.", crate::library::MAX_SIDE)) } else { Ok(()) }
}

/// Stitch's limit: a joined picture within the most pixels one picture may have.
fn stitch_fits(w: u32, h: u32) -> Result<(), String> {
    if u64::from(w) * u64::from(h) > crate::library::MAX_PIXELS {
        return Err("The stitched picture would be too big. Pick fewer pictures.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(rows: u32, from: u32) -> RgbaImage {
        RgbaImage::from_fn(40, rows, |x, y| { let v = ((y + from) * 37 % 251) as u8; image::Rgba([v, (x as u8).wrapping_mul(3) ^ v, 255 - v, 255]) })
    }

    #[test]
    fn stitch_refuses_too_much() {
        assert!(stitch_fits(10_000, 12_000).is_ok());
        assert!(stitch_fits(16_000, 16_000).is_err());
        /* two pictures of 9,000 rows with nothing in common are taller than one may be */
        let mut j = Joined::new(crate::library::MAX_SIDE);
        j.add(&RgbaImage::from_pixel(4, 9000, image::Rgba([1, 2, 3, 255])));
        j.add(&RgbaImage::from_pixel(4, 9000, image::Rgba([9, 8, 7, 255])));
        assert!(whole(j.done().unwrap().1).is_err());
        assert!(whole(false).is_ok());
    }

    #[test]
    fn a_long_page_stops_at_the_tallest_picture_and_says_so() {
        let mut j = Joined::new(40);
        let mut at = 0;
        while !j.cut {
            assert!(j.add(&page_long(900, at)));
            at += 700;
            assert!(at < 20_000, "it never stopped");
        }
        assert!(!j.add(&page_long(900, at)), "nothing more is added");
        let (out, cut) = j.done().unwrap();
        assert!(cut);
        assert_eq!(out.height(), crate::library::MAX_SIDE);
        /* the last row is that row of the page: nothing was lost or doubled on the way */
        assert_eq!(out.get_pixel(5, 15_999), page_long(1, 15_999).get_pixel(5, 0));
    }

    #[test]
    fn pictures_of_different_widths_join_at_the_narrowest() {
        let cut = image::imageops::crop_imm(&page_long(50, 500), 0, 0, 30, 50).to_image();
        let (out, _) = stitch(&[page_long(60, 0), cut]).unwrap();
        assert_eq!((out.width(), out.height()), (30, 110));
        assert_eq!(out.get_pixel(29, 59), page_long(60, 0).get_pixel(29, 59));
        assert_eq!(out.get_pixel(29, 109), page_long(1, 549).get_pixel(29, 0));
    }

    /* every row its own colour, so a wrong join shows */
    fn page_long(rows: u32, from: u32) -> RgbaImage {
        RgbaImage::from_fn(40, rows, |x, y| { let v = y + from; image::Rgba([v as u8, (v >> 8) as u8, x as u8, 255]) })
    }

    /* what a person scrolls: rows of their own, a scroll bar whose thumb moves, a status bar, a caret */
    fn screen(from: u32, bar: bool, foot: bool, caret: bool) -> RgbaImage {
        let mut p = RgbaImage::from_fn(200, 300, |x, y| { let v = y + from; image::Rgba([v as u8, (v >> 8) as u8, x as u8, 255]) });
        let mut fill = |x0: u32, x1: u32, y0: u32, y1: u32, c: [u8; 4]| for y in y0..y1 { for x in x0..x1 { p.put_pixel(x, y, image::Rgba(c)) } };
        if bar { fill(185, 200, 0, 300, [200, 200, 200, 255]); fill(185, 200, from / 10, from / 10 + 40, [90, 90, 90, 255]); }
        if foot { fill(0, 200, 276, 300, [30, 30, 60, 255]); }
        if caret { fill(20, 22, 100, 114, [0, 0, 0, 255]); }
        p
    }

    #[test]
    fn a_scroll_bar_a_status_bar_and_a_caret_do_not_repeat_the_page() {
        for (bar, foot) in [(false, false), (true, false), (false, true), (true, true)] {
            let mut j = Joined::new(200);
            for n in 0..10 {
                assert_eq!(j.join(&screen(n * 120, bar, foot, n % 2 == 1), true), Step::Added, "{bar} {foot} {n}");
            }
            let (out, _) = j.done().unwrap();
            assert_eq!(out.height(), 300 + 9 * 120, "{bar} {foot}");
            /* every row of the page once and in order (the caret's own column aside) */
            for y in 0..out.height() - 24 {
                assert_eq!(out.get_pixel(100, y).0[..2], [y as u8, (y >> 8) as u8], "{bar} {foot} row {y}");
            }
        }
    }

    #[test]
    fn a_blinking_caret_is_not_a_page_that_moved_and_a_jump_is_not_joined() {
        let mut j = Joined::new(200);
        for n in 0..20 {
            assert_eq!(j.join(&screen(0, true, false, n % 2 == 1), true), if n == 0 { Step::Added } else { Step::Same });
        }
        assert_eq!(j.join(&screen(900, true, false, false), true), Step::Lost);
        assert_eq!(j.join(&screen(120, true, false, false), true), Step::Added, "back where it overlaps");
        assert_eq!(j.done().unwrap().0.height(), 420);
    }

    #[test]
    fn joins_overlapping_frames() {
        let a = page(100, 0);
        let b = page(100, 60);
        let c = page(100, 120);
        let (out, cut) = stitch(&[a, b.clone(), b, c]).unwrap();
        assert!(!cut);
        assert_eq!(out.height(), 220);
        assert_eq!(out.get_pixel(5, 219), page(100, 120).get_pixel(5, 99));
    }
}
