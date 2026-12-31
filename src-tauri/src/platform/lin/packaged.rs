// What the Microsoft Store changes (win/packaged.rs) has no counterpart here: a file is where it was put, and one program
// is started like another.
use std::path::PathBuf;

/// The program as others should start it.
pub fn exe() -> std::io::Result<PathBuf> {
    Ok(super::start::exe())
}
pub fn real(p: PathBuf) -> PathBuf {
    p
}
pub fn at_sign_in() -> bool {
    false
}
/// The web view came with the package, or the program would not have started.
pub fn webview_missing() -> bool {
    false
}
