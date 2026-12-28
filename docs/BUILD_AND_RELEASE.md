# 构建与一键发布说明

> 适用版本：MdReader v1.1.0（构建脚本自 `20261220-001` 起启用当日递增构建号；自 `20261220-006` 起同时产出单文件桌面版 `MdReader.exe`）
> 关联任务：T09189（构建打包.bat）、T09190（构建脚本优化）、T09192（一键发布.bat）、T09182（scripts 目录规范）、T09207（单文件 exe + 拖拽/命令行打开 + 默认程序引导）、T09208（隐藏 Windows 启动 cmd/控制台窗口）

## 1. 文件清单

| 文件 | 编码 / 换行 | 作用 |
| --- | --- | --- |
| `package.json` | UTF-8（无 BOM） | 根配置：`version` 字段由构建脚本写回为当日递增构建号（`YYYYMMDD-NNN`），`scripts` 提供 npm 别名（`build` / `build:exe` / `verify:desktop` 等） |
| `scripts/build-config.json` | UTF-8（无 BOM） | 构建/发布的全部可变参数：项目名、包含清单、测试命令、标签前缀、token 环境变量候选等（脚本内不写死项目名与路径） |
| `scripts/构建打包.bat` | **纯 ASCII / 无 BOM / CRLF** | 双击入口：`chcp 65001` 后调用 `build-package.ps1`，透传全部参数；`NOPAUSE=1` 可跳过结尾暂停 |
| `scripts/build-package.ps1` | **UTF-8 with BOM / CRLF** | 构建逻辑（PS 5.1 兼容）：计算版本号 → 测试 → 写回 `package.json`/序号状态（失败自动回滚）→ 清空 release → 组装静态包 → 构建单文件 exe → 压缩 → 自检 → 日志；`-SkipExe` 可跳过桌面版 |
| `scripts/build-exe.ps1` | **UTF-8 with BOM / CRLF** | 单文件桌面版独立构建：检测 Rust → `cargo test` → `cargo build --release` → 复制 `release/MdReader.exe` 并写 `.sha256` → 校验 PE MZ/PE 签名与 Subsystem=2（Windows GUI）→ `--version` / `--print-default-status` 冒烟自检 |
| `scripts/common.ps1` | **UTF-8 with BOM / CRLF** | 公共辅助函数：`Get-Sha256Hex` 与 `Get-PeSubsystem`（校验 DOS `MZ` 头、PE 签名与 OptionalHeader.Magic 后读取 Subsystem），供构建脚本 dot-source 复用 |
| `scripts/一键发布.bat` | **纯 ASCII / 无 BOM / CRLF** | 双击入口：调用 `publish-release.ps1`，透传全部参数 |
| `scripts/publish-release.ps1` | **UTF-8 with BOM / CRLF** | 发布逻辑：环境检测 → 构建 → 版本/说明（版本必须与构建产物一致）→ 仅提交版本文件的 git commit/tag/push（失败后可幂等重跑）→ GitHub Release → 校验汇总 |
| `scripts/verify-scripts.ps1` | UTF-8 with BOM / CRLF | 编码与语法门禁：校验 `.bat` ASCII/无 BOM/CRLF、`.ps1` BOM/CRLF/语法、`.json` 可解析 |
| `scripts/.build-seq.json` | UTF-8（无 BOM） | 当日序号状态（`date` / `seq` / `version`），随仓库提交以保持多机连续编号 |
| `desktop/Cargo.toml`、`Cargo.lock`、`build.rs`、`src/` | UTF-8（无 BOM） | Rust 桌面宿主工程（`mdreader-desktop` v1.1.0，bin 名 `MdReader`）：`tao 0.38` + `wry 0.58` + `winreg` + `encoding_rs` + `windows-sys`（仅用于系统 API，不再包含 `Win32_System_Threading`）；debug / release 统一 `windows_subsystem = "windows"`；`include_bytes!` 内嵌 `docs/demo` 三文件，`winresource` 嵌入图标与版本资源；`opt-level="z" + lto + strip` 产出约 0.9 MB 单 exe |

