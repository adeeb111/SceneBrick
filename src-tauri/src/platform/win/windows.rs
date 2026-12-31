// Windows over a monitor and in a corner: Windows leaves them where they are put.
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

pub fn cover(_w: &WebviewWindow) {}
pub fn above(_w: &WebviewWindow) {}
pub fn small(_w: &WebviewWindow) {}

pub fn over(w: &WebviewWindow, (x, y, wide, high): (i32, i32, u32, u32)) {
    let _ = w.set_position(PhysicalPosition::new(x, y));
    let _ = w.set_size(PhysicalSize::new(wide, high));
}

pub fn see_through() -> bool {
    true
}

/// Windows gives the keyboard back by itself.
pub fn keys_back() {}
