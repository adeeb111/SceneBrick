// The Recycle bin (`.recycle` in the screenshots folder) and the clean-up that runs at start.
use super::*;

/// The bin's list. A damaged list is an error (so nothing writes over it), not an empty bin.
pub(super) fn recycle_index(root: &Path) -> Result<Vec<Recycled>, String> {
    match std::fs::read(sub_dir(root, RECYCLE, false)?.join("index.json")) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(e.to_string()),
        Ok(b) => serde_json::from_slice(&b).map_err(|_| "The Recycle bin's list is damaged.".to_string()),
    }
}

pub(super) fn write_recycle(root: &Path, v: &[Recycled]) -> Result<(), String> {
    let d = sub_dir(root, RECYCLE, true)?;
    write_atomic(&d.join("index.json"), &serde_json::to_vec_pretty(v).map_err(|e| e.to_string())?)
}

/// Moves one picture (and a drawing's `.scene`) into the bin. The file moves first: if Windows refuses (the picture is
/// open in another app), the list and the history are left as they were. The bin's list is written before the history
/// line, so a picture is never in the bin without being listed there.
pub(super) fn recycle_one(root: &Path, dir: &Path, collection: &str, m: &mut Meta, idx: &mut Vec<Recycled>, file: &str) -> Result<(), String> {
    let pos = m.items.iter().position(|i| i.file == file).ok_or("That picture is gone.")?;
    let d = sub_dir(root, RECYCLE, true)?;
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
    let scene_moved = owns_scene(dir, &item) && scene.exists() && std::fs::rename(&scene, &binned_scene).is_ok();
    if let Ok(td) = sub_dir(dir, THUMBS, false) {
        let _ = std::fs::remove_file(td.join(format!("{}.jpg", item.file)));
    }
    let evidence = m.evidence || item.protected;
    let (sha256, name) = (item.sha256.clone(), item.file.clone());
    idx.push(Recycled { id: id.clone(), collection: collection.to_string(), item, deleted: now_ms(), evidence });
    let done = write_recycle(root, idx).and_then(|_| log(dir, evidence, "deleted", &name, &sha256, ""));
    if let Err(e) = done {
        /* no bin list or no history line, no delete: the picture and its drawing file go back where they were */
        let _ = std::fs::rename(d.join(&id), dir.join(&name));
        if scene_moved {
            let _ = std::fs::rename(&binned_scene, &scene);
        }
        let back = idx.pop().map(|r| r.item).unwrap_or_default();
        let _ = write_recycle(root, idx);
        m.items.insert(pos, back);
        return Err(e);
    }
    Ok(())
}

/// A copy of a picture about to be saved over goes into the bin, as if it had been deleted: 30 days to bring it back.
/// It has no number: that stays with the picture.
pub(super) fn keep_copy(root: &Path, dir: &Path, collection: &str, item: &Item) -> Result<(), String> {
    let d = sub_dir(root, RECYCLE, true)?;
    let mut idx = recycle_index(root)?;
    let mut k = 0;
    let id = loop {
        let id = format!("{}-0-{k}", now_ms());
        if !d.join(&id).exists() {
            break id;
        }
        k += 1;
    };
    std::fs::copy(dir.join(&item.file), d.join(&id)).map_err(|e| format!("The picture could not be kept in the Recycle bin: {e}"))?;
    idx.push(Recycled { id: id.clone(), collection: collection.to_string(), item: Item { num: 0, ..item.clone() }, deleted: now_ms(), evidence: false });
    write_recycle(root, &idx).inspect_err(|_| {
        let _ = std::fs::remove_file(d.join(&id));
    })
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

/// A small picture for the bin's page: whole screenshots would hold hundreds of megabytes there.
#[tauri::command(async)]
pub fn lib_recycle_read(app: AppHandle, id: String) -> Result<tauri::ipc::Response, String> {
    let r = root(&app);
    let p = sub_dir(&r, RECYCLE, false)?.join(check_file(&id)?);
    if !inside(&r, &p) {
        return Err("Not in the Recycle bin.".into());
    }
    let small = decode(&std::fs::read(p).map_err(|e| e.to_string())?)?.thumbnail(480, 480).to_rgb8();
    let mut out = vec![];
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 85).encode_image(&small).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(out))
}