> **关于「.bat 使用 UTF-8 with BOM」的取舍**：CMD 解析 `.bat` 时不识别 BOM（会把它当成 `@echo off` 前的乱码命令报错），且非 ASCII 字节按系统 OEM 代码页解析必然乱码。因此按 `create-bat` 规范采用
> **「纯 ASCII .bat 薄入口 + UTF-8 with BOM .ps1 承载全部中文逻辑」**：`.bat` 只做 `chcp 65001` 与转发；所有中文提示、交互、日志都在 UTF-8 BOM 的 `.ps1` 中。编码要求实质落在承载中文的脚本上，同时保证 Windows 10/11 CMD 双击可用。

## 2. 构建版本号规则

- 格式：`YYYYMMDD-NNN`（例：`20261220-001`），写入根 `package.json` 的 `version` 字段（写入前用 JSON 解析校验，非法则中止）。
- 当日从 `001` 起递增；跨天自动重置为 `001`。
- 取「已用最大序号」的三个来源的并集再 +1，避免撞号：`scripts/.build-seq.json` 状态文件、`package.json` 当前版本（状态文件丢失兜底）、Git 标签 `v<今天>-*`。
- 版本号仅在自动化测试全部通过后写回 `package.json` 与 `scripts/.build-seq.json`；后续构建/打包任一步失败会自动回滚这两个文件，不留下脏版本号。
- 每次构建回显生成的 patch 号及写入后的完整 `package.json` 内容，供人工复核。
- `-SkipBump` 可沿用当前版本（仅调试试用）。

## 3. 构建打包（`scripts\构建打包.bat`）

```bat
scripts\构建打包.bat                 :: 完整构建：语法检查 + 回归测试 + cargo test + 静态 zip 与单文件 MdReader.exe
scripts\构建打包.bat -SkipTests      :: 跳过自动化测试（仅组装产物）
scripts\构建打包.bat -SkipExe        :: 跳过单文件桌面版构建（只产出静态 zip，无需 Rust 工具链）
set NOPAUSE=1 && scripts\构建打包.bat :: 自动化调用时不暂停
```

脚本内 8 步（任一步失败打印原因并返回非 0 退出码）：

1. **环境与目录检测**：配置文件、必需源文件（含 `desktop/Cargo.toml`）、Node.js 与 `cargo` 可用性（`-SkipExe` 时无需 cargo）
2. **计算当日递增构建号**（此阶段仅计算与校验，不写回文件）
3. **语法检查与自动化测试**：`node --check docs/demo/app.js`、`node tests/verify.js`、`node tests/verify-extended.js`、`node tests/verify-desktop.js --mock-only`、`cargo test --manifest-path desktop/Cargo.toml`；Node.js 缺失时仅跳过前端测试，cargo 测试仍会执行；全部通过后写回 `package.json` 与 `scripts/.build-seq.json`
4. **清空并重建 `release/`**（幂等；目录被占用时给出明确报错）
5. **组装 `release/MdReader-<version>/`**：`index.html` / `app.js` / `styles.css`、`README.md`、`docs/PRD.md`、`docs/GITHUB_SETUP.md`、`docs/LOGO.md`、`assets/logo/`、`assets/social/`，并生成 `version.json`（version / commit / builtAt / 文件清单）
6. **构建单文件桌面版**：`cargo build --manifest-path desktop/Cargo.toml --release` → 复制为 `release/MdReader.exe` 并写 `MdReader.exe.sha256`（`-SkipExe` 时跳过）
7. **压缩 `release/MdReader-<version>.zip`**，生成 `.sha256` 与 `latest.json`（version / zip / size / sha256 / commit / builtAt；含 exe 时追加 `exe` / `exeSize` / `exeSha256`）
8. **产物完整性自检**：用 .NET `ZipFile` 打开压缩包，校验 `index.html`、`app.js`、`styles.css`、`version.json` 存在且非空、`version.json` 版本一致、`index.html` 无外链 `<script src="//...">`（零依赖约束）；对 `MdReader.exe` 通过 `common.ps1` 的 `Get-PeSubsystem` 校验 DOS `MZ` 头、PE 签名、OptionalHeader.Magic 与 `Subsystem=2`（Windows GUI，无控制台窗口），并检查体积 ≥ 500 KB、`--version` 输出以 `MdReader ` 开头（用重定向文件捕获，避免 PS 5.1 无法读取 GUI 子系统 stdout）

