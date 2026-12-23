// Pictures and collections: listing, reading, naming, saving. Commands that touch files run off the main thread
// (`async`), so a big folder never freezes the capture overlay or Studio.
use super::*;

/// Saves a PNG into a collection as the next number. Returns the new item.
pub fn save_png(app: &AppHandle, collection: &str, png: &[u8], at: Captured) -> Result<Item, String> {
    let it = {
        let _g = lock();
        save_png_locked(app, collection, png, at, false, "taken", "")?
    };
    /* the small picture after the answer: at 4K it takes a tenth of a second */
    let (app, name, file) = (app.clone(), collection.to_string(), it.file.clone());
    std::thread::spawn(move || existing_dir(&app, &name).map(|d| thumb_if_missing(&d, &file)));
    Ok(it)
}

/// Under the lock, so an older picture never comes back as the small one of what was blacked out meanwhile.
pub(super) fn thumb_if_missing(dir: &Path, file: &str) {
    let _g = lock();
    let Ok(t) = sub_dir(dir, THUMBS, false).map(|t| t.join(format!("{file}.jpg"))) else { return };
    if dir.join(file).is_file() && !fresh(&t, &dir.join(file)) && make_thumb(dir, file).is_err() {
        /* damaged: the small picture of what it was would hide that */
        let _ = std::fs::remove_file(t);
    }
}

/// A small picture has the time of the picture it was made from: one replaced from outside gets a new one.
fn fresh(small: &Path, of: &Path) -> bool {
    let at = |p: &Path| std::fs::metadata(p).and_then(|m| m.modified()).ok();
    at(small).is_some() && at(small) == at(of)
}

/// A picture that was not captured here (added from the PC, or several joined): saved like a capture, and recorded in
/// the Evidence history under `action` instead of "taken".
pub fn save_png_as(app: &AppHandle, collection: &str, png: &[u8], action: &str) -> Result<Item, String> {
    let _g = lock();
    save_png_locked(app, collection, png, Captured::default(), false, action, "")
}

/// Like `save_png_as`, for a file from the PC: `source` is the SHA-256 of the file as it was there (before any change to
/// PNG), kept in the history line's `before`.
pub fn save_png_from(app: &AppHandle, collection: &str, png: &[u8], action: &str, source: &str) -> Result<Item, String> {
    let _g = lock();
    save_png_locked(app, collection, png, Captured::default(), false, action, source)
}

/// The first thing saved in a folder that has no list yet: it gets its date and the default mode. Evidence already turned
/// on stays on.
pub(super) fn begin(m: &mut Meta, evidence: bool) {
    if m.created == 0 {
        m.created = now_ms();
        m.evidence |= evidence;
    }
}

/// Whether another picture in the list has this file name, one missing from the folder included: taking a missing
/// original's name would hide that it is gone.
pub(super) fn name_held(m: &Meta, file: &str, new: &str) -> bool {
    m.items.iter().any(|i| i.file != file && i.file.eq_ignore_ascii_case(new))
}

/// Whether the `.scene` under a picture's label is that picture's own: only a drawing or story has one, and never under
/// the names SceneBrick keeps its own notes under.
pub(super) fn owns_scene(dir: &Path, it: &Item) -> bool {
    /* (1.0.0 let a drawing be called Incidents: what is in the file tells whose it is) */
    it.made && (!own_name(&it.label) || std::fs::read_to_string(dir.join(format!("{}.scene", it.label))).is_ok_and(|t| !own_notes(&it.label, &t)))
}

/// Before SceneBrick's own notes are written: something else under their name is never written over. A drawing gets
/// another name, picture and all; a damaged file is kept beside it.
pub(super) fn make_way(dir: &Path, label: &str) -> Result<(), String> {
    let f = dir.join(format!("{label}.scene"));
    let old = match std::fs::read(&f) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e.to_string()),
    };
    if std::str::from_utf8(&old).is_ok_and(|t| own_notes(label, t)) {
        return Ok(());
    }
    let mut m = read_meta(dir)?;
    if let Some(it) = m.items.iter().find(|i| i.label.eq_ignore_ascii_case(label) && owns_scene(dir, i)).map(|i| i.file.clone()) {
        let to = new_label(dir, &m, &format!("{label} drawing"), true)?;
        rename_in(dir, &mut m, &it, to)?;
        return Ok(());
    }
    keep_damaged(&f, &old)
}

