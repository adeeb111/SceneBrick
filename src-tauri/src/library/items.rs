// Pictures and collections: listing, reading, naming, saving. Commands that touch files run off the main thread
// (`async`), so a big folder never freezes the capture overlay or Studio.
use super::*;

/// Saves a PNG into a collection as the next number. Returns the new item.
pub fn save_png(app: &AppHandle, collection: &str, png: &[u8], cursor: Option<(i32, i32)>) -> Result<Item, String> {
    let _g = lock();
    save_png_locked(app, collection, png, cursor, false, "taken")
}

/// A picture that was not captured here (added from the PC, or several joined): saved like a capture, and recorded in
/// the Evidence history under `action` instead of "taken".
pub fn save_png_as(app: &AppHandle, collection: &str, png: &[u8], action: &str) -> Result<Item, String> {
    let _g = lock();
    save_png_locked(app, collection, png, None, false, action)
}

fn save_png_locked(app: &AppHandle, collection: &str, png: &[u8], cursor: Option<(i32, i32)>, edited: bool, action: &str) -> Result<Item, String> {
    let dir = collection_dir(app, collection)?;
    let mut m = read_meta(&dir)?;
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
    let item = Item { file: file.clone(), label: format!("ss{num}"), num, created: now_ms(), sha256: sha(png), w, h, cursor, edited, protected: m.evidence && !edited, ..Default::default() };
    write_logged(&dir.join(&file), png, || log(&dir, m.evidence, if edited { "edited copy" } else { action }, &item.file, &item.sha256, ""))?;
    m.next = num + 1;
    m.items.push(item.clone());
    write_meta(&dir, &m)?;
    let _ = make_thumb(&dir, &file);
    Ok(item)
}

#[tauri::command(async)]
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
            let m = read_meta(&e.path()).unwrap_or_default();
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
        recycled: recycle_index(&r).map(|v| v.len()).unwrap_or(0),
        bytes: bytes + dir_bytes(&r.join(RECYCLE)),
    }
}

#[tauri::command(async)]
pub fn lib_items(app: AppHandle, collection: String) -> Result<Meta, String> {
    let _g = lock();
    /* only looking: a collection that is not there (not made yet, or deleted in Explorer) shows empty and is not made */
    let Ok(dir) = existing_dir(&app, &collection) else { return Ok(Meta::default()) };
    let m = read_meta(&dir)?;
    write_meta(&dir, &m)?;
    Ok(m)
}

