// Tidying up: pictures to another collection, and collections renamed or deleted. Stories that show a moved picture
// follow it. Evidence stays where it is: its pictures are not moved out, and its history is never thrown away.
use super::items::{capture_number, name_held, owns_scene, prune_edits};
use super::*;

/// Where a picture (collection, file) is now, if it moved.
type Now<'a> = &'a dyn Fn(&str, &str) -> Option<(String, String)>;

/// Every story that points at a picture, in every collection: `now` says where the picture is, if it moved.
fn repoint(root: &Path, now: impl Fn(&str, &str) -> Option<(String, String)>) {
    fn walk(v: &mut serde_json::Value, now: Now) -> bool {
        match v {
            serde_json::Value::Array(a) => a.iter_mut().fold(false, |t, x| walk(x, now) | t),
            serde_json::Value::Object(o) => {
                let to = match (o.get("collection").and_then(|c| c.as_str()), o.get("file").and_then(|f| f.as_str())) {
                    (Some(c), Some(f)) => now(c, f),
                    _ => None,
                };
                if let Some((c, f)) = to {
                    o.insert("collection".into(), c.into());
                    o.insert("file".into(), f.into());
                    return true;
                }
                o.values_mut().fold(false, |t, x| walk(x, now) | t)
            }
            _ => false,
        }
    }
    for dir in std::fs::read_dir(root).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir() && inside(root, p)) {
        for f in std::fs::read_dir(&dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "scene")) {
            let Some(mut v) = std::fs::read(&f).ok().filter(|b| b.windows(7).any(|w| w == b"\"story\"")).and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok()) else { continue };
            if walk(&mut v, &now) {
                let _ = serde_json::to_vec(&v).map_err(|e| e.to_string()).and_then(|b| write_atomic(&f, &b));
            }
        }
    }
}

/// One picture (and a drawing's editable file) from one collection's folder and list to another's. A capture takes the
/// next number there; a name of its own stays, with a number behind it when it is taken.
fn move_one(from: &Path, a: &mut Meta, to: &Path, b: &mut Meta, file: &str) -> Result<String, String> {
    let pos = a.items.iter().position(|i| i.file == file).ok_or("That picture is gone.")?;
    let old = a.items[pos].clone();
    if a.evidence || old.protected {
        return Err(format!("{} is Evidence and stays where it is.", old.label));
    }
    let ext = old.file.rsplit_once('.').map(|(_, e)| e.to_string()).unwrap_or("png".into());
    let mut num = b.next.max(1);
    let own = !capture_number(&old.label);
    let taken = |label: &str| to.join(format!("{label}.{ext}")).exists() || name_held(b, "", &format!("{label}.{ext}")) || to.join(format!("{label}.scene")).exists();
    let label = if own {
        let mut l = old.label.clone();
        let mut k = 2;
        while taken(&l) {
            l = format!("{} ({k})", old.label);
            k += 1;
        }
        l
    } else {
        while taken(&format!("ss{num}")) {
            num = num.checked_add(1).ok_or("That collection has no capture numbers left.")?;
        }
        format!("ss{num}")
    };
    let new = format!("{label}.{ext}");
    /* into Evidence it becomes an original, as it is now */
    let protect = b.evidence && !old.edited && !old.made;
    let sha256 = if b.evidence { sha(&std::fs::read(from.join(file)).map_err(|e| e.to_string())?) } else { old.sha256.clone() };
    let scene = owns_scene(from, &old).then(|| (from.join(format!("{}.scene", old.label)), to.join(format!("{label}.scene")))).filter(|(f, _)| f.exists());
    std::fs::rename(from.join(file), to.join(&new)).map_err(|e| format!("{file} could not be moved (is it open in another app?): {e}"))?;
    let back = || {
        let _ = std::fs::rename(to.join(&new), from.join(file));
    };
    if let Some((f, t)) = &scene {
        std::fs::rename(f, t).inspect_err(|_| back()).map_err(|e| format!("The drawing could not be moved: {e}"))?;
    }
    if let Err(e) = log(to, b.evidence, if protect { "original" } else { "moved in" }, &new, &sha256, "") {
        if let Some((f, t)) = &scene {
            let _ = std::fs::rename(t, f);
        }
        back();
        return Err(e);
    }
    if let (Ok(x), Ok(y)) = (sub_dir(from, THUMBS, false), sub_dir(to, THUMBS, true)) {
        let _ = std::fs::rename(x.join(format!("{file}.jpg")), y.join(format!("{new}.jpg")));
    }
    a.items.remove(pos);
    b.next = b.next.max(num.saturating_add(1));
    b.items.push(Item { file: new.clone(), label, num, sha256, protected: protect, kept: true, ..old });
    Ok(new)
}