/// Puts a picture back where it was. Its number stays unless another picture has it now; the name gets " (restored)"
/// if the old one is taken.
#[tauri::command(async)]
pub fn lib_restore(app: AppHandle, id: String) -> Result<(), String> {
    let _g = lock();
    let r = root(&app);
    let mut idx = recycle_index(&r)?;
    let bin = sub_dir(&r, RECYCLE, false)?;
    let pos = idx.iter().position(|x| x.id == id).ok_or("Already gone.")?;
    let rec = idx[pos].clone();
    /* the bin's list may have come from elsewhere: its names can't point outside the folder */
    check_file(&rec.id)?;
    check_file(&rec.item.file)?;
    let dir = collection_dir(&app, &rec.collection)?;
    let mut m = read_meta(&dir)?;
    let mut item = Item { kept: true, ..rec.item.clone() };
    item.label = safe_label(&item.label, &item.file);
    let (stem, ext) = item.file.rsplit_once('.').map(|(a, b)| (a.to_string(), b.to_string())).unwrap_or((item.file.clone(), "png".into()));
    let label = item.label.clone();
    /* a delete cut off halfway left it in the list: that entry is this picture, not another one */
    m.items.retain(|i| !(i.file == item.file && i.num == item.num && i.sha256 == item.sha256 && !dir.join(&i.file).exists()));
    let scene = bin.join(format!("{}.scene", rec.id));
    let mut k = 1;
    while dir.join(&item.file).exists() || name_held(&m, "", &item.file) || (scene.exists() && dir.join(format!("{}.scene", item.label)).exists()) {
        let tag = if k == 1 { " (restored)".to_string() } else { format!(" (restored {k})") };
        item.file = format!("{stem}{tag}.{ext}");
        item.label = format!("{label}{tag}");
        k += 1;
    }
    /* its number is taken meanwhile (a file put back by hand): a new one, as numbers are never shared */
    if item.num > 0 && m.items.iter().any(|i| i.num == item.num) {
        item.num = m.next.max(1);
        m.next = item.num.saturating_add(1);
    }
    std::fs::rename(bin.join(&rec.id), dir.join(&item.file)).map_err(|e| e.to_string())?;
    let scene_to = dir.join(format!("{}.scene", item.label));
    let scene_moved = scene.exists() && std::fs::rename(&scene, &scene_to).is_ok();
    /* no history line, no restore: the picture goes back into the bin */
    if let Err(e) = log(&dir, m.evidence || item.protected, "restored", &item.file, &item.sha256, "") {
        let _ = std::fs::rename(dir.join(&item.file), bin.join(&rec.id));
        if scene_moved {
            let _ = std::fs::rename(&scene_to, &scene);
        }
        return Err(e);
    }
    idx.remove(pos);
    insert_by_num(&mut m.items, item.clone());
    write_meta(&dir, &m)?;
    let _ = make_thumb(&dir, &item.file);
    write_recycle(&r, &idx)
}

/// A restored picture goes back among its neighbours by number, without re-sorting an order the person chose.
pub(super) fn insert_by_num(items: &mut Vec<Item>, item: Item) {
    let at = if item.num > 0 { items.iter().position(|i| i.num > item.num).unwrap_or(items.len()) } else { items.len() };
    items.insert(at, item);
}

