// The version shown on the page comes from the app's own config; the icon and the manifest go into the exe.
fn main() {
    let conf = std::fs::read_to_string("../src-tauri/tauri.conf.json").expect("tauri.conf.json");
    let at = conf.find("\"version\"").expect("version in tauri.conf.json");
    let version: String = conf[at + 9..].chars().skip_while(|c| *c != '"').skip(1).take_while(|c| *c != '"').collect();
    println!("cargo:rustc-env=SB_VERSION={version}");
    println!("cargo:rerun-if-changed=../src-tauri/tauri.conf.json");
    println!("cargo:rerun-if-changed=setup.rc");
    println!("cargo:rerun-if-changed=setup.manifest");
    embed_resource::compile("setup.rc", embed_resource::NONE).manifest_required().unwrap();
}
