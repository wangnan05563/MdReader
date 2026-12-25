//! 内嵌前端资源：把 docs/demo 的 index.html / styles.css / app.js 编译进单个 exe，
//! 通过自定义协议 `mdreader://localhost/*` 提供，无需携带任何外部文件。
//!
//! 另外提供 `/__local-image` 端点：桌面端打开本地 Markdown 时，文档中以相对路径
//! 引用的图片（如 `![预览](branding/social-preview.png)`）由前端改写到该端点，
//! 宿主仅允许读取「当前文档所在目录（含子目录）」内的常见图片文件。

use std::borrow::Cow;
use std::fs;
use std::path::{Component, Path, PathBuf, Prefix};

use wry::http::{header::CONTENT_TYPE, Response};

pub const INDEX_HTML: &[u8] = include_bytes!("../../docs/demo/index.html");
pub const STYLES_CSS: &[u8] = include_bytes!("../../docs/demo/styles.css");
pub const APP_JS: &[u8] = include_bytes!("../../docs/demo/app.js");

/// 本地相对路径图片的协议端点（前端 `resolveImageSrc` 必须与此保持一致）。
pub const LOCAL_IMAGE_PATH: &str = "/__local-image";
/// 单张本地图片最大 20 MB，避免误读超大文件阻塞界面。
pub const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;

const IMAGE_TYPES: [(&str, &str); 9] = [
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("bmp", "image/bmp"),
    ("svg", "image/svg+xml"),
    ("avif", "image/avif"),
    ("ico", "image/x-icon"),
];

fn response(content: &'static [u8], mime: &str) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .header(CONTENT_TYPE, mime)
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Cow::Borrowed(content))
        .expect("static response build should not fail")
}

fn not_found() -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .status(404)
        .header(CONTENT_TYPE, "text/plain; charset=utf-8")
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Cow::Borrowed(b"Not Found" as &'static [u8]))
        .expect("404 response build should not fail")
}

fn image_response(bytes: Vec<u8>, mime: &str) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .status(200)
        .header(CONTENT_TYPE, mime)
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Cow::Owned(bytes))
        .expect("local image response build should not fail")
}

pub fn serve(request: wry::http::Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    match request.uri().path() {
        "/" | "/index.html" => response(INDEX_HTML, "text/html; charset=utf-8"),
        "/styles.css" => response(STYLES_CSS, "text/css; charset=utf-8"),
        "/app.js" => response(APP_JS, "text/javascript; charset=utf-8"),
        LOCAL_IMAGE_PATH => serve_local_image(request.uri().query()),
        _ => not_found(),
    }
}

fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return None;
            }
            let hi = (bytes[i + 1] as char).to_digit(16)?;
            let lo = (bytes[i + 2] as char).to_digit(16)?;
            out.push(((hi << 4) | lo) as u8);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn parse_local_image_query(query: Option<&str>) -> (String, String) {
    let mut base = String::new();
    let mut rel = String::new();
    if let Some(q) = query {
        for pair in q.split('&') {
            let (key, value) = match pair.split_once('=') {
                Some((k, v)) => (k, v),
                None => continue,
            };
            let decoded = match percent_decode(value) {
                Some(v) => v,
                None => continue,
            };
            match key {
                "base" => base = decoded,
                "rel" => rel = decoded,
                _ => {}
            }
        }
    }
    (base, rel)
}

fn image_mime(path: &Path) -> Option<&'static str> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    IMAGE_TYPES
        .iter()
        .find(|(e, _)| *e == ext)
        .map(|(_, mime)| *mime)
}

/// 校验并解析相对图片路径：必须落在 base 目录树内、以常见图片扩展名结尾。
pub fn resolve_local_image(base: &str, rel: &str) -> Result<(PathBuf, &'static str), String> {
    if base.is_empty() || rel.is_empty() {
        return Err("缺少图片路径".to_string());
    }
    if base.len() > 4096 || rel.len() > 2048 {
        return Err("路径过长".to_string());
    }
    if base.contains('\0') || rel.contains('\0') {
        return Err("路径包含非法字符".to_string());
    }
    let base_path = Path::new(base);
    if !base_path.is_absolute() {
        return Err("图片目录必须是绝对路径".to_string());
    }
    let mut has_disk_prefix = false;
    for component in base_path.components() {
        match component {
            Component::Prefix(prefix) => match prefix.kind() {
                Prefix::Disk(_) => has_disk_prefix = true,
                _ => return Err("仅支持本地磁盘目录".to_string()),
            },
            Component::RootDir | Component::Normal(_) => {}
            _ => return Err("图片目录不合法".to_string()),
        }
    }
    if !has_disk_prefix {
        return Err("图片目录缺少盘符".to_string());
    }

    let mut joined = base_path.to_path_buf();
    let mut segments = 0usize;
    for part in rel.split(|c| c == '/' || c == '\\') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            return Err("图片路径不能包含上级目录跳转（..）".to_string());
        }
        if part.contains(':') {
            return Err("图片路径不能包含冒号或盘符".to_string());
        }
        joined.push(part);
        segments += 1;
    }
    if segments == 0 {
        return Err("图片路径为空".to_string());
    }
    let mime = image_mime(&joined).ok_or_else(|| "仅支持常见图片格式".to_string())?;

    let canonical_base = fs::canonicalize(base_path).map_err(|_| "图片目录不存在".to_string())?;
    let canonical = fs::canonicalize(&joined).map_err(|_| "图片不存在或无法访问".to_string())?;
    if !canonical.starts_with(&canonical_base) {
        return Err("图片必须位于当前文档目录内".to_string());
    }
    let meta = fs::metadata(&canonical).map_err(|_| "无法读取图片信息".to_string())?;
    if !meta.is_file() {
        return Err("仅支持读取图片文件".to_string());
    }
    if meta.len() > MAX_IMAGE_BYTES {
        return Err("图片超过 20 MB".to_string());
    }
    Ok((canonical, mime))
}