/// The picture (or its small thumbnail, made on first use) as raw bytes.
#[tauri::command(async)]
pub fn lib_read(app: AppHandle, collection: String, file: String, thumb: bool) -> Result<tauri::ipc::Response, String> {
    let p = item_path(&app, &collection, &file)?;
    if thumb {
        let dir = p.parent().unwrap_or(&p).to_path_buf();
        let t = dir.join(THUMBS).join(format!("{file}.jpg"));
        if !t.exists() {
            let _ = make_thumb(&dir, &file);
        }
        if let Ok(b) = std::fs::read(&t) {
            return Ok(tauri::ipc::Response::new(b));
        }
    }
    std::fs::read(&p).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// A new collection. A name already in use gets " (2)", " (3)" …: an existing collection, and its Evidence setting,
/// are never changed from here. Returns the name used.
#[tauri::command(async)]
pub fn lib_new_collection(app: AppHandle, name: String, evidence: bool) -> Result<String, String> {
    let _g = lock();
    let base = clean_name(&name);
    if base.is_empty() {
        return Err("Give the collection a name.".into());
    }
    let r = root(&app);
    let mut n = base.clone();
    let mut k = 2;
    while r.join(&n).join(META).exists() || r.join(&n).read_dir().map(|mut d| d.next().is_some()).unwrap_or(false) {
        n = format!("{base} ({k})");
        k += 1;
    }
    let dir = collection_dir(&app, &n)?;
    let m = Meta { next: 1, evidence, created: now_ms(), items: vec![] };
    write_meta(&dir, &m)?;
    log(&dir, evidence, "collection made (Evidence)", "", "", "")?;
    Ok(dir.file_name().unwrap_or_default().to_string_lossy().to_string())
}

#[tauri::command(async)]
pub fn lib_set_active(app: AppHandle, name: String) -> Result<(), String> {
    let dir = collection_dir(&app, &name)?;
    let active = dir.file_name().unwrap_or_default().to_string_lossy().to_string();
    settings::update(&app, |s| s.active = active).map(|_| ())
}

#[tauri::command(async)]
pub fn lib_set_evidence(app: AppHandle, collection: String, evidence: bool) -> Result<(), String> {
    let _g = lock();
    let dir = existing_dir(&app, &collection)?;
    let mut m = read_meta(&dir)?;
    if m.evidence == evidence {
        return Ok(());
    }
    /* the switch itself is always in the history, so turning Evidence off and back on leaves a trace */
    log(&dir, true, if evidence { "Evidence turned on" } else { "Evidence turned off" }, "", "", "")?;
    m.evidence = evidence;
    /* turning it on makes the pictures there originals; turning it off leaves originals protected */
    if evidence {
        for i in m.items.iter_mut().filter(|i| !i.edited && !i.made) {
            i.protected = true;
        }
    }
    write_meta(&dir, &m)
}

/// Gives a picture a name of its own. The file is renamed to match, so Explorer shows the same name; a drawing or
/// story keeps its editable file under the new name.
#[tauri::command(async)]
pub fn lib_rename(app: AppHandle, collection: String, file: String, label: String) -> Result<Item, String> {
    let _g = lock();
    let dir = existing_dir(&app, &collection)?;
    let mut m = read_meta(&dir)?;
    let label = clean_name(&label);
    if label.is_empty() {
        return Err("Type a name.".into());
    }
    let it = m.items.iter_mut().find(|i| i.file == file).ok_or("That picture is gone.")?;
    /* "ss7" always means capture 7, even after it went to the Recycle bin: no other picture may take that name */
    if capture_number(&label) && label != format!("ss{}", it.num) {
        return Err(format!("{label} is a capture number. Pick another name."));
    }
    let ext = it.file.rsplit_once('.').map(|(_, e)| e.to_string()).unwrap_or("png".into());
    let new_file = format!("{label}.{ext}");
    if new_file != it.file {
        /* a change of capitals only is the same file to Windows, so it is not "already there" */
        if !new_file.eq_ignore_ascii_case(&it.file) && dir.join(&new_file).exists() {
            return Err(format!("{new_file} already exists here."));
        }
        /* a drawing's editable file moves first; if the picture then cannot move, the drawing file moves back */
        let old_scene = dir.join(format!("{}.scene", it.label));
        let new_scene = dir.join(format!("{label}.scene"));
        let scene = old_scene.exists();
        if scene {
            if new_scene.exists() && !label.eq_ignore_ascii_case(&it.label) {
                return Err(format!("A drawing named {label} is already here."));
            }
            std::fs::rename(&old_scene, &new_scene).map_err(|e| format!("The drawing could not be renamed: {e}"))?;
        }
        if let Err(e) = std::fs::rename(dir.join(&it.file), dir.join(&new_file)) {
            if scene {
                let _ = std::fs::rename(&new_scene, &old_scene);
            }
            return Err(e.to_string());
        }
        let _ = std::fs::rename(dir.join(THUMBS).join(format!("{}.jpg", it.file)), dir.join(THUMBS).join(format!("{new_file}.jpg")));
        it.file = new_file;
    }
    it.label = label;
    it.renamed = true;
    let out = it.clone();
    log(&dir, m.evidence, "renamed", &out.file, &out.sha256, &file)?;
    write_meta(&dir, &m)?;
    Ok(out)
}

/// "ss7" (any `ss<digits>`): a capture's own name, which no other picture may take.
pub(super) fn capture_number(label: &str) -> bool {
    label.strip_prefix("ss").is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()))
}

/// The label and number for a picture saved under its own name. "ss7" always means capture 7, even after it went to
/// the Recycle bin, so a drawing may not take a capture number. A picture brought in from a project or a run keeps its
/// "ss7" while 7 is still free here (it becomes number 7); otherwise it is saved as "ss7 (imported)".
pub(super) fn named_number(label: &str, imported: bool, next: u32) -> Result<(String, u32), String> {
    if !capture_number(label) {
        return Ok((label.to_string(), next));
    }
    if !imported {
        return Err(format!("{label} is a capture number. Pick another name."));
    }
    match label[2..].parse::<u32>().ok().filter(|n| *n >= next && *n < u32::MAX) {
        Some(n) => Ok((label.to_string(), n)),
        None => Ok((format!("{label} (imported)"), next)),
    }
}