fn save_png_locked(app: &AppHandle, collection: &str, png: &[u8], at: Captured, edited: bool, action: &str, source: &str) -> Result<Item, String> {
    let dir = collection_dir(app, collection)?;
    let mut m = read_meta(&dir)?;
    begin(&mut m, settings::load(app).default_mode == "evidence");
    let (w, h) = dims(png)?;
    let mut num = m.next.max(1);
    let file = loop {
        let f = format!("ss{num}.png");
        if !dir.join(&f).exists() {
            break f;
        }
        num = num.checked_add(1).ok_or("This collection has no capture numbers left. Start a new collection.")?;
    };
    let item = Item { file: file.clone(), label: format!("ss{num}"), num, created: now_ms(), sha256: sha(png), w, h, cursor: at.cursor, shot: at.shot, edited, protected: m.evidence && !edited, ..Default::default() };
    write_logged(&dir.join(&file), png, || log(&dir, m.evidence, if edited { "edited copy" } else { action }, &item.file, &item.sha256, source))?;
    m.next = num.saturating_add(1);
    m.place(item.clone());
    write_meta(&dir, &m)?;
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
            collections.push(CollectionInfo { name, count: m.items.len(), bytes: b, evidence: m.evidence, ai: m.ai && !m.evidence, created: m.created });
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
    let listed = std::fs::read(dir.join(META)).ok().and_then(|b| serde_json::from_slice::<Meta>(&b).ok()).unwrap_or_default().items;
    let mut m = read_meta(&dir)?;
    write_meta(&dir, &m)?;
    m.gone = listed.into_iter().filter(|i| !m.items.iter().any(|n| n.file == i.file)).map(|i| i.label).collect();
    Ok(m)
}

/// The picture (or its small thumbnail, made on first use) as raw bytes.
#[tauri::command(async)]
pub fn lib_read(app: AppHandle, collection: String, file: String, thumb: bool) -> Result<tauri::ipc::Response, String> {
    let p = item_path(&app, &collection, &file)?;
    if thumb {
        let dir = p.parent().unwrap_or(&p).to_path_buf();
        let t = sub_dir(&dir, THUMBS, false)?.join(format!("{file}.jpg"));
        if !fresh(&t, &p) {
            thumb_if_missing(&dir, &file);
        }
        if let Ok(b) = std::fs::read(&t) {
            return Ok(tauri::ipc::Response::new(b));
        }
        /* no small one could be made: the whole one, if it is a picture at all */
        let b = std::fs::read(&p).map_err(|e| e.to_string())?;
        return decode(&b).map(|_| tauri::ipc::Response::new(b)).map_err(|_| "damaged".into());
    }
    std::fs::read(&p).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// A new collection. A name already in use gets " (2)", " (3)" …: an existing collection, and its Evidence setting,
/// are never changed from here. Returns the name used.
#[tauri::command(async)]
pub fn lib_new_collection(app: AppHandle, name: String, evidence: bool) -> Result<String, String> {
    let _g = lock();
    let r = root(&app);
    let n = free_collection_name(&r, &name)?;
    let dir = collection_dir(&app, &n)?;
    /* never over another collection's list: that would lose its labels, SHA-256 and Evidence setting */
    if dir.join(META).exists() {
        return Err("A collection with that name is already there. Pick another name.".into());
    }
    let m = Meta { next: 1, evidence, ai: false, ai_since: 0, created: now_ms(), newest: false, gone: vec![], items: vec![] };
    write_meta(&dir, &m)?;
    log(&dir, evidence, "collection made (Evidence)", "", "", "")?;
    Ok(dir.file_name().unwrap_or_default().to_string_lossy().to_string())
}

/// A collection name not in use yet: the name, or "name (2)", "name (3)" … The name is cut short enough that the
/// number always fits, and each try is checked exactly as the folder will be named.
pub(super) fn free_collection_name(r: &Path, name: &str) -> Result<String, String> {
    let first = clean_name(name);
    if first.is_empty() {
        return Err("Give the collection a name.".into());
    }
    let taken = |n: &str| r.join(n).join(META).exists() || r.join(n).read_dir().map(|mut d| d.next().is_some()).unwrap_or(false);
    if !taken(&first) {
        return Ok(first);
    }
    let short: String = first.chars().take(70).collect();
    let short = short.trim_end_matches(['.', ' ']);
    for k in 2..100_000 {
        let n = clean_name(&format!("{short} ({k})"));
        if !n.is_empty() && !taken(&n) {
            return Ok(n);
        }
    }
    Err("Too many collections with that name. Pick another name.".into())
}

#[tauri::command(async)]
pub fn lib_set_active(app: AppHandle, name: String) -> Result<(), String> {
    let dir = collection_dir(&app, &name)?;
    let active = dir.file_name().unwrap_or_default().to_string_lossy().to_string();
    settings::update(&app, |s| s.active = active).map(|_| ())
}

/// Shares a collection with AI apps, or stops.
#[tauri::command(async)]
pub fn lib_set_ai(app: AppHandle, collection: String, on: bool) -> Result<(), String> {
    let _g = lock();
    let dir = existing_dir(&app, &collection)?;
    let mut m = read_meta(&dir)?;
    if on && m.evidence {
        return Err("Evidence collections are never shared with AI apps.".into());
    }
    if on && (!m.ai || m.ai_since == 0) {
        m.ai_since = now_ms();
    }
    m.ai = on;
    if !on {
        crate::door::forget_answers();
    }
    if on {
        /* an AI app is told a collection with a private name by its date: a folder made in Explorer has none yet */
        begin(&mut m, false);
    }
    write_meta(&dir, &m)
}

const DRAFTS: &str = ".drafts";

/// An incident an AI app drafted, kept apart until Studio takes it in: Studio may have the collection's incidents open,
/// and would write over a change made behind its back.
pub fn save_draft(app: &AppHandle, collection: &str, id: &str, json: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 20 || !id.bytes().all(|b| b.is_ascii_alphanumeric()) || json.is_empty() || json.len() > 20_000_000 {
        return Err("Can't save that.".into());
    }
    let _g = lock();
    let d = sub_dir(&existing_dir(app, collection)?, DRAFTS, true)?;
    if std::fs::read_dir(&d).map(|r| r.count()).unwrap_or(0) >= 100 {
        return Err("There are 100 drafts waiting for the person already.".into());
    }
    write_atomic(&d.join(format!("{id}.json")), json.as_bytes())
}

/// The drafts waiting in a collection: each one's id and text.
#[tauri::command(async)]
pub fn lib_drafts(app: AppHandle, collection: String) -> Result<Vec<(String, String)>, String> {
    let Ok(dir) = existing_dir(&app, &collection) else { return Ok(vec![]) };
    let Ok(rd) = std::fs::read_dir(sub_dir(&dir, DRAFTS, false)?) else { return Ok(vec![]) };
    Ok(rd
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let id = name.strip_suffix(".json").filter(|i| !i.is_empty() && i.bytes().all(|b| b.is_ascii_alphanumeric()))?.to_string();
            Some((id, std::fs::read_to_string(e.path()).ok()?))
        })
        .collect())
}

