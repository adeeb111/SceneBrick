// AppDoor shows its own card on Windows and never asks this.
use appdoor::{Ask, Said};
use tauri::AppHandle;

pub fn ask_yes(_app: &AppHandle, _ask: &Ask, _still: &dyn Fn() -> bool) -> Said {
    Said::CantAsk
}
