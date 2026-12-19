# MdReader

本地优先、零依赖、打开即读的快速 Markdown 阅读器。直接双击 `docs/demo/index.html` 即可使用，无需安装、无需构建，应用自身无需联网。

## 特性

- **快**：纯原生 HTML / CSS / JavaScript，无任何第三方库，应用自身不发起外部请求；自研 Markdown 解析器与轻量语法高亮。
- **净**：阅读优先的三栏布局（顶栏 / 侧栏 / 正文 / 状态栏），侧栏、搜索条、设置抽屉按需出现；小屏（≤640px）会自动隐藏品牌、专注模式与快捷键等次要顶栏入口。
- **美**：浅色 / 深色 / 护眼暖纸三套主题；字号、行宽、行高、无衬线/衬线字体可调并持久化。
- **安**：文档只在本机处理；示例文档草稿、设置与阅读进度仅存于浏览器 localStorage，本地文件仅在内存读取、不写草稿、不写回磁盘；原始 HTML 一律转义，链接协议白名单（拒绝 `javascript:`、`//host`、反斜杠与控制字符混淆），导出 HTML 不含脚本。
- **够用的编辑**：阅读 / 分屏 / 编辑三种模式，60ms 防抖实时预览、滚动同步、16 个工具栏动作、一键整理格式、文内搜索、导出 Markdown / 独立 HTML / 打印。
- **可访问**：完整键盘操作、弹层焦点约束与归还、键盘可调分屏分隔条，支持 `prefers-reduced-motion`。

## 快速开始

1. 用现代浏览器（目标支持 Chrome / Edge / Firefox / Safari，当前已在 Chrome 实测）打开 `docs/demo/index.html`。
2. 点击顶栏「打开」或把本地 `.md` / `.markdown` / `.mdown` / `.mkd` / `.txt` 文件拖进窗口。
3. 左侧切换内置示例文档或已打开文件，右侧阅读；按 `?` 查看全部快捷键。

## 目录结构

```text
docs/
  PRD.md       产品需求文档（竞品调研、功能/非功能需求、UI/UX 规范、原型说明）
  REVIEW.md    全面评审报告（事实核查、缺陷清单与修复状态）
  demo/
    index.html   界面结构、内联 SVG 图标、3 个内嵌示例文档、首屏主题脚本
    styles.css   设计 Token（三主题）、布局、Markdown 排版、高亮、响应式、打印样式
    app.js       解析器、代码高亮、格式整理、状态管理、交互与快捷键
tests/
  verify.js    回归验证脚本（零依赖，无头浏览器执行 31 项断言）
.gitignore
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

## 隐私说明

- 不注册、不上传、无统计脚本；应用自身不发起网络请求。例外：Markdown 中若包含远程图片，浏览器会按需加载（已加 `referrerpolicy="no-referrer"`）；点击外链由浏览器打开。
- 本地文件仅在当前页面内存中读取与展示，不写草稿、不写回磁盘，刷新后需重新打开；单个文件上限 5 MB，非 UTF-8 文本按 GB18030 回退解码。
- 示例文档的编辑草稿（含清空后的空草稿）、用户设置、阅读进度保存在本机 localStorage（键名前缀 `mdreader.`），可在浏览器站点数据中清除。

## 浏览器支持

依赖 CSS 自定义属性、Flex/Grid 布局与 ES2020 语法，目标支持近两年版本的 Chrome、Edge、Firefox、Safari；可直接以 `file://` 打开。当前仅在 Chrome 无头模式完成自动化实测，其余浏览器尚未实机验证（见 PRD 6.6）。

## 验证

```bash
node tests/verify.js                      # 用本机 Chrome / Edge 无头执行 31 项断言
CHROME_PATH="/path/to/chrome" node tests/verify.js   # 指定浏览器
```

脚本只依赖 Node 18+ 内置的 `fetch` / `WebSocket`，无需安装任何依赖。

## 文档

- 产品需求文档：[docs/PRD.md](docs/PRD.md)
- 评审报告：[docs/REVIEW.md](docs/REVIEW.md)