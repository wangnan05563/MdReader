//! Windows 系统集成：默认程序检测、关联注册、系统设置引导、外链打开与窗口图标。

use std::borrow::Cow;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use winreg::enums::{HKEY_CLASSES_ROOT, HKEY_CURRENT_USER, REG_NONE};
use winreg::{RegKey, RegValue};

use crate::files::{json_string, strip_verbatim};

pub const APP_NAME: &str = "MdReader";
pub const PROG_ID: &str = "MdReader.md";
const APP_DISPLAY_NAME: &str = "MdReader";
const APP_DESCRIPTION: &str = "快速、优雅、本地优先的 Markdown 阅读器";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtAssociation {
    pub is_default: bool,
    pub prog_id: String,
    pub app_name: String,
    pub command_exe: String,
}

impl Default for ExtAssociation {
    fn default() -> Self {
        Self {
            is_default: false,
            prog_id: String::new(),
            app_name: "未设置".to_string(),
            command_exe: String::new(),
        }
    }
}

impl ExtAssociation {
    fn to_json(&self) -> String {
        format!(
            "{{\"isDefault\":{},\"progId\":{},\"appName\":{},\"commandExe\":{}}}",
            self.is_default,
            json_string(&self.prog_id),
            json_string(&self.app_name),
            json_string(&self.command_exe)
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DefaultStatus {
    /// 主扩展名 `.md` 的默认程序是否为当前 MdReader
    pub is_default: bool,
    pub md: ExtAssociation,
    pub markdown: ExtAssociation,
}

impl DefaultStatus {
    pub fn to_json(&self) -> String {
        format!(
            "{{\"isDefault\":{},\"md\":{},\"markdown\":{}}}",
            self.is_default,
            self.md.to_json(),
            self.markdown.to_json()
        )
    }
}

/// 读取当前 exe 路径（规范化、去掉 `\\?\` 前缀）。
pub fn current_exe_path() -> PathBuf {
    let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("MdReader.exe"));
    let canonical = fs::canonicalize(&exe).unwrap_or(exe);
    strip_verbatim(&canonical)
}

fn read_hkcu_string(path: &str, value: &str) -> Option<String> {
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey(path).ok()?;
    let v: String = key.get_value(value).ok()?;
    let v = v.trim().to_string();
    if v.is_empty() { None } else { Some(v) }
}

fn read_hkcu_default(path: &str) -> Option<String> {
    read_hkcu_string(path, "")
}

fn read_hkcr_default(path: &str) -> Option<String> {
    let key = RegKey::predef(HKEY_CLASSES_ROOT).open_subkey(path).ok()?;
    let v: String = key.get_value("").ok()?;
    let v = v.trim().to_string();
    if v.is_empty() { None } else { Some(v) }
}

/// 从命令字符串（如 `"C:\Program Files\MdReader.exe" "%1"`）中解析可执行文件路径。
pub fn parse_exe_from_command(command: &str) -> Option<String> {
    let s = command.trim();
    if s.is_empty() {
        return None;
    }
    if let Some(rest) = s.strip_prefix('"') {
        let end = rest.find('"')?;
        let exe = rest[..end].trim();
        return if exe.is_empty() { None } else { Some(exe.to_string()) };
    }
    let lower = s.to_ascii_lowercase();
    if let Some(pos) = lower.find(".exe") {
        let end = pos + 4;
        let boundary = end == s.len()
            || s.as_bytes()[end].is_ascii_whitespace()
            || s.as_bytes()[end] == b'"';
        if boundary {
            return Some(s[..end].trim().to_string());
        }
    }
    s.split_whitespace()
        .next()
        .filter(|v| !v.is_empty())
        .map(|v| v.trim_matches('"').to_string())
}

fn normalize_path_for_compare(path: &Path) -> String {
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let stripped = strip_verbatim(&canonical);
    stripped
        .to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

pub fn paths_equal(a: &str, b: &Path) -> bool {
    let pa = Path::new(a.trim().trim_matches('"'));
    if pa.as_os_str().is_empty() {
        return false;
    }
    normalize_path_for_compare(pa) == normalize_path_for_compare(b)
}

fn command_for_prog_id(prog_id: &str) -> Option<String> {
    let prog = prog_id.trim();
    if prog.is_empty() {
        return None;
    }
    read_hkcr_default(&format!("{}\\shell\\open\\command", prog))
        .or_else(|| read_hkcu_default(&format!("Software\\Classes\\{}\\shell\\open\\command", prog)))
}

fn detect_for_extension(ext_dot: &str, exe_path: &Path) -> ExtAssociation {
    let user_choice_path = format!(
        "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\{}\\UserChoice",
        ext_dot
    );
    let prog_id = read_hkcu_string(&user_choice_path, "ProgId").or_else(|| {
        read_hkcu_default(&format!("Software\\Classes\\{}", ext_dot))
            .or_else(|| read_hkcr_default(ext_dot))
    });
    let Some(prog_id) = prog_id else {
        return ExtAssociation::default();
    };
    let command = command_for_prog_id(&prog_id).unwrap_or_default();
    let parsed_exe = parse_exe_from_command(&command).unwrap_or_default();
    let is_default = !parsed_exe.is_empty() && paths_equal(&parsed_exe, exe_path);
    let app_name = if parsed_exe.is_empty() {
        prog_id.clone()
    } else {
        Path::new(&parsed_exe)
            .file_name()
            .and_then(|n| n.to_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| prog_id.clone())
    };
    ExtAssociation {
        is_default,
        prog_id,
        app_name,
        command_exe: parsed_exe,
    }
}

/// 检测当前系统对 `.md` / `.markdown` 的默认打开程序。
pub fn detect_default_status(exe_path: &Path) -> DefaultStatus {
    let md = detect_for_extension(".md", exe_path);
    let markdown = detect_for_extension(".markdown", exe_path);
    DefaultStatus {
        is_default: md.is_default,
        md,
        markdown,
    }
}

fn notify_assoc_changed() {
    unsafe {
        windows_sys::Win32::UI::Shell::SHChangeNotify(
            windows_sys::Win32::UI::Shell::SHCNE_ASSOCCHANGED as i32,
            windows_sys::Win32::UI::Shell::SHCNF_IDLIST,
            std::ptr::null(),
            std::ptr::null(),
        );
    }
}

fn run_key_error(err: std::io::Error) -> String {
    format!("写入系统关联信息失败：{err}")
}

/// 向当前用户注册 MdReader 的 Markdown 关联能力（不修改 UserChoice，不抢占默认程序）。
pub fn register_associations(exe_path: &Path) -> Result<(), String> {
    let exe = current_exe_display(exe_path);
    let quoted_exe = format!("\"{}\"", exe);
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);

    let (classes, _) = hkcu
        .create_subkey("Software\\Classes")
        .map_err(run_key_error)?;

    // ProgID：MdReader.md
    let (prog, _) = classes.create_subkey(PROG_ID).map_err(run_key_error)?;
    prog.set_value("", &"Markdown 文档").map_err(run_key_error)?;
    prog.set_value("FriendlyTypeName", &"Markdown 文档")
        .map_err(run_key_error)?;
    let (icon, _) = prog.create_subkey("DefaultIcon").map_err(run_key_error)?;
    icon.set_value("", &format!("{},0", quoted_exe))
        .map_err(run_key_error)?;
    let (open_cmd, _) = prog
        .create_subkey("shell\\open\\command")
        .map_err(run_key_error)?;
    open_cmd
        .set_value("", &format!("{} \"%1\"", quoted_exe))
        .map_err(run_key_error)?;

    // 在「打开方式」候选中登记 MdReader.md（REG_NONE 空值，符合 Windows 约定）
    let none_value = RegValue {
        bytes: Cow::Borrowed(&[]),
        vtype: REG_NONE,
    };
    for ext in [".md", ".markdown"] {
        let (ext_key, _) = classes.create_subkey(ext).map_err(run_key_error)?;
        let (open_with, _) = ext_key
            .create_subkey("OpenWithProgids")
            .map_err(run_key_error)?;
        open_with
            .set_raw_value(PROG_ID, &none_value)
            .map_err(run_key_error)?;
    }

    // Applications\MdReader.exe（让「打开方式 → 选择其他应用」能看到 MdReader）
    let app_exe_name = Path::new(&exe)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("MdReader.exe");
    let app_key_path = format!("Applications\\{}", app_exe_name);
    let (app_key, _) = classes.create_subkey(&app_key_path).map_err(run_key_error)?;
    app_key
        .set_value("FriendlyAppName", &APP_DISPLAY_NAME)
        .map_err(run_key_error)?;
    let (app_open, _) = app_key
        .create_subkey("shell\\open\\command")
        .map_err(run_key_error)?;
    app_open
        .set_value("", &format!("{} \"%1\"", quoted_exe))
        .map_err(run_key_error)?;
    let (supported, _) = app_key.create_subkey("SupportedTypes").map_err(run_key_error)?;
    supported.set_value(".md", &"").map_err(run_key_error)?;
    supported
        .set_value(".markdown", &"")
        .map_err(run_key_error)?;

    // Capabilities + RegisteredApplications（Windows 10/11「默认应用」按应用设置）
    let (cap, _) = hkcu
        .create_subkey("Software\\MdReader\\Capabilities")
        .map_err(run_key_error)?;
    cap.set_value("ApplicationName", &APP_DISPLAY_NAME)
        .map_err(run_key_error)?;
    cap.set_value("ApplicationDescription", &APP_DESCRIPTION)
        .map_err(run_key_error)?;
    cap.set_value("ApplicationIcon", &format!("{},0", quoted_exe))
        .map_err(run_key_error)?;
    let (file_assoc, _) = cap.create_subkey("FileAssociations").map_err(run_key_error)?;
    file_assoc.set_value(".md", &PROG_ID).map_err(run_key_error)?;
    file_assoc
        .set_value(".markdown", &PROG_ID)
        .map_err(run_key_error)?;
    let (registered, _) = hkcu
        .create_subkey("Software\\RegisteredApplications")
        .map_err(run_key_error)?;
    registered
        .set_value(APP_NAME, &"Software\\MdReader\\Capabilities")
        .map_err(run_key_error)?;

    notify_assoc_changed();
    Ok(())
}

fn current_exe_display(exe_path: &Path) -> String {
    let canonical = fs::canonicalize(exe_path).unwrap_or_else(|_| exe_path.to_path_buf());
    strip_verbatim(&canonical).to_string_lossy().to_string()
}

fn shell_execute(target: &str) -> Result<(), String> {
    let verb: Vec<u16> = "open\0".encode_utf16().collect();
    let file: Vec<u16> = target.encode_utf16().chain(std::iter::once(0)).collect();
    let result = unsafe {
        windows_sys::Win32::UI::Shell::ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL,
        )
    };
    if result as isize > 32 {
        Ok(())
    } else {
        Err(format!("系统调用失败（错误码 {}）", result as isize))
    }
}

/// 为外部控制台命令附加静默创建标志（Windows 下为 `CREATE_NO_WINDOW`）。
///
/// 使用 `CREATE_NO_WINDOW` 时子进程不会创建可见控制台窗口，也不会闪现黑窗，
/// 但 stdin/stdout/stderr 仍可通过管道重定向正常读写，退出码保持不变。
#[allow(dead_code)]
pub fn apply_silent_window(command: &mut Command) -> &mut Command {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
    }
    command
}

