//! What an app says it can do (abilities.json), checked by the same rules as the JavaScript core (core/schema-validator.mjs).
use serde_json::Value;

pub(crate) fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}
fn id_ok(x: &str, dot: bool) -> bool {
    (2..=64).contains(&x.len())
        && x.as_bytes()[0].is_ascii_lowercase()
        && x.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_' || c == b'-' || (dot && c == b'.'))
}
/// 0 to 3 for P0 to P3; None for anything else (P4 is never allowed).
pub(crate) fn level(x: &str) -> Option<u8> {
    ["P0", "P1", "P2", "P3"].iter().position(|l| *l == x).map(|n| n as u8)
}

/// How a call may be tried again: the same list as appdoor/schemas/abilities.schema.json and the JavaScript core (tests hold all three to it).
pub const RECOVERY: [&str; 3] = ["retry_safe", "transactional", "irreversible"];
pub fn check(m: &Value) -> Result<(), String> {
    let mut bad: Vec<String> = Vec::new();
    if s(m, "schema_version") != "1.0.0" {
        bad.push("schema_version must be 1.0.0".into());
    }
    if !id_ok(s(m, "app_id"), false) {
        bad.push("app_id is missing or not valid".into());
    }
    if s(m, "app_version").is_empty() {
        bad.push("app_version is missing".into());
    }
    let Some(caps) = m.get("capabilities").and_then(Value::as_array) else {
        bad.push("capabilities must be a list".into());
        return Err(bad.join(" | "));
    };
    let mut seen = std::collections::HashSet::new();
    for c in caps {
        let id = s(c, "id");
        let mut no = |why: &str| bad.push(format!("{}: {why}", if id.is_empty() { "a capability" } else { id }));
        if !id_ok(id, true) || id.starts_with("appdoor") {
            no("its id is not valid");
        } else if !seen.insert(id.to_string()) {
            no("its id is used twice");
        }
        let (lv, class, ex) = (s(c, "level"), s(c, "data_class"), c.get("execution").cloned().unwrap_or(Value::Null));
        let approval = s(&ex, "approval");
        match level(lv) {
            None if lv == "P4" => no("P4 (delete, shell, upload, credentials) is never allowed"),
            None => no("its level must be P0, P1, P2 or P3"),
            Some(n) => {
                if s(&ex, "access") != ["read", "observe", "create", "modify"][n as usize] {
                    no("execution.access does not match its level");
                }
                if n == 3 && approval != "strong_single" {
                    no("a P3 change needs strong_single approval");
                }
                if n == 2 && approval == "none" {
                    no("a P2 create cannot go without approval");
                }
            }
        }
        match class {
            "public" | "general" | "personal" => {}
            "sensitive" if approval == "strong_single" || approval == "strong_batch" => {}
            "sensitive" => no("sensitive data needs strong approval"),
            "confidential" => no("confidential data is never released"),
            _ => no("its data_class is not valid"),
        }
        if !matches!(approval, "none" | "yes_card" | "strong_single" | "strong_batch") {
            no("execution.approval is not valid");
        }
        if !matches!(s(&ex, "connectivity"), "offline" | "lan" | "local_network" | "internet") {
            no("execution.connectivity is not valid");
        }
        if !RECOVERY.contains(&s(&ex, "recovery")) {
            no("execution.recovery is not valid");
        }
        if ex.get("allowed_destinations").and_then(Value::as_array).is_some_and(|l| l.iter().any(|d| d.as_str().is_none_or(|d| d.contains('*')))) {
            no("a destination may not be a wildcard");
        }
        if c.get("reviewed_for_agents") != Some(&Value::Bool(true)) {
            no("reviewed_for_agents must be true");
        }
        if s(c, "group").is_empty() || s(c, "what").len() < 4 {
            no("it needs a group and a description (what)");
        }
        if !matches!(s(c, "cost"), "light" | "heavy") {
            no("cost must be light or heavy");
        }
        if !c.get("timeout_ms").and_then(Value::as_u64).is_some_and(|t| (500..=300_000).contains(&t)) {
            no("timeout_ms must be 500 to 300000");
        }
        let i = c.get("inputs").cloned().unwrap_or(Value::Null);
        if s(&i, "type") != "object" || !i.get("properties").is_some_and(Value::is_object) || i.get("additionalProperties") != Some(&Value::Bool(false)) {
            no("inputs must be an object schema with properties and additionalProperties false");
        }
        for (k, p) in i.get("properties").and_then(Value::as_object).into_iter().flatten() {
            /* (names AppDoor adds itself: _dry_run, _operation_id, _background) */
            if k.starts_with('_') { no("an input's name may not start with _"); }
            if p.get("scope").is_some_and(|x| !x.as_str().is_some_and(|x| id_ok(x, false)) || !(s(p, "type") == "string" || s(p, "type") == "array" && s(&p["items"], "type") == "string")) { no("an input's scope is a name, on a string or a list of strings"); }
        }
        if c.get("scopes").is_some_and(|l| !l.as_array().is_some_and(|l| l.iter().all(|x| x.as_str().is_some_and(|x| id_ok(x, false))))) { no("scopes must be a list of names"); }
        if c.get("verify").is_some_and(|x| !x.is_boolean()) { no("verify must be true or false"); }
        if c.get("dry_run").is_some_and(|x| !x.is_boolean()) { no("dry_run must be true or false"); }
    }
    if let Some(b) = m.get("brand") { if let Err(e) = brand(b) { bad.push(format!("brand: {e}")); } }
    let mut seen = std::collections::HashSet::new();
    match m.get("events") {
        None => {}
        Some(Value::Array(l)) if l.len() <= 100 => for e in l {
            let id = s(e, "id");
            if !id_ok(id, true) || id.starts_with("appdoor") || !seen.insert(id) { bad.push(format!("event {id}: its id is not valid or used twice")); }
            if s(e, "group").is_empty() || s(e, "what").len() < 4 { bad.push(format!("event {id}: it needs a group and a description (what)")); }
            /* (an event is told without asking, so sensitive data can't be in one) */
            if !matches!(s(e, "data_class"), "public" | "general" | "personal") { bad.push(format!("event {id}: its data_class must be public, general or personal")); }
        },
        Some(_) => bad.push("events must be a list of at most 100".into()),
    }
    if bad.is_empty() { Ok(()) } else { Err(bad.join(" | ")) }
}