/// Moves pictures to another collection. Those that can't be moved stay, and the first reason is told.
#[tauri::command(async)]
pub fn lib_move(app: AppHandle, collection: String, to: String, files: Vec<String>) -> Result<usize, String> {
    let _g = lock();
    let r = root(&app);
    let (from, dest) = (existing_dir(&app, &collection)?, existing_dir(&app, &to)?);
    if from == dest {
        return Err("They are in that collection already.".into());
    }
    let (mut a, mut b) = (read_meta(&from)?, read_meta(&dest)?);
    begin(&mut b, false);
    let (mut moved, mut err) = (std::collections::HashMap::new(), None);
    for f in &files {
        match move_one(&from, &mut a, &dest, &mut b, f) {
            Ok(n) => drop(moved.insert(f.clone(), n)),
            Err(e) => drop(err.get_or_insert(e)),
        }
    }
    /* the list they arrive in first: a picture is never in neither */
    write_meta(&dest, &b)?;
    write_meta(&from, &a)?;
    prune_edits(&from, &a);
    let name = |d: &Path| d.file_name().unwrap_or_default().to_string_lossy().to_string();
    let (was, is) = (name(&from), name(&dest));
    if !moved.is_empty() {
        repoint(&r, |c, f| if c == was { moved.get(f).map(|n| (is.clone(), n.clone())) } else { None });
    }
    match err {
        Some(e) if moved.is_empty() => Err(e),
        _ => Ok(moved.len()),
    }
}

/// Another name for a collection: its folder is renamed, and what points at it follows. Returns the name used.
#[tauri::command(async)]
pub fn lib_rename_collection(app: AppHandle, name: String, to: String) -> Result<String, String> {
    let _g = lock();
    let r = root(&app);
    let dir = existing_dir(&app, &name)?;
    let was = dir.file_name().unwrap_or_default().to_string_lossy().to_string();
    let new = clean_name(&to);
    if new.is_empty() {
        return Err("Type a name.".into());
    }
    if new == was {
        return Ok(was);
    }
    /* a change of capitals only is the same folder to Windows */
    if !new.eq_ignore_ascii_case(&was) && r.join(&new).exists() {
        return Err(format!("There is a collection called {new} already."));
    }
    let evidence = read_meta(&dir)?.evidence;
    std::fs::rename(&dir, r.join(&new)).map_err(|e| format!("The folder could not be renamed (is a file in it open?): {e}"))?;
    if let Err(e) = log(&r.join(&new), evidence, "collection renamed", "", "", &was) {
        let _ = std::fs::rename(r.join(&new), &dir);
        return Err(e);
    }
    /* deleted pictures go back to it under its new name */
    if let Ok(mut idx) = recycle::recycle_index(&r) {
        if idx.iter().any(|x| x.collection == was) {
            idx.iter_mut().filter(|x| x.collection == was).for_each(|x| x.collection = new.clone());
            recycle::write_recycle(&r, &idx)?;
        }
    }
    repoint(&r, |c, f| (c == was).then(|| (new.clone(), f.to_string())));
    settings::update(&app, |s| {
        if s.active == was {
            s.active = new.clone();
        }
    })?;
    Ok(new)
}

/// What is left in a collection's folder that is the person's own.
fn leftovers(dir: &Path) -> Result<usize, String> {
    let rd = std::fs::read_dir(dir).map_err(|e| e.to_string())?;
    Ok(rd.flatten().filter(|e| !e.file_name().to_string_lossy().starts_with('.') && e.file_name() != "Tutorial.scene" && !e.file_name().eq_ignore_ascii_case("desktop.ini") && !e.file_name().eq_ignore_ascii_case("thumbs.db")).count())
}

