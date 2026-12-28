# MdReader

![项目预览](assets/social/github-social-preview.png)

本地优先、零依赖、打开即读的快速 Markdown 阅读器。Windows 用户可直接使用免安装单文件 **`MdReader.exe`**（支持拖拽、命令行与默认程序引导）；也保留纯静态网页版，直接双击 `docs/demo/index.html` 即可使用，无需安装、无需构建，应用自身无需联网。

**当前版本**：应用版本 `v1.1.0`（`docs/demo/app.js` 的 `APP_VERSION` 与 `index.html` 的 `<meta name="mdreader-version">`）｜最新构建号见根目录 `package.json` 的 `version`（`YYYYMMDD-NNN`，由构建脚本自动写回）｜仓库：<https://github.com/wangnan05563/MdReader>

## 特性

- **快**：纯原生 HTML / CSS / JavaScript，无任何第三方库，应用自身不发起外部请求；自研 Markdown 解析器与轻量语法高亮。
- **净**：阅读优先的三栏布局（顶栏 / 侧栏 / 正文 / 状态栏），侧栏、搜索条、设置抽屉按需出现；小屏（≤640px）自动隐藏品牌、专注模式与快捷键等次要顶栏入口，≤360px 隐藏顶栏「打开」按钮（仍可用侧栏「打开」/ `Ctrl+O` / 拖拽），320px 宽度下顶栏可见控件无重叠。
- **美**：浅色 / 深色 / 护眼暖纸三套主题；字号、行宽、行高、无衬线/衬线字体可调并持久化；界面图标统一采用 [Lucide](https://lucide.dev/) 开源 SVG 图标（52 个，内联渲染，零网络请求），关键按钮带 140ms 延迟的悬浮提示（`data-tooltip="名称|用途"`）。
- **安**：文档只在本机处理；示例文档草稿、设置与阅读进度仅存于浏览器 localStorage，本地文件仅在内存读取、不写草稿、不写回磁盘；原始 HTML 一律转义，链接协议白名单（拒绝 `javascript:`、`//host`、反斜杠与控制字符混淆），导出 HTML 不含脚本。
- **单文件桌面版**：`MdReader.exe`（约 0.9 MB，免安装）内嵌 `docs/demo` 全部界面资源，基于 Rust（tao / wry）+ 系统 WebView2 运行；支持双击、拖拽或命令行传入 `.md` / `.markdown` / `.mdown` / `.mkd` / `.txt` 自动加载并渲染（单文件 ≤ 5 MB，单次最多 32 个文件，UTF-8 / UTF-16 / GB18030 自动解码，拒绝 UNC、`..` 穿越与不支持的扩展名）；首次以文件方式启动且 MdReader 未同时成为 `.md` / `.markdown` 的默认程序时展示非阻塞引导卡片，可一键注册并打开 Windows「默认应用」设置，点击「暂不设置」后不再重复提示，完全默认时也不提示；关于弹窗内可随时查看状态并重新设置。debug / release 构建统一使用 Windows GUI 子系统，双击、拖拽或文件关联启动均不会弹出 cmd 控制台黑窗。**本地图片与徽章**：支持 `[![alt](图片)](链接)` 链接包裹图片；桌面端打开本地文档时由宿主签发随机图片作用域令牌（`imageScope`），本地图片按当前文档所在目录解析并改写为 `/__local-image?scope=<令牌>&rel=<相对路径>`（宿主只认令牌，不信任请求中的 `base` 参数；仅限文档目录及子目录、常见图片格式、单张 ≤ 20 MB，拒绝 `..` 穿越；SVG 响应附带 CSP 沙箱，且该端点禁止主框架直接导航），支持 Windows 反斜杠相对路径与文件名中的 `%23` / `%3F`，顶栏/侧栏「打开」使用系统原生文件对话框（支持多选）以获取路径。
- **够用的编辑**：阅读 / 分屏 / 编辑三种模式，60ms 防抖实时预览、滚动同步、16 个工具栏动作、一键整理格式、文内搜索、导出 Markdown / 独立 HTML / 打印。
- **关于与版本更新**：顶栏「关于」弹窗展示版本、仓库链接与 Lucide 致谢；「检查更新」读取 GitHub Releases（更新源与 API 地址可配置），逐段比较语义化版本与日期构建号（`20261220-002 > 20261220-001`），9 秒超时，404 / 限流 / 超时 / 网络错误均有可读提示；可选访问令牌只存 `sessionStorage`。详见 [docs/GITHUB_SETUP.md](docs/GITHUB_SETUP.md)。
- **完整的关闭交互**：点击关闭按钮弹出三选一（关闭窗口 / 最小化到托盘 / 退出应用），支持 Esc 关闭与焦点陷阱；最小化后进入底部托盘浮窗，退出后展示可重新进入的已关闭屏。
- **可访问**：完整键盘操作、弹层焦点约束与归还、键盘可调分屏分隔条，支持 `prefers-reduced-motion`。

## 技术栈

- 运行时：Windows 单文件桌面版为 Rust（`tao` + `wry`，使用系统 WebView2 Runtime）宿主，内嵌静态界面资源；网页版为原生 HTML5 + CSS（自定义属性 / Flex / Grid）+ ES2020 JavaScript，**零第三方依赖、零构建步骤**
- 图标：Lucide 开源 SVG 图标（内联 `ICONS` 表，无运行时依赖）
- 测试：Node.js 18+ 内置 `fetch` / `WebSocket` 驱动本机 Chrome / Edge（CDP 无头）与真实 `MdReader.exe`（CDP 远程调试），无需 `npm install`；桌面端另有 Rust 单元测试（`cargo test`）
- 构建与发布：Windows 批处理入口 + PowerShell 5.1 兼容脚本（`scripts/`），产物统一输出到 `release/`
- 文档与设计：PRD、评审报告、品牌规范、GitHub 更新配置手册

## 快速开始

1. **Windows 桌面版**：下载或构建 `MdReader.exe` 后双击运行；也可把 `.md` / `.markdown` / `.mdown` / `.mkd` / `.txt` 文件拖到窗口或 exe 图标上，或执行 `MdReader.exe 文档.md`（支持一次传入多个文件，最多 32 个）。首次带文件启动且未设为默认程序时，左下角会出现非阻塞引导，可按提示设为默认或点「暂不设置」。
2. **网页版**：用现代浏览器（目标支持 Chrome / Edge / Firefox / Safari，当前已在 Chrome 实测）打开 `docs/demo/index.html`（或下载 [Releases](https://github.com/wangnan05563/MdReader/releases) 中的发布包解压后双击 `index.html`）。
3. 点击顶栏「打开」或把本地 `.md` / `.markdown` / `.mdown` / `.mkd` / `.txt` 文件拖进窗口（桌面版同样支持这五种扩展名，并支持命令行传入；Ctrl+O 在桌面版走原生打开对话框）。
4. 左侧切换内置示例文档或已打开文件，右侧阅读；按 `?` 查看全部快捷键。
5. 点击顶栏「关于」可查看版本、默认打开方式并检查 GitHub 更新。

## 目录结构

```text
docs/
  PRD.md               产品需求文档（竞品调研、功能/非功能需求、UI/UX 规范、原型说明）
  REVIEW.md            全面评审报告（事实核查、缺陷清单与修复状态）
  GITHUB_SETUP.md      版本更新检查与 GitHub 配置手册（更新源、令牌规范、版本比较规则）
  BUILD_AND_RELEASE.md 构建与一键发布说明（版本号规则、脚本参数、验证记录）
  brand/
    LOGO.md            Logo 设计规范与使用场景
    logo-usage.png/html Logo 使用示意图
  marketing/
    WECHAT_MOMENTS.md  微信朋友圈宣传文案（图文并茂，含下载地址）
  demo/
    index.html         界面结构、内联 SVG 图标、3 个内嵌示例文档、首屏主题脚本
    styles.css         设计 Token（三主题）、布局、Markdown 排版、高亮、响应式、打印样式
    app.js             解析器、代码高亮、格式整理、状态管理、交互与快捷键、更新检查
desktop/                Rust 单文件桌面宿主（Cargo.toml / build.rs / src/main.rs / files.rs / system.rs / assets.rs）
assets/
  logo/                Logo 矢量源（标准版/单色版/描边版）、16–512 多尺寸 PNG、mdreader.ico
  social/              GitHub 社交预览图 github-social-preview.png（1280×640）与源文件
  brand/               brand-package.json（品牌设计令牌）
scripts/
  构建打包.bat          构建入口：生成当日递增构建号 → 测试 → 组装 release/ → 构建单文件 exe → 压缩 → 自检
  build-package.ps1     构建逻辑（UTF-8 BOM，PowerShell 5.1 兼容；-SkipExe 可跳过桌面版）
  build-exe.ps1         单文件 MdReader.exe 构建脚本：Rust 单元测试 → cargo release → release/MdReader.exe + .sha256 → PE GUI 子系统校验 → 冒烟自检
  一键发布.bat          发布入口：构建 → commit/tag/push → GitHub Release（上传 release/ 发布包）
  publish-release.ps1   发布逻辑（凭据仅从 GH_TOKEN/GITHUB_TOKEN 环境变量或 gh CLI 读取）
  build-config.json     构建与发布的可变参数（项目名、包含清单、测试命令、桌面版构建配置、标签前缀等）
  verify-scripts.ps1    脚本编码/语法门禁（.bat 纯 ASCII、.ps1 UTF-8 BOM、.json 可解析）
  .build-seq.json       当日递增构建号状态（随仓库提交，保证编号连续不撞号）
  build-icons.mjs      Lucide 图标资源生成脚本
  check-brand-package.js 品牌包自检（对比度 36 组全部 ≥ 4.5:1）
tests/
  verify.js             基线回归验证脚本（31 项断言）
  verify-extended.js    扩展验证脚本（63 项断言，覆盖图标、关于与更新、关闭交互与全部 PRD 功能点）
  verify-desktop.js     桌面端验证脚本（14 项宿主桥接模拟 + 8 项真实 exe CDP 实测，可加 --screenshots 输出界面截图）
package.json            项目元数据与 npm 脚本别名；version 由构建脚本写回为当日构建号
release/                构建产物输出目录（gitignore，可整体删除后由脚本重建）
```

## 内置示例

- 欢迎使用 MdReader
- 为什么「本地优先」的写作工具正在回归（长文阅读样例）
- Markdown 语法速查
- 性能样例：大型文档（程序生成 120 节，约 4.2 万字符，用于观察长文档渲染）

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+O` | 打开本地文件 |
| `Ctrl+S` | 导出 Markdown |
| `Ctrl+E` | 阅读 ↔ 分屏切换 |
| `Ctrl+F` / `/` | 文内搜索 |
| `F` | 专注模式 |
| `?` | 快捷键面板 |
| `Ctrl+\` | 折叠 / 展开侧栏 |
| `Alt+1` / `Alt+2` / `Alt+3` | 阅读 / 分屏 / 编辑 |
| `Esc` | 关闭弹层 / 搜索 / 退出专注 |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+K` | 编辑区内：加粗 / 斜体 / 链接 |

## 版本号说明

- **应用语义版本**：`1.1.0`，位于 `docs/demo/app.js` 的 `APP_VERSION` 与 `docs/demo/index.html` 的 `<meta name="mdreader-version" content="1.1.0">`。
- **构建号（patch）**：`YYYYMMDD-NNN`（例 `20261220-001`），由 `scripts\构建打包.bat` 在每次构建前生成并写回根 `package.json` 的 `version`：同日从 `001` 递增、跨天重置，状态记录在 `scripts/.build-seq.json`，并参考 Git 标签 `v<日期>-*` 防撞号。
- **发布标签**：`v<发布版本号>`，默认取构建生成的 `package.json` 版本，可在一键发布时手动输入覆盖。

## 验证

```bash
node tests/verify.js                      # 基线回归：本机 Chrome / Edge 无头执行 31 项断言
node tests/verify-extended.js             # 扩展验证：63 项断言（图标、提示、关于、更新、关闭交互、PRD 全功能）
node tests/verify-desktop.js              # 桌面端验证：14 项宿主桥接模拟 + 真实 exe E2E（含 PE GUI 子系统 / 无控制台子进程检查；自动查找 release/MdReader.exe，找不到则仅跑模拟层）
node tests/verify-desktop.js --exe release/MdReader.exe --screenshots docs/marketing/screenshots   # 指定 exe 并输出实测截图
cargo test --manifest-path desktop/Cargo.toml   # Rust 单元测试（路径安全、文本解码、默认程序检测、静默子进程等 13 项）
CHROME_PATH="/path/to/chrome" node tests/verify.js      # 指定浏览器路径
npm run check:scripts                     # 脚本编码/语法门禁（需 Windows PowerShell）
npm run check:brand                       # 品牌包对比度与令牌自检
```

验证脚本只依赖 Node 18+ 内置的 `fetch` / `WebSocket`，无需安装任何依赖；当前结果 **基线 31/31 + 扩展 63/63 + Rust 单元 13/13 + 桌面端 22/22 全部通过**。

## 构建与发布

```bat
scripts\构建打包.bat                 :: 生成当日递增构建号 → 语法检查/回归测试 + cargo test → 组装静态包 + 构建 MdReader.exe → 压缩 → 自检
scripts\构建打包.bat -SkipExe        :: 仅输出纯静态 zip 发布包（无需 Rust 工具链）
npm run build:exe                    :: 仅构建单文件桌面版 release/MdReader.exe（Rust 单元测试 + cargo release + 冒烟自检）
scripts\一键发布.bat -DryRun -Yes    :: 预演：完整构建但不提交、不推送、不创建 GitHub Release
scripts\一键发布.bat                 :: 构建 → commit → tag → push → 创建 GitHub Release 并上传发布包
```

完整构建产物统一输出到 `release/`：`MdReader.exe`（单文件桌面版）与 `.sha256`、`MdReader-<version>.zip`（纯静态网页归档）与 `.sha256`、`latest.json`（含 `exe` / `exeSize` / `exeSha256`）、展开目录与 `build.log`。构建单文件 exe 需要 Rust 工具链（`cargo`）与 MSVC Build Tools，运行需要系统自带或已安装的 WebView2 Runtime（Windows 11 默认自带）。发布凭据只从环境变量 `GH_TOKEN` / `GITHUB_TOKEN`（或已登录的 `gh` CLI）读取，不写入任何文件。详细参数、流程与验证记录见 [docs/BUILD_AND_RELEASE.md](docs/BUILD_AND_RELEASE.md)。

## 品牌资产

- Logo 规范：[docs/brand/LOGO.md](docs/brand/LOGO.md)（设计理念、几何构图、色彩规范、文件清单、使用场景与禁用示例）
- 资产文件：`assets/logo/mdreader-logo.svg`（标准渐变版）、`mdreader-logo-mono.svg`、`mdreader-logo-outline.svg`、`mdreader-{16,32,48,64,128,256,512}.png`、`mdreader.ico`；社交预览 `assets/social/github-social-preview.png`；品牌令牌 `assets/brand/brand-package.json`

![MdReader Logo 使用示意](docs/brand/logo-usage.png)

## 隐私说明

- 不注册、不上传、无统计脚本；应用自身不发起网络请求。例外：Markdown 中若包含远程图片，浏览器会按需加载（已加 `referrerpolicy="no-referrer"`）；点击外链由浏览器打开；手动点击「检查更新」时会请求所配置的 GitHub API。
- 本地文件仅在当前页面内存中读取与展示，不写草稿、不写回磁盘，刷新后需重新打开；单个文件上限 5 MB，非 UTF-8 文本按 GB18030 回退解码。
- 示例文档的编辑草稿（含清空后的空草稿）、用户设置、阅读进度保存在本机 localStorage（键名前缀 `mdreader.`），可在浏览器站点数据中清除；更新检查令牌仅存 `sessionStorage['mdreader.updateToken']`，关闭标签页即清除。
- 桌面版 `MdReader.exe` 的网页数据保存在 `%LOCALAPPDATA%\MdReader\WebView2`（可用环境变量 `MDREADER_DATA_DIR` 覆盖，便于隔离测试）；默认程序引导的已读标记也在其中。只有用户点击「设为默认 / 设为默认程序」时才会向 `HKEY_CURRENT_USER\Software\Classes` 与 `HKCU\Software\MdReader\Capabilities` 写入当前用户的关联登记并打开系统「默认应用」设置，不会修改 `.md` / `.markdown` 的 `UserChoice` 或未经确认抢占默认程序。

## 浏览器支持

依赖 CSS 自定义属性、Flex/Grid 布局与 ES2020 语法，目标支持近两年版本的 Chrome、Edge、Firefox、Safari；可直接以 `file://` 打开。当前自动化实测在 Chrome 无头模式完成（覆盖 320–1440px 五个断点），其余浏览器尚未实机验证（见 PRD 6.6）。

## 贡献指南

1. 先搜 Issue 再提 Issue：缺陷请附复现步骤、浏览器版本与截图；功能建议请说明使用场景。
2. Fork 后从 `main` 建分支开发，保持**零外部依赖、零构建步骤**：不引入第三方库、不新增外部网络请求（更新检查与 Markdown 远程图片除外）。
3. 修改 `docs/demo/` 后先执行 `node --check docs/demo/app.js`，再跑通 `node tests/verify.js` 与 `node tests/verify-extended.js`（全部通过）；调整脚本时执行 `scripts\verify-scripts.ps1`（`.bat` 纯 ASCII 无 BOM，`.ps1` 为 UTF-8 with BOM）。
4. 行为或界面变化需同步更新 `docs/PRD.md` / `docs/` 下对应文档与测试断言。
5. 提交信息建议使用 `feat:` / `fix:` / `docs:` / `test:` / `chore:` 前缀；PR 描述写清改动点、影响的 PRD 编号与验证结果。

## 文档

- 产品需求文档：[docs/PRD.md](docs/PRD.md)
- 评审报告：[docs/REVIEW.md](docs/REVIEW.md)
- 版本更新与 GitHub 配置：[docs/GITHUB_SETUP.md](docs/GITHUB_SETUP.md)
- 构建与一键发布：[docs/BUILD_AND_RELEASE.md](docs/BUILD_AND_RELEASE.md)
- SonarQube 代码质量报告：[docs/SONARQUBE_REPORT.md](docs/SONARQUBE_REPORT.md)
- JMeter 性能测试报告：[docs/PERFORMANCE_TEST_REPORT.md](docs/PERFORMANCE_TEST_REPORT.md)
- Logo 设计规范：[docs/brand/LOGO.md](docs/brand/LOGO.md)
- 朋友圈宣传文案：[docs/marketing/WECHAT_MOMENTS.md](docs/marketing/WECHAT_MOMENTS.md)
- 项目仓库：<https://github.com/wangnan05563/MdReader>

## 许可证

MIT（见 `package.json` 的 `license` 字段）。