/// Deletes a picture in the bin for good. `record` runs once Windows has let go of the file and before it is gone; if
/// that or the delete fails the picture is still there, and stays listed.
pub(super) fn purge_files(r: &Path, id: &str, record: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    /* never through a link: that would delete files somewhere else */
    let bin = sub_dir(r, RECYCLE, false)?;
    check_file(id)?;
    let (pic, going) = (bin.join(id), bin.join(format!("{id}.gone")));
    let there = pic.exists();
    if there {
        std::fs::rename(&pic, &going).map_err(|e| format!("A picture could not be deleted (is it open in another app?): {e}"))?;
    }
    record().and_then(|_| if there { std::fs::remove_file(&going).map_err(|e| e.to_string()) } else { Ok(()) }).inspect_err(|_| {
        let _ = std::fs::rename(&going, &pic);
    })?;
    if !there {
        /* left by a delete that was cut off */
        let _ = std::fs::remove_file(&going);
    }
    let _ = std::fs::remove_file(bin.join(format!("{id}.scene")));
    Ok(())
}

/// Deletes from the Recycle bin for good: the given ids, or everything when `all` is set.
#[tauri::command(async)]
pub fn lib_purge(app: AppHandle, ids: Vec<String>, all: bool) -> Result<(), String> {
    let _g = lock();
    let r = root(&app);
    let (gone, mut keep): (Vec<_>, Vec<_>) = recycle_index(&r)?.into_iter().partition(|x| all || ids.contains(&x.id));
    let mut err = None;
    for g in gone {
        /* an Evidence original deleted for good leaves a line in its collection's history; without it, it stays */
        let record = || {
            let name = clean_name(&g.collection);
            let dir = r.join(&name);
            if (g.evidence || g.item.protected) && !name.is_empty() && dir.join(META).exists() && inside(&r, &dir) {
                log(&dir, true, "deleted for good", &g.item.file, &g.item.sha256, "")?;
            }
            Ok(())
        };
        if let Err(e) = purge_files(&r, &g.id, record) {
            err = Some(e);
            keep.push(g);
        }
    }
    write_recycle(&r, &keep)?;
    err.map_or(Ok(()), Err)
}

/// Runs soon after the start and then once a day: empties the Recycle bin of anything older than 30 days, and (if the person turned it on) moves old
/// captures into the Recycle bin. Only pictures SceneBrick took itself are cleaned up, never Evidence, never pictures
/// put into the folder by hand, never folders SceneBrick did not make.
pub fn housekeeping(app: &AppHandle) {
    let r = root(app);
    let cut = now_ms().saturating_sub(RECYCLE_DAYS * 86_400_000);
    let bin = lock();
    if let Ok(idx) = recycle_index(&r) {
        let had = idx.len();
        /* one that can't be deleted now stays listed for the next time */
        let keep: Vec<_> = idx.into_iter().filter(|x| x.deleted >= cut || x.evidence || purge_files(&r, &x.id, || Ok(())).is_err()).collect();
        if keep.len() < had {
            let _ = write_recycle(&r, &keep);
        }
    }
    drop(bin);
    let days = settings::load(app).autoclean_days;
    let cut = if days == 0 { 0 } else { now_ms().saturating_sub(days as u64 * 86_400_000) };
    let Ok(rd) = std::fs::read_dir(&r) else { return };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let dir = e.path();
        if name.starts_with('.') || !dir.is_dir() || is_link(&dir) || !dir.join(META).exists() {
            continue;
        }
        /* one collection at a time, so a capture never waits for all of them */
        let _g = lock();
        sweep_tmp(&dir);
        let Ok(mut m) = read_meta(&dir) else { continue };
        let mut old = auto_clean(&m, cut, "");
        old.retain(|f| !changed_later(&dir, &m, f));
        if !old.is_empty() {
            unused(&r, &dir, &name, &mut old);
        }
        if !old.is_empty() {
            let Ok(mut idx) = recycle_index(&r) else { continue };
            for f in &old {
                let _ = recycle_one(&r, &dir, &name, &mut m, &mut idx, f);
            }
            let _ = write_meta(&dir, &m);
            let _ = write_recycle(&r, &idx);
        }
        prune_edits(&dir, &m);
    }
    crate::share::clean_old(app);
}

