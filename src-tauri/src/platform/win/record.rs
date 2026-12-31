// Screen video on Windows is WebView2's own (src/studio/clip.ts): none of these is asked here.
use serde::Serialize;

#[derive(Serialize)]
pub struct Screen {}

const NOT_HERE: &str = "Screen video is recorded by the page here.";

#[tauri::command]
pub fn rec_screens() -> Result<Vec<Screen>, String> {
    Err(NOT_HERE.into())
}
#[tauri::command]
pub fn rec_still(_m: usize) -> Result<tauri::ipc::Response, String> {
    Err(NOT_HERE.into())
}
#[tauri::command]
pub fn rec_windows(_m: usize) -> Vec<(i32, i32, i32, i32)> {
    vec![]
}
#[tauri::command]
pub fn rec_start(_app: tauri::AppHandle, _m: usize, _x: u32, _y: u32, _w: u32, _h: u32, _fps: u32) -> Result<(), String> {
    Err(NOT_HERE.into())
}
#[tauri::command]
pub fn rec_pause() -> Result<(), String> {
    Err(NOT_HERE.into())
}
#[tauri::command]
pub fn rec_resume() -> Result<(), String> {
    Err(NOT_HERE.into())
}
#[tauri::command]
pub fn rec_look() -> Result<u64, String> {
    Err(NOT_HERE.into())
}
#[tauri::command]
pub fn rec_stop() -> Result<(), String> {
    Err(NOT_HERE.into())
}

pub fn going() -> bool {
    false
}
pub fn quitting() {}
pub fn rescue(_dir: &std::path::Path) {}