/// 创建静默运行的辅助命令（后台执行，不弹出 cmd/控制台窗口）。
///
/// 当前桌面宿主正常启动链路不调用外部命令行；保留统一入口，后续任何后台
/// 辅助命令（如内置工具检查、脚本调用）都应通过本函数构造，避免直接
/// `Command::new` 在 Windows 上弹出控制台窗口。
#[allow(dead_code)]
pub fn silent_command(program: &str) -> Command {
    let mut command = Command::new(program);
    apply_silent_window(&mut command);
    command
}

/// 注册关联并打开 Windows「默认应用」设置页，引导用户将 MdReader 设为默认。
pub fn open_default_apps_settings(exe_path: &Path) -> Result<(), String> {
    register_associations(exe_path)?;
    if shell_execute("ms-settings:defaultapps?registeredAppUser=MdReader").is_ok() {
        return Ok(());
    }
    shell_execute("ms-settings:defaultapps")
        .map_err(|e| format!("无法打开 Windows 默认应用设置：{e}"))
}

pub fn is_external_url_allowed(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")
}

/// 用系统默认浏览器 / 邮件客户端打开外部链接。
pub fn open_external_url(url: &str) -> Result<(), String> {
    if !is_external_url_allowed(url) {
        return Err("不支持的外部链接".to_string());
    }
    shell_execute(url)
}

