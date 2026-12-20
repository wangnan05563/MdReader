//! 内嵌前端资源：把 docs/demo 的 index.html / styles.css / app.js 编译进单个 exe，
//! 通过自定义协议 `mdreader://localhost/*` 提供，无需携带任何外部文件。

use std::borrow::Cow;

use wry::http::{header::CONTENT_TYPE, Response};

pub const INDEX_HTML: &[u8] = include_bytes!("../../docs/demo/index.html");
pub const STYLES_CSS: &[u8] = include_bytes!("../../docs/demo/styles.css");
pub const APP_JS: &[u8] = include_bytes!("../../docs/demo/app.js");

fn response(content: &'static [u8], mime: &str) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .header(CONTENT_TYPE, mime)
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Cow::Borrowed(content))
        .expect("static response build should not fail")
}

pub fn serve(request: wry::http::Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    match request.uri().path() {
        "/" | "/index.html" => response(INDEX_HTML, "text/html; charset=utf-8"),
        "/styles.css" => response(STYLES_CSS, "text/css; charset=utf-8"),
        "/app.js" => response(APP_JS, "text/javascript; charset=utf-8"),
        _ => Response::builder()
            .status(404)
            .header(CONTENT_TYPE, "text/plain; charset=utf-8")
            .body(Cow::Borrowed(b"Not Found" as &'static [u8]))
            .expect("404 response build should not fail"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(path: &str) -> wry::http::Request<Vec<u8>> {
        wry::http::Request::builder()
            .uri(path)
            .body(Vec::new())
            .unwrap()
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
}