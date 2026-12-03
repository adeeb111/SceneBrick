// The screenshots folder. One subfolder per collection; each holds the pictures and a small `.scenebrick.json` with
// their labels, order, captions and SHA-256. Numbers (ss1, ss2 …) are never reused, so a report that says "ss3" never
// points at a different picture later. Deleting moves a picture into the app's Recycle bin (`.recycle`), which empties
// itself after 30 days. Every path is checked to stay inside the screenshots folder.
//
// This file holds the shared parts (types, names, paths, the metadata file, pictures). The commands live in
// `items.rs` (pictures and collections), `recycle.rs` (the Recycle bin and clean-up) and `folder.rs` (the folder).
mod folder;
mod items;
mod recycle;

pub use folder::*;
pub use items::*;
pub use recycle::*;

use crate::settings;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

const META: &str = ".scenebrick.json";
const RECYCLE: &str = ".recycle";
const THUMBS: &str = ".thumbs";
const RECYCLE_DAYS: u64 = 30;

/// One change to the folder at a time: a capture landing while Automate or Studio saves can't drop either one.
static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
pub fn lock() -> std::sync::MutexGuard<'static, ()> {
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Item {
    pub file: String,
    pub label: String,
    /// 1, 2, 3 … for pictures SceneBrick made; 0 for pictures dropped into the folder by hand.
    pub num: u32,
    pub renamed: bool,
    pub created: u64,
    pub sha256: String,
    pub w: u32,
    pub h: u32,
    pub caption: String,
    /// Where the mouse was when the picture was taken (pixels in the picture), for Steps mode's ring.
    pub cursor: Option<(i32, i32)>,
    /// The text OCR read in it, kept for search.
    pub text: Option<String>,
    /// An edited copy made in an Evidence collection: saving again updates the copy, never the original.
    pub edited: bool,
    /// An Evidence original: never changed and never cleaned up, even after the collection is switched to Creative.
    pub protected: bool,
    /// Made in SceneBrick under its own name (a drawing, a story's poster, a CLI picture): not an original.
    pub made: bool,
    /// A protected picture whose file is no longer in the folder (deleted outside SceneBrick). It stays listed.
    pub missing: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Meta {
    pub next: u32,
    pub evidence: bool,
    pub created: u64,
    pub items: Vec<Item>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Recycled {
    pub id: String,
    pub collection: String,
    pub item: Item,
    pub deleted: u64,
    /// From an Evidence collection: never emptied automatically.
    pub evidence: bool,
}

#[derive(Serialize)]
pub struct CollectionInfo {
    pub name: String,
    pub count: usize,
    pub bytes: u64,
    pub evidence: bool,
    pub created: u64,
}

#[derive(Serialize)]
pub struct LibInfo {
    pub root: String,
    pub cloud: bool,
    pub cloud_ok: bool,
    pub active: String,
    pub collections: Vec<CollectionInfo>,
    pub recycled: usize,
    pub bytes: u64,
}

// ------------------------------------------------------------------ pictures

/// The largest picture SceneBrick opens: 16,000 pixels a side and 512 MB decoded. A bigger or broken file (a
/// "decompression bomb") is refused instead of freezing the app.
pub const MAX_SIDE: u32 = 16_000;
/// The most pixels in one picture (about 480 MB once opened), so a long-but-legal picture can't run the PC out of memory.
pub const MAX_PIXELS: u64 = 120_000_000;

fn limits() -> image::Limits {
    let mut l = image::Limits::default();
    l.max_image_width = Some(MAX_SIDE);
    l.max_image_height = Some(MAX_SIDE);
    l.max_alloc = Some(512 * 1024 * 1024);
    l
}

/// Width and height from the file's header, without decoding it.
pub fn dims(bytes: &[u8]) -> Result<(u32, u32), String> {
    let r = image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format().map_err(|_| "That is not a picture.")?;
    let (w, h) = r.into_dimensions().map_err(|_| "That is not a picture.")?;
    if w == 0 || h == 0 || w > MAX_SIDE || h > MAX_SIDE || u64::from(w) * u64::from(h) > MAX_PIXELS {
        return Err(format!("That picture is too big ({w} × {h}). The most is {MAX_SIDE} pixels a side and {} million in all.", MAX_PIXELS / 1_000_000));
    }
    Ok((w, h))
}

/// Decodes a picture with the size limits on, turned the way the camera says (phone photos are often stored sideways).
pub fn decode(bytes: &[u8]) -> Result<image::DynamicImage, String> {
    use image::ImageDecoder;
    dims(bytes)?;
    let mut r = image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format().map_err(|_| "That is not a picture.")?;
    r.limits(limits());
    let err = |e: image::ImageError| format!("That picture can't be read: {e}");
    let mut dec = r.into_decoder().map_err(err)?;
    let turn = dec.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut img = image::DynamicImage::from_decoder(dec).map_err(err)?;
    img.apply_orientation(turn);
    Ok(img)
}

/// The bytes as PNG: PNG stays as it is, anything else is decoded (with the limits) and re-encoded.
pub fn as_png(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if image::guess_format(bytes).ok() == Some(image::ImageFormat::Png) {
        dims(bytes)?;
        return Ok(bytes.to_vec());
    }
    let img = decode(bytes)?;
    let mut out = vec![];
    img.write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(out)
}

/// A picture from outside the app (a file, a phone, a project): fully decoded once, so a damaged file is turned away
/// now rather than failing later in a thumbnail, an export or a video.
pub fn as_png_checked(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if image::guess_format(bytes).ok() == Some(image::ImageFormat::Png) {
        decode(bytes)?;
        return Ok(bytes.to_vec());
    }
    as_png(bytes)
}

/// The picture's pixels only, as a fresh PNG: no text, dates, places or other notes a file can carry.
pub fn pixels_only(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let img = decode(bytes)?;
    let mut out = vec![];
    img.write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(out)
}

pub fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn make_thumb(dir: &Path, file: &str) -> Result<(), String> {
    let img = decode(&std::fs::read(dir.join(file)).map_err(|e| e.to_string())?)?;
    let t = img.thumbnail(480, 480).to_rgb8();
    let td = dir.join(THUMBS);
    std::fs::create_dir_all(&td).map_err(|e| e.to_string())?;
    let tmp = td.join(format!(".{file}.jpg.tmp"));
    t.save_with_format(&tmp, image::ImageFormat::Jpeg).map_err(|e| e.to_string())?;
    std::fs::rename(tmp, td.join(format!("{file}.jpg"))).map_err(|e| e.to_string())
}

/// Writes a file so that a crash or a full disk never leaves half of it: a temporary file, then a rename.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let tmp = path.with_file_name(format!(".{name}.tmp"));
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

// ------------------------------------------------------------------ names

const RESERVED: [&str; 4] = ["CON", "PRN", "AUX", "NUL"];

/// Windows device names (CON, COM1 … LPT9, also with an extension) can't be file names.
fn reserved(stem: &str) -> bool {
    let s = stem.split('.').next().unwrap_or("").trim().to_uppercase();
    RESERVED.contains(&s.as_str())
        || ((s.starts_with("COM") || s.starts_with("LPT")) && s.len() == 4 && s.as_bytes()[3].is_ascii_digit())
}

/// A name the person typed, made safe for a file or folder: no separators, no leading dot, no reserved characters.
pub fn clean_name(s: &str) -> String {
    let out: String = s
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let out = out.trim_start_matches(['.', ' ']).trim_end_matches(['.', ' ']).to_string();
    let out = if reserved(&out) { format!("{out}_") } else { out };
    out.chars().take(80).collect()
}

/// An existing file's name as given (not changed, so hand-named files still open), refused if it could point anywhere
/// else: no separators, no leading dot, not "..".
pub fn check_file(name: &str) -> Result<&str, String> {
    if name.is_empty() || name.starts_with('.') || name.contains(['/', '\\', ':']) || name.chars().any(|c| c.is_control()) {
        return Err("That is not a picture in this collection.".into());
    }
    Ok(name)
}

/// Undoes encodeURIComponent (headers carry only ASCII, names may not).
pub fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// encodeURIComponent, for names that go into a page address (Studio's routes).
pub fn pct_encode(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

// ------------------------------------------------------------------ paths

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn root(app: &AppHandle) -> PathBuf {
    let s = settings::load(app);
    if !s.root.trim().is_empty() {
        return PathBuf::from(s.root.trim());
    }
    dirs::picture_dir()
        .or_else(|| dirs::home_dir().map(|h| h.join("Pictures")))
        .unwrap_or_else(|| PathBuf::from("."))
        .join("SceneBrick")
}

pub fn inside(root: &Path, p: &Path) -> bool {
    match (root.canonicalize(), p.canonicalize()) {
        (Ok(r), Ok(q)) => q.starts_with(r),
        _ => false,
    }
}

/// A collection's folder, made if it isn't there yet (for saving).
pub fn collection_dir(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let n = clean_name(name);
    if n.is_empty() {
        return Err("Give the collection a name.".into());
    }
    let r = root(app);
    std::fs::create_dir_all(&r).map_err(|e| e.to_string())?;
    let d = r.join(&n);
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    if !inside(&r, &d) {
        return Err("That folder is outside the screenshots folder.".into());
    }
    Ok(d)
}

/// A collection's folder for reading: never made, so a stale name does not bring an empty folder back.
pub fn existing_dir(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let n = clean_name(name);
    let r = root(app);
    let d = r.join(&n);
    if n.is_empty() || !d.is_dir() || !inside(&r, &d) {
        return Err(format!("The collection {name} is not there any more."));
    }
    Ok(d)
}

/// A picture's path in a collection, checked to be inside the screenshots folder.
pub fn item_path(app: &AppHandle, collection: &str, file: &str) -> Result<PathBuf, String> {
    let dir = existing_dir(app, collection)?;
    let p = dir.join(check_file(file)?);
    if !p.is_file() || !inside(&root(app), &p) {
        return Err("That picture is gone.".into());
    }
    Ok(p)
}

/// A picture's bytes, checked to be inside the screenshots folder.
pub fn read_item(app: &AppHandle, collection: &str, file: &str) -> Result<Vec<u8>, String> {
    std::fs::read(item_path(app, collection, file)?).map_err(|e| e.to_string())
}

// ------------------------------------------------------------------ the metadata file

/// The collection's list. A damaged file is never written over: it is kept as `.scenebrick.json.bad-<time>` and the
/// last good copy (`.bak`) is used, so an Evidence collection never quietly turns into a plain one.
fn read_meta(dir: &Path) -> Result<Meta, String> {
    let main = dir.join(META);
    let mut m: Meta = match std::fs::read(&main) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Meta::default(),
        Err(e) => return Err(format!("Can't read this collection's list ({e}). Close other apps using it and try again.")),
        Ok(bytes) => match serde_json::from_slice(&bytes) {
            Ok(m) => m,
            Err(_) => {
                let _ = keep_damaged(&main, &bytes);
                let bak = std::fs::read(dir.join(format!("{META}.bak"))).ok().and_then(|b| serde_json::from_slice(&b).ok());
                bak.ok_or("This collection's list is damaged and there is no good copy. A copy of it was kept beside it.")?
            }
        },
    };
    /* the list may have come from elsewhere (a copied folder, a received file): an entry that could point outside the
       folder is dropped, and a label (it names a drawing's file) can't hold a path */
    m.items.retain(|i| check_file(&i.file).is_ok());
    for i in &mut m.items {
        i.label = safe_label(&i.label, &i.file);
    }
    if m.next == 0 {
        m.next = m.items.iter().map(|i| i.num).max().unwrap_or(0) + 1;
    }
    /* pictures dropped into the folder by hand show up too, after the known ones (number 0: not made here) */
    if let Ok(rd) = std::fs::read_dir(dir) {
        let mut extra: Vec<String> = rd
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|f| !f.starts_with('.') && is_picture(f) && !m.items.iter().any(|i| i.file.eq_ignore_ascii_case(f)))
            .collect();
        extra.sort();
        for f in extra {
            let label = f.rsplit_once('.').map(|(a, _)| a.to_string()).unwrap_or(f.clone());
            let created = std::fs::metadata(dir.join(&f))
                .and_then(|md| md.modified())
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            m.items.push(Item { file: f, label, renamed: true, created, ..Default::default() });
        }
    }
    /* a file gone from the folder: a plain picture leaves the list, an Evidence original stays listed as missing */
    m.items.retain_mut(|i| {
        let there = dir.join(&i.file).exists();
        i.missing = !there && (i.protected || m.evidence);
        there || i.missing
    });
    /* anything that appears in an Evidence collection (a picture dropped in, one saved when its list could not be) is
       treated as an original */
    if m.evidence {
        for i in m.items.iter_mut().filter(|i| !i.edited && !i.made) {
            i.protected = true;
        }
    }
    Ok(m)
}

/// Keeps a damaged file's bytes beside it as `<name>.bad-<time>` before anything writes over it. Only one copy per
/// content, so reading the same damaged file again and again does not fill the folder.
pub fn keep_damaged(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let dir = path.parent().unwrap_or(Path::new("."));
    let prefix = format!("{name}.bad-");
    let kept = std::fs::read_dir(dir).is_ok_and(|rd| {
        rd.flatten().any(|e| {
            e.file_name().to_string_lossy().starts_with(&prefix)
                && e.metadata().is_ok_and(|m| m.len() == bytes.len() as u64)
                && std::fs::read(e.path()).is_ok_and(|b| b == bytes)
        })
    });
    if kept {
        return Ok(());
    }
    write_atomic(&dir.join(format!("{prefix}{}", now_ms())), bytes)
}

/// A label from a list file. It names the drawing file beside the picture (`<label>.scene`), so one that could point
/// anywhere else is made safe, or replaced by the file's own name.
pub(super) fn safe_label(label: &str, file: &str) -> String {
    let bad = label.trim().is_empty() || label.starts_with('.') || label.contains(['/', '\\', ':']) || label.chars().any(|c| c.is_control());
    if !bad {
        return label.to_string();
    }
    let l = clean_name(label);
    if !l.is_empty() {
        return l;
    }
    let stem = clean_name(file.rsplit_once('.').map_or(file, |(a, _)| a));
    if stem.is_empty() { "picture".into() } else { stem }
}

/// A picture in a SceneBrick collection folder (it has a list file beside it). Opened from outside the current
/// screenshots folder (an old folder, a copied collection), its list and its Evidence originals can't be kept right,
/// so it is never written over.
pub fn in_collection_folder(path: &Path) -> bool {
    path.parent().is_some_and(|d| d.join(META).exists())
}

/// "name (edited).png" beside the picture, or "name (edited 2).png" … when that is taken.
pub fn edited_beside(path: &Path) -> PathBuf {
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or("picture".into());
    let mut t = path.with_file_name(format!("{stem} (edited).png"));
    let mut k = 2;
    while t.exists() {
        t = path.with_file_name(format!("{stem} (edited {k}).png"));
        k += 1;
    }
    t
}

/// Writes a picture, then its history line. If the line can't be written the picture is put back as it was (removed
/// if it is new): a file never changes without its line.
pub(super) fn write_logged(path: &Path, bytes: &[u8], log: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    let old = if path.exists() { Some(std::fs::read(path).map_err(|e| e.to_string())?) } else { None };
    write_atomic(path, bytes)?;
    if let Err(e) = log() {
        match old {
            Some(o) => {
                let _ = write_atomic(path, &o);
            }
            None => {
                let _ = std::fs::remove_file(path);
            }
        }
        return Err(e);
    }
    Ok(())
}

/// Saves the list (only when it changed), keeping the previous good version as `.bak`.
fn write_meta(dir: &Path, m: &Meta) -> Result<(), String> {
    let new = serde_json::to_vec_pretty(m).map_err(|e| e.to_string())?;
    let main = dir.join(META);
    match std::fs::read(&main) {
        Ok(old) if old == new => return Ok(()),
        Ok(old) if serde_json::from_slice::<Meta>(&old).is_ok() => {
            let _ = write_atomic(&dir.join(format!("{META}.bak")), &old);
        }
        _ => {}
    }
    write_atomic(&main, &new)
}

fn is_picture(f: &str) -> bool {
    let l = f.to_lowercase();
    [".png", ".jpg", ".jpeg", ".bmp", ".gif", ".webp"].iter().any(|e| l.ends_with(e))
}

fn dir_bytes(d: &Path) -> u64 {
    std::fs::read_dir(d)
        .map(|rd| rd.flatten().filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum())
        .unwrap_or(0)
}

const HISTORY: &str = ".history.jsonl";

/// Evidence collections keep a history: one JSON line per change (taken, edited, renamed, deleted, restored, Evidence
/// turned on or off), with the picture's SHA-256 before and after. It is only ever appended to, and each line carries
/// the SHA-256 of the line before it (`prev`), so a line changed or removed later breaks the chain and Verify shows
/// where. This shows that the history was changed; it cannot prove who wrote it or when. A line that cannot be
/// written is an error: an Evidence change never happens without its line.
fn log(dir: &Path, evidence: bool, action: &str, file: &str, sha: &str, before: &str) -> Result<(), String> {
    if !evidence {
        return Ok(());
    }
    use std::io::Write;
    let path = dir.join(HISTORY);
    let prev = std::fs::read_to_string(&path).ok().and_then(|t| t.lines().rev().find(|l| !l.trim().is_empty()).map(|l| hex_sha(l.as_bytes()))).unwrap_or_default();
    let line = serde_json::json!({ "at": now_ms(), "action": action, "file": file, "sha256": sha, "before": before, "prev": prev });
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&path).map_err(|e| format!("The Evidence history can't be written ({e}), so nothing was changed."))?;
    writeln!(f, "{line}").and_then(|_| f.sync_all()).map_err(|e| format!("The Evidence history can't be written ({e}), so nothing was changed."))
}