/// The look of the core's yes card for this app (consent.rs): { name, accent "#RRGGBB", icon "exe" or a .ico beside the program, theme auto, light
/// or dark }. Every part may be left out; nothing else may be in it. The card stays the core's own whatever it says.
fn brand(b: &Value) -> Result<(), String> {
    let Some(o) = b.as_object() else { return Err("must be an object".into()) };
    for (k, v) in o {
        let ok = match k.as_str() {
            "name" => v.as_str().is_some_and(|n| (1..=40).contains(&n.chars().count()) && !n.trim().is_empty() && !n.chars().any(hidden_char)),
            "accent" => v.as_str().and_then(hex).is_some(),
            "icon" => v.as_str().is_some_and(icon_path_ok),
            "theme" => matches!(v.as_str(), Some("auto" | "light" | "dark")),
            _ => return Err(format!("{k} is not known (name, accent, icon, theme)")),
        };
        if !ok { return Err(format!("{k} is not valid")); }
    }
    Ok(())
}
/// "#RRGGBB" as 0xRRGGBB.
pub(crate) fn hex(x: &str) -> Option<u32> {
    x.strip_prefix('#').filter(|h| h.len() == 6 && h.bytes().all(|c| c.is_ascii_hexdigit())).and_then(|h| u32::from_str_radix(h, 16).ok())
}
/// "exe" (the program's own icon), or a .ico file under the program's folder: never a drive, a share, a parent folder or a link out.
pub(crate) fn icon_path_ok(p: &str) -> bool {
    p == "exe" || ((5..=200).contains(&p.len()) && p.to_ascii_lowercase().ends_with(".ico") && !p.starts_with(['/', '\\']) && !p.contains(':')
        && !p.chars().any(hidden_char) && !p.split(['/', '\\']).any(|c| c.is_empty() || c == "." || c == ".."))
}
/// A character that shows nothing or turns text around: controls, bidi marks and zero-width ones.
pub(crate) fn hidden_char(c: char) -> bool {
    c.is_control() || matches!(c, '\u{061C}' | '\u{00AD}' | '\u{180E}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2069}' | '\u{FEFF}' | '\u{FFF9}'..='\u{FFFB}')
}

/// Checks a call's inputs against the capability's schema: nothing missing, nothing extra, each in its bounds.
pub fn check_inputs(cap: &Value, args: &Value) -> Result<(), String> {
    let Some(a) = args.as_object() else { return Err("Tool arguments must be a JSON object.".into()) };
    let schema = &cap["inputs"];
    let props = schema["properties"].as_object();
    for r in schema.get("required").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
        if a.get(r).is_none_or(Value::is_null) {
            return Err(format!("Missing required input \"{r}\"."));
        }
    }
    for (k, v) in a {
        let Some(p) = props.and_then(|p| p.get(k)) else { return Err(format!("Unexpected input property \"{k}\".")) };
        one(k, v, p)?;
    }
    Ok(())
}
fn one(k: &str, v: &Value, p: &Value) -> Result<(), String> {
    let num = |n: &str| p.get(n).and_then(Value::as_f64);
    let no = |w: &str| Err(format!("Input \"{k}\" {w}."));
    if p.get("enum").and_then(Value::as_array).is_some_and(|e| !e.contains(v)) {
        return no("is not an allowed value");
    }
    match s(p, "type") {
        "string" => {
            let Some(t) = v.as_str() else { return no("must be a string") };
            let n = t.encode_utf16().count() as f64;
            if num("minLength").is_some_and(|m| n < m) { return no("is too short"); }
            if n > num("maxLength").unwrap_or(4096.0) { return no("is too long"); }
        }
        t @ ("number" | "integer") => {
            let Some(n) = v.as_f64() else { return no("must be a number") };
            if t == "integer" && n.fract() != 0.0 { return no("must be a whole number"); }
            if num("minimum").is_some_and(|m| n < m) { return no("is too small"); }
            if num("maximum").is_some_and(|m| n > m) { return no("is too large"); }
        }
        "boolean" if !v.is_boolean() => return no("must be true or false"),
        "array" => {
            let Some(l) = v.as_array() else { return no("must be a list") };
            if num("minItems").is_some_and(|m| (l.len() as f64) < m) { return no("has too few items"); }
            if l.len() as f64 > num("maxItems").unwrap_or(100.0) { return no("has too many items"); }
            if let Some(i) = p.get("items") { for x in l { one(k, x, i)?; } }
        }
        "boolean" => {}
        _ => return no("is of a kind that is not supported"),
    }
    Ok(())
}
