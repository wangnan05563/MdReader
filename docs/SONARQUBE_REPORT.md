# MdReader SonarQube 代码质量扫描与修复报告

- 扫描日期：2026-12-20
- 项目：MdReader（`sqa_fe4b774b40e19eca12e0f46a2f2f771f2d1a23bd`），版本 `1.1.0`，源码目录 `docs/demo`、`scripts`，测试目录 `tests`
- 工具：SonarQube 26.1.0（`http://localhost:9000`）+ SonarScanner 8.0.1.6346（Windows x64，JDK 25）
- 扫描配置：`sonar-project.properties`（`sonar.javascript.globals=chrome,WebSocket,fetch,process,Buffer,__dirname,require,module`、`javascript.environments=browser,node`、`coverage.exclusions=**`、`exclusions=docs/demo/index.html.tmp,**/*.min.js`）
- 结论：**开放问题 52 → 0，质量门禁 OK，三类评级均为 A（1.0）**；48 条修复闭环、4 条设计取舍（WONTFIX）、2 条规则误报（FALSE-POSITIVE），安全热点 2 → 0（1 条代码消除、1 条审阅为 SAFE）

## 1. 修复前后指标对比

| 指标 | 修复前（基线） | 修复后（复扫） | 变化 |
| --- | ---: | ---: | --- |
| 开放 issue（violations） | 52 | **0** | -52 |
| Blocker / Critical / Major / Minor | 0 / 3 / 25 / 24 | 0 / 0 / 0 / 0 | 清零 |
| Bugs | 1 | 0 | -1 |
| Code Smells | 51 | 0 | -51 |
| Vulnerabilities | 0 | 0 | 0 |
| Security Hotspots（待审） | 2 | **0**（1 条 REPLACED 消除 + 1 条 REVIEWED/SAFE） | -2 |
| 可靠性评级 reliability_rating | 4.0（D） | **1.0（A）** | 提升 |
| 可维护性评级 sqale_rating | 1.0（A） | 1.0（A） | — |
| 安全性评级 security_rating | 1.0（A） | 1.0（A） | — |
| 技术债 sqale_index（分钟） | 526 | **0** | -526 |
| 认知复杂度 cognitive_complexity | 105 | 97 | -8 |
| 圈复杂度 complexity | 133 | 135 | +2 |
| 重复行密度 duplicated_lines_density | 0.4% | 0.4% | — |
| 代码行 ncloc | 2468 | 2511 | +43（重构/无障碍结构） |
| Quality Gate | — | **OK** | — |

修复后全量 issue 处置分布：`FIXED=48`、`WONTFIX=4`、`FALSE-POSITIVE=2`（累计 54 条历史记录，含重构过程中短暂出现并立即消除的 1 条 `javascript:S2681`）。

## 2. 修复记录摘要（按规则）

### 2.1 严重（Critical，3 → 0）

| 规则 | 位置（修复前） | 问题 | 修复方式 |
| --- | --- | --- | --- |
| `javascript:S2871` | `scripts/check-brand-package.js:23` | `Array.sort()` 未传比较器 | 改为 `sort((a, b) => a.localeCompare(b))` |
| `javascript:S3776` | `scripts/check-brand-package.js:42` | `walk` 认知复杂度 21 > 15 | 拆分为 `getPath` / `checkRefTarget` / `countAndCheckRefs` / `walkRefs`，消除深层嵌套 IIFE |
| `javascript:S2004` | `scripts/build-icons.js:114` | `once()` 内函数嵌套超过 4 层 | 提取 `addListener` / `removeListener` / `once` 为 `launch()` 内独立函数，事件分发改为 `for...of` |

### 2.2 主要（Major，25 → 0，其中 20 条代码修复 + 5 条误报/取舍）

