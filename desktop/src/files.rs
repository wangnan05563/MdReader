//! 启动文件解析、路径安全校验与文本解码。
//!
//! 安全约束（T09207）：
//! - 只接受本地磁盘上的普通文件，拒绝 UNC / 设备路径与 `..` 上级目录跳转；
//! - 规范化后再次校验扩展名，仅允许 `.md` / `.markdown` / `.mdown` / `.mkd` / `.txt`；
//! - 单文件不超过 5 MB（与前端 `MAX_FILE_BYTES` 一致）。

use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path, PathBuf, Prefix};

use encoding_rs::{GB18030, UTF_16BE, UTF_16LE};

pub const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;
pub const MAX_OPEN_FILES: usize = 32;
pub const ALLOWED_EXTENSIONS: [&str; 5] = ["md", "markdown", "mdown", "mkd", "txt"];
pub const SUPPORTED_EXTENSIONS_HINT: &str = ".md / .markdown / .mdown / .mkd / .txt";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenFile {
    pub name: String,
    pub path: String,
    pub content: String,
    pub size: u64,
    /// 宿主为当前文档分配的本地图片读取令牌（前端只传令牌，不传绝对路径）
    pub image_scope: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenError {
    pub path: String,
    pub reason: String,
}

#[derive(Debug, Clone)]
pub struct CliArgs {
    pub files: Vec<Result<OpenFile, OpenError>>,
    pub print_version: bool,
    pub print_help: bool,
    pub print_default_status: bool,
}

/// 解析命令行：`--` 之后全部视为路径；诊断参数不影响正常打开流程。
///
/// 先完成全部参数扫描：只要出现 `--help` / `--version` / `--print-default-status`
/// 就不再读取任何文件，避免诊断命令误触磁盘 IO 或产生无意义的文件错误。
pub fn parse_cli_args<I, S>(args: I) -> CliArgs
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut out = CliArgs {
        files: Vec::new(),
        print_version: false,
        print_help: false,
        print_default_status: false,
    };
    let mut pending: Vec<Result<String, OpenError>> = Vec::new();
    let mut only_paths = false;
    for raw in args {
        let arg = raw.as_ref();
        if !only_paths {
            match arg {
                "--" => {
                    only_paths = true;
                    continue;
                }
                "--version" | "-V" => {
                    out.print_version = true;
                    continue;
                }
                "--help" | "-h" => {
                    out.print_help = true;
                    continue;
                }
                "--print-default-status" => {
                    out.print_default_status = true;
                    continue;
                }
                _ => {}
            }
            if arg.starts_with('-') && arg != "-" {
                pending.push(Err(OpenError {
                    path: arg.to_string(),
                    reason: "未知参数".to_string(),
                }));
                continue;
            }
        }
        pending.push(Ok(arg.to_string()));
    }

    if out.print_version || out.print_help || out.print_default_status {
        return out;
    }

    for item in pending {
        match item {
            Err(err) => out.files.push(Err(err)),
            Ok(path) => {
                if out.files.iter().filter(|x| x.is_ok()).count() >= MAX_OPEN_FILES {
                    out.files.push(Err(OpenError {
                        path: path.clone(),
                        reason: format!("一次最多打开 {MAX_OPEN_FILES} 个文件"),
                    }));
                    continue;
                }
                out.files.push(match read_markdown_file(&path) {
                    Ok(file) => Ok(file),
                    Err(reason) => Err(OpenError { path, reason }),
                });
            }
        }
    }
    out
}

pub(crate) fn strip_verbatim(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\") {
        if rest.len() >= 2 && rest.as_bytes()[1] == b':' {
            return PathBuf::from(rest);
        }
    }
    path.to_path_buf()
}

fn extension_is_supported(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    ALLOWED_EXTENSIONS.contains(&ext.as_str())
}

