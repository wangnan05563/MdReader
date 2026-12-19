# MdReader PRD 与 DEMO 全面评审

| 项目 | 内容 |
| --- | --- |
| 评审日期 | 2026-12-18 |
| 评审范围 | `docs/PRD.md`（v1.0，498 行）、`docs/demo/`（index.html 551 行 / styles.css 1434 行 / app.js 2375 行） |
| 评审方式 | 全文通读 + GitHub API 事实核查 + 无头 Chrome（Playwright）实测 31 项断言 |
| 结论 | PRD 事实层可信；DEMO 发现 **1 个 P0 阻塞缺陷** 与 4 个 P1 缺陷——**已全部按建议修复并通过 31 项回归断言**（见「修订结果」） |

---

## 0. 本次变更：目录迁移

`demo/` 已通过 `git mv` 迁移到 `docs/demo/`（保留文件历史），并同步更新了全部路径引用：

- `README.md`：快速开始、目录结构
- `docs/PRD.md`：文档信息「原型位置」、1.4 实测说明、3 章「DEMO 状态」说明、6.1 文件结构树、6.2 运行方式、6.6 静态检查命令
- `docs/demo/index.html`：语法速查示例中的 `npx serve ./demo` → `./docs/demo`

---

## 0.1 修订结果（2026-12-18 按建议修复）

修复后复跑：`node tests/verify.js` → **31 项断言全部通过**；`node --check docs/demo/app.js` 通过。

| 编号 | 修复内容 | 验证 |
| --- | --- | --- |
| D-01 P0 | `.doc-section` 改为 `flex: 0 0 auto`、`.toc-section` 改为 `flex: 1 1 0`、`.doc-list` 补 `flex: 1 1 auto; min-height: 0` | 121 项大纲下 `docList` 127px、元素可命中、可切换文档 ✅ |
| D-02 P1 | `renderInline` 新增 `restoreUrl()`：链接/图片 URL 先还原反斜杠占位符再走 `sanitizeUrl` | `\[ \]` 转义括号恢复为 `foo(bar)`；单/双反斜杠仍被拒绝 ✅ |
| D-03 P1 | 脚注引用按引用序号只给首次 `id="fnref-…"`，后续引用不再重复 id | 重复引用仅 1 个 `fnref` id ✅ |
| D-04 P1 | `init()` 断点 `innerWidth < 900` → `<= 900`，与 CSS `max-width: 900px` 对齐 | 900px 自动折叠且 `position:absolute` ✅ |
| D-05 P1 | 位置恢复条件 `saved > 0 && saved < 1` → `saved > 0` + `clamp(saved,0,1)` | 100% 位置刷新后恢复到底部 ✅ |
| D-06 P2 | `headingTransform` 兼容紧贴标题 `#标题`，不再叠出 `## #标题` | `#无空格标题` → `## 无空格标题` ✅ |
| D-07 P2 | 脚注引用匹配移到 `escapeHtml` 之前，`[^a&b]` 可正常解析 | 含 `&` 脚注 id 正常渲染 ✅ |
| D-08 P2 | `closeSearch` 不再清空输入框，关键词保留可再次唤起 | 关闭后 `value` 保留、重开恢复高亮 ✅ |
| D-09 P2 | 专注模式下点侧栏按钮只退出专注，不再强制展开侧栏 | 退出后恢复进入前的折叠状态 ✅ |
| D-10 P2 | `renderTOC` 重建前后保存/恢复 `scrollTop`，并沿用 active 高亮 | 编辑重渲染后大纲滚动位置保持（750 → 739） ✅ |
| D-11 P2 | PRD FR-3.3 注明统计对象为 Markdown 源码 | 文档修订 ✅ |
| D-12 P2 | 本地文件按 `name + size + lastModified` 匹配，同名不同内容不覆盖 | 代码修订（未单列断言） |
| D-13 P2 | 单文件上限 5 MB；读取识别 BOM，UTF-8 严格解码失败回退 GB18030 | 代码修订（未单列断言） |
| D-14 P2 | 任务列表样式同时覆盖 `ul.task-list` / `ol.task-list` | CSS 修订 |
| D-15 P2 | `fnSafe` 改为 `_<hex>_` 编码，`a-b` 与 `a.b` 不再碰撞 | 两个不同脚注 id 生成 2 个不同 href ✅ |
| D-16 P2 | `--text-muted` 调深：`#6b7280` / `#8b96a8` / `#7a6650` | 三主题对比度 4.83 / 6.32 / 4.81 ✅ |
| D-17 P2 | 新增 `themeAuto` 标记与 `matchMedia` 监听；首屏脚本同步遵循；手动选主题后不再跟随 | 跟随系统深色、手动切换后停止跟随 ✅ |
| PRD 修订 | 5.4 字号（1.95/1.44/0.92）、5.3 `--text-muted` 色值、FR-1.1 扁平列表表述、1.2.3 补 #591 评论数、6.6 改为可复现脚本、修订记录 v1.1 | 全部落地 ✅ |
| 回归固化 | 新增 `tests/verify.js`（零依赖，CDP 驱动本机 Chrome 无头，31 项断言） | 全部通过 ✅ |