| 规则 | 数量 | 位置 | 修复方式 |
| --- | ---: | --- | --- |
| `javascript:S6582` | 5 | `check-brand-package.js`、`build-icons` | `a && a.b` 改为可选链 `a?.b` |
| `javascript:S7785` | 1 | `scripts/build-icons.js` | 重命名 `scripts/build-icons.js` → `scripts/build-icons.mjs`（ESM），顶层 `try { await ... } catch` 使用 top-level await；同步更新 `README.md`、`docs/brand/LOGO.md` 引用 |
| `css:S4666` | 4 | `docs/demo/styles.css` | 合并 4 组重复选择器（`.editor-toolbar` / `.tool-btn` / `.tool-sep` / `.menu-item`）到首次定义，删除后段覆盖块；补充 `fieldset` 重置（`.mode-switch`、`.seg-options` `margin/padding/border/min-inline-size`）与 `ul.doc-list` 的 `margin/list-style` |
| `Web:S3358` | 1 | `docs/demo/index.html` 首屏主题脚本 | 嵌套三元拆为 `fallback` 变量与单层三元 |
| `Web:S7761` | 1 | 同上 | `setAttribute('data-theme', ...)` → `root.dataset.theme = ...` |
| `Web:S6819` | 11 → 6 保留（4 处置 + 2 误报另计见 §3） | `index.html` | 7 条真实修复：`role="group"` 模式切换 → `<fieldset>`；`role="list"` 文档列表 → `<ul>`（`app.js` 行元素改为 `<li>` 并移除 `role=listitem`）；关闭行为选项 `role="group"` → `<fieldset aria-labelledby>`；3 个快捷键分组 `role="group"` → `<section aria-labelledby>`；托盘 `role="region"` → `<section aria-label>` |
| `Web:S6821` | 1 | `index.html:123` `role="toolbar"` | **FALSE-POSITIVE**：`toolbar` 为 WAI-ARIA 1.2 合法非抽象角色，ARIA in HTML 允许用于 `div`，属规则误报（已附评论并流转） |
| `Web:S6845` | 1 | `index.html:150` 分屏拖拽条 `tabindex="0"` | **FALSE-POSITIVE**：带 `aria-valuenow` 的 `role="separator"` 为可聚焦交互控件（window splitter），`tabindex=0` 为规范要求 |

### 2.3 次要（Minor，24 → 0）

| 规则 | 数量 | 修复方式 |
| --- | ---: | --- |
| `javascript:S7772` | 6 | `require('fs'/'path'/'child_process'/'os')` → `node:` 前缀（`build-icons.mjs` 同步改为 `import ... from 'node:*'` + `fileURLToPath` 计算 `__dirname`） |
| `javascript:S2486` | 5 | 空 `catch` 全部处理：首屏脚本 catch 时回退系统配色；`build-icons` 轮询 catch 记录 `lastPollError` 并拼入最终错误；`close()` 清理错误收集并在 `MDREADER_DEBUG` 下告警 |
| `javascript:S7781` | 5 | `.replace(/re/g, ...)` / `.replace(/\\/g, '/')` → `replaceAll(...)` |
| `javascript:S6594` | 3 | `str.match(re)` → `RE.exec(str)`（提升为常量正则 `DEVTOOLS_WS`、`REF_SINGLE`、`RESOLVE_REF`） |
| `javascript:S6653` | 1 | `Object.prototype.hasOwnProperty.call(o, k)` → `Object.hasOwn(o, k)` |
| `javascript:S7773` | 1 | `parseInt` → `Number.parseInt` |
| `Web:S7764` | 2 | `window.matchMedia` → `globalThis.matchMedia` |
| `Web:S7765` | 1 | `['light','dark','sepia'].indexOf(theme) === -1` → `!['light','dark','sepia'].includes(theme)` |

### 2.4 安全热点（2 → 0）

| 规则 | 位置 | 处置 |
| --- | --- | --- |
| `javascript:S5852`（MEDIUM，正则回溯） | `scripts/build-icons.js:75` `wsUrl.replace(/^ws:\/\/([^/]+).*$/, 'http://$1')` | **代码消除**：改为 `wsUrl.startsWith('ws://') ? wsUrl.slice(5) : wsUrl` 取 `split('/')[0]` 拼 `host:port`，不再使用正则 |
| `javascript:S5332`（LOW，http 协议） | 重构后 `scripts/build-icons.mjs:78` | **REVIEWED / SAFE**：仅用于连接本机 Chrome/Edge 无头模式 `--remote-debugging-port=0` 给出的 `ws://127.0.0.1:port` 回环调试端口（转 `http://127.0.0.1:port`），不访问外网、不进入发布产物，不适用 https |

### 2.5 保留不改的 4 条（WONTFIX，均附设计说明评论）

