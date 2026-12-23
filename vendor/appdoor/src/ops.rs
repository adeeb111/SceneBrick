//! What agents had done: jobs that outlive the agent's connection, the same request never done twice, and a receipt for each thing done.
//!
//! A tool that creates or changes (P2, P3), or gives sensitive data, is written to a file beside the settings before it starts and again when it
//! ends. So after a crash or a lost connection AppDoor knows what was done, what was not, and what it can't know. Each receipt carries the hash of the
//! one before it: a changed or missing line shows. (It shows damage and careless edits. Another program of this same Windows user could write the
//! whole file anew; nothing kept under the user's own account can rule that out.)
use crate::{policy::{epoch_ms, no, short, No}, remote::Far, seal};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{atomic::AtomicBool, Arc};

const KEEP_RECEIPTS: usize = 1000;
const KEEP_JOBS: usize = 200;
const KEEP_FOR: u64 = 24 * 3600 * 1000;
/// Answers held in memory for agents to fetch, all together.
const KEEP_BYTES: usize = 4 << 20;
/// An answer up to this is kept in the file too, so the same request gets it again after a restart.
const KEEP_ANSWER: usize = 64 << 10;
const BIG_FILE: u64 = 4 << 20;

fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }
pub fn sha(b: &[u8]) -> String { hex(&Sha256::digest(b)) }
/// A name nobody can guess: whoever has a job's name may ask about it.
pub fn random_id() -> Option<String> { let mut b = [0u8; 16]; getrandom::fill(&mut b).ok()?; Some(hex(&b)) }
/// The same for the same tool and inputs, whatever order the inputs come in.
pub fn digest(tool: &str, args: &Value) -> String {
    fn put(v: &Value, o: &mut String) {
        match v {
            Value::Object(m) => { let mut k: Vec<_> = m.iter().collect(); k.sort_by_key(|x| x.0); o.push('{'); for (n, x) in k { o.push_str(&Value::from(n.as_str()).to_string()); o.push(':'); put(x, o); o.push(','); } o.push('}'); }
            Value::Array(l) => { o.push('['); for x in l { put(x, o); o.push(','); } o.push(']'); }
            v => o.push_str(&v.to_string()),
        }
    }
    let mut o = format!("{tool}\n"); put(args, &mut o); sha(o.as_bytes())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State { Waiting, Running, Completed, Failed, /** never started, or stopped before it did anything */ Cancelled, /** may or may not have been done */ Unknown }
impl State {
    pub fn name(self) -> &'static str { ["waiting_for_yes", "running", "completed", "failed", "cancelled", "outcome_unknown"][self as usize] }
    fn from(x: &str) -> State { [State::Waiting, State::Running, State::Completed, State::Failed, State::Cancelled].into_iter().find(|s| s.name() == x).unwrap_or(State::Unknown) }
    pub fn over(self) -> bool { !matches!(self, State::Waiting | State::Running) }
}

/// One call, from when it was asked for.
#[derive(Clone)]
pub struct Op {
    pub id: String,
    pub session: u64,
    pub client: String,
    /// the remote controller that asked; none for an agent on this PC
    pub far: Option<Far>,
    /// whether the app checked its own work, and what it found: verified, failed, unavailable or unverified
    pub checked: &'static str,
    pub tool: String,
    /// none for one read back from the file: only the same request, sent again, gets its answer
    pub args: Option<Value>,
    pub digest: String,
    /// the agent's own name for this request; the same name is never done twice
    pub key: Option<String>,
    /// written down: it creates, changes or gives sensitive data
    pub kept: bool,
    pub sensitive: bool,
    pub state: State,
    pub at: u64,
    pub ended: u64,
    /// goes on without its agent, and its answer waits here
    pub job: bool,
    /// the core's answer: a result, or the refusal's code and words
    pub answer: Option<Result<Value, (String, String)>>,
    pub receipt: Option<Value>,
    pub stop: Arc<AtomicBool>,
    /// since when the person is being asked for it (0: not now), and how long they were asked in all
    pub asking: u64,
    pub yes_ms: u64,
    /// the app was given it: `at` is from then on when it began
    pub began: bool,
}
impl Op {
    pub fn view(&self) -> Value { json!({ "job_id": self.id, "tool": self.tool, "state": self.state.name(), "operation_id": self.key, "started_at": self.at, "ended_at": if self.ended == 0 { Value::Null } else { json!(self.ended) }, "receipt": self.receipt }) }
    fn size(&self) -> usize { match &self.answer { Some(Ok(v)) => v.to_string().len(), _ => 0 } }
}

#[derive(Default)]
pub struct Ops {
    pub all: VecDeque<Op>,
    pub receipts: VecDeque<Value>,
    last: String,
    app: String,
    file: Option<PathBuf>,
    /// the file held something that can't be read: what came before it was kept, the rest was set aside
    pub damaged: bool,
    /// for the receipts
    pub version: String,
    /// calls that were running when answers were forgotten: theirs is not kept either
    outdated: Vec<String>,
}

/* the file: each line on its own, sealed as the settings are, its length before it */
pub(crate) fn line(app: &str, v: &Value) -> io::Result<Vec<u8>> { let s = seal::seal(v.to_string().as_bytes(), app).ok_or_else(|| io::Error::other("it could not be sealed"))?; Ok([&(s.len() as u32).to_le_bytes()[..], &s].concat()) }
/* every whole line, and what stopped it: nothing, a cut last line (the PC went off while writing), or damage */
#[derive(PartialEq)]
pub(crate) enum End { Clean, Cut, Damaged }
pub(crate) fn lines(app: &str, b: &[u8]) -> (Vec<Value>, End) {
    let (mut l, mut i) = (Vec::new(), 0);
    while i < b.len() {
        let Some(n) = b.get(i..i + 4).map(|n| u32::from_le_bytes([n[0], n[1], n[2], n[3]]) as usize) else { return (l, End::Cut) };
        let Some(x) = b.get(i + 4..(i + 4).saturating_add(n)) else { return (l, if n > 2 << 20 { End::Damaged } else { End::Cut }) };
        let Some(v) = seal::unseal(x, app).and_then(|t| serde_json::from_slice(&t).ok()) else { return (l, End::Damaged) };
        l.push(v); i += 4 + n;
    }
    (l, End::Clean)
}

impl Ops {
    /// Reads what was done before. What had started and never ended has an unknown outcome, and that is written down too.
    pub fn open(app: &str, file: Option<PathBuf>) -> io::Result<Ops> {
        let mut o = Ops { app: app.into(), file, ..Ops::default() };
        let Some(f) = o.file.clone() else { return Ok(o) };
        let b = match std::fs::read(&f) { Ok(b) => b, Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(o), Err(e) => return Err(e) };
        let (l, end) = lines(app, &b);
        for v in &l { o.read(v); }
        /* (set aside once, not at every start; while that copy is there the record is told as damaged) */
        let aside = f.with_extension("damaged");
        o.damaged = aside.exists();
        if !o.damaged && (end == End::Damaged || !o.whole()) { std::fs::copy(&f, aside)?; o.damaged = true; }
        let lost: Vec<String> = o.all.iter().filter(|x| !x.state.over()).map(|x| x.id.clone()).collect();
        if end != End::Clean || b.len() as u64 > BIG_FILE || l.len() > KEEP_RECEIPTS * 3 { o.trim(); o.rewrite(&f)?; }
        for id in lost { o.end(&id, State::Unknown, "interrupted", None); }
        Ok(o)
    }
    fn read(&mut self, v: &Value) {
        let t = |k: &str| v[k].as_str().unwrap_or("").to_string();
        match v["is"].as_str() {
            /* (one line for each: a second one would never end) */
            Some("start") if self.find(&t("id")).is_some() => {}
            Some("start") => self.all.push_back(Op { id: t("id"), session: 0, client: t("client"), far: v["controller_key"].as_str().map(|k| Far { key: k.into(), name: t("controller") }), checked: "unverified", tool: t("tool"), args: None, digest: t("digest"), key: v["key"].as_str().map(Into::into), kept: true, sensitive: v["sensitive"] == true, state: State::Running, at: v["at"].as_u64().unwrap_or(0), ended: 0, job: true, answer: None, receipt: None, stop: Arc::default(), asking: 0, yes_ms: 0, began: true }),
            Some("end") => {
                if let Some(x) = self.all.iter_mut().find(|x| x.id == v["id"]) {
                    x.state = State::from(&t("state")); x.ended = v["receipt"]["ended_at"].as_u64().unwrap_or(1); x.receipt = Some(v["receipt"].clone());
                    x.answer = v.get("answer").filter(|a| !a.is_null()).map(|a| Ok(a.clone()));
                }
                self.last = v["receipt"]["hash"].as_str().unwrap_or("").into();
                self.receipts.push_back(v["receipt"].clone());
            }
            _ => {}
        }
    }
    fn rewrite(&self, f: &Path) -> io::Result<()> {
        let mut whole = Vec::new();
        /* (only what is in the file anyway: one that waits for its yes is written when it begins, and one that is not kept, never) */
        for x in self.all.iter().filter(|x| x.kept && (x.receipt.is_some() || x.state == State::Running)) { whole.extend(line(&self.app, &start_of(x))?); }
        /* (ends in the receipts' own order, which is their chain's) */
        for r in &self.receipts { let x = self.all.iter().find(|x| x.id == r["job_id"]); whole.extend(line(&self.app, &json!({ "is": "end", "id": r["job_id"], "state": r["outcome"], "answer": x.map(kept_answer), "receipt": r }))?); }
        let t = f.with_extension(format!("new-{}", std::process::id()));
        let mut o = std::fs::File::create(&t)?; o.write_all(&whole)?; o.sync_all()?; drop(o);
        std::fs::rename(t, f)
    }
    fn write(&self, v: &Value) -> io::Result<()> {
        let Some(f) = &self.file else { return Ok(()) };
        if let Some(d) = f.parent() { std::fs::create_dir_all(d)?; }
        let mut o = std::fs::OpenOptions::new().create(true).append(true).open(f)?;
        let was = o.metadata()?.len();
        /* (a line half written, a full disk, is taken back: it would hide every line after it) */
        if let Err(e) = o.write_all(&line(&self.app, v)?).and_then(|_| o.sync_data()) { drop(o); let _ = std::fs::OpenOptions::new().write(true).open(f).and_then(|o| o.set_len(was)); return Err(e); }
        Ok(())
    }

    pub fn find(&self, id: &str) -> Option<&Op> { self.all.iter().find(|x| x.id == id) }
    pub fn change(&mut self, id: &str) -> Option<&mut Op> { self.all.iter_mut().find(|x| x.id == id) }
    /// The one with this name that counts: one that was refused or cancelled before it began may be tried again under the same name, and so may one the app
    /// says it failed. Only the same caller's: the same agent program (its client name) and the same remote controller (its key), or this PC's, so
    /// one agent can never read another's answer by sending its _operation_id. Kept over a restart, as both are written down.
    pub fn same(&self, key: &str, client: &str, far: Option<&Far>) -> Option<&Op> {
        let fk = far.map(|f| f.key.as_str());
        self.all.iter().rev().find(|x| x.key.as_deref() == Some(key) && x.client == client && x.far.as_ref().map(|f| f.key.as_str()) == fk && !matches!(x.state, State::Cancelled | State::Failed))
    }
    /// The same change by the same agent, still on its way: a second one sent by mistake.
    pub fn twin(&self, session: u64, digest: &str) -> Option<&Op> { self.all.iter().find(|x| x.kept && x.session == session && !x.state.over() && x.digest == digest) }

    /// Written down as begun, before anything is done. What can't be written down is not done.
    pub fn begin(&mut self, id: &str) -> Result<(), No> {
        let Some(x) = self.change(id) else { return no("HOST_ERROR", "The app could not do that.") };
        x.at = epoch_ms(); x.began = true;
        let v = x.kept.then(|| start_of(x));
        /* (running only once that is written: one that never began gets no receipt) */
        if v.is_some_and(|v| self.write(&v).is_err()) { return no("JOURNAL_UNAVAILABLE", "The app can't write down what is done, so nothing was done."); }
        if let Some(x) = self.change(id) { x.state = State::Running; }
        Ok(())
    }
    /// How it ended. Gives the receipt, if it is one to keep. False with it when the receipt could not be written.
    pub fn end(&mut self, id: &str, state: State, by: &str, answer: Option<Result<Value, (String, String)>>) -> Option<(Value, bool)> {
        let (last, version) = (self.last.clone(), self.version.clone());
        let old = self.outdated.iter().position(|x| x == id).map(|k| self.outdated.remove(k)).is_some();
        let x = self.change(id)?;
        let begun = x.state == State::Running;
        x.state = state; x.ended = epoch_ms(); x.answer = answer;
        let mut out = None;
        if x.kept && begun {
            let of = match &x.answer { Some(Ok(v)) => json!(sha(v["structuredContent"]["result"].to_string().as_bytes())), _ => Value::Null };
            let mut r = json!({ "receipt_id": random_id(), "job_id": x.id, "operation_id": x.key, "tool": x.tool, "client": x.client, "origin": if x.far.is_some() { "remote" } else { "local" }, "controller": x.far.as_ref().map(|f| &f.name), "device": crate::remote::device(), "app_version": version, "inputs_sha256": x.digest, "inputs": x.args.as_ref().map(short), "result_sha256": of, "outcome": state.name(), "verification": x.checked, "approved_by": by, "started_at": x.at, "ended_at": x.ended, "previous": last });
            r["hash"] = json!(sha(r.to_string().as_bytes()));
            x.receipt = Some(r.clone());
            let v = json!({ "is": "end", "id": x.id, "state": state.name(), "answer": if old { Value::Null } else { kept_answer(x) }, "receipt": r });
            let ok = self.write(&v).is_ok();
            self.last = r["hash"].as_str().unwrap_or("").into();
            self.receipts.push_back(r.clone());
            out = Some((r, ok));
        }
        /* an answer already given is not held; a change's is, for the same request sent again */
        if self.find(id).is_some_and(|x| !x.job && !x.kept || x.kept && !begun && !x.job) { self.all.retain(|x| x.id != id); }
        if old { if let Some(x) = self.change(id) { x.answer = None; } }
        self.trim();
        out
    }
    fn trim(&mut self) {
        let now = epoch_ms();
        while self.receipts.len() > KEEP_RECEIPTS { self.receipts.pop_front(); }
        /* (a change's name is remembered as long as there is room, so a late retry is still known; its answer goes first) */
        self.all.retain(|x| !x.state.over() || x.kept || now.saturating_sub(x.ended) < KEEP_FOR);
        while self.all.iter().filter(|x| x.state.over()).count() > KEEP_JOBS { let i = self.all.iter().position(|x| x.state.over() && !x.kept).or_else(|| self.all.iter().position(|x| x.state.over())).unwrap_or(0); self.all.remove(i); }
        let mut n: usize = self.all.iter().map(Op::size).sum();
        for x in self.all.iter_mut().filter(|x| x.state.over()) { if n <= KEEP_BYTES { break; } n -= x.size(); x.answer = None; }
    }
    /// Answers already kept, and those of calls running now, are given to nobody any more; that the thing was done, and its receipt, stay.
    pub fn forget_answers(&mut self) {
        self.outdated = self.all.iter().filter(|x| x.state == State::Running).map(|x| x.id.clone()).collect();
        let mut any = false;
        for x in self.all.iter_mut().filter(|x| x.state.over()) { any |= x.answer.take().is_some(); }
        if !any { return; }
        if let Some(f) = self.file.clone().filter(|f| f.exists()) { let _ = self.rewrite(&f); }
    }
    /// Whether every receipt is as it was written, and none between them is gone.
    pub fn whole(&self) -> bool {
        let mut last: Option<&str> = None;
        self.receipts.iter().all(|r| {
            let mut x = r.clone();
            let h = x.as_object_mut().and_then(|o| o.shift_remove("hash"));
            let ok = h.as_ref().and_then(Value::as_str).is_some_and(|h| h == sha(x.to_string().as_bytes())) && last.is_none_or(|l| r["previous"] == l);
            last = r["hash"].as_str(); ok
        })
    }
}
fn start_of(x: &Op) -> Value { json!({ "is": "start", "id": x.id, "key": x.key, "tool": x.tool, "client": x.client, "controller": x.far.as_ref().map(|f| &f.name), "controller_key": x.far.as_ref().map(|f| &f.key), "digest": x.digest, "sensitive": x.sensitive, "at": x.at }) }
/* sensitive answers never reach the disk */
fn kept_answer(x: &Op) -> Value { match &x.answer { Some(Ok(v)) if !x.sensitive => Some(v).filter(|v| v.to_string().len() <= KEEP_ANSWER).cloned().unwrap_or(Value::Null), _ => Value::Null } }

#[cfg(test)]
mod tests {
    use super::*;

    fn op(id: &str, kept: bool) -> Op { Op { id: id.into(), session: 1, client: "H".into(), far: None, checked: "unverified", tool: "t".into(), args: Some(json!({})), digest: id.into(), key: None, kept, sensitive: false, state: State::Waiting, at: 1, ended: 0, job: true, answer: None, receipt: None, stop: Arc::default(), asking: 0, yes_ms: 0, began: false } }
    fn done() -> Option<Result<Value, (String, String)>> { Some(Ok(json!({ "structuredContent": { "result": "secret" } }))) }

    #[test]
    fn forgetting_answers_leaves_the_record_as_it_was() {
        let d = std::env::temp_dir().join(format!("appdoor-forget-{}", random_id().unwrap()));
        std::fs::create_dir_all(&d).unwrap();
        let f = d.join("done");
        let mut o = Ops::open("t", Some(f.clone())).unwrap();
        for (id, kept) in [("done", true), ("read", false), ("runs", true), ("job", false), ("waits", true), ("refused", true)] { o.all.push_back(op(id, kept)); }
        for id in ["done", "read"] { o.begin(id).unwrap(); o.end(id, State::Completed, "person", done()); }
        for id in ["runs", "job"] { o.begin(id).unwrap(); }
        o.end("refused", State::Cancelled, "nobody", None);
        o.forget_answers();
        /* what was running then is not kept either; what waited and began after it is */
        o.begin("waits").unwrap();
        for id in ["runs", "job", "waits"] { o.end(id, State::Completed, "person", done()); }
        let has = |o: &Ops, id: &str| o.find(id).is_some_and(|x| x.answer.is_some());
        assert_eq!(["done", "read", "runs", "job", "waits"].map(|x| has(&o, x)), [false, false, false, false, true]);
        for _ in 0..2 {
            let o = Ops::open("t", Some(f.clone())).unwrap();
            let l: Vec<_> = o.all.iter().map(|x| (x.id.as_str(), x.state, x.answer.is_some())).collect();
            assert_eq!(l, [("done", State::Completed, false), ("runs", State::Completed, false), ("waits", State::Completed, true)]);
            assert!(o.whole() && !o.damaged && o.receipts.len() == 3);
        }
    }
}