/// Half-written files (`.name.tmp`) a crash or a power cut left behind, here and in the thumbnail and kept-edits
/// folders. Only ones older than an hour, so a save happening right now is never touched.
pub(crate) fn sweep_tmp(dir: &Path) {
    let hour_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
    for d in [dir.to_path_buf(), dir.join(THUMBS), dir.join(".edits")] {
        if is_link(&d) {
            continue;
        }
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

/// Written again well after it was taken: edited, also by 1.0.0, which did not write that down.
pub(super) fn changed_later(dir: &Path, m: &Meta, file: &str) -> bool {
    let at = std::fs::metadata(dir.join(file)).and_then(|d| d.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
    m.items.iter().any(|i| i.file == file && at > i.created.saturating_add(10_000))
}

/// Leaves only those no incident, tutorial, story, drawing or waiting draft shows. A story can show pictures of another
/// collection: it names that one too. What can't be read may show any of them.
pub(super) fn unused(root: &Path, dir: &Path, name: &str, old: &mut Vec<String>) {
    let quoted = |s: &str| serde_json::to_string(s).unwrap_or_default();
    let here = quoted(name);
    let Ok(rd) = std::fs::read_dir(root) else { return old.clear() };
    for d in rd.flatten().map(|e| e.path()).filter(|d| d.is_dir() && !is_link(d)) {
        let own = d.file_name() == dir.file_name();
        for d in [d.clone(), d.join(".drafts")] {
            for f in std::fs::read_dir(&d).into_iter().flatten().flatten().map(|e| e.path()) {
                if old.is_empty() {
                    return;
                }
                if !f.extension().is_some_and(|x| x.eq_ignore_ascii_case("scene") || x.eq_ignore_ascii_case("json")) || f.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')) {
                    continue;
                }
                match std::fs::read_to_string(&f) {
                    Ok(t) if own || t.contains(&here) => old.retain(|o| !t.contains(&quoted(o))),
                    Ok(_) => {}
                    Err(_) => old.clear(),
                }
            }
        }
    }
}

/// The pictures auto clean-up may move to the Recycle bin: old captures nobody did anything with. One with a caption, an
/// edit, a place in an incident, tutorial or story (`used`), or taken back from the bin stays. Never anything in an Evidence
/// collection, never a protected original, never a picture someone named. `cut` 0 means clean-up is off.
pub(crate) fn auto_clean(m: &Meta, cut: u64, used: &str) -> Vec<String> {
    if m.evidence {
        return vec![];
    }
    m.items
        .iter()
        .filter(|i| i.num > 0 && !i.renamed && !i.protected && !i.kept && i.caption.trim().is_empty() && !i.sha256.is_empty() && i.created > 0 && i.created < cut)
        .filter(|i| !used.contains(&format!("\"{}\"", i.file)))
        .map(|i| i.file.clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A picture saved over is in the bin as it was, and the one in the collection keeps its place and number.
    #[test]
    fn a_picture_saved_over_is_kept_in_the_bin() {
        let r = std::env::temp_dir().join(format!("sb-keep-{}", std::process::id()));
        let dir = r.join("Case");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("ss1.png"), b"before").unwrap();
        let it = Item { file: "ss1.png".into(), label: "ss1".into(), num: 1, ..Default::default() };
        keep_copy(&r, &dir, "Case", &it).unwrap();
        keep_copy(&r, &dir, "Case", &it).unwrap();
        let idx = recycle_index(&r).unwrap();
        assert_eq!(idx.len(), 2);
        assert_ne!(idx[0].id, idx[1].id);
        assert_eq!((idx[0].item.num, idx[0].item.file.as_str(), idx[0].collection.as_str()), (0, "ss1.png", "Case"));
        assert_eq!(std::fs::read(r.join(RECYCLE).join(&idx[0].id)).unwrap(), b"before");
        assert!(dir.join("ss1.png").exists());
        let _ = std::fs::remove_dir_all(&r);
    }
}