/// Studio has taken a draft in.
#[tauri::command(async)]
pub fn lib_draft_done(app: AppHandle, collection: String, id: String) -> Result<(), String> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err("That is not a draft.".into());
    }
    let _g = lock();
    std::fs::remove_file(sub_dir(&existing_dir(&app, &collection)?, DRAFTS, false)?.join(format!("{id}.json"))).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn lib_set_evidence(app: AppHandle, collection: String, evidence: bool) -> Result<(), String> {
    let _g = lock();
    let dir = existing_dir(&app, &collection)?;
    let mut m = read_meta(&dir)?;
    if m.evidence == evidence {
        return Ok(());
    }
    /* what each picture is now, before anything is written: it can have been changed in another program since it was
       taken, and one that can't be read can't be vouched for */
    let mut now = std::collections::HashMap::new();
    if evidence {
        for i in m.items.iter().filter(|i| !i.edited && !i.made && !i.missing && (!i.protected || i.sha256.is_empty())) {
            let b = std::fs::read(dir.join(&i.file)).map_err(|e| format!("{} can't be read ({e}), so Evidence was not turned on.", i.file))?;
            now.insert(i.file.clone(), sha(&b));
        }
    }
    /* the switch itself is always in the history, so turning Evidence off and back on leaves a trace */
    log(&dir, true, if evidence { "Evidence turned on" } else { "Evidence turned off" }, "", "", "")?;
    begin(&mut m, false);
    m.evidence = evidence;
    m.ai &= !evidence;
    crate::door::forget_answers();
    /* turning it on makes the pictures there originals, each recorded in the history with its SHA-256 as it is now;
       turning it off leaves originals protected */
    if evidence {
        for i in m.items.iter_mut().filter(|i| !i.edited && !i.made && !i.missing) {
            if let Some(s) = now.remove(&i.file) {
                i.sha256 = s;
                log(&dir, true, "original", &i.file, &i.sha256, "")?;
            }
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
    if own_name(&label) {
        return Err(format!("SceneBrick uses the name {label} itself. Pick another name."));
    }
    rename_in(&dir, &mut m, &file, label)
}

fn rename_in(dir: &Path, m: &mut Meta, file: &str, label: String) -> Result<Item, String> {
    let new_name = format!("{label}.{}", file.rsplit_once('.').map(|(_, e)| e).unwrap_or("png"));
    if name_held(m, file, &new_name) {
        return Err(format!("{new_name} is already a picture here. Pick another name."));
    }
    let it = m.items.iter_mut().find(|i| i.file == file).ok_or("That picture is gone.")?;
    /* "ss7" always means capture 7, even after it went to the Recycle bin: no other picture may take that name */
    if capture_number(&label) && !label.eq_ignore_ascii_case(&format!("ss{}", it.num)) {
        return Err(format!("{label} is a capture number. Pick another name."));
    }
    let ext = it.file.rsplit_once('.').map(|(_, e)| e.to_string()).unwrap_or("png".into());
    let new_file = format!("{label}.{ext}");
    /* what was moved, to move back if the history can't be written: from, to */
    let mut moved: Vec<(PathBuf, PathBuf)> = vec![];
    if new_file != it.file {
        /* a change of capitals only is the same file to Windows, so it is not "already there" */
        if !new_file.eq_ignore_ascii_case(&it.file) && dir.join(&new_file).exists() {
            return Err(format!("{new_file} already exists here."));
        }
        /* a drawing's editable file moves first; if the picture then cannot move, the drawing file moves back */
        let old_scene = dir.join(format!("{}.scene", it.label));
        let new_scene = dir.join(format!("{label}.scene"));
        let scene = owns_scene(dir, it) && old_scene.exists();
        if scene {
            if new_scene.exists() && !label.eq_ignore_ascii_case(&it.label) {
                return Err(format!("A drawing named {label} is already here."));
            }
            std::fs::rename(&old_scene, &new_scene).map_err(|e| format!("The drawing could not be renamed: {e}"))?;
            moved.push((old_scene.clone(), new_scene.clone()));
        }
        if let Err(e) = std::fs::rename(dir.join(&it.file), dir.join(&new_file)) {
            if scene {
                let _ = std::fs::rename(&new_scene, &old_scene);
            }
            return Err(e.to_string());
        }
        moved.push((dir.join(&it.file), dir.join(&new_file)));
        if let Ok(td) = sub_dir(dir, THUMBS, false) {
            let (from, to) = (td.join(format!("{}.jpg", it.file)), td.join(format!("{new_file}.jpg")));
            if std::fs::rename(&from, &to).is_ok() {
                moved.push((from, to));
            }
        }
        it.file = new_file;
    }
    it.label = label;
    it.renamed = true;
    let out = it.clone();
    /* an original keeps its history under its new name, even with Evidence turned off */
    let evidence = m.evidence || out.protected;
    let back = || {
        for (from, to) in moved.iter().rev() {
            let _ = std::fs::rename(to, from);
        }
    };
    log(dir, evidence, "renamed", &out.file, &out.sha256, file).inspect_err(|_| back())?;
    /* the list could not be written: the files go back, and the history says so */
    write_meta(dir, m).inspect_err(|_| {
        back();
        let _ = log(dir, evidence, "renamed", file, &out.sha256, &out.file);
    })?;
    Ok(out)
}

/// "ss7" (any `ss<digits>`): a capture's own name, which no other picture may take.
pub(super) fn capture_number(label: &str) -> bool {
    label.get(..2).is_some_and(|p| p.eq_ignore_ascii_case("ss")) && !label[2..].is_empty() && label[2..].chars().all(|c| c.is_ascii_digit())
}

/// The label and number for a picture saved under its own name. "ss7" always means capture 7, even after it went to
/// the Recycle bin, so a drawing may not take a capture number. A picture brought in from a project or a run keeps its
/// "ss7" while 7 is still free here (it becomes number 7); otherwise it is saved as "ss7 (imported)".
pub(super) fn named_number(label: &str, imported: bool, next: u32) -> Result<(String, u32), String> {
    if own_name(label) {
        return if imported { Ok((format!("{label} (imported)"), next)) } else { Err(format!("SceneBrick uses the name {label} itself. Pick another name.")) };
    }
    if !capture_number(label) {
        return Ok((label.to_string(), next));
    }
    if !imported {
        return Err(format!("{label} is a capture number. Pick another name."));
    }
    /* a number far past this collection's own (a crafted "ss4294967294") would use up the numbers: it is kept as a name */
    let near = |n: u32| u64::from(n) < u64::from(next) + 1_000_000;
    match label[2..].parse::<u32>().ok().filter(|n| *n >= next && near(*n) && *n < u32::MAX) {
        Some(n) => Ok((format!("ss{n}"), n)),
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

/// The text read from a picture, with the SHA-256 of the picture it was read from.
#[derive(serde::Deserialize)]
pub struct ReadText {
    file: String,
    sha: String,
    text: String,
}

/// Keeps the text read from pictures, many in one write: Read all goes through thousands. A picture that is gone, or was
/// saved again while it was being read (a black-out), keeps none of it. Returns the files it was kept for.
#[tauri::command(async)]
pub fn lib_set_texts(app: AppHandle, collection: String, texts: Vec<ReadText>) -> Result<Vec<String>, String> {
    let _g = lock();
    let dir = existing_dir(&app, &collection)?;
    let mut m = read_meta(&dir)?;
    let kept = put_texts(&mut m.items, texts);
    write_meta(&dir, &m)?;
    Ok(kept)
}

pub(crate) fn put_texts(items: &mut [Item], texts: Vec<ReadText>) -> Vec<String> {
    let mut by: std::collections::HashMap<String, ReadText> = texts.into_iter().map(|t| (t.file.clone(), t)).collect();
    let mut kept = vec![];
    for i in items {
        if let Some(t) = by.remove(&i.file).filter(|t| t.sha == i.sha256) {
            i.text = Some(t.text.chars().take(200_000).collect());
            kept.push(i.file.clone());
        }
    }
    kept
}

#[tauri::command(async)]
pub fn lib_reorder(app: AppHandle, collection: String, files: Vec<String>, newest: Option<bool>) -> Result<(), String> {
    let _g = lock();
    let dir = existing_dir(&app, &collection)?;
    let mut m = read_meta(&dir)?;
    reorder_items(&mut m.items, &files);
    m.newest = newest.unwrap_or(m.newest);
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

fn replace_locked(app: &AppHandle, collection: &str, file: &str, png: &[u8], keep: bool) -> Result<Item, String> {
    let dir = existing_dir(app, collection)?;
    let mut m = read_meta(&dir)?;
    let pos = m.items.iter().position(|i| i.file == file);
    let is_png = file.to_lowercase().ends_with(".png");
    /* an Evidence original is never written, whatever the collection's mode is now */
    let editable = pos.map(|p| may_overwrite(&m, &m.items[p])).unwrap_or(false);
    if !editable || !is_png {
        let before = pos.map(|p| m.items[p].sha256.clone()).unwrap_or_default();
        let protected = pos.map(|p| m.items[p].protected).unwrap_or(false);
        let it = save_png_locked(app, collection, png, Captured::default(), true, "", "")?;
        log(&dir, m.evidence || protected, "edited copy of", file, &it.sha256, &before)?;
        return Ok(it);
    }
    let it = &mut m.items[pos.unwrap_or(0)];
    let (w, h) = dims(png)?;
    let before = it.sha256.clone();
    let new_sha = sha(png);
    if keep {
        recycle::keep_copy(&root(app), &dir, collection, it)?;
    }
    write_logged(&dir.join(&it.file), png, || log(&dir, m.evidence, "edited copy updated", &it.file, &new_sha, &before))?;
    it.sha256 = new_sha;
    if (it.w, it.h) != (w, h) {
        /* cropped or resized: the click's place is not known any more, and a ring in the wrong place misleads */
        it.cursor = None;
    }
    it.w = w;
    it.h = h;
    /* read from the picture as it was: what is blacked out now must not stay findable */
    let had_text = it.text.take().is_some();
    it.kept = true;
    let out = it.clone();
    write_meta(&dir, &m)?;
    if had_text {
        /* the list's backup held that text: a password covered now would stay readable there */
        backup_now(&dir, &m);
    }
    let _ = make_thumb(&dir, &out.file);
    /* the picture kept from before its edits goes now: what this save covered must not stay readable beside it */
    prune_edits(&dir, &m);
    Ok(out)
}

/// Headers: x-collection, x-file (both encodeURIComponent).
#[tauri::command]
pub async fn lib_replace(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<Item, String> {
    let h = request.headers();
    let get = |k: &str| pct_decode(h.get(k).and_then(|v| v.to_str().ok()).unwrap_or_default());
    let (collection, file, was) = (get("x-collection"), get("x-file"), get("x-was"));
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else { return Err("No picture.".into()) };
    let png = as_png(png)?;
    let _g = lock();
    if file.is_empty() {
        return save_png_locked(&app, &collection, &png, Captured::default(), true, "", "");
    }
    /* changed by another program since it was opened here: that work is not written over unasked */
    if !was.is_empty() && std::fs::read(existing_dir(&app, &collection)?.join(check_file(&file)?)).is_ok_and(|b| sha(&b) != was) {
        return Err("changed outside".into());
    }
    replace_locked(&app, &collection, &file, &png, get("x-keep") == "1")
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
    replace_locked(app, &collection, &name.to_string_lossy(), &as_png(png)?, false).map(Some)
}

/// Details from a project file, cut to what a real capture could hold.
fn short_shot(s: ShotInfo) -> ShotInfo {
    let cut = |t: String| t.chars().filter(|c| !c.is_control()).take(100).collect();
    ShotInfo { app: cut(s.app), version: cut(s.version), how: cut(s.how), scale: if s.scale.is_finite() { s.scale.clamp(0.0, 10.0) } else { 0.0 }, taken: s.taken }
}

/// Whether a click stands on a picture of this size.
pub(super) fn on_picture(c: (i32, i32), w: u32, h: u32) -> bool {
    c.0 >= 0 && c.1 >= 0 && (c.0 as u32) < w && (c.1 as u32) < h
}

/// Saves a drawing or story picture under its own name. A name taken by a capture or another picture is refused, so a
/// screenshot can never be replaced this way; the same drawing (it has a `.scene` beside it) is updated. Headers:
/// x-collection, x-label, and for imported pictures x-created (ms), x-made ("1": a drawing or story, it has its
/// `.scene`), x-sha (the SHA-256 the project recorded; a picture that does not match says so in the history), x-shot
/// (where the capture came from, as the project recorded it) and x-cursor ("x,y": where the click was).
#[tauri::command]
pub async fn lib_save_named(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<Item, String> {
    let h = request.headers();
    let get = |k: &str| pct_decode(h.get(k).and_then(|v| v.to_str().ok()).unwrap_or_default());
    let collection = get("x-collection");
    let label = clean_name(&get("x-label"));
    let created = get("x-created").parse::<u64>().ok().filter(|t| *t > 0);
    let drawing = get("x-made") == "1";
    let shot = serde_json::from_str::<ShotInfo>(&get("x-shot")).ok().map(short_shot);
    let cursor = get("x-cursor").split_once(',').and_then(|(x, y)| Some((x.parse::<i32>().ok()?, y.parse::<i32>().ok()?)));
    let recorded = get("x-sha").to_ascii_lowercase();
    let recorded = if recorded.len() == 64 && recorded.bytes().all(|b| b.is_ascii_hexdigit()) { recorded } else { String::new() };
    if label.is_empty() {
        return Err("Give it a name.".into());
    }
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("No picture.".into()) };
    /* a picture with its own date comes from a project file: checked in full like any picture from outside */
    let png = if created.is_some() { as_png_checked(bytes)? } else { as_png(bytes)? };
    /* the project recorded the SHA-256 of the file as it was there, before any change to PNG */
    let mismatch = !recorded.is_empty() && sha(bytes) != recorded;
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let mut m = read_meta(&dir)?;
    begin(&mut m, settings::load(&app).default_mode == "evidence");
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
        it.text = None;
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
    /* an imported drawing or story stays a drawing (its `.scene` comes with it); an imported picture is an original */
    let made = !imported || drawing;
    let it = Item { file: file.clone(), label, num, renamed: true, created: created.unwrap_or_else(now_ms), sha256: sha(&png), w, h: hh, made, protected: imported && !made && m.evidence, shot: shot.filter(|_| imported), cursor: cursor.filter(|c| imported && on_picture(*c, w, hh)), ..Default::default() };
    let action = match (imported, mismatch) {
        (false, _) => "added".to_string(),
        (true, false) => if made { "imported drawing" } else { "imported" }.to_string(),
        (true, true) => format!("{}, did not match the recorded SHA-256 {recorded}", if made { "imported drawing" } else { "imported" }),
    };
    write_logged(&dir.join(&file), &png, || log(&dir, m.evidence, &action, &it.file, &it.sha256, ""))?;
    m.next = m.next.max(num.saturating_add(1));
    m.place(it.clone());
    write_meta(&dir, &m)?;
    let _ = make_thumb(&dir, &file);
    Ok(it)
}

/// A story an AI app made: its scenes and its picture under a free name, never over anything that is there.
pub fn save_story(app: &AppHandle, collection: &str, title: &str, json: &str, poster: &[u8]) -> Result<Item, String> {
    let label = lib_scene_write(app.clone(), collection.into(), title.into(), json.into(), Some("next".into()))?;
    let _g = lock();
    let dir = collection_dir(app, collection)?;
    let save = || {
        let mut m = read_meta(&dir)?;
        let (label, num) = named_number(&label, false, m.next.max(1))?;
        let file = format!("{label}.png");
        if dir.join(&file).exists() || m.items.iter().any(|i| i.file.eq_ignore_ascii_case(&file)) {
            return Err(format!("A file named {file} is already here. Pick another name."));
        }
        let (w, h) = dims(poster)?;
        let it = Item { file: file.clone(), label, num, renamed: true, created: now_ms(), sha256: sha(poster), w, h, made: true, ..Default::default() };
        write_logged(&dir.join(&file), poster, || log(&dir, m.evidence, "a story, made by an AI app", &it.file, &it.sha256, ""))?;
        m.next = m.next.max(num.saturating_add(1));
        m.place(it.clone());
        write_meta(&dir, &m)?;
        let _ = make_thumb(&dir, &file);
        Ok(it)
    };
    /* scenes with no picture would never be seen */
    save().inspect_err(|_| {
        let _ = std::fs::remove_file(dir.join(format!("{label}.scene")));
    })
}

/// What is hidden in incidents, as one number: the person's own words and the areas they covered.
fn hidden_in(json: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let v: serde_json::Value = serde_json::from_str(json).unwrap_or_default();
    let mut h = std::hash::DefaultHasher::new();
    for i in v["list"].as_array().into_iter().flatten() {
        let masks = i["shots"].as_array().into_iter().flatten().filter(|s| s["masks"].as_array().is_some_and(|m| !m.is_empty()));
        for s in std::iter::once(i["terms"].to_string()).chain(masks.map(|s| format!("{} {}", s["file"], s["masks"]))).filter(|s| s != "null" && s != "\"\"") {
            s.hash(&mut h);
        }
    }
    h.finish()
}

/// Whether this is what SceneBrick itself keeps under that name ("Incidents", "Tutorial").
pub(crate) fn own_notes(label: &str, json: &str) -> bool {
    #[derive(serde::Deserialize)]
    struct Kind {
        kind: String,
    }
    serde_json::from_str::<Kind>(json).is_ok_and(|k| k.kind.eq_ignore_ascii_case(label.trim()))
}

/// The name a new drawing or story gets, as its files will be called. A name in use is refused, or with `next` becomes
/// "name 2", "name 3" … "Map: a" and "Map a" are the same file, so this is decided here and not by the page.
pub(super) fn new_label(dir: &Path, m: &Meta, name: &str, next: bool) -> Result<String, String> {
    let first = clean_name(name);
    if first.is_empty() {
        return Err("Give it a name.".into());
    }
    named_number(&first, false, 1)?;
    let taken = |l: &str| {
        let png = format!("{l}.png");
        m.items.iter().any(|i| i.label.eq_ignore_ascii_case(l) || i.file.eq_ignore_ascii_case(&png)) || dir.join(&png).exists() || dir.join(format!("{l}.scene")).exists()
    };
    if !taken(&first) {
        return Ok(first);
    }
    if !next {
        return Err(format!("{first} is already here. Pick another name."));
    }
    let short: String = first.chars().take(70).collect();
    (2..100_000).map(|k| clean_name(&format!("{short} {k}"))).find(|l| !taken(l)).ok_or_else(|| "Too many with that name. Pick another name.".into())
}

/// A drawing or story's own file (`<label>.scene`, JSON) beside its picture, so it can be opened and edited again.
/// `new`: a first save, which never lands on anything that is there: "ask" refuses a taken name, "next" takes the next
/// free one. Returns the name used.
#[tauri::command(async)]
pub fn lib_scene_write(app: AppHandle, collection: String, label: String, json: String, new: Option<String>) -> Result<String, String> {
    let _g = lock();
    let dir = collection_dir(&app, &collection)?;
    let label = clean_name(&label);
    if label.is_empty() || json.len() > 200 * 1024 * 1024 {
        return Err("Can't save that.".into());
    }
    /* SceneBrick's own notes are kept this way too: only they may be written under their names, or a drawing called
       "Incidents" would take the place of every incident here */
    if own_name(&label) && !own_notes(&label, &json) {
        return Err(format!("SceneBrick uses the name {label} itself. Pick another name."));
    }
    /* a drawing file is never put beside a picture that is not a drawing: that would let it be written over */
    if own_name(&label) {
        make_way(&dir, &label)?;
    }
    let m = read_meta(&dir)?;
    let label = match new.as_deref() {
        Some(how) => new_label(&dir, &m, &label, how == "next")?,
        None => label,
    };
    let same = || m.items.iter().filter(|i| i.label.eq_ignore_ascii_case(&label));
    if !own_name(&label) && same().next().is_some() && !same().any(|i| i.made) {
        return Err(format!("{label} is a picture, not a drawing. Save the drawing under another name."));
    }
    let f = dir.join(format!("{label}.scene"));
    /* what the person hides in an incident holds for answers AI apps were given before, too */
    let hides = m.ai && label.eq_ignore_ascii_case("Incidents") && std::fs::read_to_string(&f).map_or(0, |t| hidden_in(&t)) != hidden_in(&json);
    write_atomic(&f, json.as_bytes())?;
    if hides {
        crate::door::forget_answers();
    }
    Ok(label)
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
    /// Originals someone deleted on purpose, by the name they had.
    pub deleted: Vec<String>,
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
    verify_dir(&existing_dir(&app, &collection)?)
}

/// Verify is driven by the history, not the list file (plain JSON anyone can edit): every file the history recorded
/// must be there with the SHA-256 it last recorded for it (following renames), an original never changes, and an
/// original in the list that the history never recorded is reported, not trusted.
pub(super) fn verify_dir(dir: &Path) -> Result<Verify, String> {
    let m = {
        let _g = lock();
        read_meta(dir)?
    };
    let mut v = Verify::default();
    let text = history::history_text(dir);
    let hist = history::replay(&text);
    v.deleted = hist.deleted.iter().map(|r| r.file.clone()).collect();
    let mut recs: Vec<&history::Rec> = hist.files.values().collect();
    recs.sort_by(|a, b| a.file.cmp(&b.file));
    for r in recs {
        let listed = m.items.iter().find(|i| i.file.eq_ignore_ascii_case(&r.file));
        match std::fs::read(dir.join(&r.file)) {
            /* renamed or restored without ever having a SHA-256: there is nothing to check it against */
            Ok(_) if r.sha.is_empty() && listed.is_none_or(|i| i.sha256.is_empty()) => v.unrecorded.push(r.file.clone()),
            Ok(b) => {
                v.checked += 1;
                let now = sha(&b);
                /* a copy or drawing changed with Evidence off was not logged: its list entry may know the new hash */
                let ok = now == r.sha || (!r.original && listed.is_some_and(|i| !i.sha256.is_empty() && i.sha256 == now));
                if !ok {
                    v.changed.push(r.file.clone());
                }
            }
            /* a copy or drawing deleted here with Evidence off left no line, and is not in the list any more */
            /* an original, or one still in the list, must be there */
            Err(_) if r.original || listed.is_some() => v.missing.push(r.file.clone()),
            Err(_) => {}
        }
    }
    for i in &m.items {
        if hist.files.contains_key(&i.file.to_lowercase()) {
            continue;
        }
        if i.protected {
            /* an original the history never recorded: its hash is only the list's word, but one that differs says enough */
            if !i.sha256.is_empty() && std::fs::read(dir.join(&i.file)).is_ok_and(|b| sha(&b) != i.sha256) {
                v.changed.push(i.file.clone());
                continue;
            }
            v.unrecorded.push(i.file.clone());
            continue;
        }
        if i.missing {
            v.missing.push(i.file.clone());
            continue;
        }
        if i.sha256.is_empty() {
            /* put into the folder by hand: said, or a report would cover it */
            v.unrecorded.push(i.file.clone());
            continue;
        }
        v.checked += 1;
        match std::fs::read(dir.join(&i.file)) {
            Ok(b) if sha(&b) == i.sha256 => {}
            Ok(_) => v.changed.push(i.file.clone()),
            Err(_) => v.missing.push(i.file.clone()),
        }
    }
    (v.broken_at, v.unreadable, v.lines) = check_chain(&text);
    /* an Evidence collection, or one holding originals, with no history at all: it was deleted or emptied */
    if v.lines == 0 && (m.evidence || m.items.iter().any(|i| i.protected)) {
        v.broken_at = 1;
    }
    v.fingerprint = text.lines().rfind(|l| !l.trim().is_empty()).map(|l| sha(l.as_bytes())).unwrap_or_default();
    Ok(v)
}

/// The history's chain: (first broken line or 0, unreadable lines, lines).
pub(super) fn check_chain(text: &str) -> (usize, usize, usize) {
    let (mut broken, mut bad, mut lines) = (0, 0, 0);
    let mut last: Option<&str> = None;
    let mut chained = false;
    for (n, l) in text.lines().filter(|l| !l.trim().is_empty()).enumerate() {
        lines += 1;
        match serde_json::from_str::<serde_json::Value>(l) {
            Err(_) => {
                bad += 1;
                if broken == 0 { broken = n + 1; }
            }
            Ok(j) => {
                /* lines written before the chain existed have no `prev`; from the first chained line on, each must match */
                /* once one line is chained, every later line must be too: removing `prev` can't hide a change */
                match j.get("prev").and_then(|p| p.as_str()) {
                    Some(prev) => {
                        chained = true;
                        let want = last.map(|p| hex_sha(p.as_bytes())).unwrap_or_default();
                        if prev != want && broken == 0 { broken = n + 1; }
                    }
                    None => {
                        if chained && broken == 0 { broken = n + 1; }
                    }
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
    Ok(sub_dir(&existing_dir(app, collection)?, EDITS, false)?.join(format!("{}.{ext}", sha.to_ascii_lowercase())))
}

/// Makes the `.edits` folder a kept-edits file goes into, refused if it is a link to somewhere else.
fn make_edits_dir(p: &Path) -> Result<(), String> {
    let coll = p.parent().and_then(|d| d.parent()).ok_or("Bad key.")?;
    sub_dir(coll, EDITS, true).map(|_| ())
}

/// Headers: x-collection, x-sha (the saved picture's SHA-256). Body: the picture before the edits, as PNG.
#[tauri::command]
pub async fn lib_edits_base(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let h = request.headers();
    let get = |k: &str| pct_decode(h.get(k).and_then(|v| v.to_str().ok()).unwrap_or_default());
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else { return Err("No picture.".into()) };
    let p = edits_path(&app, &get("x-collection"), &get("x-sha"), "png")?;
    make_edits_dir(&p)?;
    write_atomic(&p, &as_png(png)?)
}

#[tauri::command(async)]
pub fn lib_edits_write(app: AppHandle, collection: String, sha: String, json: String) -> Result<(), String> {
    if json.len() > 200 * 1024 * 1024 {
        return Err("Too big.".into());
    }
    let p = edits_path(&app, &collection, &sha, "json")?;
    make_edits_dir(&p)?;
    write_atomic(&p, json.as_bytes())
}

/// The same for a capture: the picture without the marks that can still be moved, and those marks.
pub fn keep_marks(app: &AppHandle, collection: &str, sha: &str, json: &str, png: &[u8]) -> Result<(), String> {
    let _g = lock();
    let p = edits_path(app, collection, sha, "json")?;
    /* deleted, moved or blacked out meanwhile: nothing of it is left behind */
    if !read_meta(&existing_dir(app, collection)?)?.items.iter().any(|i| i.sha256 == sha && !i.protected) {
        return Ok(());
    }
    make_edits_dir(&p)?;
    write_atomic(&p.with_extension("png"), png)?;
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
    let Ok(d) = sub_dir(dir, EDITS, false) else { return };
    let Ok(rd) = std::fs::read_dir(d) else { return };
    let keep: std::collections::HashSet<&str> = m.items.iter().map(|i| i.sha256.as_str()).collect();
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let sha = name.split('.').next().unwrap_or_default();
        if !keep.contains(sha) {
            let _ = std::fs::remove_file(e.path());
        }
    }
}
