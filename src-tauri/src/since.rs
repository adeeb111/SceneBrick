// "What changed since", for AI apps: what a shared collection looked like when an AI app last asked. An answer carries a
// mark (a short number); what stood there then is kept here, on this PC, as salted fingerprints: never a name or a text.
// Pictures say when they were added and the Recycle bin when they were removed, but nothing says when one was edited,
// captioned or renamed: only a mark can tell that, and an answer by time says so.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

use crate::library::{self, Item};

/// Changes told in one answer. The mark then stands for what was told, so the next call gives the rest.
pub const A_TIME: usize = 100;
const MARKS: usize = 50;
/// Pictures and incidents in all marks together (some 2 MB on the disk).
const ENTRIES: usize = 50_000;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Folder {
    /// by number (or by its file's fingerprint, for one without a number): the file, the pixels, the caption
    pics: BTreeMap<String, [String; 3]>,
    incidents: BTreeMap<String, String>,
}
/// By collection, under a fingerprint of its name.
pub type State = BTreeMap<String, Folder>;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
struct Mark {
    id: String,
    at: u64,
    state: State,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
struct Book {
    /// Makes the fingerprints, and the cursors of long lists, this PC's own.
    salt: String,
    marks: Vec<Mark>,
}

static OPEN: Mutex<()> = Mutex::new(());

fn file(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("ai-marks.json"))
}

fn book(app: &AppHandle) -> Result<Book, String> {
    let f = file(app)?;
    let had = std::fs::read(&f).ok().and_then(|b| serde_json::from_slice::<Book>(&b).ok()).filter(|b| b.salt.len() == 32);
    if let Some(b) = had {
        return Ok(b);
    }
    let b = Book { salt: appdoor::ops::random_id().ok_or("Windows gave no random number.")?, marks: vec![] };
    keep(app, &b)?;
    Ok(b)
}

fn keep(app: &AppHandle, b: &Book) -> Result<(), String> {
    let f = file(app)?;
    if let Some(d) = f.parent() {
        std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    library::write_atomic(&f, &serde_json::to_vec(b).map_err(|e| e.to_string())?)
}

pub fn salt(app: &AppHandle) -> Result<String, String> {
    let _one = OPEN.lock().unwrap_or_else(|e| e.into_inner());
    Ok(book(app)?.salt)
}

/// AI apps were turned off: nothing is remembered for them.
pub fn forget(app: &AppHandle) {
    let _one = OPEN.lock().unwrap_or_else(|e| e.into_inner());
    if let Ok(f) = file(app) {
        let _ = std::fs::remove_file(f);
    }
}

/// An AI app wrote this picture's caption: every mark tells it as changed, also when it is the very text that stood there.
/// Otherwise writing guesses and asking what changed would tell a caption that is hidden from it.
pub fn written(app: &AppHandle, collection: &str, file: &str, num: u32) -> Result<(), String> {
    let _one = OPEN.lock().unwrap_or_else(|e| e.into_inner());
    let mut b = book(app)?;
    if unknown_caption(&mut b, collection, file, num) { keep(app, &b) } else { Ok(()) }
}

/// By its number too: it may have had another name when the mark was made.
fn unknown_caption(b: &mut Book, collection: &str, file: &str, num: u32) -> bool {
    let (key, file) = (print(&b.salt, "collection", collection), print(&b.salt, "file", file));
    let mut any = false;
    for (_, p) in b.marks.iter_mut().filter_map(|m| m.state.get_mut(&key)).flat_map(|f| f.pics.iter_mut()).filter(|(k, p)| p[0] == file || num > 0 && **k == num.to_string()) {
        p[2] = "written".into();
        any = true;
    }
    any
}

fn print(salt: &str, what: &str, text: &str) -> String {
    library::sha(format!("{salt}\n{what}\n{text}").as_bytes())[..10].to_string()
}

/// One shared collection as it is now, as handed to the page: its name, the pictures an AI app may see, its incidents.
pub struct Now<'a> {
    pub name: &'a str,
    /// since when it is shared (0: not known): what was deleted before that is not told
    pub shared: u64,
    pub items: &'a [Item],
    pub told: Option<&'a str>,
    pub drafts: Vec<&'a str>,
}