/// The newest ordinary collection in the screenshots folder.
fn next_active(root: &Path) -> Option<String> {
    let dirs = std::fs::read_dir(root).ok()?.flatten().filter(|e| e.path().is_dir());
    dirs.map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
        .filter(|(n, d)| !n.starts_with('.') && !d.join(HISTORY).exists())
        .filter_map(|(n, d)| read_meta(&d).ok().filter(|m| !m.evidence).map(|m| (m.created, n)))
        .max()
        .map(|(_, n)| n)
}

/// Deletes an empty collection. Pictures go first (to the Recycle bin or another collection); Evidence keeps its history.
#[tauri::command(async)]
pub fn lib_delete_collection(app: AppHandle, name: String) -> Result<(), String> {
    let _g = lock();
    let r = root(&app);
    let dir = existing_dir(&app, &name)?;
    let m = read_meta(&dir)?;
    let was = dir.file_name().unwrap_or_default().to_string_lossy().to_string();
    if m.evidence || dir.join(HISTORY).exists() {
        return Err("An Evidence collection keeps its history and can't be deleted.".into());
    }
    if !m.items.is_empty() || leftovers(&dir)? > 0 {
        return Err("Only an empty collection can be deleted. Move or delete what is in it first.".into());
    }
    if sub_dir(&dir, ".drafts", false).is_ok_and(|d| d.read_dir().is_ok_and(|mut x| x.next().is_some())) {
        return Err("An AI app's draft is waiting in it. Open Incidents there first.".into());
    }
    std::fs::remove_dir_all(&dir).map_err(|e| format!("The folder could not be deleted: {e}"))?;
    /* the newest ordinary one takes over, or none: today's then. Never Evidence, where everyday captures would be kept for good */
    let next = next_active(&r);
    settings::update(&app, |s| {
        if s.active == was {
            s.active = next.unwrap_or_default();
        }
    })
    .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png() -> Vec<u8> {
        let mut b = vec![];
        image::DynamicImage::new_rgb8(8, 8).write_to(&mut std::io::Cursor::new(&mut b), image::ImageFormat::Png).unwrap();
        b
    }

    #[test]
    fn a_picture_moves_with_its_stories_and_evidence_stays() {
        let r = std::env::temp_dir().join(format!("sb-move-{}", now_ms()));
        let (a, b) = (r.join("A"), r.join("B"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        for f in ["ss1.png", "Plan.png", "ss2.png"] {
            std::fs::write(a.join(f), png()).unwrap();
        }
        std::fs::write(b.join("Plan.png"), png()).unwrap();
        std::fs::write(a.join("Plan.scene"), "{}").unwrap();
        std::fs::write(b.join("Tale.scene"), r#"{"kind":"story","scenes":[{"ref":{"collection":"A","file":"ss1.png"}},{"ref":{"collection":"A","file":"other.png"}}]}"#).unwrap();
        let it = |f: &str, num, made, protected| Item { file: f.into(), label: f.trim_end_matches(".png").into(), num, made, protected, ..Default::default() };
        let mut ma = Meta { next: 3, items: vec![it("ss1.png", 1, false, false), it("Plan.png", 0, true, false), it("ss2.png", 2, false, true)], ..Default::default() };
        let mut mb = Meta { next: 7, items: vec![it("Plan.png", 0, true, false)], ..Default::default() };
        assert_eq!(move_one(&a, &mut ma, &b, &mut mb, "ss1.png").unwrap(), "ss7.png");
        assert_eq!(mb.next, 8);
        assert_eq!(move_one(&a, &mut ma, &b, &mut mb, "Plan.png").unwrap(), "Plan (2).png");
        assert!(b.join("Plan (2).scene").exists() && !a.join("Plan.scene").exists());
        assert!(move_one(&a, &mut ma, &b, &mut mb, "ss2.png").is_err() && a.join("ss2.png").exists());
        assert_eq!((ma.items.len(), mb.items.len()), (1, 3));
        repoint(&r, |c, f| (c == "A" && f == "ss1.png").then(|| ("B".into(), "ss7.png".into())));
        let t = std::fs::read_to_string(b.join("Tale.scene")).unwrap();
        assert!(t.contains("ss7.png") && t.contains("other.png") && !t.contains("ss1.png"));
        assert_eq!(leftovers(&a).unwrap(), 1);
        let _ = std::fs::remove_dir_all(&r);
    }
}
