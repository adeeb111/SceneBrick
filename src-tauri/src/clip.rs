// Screen video: the page sends the recording in one-second pieces and they go straight to a file, so a long take never
// sits in memory. At the end the person picks where it goes. A recording is never thrown away by accident: Cancel in
// the save dialog keeps it in Videos\SceneBrick.
use serde::Serialize;
use std::io::Write;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

/// The take being written: its temporary file and how many bytes it holds.
static CURRENT: std::sync::Mutex<Option<(PathBuf, std::fs::File, u64)>> = std::sync::Mutex::new(None);

/// 32 GB is several hours of 1080p. Past it the page stops the recording and saves what it has.
const MAX_BYTES: u64 = 32 * 1024 * 1024 * 1024;

pub(crate) fn part_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("recordings");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Takes left behind by a crash or a power cut go to Videos\SceneBrick; empty ones are removed. Runs at start.
pub fn rescue(app: &AppHandle) {
    if let Ok(d) = part_dir(app) {
        crate::platform::record::rescue(&d);
    }
    let Ok(rd) = part_dir(app).and_then(|d| std::fs::read_dir(d).map_err(|e| e.to_string())) else { return };
    for e in rd.flatten() {
        let p = e.path();
        /* the one being recorded now is not left behind */
        if CURRENT.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|c| c.0 == p) {
            continue;
        }
        if e.metadata().is_ok_and(|m| m.len() == 0) {
            let _ = std::fs::remove_file(&p);
            continue;
        }
        index(&p);
        if let Ok(dest) = kept_path(&format!("video {}.{}", stamp(), ext_of(&p))) {
            let _ = move_file(&p, &dest);
        }
    }
}

/// A finished take gets its length and its list of frames, so players show how long it is and can skip around. A take
/// that can't be read stays as it was recorded.
fn index(part: &std::path::Path) {
    if ext_of(part) == "mp4" {
        let _ = crate::mp4::index(part);
    }
}

fn ext_of(part: &std::path::Path) -> &'static str {
    if part.to_string_lossy().contains(".mp4.") { "mp4" } else { "webm" }
}

/// SceneBrick is quitting: a take being recorded is closed and kept. Only renamed: one that would have to be copied to
/// another drive waits for the next start (`rescue`), so quitting is never held up.
pub fn quitting() {
    crate::platform::record::quitting();
    let Some((part, file, len)) = CURRENT.lock().unwrap_or_else(|e| e.into_inner()).take() else { return };
    let _ = file.sync_all();
    drop(file);
    if len == 0 {
        let _ = std::fs::remove_file(&part);
        return;
    }
    index(&part);
    if let Ok(dest) = kept_path(&format!("video {}.{}", stamp(), ext_of(&part))) {
        let _ = std::fs::rename(&part, &dest);
    }
}

/// A take that was written another way (record.rs) is closed and offered like the others.
#[cfg_attr(windows, allow(dead_code))]
pub(crate) fn adopt(part: PathBuf) -> Result<(), String> {
    let mut cur = CURRENT.lock().unwrap_or_else(|e| e.into_inner());
    if cur.is_some() {
        return Err("A recording is already being saved.".into());
    }
    let len = part.metadata().map_err(|e| e.to_string())?.len();
    let file = std::fs::OpenOptions::new().append(true).open(&part).map_err(|e| e.to_string())?;
    *cur = Some((part, file, len));
    Ok(())
}

/// Starts a take. Each take has its own file, so a new one never touches the last one's file.
#[tauri::command(async)]
pub fn clip_begin(app: AppHandle, ext: String) -> Result<(), String> {
    let ext = if ext == "mp4" { "mp4" } else { "webm" };
    let mut cur = CURRENT.lock().unwrap();
    if cur.is_some() {
        return Err("A recording is already being saved.".into());
    }
    let path = part_dir(&app)?.join(format!("take-{}.{ext}.part", crate::library::now_ms()));
    let file = std::fs::File::create(&path).map_err(|e| e.to_string())?;
    *cur = Some((path, file, 0));
    Ok(())
}

#[tauri::command(async)]
pub fn clip_append(request: tauri::ipc::Request) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("No video data.".into()) };
    let mut cur = CURRENT.lock().unwrap();
    let Some((_, file, len)) = cur.as_mut() else { return Err("Nothing is recording.".into()) };
    if *len + bytes.len() as u64 > MAX_BYTES {
        return Err("The recording reached 32 GB, so it was stopped and saved.".into());
    }
    file.write_all(bytes).map_err(|e| format!("The disk is full or not writable ({e}), so the recording was stopped and saved."))?;
    *len += bytes.len() as u64;
    Ok(())
}

#[derive(Serialize)]
pub struct Saved {
    path: String,
    /// True when the person cancelled the save dialog and the video was kept in Videos\SceneBrick instead.
    kept: bool,
}

