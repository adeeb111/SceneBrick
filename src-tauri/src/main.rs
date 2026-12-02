// Hides the console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod capture;
mod hotkey;
mod library;
mod settings;
mod studio;
mod tray;

use tauri::Emitter;

fn main() {
    tauri::Builder::default()
        // A second launch ("Edit with SceneBrick", Open with, the Start menu) hands its files to Studio and exits.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let files = studio::file_args(argv.into_iter().skip(1));
            studio::open(app, None);
            if !files.is_empty() {
                let _ = app.emit("open-files", files);
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(capture::State::default())
        .setup(|app| {
            let h = app.handle().clone();
            tray::build(&h)?;
            hotkey::register(&h);
            // the Recycle bin's 30 days and the optional clean-up, off the main thread
            let h2 = h.clone();
            std::thread::spawn(move || library::housekeeping(&h2));
            // opened by hand (Start menu, a picture's Open with): show Studio; started with Windows: stay in the tray
            if !std::env::args().any(|a| a == "--tray") {
                studio::open(&h, None);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            settings::get_settings,
            settings::set_settings,
            library::lib_info,
            library::lib_items,
            library::lib_read,
            library::lib_new_collection,
            library::lib_set_active,
            library::lib_set_evidence,
            library::lib_rename,
            library::lib_caption,
            library::lib_reorder,
            library::lib_set_text,
            library::lib_replace,
            library::lib_delete,
            library::lib_recycle,
            library::lib_recycle_read,
            library::lib_restore,
            library::lib_purge,
            library::lib_open_folder,
            library::lib_set_root,
            library::lib_save_named,
            library::lib_scene_write,
            library::lib_scene_read,
            capture::capture_info,
            capture::capture_frame,
            capture::capture_ready,
            capture::capture_cancel,
            capture::capture_finish,
            capture::capture_start,
            capture::pin_image,
            capture::pin_close,
            capture::pin_bytes,
            capture::copy_bytes,
            tray::set_steps,
            tray::quit_app,
            tray::repeat_last,
            studio::open_studio,
            studio::read_start_file,
            studio::start_files,
            studio::save_file,
            studio::reveal,
        ])
        .build(tauri::generate_context!())
        .expect("SceneBrick could not start")
        .run(|app, ev| {
            // closing Studio or a capture leaves the tray running; only Quit ends the app
            if let tauri::RunEvent::ExitRequested { api, code, .. } = ev {
                if code.is_none() {
                    api.prevent_exit();
                }
            }
            let _ = app;
        });
}