fn update_item(app: &AppHandle, collection: &str, file: &str, f: impl FnOnce(&mut Item)) -> Result<(), String> {
    let _g = lock();
    let dir = existing_dir(app, collection)?;
    let mut m = read_meta(&dir)?;
    f(m.items.iter_mut().find(|i| i.file == file).ok_or("That picture is gone.")?);
    write_meta(&dir, &m)
}

#[tauri::command(async)]
pub fn lib_caption(app: AppHandle, collection: String, file: String, caption: String) -> Result<(), String> {
    update_item(&app, &collection, &file, |it| it.caption = caption.chars().take(2000).collect())
}

#[tauri::command(async)]
pub fn lib_set_text(app: AppHandle, collection: String, file: String, text: String) -> Result<(), String> {
    update_item(&app, &collection, &file, |it| it.text = Some(text.chars().take(200_000).collect()))
}

#[tauri::command(async)]
pub fn lib_reorder(app: AppHandle, collection: String, files: Vec<String>) -> Result<(), String> {
    let _g = lock();
    let dir = existing_dir(&app, &collection)?;
    let mut m = read_meta(&dir)?;
    reorder_items(&mut m.items, &files);
    write_meta(&dir, &m)
}

/// The listed pictures take each other's places in the order given; pictures not in the list (a missing original
/// hidden from the page that asked) stay exactly where they were.
pub(crate) fn reorder_items(items: &mut [Item], files: &[String]) {
    let slots: Vec<usize> = (0..items.len()).filter(|&i| files.contains(&items[i].file)).collect();
    let mut moved: Vec<Item> = slots.iter().map(|&i| items[i].clone()).collect();
    moved.sort_by_key(|it| files.iter().position(|f| f == &it.file).unwrap_or(usize::MAX));
    for (slot, it) in slots.into_iter().zip(moved) {
        items[slot] = it;
    }
}

/// Saves an edited picture. Creative: over the item (a non-PNG original gets a new PNG beside it instead). Evidence:
/// the original is never touched; the first save makes an edited copy and later saves update that copy.
/// Whether a save may write over this picture: never a protected original, and in an Evidence collection only an
/// edited copy. Anything else is saved as a new picture beside it.
pub(crate) fn may_overwrite(m: &Meta, it: &Item) -> bool {
    !it.protected && (!m.evidence || it.edited)
}

fn replace_locked(app: &AppHandle, collection: &str, file: &str, png: &[u8]) -> Result<Item, String> {
    let dir = existing_dir(app, collection)?;
    let mut m = read_meta(&dir)?;
    let pos = m.items.iter().position(|i| i.file == file);
    let is_png = file.to_lowercase().ends_with(".png");
    /* an Evidence original is never written, whatever the collection's mode is now */
    let editable = pos.map(|p| may_overwrite(&m, &m.items[p])).unwrap_or(false);
    if !editable || !is_png {
        let before = pos.map(|p| m.items[p].sha256.clone()).unwrap_or_default();
        let protected = pos.map(|p| m.items[p].protected).unwrap_or(false);
        let it = save_png_locked(app, collection, png, None, true, "")?;
        log(&dir, m.evidence || protected, "edited copy of", file, &it.sha256, &before)?;
        return Ok(it);
    }
    let it = &mut m.items[pos.unwrap_or(0)];
    let (w, h) = dims(png)?;
    let before = it.sha256.clone();
    let new_sha = sha(png);
    write_logged(&dir.join(&it.file), png, || log(&dir, m.evidence, "edited copy updated", &it.file, &new_sha, &before))?;
    it.sha256 = new_sha;
    it.w = w;
    it.h = h;
    let out = it.clone();
    write_meta(&dir, &m)?;
    let _ = make_thumb(&dir, &out.file);
    Ok(out)
}

