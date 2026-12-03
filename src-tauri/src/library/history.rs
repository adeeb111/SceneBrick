// The Evidence history read back: which file holds which original now, following renames, deletes and restores. The
// list file (`.scenebrick.json`) is plain JSON anyone can edit; the history is chained, so it is what decides whether a
// picture is an original, which SHA-256 it must have, and which numbers were already used.
use super::*;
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
}

/// The history's text. Bytes that are not text are kept as replacement letters, so such a line counts as unreadable
/// instead of the whole history reading as empty.
pub(super) fn history_text(dir: &Path) -> String {
    std::fs::read(dir.join(HISTORY)).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default()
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

pub(super) fn replay(text: &str) -> Hist {
    let mut h = Hist::default();
    let mut binned: Vec<Rec> = vec![];
    for j in text.lines().filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok()) {
        h.lines += 1;
        let get = |k: &str| j.get(k).and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let (action, file, hash, before) = (get("action"), get("file"), get("sha256"), get("before"));
        for f in [&file, &before] {
            if let Some(n) = ss_num(f) {
                h.top = h.top.max(n);
            }
        }
        if file.is_empty() {
            continue;
        }
        let key = file.to_lowercase();
        let plain = |hash: String| Rec { file: file.clone(), sha: hash, original: false, num: ss_num(&file).unwrap_or(0) };
        match action.as_str() {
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
                    binned.push(r);
                }
            }
            "restored" => {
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
