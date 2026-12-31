// The desktop and its keys. On Xorg SceneBrick takes its keys itself, once the desktop has let go of Print Screen. On Wayland
// no program may listen for keys; there the desktop runs `scenebrick --capture` when the key is pressed (GNOME and Cinnamon
// let that be set up from here, elsewhere the person adds it).
use super::start::exe_line;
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

/// What a small program of the system says, or None when it fails, is not there or takes longer than two seconds: nothing
/// here may hold SceneBrick up.
pub fn run(cmd: &str, args: &[&str]) -> Option<String> {
    use std::process::Stdio;
    let mut c = Command::new(cmd).args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let mut out = c.stdout.take()?;
    /* read beside the waiting: a program with much to say stops until somebody listens */
    let said = std::thread::spawn(move || {
        let mut s = vec![];
        let _ = std::io::Read::read_to_end(&mut out, &mut s);
        String::from_utf8_lossy(&s).trim().to_string()
    });
    let until = std::time::Instant::now() + std::time::Duration::from_secs(2);
    let ok = loop {
        match c.try_wait().ok()? {
            Some(s) => break s.success(),
            None if std::time::Instant::now() < until => std::thread::sleep(std::time::Duration::from_millis(4)),
            None => {
                let _ = c.kill();
                let _ = c.wait();
                return None;
            }
        }
    };
    ok.then(|| said.join().ok()).flatten()
}

/// Whether something puts the windows together (the owner of _NET_WM_CM_S0 does).
pub fn composited() -> bool {
    use x11rb::protocol::xproto::ConnectionExt;
    /* on Wayland always */
    if wayland() {
        return true;
    }
    let look = || -> Option<bool> {
        let (c, screen) = x11rb::connect(None).ok()?;
        let name = c.intern_atom(false, format!("_NET_WM_CM_S{screen}").as_bytes()).ok()?.reply().ok()?.atom;
        let owner = c.get_selection_owner(name).ok()?.reply().ok()?.owner;
        Some(owner != x11rb::NONE)
    };
    look().unwrap_or(true)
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
            ("org.gnome.shell.keybindings", "screenshot"),
            ("org.gnome.shell.keybindings", "screenshot-window"),
            ("org.gnome.settings-daemon.plugins.media-keys", "screenshot"),
        ],
        Desktop::Cinnamon => &[
            ("org.cinnamon.desktop.keybindings.media-keys", "screenshot"),
            ("org.cinnamon.desktop.keybindings.media-keys", "area-screenshot"),
            ("org.cinnamon.desktop.keybindings.media-keys", "window-screenshot"),
        ],
        Desktop::Mate => &[("org.mate.Marco.global-keybindings", "run-command-screenshot")],
        _ => &[],
    }
}

/// Whether one of the desktop's own keys, as gsettings writes it, is one of `keys` (in the desktop's words).
fn has(value: &str, keys: &[String]) -> bool {
    value.split(['\'', '"']).any(|k| keys.iter().any(|w| w == k))
}
/// The Print Screen keys SceneBrick uses, alone or with Shift and the like, in the desktop's words.
fn wanted(keys: &[&str]) -> Vec<String> {
    keys.iter().filter(|k| k.contains("PrintScreen")).filter_map(|k| gnome_key(k)).collect()
}

/// The same without them; its other keys stay.
fn without(value: &str, keys: &[String]) -> String {
    if !value.contains('[') {
        return if value.contains('\'') { "'disabled'".into() } else { value.into() };
    }
    let left: Vec<String> = value.split('\'').skip(1).step_by(2).filter(|k| !keys.iter().any(|w| w == k)).map(|k| format!("'{k}'")).collect();
    if left.is_empty() { "@as []".into() } else { format!("[{}]", left.join(", ")) }
}

/// The desktop has Print Screen now.
pub fn desktop_has_print() -> bool {
    let d = desktop();
    if d == Desktop::Xfce {
        return run("xfconf-query", &["-c", "xfce4-keyboard-shortcuts", "-p", "/commands/custom/Print"]).is_some_and(|v| !v.is_empty());
    }
    holders(d).iter().any(|(s, k)| run("gsettings", &["get", s, k]).is_some_and(|v| has(&v, &["Print".into()])))
}

/// One setting of the desktop: what it was before SceneBrick took the key, and what SceneBrick made it.
#[derive(serde::Serialize, serde::Deserialize, Clone, PartialEq, Debug)]
struct Kept {
    place: String,
    name: String,
    was: String,
    ours: String,
}
type Was = Vec<Kept>;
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

