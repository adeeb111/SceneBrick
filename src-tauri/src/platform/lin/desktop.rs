// The desktop and its keys. On Xorg SceneBrick takes its keys itself, once the desktop has let go of Print Screen. On Wayland
// no program may listen for keys; there the desktop runs `scenebrick --capture` when the key is pressed (GNOME and Cinnamon
// let that be set up from here, elsewhere the person adds it).
use super::start::exe_words;
use std::path::{Path, PathBuf};
use std::process::Command;

pub fn wayland() -> bool {
    static IS: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *IS.get_or_init(|| match std::env::var("XDG_SESSION_TYPE").unwrap_or_default().to_lowercase().as_str() {
        "x11" => false,
        "wayland" => true,
        _ => std::env::var_os("WAYLAND_DISPLAY").is_some_and(|v| !v.is_empty()),
    })
}

pub fn run(cmd: &str, args: &[&str]) -> Option<String> {
    let o = Command::new(cmd).args(args).stdin(std::process::Stdio::null()).output().ok()?;
    o.status.success().then(|| String::from_utf8_lossy(&o.stdout).trim().to_string())
}

/* ---------- Print Screen and the desktop ---------- */
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Desktop {
    Gnome,
    Cinnamon,
    Mate,
    Xfce,
    Other,
}

pub fn desktop() -> Desktop {
    from_name(&std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default())
}

fn from_name(name: &str) -> Desktop {
    let n = name.to_lowercase();
    match () {
        _ if n.contains("cinnamon") => Desktop::Cinnamon,
        _ if n.contains("gnome") || n.contains("unity") || n.contains("budgie") => Desktop::Gnome,
        _ if n.contains("mate") => Desktop::Mate,
        _ if n.contains("xfce") => Desktop::Xfce,
        _ => Desktop::Other,
    }
}

/// Where a desktop may keep Print Screen: (schema, key). One that is not there on this version is passed over.
fn holders(d: Desktop) -> &'static [(&'static str, &'static str)] {
    match d {
        Desktop::Gnome => &[
            ("org.gnome.shell.keybindings", "show-screenshot-ui"),
            ("org.gnome.settings-daemon.plugins.media-keys", "screenshot"),
        ],
        Desktop::Cinnamon => &[("org.cinnamon.desktop.keybindings.media-keys", "screenshot")],
        Desktop::Mate => &[("org.mate.Marco.global-keybindings", "run-command-screenshot")],
        _ => &[],
    }
}

/// Whether one of the desktop's own keys, as gsettings writes it, is Print Screen alone.
fn has_print(value: &str) -> bool {
    value.split(['\'', '"']).any(|k| k == "Print")
}

/// The same without Print Screen; its other keys stay.
fn without_print(value: &str) -> String {
    if !value.contains('[') {
        return if value.contains('\'') { "'disabled'".into() } else { value.into() };
    }
    let left: Vec<String> = value.split('\'').skip(1).step_by(2).filter(|k| *k != "Print").map(|k| format!("'{k}'")).collect();
    if left.is_empty() { "@as []".into() } else { format!("[{}]", left.join(", ")) }
}

/// The desktop has Print Screen now.
pub fn desktop_has_print() -> bool {
    let d = desktop();
    if d == Desktop::Xfce {
        return run("xfconf-query", &["-c", "xfce4-keyboard-shortcuts", "-p", "/commands/custom/Print"]).is_some_and(|v| !v.is_empty());
    }
    holders(d).iter().any(|(s, k)| run("gsettings", &["get", s, k]).is_some_and(|v| has_print(&v)))
}

/// What the desktop's settings were before SceneBrick took the key: (place, name, value).
type Was = Vec<(String, String, String)>;
fn was_file() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("io.github.adeeb111.scenebrick").join("printscreen-was.json"))
}
fn read_was() -> Option<Was> {
    serde_json::from_slice(&std::fs::read(was_file()?).ok()?).ok()
}
pub fn taken() -> bool {
    read_was().is_some()
}

/// Whether SceneBrick can set the key up itself here.
pub fn can_take() -> bool {
    match desktop() {
        Desktop::Gnome | Desktop::Cinnamon => true,
        Desktop::Mate | Desktop::Xfce => !wayland(),
        Desktop::Other => false,
    }
}

