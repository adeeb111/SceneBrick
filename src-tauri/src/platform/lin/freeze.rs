// The freeze screen (win/freeze.rs) hides how long a Windows web view takes to show. Here the capture screen itself comes up
// with the picture that was taken at the key, so there is none.
use crate::platform::Pane;

pub fn show(_app: &tauri::AppHandle, _gen: u32, _panes: Vec<Pane>) {}
pub fn close(_index: usize, _gen: u32) {}
pub fn close_to(_index: usize, _gen: u32, _keys_to: isize) {}
pub fn close_all() {}
