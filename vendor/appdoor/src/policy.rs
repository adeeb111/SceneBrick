//! What agents may do now, as the user chose: everything starts off, and anything new an update brings starts off too.
use crate::{manifest::{level, s}, remote::{self, Far}};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub type No = (&'static str, String);
pub(crate) fn no<T>(code: &'static str, m: impl Into<String>) -> Result<T, No> {
    Err((code, m.into()))
}
pub(crate) fn epoch_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// The approval a call still needs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Needs { Nothing, Yes, Strong }

/// What the user allows: the part a profile holds.
#[derive(Clone, Debug)]
pub struct Grants {
    max: u8,
    personal: bool,
    sensitive: bool,
    groups: HashMap<String, bool>,
    tools: HashMap<String, String>,
    events: HashMap<String, bool>,
    destinations: Vec<String>,
    /// by name, what an agent may reach: { "folder": ["C:\\Reports"], "project": ["A"] }. A name with nothing in it reaches nothing.
    scopes: HashMap<String, Vec<String>>,
}
impl Default for Grants {
    fn default() -> Self { Grants { max: 1, personal: false, sensitive: false, groups: HashMap::new(), tools: HashMap::new(), events: HashMap::new(), destinations: Vec::new(), scopes: HashMap::new() } }
}
impl Grants {
    fn json(&self) -> Value {
        json!({ "max_level": format!("P{}", self.max), "personal": self.personal, "sensitive": self.sensitive, "groups": self.groups, "tools": self.tools, "events": self.events, "destinations": self.destinations, "scopes": self.scopes })
    }
    /// Only the keys given, each in its shape. `m`: the manifest, for what "*" stands for. `kept`: read back from our own file, where folders are resolved already.
    fn apply(&mut self, o: &Map<String, Value>, m: &Value, kept: bool) -> Result<(), String> {
        let caps = || m["capabilities"].as_array().into_iter().flatten();
        let mut g = self.clone();
        if let Some(x) = o.get("max_level") { g.max = x.as_str().and_then(level).ok_or("max_level must be P0 to P3")?; }
        for (k, to) in [("personal", &mut g.personal), ("sensitive", &mut g.sensitive)] { if let Some(x) = o.get(k) { *to = x.as_bool().ok_or(format!("{k} must be true or false"))?; } }
        if o.get("tools").is_some_and(|t| match t { Value::Object(t) => t.values().any(|x| !matches!(x.as_str(), Some("featured" | "searchable" | "off"))), Value::Array(_) => false, _ => true }) {
            return Err("a tool is featured, searchable or off".into());
        }
        for (k, x) in o.get("groups").and_then(Value::as_object).into_iter().flatten() {
            if let Some(b) = x.as_bool() { if k == "*" { for c in caps() { g.groups.insert(s(c, "group").into(), b); } } else { g.groups.insert(k.clone(), b); } }
        }
        for (k, x) in o.get("tools").and_then(Value::as_object).into_iter().flatten() {
            let w = x.as_str().unwrap_or("off").to_string();
            if k == "*" { for c in caps() { g.tools.insert(s(c, "id").into(), w.clone()); } } else if caps().any(|c| s(c, "id") == k) { g.tools.insert(k.clone(), w); }
        }
        let events = || m.get("events").and_then(Value::as_array).into_iter().flatten();
        for (k, x) in o.get("events").and_then(Value::as_object).into_iter().flatten() {
            if let Some(b) = x.as_bool() { if k == "*" { for e in events() { g.events.insert(s(e, "id").into(), b); } } else if events().any(|e| s(e, "id") == k) { g.events.insert(k.clone(), b); } }
        }
        if let Some(d) = o.get("destinations").and_then(Value::as_array) { g.destinations = d.iter().filter_map(Value::as_str).map(|x| x.trim().to_ascii_lowercase()).filter(|x| !x.is_empty() && !x.contains('*')).take(200).collect(); }
        if let Some(x) = o.get("scopes") {
            for (k, l) in x.as_object().ok_or("scopes must be { name: [ what may be reached ] }")? {
                let l = l.as_array().ok_or(format!("the scope {k} must be a list"))?;
                let mut v = Vec::new();
                for x in l.iter().take(200) {
                    let x = x.as_str().map(str::trim).filter(|x| !x.is_empty() && x.len() <= 1024).ok_or(format!("the scope {k} holds something that is not a name"))?;
                    v.push(if k == "folder" && !kept { crate::scope::root(x)? } else { x.to_string() });
                }
                g.scopes.insert(k.clone(), v);
            }
        }
        *self = g;
        Ok(())
    }
}

/// How much is stopped: the emergency stop, kept until the user resumes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Stop { Nothing, /** what creates or changes; reading goes on */ Changes, All }
impl Stop {
    pub fn name(self) -> &'static str { ["none", "changes", "all"][self as usize] }
    fn from(x: &str) -> Option<Stop> { [Stop::Nothing, Stop::Changes, Stop::All].into_iter().find(|s| s.name() == x) }
}

/// The profiles every app has. They choose tools and events; personal and sensitive data, folders and hosts stay as the user set them, but for
/// "everything", which opens data too and so is only given for a time.
const PROFILES: [(&str, u8, &str); 4] = [
    ("look", 0, "Read what the app shows. Nothing is run or changed."),
    ("check", 1, "Read, and run checks."),
    ("help", 2, "Also make new files, each with your yes."),
    ("everything", 3, "All tools and all data, for a time you choose. Changes still ask for Windows Hello."),
];
const LONGEST_WINDOW: u64 = 240;

struct Window { name: String, grants: Grants, ends: Instant, ends_at: u64 }

/// What the user lets controllers on other PCs do: on top of everything else, never instead of it.
#[derive(Default)]
struct Remote { on: bool, max: u8, personal: bool, known: Vec<Far> }
impl Remote {
    fn json(&self) -> Value { json!({ "on": self.on, "max_level": format!("P{}", self.max), "personal": self.personal, "controllers": self.known.iter().map(|f| json!({ "name": f.name, "key": f.key })).collect::<Vec<_>>() }) }
}

pub struct Policy {
    pub manifest: Value,
    pub on: bool,
    stop: Stop,
    remote: Remote,
    /// what the user set, and what holds instead until its time is up
    base: Grants,
    window: Option<Window>,
    /// the profile last chosen, until something is changed by hand
    profile: Option<String>,
    mine: HashMap<String, Grants>,
    file: Option<PathBuf>,
    normal: VecDeque<Instant>,
    heavy: VecDeque<Instant>,
    refused: VecDeque<Instant>,
    /// counts up with every change: a call or a yes given before it is judged again
    pub version: u64,
    audit: VecDeque<Value>,
    pub limits: (usize, usize),
}

impl Policy {
    pub fn new(manifest: Value, file: Option<PathBuf>) -> Self {
        let mut p = Policy { manifest, on: false, stop: Stop::Nothing, remote: Remote::default(), base: Grants::default(), window: None, profile: None, mine: HashMap::new(), file, normal: VecDeque::new(), heavy: VecDeque::new(), refused: VecDeque::new(), version: 1, audit: VecDeque::new(), limits: (30, 3) };
        /* settings that can't be read are no settings: everything off, never a guess */
        /* (and settings not sealed by this app for this user are none: seal.rs) */
        let app = s(&p.manifest, "app_id").to_string();
        if let Some(Value::Object(o)) = p.file.as_ref().and_then(|f| std::fs::read(f).ok()).and_then(|b| crate::seal::unseal(&b, &app)).and_then(|t| serde_json::from_slice::<Value>(&t).ok()) {
            /* (a stop outlives the app: opening it again does not resume; a window does not) */
            if p.base.apply(&o, &p.manifest, true).is_ok() {
                p.on = o.get("on").and_then(Value::as_bool).unwrap_or(false);
                p.stop = match o.get("stop") { None => Stop::Nothing, Some(x) => x.as_str().and_then(Stop::from).unwrap_or(Stop::All) };
                p.remote = remote_of(&Remote::default(), o.get("remote")).unwrap_or_default();
                p.profile = o.get("profile").and_then(Value::as_str).map(Into::into);
                for (k, v) in o.get("profiles").and_then(Value::as_object).into_iter().flatten() {
                    let mut g = Grants::default();
                    if v.as_object().is_some_and(|v| g.apply(v, &p.manifest, true).is_ok()) { p.mine.insert(k.clone(), g); }
                }
            }
        }
        p
    }
    pub fn caps(&self) -> impl Iterator<Item = &Value> {
        self.manifest["capabilities"].as_array().into_iter().flatten()
    }
    pub fn cap(&self, id: &str) -> Option<&Value> {
        self.caps().find(|c| s(c, "id") == id)
    }
    fn events(&self) -> impl Iterator<Item = &Value> { self.manifest.get("events").and_then(Value::as_array).into_iter().flatten() }
    /// Ends a window whose time is up. True when that changed what agents may do. Asked before anything is judged, so a window needs no timer.
    pub fn tick(&mut self) -> bool {
        let over = self.window.as_ref().is_some_and(|w| Instant::now() >= w.ends || epoch_ms() >= w.ends_at);
        if over { self.window = None; self.version += 1; }
        over
    }
    fn now(&self) -> &Grants { self.window.as_ref().map(|w| &w.grants).unwrap_or(&self.base) }
    fn class_ok(&self, class: &str) -> bool { let g = self.now(); match class { "personal" => g.personal, "sensitive" => g.sensitive, "public" | "general" => true, _ => false } }
    /* (sensitive data never leaves the PC: its yes is given for someone who sits at it) */
    fn remote_class(&self, class: &str) -> bool { match class { "personal" => self.remote.personal, "sensitive" => false, _ => true } }
    pub fn remote_on(&self) -> bool { self.on && self.remote.on && self.stop != Stop::All }
    /// A controller that is allowed now: remote access is on, and the user has not removed it.
    pub fn knows(&self, f: &Far) -> bool { self.remote_on() && self.remote.known.contains(f) }
    pub fn controller(&self, key: &str) -> Option<Far> { self.remote.known.iter().find(|f| f.key == key).cloned() }
    pub fn stopped(&self) -> Stop { self.stop }
    pub fn personal(&self, far: Option<&Far>) -> bool { self.now().personal && (far.is_none() || self.remote.personal) }
    pub fn scope(&self, name: &str) -> &[String] { self.now().scopes.get(name).map(Vec::as_slice).unwrap_or(&[]) }
    /// "featured" (listed), "searchable" (found by searching), or "off".
    /// `far`: as that remote controller sees it; None for an agent on this PC.
    pub fn visibility(&self, c: &Value, far: Option<&Far>) -> &str {
        if far.is_some_and(|f| !self.knows(f) || level(s(c, "level")).is_none_or(|l| l > self.remote.max) || !self.remote_class(s(c, "data_class"))) { return "off"; }
        let (lv, g) = (level(s(c, "level")), self.now());
        if !self.on || self.stop == Stop::All || lv.is_none_or(|l| l > g.max) || !g.groups.get(s(c, "group")).copied().unwrap_or(false) || !self.class_ok(s(c, "data_class")) {
            return "off";
        }
        g.tools.get(s(c, "id")).map(String::as_str).unwrap_or("off")
    }
    /// An event agents may hear of now: its own switch, its group's, and its data's.
    pub fn event(&self, id: &str, far: Option<&Far>) -> Option<&Value> {
        let g = self.now();
        self.events().find(|e| s(e, "id") == id).filter(|e| self.on && self.stop != Stop::All && g.events.get(id).copied().unwrap_or(false) && g.groups.get(s(e, "group")).copied().unwrap_or(false) && self.class_ok(s(e, "data_class")) && far.is_none_or(|f| self.knows(f) && self.remote_class(s(e, "data_class"))))
    }
    pub fn events_now(&self, far: Option<&Far>) -> Vec<Value> { self.events().filter(|e| self.event(s(e, "id"), far).is_some()).map(|e| json!({ "id": s(e, "id"), "what": s(e, "what"), "data_class": s(e, "data_class") })).collect() }
    pub fn profile_now(&self) -> Value { match &self.window { Some(w) => json!({ "name": w.name, "ends_at": w.ends_at }), None => json!({ "name": self.profile.as_deref().unwrap_or("custom"), "ends_at": null }) } }
    pub fn settings(&self) -> Value {
        let g = self.now();
        let groups: Map<String, Value> = self.caps().chain(self.events()).map(|c| s(c, "group").to_string()).map(|n| { let on = g.groups.get(&n).copied().unwrap_or(false); (n, json!(on)) }).collect();
        let tools: Vec<Value> = self.caps().map(|c| json!({ "id": s(c, "id"), "what": s(c, "what"), "group": s(c, "group"), "level": s(c, "level"), "data_class": s(c, "data_class"), "scopes": crate::scope::names(c), "set": g.tools.get(s(c, "id")).map(String::as_str).unwrap_or("off"), "now": self.visibility(c, None) })).collect();
        let events: Vec<Value> = self.events().map(|e| json!({ "id": s(e, "id"), "what": s(e, "what"), "group": s(e, "group"), "data_class": s(e, "data_class"), "set": g.events.get(s(e, "id")).copied().unwrap_or(false), "now": self.event(s(e, "id"), None).is_some() })).collect();
        let mut names: Vec<&String> = self.mine.keys().collect(); names.sort();
        let profiles: Vec<Value> = PROFILES.iter().map(|p| json!({ "name": p.0, "what": p.2, "built_in": true, "needs_minutes": p.0 == "everything" })).chain(names.into_iter().map(|n| json!({ "name": n, "what": "Saved by you.", "built_in": false, "needs_minutes": false }))).collect();
        json!({ "on": self.on, "stop": self.stop.name(), "profile": self.profile_now(), "profiles": profiles, "max_level": format!("P{}", g.max), "personal": g.personal, "sensitive": g.sensitive, "groups": groups, "tools": tools, "events": events, "destinations": g.destinations, "scopes": g.scopes, "remote": self.remote.json() })
    }
    /// A profile's grants, starting from what the user set. Its tools are named one by one, so a later version's new ones still start off.
    fn profile(&self, name: &str) -> Option<Grants> {
        if let Some(g) = self.mine.get(name) { return Some(g.clone()); }
        let (_, lv, _) = PROFILES.iter().find(|p| p.0 == name)?;
        let mut g = Grants { max: *lv, groups: HashMap::new(), tools: HashMap::new(), events: HashMap::new(), ..self.base.clone() };
        for c in self.caps() {
            g.groups.insert(s(c, "group").into(), true);
            if level(s(c, "level")).is_some_and(|l| l <= *lv) { g.tools.insert(s(c, "id").into(), if s(c, "default_visibility") == "featured" { "featured" } else { "searchable" }.into()); }
        }
        for e in self.events() { g.groups.insert(s(e, "group").into(), true); g.events.insert(s(e, "id").into(), true); }
        if name == "everything" { g.personal = true; g.sensitive = true; }
        Some(g)
    }
    /// Changes settings: only the keys given, each in its shape, all of them or none. From the app's own screen only, never from an agent.
    /// `tools` is { id: "featured" | "searchable" | "off" }; "*" sets every tool of this version, named one by one, so a
    /// later version's new ones still start off. A change by hand ends a window, so what is turned off is off at once.
    pub fn apply(&mut self, v: &Value) -> Result<(), String> {
        let o = v.as_object().ok_or("settings must be an object")?;
        let on = match o.get("on") { None => self.on, Some(x) => x.as_bool().ok_or("on must be true or false")? };
        let remote = remote_of(&self.remote, o.get("remote"))?;
        let stop = match o.get("stop") { None => self.stop, Some(x) => x.as_str().and_then(Stop::from).ok_or("stop is none, changes or all")? };
        if on && !self.on && stop == Stop::All { return Err("Agents were stopped. Resume first (stop: none).".into()); }
        let word = |k: &str| match o.get(k) { None => Ok(None), Some(x) => x.as_str().map(str::trim).filter(|n| !n.is_empty() && n.chars().count() <= 40 && !n.chars().any(char::is_control)).map(|n| Some(n.to_string())).ok_or(format!("{k} must be a name")) };
        let (choose, save, drop) = (word("profile")?, word("save_profile")?, word("delete_profile")?);
        let minutes = match o.get("minutes") { None => None, Some(x) => Some(x.as_u64().filter(|m| (1..=LONGEST_WINDOW).contains(m)).ok_or(format!("minutes must be 1 to {LONGEST_WINDOW}"))?) };
        if minutes.is_some() && choose.is_none() { return Err("minutes goes with a profile".into()); }
        if choose.as_deref() == Some("everything") && minutes.is_none() { return Err("\"everything\" is only given for a time: say how many minutes".into()); }
        for n in [&save, &drop].into_iter().flatten() { if PROFILES.iter().any(|p| p.0 == n) { return Err(format!("{n} is a built-in profile")); } }
        if save.as_ref().is_some_and(|n| !self.mine.contains_key(n)) && self.mine.len() >= 20 { return Err("20 saved profiles are the most".into()); }
        let by_hand = ["max_level", "personal", "sensitive", "groups", "tools", "events", "destinations", "scopes"].iter().any(|k| o.contains_key(*k));
        let (mut base, mut window) = (self.base.clone(), None);
        if let Some(n) = &choose {
            let g = self.profile(n).ok_or(format!("there is no profile {n}"))?;
            if let Some(m) = minutes { window = Some(Window { name: n.clone(), grants: g, ends: Instant::now() + Duration::from_secs(m * 60), ends_at: epoch_ms() + m * 60_000 }); } else { base = g; }
        }
        if by_hand && window.is_some() { return Err("choose a timed profile on its own, without other changes".into()); }
        base.apply(o, &self.manifest, false)?;
        /* everything is well formed: from here on it is done */
        if by_hand || choose.is_some() || !on || stop == Stop::All { self.window = window.filter(|_| on && stop != Stop::All); }
        if by_hand { self.profile = None; } else if choose.is_some() && minutes.is_none() { self.profile = choose; }
        self.base = base;
        if let Some(n) = save { self.mine.insert(n.clone(), self.base.clone()); self.profile = Some(n); }
        if let Some(n) = drop { self.mine.remove(&n); if self.profile.as_ref() == Some(&n) { self.profile = None; } }
        self.on = on; self.stop = stop; self.remote = remote;
        self.version += 1;
        Ok(())
    }
    /// Keeps the settings, whole or not at all.
    pub fn save(&self) -> std::io::Result<()> {
        let Some(f) = &self.file else { return Ok(()) };
        if let Some(d) = f.parent() { std::fs::create_dir_all(d)?; }
        let mut body = self.base.json();
        body["on"] = json!(self.on); body["stop"] = json!(self.stop.name()); body["profile"] = json!(self.profile); body["remote"] = self.remote.json();
        body["profiles"] = Value::Object(self.mine.iter().map(|(k, g)| (k.clone(), g.json())).collect());
        let t = f.with_extension(format!("new-{}", std::process::id()));
        let sealed = crate::seal::seal(&serde_json::to_vec_pretty(&body)?, s(&self.manifest, "app_id")).ok_or_else(|| std::io::Error::other("the settings could not be sealed"))?;
        std::fs::write(&t, sealed)?;
        std::fs::rename(&t, f)
    }
    /// The tool, if it may be called at all now, with its inputs in shape. Folders and hosts are judged after (judge).
    pub fn shape(&self, id: &str, args: &Value, far: Option<&Far>) -> Result<&Value, No> {
        if self.stop == Stop::All { return no("STOPPED", "The user stopped all agents in this app. Nothing runs until they resume."); }
        if !self.on { return no("ACCESS_DISABLED", "Agent access is turned off in the app."); }
        if far.is_some_and(|f| !self.knows(f)) { return no("REMOTE_DISABLED", "Remote agents are turned off in the app, or this controller was removed."); }
        /* (the same words for a tool that is off and one that does not exist: what is off is not told) */
        let Some(c) = self.cap(id).filter(|c| self.visibility(c, far) != "off") else { return no("CAPABILITY_UNAVAILABLE", "Requested capability is unavailable.") };
        if let Err(e) = crate::manifest::check_inputs(c, args) { return no("INVALID_INPUT", e); }
        Ok(c)
    }
    /// Whether a call may run now, and the yes it still needs. Its folder inputs are resolved already (scope::resolve). `preview`: a dry run changes
    /// nothing, so only its data is asked about.
    pub fn judge(&self, id: &str, args: &Value, preview: bool, far: Option<&Far>) -> Result<(Value, Needs), No> {
        let c = self.shape(id, args, far)?;
        if !preview && self.stop == Stop::Changes && level(s(c, "level")) >= Some(2) { return no("STOPPED", "The user paused everything that creates or changes. Reading still works."); }
        crate::scope::check(c, args, &|n| self.scope(n))?;
        let ex = &c["execution"];
        if s(ex, "connectivity") != "offline" { self.destinations(c, args)?; }
        let needs = if s(c, "data_class") == "sensitive" { Needs::Strong } else if preview { Needs::Nothing } else if s(c, "level") == "P3" { Needs::Strong } else { match s(ex, "approval") { "none" => Needs::Nothing, "yes_card" => Needs::Yes, _ => Needs::Strong } };
        Ok((c.clone(), needs))
    }
    /// Every input that holds an address (host_like), each item of a list, against the destinations allowed: a name the person or the
    /// manifest listed, or under "public" any address on the public internet. What comes back: for each host allowed by "public", the
    /// addresses it was checked at, for the app to connect to (none for a listed name: the person chose it).
    pub fn destinations(&self, c: &Value, args: &Value) -> Result<Map<String, Value>, No> {
        let ex = &c["execution"];
        let mine = ex.get("allowed_destinations").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str);
        let all: Vec<String> = mine.map(str::to_ascii_lowercase).chain(self.now().destinations.iter().cloned()).collect();
        let props = &c["inputs"]["properties"];
        let mut got = Map::new();
        for (k, v) in args.as_object().into_iter().flatten() {
            if k.starts_with('_') || !host_like(k, &props[k.as_str()]) { continue; }
            let vals: Vec<&Value> = match v { Value::Array(l) => l.iter().collect(), Value::Null => vec![], v => vec![v] };
            for t in vals {
                let Some(t) = t.as_str() else { return no("DESTINATION_DENIED", format!("\"{k}\" must be an address.")) };
                let h = host_of(t);
                if h.is_empty() { return no("DESTINATION_DENIED", "That address can't be read (a name and password in it, or spaces)."); }
                if all.contains(&h) { continue; }
                /* "public": any address on the public internet, never the person's own network (resolved, every address) */
                if all.iter().any(|d| d == PUBLIC) {
                    match public_addresses(&h) {
                        Ok(a) => { got.insert(h, json!(a.iter().map(|x| x.to_string()).collect::<Vec<_>>())); continue; }
                        Err(why) => return no("DESTINATION_DENIED", format!("\"{h}\" {why}: agents may reach the public internet only, not this PC or its own network, unless the person allows that address.")),
                    }
                }
                return no("DESTINATION_DENIED", format!("\"{h}\" is not one of the destinations allowed in the app."));
            }
        }
        Ok(got)
    }
    /// Whether the person may be asked again: after three refusals in ten minutes agents wait, so a no can't be worn down.
    pub fn may_ask(&mut self) -> Result<(), No> {
        let now = Instant::now();
        while self.refused.front().is_some_and(|t| now.duration_since(*t).as_secs() >= 600) { self.refused.pop_front(); }
        if self.refused.len() >= 3 { return no("ASKING_PAUSED", "The person at the PC said no several times. Ask them directly before trying again."); }
        Ok(())
    }
    pub fn asked(&mut self, yes: bool) { if yes { self.refused.clear(); } else { self.refused.push_back(Instant::now()); } }
    /// One limit for all agents together: calls a minute, and heavy ones in ten minutes.
    pub fn take_turn(&mut self, heavy: bool) -> Result<(), No> {
        let now = Instant::now();
        let old = |q: &mut VecDeque<Instant>, secs: u64| while q.front().is_some_and(|t| now.duration_since(*t).as_secs() >= secs) { q.pop_front(); };
        old(&mut self.normal, 60);
        old(&mut self.heavy, 600);
        if self.normal.len() >= self.limits.0 { return no("RATE_LIMITED", "Too many calls this minute. Try again shortly."); }
        if heavy && self.heavy.len() >= self.limits.1 { return no("RATE_LIMITED", "Heavy checks are limited to a few in ten minutes. Try again later."); }
        if heavy { self.heavy.push_back(now); }
        self.normal.push_back(now);
        Ok(())
    }
    /// A line of what agents did: never an input's whole text, never a secret or a path. The newest 2,000 are kept.
    pub fn log(&mut self, client: &str, id: &str, args: &Value, outcome: &str, by: &str) {
        self.audit.push_back(json!({ "at": epoch_ms(), "client": client, "tool": id, "inputs": short(args), "outcome": outcome, "approved_by": by }));
        while self.audit.len() > 2000 { self.audit.pop_front(); }
    }
    pub fn audit(&self) -> Value { Value::Array(self.audit.iter().cloned().collect()) }
}

