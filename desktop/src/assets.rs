//! 内嵌前端资源：把 docs/demo 的 index.html / styles.css / app.js 编译进单个 exe，
//! 通过自定义协议 `mdreader://localhost/*` 提供，无需携带任何外部文件。
//!
//! 另外提供 `/__local-image` 端点：桌面端打开本地文档时，宿主为该文档分配一个
//! 图片作用域令牌（`imageScope`），前端只传令牌和相对路径，宿主按令牌反查该文档
//! 所在目录并限制只能读取该目录（含子目录）内的常见图片文件；请求中的 `base`
//! 参数不再被信任，避免任意绝对路径图片读取。

use std::borrow::Cow;
use std::collections::hash_map::RandomState;
use std::collections::HashMap;
use std::fs::{self, File};
use std::hash::{BuildHasher, Hasher};
use std::io::Read;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use wry::http::{header::CONTENT_TYPE, Response};

pub const INDEX_HTML: &[u8] = include_bytes!("../../docs/demo/index.html");
pub const STYLES_CSS: &[u8] = include_bytes!("../../docs/demo/styles.css");
pub const APP_JS: &[u8] = include_bytes!("../../docs/demo/app.js");

/// 本地相对路径图片的协议端点（前端 `resolveImageSrc` 必须与此保持一致）。
pub const LOCAL_IMAGE_PATH: &str = "/__local-image";
/// 单张本地图片最大 20 MB，避免误读超大文件阻塞界面。
pub const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
/// 本地图片响应统一携带 CSP：即使 SVG 被直接打开，也禁止脚本执行与外链加载。
const LOCAL_IMAGE_CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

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
        .header("Content-Security-Policy", LOCAL_IMAGE_CSP)
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Cow::Owned(bytes))
        .expect("local image response build should not fail")
}

/// 宿主维护的本地图片读取作用域表：token -> 已打开文档的规范化目录。
pub struct LocalImageState {
    scopes: Mutex<HashMap<String, PathBuf>>,
    counter: AtomicU64,
}

impl Default for LocalImageState {
    fn default() -> Self {
        Self::new()
    }
}

impl LocalImageState {
    pub fn new() -> Self {
        Self {
            scopes: Mutex::new(HashMap::new()),
            counter: AtomicU64::new(1),
        }
    }

    fn next_token(&self) -> String {
        let seq = self.counter.fetch_add(1, Ordering::Relaxed);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let mut hasher = RandomState::new().build_hasher();
        hasher.write_u64(seq);
        hasher.write_u128(nanos);
        format!("{:016x}{:016x}", hasher.finish(), seq)
    }

    /// 允许读取指定文档目录（调用方应传入 canonicalize 后的目录）。
    pub fn register_directory(&self, dir: &Path) -> String {
        let canonical = fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
        let token = self.next_token();
        if let Ok(mut map) = self.scopes.lock() {
            map.insert(token.clone(), canonical);
            return token;
        }
        String::new()
    }

    /// 为已成功打开的文档分配图片作用域，仅允许读取其所在目录及子目录。
    pub fn register_document(&self, file_path: &Path) -> String {
        let canonical = fs::canonicalize(file_path).unwrap_or_else(|_| file_path.to_path_buf());
        let Some(dir) = canonical.parent() else {
            return String::new();
        };
        self.register_directory(dir)
    }

    pub fn resolve_scope(&self, scope: &str, rel: &str) -> Result<(PathBuf, &'static str), String> {
        if scope.is_empty() {
            return Err("缺少图片作用域".to_string());
        }
        let base = {
            let map = self
                .scopes
                .lock()
                .map_err(|_| "图片作用域状态异常".to_string())?;
            map.get(scope)
                .cloned()
                .ok_or_else(|| "图片作用域无效".to_string())?
        };
        resolve_local_image_in_dir(&base, rel)
    }

    pub fn serve(&self, request: wry::http::Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
        serve_with_state(request, self)
    }
}

/// 仅用于单元测试的静态资源入口（不带本地图片作用域）；本地图片端点必须走 `LocalImageState::serve`。
#[cfg(test)]
pub fn serve(request: wry::http::Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    serve_with_state(request, &LocalImageState::new())
}

