# 版本更新与 GitHub 配置手册

本文档说明 MdReader「关于 → 版本更新」的配置方式、版本号匹配规则、凭据存储规范、失败错误处理与验收清单，适用于本地演示版（`docs/demo`）与后续基于同一逻辑的桌面封装。

## 1. 更新源配置

更新源保存在 `localStorage['mdreader.settings']` 的扩展字段中，随「阅读设置」一起持久化：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `updateRepo` | `wangnan05563/MdReader` | 更新源仓库。填写 `owner/repo` 或完整 GitHub 地址（`https://github.com/owner/repo(.git)` 均可，保存时会自动归一化为 `owner/repo`） |
| `updateApiBase` | `https://api.github.com` | GitHub API 基础地址，仅接受 `https://`。企业 GitHub Enterprise 可改为 `https://ghe.example.com/api/v3` |
| 访问令牌（可选） | 空 | 仅存 `sessionStorage['mdreader.updateToken']`，**不写入** `localStorage` |

配置入口：点击顶栏「关于」图标（或 `阅读设置 → 关于 MdReader`）→ 展开「更新源与访问令牌设置」→ 修改后失焦即保存。

- 仓库地址非法时输入框会回退为原值并给出 toast 提示；
- API 地址不是 `https://` 开头时同样回退；
- 修改更新源后会清空上一次检查结果，避免误把旧仓库的版本信息当作新仓库的结果。

## 2. 凭据获取与存储规范

**匿名请求（默认）**：不填写任何令牌，直接调用 GitHub 公开接口 `GET /repos/{owner}/{repo}/releases/latest`。限制为每 IP 每小时 60 次，个人使用足够。

**个人访问令牌（可选，仅用于提高限额）**：

1. 打开 GitHub → Settings → Developer settings → Personal access tokens。
2. 选择 Fine-grained token：仅授予目标仓库 `Contents: Read-only` 权限（或 Classic token 不勾选任何写权限）；有效期建议 ≤ 30 天。
3. 把令牌粘贴到「GitHub 访问令牌」输入框，失焦即写入 `sessionStorage`。

凭据存储红线（实现与使用均须遵守）：

- **禁止硬编码**：源码、配置文件、示例文档、构建脚本中不得出现真实令牌；
- **禁止落盘持久化**：浏览器端令牌只存 `sessionStorage`，关闭标签页即清除；不随设置同步、不写入 `localStorage`；
- **不显示不回显**：输入框为 `password` 类型，日志与界面均不打印令牌值；
- **最小权限、最短有效期**：只读、短期，用完可在 GitHub 设置中撤销；
- 公共设备上不建议填写。

## 3. 版本号与匹配逻辑

当前应用版本常量 `APP_VERSION = '1.1.0'`（`app.js` 顶部，与 `index.html` 的 `<meta name="mdreader-version">` 保持一致）。根 `package.json` 的 `version` 由构建脚本 `scripts\构建打包.bat` 写回为当日递增构建号（`YYYYMMDD-NNN`，例 `20261220-001`），用于发布包命名与 Git 标签 `v<版本>`，不参与客户端 `APP_VERSION` 比较；两种形态在 `compareVersions` 中均可正常比较。

支持两种版本形态：

| 形态 | 示例 | 典型来源 |
| --- | --- | --- |
| 语义化版本 | `1.2.0`、`v1.10.0`、`1.2.0-beta.1` | 功能版本 / Release tag |
| 日期构建号 | `20261220-001`（当天日期 + 当日序号） | 「构建打包」脚本写入 `package.json` 的构建号 |

比较规则（`MdReader.compareVersions(a, b)`，返回 `1 / 0 / -1`）：

1. 去掉前缀 `v`，按 `.`、`-`、`+`、`_` 拆分；
2. 从左到右逐段比较数字段，`1.10.0 > 1.9.0`、`20261220-002 > 20261220-001`；
3. 同一数字前缀下，一方先结束时：另一方多出的段若为数字（如 `1.1.0.1`、`1.1.0` 相对 `1.1`）视为更高；若为字母（如 `-beta`）视为预发布版，低于对应的正式版（`1.2.0-beta < 1.2.0`）；
4. 完全一致返回 `0`。