/// The same collection as fingerprints, and which picture each key is.
struct Looked {
    key: String,
    folder: Folder,
    files: HashMap<String, usize>,
    made: HashMap<String, u64>,
}

fn looked(salt: &str, n: &Now) -> Looked {
    let mut l = Looked { key: print(salt, "collection", n.name), folder: Folder::default(), files: HashMap::new(), made: HashMap::new() };
    for (at, i) in n.items.iter().enumerate() {
        let mut k = i.num.to_string();
        if i.num == 0 || l.files.contains_key(&k) {
            k = format!("f{}", print(salt, "file", &i.file));
        }
        l.folder.pics.insert(k.clone(), [print(salt, "file", &i.file), print(salt, "pixels", &i.sha256), print(salt, "caption", &i.caption)]);
        l.files.insert(k, at);
    }
    let list: Value = n.told.and_then(|t| serde_json::from_str(t).ok()).unwrap_or_default();
    let drafts: Vec<Value> = n.drafts.iter().filter_map(|d| serde_json::from_str(d).ok()).collect();
    let all = list["list"].as_array().into_iter().flatten().map(|i| (i, false)).chain(drafts.iter().map(|i| (i, true)));
    for (i, draft) in all {
        let Some(id) = i["id"].as_str().filter(|x| (1..=20).contains(&x.len()) && x.bytes().all(|c| c.is_ascii_digit() || c.is_ascii_lowercase())) else { continue };
        /* a draft taken in stands in the list too: the list says how it is */
        if draft && l.folder.incidents.contains_key(id) {
            continue;
        }
        l.folder.incidents.insert(id.into(), print(salt, "incident", &incident(i, draft).to_string()));
        l.made.insert(id.into(), i["made"].as_f64().unwrap_or(0.0) as u64);
    }
    l
}

/// What counts as a change of an incident: what an AI app can read of it. Read one by one, so a file written again in
/// another order is no change; a draft reads the same before and after the person's PC took it in.
fn incident(i: &Value, draft: bool) -> Value {
    let s = |v: &Value| v.as_str().unwrap_or("").to_string();
    let texts: Vec<String> = ["title", "observed", "expected", "steps", "tried", "outcome", "open", "idea"].iter().map(|k| s(&i[*k])).collect();
    let shots: Vec<Value> = i["shots"].as_array().into_iter().flatten().map(|x| json!([x["num"].as_u64().unwrap_or(0), s(&x["note"]), x["role"].as_str().unwrap_or("other")])).collect();
    let changes: Vec<Value> = i["comparisons"].as_array().into_iter().flatten().flat_map(|c| c["finds"].as_array().into_iter().flatten()).filter(|f| f["kind"] == "value")
        .map(|f| json!([s(&f["label"]), s(&f["column"]), s(&f["before"]), s(&f["after"]), if draft { "ask" } else { f["state"].as_str().unwrap_or("ask") }])).collect();
    json!([texts, !draft && i["closed"] == true, shots, changes])
}

/// One change, for the page to put into words (src/agent/answers.ts).
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct Change {
    pub folder: usize,
    pub what: Vec<&'static str>,
    /// the picture's file now; none for one that is gone
    pub file: Option<String>,
    /// the number a picture that is gone had (0: none)
    pub num: u32,
    pub incident: Option<String>,
    pub when: u64,
    #[serde(skip)]
    key: String,
}

