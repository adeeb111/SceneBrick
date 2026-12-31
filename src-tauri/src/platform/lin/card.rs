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

pub fn ask_yes(app: &AppHandle, ask: &Ask) -> Said {
    /* one at a time: AppDoor sees to that; a second one is turned down, never put over the first */
    if UP.swap(true, SeqCst) {
        return Said::CantAsk;
    }
    let who = short(&ask.client, 60);
    let (title, more) = (format!("{} wants to {}", if who.is_empty() { "An AI app" } else { &who }, lower(&short(&ask.what, 300))), short(&ask.shown, 1500));
    let (tx, rx) = std::sync::mpsc::channel();
    let began = app.run_on_main_thread(move || show(&title, &more, tx));
    let said = if began.is_err() { None } else { rx.recv_timeout(LONGEST + Duration::from_secs(5)).ok() };
    UP.store(false, SeqCst);
    match said {
        Some(true) => Said::Yes,
        Some(false) => Said::No,
        None => Said::CantAsk,
    }
}

fn show(title: &str, more: &str, tx: std::sync::mpsc::Sender<bool>) {
    use gtk::{glib, prelude::*};
    let d = gtk::MessageDialog::new(None::<&gtk::Window>, gtk::DialogFlags::empty(), gtk::MessageType::Question, gtk::ButtonsType::None, title);
    d.set_title("SceneBrick");
    /* plain text: what an AI app writes is never read as markup */
    d.set_secondary_text(Some(more).filter(|m| !m.is_empty()));
    d.add_button("No", gtk::ResponseType::No);
    d.add_button("Yes, this time", gtk::ResponseType::Yes);
    d.set_default_response(gtk::ResponseType::No);
    d.set_keep_above(true);
    d.set_position(gtk::WindowPosition::Center);
    /* it came up by itself: a key meant for another program must not answer it */
    d.set_response_sensitive(gtk::ResponseType::Yes, false);
    let w = d.downgrade();
    glib::timeout_add_local_once(Duration::from_millis(700), move || {
        if let Some(d) = w.upgrade() {
            d.set_response_sensitive(gtk::ResponseType::Yes, true);
        }
    });
    let w = d.downgrade();
    glib::timeout_add_local_once(LONGEST, move || {
        if let Some(d) = w.upgrade() {
            d.response(gtk::ResponseType::No);
        }
    });
    d.connect_response(move |d, r| {
        let _ = tx.send(r == gtk::ResponseType::Yes);
        unsafe { d.destroy() };
    });
    d.show_all();
}

/// At most `n` letters, without what could hide or turn round the rest.
fn short(s: &str, n: usize) -> String {
    let clean: String = s.chars().filter(|c| *c == '\n' || !c.is_control() && !matches!(*c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}')).collect();
    if clean.chars().count() <= n { clean } else { clean.chars().take(n).collect::<String>() + "…" }
}
fn lower(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_lowercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    #[test]
    fn what_is_asked_can_hide_nothing() {
        assert_eq!(super::short("a\u{202e}b\u{200b}c\x07", 10), "abc");
        assert_eq!(super::short("abcdef", 3), "abc…");
        assert_eq!(super::lower("Add a picture"), "add a picture");
    }
}
