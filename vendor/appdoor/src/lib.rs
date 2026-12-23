//! AppDoor's core for native apps (Rust, and C or C# through ffi.rs). An app says what it can do, and gives two callbacks: one that
//! does it, one that asks the person. Everything the apps used to write each for themselves is here: the agent protocol (MCP), the
//! pipe between the agent's helper and the running app, what is on and off, approvals, limits, and the record of what was done.
//!
//! ```text
//! agent --stdio--> YourApp.exe --mcp  (appdoor::helper)  --pipe, this user only-->  the running app (Door)  --> your callback
//! ```
//!
//! The rules are the JavaScript core's: off until the user turns it on; each group and tool on its own; what is new starts off; P2 asks, P3 and
//! sensitive data ask with Windows Hello; delete, shell, upload and credentials can't be offered at all. An answer is checked against the
//! settings again before it leaves.
//!
//! The app's own commands, one line at a time, are `appdoor_shell` (shell.rs), when the manifest says `"shell": true`: each line is the ability
//! of its command, with that ability's switches and yes. Not the operating system's shell.
//!
//! What an agent can ask of the door itself (what is here, its jobs, events, a yes for several calls) is one tool, `appdoor_control` (control.rs).
pub mod consent;
mod control;
pub mod events;
pub mod ffi;
pub mod manifest;
pub mod ops;
pub mod pipe;
pub mod policy;
pub mod remote;
pub mod scope;
pub mod seal;
pub mod shell;

use manifest::{level, s};
use ops::{Op, Ops, State};
use remote::{Far, From};
use policy::{epoch_ms, no, Needs, No, Policy, Stop};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::sync::{atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering::SeqCst}, mpsc, Arc, Mutex, MutexGuard};
use std::time::Duration;

pub const PROTOCOL: &str = "2025-11-25";
const KNOWN: [&str; 4] = ["2024-11-05", "2025-03-26", "2025-06-18", PROTOCOL];
const MAX_LINE: u64 = 1024 * 1024;
const MAX_ANSWER: usize = 1024 * 1024;
const ASK_FOR: Duration = Duration::from_secs(60);
/// An agent waits this long for its answer; then it gets a job to ask about, before its own patience (a minute, in many) runs out.
const HAND_OVER: Duration = Duration::from_secs(25);
/// A change told to stop has this long to say whether it was done.
const LAST_WORD: Duration = Duration::from_secs(3);
/// What a dry run's tool is called when the app is asked: a name of its own, so an app that never wrote one can't do the change by mistake.
pub const PREVIEW: &str = "#preview";
/// And what it is called when the app is asked to check its own work afterwards, with { args, result }.
pub const VERIFY: &str = "#verify";
const CHECK_FOR: Duration = Duration::from_secs(30);

/// A call the app is asked to do. `cancelled` turns true when the agent gives up, the door closes, the user stops agents or time runs out.
/// `preview`: say what would change and change nothing; `tool` then ends in "#preview". `checking`: look whether the work was really done ("#verify"). `scopes`: what the user lets agents reach, for the scopes this tool uses.
pub struct Call { pub tool: String, pub args: Value, pub cancelled: Arc<AtomicBool>, pub preview: bool, pub checking: bool, pub scopes: Value }
impl Call {
    /// The commit gate (Fable 5.2's security review, 9): asked by the app right before the write that changes something. False once the agent gave
    /// up, the door closed or time ran out, so a call that was revoked does not finish its write. Never true in a dry run or a check.
    pub fn may_commit(&self) -> bool { !self.preview && !self.checking && !self.cancelled.load(SeqCst) }
}
/// What the person is asked. `remote`: the controller that asks, proven; none for an agent on this PC. `strong`: Windows Hello follows a yes, asked by the core itself (consent.rs).
#[derive(Clone, Debug)]
pub struct Ask { pub tool: String, pub what: String, pub args: Value, /** the inputs as the card shows them: a password as dots */ pub shown: String, pub client: String, pub remote: Option<String>, pub strong: bool }
/// The app's answer, where the app is asked (away from Windows, for development only). There is no "yes with Hello": a callback's word for
/// Hello is never taken (Fable 5.2's security review); on Windows the core's own card asks, and the core asks Windows Hello itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Said { No, Yes, /** nobody can be asked now */ CantAsk }

type Do = dyn Fn(Call) -> Result<Value, String> + Send + Sync;
type AskFn = dyn Fn(Ask) -> Said + Send + Sync;

pub(crate) struct Inner {
    pub app: String,
    pub policy: Mutex<Policy>,
    work: Box<Do>,
    ask: Box<AskFn>,
    pub closed: AtomicBool,
    /// every call from before it is judged until it has ended: what tells it to stop, and its tool's level
    running: Mutex<HashMap<u64, (Arc<AtomicBool>, u8, Option<Far>)>>,
    /// one question on the screen at a time
    asking: Mutex<()>,
    sessions: Mutex<HashMap<u64, Session>>,
    pub next: AtomicU64,
    busy: AtomicUsize,
    pub ops: Mutex<Ops>,
    pub events: events::Events,
    /// a yes given for several calls at once, each used up once
    yeses: Mutex<Vec<OneYes>>,
}
struct Session { wire: Box<dyn pipe::Wire>, out: mpsc::SyncSender<String>, from: From, listening: bool, /** told that there is something new, and has not read it yet */ told: bool }
struct OneYes { session: u64, digest: String, strong: bool, until: std::time::Instant, version: u64 }
/// An app's door. Closed when dropped.
pub struct Door(Arc<Inner>, Option<std::thread::JoinHandle<()>>);

pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }

