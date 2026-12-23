// The taskbar's jump list: right-click SceneBrick's taskbar icon (or its Start menu entry) for Region, Window,
// Screen and Studio. Each task starts SceneBrick with a flag that the running copy picks up (launch.rs). Written
// once at start; Windows keeps it. Nothing runs for it afterwards.
use tauri::AppHandle;

#[cfg(windows)]
pub fn set(_app: &AppHandle) {
    /* off the main thread: COM is set up on its own thread, and a failure here only means no jump list */
    std::thread::spawn(|| {
        let _ = unsafe { write() };
    });
}

#[cfg(not(windows))]
pub fn set(_app: &AppHandle) {}

/// The tasks: their titles and the arguments they start SceneBrick with.
#[cfg_attr(not(windows), allow(dead_code))]
pub const TASKS: [(&str, &str); 4] = [
    ("Capture a region", "--capture region"),
    ("Capture a window", "--capture window"),
    ("Capture the screen", "--capture screen"),
    ("Open Studio", ""),
];

#[cfg(windows)]
unsafe fn write() -> windows::core::Result<()> {
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
    unsafe {
        let ok = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
        let r = tasks();
        if ok {
            CoUninitialize();
        }
        r
    }
}

#[cfg(windows)]
unsafe fn tasks() -> windows::core::Result<()> {
    use windows::core::{Interface, HSTRING, PWSTR};
    use windows::Win32::Storage::EnhancedStorage::PKEY_Title;
    use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0};
    use windows::Win32::System::Com::{CoCreateInstance, CoTaskMemAlloc, CLSCTX_INPROC_SERVER};
    use windows::Win32::System::Variant::VT_LPWSTR;
    use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
    use windows::Win32::UI::Shell::{DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW, ShellLink};

    unsafe {
        let icon = std::env::current_exe().map_err(|_| windows::core::Error::empty())?;
        let icon = HSTRING::from(icon.as_os_str());
        let exe = crate::packaged::exe().map_err(|_| windows::core::Error::empty())?;
        let exe = HSTRING::from(exe.as_os_str());
        let list: ICustomDestinationList = CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;
        /* the same id as the installer's shortcuts and the process (main.rs), so the list shows on the pinned icon */
        if !crate::packaged::yes() {
            list.SetAppID(&HSTRING::from(crate::APP_ID))?;
        }
        let mut slots = 0u32;
        let _removed: IObjectArray = list.BeginList(&mut slots)?;
        let tasks: IObjectCollection = CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;
        for (title, args) in TASKS {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            link.SetPath(&exe)?;
            link.SetArguments(&HSTRING::from(args))?;
            link.SetIconLocation(&icon, 0)?;
            /* the title is a string the property store copies; ours is freed with PropVariantClear below */
            let wide: Vec<u16> = title.encode_utf16().chain([0]).collect();
            let p = CoTaskMemAlloc(wide.len() * 2) as *mut u16;
            if p.is_null() {
                continue;
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), p, wide.len());
            let mut v = PROPVARIANT {
                Anonymous: PROPVARIANT_0 {
                    Anonymous: std::mem::ManuallyDrop::new(PROPVARIANT_0_0 { vt: VT_LPWSTR, Anonymous: PROPVARIANT_0_0_0 { pwszVal: PWSTR(p) }, ..Default::default() }),
                },
            };
            let store: IPropertyStore = link.cast()?;
            let set = store.SetValue(&PKEY_Title, &v);
            let _ = PropVariantClear(&mut v);
            set?;
            store.Commit()?;
            tasks.AddObject(&link)?;
        }
        let arr: IObjectArray = tasks.cast()?;
        list.AddUserTasks(&arr)?;
        list.CommitList()
    }
}
