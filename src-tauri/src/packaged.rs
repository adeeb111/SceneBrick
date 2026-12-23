// What is different when SceneBrick came from the Microsoft Store (an MSIX package, store/). Windows then keeps the
// app's own registry writes and new AppData files to the app itself, names its folder by its version and starts it at
// sign-in through a startup task. Everything else is the same program as the one setup installs.
use std::path::{Path, PathBuf};

/// The command Windows makes for a Store copy (the alias in store/Package.appxmanifest). It stays the same when the
/// Store updates SceneBrick; the program's own folder doesn't.
#[cfg_attr(not(windows), allow(dead_code))]
const ALIAS: &str = "scenebrick.exe";
/// The startup task's and the application's name in the manifest.
#[cfg(windows)]
const TASK: &str = "SceneBrick";

/// The package's family name; None for the copy setup installs.
fn family() -> Option<&'static str> {
    static F: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
    F.get_or_init(|| {
        #[cfg(windows)]
        unsafe {
            use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFamilyName;
            let mut n = 0u32;
            /* says how long the name is, or that there is no package */
            let _ = GetCurrentPackageFamilyName(&mut n, None);
            if n < 2 {
                return None;
            }
            let mut b = vec![0u16; n as usize];
            GetCurrentPackageFamilyName(&mut n, Some(windows::core::PWSTR(b.as_mut_ptr()))).ok().ok()?;
            b.truncate(b.iter().position(|c| *c == 0).unwrap_or(b.len()));
            String::from_utf16(&b).ok()
        }
        #[cfg(not(windows))]
        None
    })
    .as_deref()
}

/// Whether this copy came from the Store.
pub fn yes() -> bool {
    family().is_some()
}

/// Windows' name for this copy in its Default apps page.
#[cfg(windows)]
pub fn app_id() -> Option<String> {
    family().map(|f| format!("{f}!{TASK}"))
}

/// The program as others should start it: the alias for a Store copy (when it isn't switched off in Windows' settings),
/// else the program itself.
pub fn exe() -> std::io::Result<PathBuf> {
    #[cfg(windows)]
    if yes() {
        if let Some(a) = dirs::data_local_dir().map(|d| d.join("Microsoft\\WindowsApps").join(ALIAS)) {
            /* an alias is a link that can't be opened as a file: only asked whether it is there */
            if std::fs::symlink_metadata(&a).is_ok() {
                return Ok(a);
            }
        }
    }
    std::env::current_exe()
}

/// Where a file SceneBrick made really is, for handing it to another program: a Store copy's new AppData files are in
/// the package's own folder, and only SceneBrick sees them at the usual place.
pub fn real(p: PathBuf) -> PathBuf {
    match (family(), dirs::data_local_dir()) {
        (Some(f), Some(local)) => real_in(p, &local, f),
        _ => p,
    }
}

fn real_in(p: PathBuf, local: &Path, family: &str) -> PathBuf {
    let Ok(rest) = p.strip_prefix(local) else { return p };
    let there = local.join("Packages").join(family).join("LocalCache").join("Local").join(rest);
    if there.exists() { there } else { p }
}

/// Whether Windows started this Store copy at sign-in: then it goes to the tray, as setup's copy does with --tray.
pub fn at_sign_in() -> bool {
    #[cfg(windows)]
    if yes() {
        use windows::ApplicationModel::{Activation::ActivationKind, AppInstance};
        return AppInstance::GetActivatedEventArgs().and_then(|a| a.Kind()).is_ok_and(|k| k == ActivationKind::StartupTask);
    }
    false
}

/// "Start with Windows" for a Store copy: its startup task.
#[cfg(windows)]
pub fn starts_with_windows() -> Option<bool> {
    use windows::ApplicationModel::StartupTaskState as S;
    off_thread(|| Ok(matches!(task()?.State()?, S::Enabled | S::EnabledByPolicy))).ok()
}

#[cfg(windows)]
pub fn start_with_windows(on: bool) -> Result<(), String> {
    use windows::ApplicationModel::StartupTaskState as S;
    let state = off_thread(move || {
        let t = task()?;
        if on {
            t.RequestEnableAsync()?.join()
        } else {
            t.Disable()?;
            Ok(S::Disabled)
        }
    })?;
    /* once switched off in Windows' own settings, only the person can switch it on again there */
    if on && !matches!(state, S::Enabled | S::EnabledByPolicy) {
        return Err("Windows keeps this off. Turn SceneBrick on in Windows: Settings > Apps > Startup.".into());
    }
    Ok(())
}

#[cfg(windows)]
fn task() -> windows::core::Result<windows::ApplicationModel::StartupTask> {
    windows::ApplicationModel::StartupTask::GetAsync(&TASK.into())?.join()
}

/// Windows' answer is waited for on a thread of its own, never on the window's.
#[cfg(windows)]
fn off_thread<T: Send + 'static>(f: impl FnOnce() -> windows::core::Result<T> + Send + 'static) -> Result<T, String> {
    std::thread::spawn(f).join().map_err(|_| "Windows didn't answer.".to_string())?.map_err(|e| e.to_string())
}

/// SceneBrick's pages need Microsoft's WebView2. Windows 11 has it and most Windows 10 PCs do; neither setup nor the
/// Store package brings it. Then SceneBrick says so instead of not opening.
pub fn webview_missing() -> bool {
    if tauri::webview_version().is_ok() {
        return false;
    }
    #[cfg(windows)]
    unsafe {
        use windows::core::w;
        use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONINFORMATION, MB_OK};
        MessageBoxW(
            None,
            w!("SceneBrick needs Microsoft Edge WebView2 Runtime, and this PC doesn't have it.\n\nGet it from Microsoft (search for \"WebView2 Runtime\"), then open SceneBrick again."),
            w!("SceneBrick"),
            MB_OK | MB_ICONINFORMATION,
        );
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_store_copys_files_are_handed_on_from_where_they_are() {
        let d = std::env::temp_dir().join(format!("sb-pack-{}", crate::library::now_ms()));
        let real = d.join("Packages/Fam_x/LocalCache/Local/app/share");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::write(real.join("a.png"), b"x").unwrap();
        assert_eq!(real_in(d.join("app/share/a.png"), &d, "Fam_x"), real.join("a.png"));
        /* not in the package's folder (made before, by setup's copy), or not in AppData at all: as it is */
        assert_eq!(real_in(d.join("app/share/b.png"), &d, "Fam_x"), d.join("app/share/b.png"));
        assert_eq!(real_in(PathBuf::from("/elsewhere/a.png"), &d, "Fam_x"), PathBuf::from("/elsewhere/a.png"));
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn setups_copy_is_no_store_copy() {
        assert!(!yes() && !at_sign_in());
        assert_eq!(exe().unwrap(), std::env::current_exe().unwrap());
    }

    /// The names the program goes by are the ones in the package's manifest.
    #[test]
    fn the_manifest_has_the_same_names() {
        let m = include_str!("../../store/Package.appxmanifest");
        for s in [format!("Alias=\"{ALIAS}\""), "TaskId=\"SceneBrick\"".into(), "<Application Id=\"SceneBrick\"".into(), "Executable=\"scenebrick.exe\"".into()] {
            assert!(m.contains(&s), "{s}");
        }
    }
}
