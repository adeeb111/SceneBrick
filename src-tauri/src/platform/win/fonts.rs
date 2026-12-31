// Windows' own fonts.
pub fn system_font(name: &str) -> std::io::Result<Vec<u8>> {
    let dir = std::env::var_os("WINDIR").map(std::path::PathBuf::from).unwrap_or_else(|| "C:\\Windows".into()).join("Fonts");
    std::fs::read(dir.join(name))
}
