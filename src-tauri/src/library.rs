// The screenshots folder. One subfolder per collection; each holds the pictures and a small `.scenebrick.json` with
// their labels, order, captions and SHA-256. Numbers (ss1, ss2 …) are never reused, so a report that says "ss3" never
// points at a different picture later. Deleting moves a picture into the app's Recycle bin (`.recycle`), which empties
// itself after 30 days. Every path is checked to stay inside the screenshots folder.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

use crate::settings;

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
    pub free: Option<u64>,
}

/// The largest picture SceneBrick opens: 16,000 pixels a side and 512 MB decoded. A bigger or broken file (a
/// "decompression bomb") is refused instead of freezing the app.
pub const MAX_SIDE: u32 = 16_000;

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
    if w == 0 || h == 0 || w > MAX_SIDE || h > MAX_SIDE {
        return Err(format!("That picture is too big ({w} × {h}). The most is {MAX_SIDE} pixels a side."));
    }
    Ok((w, h))
}

/// Decodes a picture with the size limits on.
pub fn decode(bytes: &[u8]) -> Result<image::DynamicImage, String> {
    dims(bytes)?;
    let mut r = image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format().map_err(|_| "That is not a picture.")?;
    r.limits(limits());
    r.decode().map_err(|e| format!("That picture can't be read: {e}"))
}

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

/// A name the person typed, made safe for a file or folder: no separators, no leading dot, no reserved characters.
pub fn clean_name(s: &str) -> String {
    let mut out: String = s
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    out = out.trim_start_matches(['.', ' ']).to_string();
    let out = out.trim_end_matches(['.', ' ']).to_string();
    let reserved = ["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "LPT1", "LPT2", "LPT3"];
    let out = if reserved.contains(&out.to_uppercase().as_str()) { format!("{out}_") } else { out };
    out.chars().take(80).collect()
}

pub fn inside(root: &Path, p: &Path) -> bool {
    match (root.canonicalize(), p.canonicalize()) {
        (Ok(r), Ok(q)) => q.starts_with(r),
        _ => false,
    }
}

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

fn read_meta(dir: &Path) -> Meta {
    let mut m: Meta = std::fs::read_to_string(dir.join(META))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    if m.next == 0 {
        m.next = m.items.iter().map(|i| i.num).max().unwrap_or(0) + 1;
    }
    // pictures dropped into the folder by hand show up too, after the known ones
    if let Ok(rd) = std::fs::read_dir(dir) {
        let mut extra: Vec<String> = rd
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|f| !f.starts_with('.') && is_picture(f) && !m.items.iter().any(|i| &i.file == f))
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
    m.items.retain(|i| dir.join(&i.file).exists());
    m
}

fn write_meta(dir: &Path, m: &Meta) -> Result<(), String> {
    let new = serde_json::to_vec_pretty(m).map_err(|e| e.to_string())?;
    /* reading a collection should not rewrite it: only write when something changed */
    if std::fs::read(dir.join(META)).map(|old| old == new).unwrap_or(false) {
        return Ok(());
    }
    let tmp = dir.join(".scenebrick.json.tmp");
    std::fs::write(&tmp, new).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(META)).map_err(|e| e.to_string())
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
    let days = now_ms() / 86_400_000;
    let (y, m, d) = civil(days as i64);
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

/// Evidence collections keep a history: one JSON line per change (taken, edited, renamed, deleted, restored), with the
/// picture's SHA-256 before and after. It is only ever appended to.
fn log(dir: &Path, evidence: bool, action: &str, file: &str, sha: &str, before: &str) {
    if !evidence {
        return;
    }
    use std::io::Write;
    let line = serde_json::json!({ "at": now_ms(), "action": action, "file": file, "sha256": sha, "before": before });
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join(".history.jsonl")) {
        let _ = writeln!(f, "{line}");
    }
}

#[tauri::command]
pub fn lib_history(app: AppHandle, collection: String) -> Result<Vec<serde_json::Value>, String> {
    let dir = collection_dir(&app, &collection)?;
    Ok(std::fs::read_to_string(dir.join(".history.jsonl"))
        .unwrap_or_default()
        .lines()
        .filter_map(|l| serde_json::from_str(l).ok())
        .collect())
}