fn hex_sha(b: &[u8]) -> String {
    Sha256::digest(b).iter().map(|x| format!("{x:02x}")).collect()
}

// ------------------------------------------------------------------ dates

/// The collection new captures go into: the chosen one, or today's.
pub fn active_name(app: &AppHandle) -> String {
    let s = settings::load(app);
    if !s.active.trim().is_empty() {
        return s.active;
    }
    today_name()
}

/// Today's date on this computer's clock, e.g. 2026-12-07.
fn today_name() -> String {
    if let Ok(t) = time::OffsetDateTime::now_local() {
        return format!("{:04}-{:02}-{:02}", t.year(), u8::from(t.month()), t.day());
    }
    let (y, m, d) = civil((now_ms() / 86_400_000) as i64);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Days since 1970 to a calendar date (Howard Hinnant's algorithm), so no date library is needed.
fn civil(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    /// A phone photo stored sideways with an EXIF "turn 90°" note comes in upright, and the shared copy too.
    #[test]
    fn camera_turn_is_applied() {
        let mut jpg = vec![];
        image::DynamicImage::ImageRgb8(image::RgbImage::new(4, 2))
            .write_to(&mut std::io::Cursor::new(&mut jpg), image::ImageFormat::Jpeg)
            .unwrap();
        /* APP1 "Exif": a little-endian TIFF header and one entry, Orientation (0x0112) = 6 */
        let tiff: [u8; 26] = [b'I', b'I', 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0];
        let mut app1 = vec![0xFF, 0xE1];
        app1.extend_from_slice(&((2 + 6 + tiff.len()) as u16).to_be_bytes());
        app1.extend_from_slice(b"Exif\0\0");
        app1.extend_from_slice(&tiff);
        jpg.splice(2..2, app1);
        let img = super::decode(&jpg).unwrap();
        assert_eq!((img.width(), img.height()), (2, 4));
        let png = super::pixels_only(&jpg).unwrap();
        assert_eq!(super::dims(&png).unwrap(), (2, 4));
    }

    #[test]
    fn evidence_originals_are_never_overwritten_or_cleaned_up() {
        let it = |protected: bool, edited: bool| super::Item { file: "ss1.png".into(), num: 1, sha256: "x".into(), created: 1, protected, edited, ..Default::default() };
        let plain = super::Meta { next: 2, evidence: false, created: 1, items: vec![] };
        let evidence = super::Meta { evidence: true, ..plain.clone() };
        assert!(super::items::may_overwrite(&plain, &it(false, false)));
        assert!(!super::items::may_overwrite(&plain, &it(true, false)));
        assert!(!super::items::may_overwrite(&evidence, &it(false, false)));
        assert!(super::items::may_overwrite(&evidence, &it(false, true)));
        assert!(!super::items::may_overwrite(&evidence, &it(true, true)));
        let with = |m: &super::Meta, i| super::Meta { items: vec![i], ..m.clone() };
        assert_eq!(super::recycle::auto_clean(&with(&plain, it(false, false)), 10), ["ss1.png"]);
        assert!(super::recycle::auto_clean(&with(&plain, it(false, false)), 0).is_empty());
        assert!(super::recycle::auto_clean(&with(&plain, it(true, false)), 10).is_empty());
        assert!(super::recycle::auto_clean(&with(&evidence, it(false, false)), 10).is_empty());
    }

    #[test]
    fn damaged_or_huge_pictures_are_turned_away() {
        let mut png = vec![];
        image::RgbaImage::from_pixel(40, 30, image::Rgba([9, 9, 9, 255])).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        assert_eq!(super::dims(&png), Ok((40, 30)));
        assert!(super::as_png_checked(&png).is_ok());
        let cut = &png[..png.len() - 30];
        assert!(super::as_png(cut).is_ok(), "the quick path only reads the header");
        assert!(super::as_png_checked(cut).is_err());
        assert!(super::as_png_checked(b"not a picture").is_err());
        /* a header claiming 15000 × 15000: inside the side limit, over the pixel limit */
        let mut big = png.clone();
        big[16..20].copy_from_slice(&15_000u32.to_be_bytes());
        big[20..24].copy_from_slice(&15_000u32.to_be_bytes());
        let crc = crc32(&big[12..29]);
        big[29..33].copy_from_slice(&crc.to_be_bytes());
        assert!(super::dims(&big).unwrap_err().contains("too big"));
    }

    #[test]
    fn shared_copies_carry_no_notes() {
        let mut png = vec![];
        image::RgbaImage::from_pixel(4, 4, image::Rgba([1, 2, 3, 255])).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        /* a tEXt chunk saying where the picture was taken, put in after the header */
        let body = b"Location\0Lakeside, 45.3N 75.9W";
        let mut chunk = (body.len() as u32).to_be_bytes().to_vec();
        chunk.extend_from_slice(b"tEXt");
        chunk.extend_from_slice(body);
        let mut crc = crc32(b"tEXt");
        crc = crc32_more(crc, body);
        chunk.extend_from_slice(&crc.to_be_bytes());
        let mut with = png[..33].to_vec();
        with.extend_from_slice(&chunk);
        with.extend_from_slice(&png[33..]);
        assert!(super::as_png_checked(&with).is_ok());
        assert!(with.windows(8).any(|w| w == b"Location"));
        let clean = super::pixels_only(&with).unwrap();
        assert!(!clean.windows(8).any(|w| w == b"Location"));
        assert_eq!(image::load_from_memory(&clean).unwrap().to_rgba8().get_pixel(1, 1).0, [1, 2, 3, 255]);
    }
    fn crc32(b: &[u8]) -> u32 {
        crc32_more(0, b)
    }
    fn crc32_more(start: u32, b: &[u8]) -> u32 {
        let mut c = !start;
        for &x in b {
            c ^= u32::from(x);
            for _ in 0..8 {
                c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
            }
        }
        !c
    }

    #[test]
    fn half_written_files_are_swept_only_when_old() {
        let d = std::env::temp_dir().join(format!("sb-tmp-{}", now_ms()));
        std::fs::create_dir_all(d.join(THUMBS)).unwrap();
        let (old, new, keep) = (d.join(".ss1.png.tmp"), d.join(THUMBS).join(".ss2.png.jpg.tmp"), d.join("ss1.png"));
        for p in [&old, &new, &keep] {
            std::fs::write(p, b"x").unwrap();
        }
        std::fs::File::options().write(true).open(&old).unwrap().set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(7200)).unwrap();
        super::recycle::sweep_tmp(&d);
        assert!(!old.exists() && new.exists() && keep.exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn reorder_keeps_unlisted_pictures_in_place() {
        let mut items: Vec<super::Item> = ["a", "gone", "b", "c"].iter().map(|f| super::Item { file: f.to_string(), ..Default::default() }).collect();
        super::items::reorder_items(&mut items, &["c".into(), "a".into(), "b".into()]);
        let order: Vec<&str> = items.iter().map(|i| i.file.as_str()).collect();
        assert_eq!(order, ["c", "gone", "a", "b"]);
    }
    #[test]
    fn history_chain_shows_a_changed_line() {
        let d = std::env::temp_dir().join(format!("sb-chain-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        for a in ["taken", "renamed", "deleted"] {
            log(&d, true, a, "ss1.png", "abc", "").unwrap();
        }
        let text = std::fs::read_to_string(d.join(HISTORY)).unwrap();
        assert_eq!(items::check_chain(&text), (0, 0, 3));
        let tampered = text.replacen("renamed", "restored", 1);
        assert_eq!(items::check_chain(&tampered).0, 3);
        let cut: String = text.lines().enumerate().filter(|(i, _)| *i != 1).map(|(_, l)| format!("{l}\n")).collect();
        assert_eq!(items::check_chain(&cut).0, 2);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn verify_trusts_the_history_over_the_list_file() {
        let d = std::env::temp_dir().join(format!("sb-rec-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        log(&d, true, "taken", "ss1.png", "aaa", "").unwrap();
        log(&d, true, "edited copy of", "ss1.png", "bbb", "aaa").unwrap();
        log(&d, true, "renamed", "Login.png", "ccc", "ss2.png").unwrap();
        let r = items::recorded_hashes(&std::fs::read_to_string(d.join(HISTORY)).unwrap());
        /* a hash written into the list file by hand is not in the history, so Verify reports the file as changed */
        assert!(r["ss1.png"].contains("aaa") && !r["ss1.png"].contains("bbb"));
        assert!(r["Login.png"].contains("ccc") && !r.contains_key("ss2.png"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn restore_keeps_a_chosen_order() {
        let it = |n: u32| super::Item { file: format!("ss{n}.png"), num: n, ..Default::default() };
        let mut items = vec![it(3), it(1), it(5)];
        super::recycle::insert_by_num(&mut items, it(4));
        let order: Vec<u32> = items.iter().map(|i| i.num).collect();
        assert_eq!(order, [3, 1, 4, 5]);
        super::recycle::insert_by_num(&mut items, super::Item { file: "photo.png".into(), ..Default::default() });
        assert_eq!(items.last().unwrap().file, "photo.png");
    }

    use super::*;

    #[test]
    fn names_are_made_safe() {
        assert_eq!(clean_name("../..\\evil"), "evil");
        assert_eq!(clean_name("  Case 123: login  "), "Case 123 login");
        assert_eq!(clean_name("..."), "");
        assert_eq!(clean_name("con"), "con_");
        assert_eq!(clean_name("COM5"), "COM5_");
        assert_eq!(clean_name("nul.backup"), "nul.backup_");
        assert_eq!(clean_name("COM10"), "COM10");
        assert_eq!(clean_name("a/b"), "a b");
        assert_eq!(pct_decode("Case%20%E0%A6%95x"), "Case \u{0995}x");
        assert_eq!(pct_decode(&pct_encode("Done 100% ক/x")), "Done 100% ক/x");
    }

    #[test]
    fn existing_names_are_checked_not_changed() {
        assert_eq!(check_file("Screenshot  2026 long name.png"), Ok("Screenshot  2026 long name.png"));
        assert!(check_file("../x.png").is_err());
        assert!(check_file(".scenebrick.json").is_err());
        assert!(check_file("a\\b.png").is_err());
    }

    #[test]
    fn dates() {
        assert_eq!(civil(0), (1970, 1, 1));
        assert_eq!(civil(20_788), (2026, 12, 1));
    }

    #[test]
    fn damaged_list_uses_the_last_good_copy() {
        let d = std::env::temp_dir().join(format!("sb-meta-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        let m = Meta { next: 4, evidence: true, created: 1, items: vec![] };
        write_meta(&d, &m).unwrap();
        let m2 = Meta { next: 5, ..m.clone() };
        write_meta(&d, &m2).unwrap();
        std::fs::write(d.join(META), b"{ broken").unwrap();
        let got = read_meta(&d).unwrap();
        assert!(got.evidence);
        assert_eq!(got.next, 4);
        /* read again and again: still one kept copy */
        read_meta(&d).unwrap();
        read_meta(&d).unwrap();
        assert_eq!(std::fs::read_dir(&d).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().contains(".bad-")).count(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_received_list_cannot_point_outside_the_folder() {
        let d = std::env::temp_dir().join(format!("sb-recv-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("ss1.png"), b"x").unwrap();
        let it = |file: &str, label: &str| Item { file: file.into(), label: label.into(), protected: true, ..Default::default() };
        let m = Meta { next: 2, evidence: true, created: 1, items: vec![it(r"..\..\x.png", "x"), it("../y.png", "y"), it(".scenebrick.json", "z"), it("ss1.png", r"..\..\evil")] };
        std::fs::write(d.join(META), serde_json::to_vec(&m).unwrap()).unwrap();
        let got = read_meta(&d).unwrap();
        assert_eq!(got.items.len(), 1);
        assert_eq!(got.items[0].file, "ss1.png");
        assert_eq!(got.items[0].label, "evil");
        assert_eq!(safe_label("..", "ss4.png"), "ss4");
        assert_eq!(safe_label("Login page", "Login page.png"), "Login page");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_file_never_changes_without_its_history_line() {
        let d = std::env::temp_dir().join(format!("sb-wl-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        /* a folder where the history file should be: no line can be written */
        std::fs::create_dir_all(d.join(HISTORY)).unwrap();
        let (new, old) = (d.join("ss2.png"), d.join("ss1.png"));
        std::fs::write(&old, b"before").unwrap();
        assert!(write_logged(&new, b"after", || log(&d, true, "taken", "ss2.png", "", "")).is_err());
        assert!(!new.exists());
        assert!(write_logged(&old, b"after", || log(&d, true, "edited copy updated", "ss1.png", "", "")).is_err());
        assert_eq!(std::fs::read(&old).unwrap(), b"before");
        assert!(write_logged(&old, b"after", || Ok(())).is_ok());
        assert_eq!(std::fs::read(&old).unwrap(), b"after");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_delete_without_its_history_line_puts_the_drawing_back_too() {
        let r = std::env::temp_dir().join(format!("sb-del-{}", now_ms()));
        let d = r.join("c");
        std::fs::create_dir_all(d.join(HISTORY)).unwrap();
        std::fs::write(d.join("Map.png"), b"p").unwrap();
        std::fs::write(d.join("Map.scene"), b"{}").unwrap();
        let mut m = Meta { next: 2, evidence: true, created: 1, items: vec![Item { file: "Map.png".into(), label: "Map".into(), num: 1, made: true, ..Default::default() }] };
        let mut idx = vec![];
        assert!(recycle::recycle_one(&r, &d, "c", &mut m, &mut idx, "Map.png").is_err());
        assert!(d.join("Map.png").exists() && d.join("Map.scene").exists());
        assert!(idx.is_empty() && m.items.len() == 1);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn a_picture_in_another_collection_folder_is_saved_beside_it() {
        let d = std::env::temp_dir().join(format!("sb-old-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        let p = d.join("ss1.png");
        std::fs::write(&p, b"x").unwrap();
        assert!(!in_collection_folder(&p));
        std::fs::write(d.join(META), b"{}").unwrap();
        assert!(in_collection_folder(&p));
        assert_eq!(edited_beside(&p), d.join("ss1 (edited).png"));
        std::fs::write(d.join("ss1 (edited).png"), b"x").unwrap();
        assert_eq!(edited_beside(&p), d.join("ss1 (edited 2).png"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn named_pictures_never_take_a_capture_number() {
        assert!(items::capture_number("ss7") && !items::capture_number("ss") && !items::capture_number("ss7b"));
        assert!(items::named_number("ss7", false, 3).is_err());
        assert_eq!(items::named_number("Map", false, 3), Ok(("Map".into(), 3)));
        assert_eq!(items::named_number("ss7", true, 3), Ok(("ss7".into(), 7)));
        assert_eq!(items::named_number("ss2", true, 3), Ok(("ss2 (imported)".into(), 3)));
    }
}
