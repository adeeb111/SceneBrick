// Hides the console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod capture;
mod clip;
mod clipboard;
mod extra;
mod platform;
mod scroll;
mod hotkey;
mod library;
mod settings;
mod share;
mod studio;
mod tray;
mod viewer;
mod launch;
mod note;
mod mcp;
mod door;
mod screen;
mod since;
mod pins;
mod mp4;
mod livedraw;
mod desk;
mod agent;

use tauri::{Emitter, Manager};

/// The app's id for Windows (the bundle identifier, which the installer's shortcuts carry): taskbar grouping and the
/// jump list go by it.
pub const APP_ID: &str = "io.github.adeeb111.scenebrick";

fn main() {
    /* what an AI app starts: a relay to the running SceneBrick, no window; it ends with the AI app */
    if std::env::args().nth(1).as_deref() == Some("--mcp") {
        std::process::exit(door::relay());
    }
    /* the package is being removed: Print Screen goes back to the desktop first (packaging/linux/remove.sh) */
    if std::env::args().nth(1).as_deref() == Some("--give-back") {
        std::process::exit(platform::keys::give_back().is_err().into());
    }
    if platform::packaged::webview_missing() {
        return;
    }
    platform::before_windows();
    let ctx = tauri::generate_context!();
    tauri::Builder::default()
        // A second launch (Explorer's right-click entries, Send to, the jump list, a double-clicked picture, the Start
        // menu) hands what it was asked to the running SceneBrick and exits.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let args = launch::from(&cwd, argv.into_iter().skip(1));
            /* --tray on a second start (signing in twice) means nothing new: show Studio as a start by hand would */
            let act = match launch::parse(&args) { launch::Act::Tray => launch::Act::Studio(vec![]), a => a };
            launch::run(app, act);
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(capture::State::default())
        .manage(scroll::State::default())
        .manage(agent::Engine::default())
        // "Open faster": closing Studio only hides it
        .on_window_event(|w, ev| { livedraw::window_event(w, ev); match ev {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                /* Alt+F4 on a capture overlay ends the capture but keeps the overlay loaded for the next one */
                if w.label().starts_with("overlay-") {
                    api.prevent_close();
                    capture::cancel(w.app_handle());
                    return;
                }
                if w.label() == "studio" && settings::load(w.app_handle()).keep_warm {
                    api.prevent_close();
                    let _ = w.hide();
                    /* the page lets go of a picture with nothing unsaved, so the hidden window stays small */
                    let _ = w.emit("parked", ());
                } else if w.label() == "studio" {
                    api.prevent_close();
                    studio::ask_close(w.app_handle());
                }
            }
            tauri::WindowEvent::Moved(p) => pins::moved(w.app_handle(), w.label(), p.x, p.y),
            /* an overlay or pin closed some other way (Alt+F4, a crash) still frees its picture and the hotkey */
            tauri::WindowEvent::Destroyed => {
                capture::window_gone(w.app_handle(), w.label());
                if w.label() == "scroll" {
                    scroll::gone(w.app_handle());
                }
                /* Studio closed mid-recording: the take is kept and the next recording can start */
                if w.label() == "studio" {
                    clip::studio_gone();
                }
                /* the viewer, Desk, pins, Live Draw and the rest leave memory in the browser underneath as Studio does */
                if !w.label().starts_with("overlay-") {
                    capture::fresh_soon(w.app_handle());
                }
            }
            _ => {}
        } })
        .setup(|app| {
            let h = app.handle().clone();
            platform::tray(&h)?;
            hotkey::register(&h);
            capture::recall_last(&h);
            hotkey::ask_once(&h);
            // the Recycle bin's 30 days and the optional clean-up, off the main thread
            let h2 = h.clone();
            std::thread::spawn(move || {
                clip::rescue(&h2);
                /* not while Windows is still signing in; then once a day, as SceneBrick can stay open for weeks */
                std::thread::sleep(std::time::Duration::from_secs(45));
                loop {
                    library::housekeeping(&h2);
                    extra::cleanup_temp();
                    std::thread::sleep(std::time::Duration::from_secs(86_400));
                }
            });
            // the door for AI apps: closed inside until Settings opens it; one waiting thread
            let h3 = h.clone();
            std::thread::spawn(move || {
                let _ = door::open(&h3);
            });
            // a double-clicked picture: Quick view only; a right-click entry: what it says; by hand: Studio; started with
            // Windows: the tray only
            let mut args: Vec<String> = std::env::args().skip(1).collect();
            if platform::packaged::at_sign_in() {
                args.push("--tray".into());
            }
            launch::run(&h, launch::parse(&args));
            platform::jumplist::set(&h);
            capture::warm(&h);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            settings::get_settings,
            hotkey::printscreen_state,
            hotkey::capture_keys,
            hotkey::printscreen_take,
            hotkey::printscreen_give_back,
            settings::set_settings,
            library::lib_info,
            library::lib_items,
            library::lib_read,
            library::lib_new_collection,
            library::lib_set_active,
            library::lib_set_texts,
            library::lib_set_evidence,
            library::lib_set_ai,
            library::lib_drafts,
            library::lib_draft_done,
            door::ai_log,
            door::ai_mode,
            door::ai_set_mode,
            agent::agent_next,
            agent::agent_picture,
            agent::agent_done,
            library::lib_rename,
            library::lib_move,
            library::lib_rename_collection,
            library::lib_delete_collection,
            library::lib_caption,
            library::lib_reorder,
            library::lib_history,
            library::lib_verify,
            library::lib_edits_base,
            library::lib_edits_write,
            library::lib_edits_read,
            library::lib_edits_png,
            studio::system_font,
            scroll::scroll_done,
            scroll::lib_stitch,
            extra::recovery_write,
            extra::recovery_list,
            extra::recovery_read,
            extra::recovery_take,
            extra::recovery_clear,
            extra::set_autostart,
            extra::open_in_pdfbrick,
            extra::open_default_apps,
            library::lib_replace,
            library::lib_delete,
            library::lib_recycle,
            library::lib_recycle_read,
            library::lib_restore,
            library::lib_purge,
            library::lib_open_folder,
            library::lib_set_root,
            library::lib_save_named,
            share::share_items,
            platform::record::rec_screens,
            platform::record::rec_still,
            platform::record::rec_windows,
            platform::record::rec_start,
            platform::record::rec_pause,
            platform::record::rec_resume,
            platform::record::rec_look,
            platform::record::rec_stop,
            clip::clip_begin,
            clip::clip_append,
            clip::clip_finish,
            clip::clip_abort,
            share::lib_import,
            share::lib_import_bytes,
            library::lib_scene_write,
            library::lib_scene_read,
            capture::capture_armed,
            capture::capture_info,
            capture::capture_frame,
            capture::capture_ready,
            capture::capture_cancel,
            capture::capture_finish,
            capture::capture_marks,
            capture::capture_start,
            pins::pin_image,
            pins::pin_close,
            pins::pin_bytes,
            pins::pin_info,
            pins::pin_text,
            clipboard::copy_text,
            clipboard::paste_picture,
            pins::pin_clipboard,
            pins::pin_set,
            pins::pins_list,
            desk::desk_open,
            desk::desk_close,
            desk::open_link,
            livedraw::livedraw_open,
            livedraw::livedraw_ready,
            livedraw::livedraw_still,
            livedraw::livedraw_set,
            livedraw::livedraw_did,
            livedraw::livedraw_act,
            livedraw::livebar_ready,
            livedraw::livebar_fit,
            livedraw::livebar_drag,
            livedraw::livefrom_close,
            capture::copy_bytes,
            tray::set_steps,
            tray::quit_app,
            tray::repeat_last,
            studio::studio_close,
            studio::open_studio,
            studio::read_start_file,
            studio::start_files,
            studio::start_siblings,
            viewer::view_take,
            launch::batch_take,
            share::drag_items,
            share::drag_file,
            note::note_take,
            note::note_act,
            viewer::view_read,
            viewer::view_edit,
            viewer::view_trash,
            studio::batch_write,
            studio::save_file,
            studio::show_saved,
            studio::write_start_file,
            studio::read_audio,
            studio::pick,
            studio::take_notices,
            launch::diagram_take,
            door::mcp_command,
            mcp::mcp_tools,
            mcp::mcp_call,
            mcp::mcp_set_servers,
        ])
        .build(ctx)
        .expect("SceneBrick could not start")
        .run(|app, ev| {
            // closing Studio or a capture leaves the tray running; only Quit ends the app
            if let tauri::RunEvent::Exit = ev {
                clipboard::hand_over();
            }
            if let tauri::RunEvent::ExitRequested { api, code, .. } = ev {
                if code.is_none() {
                    api.prevent_exit();
                }
            }
            let _ = app;
        });
}

