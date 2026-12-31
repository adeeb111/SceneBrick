// What SceneBrick copies. On Linux the program that copied keeps what it copied until someone else does, so one clipboard is
// kept for as long as SceneBrick runs. The pages copy through here too: a web view may refuse a page that read a picture first.
use arboard::{Clipboard, ImageData};
use std::sync::Mutex;

static KEPT: Mutex<Option<Clipboard>> = Mutex::new(None);

/// A remote desktop or a clipboard program can hold it for a moment: about a second of tries.
fn with<T>(mut put: impl FnMut(&mut Clipboard) -> Result<T, arboard::Error>) -> Result<T, String> {
    let mut kept = KEPT.lock().unwrap_or_else(|e| e.into_inner());
    let mut tries = 0;
    loop {
        if kept.is_none() {
            *kept = Clipboard::new().ok();
        }
        let done = match kept.as_mut() {
            Some(c) => put(c),
            None => Err(arboard::Error::ClipboardNotSupported),
        };
        match done {
            Ok(v) => return Ok(v),
            Err(e @ arboard::Error::ContentNotAvailable) => return Err(e.to_string()),
            Err(e) if tries >= 6 => return Err(e.to_string()),
            Err(_) => tries += 1,
        }
        *kept = None;
        std::thread::sleep(std::time::Duration::from_millis(150));
    }
}

pub fn copy_png(png: &[u8]) -> Result<(), String> {
    let img = crate::library::decode(png)?.into_rgba8();
    let (width, height) = (img.width() as usize, img.height() as usize);
    with(|c| c.set_image(ImageData { width, height, bytes: img.as_raw().into() }))
}

/// Text; with `html` a table that a spreadsheet or a document takes as one.
#[tauri::command(async)]
pub fn copy_text(text: String, html: Option<String>) -> Result<(), String> {
    with(|c| match &html {
        Some(h) => c.set_html(h.as_str(), Some(text.as_str())),
        None => c.set_text(text.as_str()),
    })
}

/// The picture on the clipboard as a PNG.
pub fn picture() -> Result<Vec<u8>, String> {
    let i = with(|c| c.get_image())?;
    let img = image::RgbaImage::from_raw(i.width as u32, i.height as u32, i.bytes.into_owned()).ok_or("That picture can't be read.")?;
    let mut png = vec![];
    image::DynamicImage::ImageRgba8(img).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(png)
}

pub fn text() -> Result<String, String> {
    with(|c| c.get_text())
}

/// For a page whose web view hands it no picture on a paste. Read only when the person pastes. Empty: there is none.
#[tauri::command(async)]
pub fn paste_picture() -> tauri::ipc::Response {
    tauri::ipc::Response::new(picture().unwrap_or_default())
}

/// SceneBrick ends: a clipboard program, where there is one, takes over what was copied.
pub fn hand_over() {
    drop(KEPT.lock().unwrap_or_else(|e| e.into_inner()).take());
}