| 规则 | 位置 | 结论与理由 |
| --- | --- | --- |
| `Web:S6819` | `docs/demo/index.html` `#paneResizer`（`role="separator"`） | 分屏拖拽条需可聚焦（`tabindex=0`）并用方向键调整宽度（`aria-valuenow/min/max`），属于 WAI-ARIA APG Window Splitter 模式；`<hr>` 无法承载值变化与键盘交互。`tests/verify-extended.js` D38 断言其 `role=separator` |
| `Web:S6819` | `index.html` `#settingsPanel`（`role="dialog"`） | 设置抽屉由自定义弹层管理器驱动（`aria-hidden` + `inert`、焦点陷阱、Esc/遮罩关闭，D29 测试覆盖）；改为原生 `<dialog>` 需 `showModal()` 并改变层叠、动画与 `file://` 演示行为，风险大于收益 |
| `Web:S6819` | `index.html` 快捷键弹窗 `.modal-card`（`role="dialog"`） | 复用统一自定义 modal 管理器（`hidden` 切换 + `inert` + 焦点陷阱，D31/D32 测试覆盖） |
| `Web:S6819` | `index.html` 关于弹窗 `.modal-card`（`role="dialog"`） | 同上（关于与版本更新弹窗，D43+ 测试覆盖） |

## 3. 关键改动文件

- `scripts/check-brand-package.js`：引用校验拆分、可选链、`Object.hasOwn`、`node:` 前缀、`exec`/`replaceAll`、`Number.parseInt`
- `scripts/build-icons.mjs`（原 `scripts/build-icons.js`，已删除旧文件）：ESM + top-level await、CDP 事件监听重构、可选链、`node:` 前缀、`replaceAll`、空 catch 处理、移除回溯风险正则
- `docs/demo/index.html`：首屏主题脚本重写（保持「脚本先于 styles.css」与 `localStorage.getItem('mdreader.settings')` 字面量，D27 测试通过）；4 处语义化标签替换（`fieldset`×2、`ul`、`section`×4）
- `docs/demo/app.js`：`renderDocList()` 行元素 `div[role=listitem]` → `li`
- `docs/demo/styles.css`：合并 4 组重复选择器；为 `fieldset`/`ul` 增加样式重置；工具栏紧凑按钮样式并入首段定义
- `README.md`、`docs/brand/LOGO.md`：脚本名引用更新为 `scripts/build-icons.mjs`
- `.gitignore`：新增 `.scannerwork/`；`screenshots/` 改为 `/screenshots/`（避免忽略 `docs/marketing/screenshots/`）
- `tests/perf/`：新增 JMeter 性能测试脚本（见 `docs/PERFORMANCE_TEST_REPORT.md`）

## 4. 复扫与验证

复扫命令（Windows PowerShell，仓库根目录）：

```powershell
$env:SONAR_TOKEN = '<个人令牌>'; $env:SONAR_HOST_URL = 'http://localhost:9000'
& 'D:\Tools\sonar\sonar-scanner-8.0.1.6346-windows-x64\bin\sonar-scanner.bat'
```

- 复扫结果：`/api/issues/search?...&resolved=false` → `total=0`；`/api/measures/component` → `violations=0, bugs=0, code_smells=0, vulnerabilities=0, sqale_index=0, reliability_rating=1.0, sqale_rating=1.0, security_rating=1.0, security_hotspots=0, alert_status=OK`
- 语法检查：`node --check docs/demo/app.js`、`node --check scripts/check-brand-package.js`、`node --check scripts/build-icons.mjs` 全部通过
- 品牌包自检：`node scripts/check-brand-package.js` → 122 处引用全部可解析、36 组对比度最低 5.07:1、自检通过
- 脚本门禁：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\verify-scripts.ps1` → 7/7 通过
- 全量测试：`node tests/verify.js` **31/31 通过**；`node tests/verify-extended.js` **63/63 通过**（合计 94/94；含 D27 首屏主题白名单、D29 设置抽屉、D38 可访问性、D40 多断点布局等）
- 生产构建：`cmd /c scripts\构建打包.bat` 内置执行上述两套测试后成功，产物 `release\MdReader-20261220-005.zip`（690,968 字节，SHA256 `8c0dd6dccab64657e3ce8a2bb894f494b104738ae091481c24759597ac7f8859`），zip 自检 21 个条目、`index.html/app.js/styles.css/version.json` 均存在且版本一致

## 5. 备注

- SonarQube 个人令牌通过 `POST /api/user_tokens/generate` 临时生成，仅保存于本次会话临时文件，任务结束后已删除，未写入仓库或日志
- `sonar-project.properties` 随仓库提交；`.scannerwork/` 已加入 `.gitignore`