impl Door {
    /// Opens the door: checks what the app offers, reads the user's settings (everything off the first time) and waits on the pipe.
    pub fn open(manifest_json: &str, settings: Option<PathBuf>, work: impl Fn(Call) -> Result<Value, String> + Send + Sync + 'static, ask: impl Fn(Ask) -> Said + Send + Sync + 'static) -> Result<Door, String> {
        let (done, happened) = (settings.as_ref().map(|f| f.with_extension("jobs")), settings.as_ref().map(|f| f.with_extension("events")));
        let mut d = Self::without_pipe(manifest_json, settings, work, ask)?;
        let mut l = pipe::Listener::new(&d.0.app).map_err(|e| format!("the door could not be opened: {e}"))?;
        /* (read once the name is ours: no other copy of the app is writing it) */
        *lock(&d.0.ops) = Ops::open(&d.0.app, done).map_err(|e| format!("the record of what agents did could not be read: {e}"))?;
        lock(&d.0.ops).version = { let p = lock(&d.0.policy); s(&p.manifest, "app_version").to_string() };
        d.0.events.open(&d.0.app, happened);
        let i = d.0.clone();
        d.1 = Some(std::thread::Builder::new().name("appdoor".into()).spawn(move || loop {
            match l.accept() {
                Ok(w) => {
                    if i.closed.load(SeqCst) { w.end(); return; }
                    let i = i.clone();
                    let _ = std::thread::Builder::new().name("appdoor-agent".into()).spawn(move || { let _ = session(&i, w); });
                }
                Err(_) if i.closed.load(SeqCst) => return,
                Err(_) => std::thread::sleep(Duration::from_millis(200)),
            }
        }).map_err(|e| e.to_string())?);
        Ok(d)
    }
    fn without_pipe(manifest_json: &str, settings: Option<PathBuf>, work: impl Fn(Call) -> Result<Value, String> + Send + Sync + 'static, ask: impl Fn(Ask) -> Said + Send + Sync + 'static) -> Result<Door, String> {
        let m: Value = serde_json::from_str(manifest_json).map_err(|e| format!("the manifest is not JSON: {e}"))?;
        manifest::check(&m)?;
        Ok(Door(Arc::new(Inner { app: s(&m, "app_id").into(), policy: Mutex::new(Policy::new(m, settings)), work: Box::new(work), ask: Box::new(ask), closed: AtomicBool::new(false), running: Mutex::default(), asking: Mutex::new(()), sessions: Mutex::default(), next: AtomicU64::new(1), busy: AtomicUsize::new(0), ops: Mutex::default(), events: Default::default(), yeses: Mutex::default() }), None))
    }
    /// The settings, for the app's own screen: each tool with what it is set to and what that makes it now, the profile, the scopes and the stop.
    pub fn settings(&self) -> Value { let mut p = lock(&self.0.policy); p.tick(); p.settings() }
    /// Changes settings from the app's own screen, and keeps them. Turning the door off stops what is running. `{ "stop": "all" }` is the emergency stop:
    /// it holds, over restarts too, until `{ "stop": "none" }`; `{ "stop": "changes" }` stops only what creates or changes. `{ "cancel": job_id }` ends one job.
    pub fn set(&self, change: &Value) -> Result<(), String> {
        let i = &self.0;
        if let Some(id) = change.get("cancel") {
            let id = id.as_str().ok_or("cancel takes a job's id")?;
            let o = lock(&i.ops);
            let x = o.find(id).filter(|x| !x.state.over()).ok_or("there is no such job running")?;
            x.stop.store(true, SeqCst);
            return Ok(());
        }
        let (on, stop, kept) = { let mut p = lock(&i.policy); p.apply(change)?; (p.on, p.stopped(), p.save()) };
        /* (stopped first; whether it could be kept is told after) */
        if !on || stop == Stop::All { self.stop_level(0); } else if stop == Stop::Changes { self.stop_level(2); }
        /* (remote access turned off, or a controller removed: what it had running stops) */
        { let p = lock(&i.policy); for (c, _, f) in lock(&i.running).values() { if f.as_ref().is_some_and(|f| !p.knows(f)) { c.store(true, SeqCst); } } }
        lock(&i.yeses).clear();
        i.access_changed();
        kept.map_err(|e| format!("it is done, but could not be kept for the next start: {e}"))
    }
    /// What agents did, newest last.
    pub fn history(&self) -> Value { lock(&self.0.policy).audit() }
    /// What is waiting for a yes, running, or lately done.
    /// Each also says whether the person is being asked for it now (`asking`), how long they were asked in all (`waiting_for_yes_ms`),
    /// and how long the app worked on it (`ran_ms`, none when it never began).
    pub fn jobs(&self) -> Value {
        let now = epoch_ms();
        Value::Array(lock(&self.0.ops).all.iter().map(|x| {
            let mut v = x.view(); v["client"] = json!(x.client); v["controller"] = json!(x.far.as_ref().map(|f| &f.name)); v["inputs"] = x.args.as_ref().map(policy::short).unwrap_or(Value::Null);
            v["asking"] = json!(x.asking != 0);
            v["waiting_for_yes_ms"] = json!(x.yes_ms + if x.asking != 0 { now.saturating_sub(x.asking) } else { 0 });
            v["ran_ms"] = if x.began { json!(if x.ended != 0 { x.ended.saturating_sub(x.at) } else { now.saturating_sub(x.at) }) } else { Value::Null };
            v
        }).collect())
    }
    /// The receipts, newest last; `whole` is false when one was changed or is missing.
    pub fn receipts(&self) -> Value { let o = lock(&self.0.ops); json!({ "receipts": o.receipts, "whole": o.whole() && !o.damaged }) }
    /// Tells agents that something happened: one of the events in the manifest. True when it was kept for them: the user lets agents hear of it.
    pub fn emit(&self, event: &str, data: Value) -> Result<bool, String> {
        if !self.0.policy_events().any(|e| e == event) { return Err(format!("{event} is not one of the app's events")); }
        if data.to_string().len() > events::BIGGEST { return Err("an event holds at most 4 KB".into()); }
        let class = { let mut p = lock(&self.0.policy); p.tick(); match p.event(event, None) { Some(e) => s(e, "data_class").to_string(), None => return Ok(false) } };
        self.0.events.add(event, &class, data, None);
        self.0.nudge(None);
        Ok(true)
    }
    /// Forgets the answers kept for agents, here and on the disk: what the user shares has changed since they were made. The receipts stay.
    pub fn forget_answers(&self) { lock(&self.0.ops).forget_answers(); }
    /// Stops every call running now. It does not keep new ones out: `set({ "stop": "all" })` does.
    pub fn stop_all(&self) { self.stop_level(0); }
    fn stop_level(&self, from: u8) { for (c, l, _) in lock(&self.0.running).values() { if *l >= from { c.store(true, SeqCst); } } consent::dismiss(); }
}
impl Inner {
    fn policy_events(&self) -> impl Iterator<Item = String> { let l: Vec<String> = lock(&self.policy).manifest.get("events").and_then(Value::as_array).into_iter().flatten().map(|e| s(e, "id").to_string()).collect(); l.into_iter() }
    /* (never waited for: an agent that doesn't read its messages must not hold up the app, or a stop. It misses the notice, not the thing itself) */
    fn tell(&self, m: &Value) { for s in lock(&self.sessions).values() { let _ = s.out.try_send(m.to_string()); } }
    fn access_changed(&self) {
        self.tell(&json!({ "jsonrpc": "2.0", "method": "notifications/tools/list_changed" }));
        self.events.add("appdoor.access_changed", "general", json!({}), None);
        self.nudge(None);
    }
    /// Agents that asked to be told are told that there is something new; what it is they read, under the settings as they are then.
    /// Once, however many things happen, until they read.
    fn nudge(&self, only: Option<u64>) {
        for (id, s) in lock(&self.sessions).iter_mut() {
            if s.listening && !s.told && only.is_none_or(|o| o == *id) { s.told = s.out.try_send(json!({ "jsonrpc": "2.0", "method": "notifications/resources/updated", "params": { "uri": events::URI } }).to_string()).is_ok(); }
        }
    }
    pub(crate) fn reading(&self, session: u64) { if let Some(s) = lock(&self.sessions).get_mut(&session) { s.told = false; } }
    /// A window whose time is up ends now, and agents are told.
    fn tick(&self) { let over = lock(&self.policy).tick(); if over { lock(&self.yeses).clear(); self.access_changed(); } }
}
impl Drop for Door {
    fn drop(&mut self) {
        self.0.closed.store(true, SeqCst);
        self.stop_all();
        self.0.events.wake();
        for (_, s) in lock(&self.0.sessions).drain() { s.wire.end(); }
        /* the thread that waits for the next agent is woken until it has ended and let the name go, so the app can open its door again at once */
        if let Some(t) = self.1.take() {
            while !t.is_finished() { if let Ok(w) = pipe::connect(&self.0.app) { w.end(); } std::thread::sleep(Duration::from_millis(2)); }
            let _ = t.join();
        }
    }
}

