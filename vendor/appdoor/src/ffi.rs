//! The same core for C and C# (include/appdoor.h, csharp/AppDoor.cs). Text is UTF-8 ended by a zero. No panic crosses.
use crate::{helper, Ask, Call, Door, Said};
use serde_json::{json, Value};
use std::ffi::{c_char, c_void, CStr};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{atomic::{AtomicBool, Ordering::SeqCst}, Arc};

pub const VERSION: u32 = 3;
/// A call inside the app's callback: its answer so far, whether it may still write, and what AppDoor says about it.
pub struct Reply { text: Option<String>, stop: Arc<AtomicBool>, preview: bool, scopes: String }
#[repr(C)]
pub struct Text { pub ptr: *mut u8, pub len: usize, pub cap: usize }
/// Does one call: gives its answer with appdoor_reply (JSON, or plain text) and returns 0, or why not and returns 1.
pub type DoFn = unsafe extern "C" fn(tool: *const c_char, args_json: *const c_char, reply: *mut Reply, user: *mut c_void) -> i32;
/// Asks the person: 0 no, 1 yes, 2 yes confirmed with Windows Hello, 3 nobody can be asked now.
pub type AskFn = unsafe extern "C" fn(ask_json: *const c_char, user: *mut c_void) -> i32;
struct User(*mut c_void);
unsafe impl Send for User {}
unsafe impl Sync for User {}

unsafe fn text<'a>(p: *const c_char) -> Option<&'a str> { if p.is_null() { None } else { CStr::from_ptr(p).to_str().ok() } }
fn z(s: &str) -> Vec<u8> { s.bytes().filter(|b| *b != 0).chain([0]).collect() }
fn give(s: String) -> Text { let mut v = std::mem::ManuallyDrop::new(s.into_bytes()); Text { ptr: v.as_mut_ptr(), len: v.len(), cap: v.capacity() } }
const NONE: Text = Text { ptr: std::ptr::null_mut(), len: 0, cap: 0 };

#[no_mangle]
pub extern "C" fn appdoor_version() -> u32 { VERSION }

