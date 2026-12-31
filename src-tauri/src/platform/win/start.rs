// Starting with Windows, the programs it opens things with, and its Recycle Bin.
use super::packaged;
use std::path::Path;

/// HKCU Run: per user, no admin.
pub fn set_autostart(on: bool) -> Result<(), String> {
    if packaged::yes() {
        return packaged::start_with_windows(on);
    }
    use winreg::enums::HKEY_CURRENT_USER;
    let run = winreg::RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags("Software\\Microsoft\\Windows\\CurrentVersion\\Run", winreg::enums::KEY_SET_VALUE)
        .map_err(|e| e.to_string())?;
    if on {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        run.set_value("SceneBrick", &format!("\"{}\" --tray", exe.display())).map_err(|e| e.to_string())?;
    } else {
        let _ = run.delete_value("SceneBrick");
    }
    Ok(())
}

pub fn autostart_on() -> Option<bool> {
    if packaged::yes() {
        return packaged::starts_with_windows();
    }
    let run = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run").ok()?;
    Some(run.get_value::<String, _>("SceneBrick").is_ok())
}

/// Where PDFBrick is installed for this user, if it is.
pub fn pdfbrick_exe() -> Option<std::path::PathBuf> {
    let local = dirs::data_local_dir()?;
    ["PDFBrick\\PDFBrick.exe", "PDFBrick\\pdfbrick.exe", "Programs\\PDFBrick\\PDFBrick.exe", "Programs\\PDFBrick\\pdfbrick.exe"]
        .iter()
        .map(|p| local.join(p))
        .find(|p| p.is_file())
}

/// Windows' Default apps page: Windows does not let apps set this themselves. Windows 11 opens SceneBrick's own page there
/// (its name in RegisteredApplications); older Windows shows the list.
pub fn open_default_apps() -> Result<(), String> {
    std::process::Command::new("explorer")
        .arg(packaged::app_id().map_or("ms-settings:defaultapps?registeredAppUser=SceneBrick".into(), |id| format!("ms-settings:defaultapps?registeredAUMID={id}")))
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn open_path(p: &Path) -> Result<(), String> {
    std::process::Command::new("explorer").arg(p).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// `url` was checked: a web address.
pub fn open_link(url: &str) -> Result<(), String> {
    use windows::core::{w, HSTRING, PCWSTR};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let r = unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
    if r.0 as isize > 32 { Ok(()) } else { Err("The browser could not be opened.".into()) }
}

pub fn recycle(path: &str) -> Result<(), String> {
    use windows::Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW};
    /* the list of files ends with two zeros */
    let mut from: Vec<u16> = path.encode_utf16().collect();
    from.extend([0, 0]);
    /* a network folder or a USB stick may have no Recycle Bin: Windows then asks, it never deletes for good quietly */
    let mut op = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: windows::core::PCWSTR(from.as_ptr()),
        fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOF_WANTNUKEWARNING).0 as u16,
        ..Default::default()
    };
    let r = unsafe { SHFileOperationW(&mut op) };
    if r != 0 || op.fAnyOperationsAborted.as_bool() || std::path::Path::new(path).exists() {
        return Err("That picture could not be moved to the Recycle Bin.".into());
    }
    Ok(())
}

/// One id for the taskbar button, the pinned icon and the jump list, set before any window (a Store copy has its package's
/// id, and its shortcuts carry that one).
pub fn before_windows() {
    if !packaged::yes() {
        unsafe {
            let _ = windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID(&windows::core::HSTRING::from(crate::APP_ID));
        }
    }
}

/// To the front, with the keyboard.
pub fn front(w: &tauri::WebviewWindow) {
    let _ = w.set_focus();
}
