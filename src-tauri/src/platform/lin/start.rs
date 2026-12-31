// Starting with the computer, opening things, and the Trash.
use super::desktop::{run, wayland};
use std::path::{Path, PathBuf};

/// The installed menu entry's file (packaging/).
pub const APP_FILE: &str = "SceneBrick.desktop";

/// Before the first window. A window can't be put over a whole monitor, or stay on top, by itself on Wayland: SceneBrick
/// is shown through XWayland there. What it captures still comes from the desktop itself.
pub fn before_windows() {
    if wayland() && std::env::var_os("DISPLAY").is_some() && std::env::var_os("GDK_BACKEND").is_none() {
        std::env::set_var("GDK_BACKEND", "x11");
    }
}

/// The program as a person starts it: an AppImage is the file itself, not where it is unpacked while it runs.
pub fn exe() -> PathBuf {
    std::env::var_os("APPIMAGE").map(PathBuf::from).filter(|p| p.is_absolute()).or_else(|| std::env::current_exe().ok()).unwrap_or_else(|| "scenebrick".into())
}
pub fn exe_words() -> String {
    let e = exe().to_string_lossy().to_string();
    if e == "/usr/bin/scenebrick" { "scenebrick".into() } else if e.contains([' ', '"', '\\', '$', '`']) { format!("\"{}\"", e.replace(['"', '\\', '$', '`'], "")) } else { e }
}
fn autostart_file() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("autostart").join(APP_FILE))
}
pub fn autostart_on() -> Option<bool> {
    autostart_file().map(|f| f.is_file())
}
pub fn set_autostart(on: bool) -> Result<(), String> {
    let f = autostart_file().ok_or("No settings folder.")?;
    if !on {
        return match std::fs::remove_file(&f) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        };
    }
    std::fs::create_dir_all(f.parent().unwrap_or(Path::new("/"))).map_err(|e| e.to_string())?;
    crate::library::write_atomic(&f, format!("[Desktop Entry]\nType=Application\nName=SceneBrick\nExec={} --tray\nIcon=scenebrick\nX-GNOME-Autostart-enabled=true\n", exe_words()).as_bytes())
}

/// To the desktop's Trash, where it can be put back from.
pub fn recycle(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    if run("gio", &["trash", "--", path]).is_some() && !p.exists() {
        return Ok(());
    }
    Err("That picture could not be moved to the Trash.".into())
}

/// SceneBrick becomes the program that shows pictures. Only when it is installed: the system goes by its menu entry.
pub fn open_default_apps() -> Result<(), String> {
    let kinds = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp"];
    let here = ["/usr/share/applications", "/usr/local/share/applications"].iter().map(PathBuf::from).chain(dirs::data_dir().map(|d| d.join("applications"))).map(|d| Some(d.join(APP_FILE)).filter(|f| f.is_file())).find_map(|f| f);
    let name = here.as_ref().and_then(|f| f.file_name()).map(|n| n.to_string_lossy().to_string()).ok_or("This works once SceneBrick is installed from its package.")?;
    let mut args = vec!["default", name.as_str()];
    args.extend(kinds);
    run("xdg-mime", &args).map(|_| ()).ok_or("The desktop did not take it. Right-click a picture, Open with, and pick SceneBrick there.".into())
}

/// Where PDFBrick is, if it is installed.
pub fn pdfbrick_exe() -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?).map(|d| d.join("pdfbrick")).find(|p| p.is_file())
}

pub fn open_path(p: &Path) -> Result<(), String> {
    open(p.as_os_str())
}

/// `url` was checked: a web address.
pub fn open_link(url: &str) -> Result<(), String> {
    open(url.as_ref())
}

fn open(what: &std::ffi::OsStr) -> Result<(), String> {
    let mut c = std::process::Command::new("xdg-open").arg(what).spawn().map_err(|e| e.to_string())?;
    /* it ends by itself; waited for, so that nothing of it stays in the list of programs */
    std::thread::spawn(move || c.wait());
    Ok(())
}

/// To the front, with the keyboard.
pub fn front(w: &tauri::WebviewWindow) {
    let v = w.clone();
    let _ = w.run_on_main_thread(move || super::windows::keys_to(&v));
}