---

## 1. PRD 事实核查：全部通过

### 1.1 竞品 issue 证据（抽查 10 条，编号 / 标题 / 评论数 / open 状态全部吻合）

| Issue | PRD 声明 | GitHub API 实测 | 结果 |
| --- | --- | --- | --- |
| marktext #2189 | 48 评论，打开文档即被修改 | 48，open，"Document is modified when opened/Markdown formatting" | ✅ |
| marktext #2259 | 32 评论，粘贴 URL 被自动改成完整链接 | 32，open，"pasting URL always generates full link syntax" | ✅ |
| marktext #375 | 63 评论，插件生态诉求 | 63，open，"What do you want to do with plugins?" | ✅ |
| Zettlr #4626 | 24 评论，外部修改文件后应用无反应 | 24，open，"Zettlr does nothing when file is modified by another app" | ✅ |
| Joplin #4672 | 50 评论，暗色模式未生效 | 50，open，"Dark mode not respected by 'Sort notes by'" | ✅ |
| Joplin #4715 | 49 评论，有序列表数字被裁切 | 49，open，"ordered list digits cut off" | ✅ |
| Joplin #591 | 多实例 / 多窗口诉求 | open，"run multiple instances of Joplin"（77 评论） | ✅ |
| StackEdit #323 | 34 评论，桌面版诉求 | 34，open，"Any plan to release a desktop edition?" | ✅ |
| StackEdit #254 | 23 评论，Vim 模式诉求 | 23，open，"Vim / Emacs Keybindings" | ✅ |
| StackEdit #122 | 36 评论，自带云存储诉求 | 36，open，"Provide owncloud backend?" | ✅ |

### 1.2 仓库元数据（抽查 3 个）

| 仓库 | PRD | 实测 | 说明 |
| --- | --- | --- | --- |
| marktext/marktext | 65,050 / 4,830 | 65,052 / 4,832 | 采集时点差异，可接受 |
| laurent22/joplin | 57,678 / 6,558 | 57,680 / 6,558 | 同上 |
| Zettlr/Zettlr | 14,040 / 883 | 14,040 / 883 | 完全一致 |

**结论**：PRD 竞品章节的数据可信度很高，未发现编造或夸大。

---

## 2. DEMO 实测结果

环境：Playwright + 系统 Chrome，1440×900，`file://` 打开。脚本见 `tmp/review.js`、`tmp/probe2.js`（已被 `.gitignore` 忽略）。

**通过项（21）**：首屏 0 控制台错误、0 外部网络请求；原始 HTML 转义；`javascript:` / 控制字符混淆拒绝；单反斜杠 URL 拒绝；`data:image` 图片允许；远程图片 `referrerpolicy="no-referrer"`；粗斜体嵌套；表格 `\|` 转义与行内代码含 `|`；4 篇内置示例；性能样例 121 项大纲；搜索命中高亮与关闭后清除；示例草稿自动保存；非法主题纠正；越界数值 clamp 到边界；899px 侧栏自动折叠；`node --check` 语法通过。