/// Headers: x-collection, x-file (both encodeURIComponent).
#[tauri::command]
pub async fn lib_replace(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<Item, String> {
    let h = request.headers();
    let get = |k: &str| pct_decode(h.get(k).and_then(|v| v.to_str().ok()).unwrap_or_default());
    let (collection, file) = (get("x-collection"), get("x-file"));
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else { return Err("No picture.".into()) };
    let png = as_png(png)?;
    let _g = lock();
    if file.is_empty() {
        return save_png_locked(&app, &collection, &png, None, true, "");
    }
    replace_locked(&app, &collection, &file, &png)
}

/// Saves a picture opened from disk ("Edit with SceneBrick") that lives in the screenshots folder: it goes through the
/// same rules as an edit made in Studio, so Evidence originals stay untouched and the list stays right. Returns None
/// when the path is not a picture in a collection.
pub fn replace_by_path(app: &AppHandle, path: &Path, png: &[u8]) -> Result<Option<Item>, String> {
    let r = root(app);
    let (Some(dir), Some(name)) = (path.parent(), path.file_name()) else { return Ok(None) };
    if !inside(&r, path) || !dir.join(META).exists() || dir.parent().map(|p| p.canonicalize().ok() != r.canonicalize().ok()).unwrap_or(true) {
        return Ok(None);
    }
    let collection = dir.file_name().unwrap_or_default().to_string_lossy().to_string();
    let _g = lock();
    replace_locked(app, &collection, &name.to_string_lossy(), &as_png(png)?).map(Some)
}

/// Saves a drawing or story picture under its own name. A name taken by a capture or another picture is refused, so a
/// screenshot can never be replaced this way; the same drawing (it has a `.scene` beside it) is updated. Headers:
/// x-collection, x-label, and x-created (ms) for imported pictures.
#[tauri::command]
pub async fn lib_save_named(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<Item, String> {
    let h = request.headers();
    let get = |k: &str| pct_decode(h.get(k).and_then(|v| v.to_str().ok()).unwrap_or_default());
    let collection = get("x-collection");
    let label = clean_name(&get("x-label"));
    let created = get("x-created").parse::<u64>().ok().filter(|t| *t > 0);
    if label.is_empty() {
        return Err("Give it a name.".into());
    }
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("No picture.".into()) };
    /* a picture with its own date comes from a project file: checked in full like any picture from outside */
    let png = if created.is_some() { as_png_checked(bytes)? } else { as_png(bytes)? };
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let mut m = read_meta(&dir)?;
    let file = format!("{label}.png");
    let (w, hh) = dims(&png)?;
    let existing = m.items.iter().position(|i| i.file.eq_ignore_ascii_case(&file));
    if let Some(p) = existing {
        /* only a drawing made here is updated in place: never a capture, an import or an Evidence original */
        if !dir.join(format!("{label}.scene")).exists() || m.items[p].protected || !m.items[p].made {
            return Err(format!("A picture named {label} is already here. Pick another name."));
        }
        let before = m.items[p].sha256.clone();
        let new_sha = sha(&png);
        write_logged(&dir.join(&m.items[p].file), &png, || log(&dir, m.evidence, "drawing updated", &m.items[p].file, &new_sha, &before))?;
        let it = &mut m.items[p];
        it.sha256 = new_sha;
        it.w = w;
        it.h = hh;
        let out = it.clone();
        write_meta(&dir, &m)?;
        let _ = make_thumb(&dir, &out.file);
        return Ok(out);
    }
    /* a picture brought in with its own date (opening a project) is an original; one made here is not */
    let imported = created.is_some();
    let (label, num) = named_number(&label, imported, m.next.max(1))?;
    let file = format!("{label}.png");
    if dir.join(&file).exists() {
        return Err(format!("A file named {file} is already here. Pick another name."));
    }
    let it = Item { file: file.clone(), label, num, renamed: true, created: created.unwrap_or_else(now_ms), sha256: sha(&png), w, h: hh, made: !imported, protected: imported && m.evidence, ..Default::default() };
    write_logged(&dir.join(&file), &png, || log(&dir, m.evidence, if imported { "imported" } else { "added" }, &it.file, &it.sha256, ""))?;
    m.next = num + 1;
    m.items.push(it.clone());
    write_meta(&dir, &m)?;
    let _ = make_thumb(&dir, &file);
    Ok(it)
}

/// A drawing or story's own file (`<label>.scene`, JSON) beside its picture, so it can be opened and edited again.
#[tauri::command(async)]
pub fn lib_scene_write(app: AppHandle, collection: String, label: String, json: String) -> Result<(), String> {
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let label = clean_name(&label);
    if label.is_empty() || json.len() > 200 * 1024 * 1024 {
        return Err("Can't save that.".into());
    }
    /* a drawing file is never put beside a picture that is not a drawing: that would let it be written over */
    let m = read_meta(&dir)?;
    if m.items.iter().any(|i| i.label.eq_ignore_ascii_case(&label) && !i.made) {
        return Err(format!("{label} is a picture, not a drawing. Save the drawing under another name."));
    }
    write_atomic(&dir.join(format!("{label}.scene")), json.as_bytes())
}

#[tauri::command(async)]
pub fn lib_scene_read(app: AppHandle, collection: String, label: String) -> Result<Option<String>, String> {
    let Ok(dir) = existing_dir(&app, &collection) else { return Ok(None) };
    let f = dir.join(format!("{}.scene", clean_name(&label)));
    if !f.exists() {
        return Ok(None);
    }
    std::fs::read_to_string(f).map(Some).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn lib_history(app: AppHandle, collection: String) -> Result<Vec<serde_json::Value>, String> {
    let Ok(dir) = existing_dir(&app, &collection) else { return Ok(vec![]) };
    /* a line that cannot be read is shown as such, not skipped */
    Ok(std::fs::read_to_string(dir.join(HISTORY))
        .unwrap_or_default()
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| serde_json::from_str(l).unwrap_or_else(|_| serde_json::json!({ "action": "unreadable line", "raw": l.chars().take(200).collect::<String>() })))
        .collect())
}

/// Checks a collection: each original against the SHA-256 recorded when it was taken, and the history's chain.
#[derive(Serialize, Default)]
pub struct Verify {
    pub checked: usize,
    pub changed: Vec<String>,
    pub missing: Vec<String>,
    /// Originals with no SHA-256 recorded (put in the folder by hand): they can't be checked.
    pub unrecorded: Vec<String>,
    /// The first history line (1 = first) whose `prev` does not match the line before it; 0 when the chain holds.
    pub broken_at: usize,
    pub unreadable: usize,
    pub lines: usize,
    /// SHA-256 of the history's last line. Written down somewhere else (an email to yourself), it shows later whether
    /// the whole history, file hashes included, was rewritten since: a chain alone can't, as it can be rebuilt.
    pub fingerprint: String,
}

#[tauri::command(async)]
pub fn lib_verify(app: AppHandle, collection: String) -> Result<Verify, String> {
    let dir = existing_dir(&app, &collection)?;
    let m = { let _g = lock(); read_meta(&dir)? };
    let mut v = Verify::default();
    let text = std::fs::read_to_string(dir.join(HISTORY)).unwrap_or_default();
    let recorded = recorded_hashes(&text);
    for i in m.items.iter().filter(|i| !i.sha256.is_empty() || i.protected) {
        if i.sha256.is_empty() {
            v.unrecorded.push(i.file.clone());
            continue;
        }
        if i.missing {
            v.missing.push(i.file.clone());
            continue;
        }
        v.checked += 1;
        /* the list file is plain JSON: a file is only intact if it also matches what the chained history recorded */
        let in_history = |h: &str| recorded.get(&i.file).is_none_or(|s| s.contains(h));
        match std::fs::read(dir.join(&i.file)) {
            Ok(b) if sha(&b) == i.sha256 && in_history(&i.sha256) => {}
            Ok(_) => v.changed.push(i.file.clone()),
            Err(_) => v.missing.push(i.file.clone()),
        }
    }
    (v.broken_at, v.unreadable, v.lines) = check_chain(&text);
    v.fingerprint = text.lines().rfind(|l| !l.trim().is_empty()).map(|l| sha(l.as_bytes())).unwrap_or_default();
    Ok(v)
}

/// Every SHA-256 the history recorded for each file name. "edited copy of" names the original but carries the
/// copy's hash, so it is left out.
pub(super) fn recorded_hashes(text: &str) -> std::collections::HashMap<String, std::collections::HashSet<String>> {
    let mut out: std::collections::HashMap<String, std::collections::HashSet<String>> = Default::default();
    for j in text.lines().filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok()) {
        let get = |k: &str| j.get(k).and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let (file, hash) = (get("file"), get("sha256"));
        if !file.is_empty() && !hash.is_empty() && get("action") != "edited copy of" {
            out.entry(file).or_default().insert(hash);
        }
    }
    out
}

