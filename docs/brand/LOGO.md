# MdReader Logo 设计规范

> 版本：v1.0 ｜ 对应任务：T09186（设计 logo 及多尺寸图标）、T09187（GitHub 社交预览图）、T09191（品牌包 JSON）
> 资产目录：`assets/logo/`（图标与矢量源）、`assets/social/`（社交预览）、`assets/brand/brand-package.json`（设计令牌）

## 1. 设计理念

MdReader 是一款**本地优先、零依赖、打开即读**的 Markdown 阅读与编辑工具。Logo 用最少的笔画讲清三件事：

| 元素 | 含义 |
| --- | --- |
| 渐变圆角方块（靛蓝 → 紫罗兰） | 应用容器：一个 HTML 文件承载完整工作台；靛蓝是阅读与专注，紫罗兰代表 Markdown 的创作属性 |
| 白色字母 **M** | Markdown / MdReader 的首字母，两笔斜线也像打开的书页 |
| 下方 **⌄** 折线箭头 | 阅读时的向下滚动、下载与「打开即读」；与顶栏品牌字标「M↓」一脉相承 |

图形不依赖任何字体或文字细节：字母 M 与折线箭头全部由**等宽描边的路径**绘制（圆头、圆角连接），核心图形独立成标，可任意缩放。

## 2. 构图与几何

- 画布：`512 × 512`（viewBox `0 0 512 512`），四周留 16px 透明边距。
- 底板：`x=16, y=16, 480 × 480`，圆角 `rx=112`（约 23.3% 边长，接近 iOS / Android 自适应图标的圆角比例）。
- 字母 M：路径 `M140 314 V160 L256 288 L372 160 V314`，描边 46，圆头圆角；水平居中，占底板宽度约 48%。
- 折线箭头：路径 `M200 352 L256 404 L312 352`，描边 32，圆头圆角；位于 M 正下方，与 M 留出约 16px 的光学间距。
- 渐变方向：左上 → 右下（`135deg`），起点 `#4f46e5`，终点 `#7c3aed`。

## 3. 色彩规范

### 3.1 主色（屏幕 / RGB / HEX）

| 名称 | 用途 | HEX | RGB | CMYK（印刷近似） |
| --- | --- | --- | --- | --- |
| Indigo 600 | 品牌主色、渐变起点、主按钮底色 | `#4f46e5` | `rgb(79, 70, 229)` | C66 M69 Y0 K10 |
| Violet 600 | 渐变终点、品牌强调色 | `#7c3aed` | `rgb(124, 58, 237)` | C48 M76 Y0 K7 |
| Indigo 700 | 主按钮悬停、浅底上的品牌文字 | `#4338ca` | `rgb(67, 56, 202)` | C67 M72 Y0 K11 |
| Indigo 50 | 品牌浅底（徽标胶囊底、选中态） | `#eef2ff` | `rgb(238, 242, 255)` | C7 M5 Y0 K0 |
| Ink 900 | 单色版底板、正文文字 | `#1f2328` | `rgb(31, 35, 40)` | C72 M60 Y50 K70（单黑印刷可用 K84） |
| White | 图形反白、品牌文字（深底） | `#ffffff` | `rgb(255, 255, 255)` | C0 M0 Y0 K0 |

> 完整令牌（含深色 / 护眼主题、字号、圆角、阴影、动效）见 `assets/brand/brand-package.json`，自检脚本 `node scripts/check-brand-package.js`（36 组对比度全部 ≥ 4.5:1，最低 5.07:1）。

### 3.2 屏显与印刷适配

- **屏幕**：使用主渐变版 `mdreader-logo.svg`，增强识别度。
- **单色打印 / 传真 / 蚀刻**：使用 `mdreader-logo-mono.svg`（Ink 900 底板 + 白色图形），或 `mdreader-logo-outline.svg`（无填充描边版，适配浅色纸张、单色丝印、水印）。
- **深色背景 / 托盘**：直接使用主渐变版或描边反白版（将描边色替换为 `#ffffff`）；禁止在深色底上使用深色单色版。

### 3.3 字体建议（字标 / 文档）

| 场景 | 字体栈 |
| --- | --- |
| 界面与字标（无衬线） | `-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif` |
| 长文阅读（可选衬线） | `"Source Han Serif SC", "Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, "Times New Roman", serif` |
| 代码 / 等宽 | `"JetBrains Mono", "SFMono-Regular", "Cascadia Code", Consolas, "Liberation Mono", Menlo, monospace` |

字标「MdReader」：粗体（700），`Md` 常规 + `Reader` 品牌色 `#4338ca`（深底用 `#b9b3ff`），字距 -1.5px；字标仅用于横版组合，不替换独立图标。

## 4. 文件清单

