//! The approvals no app callback, page or message can give (Fable 5.2's security review): the core's own card, a top-level window of the core
//! that says first what will happen, then the facts that matter (files, where the result goes, new or changed, undo, time), then who asks, with the
//! exact inputs one click away; and Windows Hello, asked by the core itself through UserConsentVerifier, whose secure prompt nothing else on the
//! desktop can press. Hello counts only when Windows says Verified (a PIN counts); anything else, Hello missing included, is a no.
//!
//! The card fails closed: only a press of Allow by a person's own hand (hardware input, not a posted or injected message, and not in its first
//! moments on the screen) is a yes. Esc, Enter on the default Don't allow, the close box, the time running out, `dismiss()`, a paint failure or a
//! panic are all a no. When the card's own window can't be made, the plain message box of Windows asks instead, never a yes. Away from Windows
//! neither exists, so both fail closed. The app's brand (manifest `brand`) sets the name, accent and icon only; the words and the buttons are the core's.
use crate::manifest::{hex, hidden_char, icon_path_ok, s};
use serde_json::Value;
use std::time::Instant;

/// How an app's card looks (the manifest's `brand`, checked by manifest.rs). Every part has a safe default.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Brand { pub name: String, /** 0xRRGGBB; none: AppDoor's own blue */ pub accent: Option<u32>, pub icon: Icon, pub theme: Theme }
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Icon { /** the program's own icon */ Exe, /** a .ico under the program's folder */ File(String) }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Theme { /** as Windows is set */ Auto, Light, Dark }

/// The brand of a manifest that passed manifest::check; what is missing or not valid takes its default.
pub fn brand_of(m: &Value) -> Brand {
    let b = &m["brand"];
    let name = b.get("name").and_then(Value::as_str).map(|n| clean(n, 40)).filter(|n| !n.is_empty()).unwrap_or_else(|| {
        let id = s(m, "app_id");
        let mut c = id.chars();
        c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_else(|| "This app".into())
    });
    let icon = match b.get("icon").and_then(Value::as_str) { Some(p) if p != "exe" && icon_path_ok(p) => Icon::File(p.into()), _ => Icon::Exe };
    let theme = match b.get("theme").and_then(Value::as_str) { Some("light") => Theme::Light, Some("dark") => Theme::Dark, _ => Theme::Auto };
    Brand { name, accent: b.get("accent").and_then(Value::as_str).and_then(hex), icon, theme }
}

/// What a fact's small icon shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Glyph { Files, Output, New, Change, Look, Undo, NoUndo, Internet, Network, Time, Input }
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Fact { pub glyph: Glyph, pub text: String }
/// Everything the card says, in the order it says it. Text from the agent is plain, cut to length, with no control or bidi characters.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Card {
    pub app: String,
    /// what will happen, in one line
    pub headline: String,
    /// the facts an approver needs: what it touches, where the result goes, new or changed, undo, time
    pub facts: Vec<Fact>,
    /// "Asked by …" and the line under it
    pub asker: String,
    pub asker_note: String,
    /// asked by a remote controller (proven), not an agent on this PC
    pub remote: bool,
    /// Windows Hello comes after a yes
    pub strong: bool,
    /// the exact inputs, passwords as dots, for "Show exact details"
    pub details: String,
}

const MAX_DETAILS: usize = 4000;
const NAMES: usize = 3;
const OTHERS: usize = 3;
const MASKED: &str = "\u{2022}\u{2022}\u{2022} (hidden)";

/// Text from outside, made safe to show on one line: control, bidi and zero-width characters out, spaces folded, at most `max` characters.
pub fn clean(t: &str, max: usize) -> String {
    let one: String = t.chars().map(|c| if c.is_whitespace() { ' ' } else { c }).filter(|c| !hidden_char(*c)).collect();
    let one = one.split(' ').filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    if one.chars().count() > max { format!("{}\u{2026}", one.chars().take(max.saturating_sub(1)).collect::<String>().trim_end()) } else { one }
}
/* the exact text, lines kept: a hidden character is shown by its number, so nothing is left out and nothing turns the text around */
fn exact(t: &str) -> String {
    t.chars().map(|c| if c == '\n' || c == '\t' { c.to_string() } else if hidden_char(c) { format!("<U+{:04X}>", c as u32) } else { c.to_string() }).collect()
}

