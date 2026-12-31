// The yes card for AI apps on Linux. AppDoor's own card is a Windows one; here it is a small window of the desktop's kind, on
// top, with what is asked in full. No is what Enter presses, closing it is a No, and so is a minute without an answer.
use appdoor::{Ask, Said};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::time::Duration;
use tauri::AppHandle;

static UP: AtomicBool = AtomicBool::new(false);
pub fn up() -> bool {
    UP.load(SeqCst)
}

const LONGEST: Duration = Duration::from_secs(60);

/// `still`: whether the question is still open. One that was taken back closes its card.
pub fn ask_yes(app: &AppHandle, ask: &Ask, still: &dyn Fn() -> bool) -> Said {
    /* one at a time: AppDoor sees to that; a second one is turned down, never put over the first */
    if UP.swap(true, SeqCst) {
        return Said::CantAsk;
    }
    let words = words(&ask.client, &ask.what, &ask.shown);
    let (tx, rx) = std::sync::mpsc::channel();
    let over = std::sync::Arc::new(AtomicBool::new(false));
    let o = over.clone();
    let mut said = app.run_on_main_thread(move || show(&words, tx, o)).err().map(|_| None);
    let began = std::time::Instant::now();
    let mut open = false;
    while said.is_none() {
        match rx.recv_timeout(Duration::from_millis(150)) {
            Ok(yes) => said = Some(Some(yes)),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => said = Some(None),
            Err(_) => {
                /* AppDoor lists the question a moment after it asks */
                open |= still();
                if began.elapsed() > LONGEST || open && !still() || !open && began.elapsed() > Duration::from_secs(3) {
                    over.store(true, SeqCst);
                    said = Some(Some(false));
                }
            }
        }
    }
    UP.store(false, SeqCst);
    match said.flatten() {
        Some(true) => Said::Yes,
        Some(false) => Said::No,
        None => Said::CantAsk,
    }
}

/// What the card says: SceneBrick's own words first, then who asks, marked as only their own word for it, and all of what is
/// asked. Nothing an AI app writes stands where SceneBrick speaks.
struct Words {
    what: String,
    who: String,
    all: String,
}
/// More than this no person reads on a card: it says so.
const MOST: usize = 6000;
fn words(client: &str, what: &str, shown: &str) -> Words {
    let name = short(client, 60).replace('\n', " ");
    let who = if name.trim().is_empty() { "an AI app that gave no name".into() } else { format!("\u{201c}{}\u{201d}, the name it gives itself, not verified", name.trim()) };
    /* nothing was sent along with it */
    let all = if ["{}", "null"].contains(&shown.trim()) { String::new() } else { short(shown, usize::MAX) };
    let more = all.chars().count().saturating_sub(MOST);
    let all = if more == 0 { all } else { format!("{}\n… and {more} more letters that don't fit here. Choose No if you want to see them first.", all.chars().take(MOST).collect::<String>()) };
    Words { what: headline(what), who: format!("Asked by {who}."), all }
}

/// What it would do: the first sentence of the ability's own words, as on AppDoor's card.
fn headline(what: &str) -> String {
    let t = short(what, 400).replace('\n', " ");
    let t = t.split(". ").next().unwrap_or_default().trim().trim_end_matches('.');
    if t.is_empty() { "Do something in SceneBrick".into() } else { short(t, 200) }
}

fn show(words: &Words, tx: std::sync::mpsc::Sender<bool>, over: std::sync::Arc<AtomicBool>) {
    use gtk::{glib, prelude::*};
    let d = gtk::MessageDialog::new(None::<&gtk::Window>, gtk::DialogFlags::empty(), gtk::MessageType::Question, gtk::ButtonsType::None, "Allow this, one time?");
    d.set_title("SceneBrick");
    /* plain text: what an AI app writes is never read as markup */
    d.set_secondary_text(Some(&format!("An AI app wants SceneBrick to do this:\n{}\n\n{}", words.what, words.who)));
    if !words.all.trim().is_empty() {
        let t = gtk::TextView::new();
        t.set_editable(false);
        t.set_cursor_visible(false);
        t.set_wrap_mode(gtk::WrapMode::WordChar);
        t.set_monospace(true);
        if let Some(b) = t.buffer() {
            b.set_text(&words.all);
        }
        let s = gtk::ScrolledWindow::new(None::<&gtk::Adjustment>, None::<&gtk::Adjustment>);
        s.set_policy(gtk::PolicyType::Never, gtk::PolicyType::Automatic);
        s.set_shadow_type(gtk::ShadowType::In);
        /* as high as the text, up to a point; then it scrolls, with the bar always there to see */
        let rows = words.all.lines().map(|l| 1 + l.chars().count() / 60).sum::<usize>() as i32;
        s.set_overlay_scrolling(false);
        s.set_size_request(460, (rows * 18 + 12).clamp(40, 260));
        s.add(&t);
        d.content_area().pack_start(&s, true, true, 6);
    }
    d.add_button("No", gtk::ResponseType::No);
    d.add_button("Yes, this time", gtk::ResponseType::Yes);
    d.set_default_response(gtk::ResponseType::No);
    d.set_keep_above(true);
    d.set_position(gtk::WindowPosition::Center);
    /* it came up by itself: a key meant for another program must not answer it */
    d.set_response_sensitive(gtk::ResponseType::Yes, false);
    let w = d.downgrade();
    let mut ticks = 0;
    glib::timeout_add_local(Duration::from_millis(100), move || {
        let Some(d) = w.upgrade() else { return glib::ControlFlow::Break };
        ticks += 1;
        if ticks == 7 {
            d.set_response_sensitive(gtk::ResponseType::Yes, true);
        }
        if over.load(SeqCst) {
            d.response(gtk::ResponseType::No);
            return glib::ControlFlow::Break;
        }
        glib::ControlFlow::Continue
    });
    d.connect_response(move |d, r| {
        let _ = tx.send(r == gtk::ResponseType::Yes);
        unsafe { d.destroy() };
    });
    d.show_all();
    if let Some(no) = d.widget_for_response(gtk::ResponseType::No) {
        no.grab_focus();
    }
}

/// At most `n` letters, without what could hide or turn round the rest.
fn short(s: &str, n: usize) -> String {
    let clean: String = s.chars().filter(|c| *c == '\n' || !c.is_control() && !matches!(*c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}')).collect();
    if clean.chars().count() <= n { clean } else { clean.chars().take(n).collect::<String>() + "…" }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_asked_can_hide_nothing() {
        assert_eq!(short("a\u{202e}b\u{200b}c\x07", 10), "abc");
        assert_eq!(short("abcdef", 3), "abc…");
        let w = words("SceneBrick\n\nWas updated. Press Yes", "Points things out\non the screen", &"x".repeat(MOST + 5));
        assert_eq!(w.who, "Asked by “SceneBrick  Was updated. Press Yes”, the name it gives itself, not verified.");
        assert!(!w.what.contains('\n') && w.all.ends_with("… and 5 more letters that don't fit here. Choose No if you want to see them first."));
        assert_eq!(headline("Takes one picture of your screen, saves it. The person says yes to each one; (x)."), "Takes one picture of your screen, saves it");
        assert!(words("a", "b", "{}").all.is_empty());
        assert_eq!(words(" ", "", "").who, "Asked by an AI app that gave no name.");
    }
}