/// Saves a PNG into a collection as the next number. Returns the new item.
pub fn save_png(app: &AppHandle, collection: &str, png: &[u8], cursor: Option<(i32, i32)>) -> Result<Item, String> {
    let _g = lock();
    save_png_locked(app, collection, png, cursor)
}

fn save_png_locked(app: &AppHandle, collection: &str, png: &[u8], cursor: Option<(i32, i32)>) -> Result<Item, String> {
    let dir = collection_dir(app, collection)?;
    let mut m = read_meta(&dir);
    if m.created == 0 {
        m.created = now_ms();
        m.evidence = settings::load(app).default_mode == "evidence";
    }
    let (w, h) = dims(png)?;
    let mut num = m.next.max(1);
    let file = loop {
        let f = format!("ss{num}.png");
        if !dir.join(&f).exists() {
            break f;
        }
        num += 1;
    };
    std::fs::write(dir.join(&file), png).map_err(|e| e.to_string())?;
    let sha256 = format!("{:x}", Sha256::digest(png));
    let item = Item {
        file: file.clone(),
        label: format!("ss{num}"),
        num,
        renamed: false,
        created: now_ms(),
        sha256,
        w,
        h,
        caption: String::new(),
        cursor,
        text: None,
    };
    m.next = num + 1;
    m.items.push(item.clone());
    write_meta(&dir, &m)?;
    log(&dir, m.evidence, "taken", &item.file, &item.sha256, "");
    let _ = make_thumb(&dir, &file);
    Ok(item)
}

fn make_thumb(dir: &Path, file: &str) -> Result<(), String> {
    let img = decode(&std::fs::read(dir.join(file)).map_err(|e| e.to_string())?)?;
    let t = img.thumbnail(480, 480).to_rgb8();
    let td = dir.join(THUMBS);
    std::fs::create_dir_all(&td).map_err(|e| e.to_string())?;
    t.save_with_format(td.join(format!("{file}.jpg")), image::ImageFormat::Jpeg).map_err(|e| e.to_string())
}

fn is_cloud(p: &Path) -> bool {
    let s = p.to_string_lossy().to_lowercase();
    if s.contains("onedrive") || s.contains("dropbox") || s.contains("google drive") || s.contains("icloud") {
        return true;
    }
    ["OneDrive", "OneDriveCommercial", "OneDriveConsumer"].iter().any(|k| {
        std::env::var(k).map(|v| !v.is_empty() && s.starts_with(&v.to_lowercase())).unwrap_or(false)
    })
}

#[tauri::command]
pub fn lib_info(app: AppHandle) -> LibInfo {
    let r = root(&app);
    let _ = std::fs::create_dir_all(&r);
    let mut collections = vec![];
    let mut bytes = 0;
    if let Ok(rd) = std::fs::read_dir(&r) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || !e.path().is_dir() {
                continue;
            }
            let m = read_meta(&e.path());
            let b = dir_bytes(&e.path());
            bytes += b;
            collections.push(CollectionInfo { name, count: m.items.len(), bytes: b, evidence: m.evidence, created: m.created });
        }
    }
    collections.sort_by(|a, b| b.created.cmp(&a.created).then(b.name.cmp(&a.name)));
    let s = settings::load(&app);
    LibInfo {
        root: r.to_string_lossy().to_string(),
        cloud: is_cloud(&r),
        cloud_ok: s.cloud_ok,
        active: active_name(&app),
        collections,
        recycled: recycle_index(&r).len(),
        bytes: bytes + dir_bytes(&r.join(RECYCLE)),
        free: None,
    }
}

#[tauri::command]
pub fn lib_items(app: AppHandle, collection: String) -> Result<Meta, String> {
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let m = read_meta(&dir);
    write_meta(&dir, &m)?;
    Ok(m)
}

/// A picture's bytes, checked to be inside the screenshots folder.
pub fn read_item(app: &AppHandle, collection: &str, file: &str) -> Result<Vec<u8>, String> {
    let dir = collection_dir(app, collection)?;
    let p = dir.join(clean_name(file));
    if !inside(&root(app), &p) {
        return Err("Not in the screenshots folder.".into());
    }
    std::fs::read(p).map_err(|e| e.to_string())
}

