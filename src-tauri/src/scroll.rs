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
/// is kept once. Pictures of different widths are joined at the narrowest width.
pub fn stitch(frames: &[RgbaImage]) -> Option<RgbaImage> {
    let first = frames.first()?;
    let w = frames.iter().map(|f| f.width()).min()?;
    let mut rows: Vec<Vec<u8>> = vec![];
    let push_rows = |rows: &mut Vec<Vec<u8>>, img: &RgbaImage, from: u32| {
        for y in from..img.height() {
            let start = (y * img.width() * 4) as usize;
            rows.push(img.as_raw()[start..start + (w * 4) as usize].to_vec());
        }
    };
    push_rows(&mut rows, first, 0);
    let mut prev = first.clone();
    for b in &frames[1..] {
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
    let hgt = (rows.len() as u32).min(crate::library::MAX_SIDE);
    let mut out = RgbaImage::new(w, hgt);
    for (y, r) in rows.iter().take(hgt as usize).enumerate() {
        let start = y * (w * 4) as usize;
        out.as_mut()[start..start + r.len()].copy_from_slice(r);
    }
    Some(out)
}

/// Starts grabbing the region (in that monitor's pixels) and shows the small Done window.
pub fn start(app: &AppHandle, monitor: usize, x: i32, y: i32, w: u32, h: u32) {
    {
        let st = app.state::<State>();
        let mut s = st.lock().unwrap();
        if s.active {
            return;
        }
        s.active = true;
        s.frames.clear();
    }
    /* the little Done window sits outside the region being grabbed, so it never ends up in the picture */
    let (mx, my) = xcap::Monitor::all().ok().and_then(|v| v.into_iter().nth(monitor)).map(|m| (m.x().unwrap_or(0), m.y().unwrap_or(0))).unwrap_or((0, 0));
    let wy = if y > 140 { my + 20 } else { my + y + h as i32 + 20 };
    if let Ok(win) = WebviewWindowBuilder::new(app, "scroll", WebviewUrl::App("index.html?view=scroll".into()))
        .title("SceneBrick scrolling capture")
        .inner_size(330.0, 64.0)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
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
                if !s.active || started.elapsed().as_secs() > 300 || s.frames.len() >= 200 || bytes > 300 * 1024 * 1024 {
                    break;
                }
            }
            if let Some(m) = xcap::Monitor::all().ok().and_then(|v| v.into_iter().nth(monitor)) {
                if let Ok(img) = m.capture_image() {
                    let x = x.clamp(0, img.width() as i32 - 1) as u32;
                    let y = y.clamp(0, img.height() as i32 - 1) as u32;
                    let part = image::imageops::crop_imm(&img, x, y, w.min(img.width() - x), h.min(img.height() - y)).to_image();
                    let mut s = st.lock().unwrap();
                    if s.frames.last().map(|l| l.as_raw() != part.as_raw()).unwrap_or(true) {
                        s.frames.push(part);
                        let _ = a.emit("scroll-count", s.frames.len());
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(600));
        }
        a.state::<State>().lock().unwrap().active = false;
    });
}

/// The Done window closed some other way: stop grabbing and drop the frames.
pub fn gone(app: &AppHandle) {
    let st = app.state::<State>();
    let mut s = st.lock().unwrap();
    s.active = false;
    s.frames = Vec::new();
}

/// Done: stitches what was grabbed and saves it in the active collection. `keep` false throws it away.
#[tauri::command]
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
    let out = stitch(&frames).ok_or("Nothing to stitch.")?;
    let mut png = vec![];
    image::DynamicImage::ImageRgba8(out).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).map_err(|e| e.to_string())?;
    let msg = crate::capture::deliver(&app, "tray", png, None)?;
    let _ = app.emit("toast", &msg);
    crate::studio::open(&app, Some("collect".into()));
    Ok(msg)
}

/// Collect's Stitch: joins the picked pictures (in their order) into one tall picture.
#[tauri::command]
pub fn lib_stitch(app: AppHandle, collection: String, files: Vec<String>) -> Result<crate::library::Item, String> {
    let mut frames = vec![];
    for f in &files {
        let bytes = crate::library::read_item(&app, &collection, f)?;
        frames.push(crate::library::decode(&bytes)?.to_rgba8());
    }
    let out = stitch(&frames).ok_or("Pick two or more pictures.")?;
    let mut png = vec![];
    image::DynamicImage::ImageRgba8(out).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).map_err(|e| e.to_string())?;
    crate::library::save_png(&app, &collection, &png, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(rows: u32, from: u32) -> RgbaImage {
        RgbaImage::from_fn(40, rows, |x, y| { let v = ((y + from) * 37 % 251) as u8; image::Rgba([v, (x as u8).wrapping_mul(3) ^ v, 255 - v, 255]) })
    }

    #[test]
    fn joins_overlapping_frames() {
        let a = page(100, 0);
        let b = page(100, 60);
        let c = page(100, 120);
        let out = stitch(&[a, b.clone(), b, c]).unwrap();
        assert_eq!(out.height(), 220);
        assert_eq!(out.get_pixel(5, 219), page(100, 120).get_pixel(5, 99));
    }
}