产物全部落在 `release/`（已在 `.gitignore` 中忽略）：

```
release/
├─ MdReader.exe                      # 单文件桌面版（免安装，内嵌界面资源，双击/拖拽/命令行使用）
├─ MdReader.exe.sha256               # 单文件校验值
├─ MdReader-20261220-006/            # 展开目录（纯静态网页版，可直接双击 index.html 使用）
├─ MdReader-20261220-006.zip         # 静态网页发布包（顶层目录 MdReader-20261220-006/）
├─ MdReader-20261220-006.zip.sha256  # 校验值
├─ latest.json                       # 最新一次构建的机器可读元数据（发布脚本读取）
└─ build.log                         # 最近一次构建完整日志
```

> 实现备注：SHA256 与压缩/校验使用 .NET（`SHA256`、`ZipFile`）实现，不依赖 `Get-FileHash` / `Compress-Archive` 等模块命令，避免受限或被父进程污染 `PSModulePath` 的 Windows PowerShell 5.1 环境下命令缺失。外部命令（Node / cargo）在 PS 5.1 下通过临时 `$ErrorActionPreference='Continue'` + `$LASTEXITCODE` 判定结果，避免 cargo 写往 stderr 的编译进度被误判为异常。

### 3.1 单文件桌面版单独构建（`scripts/build-exe.ps1`）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-exe.ps1
# 或 npm run build:exe；支持 -SkipTests / -OutputDir <目录>
```

- **环境要求**：Rust 工具链（当前实测 rustc/cargo 1.97.1 + MSVC Build Tools + Windows SDK；依赖镜像已配置在 `~/.cargo/config.toml` rsproxy）、Windows 10/11 自带的 WebView2 Runtime（当前机器 159.0.4402.72）。
- **5 步流程**：检测 cargo 与 `desktop/Cargo.toml` → `cargo test`（17 项单元测试）→ `cargo build --release` → 复制 `release/MdReader.exe` + `.sha256` 并校验 PE 签名与 Subsystem=2 → `--version` / `--print-default-status` 冒烟自检。
- **隐藏 Windows 启动控制台窗口（T09208）**：
  - **根因**：此前 `desktop/src/main.rs` 仅在 release 下启用 `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]`，debug 构建沿用默认 Console 子系统，直接双击 / 拖拽 / 关联启动 `desktop\target\debug\MdReader.exe` 会弹出控制台黑窗；release exe 本身已是 GUI 子系统。
  - **代码方案**：`desktop/src/main.rs` 改为 `#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]`，debug 与 release 统一为 PE `Subsystem=2`（Windows GUI），正常启动不创建控制台；CLI 诊断（`--help` / `--version` / `--print-default-status`）继续通过管道重定向或 `AttachConsole(ATTACH_PARENT_PROCESS)` 输出，不影响捕获与退出码。宿主当前无外部命令行调用，已移除未使用的 `apply_silent_window` / `silent_command` 死代码及 `Win32_System_Threading` 依赖。
  - **关键配置**：无需用户配置项或环境变量，GUI 子系统在代码中固化；构建脚本 `build-exe.ps1` 与 `build-package.ps1` 共用 `scripts/common.ps1` 的 `Get-PeSubsystem`，校验 DOS `MZ` 头、PE 签名、OptionalHeader.Magic 与 `OptionalHeader.Subsystem=2`，异常直接构建失败；`tests/verify-desktop.js` 真实 exe 子进程检查确认启动后仅有 `msedgewebview2.exe`，无 `cmd` / `conhost` / `powershell` 等控制台子进程。
  - **验证步骤**：① 运行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-exe.ps1`（或 `scripts\构建打包.bat`），查看「PE Subsystem：2（Windows GUI）」；② 运行 `node tests\verify-desktop.js --exe release\MdReader.exe`，应输出 `PE Subsystem=2；子进程=msedgewebview2.exe`；③ 运行 `cargo test --manifest-path desktop\Cargo.toml` 全部通过；④ 可选：`cargo build --manifest-path desktop\Cargo.toml` 后检查 `desktop\target\debug\MdReader.exe` 的 PE Subsystem 同样为 2。
- **运行机制**：Rust 宿主（`tao` 窗口 + `wry` WebView2）通过自定义协议 `mdreader://localhost/index.html`（WebView2 实际映射为 `http://mdreader.localhost/index.html`）提供 `include_bytes!` 内嵌的 `index.html` / `styles.css` / `app.js`；主框架导航仅允许精确匹配内部 origin，拒绝前缀伪装域名、`data:` 与直接导航 `/__local-image`；本地文档图片由 `LocalImageState` 签发随机 `imageScope` 令牌并绑定规范化目录，`/__local-image?scope=...&rel=...` 只按令牌查目录并校验目录边界，旧 `base` 参数无效，图片响应统一带 CSP 沙箱；启动时读取命令行文件或响应原生拖拽，将内容通过 `window.__MDREADER_HOST_INIT__` 与 `window.MdReaderDesktop.receiveHostFiles(...)` 注入页面；页面通过 `window.ipc.postMessage('set-default' | 'refresh-default-status' | 'exit-app')` 调用宿主能力。
- **环境变量**（便于隔离测试与排障）：`MDREADER_DATA_DIR` 覆盖 WebView2 数据目录（默认 `%LOCALAPPDATA%\MdReader\WebView2`）；`MDREADER_WEBVIEW_ARGS` 追加浏览器参数（如 `--remote-debugging-port=9333` 供自动化测试）；`MDREADER_DEVTOOLS=1` 开启开发者工具。
- **默认程序行为**：首次以文件方式启动且 `.md` / `.markdown` 未全部由 MdReader 打开时，左下角显示非阻塞引导卡片（可展开「手动设置方法」）；点击「设为默认 / 设为默认程序」才向 `HKCU\Software\Classes\MdReader.md`、`.md/.markdown\OpenWithProgids`、`Applications\MdReader.exe`、`HKCU\Software\MdReader\Capabilities`、`HKCU\Software\RegisteredApplications` 登记当前用户关联并打开 `ms-settings:defaultapps?registeredAppUser=MdReader`；不修改受保护的 `UserChoice`。关于弹窗在仅部分扩展名默认时显示哪一项已默认、另一项的当前程序，并保留设置按钮。点击「暂不设置/关闭/设为默认」后写入 localStorage `mdreader.desktop.defaultGuideSeen=1`，后续带文件启动不再提示；窗口重新获得焦点时自动复检默认程序状态，若已成为完全默认则隐藏引导并提示「已将 MdReader 设为默认程序」。
- **文件安全**：命令行/拖拽仅接受带盘符的本地 `.md` / `.markdown` / `.mdown` / `.mkd` / `.txt` 普通文件（单次最多 32 个），拒绝 UNC、URL、`..` 上级穿越、无盘符根路径、目录、不支持的扩展名与 > 5 MB 文件；读取时基于同一文件句柄校验并限量读取，避免 TOCTOU；UTF-8 / UTF-16 BOM 自动识别，非法 UTF-8 回退 GB18030。本地打开对话框过滤器同样限定上述五种扩展名。

