// Draw's AI tools, through MCP (the Model Context Protocol: one JSON message per line over a program's own input and
// output). Draw starts a program the person added in Settings, asks for one tool and ends it again, so nothing keeps
// running between uses. Off until it is turned on. The other way, AI apps using SceneBrick, is door.rs.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};
use tauri::AppHandle;

pub const PROTOCOL: &str = "2025-06-18";

fn ok(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// A tool program the person added in Settings: what to start, and with what.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Server {
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
}

/// One conversation with a tool program: lines out, and a reader thread's lines back.
struct Session<W: Write> {
    out: W,
    rx: Receiver<Value>,
    next: u64,
}

impl<W: Write> Session<W> {
    fn send(&mut self, v: &Value) -> Result<(), String> {
        writeln!(self.out, "{v}").and_then(|_| self.out.flush()).map_err(|_| "The tool stopped.".to_string())
    }

    /// Asks one thing and waits for its answer. A question from the program meanwhile (a ping) gets a plain answer.
    fn ask(&mut self, method: &str, params: Value, wait: Duration) -> Result<Value, String> {
        self.next += 1;
        let id = self.next;
        self.send(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))?;
        let until = Instant::now() + wait;
        loop {
            let left = until.saturating_duration_since(Instant::now());
            let msg = match self.rx.recv_timeout(left) {
                Ok(m) => m,
                Err(RecvTimeoutError::Timeout) => return Err("The tool took too long.".into()),
                Err(RecvTimeoutError::Disconnected) => return Err("The tool stopped.".into()),
            };
            if msg.get("method").is_some() {
                if let Some(qid) = msg.get("id").filter(|i| !i.is_null()) {
                    let reply = if msg["method"] == "ping" { ok(qid.clone(), json!({})) } else { error(qid.clone(), -32601, "SceneBrick does not offer that.") };
                    self.send(&reply)?;
                }
                continue;
            }
            if msg.get("id").and_then(Value::as_u64) != Some(id) {
                continue;
            }
            if let Some(e) = msg.get("error") {
                return Err(e.get("message").and_then(Value::as_str).unwrap_or("The tool refused.").to_string());
            }
            return Ok(msg.get("result").cloned().unwrap_or(Value::Null));
        }
    }

    fn hello(&mut self) -> Result<(), String> {
        self.ask(
            "initialize",
            json!({ "protocolVersion": PROTOCOL, "capabilities": {}, "clientInfo": { "name": "scenebrick", "version": env!("CARGO_PKG_VERSION") } }),
            Duration::from_secs(60),
        )?;
        self.send(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))
    }
}

/// A Windows job: every program in it, and what those start, ends when the job's handle closes (SceneBrick crashing, too).
#[cfg(windows)]
struct Job(windows::Win32::Foundation::HANDLE);
#[cfg(not(windows))]
struct Job;

#[cfg(windows)]
impl Job {
    fn with(child: &std::process::Child) -> Option<Job> {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::HANDLE;
        use windows::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        unsafe {
            let job = Job(CreateJobObjectW(None, windows::core::PCWSTR::null()).ok()?);
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, (&raw const info).cast(), std::mem::size_of_val(&info) as u32).ok()?;
            AssignProcessToJobObject(job.0, HANDLE(child.as_raw_handle())).ok()?;
            Some(job)
        }
    }
}
#[cfg(not(windows))]
impl Job {
    fn with(_: &std::process::Child) -> Option<Job> {
        None
    }
}
#[cfg(windows)]
impl Drop for Job {
    fn drop(&mut self) {
        let _ = unsafe { windows::Win32::Foundation::CloseHandle(self.0) };
    }
}

/// A started tool program. Dropping it closes its input (most end at once) and then ends it.
struct Running {
    child: std::process::Child,
    /// Ends whatever the program started itself (npx starts node), when this is dropped.
    _job: Option<Job>,
    session: Option<Session<std::process::ChildStdin>>,
}