/* each input on its own line, a text as it is (no quotes or escapes), each item of a list on a line of its own */
fn lines(v: &Value) -> String {
    let one = |x: &Value| match x { Value::String(t) => t.clone(), x => x.to_string() };
    match v {
        Value::Object(m) if m.is_empty() => "(no inputs)".into(),
        Value::Object(m) => m.iter().map(|(k, x)| match x {
            Value::Array(l) if !l.is_empty() => format!("{k}:\n{}", l.iter().map(|i| format!("  \u{2022} {}", one(i))).collect::<Vec<_>>().join("\n")),
            x => format!("{k}: {}", one(x)),
        }).collect::<Vec<_>>().join("\n"),
        x => one(x),
    }
}

/// The card for one request. `inputs`: the inputs as they may be shown (a password already as dots: policy::on_card). `cap`: the ability
/// (Null for a yes for several). `remote`: the remote controller's proven name; `client`: the agent's own, unchecked.
pub fn compose(app: &str, cap: &Value, what: &str, inputs: &Value, client: &str, remote: Option<&str>, strong: bool) -> Card {
    let mut facts = Vec::new();
    if cap.is_object() { facts = facts_of(app, cap, inputs); }
    let (asker, asker_note) = match remote {
        Some(r) => (format!("Asked by {}", clean(r, 60)), "A remote controller you added, on another device".to_string()),
        None => (format!("Asked by {}", match clean(client, 60) { n if n.is_empty() => "an agent that gave no name".to_string(), n => format!("\u{201C}{n}\u{201D}") }), "The name the agent gives itself. Not verified.".to_string()),
    };
    let mut details = String::new();
    if let Some(id) = cap.get("id").and_then(Value::as_str) { details.push_str(&format!("Ability: {id}\n")); }
    details.push_str(&exact(&lines(inputs)));
    let more = details.chars().count().saturating_sub(MAX_DETAILS);
    if more > 0 { details = format!("{}\n\u{2026} and {more} more characters that don't fit here. Choose Don't allow if you want to see them first.", details.chars().take(MAX_DETAILS).collect::<String>()); }
    Card { app: clean(app, 40), headline: headline(what), facts, asker, asker_note, remote: remote.is_some(), strong, details }
}

/* the ability's own words, as one plain line: its first sentence, without a note in brackets at the end */
fn headline(what: &str) -> String {
    let mut t = clean(what, 400);
    if let Some(k) = t.find(". ") { t.truncate(k); }
    let t = t.trim_end_matches('.').trim_end();
    let t = match (t.ends_with(')'), t.rfind(" (")) { (true, Some(k)) => &t[..k], _ => t };
    let t = clean(t, 140);
    if t.is_empty() { "Do something in this app".into() } else { t }
}

fn name_of(p: &str) -> &str { p.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().unwrap_or(p) }
fn place(p: &str) -> String {
    let t = p.trim_end_matches(['/', '\\']);
    let n = name_of(t);
    let folder = t.len().checked_sub(n.len() + 1).map(|k| name_of(&t[..k])).filter(|f| !f.is_empty() && !f.ends_with(':'));
    match folder { Some(f) => format!("{} in {}", clean(n, 60), clean(f, 40)), None => clean(n, 60) }
}
fn names(l: &[String]) -> String {
    let shown: Vec<String> = l.iter().take(NAMES).map(|n| clean(name_of(n), 48)).collect();
    if l.len() > NAMES { format!("{} and {} more", shown.join(", "), l.len() - NAMES) } else { shown.join(", ") }
}
fn has_ext(t: &str) -> bool {
    t.rsplit_once('.').is_some_and(|(a, e)| !a.is_empty() && (1..=5).contains(&e.len()) && e.bytes().all(|c| c.is_ascii_alphanumeric()) && e.bytes().any(|c| c.is_ascii_alphabetic()))
}
fn label(k: &str, p: &Value) -> String {
    if let Some(t) = p.get("title").and_then(Value::as_str).map(|t| clean(t, 30)).filter(|t| !t.is_empty()) { return t; }
    let t = clean(&k.replace(['_', '-'], " "), 30);
    let mut c = t.chars();
    c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_default()
}
fn value_text(v: &Value) -> String {
    match v {
        Value::String(t) => clean(t, 60),
        Value::Array(l) => {
            let shown: Vec<String> = l.iter().take(NAMES).map(|x| x.as_str().map(|t| clean(t, 30)).unwrap_or_else(|| clean(&x.to_string(), 30))).collect();
            if l.len() > NAMES { format!("{} and {} more", shown.join(", "), l.len() - NAMES) } else { shown.join(", ") }
        }
        Value::Object(_) => "see the exact details".into(),
        v => clean(&v.to_string(), 60),
    }
}