**失败项（9）**：见下方缺陷清单。

---

## 3. 缺陷清单

### 🔴 P0 — 阻塞级

#### D-01 长文档下侧栏「文档」列表塌陷，文档切换完全不可用

- **复现**：打开内置「性能样例：大型文档」（121 项大纲）
- **实测**：`.doc-section` 高度 43px、`#docList` 高度 **0px**；文档项被大纲区 `.side-head` 遮挡，`document.elementFromPoint()` 命中 `side-head`，真实点击无效
- **对照**：welcome（6 项大纲）、syntax（10 项）、longform（8 项）均正常（`docList` 127px）——**只有大纲足够长时才触发**
- **根因**：`.sidebar` 为 column flex，`.doc-section { flex: 0 1 auto; max-height: 44% }` 与 `.toc-section { flex: 1 1 auto }` 按各自基准尺寸比例收缩；TOC 内容越长，文档区被压得越扁。`.doc-list` 因 `overflow-y: auto` 使 `min-height: auto` 归零，最终塌陷为 0
- **影响**：PRD FR-1.3「点击即切换」在长文档下失效；PRD 6.6 声称的回归覆盖未包含此场景
- **修复方向**：`.doc-section { flex: 0 0 auto }`（不参与收缩），`.toc-section { flex: 1 1 0; min-height: 0 }`

### 🟠 P1 — 重要

#### D-02 链接 URL 内的反斜杠转义会破坏 URL（占位符泄漏）

- `[a](https://e.com/foo\(bar\))` → `href="https://e.com/foo0bar1"`
- `[x](\\evil.com)` → `href="0evil.com"`
- **根因**：`renderInline` 第 2 步把 `\(`/`\\` 替换为 `\u0000N\u0000` 占位符，第 4 步链接正则把占位符当作 URL 的一部分，`sanitizeUrl()` 又把 `\u0000` 当控制字符剔除，只剩索引数字
- **安全评估**：产物是相对路径链接，**不构成 XSS**；PRD NFR-5「拒绝反斜杠混淆」在单反斜杠场景下成立
- **修复方向**：链接/图片 URL 应在反斜杠转义之前提取，或在 `sanitizeUrl` 前先还原占位符

#### D-03 同一脚注多次引用产生重复 DOM id

- `a[^1] b[^1]` → 生成两个 `id="fnref-1"`；文末 `↩` 只能跳回第一处
- **修复方向**：仅首个引用带 `id`，其余引用改用 `class` 或 `fnref-1-2` 形式

#### D-04 900px 断点 JS 与 CSS 不一致

- CSS `@media (max-width: 900px)` 已把侧栏改为浮层，但 `init()` 用 `window.innerWidth < 900`
- **实测**：900px 时 `sidebar-collapsed=false` 且 `position:absolute` → 侧栏浮在正文上遮挡内容
- 与 PRD NFR-13 / US-14「≤900px 自动折叠」不符
- **修复方向**：改为 `<= 900`

#### D-05 阅读进度 100% 无法恢复

- `activateDoc()` 中 `if (saved > 0 && saved < 1)`，滚到底（ratio = 1）时刷新后回到顶部
- **修复方向**：改为 `saved > 0`，并对 1 做 clamp

### 🟡 P2 — 体验与健壮性