判定结果：

| 条件 | 结果状态 | 界面表现 |
| --- | --- | --- |
| `latest > current` | `update_available` | 「发现新版本 vX.Y.Z（当前 vA.B.C）· 发布于 YYYY-MM-DD」+ Release 说明 + 「下载 xxx.zip（大小）」/「查看 Release 页面」链接 |
| `latest <= current` | `up_to_date` | 「已是最新版本」+「查看 Release 页面」链接 |
| 请求失败 | 错误 | 警告图标 + 可读原因 + 「手动前往 Releases 页面」链接（始终可用） |

Release 说明（`body`）最长取 4000 字符，先经 `escapeHtml` 转义再以纯文本展示（保留换行），不解析为 HTML，避免注入。资产优先选择 `.zip` 附件，其次第一个附件；下载链接只接受 `https?://`。

## 4. 流程

```mermaid
flowchart TD
  A[点击“检查更新”] --> B[读取 settings.updateRepo / updateApiBase]
  B --> C[读取 sessionStorage 令牌（可选）]
  C --> D["GET {api}/repos/{owner}/{repo}/releases/latest<br/>Accept: application/vnd.github+json<br/>9 秒超时 (AbortController)"]
  D -->|200| E[解析 tag_name / published_at / body / assets / html_url]
  E --> F[compareVersions(latest, APP_VERSION)]
  F -->|> 0| G[发现新版本：展示说明 + 下载 / Release 链接]
  F -->|<= 0| H[已是最新版本]
  D -->|404| I[仓库未发布 Release 或仓库地址不存在]
  D -->|403 / 429| J[API 访问受限：提示限额用尽]
  D -->|其他非 2xx| K[GitHub 返回 HTTP xxx]
  D -->|超时| L[请求超时 9 秒，请检查网络后重试]
  D -->|网络错误/离线| M[无法连接 GitHub，可手动前往 Releases 页面]
  I --> N[错误态：显示原因 + “手动前往 Releases 页面”]
  J --> N
  K --> N
  L --> N
  M --> N
```

补充说明：

- 页面加载、打开「关于」时**不发起任何网络请求**（首屏零外部请求保持不变），只有显式点击「检查更新」才联网；
- 检查期间按钮不重复触发（`state.updateState.loading` 守卫），并显示旋转的加载图标；
- 关闭「关于」再打开会保留上次结果，修改更新源后结果清空。

## 5. 失败与错误处理

| 场景 | 错误码 | 界面文案 | 用户可执行动作 |
| --- | --- | --- | --- |
| 仓库没有任何 Release | `no_release`（HTTP 404） | 仓库尚未发布 Release，或仓库地址不存在 | 手动前往 Releases 页面 / 修正仓库地址 |
| 匿名限额用尽（60 次/小时） | `rate_limit`（403/429，`x-ratelimit-remaining: 0`） | GitHub API 访问受限（未认证请求每小时 60 次已用尽），请稍后重试或配置个人访问令牌 | 等待整点重置 / 填写只读令牌 / 手动下载 |
| 其他 403/429 | `rate_limit` | GitHub API 访问受限（HTTP 403） | 同上 |
| 其他 HTTP 错误 | `http_<status>` | GitHub 返回 HTTP xxx | 手动前往 Releases 页面 |
| 9 秒无响应 | `timeout` | 请求超时（9 秒），请检查网络后重试 | 重试 / 手动下载 |
| 离线、DNS 失败、跨域被拦 | `network` | 无法连接 GitHub（离线或被网络策略拦截），可手动前往 Releases 页面 | 检查网络 / 手动下载 |

所有失败均不会抛出未捕获异常，也不会阻塞主功能；「手动前往 Releases 页面」指向 `https://github.com/{owner}/{repo}/releases`，始终作为兜底出口。

## 6. 测试用例清单

自动化用例见 `tests/verify-extended.js`（通过拦截 `window.fetch` 离线模拟，不依赖外网与 GitHub 配额）：