/// The desktop lets go of Print Screen.
pub fn take() -> Result<(), String> {
    let d = desktop();
    let mut was = read_was().unwrap_or_default();
    let mut found: Was = vec![];
    if d == Desktop::Xfce {
        if let Some(v) = run("xfconf-query", &["-c", "xfce4-keyboard-shortcuts", "-p", "/commands/custom/Print"]) {
            found.push(("xfce".into(), "/commands/custom/Print".into(), v));
        }
    }
    for (s, k) in holders(d) {
        if let Some(v) = run("gsettings", &["get", s, k]).filter(|v| has_print(v)) {
            found.push((s.to_string(), k.to_string(), v));
        }
    }
    /* kept before anything is changed; what was kept the first time is the person's own and stays */
    for f in &found {
        if !was.iter().any(|w| w.0 == f.0 && w.1 == f.1) {
            was.push(f.clone());
        }
    }
    let at = was_file().ok_or("No settings folder.")?;
    std::fs::create_dir_all(at.parent().unwrap_or(Path::new("/"))).map_err(|e| e.to_string())?;
    crate::library::write_atomic(&at, &serde_json::to_vec(&was).map_err(|e| e.to_string())?)?;
    for (s, k, v) in &found {
        let ok = if s == "xfce" { run("xfconf-query", &["-c", "xfce4-keyboard-shortcuts", "-p", k, "-r"]) } else { run("gsettings", &["set", s, k, &without_print(v)]) };
        ok.ok_or("The desktop did not let go of Print Screen.")?;
    }
    Ok(())
}

pub fn give_back() {
    for (s, k, v) in read_was().unwrap_or_default() {
        if s == "xfce" {
            let _ = run("xfconf-query", &["-c", "xfce4-keyboard-shortcuts", "-p", &k, "-n", "-t", "string", "-s", &v]);
        } else {
            let _ = run("gsettings", &["set", &s, &k, &v]);
        }
    }
    set_desktop_keys(&[]);
    if let Some(f) = was_file() {
        let _ = std::fs::remove_file(f);
    }
}

/// Opens the place where the person can set the key, where SceneBrick can't.
pub fn open_key_settings() -> Result<(), String> {
    let tries: &[(&str, &[&str])] = &[("systemsettings", &["kcm_keys"]), ("systemsettings5", &["kcm_keys"]), ("gnome-control-center", &["keyboard"]), ("lxqt-config-globalkeyshortcuts", &[]), ("xfce4-keyboard-settings", &[])];
    tries.iter().any(|(c, a)| Command::new(c).args(*a).spawn().is_ok()).then_some(()).ok_or_else(|| format!("In your desktop's keyboard settings, add a key that runs: {} --capture", exe_words()))
}

/* ---------- keys the desktop presses for SceneBrick (Wayland) ---------- */
/// "Ctrl+Shift+X" as GNOME writes it: "<Control><Shift>x".
fn gnome_key(key: &str) -> Option<String> {
    let mut out = String::new();
    let mut parts = key.split('+').map(str::trim).peekable();
    while let Some(p) = parts.next() {
        if parts.peek().is_some() {
            out += match p.to_lowercase().as_str() {
                "ctrl" | "control" | "commandorcontrol" | "cmdorctrl" => "<Control>",
                "shift" => "<Shift>",
                "alt" | "option" => "<Alt>",
                "super" | "cmd" | "command" | "meta" => "<Super>",
                _ => return None,
            };
            continue;
        }
        let last = match p {
            "PrintScreen" => "Print".into(),
            "Escape" | "Tab" | "Insert" | "Delete" | "Home" | "End" => p.to_string(),
            "Space" => "space".into(),
            "PageUp" => "Page_Up".into(),
            "PageDown" => "Page_Down".into(),
            _ if p.len() == 1 && p.chars().all(|c| c.is_ascii_alphanumeric()) => p.to_lowercase(),
            _ if p.starts_with('F') && p[1..].parse::<u8>().is_ok_and(|n| (1..=24).contains(&n)) => p.to_string(),
            _ if p.starts_with("Key") && p.len() == 4 => p[3..].to_lowercase(),
            _ if p.starts_with("Digit") && p.len() == 6 => p[5..].to_string(),
            _ => return None,
        };
        return Some(out + &last);
    }
    None
}