/// The picture (or its small thumbnail) as raw bytes.
#[tauri::command]
pub fn lib_read(app: AppHandle, collection: String, file: String, thumb: bool) -> Result<tauri::ipc::Response, String> {
    let dir = collection_dir(&app, &collection)?;
    let f = clean_name(&file);
    let p = if thumb { dir.join(THUMBS).join(format!("{f}.jpg")) } else { dir.join(&f) };
    if thumb && !p.exists() {
        let _ = make_thumb(&dir, &f);
    }
    let p = if p.exists() { p } else { dir.join(&f) };
    if !inside(&root(&app), &p) {
        return Err("Not in the screenshots folder.".into());
    }
    std::fs::read(&p).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn lib_new_collection(app: AppHandle, name: String, evidence: bool) -> Result<String, String> {
    let _g = lock();
    let dir = collection_dir(&app, &name)?;
    let mut m = read_meta(&dir);
    if m.created == 0 {
        m.created = now_ms();
    }
    m.evidence = evidence;
    write_meta(&dir, &m)?;
    Ok(dir.file_name().unwrap_or_default().to_string_lossy().to_string())
}

#[tauri::command]
pub fn lib_set_active(app: AppHandle, name: String) -> Result<(), String> {
    let dir = collection_dir(&app, &name)?;
    let mut s = settings::load(&app);
    s.active = dir.file_name().unwrap_or_default().to_string_lossy().to_string();
    settings::save(&app, &s)
}

#[tauri::command]
pub fn lib_set_evidence(app: AppHandle, collection: String, evidence: bool) -> Result<(), String> {
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let mut m = read_meta(&dir);
    m.evidence = evidence;
    write_meta(&dir, &m)
}

/// Gives a picture a name of its own. The file is renamed to match, so Explorer shows the same name.
#[tauri::command]
pub fn lib_rename(app: AppHandle, collection: String, file: String, label: String) -> Result<Item, String> {
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let mut m = read_meta(&dir);
    let label = clean_name(&label);
    if label.is_empty() {
        return Err("Type a name.".into());
    }
    let it = m.items.iter_mut().find(|i| i.file == file).ok_or("That picture is gone.")?;
    let ext = it.file.rsplit_once('.').map(|(_, e)| e.to_string()).unwrap_or("png".into());
    let new_file = format!("{label}.{ext}");
    if new_file != it.file {
        /* a change of capitals only is the same file to Windows, so it is not "already there" */
        if !new_file.eq_ignore_ascii_case(&it.file) && dir.join(&new_file).exists() {
            return Err(format!("{new_file} already exists here."));
        }
        std::fs::rename(dir.join(&it.file), dir.join(&new_file)).map_err(|e| e.to_string())?;
        let _ = std::fs::rename(dir.join(THUMBS).join(format!("{}.jpg", it.file)), dir.join(THUMBS).join(format!("{new_file}.jpg")));
        /* a drawing or story keeps its editable file under the new name */
        let old_scene = dir.join(format!("{}.scene", it.label));
        if old_scene.exists() {
            let _ = std::fs::rename(&old_scene, dir.join(format!("{label}.scene")));
        }
        it.file = new_file;
    }
    it.label = label;
    it.renamed = true;
    let out = it.clone();
    write_meta(&dir, &m)?;
    log(&dir, m.evidence, "renamed", &out.file, &out.sha256, &file);
    Ok(out)
}

#[tauri::command]
pub fn lib_caption(app: AppHandle, collection: String, file: String, caption: String) -> Result<(), String> {
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let mut m = read_meta(&dir);
    let it = m.items.iter_mut().find(|i| i.file == file).ok_or("That picture is gone.")?;
    it.caption = caption.chars().take(2000).collect();
    write_meta(&dir, &m)
}

#[tauri::command]
pub fn lib_set_text(app: AppHandle, collection: String, file: String, text: String) -> Result<(), String> {
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let mut m = read_meta(&dir);
    let it = m.items.iter_mut().find(|i| i.file == file).ok_or("That picture is gone.")?;
    it.text = Some(text.chars().take(200_000).collect());
    write_meta(&dir, &m)
}

#[tauri::command]
pub fn lib_reorder(app: AppHandle, collection: String, files: Vec<String>) -> Result<(), String> {
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let mut m = read_meta(&dir);
    m.items.sort_by_key(|i| files.iter().position(|f| f == &i.file).unwrap_or(usize::MAX));
    write_meta(&dir, &m)
}

/// Saves an edited picture over the item (Creative mode) or as a new picture next to it (Evidence mode keeps the
/// original untouched). Returns the item that now holds the edit.
#[tauri::command]
pub fn lib_replace(app: AppHandle, request: tauri::ipc::Request) -> Result<Item, String> {
    let h = request.headers();
    let get = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).map(|s| s.to_string()).unwrap_or_default();
    let collection = pct_decode(&get("x-collection"));
    let file = pct_decode(&get("x-file"));
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else { return Err("No picture.".into()) };
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let mut m = read_meta(&dir);
    if m.evidence || file.is_empty() {
        let before = m.items.iter().find(|i| i.file == file).map(|i| i.sha256.clone()).unwrap_or_default();
        let it = save_png_locked(&app, &collection, png, None)?;
        log(&dir, m.evidence, "edited copy", &it.file, &it.sha256, &before);
        return Ok(it);
    }
    let it = m.items.iter_mut().find(|i| i.file == file).ok_or("That picture is gone.")?;
    let (w, hgt) = dims(png)?;
    std::fs::write(dir.join(&it.file), png).map_err(|e| e.to_string())?;
    it.sha256 = format!("{:x}", Sha256::digest(png));
    it.w = w;
    it.h = hgt;
    let out = it.clone();
    write_meta(&dir, &m)?;
    let _ = make_thumb(&dir, &out.file);
    Ok(out)
}