fn facts_of(app: &str, cap: &Value, inputs: &Value) -> Vec<Fact> {
    let props = &cap["inputs"]["properties"];
    let (mut files, mut hosts, mut others, mut out): (Vec<String>, Vec<String>, Vec<String>, Option<String>) = (vec![], vec![], vec![], None);
    for (k, v) in inputs.as_object().into_iter().flatten() {
        if v.is_null() || v.as_str() == Some(MASKED) { continue; }
        let p = &props[k.as_str()];
        let low = k.to_ascii_lowercase();
        let outish = low.starts_with("out") || low.contains("dest") || low.contains("save") || low == "into" || low == "to" || low.starts_with("target_f") || low.starts_with("result");
        let filey = s(p, "format") == "path" || ["file", "path", "folder", "dir", "doc", "pdf", "input", "source"].iter().any(|w| low.contains(w)) || outish;
        let hosty = matches!(s(p, "format"), "hostname" | "uri" | "url" | "ipv4" | "ipv6") || ["host", "url", "domain", "target", "site", "address"].iter().any(|w| low.contains(w));
        let strings: Vec<&str> = match v { Value::String(t) => vec![t], Value::Array(l) => l.iter().filter_map(Value::as_str).collect(), _ => vec![] };
        let all = !strings.is_empty() && matches!(v, Value::String(_)) || matches!(v, Value::Array(l) if l.len() == strings.len() && !l.is_empty());
        let url = |t: &str| t.contains("://");
        let path = |t: &str| !url(t) && (t.contains('\\') || t.contains('/') || (filey && has_ext(t)));
        if all && strings.iter().all(|t| url(t)) {
            hosts.extend(strings.iter().map(|t| t.split("://").nth(1).unwrap_or(t).split(['/', '?', '#']).next().unwrap_or("").to_string()));
        } else if all && strings.iter().all(|t| path(t)) {
            if outish && out.is_none() && strings.len() == 1 { out = Some(place(strings[0])); } else { files.extend(strings.iter().map(|t| t.to_string())); }
        } else if all && outish && out.is_none() && strings.len() == 1 {
            out = Some(clean(strings[0], 60));
        } else if all && hosty && !strings.iter().any(|t| t.contains(' ')) {
            hosts.extend(strings.iter().map(|t| t.to_string()));
        } else {
            others.push(format!("{}: {}", label(k, p), value_text(v)));
        }
    }
    let mut f = Vec::new();
    let mut add = |glyph, text: String| f.push(Fact { glyph, text });
    match files.len() { 0 => {} 1 => add(Glyph::Files, format!("File: {}", names(&files))), n => add(Glyph::Files, format!("{n} files: {}", names(&files))) }
    if !hosts.is_empty() { add(Glyph::Internet, format!("Reaches {}", names(&hosts))); }
    let extra = others.len().saturating_sub(OTHERS);
    for o in others.into_iter().take(OTHERS) { add(Glyph::Input, o); }
    if extra > 0 { add(Glyph::Input, format!("{extra} more in the exact details")); }
    if let Some(o) = out { add(Glyph::Output, format!("Result goes to {o}")); }
    let ex = &cap["execution"];
    let effects: Vec<&str> = cap["side_effects"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|e| *e != "none").collect();
    let access = match s(ex, "access") { "" => match s(cap, "level") { "P0" => "read", "P1" => "observe", "P2" => "create", "P3" => "modify", _ => "" }, a => a };
    /* (what it says it changes wins over its level: an app may offer a change of a setting as a P2 "create") */
    let changing = effects.iter().any(|e| !matches!(*e, "new_file" | "network_probe" | "sends_test_traffic"));
    let new_only = !changing && (access == "create" || effects.contains(&"new_file"));
    match access {
        _ if changing || access == "modify" => add(Glyph::Change, format!("Changes {}", changes(app, &effects))),
        _ if new_only => add(Glyph::New, if effects.contains(&"new_file") { "Makes a new file. Nothing you have is changed.".into() } else { "Makes something new".into() }),
        "observe" => add(Glyph::Look, if effects.iter().any(|e| matches!(*e, "network_probe" | "sends_test_traffic")) { "Sends test traffic. Changes nothing.".into() } else { "Only looks. Changes nothing.".into() }),
        "read" => add(Glyph::Look, "Only reads. Changes nothing.".into()),
        _ => {}
    }
    match s(ex, "recovery") {
        "irreversible" => add(Glyph::NoUndo, "Can't be undone".into()),
        "reversible" | "undoable" | "compensatable" => add(Glyph::Undo, "Can be undone".into()),
        _ if new_only => add(Glyph::Undo, "To undo it, delete what it makes".into()),
        _ => {}
    }
    if hosts.is_empty() {
        match s(ex, "connectivity") { "internet" => add(Glyph::Internet, "Uses the internet".into()), "lan" | "local_network" => add(Glyph::Network, "Uses your local network".into()), _ => {} }
    }
    let ms = cap["timeout_ms"].as_u64().unwrap_or(0);
    if s(cap, "cost") == "heavy" || ms >= 10_000 {
        let sec = ms.div_ceil(1000).max(1);
        add(Glyph::Time, if sec < 120 { format!("May take up to {sec} seconds") } else { format!("May take up to {} minutes", sec.div_ceil(60)) });
    }
    f
}
fn changes(app: &str, effects: &[&str]) -> String {
    let said: Vec<String> = effects.iter().map(|e| match *e {
        "local_state" => "settings on this PC".to_string(),
        "modify_file" | "overwrite" | "file_change" => "an existing file".into(),
        "device_config" | "remote_device" | "device_state" => "a device's settings".into(),
        "network_state" | "network_config" => "your network's settings".into(),
        "setting" => format!("a setting of {}", clean(app, 40)),
        "system" => "something in Windows (a service, a cache or a setting)".into(),
        "network" => "your network".into(),
        "changes_something" => format!("something in {}", clean(app, 40)),
        "new_file" => "files (it makes a new one)".into(),
        "network_probe" | "sends_test_traffic" => "nothing on the network (test traffic only)".into(),
        e => clean(&e.replace('_', " "), 40),
    }).collect();
    if said.is_empty() { format!("something in {}", clean(app, 40)) } else { said.join(", ") }
}

