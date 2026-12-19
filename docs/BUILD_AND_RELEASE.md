# 构建与一键发布说明

> 适用版本：MdReader v1.1.0（构建脚本自 `20261220-001` 起启用当日递增构建号）
> 关联任务：T09189（构建打包.bat）、T09190（构建脚本优化）、T09192（一键发布.bat）、T09182（scripts 目录规范）

## 1. 文件清单

| 文件 | 编码 / 换行 | 作用 |
| --- | --- | --- |
| `package.json` | UTF-8（无 BOM） | 根配置：`version` 字段由构建脚本写回为当日递增构建号（`YYYYMMDD-NNN`），`scripts` 提供 npm 别名 |
| `scripts/build-config.json` | UTF-8（无 BOM） | 构建/发布的全部可变参数：项目名、包含清单、测试命令、标签前缀、token 环境变量候选等（脚本内不写死项目名与路径） |
| `scripts/构建打包.bat` | **纯 ASCII / 无 BOM / CRLF** | 双击入口：`chcp 65001` 后调用 `build-package.ps1`，透传全部参数；`NOPAUSE=1` 可跳过结尾暂停 |
| `scripts/build-package.ps1` | **UTF-8 with BOM / CRLF** | 构建逻辑（PS 5.1 兼容）：版本号生成 → 测试 → 清空 release → 组装 → 压缩 → 自检 → 日志 |
| `scripts/一键发布.bat` | **纯 ASCII / 无 BOM / CRLF** | 双击入口：调用 `publish-release.ps1`，透传全部参数 |
| `scripts/publish-release.ps1` | **UTF-8 with BOM / CRLF** | 发布逻辑：环境检测 → 构建 → 版本/说明 → git commit/tag/push → GitHub Release → 校验汇总 |
| `scripts/verify-scripts.ps1` | UTF-8 with BOM / CRLF | 编码与语法门禁：校验 `.bat` ASCII/无 BOM/CRLF、`.ps1` BOM/CRLF/语法、`.json` 可解析 |
| `scripts/.build-seq.json` | UTF-8（无 BOM） | 当日序号状态（`date` / `seq` / `version`），随仓库提交以保持多机连续编号 |

> **关于「.bat 使用 UTF-8 with BOM」的取舍**：CMD 解析 `.bat` 时不识别 BOM（会把它当成 `@echo off` 前的乱码命令报错），且非 ASCII 字节按系统 OEM 代码页解析必然乱码。因此按 `create-bat` 规范采用
> **「纯 ASCII .bat 薄入口 + UTF-8 with BOM .ps1 承载全部中文逻辑」**：`.bat` 只做 `chcp 65001` 与转发；所有中文提示、交互、日志都在 UTF-8 BOM 的 `.ps1` 中。编码要求实质落在承载中文的脚本上，同时保证 Windows 10/11 CMD 双击可用。

## 2. 构建版本号规则

- 格式：`YYYYMMDD-NNN`（例：`20261220-001`），写入根 `package.json` 的 `version` 字段（写入前用 JSON 解析校验，非法则中止）。
- 当日从 `001` 起递增；跨天自动重置为 `001`。
- 取「已用最大序号」的三个来源的并集再 +1，避免撞号：`scripts/.build-seq.json` 状态文件、`package.json` 当前版本（状态文件丢失兜底）、Git 标签 `v<今天>-*`。
- 每次构建回显生成的 patch 号及写入后的完整 `package.json` 内容，供人工复核。
- `-SkipBump` 可沿用当前版本（仅调试试用）。

## 3. 构建打包（`scripts\构建打包.bat`）

```bat
scripts\构建打包.bat                 :: 完整构建：语法检查 + 两套回归测试 + 打包
scripts\构建打包.bat -SkipTests      :: 跳过自动化测试（仅组装产物）
set NOPAUSE=1 && scripts\构建打包.bat :: 自动化调用时不暂停
```

脚本内 7 步（任一步失败打印原因并返回非 0 退出码）：

1. **环境与目录检测**：配置文件、必需源文件、Node.js 可用性
2. **生成当日递增构建号并写回 `package.json`**，更新 `scripts/.build-seq.json`
3. **语法检查与自动化测试**：`node --check docs/demo/app.js`、`node tests/verify.js`、`node tests/verify-extended.js`
4. **清空并重建 `release/`**（幂等；目录被占用时给出明确报错）
5. **组装 `release/MdReader-<version>/`**：`index.html` / `app.js` / `styles.css`、`README.md`、`docs/PRD.md`、`docs/GITHUB_SETUP.md`、`docs/LOGO.md`、`assets/logo/`、`assets/social/`，并生成 `version.json`（version / commit / builtAt / 文件清单）
6. **压缩 `release/MdReader-<version>.zip`**，生成 `.sha256` 与 `latest.json`（version / zip / size / sha256 / commit / builtAt）
7. **产物完整性自检**：用 .NET `ZipFile` 打开压缩包，校验 `index.html`、`app.js`、`styles.css`、`version.json` 存在且非空、`version.json` 版本一致、`index.html` 无外链 `<script src="//...">`（零依赖约束）

产物全部落在 `release/`（已在 `.gitignore` 中忽略）：

