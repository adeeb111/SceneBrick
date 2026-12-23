//! The way between the running app and the small helper an agent starts: a named pipe on Windows, a socket elsewhere, that
//! only this user can open, on this PC only. No network port.
use std::io::{self, Read, Write};

pub trait Wire: Read + Write + Send {
    fn other(&self) -> io::Result<Box<dyn Wire>>;
    /// Ends it both ways: a read waiting on it returns.
    fn end(&self);
}

#[cfg(unix)]
mod sys {
    use super::*;
    use std::os::unix::{fs::{DirBuilderExt, MetadataExt, PermissionsExt}, net::{UnixListener, UnixStream}};
    use std::path::PathBuf;

    impl Wire for UnixStream {
        fn other(&self) -> io::Result<Box<dyn Wire>> { Ok(Box::new(self.try_clone()?)) }
        fn end(&self) { let _ = self.shutdown(std::net::Shutdown::Both); }
    }
    fn place(app: &str) -> io::Result<PathBuf> {
        let d = std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from).filter(|d| d.is_dir()).unwrap_or_else(|| std::env::temp_dir().join(format!("appdoor-{}", std::env::var("USER").unwrap_or_else(|_| "user".into()))));
        if !d.exists() { std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&d)?; }
        let m = std::fs::symlink_metadata(&d)?;
        if !m.is_dir() || m.mode() & 0o077 != 0 && std::env::var_os("XDG_RUNTIME_DIR").is_none() { return Err(io::Error::other("the folder for the socket is open to others")); }
        Ok(d.join(format!("appdoor-{app}.sock")))
    }
    pub struct Listener(UnixListener, PathBuf);
    impl Listener {
        pub fn new(app: &str) -> io::Result<Self> {
            let p = place(app)?;
            if UnixStream::connect(&p).is_ok() { return Err(io::Error::new(io::ErrorKind::AddrInUse, "this app's door is already open")); }
            let _ = std::fs::remove_file(&p);
            let l = UnixListener::bind(&p)?;
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o600))?;
            Ok(Listener(l, p))
        }
        pub fn accept(&mut self) -> io::Result<Box<dyn Wire>> { Ok(Box::new(self.0.accept()?.0)) }
    }
    impl Drop for Listener { fn drop(&mut self) { let _ = std::fs::remove_file(&self.1); } }
    pub fn connect(app: &str) -> io::Result<Box<dyn Wire>> { Ok(Box::new(UnixStream::connect(place(app)?)?)) }
}

