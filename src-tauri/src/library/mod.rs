// The screenshots folder. One subfolder per collection; each holds the pictures and a small `.scenebrick.json` with
// their labels, order, captions and SHA-256. Numbers (ss1, ss2 …) are never reused, so a report that says "ss3" never
// points at a different picture later. Deleting moves a picture into the app's Recycle bin (`.recycle`), which empties
// itself after 30 days. Every path is checked to stay inside the screenshots folder.
//
// This file holds the shared parts (types, names, paths, the metadata file, pictures). The commands live in
// `items.rs` (pictures and collections), `recycle.rs` (the Recycle bin and clean-up), `arrange.rs` (moving, and collections renamed or deleted) and `folder.rs` (the folder).
mod arrange;
mod folder;
mod history;
mod items;
mod recycle;

pub use arrange::*;
pub use folder::*;
pub use items::*;
pub use recycle::*;

use crate::settings;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

const META: &str = ".scenebrick.json";
const RECYCLE: &str = ".recycle";
pub const THUMBS: &str = ".thumbs";
const RECYCLE_DAYS: u64 = 30;

/// One change to the folder at a time: a capture landing while Automate or Studio saves can't drop either one.
static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Held while the folder changes. Across processes too: an AI app's SceneBrick (`--mcp`, see mcp.rs) can save while the
/// app does, and a capture number must never be given out twice.
pub struct Lock {
    _file: Option<std::fs::File>,
    _g: std::sync::MutexGuard<'static, ()>,
}

pub fn lock() -> Lock {
    let g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let file = dirs::config_dir()
        .map(|d| d.join(crate::APP_ID))
        .and_then(|d| {
            let _ = std::fs::create_dir_all(&d);
            std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(d.join("library.lock")).ok()
        })
        .filter(|f| f.lock().is_ok());
    Lock { _file: file, _g: g }
}

/// Where a capture came from. A picture brought in from elsewhere has none: what is not known is never filled in.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct ShotInfo {
    /// When the screen was grabbed (`Item::created` is when it was saved).
    pub taken: u64,
    /// The program whose window it shows, and that program's version. Empty: not known, or no single window.
    pub app: String,
    pub version: String,
    /// The monitor's display scale (1.25 is 125%), 0 when not known.
    pub scale: f32,
    /// region, areas (several joined), window, screen, repeat or scroll.
    pub how: String,
}

/// What a capture brings along besides its pixels.
#[derive(Default)]
pub struct Captured {
    pub cursor: Option<(i32, i32)>,
    pub shot: Option<ShotInfo>,
    /// The capture it comes from (0: none), for the marks that arrive beside it.
    pub gen: u32,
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
    /// Edited or taken back from the Recycle bin: automatic clean-up leaves it.
    pub kept: bool,
    pub shot: Option<ShotInfo>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Meta {
    pub next: u32,
    pub evidence: bool,
    /// Shared with AI apps (mcp.rs). Off until the person turns it on, and always off for Evidence.
    pub ai: bool,
    /// Since when; 0: not known.
    pub ai_since: u64,
    pub created: u64,
    /// "Newest first" was the last order asked for: new pictures go to the front.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub newest: bool,
    pub items: Vec<Item>,
    /// Pictures that were in the list and are not in the folder any more, said once. Never written.
    #[serde(skip_deserializing, skip_serializing_if = "Vec::is_empty")]
    pub gone: Vec<String>,
}

impl Meta {
    /// Puts a new picture where new ones go.
    pub(crate) fn place(&mut self, it: Item) {
        let at = if self.newest { 0 } else { self.items.len() };
        self.items.insert(at, it);
    }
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
    pub ai: bool,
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

/// A JPEG of a picture, at a quality that keeps small text readable. (A JPEG has no see-through parts.)
pub fn to_jpeg(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let img = decode(bytes)?.into_rgb8();
    let mut out = vec![];
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 95).encode_image(&img).map_err(|e| e.to_string())?;
    Ok(out)
}

/// Whether this is a file that is already in the screenshots folder: "Save as" never writes over one of those, as its
/// collection (an Evidence one, too) would not know about it.
pub fn is_kept(app: &AppHandle, p: &Path) -> bool {
    kept_in(&root(app), p)
}

fn kept_in(root: &Path, p: &Path) -> bool {
    let Ok(r) = root.canonicalize() else { return false };
    match p.canonicalize() {
        Ok(p) => p.starts_with(r),
        /* not there: a capture number is never given to another picture, also when that capture is gone */
        Err(_) => p.file_name().is_some_and(|n| history::ss_num(&n.to_string_lossy()).is_some()) && p.parent().and_then(|d| d.canonicalize().ok()).is_some_and(|d| d.starts_with(r)),
    }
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
    hex_sha(bytes)
}

fn make_thumb(dir: &Path, file: &str) -> Result<(), String> {
    let img = decode(&std::fs::read(dir.join(file)).map_err(|e| e.to_string())?)?;
    let t = img.thumbnail(480, 480).to_rgb8();
    let td = sub_dir(dir, THUMBS, true)?;
    let tmp = td.join(format!(".{file}.jpg.tmp"));
    t.save_with_format(&tmp, image::ImageFormat::Jpeg).map_err(|e| e.to_string())?;
    /* the time of the picture itself: that is how a small one that is out of date is told */
    if let (Ok(at), Ok(f)) = (std::fs::metadata(dir.join(file)).and_then(|m| m.modified()), std::fs::File::options().write(true).open(&tmp)) {
        let _ = f.set_modified(at);
    }
    std::fs::rename(tmp, td.join(format!("{file}.jpg"))).map_err(|e| e.to_string())
}

/// Names SceneBrick keeps its own notes under, beside the pictures (`Incidents.scene`). A picture or drawing called that
/// would write over them, or take them along to the Recycle bin.
pub fn own_name(label: &str) -> bool {
    ["incidents", "tutorial"].iter().any(|n| label.trim().eq_ignore_ascii_case(n))
}

/// Writes a file so that a crash or a full disk never leaves half of it: a temporary file, then a rename.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let tmp = path.with_file_name(format!(".{name}.tmp"));
    /* on the disk before the rename: after a power cut the new name must never hold an empty file */
    let put = || -> std::io::Result<()> {
        use std::io::Write;
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, path)
    };
    put().map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

// ------------------------------------------------------------------ names

const RESERVED: [&str; 6] = ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"];

/// Windows device names (CON, COM1 … LPT9, also with an extension) can't be file names.
fn reserved(stem: &str) -> bool {
    let s = stem.split('.').next().unwrap_or("").trim().to_uppercase();
    RESERVED.contains(&s.as_str())
        || ((s.starts_with("COM") || s.starts_with("LPT")) && {
            /* a digit, or the superscript one to three Windows also takes */
            let mut tail = s[3..].chars();
            matches!((tail.next(), tail.next()), (Some('0'..='9' | '¹' | '²' | '³'), None))
        })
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
    /* the "_" goes before the first dot ("aux.log" is reserved too): a name made safe once stays as it is */
    let out = if reserved(&out) {
        let at = out.find('.').unwrap_or(out.len());
        format!("{}_{}", out[..at].trim_end(), &out[at..])
    } else {
        out
    };
    /* cut to 80, then no dot or space at the end again (Windows drops them, so the name would change) */
    let out: String = out.chars().take(80).collect();
    out.trim_end_matches(['.', ' ']).to_string()
}

