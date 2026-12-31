// What a start of SceneBrick asks for, from its command line: Explorer's right-click entries, Send to, the taskbar's
// jump list, a double-clicked picture, or the Start menu. The first start and every later one (handed over by the
// single-instance plugin) go through here, so each entry behaves the same whether SceneBrick was running or not.
use tauri::{AppHandle, Emitter};

#[derive(Debug, PartialEq)]
pub enum Act {
    /// Quick view (or Edit, if Settings say pictures open there).
    View(String),
    Edit(Vec<String>),
    /// Into the active collection, with a note saying so; Studio stays closed.
    Add(Vec<String>),
    Batch(Vec<String>),
    Capture(String),
    /// Desk and Live Draw, for a desktop that presses SceneBrick's keys (Linux on Wayland).
    Desk,
    LiveDraw,
    /// Studio, with any files it was given (projects, several pictures).
    Studio(Vec<String>),
    /// Started with Windows: the tray only.
    Tray,
    /// An AI app's diagram (see mcp.rs): Draw opens with it.
    Diagram(String),
}

/// What a second start was asked, from the folder it was in: "picture.png" is a file there, not in the running SceneBrick's.
pub fn from(folder: &str, args: impl Iterator<Item = String>) -> Vec<String> {
    args.map(|a| {
        let there = std::path::Path::new(folder).join(&a);
        if a.starts_with("--") || std::path::Path::new(&a).is_absolute() || !there.is_file() { a } else { there.to_string_lossy().into_owned() }
    })
    .collect()
}

/// Reads the arguments after the program's own name.
pub fn parse(args: &[String]) -> Act {
    let flag = |f: &str| args.iter().any(|a| a == f);
    let files: Vec<String> = args.iter().filter(|a| !a.starts_with("--") && std::path::Path::new(a.as_str()).is_file()).cloned().collect();
    if let Some(i) = args.iter().position(|a| a == "--diagram") {
        let text = args.get(i + 1).map(String::as_str).unwrap_or("");
        if let Ok(t) = crate::door::diagram_text(text) {
            return Act::Diagram(t.to_string());
        }
    }
    if let Some(i) = args.iter().position(|a| a == "--capture") {
        let mode = args.get(i + 1).map(String::as_str).filter(|m| ["region", "window", "screen"].contains(m)).unwrap_or("region");
        return Act::Capture(mode.to_string());
    }
    if flag("--desk") {
        return Act::Desk;
    }
    if flag("--livedraw") {
        return Act::LiveDraw;
    }
    let pictures: Vec<String> = files.iter().filter(|f| crate::viewer::is_picture(f)).cloned().collect();
    if flag("--batch") {
        return Act::Batch(pictures);
    }
    if flag("--add") {
        return Act::Add(pictures);
    }
    if flag("--edit") {
        return Act::Edit(files);
    }
    if flag("--view") || (files.len() == 1 && pictures.len() == 1) {
        if let Some(p) = pictures.into_iter().next() {
            return Act::View(p);
        }
    }
    if files.is_empty() && flag("--tray") {
        return Act::Tray;
    }
    Act::Studio(files)
}

/// Pictures sent with "Add to SceneBrick", and when the last one arrived (set while a group is being gathered).
static ADD: std::sync::Mutex<(Vec<String>, Option<std::time::Instant>)> = std::sync::Mutex::new((Vec::new(), None));

/// An AI app's diagram, taken by Draw.
static DIAGRAM: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

#[tauri::command]
pub fn diagram_take() -> String {
    std::mem::take(&mut *DIAGRAM.lock().unwrap())
}

/// Batch's list from Explorer, taken by the Batch page.
pub static BATCH: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

#[tauri::command]
pub fn batch_take() -> Vec<String> {
    let files = std::mem::take(&mut *BATCH.lock().unwrap());
    crate::studio::allow(&files);
    files
}