```
release/
├─ MdReader-20261220-001/            # 展开目录（可直接双击 index.html 使用）
├─ MdReader-20261220-001.zip         # 发布包（顶层目录 MdReader-20261220-001/）
├─ MdReader-20261220-001.zip.sha256  # 校验值
├─ latest.json                       # 最新一次构建的机器可读元数据（发布脚本读取）
└─ build.log                         # 最近一次构建完整日志
```

> 实现备注：SHA256 与压缩/校验使用 .NET（`SHA256`、`ZipFile`）实现，不依赖 `Get-FileHash` / `Compress-Archive` 等模块命令，避免受限或被父进程污染 `PSModulePath` 的 Windows PowerShell 5.1 环境下命令缺失。

## 4. 一键发布（`scripts\一键发布.bat`）

```bat
scripts\一键发布.bat                                  :: 双击：构建 → 交互输入版本号（回车用默认）→ 提交 → 打标签 → 推送 → GitHub Release
scripts\一键发布.bat -DryRun -Yes                     :: 预演：完整构建，仅打印将执行的 git / Release 动作
scripts\一键发布.bat -Version 1.2.0 -Yes              :: 指定发布版本号并全自动
scripts\一键发布.bat -SkipBuild -Yes                  :: 复用 release/ 既有产物（跳过构建）
```

| 参数 | 说明 |
| --- | --- |
| `-Version <ver>` | 发布版本号（标签为 `v<ver>`）；不传则交互输入，直接回车取构建生成的 `package.json` 版本 |
| `-SkipBuild` | 跳过构建，使用 `release/latest.json` 指向的既有产物 |
| `-SkipTests` | 透传构建脚本，跳过自动化测试 |
| `-DryRun` | 预演：只读检查 + 构建，不提交、不打标签、不推送、不创建 Release |
| `-Yes` | 非交互模式（版本号使用默认值 / `-Version`），适合 CI 或远程终端 |

6 步流程（每步失败立即打印原因并以非 0 退出码中止，关键输出同时写入 `release/publish.log`）：

1. **环境检测**：`git`、仓库目录与关键文件、当前分支（游离 HEAD 拒绝）、`origin` 解析出 `owner/repo`、发布凭据（`GH_TOKEN`/`GITHUB_TOKEN` 环境变量优先，其次 `gh` CLI）
2. **执行构建打包**：调用 `build-package.ps1` 并校验 `release/latest.json` 与发布包存在
3. **确认发布版本与发布说明**：校验版本号格式；发布说明取自 `release/release-notes-<tag>.md`，不存在则按最近 20 条提交自动生成
4. **Git**：`git add -A` → 有变更则 `git commit -m "release: v<tag>"` → `git tag -a v<tag>`（已存在则中止）→ `git push origin <branch>` → `git push origin v<tag>`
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
| V1 | 脚本编码/语法门禁 | `powershell -File scripts\verify-scripts.ps1` | 7 项全 PASS，退出 0 | 通过 7 / 失败 0 |
| V2 | 完整构建（含两套回归） | `set NOPAUSE=1 && scripts\构建打包.bat` | 版本 `20261220-002`；verify 31/31、verify-extended 63/63；zip + sha256 + latest.json；退出 0 | 通过（zip 687,456 字节） |
| V3 | 当日递增连续性 | 再次运行构建 | 版本号 +1，`package.json` 回显校验通过 | `20261220-002` → `20261220-003` → `20261220-004` |
| V4 | 删除 release 后从零重建 | 删除 `release/`，在 `C:\` 下执行 `scripts\构建打包.bat -SkipTests` | 重新生成 `release/MdReader-20261220-003` 与 zip，退出 0 | 通过 |
| V5 | 一键发布预演 | `set GH_TOKEN=<token> && scripts\一键发布.bat -DryRun -Yes -SkipBuild` | 打印 git 与 Release 计划，不做任何远端变更，退出 0 | 通过（未提交/未推送/未上传） |
| V6 | 无凭据中止 | 清空 `GH_TOKEN`/`GITHUB_TOKEN` 后执行 `scripts\一键发布.bat -Yes -SkipBuild` | 第 1 步中止，提示配置凭据，退出 1 | 通过 |
| V7 | 非法版本号 | `publish-release.ps1 -Version "bad version!" -DryRun -Yes -SkipBuild` | 第 3 步中止，提示格式非法，退出 1 | 通过 |

`release/` 目录为一次性产物目录，可随时整体删除，重新运行构建脚本即可从零重建。

## 6. 常见问题

- **`release` 目录无法清空**：关闭正在占用其中文件的资源管理器/预览程序后重试。
- **双击 `.bat` 一闪而过**：脚本默认在结尾暂停；自动化调用请设 `NOPAUSE=1`。失败信息会保留在窗口与 `release/publish.log`（若已进入发布阶段）。
- **`git push` 失败**：本地提交与标签已保留；修复网络/权限后执行 `git push origin <branch>` 与 `git push origin v<tag>` 补推，或 `git tag -d v<tag>` 后重跑发布脚本。
- **GitHub Release 返回 422 / 401 / 403**：检查 token 是否具备 `repo`（或细粒度 `Contents: Read and write`）权限、`v<tag>` 是否已成功推送、标签是否已存在同名 Release。
- **只想本地验证不想发布**：使用 `scripts\构建打包.bat` 或 `scripts\一键发布.bat -DryRun -Yes`。