/// A file name to offer when saving: the name and its extension are made safe separately, so a long name never loses
/// its extension and a reserved one (CON, NUL …) gets its "_" before the dot. An empty name becomes `fallback`.
pub fn clean_file_name(stem: &str, ext: &str, fallback: &str) -> String {
    let stem = clean_name(stem);
    let stem = if stem.is_empty() { fallback.to_string() } else { stem };
    let ext: String = ext.chars().filter(|c| c.is_ascii_alphanumeric()).take(10).collect();
    if ext.is_empty() { stem } else { format!("{stem}.{ext}") }
}

/// Where a save dialog said, with an ending when the person typed a name without one (not every system's dialog adds it).
pub fn ended(path: std::path::PathBuf, ext: &str) -> std::path::PathBuf {
    let has = path.extension().is_some_and(|e| !e.is_empty() && e.len() <= 9 && !e.to_string_lossy().contains(' '));
    if ext.is_empty() || has { return path; }
    let mut name = path.into_os_string();
    name.push(format!(".{ext}"));
    let to = std::path::PathBuf::from(name);
    /* the dialog asked about the name without the ending: a file that is there already is never written over unasked */
    if !to.exists() { return to; }
    let stem = to.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    (2..).map(|n| to.with_file_name(format!("{stem} {n}.{ext}"))).find(|p| !p.exists()).unwrap_or(to)
}

/// "Report.docx" into ("Report", "docx"); a name without a short extension is all name.
pub fn split_ext(name: &str) -> (&str, &str) {
    match name.rsplit_once('.') {
        Some((a, b)) if !a.trim().is_empty() && (1..=10).contains(&b.len()) && b.chars().all(|c| c.is_ascii_alphanumeric()) => (a, b),
        _ => (name, ""),
    }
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

/// A link (a symbolic link or a Windows junction): a subfolder like `.thumbs` that is one could send writes and deletes
/// anywhere on the PC, so it is never used. A folder kept by a cloud drive is marked in a similar way and is not a link:
/// `is_symlink` is true only for what stands for another place, junctions included.
pub(super) fn is_link(p: &Path) -> bool {
    std::fs::symlink_metadata(p).is_ok_and(|md| md.file_type().is_symlink())
}

/// One of the app's own subfolders (`.thumbs`, `.edits`, `.recycle`), made when `make` is set. Refused when it is a link.
pub(super) fn sub_dir(dir: &Path, name: &str, make: bool) -> Result<PathBuf, String> {
    let d = dir.join(name);
    if is_link(&d) {
        return Err(format!("{name} is a link to another folder, so it is not used."));
    }
    if make {
        std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
        if is_link(&d) {
            return Err(format!("{name} is a link to another folder, so it is not used."));
        }
    }
    Ok(d)
}

/// The name of a collection's folder: as given when there is one of that very name (made in Explorer it can hold double
/// spaces or be longer than ours), else cleaned.
fn folder_name(r: &Path, name: &str) -> String {
    let plain = !name.is_empty() && !name.starts_with('.') && !name.ends_with(['.', ' ']) && !reserved(name) && !name.chars().any(|c| c.is_control() || "<>:\"/\\|?*".contains(c));
    if plain && r.join(name).is_dir() { name.to_string() } else { clean_name(name) }
}

/// A collection's folder, made if it isn't there yet (for saving).
pub fn collection_dir(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let r = root(app);
    let n = folder_name(&r, name);
    if n.is_empty() {
        return Err("Give the collection a name.".into());
    }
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
    let r = root(app);
    let n = folder_name(&r, name);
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
        /* gone (a sync program, a clean-up by hand): the copy still knows the mode, the captions and the numbers */
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => match std::fs::read(dir.join(format!("{META}.bak"))) {
            Ok(b) => Meta { ai: false, ..serde_json::from_slice(&b).unwrap_or_default() },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Meta::default(),
            Err(e) => return Err(format!("Can't read this collection's list ({e}). Close other apps using it and try again.")),
        },
        Err(e) => return Err(format!("Can't read this collection's list ({e}). Close other apps using it and try again.")),
        Ok(bytes) => match serde_json::from_slice(&bytes) {
            Ok(m) => {
                note_good(&main, &bytes);
                m
            }
            Err(_) => {
                let _ = keep_damaged(&main, &bytes);
                let bak = std::fs::read(dir.join(format!("{META}.bak"))).ok().and_then(|b| serde_json::from_slice::<Meta>(&b).ok());
                let mut good = bak.ok_or("This collection's list is damaged and there is no good copy. A copy of it was kept beside it.")?;
                /* it is older: AI apps may have been let in then and not any more, so the person says it again */
                good.ai = false;
                good
            }
        },
    };
    /* the list may have come from elsewhere (a copied folder, a received file): an entry that could point outside the
       folder is dropped, and a label (it names a drawing's file) can't hold a path */
    m.items.retain(|i| check_file(&i.file).is_ok());
    for i in &mut m.items {
        i.label = safe_label(&i.label, &i.file);
    }
    /* the history decides what is an original and which numbers were used, whatever the list file says */
    let hist = history::replay(&history::history_text(dir));
    /* pictures dropped into the folder by hand show up too, after the known ones (number 0: not made here) */
    let mut on_disk = std::collections::HashSet::new();
    if let Ok(rd) = std::fs::read_dir(dir) {
        let known: std::collections::HashSet<String> = m.items.iter().map(|i| i.file.to_ascii_lowercase()).collect();
        let all: Vec<String> = rd.flatten().filter_map(|e| e.file_name().into_string().ok()).filter(|f| !f.starts_with('.') && is_picture(f)).collect();
        on_disk.extend(all.iter().map(|f| f.to_ascii_lowercase()));
        let mut extra: Vec<String> = all.into_iter().filter(|f| !known.contains(&f.to_ascii_lowercase())).collect();
        extra.sort();
        for f in extra {
            let label = f.rsplit_once('.').map(|(a, _)| a.to_string()).unwrap_or(f.clone());
            let created = std::fs::metadata(dir.join(&f))
                .and_then(|md| md.modified())
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            /* a picture the history knows (its list entry was lost) gets its number and SHA-256 back */
            let (num, sha256, renamed) = match hist.files.get(&f.to_lowercase()) {
                Some(r) => (r.num, r.sha.clone(), r.num == 0 || !label.eq_ignore_ascii_case(&format!("ss{}", r.num))),
                None => (0, String::new(), true),
            };
            m.items.push(Item { file: f, label, num, sha256, renamed, created, ..Default::default() });
        }
    }
    for i in &mut m.items {
        if let Some(r) = hist.files.get(&i.file.to_lowercase()) {
            if r.original {
                i.protected = true;
                i.edited = false;
                i.made = false;
            }
            if i.sha256.is_empty() {
                i.sha256 = r.sha.clone();
            }
        }
    }
    /* the next number is past every number listed, in this collection's part of the Recycle bin and in the history,
       and never wraps round to a used one */
    let binned = dir.parent().and_then(|r| recycle::recycle_index(r).ok()).unwrap_or_default();
    let name = dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let top = m
        .items
        .iter()
        .map(|i| i.num)
        .chain(binned.iter().filter(|b| b.collection.eq_ignore_ascii_case(&name) || clean_name(&b.collection).eq_ignore_ascii_case(&name)).map(|b| b.item.num))
        .chain([hist.top])
        .max()
        .unwrap_or(0)
        .saturating_add(1);
    if m.next < top {
        m.next = top;
    }
    /* a file gone from the folder: a plain picture leaves the list, an Evidence original stays listed as missing */
    m.items.retain_mut(|i| {
        /* asked of the disk one by one only when the folder's own list does not have it: thousands of pictures */
        let there = on_disk.contains(&i.file.to_ascii_lowercase()) || dir.join(&i.file).exists();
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
        Ok(old) if known_good(&main, &old) || serde_json::from_slice::<Meta>(&old).is_ok() => {
            let _ = write_atomic(&dir.join(format!("{META}.bak")), &old);
        }
        _ => {}
    }
    write_atomic(&main, &new)?;
    note_good(&main, &new);
    Ok(())
}

/// The list read or written last, by a fingerprint: it is not read a second time only to see that it is whole.
static GOOD: Mutex<Option<(PathBuf, u64)>> = Mutex::new(None);

fn print_of(b: &[u8]) -> u64 {
    use std::hash::{DefaultHasher, Hasher};
    let mut h = DefaultHasher::new();
    h.write(b);
    h.finish()
}

fn note_good(p: &Path, b: &[u8]) {
    *GOOD.lock().unwrap_or_else(|e| e.into_inner()) = Some((p.to_path_buf(), print_of(b)));
}

fn known_good(p: &Path, b: &[u8]) -> bool {
    GOOD.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|(q, n)| q == p && *n == print_of(b))
}