| 编号 | 场景 | 步骤 | 预期 |
| --- | --- | --- | --- |
| U-01 | 版本比较：语义化 | `compareVersions('1.10.0','1.9.0')` | `1` |
| U-02 | 版本比较：日期构建号 | `compareVersions('20261220-002','20261220-001')` | `1`；`20261220-001` vs `20261219-999` → `1` |
| U-03 | 版本比较：预发布 | `compareVersions('1.2.0-beta','1.2.0')` | `-1` |
| U-04 | 版本比较：相等（含 `v` 前缀） | `compareVersions('v1.1.0','1.1.0')` | `0` |
| U-05 | 已是最新 | mock 返回 `tag_name: v1.1.0`，点击检查更新 | `data-state="ok"`，文案含「已是最新版本」 |
| U-06 | 发现新版本 | mock 返回 `tag_name: v1.2.0` + `body` + `assets[zip]` | `data-state="new"`，含新版本号、转义后的说明、下载链接与 Release 链接 |
| U-07 | Release 说明含 HTML | `body: <img src=x onerror=alert(1)>` | 说明区不产生 `img` 元素，原文按文本展示 |
| U-08 | 无 Release | mock 404 | `data-state="error"`，含「尚未发布 Release」与手动链接 |
| U-09 | 限流 | mock 403 + `x-ratelimit-remaining: 0` | `data-state="error"`，含「60 次已用尽」 |
| U-10 | 网络失败 | mock `Promise.reject(new TypeError('Failed to fetch'))` | `data-state="error"`，含「无法连接 GitHub」与手动链接 |
| U-11 | 超时 | mock 请求挂起不返回 | 等待超时后 `data-state="error"`，含「请求超时」 |
| U-12 | 更新源配置校验 | 填非法仓库 / 非 https API 地址 | 回退为原值并提示；合法值写入 `localStorage` 并同步关于页链接 |
| U-13 | 令牌存储 | 在令牌框输入后失焦 | 仅 `sessionStorage['mdreader.updateToken']` 有值，`localStorage` 全量快照中不出现该字符串 |
| U-14 | 打开关于不联网 | mock fetch 计数，打开/关闭关于 | 请求计数为 0；点击「检查更新」后计数为 1 |

手工验证（需外网）：

| 场景 | 操作 | 预期 |
| --- | --- | --- |
| 真实仓库限流/无 Release | 匿名点击「检查更新」 | 若仓库无 Release 或限流，出现对应错误文案与手动链接，主界面无报错 |
| 真实发布新版本 | 在 GitHub 创建 tag 高于当前版本的 Release | 点击「检查更新」展示新版本说明与附件下载链接 |
| 网络断开 | 断开网络后点击「检查更新」 | 9 秒内返回网络错误提示，不卡死 |

## 7. 操作指引领取流程图（发版后如何验证更新提示）

```mermaid
sequenceDiagram
  participant Dev as 维护者
  participant GH as GitHub Releases
  participant App as MdReader 用户
  Dev->>GH: 运行“一键发布.bat” → 打 tag vX.Y.Z 并创建 Release（附 mdreader-*.zip）
  App->>App: 打开 MdReader → 点击顶栏“关于”
  App->>GH: 点击“检查更新” → GET /releases/latest
  GH-->>App: 200 {tag_name, published_at, body, assets[]}
  App->>App: compareVersions(tag, APP_VERSION)
  App-->>Dev: 发现新版本 → 展示发布说明 → 点击“下载 mdreader-xxx.zip”
```

## 8. 相关文件

| 文件 | 作用 |
| --- | --- |
| `docs/demo/app.js` | `APP_VERSION`、`compareVersions`、`checkForUpdates`、`renderUpdateResult` 及关于弹窗交互 |
| `docs/demo/index.html` | `#aboutModal` 结构、`<meta name="mdreader-version">` |
| `docs/demo/styles.css` | `.about-*`、`.update-*` 样式（含三套主题变量） |
| `tests/verify-extended.js` | 更新检查的离线模拟用例（见第 6 节） |