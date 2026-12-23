//! What happened in the app, for agents that ask. An agent reads what is new since its last read, may wait a little for the next thing, or subscribes and
//! is told that there is something to read. Only events the user allows are kept at all: the newest 500 of the last seven days, in a file beside the settings
//! and sealed as they are, so an agent that was away, or a PC that was off, still finds them. An event is a happening, not a measurement: each is written at once.
use crate::{ops::{line, lines, random_id, End}, policy::epoch_ms};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::io::{self, Write};
use std::path::PathBuf;
use std::sync::{Condvar, Mutex};
use std::time::Duration;

pub const URI: &str = "appdoor://events";
pub const BIGGEST: usize = 4096;
const KEEP: usize = 500;
const KEEP_FOR: u64 = 7 * 24 * 3600 * 1000;
const AT_ONCE: usize = 50;

/// Who an event is for: one connection, and the same controller when it comes back.
#[derive(Clone)]
pub struct To { pub session: u64, pub far: Option<String> }
struct Event { n: u64, at: u64, id: String, class: String, data: Value, to: Option<To> }
impl Event {
    fn json(&self) -> Value { json!({ "n": self.n, "at": self.at, "id": self.id, "class": self.class, "data": self.data, "own": self.to.is_some(), "far": self.to.as_ref().and_then(|t| t.far.clone()) }) }
    /* (a connection does not outlive the app: nobody is number 0) */
    fn read(v: &Value) -> Option<Event> { Some(Event { n: v["n"].as_u64()?, at: v["at"].as_u64()?, id: v["id"].as_str()?.into(), class: v["class"].as_str()?.into(), data: v["data"].clone(), to: (v["own"] == true).then(|| To { session: 0, far: v["far"].as_str().map(Into::into) }) }) }
}
#[derive(Default)]
struct Log { l: VecDeque<Event>, n: u64, name: String, app: String, file: Option<PathBuf>, written: usize }
#[derive(Default)]
pub struct Events { log: Mutex<Log>, new: Condvar }
pub struct News { pub events: Vec<Value>, pub next: String, pub missed: bool }

impl Log {
    /* (a place in another list means nothing here, so each list has a name) */
    fn fresh(&mut self) { self.name = random_id().unwrap_or_default().chars().take(8).collect(); self.l.clear(); self.n = 0; }
    fn trim(&mut self) { let old = epoch_ms().saturating_sub(KEEP_FOR); while self.l.len() > KEEP || self.l.front().is_some_and(|e| e.at < old) { self.l.pop_front(); } }
    fn rewrite(&mut self) -> io::Result<()> {
        let Some(f) = &self.file else { return Ok(()) };
        if let Some(d) = f.parent() { std::fs::create_dir_all(d)?; }
        let mut b = line(&self.app, &json!({ "list": self.name, "n": self.n }))?;
        for e in &self.l { b.extend(line(&self.app, &e.json())?); }
        let t = f.with_extension(format!("evnew-{}", std::process::id()));
        std::fs::write(&t, b)?; std::fs::rename(t, f)?;
        self.written = self.l.len(); Ok(())
    }
    fn write(&mut self) -> io::Result<()> {
        let (Some(f), Some(e)) = (&self.file, self.l.back()) else { return Ok(()) };
        if self.written == usize::MAX || self.written >= KEEP * 2 { return self.rewrite(); }
        let b = line(&self.app, &e.json())?;
        std::fs::OpenOptions::new().append(true).open(f)?.write_all(&b)?;
        self.written += 1; Ok(())
    }
}
impl Events {
    /// Reads what is kept. A list that can't be read is a new list: agents are told that they missed something.
    pub fn open(&self, app: &str, file: Option<PathBuf>) {
        let mut g = crate::lock(&self.log);
        g.app = app.into(); g.file = file; g.fresh();
        /* (written anew at the next event: no file is made before there is one) */
        g.written = usize::MAX;
        let Some(b) = g.file.as_ref().and_then(|f| std::fs::read(f).ok()) else { return };
        let (l, end) = lines(app, &b);
        let Some((name, n)) = l.first().and_then(|h| Some((h["list"].as_str().filter(|x| !x.is_empty())?.to_string(), h["n"].as_u64()?))) else { return };
        g.name = name; g.n = n;
        for e in l.iter().skip(1).filter_map(Event::read) { g.n = g.n.max(e.n); g.l.push_back(e); }
        if end == End::Clean { g.written = l.len() - 1; }
        g.trim();
    }
    pub fn add(&self, id: &str, class: &str, data: Value, to: Option<To>) {
        let mut g = crate::lock(&self.log);
        g.n += 1;
        let n = g.n;
        g.l.push_back(Event { n, at: epoch_ms(), id: id.into(), class: class.into(), data, to });
        g.trim();
        /* (one that can't be written is still told now; after a restart its missing number shows) */
        if g.write().is_err() { g.written = usize::MAX; }
        drop(g);
        self.new.notify_all();
    }
    pub fn wake(&self) { self.new.notify_all(); }
    /// Waits until something is added, or the time is up.
    pub fn wait(&self, d: Duration) { let g = crate::lock(&self.log); let _ = self.new.wait_timeout(g, d); }
    /// What is new since `since` (a `next` given before; empty: all that is kept) for this agent, as `may` allows now. `missed`: some that came since are no longer kept.
    pub fn since(&self, since: &str, session: u64, far: Option<&str>, may: &dyn Fn(&str) -> bool) -> News {
        let g = crate::lock(&self.log);
        let at = since.split_once('.').filter(|x| x.0 == g.name).and_then(|x| x.1.parse::<u64>().ok()).filter(|n| *n <= g.n);
        let mut missed = !since.is_empty() && at.is_none();
        let at = at.unwrap_or(0);
        let (mut events, mut last) = (Vec::new(), at);
        for e in g.l.iter().filter(|e| e.n > at) {
            if events.len() == AT_ONCE { break; }
            if !since.is_empty() && e.n != last + 1 { missed = true; }
            last = e.n;
            let mine = e.to.as_ref().is_none_or(|t| t.session == session || t.far.is_some() && t.far.as_deref() == far);
            if mine && (e.id.starts_with("appdoor.") || may(&e.id)) { events.push(json!({ "event": e.id, "at": e.at, "data_class": e.class, "data": e.data })); }
        }
        /* (nothing kept at all, and yet some came: they are gone) */
        if g.l.is_empty() && at < g.n { missed |= !since.is_empty(); last = g.n; }
        News { events, next: format!("{}.{last}", g.name), missed }
    }
}
