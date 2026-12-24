#![windows_subsystem = "windows"]

use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoop};
use tao::window::{Icon, WindowBuilder};
use wry::WebViewBuilder;
#[cfg(target_os = "windows")]
use wry::WebViewBuilderExtWindows;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

const SERVER_PORT: u16 = 3456;
const SERVER_URL: &str = "http://localhost:3456";
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn is_server_ready() -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], SERVER_PORT).into();
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

fn find_app_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir.join("server.js").exists() {
                return dir.to_path_buf();
            }
            // Handle running directly from target/release/
            if let Some(root) = dir.parent().and_then(|p| p.parent()).and_then(|p| p.parent()) {
                if root.join("server.js").exists() {
                    return root.to_path_buf();
                }
            }
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn spawn_backend_if_needed(app_dir: &PathBuf) -> Option<Child> {
    if is_server_ready() {
        return None;
    }
    let server_js = app_dir.join("server.js");
    if !server_js.exists() {
        return None;
    }

    let mut cmd = Command::new("node");
    cmd.arg(&server_js)
        .current_dir(app_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let child = cmd.spawn().ok()?;

    // Wait up to 6 seconds for local server & OBS overlay endpoints
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(6) {
        if is_server_ready() {
            break;
        }
        thread::sleep(Duration::from_millis(120));
    }

    Some(child)
}

fn build_window_icon() -> Option<Icon> {
    let size: u32 = 64;
    let s = size as f32;
    let mut rgba = Vec::with_capacity((size * size * 4) as usize);
    let cx = s * 0.5;
    let cy = s * 0.5;
    let outer_r = s * 0.46;
    let ring_r = s * 0.36;
    let ring_half = s * 0.024;
    let tx = s * 0.525;
    let ty = s * 0.5;
    let tr = s * 0.22;
    let ax = tx - tr * 0.72;
    let ay = ty - tr * 0.90;
    let bx = tx - tr * 0.72;
    let by = ty + tr * 0.90;
    let px = tx + tr * 0.95;
    let py = ty;

    let edge = |x: f32, y: f32, x1: f32, y1: f32, x2: f32, y2: f32| {
        (x - x1) * (y2 - y1) - (y - y1) * (x2 - x1)
    };

    for y_i in 0..size {
        let y = y_i as f32 + 0.5;
        let grad_t = (y / s).clamp(0.0, 1.0);
        let red_r = (255.0 - grad_t * 45.0) as u8;
        let red_g = (34.0 - grad_t * 34.0) as u8;
        let red_b = (72.0 - grad_t * 32.0) as u8;

        for x_i in 0..size {
            let x = x_i as f32 + 0.5;
            let dist = ((x - cx).powi(2) + (y - cy).powi(2)).sqrt();
            if dist > outer_r + 1.0 {
                rgba.extend_from_slice(&[0, 0, 0, 0]);
                continue;
            }
            let alpha = ((outer_r + 0.5 - dist).clamp(0.0, 1.0) * 255.0) as u8;

            // Check inside white play triangle
            let e1 = edge(x, y, ax, ay, bx, by);
            let e2 = edge(x, y, bx, by, px, py);
            let e3 = edge(x, y, px, py, ax, ay);
            let in_tri = (e1 >= 0.0 && e2 >= 0.0 && e3 >= 0.0)
                || (e1 <= 0.0 && e2 <= 0.0 && e3 <= 0.0);

            if in_tri {
                rgba.extend_from_slice(&[255, 255, 255, alpha]);
            } else if (dist - ring_r).abs() <= ring_half {
                rgba.extend_from_slice(&[255, 232, 236, alpha]);
            } else {
                rgba.extend_from_slice(&[red_r, red_g, red_b, alpha]);
            }
        }
    }
    Icon::from_rgba(rgba, size, size).ok()
}

fn main() {
    // Safe low-RAM WebView2 flags (leave D3D11/GPU compositing default to prevent DWM blanking & driver crashes)
    const BROWSER_ARGS: &str = "--renderer-process-limit=1 --process-per-site --disable-features=Translate,OptimizationHints,MediaRouter,AutofillServerCommunication,BackForwardCache --disable-background-networking --disable-component-update --disable-extensions --disable-sync --js-flags=--max-old-space-size=64 --disk-cache-size=10485760 --media-cache-size=10485760";

    let app_dir = find_app_dir();
    let mut backend_child = spawn_backend_if_needed(&app_dir);

    let event_loop = EventLoop::new();
    let window = WindowBuilder::new()
        .with_title("ValMusic — YT Music & OBS Overlay")
        .with_window_icon(build_window_icon())
        .with_inner_size(tao::dpi::LogicalSize::new(1360.0, 840.0))
        .with_min_inner_size(tao::dpi::LogicalSize::new(820.0, 580.0))
        .build(&event_loop)
        .expect("Failed to create ValMusic window");

    let builder = WebViewBuilder::new()
        .with_url(SERVER_URL)
        .with_background_color((3, 3, 3, 255));
    #[cfg(target_os = "windows")]
    let builder = builder.with_additional_browser_args(BROWSER_ARGS);

    let _webview = builder
        .build(&window)
        .expect("Failed to initialize WebView2");

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;

        if let Event::WindowEvent {
            event: WindowEvent::CloseRequested,
            ..
        } = event
        {
            if let Some(mut child) = backend_child.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
            *control_flow = ControlFlow::Exit;
        }
    });
}
