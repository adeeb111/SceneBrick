// What AI apps do with the screen itself, each time after the person's yes (door.rs): showing them something on it (drawn
// by livedraw.rs), and taking one picture of it. Nothing here runs by itself; the only thing that goes on after an answer
// is the watch that takes an AI app's drawing away the moment a yes card opens.
use appdoor::consent::clean;
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::AppHandle;

use crate::library::Captured;
use crate::livedraw::{self, Guide};

pub const MAX_ITEMS: usize = 20;
const MAX_TEXT: usize = 160;
pub const MAX_SECONDS: u32 = 60;
const WAITING: &str = "SceneBrick is asking the person something right now. Try again when it is answered.";

/// A monitor as the AI app is told of it: its number (the same one capture and Live Draw use) and its size in pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Screen {
    pub w: u32,
    pub h: u32,
    pub primary: bool,
}

fn screens() -> Result<(Vec<xcap::Monitor>, Vec<Screen>), String> {
    let all = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let s = all.iter().map(|m| Screen { w: m.width().unwrap_or(0), h: m.height().unwrap_or(0), primary: m.is_primary().unwrap_or(false) }).collect();
    Ok((all, s))
}

fn pick(all: &[Screen], args: &Value) -> Result<usize, String> {
    let n = match args.get("monitor").and_then(Value::as_u64) {
        Some(n) => n as usize,
        None => all.iter().position(|s| s.primary).unwrap_or(0),
    };
    if all.get(n).is_some_and(|s| s.w > 0 && s.h > 0) { Ok(n) } else { Err(format!("There is no monitor {n}. The first is 0; there are {}.", all.len())) }
}

/* ---------------------------------------------------------------- showing something */

/// "region 120,80,300,40 Press this": the kind, its numbers, its text. Everything in it comes from the AI app.
fn item(line: &str, monitor: usize, on: Screen, seconds: u32, steps: &mut u32) -> Result<Guide, String> {
    let shown = clean(line, 60);
    let wrong = |why: &str| Err(format!("\"{shown}\": {why}"));
    let mut parts = line.trim().splitn(3, char::is_whitespace);
    let (kind, nums) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let text = clean(parts.next().unwrap_or(""), MAX_TEXT);
    let v: Vec<f64> = nums.split(',').filter_map(|n| n.parse::<f64>().ok()).filter(|n| n.is_finite()).collect();
    if v.is_empty() || v.len() != nums.split(',').count() {
        return wrong("after the kind come its numbers, with commas and no spaces: region 120,80,300,40 Press this");
    }
    let on_it = |x: f64, y: f64| x >= 0.0 && y >= 0.0 && x <= f64::from(on.w) && y <= f64::from(on.h);
    let (w, h, n) = match (kind, v.len()) {
        ("pointer" | "text", 2) => (0.0, 0.0, 0),
        ("step", 2) => { *steps += 1; (0.0, 0.0, *steps) }
        ("step", 3) if (1.0..=99.0).contains(&v[2]) && v[2].fract() == 0.0 => { *steps = v[2] as u32; (0.0, 0.0, *steps) }
        ("region" | "spotlight", 4) if v[2] >= 1.0 && v[3] >= 1.0 => (v[2], v[3], 0),
        ("arrow", 4) if on_it(v[2], v[3]) => (v[2] - v[0], v[3] - v[1], 0),
        ("pointer" | "text" | "step" | "region" | "spotlight" | "arrow", _) => return wrong("those numbers do not fit. pointer x,y; region x,y,width,height; spotlight x,y,width,height; arrow x,y,tipx,tipy; text x,y; step x,y or step x,y,number"),
        _ => return wrong("the kinds are pointer, region, arrow, text, step and spotlight"),
    };
    if !on_it(v[0], v[1]) {
        return wrong(&format!("that is outside monitor {monitor}, which is {} x {} pixels", on.w, on.h));
    }
    if kind == "text" && text.is_empty() {
        return wrong("say which text");
    }
    /* a box that runs off the edge ends there */
    let (w, h) = if matches!(kind, "region" | "spotlight") { (w.min(f64::from(on.w) - v[0]).max(1.0), h.min(f64::from(on.h) - v[1]).max(1.0)) } else { (w, h) };
    Ok(Guide { monitor, kind: kind.into(), x: v[0], y: v[1], w, h, text, n, seconds })
}

