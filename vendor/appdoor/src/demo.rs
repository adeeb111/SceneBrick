//! The smallest app with a door, for tests and to read: `appdoor-demo` opens it and waits for its input to end; `appdoor-demo --mcp` is what
//! an agent starts. It offers the pilot's AdeeboMeter abilities with invented answers.
use serde_json::{json, Value};
fn main() {
    let app = std::env::var("APPDOOR_DEMO_ID").unwrap_or_else(|_| "adeebometer".into());
    if std::env::args().any(|a| a == "--mcp") { std::process::exit(appdoor::helper(&app, "Demo")); }
    let mut m: Value = serde_json::from_str(include_str!("../../pilots/adeebometer/abilities.json")).expect("the pilot's abilities");
    m["app_id"] = json!(app);
    let door = appdoor::Door::open(&m.to_string(), None, |c| Ok(match c.tool.as_str() { "status" => json!({ "state": "stable", "ping_ms": 14.2 }), t => json!({ "did": t, "with": c.args }) }), |a| { eprintln!("asked: {} {}", a.tool, a.args); appdoor::Said::Yes });
    let door = match door { Ok(d) => d, Err(e) => { eprintln!("{e}"); std::process::exit(1) } };
    door.set(&json!({ "on": true, "max_level": "P3", "personal": true, "groups": { "*": true }, "tools": { "*": "searchable", "status": "featured" } })).expect("settings");
    println!("open");
    let _ = std::io::copy(&mut std::io::stdin(), &mut std::io::sink());
}
