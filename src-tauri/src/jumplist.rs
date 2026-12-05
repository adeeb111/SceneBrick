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
    use windows::core::{Interface, HSTRING, PWSTR};
    use windows::Win32::Storage::EnhancedStorage::PKEY_Title;
    use windows::Win32::System::Com::StructuredStorage::{PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemAlloc, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
    use windows::Win32::System::Variant::VT_LPWSTR;
    use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
    use windows::Win32::UI::Shell::{DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW, ShellLink};

    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let exe = std::env::current_exe().map_err(|_| windows::core::Error::empty())?;
        let exe = HSTRING::from(exe.as_os_str());
        let list: ICustomDestinationList = CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;
        let mut slots = 0u32;
        let _removed: IObjectArray = list.BeginList(&mut slots)?;
        let tasks: IObjectCollection = CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;
        for (title, args) in TASKS {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            link.SetPath(&exe)?;
            link.SetArguments(&HSTRING::from(args))?;
            link.SetIconLocation(&exe, 0)?;
            /* the title is a string the property store copies; it frees ours when the variant is dropped */
            let wide: Vec<u16> = title.encode_utf16().chain([0]).collect();
            let p = CoTaskMemAlloc(wide.len() * 2) as *mut u16;
            if p.is_null() {
                continue;
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), p, wide.len());
            let v = PROPVARIANT {
                Anonymous: PROPVARIANT_0 {
                    Anonymous: std::mem::ManuallyDrop::new(PROPVARIANT_0_0 { vt: VT_LPWSTR, Anonymous: PROPVARIANT_0_0_0 { pwszVal: PWSTR(p) }, ..Default::default() }),
                },
            };
            let store: IPropertyStore = link.cast()?;
            store.SetValue(&PKEY_Title, &v)?;
            store.Commit()?;
            tasks.AddObject(&link)?;
        }
        let arr: IObjectArray = tasks.cast()?;
        list.AddUserTasks(&arr)?;
        list.CommitList()
    }
}