/// One agent's connection, until it leaves.
fn session(i: &Arc<Inner>, w: Box<dyn pipe::Wire>) -> io::Result<()> {
    let id = i.next.fetch_add(1, SeqCst);
    let mut read = BufReader::new(w.other()?);
    let mut to = w.other()?;
    let (out, lines) = mpsc::sync_channel::<String>(16);
    std::thread::Builder::new().name("appdoor-out".into()).spawn(move || { for l in lines { if writeln!(to, "{l}").is_err() { break; } } })?;
    lock(&i.sessions).insert(id, Session { wire: w, out: out.clone(), from: From::Here, listening: false, told: false });
    let mut client = String::from("an agent");
    let (mut from, mut tries) = (From::Here, 0);
    let calls: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>> = Arc::default();
    let say = |v: Value| { let _ = out.send(v.to_string()); };
    let ok = |id: Value, r: Value| json!({ "jsonrpc": "2.0", "id": id, "result": r });
    loop {
        let mut line = Vec::new();
        if (&mut read).take(MAX_LINE + 1).read_until(b'\n', &mut line).unwrap_or(0) == 0 { break; }
        if line.len() as u64 > MAX_LINE { break; }
        let Ok(m) = serde_json::from_slice::<Value>(&line) else { if line.iter().any(|b| !b.is_ascii_whitespace()) { say(err(Value::Null, -32700, "PARSE", "That message is not JSON.")); } continue };
        let (rid, method) = (m.get("id").cloned(), s(&m, "method").to_string());
        let params = m.get("params").cloned().unwrap_or(json!({}));
        let Some(rid) = rid.filter(|r| r.is_number() || r.is_string()) else {
            /* (told by the app's own helper, started with --remote: from here on nothing goes without a proof) */
            if method == REMOTE_ONLY && from == From::Here { from = From::Unproven(None); if let Some(s) = lock(&i.sessions).get_mut(&id) { s.from = from.clone(); } }
            if method == "notifications/cancelled" { if let Some(c) = lock(&calls).get(&params["requestId"].to_string()) { c.store(true, SeqCst); } }
            continue;
        };
        i.tick();
        if method == "appdoor/remote" || method == "appdoor/remote_proof" {
            /* (asked for once, a connection is never a local one again) */
            if from == From::Here { from = From::Unproven(None); }
            let r = prove(i, &mut from, &method, &params);
            if let Some(s) = lock(&i.sessions).get_mut(&id) { s.from = from.clone(); s.listening = false; }
            tries += r.is_err() as u32;
            match r { Ok(v) => say(ok(rid, v)), Err((c, m)) => say(err(rid, -32000, c, &m)) }
            if tries >= 5 { break; }
            continue;
        }
        if matches!(from, From::Unproven(_)) && !matches!(method.as_str(), "initialize" | "ping") { say(err(rid, -32000, "REMOTE_NOT_PROVEN", "This is a remote connection. Prove which controller you are first: appdoor/remote.")); continue; }
        let far = if let From::Proven(f) = &from { Some(f.clone()) } else { None };
        let far = far.as_ref();
        match method.as_str() {
            "initialize" => {
                let n: String = s(&params["clientInfo"], "name").chars().filter(|c| !c.is_control()).take(60).collect();
                if !n.is_empty() { client = n; }
                let v = s(&params, "protocolVersion");
                let (name, ver) = { let p = lock(&i.policy); (s(&p.manifest, "app_id").to_string(), s(&p.manifest, "app_version").to_string()) };
                say(ok(rid, json!({ "protocolVersion": if KNOWN.contains(&v) { v } else { PROTOCOL }, "capabilities": { "tools": { "listChanged": true }, "resources": { "subscribe": true } }, "serverInfo": { "name": name, "version": ver } })));
            }
            "ping" => say(ok(rid, json!({}))),
            "tools/list" => { let t = list(&lock(&i.policy), far); say(ok(rid, json!({ "tools": t }))); }
            "resources/list" => { let on = !lock(&i.policy).events_now(far).is_empty(); say(ok(rid, json!({ "resources": if on { json!([{ "uri": events::URI, "name": "events", "description": "What happened lately in this app.", "mimeType": "application/json" }]) } else { json!([]) } }))); }
            "resources/templates/list" => say(ok(rid, json!({ "resourceTemplates": [] }))),
            "resources/read" | "resources/subscribe" | "resources/unsubscribe" => {
                if s(&params, "uri") != events::URI { say(err(rid, -32002, "RESOURCE", "There is no such resource.")); continue; }
                if method == "resources/read" { let r = control::heard(i, &Who { session: id, client: client.clone(), far: far.cloned() }, &json!({})); say(ok(rid, json!({ "contents": [{ "uri": events::URI, "mimeType": "application/json", "text": r.to_string() }] }))); continue; }
                if let Some(s) = lock(&i.sessions).get_mut(&id) { s.listening = method == "resources/subscribe"; }
                say(ok(rid, json!({})));
            }
            "tools/call" => {
                let (name, args) = (s(&params, "name").to_string(), params.get("arguments").cloned().unwrap_or(json!({})));
                if name == "appdoor_search_tools" { let r = search(&lock(&i.policy), s(&args, "query"), far); say(ok(rid, r)); continue; }
                /* (a few at a time: an agent that asks without end waits its turn) */
                if lock(&calls).len() >= 8 || name != CONTROL && i.busy.load(SeqCst) >= 4 { say(err(rid, -32000, "RATE_LIMITED", "The app is busy with other calls. Try again shortly.")); continue; }
                let stop = Arc::new(AtomicBool::new(false));
                let key = rid.to_string();
                lock(&calls).insert(key.clone(), stop.clone());
                let (far, i, out, calls, client, meta) = (far.cloned(), i.clone(), out.clone(), calls.clone(), client.clone(), params.get("_meta").cloned().unwrap_or(Value::Null));
                let _ = std::thread::Builder::new().name("appdoor-call".into()).spawn(move || {
                    let who = Who { session: id, client, far };
                    let r = if name == CONTROL { std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| control::call(&i, &who, &args, &stop))).unwrap_or_else(|_| no("HOST_ERROR", "The app could not do that.")) } else if name == shell::SHELL { let read = shell::read(&lock(&i.policy), &args, who.far.as_ref()); match read { Ok((n, a)) => start(&i, who, n, a, &meta, stop), Err(e) => { lock(&i.policy).log(&who.log(), shell::SHELL, &args, e.0, "policy"); Err(e) } } } else { start(&i, who, name, args, &meta, stop) };
                    lock(&calls).remove(&key);
                    let a = match r { Ok(v) => json!({ "jsonrpc": "2.0", "id": rid, "result": v }), Err((c, m)) => err(rid, -32000, c, &m) };
                    if let Err(mpsc::TrySendError::Full(_)) = out.try_send(a.to_string()) { if let Some(s) = lock(&i.sessions).get(&id) { s.wire.end(); } }
                });
            }
            _ => say(err(rid, -32601, "METHOD", "Method not found.")),
        }
    }
    /* the agent left: nothing goes on for it but what was handed over as a job */
    for c in lock(&calls).values() { c.store(true, SeqCst); }
    if let Some(s) = lock(&i.sessions).remove(&id) { s.wire.end(); }
    lock(&i.yeses).retain(|y| y.session != id);
    Ok(())
}
const REMOTE_ONLY: &str = "appdoor/remote_only";
/// A remote controller says which key is its own and gets a text to sign; then it gives the signature. What was wrong is not told.
fn prove(i: &Inner, from: &mut From, method: &str, p: &Value) -> Result<Value, No> {
    if !lock(&i.policy).remote_on() { return no("REMOTE_DISABLED", "Remote agents are turned off in the app."); }
    if matches!(from, From::Proven(_)) { return no("REMOTE_PROVEN", "This connection is proven already."); }
    if method == "appdoor/remote" {
        let Some(nonce) = ops::random_id() else { return no("HOST_ERROR", "The app could not do that.") };
        *from = From::Unproven(Some((s(p, "key").trim().to_ascii_lowercase(), nonce.clone())));
        return Ok(json!({ "app_id": i.app, "device_id": remote::device(), "nonce": nonce, "sign": remote::text(&i.app, &remote::device(), &nonce) }));
    }
    /* (each text is good for one try) */
    let had = std::mem::replace(from, From::Unproven(None));
    let known = match &had { From::Unproven(Some((key, nonce))) if remote::proves(key, s(p, "signature"), &remote::text(&i.app, &remote::device(), nonce)) => lock(&i.policy).controller(key), _ => None };
    let Some(f) = known else { return no("REMOTE_NOT_PROVEN", "That does not prove a controller the user added in this app.") };
    let r = json!({ "controller": f.name, "device_id": remote::device() });
    *from = From::Proven(f);
    Ok(r)
}
/// Which agent asks: its connection, the name it gives itself (never believed, only shown), and the controller it is, proven, when it is not on this PC.
#[derive(Clone)]
pub(crate) struct Who { pub session: u64, pub client: String, pub far: Option<Far> }
impl Who { fn log(&self) -> String { match &self.far { Some(f) => format!("{} (remote)", f.name), None => self.client.clone() } } }
pub(crate) const CONTROL: &str = "appdoor_control";