| 文件 | 规格 | 用途 |
| --- | --- | --- |
| `assets/logo/mdreader-logo.svg` | 512×512 矢量，透明背景 | 主 Logo（屏幕、网页、README） |
| `assets/logo/mdreader-logo-mono.svg` | 512×512 矢量 | 单色版（单色印刷、低色彩场景） |
| `assets/logo/mdreader-logo-outline.svg` | 512×512 矢量 | 描边版（浅色纸面、水印、蚀刻） |
| `assets/logo/mdreader-16.png` … `mdreader-512.png` | 16/32/48/64/128/256/512 px，透明圆角 | favicon、托盘、任务栏、桌面图标、商店素材 |
| `assets/logo/mdreader.ico` | 内嵌 16/32/48/64/128/256 六档 PNG 帧 | Windows 可执行文件、快捷方式、安装包图标 |
| `assets/social/github-social-preview.png` | 1280×640 PNG | GitHub 仓库 Social Preview / Open Graph |
| `assets/social/social-preview.html` | 1280×640 源稿 | 社交预览图分层源文件（可改文案后重新导出） |
| `assets/brand/brand-package.json` | version 1 设计令牌 | 设计系统导入（raw / semantic / component） |
| `docs/brand/logo-usage.png` | 1280×800 应用示例图 | 场景预览（多尺寸、深浅底、托盘、快捷方式） |

重新生成全部位图：`node scripts/build-icons.mjs`（零依赖，调用本机 Chrome / Edge 无头渲染）。

## 5. 最小尺寸与安全区域

- **最小使用尺寸**：屏幕 `16 × 16 px`；低于 16px 请勿使用（应改用纯色方块或省略）。印刷最小 `8 mm` 宽。
- **推荐起始尺寸**：应用图标 `256 px`，桌面图标 `48 / 64 px`，托盘 / favicon `16 / 24 / 32 px`。
- **安全区域（Clear Space）**：图标四周至少保留 `0.25 × 边长` 的空白，不得放置文字、边框或其他图形；安全区内禁止裁切。
- **16 / 32 px 小尺寸**：折线箭头与 M 笔画在小尺寸下自动视觉变细，属正常现象；不得为了「看得清」而单独加粗或删减元素。
- **圆角遮罩**：底板圆角已内建（112/512 ≈ 22%），放入圆形头像框内不会露角；若平台强制圆角裁切（如 20% 圆角），请直接使用 512px 版本，不要叠加二次圆角。

## 6. 使用场景建议

| 场景 | 推荐文件 | 说明 |
| --- | --- | --- |
| 安装包 / 安装向导封面 | `mdreader.ico`（大图用 `mdreader-256.png`） | 保持原比例居中，四周留白 ≥ 边长 25% |
| 桌面快捷方式 | `mdreader.ico`（48/64 帧） | Windows 自动按 DPI 选帧 |
| 任务栏 / 应用窗口图标 | `mdreader-64.png` / `mdreader.ico` | 与系统浅色 / 深色任务栏均可直接使用 |
| 系统托盘 | `mdreader-16.png`（高 DPI 用 `mdreader-32.png`） | 背景透明；托盘底色较深时可改用描边反白版 |
| 浏览器标签页 favicon | `mdreader-logo.svg` 或 `mdreader-32.png` | 优先 SVG，缩放不糊 |
| 网站 / 文档页眉 | `mdreader-logo.svg` + 字标「MdReader」 | 图标与字标间距 = 图标宽度的 25% |
| GitHub 仓库社交预览 | `assets/social/github-social-preview.png` | 1280×640，仓库 Settings → Social preview 上传 |
| 朋友圈 / 公众号配图 | 社交预览图 + 截图 | 见 `docs/marketing/WECHAT_MOMENTS.md` |
| 单色印刷（T 恤、贴纸、印章） | `mdreader-logo-outline.svg` | 单色描边，浅色承印物 |
| 深色背景 | 主渐变版 / 描边反白版 | 不得使用深色单色版 |

## 7. 常见错误使用示例（禁止）

1. **拉伸 / 压扁变形**：必须等比缩放（锁定宽高比），任何方向的拉伸都会破坏圆角圆弧与 M 的等宽笔画。
2. **随意改色 / 换渐变**：不得将渐变替换为彩虹色、红黄等高饱和配色，或把主色改为品牌色以外的颜色；浅底上的品牌文字只能用 `#4338ca`。
3. **叠加描边、投影或外发光**：除标准阴影（`raw.shadow`）外不得自行添加描边、浮雕、内阴影或霓虹效果。
4. **旋转、倾斜、翻转**：Logo 必须水平正放，不得旋转任意角度或镜像翻转。
5. **在低对比背景上直接摆放**：禁止在渐变底、杂色照片、中灰（亮度接近主色）背景上直接放主渐变版；深色或复杂背景请加白底卡片或使用描边反白版。
6. **过度缩小或放大**：小于 16px 会糊成一团；放大超过 512px 请使用 SVG，不要拉伸 PNG。
7. **裁切安全区 / 贴边摆放**：不得裁掉底板四周留白，不得让文字或图形压住图标边缘。
8. **擅自重绘或添加元素**：不得在 M 上加点、加笑脸、加文字角标，或替换折线箭头方向（向上箭头会改变「向下阅读 / 下载」的含义）。
9. **低质量位图冒充矢量**：大尺寸输出必须走 SVG 源文件，禁止把 64px PNG 放大到 512px 使用。
10. **透明背景上叠加在浅色底时忘加对比**：白色 M 在白色页面上不可见——必须保留渐变底板。

## 8. 应用示例

![MdReader Logo 应用示例](./logo-usage.png)

> 示例图由 `docs/brand/logo-usage.html` 模板渲染（`node scripts/build-icons.mjs` 一并生成）。