fn serve_local_image(query: Option<&str>) -> Response<Cow<'static, [u8]>> {
    let (base, rel) = parse_local_image_query(query);
    let (path, mime) = match resolve_local_image(&base, &rel) {
        Ok(found) => found,
        Err(_) => return not_found(),
    };
    match fs::read(&path) {
        Ok(bytes) => image_response(bytes, mime),
        Err(_) => not_found(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn req(path: &str) -> wry::http::Request<Vec<u8>> {
        wry::http::Request::builder()
            .uri(path)
            .body(Vec::new())
            .unwrap()
    }

    fn temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "mdreader-assets-{}-{}-{}",
            name,
            std::process::id(),
            nanos
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn enc(input: &str) -> String {
        let mut out = String::new();
        for b in input.as_bytes() {
            if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
                out.push(*b as char);
            } else {
                out.push_str(&format!("%{:02X}", b));
            }
        }
        out
    }

    #[test]
    fn serves_embedded_assets_and_rejects_unknown_paths() {
        let index = serve(req("/index.html"));
        assert_eq!(index.status(), 200);
        assert!(String::from_utf8_lossy(index.body()).contains("MdReader"));
        assert_eq!(serve(req("/")).status(), 200);
        assert_eq!(serve(req("/app.js")).status(), 200);
        assert_eq!(serve(req("/styles.css")).status(), 200);
        assert_eq!(serve(req("/../desktop/Cargo.toml")).status(), 404);
        assert_eq!(serve(req("/anything-else")).status(), 404);
    }

    #[test]
    fn serves_relative_local_image_within_document_dir() {
        let dir = temp_dir("ok");
        let img_dir = dir.join("branding");
        fs::create_dir_all(&img_dir).unwrap();
        let bytes = [0x89u8, b'P', b'N', b'G', 1, 2, 3];
        fs::write(img_dir.join("预览 图.png"), bytes).unwrap();
        let base = dir.to_string_lossy().to_string();
        let uri = format!(
            "http://mdreader.localhost{LOCAL_IMAGE_PATH}?base={}&rel={}",
            enc(&base),
            enc("branding/预览 图.png")
        );
        let res = serve(req(&uri));
        assert_eq!(res.status(), 200);
        assert_eq!(res.headers().get(CONTENT_TYPE).unwrap(), "image/png");
        assert_eq!(res.body().as_ref(), &bytes);
        // 扩展名大小写不敏感
        fs::write(img_dir.join("UPPER.JPG"), [1u8, 2]).unwrap();
        let uri = format!(
            "http://mdreader.localhost{LOCAL_IMAGE_PATH}?base={}&rel={}",
            enc(&base),
            enc("branding/./UPPER.JPG")
        );
        let res = serve(req(&uri));
        assert_eq!(res.status(), 200);
        assert_eq!(res.headers().get(CONTENT_TYPE).unwrap(), "image/jpeg");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_local_image_traversal_non_image_and_outside_base() {
        let root = temp_dir("reject");
        let doc_dir = root.join("doc");
        let sibling = root.join("outside");
        fs::create_dir_all(&doc_dir).unwrap();
        fs::create_dir_all(&sibling).unwrap();
        fs::write(doc_dir.join("ok.png"), [1u8]).unwrap();
        fs::write(doc_dir.join("note.txt"), b"secret").unwrap();
        fs::write(sibling.join("outside.png"), [2u8]).unwrap();
        let base = doc_dir.to_string_lossy().to_string();
        let base_sibling = sibling.to_string_lossy().to_string();
        // 正常图片可读
        assert!(resolve_local_image(&base, "ok.png").is_ok());
        // 非图片扩展名被拒绝
        assert!(resolve_local_image(&base, "note.txt").is_err());
        assert!(resolve_local_image(&base, "missing.png").is_err());
        // .. 穿越被拒绝（即使目标真实存在）
        assert!(resolve_local_image(&base, "../outside/outside.png").is_err());
        assert!(resolve_local_image(&base, "sub/../../outside/outside.png").is_err());
        // base 指向兄弟目录时，与原文档目录内的文件无关
        assert!(resolve_local_image(&base_sibling, "../doc/ok.png").is_err());
        // 无盘符 / 相对目录 / UNC 一律拒绝
        assert!(resolve_local_image("relative/dir", "ok.png").is_err());
        assert!(resolve_local_image(r"\\server\share\doc", "ok.png").is_err());
        // 查询参数缺失或编码非法返回 404
        assert_eq!(serve(req("http://mdreader.localhost/__local-image")).status(), 404);
        assert_eq!(
            serve(req("http://mdreader.localhost/__local-image?base=%ZZ&rel=x.png")).status(),
            404
        );
        // URL 查询携带穿越参数仍为 404
        let bad = format!(
            "http://mdreader.localhost{LOCAL_IMAGE_PATH}?base={}&rel={}",
            enc(&base),
            enc("../outside/outside.png")
        );
        assert_eq!(serve(req(&bad)).status(), 404);
        fs::remove_dir_all(&root).unwrap();
    }
}