#![cfg_attr(windows, windows_subsystem = "windows")]
#[cfg(any(windows, test))]
mod service;

#[cfg(windows)]
fn launch() -> Result<(), String> {
    use std::path::PathBuf;
    use tao::{
        dpi::LogicalSize,
        event::{Event, WindowEvent},
        event_loop::{ControlFlow, EventLoop},
        platform::windows::WindowBuilderExtWindows,
        window::WindowBuilder,
    };
    use wry::{WebContext, WebViewBuilder};
    let root = PathBuf::from(
        std::env::var_os("LOCALAPPDATA")
            .ok_or("The Windows application data folder is unavailable.")?,
    )
    .join("FamilyReunion");
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let endpoint = service::start(&root.join("archive.sqlite3"))?;
    let origin = endpoint.origin.clone() + "/";
    let mut context = WebContext::new(Some(root.join("WebView")));
    let event_loop = EventLoop::new();
    let icon =
        tao::window::Icon::from_rgba(include_bytes!("../assets/icon.rgba").to_vec(), 48, 48).ok();
    let window = WindowBuilder::new()
        .with_title("Family Reunion")
        .with_window_icon(icon.clone())
        .with_taskbar_icon(icon)
        .with_inner_size(LogicalSize::new(1330., 845.))
        .with_min_inner_size(LogicalSize::new(380., 410.))
        .build(&event_loop)
        .map_err(|e| e.to_string())?;
    let navigation = origin.clone();
    let webview = WebViewBuilder::with_web_context(&mut context)
        .with_initialization_script(&format!("window.KINFOLK_NATIVE={:?};", endpoint.key))
        .with_navigation_handler(move |uri| {
            uri.starts_with(&navigation) || uri.starts_with(&format!("blob:{navigation}"))
        })
        .with_url(&origin)
        .build(&window)
        .map_err(|e| format!("The app needs the Microsoft Edge WebView2 Runtime. {e}"))?;
    event_loop.run(move |event, _, flow| {
        let _keep = &webview;
        *flow = ControlFlow::Wait;
        if matches!(
            event,
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            }
        ) {
            *flow = ControlFlow::Exit;
        }
    });
}
#[cfg(windows)]
fn main() {
    if let Err(e) = launch() {
        show_error(&e);
    }
}
#[cfg(windows)]
fn show_error(e: &str) {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: isize, text: *const u16, caption: *const u16, style: u32) -> i32;
    }
    let text: Vec<_> = e.encode_utf16().chain(Some(0)).collect();
    let title: Vec<_> = "Family Reunion".encode_utf16().chain(Some(0)).collect();
    unsafe {
        MessageBoxW(0, text.as_ptr(), title.as_ptr(), 0x10);
    }
}
#[cfg(not(windows))]
fn main() {
    println!("Family Reunion desktop runs on Windows. Use the web application on this platform.");
}
