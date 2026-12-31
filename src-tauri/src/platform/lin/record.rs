// Screen video on Linux. The web view there can't ask for the screen, so ffmpeg (the system's own) records: on Xorg
// straight from the screen, on Wayland from the frames the desktop hands over once the person says yes. Pausing ends a
// piece and going on begins the next; at the end they are put behind each other without making them again. The take then
// goes the same way as on Windows (clip.rs): the person picks where it is kept, and nothing recorded is lost.
use crate::platform::monitors;
use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::AppHandle;

/// What is recorded: the monitor, and the part of its picture.
#[derive(Clone, Copy)]
struct What {
    m: usize,
    x: u32,
    y: u32,
    w: u32,
    h: u32,
    fps: u32,
}

/// One piece being written. Its ffmpeg ends when it is told to, or with SceneBrick.
struct Piece {
    child: Child,
    input: Option<ChildStdin>,
    feed: Option<(Arc<AtomicBool>, std::thread::JoinHandle<()>)>,
    said: Arc<Mutex<String>>,
}

struct Take {
    what: What,
    dir: PathBuf,
    name: String,
    pieces: Vec<PathBuf>,
    /// Pieces with nothing in them, so that no two have one name.
    empty: usize,
    now: Option<Piece>,
}

static TAKE: Mutex<Option<Take>> = Mutex::new(None);
fn take_now() -> std::sync::MutexGuard<'static, Option<Take>> {
    TAKE.lock().unwrap_or_else(|e| e.into_inner())
}

const MISSING: &str = "Screen video needs ffmpeg. Install it with: sudo apt install ffmpeg (Fedora: sudo dnf install ffmpeg-free)";

#[derive(Serialize)]
pub struct Screen {
    m: usize,
    name: String,
    w: u32,
    h: u32,
    primary: bool,
}

/// The monitors, to pick one.
#[tauri::command(async)]
pub fn rec_screens() -> Result<Vec<Screen>, String> {
    if Command::new("ffmpeg").arg("-version").stdout(Stdio::null()).stderr(Stdio::null()).status().is_err() {
        return Err(MISSING.into());
    }
    Ok(monitors()?.into_iter().enumerate().map(|(m, s)| Screen { m, w: (f64::from(s.w) * s.k).round() as u32, h: (f64::from(s.h) * s.k).round() as u32, primary: s.primary, name: s.name }).collect())
}

/// What a monitor shows now, to pick the part to record on.
#[tauri::command(async)]
pub fn rec_still(m: usize) -> Result<tauri::ipc::Response, String> {
    let img = monitors()?.get(m).ok_or("That monitor is gone.")?.look.capture_image().map_err(|e| super::monitors::no_picture(e.to_string()))?;
    let mut out = std::io::Cursor::new(vec![]);
    image::DynamicImage::ImageRgba8(img).to_rgb8().write_to(&mut out, image::ImageFormat::Jpeg).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(out.into_inner()))
}

/// The windows on that monitor, the top one first, in its picture's pixels: a click on one records it. None on Wayland.
#[tauri::command(async)]
pub fn rec_windows(m: usize) -> Vec<(i32, i32, i32, i32)> {
    let Some(on) = monitors().ok().and_then(|l| l.into_iter().nth(m)) else { return vec![] };
    let look = (on.x, on.y, on.w as i32, on.h as i32);
    let at = |n: i32| (f64::from(n) * on.k).round() as i32;
    super::screen::window_list()
        .iter()
        .filter_map(|w| crate::platform::inside((w.x, w.y, w.w as i32, w.h as i32), look))
        .map(|(l, t, r, b)| (at(l), at(t), at(r - l), at(b - t)))
        .collect()
}

#[tauri::command(async)]
pub fn rec_start(app: AppHandle, m: usize, x: u32, y: u32, w: u32, h: u32, fps: u32) -> Result<(), String> {
    let mut t = take_now();
    if t.is_some() {
        return Err("A recording is already going on.".into());
    }
    /* H.264 takes even sizes only */
    let what = What { m, x, y, w: w & !1, h: h & !1, fps: fps.clamp(5, 60) };
    if what.w < 16 || what.h < 16 {
        return Err("Pick a larger part.".into());
    }
    let mut new = Take { what, dir: crate::clip::part_dir(&app)?, name: format!("take-{}", crate::library::now_ms()), pieces: vec![], empty: 0, now: None };
    new.begin()?;
    *t = Some(new);
    Ok(())
}