/// Whether the desktop can run SceneBrick at a key set from here.
pub fn desktop_keys() -> bool {
    matches!(desktop(), Desktop::Gnome | Desktop::Cinnamon)
}

const NAMES: [&str; 3] = ["scenebrick-capture", "scenebrick-desk", "scenebrick-livedraw"];

/// Each (name, words after `scenebrick`, key). The ones not given are taken away. Returns the keys that were set.
pub fn set_desktop_keys(want: &[(&str, &str, &str)]) -> Vec<String> {
    let (list, one, path, names) = match desktop() {
        Desktop::Gnome => ("org.gnome.settings-daemon.plugins.media-keys", "org.gnome.settings-daemon.plugins.media-keys.custom-keybinding", "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/", "custom-keybindings"),
        Desktop::Cinnamon => ("org.cinnamon.desktop.keybindings", "org.cinnamon.desktop.keybindings.custom-keybinding", "/org/cinnamon/desktop/keybindings/custom-keybindings/", "custom-list"),
        _ => return vec![],
    };
    let cinnamon = desktop() == Desktop::Cinnamon;
    let entry = |n: &str| if cinnamon { n.to_string() } else { format!("{path}{n}/") };
    let Some(now) = run("gsettings", &["get", list, names]) else { return vec![] };
    let mut all: Vec<String> = now.split('\'').skip(1).step_by(2).map(str::to_string).filter(|e| !NAMES.iter().any(|n| *e == entry(n))).collect();
    let mut set = vec![];
    for (n, args, key) in want {
        let Some(k) = gnome_key(key) else { continue };
        let at = format!("{one}:{path}{n}/");
        let binding = if cinnamon { format!("['{k}']") } else { format!("'{k}'") };
        let title = match *n { "scenebrick-desk" => "SceneBrick: Desk", "scenebrick-livedraw" => "SceneBrick: Live Draw", _ => "SceneBrick: take a screenshot" };
        let command = format!("{} {args}", exe_words());
        let ok = [("name", format!("'{title}'")), ("command", format!("'{}'", command.replace('\'', "\\'"))), ("binding", binding)].iter().all(|(k, v)| run("gsettings", &["set", &at, k, v]).is_some());
        if ok {
            all.push(entry(n));
            set.push(key.to_string());
        }
    }
    let text = if all.is_empty() { "@as []".into() } else { format!("[{}]", all.iter().map(|e| format!("'{e}'")).collect::<Vec<_>>().join(", ")) };
    if text != now {
        let _ = run("gsettings", &["set", list, names, &text]);
    }
    set
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn print_screen_leaves_and_the_other_keys_stay() {
        assert!(has_print("['Print']") && has_print("'Print'"));
        assert!(!has_print("['<Shift>Print']") && !has_print("@as []") && !has_print("'<Alt>Print'"));
        assert_eq!(without_print("['Print']"), "@as []");
        assert_eq!(without_print("['Print', '<Super>s']"), "['<Super>s']");
        assert_eq!(without_print("'Print'"), "'disabled'");
    }

    #[test]
    fn keys_in_the_desktops_words() {
        assert_eq!(gnome_key("PrintScreen").as_deref(), Some("Print"));
        assert_eq!(gnome_key("Ctrl+Shift+X").as_deref(), Some("<Control><Shift>x"));
        assert_eq!(gnome_key("Ctrl+Alt+F9").as_deref(), Some("<Control><Alt>F9"));
        assert_eq!(gnome_key("Shift+PrintScreen").as_deref(), Some("<Shift>Print"));
        /* never anything the settings could take for something else */
        for bad in ["", "Ctrl+", "Ctrl+'", "Hyper+X", "Ctrl+Shift", "Fx"] {
            assert_eq!(gnome_key(bad), None, "{bad}");
        }
    }

    #[test]
    fn desktops_by_name() {
        assert_eq!(from_name("ubuntu:GNOME"), Desktop::Gnome);
        assert_eq!(from_name("X-Cinnamon"), Desktop::Cinnamon);
        assert_eq!(from_name("KDE"), Desktop::Other);
        assert_eq!(from_name("XFCE"), Desktop::Xfce);
    }
}