impl Card {
    /// The card as plain text, for the message box of Windows when the card's own window can't be made.
    pub fn plain(&self) -> String {
        let mut t = format!("An agent wants {} to do this:\n\n{}\n", self.app, self.headline);
        for f in &self.facts { t.push_str(&format!("\u{2022} {}\n", f.text)); }
        t.push_str(&format!("\n{} ({})\n", self.asker, self.asker_note));
        if self.remote { t.push_str("From another device.\n"); }
        t.push_str(&format!("\nWith exactly:\n{}", self.details));
        if self.strong { t.push_str("\n\nWindows Hello comes next."); }
        t
    }
}

/// How a card on the screen ended. Only `Allow` is a yes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum End { Allow, DontAllow, Escape, Closed, TimedOut, Dismissed, Failed }
pub fn allowed(e: End) -> bool { e == End::Allow }
/// After the card shows, Allow does not count for this long: a click or a key meant for the window under it must not land on it.
pub const ARM_MS: u128 = 700;
/// Whether a press of Allow counts: made by a person's hand (hardware input, not repeated from a key already held), once the card was on the screen a moment.
pub fn press_counts(hardware: bool, repeat: bool, since_shown_ms: u128) -> bool { hardware && !repeat && since_shown_ms >= ARM_MS }
/// The card's buttons, in Tab order.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Button { Details, Allow, DontAllow }
/// Don't allow has the focus first: a stray Enter or Space says no.
pub const FIRST_FOCUS: Button = Button::DontAllow;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Key { Enter, Space, Escape, Tab, ShiftTab, AltA, AltD }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Act { Press(Button), Focus(Button), End(End) }
/// What a key does with `focus` on a button.
pub fn on_key(focus: Button, k: Key) -> Act {
    const ORDER: [Button; 3] = [Button::Details, Button::Allow, Button::DontAllow];
    let at = ORDER.iter().position(|b| *b == focus).unwrap_or(2);
    match k {
        Key::Enter | Key::Space => Act::Press(focus),
        Key::Escape => Act::End(End::Escape),
        Key::Tab => Act::Focus(ORDER[(at + 1) % 3]),
        Key::ShiftTab => Act::Focus(ORDER[(at + 2) % 3]),
        Key::AltA => Act::Press(Button::Allow),
        Key::AltD => Act::Press(Button::DontAllow),
    }
}

