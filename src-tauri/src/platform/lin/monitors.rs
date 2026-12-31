// The monitors on Linux. The capture library counts a monitor's place and size in points when the screen is scaled, and on
// Wayland the pixels of a picture and those windows are placed in differ. Windows stand where the X server says: that is asked.
use crate::platform::Monitor;

struct Area {
    name: String,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    primary: bool,
}

/// The monitors as the X server (or XWayland) has them, in the pixels windows are placed in.
fn areas() -> Option<Vec<Area>> {
    use x11rb::{connection::Connection, protocol::{randr::ConnectionExt as _, xproto::ConnectionExt as _}};
    let (c, n) = x11rb::connect(None).ok()?;
    let root = c.setup().roots.get(n)?.root;
    let all = c.randr_get_monitors(root, true).ok()?.reply().ok()?.monitors;
    Some(all.iter().map(|m| Area {
        name: c.get_atom_name(m.name).ok().and_then(|a| a.reply().ok()).map(|a| String::from_utf8_lossy(&a.name).to_string()).unwrap_or_default(),
        x: m.x.into(), y: m.y.into(), w: m.width.into(), h: m.height.into(), primary: m.primary,
    }).collect())
}

pub fn monitors() -> Result<Vec<Monitor>, String> {
    let all = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let areas = areas().unwrap_or_default();
    let alone = areas.len() == all.len();
    Ok(all
        .into_iter()
        .enumerate()
        .filter_map(|(i, m)| {
            let (x, y, w, h, scale) = (m.x().ok()?, m.y().ok()?, m.width().ok()?, m.height().ok()?, m.scale_factor().unwrap_or(1.0));
            let name = m.name().unwrap_or_default();
            let primary = m.is_primary().unwrap_or(false);
            /* by its name; where the two have other names for it, by its place in the list */
            let a = areas.iter().find(|a| !name.is_empty() && a.name == name).or_else(|| areas.get(i).filter(|_| alone));
            let friendly = m.friendly_name().ok().filter(|n| !n.is_empty()).unwrap_or(name.clone());
            Some(match a {
                Some(a) => Monitor { x: a.x, y: a.y, w: a.w, h: a.h, scale, primary: primary || a.primary, k: f64::from(w) * f64::from(scale) / f64::from(a.w.max(1)), name: friendly, look: m },
                None => Monitor { x, y, w, h, scale, primary, k: f64::from(scale), name: friendly, look: m },
            })
        })
        .map(|mut m| {
            /* on Xorg a picture has the monitor's own pixels; the points above were rounded */
            if !super::desktop::wayland() {
                m.k = 1.0;
            }
            m
        })
        .collect())
}

/// One region of a monitor, in its picture's pixels, kept inside it. The library cuts by points: here the picture is cut.
pub fn region(mon: &Monitor, x: i32, y: i32, w: u32, h: u32) -> Option<image::RgbaImage> {
    let img = mon.look.capture_image().ok()?;
    let (x, y) = (x.clamp(0, img.width() as i32 - 1) as u32, y.clamp(0, img.height() as i32 - 1) as u32);
    let (w, h) = (w.clamp(1, img.width() - x), h.clamp(1, img.height() - y));
    if (w, h) == img.dimensions() {
        return Some(img);
    }
    Some(image::imageops::crop_imm(&img, x, y, w, h).to_image())
}

/// Why the screen gave no picture, for a person.
pub fn no_picture(why: String) -> String {
    if super::desktop::wayland() { "The desktop did not hand over its screen. SceneBrick needs its screen sharing: PipeWire and xdg-desktop-portal.".into() } else { why }
}