/// The history's chain: (first broken line or 0, unreadable lines, lines).
pub(super) fn check_chain(text: &str) -> (usize, usize, usize) {
    let (mut broken, mut bad, mut lines) = (0, 0, 0);
    let mut last: Option<&str> = None;
    for (n, l) in text.lines().filter(|l| !l.trim().is_empty()).enumerate() {
        lines += 1;
        match serde_json::from_str::<serde_json::Value>(l) {
            Err(_) => {
                bad += 1;
                if broken == 0 { broken = n + 1; }
            }
            Ok(j) => {
                /* lines written before the chain existed have no `prev`; from the first chained line on, each must match */
                if let Some(prev) = j.get("prev").and_then(|p| p.as_str()) {
                    let want = last.map(|p| hex_sha(p.as_bytes())).unwrap_or_default();
                    if prev != want && broken == 0 { broken = n + 1; }
                }
            }
        }
        last = Some(l);
    }
    (broken, bad, lines)
}

/* ---------- edits kept beside a saved picture, so photo edits stay editable after saving ---------- */
/* They are filed under the saved picture's SHA-256 (`.edits/<sha>.json` and `<sha>.png`, the picture before the edits):
   if the picture changes in any other way, its SHA-256 changes and the old edits are simply not found. */
const EDITS: &str = ".edits";