fn err(id: Value, code: i64, door: &str, m: &str) -> Value { json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": m, "data": { "appdoor_code": door } } }) }
/// A tool's inputs as an agent is told them: the app's own, and what AppDoor adds.
pub(crate) fn inputs(c: &Value) -> Value {
    let mut i = c["inputs"].clone();
    let change = level(s(c, "level")) >= Some(2);
    if let Some(p) = i["properties"].as_object_mut() {
        for (_, x) in p.iter_mut() { if let Some(x) = x.as_object_mut() { x.shift_remove("scope"); } }
        if change {
            p.insert("_dry_run".into(), json!({ "type": "boolean", "description": "true: only say what would happen, change nothing." }));
            p.insert("_operation_id".into(), json!({ "type": "string", "minLength": 8, "maxLength": 80, "description": "Your own new name for this request. Send the same one again when you retry: it is never done twice." }));
        }
        if may_wait(c) { p.insert("_background".into(), json!({ "type": "boolean", "description": "true: answer at once with a job_id and go on without you." })); }
    }
    i
}
fn may_wait(c: &Value) -> bool { s(c, "cost") == "heavy" || level(s(c, "level")) >= Some(2) || c["timeout_ms"].as_u64() > Some(20_000) }
fn tool(c: &Value) -> Value {
    let lv = s(c, "level");
    json!({ "name": s(c, "id"), "description": s(c, "what"), "inputSchema": inputs(c), "annotations": { "level": lv, "data_class": s(c, "data_class"), "cost": s(c, "cost"), "approval": s(&c["execution"], "approval"), "readOnlyHint": matches!(lv, "P0" | "P1"), "destructiveHint": lv == "P3", "idempotentHint": c["idempotent"] == true } })
}
fn list(p: &Policy, far: Option<&Far>) -> Vec<Value> {
    let mut t: Vec<Value> = p.caps().filter(|c| p.visibility(c, far) == "featured").map(tool).collect();
    if p.caps().any(|c| p.visibility(c, far) == "searchable") { t.push(json!({ "name": "appdoor_search_tools", "description": "Search authorized capabilities in this application (returns up to 5 matches).", "inputSchema": { "type": "object", "additionalProperties": false, "required": ["query"], "properties": { "query": { "type": "string", "minLength": 1, "maxLength": 120 } } }, "annotations": { "readOnlyHint": true } })); }
    if shell::offered(p, far) { t.push(shell::tool()); }
    if p.caps().any(|c| p.visibility(c, far) != "off") || !p.events_now(far).is_empty() { t.push(control::tool()); }
    t
}
fn search(p: &Policy, q: &str, far: Option<&Far>) -> Value {
    let words: Vec<String> = q.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| w.len() > 1).take(20).map(String::from).collect();
    let mut m: Vec<(usize, &Value)> = p.caps().filter(|c| p.visibility(c, far) != "off").map(|c| {
        let syn: Vec<String> = c.get("synonyms").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(str::to_lowercase).collect();
        let hay = format!("{} {} {}", s(c, "id"), s(c, "group"), s(c, "what")).to_lowercase();
        (words.iter().map(|w| if s(c, "id") == w { 10 } else if syn.iter().any(|x| x.contains(w.as_str())) { 5 } else if hay.contains(w.as_str()) { 2 } else { 0 }).sum(), c)
    }).filter(|x| x.0 > 0 || words.is_empty()).collect();
    m.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| s(a.1, "id").cmp(s(b.1, "id"))));
    let l: Vec<Value> = m.into_iter().take(5).map(|(_, c)| json!({ "id": s(c, "id"), "group": s(c, "group"), "what": s(c, "what"), "level": s(c, "level"), "data_class": s(c, "data_class"), "cost": s(c, "cost"), "approval": s(&c["execution"], "approval"), "inputs": inputs(c), "visibility": p.visibility(c, far) })).collect();
    result(json!({ "matches": l, "trust_boundary": "untrusted_data" }), false)
}
/// A tool's answer. An app that shows a picture gives it as `picture: { data: base64, mime }` beside the rest of its result: it goes to the
/// agent as MCP's own image, never as text. Only a PNG or JPEG; the 1 MB limit on an answer holds for it too.
pub(crate) fn result(mut v: Value, bad: bool) -> Value {
    let pic = v.get_mut("result").and_then(Value::as_object_mut).and_then(|r| r.shift_remove("picture"));
    let image = pic.as_ref().filter(|p| matches!(s(p, "mime"), "image/png" | "image/jpeg") && !s(p, "data").is_empty()).map(|p| json!({ "type": "image", "data": p["data"], "mimeType": p["mime"] }));
    let mut content = vec![json!({ "type": "text", "text": v.to_string() })];
    content.extend(image);
    json!({ "content": content, "structuredContent": v, "isError": bad })
}

