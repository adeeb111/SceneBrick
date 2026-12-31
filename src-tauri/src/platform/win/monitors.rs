// The monitors, as Windows tells of them.
use crate::platform::Monitor;

pub fn monitors() -> Result<Vec<Monitor>, String> {
    let all = xcap::Monitor::all().map_err(|e| e.to_string())?;
    Ok(all
        .into_iter()
        .filter_map(|m| Some(Monitor { x: m.x().ok()?, y: m.y().ok()?, w: m.width().ok()?, h: m.height().ok()?, scale: m.scale_factor().unwrap_or(1.0), primary: m.is_primary().unwrap_or(false), k: 1.0, name: String::new(), look: m }))
        .collect())
}

/// One region of a monitor (in its pixels), kept inside the monitor. Only the region is grabbed, not the whole screen
/// (a 4K screen is 33 MB a grab); if that fails, the whole screen is grabbed and cut.
pub fn region(m: &Monitor, x: i32, y: i32, w: u32, h: u32) -> Option<image::RgbaImage> {
    let mon = &m.look;
    let (mw, mh) = (mon.width().ok()?, mon.height().ok()?);
    if mw == 0 || mh == 0 {
        return None;
    }
    let x = x.clamp(0, mw as i32 - 1) as u32;
    let y = y.clamp(0, mh as i32 - 1) as u32;
    let (w, h) = (w.clamp(1, mw - x), h.clamp(1, mh - y));
    if let Ok(img) = mon.capture_region(x, y, w, h) {
        if img.width() == w && img.height() == h {
            return Some(img);
        }
    }
    let img = mon.capture_image().ok()?;
    let x = x.min(img.width().saturating_sub(1));
    let y = y.min(img.height().saturating_sub(1));
    let (w, h) = (w.min(img.width() - x).max(1), h.min(img.height() - y).max(1));
    Some(image::imageops::crop_imm(&img, x, y, w, h).to_image())
}

/// Why the screen gave no picture, for a person.
pub fn no_picture(why: String) -> String {
    why
}