const XFCE: &str = "xfce";
fn get(place: &str, name: &str) -> Option<String> {
    if place == XFCE { run("xfconf-query", &["-c", "xfce4-keyboard-shortcuts", "-p", name]) } else { run("gsettings", &["get", place, name]) }
}
/// `value` empty: the setting goes (Xfce, where a key is an entry of its own).
fn put(place: &str, name: &str, value: &str) -> Option<()> {
    match (place == XFCE, value) {
        (true, "") => run("xfconf-query", &["-c", "xfce4-keyboard-shortcuts", "-p", name, "-r"]),
        (true, v) => run("xfconf-query", &["-c", "xfce4-keyboard-shortcuts", "-p", name, "-n", "-t", "string", "-s", v]),
        (false, v) => run("gsettings", &["set", place, name, v]),
    }
    .map(|_| ())
}

fn keep(was: &Was) -> Result<(), String> {
    let at = was_file().ok_or("No settings folder.")?;
    std::fs::create_dir_all(at.parent().unwrap_or(Path::new("/"))).map_err(|e| e.to_string())?;
    crate::library::write_atomic(&at, &serde_json::to_vec(was).map_err(|e| e.to_string())?)
}

/// The desktop lets go of Print Screen, and of what else SceneBrick uses with it (`keys`, in the app's words).
pub fn take(keys: &[&str]) -> Result<(), String> {
    let keys = wanted(keys);
    let d = desktop();
    let mut places: Vec<(&str, &str)> = holders(d).to_vec();
    if d == Desktop::Xfce {
        places.push((XFCE, "/commands/custom/Print"));
    }
    let mut was = read_was().unwrap_or_default();
    for (place, name) in places {
        let Some(now) = get(place, name).filter(|v| if place == XFCE { !v.is_empty() } else { has(v, &keys) }) else { continue };
        let ours = if place == XFCE { String::new() } else { without(&now, &keys) };
        /* kept before anything is changed. It is the person's own, also when they gave the key back by hand meanwhile */
        was.retain(|k| !(k.place == place && k.name == name));
        was.push(Kept { place: place.into(), name: name.into(), was: now, ours: ours.clone() });
        keep(&was)?;
        put(place, name, &ours).ok_or("The desktop did not let go of Print Screen.")?;
        /* as the desktop writes it itself, to know it again */
        if let (Some(k), Some(v)) = (was.last_mut(), get(place, name)) {
            k.ours = v;
        }
    }
    keep(&was)
}

/// The settings go back to what they were. One the person changed meanwhile is theirs and stays. What can't be put back now
/// is kept for the next try.
pub fn give_back() -> Result<(), String> {
    let was = read_was().unwrap_or_default();
    let left: Was = was.into_iter().filter(|k| match get(&k.place, &k.name) {
        Some(now) if now != k.ours => false,
        None if k.place != XFCE => true,
        _ => put(&k.place, &k.name, &k.was).is_none(),
    }).collect();
    if !left.is_empty() {
        keep(&left)?;
        return Err("The desktop did not take Print Screen back. Try again, or set it in the desktop's keyboard settings.".into());
    }
    set_desktop_keys(&[]);
    if let Some(f) = was_file() {
        let _ = std::fs::remove_file(f);
    }
    Ok(())
}

/// Opens the place where the person can set the key, where SceneBrick can't.
pub fn open_key_settings() -> Result<(), String> {
    let tries: &[(&str, &[&str])] = &[("systemsettings", &["kcm_keys"]), ("systemsettings5", &["kcm_keys"]), ("gnome-control-center", &["keyboard"]), ("lxqt-config-globalkeyshortcuts", &[]), ("xfce4-keyboard-settings", &[])];
    tries.iter().any(|(c, a)| Command::new(c).args(*a).spawn().is_ok()).then_some(()).ok_or_else(|| format!("In your desktop's keyboard settings, add a key that runs: {} --capture", exe_line()))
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
        let command = format!("{} {args}", exe_line());
        let ok = [("name", format!("'{title}'")), ("command", format!("'{}'", command.replace('\'', "\\'"))), ("binding", binding)].iter().all(|(k, v)| run("gsettings", &["set", &at, k, v]).is_some());
        if ok {
            all.push(entry(n));
            set.push(key.to_string());
        }
    }
    /* the ones taken away leave nothing behind */
    for n in NAMES.iter().filter(|n| !want.iter().any(|w| w.0 == **n)) {
        let _ = run("gsettings", &["reset-recursively", &format!("{one}:{path}{n}/")]);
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
        let p = wanted(&["PrintScreen", "Ctrl+Shift+D"]);
        assert_eq!(p, ["Print"]);
        assert!(has("['Print']", &p) && has("'Print'", &p));
        assert!(!has("['<Shift>Print']", &p) && !has("@as []", &p) && !has("'<Alt>Print'", &p));
        assert_eq!(without("['Print']", &p), "@as []");
        assert_eq!(without("['Print', '<Super>s']", &p), "['<Super>s']");
        assert_eq!(without("'Print'", &p), "'disabled'");
        let both = wanted(&["PrintScreen", "Shift+PrintScreen"]);
        assert_eq!(without("['<Shift>Print', '<Ctrl>s']", &both), "['<Ctrl>s']");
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