/// 把嵌入 exe 资源（ID=1）的图标应用到窗口标题栏 / 任务栏。
pub fn apply_window_icon(hwnd: isize) {
    if hwnd == 0 {
        return;
    }
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SendMessageW, ICON_BIG, ICON_SMALL, WM_SETICON};
        let module = windows_sys::Win32::System::LibraryLoader::GetModuleHandleW(std::ptr::null());
        if module.is_null() {
            return;
        }
        let icon = windows_sys::Win32::UI::WindowsAndMessaging::LoadIconW(
            module,
            1usize as *const u16,
        );
        if icon.is_null() {
            return;
        }
        let target = hwnd as *mut core::ffi::c_void;
        SendMessageW(target, WM_SETICON, ICON_SMALL as usize, icon as isize);
        SendMessageW(target, WM_SETICON, ICON_BIG as usize, icon as isize);
    }
}

/// 弹出系统「打开文件」对话框（支持多选），返回选中的本地路径。
///
/// 仅用于桌面宿主：通过原生对话框拿到文件的绝对路径，前端据此把文档内的
/// 相对图片路径解析到 `/__local-image` 端点。
#[cfg(target_os = "windows")]
pub fn pick_open_files(hwnd: isize) -> Vec<String> {
    use windows_sys::Win32::UI::Controls::Dialogs::{
        GetOpenFileNameW, OFN_ALLOWMULTISELECT, OFN_EXPLORER, OFN_FILEMUSTEXIST, OFN_HIDEREADONLY,
        OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST, OPENFILENAMEW,
    };

    const BUF_LEN: usize = 32 * 1024;
    let mut buf: Vec<u16> = vec![0; BUF_LEN];
    let filter: Vec<u16> = "Markdown 文档 (*.md;*.markdown)\0*.md;*.markdown\0所有文件 (*.*)\0*.*\0\0"
        .encode_utf16()
        .collect();
    let title: Vec<u16> = "打开 Markdown 文件\0".encode_utf16().collect();
    unsafe {
        let mut ofn: OPENFILENAMEW = std::mem::zeroed();
        ofn.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
        ofn.hwndOwner = hwnd as *mut core::ffi::c_void;
        ofn.lpstrFilter = filter.as_ptr();
        ofn.nFilterIndex = 1;
        ofn.lpstrFile = buf.as_mut_ptr();
        ofn.nMaxFile = BUF_LEN as u32;
        ofn.lpstrTitle = title.as_ptr();
        ofn.Flags = OFN_EXPLORER
            | OFN_FILEMUSTEXIST
            | OFN_PATHMUSTEXIST
            | OFN_HIDEREADONLY
            | OFN_NOCHANGEDIR
            | OFN_ALLOWMULTISELECT;
        if GetOpenFileNameW(&mut ofn) == 0 {
            return Vec::new();
        }
    }
    parse_open_filename_buffer(&buf)
}