pub fn serve_with_state(
    request: wry::http::Request<Vec<u8>>,
    state: &LocalImageState,
) -> Response<Cow<'static, [u8]>> {
    match request.uri().path() {
        "/" | "/index.html" => response(INDEX_HTML, "text/html; charset=utf-8"),
        "/styles.css" => response(STYLES_CSS, "text/css; charset=utf-8"),
        "/app.js" => response(APP_JS, "text/javascript; charset=utf-8"),
        LOCAL_IMAGE_PATH => serve_local_image(request.uri().query(), state),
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
    let mut scope = String::new();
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
                "scope" => scope = decoded,
                "rel" => rel = decoded,
                _ => {}
            }
        }
    }
    (scope, rel)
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

/// 校验并解析相对图片路径：必须落在宿主登记的文档目录树内、以常见图片扩展名结尾。
pub fn resolve_local_image_in_dir(
    base_path: &Path,
    rel: &str,
) -> Result<(PathBuf, &'static str), String> {
    if rel.is_empty() {
        return Err("缺少图片路径".to_string());
    }
    if rel.len() > 2048 {
        return Err("路径过长".to_string());
    }
    if rel.contains('\0') {
        return Err("路径包含非法字符".to_string());
    }
    if !base_path.is_absolute() {
        return Err("图片目录必须是绝对路径".to_string());
    }
    let mut has_disk_prefix = false;
    for component in base_path.components() {
        match component {
            Component::Prefix(prefix) => match prefix.kind() {
                Prefix::Disk(_) | Prefix::VerbatimDisk(_) => has_disk_prefix = true,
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

fn read_image_limited(path: &Path) -> Result<Vec<u8>, String> {
    let file = File::open(path).map_err(|_| "无法打开图片".to_string())?;
    let meta = file.metadata().map_err(|_| "无法读取图片信息".to_string())?;
    if !meta.is_file() {
        return Err("仅支持读取图片文件".to_string());
    }
    if meta.len() > MAX_IMAGE_BYTES {
        return Err("图片超过 20 MB".to_string());
    }
    let mut bytes = Vec::with_capacity(meta.len().min(MAX_IMAGE_BYTES) as usize);
    file.take(MAX_IMAGE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "读取图片失败".to_string())?;
    if bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err("图片超过 20 MB".to_string());
    }
    Ok(bytes)
}

fn serve_local_image(
    query: Option<&str>,
    state: &LocalImageState,
) -> Response<Cow<'static, [u8]>> {
    let (scope, rel) = parse_local_image_query(query);
    let (path, mime) = match state.resolve_scope(&scope, &rel) {
        Ok(found) => found,
        Err(_) => return not_found(),
    };
    match read_image_limited(&path) {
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
    fn serves_relative_local_image_within_document_scope() {
        let dir = temp_dir("ok");
        let img_dir = dir.join("branding");
        fs::create_dir_all(&img_dir).unwrap();
        let doc = dir.join("doc.md");
        fs::write(&doc, "# doc").unwrap();
        let bytes = [0x89u8, b'P', b'N', b'G', 1, 2, 3];
        fs::write(img_dir.join("预览 图.png"), bytes).unwrap();
        fs::write(img_dir.join("vector.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>").unwrap();
        let state = LocalImageState::new();
        let scope = state.register_document(&doc);
        assert!(!scope.is_empty());
        let uri = format!(
            "http://mdreader.localhost{LOCAL_IMAGE_PATH}?scope={}&rel={}",
            enc(&scope),
            enc("branding/预览 图.png")
        );
        let res = state.serve(req(&uri));
        assert_eq!(res.status(), 200);
        assert_eq!(res.headers().get(CONTENT_TYPE).unwrap(), "image/png");
        assert!(res
            .headers()
            .get("Content-Security-Policy")
            .unwrap()
            .to_str()
            .unwrap()
            .contains("sandbox"));
        assert_eq!(res.body().as_ref(), &bytes);

        // 扩展名大小写不敏感
        fs::write(img_dir.join("UPPER.JPG"), [1u8, 2]).unwrap();
        let uri = format!(
            "http://mdreader.localhost{LOCAL_IMAGE_PATH}?scope={}&rel={}",
            enc(&scope),
            enc("branding/./UPPER.JPG")
        );
        let res = state.serve(req(&uri));
        assert_eq!(res.status(), 200);
        assert_eq!(res.headers().get(CONTENT_TYPE).unwrap(), "image/jpeg");

        // SVG 响应也带 CSP 沙箱，降低直接打开时的脚本风险
        let uri = format!(
            "http://mdreader.localhost{LOCAL_IMAGE_PATH}?scope={}&rel={}",
            enc(&scope),
            enc("branding/vector.svg")
        );
        let res = state.serve(req(&uri));
        assert_eq!(res.status(), 200);
        assert_eq!(res.headers().get(CONTENT_TYPE).unwrap(), "image/svg+xml");
        assert!(res
            .headers()
            .get("Content-Security-Policy")
            .unwrap()
            .to_str()
            .unwrap()
            .contains("sandbox"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_local_image_traversal_non_image_and_untrusted_base() {
        let root = temp_dir("reject");
        let doc_dir = root.join("doc");
        let sibling = root.join("outside");
        fs::create_dir_all(&doc_dir).unwrap();
        fs::create_dir_all(&sibling).unwrap();
        fs::write(doc_dir.join("doc.md"), "# doc").unwrap();
        fs::write(doc_dir.join("ok.png"), [1u8]).unwrap();
        fs::write(doc_dir.join("note.txt"), b"secret").unwrap();
        fs::write(sibling.join("outside.png"), [2u8]).unwrap();
        fs::write(sibling.join("outside.md"), "# outside").unwrap();
        let doc_state = LocalImageState::new();
        let doc_scope = doc_state.register_document(&doc_dir.join("doc.md"));
        let sibling_state = LocalImageState::new();
        let sibling_scope = sibling_state.register_document(&sibling.join("outside.md"));
        assert_ne!(doc_scope, sibling_scope);

        // 正常图片可读
        assert_eq!(
            doc_state
                .serve(req(&format!(
                    "http://mdreader.localhost{LOCAL_IMAGE_PATH}?scope={}&rel={}",
                    enc(&doc_scope),
                    enc("ok.png")
                )))
                .status(),
            200
        );
        // 非图片扩展名、缺失文件、越界路径均拒绝
        for rel in [
            "note.txt",
            "missing.png",
            "../outside/outside.png",
            "sub/../../outside/outside.png",
        ] {
            let uri = format!(
                "http://mdreader.localhost{LOCAL_IMAGE_PATH}?scope={}&rel={}",
                enc(&doc_scope),
                enc(rel)
            );
            assert_eq!(doc_state.serve(req(&uri)).status(), 404, "rel={rel}");
        }
        // 其他文档的 scope 不能读取本文档目录
        let uri = format!(
            "http://mdreader.localhost{LOCAL_IMAGE_PATH}?scope={}&rel={}",
            enc(&sibling_scope),
            enc("../doc/ok.png")
        );
        assert_eq!(sibling_state.serve(req(&uri)).status(), 404);

        // 客户端直接传 base 参数不再生效（即使 base 指向真实目录）
        let base = doc_dir.to_string_lossy().to_string();
        let legacy = format!(
            "http://mdreader.localhost{LOCAL_IMAGE_PATH}?base={}&rel={}",
            enc(&base),
            enc("ok.png")
        );
        assert_eq!(doc_state.serve(req(&legacy)).status(), 404);
        // 未知 scope、缺失参数、非法编码一律 404
        assert_eq!(
            doc_state
                .serve(req("http://mdreader.localhost/__local-image"))
                .status(),
            404
        );
        assert_eq!(
            doc_state
                .serve(req(&format!(
                    "http://mdreader.localhost{LOCAL_IMAGE_PATH}?scope={scope_enc}&rel=x.png",
                    scope_enc = enc("not-a-real-scope")
                )))
                .status(),
            404
        );
        assert_eq!(
            doc_state
                .serve(req("http://mdreader.localhost/__local-image?scope=%ZZ&rel=x.png"))
                .status(),
            404
        );

        // 基础目录校验：相对路径 / UNC / 非图片 / 穿越
        assert!(resolve_local_image_in_dir(Path::new("relative/dir"), "ok.png").is_err());
        assert!(resolve_local_image_in_dir(Path::new(r"\\server\share\doc"), "ok.png").is_err());
        assert!(resolve_local_image_in_dir(&doc_dir, "note.txt").is_err());
        assert!(resolve_local_image_in_dir(&doc_dir, "../outside/outside.png").is_err());
        fs::remove_dir_all(&root).unwrap();
    }
}