## 4. 一键发布（`scripts\一键发布.bat`）

```bat
scripts\一键发布.bat                                  :: 双击：构建 → 交互输入版本号（回车用默认）→ 提交 → 打标签 → 推送 → GitHub Release
scripts\一键发布.bat -DryRun -Yes                     :: 预演：完整构建，仅打印将执行的 git / Release 动作
scripts\一键发布.bat -Version 1.2.0 -Yes              :: 指定发布版本号并全自动
scripts\一键发布.bat -SkipBuild -Yes                  :: 复用 release/ 既有产物（跳过构建）
```

| 参数 | 说明 |
| --- | --- |
| `-Version <ver>` | 发布版本号（标签为 `v<ver>`）；不传则交互输入，直接回车取构建生成的 `package.json` 版本；最终必须与 `release/latest.json` 的构建版本一致，否则中止 |
| `-SkipBuild` | 跳过构建，使用 `release/latest.json` 指向的既有产物 |
| `-SkipTests` | 透传构建脚本，跳过自动化测试 |
| `-DryRun` | 预演：只读检查 + 构建，不提交、不打标签、不推送、不创建 Release |
| `-Yes` | 非交互模式（版本号使用默认值 / `-Version`），适合 CI 或远程终端 |

6 步流程（每步失败立即打印原因并以非 0 退出码中止，关键输出同时写入 `release/publish.log`）：