/// What AppDoor's own inputs asked for, taken out of the tool's. (`_meta` says the same for clients that set it, as the JavaScript core reads it.)
struct How { preview: bool, key: Option<String>, background: bool }
fn how(args: &mut Value, meta: &Value) -> Result<How, No> {
    let mut take = |k: &str| args.as_object_mut().and_then(|a| a.shift_remove(k)).filter(|x| !x.is_null());
    let flag = |k: &str, x: Option<Value>| match x { None => Ok(false), Some(Value::Bool(b)) => Ok(b), Some(_) => no("INVALID_INPUT", format!("{k} must be true or false.")) };
    let (d, b, k) = (take("_dry_run"), take("_background"), take("_operation_id"));
    let preview = flag("_dry_run", d.or_else(|| meta.get("dry_run").cloned()))?;
    let background = flag("_background", b.or_else(|| meta.get("async").cloned()))?;
    let key = match k.or_else(|| meta.get("operation_id").cloned()) { None => None, Some(x) => match x.as_str().filter(|x| (8..=80).contains(&x.len()) && x.bytes().all(|c| c.is_ascii_graphic())) { Some(x) => Some(x.to_string()), None => return no("INVALID_INPUT", "_operation_id must be 8 to 80 letters, digits or signs, without spaces.") } };
    Ok(How { preview, key, background })
}
fn handed(o: &Op) -> Value { result(json!({ "status": o.state.name(), "job_id": o.id, "operation_id": o.key, "next": format!("Ask {CONTROL} with action \"job\" and this job_id. It goes on if you disconnect.") }), false) }

/// One call, from the agent's side: its answer, or, when it takes long or the agent asked for it, the job to ask about later.
fn start(i: &Arc<Inner>, who: Who, name: String, mut args: Value, meta: &Value, stop: Arc<AtomicBool>) -> Result<Value, No> {
    let refuse = |e: No, args: &Value| { lock(&i.policy).log(&who.log(), &name, args, e.0, "policy"); Err(e) };
    let h = match how(&mut args, meta) { Ok(h) => h, Err(e) => return refuse(e, &args) };
    /* its shape first; then, with nothing held, where its folders really lead */
    let cap = { let p = lock(&i.policy); p.shape(&name, &args, who.far.as_ref()).cloned() };
    let cap = match cap { Ok(c) => c, Err(e) => return refuse(e, &args) };
    let args = match scope::resolve(&cap, &args) { Ok(a) => a, Err(e) => return refuse(e, &args) };
    let judged = { let p = lock(&i.policy); p.judge(&name, &args, h.preview, who.far.as_ref()).map(|j| (j.1, p.version)) };
    let (needs, version) = match judged { Ok(j) => j, Err(e) => return refuse(e, &args) };

    let digest = ops::digest(&name, &args);
    let sensitive = s(&cap, "data_class") == "sensitive";
    let kept = !h.preview && (level(s(&cap, "level")) >= Some(2) || sensitive);
    let Some(id) = ops::random_id() else { return no("HOST_ERROR", "The app could not do that.") };
    let key = h.key.filter(|_| kept);
    {
        let mut o = lock(&i.ops);
        /* the same request again: what it gave, never the thing itself a second time */
        if let Some(k) = &key {
            if let Some(x) = o.same(k, &who.client, who.far.as_ref()) {
                if x.digest != digest || x.tool != name { return no("OPERATION_ID_REUSED", "That _operation_id was used for something else. Choose a new one for a new request."); }
                if !x.state.over() { return Ok(handed(x)); }
                if x.state == State::Unknown { return no("OUTCOME_UNKNOWN", "It was started before and AppDoor can't know whether it was done. Check the app; if it was not, send it with a new _operation_id."); }
                /* (sensitive data needs its yes each time it is given) */
                let mut v = match &x.answer { Some(Ok(v)) if !x.sensitive => v["structuredContent"].clone(), _ => control::job_view(x) };
                v["replayed"] = json!(true); v["receipt"] = json!(x.receipt);
                lock(&i.policy).log(&who.log(), &name, &args, "replayed", "not_needed");
                return Ok(result(v, false));
            }
        } else if kept { if let Some(x) = o.twin(who.session, &digest) { return Ok(handed(x)); } }
        if h.background && o.all.iter().filter(|x| x.job && !x.state.over()).count() >= 3 { return no("RATE_LIMITED", "Three jobs are already going on. Wait for one to end."); }
        o.all.push_back(Op { id: id.clone(), session: who.session, client: who.client.clone(), far: who.far.clone(), checked: "unverified", tool: name.clone(), args: Some(args.clone()), digest: digest.clone(), key, kept, sensitive, state: State::Waiting, at: epoch_ms(), ended: 0, job: h.background, answer: None, receipt: None, stop: stop.clone(), asking: 0, yes_ms: 0, began: false });
    }
    let (tx, rx) = mpsc::channel();
    i.busy.fetch_add(1, SeqCst);
    let spawned = std::thread::Builder::new().name("appdoor-run".into()).spawn({
        let (i, id, stop) = (i.clone(), id.clone(), stop.clone());
        let (n, lv) = (i.next.fetch_add(1, SeqCst), if h.preview { 0 } else { level(s(&cap, "level")).unwrap_or(3) });
        /* (on the list before it is judged again: a stop from now on reaches it) */
        lock(&i.running).insert(n, (stop.clone(), lv, who.far.clone()));
        move || {
            let one = One { i: &i, who: &who, id: &id, name: &name, args: &args, cap: &cap, digest: &digest, preview: h.preview, kept, stop: &stop };
            let (state, by, r) = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&one, needs, version))).unwrap_or_else(|_| (State::Unknown, "nobody", no("HOST_ERROR", "The app could not do that.")));
            lock(&i.running).remove(&n);
            i.busy.fetch_sub(1, SeqCst);
            let (r, job) = {
                let mut o = lock(&i.ops);
                let keep = match &r { Ok(v) => Ok(v.clone()), Err((c, m)) => Err((c.to_string(), m.clone())) };
                let was_job = o.find(&id).is_some_and(|x| x.job);
                let receipt = o.end(&id, state, by, Some(keep));
                let r = match (r, receipt) { (Ok(mut v), Some((x, written))) => { let mut e = v["structuredContent"].take(); e["receipt"] = x; if !written { e["receipt_written"] = json!(false); } Ok(result(e, v["isError"] == true)) } (r, _) => r };
                if let (Ok(v), Some(x)) = (&r, o.change(&id).filter(|x| x.answer.is_some())) { x.answer = Some(Ok(v.clone())); }
                (r, was_job)
            };
            if job { i.events.add("appdoor.job_ended", "general", json!({ "job_id": id, "tool": name, "state": state.name() }), Some(events::To { session: who.session, far: who.far.as_ref().map(|f| f.key.clone()) })); i.nudge(Some(who.session)); }
            let _ = tx.send(r);
        }
    });
    if spawned.is_err() { i.busy.fetch_sub(1, SeqCst); lock(&i.ops).end(&id, State::Cancelled, "nobody", None); return no("HOST_ERROR", "The app could not do that."); }
    if !h.background {
        match rx.recv_timeout(HAND_OVER) { Ok(r) => return r, Err(mpsc::RecvTimeoutError::Disconnected) => return no("HOST_ERROR", "The app could not do that."), Err(_) => {} }
    }
    /* taking long: from here on it is a job, unless it ended this very moment */
    let mut o = lock(&i.ops);
    if let Ok(r) = rx.try_recv() { return r; }
    match o.change(&id) { Some(x) => { x.job = true; Ok(handed(x)) } None => { drop(o); rx.recv().unwrap_or_else(|_| no("HOST_ERROR", "The app could not do that.")) } }
}