| 编号 | 问题 | 说明 |
| --- | --- | --- |
| D-06 | 工具栏标题按钮对无空格标题重复加 `#` | `#无空格标题` 点 H2 → `## #无空格标题`；`headingTransform` 的正则要求 `#` 后必须有空格 |
| D-07 | 含需转义字符的脚注 id 无法解析 | `[^a&b]` 失效：`escapeHtml` 早于脚注引用匹配，`&` 已变成 `&amp;` |
| D-08 | 关闭搜索会清空关键词 | `closeSearch` 执行 `searchInput.value = ''`，导致 `openSearch` 中 `if (els.searchInput.value)` 成为死代码 |
| D-09 | 专注模式下点侧栏按钮会强制展开侧栏 | `toggleSidebar` 走 `setSidebarCollapsed(false)`，与 Esc / F 退出时「恢复原折叠状态」行为不一致 |
| D-10 | 编辑时大纲滚动位置被重置 | `renderTOC()` 每次重建 DOM，长文档编辑时 TOC 视口跳动 |
| D-11 | 字数统计口径未在 PRD 说明 | `analyzeText` 统计的是 **Markdown 源码**（含 URL、代码块、标记符号），不是渲染后正文，长文档会明显虚高 |
| D-12 | 本地文件按文件名去重 | `handleFiles` 用 `d.name === file.name` 匹配，不同目录下同名文件会互相覆盖 |
| D-13 | 未限制文件大小、未处理非 UTF-8 编码 | `file.text()` 固定按 UTF-8，GBK 文本会乱码；超大文件会直接卡死渲染 |
| D-14 | `ol.task-list` 无样式 | CSS 只覆盖 `ul.task-list`，解析器对有序任务列表同样输出 `class="task-list"` |
| D-15 | `fnSafe()` 会产生 id 碰撞 | `a-b` 与 `a.b` 都映射为 `a_b` |
| D-16 | 弱提示文字对比度不足 | light `#858d99`、sepia `#948068` 对背景低于 4.5:1（PRD NFR-10 只承诺正文，弱提示未达标） |
| D-17 | 未监听 `prefers-color-scheme` 变化 | 系统主题切换后不跟随，仅首屏与「恢复默认」时读取一次 |

---

## 4. PRD 与实现不一致 / 待修订

| 位置 | 问题 |
| --- | --- |
| PRD 5.4 | 字号与 CSS 实际值有偏差：H1 写 1.9em（CSS 1.95em）、H2 写 1.42em（CSS 1.44em）、段间距写 0.9em（CSS 0.92em） |
| PRD FR-1.1 | 「依次加入侧栏『本地』分组」与实现不符——侧栏是带徽标的扁平列表，没有分组结构 |
| PRD 1.2.3 | 证据表对 Joplin #591（77 评论，全表最高）未标注评论数，与其他行体例不一致 |
| PRD 6.6 | 声称「17 组回归用例全部通过」，但**仓库内没有可复现的测试脚本**；`.gitignore` 还忽略了 `review-*/`、`*.review.js`、`screenshots/` |
| PRD NFR-11 | 「app.js 14 个注释分区」与实际一致，但文件头部的模块清单只列到第 12 节（缺 13 事件绑定、14 初始化） |
| PRD 3.1 FR-1.1 | 声明支持 `.md/.markdown/.mdown/.mkd/.txt`，实现额外接受任意 `text/*`（如 `.csv`、`.log`），口径比 PRD 宽 |

---

## 5. 建议修复顺序

1. **D-01（P0）**——长文档下无法切换文档，属于阻塞级，必须先修
2. **D-02 / D-03 / D-04 / D-05（P1）**——URL 转义、脚注 id、断点、进度恢复
3. **PRD 修订**——5.4 字号、FR-1.1 分组表述、6.6 验证结论改为可复现脚本
4. **P2 体验项**——按使用频率排序：D-13（编码/大小）、D-11（字数口径）、D-08、D-09、D-10

---

## 6. 复核方法

```bash
# 语法检查
node --check docs/demo/app.js

# 回归验证（零依赖，需要本机 Chrome / Edge）
node tests/verify.js
CHROME_PATH="/path/to/chrome" node tests/verify.js
```

> 早期用于评审的一次性探针（`tmp/review.js`、`tmp/probe2.js`）已被 `tests/verify.js` 取代，`tmp/` 不入库。