impl Running {
    fn ask(&mut self, method: &str, params: Value, wait: Duration) -> Result<Value, String> {
        self.session.as_mut().ok_or("The tool stopped.")?.ask(method, params, wait)
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        /* its input closes first: most tool programs end on that by themselves */
        drop(self.session.take());
        let until = Instant::now() + Duration::from_secs(2);
        while Instant::now() < until {
            if let Ok(Some(_)) = self.child.try_wait() {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn start(s: &Server) -> Result<Running, String> {
    use std::process::{Command, Stdio};
    let make = |program: &str, pre: &[&str]| {
        let mut c = Command::new(program);
        c.args(pre).args(&s.args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            /* CREATE_NO_WINDOW: no console flashes up */
            c.creation_flags(0x0800_0000);
        }
        c
    };
    if s.command.trim().is_empty() {
        return Err(format!("{} has no command.", s.name));
    }
    /* npx and other .cmd programs are found on PATH here and started themselves, never through the command prompt,
       which would read & | % in the arguments as its own words (Rust quotes arguments for a .cmd safely, or refuses) */
    let program = find_program(&s.command, &std::env::var("PATH").unwrap_or_default(), &std::env::var("PATHEXT").unwrap_or_default())
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| s.command.clone());
    let mut child = make(&program, &[]).spawn().map_err(|e| format!("{} could not start: {e}", s.name))?;
    let job = Job::with(&child);
    let out = child.stdin.take().ok_or("The tool has no input.")?;
    let stdout = child.stdout.take().ok_or("The tool has no output.")?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        /* one line at most 64 MB: a program that writes without end must not fill the memory */
        const MOST: u64 = 64 << 20;
        let mut rd = std::io::BufReader::new(stdout);
        let mut line = Vec::new();
        loop {
            line.clear();
            match std::io::Read::take(&mut rd, MOST).read_until(b'\n', &mut line) {
                Ok(0) | Err(_) => break,
                Ok(n) if n as u64 == MOST && !line.ends_with(b"\n") => break,
                Ok(_) => {}
            }
            if let Ok(v) = serde_json::from_slice::<Value>(&line) {
                if tx.send(v).is_err() {
                    break;
                }
            }
        }
    });
    let mut r = Running { child, _job: job, session: Some(Session { out, rx, next: 0 }) };
    r.session.as_mut().ok_or("The tool stopped.")?.hello()?;
    Ok(r)
}

/// A command typed without a folder or an ending (npx) as Windows would find it: each folder on PATH, each ending in
/// PATHEXT. None when it has a folder or an ending already, or is not found: then it is started as typed.
fn find_program(command: &str, path: &str, pathext: &str) -> Option<std::path::PathBuf> {
    let c = std::path::Path::new(command);
    if !cfg!(windows) || c.components().count() != 1 || c.extension().is_some() {
        return None;
    }
    let exts: Vec<&str> = pathext.split(';').map(str::trim).filter(|e| e.starts_with('.')).collect();
    let exts = if exts.is_empty() { vec![".com", ".exe", ".bat", ".cmd"] } else { exts };
    std::env::split_paths(path).filter(|d| !d.as_os_str().is_empty()).find_map(|d| exts.iter().map(|e| d.join(format!("{command}{e}"))).find(|f| f.is_file()))
}

fn servers(app: &AppHandle) -> Result<Vec<Server>, String> {
    let s = crate::settings::load(app);
    if !s.mcp_client {
        return Err("AI tools are off. Turn them on in Settings.".into());
    }
    Ok(s.mcp_servers)
}

/// Every tool of every program the person added, each program asked at the same time.
#[tauri::command(async)]
pub fn mcp_tools(app: AppHandle) -> Result<Value, String> {
    let list = servers(&app)?;
    let asks: Vec<_> = list
        .into_iter()
        .map(|s| {
            std::thread::spawn(move || {
                let r = start(&s).and_then(|mut r| r.ask("tools/list", json!({}), Duration::from_secs(60)));
                (s.name, r)
            })
        })
        .collect();
    let (mut tools, mut errors) = (vec![], vec![]);
    for a in asks {
        let Ok((server, r)) = a.join() else { continue };
        match r {
            Ok(v) => {
                for t in v.get("tools").and_then(Value::as_array).into_iter().flatten() {
                    if let Some(t) = tool_entry(&server, t) {
                        tools.push(t);
                    }
                }
            }
            Err(e) => errors.push(format!("{server}: {e}")),
        }
    }
    Ok(json!({ "tools": tools, "errors": errors }))
}

/// One tool as Draw shows it. A program wrote it, so only text is kept as text: a tool with no name is left out, and a
/// title or description that is not text is dropped instead of breaking the page.
fn tool_entry(server: &str, t: &Value) -> Option<Value> {
    let s = |v: Option<&Value>| v.and_then(Value::as_str).map(|s| s.chars().take(2000).collect::<String>());
    let name = s(t.get("name")).filter(|n| !n.trim().is_empty())?;
    Some(json!({
        "server": server,
        "name": name,
        "title": s(t.get("title")).or_else(|| s(t.pointer("/annotations/title"))),
        "description": s(t.get("description")),
        "inputSchema": t.get("inputSchema").filter(|v| v.is_object()),
    }))
}

/// Runs one tool and gives back what it made: text, and pictures as base64.
#[tauri::command(async)]
pub fn mcp_call(app: AppHandle, server: String, tool: String, args: Value) -> Result<Vec<Value>, String> {
    let s = servers(&app)?.into_iter().find(|s| s.name == server).ok_or("That tool program is not in Settings any more.")?;
    let mut r = start(&s)?;
    let res = r.ask("tools/call", json!({ "name": tool, "arguments": args }), Duration::from_secs(300))?;
    content_of(&res)
}

/// The parts of a tool's answer SceneBrick can use; an answer marked as an error becomes one.
pub fn content_of(res: &Value) -> Result<Vec<Value>, String> {
    let parts: Vec<Value> = res
        .get("content")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|c| matches!(c.get("type").and_then(Value::as_str), Some("text") | Some("image")))
        .cloned()
        .collect();
    if res.get("isError").and_then(Value::as_bool) == Some(true) {
        let msg: Vec<&str> = parts.iter().filter_map(|c| c.get("text").and_then(Value::as_str)).collect();
        return Err(if msg.is_empty() { "The tool refused.".into() } else { msg.join("\n") });
    }
    if parts.is_empty() {
        return Err("The tool gave back nothing SceneBrick can use.".into());
    }
    Ok(parts)
}

