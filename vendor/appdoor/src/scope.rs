//! Which of the app's data an agent may reach. An input marked `"scope": "folder"` may only name something in a folder the user allowed; any other
//! scope ("project", "account") only what the user listed under that name, or "*" for all. A tool whose answer depends on a scope no input names
//! lists it in its own `scopes`, and the app is given the list with the call. Nothing listed is nothing reached.
use crate::policy::{no, No};
use serde_json::Value;
use std::path::{Component, Path, PathBuf};

const OUTSIDE: &str = "That is outside what the user allowed agents to reach in this app.";

fn marked(c: &Value) -> impl Iterator<Item = (&String, &str)> { c["inputs"]["properties"].as_object().into_iter().flatten().filter_map(|(k, p)| p.get("scope").and_then(Value::as_str).map(|n| (k, n))) }
/// The scopes a tool uses, each once.
pub fn names(c: &Value) -> Vec<String> {
    let mut l: Vec<String> = marked(c).map(|x| x.1.to_string()).chain(c.get("scopes").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(Into::into)).collect();
    l.sort(); l.dedup(); l
}
fn each(v: &Value) -> Vec<&str> { match v { Value::String(x) => vec![x], Value::Array(l) => l.iter().filter_map(Value::as_str).collect(), _ => vec![] } }

/// Folder inputs as the real path they lead to, links followed, so what is checked is what the person is shown and what the app is given.
/// Reads the disk, so it is never done while the settings are held: a slow drive can't hold up a stop.
pub fn resolve(c: &Value, args: &Value) -> Result<Value, No> {
    let mut a = args.clone();
    for (k, _) in marked(c).filter(|x| x.1 == "folder") {
        let one = |v: &Value| v.as_str().and_then(real).map(Value::String);
        let Some(v) = a.get_mut(k) else { continue };
        let r = match &*v { Value::Array(l) => l.iter().map(one).collect::<Option<Vec<_>>>().map(Value::Array), x => one(x) };
        /* (one answer for a path that is not there and one that is not allowed: which files exist outside is not told) */
        let Some(r) = r else { return no("SCOPE_DENIED", OUTSIDE) };
        *v = r;
    }
    Ok(a)
}
/// Every scoped input, against what the user listed.
pub fn check<'a>(c: &Value, args: &Value, list: &dyn Fn(&str) -> &'a [String]) -> Result<(), No> {
    for n in names(c) { if list(&n).is_empty() { return no("SCOPE_DENIED", format!("The user has not chosen any {n} that agents may reach in this app.")); } }
    for (k, n) in marked(c) {
        let l = list(n);
        for x in args.get(k).map(each).unwrap_or_default() {
            let ok = if n == "folder" { l.iter().any(|r| Path::new(x).starts_with(r)) } else { l.iter().any(|r| r == "*" || r == x) };
            if !ok { return no("SCOPE_DENIED", OUTSIDE); }
        }
    }
    Ok(())
}

/* (a plain path on a drive: no share, no device, no "..", no second stream) */
fn plain(x: &str) -> Option<PathBuf> {
    if x.contains('\0') || cfg!(windows) && (x.starts_with(r"\\") || x.starts_with("//") || x.chars().skip(2).any(|c| c == ':')) { return None; }
    let p = PathBuf::from(x);
    (p.is_absolute() && !p.components().any(|c| matches!(c, Component::ParentDir))).then_some(p)
}
fn text(p: PathBuf) -> Option<String> { let t = p.into_os_string().into_string().ok()?; Some(match t.strip_prefix(r"\\?\") { Some(d) if d.as_bytes().get(1) == Some(&b':') => d.to_string(), _ => t }) }
/// Where a path really leads. One that does not exist yet is a new file in a folder that does.
fn real(x: &str) -> Option<String> {
    let p = plain(x)?;
    if let Ok(r) = std::fs::canonicalize(&p) { return text(r); }
    /* (a link that leads nowhere is no new file) */
    if std::fs::symlink_metadata(&p).is_ok() { return None; }
    let name = p.file_name()?.to_str().filter(|n| !n.ends_with(['.', ' ']))?;
    text(std::fs::canonicalize(p.parent()?).ok()?.join(name))
}
/// A folder the user allows, as its real path. Never a whole drive.
pub fn root(x: &str) -> Result<String, String> {
    let r = plain(x).and_then(|p| std::fs::canonicalize(p).ok()).filter(|p| p.is_dir()).ok_or(format!("\"{x}\" is not a folder on this PC"))?;
    if r.parent().is_none() { return Err("a whole drive can't be allowed; choose a folder".into()); }
    text(r).ok_or_else(|| "that folder's name can't be used".into())
}