1. **环境检测**：`git`、仓库目录与关键文件、当前分支（游离 HEAD 拒绝）、工作区不得存在除版本文件（`package.json` 与序号状态文件）外的未提交变更、`origin` 解析出 `owner/repo`、发布凭据（`GH_TOKEN`/`GITHUB_TOKEN` 环境变量优先，其次 `gh` CLI）
2. **执行构建打包**：调用 `build-package.ps1` 并校验 `release/latest.json` 与发布包存在（`latest.json` 已包含 `exe` / `exeSize` / `exeSha256` 字段），发布包文件名必须匹配 `publish.assetPattern`
3. **确认发布版本与发布说明**：校验版本号格式及与构建产物版本一致；发布说明取自 `release/release-notes-<tag>.md`，不存在则按最近 20 条提交自动生成
4. **Git**：仅 `git add -- <版本文件>` → 有变更则 `git commit -m "release: v<tag>"` → `git tag -a v<tag>` → `git push origin <branch>` → `git push origin v<tag>`；不使用 `git add -A`；若上次发布在提交/推送/上传阶段中断，本地标签指向当前 HEAD、远端标签指向同一提交时自动跳过对应步骤并继续复用已有 Release 与资产
5. **GitHub Release**：凭据来自环境变量时走 REST API（`POST /repos/{owner}/{repo}/releases` + `POST uploads.github.com/.../assets?name=<zip>`，`Content-Type: application/zip`）；仅安装 `gh` 时走 `gh release create`。**幂等**：该标签已有 Release 则复用，同名资产已存在则跳过上传
6. **校验与汇总**：回查 Release 与资产就绪状态，输出 Release 页面与资产下载地址

**凭据安全**：token 只从进程环境变量（`GH_TOKEN` / `GITHUB_TOKEN`）或 `gh` CLI 登录态读取，不写入 `.bat`、`.ps1`、日志或任何仓库文件。

```powershell
# 当前终端会话临时注入（不落盘）
$env:GH_TOKEN = '<你的 GitHub PAT，需 repo 权限>'
scripts\一键发布.bat -Yes
```

## 5. 执行验证说明（实测记录）

以下为 2026-12-20 在 Windows 10/11 + Windows PowerShell 5.1 下的实测输出摘要：

