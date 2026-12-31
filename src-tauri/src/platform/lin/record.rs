// Screen video on Linux. The web view there can't ask for the screen, so ffmpeg (the system's own) records: on Xorg
// straight from the screen, on Wayland from the frames the desktop hands over once the person says yes. Pausing ends a
// piece and going on begins the next; at the end they are put behind each other without making them again. The take then
// goes the same way as on Windows (clip.rs): the person picks where it is kept, and nothing recorded is lost.
use serde::Serialize;
use std::io::Write;
use std::path::PathBuf;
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
    now: Option<Piece>,
}

static TAKE: Mutex<Option<Take>> = Mutex::new(None);
fn take_now() -> std::sync::MutexGuard<'static, Option<Take>> {
    TAKE.lock().unwrap_or_else(|e| e.into_inner())
}

const MISSING: &str = "Screen video needs ffmpeg. Install it with: sudo apt install ffmpeg";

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
    let all = xcap::Monitor::all().map_err(|e| e.to_string())?;
    Ok(all.iter().enumerate().filter_map(|(m, s)| Some(Screen { m, name: s.friendly_name().or_else(|_| s.name()).unwrap_or_default(), w: s.width().ok()?, h: s.height().ok()?, primary: s.is_primary().unwrap_or(false) })).collect())
}

/// What a monitor shows now, to pick the part to record on.
#[tauri::command(async)]
pub fn rec_still(m: usize) -> Result<tauri::ipc::Response, String> {
    let all = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let img = all.get(m).ok_or("That monitor is gone.")?.capture_image().map_err(|e| e.to_string())?;
    let mut out = std::io::Cursor::new(vec![]);
    image::DynamicImage::ImageRgba8(img).to_rgb8().write_to(&mut out, image::ImageFormat::Jpeg).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(out.into_inner()))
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
    let mut new = Take { what, dir: crate::clip::part_dir(&app)?, name: format!("take-{}", crate::library::now_ms()), pieces: vec![], now: None };
    new.begin()?;
    *t = Some(new);
    Ok(())
}

#[tauri::command(async)]
pub fn rec_pause() -> Result<(), String> {
    take_now().as_mut().ok_or("Nothing is recording.")?.end()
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
    let ended = t.end();
    let whole = t.join()?;
    if whole.metadata().map(|m| m.len()).unwrap_or(0) == 0 {
        let _ = std::fs::remove_file(&whole);
        return ended.and(Err("Nothing was recorded.".into()));
    }
    crate::clip::adopt(whole)
}

/// Studio closed or SceneBrick quits: what is recorded is kept.
pub fn over() {
    let _ = rec_stop();
}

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
        let part = self.dir.join(format!("{}-{}.mp4.part", self.name, self.pieces.len() + 1));
        let mut c = Command::new("ffmpeg");
        c.args(["-hide_banner", "-loglevel", "error", "-nostats", "-y"]);
        let fps = w.fps.to_string();
        let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
        let on = monitors.get(w.m).ok_or("That monitor is gone.")?.clone();
        let mut live = None;
        if super::desktop::wayland() {
            let (from, fw, fh, first) = Frames::open(on)?;
            /* picked on a still picture, which may be larger or smaller than what comes now */
            if w.x + w.w > fw || w.y + w.h > fh {
                return Err("The picture changed its size. Start again.".into());
            }
            c.args(["-f", "rawvideo", "-pixel_format", "rgba", "-video_size", &format!("{fw}x{fh}"), "-framerate", &fps, "-i", "pipe:0", "-vf", &format!("crop={}:{}:{}:{}", w.w, w.h, w.x, w.y)]);
            live = Some((from, first));
        } else {
            let (mx, my) = (on.x().map_err(|e| e.to_string())?, on.y().map_err(|e| e.to_string())?);
            let show = std::env::var("DISPLAY").map_err(|_| "There is no screen to record.")?;
            c.args(["-f", "x11grab", "-draw_mouse", "1", "-framerate", &fps, "-video_size", &format!("{}x{}", w.w, w.h), "-i", &format!("{show}+{},{}", mx + w.x as i32, my + w.y as i32)]);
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
    fn end(&mut self) -> Result<(), String> {
        let Some(mut p) = self.now.take() else { return Ok(()) };
        if let Some((stop, t)) = p.feed.take() {
            stop.store(true, SeqCst);
            let _ = t.join();
        }
        if let Some(mut i) = p.input.take() {
            let _ = i.write_all(b"q\n");
        }
        let until = Instant::now() + Duration::from_secs(15);
        loop {
            match p.child.try_wait() {
                Ok(Some(s)) => return if s.success() { Ok(()) } else { Err(why(&p.said)) },
                Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(20)),
                _ => {
                    let _ = p.child.kill();
                    let _ = p.child.wait();
                    return Err("The recording did not end by itself.".into());
                }
            }
        }
    }

    /// All pieces as one file.
    fn join(self) -> Result<PathBuf, String> {
        let good: Vec<PathBuf> = self.pieces.into_iter().filter(|p| p.metadata().is_ok_and(|m| m.len() > 0)).collect();
        let whole = self.dir.join(format!("{}.mp4.part", self.name));
        let Some(first) = good.first() else { return std::fs::write(&whole, b"").map(|_| whole).map_err(|e| e.to_string()) };
        let list = self.dir.join(format!("{}.txt", self.name));
        let text: String = good.iter().map(|p| format!("file '{}'\n", p.to_string_lossy().replace('\'', "'\\''"))).collect();
        std::fs::write(&list, text).map_err(|e| e.to_string())?;
        let ok = Command::new("ffmpeg").args(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "concat", "-safe", "0", "-i"]).arg(&list).args(["-c", "copy", "-movflags", "+faststart", "-f", "mp4"]).arg(&whole).status().is_ok_and(|s| s.success());
        let _ = std::fs::remove_file(&list);
        if !ok {
            /* the disk may be full: the pieces play by themselves, and the first one is the take */
            let _ = std::fs::remove_file(&whole);
            return if good.len() == 1 { std::fs::rename(first, &whole).map(|_| whole).map_err(|e| e.to_string()) } else { Err(format!("The pieces could not be joined. They are here: {}", self.dir.display())) };
        }
        for p in &good {
            let _ = std::fs::remove_file(p);
        }
        Ok(whole)
    }
}