/// 解析 `GetOpenFileNameW` 返回的 UTF-16 缓冲区：
/// 单选时为「完整路径\0\0」；多选时为「目录\0文件名1\0文件名2\0\0」。
#[cfg(target_os = "windows")]
fn parse_open_filename_buffer(buf: &[u16]) -> Vec<String> {
    let mut parts: Vec<String> = Vec::new();
    let mut start = 0usize;
    for (i, &ch) in buf.iter().enumerate() {
        if ch != 0 {
            continue;
        }
        if i == start {
            break;
        }
        parts.push(String::from_utf16_lossy(&buf[start..i]));
        start = i + 1;
        if start >= buf.len() {
            break;
        }
    }
    if parts.len() <= 1 {
        return parts;
    }
    let dir = parts.remove(0);
    parts
        .into_iter()
        .map(|name| {
            if name.contains('\\') || name.contains('/') || name.contains(':') {
                name
            } else if dir.ends_with('\\') || dir.ends_with('/') {
                format!("{dir}{name}")
            } else {
                format!("{dir}\\{name}")
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_quoted_command() {
        let cmd = r#""C:\Program Files\MdReader\MdReader.exe" "%1""#;
        assert_eq!(
            parse_exe_from_command(cmd).as_deref(),
            Some(r"C:\Program Files\MdReader\MdReader.exe")
        );
    }

    #[test]
    fn parses_unquoted_command() {
        assert_eq!(
            parse_exe_from_command(r"C:\Tools\MdReader.exe %1").as_deref(),
            Some(r"C:\Tools\MdReader.exe")
        );
        assert_eq!(
            parse_exe_from_command(r#""C:\Tools\MdReader.exe""#).as_deref(),
            Some(r"C:\Tools\MdReader.exe")
        );
        assert_eq!(parse_exe_from_command("   "), None);
    }

    #[test]
    fn compares_paths_case_insensitively() {
        let exe = current_exe_path();
        let text = exe.to_string_lossy().to_ascii_uppercase();
        assert!(paths_equal(&text, &exe));
        assert!(!paths_equal(r"C:\definitely-not-mdreader\other.exe", &exe));
        assert!(!paths_equal("", &exe));
    }

    #[test]
    fn filters_external_urls() {
        assert!(is_external_url_allowed("https://github.com/wangnan05563/MdReader"));
        assert!(is_external_url_allowed("http://example.com"));
        assert!(is_external_url_allowed("mailto:test@example.com"));
        assert!(!is_external_url_allowed("javascript:alert(1)"));
        assert!(!is_external_url_allowed("file:///C:/Windows/System32/calc.exe"));
        assert!(!is_external_url_allowed("ms-settings:defaultapps"));
    }

    #[test]
    fn default_status_serializes() {
        let status = DefaultStatus {
            is_default: true,
            md: ExtAssociation {
                is_default: true,
                prog_id: "MdReader.md".into(),
                app_name: "MdReader.exe".into(),
                command_exe: r"C:\MdReader.exe".into(),
            },
            markdown: ExtAssociation::default(),
        };
        let json = status.to_json();
        assert!(json.starts_with("{\"isDefault\":true,\"md\":{"));
        assert!(json.contains("\"appName\":\"未设置\""));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn silent_command_hides_console_but_keeps_pipes_and_exit_code() {
        use std::process::Stdio;

        let out = silent_command("cmd")
            .args(["/C", "echo", "MdReaderHiddenOK"])
            .stdin(Stdio::null())
            .output()
            .expect("静默命令应可启动");
        assert!(out.status.success(), "stdout 捕获命令退出码异常：{:?}", out.status.code());
        assert!(
            String::from_utf8_lossy(&out.stdout).contains("MdReaderHiddenOK"),
            "stdout 未被正确捕获：{}",
            String::from_utf8_lossy(&out.stdout)
        );

        let err = silent_command("cmd")
            .args(["/C", "echo", "MdReaderHiddenErr", "1>&2"])
            .stdin(Stdio::null())
            .output()
            .expect("静默命令应可启动");
        assert!(err.status.success(), "stderr 捕获命令退出码异常：{:?}", err.status.code());
        assert!(
            String::from_utf8_lossy(&err.stderr).contains("MdReaderHiddenErr"),
            "stderr 未被正确捕获：{}",
            String::from_utf8_lossy(&err.stderr)
        );

        let code = silent_command("cmd")
            .args(["/C", "exit", "7"])
            .stdin(Stdio::null())
            .status()
            .expect("静默命令应可启动");
        assert_eq!(code.code(), Some(7), "退出码未原样透传：{code:?}");
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn parses_open_dialog_single_and_multi_selection_buffers() {
        let utf16 = |s: &str| s.encode_utf16().collect::<Vec<u16>>();
        let single = utf16("D:\\Code\\AirMirror\\README.md\0\0");
        assert_eq!(
            parse_open_filename_buffer(&single),
            vec!["D:\\Code\\AirMirror\\README.md".to_string()]
        );
        let multi = utf16("D:\\Code\\docs\0a.md\0b.markdown\0\0");
        assert_eq!(
            parse_open_filename_buffer(&multi),
            vec![
                "D:\\Code\\docs\\a.md".to_string(),
                "D:\\Code\\docs\\b.markdown".to_string()
            ]
        );
        let root = utf16("D:\\\0a.md\0\0");
        assert_eq!(
            parse_open_filename_buffer(&root),
            vec!["D:\\a.md".to_string()]
        );
        assert!(parse_open_filename_buffer(&[0u16; 4]).is_empty());
    }
}