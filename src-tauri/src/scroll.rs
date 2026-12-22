// Scrolling capture and stitching. After picking a region, SceneBrick grabs that region about every 0.6 s while you
// scroll the page yourself (nothing is sent to other apps: no fake mouse or keys), then stitches the frames where they
// overlap. The same stitcher joins overlapping screenshots picked in Collect.
use image::RgbaImage;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Default)]
pub struct ScrollState {
    active: bool,
    frames: Vec<RgbaImage>,
    /// Counts scrolling captures, so a grabbing thread from the last one stops instead of adding to the next.
    gen: u32,
}
pub type State = Mutex<ScrollState>;

fn row_hashes(img: &RgbaImage) -> Vec<u64> {
    let w = img.width() as usize * 4;
    img.as_raw()
        .chunks(w)
        .map(|row| row.iter().step_by(3).fold(1469598103934665603u64, |h, b| (h ^ *b as u64).wrapping_mul(1099511628211)))
        .collect()
}

/// Joins pictures top to bottom where each one's top overlaps the one before. A header that stays put (a sticky bar)
/// is kept once. Pictures of different widths are joined at the narrowest width. Stops at 16,000 pixels tall; the
/// second value says whether it had to.
pub fn stitch(frames: &[RgbaImage]) -> Option<(RgbaImage, bool)> {
    if frames.len() < 2 {
        return None;
    }
    let first = frames.first()?;
    let max = crate::library::MAX_SIDE as usize;
    let w = frames.iter().map(|f| f.width()).min()?;
    let mut rows: Vec<Vec<u8>> = vec![];
    let push_rows = |rows: &mut Vec<Vec<u8>>, img: &RgbaImage, from: u32| {
        for y in from..img.height() {
            if rows.len() >= max {
                return;
            }
            let start = (y * img.width() * 4) as usize;
            rows.push(img.as_raw()[start..start + (w * 4) as usize].to_vec());
        }
    };
    push_rows(&mut rows, first, 0);
    let mut prev = first.clone();
    for b in &frames[1..] {
        if rows.len() >= max {
            break;
        }
        let (ha, hb) = (row_hashes(&prev), row_hashes(b));
        let h = ha.len().min(hb.len());
        let fixed = (0..h).take_while(|&i| ha[i] == hb[i]).count();
        if fixed >= h.saturating_sub(4) {
            continue; /* the same picture again: the page did not move */
        }
        let k = 24.min((h - fixed) / 3).max(4);
        let key = &hb[fixed..fixed + k];
        let found = (fixed + 1..ha.len().saturating_sub(k)).rev().find(|&p| &ha[p..p + k] == key && ha[p..].iter().zip(&hb[fixed..]).all(|(x, y)| x == y));
        match found {
            Some(p) => push_rows(&mut rows, b, (fixed + (ha.len() - p)) as u32),
            None => push_rows(&mut rows, b, fixed as u32),
        }
        prev = b.clone();
    }
    let cut = rows.len() >= max;
    let hgt = rows.len() as u32;
    let mut out = RgbaImage::new(w, hgt.max(1));
    for (y, r) in rows.iter().enumerate() {
        let start = y * (w * 4) as usize;
        out.as_mut()[start..start + r.len()].copy_from_slice(r);
    }
    Some((out, cut))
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
        s.frames.clear();
        s.gen = s.gen.wrapping_add(1);
        s.gen
    };
    /* the Done window is kept out of screenshots by Windows itself (content protection), and placed inside the
       monitor: below the region when there is room, otherwise at the monitor's top */
    let mon = xcap::Monitor::all().ok().and_then(|v| v.into_iter().nth(monitor));
    let (mx, my, mh) = mon.map(|m| (m.x().unwrap_or(0), m.y().unwrap_or(0), m.height().unwrap_or(1080) as i32)).unwrap_or((0, 0, 1080));
    let below = y + h as i32 + 20;
    let wy = if y > 140 { my + 20 } else if below + 90 < mh { my + below } else { my + 20 };
    if let Ok(win) = WebviewWindowBuilder::new(app, "scroll", WebviewUrl::App("index.html?view=scroll".into()))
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
        let _ = win.set_position(tauri::PhysicalPosition::new(mx + 20, wy));
        let _ = win.show();
    }
    let a = app.clone();
    std::thread::spawn(move || {
        /* the overlays have just been closed: give the screen a moment to show the page again */
        std::thread::sleep(std::time::Duration::from_millis(350));
        let started = std::time::Instant::now();
        loop {
            let st = a.state::<State>();
            {
                let s = st.lock().unwrap();
                /* 300 MB of frames is far past what one 16,000-pixel picture can hold, so stop there */
                let bytes: usize = s.frames.iter().map(|f| f.as_raw().len()).sum();
                if !s.active || s.gen != gen || started.elapsed().as_secs() > 300 || s.frames.len() >= 200 || bytes > 300 * 1024 * 1024 {
                    break;
                }
            }
            if let Some(m) = xcap::Monitor::all().ok().and_then(|v| v.into_iter().nth(monitor)) {
                if let Some(part) = crate::capture::grab_region(&m, x, y, w, h) {
                    let mut s = st.lock().unwrap();
                    if s.gen == gen && s.active && s.frames.last().map(|l| l.as_raw() != part.as_raw()).unwrap_or(true) {
                        s.frames.push(part);
                        let _ = a.emit("scroll-count", s.frames.len());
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
    s.frames = Vec::new();
}

/// Done: stitches what was grabbed and saves it in the active collection. `keep` false throws it away.
#[tauri::command(async)]
pub fn scroll_done(app: AppHandle, keep: bool) -> Result<String, String> {
    let frames = {
        let st = app.state::<State>();
        let mut s = st.lock().unwrap();
        s.active = false;
        std::mem::take(&mut s.frames)
    };
    if let Some(w) = app.get_webview_window("scroll") {
        let _ = w.destroy();
    }
    if !keep || frames.is_empty() {
        return Ok(String::new());
    }
    /* the Done window is gone by now, so an error is shown in Studio, never lost */
    finish(&app, frames).map_err(|e| {
        crate::studio::notify(&app, format!("The scrolling capture was not saved: {e}"));
        e
    })
}

fn finish(app: &AppHandle, frames: Vec<RgbaImage>) -> Result<String, String> {
    let (out, cut) = if frames.len() == 1 { (frames[0].clone(), false) } else { stitch(&frames).ok_or("Nothing to stitch.")? };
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
    let mut frames = vec![];
    let mut sizes = vec![];
    for f in &files {
        let bytes = crate::library::read_item(&app, &collection, f)?;
        /* sizes from the headers first, so too much is refused before it is opened */
        sizes.push(crate::library::dims(&bytes)?);
        stitch_fits(&sizes, None)?;
        frames.push(crate::library::decode(&bytes)?.to_rgba8());
    }
    let (out, _) = stitch(&frames).ok_or("Pick two or more pictures.")?;
    stitch_fits(&[], Some((out.width(), out.height())))?;
    let mut png = vec![];
    image::DynamicImage::ImageRgba8(out).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).map_err(|e| e.to_string())?;
    crate::library::save_png_as(&app, &collection, &png, "joined from pictures")
}

/// Stitch's limits: at most 1.5 GB of opened pictures, and a joined picture within the most pixels one picture may have.
fn stitch_fits(sizes: &[(u32, u32)], joined: Option<(u32, u32)>) -> Result<(), String> {
    const MAX_OPEN: u64 = 1536 * 1024 * 1024;
    let open: u64 = sizes.iter().map(|&(w, h)| u64::from(w) * u64::from(h) * 4).sum();
    if open > MAX_OPEN {
        return Err("Those pictures are too big to stitch together. Pick fewer.".into());
    }
    if joined.is_some_and(|(w, h)| u64::from(w) * u64::from(h) > crate::library::MAX_PIXELS) {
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
        assert!(stitch_fits(&[(4000, 4000); 20], None).is_ok());
        assert!(stitch_fits(&[(16_000, 7_000); 4], None).is_err());
        assert!(stitch_fits(&[], Some((10_000, 12_000))).is_ok());
        assert!(stitch_fits(&[], Some((16_000, 16_000))).is_err());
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