#[cfg(windows)]
mod sys {
    use super::*;
    use std::{ffi::c_void, fs::File, os::windows::io::{AsRawHandle, FromRawHandle}, ptr::{null, null_mut}};
    use windows_sys::Win32::{
        Foundation::*,
        Security::{Authorization::{ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1}, EqualSid, GetTokenInformation, TokenUser, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER},
        Storage::FileSystem::{CreateFileW, FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_FLAG_OVERLAPPED, OPEN_EXISTING, PIPE_ACCESS_DUPLEX, SECURITY_IDENTIFICATION, SECURITY_SQOS_PRESENT, ReadFile, WriteFile},
        System::{IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED}, Pipes::*, Threading::*},
    };

    fn wide(x: &str) -> Vec<u16> { x.encode_utf16().chain([0]).collect() }
    /* a process's user, as the bytes of its token */
    fn user_of(pid: u32) -> Option<Vec<u64>> {
        unsafe {
            let p = if pid == 0 { GetCurrentProcess() } else { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
            if p.is_null() { return None; }
            let mut t: HANDLE = null_mut();
            let ok = OpenProcessToken(p, TOKEN_QUERY, &mut t);
            if pid != 0 { CloseHandle(p); }
            if ok == 0 { return None; }
            let mut n = 0u32;
            GetTokenInformation(t, TokenUser, null_mut(), 0, &mut n);
            let mut b = vec![0u64; (n as usize).div_ceil(8).max(1)];
            let ok = GetTokenInformation(t, TokenUser, b.as_mut_ptr().cast(), n, &mut n);
            CloseHandle(t);
            (ok != 0).then_some(b)
        }
    }
    fn sid_text(u: &[u64]) -> Option<String> {
        unsafe {
            let mut w: *mut u16 = null_mut();
            if ConvertSidToStringSidW((*u.as_ptr().cast::<TOKEN_USER>()).User.Sid, &mut w) == 0 { return None; }
            let n = (0..).take_while(|&i| *w.add(i) != 0).count();
            let t = String::from_utf16_lossy(std::slice::from_raw_parts(w, n));
            LocalFree(w.cast());
            Some(t)
        }
    }
    fn name(app: &str) -> io::Result<(String, String)> {
        let sid = user_of(0).and_then(|u| sid_text(&u)).ok_or_else(|| io::Error::other("this user's id could not be read"))?;
        Ok((format!(r"\\.\pipe\appdoor-{app}-{sid}"), sid))
    }

    /* (opened for overlapped use, so one thread may read while another writes: an ordinary pipe handle makes them wait for each other) */
    pub struct Pipe(File);
    unsafe fn wait(h: HANDLE, o: *mut OVERLAPPED, started: i32, n: &mut u32) -> io::Result<usize> {
        if started == 0 { let e = GetLastError(); if e != ERROR_IO_PENDING { return if e == ERROR_BROKEN_PIPE || e == ERROR_PIPE_NOT_CONNECTED { Ok(0) } else { Err(io::Error::from_raw_os_error(e as i32)) }; } }
        if GetOverlappedResult(h, o, n, 1) == 0 { let e = GetLastError(); return if e == ERROR_BROKEN_PIPE || e == ERROR_OPERATION_ABORTED || e == ERROR_PIPE_NOT_CONNECTED { Ok(0) } else { Err(io::Error::from_raw_os_error(e as i32)) }; }
        Ok(*n as usize)
    }
    /* a handle closed when let go */
    struct Event(HANDLE);
    unsafe impl Send for Event {}
    impl Event { fn new() -> io::Result<Self> { let h = unsafe { CreateEventW(null(), 1, 0, null()) }; if h.is_null() { Err(io::Error::last_os_error()) } else { Ok(Event(h)) } } }
    impl Drop for Event { fn drop(&mut self) { unsafe { CloseHandle(self.0); } } }
    impl Read for Pipe {
        fn read(&mut self, b: &mut [u8]) -> io::Result<usize> { unsafe { let e = Event::new()?; let mut o: OVERLAPPED = std::mem::zeroed(); o.hEvent = e.0; let h = self.0.as_raw_handle() as HANDLE; let mut n = 0; let r = ReadFile(h, b.as_mut_ptr(), b.len().min(1 << 20) as u32, &mut n, &mut o); wait(h, &mut o, r, &mut n) } }
    }
    impl Write for Pipe {
        fn write(&mut self, b: &[u8]) -> io::Result<usize> { unsafe { let e = Event::new()?; let mut o: OVERLAPPED = std::mem::zeroed(); o.hEvent = e.0; let h = self.0.as_raw_handle() as HANDLE; let mut n = 0; let r = WriteFile(h, b.as_ptr(), b.len().min(1 << 16) as u32, &mut n, &mut o); wait(h, &mut o, r, &mut n) } }
        fn flush(&mut self) -> io::Result<()> { Ok(()) }
    }
    impl Wire for Pipe {
        fn other(&self) -> io::Result<Box<dyn Wire>> { Ok(Box::new(Pipe(self.0.try_clone()?))) }
        fn end(&self) { unsafe { let h = self.0.as_raw_handle() as HANDLE; CancelIoEx(h, null()); DisconnectNamedPipe(h); } }
    }

    pub struct Listener { name: Vec<u16>, sddl: Vec<u16>, next: Option<File>, _one: Event }
    impl Listener {
        pub fn new(app: &str) -> io::Result<Self> {
            let (n, sid) = name(app)?;
            /* this user and no one else; the first one to make it, so nobody stands in its place */
            /* (one copy of an app has the door: the second is told, not given half of the agents) */
            let one = unsafe { let h = CreateMutexW(null(), 0, wide(&format!(r"Local\appdoor-{app}-{sid}")).as_ptr()); let e = GetLastError(); if h.is_null() { return Err(io::Error::from_raw_os_error(e as i32)); } let h = Event(h); if e == ERROR_ALREADY_EXISTS { return Err(io::Error::new(io::ErrorKind::AddrInUse, "this app's door is already open")); } h };
            let mut l = Listener { name: wide(&n), sddl: wide(&format!("D:P(A;;GA;;;{sid})")), next: None, _one: one };
            l.next = Some(l.make(true)?);
            Ok(l)
        }
        fn make(&self, first: bool) -> io::Result<File> {
            unsafe {
                let mut sd: *mut c_void = null_mut();
                if ConvertStringSecurityDescriptorToSecurityDescriptorW(self.sddl.as_ptr(), SDDL_REVISION_1, &mut sd, null_mut()) == 0 { return Err(io::Error::last_os_error()); }
                let sa = SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: sd, bInheritHandle: 0 };
                let h = CreateNamedPipeW(self.name.as_ptr(), PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED | if first { FILE_FLAG_FIRST_PIPE_INSTANCE } else { 0 }, PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS, 8, 65536, 65536, 0, &sa);
                let e = io::Error::last_os_error();
                LocalFree(sd);
                if h == INVALID_HANDLE_VALUE { Err(e) } else { Ok(File::from_raw_handle(h as _)) }
            }
        }
        pub fn accept(&mut self) -> io::Result<Box<dyn Wire>> {
            let f = match self.next.take() { Some(f) => f, None => self.make(false)? };
            unsafe {
                let e = Event::new()?; let mut o: OVERLAPPED = std::mem::zeroed(); o.hEvent = e.0;
                let h = f.as_raw_handle() as HANDLE;
                if ConnectNamedPipe(h, &mut o) == 0 {
                    match GetLastError() { ERROR_PIPE_CONNECTED => {} ERROR_IO_PENDING => { let mut n = 0; if GetOverlappedResult(h, &o, &mut n, 1) == 0 { return Err(io::Error::last_os_error()); } } c => return Err(io::Error::from_raw_os_error(c as i32)) }
                }
            }
            /* (the next one is made before this one is used, so the name is never free) */
            self.next = self.make(false).ok();
            Ok(Box::new(Pipe(f)))
        }
    }
    /* the full path of a process's program */
    fn image_of(pid: u32) -> Option<std::path::PathBuf> {
        use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
        unsafe {
            let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if p.is_null() { return None; }
            let (mut b, mut n) = ([0u16; 1024], 1024u32);
            let ok = QueryFullProcessImageNameW(p, PROCESS_NAME_WIN32, b.as_mut_ptr(), &mut n) != 0;
            CloseHandle(p);
            ok.then(|| std::path::PathBuf::from(String::from_utf16_lossy(&b[..n as usize])))
        }
    }
    pub fn connect(app: &str) -> io::Result<Box<dyn Wire>> {
        let (n, _) = name(app)?;
        let w = wide(&n);
        for k in 0..20 {
            unsafe {
                let h = CreateFileW(w.as_ptr(), GENERIC_READ | GENERIC_WRITE, 0, null(), OPEN_EXISTING, FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, null_mut());
                if h != INVALID_HANDLE_VALUE {
                    let f = File::from_raw_handle(h as _);
                    /* only an app running as this user is believed */
                    let mut pid = 0;
                    if GetNamedPipeServerProcessId(h, &mut pid) == 0 { return Err(io::Error::last_os_error()); }
                    let same = match (user_of(0), user_of(pid)) { (Some(a), Some(b)) => EqualSid((*a.as_ptr().cast::<TOKEN_USER>()).User.Sid, (*b.as_ptr().cast::<TOKEN_USER>()).User.Sid) != 0, _ => false };
                    /* (and the very program this helper is: another program of this user that took the name first is not the app, Fable 5.2's
                       security review, 8) */
                    let me = std::env::current_exe().ok().and_then(|p| std::fs::canonicalize(p).ok());
                    let it = image_of(pid).and_then(|p| std::fs::canonicalize(p).ok());
                    let ours = matches!((&me, &it), (Some(a), Some(b)) if a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy()));
                    return if same && ours { Ok(Box::new(Pipe(f))) } else { Err(io::Error::new(io::ErrorKind::PermissionDenied, "what answers is not the app running as you")) };
                }
                if GetLastError() != ERROR_PIPE_BUSY || k == 19 { return Err(io::Error::last_os_error()); }
                WaitNamedPipeW(w.as_ptr(), 250);
            }
        }
        Err(io::ErrorKind::TimedOut.into())
    }
}
pub use sys::{connect, Listener};
