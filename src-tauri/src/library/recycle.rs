// The Recycle bin (`.recycle` in the screenshots folder) and the clean-up that runs at start.
use super::*;

/// The bin's list. A damaged list is an error (so nothing writes over it), not an empty bin.
pub(super) fn recycle_index(root: &Path) -> Result<Vec<Recycled>, String> {
    match std::fs::read(root.join(RECYCLE).join("index.json")) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(e.to_string()),
        Ok(b) => serde_json::from_slice(&b).map_err(|_| "The Recycle bin's list is damaged.".to_string()),
    }
}

fn write_recycle(root: &Path, v: &[Recycled]) -> Result<(), String> {
    let d = root.join(RECYCLE);
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    write_atomic(&d.join("index.json"), &serde_json::to_vec_pretty(v).map_err(|e| e.to_string())?)
}

/// Moves one picture (and a drawing's `.scene`) into the bin. The file moves first: if Windows refuses (the picture is
/// open in another app), the list and the history are left as they were.
pub(super) fn recycle_one(root: &Path, dir: &Path, collection: &str, m: &mut Meta, idx: &mut Vec<Recycled>, file: &str) -> Result<(), String> {
    let pos = m.items.iter().position(|i| i.file == file).ok_or("That picture is gone.")?;
    let d = root.join(RECYCLE);
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    let num = m.items[pos].num;
    let mut id = format!("{}-{num}", now_ms());
    let mut k = 1;
    while d.join(&id).exists() {
        id = format!("{}-{num}-{k}", now_ms());
        k += 1;
    }
    std::fs::rename(dir.join(file), d.join(&id)).map_err(|e| format!("{file} could not be moved (is it open in another app?): {e}"))?;
    let item = m.items.remove(pos);
    let scene = dir.join(format!("{}.scene", item.label));
    let binned_scene = d.join(format!("{id}.scene"));
    let scene_moved = scene.exists() && std::fs::rename(&scene, &binned_scene).is_ok();
    let _ = std::fs::remove_file(dir.join(THUMBS).join(format!("{}.jpg", item.file)));
    let evidence = m.evidence || item.protected;
    if let Err(e) = log(dir, evidence, "deleted", &item.file, &item.sha256, "") {
        /* no history line, no delete: the picture and its drawing file go back where they were */
        let _ = std::fs::rename(d.join(&id), dir.join(&item.file));
        if scene_moved {
            let _ = std::fs::rename(&binned_scene, &scene);
        }
        m.items.insert(pos, item);
        return Err(e);
    }
    idx.push(Recycled { id, collection: collection.to_string(), item, deleted: now_ms(), evidence });
    Ok(())
}

#[tauri::command(async)]
pub fn lib_delete(app: AppHandle, collection: String, files: Vec<String>) -> Result<(), String> {
    let _g = lock();
    let dir = existing_dir(&app, &collection)?;
    let r = root(&app);
    let mut m = read_meta(&dir)?;
    let mut idx = recycle_index(&r)?;
    let mut err = None;
    for f in files {
        if let Err(e) = recycle_one(&r, &dir, &collection, &mut m, &mut idx, &f) {
            err = Some(e);
        }
    }
    write_recycle(&r, &idx)?;
    write_meta(&dir, &m)?;
    /* kept edits hold the picture as it was before its edits: they go with the picture, not at the next start */
    prune_edits(&dir, &m);
    err.map_or(Ok(()), Err)
}

#[tauri::command(async)]
pub fn lib_recycle(app: AppHandle) -> Vec<Recycled> {
    let mut v = recycle_index(&root(&app)).unwrap_or_default();
    v.sort_by_key(|r| std::cmp::Reverse(r.deleted));
    v
}

