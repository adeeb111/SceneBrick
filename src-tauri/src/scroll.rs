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

/// The page's own columns: the right edge is left out, as a scroll bar there moves the other way.
fn page_width(w: u32) -> usize {
    w as usize - (w as usize / 10).min(40)
}

/// A hash of each row, of the columns `from..to`.
fn row_hashes(img: &RgbaImage, from: usize, to: usize) -> Vec<u64> {
    img.as_raw()
        .chunks(img.width() as usize * 4)
        .map(|row| row[from * 4..to * 4].iter().step_by(3).fold(1469598103934665603u64, |h, b| (h ^ *b as u64).wrapping_mul(1099511628211)))
        .collect()
}

/// The page in strips beside each other: a menu that stays put, or a picture that loads late, spoils only its own strips.
const STRIPS: usize = 16;
fn strips(img: &RgbaImage) -> Vec<Vec<u64>> {
    let w = page_width(img.width());
    (0..STRIPS).filter(|i| w * (i + 1) / STRIPS > w * i / STRIPS).map(|i| row_hashes(img, w * i / STRIPS, w * (i + 1) / STRIPS)).collect()
}

/// How far a page went between two grabs, from its strips.
enum Went {
    /// Down, by so many rows.
    Down(usize),
    /// Nowhere: something on it changed.
    Nowhere,
    /// Back up, over what was already taken.
    Up,
    Unknown,
}

/// Every row that is there once in both grabs says how far it went. Blank space and rows that repeat say nothing, so
/// they can't outvote the text; what stays put only speaks for its own strips.
fn went(a: &[Vec<u64>], b: &[Vec<u64>]) -> Went {
    use std::collections::HashMap;
    let once = |v: &[u64]| {
        let mut m: HashMap<u64, Option<usize>> = HashMap::new();
        for (y, h) in v.iter().enumerate() {
            m.entry(*h).and_modify(|p| *p = None).or_insert(Some(y));
        }
        m
    };
    /* strips for each distance, and strips that changed and can't be found again */
    let (mut by, mut changed) = (HashMap::<i64, usize>::new(), 0);
    for (x, y) in a.iter().zip(b) {
        let (ma, mb) = (once(x), once(y));
        let mut n = HashMap::<i64, usize>::new();
        for (h, p) in &mb {
            if let (Some(q), Some(Some(o))) = (p, ma.get(h)) {
                *n.entry(*o as i64 - *q as i64).or_default() += 1;
            }
        }
        match n.into_iter().max_by_key(|&(d, c)| (c, d)) {
            Some((d, c)) if c >= 4 => *by.entry(d).or_default() += 1,
            _ => changed += usize::from(x.iter().zip(y).filter(|(p, q)| p != q).count() > x.len() / 10),
        }
    }
    let still = by.remove(&0).unwrap_or(0);
    let best = by.iter().max_by_key(|&(d, c)| (*c, *d)).map(|(d, c)| (*d, *c));
    match best {
        Some((d, c)) if c >= 3 && by.values().filter(|&&x| x == c).count() == 1 => if d > 0 { Went::Down(d as usize) } else { Went::Up },
        _ if still > changed + by.values().sum::<usize>() => Went::Nowhere,
        _ => Went::Unknown,
    }
}