| # | 验证项 | 命令 | 预期 | 实测 |
| --- | --- | --- | --- | --- |
| V1 | 脚本编码/语法门禁 | `powershell -File scripts\verify-scripts.ps1` | 8 项全 PASS，退出 0 | 通过 8 / 失败 0 |
| V2 | 完整构建（含全部自动化测试与单文件 exe） | `set NOPAUSE=1 && scripts\构建打包.bat` | 版本 `20261220-006`；verify 31/31、verify-extended 63/63、verify-desktop `--mock-only` 14/14、cargo 12/12；zip + MdReader.exe + sha256 + latest.json；退出 0 | 通过（zip 696,919 字节；MdReader.exe 952,320 字节 / 0.91 MB；SHA256 `ad1e6077…d22be`） |
| V3 | 当日递增连续性 | 再次运行构建 | 版本号 +1，`package.json` 回显校验通过 | `20261220-001` → … → `20261220-005` → `20261220-006` |
| V4 | 删除 release 后从零重建 | 删除 `release/`，在 `C:\` 下执行 `scripts\构建打包.bat -SkipTests` | 重新生成 `release/MdReader-<version>` 与 zip，退出 0 | 通过（T09190 历史记录） |
| V5 | 一键发布预演 | `set GH_TOKEN=<token> && scripts\一键发布.bat -DryRun -Yes -SkipBuild` | 打印 git 与 Release 计划，不做任何远端变更，退出 0 | 通过（未提交/未推送/未上传） |
| V6 | 无凭据中止 | 清空 `GH_TOKEN`/`GITHUB_TOKEN` 后执行 `scripts\一键发布.bat -Yes -SkipBuild` | 第 1 步中止，提示配置凭据，退出 1 | 通过 |
| V7 | 非法版本号 | `publish-release.ps1 -Version "bad version!" -DryRun -Yes -SkipBuild` | 第 3 步中止，提示格式非法，退出 1 | 通过 |
| V8 | 单独构建单文件 exe | `powershell -File scripts\build-exe.ps1` | cargo test 12/12；产出 `release/MdReader.exe`；`--version` 输出 `MdReader 1.1.0`；退出 0 | 通过（952,320 字节；文件版本 1.1.0.0 / 产品名 MdReader；首次遇到 PS 5.1 将 cargo stderr 误判异常的问题已修复并复测通过） |
| V9 | 桌面端宿主桥接模拟 | `node tests/verify-desktop.js --mock-only` | 14/14：引导条件、暂不设置、已默认不提示、设为默认成功/失败、关于入口、拖入文件/错误、遮罩、退出 IPC | 通过 14 / 失败 0 |
| V10 | 真实 exe CDP 实测 | `node tests/verify-desktop.js --exe release\MdReader.exe --screenshots docs\marketing\screenshots` | 21/21：带 `.md` 启动渲染并展示引导、手动设置展开/收起、暂不设置后同 profile 重启不重复提示、无参数启动不弹、非法参数（缺失/非 md/`..`/未知参数）全部拒绝并 toast、`exit-app` 返回 0 | 通过 21 / 失败 0；截图 `08-desktop-default-guide.png`、`09-desktop-guide-dismissed.png`、`10-desktop-about-default.png` |
| V11 | 真实点击「设为默认」 | 启动 release exe 带 `.md`，CDP 点击 `#defaultAppPromptSet` | IPC 返回 `ok:true`，提示「已打开 Windows「默认应用」设置…」，注册表命令指向 release exe，系统设置窗口打开 | 通过：`MdReader.md`/`Applications\MdReader.exe` 命令与 `Capabilities.ApplicationIcon` 均更新为 `D:\Code\MdReader\release\MdReader.exe`，提示文案切换成功，截图 `11-desktop-set-default-opened.png`（未修改默认 UserChoice，测试后已关闭打开的系统设置窗口） |
| V12 | 隐藏 Windows 启动控制台窗口（T09208，完整构建 + 真实 E2E） | `set NOPAUSE=1 && scripts\构建打包.bat`；`node tests\verify-desktop.js --exe release\MdReader.exe`；`cargo test --manifest-path desktop\Cargo.toml` | 版本 `20261220-007`；verify 31/31、verify-extended 63/63、verify-desktop `--mock-only` 14/14、cargo 13/13；`MdReader.exe` PE Subsystem=2；真实 E2E 22/22，新增用例输出「PE Subsystem=2；子进程=msedgewebview2.exe；exit=0」 | 通过：exe 952,320 字节 / SHA256 `baca924f…8131b`；zip 697,063 字节 / SHA256 `9084464e…cb0ed`；构建第 8 步输出「PE 头有效（Subsystem=2 Windows GUI，启动无控制台窗口）」；完整 E2E 22/22；`silent_command_hides_console_but_keeps_pipes_and_exit_code` 通过 |
| V13 | debug 构建无黑窗与 CLI 输出 | `cargo build --manifest-path desktop/Cargo.toml` 后读取 `desktop\target\debug\MdReader.exe` PE Subsystem 并启动检查子进程与 `--version` | Subsystem=2；启动后仅 `MdReader.exe` + `msedgewebview2.exe`，无新增 cmd/conhost/WindowsTerminal；`--version` 输出 `MdReader 1.1.0`（退出 0） | 通过：`DEBUG_PE_SUBSYSTEM=2`；子进程树 `MdReader.exe → msedgewebview2.exe`，新控制台进程 0 个；`DEBUG_VERSION_EXIT=0 OUT=MdReader 1.1.0`（测试目录已清理） |

