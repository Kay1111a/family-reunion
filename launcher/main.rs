// GNU builds use Microsoft's official WebView2Loader.dll next to the GUI.
// Bundle the two in a single downloadable executable with atomic extraction.
#![windows_subsystem = "windows"]
use std::{
    fs,
    io::{self, Write},
    path::Path,
    process::Command,
};
const GUI: &[u8] = include_bytes!(env!("KINFOLK_GUI_EXE"));
const LOADER: &[u8] = include_bytes!(env!("KINFOLK_WEBVIEW_DLL"));

fn install(dir: &Path, name: &str, bytes: &[u8]) -> io::Result<()> {
    let out = dir.join(name);
    if fs::read(&out).is_ok_and(|v| v == bytes) {
        return Ok(());
    }
    let temp = dir.join(format!(".{name}-{}.tmp", std::process::id()));
    let mut f = fs::File::create(&temp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    drop(f);
    if let Err(e) = fs::rename(&temp, &out) {
        let _ = fs::remove_file(&temp);
        if !fs::read(&out).is_ok_and(|v| v == bytes) {
            return Err(e);
        }
    }
    Ok(())
}
fn run() -> io::Result<()> {
    let root = std::env::var_os("LOCALAPPDATA").ok_or(io::Error::new(
        io::ErrorKind::NotFound,
        "The Windows app data folder is unavailable.",
    ))?;
    let dir = Path::new(&root)
        .join("FamilyReunion")
        .join("runtime")
        .join(env!("KINFOLK_BUILD_ID"));
    fs::create_dir_all(&dir)?;
    install(&dir, "Reunion-Window.exe", GUI)?;
    install(&dir, "WebView2Loader.dll", LOADER)?;
    Command::new(dir.join("Reunion-Window.exe"))
        .args(std::env::args_os().skip(1))
        .current_dir(&dir)
        .spawn()?;
    Ok(())
}
fn main() {
    if let Err(error) = run() {
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(hwnd: isize, text: *const u16, caption: *const u16, style: u32) -> i32;
        }
        let body: Vec<_> = error.to_string().encode_utf16().chain(Some(0)).collect();
        let title: Vec<_> = "Family Reunion".encode_utf16().chain(Some(0)).collect();
        unsafe {
            MessageBoxW(0, body.as_ptr(), title.as_ptr(), 0x10);
        }
    }
}