fn edits_path(app: &AppHandle, collection: &str, sha: &str, ext: &str) -> Result<PathBuf, String> {
    if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Bad key.".into());
    }
    Ok(existing_dir(app, collection)?.join(EDITS).join(format!("{}.{ext}", sha.to_ascii_lowercase())))
}

/// Headers: x-collection, x-sha (the saved picture's SHA-256). Body: the picture before the edits, as PNG.
#[tauri::command]
pub async fn lib_edits_base(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let h = request.headers();
    let get = |k: &str| pct_decode(h.get(k).and_then(|v| v.to_str().ok()).unwrap_or_default());
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else { return Err("No picture.".into()) };
    let p = edits_path(&app, &get("x-collection"), &get("x-sha"), "png")?;
    std::fs::create_dir_all(p.parent().unwrap_or(&p)).map_err(|e| e.to_string())?;
    write_atomic(&p, &as_png(png)?)
}

#[tauri::command(async)]
pub fn lib_edits_write(app: AppHandle, collection: String, sha: String, json: String) -> Result<(), String> {
    if json.len() > 200 * 1024 * 1024 {
        return Err("Too big.".into());
    }
    let p = edits_path(&app, &collection, &sha, "json")?;
    std::fs::create_dir_all(p.parent().unwrap_or(&p)).map_err(|e| e.to_string())?;
    write_atomic(&p, json.as_bytes())
}

/// The kept edits for a picture with this SHA-256, if any (the list as JSON; its base picture is read separately).
#[tauri::command(async)]
pub fn lib_edits_read(app: AppHandle, collection: String, sha: String) -> Result<Option<String>, String> {
    let p = edits_path(&app, &collection, &sha, "json")?;
    if !p.exists() || !p.with_extension("png").exists() {
        return Ok(None);
    }
    std::fs::read_to_string(p).map(Some).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn lib_edits_png(app: AppHandle, collection: String, sha: String) -> Result<tauri::ipc::Response, String> {
    std::fs::read(edits_path(&app, &collection, &sha, "png")?).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// Kept edits whose picture no longer exists (changed, deleted, emptied from the Recycle bin) are removed.
pub(super) fn prune_edits(dir: &Path, m: &Meta) {
    let Ok(rd) = std::fs::read_dir(dir.join(EDITS)) else { return };
    let keep: std::collections::HashSet<&str> = m.items.iter().map(|i| i.sha256.as_str()).collect();
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let sha = name.split('.').next().unwrap_or_default();
        if !keep.contains(sha) {
            let _ = std::fs::remove_file(e.path());
        }
    }
}