fn move_file(from: &PathBuf, to: &PathBuf) -> Result<(), String> {
    if std::fs::rename(from, to).is_err() {
        /* another drive: copy, then remove the temporary file */
        /* under another name until all of it is there: SceneBrick can be quit while it copies */
        let half = to.with_file_name(format!("{}.part", to.file_name().unwrap_or_default().to_string_lossy()));
        if let Err(e) = std::fs::copy(from, &half).and_then(|_| std::fs::rename(&half, to)) {
            let _ = std::fs::remove_file(&half);
            return Err(e.to_string());
        }
        let _ = std::fs::remove_file(from);
    }
    Ok(())
}

/// Closes the file and asks where to keep it.
#[tauri::command]
pub async fn clip_finish(app: AppHandle, name: String) -> Result<Saved, String> {
    use tauri_plugin_dialog::DialogExt;
    let Some((part, file, len)) = CURRENT.lock().unwrap().take() else { return Err("Nothing was recorded.".into()) };
    file.sync_all().map_err(|e| e.to_string())?;
    drop(file);
    if len == 0 {
        let _ = std::fs::remove_file(&part);
        return Err("Nothing was recorded.".into());
    }
    index(&part);
    let ext = ext_of(&part);
    let name = crate::library::clean_file_name(&name, ext, "video");
    let pick = app.dialog().file().set_directory(crate::library::root(&app)).set_file_name(&name).add_filter(ext.to_uppercase(), &[ext]).blocking_save_file().and_then(|p| p.into_path().ok()).map(|p| crate::library::ended(p, ext));
    /* never over a file in a collection: the take is kept in Videos instead */
    if let Some(dest) = pick.filter(|d| !crate::library::is_kept(&app, d)) {
        /* a full or missing drive: the take is kept in Videos\SceneBrick instead */
        if move_file(&part, &dest).is_ok() {
            return Ok(Saved { path: dest.to_string_lossy().to_string(), kept: false });
        }
    }
    let dest = kept_path(&name)?;
    move_file(&part, &dest).map_err(|e| format!("The video could not be saved ({e}). It is still here: {}", part.display()))?;
    Ok(Saved { path: dest.to_string_lossy().to_string(), kept: true })
}

/// Where a take goes when no place was picked: Videos\SceneBrick, under a name not taken yet.
fn kept_path(name: &str) -> Result<PathBuf, String> {
    let dir = dirs::video_dir().or_else(|| dirs::home_dir().map(|h| h.join("Videos"))).ok_or("No Videos folder.")?.join("SceneBrick");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(free_name(&dir, name))
}

/// `name`, or "name (2)", "name (3)" … when a file of that name is there: moving onto it would replace it.
fn free_name(dir: &std::path::Path, name: &str) -> PathBuf {
    let (stem, ext) = name.rsplit_once('.').map_or((name, String::new()), |(a, b)| (a, format!(".{b}")));
    let mut p = dir.join(name);
    let mut k = 2;
    while p.exists() {
        p = dir.join(format!("{stem} ({k}){ext}"));
        k += 1;
    }
    p
}

/// Studio closed while recording: the take is closed and kept in Videos\SceneBrick (an empty one is removed), so
/// nothing recorded is lost and the next recording can start.
pub fn studio_gone() {
    /* a take that is still being recorded ends first; off the window's thread, as putting it together can take a while */
    if crate::platform::record::going() {
        std::thread::spawn(|| {
            if crate::platform::record::rec_stop().is_ok() {
                keep();
            }
        });
        return;
    }
    keep();
}

fn keep() {
    let Some((part, file, len)) = CURRENT.lock().unwrap_or_else(|e| e.into_inner()).take() else { return };
    /* off the window's thread: a long take may have to be copied to another drive */
    std::thread::spawn(move || {
        let _ = file.sync_all();
        drop(file);
        if len == 0 {
            let _ = std::fs::remove_file(&part);
            return;
        }
        index(&part);
        if let Ok(dest) = kept_path(&format!("video {}.{}", stamp(), ext_of(&part))) {
            let _ = move_file(&part, &dest);
        }
    });
}

/// The local date and time for a file name, e.g. 2026-12-07-14-05-09.
fn stamp() -> String {
    let t = time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc());
    format!("{:04}-{:02}-{:02}-{:02}-{:02}-{:02}", t.year(), u8::from(t.month()), t.day(), t.hour(), t.minute(), t.second())
}

/// A take that never started properly (sharing stopped before the first piece): nothing to keep.
#[tauri::command]
pub fn clip_abort() {
    if let Some((p, _, len)) = CURRENT.lock().unwrap().take() {
        if len == 0 {
            let _ = std::fs::remove_file(p);
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_kept_take_never_replaces_another() {
        let d = std::env::temp_dir().join(format!("sb-clip-{}", crate::library::now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        assert_eq!(super::free_name(&d, "video 1.webm"), d.join("video 1.webm"));
        std::fs::write(d.join("video 1.webm"), b"x").unwrap();
        assert_eq!(super::free_name(&d, "video 1.webm"), d.join("video 1 (2).webm"));
        std::fs::write(d.join("video 1 (2).webm"), b"x").unwrap();
        assert_eq!(super::free_name(&d, "video 1.webm"), d.join("video 1 (3).webm"));
        let _ = std::fs::remove_dir_all(&d);
    }
}