#[tauri::command(async)]
pub fn lib_recycle_read(app: AppHandle, id: String) -> Result<tauri::ipc::Response, String> {
    let r = root(&app);
    let p = r.join(RECYCLE).join(check_file(&id)?);
    if !inside(&r, &p) {
        return Err("Not in the Recycle bin.".into());
    }
    std::fs::read(p).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// Puts a picture back where it was. Its number stays; the name gets " (restored)" if the old one is taken.
#[tauri::command(async)]
pub fn lib_restore(app: AppHandle, id: String) -> Result<(), String> {
    let _g = lock();
    let r = root(&app);
    let mut idx = recycle_index(&r)?;
    let pos = idx.iter().position(|x| x.id == id).ok_or("Already gone.")?;
    let rec = idx[pos].clone();
    /* the bin's list may have come from elsewhere: its names can't point outside the folder */
    check_file(&rec.id)?;
    check_file(&rec.item.file)?;
    let dir = collection_dir(&app, &rec.collection)?;
    let mut m = read_meta(&dir)?;
    let mut item = rec.item.clone();
    item.label = safe_label(&item.label, &item.file);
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
    idx.remove(pos);
    let scene = r.join(RECYCLE).join(format!("{}.scene", rec.id));
    if scene.exists() {
        let _ = std::fs::rename(&scene, dir.join(format!("{}.scene", item.label)));
    }
    insert_by_num(&mut m.items, item.clone());
    write_meta(&dir, &m)?;
    log(&dir, m.evidence || item.protected, "restored", &item.file, &item.sha256, "")?;
    let _ = make_thumb(&dir, &item.file);
    write_recycle(&r, &idx)
}

/// A restored picture goes back among its neighbours by number, without re-sorting an order the person chose.
pub(super) fn insert_by_num(items: &mut Vec<Item>, item: Item) {
    let at = if item.num > 0 { items.iter().position(|i| i.num > item.num).unwrap_or(items.len()) } else { items.len() };
    items.insert(at, item);
}

fn purge_files(r: &Path, id: &str) {
    if check_file(id).is_ok() {
        let _ = std::fs::remove_file(r.join(RECYCLE).join(id));
        let _ = std::fs::remove_file(r.join(RECYCLE).join(format!("{id}.scene")));
    }
}

/// Deletes from the Recycle bin for good: the given ids, or everything when `all` is set.
#[tauri::command(async)]
pub fn lib_purge(app: AppHandle, ids: Vec<String>, all: bool) -> Result<(), String> {
    let _g = lock();
    let r = root(&app);
    let (gone, keep): (Vec<_>, Vec<_>) = recycle_index(&r)?.into_iter().partition(|x| all || ids.contains(&x.id));
    for g in gone {
        purge_files(&r, &g.id);
    }
    write_recycle(&r, &keep)
}

/// Runs at start: empties the Recycle bin of anything older than 30 days, and (if the person turned it on) moves old
/// captures into the Recycle bin. Only pictures SceneBrick took itself are cleaned up, never Evidence, never pictures
/// put into the folder by hand, never folders SceneBrick did not make.
pub fn housekeeping(app: &AppHandle) {
    let _g = lock();
    let r = root(app);
    let cut = now_ms().saturating_sub(RECYCLE_DAYS * 86_400_000);
    if let Ok(idx) = recycle_index(&r) {
        let (old, keep): (Vec<_>, Vec<_>) = idx.into_iter().partition(|x| x.deleted < cut && !x.evidence);
        for o in &old {
            purge_files(&r, &o.id);
        }
        if !old.is_empty() {
            let _ = write_recycle(&r, &keep);
        }
    }
    let days = settings::load(app).autoclean_days;
    let cut = if days == 0 { 0 } else { now_ms().saturating_sub(days as u64 * 86_400_000) };
    let Ok(mut idx) = recycle_index(&r) else { return };
    let Ok(rd) = std::fs::read_dir(&r) else { return };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let dir = e.path();
        if name.starts_with('.') || !dir.is_dir() || !dir.join(META).exists() {
            continue;
        }
        sweep_tmp(&dir);
        let Ok(mut m) = read_meta(&dir) else { continue };
        let old = auto_clean(&m, cut);
        for f in &old {
            let _ = recycle_one(&r, &dir, &name, &mut m, &mut idx, f);
        }
        if !old.is_empty() {
            let _ = write_meta(&dir, &m);
        }
        prune_edits(&dir, &m);
    }
    let _ = write_recycle(&r, &idx);
    /* copies made for the Share panel last time */
    use tauri::Manager;
    if let Ok(c) = app.path().app_cache_dir() {
        let _ = std::fs::remove_dir_all(c.join("share"));
    }
}

/// Half-written files (`.name.tmp`) a crash or a power cut left behind, here and in the thumbnail and kept-edits
/// folders. Only ones older than an hour, so a save happening right now is never touched.
pub(crate) fn sweep_tmp(dir: &Path) {
    let hour_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
    for d in [dir.to_path_buf(), dir.join(THUMBS), dir.join(".edits")] {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            let old = e.metadata().and_then(|m| m.modified()).is_ok_and(|t| t < hour_ago);
            if n.starts_with('.') && n.ends_with(".tmp") && old {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

/// The pictures auto clean-up may move to the Recycle bin: old, unnamed captures only. Never anything in an Evidence
/// collection, never a protected original, never a picture someone named. `cut` 0 means clean-up is off.
pub(crate) fn auto_clean(m: &Meta, cut: u64) -> Vec<String> {
    if m.evidence {
        return vec![];
    }
    m.items
        .iter()
        .filter(|i| i.num > 0 && !i.renamed && !i.protected && !i.sha256.is_empty() && i.created > 0 && i.created < cut)
        .map(|i| i.file.clone())
        .collect()
}