/// The core's own yes card: true only when the person pressed Allow. Closes by itself, as a no, at `until`.
pub fn card(c: &Card, brand: &Brand, until: Instant) -> bool {
    #[cfg(test)]
    if let Some(e) = test_card::get() { return allowed(e); }
    sys::card(c, brand, until, false, false)
}
/// The card with its exact details open at once, or in high contrast colours: only to look at it (examples/card.rs).
#[doc(hidden)]
pub fn preview(c: &Card, brand: &Brand, until: Instant, open: bool, contrast: bool) -> bool { sys::card(c, brand, until, open, contrast) }
/// Windows Hello, asked by the core: true only for Verified.
pub fn hello(message: &str) -> bool {
    #[cfg(test)]
    if let Some(v) = test_hello::get() { return v; }
    if NO_HELLO.load(std::sync::atomic::Ordering::SeqCst) { return false; }
    sys::hello(message)
}
static NO_HELLO: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// For tests (this crate's and an app's): Windows Hello is never asked in this process and is always a no, whatever the PC has. It can
/// only take a yes away, never give one.
#[doc(hidden)]
pub fn without_hello() { NO_HELLO.store(true, std::sync::atomic::Ordering::SeqCst); }

/// Takes the card off the screen, as a no: what it asks about was stopped.
pub fn dismiss() { sys::dismiss(); }

#[cfg(windows)]
#[path = "consent_win.rs"]
mod sys;
#[cfg(not(windows))]
mod sys {
    use super::{Brand, Card};
    pub fn card(_: &Card, _: &Brand, _: std::time::Instant, _: bool, _: bool) -> bool { false }
    pub fn hello(_: &str) -> bool { false }
    pub fn dismiss() {}
}