#[tauri::command(async)]
pub fn rec_pause() -> Result<(), String> {
    take_now().as_mut().ok_or("Nothing is recording.")?.end(LONG)
}

#[tauri::command(async)]
pub fn rec_resume() -> Result<(), String> {
    let mut t = take_now();
    let t = t.as_mut().ok_or("Nothing is recording.")?;
    if t.now.is_some() { Ok(()) } else { t.begin() }
}

/// How many bytes there are so far; an error when the recording ended by itself.
#[tauri::command(async)]
pub fn rec_look() -> Result<u64, String> {
    let mut t = take_now();
    let t = t.as_mut().ok_or("Nothing is recording.")?;
    if let Some(p) = t.now.as_mut() {
        if p.child.try_wait().map_err(|e| e.to_string())?.is_some() {
            return Err(why(&p.said));
        }
    }
    Ok(t.pieces.iter().filter_map(|p| p.metadata().ok()).map(|m| m.len()).sum())
}

/// Ends the take. It is handed to clip.rs, whose `clip_finish` asks where to keep it.
#[tauri::command(async)]
pub fn rec_stop() -> Result<(), String> {
    let mut t = take_now().take().ok_or("Nothing is recording.")?;
    let ended = t.end(LONG);
    match t.join()? {
        Some(whole) => crate::clip::adopt(whole),
        None => ended.and(Err("Nothing was recorded.".into())),
    }
}

/// Whether a take is going on, or paused.
pub fn going() -> bool {
    take_now().is_some()
}

/// SceneBrick quits: the piece being written is closed and all of them stay where they are; the next start puts them
/// together (`rescue`), so quitting is never held up.
pub fn quitting() {
    if let Some(mut t) = take_now().take() {
        let _ = t.end(Duration::from_secs(2));
    }
}

/// Pieces a quit or a crash left behind become one take each again. Before `clip::rescue` looks at the folder.
pub fn rescue(dir: &Path) {
    let mut takes = std::collections::BTreeMap::<String, Vec<(u32, PathBuf)>>::new();
    for p in std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()) {
        let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
        /* a joining that never ended: its pieces are still there */
        if name.ends_with(JOINING) {
            let _ = std::fs::remove_file(&p);
        } else if let Some((take, n)) = name.strip_suffix(".mp4.part").and_then(|n| n.rsplit_once('-')).and_then(|(t, n)| Some((t.to_string(), n.parse::<u32>().ok()?))).filter(|(t, _)| t.contains('-')) {
            if p.metadata().is_ok_and(|m| m.len() < EMPTY) {
                let _ = std::fs::remove_file(&p);
            } else {
                takes.entry(take).or_default().push((n, p));
            }
        }
    }
    for (name, mut pieces) in takes {
        /* not the one being recorded now */
        if take_now().as_ref().is_some_and(|t| t.name == name) {
            continue;
        }
        pieces.sort();
        let _ = join(dir, &name, pieces.into_iter().map(|p| p.1).collect());
    }
}

const JOINING: &str = ".joining";
/// How long a piece may take to end: what is still to be written goes to the disk.
const LONG: Duration = Duration::from_secs(20);
/// An MP4 with no picture in it is smaller than this: only its beginning was written.
const EMPTY: u64 = 1500;

fn why(said: &Mutex<String>) -> String {
    let s = said.lock().unwrap_or_else(|e| e.into_inner());
    let last = s.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").trim();
    if s.contains("No space left") { "The disk is full, so the recording was stopped and saved.".into() } else { format!("The recording stopped{}", if last.is_empty() { ".".into() } else { format!(": {}", last.chars().take(200).collect::<String>()) }) }
}

/// Where the pictures come from on Wayland: the desktop's own stream, or, where it has none, one picture after another.
enum Frames {
    Stream(xcap::VideoRecorder, xcap::FrameReceiver),
    Looks(xcap::Monitor),
}

impl Frames {
    /// Also the first one with its width and height.
    fn open(on: xcap::Monitor) -> Result<(Frames, u32, u32, Vec<u8>), String> {
        let stream = || -> Result<(Frames, u32, u32, Vec<u8>), String> {
            let (rec, frames) = on.video_recorder().map_err(|e| e.to_string())?;
            rec.start().map_err(|e| e.to_string())?;
            /* the person may first have to say yes */
            let f = frames.recv_timeout(Duration::from_secs(60)).map_err(|e| e.to_string())?;
            Ok((Frames::Stream(rec, frames), f.width, f.height, f.raw))
        };
        stream().or_else(|why| {
            let i = on.capture_image().map_err(|_| format!("The desktop gave no picture: {why}"))?;
            Ok((Frames::Looks(on.clone()), i.width(), i.height(), i.into_raw()))
        })
    }

