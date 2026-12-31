// The two tray icons on Windows: a click on the bird captures, on the pen starts Live Draw.
use tauri::image::Image;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::AppHandle;

pub fn tray(app: &AppHandle) -> tauri::Result<()> {
    one(app, "main", app.default_window_icon().cloned(), |a| crate::capture::start_from(a, "region", false))?;
    /* without the pen SceneBrick still works: Live Draw has its key and its tile */
    let _ = one(app, "draw", Some(tauri::include_image!("icons/livedraw.png")), crate::livedraw::pen);
    crate::tray::set_draw_label(app, "");
    Ok(())
}

fn one(app: &AppHandle, id: &str, icon: Option<Image<'_>>, left: fn(&AppHandle)) -> tauri::Result<()> {
    let draw = id == "draw";
    let mut tb = TrayIconBuilder::with_id(id).tooltip("SceneBrick");
    if let Some(icon) = icon {
        tb = tb.icon(icon);
    }
    tb.on_tray_icon_event(move |tray, ev| {
        let app = tray.app_handle();
        match ev {
            TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } => left(app),
            TrayIconEvent::Click { button: MouseButton::Right, button_state: MouseButtonState::Up, .. } => crate::studio::open(app, None),
            /* the capture screen is always loaded; Live Draw loads while the mouse is on its way to the click */
            TrayIconEvent::Enter { .. } | TrayIconEvent::Move { .. } if draw => crate::livedraw::near(app, true),
            TrayIconEvent::Leave { .. } if draw => crate::livedraw::near(app, false),
            _ => {}
        }
    })
    .build(app)?;
    Ok(())
}

/// The key is in the icon's tip here.
pub fn tray_key(_id: &str, _key: &str) {}