fn diff(old: &State, now: &[(Looked, &Now)]) -> (Vec<Change>, Vec<usize>) {
    let (mut out, mut new) = (vec![], vec![]);
    for (folder, (l, n)) in now.iter().enumerate() {
        let Some(was) = old.get(&l.key) else {
            new.push(folder);
            continue;
        };
        let mut at: Vec<(&String, usize)> = l.files.iter().map(|(k, i)| (k, *i)).collect();
        at.sort_by_key(|x| std::cmp::Reverse(x.1));
        for (k, i) in at {
            let is = &l.folder.pics[k];
            let what: Vec<&'static str> = match was.pics.get(k) {
                None => vec!["added"],
                Some(w) => ["renamed", "edited", "captioned"].into_iter().zip(w.iter().zip(is)).filter(|(_, (a, b))| a != b).map(|x| x.0).collect(),
            };
            if !what.is_empty() {
                out.push(Change { folder, what, file: Some(n.items[i].file.clone()), key: k.clone(), ..Default::default() });
            }
        }
        for k in was.pics.keys().filter(|k| !l.folder.pics.contains_key(*k)) {
            out.push(Change { folder, what: vec!["removed"], num: k.parse().unwrap_or(0), key: k.clone(), ..Default::default() });
        }
        for (k, is) in &l.folder.incidents {
            let what = match was.incidents.get(k) { None => "added", Some(w) if w != is => "changed", _ => continue };
            out.push(Change { folder, what: vec![what], incident: Some(k.clone()), key: k.clone(), ..Default::default() });
        }
        for k in was.incidents.keys().filter(|k| !l.folder.incidents.contains_key(*k)) {
            out.push(Change { folder, what: vec!["removed"], incident: Some(k.clone()), key: k.clone(), ..Default::default() });
        }
    }
    (out, new)
}

/// What the next mark stands for: everything as it is now, but the changes not told yet as they were.
fn after(old: &State, now: &[(Looked, &Now)], untold: &[Change], still_shared: &[String]) -> State {
    /* collections not asked about this time stay as they were told, while they are shared */
    let mut s: State = old.iter().filter(|(k, _)| still_shared.contains(k)).map(|(k, f)| (k.clone(), f.clone())).collect();
    for (l, _) in now {
        s.insert(l.key.clone(), l.folder.clone());
    }
    for c in untold {
        let k = &now[c.folder].0.key;
        let (Some(to), Some(was)) = (s.get_mut(k), old.get(k)) else { continue };
        if c.incident.is_some() {
            match was.incidents.get(&c.key) { Some(w) => to.incidents.insert(c.key.clone(), w.clone()), None => to.incidents.remove(&c.key) };
        } else {
            match was.pics.get(&c.key) { Some(w) => { to.pics.insert(c.key.clone(), w.clone()); } None => { to.pics.remove(&c.key); } }
        }
    }
    s
}

/// The collections as they were at a time, as far as it is known: without what was added after it, and with what was
/// removed after it and is still in the Recycle bin. An edit is not in it: nobody kept when it was.
fn at_time(t: u64, now: &[(Looked, &Now)], bin: &[library::Recycled]) -> State {
    now.iter().map(|(l, n)| {
        let mut f = l.folder.clone();
        f.pics.retain(|k, _| n.items[l.files[k]].created <= t);
        f.incidents.retain(|k, _| l.made.get(k).is_none_or(|m| *m <= t));
        for r in bin.iter().filter(|r| n.shared > 0 && r.deleted >= n.shared && gone_from(r, n.name) && r.deleted > t && r.item.created <= t) {
            f.pics.entry(r.item.num.to_string()).or_default();
        }
        (l.key.clone(), f)
    }).collect()
}

/// A picture removed from a collection an AI app may see. Never one of Evidence; one without a number can't be named.
fn gone_from(r: &library::Recycled, name: &str) -> bool {
    r.collection == name && !r.evidence && !r.item.protected && r.item.num > 0
}

