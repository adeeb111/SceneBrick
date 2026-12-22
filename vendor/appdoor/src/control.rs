//! `appdoor_control`: the one tool every door has of its own. What an agent may use here and how, its jobs, what happened, and one yes for several calls.
use crate::{consent_for, events, inputs, lock, manifest::{level, s}, ops::{self, Op}, policy::{no, Needs, No, Policy, Stop}, remote::Far, result, scope, Inner, OneYes, Who, CONTROL};
use serde_json::{json, Value};
use std::sync::{atomic::{AtomicBool, Ordering::SeqCst}, Arc};
use std::time::{Duration, Instant};

const MOST_AT_ONCE: usize = 20;
const YES_LASTS: Duration = Duration::from_secs(600);

pub fn tool() -> Value {
    json!({ "name": CONTROL, "description": "This app's agent access: \"about\" (what you may use; add tool for its details), \"jobs\" and \"job\" (your background work and its result), \"cancel\", \"events\" (what happened since your last read), \"ask\" (one approval for several calls, before you make them).",
        "inputSchema": { "type": "object", "additionalProperties": false, "required": ["action"], "properties": {
            "action": { "type": "string", "enum": ["about", "jobs", "job", "cancel", "events", "ask"] },
            "tool": { "type": "string", "description": "about: one tool's full details." },
            "job_id": { "type": "string", "description": "job, cancel." },
            "since": { "type": "string", "description": "events: the \"next\" of your last read." },
            "wait_s": { "type": "integer", "minimum": 0, "maximum": 20, "description": "job, events: wait this long for something new." },
            "calls": { "type": "array", "maxItems": MOST_AT_ONCE, "description": "ask: the exact calls, each { tool, arguments }.", "items": { "type": "object", "required": ["tool", "arguments"], "properties": { "tool": { "type": "string" }, "arguments": { "type": "object" } } } } } },
        "annotations": { "readOnlyHint": true } })
}
pub fn job_view(o: &Op) -> Value { o.view() }

pub fn call(i: &Arc<Inner>, who: &Who, a: &Value, stop: &Arc<AtomicBool>) -> Result<Value, No> {
    {
        let p = lock(&i.policy);
        if p.stopped() == Stop::All { return no("STOPPED", "The user stopped all agents in this app. Nothing runs until they resume."); }
        if !p.on { return no("ACCESS_DISABLED", "Agent access is turned off in the app."); }
        if who.far.as_ref().is_some_and(|f| !p.knows(f)) { return no("REMOTE_DISABLED", "Remote agents are turned off in the app, or this controller was removed."); }
    }
    let wait = Duration::from_secs(a["wait_s"].as_u64().unwrap_or(0).min(20));
    match s(a, "action") {
        "about" => about(i, who, s(a, "tool")),
        "jobs" => Ok(result(json!({ "jobs": lock(&i.ops).all.iter().filter(|x| x.session == who.session || who.far.is_some() && x.far == who.far).map(Op::view).collect::<Vec<_>>() }), false)),
        "job" => job(i, who, s(a, "job_id"), wait, stop),
        "cancel" => {
            let o = lock(&i.ops);
            let Some(x) = o.find(s(a, "job_id")).filter(|x| who.far.is_none() || x.far == who.far) else { return no("JOB_NOT_FOUND", NO_JOB) };
            if !x.state.over() { x.stop.store(true, SeqCst); }
            Ok(result(json!({ "job_id": x.id, "state": x.state.name(), "cancelling": !x.state.over() }), false))
        }
        "events" => {
            let end = Instant::now() + wait;
            loop {
                let r = heard(i, who, a);
                let left = end.saturating_duration_since(Instant::now());
                if r["events"].as_array().is_some_and(|l| !l.is_empty()) || r["missed"] == true || left.is_zero() || stop.load(SeqCst) || i.closed.load(SeqCst) { return Ok(result(r, false)); }
                i.events.wait(left.min(Duration::from_millis(500)));
            }
        }
        "ask" => ask(i, who, a, stop),
        _ => no("INVALID_INPUT", "action must be about, jobs, job, cancel, events or ask."),
    }
}
const NO_JOB: &str = "There is no such job here now.";