fn guides(args: &Value, all: &[Screen]) -> Result<Vec<Guide>, String> {
    let monitor = pick(all, args)?;
    let seconds = args.get("seconds").and_then(Value::as_u64).map_or(20, |s| (s as u32).clamp(1, MAX_SECONDS));
    let list: Vec<&str> = args.get("items").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
    if list.is_empty() || list.len() > MAX_ITEMS {
        return Err(format!("Give 1 to {MAX_ITEMS} items."));
    }
    let mut steps = 0;
    list.iter().map(|l| item(l, monitor, all[monitor], seconds, &mut steps)).collect()
}

/// Whether a yes card is on the screen, or a question is waiting for its turn. AppDoor's list of jobs says so, but not for
/// the card that asks one yes for several calls: that one is looked for by its window (another app's card counts too).
pub fn card_open(jobs: &Value) -> bool {
    jobs.as_array().into_iter().flatten().any(|j| j["asking"] == true) || card_window()
}

#[cfg(windows)]
fn card_window() -> bool {
    use windows::{core::{w, PCWSTR}, Win32::UI::WindowsAndMessaging::FindWindowW};
    unsafe { FindWindowW(w!("AppDoorYesCard"), PCWSTR::null()) }.is_ok_and(|h| !h.is_invalid())
}
#[cfg(not(windows))]
fn card_window() -> bool {
    false
}

/// Whether the person was asked for this very picture. AppDoor also has one yes for several calls, good for ten minutes: with
/// that an AI app could look at the screen later, unseen, so it does not count here. A call that used it was never asked
/// about, which AppDoor's list shows; with two at once both must have been.
fn asked_now(jobs: &Value) -> bool {
    let mut mine = jobs.as_array().into_iter().flatten().filter(|j| j["tool"] == "capture_screen" && j["state"] == "running").peekable();
    mine.peek().is_some() && mine.all(|j| j["waiting_for_yes_ms"].as_u64().unwrap_or(0) > 0)
}

/// Whose drawing it is, as it is shown beside it. The name is the AI app's own word, so it says first what it is: one that
/// calls itself SceneBrick still reads "AI app". More than one asking at this moment: not guessed.
pub fn from(jobs: &Value, tool: &str) -> String {
    let mut who: Vec<&str> = jobs.as_array().into_iter().flatten().filter(|j| j["tool"] == tool && j["state"] == "running").filter_map(|j| j["client"].as_str()).collect();
    who.sort_unstable();
    who.dedup();
    match who[..] {
        [one] if !clean(one, 40).is_empty() => format!("AI app: {}", clean(one, 40)),
        _ => "AI app".into(),
    }
}