/// Opens the door. 0 and `out` on success; otherwise 1 and why in `why` (free it).
/// # Safety
/// Text is valid, zero-ended UTF-8; the callbacks may be called from any thread until appdoor_close returns.
#[no_mangle]
pub unsafe extern "C" fn appdoor_open(manifest: *const c_char, settings_file: *const c_char, work: Option<DoFn>, ask: Option<AskFn>, user: *mut c_void, out: *mut *mut Door, why: *mut Text) -> i32 {
    if !why.is_null() { *why = NONE; }
    let r = catch_unwind(AssertUnwindSafe(|| {
        let (Some(m), Some(work), Some(ask), false) = (text(manifest), work, ask, out.is_null()) else { return Err("something needed is missing".to_string()) };
        let (u, v) = (User(user), User(user));
        Door::open(m, text(settings_file).filter(|s| !s.is_empty()).map(Into::into),
            move |c: Call| { let u = &u; let (t, a) = (z(&c.tool), z(&c.args.to_string())); let mut r = Reply { text: None, stop: c.cancelled.clone(), preview: c.preview || c.checking, scopes: c.scopes.to_string() }; let code = unsafe { work(t.as_ptr().cast(), a.as_ptr().cast(), &mut r, u.0) }; let s = r.text.unwrap_or_default(); if code == 0 { Ok(serde_json::from_str::<Value>(&s).unwrap_or(Value::String(s))) } else { Err(if s.is_empty() { "The app could not do that.".into() } else { s }) } },
            move |a: Ask| { let v = &v; let j = z(&json!({ "tool": a.tool, "what": a.what, "args": a.args, "client": a.client, "remote": a.remote, "strong": a.strong }).to_string()); match unsafe { ask(j.as_ptr().cast(), v.0) } { /* (2, once "yes with Hello", is a plain yes: the core asks Hello itself) */ 1 | 2 => Said::Yes, 3 => Said::CantAsk, _ => Said::No } })
    })).unwrap_or_else(|_| Err("it failed inside".into()));
    match r { Ok(d) => { *out = Box::into_raw(Box::new(d)); 0 } Err(e) => { if !why.is_null() { *why = give(e); } 1 } }
}
/// Gives a call's answer, inside the callback.
/// # Safety
/// `r` is the one the callback was given.
#[no_mangle]
pub unsafe extern "C" fn appdoor_reply(r: *mut Reply, t: *const c_char) { if !r.is_null() { (*r).text = text(t).map(String::from); } }
/// 1 while the call may still change something: ask right before the write. 0 once the agent gave up, the user stopped agents or time ran out, and
/// always 0 in a dry run or a check.
/// # Safety
/// `r` is the one the callback was given, and the callback has not returned.
#[no_mangle]
pub unsafe extern "C" fn appdoor_may_commit(r: *const Reply) -> i32 { (!r.is_null() && !(*r).preview && !(*r).stop.load(SeqCst)) as i32 }
/// What the user lets agents reach, for the scopes this tool uses: { name: [ ... ] }. Free it.
/// # Safety
/// As appdoor_may_commit.
#[no_mangle]
pub unsafe extern "C" fn appdoor_scopes(r: *const Reply) -> Text { if r.is_null() { NONE } else { give((*r).scopes.clone()) } }
/// Whether an address the app is about to connect to (as text: "1.2.3.4", "2606:4700::1111") is on the public internet: 1 yes, 0 no (this
/// PC, its own network, metadata, CGNAT and the rest public_ip refuses), -1 not an address. For the address actually connected to, after the
/// app resolved a name itself; better still, connect only to Call.scopes["_addresses"].
/// # Safety
/// `ip` is a C string or null.
#[no_mangle]
pub unsafe extern "C" fn appdoor_public_ip(ip: *const c_char) -> i32 { match text(ip).and_then(|t| t.trim().parse::<std::net::IpAddr>().ok()) { Some(a) => crate::policy::public_ip(a) as i32, None => -1 } }
/// Tells agents that one of the manifest's events happened (data as JSON). 0 kept for them, 2 the user does not let agents hear of it, 1 and why when it is not valid.
/// # Safety
/// As appdoor_get.
#[no_mangle]
pub unsafe extern "C" fn appdoor_emit(d: *const Door, event: *const c_char, data: *const c_char, why: *mut Text) -> i32 {
    if !why.is_null() { *why = NONE; }
    let r = catch_unwind(AssertUnwindSafe(|| { if d.is_null() { return Err("no door".to_string()); } let v: Value = serde_json::from_str(text(data).unwrap_or("{}")).map_err(|_| "the data is not JSON")?; (*d).emit(text(event).unwrap_or(""), v) })).unwrap_or_else(|_| Err("it failed inside".into()));
    match r { Ok(true) => 0, Ok(false) => 2, Err(e) => { if !why.is_null() { *why = give(e); } 1 } }
}
/// "settings", "history", "jobs" or "receipts", as JSON. Free it.
/// # Safety
/// `d` came from appdoor_open and is not closed.
#[no_mangle]
pub unsafe extern "C" fn appdoor_get(d: *const Door, what: *const c_char) -> Text {
    catch_unwind(AssertUnwindSafe(|| { if d.is_null() { return NONE; } match text(what) { Some("settings") => give((*d).settings().to_string()), Some("history") => give((*d).history().to_string()), Some("jobs") => give((*d).jobs().to_string()), Some("receipts") => give((*d).receipts().to_string()), _ => NONE } })).unwrap_or(NONE)
}
/// Changes settings (JSON, only the keys to change) from the app's own screen. 0 when done, else 1 and why.
/// # Safety
/// As appdoor_get.
#[no_mangle]
pub unsafe extern "C" fn appdoor_set(d: *const Door, change: *const c_char, why: *mut Text) -> i32 {
    if !why.is_null() { *why = NONE; }
    let r = catch_unwind(AssertUnwindSafe(|| { if d.is_null() { return Err("no door".to_string()); } let v: Value = text(change).and_then(|t| serde_json::from_str(t).ok()).ok_or("that is not JSON")?; (*d).set(&v) })).unwrap_or_else(|_| Err("it failed inside".into()));
    match r { Ok(()) => 0, Err(e) => { if !why.is_null() { *why = give(e); } 1 } }
}
/// Closes the door: every agent is let go, running calls are told to stop.
/// # Safety
/// `d` came from appdoor_open; it is not used after.
#[no_mangle]
pub unsafe extern "C" fn appdoor_close(d: *mut Door) { if !d.is_null() { let _ = catch_unwind(AssertUnwindSafe(|| drop(Box::from_raw(d)))); } }
/// YourApp.exe --mcp: passes an agent's messages to the running app. Returns the exit code.
/// # Safety
/// Text is valid, zero-ended UTF-8.
#[no_mangle]
pub unsafe extern "C" fn appdoor_helper(app_id: *const c_char, app_name: *const c_char) -> i32 { let (Some(i), n) = (text(app_id), text(app_name)) else { return 2 }; catch_unwind(AssertUnwindSafe(|| helper(i, n.unwrap_or(i)))).unwrap_or(3) }
/// # Safety
/// `t` came from this library and is freed once.
#[no_mangle]
pub unsafe extern "C" fn appdoor_free(t: Text) { if !t.ptr.is_null() { drop(Vec::from_raw_parts(t.ptr, t.len, t.cap)); } }