#[cfg(test)]
pub mod test_hello {
    use std::sync::Mutex;
    static V: Mutex<Option<bool>> = Mutex::new(None);
    pub fn set(v: Option<bool>) { *V.lock().unwrap() = v; }
    pub fn get() -> Option<bool> { *V.lock().unwrap() }
}
/// How the next cards end, without a person (tests only).
#[cfg(test)]
pub mod test_card {
    use super::End;
    use std::sync::Mutex;
    static V: Mutex<Option<End>> = Mutex::new(None);
    pub fn set(v: Option<End>) { *V.lock().unwrap() = v; }
    pub fn get() -> Option<End> { *V.lock().unwrap() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn merge() -> Value {
        json!({ "id": "merge_pdfs", "level": "P2", "what": "Merge PDFs into one new file (needs a yes).", "cost": "heavy", "timeout_ms": 30000,
            "execution": { "access": "create", "connectivity": "offline", "recovery": "transactional" }, "side_effects": ["new_file"],
            "inputs": { "type": "object", "properties": { "files": { "type": "array", "items": { "type": "string" } }, "output": { "type": "string" }, "password": { "type": "string", "writeOnly": true } } } })
    }
    fn merge_inputs() -> Value {
        json!({ "files": ["C:\\Work\\a-plan.pdf", "C:\\Work\\b-notes.pdf", "C:\\Work\\c-map.pdf", "C:\\Work\\d.pdf", "C:\\Work\\e.pdf"], "output": "C:\\Users\\x\\Documents\\joined.pdf", "password": MASKED })
    }

    #[test]
    fn useful_first_in_order() {
        let c = compose("PDFBrick", &merge(), "Merge PDFs into one new file (needs a yes).", &merge_inputs(), "Claude Code", None, false);
        assert_eq!(c.headline, "Merge PDFs into one new file");
        let g: Vec<Glyph> = c.facts.iter().map(|f| f.glyph).collect();
        assert_eq!(g, vec![Glyph::Files, Glyph::Output, Glyph::New, Glyph::Undo, Glyph::Time]);
        assert_eq!(c.facts[0].text, "5 files: a-plan.pdf, b-notes.pdf, c-map.pdf and 2 more");
        assert_eq!(c.facts[1].text, "Result goes to joined.pdf in Documents");
        assert_eq!(c.facts[4].text, "May take up to 30 seconds");
        assert_eq!(c.asker, "Asked by \u{201C}Claude Code\u{201D}");
        assert!(c.asker_note.contains("Not verified"));
        assert!(!c.remote && !c.strong);
    }
    #[test]
    fn password_stays_masked_everywhere() {
        let c = compose("PDFBrick", &merge(), "Merge", &merge_inputs(), "a", None, false);
        assert!(c.details.contains(MASKED) && c.details.contains("  \u{2022} C:\\Work\\a-plan.pdf\n"));
        assert!(!c.facts.iter().any(|f| f.text.contains('\u{2022}')));
        assert!(c.plain().contains(MASKED));
    }
    #[test]
    fn agent_text_is_plain_and_capped() {
        let evil = format!("Good\u{202E}gpj.exe\u{0007}\nname{}", "x".repeat(300));
        let c = compose("PDFBrick", &merge(), &evil, &json!({ "files": [format!("C:\\a\u{202E}fdp.exe")] }), &evil, None, false);
        for t in [&c.headline, &c.asker, &c.facts[0].text] {
            assert!(!t.chars().any(hidden_char), "{t}");
            assert!(t.chars().count() <= 160, "{t}");
        }
        assert!(c.details.contains("<U+202E>") && !c.details.contains('\u{202E}'));
        assert_eq!(clean("a\u{200B}b\tc  d", 99), "ab c d");
        assert_eq!(clean(&"y".repeat(50), 10).chars().count(), 10);
        let long = compose("A", &Value::Null, "x", &json!({ "t": "z".repeat(9000) }), "", None, false);
        assert!(long.details.contains("more characters that don't fit") && long.details.chars().count() < MAX_DETAILS + 200);
        assert_eq!(long.asker, "Asked by an agent that gave no name");
    }
    #[test]
    fn remote_and_strong_look_different() {
        let restart = json!({ "id": "restart_router", "level": "P3", "what": "Restart the router.", "timeout_ms": 120000,
            "execution": { "access": "modify", "connectivity": "local_network", "recovery": "irreversible", "approval": "strong_single" }, "side_effects": ["device_config"],
            "inputs": { "type": "object", "properties": { "router": { "type": "string", "format": "hostname" }, "admin_password": { "type": "string" } } } });
        let c = compose("AdeeboMeter", &restart, "Restart the router.", &json!({ "router": "192.168.1.1", "admin_password": MASKED }), "agent", Some("Phone of the house"), true);
        assert!(c.remote && c.strong);
        assert_eq!(c.asker, "Asked by Phone of the house");
        assert!(c.asker_note.contains("another device"));
        let t: Vec<&str> = c.facts.iter().map(|f| f.text.as_str()).collect();
        assert_eq!(t, vec!["Reaches 192.168.1.1", "Changes a device's settings", "Can't be undone", "May take up to 2 minutes"]);
        assert!(c.plain().contains("Windows Hello comes next") && c.plain().contains("From another device"));
    }
    #[test]
    fn a_change_offered_as_create_is_called_a_change() {
        let set = json!({ "id": "config_set", "level": "P2", "what": "Set one of the app's settings.", "timeout_ms": 5000, "cost": "heavy",
            "execution": { "access": "create", "recovery": "check_before_retry" }, "side_effects": ["setting"], "inputs": { "type": "object", "properties": {} } });
        let c = compose("AdeeboMeter", &set, "Set one of the app's settings.", &json!({}), "a", None, false);
        assert_eq!(c.facts[0].text, "Changes a setting of AdeeboMeter");
        assert!(!c.facts.iter().any(|f| f.text.contains("Nothing you have") || f.text.contains("delete what it makes")));
    }
    #[test]
    fn a_yes_for_several_still_shows_everything() {
        let c = compose("AdeeboMeter", &Value::Null, "Do these 2 things, once each, in the next ten minutes.", &Value::String("1. a\n2. b".into()), "x", None, false);
        assert!(c.facts.is_empty());
        assert_eq!(c.details, "1. a\n2. b");
    }
    #[test]
    fn only_allow_is_a_yes() {
        for e in [End::DontAllow, End::Escape, End::Closed, End::TimedOut, End::Dismissed, End::Failed] { assert!(!allowed(e)); }
        assert!(allowed(End::Allow));
        assert!(!press_counts(false, false, 5000), "a posted or injected press");
        assert!(!press_counts(true, true, 5000), "a key held from before");
        assert!(!press_counts(true, false, 100), "too soon after it showed");
        assert!(press_counts(true, false, ARM_MS));
        assert_eq!(FIRST_FOCUS, Button::DontAllow);
        assert_eq!(on_key(FIRST_FOCUS, Key::Enter), Act::Press(Button::DontAllow));
        assert_eq!(on_key(FIRST_FOCUS, Key::Space), Act::Press(Button::DontAllow));
        assert_eq!(on_key(Button::Allow, Key::Escape), Act::End(End::Escape));
        assert_eq!(on_key(Button::DontAllow, Key::Tab), Act::Focus(Button::Details));
        assert_eq!(on_key(Button::Details, Key::ShiftTab), Act::Focus(Button::DontAllow));
        assert_eq!(on_key(Button::Details, Key::AltA), Act::Press(Button::Allow));
    }
    #[test]
    fn brand_is_checked_strictly() {
        let with = |b: Value| { let mut m: Value = serde_json::from_str(include_str!("../../pilots/pdfbrick/abilities.json")).unwrap(); m["brand"] = b; crate::manifest::check(&m) };
        assert!(with(json!({})).is_ok());
        assert!(with(json!({ "name": "PDFBrick", "accent": "#1f5fd6", "icon": "exe", "theme": "auto" })).is_ok());
        assert!(with(json!({ "icon": "icons/app.ico" })).is_ok());
        for bad in [json!("blue"), json!({ "accent": "blue" }), json!({ "accent": "#12345" }), json!({ "theme": "pink" }), json!({ "name": "" }), json!({ "name": "A\u{202E}B" }),
            json!({ "name": "x".repeat(41) }), json!({ "icon": "C:\\x.ico" }), json!({ "icon": "\\\\server\\x.ico" }), json!({ "icon": "../x.ico" }), json!({ "icon": "a/../x.ico" }),
            json!({ "icon": "app.png" }), json!({ "icon": "/x.ico" }), json!({ "css": "x" })] {
            assert!(with(bad.clone()).is_err(), "{bad}");
        }
    }
    #[test]
    fn brand_defaults_and_values() {
        let b = brand_of(&json!({ "app_id": "pdfbrick" }));
        assert_eq!(b, Brand { name: "Pdfbrick".into(), accent: None, icon: Icon::Exe, theme: Theme::Auto });
        let b = brand_of(&json!({ "app_id": "pdfbrick", "brand": { "name": "PDFBrick", "accent": "#1F5FD6", "icon": "icons/app.ico", "theme": "dark" } }));
        assert_eq!(b, Brand { name: "PDFBrick".into(), accent: Some(0x1F5FD6), icon: Icon::File("icons/app.ico".into()), theme: Theme::Dark });
    }
}