/// Draws what the AI app asked for. Never beside an open yes card: that is refused, and a card that opens later takes the
/// drawing away before its Allow counts (AppDoor waits 0.7 s), so nothing can stand over it or look like part of it.
pub fn show(app: &AppHandle, args: &Value, jobs: fn() -> Value, go: &dyn Fn() -> Result<(), String>) -> Result<Value, String> {
    let list = guides(args, &screens()?.1)?;
    let (shown, seconds) = (list.len(), list[0].seconds);
    let now = jobs();
    if card_open(&now) {
        return Err(WAITING.into());
    }
    go()?;
    livedraw::guide(app, &from(&now, "show_on_screen"), list)?;
    let a = app.clone();
    std::thread::spawn(move || {
        /* a good while longer than it shows: its pages load first. Cleared for as long as a card is open, not once: what was
           still being put on the screen when it opened goes too */
        let until = Instant::now() + Duration::from_secs(u64::from(seconds) + 30);
        while Instant::now() < until {
            if card_open(&jobs()) {
                livedraw::guide_clear(&a);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    });
    Ok(json!({ "shown": shown, "seconds": seconds, "hint": "It goes away by itself, with clear_screen, or when SceneBrick asks the person something." }))
}

/* ---------------------------------------------------------------- one picture of the screen */

/// Where a picture was taken: the monitor, and the area in that monitor's pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Place {
    monitor: usize,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

fn place(args: &Value, all: &[Screen]) -> Result<Place, String> {
    let monitor = pick(all, args)?;
    let on = all[monitor];
    let Some(a) = args.get("area").and_then(Value::as_array) else { return Ok(Place { monitor, x: 0, y: 0, w: on.w, h: on.h }) };
    let v: Vec<f64> = a.iter().filter_map(Value::as_f64).filter(|n| n.is_finite()).collect();
    let [x, y, w, h] = v[..] else { return Err("area is x, y, width, height.".into()) };
    let (l, t, r, b) = (x.floor().max(0.0), y.floor().max(0.0), (x + w).ceil().min(f64::from(on.w)), (y + h).ceil().min(f64::from(on.h)));
    if w <= 0.0 || h <= 0.0 || r - l < 1.0 || b - t < 1.0 {
        return Err(format!("That area is outside monitor {monitor}, which is {} x {} pixels.", on.w, on.h));
    }
    Ok(Place { monitor, x: l as i32, y: t as i32, w: (r - l) as u32, h: (b - t) as u32 })
}

/// The picture, and with an area what it was cut from: private details are looked for in all of the monitor, as the word
/// that says a text is a password can stand outside the area.
pub struct Taken {
    pub png: Vec<u8>,
    pub about: Captured,
    pub shown: Shown,
    /// the whole monitor, and the area in that picture's pixels
    pub around: Option<(Vec<u8>, [u32; 4])>,
}

fn png_of(img: image::RgbaImage) -> Result<Vec<u8>, String> {
    let mut png = vec![];
    image::DynamicImage::ImageRgba8(img).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(png)
}

/// Places covered for good, in whole pixels, outwards: no half-covered edge is left to read.
pub fn cover(png: &[u8], at: &[[f64; 4]]) -> Result<Vec<u8>, String> {
    let mut img = crate::library::decode(png)?.into_rgba8();
    let (w, h) = (f64::from(img.width()), f64::from(img.height()));
    for [x, y, bw, bh] in at {
        let (l, t) = (x.floor().clamp(0.0, w) as u32, y.floor().clamp(0.0, h) as u32);
        let (r, b) = ((x + bw).ceil().clamp(0.0, w) as u32, (y + bh).ceil().clamp(0.0, h) as u32);
        for (px, py) in (t..b).flat_map(|py| (l..r).map(move |px| (px, py))) {
            img.put_pixel(px, py, image::Rgba([0x1d, 0x1f, 0x29, 255]));
        }
    }
    png_of(img)
}

/// The area in the pixels of a picture of all of the monitor (`size`), which can be another number than the monitor's own.
fn cut(at: &Place, on: Screen, size: (u32, u32)) -> [u32; 4] {
    let (kx, ky) = (f64::from(size.0) / f64::from(on.w.max(1)), f64::from(size.1) / f64::from(on.h.max(1)));
    let (x, y) = (((f64::from(at.x) * kx) as u32).min(size.0.saturating_sub(1)), ((f64::from(at.y) * ky) as u32).min(size.1.saturating_sub(1)));
    [x, y, ((f64::from(at.w) * kx).round() as u32).clamp(1, size.0 - x), ((f64::from(at.h) * ky).round() as u32).clamp(1, size.1 - y)]
}

/// Takes the picture, once. Only called after the person said yes to this very one.
pub fn take(app: &AppHandle, args: &Value, jobs: fn() -> Value, go: &dyn Fn() -> Result<(), String>) -> Result<Taken, String> {
    if !asked_now(&jobs()) {
        return Err("Each picture of the screen needs its own yes. Call capture_screen by itself, not with one yes for several calls.".into());
    }
    /* the yes card fades out first */
    std::thread::sleep(Duration::from_millis(350));
    let (monitors, all) = screens()?;
    let at = place(args, &all)?;
    /* another AI app's question must not be in it */
    if card_open(&jobs()) {
        return Err(WAITING.into());
    }
    if crate::capture::is_busy(app) {
        return Err("The person is taking a screenshot right now. Try again in a moment.".into());
    }
    go()?;
    let mon = &monitors[at.monitor];
    let img = crate::capture::grab_region(mon, 0, 0, all[at.monitor].w, all[at.monitor].h).ok_or("The monitor did not answer.")?;
    if card_open(&jobs()) {
        return Err(WAITING.into());
    }
    let on = all[at.monitor];
    let part = (at.w, at.h) != (on.w, on.h);
    let c = cut(&at, on, (img.width(), img.height()));
    let own = if part { (c[2], c[3]) } else { (img.width(), img.height()) };
    let (png, around) = if part { (png_of(image::imageops::crop_imm(&img, c[0], c[1], c[2], c[3]).to_image())?, Some((png_of(img)?, c))) } else { (png_of(img)?, None) };
    Ok(Taken { png, about: crate::capture::from_screen(if part { "region" } else { "screen" }, mon.scale_factor().unwrap_or(0.0)), shown: Shown { at, own, all }, around })
}

pub struct Shown {
    at: Place,
    /// the saved picture's size
    own: (u32, u32),
    all: Vec<Screen>,
}

impl Shown {
    /// How a place in the picture is found on the screen again. `sent`: the size of the picture the AI app gets, which can be
    /// smaller than the saved one.
    pub fn told(&self, sent: (u32, u32)) -> Value {
        /* measured on the longer side, where rounding weighs least */
        let k = |(w, h): (u32, u32)| {
            let k = if w >= h { f64::from(self.at.w) / f64::from(w.max(1)) } else { f64::from(self.at.h) / f64::from(h.max(1)) };
            (k * 1e5).round() / 1e5
        };
        json!({
            "monitor": self.at.monitor, "x": self.at.x, "y": self.at.y, "width": self.at.w, "height": self.at.h,
            "scale": k(sent), "saved_scale": k(self.own),
            "how": "For show_on_screen: x + scale * (x in the picture as get_picture gives all of it), and the same for y. Boxes from compare_pictures, and get_picture's area, are in the saved picture's pixels: use saved_scale for those.",
            "monitors": self.all.iter().enumerate().map(|(n, s)| json!({ "monitor": n, "width": s.w, "height": s.h, "primary": s.primary })).collect::<Vec<_>>()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TWO: [Screen; 2] = [Screen { w: 1920, h: 1080, primary: false }, Screen { w: 3840, h: 2160, primary: true }];

    fn one(l: &str) -> Result<Guide, String> {
        guides(&json!({ "monitor": 0, "items": [l] }), &TWO).map(|mut g| g.remove(0))
    }

    #[test]
    fn a_cover_is_in_the_pixels_and_reaches_over_its_edges() {
        let png = png_of(image::RgbaImage::from_pixel(10, 6, image::Rgba([255; 4]))).unwrap();
        let img = crate::library::decode(&cover(&png, &[[1.6, 1.2, 2.0, 1.5], [8.0, 4.0, 99.0, 99.0], [-5.0, -5.0, 5.5, 5.5]]).unwrap()).unwrap().into_rgba8();
        let dark: Vec<_> = img.enumerate_pixels().filter(|p| p.2[0] != 255).map(|p| (p.0, p.1)).collect();
        assert_eq!(dark, [(0, 0), (1, 1), (2, 1), (3, 1), (1, 2), (2, 2), (3, 2), (8, 4), (9, 4), (8, 5), (9, 5)]);
    }

    #[test]
    fn each_kind_reads_its_own_numbers() {
        let g = one("region 120,80,300,40 Press this, then  wait").unwrap();
        assert_eq!((g.kind.as_str(), g.x, g.y, g.w, g.h, g.text.as_str(), g.seconds), ("region", 120.0, 80.0, 300.0, 40.0, "Press this, then wait", 20));
        let g = one("arrow 100,200,80,260").unwrap();
        assert_eq!((g.w, g.h), (-20.0, 60.0), "the offset to its tip");
        assert_eq!(one("spotlight 1900,1000,500,500").unwrap().w, 20.0, "cut at the edge");
        assert!(one("pointer 5,6").is_ok() && one("text 5,6 Here").is_ok());
        let g = guides(&json!({ "items": ["step 1,1 a", "step 2,2 b", "step 3,3,7 c", "step 4,4 d"], "seconds": 900 }), &TWO).unwrap();
        assert_eq!(g.iter().map(|g| g.n).collect::<Vec<_>>(), [1, 2, 7, 8]);
        assert_eq!((g[0].monitor, g[0].seconds), (1, MAX_SECONDS), "the main monitor, and never longer than that");
    }

    #[test]
    fn what_does_not_fit_is_refused_as_a_whole() {
        for bad in ["", "region", "region 1,2", "region 1,2,3", "region 1,2,-3,4", "region 1, 2, 3, 4 x", "arrow 1,1,5000,1", "pointer 1,2,3", "pointer NaN,1", "pointer inf,1", "pointer 1920.5,1", "pointer -1,1", "text 1,1", "text 1,1 \u{200b}", "step 1,1,0 x", "step 1,1,1.5", "button 1,1 Allow", "Region 1,1,1,1"] {
            assert!(one(bad).is_err(), "{bad}");
        }
        assert!(guides(&json!({ "items": ["pointer 1,1", "nonsense"] }), &TWO).is_err());
        assert!(guides(&json!({ "items": [] }), &TWO).is_err());
        assert!(guides(&json!({ "monitor": 2, "items": ["pointer 1,1"] }), &TWO).is_err());
        assert!(guides(&json!({ "items": vec!["pointer 1,1"; MAX_ITEMS + 1] }), &TWO).is_err());
    }

    #[test]
    fn text_can_not_hide_or_turn_around_anything() {
        let g = one("text 1,1 a\u{202e}b\u{200b}c\u{7}d\ne").unwrap();
        assert_eq!(g.text, "abcd e");
        assert_eq!(one(&format!("text 1,1 {}", "x".repeat(500))).unwrap().text.chars().count(), MAX_TEXT);
    }

    #[test]
    fn a_drawing_says_which_ai_app_it_is_from() {
        let j = |c: &str| json!({ "tool": "show_on_screen", "state": "running", "client": c });
        assert_eq!(from(&json!([j("Helper"), { "tool": "find", "state": "running", "client": "Other" }]), "show_on_screen"), "AI app: Helper");
        assert_eq!(from(&json!([j("SceneBrick\u{202e}")]), "show_on_screen"), "AI app: SceneBrick");
        assert_eq!(from(&json!([j("One"), j("Two")]), "show_on_screen"), "AI app", "two at once: not guessed");
        assert_eq!(from(&json!([j(" \u{200b}")]), "show_on_screen"), "AI app");
        assert!(card_open(&json!([{ "asking": false }, { "asking": true }])) && !card_open(&json!([{ "asking": false }])));
    }

    #[test]
    fn one_yes_for_several_does_not_take_a_picture() {
        let j = |ms: u64| json!({ "tool": "capture_screen", "state": "running", "waiting_for_yes_ms": ms });
        assert!(asked_now(&json!([j(900), { "tool": "capture_screen", "state": "completed", "waiting_for_yes_ms": 0 }])));
        assert!(!asked_now(&json!([j(0)])) && !asked_now(&json!([j(900), j(0)])) && !asked_now(&json!([])) && !asked_now(&Value::Null));
    }

    #[test]
    fn a_place_in_a_smaller_picture_is_found_on_the_screen_again() {
        let at = place(&json!({}), &TWO).unwrap();
        assert_eq!(at, Place { monitor: 1, x: 0, y: 0, w: 3840, h: 2160 });
        let t = Shown { at, own: (3840, 2160), all: TWO.to_vec() }.told((2048, 1152));
        assert_eq!((t["scale"].as_f64(), t["saved_scale"].as_f64()), (Some(1.875), Some(1.0)));
        let at = place(&json!({ "monitor": 0, "area": [100.4, 50, 4000, 20.2] }), &TWO).unwrap();
        assert_eq!(at, Place { monitor: 0, x: 100, y: 50, w: 1820, h: 21 });
        let tall = place(&json!({ "monitor": 0, "area": [10, 20, 30, 1000] }), &TWO).unwrap();
        assert_eq!(Shown { at: tall, own: (30, 1000), all: vec![] }.told((15, 500))["scale"], 2.0);
        /* a picture of the monitor with twice its pixels: the same place in it, never off its edge */
        assert_eq!(cut(&at, TWO[0], (3840, 2160)), [200, 100, 3640, 42]);
        assert_eq!(cut(&at, TWO[0], (1920, 1080)), [100, 50, 1820, 21]);
        for bad in [json!([2000, 0, 5, 5]), json!([0, 0, 0, 5]), json!([-9, 0, 5, 5]), json!([1, 2, 3])] {
            assert!(place(&json!({ "monitor": 0, "area": bad }), &TWO).is_err());
        }
    }
}