/// A time with its zone, as SceneBrick's answers give it: 2026-12-21 17:05:09 -05:00 (or T and Z, as programs write it).
fn time_of(t: &str) -> Option<u64> {
    let b = t.trim();
    if !b.is_ascii() || b.len() < 17 {
        return None;
    }
    let n = |s: &str| (!s.is_empty() && s.bytes().all(|c| c.is_ascii_digit())).then(|| s.parse::<i64>().ok()).flatten();
    let (y, mo, d) = (n(&b[..4])?, n(&b[5..7])?, n(&b[8..10])?);
    let (h, mi) = (n(&b[11..13])?, n(&b[14..16])?);
    if &b[4..5] != "-" || &b[7..8] != "-" || !matches!(&b[10..11], " " | "T") || &b[13..14] != ":" || !(1970..=9999).contains(&y) || !(0..24).contains(&h) || !(0..60).contains(&mi) {
        return None;
    }
    let month = time::Month::try_from(u8::try_from(mo).ok()?).ok()?;
    let day = time::Date::from_calendar_date(y as i32, month, u8::try_from(d).ok()?).ok()?;
    let mut rest = &b[16..];
    let mut sec = 0;
    if let Some(r) = rest.strip_prefix(':') {
        sec = n(r.get(..2)?).filter(|s| (0..60).contains(s))?;
        rest = &r[2..];
        if let Some(r) = rest.strip_prefix('.') {
            rest = r.trim_start_matches(|c: char| c.is_ascii_digit());
        }
    }
    let off = match rest.trim() {
        "Z" => 0,
        z => {
            let (sign, z) = if let Some(z) = z.strip_prefix('+') { (1, z) } else { (-1, z.strip_prefix('-')?) };
            let (a, b) = z.split_once(':')?;
            sign * (n(a).filter(|a| *a <= 14)? * 60 + n(b).filter(|b| *b < 60)?)
        }
    };
    let days = (day - time::Date::from_calendar_date(1970, time::Month::January, 1).ok()?).whole_days();
    u64::try_from((days * 1440 + h * 60 + mi - off) * 60_000 + sec * 1000).ok()
}

/// What to tell, and what to remember once it was told.
pub struct Told {
    /// for the page
    pub args: Value,
    state: State,
}

pub fn ask(app: &AppHandle, since: Option<&str>, now: &[Now], shared: &[String]) -> Result<Told, String> {
    let b = { let _one = OPEN.lock().unwrap_or_else(|e| e.into_inner()); book(app)? };
    let bin = library::lib_recycle(app.clone());
    tell(&b, since, now, shared, &bin, library::now_ms())
}

fn tell(b: &Book, since: Option<&str>, now: &[Now], shared: &[String], bin: &[library::Recycled], at: u64) -> Result<Told, String> {
    let seen: Vec<(Looked, &Now)> = now.iter().map(|n| (looked(&b.salt, n), n)).collect();
    if seen.iter().map(|(l, _)| l.folder.pics.len() + l.folder.incidents.len()).sum::<usize>() > ENTRIES {
        return Err("That is too much for one question. Give a collection.".into());
    }
    let (by, t, old) = match since {
        None => ("nothing", at, None),
        Some(s) if is_mark(s) => {
            let m = b.marks.iter().find(|m| m.id == s).ok_or("That mark is not known any more. Give a time, or leave since out for a new mark.")?;
            ("mark", m.at, Some(m.state.clone()))
        }
        Some(s) => {
            let t = time_of(s).ok_or("since is a mark from an earlier answer, or a time with its zone: 2026-12-21 17:05:09 -05:00.")?;
            if t > at {
                return Err("That time has not come yet.".into());
            }
            ("time", t, Some(at_time(t, &seen, bin)))
        }
    };
    let (mut changes, new) = old.as_ref().map_or((vec![], vec![]), |o| diff(o, &seen));
    let untold = changes.split_off(changes.len().min(A_TIME));
    for c in changes.iter_mut().filter(|c| c.incident.is_none() && c.file.is_none()) {
        let name = now[c.folder].name;
        c.when = bin.iter().filter(|r| gone_from(r, name) && r.item.num == c.num).map(|r| r.deleted).max().unwrap_or(0);
    }
    let shared: Vec<String> = shared.iter().map(|n| print(&b.salt, "collection", n)).collect();
    let state = after(&old.unwrap_or_default(), &seen, &untold, &shared);
    Ok(Told { args: json!({ "by": by, "since": t, "changes": changes, "new": new, "more": untold.len() }), state })
}