/// The columns that stay put while the page beside them went down by `by` rows (a fixed menu). `known`: found so before.
/// `rows`: without the bars at the top and the bottom. Unsure is no: a menu that is there twice loses nothing, text painted
/// over is gone.
fn stays(a: &RgbaImage, b: &RgbaImage, by: usize, rows: (usize, usize), known: &[bool]) -> Vec<bool> {
    let w = b.width() as usize;
    let line = |p: &RgbaImage, y: usize| -> std::ops::Range<usize> { let n = p.width() as usize * 4; y * n..(y + 1) * n };
    let (mut still, mut along) = (vec![0u32; w], vec![0u32; w]);
    let differ = |n: &mut Vec<u32>, ya: usize, yb: usize| {
        let (p, q) = (&a.as_raw()[line(a, ya)], &b.as_raw()[line(b, yb)]);
        if p != q {
            for (x, (c, d)) in p.as_chunks::<4>().0.iter().zip(q.as_chunks::<4>().0).enumerate() {
                n[x] += u32::from(c != d);
            }
        }
    };
    for y in rows.0..rows.1 {
        differ(&mut still, y, y);
        if y + by < rows.1 {
            differ(&mut along, y + by, y);
        }
    }
    let at = |p: &RgbaImage, x: usize, y: usize| p.get_pixel(x as u32, y as u32).0;
    /* two or three lines, or a whole screen scrolled at once: little of a menu is where both grabs show the page. Words that
       stood still there are enough (a lit up row has the page's own words, only on another colour), as long as no words come
       again further down: those can be the page's own column. When most do, it is never a menu */
    let words = |cols: &[usize]| {
        let shape = |p: &RgbaImage, y: usize| -> Vec<bool> { cols.iter().map(|&x| at(p, x, y) != at(p, cols[0], y)).collect() };
        let own = !cols.is_empty() && (rows.0..rows.1.saturating_sub(by)).any(|y| shape(a, y + by) != shape(b, y));
        /* each row with words, and the line of text it is in */
        let mut seen = std::collections::HashMap::<Vec<[u8; 4]>, usize>::new();
        let (mut line, mut on, mut ink, mut twice) = (0, false, 0, 0);
        for y in rows.0..rows.1 {
            let row: Vec<_> = cols.iter().map(|&x| at(b, x, y)).collect();
            let now = row.iter().any(|c| *c != row[0]);
            line += usize::from(now && !on);
            on = now;
            if now {
                ink += 1;
                twice += usize::from(*seen.entry(row).or_insert(line) != line);
            }
        }
        (own && twice * 8 <= ink, twice * 2 > ink)
    };
    /* a menu has lines of its own down the page. The row lit up under the mouse stays put as well, over the page's plain
       columns, but that is one band (and once more where it was): it says nothing about the text there */
    let menu = |from: usize, last: usize| {
        let cols: Vec<usize> = (from..=last).filter(|&x| still[x] == 0).collect();
        let (mut parts, mut own, mut on) = (0, 0, false);
        for y in rows.0..rows.1.saturating_sub(by) {
            let now = cols.iter().any(|&x| at(a, x, y + by) != at(b, x, y));
            parts += usize::from(now && !on);
            own += usize::from(now);
            on = now;
        }
        let new = rows.1.saturating_sub(by).max(rows.0)..rows.1;
        /* the page's own column can say the same again and again (up, up, up): scrolled by whole rows it seems to stay. Then
           what is new is what stood one step higher, which a menu's is not */
        let (mut ink, mut again) = (0, 0);
        for y in new.clone() {
            if cols.iter().any(|&x| at(b, x, y) != at(b, cols[0], y)) {
                ink += 1;
                again += usize::from(y >= rows.0 + by && cols.iter().all(|&x| at(b, x, y) == at(b, x, y - by)));
            }
        }
        let (few, repeats) = words(&cols);
        (ink == 0 || again * 2 <= ink) && !repeats && (parts >= 5 || own * 2 > rows.1.saturating_sub(by + rows.0) || few) && new.into_iter().all(|y| (from..=last).all(|x| at(a, x, y) == at(b, x, y)))
    };
    let mut out: Vec<bool> = (0..w).map(|x| still[x] == 0 && known.get(x).copied().unwrap_or(false)).collect();
    /* from one column that stays to the last one beside it, over plain ones; two or more that move end it */
    let (mut x, mut moving) = (0, 0);
    let (mut from, mut last, mut n) = (0, 0, 0);
    while x <= w {
        let put = x < w && still[x] * 2 < along[x];
        if put {
            if n == 0 { from = x; }
            (last, n, moving) = (x, n + 1, 0);
        } else {
            moving += usize::from(x == w || still[x] > 0);
            if x == w || moving > 2 {
                if n >= 12 && menu(from, last) { out[from..=last].fill(true); }
                (n, moving) = (0, 0);
            }
        }
        x += 1;
    }
    out
}

