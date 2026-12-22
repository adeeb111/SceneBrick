//! Agents that are not on this PC. A controller (a fleet's, or your other PC's) has a key pair; the user adds its public key in the app's settings, and each
//! connection proves the private one: AppDoor gives a text used once, the controller signs it. A name proves nothing here.
//!
//! Whoever brings a controller's messages to this PC (the connector) starts the app as `YourApp.exe --mcp --remote`. Such a connection can do nothing until
//! it is proven, and then only what the app's remote settings allow, which is never more than an agent on the PC may do. A yes and Windows Hello are still
//! asked for at the PC. (A program already running as this user could leave `--remote` out and be taken for a local agent. It is one: it is on the PC.)
//!
//! What is signed, with Ed25519: "appdoor-remote-1\n<app_id>\n<device_id>\n<nonce>". The controller checks before it signs that the device is the one it
//! meant to reach: so one PC can't pass another's question on to it.
use ed25519_dalek::{Signature, VerifyingKey};

/// A controller the user added: its key, and the name the user gave it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Far { pub key: String, pub name: String }

/// Where a connection stands.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum From { Here, /** remote, and nothing yet but that; with the text to sign once it has asked */ Unproven(Option<(String, String)>), Proven(Far) }

fn bytes<const N: usize>(x: &str) -> Option<[u8; N]> {
    if x.len() != N * 2 || !x.bytes().all(|c| c.is_ascii_hexdigit()) { return None; }
    let mut b = [0u8; N];
    for (i, o) in b.iter_mut().enumerate() { *o = u8::from_str_radix(&x[i * 2..i * 2 + 2], 16).ok()?; }
    Some(b)
}
/// A public key as it is kept, or None when it is not one (or a weak one, that others could sign for).
pub fn key(x: &str) -> Option<String> { let x = x.trim().to_ascii_lowercase(); let k = VerifyingKey::from_bytes(&bytes(&x)?).ok()?; (!k.is_weak()).then_some(x) }
pub fn text(app: &str, device: &str, nonce: &str) -> String { format!("appdoor-remote-1\n{app}\n{device}\n{nonce}") }
pub fn proves(key: &str, signature: &str, text: &str) -> bool {
    let (Some(k), Some(s)) = (bytes(key).and_then(|b| VerifyingKey::from_bytes(&b).ok()), bytes(signature)) else { return false };
    k.verify_strict(text.as_bytes(), &Signature::from_bytes(&s)).is_ok()
}

/// This PC, for this Windows user: a random name made the first time it is needed and shared by all apps with a door. It says nothing about the PC, and
/// deleting the file makes a new one.
pub fn device() -> String {
    static D: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    D.get_or_init(|| find().unwrap_or_else(|| "unknown".into())).clone()
}
fn find() -> Option<String> {
    use std::io::Write;
    let base = if cfg!(windows) { std::env::var_os("LOCALAPPDATA").map(std::path::PathBuf::from)? } else { std::env::var_os("XDG_DATA_HOME").map(std::path::PathBuf::from).or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".local/share")))? };
    let d = base.join("AppDoor"); std::fs::create_dir_all(&d).ok()?;
    let f = d.join("device");
    let read = || std::fs::read_to_string(&f).ok().map(|t| t.trim().to_string()).filter(|t| t.len() == 32 && t.bytes().all(|c| c.is_ascii_hexdigit()));
    if let Some(x) = read() { return Some(x); }
    let id = crate::ops::random_id()?;
    match std::fs::OpenOptions::new().write(true).create_new(true).open(&f) {
        Ok(mut o) => { o.write_all(id.as_bytes()).ok()?; Some(id) }
        /* (another app is making it this very moment; one that stays unreadable is made anew) */
        Err(_) => { for _ in 0..20 { std::thread::sleep(std::time::Duration::from_millis(10)); if let Some(x) = read() { return Some(x); } } std::fs::write(&f, &id).ok()?; Some(id) }
    }
}