/// Sets the tool programs (only Settings does, so a stale copy of the settings elsewhere can't undo it).
#[tauri::command]
pub fn mcp_set_servers(app: AppHandle, servers: Vec<Server>) -> Result<(), String> {
    let mut seen = std::collections::HashSet::new();
    for s in &servers {
        if s.name.trim().is_empty() || s.command.trim().is_empty() {
            return Err("Each tool program needs a name and a command.".into());
        }
        if !seen.insert(s.name.trim().to_lowercase()) {
            return Err(format!("There are two called {}.", s.name.trim()));
        }
    }
    crate::settings::update(&app, |st| st.mcp_servers = servers).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_client_waits_for_its_own_answer_and_answers_a_ping() {
        let (tx, rx) = std::sync::mpsc::channel();
        tx.send(json!({ "jsonrpc": "2.0", "method": "notifications/message", "params": {} })).unwrap();
        tx.send(json!({ "jsonrpc": "2.0", "id": 99, "method": "ping" })).unwrap();
        tx.send(json!({ "jsonrpc": "2.0", "id": 7, "result": { "stale": true } })).unwrap();
        tx.send(json!({ "jsonrpc": "2.0", "id": 1, "result": { "tools": [] } })).unwrap();
        let mut s = Session { out: Vec::<u8>::new(), rx, next: 0 };
        assert_eq!(s.ask("tools/list", json!({}), Duration::from_secs(1)).unwrap(), json!({ "tools": [] }));
        let sent = String::from_utf8(s.out.clone()).unwrap();
        let lines: Vec<Value> = sent.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(lines[0]["method"], "tools/list");
        assert_eq!(lines[1]["id"], 99, "the ping is answered");
        drop(tx);
        assert_eq!(s.ask("tools/call", json!({}), Duration::from_millis(50)).unwrap_err(), "The tool stopped.");
        let (_tx, rx) = std::sync::mpsc::channel();
        let mut s = Session { out: Vec::<u8>::new(), rx, next: 0 };
        assert_eq!(s.ask("tools/list", json!({}), Duration::from_millis(50)).unwrap_err(), "The tool took too long.");
    }

    #[test]
    fn tools_from_a_program_keep_only_text() {
        let t = tool_entry("P", &json!({ "name": "make", "title": 5, "description": { "x": 1 }, "inputSchema": "no" })).unwrap();
        assert_eq!(t["name"], "make");
        assert!(t["title"].is_null() && t["description"].is_null() && t["inputSchema"].is_null());
        assert!(tool_entry("P", &json!({ "name": 3 })).is_none(), "no name, no tool");
        assert_eq!(tool_entry("P", &json!({ "name": "a", "annotations": { "title": "Make" } })).unwrap()["title"], "Make");
    }

    #[cfg(windows)]
    #[test]
    fn a_cmd_program_is_found_on_path_not_run_through_the_command_prompt() {
        let d = std::env::temp_dir().join(format!("sb-path-{}", crate::library::now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("maker.cmd"), "@echo off").unwrap();
        let path = std::env::join_paths([std::path::PathBuf::from(r"C:\nowhere"), d.clone()]).unwrap().to_string_lossy().to_string();
        let found = find_program("maker", &path, ".COM;.EXE;.CMD").expect("found on PATH");
        assert_eq!(found.parent(), Some(d.as_path()));
        assert!(found.to_string_lossy().to_lowercase().ends_with("maker.cmd"));
        assert_eq!(find_program("maker.cmd", &path, ".CMD"), None, "an ending given: started as typed");
        assert_eq!(find_program(r"C:\x\maker", &path, ".CMD"), None, "a folder given: started as typed");
        assert_eq!(find_program("missing", &path, ".CMD"), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_tool_answer_keeps_text_and_pictures_only() {
        let res = json!({ "content": [{ "type": "text", "text": "hi" }, { "type": "audio", "data": "x" }, { "type": "image", "data": "AA==", "mimeType": "image/png" }] });
        assert_eq!(content_of(&res).unwrap().len(), 2);
        assert_eq!(content_of(&json!({ "content": [{ "type": "text", "text": "no key" }], "isError": true })).unwrap_err(), "no key");
        assert!(content_of(&json!({ "content": [] })).is_err());
    }
}