/// The list's backup made the same as the list, when the one before must not be readable any more.
fn backup_now(dir: &Path, m: &Meta) {
    let bak = dir.join(format!("{META}.bak"));
    let put = serde_json::to_vec_pretty(m).map_err(|e| e.to_string()).and_then(|b| write_atomic(&bak, &b));
    if put.is_err() {
        let _ = std::fs::remove_file(&bak);
    }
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
    let old = history::history_text(dir);
    let prev = old.lines().rev().find(|l| !l.trim().is_empty()).map(|l| hex_sha(l.as_bytes())).unwrap_or_default();
    let line = serde_json::json!({ "at": now_ms(), "action": action, "file": file, "sha256": sha, "before": before, "prev": prev });
    /* a last line cut short by a power cut has no end: the new one must not be glued onto it */
    let line = format!("{}{line}\n", if old.is_empty() || old.ends_with('\n') { "" } else { "\n" });
    let fail = |e: std::io::Error| format!("The Evidence history can't be written ({e}), so nothing was changed.");
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&path).map_err(fail)?;
    let was = f.metadata().map_err(fail)?.len();
    /* the whole line in one write, and taken back when it did not all get there (a full disk) */
    f.write_all(line.as_bytes()).and_then(|_| f.sync_all()).map_err(|e| {
        if let Ok(g) = std::fs::OpenOptions::new().write(true).open(&path) {
            let _ = g.set_len(was);
        }
        fail(e)
    })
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
        let plain = super::Meta { next: 2, evidence: false, ai: false, ai_since: 0, created: 1, newest: false, gone: vec![], items: vec![] };
        let evidence = super::Meta { evidence: true, ..plain.clone() };
        assert!(super::items::may_overwrite(&plain, &it(false, false)));
        assert!(!super::items::may_overwrite(&plain, &it(true, false)));
        assert!(!super::items::may_overwrite(&evidence, &it(false, false)));
        assert!(super::items::may_overwrite(&evidence, &it(false, true)));
        assert!(!super::items::may_overwrite(&evidence, &it(true, true)));
        let with = |m: &super::Meta, i| super::Meta { items: vec![i], ..m.clone() };
        assert_eq!(super::recycle::auto_clean(&with(&plain, it(false, false)), 10, ""), ["ss1.png"]);
        assert!(super::recycle::auto_clean(&with(&plain, it(false, false)), 10, "{\"file\":\"ss1.png\"}").is_empty(), "an incident shows it");
        assert_eq!(super::recycle::auto_clean(&with(&plain, it(false, false)), 10, "\"ss11.png\""), ["ss1.png"]);
        assert!(super::recycle::auto_clean(&with(&plain, super::Item { kept: true, ..it(false, false) }), 10, "").is_empty());
        assert!(super::recycle::auto_clean(&with(&plain, super::Item { caption: "why".into(), ..it(false, false) }), 10, "").is_empty());
        assert!(super::recycle::auto_clean(&with(&plain, it(false, false)), 0, "").is_empty());
        assert!(super::recycle::auto_clean(&with(&plain, it(true, false)), 10, "").is_empty());
        assert!(super::recycle::auto_clean(&with(&evidence, it(false, false)), 10, "").is_empty());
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
    fn batch_never_writes_over_a_file() {
        let d = std::env::temp_dir().join(format!("sb-free-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        assert_eq!(crate::studio::free_name(&d, "a.jpg"), d.join("a.jpg"));
        std::fs::write(d.join("a.jpg"), b"x").unwrap();
        std::fs::write(d.join("a (2).jpg"), b"x").unwrap();
        assert_eq!(crate::studio::free_name(&d, "a.jpg"), d.join("a (3).jpg"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn batch_names_stay_in_the_folder() {
        let d = std::env::temp_dir().join(format!("sb-name-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        for raw in ["..\\..\\x.png", "../../x.png", "C:\\Windows\\x.png", "CON.png", " .png"] {
            let (stem, ext) = split_ext(raw);
            let p = crate::studio::free_name(&d, &clean_file_name(stem, ext, "picture"));
            assert_eq!(p.parent(), Some(d.as_path()), "{raw} left the folder: {p:?}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn folder_steps_only_from_a_picture() {
        let d = std::env::temp_dir().join(format!("sb-sib-{}", now_ms()));
        std::fs::create_dir_all(d.join("in")).unwrap();
        std::fs::write(d.join("in").join("a.png"), b"x").unwrap();
        let folder = d.join("in").to_string_lossy().to_string();
        crate::studio::allow(std::slice::from_ref(&folder));
        assert!(crate::studio::start_siblings(folder).is_err());
        let pic = d.join("in").join("a.png").to_string_lossy().to_string();
        assert!(crate::studio::start_siblings(pic.clone()).is_err(), "not opened yet");
        crate::studio::allow(std::slice::from_ref(&pic));
        crate::studio::allow(std::slice::from_ref(&pic));
        assert_eq!(crate::studio::start_siblings(pic.clone()).unwrap(), vec![pic]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn folder_order_counts_numbers_as_numbers() {
        let mut v = vec!["shot 10.png", "Shot 2.png", "shot 1.png", "a.png", "shot 02b.png"].into_iter().map(|s| s.to_lowercase()).collect::<Vec<_>>();
        v.sort_by(|a, b| crate::studio::natural(a, b));
        assert_eq!(v, ["a.png", "shot 1.png", "shot 2.png", "shot 02b.png", "shot 10.png"]);
    }

    #[test]
    fn reorder_keeps_unlisted_pictures_in_place() {
        let mut items: Vec<super::Item> = ["a", "gone", "b", "c"].iter().map(|f| super::Item { file: f.to_string(), ..Default::default() }).collect();
        super::items::reorder_items(&mut items, &["c".into(), "a".into(), "b".into()]);
        let order: Vec<&str> = items.iter().map(|i| i.file.as_str()).collect();
        assert_eq!(order, ["c", "gone", "a", "b"]);
    }
    #[test]
    fn a_history_line_reads_the_same_however_it_was_written() {
        let read = |l: &str| { let h = history::replay(l); (h.lines, h.top, h.files.get("ss7.png").map(|r| (r.sha.clone(), r.original))) };
        let whole = Some(("abc".to_string(), true));
        assert_eq!(read(r#"{"at":1,"action":"taken","file":"ss7.png","sha256":"abc","before":"","prev":"x"}"#), (1, 7, whole.clone()));
        /* letters written as codes, a word twice (the last counts), something that is no text, a list, half a line */
        assert_eq!(read(r#"  {"action":"t\u0061ken","file":"ss7.png","sha256":"abc"}"#), (1, 7, whole.clone()));
        assert_eq!(read(r#"{"action":"deleted","action":"taken","file":"ss7.png","sha256":"abc"}"#), (1, 7, whole.clone()));
        assert_eq!(read(r#"{"action":"taken","file":"ss7.png","sha256":"abc","before":5}"#), (1, 7, whole));
        assert_eq!(read(r#"["taken","ss7.png","abc",""]"#), (1, 0, None));
        assert_eq!(read(r#"{"action":"taken","file":"ss7"#), (0, 0, None));
    }

    /// The list read a second time only when it is not the one this program read or wrote last.
    #[test]
    fn a_list_changed_by_another_program_is_looked_at_again() {
        let d = std::env::temp_dir().join(format!("sb-good-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        let mut m = Meta { next: 3, created: 1, ..Default::default() };
        write_meta(&d, &m).unwrap();
        m.next = 4;
        write_meta(&d, &m).unwrap();
        let bak = d.join(format!("{META}.bak"));
        let kept = std::fs::read(&bak).unwrap();
        std::fs::write(d.join(META), b"{ damaged").unwrap();
        m.next = 5;
        write_meta(&d, &m).unwrap();
        assert_eq!(std::fs::read(&bak).unwrap(), kept, "a damaged list never becomes the good copy");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// By hand: `cargo test --release how_long_a_save_takes -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn how_long_a_save_takes() {
        for n in [100u32, 1000, 5000] {
            let d = std::env::temp_dir().join(format!("sb-time-{n}-{}", now_ms()));
            std::fs::create_dir_all(&d).unwrap();
            let mut m = Meta { next: n + 1, created: 1, ..Default::default() };
            let mut text = String::new();
            for k in 1..=n {
                let (file, sha) = (format!("ss{k}.png"), format!("{k:064x}"));
                std::fs::write(d.join(&file), b"x").unwrap();
                text += &format!("{}\n", serde_json::json!({ "at": k, "action": "taken", "file": file, "sha256": sha, "before": "", "prev": sha }));
                m.items.push(Item { file, label: format!("ss{k}"), num: k, sha256: sha, w: 1920, h: 1080, caption: "Port 1/1/2 down".into(), ..Default::default() });
            }
            std::fs::write(d.join(HISTORY), text).unwrap();
            write_meta(&d, &m).unwrap();
            let mut took = vec![];
            for k in 0..9 {
                let t = std::time::Instant::now();
                let mut m = read_meta(&d).unwrap();
                let read = t.elapsed();
                m.items[0].caption = format!("{k}");
                write_meta(&d, &m).unwrap();
                took.push((t.elapsed(), read));
            }
            took.sort();
            println!("{n}: {:?}, of it reading {:?}", took[4].0, took[4].1);
            let _ = std::fs::remove_dir_all(&d);
        }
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
        log(&d, true, "taken", "ss2.png", "ccc", "").unwrap();
        log(&d, true, "renamed", "Login.png", "zzz", "ss2.png").unwrap();
        log(&d, true, "edited copy updated", "ss1.png", "ddd", "aaa").unwrap();
        let h = history::replay(&std::fs::read_to_string(d.join(HISTORY)).unwrap());
        /* "edited copy of" carries the copy's hash; a rename keeps the hash the file had; an original never takes a new one */
        assert_eq!(h.files["ss1.png"].sha, "aaa");
        assert_eq!((h.files["login.png"].sha.as_str(), h.files["login.png"].num, h.files["login.png"].original), ("ccc", 2, true));
        assert!(!h.files.contains_key("ss2.png") && h.top == 2);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_reserved_name_is_made_safe_once() {
        for (n, want) in [("aux.case 12", "aux_.case 12"), ("com1.log", "com1_.log"), ("CON", "CON_"), ("con .v1", "con_.v1"), ("Case 1.5", "Case 1.5")] {
            assert_eq!(clean_name(n), want);
            assert_eq!(clean_name(want), want);
        }
    }

    #[test]
    fn a_small_picture_is_made_again_for_a_replaced_file() {
        let d = std::env::temp_dir().join(format!("sb-thumb-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        let put = |v: u8, secs: u64| {
            std::fs::write(d.join("ss1.png"), png(v)).unwrap();
            /* also one copied in with an older date than the small picture */
            let f = std::fs::File::options().write(true).open(d.join("ss1.png")).unwrap();
            f.set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(secs)).unwrap();
            items::thumb_if_missing(&d, "ss1.png");
            std::fs::read(d.join(THUMBS).join("ss1.png.jpg"))
        };
        let one = put(10, 2_000_000).unwrap();
        assert_eq!(put(10, 2_000_000).unwrap(), one);
        assert_ne!(put(200, 1_000_000).unwrap(), one);
        std::fs::write(d.join("ss1.png"), b"junk").unwrap();
        items::thumb_if_missing(&d, "ss1.png");
        assert!(!d.join(THUMBS).join("ss1.png.jpg").exists(), "a damaged file keeps no old picture");
        let _ = std::fs::remove_dir_all(&d);
    }

    /* ---------- Evidence and Verify: the list file can be edited by hand, the history decides ---------- */

    fn png(v: u8) -> Vec<u8> {
        let mut out = vec![];
        image::RgbaImage::from_pixel(4, 4, image::Rgba([v, v, v, 255])).write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png).unwrap();
        out
    }
    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("sb-ev-{tag}-{}", now_ms()));
        std::fs::create_dir_all(d.join("c")).unwrap();
        d
    }
    /* save_png_locked without the AppHandle, in an Evidence collection */
    fn cap(dir: &Path, png: &[u8]) -> Item {
        let mut m = read_meta(dir).unwrap();
        if m.created == 0 {
            m.created = now_ms();
            m.evidence = true;
        }
        let (w, h) = dims(png).unwrap();
        let mut num = m.next.max(1);
        let file = loop {
            let f = format!("ss{num}.png");
            if !dir.join(&f).exists() {
                break f;
            }
            num += 1;
        };
        let item = Item { file: file.clone(), label: format!("ss{num}"), num, created: now_ms(), sha256: sha(png), w, h, protected: m.evidence, ..Default::default() };
        write_logged(&dir.join(&file), png, || log(dir, m.evidence, "taken", &item.file, &item.sha256, "")).unwrap();
        m.next = num.saturating_add(1);
        m.items.push(item.clone());
        write_meta(dir, &m).unwrap();
        item
    }
    /* lib_rename's move and line */
    fn rename(dir: &Path, file: &str, label: &str) {
        let mut m = read_meta(dir).unwrap();
        let ev = m.evidence;
        let it = m.items.iter_mut().find(|i| i.file == file).unwrap();
        let new_file = format!("{label}.png");
        std::fs::rename(dir.join(&it.file), dir.join(&new_file)).unwrap();
        it.file = new_file;
        it.label = label.into();
        let out = it.clone();
        log(dir, ev || out.protected, "renamed", &out.file, &out.sha256, file).unwrap();
        write_meta(dir, &m).unwrap();
    }
    fn del(root: &Path, dir: &Path, file: &str) {
        let mut m = read_meta(dir).unwrap();
        let mut idx = recycle::recycle_index(root).unwrap();
        recycle::recycle_one(root, dir, "c", &mut m, &mut idx, file).unwrap();
        write_meta(dir, &m).unwrap();
    }
    fn edit_list(dir: &Path, f: impl FnOnce(&mut serde_json::Value)) {
        let mut j: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.join(META)).unwrap()).unwrap();
        f(&mut j);
        std::fs::write(dir.join(META), serde_json::to_vec_pretty(&j).unwrap()).unwrap();
    }
    fn clean(v: &items::Verify) -> bool {
        v.changed.is_empty() && v.missing.is_empty() && v.unrecorded.is_empty() && v.broken_at == 0
    }

    #[test]
    fn a_hand_edited_list_does_not_hide_a_changed_original() {
        let r = tmp("list");
        let d = r.join("c");
        cap(&d, &png(1));
        cap(&d, &png(2));
        assert!(clean(&items::verify_dir(&d).unwrap()));
        std::fs::write(d.join("ss1.png"), png(99)).unwrap();
        assert_eq!(items::verify_dir(&d).unwrap().changed, ["ss1.png"]);
        edit_list(&d, |j| j["items"][0]["sha256"] = "".into());
        assert_eq!(items::verify_dir(&d).unwrap().changed, ["ss1.png"]);
        edit_list(&d, |j| {
            j["evidence"] = false.into();
            j["items"][0]["protected"] = false.into();
            j["items"][0]["sha256"] = sha(&png(99)).into();
        });
        assert_eq!(items::verify_dir(&d).unwrap().changed, ["ss1.png"]);
        /* and the list says it is an original again, so nothing in the app writes over it */
        let m = read_meta(&d).unwrap();
        assert!(m.items[0].protected);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn a_damaged_or_deleted_history_fails_verify() {
        let r = tmp("hist");
        let d = r.join("c");
        cap(&d, &png(1));
        cap(&d, &png(2));
        let p = d.join(HISTORY);
        let mut b = std::fs::read(&p).unwrap();
        b.push(0xFF);
        std::fs::write(&p, &b).unwrap();
        std::fs::write(d.join("ss1.png"), png(99)).unwrap();
        edit_list(&d, |j| j["items"][0]["sha256"] = sha(&png(99)).into());
        let v = items::verify_dir(&d).unwrap();
        assert!(v.unreadable == 1 && v.broken_at == 3 && v.changed == ["ss1.png"]);
        std::fs::remove_file(&p).unwrap();
        let v = items::verify_dir(&d).unwrap();
        assert!(v.broken_at == 1 && v.unrecorded.len() == 2, "{:?}", v.unrecorded);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn a_deleted_original_is_told_until_it_is_restored() {
        let mk = |a: &str, sha: &str| format!(r#"{{"action":"{a}","file":"ss1.png","sha256":"{sha}"}}"#);
        let names = |t: &str| history::replay(t).deleted.iter().map(|r| r.file.clone()).collect::<Vec<_>>();
        let gone = format!("{}\n{}", mk("taken", "abc"), mk("deleted", "abc"));
        assert_eq!(names(&gone), ["ss1.png"]);
        assert_eq!(names(&format!("{gone}\n{}", mk("deleted for good", "abc"))), ["ss1.png"]);
        assert!(names(&format!("{gone}\n{}", mk("restored", "abc"))).is_empty());
        /* a copy someone edited is no original */
        assert!(names(&format!("{}\n{}", mk("edited copy", "abc"), mk("deleted", "abc"))).is_empty());
    }

    #[test]
    fn removing_prev_breaks_the_chain() {
        let r = tmp("prev");
        let d = r.join("c");
        for v in 1..=3 {
            cap(&d, &png(v));
        }
        let text = std::fs::read_to_string(d.join(HISTORY)).unwrap();
        let out: String = text
            .lines()
            .enumerate()
            .map(|(i, l)| {
                let mut j: serde_json::Value = serde_json::from_str(l).unwrap();
                if i >= 1 {
                    j.as_object_mut().unwrap().remove("prev");
                }
                format!("{j}\n")
            })
            .collect();
        std::fs::write(d.join(HISTORY), out).unwrap();
        assert_eq!(items::verify_dir(&d).unwrap().broken_at, 2);
        /* lines from before the chain existed (none has prev) are still fine */
        assert_eq!(items::check_chain("{\"action\":\"taken\"}\n{\"action\":\"taken\"}\n").0, 0);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn cutting_the_last_lines_is_noticed() {
        let r = tmp("trunc");
        let d = r.join("c");
        cap(&d, &png(1));
        cap(&d, &png(2));
        let text = std::fs::read_to_string(d.join(HISTORY)).unwrap();
        std::fs::write(d.join(HISTORY), format!("{}\n", text.lines().next().unwrap())).unwrap();
        std::fs::write(d.join("ss2.png"), png(99)).unwrap();
        edit_list(&d, |j| j["items"][1]["sha256"] = sha(&png(99)).into());
        assert_eq!(items::verify_dir(&d).unwrap().unrecorded, ["ss2.png"]);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn a_name_used_twice_is_checked_against_its_latest_hash() {
        let r = tmp("swap");
        let d = r.join("c");
        cap(&d, &png(1));
        cap(&d, &png(2));
        rename(&d, "ss1.png", "Login");
        del(&r, &d, "Login.png");
        rename(&d, "ss2.png", "Login");
        assert!(clean(&items::verify_dir(&d).unwrap()));
        std::fs::write(d.join("Login.png"), png(1)).unwrap();
        edit_list(&d, |j| {
            let it = j["items"].as_array_mut().unwrap().iter_mut().find(|i| i["file"] == "Login.png").unwrap();
            it["sha256"] = sha(&png(1)).into();
        });
        assert_eq!(items::verify_dir(&d).unwrap().changed, ["Login.png"]);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn an_original_renamed_with_evidence_off_keeps_its_line() {
        let r = tmp("off");
        let d = r.join("c");
        cap(&d, &png(1));
        log(&d, true, "Evidence turned off", "", "", "").unwrap();
        edit_list(&d, |j| j["evidence"] = false.into());
        rename(&d, "ss1.png", "Login");
        assert!(std::fs::read_to_string(d.join(HISTORY)).unwrap().contains("renamed"));
        std::fs::write(d.join("Login.png"), png(99)).unwrap();
        edit_list(&d, |j| j["items"][0]["sha256"] = sha(&png(99)).into());
        assert_eq!(items::verify_dir(&d).unwrap().changed, ["Login.png"]);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn a_picture_that_cant_be_deleted_for_good_is_still_there() {
        let r = tmp("purge");
        let bin = r.join(RECYCLE);
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("1-1"), b"x").unwrap();
        assert!(recycle::purge_files(&r, "1-1", || Err("no history".into())).is_err());
        assert!(bin.join("1-1").exists(), "no history line, no delete");
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            /* open in another program that lets nobody else at it */
            let held = std::fs::OpenOptions::new().read(true).share_mode(0).open(bin.join("1-1")).unwrap();
            assert!(recycle::purge_files(&r, "1-1", || Ok(())).is_err());
            drop(held);
        }
        assert!(bin.join("1-1").exists());
        recycle::purge_files(&r, "1-1", || Ok(())).unwrap();
        assert_eq!(std::fs::read_dir(&bin).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn numbers_are_not_reused_after_the_list_falls_back_or_is_edited() {
        let r = tmp("num");
        let d = r.join("c");
        for v in 1..=6 {
            cap(&d, &png(v));
        }
        /* the list is damaged right after ss6: the .bak from before it is used */
        let bak = d.join(format!("{META}.bak"));
        let mut old: serde_json::Value = serde_json::from_slice(&std::fs::read(&bak).unwrap()).unwrap();
        old["ai"] = true.into();
        std::fs::write(&bak, old.to_string()).unwrap();
        std::fs::write(d.join(META), b"{ broken").unwrap();
        let m = read_meta(&d).unwrap();
        assert!(!m.ai, "sharing with AI apps does not come back with an older list");
        let s6 = m.items.iter().find(|i| i.file == "ss6.png").unwrap();
        assert_eq!((s6.num, s6.sha256.clone(), s6.protected), (6, sha(&png(6)), true));
        assert_eq!(m.next, 7);
        write_meta(&d, &m).unwrap();
        del(&r, &d, "ss6.png");
        assert_eq!(cap(&d, &png(7)).file, "ss7.png");
        del(&r, &d, "ss2.png");
        for next in [0, 1] {
            edit_list(&d, |j| j["next"] = next.into());
            let it = cap(&d, &png(9));
            assert!(it.num > 7, "{}", it.file);
        }
        /* the Recycle bin counts too, with no history at all */
        let r2 = tmp("num2");
        let d2 = r2.join("c");
        let m = Meta { next: 1, evidence: false, ai: false, ai_since: 0, created: 1, newest: false, gone: vec![], items: vec![] };
        write_meta(&d2, &m).unwrap();
        let idx = vec![Recycled { id: "x".into(), collection: "c".into(), item: Item { file: "ss40.png".into(), num: 40, ..Default::default() }, deleted: 1, evidence: false }];
        std::fs::create_dir_all(r2.join(RECYCLE)).unwrap();
        std::fs::write(r2.join(RECYCLE).join("index.json"), serde_json::to_vec(&idx).unwrap()).unwrap();
        assert_eq!(read_meta(&d2).unwrap().next, 41);
        let _ = std::fs::remove_dir_all(&r);
        let _ = std::fs::remove_dir_all(&r2);
    }

    #[test]
    fn a_hand_set_edited_flag_does_not_free_an_original() {
        let r = tmp("edflag");
        let d = r.join("c");
        cap(&d, &png(1));
        edit_list(&d, |j| {
            j["items"][0]["edited"] = true.into();
            j["items"][0]["protected"] = false.into();
        });
        let m = read_meta(&d).unwrap();
        assert!(m.items[0].protected && !items::may_overwrite(&m, &m.items[0]));
        /* even a line saying it was updated does not make the new bytes right */
        let new = png(50);
        log(&d, true, "edited copy updated", "ss1.png", &sha(&new), &sha(&png(1))).unwrap();
        std::fs::write(d.join("ss1.png"), &new).unwrap();
        assert_eq!(items::verify_dir(&d).unwrap().changed, ["ss1.png"]);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn capture_names_ignore_capitals() {
        assert!(items::capture_number("SS3") && items::capture_number("Ss3") && !items::capture_number("S3"));
        assert!(items::named_number("SS3", false, 1).is_err());
        assert_eq!(items::named_number("SS7", true, 3), Ok(("ss7".into(), 7)));
    }

    #[test]
    fn a_deleted_original_is_listed_in_the_bin_and_comes_back_with_its_line() {
        let r = tmp("bin");
        let d = r.join("c");
        cap(&d, &png(1));
        del(&r, &d, "ss1.png");
        let idx = recycle::recycle_index(&r).unwrap();
        assert_eq!(idx.len(), 1);
        assert!(r.join(RECYCLE).join(&idx[0].id).exists());
        let h = history::replay(&std::fs::read_to_string(d.join(HISTORY)).unwrap());
        assert!(h.files.is_empty());
        assert!(clean(&items::verify_dir(&d).unwrap()));
        let _ = std::fs::remove_dir_all(&r);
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
        assert_eq!(clean_name("nul.backup"), "nul_.backup");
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
        let m = Meta { next: 4, evidence: true, ai: false, ai_since: 0, created: 1, newest: false, gone: vec![], items: vec![] };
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

    /* a power cut in the middle of a line: the next one starts on its own, and only the torn one is lost */
    #[test]
    fn a_torn_history_line_does_not_swallow_the_next() {
        let d = tmp("torn").join("c");
        log(&d, true, "taken", "ss1.png", "aaa", "").unwrap();
        let mut t = std::fs::read_to_string(d.join(HISTORY)).unwrap();
        t.push_str("{\"at\":5,\"act");
        std::fs::write(d.join(HISTORY), t).unwrap();
        log(&d, true, "taken", "ss2.png", "bbb", "").unwrap();
        let h = history::replay(&std::fs::read_to_string(d.join(HISTORY)).unwrap());
        assert!(h.files.contains_key("ss1.png") && h.files.contains_key("ss2.png"));
        let _ = std::fs::remove_dir_all(d.parent().unwrap());
    }

    #[test]
    fn text_read_from_a_picture_that_changed_meanwhile_is_not_kept() {
        let it = |f: &str, s: &str| Item { file: f.into(), sha256: s.into(), ..Default::default() };
        let mut items = vec![it("a.png", "1"), it("b.png", "new"), it("c.png", "3")];
        let read = |f: &str, s: &str| serde_json::from_value(serde_json::json!({ "file": f, "sha": s, "text": f })).unwrap();
        let kept = put_texts(&mut items, vec![read("a.png", "1"), read("b.png", "old"), read("gone.png", "9")]);
        assert_eq!(kept, ["a.png"]);
        assert_eq!(items.iter().map(|i| i.text.is_some()).collect::<Vec<_>>(), [true, false, false]);
    }

    #[test]
    fn a_new_drawing_never_lands_on_one_that_is_there() {
        let r = tmp("newname");
        let d = r.join("c");
        let m = Meta { items: vec![Item { file: "Network Map.png".into(), label: "Network Map".into(), made: true, ..Default::default() }], ..Default::default() };
        for n in ["Network Map", "network  map", "Network:Map", " Network/Map. "] {
            assert!(items::new_label(&d, &m, n, false).is_err(), "{n}");
        }
        assert_eq!(items::new_label(&d, &m, "Network:Map", true), Ok("Network Map 2".into()));
        assert_eq!(items::new_label(&d, &m, "Office: floor 2", false), Ok("Office floor 2".into()));
        /* an editable file whose picture was never made is somebody's work too */
        std::fs::write(d.join("Plan.scene"), b"{}").unwrap();
        assert!(items::new_label(&d, &m, "Plan", false).is_err());
        for n in ["Incidents", "tutorial", "ss7", "", "::"] {
            assert!(items::new_label(&d, &m, n, true).is_err(), "{n}");
        }
        let long = items::new_label(&d, &m, &"x".repeat(200), false).unwrap();
        assert_eq!(long.len(), 80);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn save_as_never_lands_on_a_picture_in_the_folder() {
        let r = tmp("saveas");
        std::fs::write(r.join("c").join("ss1.png"), b"original").unwrap();
        assert!(kept_in(&r, &r.join("c").join("ss1.png")));
        assert!(kept_in(&r, &r.join("c").join("..").join("c").join("ss1.png")));
        assert!(!kept_in(&r, &r.join("c").join("new.png")));
        assert!(!kept_in(&r.join("c"), &r.join("other.png")));
        assert!(kept_in(&r, &r.join("c").join("ss3.png")), "a number is never reused");
        assert!(!kept_in(&r.join("c"), &r.join("ss3.png")), "outside the folder any name will do");
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn evidence_stays_on_when_the_first_capture_comes() {
        let mut m = Meta { evidence: true, ..Default::default() };
        items::begin(&mut m, false);
        assert!(m.evidence && m.created > 0);
        let mut m = Meta::default();
        items::begin(&mut m, true);
        assert!(m.evidence);
        m.evidence = false;
        items::begin(&mut m, true);
        assert!(!m.evidence, "only the first time");
    }

    #[test]
    fn a_missing_picture_keeps_its_name_and_only_drawings_own_a_scene() {
        let it = |file: &str, label: &str, made| Item { file: file.into(), label: label.into(), made, ..Default::default() };
        let m = Meta { items: vec![Item { missing: true, ..it("Login.png", "Login", false) }, it("ss2.png", "ss2", false)], ..Default::default() };
        assert!(items::name_held(&m, "ss2.png", "login.png"));
        assert!(!items::name_held(&m, "Login.png", "login.png"), "its own name in other capitals");
        assert!(!items::name_held(&m, "ss2.png", "Other.png"));
        assert!(items::owns_scene(Path::new("/none"), &it("Map.png", "Map", true)));
        assert!(!items::owns_scene(Path::new("/none"), &it("Map.jpg", "Map", false)));
        assert!(!items::owns_scene(Path::new("/none"), &it("Incidents.png", "Incidents", true)));
    }

    #[test]
    fn notes_never_take_the_place_of_a_drawing_or_a_damaged_file() {
        let r = tmp("make-way");
        let d = r.join("c");
        let drawing = r#"{"app":"SceneBrick","kind":"drawing","v":1}"#;
        std::fs::write(d.join("Incidents.png"), b"x").unwrap();
        std::fs::write(d.join("Incidents.scene"), drawing).unwrap();
        let m = Meta { next: 1, items: vec![Item { file: "Incidents.png".into(), label: "Incidents".into(), made: true, ..Default::default() }], ..Default::default() };
        write_meta(&d, &m).unwrap();
        items::make_way(&d, "Incidents").unwrap();
        assert_eq!(read_meta(&d).unwrap().items[0].label, "Incidents drawing");
        assert_eq!(std::fs::read_to_string(d.join("Incidents drawing.scene")).unwrap(), drawing);
        assert!(d.join("Incidents drawing.png").exists() && !d.join("Incidents.scene").exists());
        /* notes stay, half a file is kept beside */
        let kept = || std::fs::read_dir(&d).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("Incidents.scene.bad-")).count();
        std::fs::write(d.join("Incidents.scene"), r#"{"kind":"incidents","list":[]}"#).unwrap();
        items::make_way(&d, "Incidents").unwrap();
        assert_eq!(kept(), 0);
        std::fs::write(d.join("Incidents.scene"), r#"{"kind":"incidents","li"#).unwrap();
        items::make_way(&d, "Incidents").unwrap();
        assert_eq!(kept(), 1);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn a_list_that_is_gone_comes_back_from_its_copy() {
        let r = tmp("gone-list");
        let d = r.join("c");
        std::fs::write(d.join("ss1.png"), b"x").unwrap();
        let m = Meta { next: 2, evidence: true, ai: true, items: vec![Item { file: "ss1.png".into(), num: 1, caption: "why".into(), ..Default::default() }], ..Default::default() };
        write_meta(&d, &m).unwrap();
        backup_now(&d, &m);
        std::fs::remove_file(d.join(META)).unwrap();
        let got = read_meta(&d).unwrap();
        assert!(got.evidence && !got.ai && got.items[0].caption == "why");
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn a_folder_made_in_explorer_is_found_by_its_very_name() {
        let r = tmp("own-name");
        std::fs::create_dir_all(r.join("Site  A")).unwrap();
        assert_eq!(folder_name(&r, "Site  A"), "Site  A");
        for (n, is) in [("Site  B", "Site B"), ("../c", "c"), ("..", ""), (".hidden", "hidden"), ("c", "c"), ("", "")] {
            assert_eq!(folder_name(&r, n), is);
        }
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn clean_up_leaves_what_any_collection_still_shows() {
        let r = tmp("used");
        let d = r.join("c");
        std::fs::create_dir_all(r.join("other")).unwrap();
        std::fs::create_dir_all(d.join(".drafts")).unwrap();
        std::fs::write(r.join("other/Story.scene"), r#"{"scenes":[{"ref":{"collection":"c","file":"ss1.png"}}]}"#).unwrap();
        std::fs::write(r.join("other/Incidents.scene"), r#"{"list":[{"shots":[{"file":"ss2.png"}]}]}"#).unwrap();
        std::fs::write(d.join(".drafts/a1.json"), r#"{"shots":[{"file":"ss3.png"}]}"#).unwrap();
        let mut old: Vec<String> = ["ss1.png", "ss2.png", "ss3.png", "ss4.png"].map(String::from).to_vec();
        recycle::unused(&r, &d, "c", &mut old);
        assert_eq!(old, ["ss2.png", "ss4.png"], "ss2 is the other collection's own");
        /* written long after it was taken: edited, whoever noted that */
        std::fs::write(d.join("ss2.png"), b"x").unwrap();
        let m = |created| Meta { items: vec![Item { file: "ss2.png".into(), created, ..Default::default() }], ..Default::default() };
        assert!(recycle::changed_later(&d, &m(1000), "ss2.png") && !recycle::changed_later(&d, &m(now_ms()), "ss2.png"));
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn every_command_can_be_called_by_the_page_it_is_for() {
        let main = include_str!("../main.rs");
        let list = &main[main.find("generate_handler![").unwrap()..];
        let used: Vec<&str> = list[..list.find("])").unwrap()].lines().skip(1).filter_map(|l| l.trim().trim_end_matches(',').rsplit("::").next()).filter(|n| !n.is_empty()).collect();
        assert!(used.len() > 100);
        let build = include_str!("../../build.rs");
        let pages: String = std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/capabilities")).unwrap().flatten().filter_map(|e| std::fs::read_to_string(e.path()).ok()).collect();
        for n in used {
            assert!(build.contains(&format!("\"{n}\"")), "{n} is not in build.rs");
            assert!(pages.contains(&format!("\"allow-{}\"", n.replace('_', "-"))), "{n} is allowed to no page");
        }
    }

    #[test]
    fn a_loose_picture_leaves_a_drawings_file_where_it_is() {
        let r = tmp("loose");
        let d = r.join("c");
        for f in ["Map.png", "Map.jpg", "Map.scene"] {
            std::fs::write(d.join(f), b"x").unwrap();
        }
        let it = |file: &str, made| Item { file: file.into(), label: "Map".into(), made, ..Default::default() };
        let mut m = Meta { items: vec![it("Map.png", true), it("Map.jpg", false)], ..Default::default() };
        let mut idx = vec![];
        recycle::recycle_one(&r, &d, "c", &mut m, &mut idx, "Map.jpg").unwrap();
        assert!(d.join("Map.scene").exists());
        recycle::recycle_one(&r, &d, "c", &mut m, &mut idx, "Map.png").unwrap();
        assert!(!d.join("Map.scene").exists());
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn a_changed_original_is_changed_also_when_its_line_is_gone() {
        let d = tmp("line").join("c");
        write_meta(&d, &Meta { next: 1, evidence: true, created: 1, ..Default::default() }).unwrap();
        cap(&d, &png(1));
        cap(&d, &png(2));
        let h = std::fs::read_to_string(d.join(HISTORY)).unwrap();
        std::fs::write(d.join(HISTORY), h.lines().filter(|l| !l.contains("ss2.png")).map(|l| format!("{l}\n")).collect::<String>()).unwrap();
        std::fs::write(d.join("ss2.png"), png(9)).unwrap();
        let v = items::verify_dir(&d).unwrap();
        assert_eq!((v.changed, v.unrecorded.len()), (vec!["ss2.png".to_string()], 0));
    }

    #[test]
    fn a_picture_without_a_hash_is_unrecorded_not_changed() {
        let r = tmp("nohash");
        let d = r.join("c");
        std::fs::write(d.join("New.png"), b"x").unwrap();
        log(&d, true, "renamed", "New.png", "", "Old.png").unwrap();
        let v = items::verify_dir(&d).unwrap();
        assert!(v.changed.is_empty());
        assert_eq!(v.unrecorded, ["New.png"]);
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn a_click_from_a_project_has_to_be_on_the_picture() {
        assert!(items::on_picture((0, 599), 800, 600));
        for c in [(-1, 5), (800, 5), (5, 600)] {
            assert!(!items::on_picture(c, 800, 600));
        }
    }

    #[test]
    fn a_drawing_can_not_take_the_place_of_the_incidents() {
        assert!(own_notes("Incidents", r#"{"kind":"incidents","list":[]}"#));
        assert!(!own_notes("Incidents", r#"{"app":"SceneBrick","kind":"drawing","v":1}"#));
        assert!(!own_notes("Tutorial", "not json"));
    }

    #[cfg(windows)]
    #[test]
    fn a_junction_is_a_link_and_a_folder_is_not() {
        let d = tmp("junction");
        assert!(!is_link(&d.join("c")));
        let ok = std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(d.join("j")).arg(d.join("c")).output().unwrap().status.success();
        assert!(ok && is_link(&d.join("j")));
        std::fs::remove_dir(d.join("j")).unwrap();
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_received_list_cannot_point_outside_the_folder() {
        let d = std::env::temp_dir().join(format!("sb-recv-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("ss1.png"), b"x").unwrap();
        let it = |file: &str, label: &str| Item { file: file.into(), label: label.into(), protected: true, ..Default::default() };
        let m = Meta { next: 2, evidence: true, ai: false, ai_since: 0, created: 1, newest: false, gone: vec![], items: vec![it(r"..\..\x.png", "x"), it("../y.png", "y"), it(".scenebrick.json", "z"), it("ss1.png", r"..\..\evil")] };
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
        let mut m = Meta { next: 2, evidence: true, ai: false, ai_since: 0, created: 1, newest: false, gone: vec![], items: vec![Item { file: "Map.png".into(), label: "Map".into(), num: 1, made: true, ..Default::default() }] };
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
        /* a number far past this collection's own is kept as a name, so the numbers can't run out or wrap */
        assert_eq!(items::named_number("ss4294967294", true, 3), Ok(("ss4294967294 (imported)".into(), 3)));
        assert_eq!(items::named_number("ss1000003", true, 3), Ok(("ss1000003 (imported)".into(), 3)));
        assert_eq!(items::named_number("ss1000002", true, 3), Ok(("ss1000002".into(), 1_000_002)));
    }

    #[test]
    fn the_next_number_never_wraps() {
        let d = std::env::temp_dir().join(format!("sb-next-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("ss1.png"), b"x").unwrap();
        let m = Meta { next: 2, evidence: false, ai: false, ai_since: 0, created: 1, newest: false, gone: vec![], items: vec![Item { file: "ss1.png".into(), label: "ss1".into(), num: u32::MAX, ..Default::default() }] };
        std::fs::write(d.join(META), serde_json::to_vec(&m).unwrap()).unwrap();
        assert_eq!(read_meta(&d).unwrap().next, u32::MAX);
        let m = Meta { next: 0, items: vec![Item { num: 7, ..m.items[0].clone() }], ..m };
        std::fs::write(d.join(META), serde_json::to_vec(&m).unwrap()).unwrap();
        assert_eq!(read_meta(&d).unwrap().next, 8);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_new_collection_never_takes_a_long_name_in_use() {
        let r = std::env::temp_dir().join(format!("sb-newc-{}", now_ms()));
        for len in [70, 79, 80, 95] {
            let name = "a".repeat(len);
            let first = items::free_collection_name(&r, &name).unwrap();
            std::fs::create_dir_all(r.join(&first)).unwrap();
            std::fs::write(r.join(&first).join(META), b"{}").unwrap();
            for _ in 0..3 {
                let n = items::free_collection_name(&r, &name).unwrap();
                /* the name tried is the name the folder gets */
                assert_eq!(clean_name(&n), n);
                assert!(!r.join(&n).join(META).exists(), "{n} is in use");
                std::fs::create_dir_all(r.join(&n)).unwrap();
                std::fs::write(r.join(&n).join(META), b"{}").unwrap();
            }
        }
        assert!(items::free_collection_name(&r, "...").is_err());
        let _ = std::fs::remove_dir_all(&r);
    }

    #[test]
    fn saved_file_names_keep_their_extension() {
        let long = "x".repeat(120);
        let n = clean_file_name(&long, "docx", "export");
        assert!(n.ends_with(".docx") && n.len() == 85, "{n}");
        assert_eq!(clean_file_name("con", "pdf", "export"), "con_.pdf");
        assert_eq!(clean_file_name("Report. ", "pdf", "export"), "Report.pdf");
        assert_eq!(clean_file_name("", "webm", "video"), "video.webm");
        assert_eq!(clean_file_name("a", "p/d f", "x"), "a.pdf");
        assert_eq!(split_ext("Report.docx"), ("Report", "docx"));
        assert_eq!(split_ext("v1.2 notes"), ("v1.2 notes", ""));
        assert_eq!(split_ext(".png"), (".png", ""));
        /* cut to 80, it does not end in a dot or a space */
        assert_eq!(clean_name(&format!("{} .x", "b".repeat(79))), "b".repeat(79));
    }

    #[test]
    fn a_linked_subfolder_is_never_used() {
        let d = std::env::temp_dir().join(format!("sb-link-{}", now_ms()));
        let outside = d.join("outside");
        let coll = d.join("c");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::create_dir_all(&coll).unwrap();
        assert!(sub_dir(&coll, EDITS_TEST, true).is_ok());
        let link = coll.join(THUMBS);
        #[cfg(windows)]
        let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&link).arg(&outside).output().is_ok_and(|o| o.status.success());
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(&outside, &link).is_ok();
        if made {
            assert!(is_link(&link));
            assert!(sub_dir(&coll, THUMBS, true).is_err());
            assert!(sub_dir(&coll, THUMBS, false).is_err());
            std::fs::write(outside.join(".old.tmp"), b"x").unwrap();
            std::fs::File::options().write(true).open(outside.join(".old.tmp")).unwrap().set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(7200)).unwrap();
            recycle::sweep_tmp(&coll);
            assert!(outside.join(".old.tmp").exists(), "nothing is deleted through a link");
            #[cfg(windows)]
            let _ = std::fs::remove_dir(&link);
            #[cfg(unix)]
            let _ = std::fs::remove_file(&link);
        }
        assert!(!is_link(&coll.join(EDITS_TEST)));
        let _ = std::fs::remove_dir_all(&d);
    }
    const EDITS_TEST: &str = ".edits";
}