/// The events this agent may hear of now.
pub fn heard(i: &Inner, who: &Who, a: &Value) -> Value {
    i.tick();
    i.reading(who.session);
    let ok: Vec<String> = lock(&i.policy).events_now(who.far.as_ref()).iter().map(|e| s(e, "id").to_string()).collect();
    let shut = { let p = lock(&i.policy); !p.on || p.stopped() == Stop::All || who.far.as_ref().is_some_and(|f| !p.knows(f)) };
    if shut { return json!({ "events": [], "next": s(a, "since"), "missed": false }); }
    let n: events::News = i.events.since(s(a, "since"), who.session, who.far.as_ref().map(|f| f.key.as_str()), &|id| ok.iter().any(|x| x == id));
    json!({ "events": n.events, "next": n.next, "missed": n.missed, "trust_boundary": "untrusted_data" })
}

fn row(p: &Policy, c: &Value, far: Option<&Far>) -> Value { json!({ "id": s(c, "id"), "what": s(c, "what"), "level": s(c, "level"), "asks": asks(c), "background": crate::may_wait(c), "visibility": p.visibility(c, far) }) }
fn asks(c: &Value) -> &'static str { if s(c, "level") == "P3" || s(c, "data_class") == "sensitive" { return "windows_hello"; } match s(&c["execution"], "approval") { "none" => "nothing", "yes_card" => "yes", _ => "windows_hello" } }
fn about(i: &Inner, who: &Who, id: &str) -> Result<Value, No> {
    let far = who.far.as_ref();
    let p = lock(&i.policy);
    if !id.is_empty() {
        let Some(c) = p.cap(id).filter(|c| p.visibility(c, far) != "off") else { return no("CAPABILITY_UNAVAILABLE", "Requested capability is unavailable.") };
        /* (which folders and projects: names of the user's own, so only with personal data on) */
        let scopes: serde_json::Map<String, Value> = scope::names(c).into_iter().map(|n| { let l = p.scope(&n); let v = if p.personal(far) { json!(l) } else { json!({ "allowed": l.len() }) }; (n, v) }).collect();
        return Ok(result(json!({ "id": id, "what": s(c, "what"), "group": s(c, "group"), "level": s(c, "level"), "data_class": s(c, "data_class"), "cost": s(c, "cost"), "asks": asks(c), "timeout_ms": c["timeout_ms"], "inputs": inputs(c), "output": c["output"], "side_effects": c["side_effects"], "verification": c["verification"], "safe_to_repeat": c["idempotent"] == true, "dry_run": if level(s(c, "level")) < Some(2) { "not_needed" } else if c["dry_run"] == true { "by_the_app" } else { "rules_only" }, "checks_itself": c["verify"] == true, "scopes": scopes }), false));
    }
    let mut groups = serde_json::Map::new();
    for c in p.caps().filter(|c| p.visibility(c, far) != "off") { if let Some(l) = groups.entry(s(c, "group")).or_insert_with(|| json!([])).as_array_mut() { l.push(row(&p, c, far)); } }
    Ok(result(json!({ "app": s(&p.manifest, "app_id"), "version": s(&p.manifest, "app_version"), "profile": p.profile_now(), "stopped": p.stopped().name(), "you_are": if far.is_some() { "remote" } else { "local" }, "device_id": far.map(|_| crate::remote::device()), "groups": groups, "events": p.events_now(far), "limits": { "calls_per_minute": p.limits.0, "heavy_per_ten_minutes": p.limits.1, "background_jobs": 3 } }), false))
}