/* { on, max_level, personal, add: { name, key }, remove: name }; `controllers`, the whole list, is how it is kept */
fn remote_of(now: &Remote, v: Option<&Value>) -> Result<Remote, String> {
    let mut r = Remote { on: now.on, max: now.max, personal: now.personal, known: now.known.clone() };
    let Some(v) = v else { return Ok(r) };
    let o = v.as_object().ok_or("remote must be an object")?;
    let flag = |k: &str, was: bool| match o.get(k) { None => Ok(was), Some(x) => x.as_bool().ok_or(format!("remote {k} must be true or false")) };
    r.on = flag("on", r.on)?; r.personal = flag("personal", r.personal)?;
    if let Some(x) = o.get("max_level") { r.max = x.as_str().and_then(level).ok_or("remote max_level must be P0 to P3")?; }
    let one = |x: &Value| -> Result<Far, String> {
        let name = s(x, "name").trim();
        if name.is_empty() || name.chars().count() > 40 || name.chars().any(char::is_control) { return Err("a controller needs a name of at most 40 letters".into()); }
        Ok(Far { key: remote::key(s(x, "key")).ok_or("that is not a controller's public key (64 letters and digits)")?, name: name.into() })
    };
    if let Some(n) = o.get("remove") { let n = n.as_str().ok_or("remove takes a controller's name")?; let was = r.known.len(); r.known.retain(|f| f.name != n); if r.known.len() == was { return Err(format!("there is no controller {n}")); } }
    if let Some(l) = o.get("controllers").and_then(Value::as_array) { r.known = l.iter().map(one).collect::<Result<_, _>>()?; }
    if let Some(x) = o.get("add") {
        let f = one(x)?;
        if r.known.iter().any(|k| k.name == f.name || k.key == f.key) { return Err("that controller, or that name, is already there".into()); }
        if r.known.len() >= 20 { return Err("20 controllers are the most".into()); }
        r.known.push(f);
    }
    Ok(r)
}
/// The destination that allows any public internet address (a person's setting): never a private, loopback, link-local, shared
/// (CGNAT), metadata, multicast, broadcast or unspecified one, nor a name that resolves to any of those (every address it has).
pub const PUBLIC: &str = "public";
/// Whether an address is on the public internet.
pub fn public_ip(ip: std::net::IpAddr) -> bool {
    use std::net::IpAddr;
    match ip {
        IpAddr::V4(a) => {
            let o = a.octets();
            !(a.is_private() || a.is_loopback() || a.is_link_local() || a.is_broadcast() || a.is_unspecified() || a.is_multicast() || a.is_documentation()
                || o[0] == 0 || (o[0] == 100 && (o[1] & 0xC0) == 64) || o[0] >= 240 || (o[0] == 192 && o[1] == 0 && o[2] == 0) || (o[0] == 198 && (o[1] & 0xFE) == 18))
        }
        IpAddr::V6(a) => {
            if let Some(v4) = a.to_ipv4_mapped() { return public_ip(IpAddr::V4(v4)); }
            let s = a.segments();
            /* (NAT64, 64:ff9b::/96: the IPv4 address inside it) */
            if s[0] == 0x64 && s[1] == 0xff9b && s[2..6].iter().all(|x| *x == 0) { return public_ip(IpAddr::V4(std::net::Ipv4Addr::new((s[6] >> 8) as u8, s[6] as u8, (s[7] >> 8) as u8, s[7] as u8))); }
            !(a.is_loopback() || a.is_unspecified() || a.is_multicast() || (s[0] & 0xfe00) == 0xfc00 || (s[0] & 0xffc0) == 0xfe80 || (s[0] & 0xffc0) == 0xfec0 || s[0] == 0x2001 && s[1] == 0x0db8
                || s[..6].iter().all(|x| *x == 0))
        }
    }
}
/// A host as an agent gave it: an address, or a name resolved now; all of its addresses must be public.
pub fn public_host(h: &str) -> Result<(), String> { public_addresses(h).map(|_| ()) }
/// The addresses of a host as checked: all public, or why not. The app is given these with the call (`Call.scopes["_addresses"]`), to connect
/// to one of them and never to resolve the name again (a name can lead elsewhere a moment later: DNS rebinding).
pub fn public_addresses(h: &str) -> Result<Vec<std::net::IpAddr>, String> {
    use std::net::{IpAddr, ToSocketAddrs};
    if let Ok(ip) = h.parse::<IpAddr>() { return if public_ip(ip) { Ok(vec![ip]) } else { Err("is on this PC or its own network".into()) }; }
    if h.len() > 253 || !h.split('.').all(|l| !l.is_empty() && l.len() <= 63 && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')) { return Err("is not a host name".into()); }
    /* (a name whose last part is a number, "127.1", "0177.0.0.1", "0x7f.1", "2130706433": no real name ends so, and a resolver may read it as
       an address, each its own way: refused, so what is checked is never read otherwise by the app) */
    let last = h.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if last.chars().all(|c| c.is_ascii_digit()) || last.strip_prefix("0x").is_some_and(|x| x.chars().all(|c| c.is_ascii_hexdigit())) { return Err("is not a host name, nor an address written in full".into()); }
    let addrs: Vec<IpAddr> = (h, 0u16).to_socket_addrs().map_err(|_| "has no address".to_string())?.map(|s| s.ip()).collect();
    if addrs.is_empty() { return Err("has no address".into()); }
    if addrs.iter().all(|a| public_ip(*a)) { Ok(addrs) } else { Err("leads to this PC or its own network".into()) }
}
/// Whether an input holds an address that the destination rule checks: its schema's format (or its items' format) is hostname, uri,
/// ipv4 or ipv6 (idn-hostname, iri and uri-reference too), or its name is target, url, host or endpoint.
pub(crate) fn host_like(name: &str, sch: &Value) -> bool {
    const FORMATS: [&str; 8] = ["hostname", "idn-hostname", "uri", "uri-reference", "iri", "iri-reference", "ipv4", "ipv6"];
    let f = |x: &Value| FORMATS.contains(&s(x, "format"));
    ["target", "url", "host", "endpoint"].contains(&name.to_ascii_lowercase().as_str()) || f(sch) || f(&sch["items"])
}
/// The host in an address: "https://a.example:443/x" is "a.example". Nothing for one with a name and password in it.
pub(crate) fn host_of(t: &str) -> String {
    let t = t.trim();
    let t = t.split_once("://").map(|x| x.1).unwrap_or(t);
    let t = t.split(['/', '?', '#', '\\']).next().unwrap_or("");
    if t.contains('@') || t.chars().any(|c| c.is_whitespace() || c.is_control()) { return String::new(); }
    let h = if let Some(r) = t.strip_prefix('[') { r.split(']').next().unwrap_or("") } else if t.matches(':').count() == 1 { t.split(':').next().unwrap_or("") } else { t };
    h.trim_end_matches('.').to_ascii_lowercase()
}
/// Whether an input's name says it holds a secret: one rule for the yes card (shown as dots) and the record (redacted). A name holding
/// password, passwd, passphrase, secret, token, credential or cookie, or with a part (by _ - . and capitals) that is pass, pwd, key,
/// apikey, auth, pin, session, bearer or otp: "api_key", "apiKey", "auth_header", "pin" are secret, "keyword", "mapping" are not (the
/// person must still see those on the card to judge it).
pub(crate) fn secret_name(k: &str) -> bool {
    const IN: [&str; 7] = ["password", "passwd", "passphrase", "secret", "token", "credential", "cookie"];
    const PART: [&str; 10] = ["pass", "pwd", "key", "apikey", "auth", "pin", "session", "bearer", "otp", "authorization"];
    let low = k.to_ascii_lowercase();
    if IN.iter().any(|w| low.contains(w)) { return true; }
    let mut spaced = String::new();
    let mut prev_low = false;
    for c in k.chars() { if c.is_ascii_uppercase() && prev_low { spaced.push('_'); } prev_low = c.is_ascii_lowercase() || c.is_ascii_digit(); spaced.push(c.to_ascii_lowercase()); }
    spaced.split(|c: char| !c.is_ascii_alphanumeric()).any(|w| PART.contains(&w))
}
/// The inputs as the yes card shows them: exactly as given, except a password. An input whose schema says it is one (`writeOnly`, or
/// `format: "password"`), or whose name says so, is shown as dots, for every app: the person sees that one is given, never what it is.
pub(crate) fn on_card(cap: &Value, a: &Value) -> String {
    let Some(m) = a.as_object() else { return a.to_string() };
    let props = &cap["inputs"]["properties"];
    let mut out = Map::new();
    for (k, v) in m {
        let p = &props[k.as_str()];
        let hide = p["writeOnly"] == true || p["format"] == "password" || secret_name(k);
        out.insert(k.clone(), if hide && !v.is_null() { json!("\u{2022}\u{2022}\u{2022} (hidden)") } else { v.clone() });
    }
    Value::Object(out).to_string()
}
pub(crate) fn short(a: &Value) -> Value {
    let mut out = Map::new();
    for (k, v) in a.as_object().into_iter().flatten() {
        /* (the record also hides any name with these letters anywhere, "keyfile", "passcode": hiding more there costs nothing) */
        let low = k.to_ascii_lowercase();
        let x = if secret_name(k) || ["pass", "secret", "token", "key", "auth", "credential", "cookie", "pin"].iter().any(|w| low.contains(w)) { json!("[redacted]") } else {
            match v {
                Value::String(t) if t.contains("://") => json!(host_of(t)),
                Value::String(t) if t.contains('/') || t.contains('\\') => json!("<file>"),
                Value::String(t) => json!(t.chars().take(64).collect::<String>()),
                Value::Array(l) => json!(format!("[{} items]", l.len())),
                Value::Object(_) => json!("[object]"),
                v => v.clone(),
            }
        };
        out.insert(k.clone(), x);
    }
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::{on_card, secret_name, short};
    use serde_json::json;
    #[test]
    fn the_card_hides_every_secret_the_record_hides() {
        for k in ["password", "api_key", "apiKey", "API_KEY", "pin", "auth", "auth_header", "Authorization", "credential", "credentials", "cookie", "session_id", "bearer", "otp", "pwd", "client_secret", "access_token", "passphrase"] {
            assert!(secret_name(k), "{k}");
            let a = json!({ k: "hunter2" });
            assert!(!on_card(&json!({}), &a).contains("hunter2"), "{k} on the card");
            assert!(!short(&a).to_string().contains("hunter2"), "{k} in the record");
        }
        for k in ["keyword", "mapping", "file", "host", "spinner", "monkey"] { assert!(!secret_name(k), "{k}"); }
    }
}