    fn newest(&mut self) -> Option<Vec<u8>> {
        match self {
            Frames::Stream(_, frames) => std::iter::from_fn(|| frames.try_recv().ok()).last().map(|f| f.raw),
            Frames::Looks(on) => on.capture_image().ok().map(|i| i.into_raw()),
        }
    }
}

impl Drop for Frames {
    fn drop(&mut self) {
        if let Frames::Stream(rec, _) = self {
            let _ = rec.stop();
        }
    }
}

impl Take {
    fn begin(&mut self) -> Result<(), String> {
        let w = self.what;
        let part = self.dir.join(format!("{}-{}.mp4.part", self.name, self.pieces.len() + self.empty + 1));
        let mut c = Command::new("ffmpeg");
        c.args(["-hide_banner", "-loglevel", "error", "-nostats", "-y"]);
        let fps = w.fps.to_string();
        let on = monitors()?.get(w.m).ok_or("That monitor is gone.")?.clone();
        let mut live = None;
        if super::desktop::wayland() {
            let (from, fw, fh, first) = Frames::open(on.look)?;
            /* picked on a still picture, which may be larger or smaller than what comes now */
            if w.x + w.w > fw || w.y + w.h > fh {
                return Err("The picture changed its size. Start again.".into());
            }
            c.args(["-f", "rawvideo", "-pixel_format", "rgba", "-video_size", &format!("{fw}x{fh}"), "-framerate", &fps, "-i", "pipe:0", "-vf", &format!("crop={}:{}:{}:{}", w.w, w.h, w.x, w.y)]);
            live = Some((from, first));
        } else {
            let show = std::env::var("DISPLAY").map_err(|_| "There is no screen to record.")?;
            c.args(["-f", "x11grab", "-draw_mouse", "1", "-framerate", &fps, "-video_size", &format!("{}x{}", w.w, w.h), "-i", &format!("{show}+{},{}", on.x + w.x as i32, on.y + w.y as i32)]);
        }
        /* in pieces a player can open at any moment: a power cut costs a second, not the take */
        c.args(["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-g", &(w.fps * 2).to_string(), "-movflags", "+frag_keyframe+empty_moov+default_base_moof", "-frag_duration", "1000000", "-flush_packets", "1", "-f", "mp4"]);
        c.arg(&part).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped());
        let mut child = super::tools::spawn_kept(c).map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { MISSING.to_string() } else { e.to_string() })?;
        let said = Arc::new(Mutex::new(String::new()));
        if let Some(err) = child.stderr.take() {
            let said = said.clone();
            std::thread::spawn(move || {
                for l in std::io::BufRead::lines(std::io::BufReader::new(err)).map_while(Result::ok) {
                    let mut s = said.lock().unwrap_or_else(|e| e.into_inner());
                    if s.len() < 20_000 {
                        s.push_str(&l);
                        s.push('\n');
                    }
                }
            });
        }
        let mut input = child.stdin.take();
        let feed = live.and_then(|(mut from, first)| {
            let mut to = input.take()?;
            let stop = Arc::new(AtomicBool::new(false));
            let s = stop.clone();
            let step = Duration::from_nanos(1_000_000_000 / u64::from(w.fps));
            /* the desktop sends a frame when something changed; the video wants one at every beat, so the last is repeated */
            let t = std::thread::spawn(move || {
                let (size, mut now, began, mut n) = (first.len(), first, Instant::now(), 0u32);
                while !s.load(SeqCst) {
                    if let Some(f) = from.newest().filter(|f| f.len() == size) {
                        now = f;
                    }
                    /* one for every beat that has passed: looking can take longer than one */
                    let due = (began.elapsed().as_nanos() / step.as_nanos()) as u32 + 1;
                    if (n..due).any(|_| to.write_all(&now).is_err()) {
                        break;
                    }
                    n = n.max(due);
                    if let Some(rest) = (step * n).checked_sub(began.elapsed()) {
                        std::thread::sleep(rest);
                    }
                }
            });
            Some((stop, t))
        });
        /* one that can't begin says so at once */
        std::thread::sleep(Duration::from_millis(250));
        if child.try_wait().ok().flatten().is_some() {
            std::thread::sleep(Duration::from_millis(50));
            let _ = std::fs::remove_file(&part);
            return Err(why(&said));
        }
        self.pieces.push(part);
        self.now = Some(Piece { child, input, feed, said });
        Ok(())
    }

    /// Ends the piece being written, and waits until it is whole.
    fn end(&mut self, most: Duration) -> Result<(), String> {
        let Some(mut p) = self.now.take() else { return Ok(()) };
        if let Some((stop, t)) = p.feed.take() {
            stop.store(true, SeqCst);
            let _ = t.join();
        }
        if let Some(mut i) = p.input.take() {
            let _ = i.write_all(b"q\n");
        }
        let until = Instant::now() + most;
        let ended = loop {
            match p.child.try_wait() {
                Ok(Some(s)) => break if s.success() { Ok(()) } else { Err(why(&p.said)) },
                Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(20)),
                _ => {
                    let _ = p.child.kill();
                    let _ = p.child.wait();
                    break Err("The recording did not end by itself.".into());
                }
            }
        };
        /* paused before its first picture: there is nothing in it, and nothing went wrong */
        if let Some(f) = self.pieces.last().filter(|f| f.metadata().map_or(0, |m| m.len()) < EMPTY) {
            let _ = std::fs::remove_file(f);
            self.pieces.pop();
            self.empty += 1;
            return if p.said.lock().unwrap_or_else(|e| e.into_inner()).contains("No space left") { ended } else { Ok(()) };
        }
        ended
    }

    fn join(self) -> Result<Option<PathBuf>, String> {
        join(&self.dir, &self.name, self.pieces)
    }
}

