fn main() {
    println!("cargo:rerun-if-changed=Cargo.toml");
    println!("cargo:rerun-if-changed=../assets/logo/mdreader.ico");
    println!("cargo:rerun-if-changed=../docs/demo/index.html");
    println!("cargo:rerun-if-changed=../docs/demo/styles.css");
    println!("cargo:rerun-if-changed=../docs/demo/app.js");

    let version = std::env::var("CARGO_PKG_VERSION").unwrap_or_else(|_| "0.0.0".to_string());
    let file_version = if version.matches('.').count() >= 3 {
        version.clone()
    } else {
        format!("{version}.0")
    };

    #[cfg(target_os = "windows")]
    {
        let mut res = winresource::WindowsResource::new();
        res.set_icon("../assets/logo/mdreader.ico");
        res.set("ProductName", "MdReader");
        res.set("FileDescription", "MdReader · 快速、优雅、本地优先的 Markdown 阅读器");
        res.set("ProductVersion", &file_version);
        res.set("FileVersion", &file_version);
        res.set("CompanyName", "MdReader");
        res.set("LegalCopyright", "MIT License");
        if let Err(err) = res.compile() {
            // 无 rc.exe 的极简环境允许退化为无图标/无版本资源，不阻断打包
            println!("cargo:warning=winresource 编译失败，已跳过图标与版本资源：{err}");
        }
    }
}