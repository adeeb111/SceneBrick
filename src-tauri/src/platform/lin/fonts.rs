// The fonts that stand in for Windows' own, for PDFs with text the standard PDF fonts can't show. fontconfig says which ones
// can write a language; only TrueType ones, as the PDF library can't cut the other kind down.
use super::desktop::run;

pub fn system_font(name: &str) -> std::io::Result<Vec<u8>> {
    let gone = || std::io::Error::from(std::io::ErrorKind::NotFound);
    let (want, bold) = asked(name).ok_or_else(gone)?;
    let list = |style: &str| run("fc-list", &["-f", "%{file}\n", &format!("{want}{style}:fontformat=TrueType")]).unwrap_or_default();
    let mut all = if bold { list(":style=Bold") } else { list(":style=Regular") };
    if all.is_empty() {
        all = list("");
    }
    /* the plainest first: the shortest name is the font itself, not one of its narrow or slanted sisters */
    let mut files: Vec<&str> = all.lines().filter(|f| f.starts_with('/')).collect();
    files.sort_by_key(|f| (f.contains("Mono") || f.contains("Serif"), f.len(), f.to_string()));
    std::fs::read(files.first().ok_or_else(gone)?)
}

/// What a Windows font is for here, as fontconfig is asked, and whether it is the bold one.
fn asked(name: &str) -> Option<(&'static str, bool)> {
    Some(match name {
        "segoeui.ttf" | "arial.ttf" => (":lang=el:lang=ru:lang=cs", false),
        "segoeuib.ttf" | "arialbd.ttf" => (":lang=el:lang=ru:lang=cs", true),
        "Nirmala.ttf" => (":lang=bn", false),
        "NirmalaB.ttf" => (":lang=bn", true),
        "seguisym.ttf" => (":charset=2713 2192 25cf", false),
        "msyh.ttc" => (":lang=zh-cn", false),
        "msyhbd.ttc" => (":lang=zh-cn", true),
        "YuGothM.ttc" => (":lang=ja", false),
        "YuGothB.ttc" => (":lang=ja", true),
        "malgun.ttf" => (":lang=ko", false),
        "malgunbd.ttf" => (":lang=ko", true),
        _ => return None,
    })
}