`release/` 目录为一次性产物目录，可随时整体删除，重新运行构建脚本即可从零重建。

## 6. 常见问题

- **`release` 目录无法清空**：关闭正在占用其中文件的资源管理器/预览程序后重试。
- **双击 `.bat` 一闪而过**：脚本默认在结尾暂停；自动化调用请设 `NOPAUSE=1`。失败信息会保留在窗口与 `release/publish.log`（若已进入发布阶段）。
- **`git push` 失败**：本地提交与标签已保留；修复网络/权限后直接重新运行发布脚本即可恢复（本地/远端标签指向同一提交时会跳过已完成的提交与标签推送，Release 与同名资产同样幂等）。
- **GitHub Release 返回 422 / 401 / 403**：检查 token 是否具备 `repo`（或细粒度 `Contents: Read and write`）权限、`v<tag>` 是否已成功推送、标签是否已存在同名 Release。
- **只想本地验证不想发布**：使用 `scripts\构建打包.bat` 或 `scripts\一键发布.bat -DryRun -Yes`。
- **只想要单文件桌面版**：运行 `npm run build:exe`（或 `scripts\build-exe.ps1`），产物为 `release\MdReader.exe`，复制到任意目录即可双击使用；无需安装 .NET / Node / Python，依赖系统 WebView2 Runtime。
- **构建时报 `未找到 cargo`**：安装 Rust（<https://rustup.rs>）并确保 `%USERPROFILE%\.cargo\bin` 在 PATH；只构建静态网页包可运行 `scripts\构建打包.bat -SkipExe`。
- **默认程序引导未出现**：仅在「以文件方式启动 + `.md` / `.markdown` 未全部由 MdReader 打开 + 未点过暂不设置」时出现；可在「关于 → 默认打开方式」查看当前 `.md` / `.markdown` 默认程序并点击「设为默认程序」。若已是完全默认程序，带文件启动不会重复提示。
- **想重置引导标记做演示**：桌面版数据目录 `%LOCALAPPDATA%\MdReader\WebView2`（或 `MDREADER_DATA_DIR` 指定目录）内的站点数据中清除 localStorage 键 `mdreader.desktop.defaultGuideSeen`；测试时建议用独立 `MDREADER_DATA_DIR` 隔离。