fn validate_raw_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("文件路径为空".to_string());
    }
    if trimmed.contains('\0') {
        return Err("文件路径包含非法字符".to_string());
    }
    if trimmed.contains("://") {
        return Err("仅支持打开本地 Markdown 文件".to_string());
    }
    // 拒绝 UNC / 设备路径，避免读取网络位置或设备命名空间
    if trimmed.starts_with(r"\\") || trimmed.starts_with("//") {
        return Err("仅支持本地磁盘上的 Markdown 文件".to_string());
    }
    let raw_path = Path::new(trimmed);
    for component in raw_path.components() {
        match component {
            Component::ParentDir => return Err("文件路径不能包含上级目录跳转（..）".to_string()),
            Component::Prefix(prefix) => {
                if !matches!(prefix.kind(), Prefix::Disk(_)) {
                    return Err("仅支持本地磁盘上的 Markdown 文件".to_string());
                }
            }
            Component::RootDir | Component::CurDir | Component::Normal(_) => {}
        }
    }
    // 无盘符的根相对路径（如 \foo.md）可能解析到其他卷，直接拒绝
    if trimmed.starts_with('\\') || trimmed.starts_with('/') {
        return Err("请提供带有盘符的本地文件路径".to_string());
    }
    if raw_path.is_absolute() {
        Ok(raw_path.to_path_buf())
    } else {
        let cwd = std::env::current_dir().map_err(|_| "无法获取当前目录".to_string())?;
        Ok(cwd.join(raw_path))
    }
}

/// 读取并校验一个来自命令行 / 拖拽的本地文本文件。
pub fn read_markdown_file(raw: &str) -> Result<OpenFile, String> {
    let candidate = validate_raw_path(raw)?;
    let canonical = fs::canonicalize(&candidate).map_err(|_| "文件不存在或无法访问".to_string())?;
    if !extension_is_supported(&canonical) {
        return Err(format!("仅支持 {SUPPORTED_EXTENSIONS_HINT} 文件"));
    }
    // 打开后基于同一文件句柄校验并限量读取，避免 metadata 与 read 之间的 TOCTOU
    let file = File::open(&canonical).map_err(|_| "文件不存在或无法访问".to_string())?;
    let meta = file.metadata().map_err(|_| "无法读取文件信息".to_string())?;
    if !meta.is_file() {
        return Err("仅支持打开单个文本文件".to_string());
    }
    if meta.len() > MAX_FILE_BYTES {
        return Err("文件超过 5 MB，暂不支持".to_string());
    }
    let mut bytes = Vec::with_capacity(meta.len().min(MAX_FILE_BYTES) as usize);
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "读取文件失败".to_string())?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err("文件超过 5 MB，暂不支持".to_string());
    }
    let size = bytes.len() as u64;
    let content = decode_text(&bytes);
    let display = strip_verbatim(&canonical);
    let name = display
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("未命名.md")
        .to_string();
    Ok(OpenFile {
        name,
        path: display.to_string_lossy().to_string(),
        content,
        size,
        image_scope: String::new(),
    })
}

/// 与前端 `readFileText` 保持一致：识别 UTF-8 / UTF-16 BOM，严格 UTF-8 失败后回退 GB18030。
pub fn decode_text(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(&bytes[3..]).into_owned();
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let (text, _, _) = UTF_16LE.decode(&bytes[2..]);
        return text.into_owned();
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let (text, _, _) = UTF_16BE.decode(&bytes[2..]);
        return text.into_owned();
    }
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_string(),
        Err(_) => {
            let (text, _, _) = GB18030.decode(bytes);
            text.into_owned()
        }
    }
}

/// 将 Rust 字符串安全嵌入 JavaScript 字符串字面量（含 `</script>` 防注入转义）。
pub fn json_string(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 2);
    out.push('"');
    for ch in input.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0C}' => out.push_str("\\f"),
            '<' => out.push_str("\\u003c"),
            '>' => out.push_str("\\u003e"),
            '&' => out.push_str("\\u0026"),
            '\u{2028}' => out.push_str("\\u2028"),
            '\u{2029}' => out.push_str("\\u2029"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

pub fn files_json(files: &[OpenFile]) -> String {
    let mut out = String::from("[");
    for (idx, f) in files.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        let _ = write!(
            out,
            "{{\"name\":{},\"path\":{},\"content\":{},\"size\":{},\"imageScope\":{}}}",
            json_string(&f.name),
            json_string(&f.path),
            json_string(&f.content),
            f.size,
            json_string(&f.image_scope)
        );
    }
    out.push(']');
    out
}

pub fn errors_json(errors: &[OpenError]) -> String {
    let mut out = String::from("[");
    for (idx, e) in errors.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        let _ = write!(
            out,
            "{{\"path\":{},\"reason\":{}}}",
            json_string(&e.path),
            json_string(&e.reason)
        );
    }
    out.push(']');
    out
}

pub fn host_files_payload(files: &[OpenFile], errors: &[OpenError]) -> String {
    format!(
        "{{\"isDesktop\":true,\"launchedWithFile\":{},\"files\":{},\"errors\":{}}}",
        !files.is_empty(),
        files_json(files),
        errors_json(errors)
    )
}

