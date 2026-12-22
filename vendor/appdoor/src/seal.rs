//! The settings sealed to this user on this PC (Fable 5.2's security review, 7): on Windows they are written through DPAPI with the app's id mixed
//! in, so another program of this user can't write "on, P3" in plain JSON and have it read. What can't be unsealed is no settings: everything off.
//! DPAPI checks what it unseals, so a changed byte is a refusal, never a guess. Away from Windows the file is plain, for development only.
pub const MARK: &[u8] = b"ADS1";

#[cfg(windows)]
mod sys {
    use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB}};
    fn blob(b: &[u8]) -> CRYPT_INTEGER_BLOB { CRYPT_INTEGER_BLOB { cbData: b.len() as u32, pbData: b.as_ptr() as *mut u8 } }
    fn run(f: impl FnOnce(*mut CRYPT_INTEGER_BLOB) -> i32) -> Option<Vec<u8>> {
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        if f(&mut out) == 0 || out.pbData.is_null() { return None; }
        let v = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
        unsafe { LocalFree(out.pbData.cast()); }
        Some(v)
    }
    pub fn seal(plain: &[u8], app: &str) -> Option<Vec<u8>> { let (i, e) = (blob(plain), blob(app.as_bytes())); run(|o| unsafe { CryptProtectData(&i, std::ptr::null(), &e, std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, o) }) }
    pub fn unseal(sealed: &[u8], app: &str) -> Option<Vec<u8>> { let (i, e) = (blob(sealed), blob(app.as_bytes())); run(|o| unsafe { CryptUnprotectData(&i, std::ptr::null_mut(), &e, std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, o) }) }
}
#[cfg(not(windows))]
mod sys {
    pub fn seal(plain: &[u8], _: &str) -> Option<Vec<u8>> { Some(plain.to_vec()) }
    pub fn unseal(sealed: &[u8], _: &str) -> Option<Vec<u8>> { Some(sealed.to_vec()) }
}
/// The settings as kept: the mark, then the sealed bytes.
pub fn seal(plain: &[u8], app: &str) -> Option<Vec<u8>> { sys::seal(plain, app).map(|s| [MARK, &s].concat()) }
/// The settings read back, or None: no mark (a plain file someone wrote), or bytes that don't unseal.
pub fn unseal(kept: &[u8], app: &str) -> Option<Vec<u8>> { kept.strip_prefix(MARK).and_then(|s| sys::unseal(s, app)) }
