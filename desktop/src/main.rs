//! MdReader 单文件 Windows 桌面宿主。
//!
//! 采用系统 WebView2（经 wry/tao）承载内嵌的 docs/demo 三文件前端：
//! - 资源全部 `include_bytes!` 进 exe，无需安装或解压；
//! - 支持双击启动、命令行/文件关联/拖到图标打开 `.md` / `.markdown` 等支持类型；
//! - 首次带文件启动且非默认程序时，前端展示非阻塞引导，点击「设为默认」注册关联并打开系统设置；
//! - 运行中把文件拖入窗口同样可直接打开。
//!
//! 无论 debug 还是 release 构建都使用 Windows GUI 子系统：双击、文件关联或
//! 拖拽启动都不会弹出控制台黑窗；CLI 诊断（--help/--version/--print-default-status）
//! 仍通过管道重定向或 AttachConsole(ATTACH_PARENT_PROCESS) 正常输出。

#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

mod assets;
mod files;
mod system;

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use tao::dpi::{LogicalSize, PhysicalPosition};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::window::{Window, WindowBuilder};
use wry::{DragDropEvent, PageLoadEvent, WebContext, WebViewBuilder};
#[cfg(target_os = "windows")]
use wry::WebViewBuilderExtWindows;
#[cfg(target_os = "windows")]
use tao::platform::windows::WindowExtWindows;

use assets::LocalImageState;
use files::{
    build_init_script, host_files_payload, parse_cli_args, read_markdown_file, json_string,
    OpenError, OpenFile, MAX_OPEN_FILES, SUPPORTED_EXTENSIONS_HINT,
};
use system::{current_exe_path, detect_default_status};

const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
const APP_TITLE: &str = "MdReader · 快速 Markdown 阅读器";
const DEFAULT_WIDTH: f64 = 1280.0;
const DEFAULT_HEIGHT: f64 = 820.0;

enum UserEvent {
    Ipc(String),
    Title(String),
    DragHover(bool),
    DroppedPaths(Vec<String>),
    PageLoaded,
}

fn attach_parent_console() {
    #[cfg(target_os = "windows")]
    unsafe {
        use windows_sys::Win32::System::Console::{AttachConsole, ATTACH_PARENT_PROCESS};
        let _ = AttachConsole(ATTACH_PARENT_PROCESS);
    }
}

fn cli_print(text: &str) {
    attach_parent_console();
    let mut out = std::io::stdout();
    let _ = writeln!(out, "{text}");
    let _ = out.flush();
}

fn print_help() {
    let help = format!(
        "MdReader {APP_VERSION} · 单文件 Markdown 阅读器\n\
         \n\
         用法：MdReader.exe [选项] [Markdown 文件路径...]\n\
         \n\
         选项：\n\
           -h, --help                 显示此帮助\n\
           -V, --version              显示版本号\n\
           --print-default-status     输出 .md / .markdown 默认程序检测结果（JSON）\n\
           --                         其后的参数全部视为文件路径\n\
         \n\
         支持：把 {SUPPORTED_EXTENSIONS_HINT} 文件拖到 MdReader.exe 图标上，或拖入已打开的窗口。"
    );
    cli_print(&help);
}

fn resolve_data_dir() -> PathBuf {
    if let Some(custom) = std::env::var_os("MDREADER_DATA_DIR") {
        if !custom.is_empty() {
            return PathBuf::from(custom);
        }
    }
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("APPDATA").map(PathBuf::from))
        .unwrap_or_else(std::env::temp_dir);
    base.join("MdReader").join("WebView2")
}