/// 生成在页面脚本执行前注入的宿主初始化数据（页面首屏即可拿到启动文件与默认程序状态）。
pub fn build_init_script(
    version: &str,
    exe_path: &str,
    default_status_json: &str,
    files: &[OpenFile],
    errors: &[OpenError],
) -> String {
    format!(
        "(function(){{window.__MDREADER_HOST_INIT__={{\"isDesktop\":true,\"version\":{},\"exePath\":{},\"launchedWithFile\":{},\"defaultStatus\":{},\"files\":{},\"errors\":{}}};}})();",
        json_string(version),
        json_string(exe_path),
        !files.is_empty(),
        default_status_json,
        files_json(files),
        errors_json(errors)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "mdreader-rs-{}-{}-{}",
            name,
            std::process::id(),
            nanos
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn decodes_bom_and_gb18030() {
        assert_eq!(decode_text(&[0xEF, 0xBB, 0xBF, b'h', b'i']), "hi");
        let utf16: Vec<u8> = vec![0xFF, 0xFE, b'A', 0x00, b'B', 0x00];
        assert_eq!(decode_text(&utf16), "AB");
        // GB18030 编码的“中文”
        let gb = [0xD6, 0xD0, 0xCE, 0xC4];
        assert_eq!(decode_text(&gb), "中文");
    }

    #[test]
    fn json_string_escapes_script_and_controls() {
        let escaped = json_string("</script>\n\"x\"\\");
        assert!(!escaped.contains("</script>"));
        assert!(escaped.contains("\\u003c/script\\u003e"));
        assert!(escaped.contains("\\n"));
    }

    #[test]
    fn opens_valid_markdown_and_rejects_others() {
        let dir = temp_dir("open");
        let md = dir.join("笔记.MARKDOWN");
        fs::write(&md, "# 标题\n\n正文").unwrap();
        let opened = read_markdown_file(md.to_str().unwrap()).unwrap();
        assert_eq!(opened.name, "笔记.MARKDOWN");
        assert_eq!(opened.content, "# 标题\n\n正文");
        assert_eq!(opened.size, opened.content.len() as u64);

        let txt = dir.join("notes.txt");
        fs::write(&txt, "plain text").unwrap();
        let opened_txt = read_markdown_file(txt.to_str().unwrap()).unwrap();
        assert_eq!(opened_txt.content, "plain text");

        let unsupported = dir.join("data.json");
        fs::write(&unsupported, "{}").unwrap();
        assert!(read_markdown_file(unsupported.to_str().unwrap())
            .unwrap_err()
            .contains(".md / .markdown / .mdown / .mkd / .txt"));

        let missing = dir.join("missing.md");
        assert!(read_markdown_file(missing.to_str().unwrap())
            .unwrap_err()
            .contains("不存在"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_traversal_urls_and_unc() {
        assert!(read_markdown_file("../secret.md").unwrap_err().contains("上级目录"));
        assert!(read_markdown_file("folder/../secret.md")
            .unwrap_err()
            .contains("上级目录"));
        assert!(read_markdown_file("https://example.com/a.md")
            .unwrap_err()
            .contains("本地"));
        assert!(read_markdown_file(r"\\server\share\a.md")
            .unwrap_err()
            .contains("本地磁盘"));
        assert!(read_markdown_file(r"\a.md").unwrap_err().contains("盘符"));
        assert!(read_markdown_file("").unwrap_err().contains("为空"));
    }

    #[test]
    fn rejects_oversized_file() {
        let dir = temp_dir("oversize");
        let big = dir.join("big.md");
        let data = vec![b'a'; (MAX_FILE_BYTES + 1) as usize];
        fs::write(&big, data).unwrap();
        assert!(read_markdown_file(big.to_str().unwrap())
            .unwrap_err()
            .contains("超过 5 MB"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn cli_parses_flags_and_files() {
        let parsed = parse_cli_args(["--version", "--print-default-status", "--", "a.md"]);
        assert!(parsed.print_version);
        assert!(parsed.print_default_status);
        // 诊断参数优先：不读取文件，避免无意义磁盘 IO
        assert!(parsed.files.is_empty());
        let parsed = parse_cli_args(["--unknown", "-x"]);
        assert_eq!(parsed.files.len(), 2);
        assert_eq!(parsed.files[0].as_ref().unwrap_err().reason, "未知参数");
        assert_eq!(parsed.files[1].as_ref().unwrap_err().reason, "未知参数");
        let parsed = parse_cli_args(["--", "-not-a-flag.md"]);
        assert_eq!(parsed.files.len(), 1);
        assert!(parsed.files[0].is_err());
    }
}