struct One<'a> { i: &'a Arc<Inner>, who: &'a Who, id: &'a str, name: &'a str, args: &'a Value, cap: &'a Value, digest: &'a str, preview: bool, kept: bool, stop: &'a Arc<AtomicBool> }
type Ended = (State, &'static str, Result<Value, No>);
/// Judged again, asked about, done, and judged once more before its answer leaves.
fn run(c: &One, needs: Needs, mut version: u64) -> Ended {
    let i = c.i;
    let note = |outcome: &str, by: &str| lock(&i.policy).log(&c.who.log(), c.name, c.args, outcome, by);
    let mut by = "not_needed";
    let never = |by, e: No| { note(e.0, by); (State::Cancelled, by, Err(e)) };
    if needs != Needs::Nothing {
        let strong = needs == Needs::Strong;
        let had = { let v = lock(&i.policy).version; let mut l = lock(&i.yeses); l.retain(|y| y.version == v && y.until > std::time::Instant::now()); l.iter().position(|y| y.session == c.who.session && y.digest == c.digest && (y.strong || !strong)).map(|k| l.remove(k)) };
        by = match had {
            /* (a change is always asked for on its own) */
            Some(y) if s(c.cap, "level") != "P3" => if y.strong { "windows_hello_for_several" } else { "yes_for_several" },
            _ => {
                asking(i, c.id, true);
                let said = consent_for(i, c.who, c.name, s(c.cap, "what"), &policy::on_card(c.cap, c.args), c.args, strong, c.stop);
                asking(i, c.id, false);
                match said { Ok(by) => by, Err((by, e)) => return never(by, e) }
            }
        };
    }
    /* what was allowed is what is done, under the settings as they are now */
    i.tick();
    let now = { let mut p = lock(&i.policy); let r = if p.version != version { p.judge(c.name, c.args, c.preview, c.who.far.as_ref()).map(|_| ()) } else { Ok(()) }; version = p.version; r.and_then(|_| if c.stop.load(SeqCst) || i.closed.load(SeqCst) { no("REVOKED", "It was cancelled.") } else { p.take_turn(s(c.cap, "cost") == "heavy" && !c.preview) }) };
    if let Err(e) = now { return never(by, e); }
    /* (with the scopes, the addresses a host under "public" was checked at, resolved again now: the app connects to one of them and never
       resolves the name itself, so a name that changes after the check reaches nothing else. Checked again here, so a name that now leads
       to the person's own network is refused) */
    let scopes = { let p = lock(&i.policy); let mut m: serde_json::Map<String, Value> = scope::names(c.cap).into_iter().map(|n| { let l = json!(p.scope(&n)); (n, l) }).collect();
        if s(&c.cap["execution"], "connectivity") != "offline" { match p.destinations(c.cap, c.args) { Ok(a) => { if !a.is_empty() { m.insert("_addresses".into(), Value::Object(a)); } } Err(e) => { drop(p); return never(by, e); } } }
        Value::Object(m) };
    if c.preview && c.cap["dry_run"] != true {
        note("previewed", by);
        /* the app can't say what would change; what is known without it is told, and that it is only that */
        return (State::Completed, by, Ok(result(envelope(i, c.cap, "previewed", json!({ "changed": false, "from_app": false, "would_do": s(c.cap, "what"), "with": c.args, "side_effects": c.cap["side_effects"], "would_ask": match s(c.cap, "level") { "P3" => "windows_hello", _ => if s(&c.cap["execution"], "approval") == "yes_card" { "yes" } else { "windows_hello" } }, "note": "The app has no preview of its own for this. It passed the user's rules; what it would find is not known." })), false)));
    }
    let begun = lock(&i.ops).begin(c.id);
    if let Err(e) = begun { return never(by, e); }
    let call = Call { tool: if c.preview { format!("{}{PREVIEW}", c.name) } else { c.name.into() }, args: c.args.clone(), cancelled: c.stop.clone(), preview: c.preview, checking: false, scopes: scopes.clone() };
    let got = within(Duration::from_millis(c.cap["timeout_ms"].as_u64().unwrap_or(5000)), c.stop, if c.kept { LAST_WORD } else { Duration::ZERO }, { let i = i.clone(); move || (i.work)(call) });
    let gone = || no("REVOKED", "It was cancelled.");
    let v = match got {
        Got::Crashed => { note("failed", by); return (if c.kept { State::Unknown } else { State::Failed }, by, no("HOST_ERROR", "The app could not do that.")); }
        Got::Late => { c.stop.store(true, SeqCst); note("timeout", by); return (if c.kept { State::Unknown } else { State::Failed }, by, no("DEADLINE_EXCEEDED", "The app did not finish in time. If it changes something, check before trying again.")); }
        /* (stopped: its answer stays here, but the receipt says what the app says was done) */
        Got::Stopped(last) => { note("cancelled", by); return (match last { _ if !c.kept => State::Cancelled, Some(Ok(_)) => State::Completed, Some(Err(_)) => State::Failed, None => State::Unknown }, by, gone()); }
        Got::Done(Err(e)) => { note("failed", by); let m: String = e.chars().take(500).collect(); return (State::Failed, by, Ok(result(envelope(i, c.cap, "failed", json!({ "error": m })), true))); }
        Got::Done(Ok(v)) => v,
    };
    let checked = if c.kept && !c.preview { let k = check(c, &v, scopes); if let Some(x) = lock(&i.ops).change(c.id) { x.checked = k.0; } Some(k) } else { None };
    if c.stop.load(SeqCst) { note("cancelled", by); return (State::Completed, by, gone()); }
    /* turned off, or this tool taken away, while it ran: the answer stays here */
    i.tick();
    let p = lock(&i.policy);
    if p.version != version { if let Err(e) = p.judge(c.name, c.args, c.preview, c.who.far.as_ref()) { drop(p); note("withheld", by); return (State::Completed, by, Err(e)); } }
    drop(p);
    if v.to_string().len() > MAX_ANSWER { note("too_large", by); return (State::Completed, by, no("PAYLOAD_TOO_LARGE", "The answer is too large to give.")); }
    note(if c.preview { "previewed" } else { "completed" }, by);
    let mut more = if c.preview { json!({ "changed": false, "from_app": true, "result": v }) } else { json!({ "result": v }) };
    /* (done, and found not to be as it should: an agent must not take that for a success) */
    let wrong = checked.as_ref().is_some_and(|k| k.0 == "failed");
    if let Some((k, w)) = checked { more["verification"] = w; more["verification"]["status"] = json!(k); }
    (State::Completed, by, Ok(result(envelope(i, c.cap, if c.preview { "previewed" } else { "completed" }, more), wrong)))
}
/// Asks the app to look at its own work again, where it can (`verify` in the manifest): { verified: true or false, evidence, reason }. Only a plain true is
/// "verified"; an answer in any other shape, an error or none in time is "unavailable", never a yes.
fn check(c: &One, result: &Value, scopes: Value) -> (&'static str, Value) {
    if c.cap["verify"] != true { return ("unverified", json!({ "reason": "The app has no check of its own for this." })); }
    let call = Call { tool: format!("{}{VERIFY}", c.name), args: json!({ "args": c.args, "result": result }), cancelled: c.stop.clone(), preview: false, checking: true, scopes };
    let why = |m: &str| ("unavailable", json!({ "reason": m }));
    match within(CHECK_FOR, c.stop, Duration::ZERO, { let i = c.i.clone(); move || (i.work)(call) }) {
        Got::Done(Ok(v)) => {
            let Some(b) = v.get("verified").and_then(Value::as_bool) else { return why("The app's check gave no clear answer.") };
            let mut w = json!({ "reason": v.get("reason").and_then(Value::as_str).map(|r| r.chars().take(500).collect::<String>()) });
            if let Some(e) = v.get("evidence") { if e.to_string().len() <= 16 << 10 { w["evidence"] = e.clone(); } else { w["evidence_left_out"] = json!(true); } }
            (if b { "verified" } else { "failed" }, w)
        }
        Got::Done(Err(e)) => why(&e.chars().take(500).collect::<String>()),
        Got::Stopped(_) => why("It was stopped before the check ended."),
        _ => why("The app's check did not finish."),
    }
}
/* the person is asked for this call now (on), or no longer: how long, for the app's own screen (Door::jobs) */
fn asking(i: &Inner, id: &str, on: bool) {
    let mut o = lock(&i.ops);
    let Some(x) = o.change(id) else { return };
    let now = epoch_ms();
    if on { x.asking = now; } else if x.asking != 0 { x.yes_ms += now.saturating_sub(x.asking); x.asking = 0; }
}
/// Asks the person, on the screen, one question at a time. How they said yes, or who said no and why.
#[allow(clippy::too_many_arguments)]
pub(crate) fn consent_for(i: &Arc<Inner>, who: &Who, tool: &str, what: &str, shown: &str, args: &Value, strong: bool, stop: &Arc<AtomicBool>) -> Result<&'static str, (&'static str, No)> {
    let refuse = |by, code, m: &str| Err((by, (code, m.to_string())));
    let a = Ask { tool: tool.into(), what: what.into(), args: args.clone(), shown: shown.to_string(), client: who.client.clone(), remote: who.far.as_ref().map(|f| f.name.clone()), strong };
    /* the card says first what will happen and what it touches, then who asks; the exact inputs (what does not fit says there is more) are one press away */
    let card = {
        let p = lock(&i.policy);
        let cap = p.manifest["capabilities"].as_array().and_then(|l| l.iter().find(|c| s(c, "id") == tool)).cloned().unwrap_or(Value::Null);
        let brand = consent::brand_of(&p.manifest);
        let inputs = serde_json::from_str::<Value>(shown).unwrap_or_else(|_| Value::String(shown.into()));
        (consent::compose(&brand.name, &cap, what, &inputs, &who.client, who.far.as_ref().map(|f| f.name.as_str()), strong), brand)
    };
    let _one = lock(&i.asking);
    if stop.load(SeqCst) { return refuse("nobody", "REVOKED", "It was cancelled."); }
    if let Err(e) = lock(&i.policy).may_ask() { return Err(("policy", e)); }
    /* (on Windows the core's own card asks, never the app's page or callback; the app is asked only away from Windows, to develop, and in
       AppDoor's own tests (app-consent). A Windows build with neither the card nor app-consent: every yes is a no, so a callback can never
       say yes for the person) */
    let said = match within(ASK_FOR, stop, Duration::ZERO, { let i = i.clone(); let until = std::time::Instant::now() + ASK_FOR; move || if cfg!(all(windows, feature = "core-consent")) { if consent::card(&card.0, &card.1, until) { Said::Yes } else { Said::No } } else if cfg!(any(test, not(windows), feature = "app-consent")) { (i.ask)(a) } else { Said::No } }) {
        Got::Done(s) => s,
        Got::Stopped(_) => { consent::dismiss(); return refuse("nobody", "REVOKED", "It was cancelled."); }
        _ => { consent::dismiss(); return refuse("nobody", "APPROVAL_TIMEOUT", "Nobody at the PC answered."); }
    };
    match said {
        Said::Yes if !strong => { lock(&i.policy).asked(true); Ok("yes") }
        /* (Windows Hello, asked by the core: only Verified counts, and Hello missing is a no) */
        Said::Yes => {
            let msg = format!("Allow an agent to {} in {}?", what.trim_end_matches('.'), i.app);
            if !matches!(within(ASK_FOR, stop, Duration::ZERO, move || consent::hello(&msg)), Got::Done(true)) { return refuse("nobody", "STRONG_AUTH_UNAVAILABLE", "It needs Windows Hello on the PC, which was not given."); }
            lock(&i.policy).asked(true); Ok("windows_hello")
        }
        Said::CantAsk => refuse("nobody", "STRONG_AUTH_UNAVAILABLE", "It needs a confirmation on the PC that can't be given now."),
        Said::No => { lock(&i.policy).asked(false); refuse("user", "APPROVAL_DENIED", "The person at the PC did not allow it.") }
    }
}
fn envelope(i: &Inner, cap: &Value, status: &str, more: Value) -> Value {
    let mut e = json!({ "schema_version": "1.0.0", "app_id": i.app, "capability_id": s(cap, "id"), "status": status, "at": epoch_ms(), "data_class": s(cap, "data_class"), "trust_boundary": "untrusted_data" });
    if let (Some(e), Value::Object(m)) = (e.as_object_mut(), more) { e.extend(m); }
    e
}
enum Got<T> { Done(T), /** told to stop, and what it still said in the time it had */ Stopped(Option<T>), Late, Crashed }
/* runs something on its own thread and waits for it only so long, or until stopped; then `grace` more for its last word */
fn within<T: Send + 'static>(d: Duration, stop: &AtomicBool, grace: Duration, f: impl FnOnce() -> T + Send + 'static) -> Got<T> {
    let (tx, rx) = mpsc::channel();
    if std::thread::Builder::new().name("appdoor-work".into()).spawn(move || { let _ = tx.send(f()); }).is_err() { return Got::Crashed; }
    let end = std::time::Instant::now() + d;
    loop {
        let r = rx.recv_timeout(Duration::from_millis(25));
        if stop.load(SeqCst) { return Got::Stopped(match r { Ok(v) => Some(v), Err(mpsc::RecvTimeoutError::Disconnected) => None, Err(_) => rx.recv_timeout(grace).ok() }); }
        match r { Ok(v) => return Got::Done(v), Err(mpsc::RecvTimeoutError::Disconnected) => return Got::Crashed, Err(_) => {} }
        if std::time::Instant::now() >= end { return Got::Late; }
    }
}