/// The colour most rows of each column have: what is behind a menu's text.
fn behind(img: &RgbaImage, x: u32, rows: (usize, usize)) -> [u8; 4] {
    let mut n: std::collections::HashMap<[u8; 4], u32> = std::collections::HashMap::new();
    for y in rows.0..rows.1 {
        *n.entry(img.get_pixel(x, y as u32).0).or_default() += 1;
    }
    n.into_iter().max_by_key(|&(c, k)| (k, c)).map_or([255; 4], |(c, _)| c)
}

/// Pictures joined top to bottom where each one's top overlaps the one before. A header that stays put (a sticky bar)
/// is kept once, and so is a menu beside the page: below it, its columns are left plain. Only the joined picture and the last
/// frame are held. Stops at 16,000 pixels tall.
pub struct Joined {
    w: u32,
    data: Vec<u8>,
    /// The rows of the last picture that was added.
    prev: Vec<u64>,
    /// The same rows in strips (a page being scrolled), or whole with the right edge (pictures picked by hand).
    prev_strips: Vec<Vec<u64>>,
    prev_whole: Vec<u64>,
    /// The last grab itself, of a page being scrolled, and the columns found to stay put.
    last: Option<RgbaImage>,
    put: Vec<bool>,
    /// The last grab that overlapped nothing, and how often it came again: the page stands still there.
    lost: Option<(Vec<u64>, u32)>,
    /// A part was added that overlaps nothing.
    gap: bool,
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
        Joined { w: w.max(1), data: vec![], prev: vec![], prev_strips: vec![], prev_whole: vec![], last: None, put: vec![], lost: None, gap: false, count: 0, cut: false }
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
    /// up): scrolling back a little brings the overlap back. When the page then stands still for some three seconds it is
    /// added all the same: a part that may repeat is better than one that is missing. Pictures picked by hand are always
    /// added, unless one is the same picture again.
    fn join(&mut self, b: &RgbaImage, live: bool) -> Step {
        if b.width() < self.w {
            self.narrow(b.width());
        }
        let hb = row_hashes(b, 0, page_width(b.width()));
        let sb = if live { strips(b) } else { vec![] };
        let whole = if live { vec![] } else { row_hashes(b, 0, b.width() as usize) };
        if self.count == 0 {
            self.push(b, 0);
        } else {
            if self.cut {
                return Step::Same;
            }
            let ha = &self.prev;
            let h = ha.len().min(hb.len());
            let fixed = (0..h).take_while(|&i| ha[i] == hb[i]).count();
            if if live { fixed >= h.saturating_sub(4) } else { whole == self.prev_whole } {
                self.lost = None;
                return Step::Same;
            }
            /* a bar that stays put at the bottom (a status bar): kept once, from the last picture */
            let foot = (0..h - fixed).take_while(|&i| ha[ha.len() - 1 - i] == hb[hb.len() - 1 - i]).count();
            let (pa, pb) = (&ha[fixed..ha.len() - foot], &hb[fixed..hb.len() - foot]);
            /* only a line or so differs: a blinking caret or a clock, not a page that moved */
            if live && pa.len().max(pb.len()) <= h / 20 {
                self.lost = None;
                return Step::Same;
            }
            let by = match if live { went(&self.prev_strips, &sb) } else { Went::Unknown } {
                Went::Down(by) if by < h - fixed => Some(by),
                Went::Nowhere => Some(0),
                Went::Up => {
                    self.lost = None;
                    return Step::Lost;
                }
                _ => moved(pa, pb),
            };
            /* the last grab, to tell what stays put beside the page */
            let before = self.last.take_if(|a| by.is_some_and(|by| by > 0) && a.dimensions() == b.dimensions());
            /* two pictures of one screen, picked by hand, are both wanted: only a page that was scrolled is overlapped */
            if let Some(by) = by.filter(|&by| live || (by > 0 && pa.len() - by < pb.len())) {
                if let Some(a) = before {
                    self.join_down(&a, b, by, fixed, foot);
                    self.last = Some(b.clone());
                    return self.took(hb, sb, whole);
                }
                let over = pa.len() - by;
                if by == 0 || over >= pb.len() {
                    self.lost = None;
                    if by == 0 && pa.len() == pb.len() {
                        /* it stands still and something on it changed: from now on it looks like this */
                        self.prev = hb;
                        self.prev_strips = sb;
                    }
                    self.last = live.then(|| b.clone());
                    return Step::Same;
                }
                self.data.truncate((self.rows() - foot.min(self.rows())) * self.w as usize * 4);
                self.push(b, fixed + over);
            } else if live {
                let still = |a: &[u64]| a.len() == hb.len() && a.iter().zip(&hb).filter(|(x, y)| x != y).count() <= hb.len() / 20;
                let times = self.lost.take().filter(|(l, _)| still(l)).map_or(1, |(_, n)| n + 1);
                if times < 6 {
                    self.lost = Some((hb, times));
                    return Step::Lost;
                }
                self.gap = true;
                self.push(b, fixed);
            } else {
                /* a short overlap, exact to the row */
                let k = 24.min((h - fixed) / 3).max(4);
                let fixed = self.prev_whole.iter().zip(&whole).take_while(|(x, y)| x == y).count();
                let (ha, hb) = (&self.prev_whole, &whole);
                let key = &hb[fixed..(fixed + k).min(hb.len())];
                let found = (fixed + 1..ha.len().saturating_sub(k)).rev().find(|&p| ha[p..].starts_with(key) && ha[p..].iter().zip(&hb[fixed..]).all(|(x, y)| x == y));
                let from = found.map_or(fixed, |p| fixed + (ha.len() - p));
                self.push(b, from);
            }
        }
        self.last = live.then(|| b.clone());
        self.took(hb, sb, whole)
    }