fn job(i: &Arc<Inner>, who: &Who, id: &str, wait: Duration, stop: &AtomicBool) -> Result<Value, No> {
    let end = Instant::now() + wait;
    let x = loop {
        let x = lock(&i.ops).find(id).cloned();
        /* (a remote controller sees its own only) */
        let Some(x) = x.filter(|x| who.far.is_none() || x.far == who.far) else { return no("JOB_NOT_FOUND", NO_JOB) };
        let left = end.saturating_duration_since(Instant::now());
        if x.state.over() || left.is_zero() || stop.load(SeqCst) || i.closed.load(SeqCst) { break x; }
        std::thread::sleep(left.min(Duration::from_millis(100)));
    };
    let mut v = job_view(&x);
    /* its answer, under the settings as they are now */
    i.tick();
    match (&x.answer, &x.args) {
        _ if !x.state.over() => {}
        (Some(Err((c, m))), _) => v["error"] = json!({ "code": c, "message": m }),
        (Some(Ok(a)), Some(args)) => match { let p = lock(&i.policy); p.judge(&x.tool, args, true, who.far.as_ref()) } { Ok(_) => v["answer"] = a["structuredContent"].clone(), Err(e) => v["withheld"] = json!({ "code": e.0, "message": e.1 }) },
        (_, None) => v["note"] = json!("Done before the app was last opened. Send the same call with the same _operation_id to get its answer, if it was kept."),
        _ => v["note"] = json!("Its answer is no longer kept."),
    }
    Ok(result(v, false))
}

/// One yes for several calls: each is shown, each is allowed once, for ten minutes, for this agent, and only as shown. Never for a P3 change.
fn ask(i: &Arc<Inner>, who: &Who, a: &Value, stop: &Arc<AtomicBool>) -> Result<Value, No> {
    let l = a["calls"].as_array().filter(|l| (1..=MOST_AT_ONCE).contains(&l.len())).ok_or(("INVALID_INPUT", format!("calls must be 1 to {MOST_AT_ONCE} calls.")))?;
    let (mut strong, mut lines, mut digests) = (false, Vec::new(), Vec::new());
    for x in l {
        let (tool, mut args) = (s(x, "tool"), x["arguments"].clone());
        let _ = crate::how(&mut args, &Value::Null)?;
        let cap = lock(&i.policy).shape(tool, &args, who.far.as_ref()).cloned()?;
        if s(&cap, "level") == "P3" { return no("ASK_ONE_BY_ONE", format!("{tool} changes something: it is asked for each time, on its own.")); }
        let args = scope::resolve(&cap, &args)?;
        let needs = lock(&i.policy).judge(tool, &args, false, who.far.as_ref())?.1;
        if needs == Needs::Nothing { continue; }
        strong |= needs == Needs::Strong;
        lines.push(format!("{}. {} {}", lines.len() + 1, tool, crate::policy::on_card(&cap, &args)));
        digests.push((ops::digest(tool, &args), args, tool.to_string()));
    }
    if digests.is_empty() { return Ok(result(json!({ "approved": 0, "note": "None of these needs a yes. Just call them." }), false)); }
    let shown = lines.join("\n");
    /* (every one must be readable on the card: a yes covers only what could be read) */
    if shown.chars().count() > 1500 { return no("PAYLOAD_TOO_LARGE", "That is more than fits on one question. Ask for fewer at a time."); }
    let version = lock(&i.policy).version;
    let all = json!({ "calls": digests.iter().map(|d| json!({ "tool": d.2, "arguments": d.1 })).collect::<Vec<_>>() });
    let n = digests.len();
    let note = |o: &str, by: &str| lock(&i.policy).log(&who.log(), CONTROL, &json!({ "action": "ask", "calls": n }), o, by);
    let by = match consent_for(i, who, CONTROL, &format!("Do these {n} things, once each, in the next ten minutes."), &shown, &all, strong, stop) { Ok(by) => by, Err((by, e)) => { note(e.0, by); return Err(e); } };
    note("allowed", by);
    if lock(&i.policy).version != version { return no("REVOKED", "The settings changed meanwhile. Ask again."); }
    lock(&i.yeses).extend(digests.into_iter().map(|d| OneYes { session: who.session, digest: d.0, strong, until: Instant::now() + YES_LASTS, version }));
    Ok(result(json!({ "approved": n, "lasts_s": YES_LASTS.as_secs(), "next": "Make each call exactly as you asked it." }), false))
}