fn is_internal_url(url: &str) -> bool {
    let trimmed = url.trim();
    if trimmed.eq_ignore_ascii_case("about:blank") {
        return true;
    }
    let Ok(uri) = trimmed.parse::<wry::http::Uri>() else {
        return false;
    };
    let Some(scheme) = uri.scheme_str() else {
        return false;
    };
    let Some(host) = uri.host() else {
        return false;
    };
    // 只允许精确 origin：禁止 `http://mdreader.localhost.evil.com` 这类前缀绕过
    if uri.port_u16().is_some() {
        return false;
    }
    let exact_origin = (scheme.eq_ignore_ascii_case("mdreader")
        && host.eq_ignore_ascii_case("localhost"))
        || ((scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https"))
            && host.eq_ignore_ascii_case("mdreader.localhost"));
    if !exact_origin {
        return false;
    }
    // /__local-image 仅允许作为 <img> 子资源加载，禁止主框架直接导航（例如点击 SVG）
    !matches!(uri.path(), assets::LOCAL_IMAGE_PATH)
}

fn center_window(window: &Window) {
    if let Some(monitor) = window.primary_monitor() {
        let monitor_size = monitor.size();
        let monitor_pos = monitor.position();
        let window_size = window.outer_size();
        if window_size.width > 0 && window_size.height > 0 {
            let x = monitor_pos.x
                + (monitor_size.width as i32 - window_size.width as i32) / 2;
            let y = monitor_pos.y
                + (monitor_size.height as i32 - window_size.height as i32) / 2;
            window.set_outer_position(PhysicalPosition::new(x, y));
        }
    }
}

fn read_paths_to_payload(paths: &[String], state: &LocalImageState) -> String {
    let mut opened: Vec<OpenFile> = Vec::new();
    let mut errors: Vec<OpenError> = Vec::new();
    for (idx, raw) in paths.iter().enumerate() {
        if idx >= MAX_OPEN_FILES {
            errors.push(OpenError {
                path: raw.clone(),
                reason: format!("一次最多打开 {MAX_OPEN_FILES} 个文件"),
            });
            continue;
        }
        match read_markdown_file(raw) {
            Ok(mut file) => {
                file.image_scope = state.register_document(Path::new(&file.path));
                opened.push(file);
            }
            Err(reason) => errors.push(OpenError {
                path: raw.clone(),
                reason,
            }),
        }
    }
    host_files_payload(&opened, &errors)
}

fn eval_safely(webview: &wry::WebView, script: &str) {
    let _ = webview.evaluate_script(script);
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cli = parse_cli_args(args);

    let exe_path = current_exe_path();
    if cli.print_help {
        print_help();
        return Ok(());
    }
    if cli.print_version {
        cli_print(&format!("MdReader {APP_VERSION}"));
        return Ok(());
    }
    if cli.print_default_status {
        let status = detect_default_status(&exe_path);
        cli_print(&format!(
            "{{\"version\":\"{APP_VERSION}\",\"exePath\":{},\"defaultStatus\":{}}}",
            json_string(&exe_path.to_string_lossy()),
            status.to_json()
        ));
        return Ok(());
    }

    let image_state = Arc::new(LocalImageState::new());
    let mut open_files: Vec<OpenFile> = Vec::new();
    let mut open_errors: Vec<OpenError> = Vec::new();
    for item in cli.files {
        match item {
            Ok(file) => {
                if open_files.len() >= MAX_OPEN_FILES {
                    open_errors.push(OpenError {
                        path: file.path,
                        reason: format!("一次最多打开 {MAX_OPEN_FILES} 个文件"),
                    });
                } else {
                    open_files.push(file);
                }
            }
            Err(err) => open_errors.push(err),
        }
    }
    for file in &mut open_files {
        file.image_scope = image_state.register_document(Path::new(&file.path));
    }

    let default_status = detect_default_status(&exe_path);
    let init_script = build_init_script(
        APP_VERSION,
        &exe_path.to_string_lossy(),
        &default_status.to_json(),
        &open_files,
        &open_errors,
    );

    let mut data_dir = resolve_data_dir();
    if let Err(err) = std::fs::create_dir_all(&data_dir) {
        eprintln!("创建 WebView2 数据目录失败（{err}），回退到临时目录");
        data_dir = std::env::temp_dir().join("MdReader-WebView2");
        let _ = std::fs::create_dir_all(&data_dir);
    }
    let mut web_context = WebContext::new(Some(data_dir));

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let window = WindowBuilder::new()
        .with_title(APP_TITLE)
        .with_inner_size(LogicalSize::new(DEFAULT_WIDTH, DEFAULT_HEIGHT))
        .with_min_inner_size(LogicalSize::new(760.0, 520.0))
        .build(&event_loop)?;
    center_window(&window);

    #[cfg(target_os = "windows")]
    system::apply_window_icon(window.hwnd());

    let proxy_ipc = proxy.clone();
    let proxy_title = proxy.clone();
    let proxy_drag = proxy.clone();
    let proxy_load = proxy.clone();
    let devtools = std::env::var("MDREADER_DEVTOOLS")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    let protocol_state = image_state.clone();

    let mut builder = WebViewBuilder::new_with_web_context(&mut web_context)
        .with_custom_protocol("mdreader".into(), move |_id, request| {
            protocol_state.serve(request)
        })
        .with_url("mdreader://localhost/index.html")
        .with_initialization_script(init_script)
        .with_devtools(devtools)
        .with_ipc_handler(move |req| {
            let _ = proxy_ipc.send_event(UserEvent::Ipc(req.body().clone()));
        })
        .with_document_title_changed_handler(move |title| {
            let _ = proxy_title.send_event(UserEvent::Title(title));
        })
        .with_drag_drop_handler(move |event| {
            match event {
                DragDropEvent::Enter { .. } => {
                    let _ = proxy_drag.send_event(UserEvent::DragHover(true));
                }
                DragDropEvent::Leave => {
                    let _ = proxy_drag.send_event(UserEvent::DragHover(false));
                }
                DragDropEvent::Drop { paths, .. } => {
                    let _ = proxy_drag.send_event(UserEvent::DragHover(false));
                    let list: Vec<String> = paths
                        .iter()
                        .map(|p| p.to_string_lossy().to_string())
                        .collect();
                    let _ = proxy_drag.send_event(UserEvent::DroppedPaths(list));
                }
                _ => {}
            }
            true
        })
        .with_on_page_load_handler(move |event, _url| {
            if matches!(event, PageLoadEvent::Finished) {
                let _ = proxy_load.send_event(UserEvent::PageLoaded);
            }
        })
        .with_navigation_handler(move |url| {
            if is_internal_url(&url) {
                return true;
            }
            if system::is_external_url_allowed(&url) {
                let _ = system::open_external_url(&url);
            }
            false
        })
        .with_new_window_req_handler(move |url, _features| {
            if system::is_external_url_allowed(&url) {
                let _ = system::open_external_url(&url);
            }
            wry::NewWindowResponse::Deny
        });

    // 自动化测试 / 排障：允许通过环境变量追加 WebView2 启动参数（如 --remote-debugging-port=9333）
    #[cfg(target_os = "windows")]
    if let Ok(extra) = std::env::var("MDREADER_WEBVIEW_ARGS") {
        let extra = extra.trim();
        if !extra.is_empty() {
            builder = builder.with_additional_browser_args(format!(
                "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection {extra}"
            ));
        }
    }

    let webview = builder.build(&window)?;

    let mut page_loaded = false;

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                *control_flow = ControlFlow::Exit;
            }
            Event::WindowEvent {
                event: WindowEvent::Focused(true),
                ..
            } if page_loaded => {
                // 用户可能刚从 Windows 设置页切回，重新检测并按需更新前端状态
                let status = detect_default_status(&exe_path);
                eval_safely(
                    &webview,
                    &format!(
                        "window.MdReaderDesktop && window.MdReaderDesktop.hostUpdateDefaultStatus({});",
                        status.to_json()
                    ),
                );
            }
            Event::UserEvent(UserEvent::PageLoaded) => {
                page_loaded = true;
            }
            Event::UserEvent(UserEvent::Title(title)) => {
                if !title.trim().is_empty() {
                    window.set_title(&title);
                }
            }
            Event::UserEvent(UserEvent::DragHover(active)) => {
                eval_safely(
                    &webview,
                    &format!(
                        "window.MdReaderDesktop && window.MdReaderDesktop.setDragActive({active});"
                    ),
                );
            }
            Event::UserEvent(UserEvent::DroppedPaths(paths)) => {
                if !paths.is_empty() {
                    let payload = read_paths_to_payload(&paths, &image_state);
                    // 拖入文件本身会触发默认程序引导的前端逻辑（launchedWithFile=true）
                    eval_safely(
                        &webview,
                        &format!(
                            "window.MdReaderDesktop && window.MdReaderDesktop.receiveHostFiles({payload});"
                        ),
                    );
                }
            }
            Event::UserEvent(UserEvent::Ipc(message)) => match message.trim() {
                "set-default" => {
                    let result = match system::open_default_apps_settings(&exe_path) {
                        Ok(()) => Ok(()),
                        Err(err) => Err(err),
                    };
                    let status = detect_default_status(&exe_path);
                    let result_json = match result {
                        Ok(()) => format!("{{\"ok\":true,\"error\":\"\",\"status\":{}}}", status.to_json()),
                        Err(err) => format!(
                            "{{\"ok\":false,\"error\":{},\"status\":{}}}",
                            json_string(&err),
                            status.to_json()
                        ),
                    };
                    eval_safely(
                        &webview,
                        &format!(
                            "window.MdReaderDesktop && window.MdReaderDesktop.hostSetDefaultResult({result_json});"
                        ),
                    );
                }
                "refresh-default-status" => {
                    let status = detect_default_status(&exe_path);
                    eval_safely(
                        &webview,
                        &format!(
                            "window.MdReaderDesktop && window.MdReaderDesktop.hostUpdateDefaultStatus({});",
                            status.to_json()
                        ),
                    );
                }
                "open-files" => {
                    // 原生打开对话框：拿到本地路径后才能解析文档内的相对图片
                    #[cfg(target_os = "windows")]
                    {
                        let paths = system::pick_open_files(window.hwnd());
                        if !paths.is_empty() {
                            let payload = read_paths_to_payload(&paths, &image_state);
                            eval_safely(
                                &webview,
                                &format!(
                                    "window.MdReaderDesktop && window.MdReaderDesktop.receiveHostFiles({payload});"
                                ),
                            );
                        }
                    }
                    #[cfg(not(target_os = "windows"))]
                    {
                        let _ = &window;
                    }
                }
                "exit-app" => {
                    *control_flow = ControlFlow::Exit;
                }
                other => {
                    if let Some(rest) = other.strip_prefix("log:") {
                        eprintln!("[webview] {rest}");
                    }
                }
            },
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn internal_url_requires_exact_origin() {
        assert!(is_internal_url("mdreader://localhost/index.html"));
        assert!(is_internal_url("http://mdreader.localhost/index.html"));
        assert!(is_internal_url("https://mdreader.localhost/app.js?x=1"));
        assert!(is_internal_url("about:blank"));
        // 前缀绕过域名必须拒绝
        assert!(!is_internal_url("http://mdreader.localhost.evil.com/"));
        assert!(!is_internal_url("https://mdreader.localhost.attacker.example/"));
        assert!(!is_internal_url("mdreader://localhost.evil.com/index.html"));
        assert!(!is_internal_url("http://mdreader.localhost:8080/index.html"));
        // data: 不再作为内部导航放行
        assert!(!is_internal_url("data:text/html,<script>alert(1)</script>"));
        assert!(!is_internal_url("javascript:alert(1)"));
        assert!(!is_internal_url("file:///C:/Windows/win.ini"));
    }

    #[test]
    fn local_image_endpoint_is_not_allowed_for_top_level_navigation() {
        assert!(!is_internal_url(
            "http://mdreader.localhost/__local-image?scope=abc&rel=x.svg"
        ));
        assert!(!is_internal_url(
            "mdreader://localhost/__local-image?scope=abc&rel=x.png"
        ));
    }
}