/// All pieces as one file; None when there is nothing in them.
fn join(dir: &Path, name: &str, pieces: Vec<PathBuf>) -> Result<Option<PathBuf>, String> {
    let good: Vec<PathBuf> = pieces.into_iter().filter(|p| p.metadata().is_ok_and(|m| m.len() >= EMPTY)).collect();
    let whole = dir.join(format!("{name}.mp4.part"));
    let Some(first) = good.first() else { return Ok(None) };
    /* one piece is the take already (`clip::index` gives it its length) */
    if good.len() == 1 {
        return std::fs::rename(first, &whole).map(|_| Some(whole)).map_err(|e| e.to_string());
    }
    let made = dir.join(format!("{name}{JOINING}"));
    let list: String = good.iter().map(|p| format!("file 'file:{}'\n", p.to_string_lossy().replace('\'', "'\\''"))).collect();
    let mut c = Command::new("ffmpeg");
    c.args(["-hide_banner", "-loglevel", "error", "-y", "-protocol_whitelist", "file,pipe", "-f", "concat", "-safe", "0", "-i", "pipe:0", "-c", "copy", "-f", "mp4"]).arg(&made).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null());
    let ok = super::tools::spawn_kept(c).is_ok_and(|mut c| {
        /* the list goes in and its end is told by letting go */
        let sent = c.stdin.take().is_some_and(|mut i| i.write_all(list.as_bytes()).is_ok());
        c.wait().is_ok_and(|s| s.success()) && sent
    });
    if !ok || std::fs::rename(&made, &whole).is_err() {
        /* the disk may be full. Each piece plays by itself */
        let _ = std::fs::remove_file(&made);
        return Err(format!("The parts of the video could not be put together. They are in {} and come to Videos the next time SceneBrick starts.", dir.display()));
    }
    for p in &good {
        let _ = std::fs::remove_file(p);
    }
    Ok(Some(whole))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pieces_left_behind_are_one_take_again() {
        if Command::new("ffmpeg").arg("-version").stdout(Stdio::null()).status().is_err() {
            return;
        }
        let d = std::env::temp_dir().join(format!("sb-rec it's {}", crate::library::now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        for n in [1, 2, 10] {
            let ok = Command::new("ffmpeg").args(["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=64x64:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-f", "mp4"]).arg(d.join(format!("take-5-{n}.mp4.part"))).status().unwrap().success();
            assert!(ok);
        }
        std::fs::write(d.join("take-5-11.mp4.part"), b"only a beginning").unwrap();
        std::fs::write(d.join("take-5.joining"), b"half").unwrap();
        std::fs::write(d.join("take-7.mp4.part"), b"another take, whole").unwrap();
        rescue(&d);
        let mut left: Vec<String> = std::fs::read_dir(&d).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        left.sort();
        assert_eq!(left, ["take-5.mp4.part", "take-7.mp4.part"]);
        std::fs::remove_dir_all(&d).unwrap();
    }
}
