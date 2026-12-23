// The Evidence history read back: which file holds which original now, following renames, deletes and restores. The
// list file (`.scenebrick.json`) is plain JSON anyone can edit; the history is chained, so it is what decides whether a
// picture is an original, which SHA-256 it must have, and which numbers were already used.
use super::*;
use std::borrow::Cow;
use std::collections::HashMap;

/// One file as the history last left it.
#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Rec {
    pub file: String,
    pub sha: String,
    /// Brought in as an original (taken, imported, added from the PC, joined): never to be changed.
    pub original: bool,
    /// The capture number it was taken as (ss7.png is 7), 0 when it had none.
    pub num: u32,
}

#[derive(Default, Debug)]
pub(super) struct Hist {
    /// The files there now, by lower-case name (Windows does not tell capitals apart).
    pub files: HashMap<String, Rec>,
    /// The highest capture number the history ever named.
    pub top: u32,
    pub lines: usize,
    /// Originals someone deleted and did not restore, in the order they went.
    pub deleted: Vec<Rec>,
}

/// The history's text. Bytes that are not text are kept as replacement letters, so such a line counts as unreadable
/// instead of the whole history reading as empty.
pub(super) fn history_text(dir: &Path) -> String {
    std::fs::read(dir.join(HISTORY)).map(|b| String::from_utf8(b).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())).unwrap_or_default()
}

/// Actions that bring an original into the collection. "added" alone is a drawing made here, not an original.
fn makes_original(a: &str) -> bool {
    a == "taken" || a == "original" || a.starts_with("added from") || a.starts_with("joined") || (a.starts_with("imported") && !a.starts_with("imported drawing"))
}

/// "ss7.png" is capture 7.
pub(super) fn ss_num(file: &str) -> Option<u32> {
    let l = file.to_ascii_lowercase();
    let n = l.strip_suffix(".png")?.strip_prefix("ss")?;
    if n.is_empty() || !n.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    n.parse().ok()
}

/// What `replay` looks at in a line, read straight from the text: a history has thousands of lines, and is read at every save.
#[derive(serde::Deserialize, Default)]
#[serde(default)]
struct Line<'a> {
    #[serde(borrow)]
    action: Cow<'a, str>,
    #[serde(borrow)]
    file: Cow<'a, str>,
    #[serde(borrow)]
    sha256: Cow<'a, str>,
    #[serde(borrow)]
    before: Cow<'a, str>,
}

impl<'a> Line<'a> {
    fn read(l: &'a str) -> Option<Self> {
        if l.starts_with('{') {
            if let Ok(j) = serde_json::from_str(l) {
                return Some(j);
            }
        }
        /* a line someone changed: what is not text in it counts as empty */
        let j = serde_json::from_str::<serde_json::Value>(l).ok()?;
        let get = |k: &str| Cow::Owned(j.get(k).and_then(|v| v.as_str()).unwrap_or_default().to_string());
        Some(Line { action: get("action"), file: get("file"), sha256: get("sha256"), before: get("before") })
    }
}

pub(super) fn replay(text: &str) -> Hist {
    let mut h = Hist::default();
    let mut binned: Vec<Rec> = vec![];
    for j in text.lines().filter_map(Line::read) {
        h.lines += 1;
        let (action, file, hash, before) = (j.action, j.file.into_owned(), j.sha256.into_owned(), j.before);
        for f in [file.as_str(), &before] {
            if let Some(n) = ss_num(f) {
                h.top = h.top.max(n);
            }
        }
        if file.is_empty() {
            continue;
        }
        let key = file.to_lowercase();
        let plain = |hash: String| Rec { file: file.clone(), sha: hash, original: false, num: ss_num(&file).unwrap_or(0) };
        match action.as_ref() {
            a if makes_original(a) => {
                let num = h.files.get(&key).map_or(0, |r| r.num).max(ss_num(&file).unwrap_or(0));
                h.files.insert(key, Rec { file: file.clone(), sha: hash, original: true, num });
            }
            "edited copy updated" | "drawing updated" => match h.files.get_mut(&key) {
                /* an original never takes a new hash: a line saying it changed does not make the change right */
                Some(r) if r.original => {}
                Some(r) => r.sha = hash,
                None => {
                    h.files.insert(key, plain(hash));
                }
            },
            "renamed" => {
                /* the file keeps what the history knew about it under its old name, its hash included */
                let rec = h.files.remove(&before.to_lowercase()).map(|r| Rec { file: file.clone(), ..r }).unwrap_or_else(|| plain(hash));
                h.files.insert(key, rec);
            }
            "deleted" => {
                if let Some(r) = h.files.remove(&key) {
                    if r.original {
                        h.deleted.push(r.clone());
                    }
                    binned.push(r);
                }
            }
            "restored" => {
                if let Some(p) = h.deleted.iter().rposition(|r| r.sha == hash) {
                    h.deleted.remove(p);
                }
                let rec = match binned.iter().rposition(|r| r.sha == hash) {
                    Some(p) => Rec { file: file.clone(), ..binned.remove(p) },
                    None => plain(hash),
                };
                h.files.insert(key, rec);
            }
            "deleted for good" => {
                if let Some(p) = binned.iter().rposition(|r| r.sha == hash) {
                    binned.remove(p);
                }
            }
            "edited copy of" => {}
            a if a == "edited copy" || a == "added" || a.starts_with("imported drawing") => {
                h.files.insert(key, plain(hash));
            }
            _ => {}
        }
    }
    h
}