pub fn run(app: &AppHandle, act: Act) {
    match act {
        Act::Tray => {}
        Act::Capture(mode) => crate::capture::start(app, &mode),
        Act::Desk => crate::desk::toggle(app),
        Act::LiveDraw => crate::livedraw::key(app),
        Act::View(p) if crate::settings::load(app).open_with != "edit" => crate::viewer::open(app, p),
        Act::View(p) => to_studio(app, vec![p]),
        Act::Edit(files) | Act::Studio(files) => to_studio(app, files),
        Act::Batch(files) => {
            BATCH.lock().unwrap().extend(files);
            crate::studio::open(app, Some("batch".into()));
            let _ = app.emit("batch-files", ());
        }
        Act::Diagram(text) => {
            *DIAGRAM.lock().unwrap() = text;
            crate::studio::open(app, Some("draw/diagram".into()));
        }
        Act::Add(files) => {
            /* Explorer starts SceneBrick once for each selected picture: they are gathered until none has arrived for
               half a second, then added together with one note, off the main thread */
            if files.is_empty() {
                return;
            }
            let mut q = ADD.lock().unwrap();
            q.0.extend(files);
            let first = q.1.is_none();
            q.1 = Some(std::time::Instant::now());
            if first {
                let a = app.clone();
                std::thread::spawn(move || loop {
                    std::thread::sleep(std::time::Duration::from_millis(100));
                    let mut q = ADD.lock().unwrap();
                    if q.1.is_some_and(|t| t.elapsed() >= std::time::Duration::from_millis(500)) {
                        q.1 = None;
                        let files = std::mem::take(&mut q.0);
                        drop(q);
                        add(&a, files);
                        break;
                    }
                });
            }
        }
    }
}

fn to_studio(app: &AppHandle, files: Vec<String>) {
    let any = !files.is_empty();
    crate::studio::PENDING.lock().unwrap().extend(files);
    crate::studio::open(app, None);
    if any {
        /* a Studio that is already open picks them up now; a new one takes them as it starts */
        let _ = app.emit("open-files", ());
    }
}

fn add(app: &AppHandle, files: Vec<String>) {
    let coll = crate::library::active_name(app);
    let (mut done, mut last, mut failed) = (0, String::new(), 0);
    for f in files.iter().take(500) {
        let name = std::path::Path::new(f).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        match std::fs::read(f).map_err(|e| e.to_string()).and_then(|b| crate::share::add_one(app, &coll, &name, &b)) {
            Ok(it) => { done += 1; last = it.file; }
            Err(_) => failed += 1,
        }
    }
    let _ = app.emit("library-changed", &coll);
    let text = match (done, failed) {
        (0, _) => "Nothing could be added.".to_string(),
        (1, 0) => format!("Added to {coll}"),
        (n, 0) => format!("{n} added to {coll}"),
        (n, f) => format!("{n} added to {coll}, {f} could not be"),
    };
    crate::note::show(app, crate::note::Note { text, collection: coll, file: if done == 1 { last } else { String::new() }, secs: 0 });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_alone_is_a_file_in_the_folder_it_was_typed_in() {
        let d = std::env::temp_dir().join(format!("sb-from-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("a.png"), b"x").unwrap();
        let got = from(&d.to_string_lossy(), ["--view", "a.png", "b.png"].iter().map(|s| s.to_string()));
        assert_eq!(got, ["--view".to_string(), d.join("a.png").to_string_lossy().into_owned(), "b.png".into()]);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn reads_what_explorer_and_the_jump_list_send() {
        let dir = std::env::temp_dir().join(format!("sb-launch-{}", crate::library::now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let (a, b, p) = (dir.join("a.png"), dir.join("b.JPG"), dir.join("x.scenebrick"));
        for f in [&a, &b, &p] {
            std::fs::write(f, b"x").unwrap();
        }
        let s = |v: &[&std::path::Path]| v.iter().map(|p| p.to_string_lossy().to_string()).collect::<Vec<_>>();
        let args = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(parse(&args(&["--capture", "window"])), Act::Capture("window".into()));
        assert_eq!(parse(&args(&["--capture", "evil"])), Act::Capture("region".into()));
        assert_eq!(parse(&s(&[&a])), Act::View(s(&[&a])[0].clone()));
        assert_eq!(parse(&[vec!["--batch".to_string()], s(&[&a, &b, &p])].concat()), Act::Batch(s(&[&a, &b])));
        assert_eq!(parse(&[vec!["--add".to_string()], s(&[&a, &p])].concat()), Act::Add(s(&[&a])));
        assert_eq!(parse(&[vec!["--edit".to_string()], s(&[&a])].concat()), Act::Edit(s(&[&a])));
        assert_eq!(parse(&s(&[&p])), Act::Studio(s(&[&p])));
        assert_eq!(parse(&s(&[&a, &b])), Act::Studio(s(&[&a, &b])));
        assert_eq!(parse(&args(&["--tray"])), Act::Tray);
        assert_eq!(parse(&[]), Act::Studio(vec![]));
        /* an AI app's diagram opens Draw; an empty one is nothing */
        assert_eq!(parse(&args(&["--diagram", "graph LR
A-->B"])), Act::Diagram("graph LR
A-->B".into()));
        assert_eq!(parse(&args(&["--diagram", " "])), Act::Studio(vec![]));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