fn is_mark(s: &str) -> bool {
    s.len() == 17 && s.starts_with('m') && s[1..].bytes().all(|c| c.is_ascii_hexdigit())
}

/// Remembers what an answer told, once it is sure to go out. Gives the mark that stands for it.
pub fn remember(app: &AppHandle, told: Told) -> Result<String, String> {
    let _one = OPEN.lock().unwrap_or_else(|e| e.into_inner());
    let mut b = book(app)?;
    let id = put(&mut b, told.state, library::now_ms(), &appdoor::ops::random_id().ok_or("Windows gave no random number.")?);
    keep(app, &b)?;
    Ok(id)
}

fn put(b: &mut Book, state: State, at: u64, random: &str) -> String {
    /* nothing changed since a mark: it is the same one, so asking often does not push others out */
    let id = match b.marks.iter().position(|m| m.state == state) {
        Some(k) => b.marks.remove(k).id,
        None => format!("m{}", &random[..16]),
    };
    b.marks.push(Mark { id: id.clone(), at, state });
    let size = |m: &Mark| m.state.values().map(|f| f.pics.len() + f.incidents.len()).sum::<usize>();
    while b.marks.len() > MARKS || b.marks.len() > 1 && b.marks.iter().map(size).sum::<usize>() > ENTRIES {
        b.marks.remove(0);
    }
    id
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pic(num: u32, created: u64) -> Item {
        Item { file: format!("ss{num}.png"), num, created, sha256: format!("s{num}"), ..Default::default() }
    }
    fn lab<'a>(items: &'a [Item], told: Option<&'a str>) -> Now<'a> {
        Now { name: "Lab", shared: 1, items, told, drafts: vec![] }
    }
    fn empty() -> Book {
        Book { salt: "s".repeat(32), marks: vec![] }
    }
    fn go(b: &mut Book, since: Option<&str>, now: Now, bin: &[library::Recycled]) -> (Vec<Change>, usize, String) {
        let t = tell(b, since, &[now], &["Lab".into()], bin, 5000).unwrap();
        let c = t.args["changes"].as_array().unwrap().iter().map(|c| Change {
            what: ["added", "edited", "captioned", "renamed", "removed", "changed"].into_iter().filter(|w| c["what"].as_array().unwrap().contains(&json!(w))).collect(),
            file: c["file"].as_str().map(str::to_string), num: c["num"].as_u64().unwrap() as u32, incident: c["incident"].as_str().map(str::to_string), when: c["when"].as_u64().unwrap(), ..Default::default() }).collect();
        let more = t.args["more"].as_u64().unwrap() as usize;
        let n = b.marks.len();
        let id = put(b, t.state, 5000, &format!("{:016x}{:016x}", n + 1, 0));
        (c, more, id)
    }

    #[test]
    fn a_mark_tells_what_was_added_edited_captioned_renamed_and_removed() {
        let mut b = empty();
        let mut items: Vec<Item> = (1..=5).map(|n| pic(n, 100)).collect();
        let (c, _, m) = go(&mut b, None, lab(&items, None), &[]);
        assert!(c.is_empty() && is_mark(&m));
        items[0].sha256 = "other".into();
        items[0].caption = "now".into();
        items[1].file = "router.png".into();
        items.remove(4);
        items.push(pic(6, 200));
        let bin = [library::Recycled { collection: "Lab".into(), item: pic(5, 100), deleted: 777, ..Default::default() }];
        let (c, more, m2) = go(&mut b, Some(&m), lab(&items, None), &bin);
        let got: Vec<_> = c.iter().map(|c| (c.what.clone(), c.file.clone(), c.num, c.when)).collect();
        assert_eq!(got, [
            (vec!["added"], Some("ss6.png".into()), 0, 0),
            (vec!["renamed"], Some("router.png".into()), 0, 0),
            (vec!["edited", "captioned"], Some("ss1.png".into()), 0, 0),
            (vec!["removed"], None, 5, 777),
        ]);
        assert_eq!(more, 0);
        let (c, _, m3) = go(&mut b, Some(&m2), lab(&items, None), &bin);
        assert!(c.is_empty());
        assert_eq!(m2, m3, "nothing changed: the same mark");
        assert!(tell(&b, Some("m0123456789abcdef"), &[], &[], &[], 1).is_err(), "a mark nobody gave");
    }

    #[test]
    fn writing_a_guess_never_tells_whether_it_was_the_caption() {
        let mut b = empty();
        let items = [Item { caption: "pw hunter22".into(), ..pic(1, 100) }, pic(2, 100)];
        let (_, _, m) = go(&mut b, None, lab(&items, None), &[]);
        assert!(!unknown_caption(&mut b, "Other", "ss1.png", 1) && !unknown_caption(&mut b, "Lab", "ss9.png", 0) && unknown_caption(&mut b, "Lab", "renamed.png", 1));
        /* the same text again: a change like any other, once */
        let (c, _, m2) = go(&mut b, Some(&m), lab(&items, None), &[]);
        assert_eq!(c.iter().map(|c| (c.file.clone().unwrap(), c.what.clone())).collect::<Vec<_>>(), [("ss1.png".to_string(), vec!["captioned"])]);
        assert!(go(&mut b, Some(&m2), lab(&items, None), &[]).0.is_empty());
    }

    #[test]
    fn a_long_list_of_changes_comes_in_parts_and_none_is_lost() {
        let mut b = empty();
        let was: Vec<Item> = (1..=120).map(|n| pic(n, 100)).collect();
        let (_, _, mut m) = go(&mut b, None, lab(&was, None), &[]);
        /* 60 removed, 60 captioned, 130 new */
        let now: Vec<Item> = (61..=250).map(|n| Item { caption: "x".into(), ..pic(n, 200) }).collect();
        let (mut all, mut left) = (vec![], vec![]);
        for _ in 0..4 {
            let (c, more, next) = go(&mut b, Some(&m), lab(&now, None), &[]);
            all.extend(c.into_iter().map(|c| (c.file, c.num)));
            left.push(more);
            m = next;
        }
        assert_eq!(left, [150, 50, 0, 0]);
        assert_eq!(all.len(), 250);
        assert_eq!(all.iter().collect::<std::collections::HashSet<_>>().len(), 250);
    }

    #[test]
    fn a_time_tells_only_what_has_a_date() {
        let mut b = empty();
        let told = r#"{"kind":"incidents","list":[{"id":"a1","title":"Old","made":100},{"id":"b2","title":"New","made":3000}]}"#;
        let items = [pic(1, 100), Item { sha256: "edited".into(), ..pic(2, 100) }, pic(3, 3000)];
        let gone = |num, evidence, protected, deleted| library::Recycled { collection: "Lab".into(), item: Item { protected, ..pic(num, 100) }, deleted, evidence, ..Default::default() };
        let bin = [gone(7, false, false, 4000), gone(8, true, false, 4000), gone(9, false, true, 4000), gone(10, false, false, 500)];
        let (c, _, _) = go(&mut b, Some("1970-01-01 00:00:01 +00:00"), lab(&items, Some(told)), &bin);
        let got: Vec<_> = c.iter().map(|c| (c.what[0], c.file.clone(), c.num, c.incident.clone(), c.when)).collect();
        assert_eq!(got, [("added", Some("ss3.png".into()), 0, None, 0), ("removed", None, 7, None, 4000), ("added", None, 0, Some("b2".into()), 0)]);
        /* deleted before it was shared, or nobody knows: not told */
        for shared in [0, 4001] {
            let (c, _, _) = go(&mut b, Some("1970-01-01 00:00:01 +00:00"), Now { shared, ..lab(&items, None) }, &bin);
            assert!(c.iter().all(|c| c.what != ["removed"]), "{shared}");
        }
    }

    #[test]
    fn incidents_change_by_what_they_say_and_a_draft_taken_in_is_no_change() {
        let mut b = empty();
        let draft = r#"{"id":"d1","ai":true,"title":"Port down","made":5,"observed":"x","shots":[{"file":"ss1.png","num":1}]}"#;
        let n = Now { name: "Lab", shared: 1, items: &[], told: None, drafts: vec![draft] };
        let (_, _, m) = go(&mut b, None, n, &[]);
        let list = |more: &str| format!(r#"{{"list":[{{"shots":[{{"num":1,"file":"ss1.png","role":"other","note":""}}],"title":"Port down","id":"d1","closed":false,"terms":"","observed":"x"{more}}}]}}"#);
        assert!(go(&mut b, Some(&m), lab(&[], Some(&list(""))), &[]).0.is_empty());
        let (c, _, m) = go(&mut b, Some(&m), lab(&[], Some(&list(r#","outcome":"cable""#))), &[]);
        assert_eq!((c[0].what[0], c[0].incident.as_deref()), ("changed", Some("d1")));
        assert_eq!(go(&mut b, Some(&m), lab(&[], None), &[]).0[0].what, ["removed"]);
    }

    #[test]
    fn a_collection_shared_since_is_new_and_one_not_shared_any_more_is_forgotten() {
        let mut b = empty();
        let items = [pic(1, 100)];
        let two = |b: &Book, since: Option<&str>, names: [&'static str; 1], shared: &[&str]| {
            let now = [Now { name: names[0], shared: 1, items: &items, told: None, drafts: vec![] }];
            tell(b, since, &now, &shared.iter().map(|s| s.to_string()).collect::<Vec<_>>(), &[], 9).unwrap()
        };
        let m = put(&mut b, two(&two_book(), None, ["Lab"], &["Lab"]).state, 1, &"a".repeat(32));
        let t = two(&b, Some(&m), ["Shop"], &["Lab", "Shop"]);
        assert_eq!((t.args["new"].clone(), t.args["changes"].clone()), (json!([0]), json!([])));
        assert_eq!(t.state.len(), 2, "Lab was not asked about, and is still shared");
        assert_eq!(two(&b, Some(&m), ["Shop"], &["Shop"]).state.len(), 1);
    }
    fn two_book() -> Book {
        empty()
    }

    #[test]
    fn what_is_kept_names_nothing_and_stays_small() {
        let mut b = empty();
        let items = [Item { caption: "hunter22".into(), file: "Bakery.png".into(), ..pic(0, 1) }];
        go(&mut b, None, lab(&items, None), &[]);
        let t = serde_json::to_string(&b).unwrap();
        assert!(!t.contains("hunter22") && !t.contains("Bakery") && !t.contains("Lab"), "{t}");
        for n in 1..=60 {
            go(&mut b, None, lab(&[pic(n, 1)], None), &[]);
        }
        assert_eq!(b.marks.len(), MARKS);
    }

    #[test]
    fn a_time_needs_its_zone() {
        assert_eq!(time_of("2026-12-21 17:05:09 -05:00"), Some(1_797_890_709_000));
        assert_eq!(time_of("2026-12-21T22:05:09Z"), Some(1_797_890_709_000));
        assert_eq!(time_of("2026-12-21T22:05:09.123Z"), Some(1_797_890_709_000));
        assert_eq!(time_of("2026-12-21 22:05 +00:00"), Some(1_797_890_700_000));
        for bad in ["", "yesterday", "2026-12-21", "2026-12-21 17:05:09", "2026-13-21 17:05:09 +00:00", "2026-02-30 17:05:09 +00:00", "2026-12-21 17:05:09 -99:00", "2026-12-21 17:05:0é +00:00", "2026-12-21 17:05:", "1969-12-21 17:05:09 +00:00"] {
            assert_eq!(time_of(bad), None, "{bad}");
        }
    }
}
