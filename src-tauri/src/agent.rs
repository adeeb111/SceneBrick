// The hidden page that works out an AI app's questions (src/agent): comparing, reading text, hiding private details. It is
// the app's own page with the app's own engines, opened in the `--mcp` process when a question needs it and closed a
// minute after the last. What it may read is decided before it is asked (mcp.rs): it gets the pictures of one question,
// by number, and has no other way to the screenshots folder.
use serde::Serialize;
use serde_json::Value;
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "agent";
const IDLE: Duration = Duration::from_secs(60);

/// A picture handed over with a question: its collection, its file, and whether the small one is enough.
#[derive(Clone)]
pub struct Pic {
    pub collection: String,
    pub file: String,
    pub thumb: bool,
    /// one not saved yet: this is it
    pub bytes: Option<Vec<u8>>,
}

#[derive(Serialize, Clone)]
pub struct Job {
    id: u64,
    kind: String,
    ask: Value,
}

/// What the page gave back: the answer, and a picture (base64) if there is one.
pub type Done = Result<(Value, Option<String>), String>;

#[derive(Default)]
struct Inner {
    next: u64,
    job: Option<Job>,
    /// The question being worked on, and its pictures.
    now: u64,
    pics: Vec<Pic>,
    done: Option<Done>,
    /// The page has asked for work, so it is there.
    alive: bool,
    used: Option<Instant>,
    /// Counts pages: what one that is closed still waits for is not for the next.
    page: u64,
}

#[derive(Default)]
pub struct Engine {
    inner: Mutex<Inner>,
    bell: Condvar,
    /// Held while a question runs and while the page is closed, so it is never closed under one.
    gate: Mutex<()>,
}

/// Asks the page one question and waits for its answer. Any failure is an error, never a half-hidden answer.
pub fn ask(app: &AppHandle, kind: &str, ask: Value, pics: Vec<Pic>, wait: Duration, go: &dyn Fn() -> Result<(), String>) -> Done {
    let e = app.state::<Engine>();
    /* waiting behind another question: one given up meanwhile goes, and does not run after all */
    let _gate = loop {
        match e.gate.try_lock() {
            Ok(g) => break g,
            Err(std::sync::TryLockError::Poisoned(p)) => break p.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => {
                go()?;
                std::thread::sleep(Duration::from_millis(100));
            }
        }
    };
    open(app)?;
    let id = {
        let mut s = e.inner.lock().unwrap();
        s.next += 1;
        s.job = Some(Job { id: s.next, kind: kind.into(), ask });
        s.now = s.next;
        s.pics = pics;
        s.done = None;
        s.next
    };
    e.bell.notify_all();
    let until = Instant::now() + wait;
    let mut s = e.inner.lock().unwrap();
    /* the page can take a while to load the first time; not at all means this PC can't show it */
    let start = Instant::now() + Duration::from_secs(30);
    let out = loop {
        if let Some(d) = s.done.take() {
            break Some(d);
        }
        let end = if s.alive { until } else { until.min(start) };
        let left = end.saturating_duration_since(Instant::now());
        /* looked at a few times a second: one the AI app or the person stopped must not hold up the next */
        if left.is_zero() || go().is_err() {
            break None;
        }
        s = e.bell.wait_timeout(s, left.min(Duration::from_millis(250))).unwrap().0;
    };
    debug_assert_eq!(s.now, id);
    let alive = s.alive;
    s.job = None;
    s.now = 0;
    s.pics.clear();
    s.used = Some(Instant::now());
    drop(s);
    match out {
        Some(d) => d,
        None => {
            /* given up by the AI app or the person: the page stays, with what it has read (its answer is not taken for the
               next question). Only a page that is stuck is not asked again */
            go()?;
            close(app);
            Err(if alive { "That took too long. Ask about fewer or smaller pictures.".into() } else { "SceneBrick could not start its reader.".to_string() })
        }
    }
}

