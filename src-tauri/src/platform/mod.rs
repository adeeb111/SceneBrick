// Everything that differs between the systems SceneBrick runs on. The rest of the program never asks which one it is on: it
// calls what is listed here, and `win/` and `lin/` each have all of it. A function one of them lacks doesn't compile, so a
// change to the shared code reaches everyone, and a new system is a new folder. `tests/platform.test.ts` keeps it that way.
use std::sync::Arc;

#[cfg(windows)]
#[path = "win/mod.rs"]
mod here;
#[cfg(target_os = "linux")]
#[path = "lin/mod.rs"]
mod here;

/* the capture screen: its keys, its memory, its picture, the mouse, the windows that can be picked */
pub use here::screen::{app_version, before_grab, card_window, cursor_now, ease, give, handle, keys_to_page, still, watch_page, window_list};
/* windows over a monitor, on top, in a corner; who has the keyboard */
pub use here::windows::{above, cover, keys_back, over, see_through, small};
/* the monitors, and what they show */
pub use here::monitors::{monitors, no_picture, region};
/* the picture shown at once until the capture screen is ready; live pins; the taskbar's list */
pub use here::{freeze, jumplist, live};
/* how this copy was installed, and what that changes */
pub use here::packaged;
/* the capture key and who else has it */
pub use here::keys;
/* starting with the computer, opening things, the Trash */
pub use here::start::{autostart_on, before_windows, front, open_default_apps, open_link, open_path, pdfbrick_exe, recycle, set_autostart};
/* fonts of the system, by the file name Windows gives them */
pub use here::fonts::system_font;
/* Live Draw's windows */
pub use here::livedraw::{forget_front, show_live};
/* programs for Draw's AI tools */
pub use here::tools::{spawn_tool, Job};
/* handing pictures to other programs */
pub use here::share::{share, start_drag};
/* the tray */
pub use here::tray::{tray, tray_key};
/* screen video, where the web view can't record the screen itself */
pub use here::record;
/* the yes card for AI apps, where AppDoor has none of its own */
pub use here::card::ask_yes;

/// One monitor. Its place and size are in the pixels windows are placed in, whatever the scaling; `k`: how many pixels its
/// picture has for each of those (1 nearly everywhere).
#[derive(Clone)]
pub struct Monitor {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub scale: f32,
    pub primary: bool,
    pub k: f64,
    #[cfg_attr(windows, allow(dead_code))]
    pub name: String,
    pub look: xcap::Monitor,
}

/// Whether a small window has to be one that can be resized: on Linux one that can't be by hand can't be by the program
/// either, and is never smaller than 200 points.
pub const GROWS: bool = cfg!(target_os = "linux");
/// Whether a small window comes up by being made; elsewhere `small` shows it.
pub const SHOWS: bool = cfg!(windows);

/// Whether a program is found on PATH by trying endings (npx is npx.cmd on Windows).
pub const ENDINGS: bool = cfg!(windows);

/// One monitor's picture for the freeze screen: where the monitor is (screen pixels) and its picture (RGBA).
#[cfg_attr(target_os = "linux", allow(dead_code))]
pub struct Pane {
    pub index: usize,
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub iw: u32,
    pub ih: u32,
    /// Shared with the capture, so nothing is copied before the first window shows.
    pub rgba: Arc<Vec<u8>>,
}

/// Red and blue change places, in one pass over whole pixels.
pub fn to_bgra(rgba: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; rgba.len()];
    for (o, p) in out.as_chunks_mut::<4>().0.iter_mut().zip(rgba.as_chunks::<4>().0) {
        *o = [p[2], p[1], p[0], p[3]];
    }
    out
}

/// The part of a window's inside a region covers: both in screen pixels, the answer from the inside's own corner.
pub fn inside(region: (i32, i32, i32, i32), client: (i32, i32, i32, i32)) -> Option<(i32, i32, i32, i32)> {
    let (l, t) = ((region.0 - client.0).max(0), (region.1 - client.1).max(0));
    let (r, b) = ((region.0 + region.2 - client.0).min(client.2), (region.1 + region.3 - client.1).min(client.3));
    (r - l >= 16 && b - t >= 16).then_some((l, t, r, b))
}

#[cfg(test)]
mod tests {
    #[test]
    fn red_and_blue_change_places_and_nothing_else() {
        assert_eq!(super::to_bgra(&[1, 2, 3, 4, 5, 6, 7, 8]), [3, 2, 1, 4, 7, 6, 5, 8]);
    }

    #[test]
    fn a_live_pin_shows_only_the_inside_of_its_window() {
        /* the window's inside starts at 100, 80 and is 800 by 600 */
        let c = (100, 80, 800, 600);
        assert_eq!(super::inside((150, 100, 200, 50), c), Some((50, 20, 250, 70)));
        assert_eq!(super::inside((90, 40, 200, 100), c), Some((0, 0, 190, 60)), "its title bar is left out");
        assert_eq!(super::inside((850, 640, 300, 300), c), Some((750, 560, 800, 600)));
        assert_eq!(super::inside((100, 40, 200, 40), c), None, "only the title bar");
    }
}