fn recycle_index(root: &Path) -> Vec<Recycled> {
    std::fs::read_to_string(root.join(RECYCLE).join("index.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn write_recycle(root: &Path, v: &[Recycled]) -> Result<(), String> {
    let d = root.join(RECYCLE);
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    std::fs::write(d.join("index.json"), serde_json::to_vec_pretty(v).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn recycle_one(root: &Path, dir: &Path, collection: &str, m: &mut Meta, file: &str) -> Result<(), String> {
    let pos = m.items.iter().position(|i| i.file == file).ok_or("That picture is gone.")?;
    let item = m.items.remove(pos);
    log(dir, m.evidence, "deleted", &item.file, &item.sha256, "");
    let d = root.join(RECYCLE);
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    /* a unique name in the bin: two pictures deleted in the same moment never land on each other */
    let mut id = format!("{}-{}", now_ms(), item.num);
    let mut k = 1;
    while d.join(&id).exists() {
        id = format!("{}-{}-{k}", now_ms(), item.num);
        k += 1;
    }
    std::fs::rename(dir.join(&item.file), d.join(&id)).map_err(|e| e.to_string())?;
    let scene = dir.join(format!("{}.scene", item.label));
    if scene.exists() {
        let _ = std::fs::rename(&scene, d.join(format!("{id}.scene")));
    }
    let _ = std::fs::remove_file(dir.join(THUMBS).join(format!("{}.jpg", item.file)));
    let mut idx = recycle_index(root);
    idx.push(Recycled { id, collection: collection.to_string(), item, deleted: now_ms() });
    write_recycle(root, &idx)
}

#[tauri::command]
pub fn lib_delete(app: AppHandle, collection: String, files: Vec<String>) -> Result<(), String> {
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let r = root(&app);
    let mut m = read_meta(&dir);
    let mut err = None;
    for f in files {
        if let Err(e) = recycle_one(&r, &dir, &collection, &mut m, &f) {
            err = Some(e);
        }
    }
    write_meta(&dir, &m)?;
    err.map_or(Ok(()), Err)
}

#[tauri::command]
pub fn lib_recycle(app: AppHandle) -> Vec<Recycled> {
    let mut v = recycle_index(&root(&app));
    v.sort_by_key(|r| std::cmp::Reverse(r.deleted));
    v
}

#[tauri::command]
pub fn lib_recycle_read(app: AppHandle, id: String) -> Result<tauri::ipc::Response, String> {
    let r = root(&app);
    let p = r.join(RECYCLE).join(clean_name(&id));
    if !inside(&r, &p) {
        return Err("Not in the Recycle bin.".into());
    }
    std::fs::read(p).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// Puts a picture back where it was. Its number stays; the name gets " (restored)" if the old one is taken.
#[tauri::command]
pub fn lib_restore(app: AppHandle, id: String) -> Result<(), String> {
    let _g = lock();
    let r = root(&app);
    let mut idx = recycle_index(&r);
    let pos = idx.iter().position(|x| x.id == id).ok_or("Already gone.")?;
    let rec = idx.remove(pos);
    let dir = collection_dir(&app, &rec.collection)?;
    let mut m = read_meta(&dir);
    let mut item = rec.item.clone();
    let (stem, ext) = item.file.rsplit_once('.').map(|(a, b)| (a.to_string(), b.to_string())).unwrap_or((item.file.clone(), "png".into()));
    let label = item.label.clone();
    let mut k = 1;
    while dir.join(&item.file).exists() {
        let tag = if k == 1 { " (restored)".to_string() } else { format!(" (restored {k})") };
        item.file = format!("{stem}{tag}.{ext}");
        item.label = format!("{label}{tag}");
        k += 1;
    }
    std::fs::rename(r.join(RECYCLE).join(&rec.id), dir.join(&item.file)).map_err(|e| e.to_string())?;
    let scene = r.join(RECYCLE).join(format!("{}.scene", rec.id));
    if scene.exists() {
        let _ = std::fs::rename(&scene, dir.join(format!("{}.scene", item.label)));
    }
    m.items.push(item.clone());
    m.items.sort_by_key(|i| i.num);
    write_meta(&dir, &m)?;
    log(&dir, m.evidence, "restored", &item.file, &item.sha256, "");
    let _ = make_thumb(&dir, &item.file);
    write_recycle(&r, &idx)
}

/// Deletes from the Recycle bin for good: the given ids, or everything when `ids` is empty and `all` is set.
#[tauri::command]
pub fn lib_purge(app: AppHandle, ids: Vec<String>, all: bool) -> Result<(), String> {
    let _g = lock();
    let r = root(&app);
    let idx = recycle_index(&r);
    let (gone, keep): (Vec<_>, Vec<_>) = idx.into_iter().partition(|x| all || ids.contains(&x.id));
    for g in gone {
        let _ = std::fs::remove_file(r.join(RECYCLE).join(clean_name(&g.id)));
        let _ = std::fs::remove_file(r.join(RECYCLE).join(format!("{}.scene", clean_name(&g.id))));
    }
    write_recycle(&r, &keep)
}

/// Runs at start: empties the Recycle bin of anything older than 30 days, and (if the person turned it on) moves old
/// captures into the Recycle bin. Evidence collections are never touched.
pub fn housekeeping(app: &AppHandle) {
    let _g = lock();
    let r = root(app);
    let cut = now_ms().saturating_sub(RECYCLE_DAYS * 86_400_000);
    let idx = recycle_index(&r);
    if !idx.is_empty() {
        let (old, keep): (Vec<_>, Vec<_>) = idx.into_iter().partition(|x| x.deleted < cut);
        for o in &old {
            let _ = std::fs::remove_file(r.join(RECYCLE).join(clean_name(&o.id)));
            let _ = std::fs::remove_file(r.join(RECYCLE).join(format!("{}.scene", clean_name(&o.id))));
        }
        if !old.is_empty() {
            let _ = write_recycle(&r, &keep);
        }
    }
    let days = settings::load(app).autoclean_days;
    if days == 0 {
        return;
    }
    let cut = now_ms().saturating_sub(days as u64 * 86_400_000);
    if let Ok(rd) = std::fs::read_dir(&r) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || !e.path().is_dir() {
                continue;
            }
            let dir = e.path();
            let mut m = read_meta(&dir);
            if m.evidence {
                continue;
            }
            let old: Vec<String> = m.items.iter().filter(|i| i.created > 0 && i.created < cut).map(|i| i.file.clone()).collect();
            for f in &old {
                let _ = recycle_one(&r, &dir, &name, &mut m, f);
            }
            if !old.is_empty() {
                let _ = write_meta(&dir, &m);
            }
        }
    }
}

#[tauri::command]
pub fn lib_open_folder(app: AppHandle, collection: Option<String>) -> Result<(), String> {
    let p = match collection {
        Some(c) if !c.is_empty() => collection_dir(&app, &c)?,
        _ => {
            let r = root(&app);
            std::fs::create_dir_all(&r).map_err(|e| e.to_string())?;
            r
        }
    };
    open_path(&p)
}

pub fn open_path(p: &Path) -> Result<(), String> {
    #[cfg(windows)]
    let cmd = "explorer";
    #[cfg(target_os = "macos")]
    let cmd = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let cmd = "xdg-open";
    std::process::Command::new(cmd).arg(p).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn lib_set_root(app: AppHandle, path: String) -> Result<(), String> {
    let p = PathBuf::from(path.trim());
    std::fs::create_dir_all(&p).map_err(|e| format!("Can't use that folder: {e}"))?;
    let mut s = settings::load(&app);
    s.root = p.to_string_lossy().to_string();
    s.cloud_ok = false;
    settings::save(&app, &s)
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

/// Saves a picture under a name of its own (a drawing, a story frame): replaces the item of that name if there is one,
/// otherwise adds it with the next number. Headers: x-collection, x-label.
#[tauri::command]
pub fn lib_save_named(app: AppHandle, request: tauri::ipc::Request) -> Result<Item, String> {
    let h = request.headers();
    let get = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).map(|s| s.to_string()).unwrap_or_default();
    let collection = pct_decode(&get("x-collection"));
    let label = clean_name(&pct_decode(&get("x-label")));
    if label.is_empty() {
        return Err("Give it a name.".into());
    }
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else { return Err("No picture.".into()) };
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let mut m = read_meta(&dir);
    let file = format!("{label}.png");
    let (w, hh) = dims(png)?;
    std::fs::write(dir.join(&file), png).map_err(|e| e.to_string())?;
    let sha256 = format!("{:x}", Sha256::digest(png));
    let out = if let Some(it) = m.items.iter_mut().find(|i| i.file == file) {
        it.sha256 = sha256;
        it.w = w;
        it.h = hh;
        it.clone()
    } else {
        let num = m.next.max(1);
        m.next = num + 1;
        let it = Item { file: file.clone(), label, num, renamed: true, created: now_ms(), sha256, w, h: hh, ..Default::default() };
        m.items.push(it.clone());
        it
    };
    write_meta(&dir, &m)?;
    let _ = make_thumb(&dir, &file);
    Ok(out)
}

/// A drawing or story's own file (`<label>.scene`, JSON) beside its picture, so it can be opened and edited again.
#[tauri::command]
pub fn lib_scene_write(app: AppHandle, collection: String, label: String, json: String) -> Result<(), String> {
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let label = clean_name(&label);
    if label.is_empty() || json.len() > 200 * 1024 * 1024 {
        return Err("Can't save that.".into());
    }
    let f = dir.join(format!("{label}.scene"));
    let tmp = dir.join(format!(".{label}.scene.tmp"));
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &f).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn lib_scene_read(app: AppHandle, collection: String, label: String) -> Result<Option<String>, String> {
    let dir = collection_dir(&app, &collection)?;
    let f = dir.join(format!("{}.scene", clean_name(&label)));
    if !f.exists() {
        return Ok(None);
    }
    std::fs::read_to_string(f).map(Some).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_made_safe() {
        assert_eq!(clean_name("../..\\evil"), "evil");
        assert_eq!(clean_name("  Case 123: login  "), "Case 123 login");
        assert_eq!(clean_name("..."), "");
        assert_eq!(clean_name("con"), "con_");
        assert_eq!(clean_name("a/b"), "a b");
        assert_eq!(pct_decode("Case%20%E0%A6%95x"), "Case \u{0995}x");
    }

    #[test]
    fn dates() {
        assert_eq!(civil(0), (1970, 1, 1));
        assert_eq!(civil(20_788), (2026, 12, 1));
    }
}