fn open(app: &AppHandle) -> Result<(), String> {
    if app.get_webview_window(LABEL).is_some() {
        return Ok(());
    }
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html?view=agent".into()))
        .title("SceneBrick for AI apps")
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .build()
        .map_err(|e| format!("SceneBrick could not start its reader: {e}"))?;
    let a = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(5));
        let e = a.state::<Engine>();
        let _gate = e.gate.lock().unwrap_or_else(|p| p.into_inner());
        if a.get_webview_window(LABEL).is_none() {
            return;
        }
        let idle = e.inner.lock().unwrap().used.is_some_and(|t| t.elapsed() > IDLE);
        if idle {
            return close(&a);
        }
    });
    Ok(())
}

/// Closes the page and waits until it is gone, so the next question can open a new one.
fn close(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
    for _ in 0..40 {
        if app.get_webview_window(LABEL).is_none() {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let e = app.state::<Engine>();
    let mut s = e.inner.lock().unwrap();
    s.alive = false;
    s.page += 1;
    e.bell.notify_all();
}

/// The page is ready for a question. Waits a while for one; none means: ask again.
#[tauri::command(async)]
pub fn agent_next(state: tauri::State<Engine>) -> Option<Job> {
    state.next_job(Duration::from_secs(10))
}

impl Engine {
    fn next_job(&self, wait: Duration) -> Option<Job> {
        let mut s = self.inner.lock().unwrap();
        s.alive = true;
        self.bell.notify_all();
        let page = s.page;
        let until = Instant::now() + wait;
        loop {
            if s.page != page {
                return None;
            }
            if let Some(j) = s.job.take() {
                return Some(j);
            }
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return None;
            }
            s = self.bell.wait_timeout(s, left).unwrap().0;
        }
    }
}

/// The n-th picture of the question being worked on, and no other.
fn granted(s: &Inner, id: u64, n: usize) -> Result<Pic, String> {
    if id == 0 || id != s.now {
        return Err("That question is over.".into());
    }
    s.pics.get(n).cloned().ok_or_else(|| "That picture is not part of the question.".into())
}

#[tauri::command(async)]
pub fn agent_picture(app: AppHandle, state: tauri::State<Engine>, id: u64, n: usize) -> Result<tauri::ipc::Response, String> {
    let p = granted(&state.inner.lock().unwrap(), id, n)?;
    if let Some(b) = p.bytes {
        return Ok(tauri::ipc::Response::new(b));
    }
    crate::library::lib_read(app, p.collection, p.file, p.thumb)
}

#[tauri::command(async)]
pub fn agent_done(state: tauri::State<Engine>, id: u64, ok: bool, data: Value, image: Option<String>) {
    let mut s = state.inner.lock().unwrap();
    /* an answer to a question that was given up is not taken for the next one's */
    if id != s.now {
        return;
    }
    s.done = Some(if ok { Ok((data, image)) } else { Err(data.get("error").and_then(Value::as_str).unwrap_or("That did not work.").to_string()) });
    state.bell.notify_all();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_closed_page_does_not_take_the_next_pages_question() {
        let e = std::sync::Arc::new(Engine::default());
        let old = { let e = e.clone(); std::thread::spawn(move || e.next_job(Duration::from_secs(10)).is_some()) };
        while !e.inner.lock().unwrap().alive {
            std::thread::sleep(Duration::from_millis(5));
        }
        {
            /* closed, and asked again at once */
            let mut s = e.inner.lock().unwrap();
            s.page += 1;
            s.job = Some(Job { id: 1, kind: "find".into(), ask: Value::Null });
        }
        e.bell.notify_all();
        assert!(!old.join().unwrap());
        assert_eq!(e.next_job(Duration::from_millis(50)).unwrap().id, 1);
    }

    #[test]
    fn the_page_reads_only_the_pictures_of_the_question_it_works_on() {
        let pic = Pic { collection: "A".into(), file: "ss1.png".into(), thumb: false, bytes: None };
        let mut s = Inner { now: 3, pics: vec![pic], ..Default::default() };
        assert_eq!(granted(&s, 3, 0).unwrap().file, "ss1.png");
        assert!(granted(&s, 3, 1).is_err());
        assert!(granted(&s, 2, 0).is_err());
        s.now = 0;
        assert!(granted(&s, 0, 0).is_err(), "between questions there is nothing to read");
    }
}