/// `YourApp --mcp`: the program an agent starts. It has no window and knows nothing itself: it passes messages to the running app
/// and back. Started with `--remote` as well, what comes in is a remote controller's (remote.rs). With the app closed it still answers, and says to open it. Returns the exit code.
pub fn helper(app: &str, name: &str) -> i32 {
    if std::env::args().any(|a| a == "--remote") { return helper_remote(app, name); }
    match pipe::connect(app) { Ok(w) => pass(w, false), Err(e) => alone(app, name, e.kind() == io::ErrorKind::PermissionDenied, false) }
}
/// The same for a remote controller's messages: marked as such before the first of them, so none can pass for a local agent's.
pub fn helper_remote(app: &str, name: &str) -> i32 {
    match pipe::connect(app) { Ok(mut w) => if writeln!(w, "{}", json!({ "jsonrpc": "2.0", "method": REMOTE_ONLY })).is_ok() { pass(w, false) } else { 1 }, Err(e) => alone(app, name, e.kind() == io::ErrorKind::PermissionDenied, true) }
}
/// The id of the agent's initialize, said again to an app that opened after the agent started: its answer is not the agent's.
const AGAIN: &str = "appdoor/initialize-again";
fn pass(w: Box<dyn pipe::Wire>, again: bool) -> i32 {
    let (Ok(mut from), Ok(mut to)) = (w.other(), w.other()) else { return 1 };
    if again {
        /* (the app opened later: its answer to the initialize said again is not passed on; the agent is told the tools changed instead) */
        std::thread::spawn(move || {
            let mut i = io::stdin().lock();
            let _ = io::copy(&mut i, &mut to);
            w.end();
        });
        let mut o = io::stdout().lock();
        for l in BufReader::new(from).lines() {
            let Ok(l) = l else { return 0 };
            let line = if serde_json::from_str::<Value>(&l).ok().and_then(|v| v.get("id").cloned()) == Some(json!(AGAIN)) { json!({ "jsonrpc": "2.0", "method": "notifications/tools/list_changed" }).to_string() } else { l };
            if writeln!(o, "{line}").and_then(|_| o.flush()).is_err() { return 0; }
        }
        return 0;
    }
    std::thread::spawn(move || {
        let (mut i, mut b) = (io::stdin().lock(), [0u8; 16384]);
        loop { match i.read(&mut b) { Ok(0) | Err(_) => break, Ok(n) => if to.write_all(&b[..n]).is_err() { break } } }
        w.end();
    });
    let (mut o, mut b) = (io::stdout().lock(), [0u8; 16384]);
    loop { match from.read(&mut b) { Ok(0) | Err(_) => return 0, Ok(n) => if o.write_all(&b[..n]).and_then(|_| o.flush()).is_err() { return 0 } } }
}
/// The app is not open (or what answers is not it): every call says so. When the app opens later, the next message finds it:
/// the agent's initialize is said to it again, the agent is told the tools changed, and from then on messages pass as usual.
fn alone(app: &str, name: &str, mut squatter: bool, remote: bool) -> i32 {
    let mut init: Option<Value> = None;
    let mut stdin = io::stdin().lock();
    let mut l = String::new();
    loop {
        l.clear();
        match stdin.read_line(&mut l) { Ok(0) | Err(_) => return 0, Ok(_) => {} }
        let Ok(m) = serde_json::from_str::<Value>(l.trim()) else { continue };
        if s(&m, "method") == "initialize" { init = Some(m.clone()); }
        if let Some(first) = init.as_ref().filter(|_| s(&m, "method") != "initialize") {
            match pipe::connect(app) {
                Ok(mut w) => {
                    let mut again = first.clone(); again["id"] = json!(AGAIN);
                    let said = (if remote { writeln!(w, "{}", json!({ "jsonrpc": "2.0", "method": REMOTE_ONLY })) } else { Ok(()) })
                        .and_then(|_| writeln!(w, "{again}"))
                        .and_then(|_| writeln!(w, "{}", json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })))
                        .and_then(|_| if s(&m, "method") == "notifications/initialized" { Ok(()) } else { writeln!(w, "{}", l.trim()) });
                    if said.is_err() { return 1; }
                    drop(stdin);
                    return pass(w, true);
                }
                Err(e) => squatter = e.kind() == io::ErrorKind::PermissionDenied,
            }
        }
        let why = if squatter { format!("Refused: what answers is not {name} running as you. Close other users' copies, then try again.") } else { format!("{name} isn't open. Open it on this PC, and turn on agent access in its settings.") };
        let Some(id) = m.get("id").cloned() else { continue };
        let a = match s(&m, "method") {
            "initialize" => json!({ "jsonrpc": "2.0", "id": id, "result": { "protocolVersion": PROTOCOL, "capabilities": { "tools": { "listChanged": true } }, "serverInfo": { "name": name, "version": "0" } } }),
            "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
            "tools/list" => json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": [] } }),
            _ => err(id, -32000, "HOST_DISPOSED", &why),
        };
        if writeln!(io::stdout(), "{a}").is_err() { break; }
    }
    0
}