    fn took(&mut self, hb: Vec<u64>, sb: Vec<Vec<u64>>, whole: Vec<u64>) -> Step {
        self.prev = hb;
        self.prev_strips = sb;
        self.prev_whole = whole;
        self.lost = None;
        self.count += 1;
        Step::Added
    }

    /// The page went down by `by` rows since `a`: only those are new. `foot`: rows at the bottom that are the same in both.
    fn join_down(&mut self, a: &RgbaImage, b: &RgbaImage, by: usize, fixed: usize, foot: usize) {
        let h = b.height() as usize;
        let put = stays(a, b, by, (fixed, h - foot), &self.put);
        /* those rows are a bar only when they did not come along with the page: a menu ends there too, or it is blank */
        let bar = foot > 0 && h - foot >= by && (h - foot..h).any(|y| (0..b.width()).any(|x| !put[x as usize] && a.get_pixel(x, y as u32) != b.get_pixel(x, (y - by) as u32)));
        let foot = if bar { foot } else { 0 };
        let line = self.w as usize * 4;
        self.data.truncate((self.rows() - foot.min(self.rows())) * line);
        let (at, from) = (self.rows(), (h - foot).saturating_sub(by));
        self.push(b, from);
        let end = self.rows().min(at + (h - foot - from));
        for x in (0..self.w).filter(|&x| put[x as usize]) {
            let c = behind(b, x, (fixed, h - foot));
            for y in at..end {
                self.data[y * line + x as usize * 4..][..4].copy_from_slice(&c);
            }
        }
        self.put = put;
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
    /* where the monitor stands, to find it again below; not found now: nothing is grabbed, never another screen */
    let place = mon.as_ref().map(|m| (m.x().unwrap_or(0), m.y().unwrap_or(0)));
    let (mx, my, mh) = mon.map(|m| (m.x().unwrap_or(0), m.y().unwrap_or(0), m.height().unwrap_or(1080) as i32)).unwrap_or((0, 0, 1080));
    let below = y + h as i32 + 20;
    let wy = if y > 140 { my + 20 } else if below + 90 < mh { my + below } else { my + 20 };
    let win = match WebviewWindowBuilder::new(app, "scroll", WebviewUrl::App("index.html?view=scroll".into()))
        .title("SceneBrick scrolling capture")
        .inner_size(330.0, 64.0)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(crate::platform::GROWS)
        .min_inner_size(20.0, 20.0)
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
            /* found by where it stands, not by its place in the list: a monitor plugged in or out meanwhile changes the
               list, and a part of another screen would be joined in */
            if let Some(m) = xcap::Monitor::all().ok().and_then(|v| v.into_iter().find(|m| Some((m.x().unwrap_or(0), m.y().unwrap_or(0))) == place)) {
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
    let _saving = crate::capture::saving();
    let Some(joined) = joined.filter(|_| keep) else { return Ok(String::new()) };
    /* the Done window is gone by now, so an error is shown in Studio, never lost */
    finish(&app, joined).map_err(|e| {
        crate::studio::notify(&app, format!("The scrolling capture was not saved: {e}"));
        e
    })
}

fn finish(app: &AppHandle, joined: Joined) -> Result<String, String> {
    let gap = joined.gap;
    let (out, cut) = joined.done().ok_or("Nothing to stitch.")?;
    let mut png = vec![];
    image::DynamicImage::ImageRgba8(out).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).map_err(|e| e.to_string())?;
    crate::note::told();
    let mut msg = crate::capture::deliver(app, "tray", png, crate::capture::from_screen("scroll", 0.0))?;
    let told = crate::note::told();
    if cut {
        msg.push_str(". The page was longer than 16,000 pixels, so the end was left out.");
    }
    if gap {
        msg.push_str(". One part did not overlap the one before it: look the join over.");
    }
    /* the note said it was saved; Studio still says what to look over */
    if !told || cut || gap {
        let _ = app.emit("toast", &msg);
    }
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

    /* a page beside a menu that stays put, with a picture that loads late and a line under the mouse */
    fn busy(from: u32, menu: bool, picture: bool, hover: Option<u32>) -> RgbaImage {
        RgbaImage::from_fn(400, 300, |x, y| {
            let v = y + from;
            if menu && x < 90 {
                return image::Rgba([(y * 7) as u8, (y >> 3) as u8, 90, 255]);
            }
            if (120..210).contains(&x) && (60..200).contains(&v) {
                return if picture { image::Rgba([(v * 5) as u8, x as u8, 7, 255]) } else { image::Rgba([240, 240, 240, 255]) };
            }
            if hover.is_some_and(|h| (h..h + 40).contains(&y)) && x > 200 {
                return image::Rgba([v as u8, (v >> 8) as u8, 200, 255]);
            }
            image::Rgba([v as u8, (v >> 8) as u8, x as u8, 255])
        })
    }

    #[test]
    fn a_menu_a_late_picture_and_a_highlight_do_not_stop_it() {
        for (menu, late, hover) in [(true, false, None), (false, true, None), (false, false, Some(150)), (true, true, None)] {
            let mut j = Joined::new(400);
            for n in 0..6 {
                assert_eq!(j.join(&busy(n * 40, menu, !late || n > 0, hover), true), Step::Added, "{menu} {late} {hover:?} {n}");
            }
            assert!(!j.gap);
            assert_eq!(j.done().unwrap().0.height(), 300 + 5 * 40, "{menu} {late} {hover:?}");
        }
        /* loaded while the page stands still: nothing is added, and scrolling on works */
        let mut j = Joined::new(400);
        j.join(&busy(0, false, false, None), true);
        assert_eq!(j.join(&busy(0, false, true, None), true), Step::Same);
        assert_eq!(j.join(&busy(100, false, true, None), true), Step::Added);
        assert_eq!(j.rows(), 400);
    }

    /* a menu is there once, at the top; beside it every row of the page, once and in order */
    #[test]
    fn a_menu_that_stays_put_is_kept_once() {
        for step in [40, 130, 250] {
            let mut j = Joined::new(400);
            for n in 0..8 {
                assert_eq!(j.join(&busy(n * step, true, true, None), true), Step::Added);
            }
            let (out, _) = j.done().unwrap();
            assert_eq!(out.height(), 300 + 7 * step);
            for y in 0..out.height() {
                assert_eq!(out.get_pixel(300, y).0[..2], [y as u8, (y >> 8) as u8], "row {y}");
                if y >= 300 { assert_eq!(out.get_pixel(40, y), out.get_pixel(40, 300), "the menu again at {y}"); }
            }
            assert_eq!(out.get_pixel(40, 200), busy(0, true, true, None).get_pixel(40, 200));
        }
        /* back up over what is there is not a part that is missing */
        let mut j = Joined::new(400);
        for n in [0, 100, 200] { j.join(&busy(n, true, true, None), true); }
        for _ in 0..10 { assert_eq!(j.join(&busy(60, true, true, None), true), Step::Lost); }
        assert!(!j.gap);
        assert_eq!(j.rows(), 500);
    }

    /* words of their own in each line, `top` the first one's place */
    fn word(x: u32, y: u32, top: u32, lines: u32) -> bool {
        let v = y.wrapping_sub(top);
        let h = (x ^ v.wrapping_mul(7919)).wrapping_mul(2654435761);
        v / 24 < lines && v % 24 < 11 && ((h ^ (h >> 15)).wrapping_mul(2246822519) >> 16) % 5 < 2
    }

    #[test]
    fn a_small_menu_and_a_whole_screen_at_once_are_kept_once_too() {
        for (lines, step) in [(2, 200), (3, 200), (3, 250), (10, 260), (2, 270)] {
            let page = |from: u32| {
                RgbaImage::from_fn(400, 300, |x, y| {
                    let on = if x < 90 { (10..80).contains(&x) && word(x, y, 12, lines) } else { x > 110 && word(x, y + from, 0, 9999) };
                    image::Rgba(if on { [20, 20, 20, 255] } else { [255; 4] })
                })
            };
            let mut j = Joined::new(400);
            for n in 0..5 {
                assert_eq!(j.join(&page(n * step), true), Step::Added, "{lines} lines, {step}: {n}");
            }
            let out = j.done().unwrap().0;
            assert_eq!(out.height(), 300 + 4 * step);
            for (x, y) in (0..out.height()).flat_map(|y| (0..350).map(move |x| (x, y))) {
                let on = if x < 90 { (10..80).contains(&x) && word(x, y, 12, lines) } else { x > 110 && word(x, y, 0, 9999) };
                assert_eq!(out.get_pixel(x, y).0[0] == 20, on, "{lines} lines, {step}: {x},{y}");
            }
        }
    }

    #[test]
    fn a_column_that_says_the_same_in_each_row_is_never_painted_over() {
        /* "up" in every row, scrolled by whole rows, nearly a screen at once; a row lit up, or a chat box, stays over it */
        for (step, chat) in [(240, false), (240, true), (264, false), (264, true), (192, true)] {
            let table = |from: u32, over: bool| {
                RgbaImage::from_fn(400, 300, |x, y| {
                    let v = y + from;
                    let on = (20..180).contains(&x) && word(x, v, 0, 9999) || (300..330).contains(&x) && v % 24 < 11 && (x + v % 24).is_multiple_of(3);
                    if over && chat && (290..340).contains(&x) && (4..90).contains(&y) {
                        return image::Rgba(if word(x, y, 6, 3) { [20, 20, 20, 255] } else { [255; 4] });
                    }
                    image::Rgba(if on { [20, 20, 20, 255] } else if over && !chat && (24..48).contains(&y) { [225, 235, 250, 255] } else { [255; 4] })
                })
            };
            let mut j = Joined::new(400);
            for n in 0..5 {
                assert_eq!(j.join(&table(n * step, true), true), Step::Added, "{step} {chat}: {n}");
                assert_eq!(j.rows() as u32, 300 + n * step, "{step} {chat}: {n}");
            }
            let out = j.done().unwrap().0;
            let want = table(0, false);
            /* below the first screen no word of the page is missing (rows the box itself stands on aside) */
            for (x, y) in (300..out.height()).flat_map(|y| (300..330).map(move |x| (x, y))) {
                let free = !chat || (y - 300) % step + 300 - step >= 96;
                assert!(!free || want.get_pixel(x, y % 24).0[0] != 20 || out.get_pixel(x, y).0[0] == 20, "{step} {chat}: {x},{y}");
            }
        }
    }

    /* a log with plain columns between its words, and the row under the mouse lit up */
    #[test]
    fn the_row_under_the_mouse_is_not_a_menu() {
        let log = |from: u32, lit: bool| {
            RgbaImage::from_fn(400, 300, |x, y| {
                let v = y + from;
                let line = v % 24;
                /* words of another shape in each row; the last word is the same in every row */
                let word = (6..18).contains(&line) && ((20..180).contains(&x) && ((x + 200 * v).wrapping_mul(2654435761) >> 13) % 5 < 2 || (300..330).contains(&x) && (x + line).is_multiple_of(3));
                if word { image::Rgba([20, 20, 20, 255]) } else if lit && (120..144).contains(&y) { image::Rgba([225, 235, 250, 255]) } else { image::Rgba([255, 255, 255, 255]) }
            })
        };
        for step in [48, 60, 130] {
            let mut j = Joined::new(400);
            for n in 0..6 {
                assert_eq!(j.join(&log(n * step, true), true), Step::Added, "{step} {n}");
            }
            let out = j.done().unwrap().0;
            assert_eq!(out.height(), 300 + 5 * step);
            /* every word is there, against the page itself, 300 rows at a time */
            for top in (0..out.height()).step_by(300) {
                let want = log(top, false);
                for (x, y) in (top..out.height().min(top + 300)).flat_map(|y| (0..350).map(move |x| (x, y))) {
                    assert_eq!(out.get_pixel(x, y).0[0] == 20, want.get_pixel(x, y - top).0[0] == 20, "{step}: {x},{y}");
                }
            }
        }
    }

    #[test]
    fn a_box_over_a_column_that_repeats_is_not_a_menu() {
        /* a table: other words in each row, and "up" in every one; a chat box with lines of its own stays over that column */
        let table = |from: u32, chat: bool| {
            RgbaImage::from_fn(400, 300, |x, y| {
                let v = y + from;
                let own = (20..180).contains(&x) && ((x + 200 * v).wrapping_mul(2654435761) >> 13) % 5 < 2;
                let up = (300..330).contains(&x) && (x + v % 24).is_multiple_of(3);
                let on = if chat && (290..340).contains(&x) && (40..180).contains(&y) { y % 20 < 9 && (x * y).is_multiple_of(4) } else { (6..18).contains(&(v % 24)) && (own || up) };
                image::Rgba(if on { [20, 20, 20, 255] } else { [255; 4] })
            })
        };
        let mut j = Joined::new(400);
        for n in 0..6 {
            j.join(&table(n * 48, true), true);
        }
        let out = j.done().unwrap().0;
        let want = table(0, false);
        for (x, y) in (180..out.height()).flat_map(|y| (290..340).map(move |x| (x, y))) {
            assert_eq!(out.get_pixel(x, y).0, want.get_pixel(x, y % 24).0, "{x},{y}");
        }
    }

    #[test]
    fn a_page_that_stays_elsewhere_is_added_and_said() {
        let mut j = Joined::new(200);
        j.join(&screen(0, false, false, false), true);
        for n in 0..5 {
            assert_eq!(j.join(&screen(2000, false, false, n % 2 == 1), true), Step::Lost);
        }
        assert_eq!(j.join(&screen(2000, false, false, false), true), Step::Added);
        assert!(j.gap);
        assert_eq!(j.rows(), 600);
        /* moving on in between starts the count again */
        let mut j = Joined::new(200);
        j.join(&screen(0, false, false, false), true);
        for n in 0..20 {
            assert_eq!(j.join(&screen(2000 + n * 400, false, false, false), true), Step::Lost);
        }
    }

    #[test]
    fn before_and_after_pictures_are_both_kept() {
        let one = screen(0, false, false, false);
        let mut two = one.clone();
        for (y0, x0) in [(80, 20), (200, 20)] { for y in y0..y0 + 12 { for x in x0..x0 + 60 { two.put_pixel(x, y, image::Rgba([1, 2, 3, 255])); } } }
        let mut edge = one.clone();
        for y in 100..110 { edge.put_pixel(195, y, image::Rgba([1, 2, 3, 255])); }
        for b in [&two, &edge] {
            let mut j = Joined::new(200);
            j.add(&one);
            assert!(j.add(b), "the second picture was dropped");
            let out = j.done().unwrap().0;
            let last = (0..200).all(|x| out.get_pixel(x, out.height() - 1) == b.get_pixel(x, 299));
            assert!(out.height() > 400 && last);
        }
        let mut j = Joined::new(200);
        j.add(&one);
        assert!(!j.add(&one));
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
