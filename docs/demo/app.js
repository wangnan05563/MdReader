/* ==========================================================================
 * MdReader · 交互逻辑（原生 JavaScript，零依赖，零构建）
 *
 * 模块划分：
 *   1. 通用工具 / 图标    2. 语法高亮        3. Markdown 解析器
 *   4. 示例文档           5. 应用状态        6. 渲染管线（预览 / 大纲 / 统计）
 *   7. 文档管理           8. 编辑器与格式化  9. 文内搜索
 *   10. 设置与主题        11. 导出            12. 视图模式 / 弹层
 *   13. 窗口关闭交互      14. 关于与版本更新  15. 悬浮提示
 *   16. 事件绑定          17. 初始化
 *
 * 图标：Lucide（https://lucide.dev，ISC License）开源图标库，内联 SVG 零请求
 * ========================================================================== */
(function () {
  'use strict';

  /* ======================================================================
   * 1. 通用工具
   * ==================================================================== */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const escapeHtml = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
  const escapeAttr = escapeHtml;

  const APP_VERSION = (document.querySelector('meta[name="mdreader-version"]') || {}).content || '1.1.0';
  const DEFAULT_UPDATE_REPO = 'wangnan05563/MdReader';
  const DEFAULT_UPDATE_API = 'https://api.github.com';
  const UPDATE_TIMEOUT = 9000;

  const SETTINGS_KEY = 'mdreader.settings';
  const LAST_DOC_KEY = 'mdreader.lastDoc';
  const DRAFT_PREFIX = 'mdreader.draft.';
  const POS_PREFIX = 'mdreader.pos.';
  const WINDOW_CONFIG_KEY = 'mdreader.windowConfig';
  const UPDATE_TOKEN_KEY = 'mdreader.updateToken';
  const DEFAULT_GUIDE_SEEN_KEY = 'mdreader.desktop.defaultGuideSeen';

  /* ---------- 开源图标库 Lucide（ISC License）内联路径表 ---------- */
  const ICONS = {
    panelLeft: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/> <path d="M9 3v18"/></svg>',
    folderOpen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21 21-4.34-4.34"/> <circle cx="11" cy="11" r="8"/></svg>',
    scan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h2"/> <path d="M17 3h2a2 2 0 0 1 2 2v2"/> <path d="M21 17v2a2 2 0 0 1-2 2h-2"/> <path d="M7 21H5a2 2 0 0 1-2-2v-2"/></svg>',
    sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/> <path d="M12 2v2"/> <path d="M12 20v2"/> <path d="m4.93 4.93 1.41 1.41"/> <path d="m17.66 17.66 1.41 1.41"/> <path d="M2 12h2"/> <path d="M20 12h2"/> <path d="m6.34 17.66-1.41 1.41"/> <path d="m19.07 4.93-1.41 1.41"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/></svg>',
    slidersHorizontal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 5H3"/> <path d="M12 19H3"/> <path d="M14 3v4"/> <path d="M16 17v4"/> <path d="M21 12h-9"/> <path d="M21 19h-5"/> <path d="M21 5h-7"/> <path d="M8 10v4"/> <path d="M8 12H3"/></svg>',
    circleQuestionMark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/> <path d="M9 9.5a3 2.5 0 0 1 6 0c0 2-2 2-3 3.5"/> <path d="M12 17h.01"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/> <path d="M12 16v-4"/> <path d="M12 8h.01"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/> <path d="m6 6 12 12"/></svg>',
    chevronUp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>',
    chevronDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
    heading1: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h8"/> <path d="M4 18V6"/> <path d="M12 18V6"/> <path d="m17 12 3-2v8"/></svg>',
    heading2: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h8"/> <path d="M4 18V6"/> <path d="M12 18V6"/> <path d="M21 18h-4c0-4 4-3 4-6 0-1.5-2-2.5-4-1"/></svg>',
    heading3: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h8"/> <path d="M4 18V6"/> <path d="M12 18V6"/> <path d="M17.5 10.5c1.7-1 3.5 0 3.5 1.5a2 2 0 0 1-2 2"/> <path d="M17 17.5c2 1.5 4 .3 4-1.5a2 2 0 0 0-2-2"/></svg>',
    bold: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8"/></svg>',
    italic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" x2="10" y1="4" y2="4"/> <line x1="14" x2="5" y1="20" y2="20"/> <line x1="15" x2="9" y1="4" y2="20"/></svg>',
    strikethrough: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4H9a3 3 0 0 0-2.83 4"/> <path d="M14 12a4 4 0 0 1 0 8H6"/> <line x1="4" x2="20" y1="12" y2="12"/></svg>',
    code: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 18 6-6-6-6"/> <path d="m8 6-6 6 6 6"/></svg>',
    textQuote: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 5H3"/> <path d="M21 12H8"/> <path d="M21 19H8"/> <path d="M3 12v7"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h.01"/> <path d="M3 12h.01"/> <path d="M3 19h.01"/> <path d="M8 5h13"/> <path d="M8 12h13"/> <path d="M8 19h13"/></svg>',
    listOrdered: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5h10"/> <path d="M11 12h10"/> <path d="M11 19h10"/> <path d="M4 4h1v5"/> <path d="M4 9h2"/> <path d="M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02"/></svg>',
    listChecks: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 5h8"/> <path d="M13 12h8"/> <path d="M13 19h8"/> <path d="m3 17 2 2 4-4"/> <path d="m3 7 2 2 4-4"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m11 6 1.5-1.5a5 5 0 0 1 8.415 3.51A5 5 0 0 1 19.5 11.5L18 13"/> <path d="m13 18-1.5 1.5a5 5 0 0 1-8.415-3.51A5 5 0 0 1 4.5 12.5L6 11"/> <path d="m9 15 6-6"/></svg>',
    squareCode: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10 9-3 3 3 3"/> <path d="m14 15 3-3-3-3"/> <rect x="3" y="3" width="18" height="18" rx="2"/></svg>',
    table: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18"/> <rect width="18" height="18" x="3" y="3" rx="2"/> <path d="M3 9h18"/> <path d="M3 15h18"/></svg>',
    minus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
    wandSparkles: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72"/> <path d="m14 7 3 3"/> <path d="M5 6v4"/> <path d="M19 14v4"/> <path d="M10 2v2"/> <path d="M7 8H3"/> <path d="M21 16h-4"/> <path d="M11 3H9"/></svg>',
    power: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v10"/> <path d="M18.4 6.6a9 9 0 1 1-12.77.04"/></svg>',
    minimize2: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14 10 7-7"/> <path d="M20 10h-6V4"/> <path d="m3 21 7-7"/> <path d="M4 14h6v6"/></svg>',
    fileText: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/> <path d="M14 2v5a1 1 0 0 0 1 1h5"/> <path d="M10 9H8"/> <path d="M16 13H8"/> <path d="M16 17H8"/></svg>',
    printer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/> <path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/> <rect x="6" y="14" width="12" height="8" rx="1"/></svg>',
    codeXml: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 16 4-4-4-4"/> <path d="m6 8-4 4 4 4"/> <path d="m14.5 4-5 16"/></svg>',
    triangleAlert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/> <path d="M12 9v4"/> <path d="M12 17h.01"/></svg>',
    circleCheck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/> <path d="m16 9-5.5 5.5L8 12"/></svg>',
    loaderCircle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>',
    bookOpen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v16"/> <path d="M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z"/></svg>',
    shieldCheck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/> <path d="m9 12 2 2 4-4"/></svg>',
    rotateCw: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/> <path d="M21 3v5h-5"/></svg>',
    externalLink: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/> <path d="M10 14 21 3"/> <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/> <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    package: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/> <path d="M12 22V12"/> <polyline points="3.29 7 12 12 20.71 7"/> <path d="m7.5 4.27 9 5.15"/></svg>',
    refreshCw: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/> <path d="M21 3v5h-5"/> <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/> <path d="M8 16H3v5"/></svg>',
    fileCode: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/> <path d="M14 2v5a1 1 0 0 0 1 1h5"/> <path d="M10 12.5 8 15l2 2.5"/> <path d="m14 12.5 2 2.5-2 2.5"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/> <circle cx="12" cy="12" r="3"/></svg>',
    columns2: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/> <path d="M12 3v18"/></svg>',
    tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/> <circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/></svg>',
    calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v3"/> <path d="M16 2v3"/> <rect x="3" y="3" width="18" height="18" rx="2"/> <path d="M3 9h18"/></svg>',
    house: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/> <path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/> <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/> <path d="m7 10 5 5 5-5"/></svg>',
    appWindow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/> <path d="M14 4v4"/> <path d="M18 4v4"/> <path d="M2 8h20"/></svg>'
  };
  function iconSvg(name) { return ICONS[name] || ''; }
  /** 把静态 HTML 中的 <span class="ico" data-icon="x"> 替换为内联 SVG */
  function hydrateIcons(root) {
    $$('[data-icon]', root || document).forEach((el) => {
      const name = el.getAttribute('data-icon');
      if (!ICONS[name]) return;
      el.innerHTML = ICONS[name];
      el.removeAttribute('data-icon');
      el.classList.add('ico');
    });
  }

  function safeGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeSet(key, value) {
    try { window.localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }
  function safeRemove(key) {
    try { window.localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function isCjk(ch) {
    return !!ch && /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/.test(ch);
  }

  /** 链接协议白名单：阻止 javascript: / vbscript:、协议相对 //host 与反斜杠等混淆写法 */
  function sanitizeUrl(raw, allowDataImage) {
    let url = String(raw == null ? '' : raw).trim();
    if (!url) return '';
    // 去除 ASCII 控制字符，避免 "java\tscript:" 一类混淆
    url = url.replace(/[\u0000-\u001F\u007F]/g, '').trim();
    if (!url) return '';
    if (url.indexOf('\\') !== -1) return '';
    if (url.slice(0, 2) === '//') return '';
    if (allowDataImage && /^data:image\//i.test(url)) return url;
    if (/^(https?:|mailto:|tel:)/i.test(url)) return url;
    if (/^(#|\/|\.{1,2}\/)/.test(url)) return url;
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return '';
    return url;
  }

  /** 桌面端本地图片端点（与 desktop/src/assets.rs 的 LOCAL_IMAGE_PATH 保持一致） */
  const LOCAL_IMAGE_ENDPOINT = '/__local-image';

  /**
   * 解析图片地址：桌面端打开本地文档时，把相对路径改写到宿主的 `/__local-image` 端点，
   * 请求只携带宿主签发的 imageScope 令牌与相对路径；远程图片、data:image 与示例文档保持原样。
   */
  function normalizeImageUrl(raw, ctx) {
    const s = String(raw == null ? '' : raw).trim();
    if (!ctx || !ctx.imageScope) return s;
    if (!s) return s;
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return s;
    if (s.slice(0, 2) === '//' || s.slice(0, 2) === '\\\\') return s;
    // 仅本地文档的相对图片路径支持 Windows 反斜杠分隔符，统一转为 `/` 后再做 URL 安全校验
    return s.replace(/\\/g, '/');
  }

  function resolveImageSrc(raw, ctx) {
    const src = String(raw == null ? '' : raw);
    if (!ctx || !ctx.imageScope) return src;
    if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src)) return src;
    if (src.charAt(0) === '/' || src.charAt(0) === '#') return src;
    const cut = src.search(/[?#]/);
    const rawRel = cut === -1 ? src : src.slice(0, cut);
    let rel = rawRel;
    try { rel = decodeURIComponent(rawRel); } catch (e) { rel = rawRel; }
    if (!rel || rel.indexOf('\u0000') !== -1) return src;
    return LOCAL_IMAGE_ENDPOINT + '?scope=' + encodeURIComponent(ctx.imageScope)
      + '&rel=' + encodeURIComponent(rel);
  }

  /* ======================================================================
   * 2. 语法高亮（轻量 Tokenizer，按语言关键词表驱动）
   * ==================================================================== */
  const LANG_ALIAS = {
    js: 'js', javascript: 'js', jsx: 'js', ts: 'js', typescript: 'js', tsx: 'js', mjs: 'js', cjs: 'js', node: 'js',
    json: 'json', jsonc: 'json',
    html: 'html', xml: 'html', svg: 'html', vue: 'html',
    css: 'css', scss: 'css', less: 'css',
    py: 'python', python: 'python',
    bash: 'bash', sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash',
    go: 'go', golang: 'go',
    java: 'java', kotlin: 'java', kt: 'java',
    c: 'c', cpp: 'c', 'c++': 'c', h: 'c', cs: 'c', csharp: 'c',
    rust: 'rust', rs: 'rust',
    sql: 'sql'
  };

  const LANG_DEFS = {
    js: {
      line: '//', block: true,
      kw: 'const let var function return if else for while do switch case break continue new class extends super this import export from default async await try catch finally throw typeof instanceof in of delete void yield static get set true false null undefined NaN Infinity interface type enum implements public private protected readonly as namespace declare abstract'
    },
    python: {
      line: '#', block: false, triple: true,
      kw: 'def class import from return if elif else for while in not and or with as try except finally lambda None True False pass break continue yield raise async await global nonlocal assert del is match case self'
    },
    bash: {
      line: '#', block: false,
      kw: 'if then else elif fi for in do done while until case esac function return export local readonly echo cd ls sudo apt npm npx node python git curl wget mkdir rm cp mv cat grep sed awk chmod exit set source alias'
    },
    go: {
      line: '//', block: true,
      kw: 'package import func var const type struct interface map chan go defer return if else for range switch case default break continue fallthrough nil true false make new len cap append copy delete panic recover'
    },
    java: {
      line: '//', block: true,
      kw: 'public private protected class interface extends implements static final abstract synchronized volatile transient native void int long short byte char float double boolean if else for while do switch case default break continue return new this super null true false try catch finally throw throws import package instanceof enum record var'
    },
    c: {
      line: '//', block: true,
      kw: 'int long short char float double void unsigned signed struct union enum typedef static const extern return if else for while do switch case default break continue goto sizeof NULL true false class public private protected new delete namespace using template typename virtual override auto nullptr bool string include define ifdef ifndef endif pragma std'
    },
    rust: {
      line: '//', block: true,
      kw: 'fn let mut const static struct enum trait impl pub use mod crate super self Self match if else for while loop in return break continue move ref async await dyn type where unsafe extern true false Some None Ok Err'
    },
    sql: {
      line: '--', block: true, caseInsensitive: true,
      kw: 'SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE ALTER DROP INDEX VIEW JOIN LEFT RIGHT INNER OUTER ON GROUP BY ORDER DESC ASC LIMIT OFFSET HAVING DISTINCT AS AND OR NOT NULL IS IN LIKE BETWEEN UNION ALL CASE WHEN THEN ELSE END'
    }
  };

  function normalizeLang(lang) {
    const l = String(lang || '').toLowerCase();
    return LANG_ALIAS[l] || LANG_DEFS[l] ? (LANG_ALIAS[l] || l) : '';
  }

  function highlightGeneric(code, def) {
    const kw = def.kw.split(/\s+/).filter(Boolean).join('|');
    const line = def.line === '//' ? '\\/\\/[^\\n]*' : def.line === '#' ? '#[^\\n]*' : '--[^\\n]*';
    const block = def.block ? '|\\/\\*[\\s\\S]*?\\*\\/' : '';
    const triple = def.triple ? '|"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'' : '';
    const re = new RegExp(
      '(' + line + block + ')'
      + '|("""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'|`(?:\\\\.|[^`\\\\])*`' + triple + ')'
      + '|\\b(0[xX][\\da-fA-F]+|\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b'
      + '|\\b(' + kw + ')\\b'
      + '|\\b([A-Za-z_$][\\w$]*)(?=\\s*\\()'
      + '|(\\$[A-Za-z_]\\w*)'
      + '|([+\\-*/%=<>!&|^~?:]+)',
      'g' + (def.caseInsensitive ? 'i' : '')
    );
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(code))) {
      out += escapeHtml(code.slice(last, m.index));
      const cls = m[1] ? 'tok-com' : m[2] ? 'tok-str' : m[3] ? 'tok-num' : m[4] ? 'tok-kw'
        : m[5] ? 'tok-fn' : m[6] ? 'tok-var' : 'tok-op';
      out += '<span class="' + cls + '">' + escapeHtml(m[0]) + '</span>';
      last = m.index + m[0].length;
    }
    out += escapeHtml(code.slice(last));
    return out;
  }

  function highlightJson(code) {
    const re = /("(?:\\u[\da-fA-F]{4}|\\[^u]|[^\\"])*")(?:\s*(:))?|\b(true|false|null)\b|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(code))) {
      out += escapeHtml(code.slice(last, m.index));
      if (m[1]) {
        if (m[2]) {
          out += '<span class="tok-attr">' + escapeHtml(m[1]) + '</span>'
            + escapeHtml(code.slice(m.index + m[1].length, m.index + m[0].length));
        } else {
          out += '<span class="tok-str">' + escapeHtml(m[1]) + '</span>';
        }
      } else if (m[3]) {
        out += '<span class="tok-kw">' + escapeHtml(m[3]) + '</span>';
      } else {
        out += '<span class="tok-num">' + escapeHtml(m[0]) + '</span>';
      }
      last = m.index + m[0].length;
    }
    out += escapeHtml(code.slice(last));
    return out;
  }

  function highlightAttrs(raw) {
    const re = /(\s+)|([A-Za-z_:@.#][\w:.-]*)(?:(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'=<>`]+))?|([^\s])/g;
    let out = '';
    let m;
    while ((m = re.exec(raw))) {
      if (m[1]) {
        out += m[1];
      } else if (m[2]) {
        out += '<span class="tok-attr">' + escapeHtml(m[2]) + '</span>';
        if (m[3]) out += escapeHtml(m[3]) + '<span class="tok-str">' + escapeHtml(m[4]) + '</span>';
      } else {
        out += escapeHtml(m[5]);
      }
    }
    return out;
  }

  function highlightHtml(code) {
    const re = /<!--[\s\S]*?-->|<\/?([A-Za-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(code))) {
      out += escapeHtml(code.slice(last, m.index));
      const token = m[0];
      if (token.indexOf('<!--') === 0) {
        out += '<span class="tok-com">' + escapeHtml(token) + '</span>';
      } else {
        const closing = token[1] === '/';
        let attrsPart = m[2] || '';
        const selfClose = /\/\s*$/.test(attrsPart);
        if (selfClose) attrsPart = attrsPart.replace(/\/\s*$/, '');
        out += '<span class="tok-punc">&lt;' + (closing ? '/' : '') + '</span>'
          + '<span class="tok-tag">' + escapeHtml(m[1]) + '</span>'
          + highlightAttrs(attrsPart)
          + (selfClose ? '<span class="tok-punc">/</span>' : '')
          + '<span class="tok-punc">&gt;</span>';
      }
      last = m.index + m[0].length;
    }
    out += escapeHtml(code.slice(last));
    return out;
  }

  function highlightCss(code) {
    const re = /(\/\*[\s\S]*?\*\/)|("[^"\n]*"|'[^'\n]*')|(@[\w-]+)|([A-Za-z-]+)(?=\s*:)|(#[0-9a-fA-F]{3,8}\b)|(\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms|deg)?\b)|([{}();:,])/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(code))) {
      out += escapeHtml(code.slice(last, m.index));
      const cls = m[1] ? 'tok-com' : m[2] ? 'tok-str' : m[3] ? 'tok-kw' : m[4] ? 'tok-attr'
        : (m[5] || m[6]) ? 'tok-num' : 'tok-punc';
      out += '<span class="' + cls + '">' + escapeHtml(m[0]) + '</span>';
      last = m.index + m[0].length;
    }
    out += escapeHtml(code.slice(last));
    return out;
  }

  function highlightCode(code, lang) {
    const key = normalizeLang(lang);
    if (!key) return escapeHtml(code);
    if (key === 'json') return highlightJson(code);
    if (key === 'html') return highlightHtml(code);
    if (key === 'css') return highlightCss(code);
    const def = LANG_DEFS[key];
    if (!def) return escapeHtml(code);
    return highlightGeneric(code, def);
  }

  /* ======================================================================
   * 3. Markdown 解析器（块级 → 行内 → 安全转义）
   *    支持：ATX/Setext 标题、段落、强调/删除线/高亮、有序/无序/嵌套/任务列表、
   *          引用与 GFM 提示块、围栏代码块（高亮 + 复制）、GFM 表格、分割线、
   *          链接/图片/自动链接、行内代码、脚注；原始 HTML 一律转义不执行。
   * ==================================================================== */
  const RE = {
    fence: /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`~]*)[^\n]*$/,
    heading: /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/,
    hr: /^ {0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/,
    quote: /^ {0,3}>/,
    listItem: /^( {0,3})((?:[-+*])|(?:\d{1,9}[.)]))([ \t]+)(.*)$/,
    setext: /^ {0,3}(=+|-+)[ \t]*$/
  };

  function isBlockStart(line) {
    return RE.heading.test(line) || RE.fence.test(line) || RE.quote.test(line)
      || RE.hr.test(line) || RE.listItem.test(line);
  }

  function splitTableRow(line) {
    let s = String(line || '').trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.charAt(s.length - 1) === '|' && s.charAt(s.length - 2) !== '\\') s = s.slice(0, -1);
    const cells = [];
    let cur = '';
    let inCode = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s.charAt(i);
      if (ch === '\\' && s.charAt(i + 1) === '|') { cur += '|'; i++; continue; }
      if (ch === '`') inCode = !inCode;
      if (ch === '|' && !inCode) { cells.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  }

  function isTableSep(line) {
    if (!line || line.indexOf('-') === -1 || line.indexOf('|') === -1) return false;
    if (!/^[ \t|:\-]+$/.test(line)) return false;
    const cells = splitTableRow(line);
    return cells.length > 0 && cells.every((c) => /^:?-{1,}:?$/.test(c));
  }

  function looksLikeTable(lines, i) {
    if (i + 1 >= lines.length) return false;
    const head = lines[i];
    const sep = lines[i + 1];
    if (head.indexOf('|') === -1) return false;
    if (!isTableSep(sep)) return false;
    return splitTableRow(head).length === splitTableRow(sep).length;
  }

  function inlineToText(md) {
    return String(md || '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`+([^`]*)`+/g, '$1')
      .replace(/(\*\*\*|___)(?=\S)([\s\S]*?\S)\1/g, '$2')
      .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
      .replace(/\*(?=\S)([^*\n]*?\S)\*/g, '$1')
      .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?![\w])/g, '$1$2')
      .replace(/~~(?=\S)([^~\n]*?\S)~~/g, '$1')
      .replace(/==(?=\S)([^=\n]*?\S)==/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/\[\^([^\]]+)\]/g, '')
      .replace(/[*~`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** 行内解析：占位符机制保护已生成的 HTML 不被后续规则破坏 */
  let inlineCallSeq = 0;
  function renderInline(src, ctx) {
    const store = [];
    // 占位符带本次调用序号：递归解析链接文字时不会误删/误替换外层的图片等占位符
    const seq = ++inlineCallSeq;
    const tokenHead = '\u0000' + seq + ':';
    const put = (html) => {
      const idx = store.push(html) - 1;
      return tokenHead + idx + '\u0000';
    };
    const ownTokenRe = () => new RegExp('\\u0000' + seq + ':(\\d+)\\u0000', 'g');
    // 还原被反斜杠转义保护起来的字符（按原始字面量用于 URL 判定，避免占位符泄漏进链接）
    const unescapeEntities = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (m, n) => (
      { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[n]
    ));
    const restoreUrl = (s) => String(s).replace(ownTokenRe(), (m, i) => {
      const v = store[Number(i)];
      return v == null ? '' : unescapeEntities(v);
    });

    let text = String(src == null ? '' : src);

    // 1) 行内代码（最先保护，内部不再解析任何语法）
    text = text.replace(/(`+)([\s\S]*?)\1/g, (m, ticks, code) => {
      let c = code;
      if (c.length > 1 && c.charAt(0) === ' ' && c.charAt(c.length - 1) === ' ' && c.trim() !== '') {
        c = c.slice(1, -1);
      }
      return put('<code class="md-code">' + escapeHtml(c) + '</code>');
    });

    // 2) 反斜杠转义
    text = text.replace(/\\([\\`*_{}\[\]()#+\-.!~|>])/g, (m, ch) => put(escapeHtml(ch)));

    // 3) 图片
    text = text.replace(/!\[([^\]]*)\]\(\s*((?:[^()\s]|\([^()\s]*\))*)(?:\s+["']([^"']*)["'])?\s*\)/g, (m, alt, url, title) => {
      const safe = sanitizeUrl(normalizeImageUrl(restoreUrl(url), ctx), true);
      if (!safe) return put(escapeHtml(alt));
      const t = title ? ' title="' + escapeAttr(title) + '"' : '';
      return put('<img src="' + escapeAttr(resolveImageSrc(safe, ctx)) + '" alt="' + escapeAttr(alt) + '"' + t + ' loading="lazy" decoding="async" referrerpolicy="no-referrer">');
    });

    // 4) 链接（内部文字递归解析）
    text = text.replace(/\[([^\]]+)\]\(\s*((?:[^()\s]|\([^()\s]*\))*)(?:\s+["']([^"']*)["'])?\s*\)/g, (m, label, url, title) => {
      const safe = sanitizeUrl(restoreUrl(url), false);
      const inner = renderInline(label, ctx);
      if (!safe) return put(inner);
      const t = title ? ' title="' + escapeAttr(title) + '"' : '';
      const ext = /^(https?:|mailto:|tel:)/i.test(safe) ? ' target="_blank" rel="noopener noreferrer"' : '';
      return put('<a href="' + escapeAttr(safe) + '"' + t + ext + '>' + inner + '</a>');
    });

    // 5) 尖括号自动链接
    text = text.replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/g, (m, url) => put(
      '<a href="' + escapeAttr(url) + '" target="_blank" rel="noopener noreferrer">'
      + escapeHtml(url.replace(/^mailto:/, '')) + '</a>'
    ));

    // 6) 裸链接自动识别（只识别 http/https，避免误伤普通文本）
    text = text.replace(/(^|[\s(（])((?:https?:\/\/)[^\s<>()（）]+[^\s<>()（）.,;:!?，。；：！？])/g, (m, pre, url) => pre + put(
      '<a href="' + escapeAttr(url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(url) + '</a>'
    ));

    // 7) 换行：行尾两个空格或反斜杠 → 硬换行；其余中文相邻不加空格，西文之间补空格
    text = text.replace(/( {2,}|\\)\n/g, () => put('<br>'));
    text = text.replace(/\n/g, (m, offset, whole) => {
      const prev = whole.charAt(offset - 1);
      const next = whole.charAt(offset + 1);
      return (isCjk(prev) || isCjk(next)) ? '' : ' ';
    });

    // 8) 脚注引用（放在转义前：脚注 id 可能包含 & 等字符，转义后无法与定义匹配）
    text = text.replace(/\[\^([^\]\s]+)\]/g, (m, id) => {
      if (!ctx.fnDefs || !ctx.fnDefs.has(id)) return m;
      if (!ctx.fnIndex.has(id)) {
        ctx.fnOrder.push(id);
        ctx.fnIndex.set(id, ctx.fnOrder.length);
      }
      const safeId = fnSafe(id);
      const num = ctx.fnIndex.get(id);
      // 同一脚注被多次引用时只有第一处带 id，避免重复 DOM id
      if (!ctx.fnRefCount) ctx.fnRefCount = new Map();
      const refCount = (ctx.fnRefCount.get(id) || 0) + 1;
      ctx.fnRefCount.set(id, refCount);
      const idAttr = refCount === 1 ? ' id="fnref-' + safeId + '"' : '';
      return put('<sup class="fn-ref"' + idAttr + '><a href="#fn-' + safeId + '">[' + num + ']</a></sup>');
    });

    // 9) 转义 HTML（原始标签不会被浏览器执行）
    text = escapeHtml(text);

    // 10) 强调 / 删除线 / 高亮（递归处理嵌套）
    const em = (s) => {
      let out = s;
      // 粗斜体的三种常见写法：***x***、**粗 *斜***、**粗 _斜_**
      out = out.replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, (m, t) => put('<strong><em>' + em(t) + '</em></strong>'));
      out = out.replace(/\*\*(?=\S)([^*\n]*?)\*([^*\n]+?)\*\*\*/g, (m, a, b) => put('<strong>' + em(a) + '<em>' + em(b) + '</em></strong>'));
      out = out.replace(/\*\*(?=\S)([^*\n]*?)__([^_\n]+?)__\*\*/g, (m, a, b) => put('<strong>' + em(a) + '<em>' + em(b) + '</em></strong>'));
      out = out.replace(/~~(?=\S)([\s\S]*?\S)~~/g, (m, t) => put('<del>' + em(t) + '</del>'));
      out = out.replace(/==(?=\S)([^=\n]*?\S)==/g, (m, t) => put('<mark class="md-mark">' + em(t) + '</mark>'));
      out = out.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, (m, t) => put('<strong>' + em(t) + '</strong>'));
      out = out.replace(/__(?=\S)([\s\S]*?\S)__/g, (m, t) => put('<strong>' + em(t) + '</strong>'));
      out = out.replace(/(^|[^*])\*(?![\s*])([^*\n]*?[^\s*])\*(?!\*)/g, (m, pre, t) => pre + put('<em>' + em(t) + '</em>'));
      out = out.replace(/(^|[^\w_])_(?![\s_])([^_\n]*?[^\s_])_(?![\w_])/g, (m, pre, t) => pre + put('<em>' + em(t) + '</em>'));
      return out;
    };
    text = em(text);

    // 11) 还原占位符（多轮，支持嵌套；仅还原本次调用的占位符，外层占位符留给外层还原）
    let guard = 0;
    let changed = true;
    while (changed && guard < 30) {
      guard++;
      changed = false;
      text = text.replace(ownTokenRe(), (m, i) => {
        changed = true;
        return store[Number(i)] != null ? store[Number(i)] : '';
      });
    }
    return text;
  }

  /**
   * 脚注 id → DOM id：把非 [A-Za-z0-9-] 字符按 `_<hex>_` 编码，保证不同 id 不会映射到同一个值
   * （旧实现统一替换为 `_`，`a-b` 与 `a.b` 会撞成同一个 id）
   */
  function fnSafe(id) {
    return String(id).replace(/[^A-Za-z0-9-]/g, (ch) => '_' + ch.codePointAt(0).toString(16) + '_');
  }

  function buildHeading(level, raw, ctx) {
    const id = 'h-' + (++ctx.slug);
    const inner = renderInline(raw, ctx);
    ctx.headings.push({ id: id, level: level, text: inlineToText(raw) });
    return '<h' + level + ' id="' + id + '">' + inner + '</h' + level + '>';
  }

  function renderCodeBlock(rawCode, info, ctx) {
    const langRaw = String(info || '').trim().toLowerCase();
    const highlighted = highlightCode(rawCode, langRaw);
    const idx = ctx.codeBlocks.push(rawCode) - 1;
    const label = langRaw || 'text';
    return '<div class="code-block">'
      + '<div class="code-head"><span class="code-lang">' + escapeHtml(label) + '</span>'
      + '<button class="code-copy" type="button" data-code-index="' + idx + '" title="复制代码">复制</button></div>'
      + '<pre><code class="language-' + escapeHtml(label) + '">' + highlighted + '</code></pre>'
      + '</div>';
  }

  function htmlToAlign(cell) {
    const c = String(cell || '').trim();
    const left = c.charAt(0) === ':';
    const right = c.charAt(c.length - 1) === ':';
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return '';
  }

  function parseList(lines, start, ctx) {
    const first = RE.listItem.exec(lines[start]);
    const baseIndent = first[1].length;
    const ordered = /\d/.test(first[2]);
    const startNum = ordered ? parseInt(first[2], 10) : 1;
    const items = [];
    let current = null;
    let contentIndent = 0;
    let i = start;

    while (i < lines.length) {
      const line = lines[i];
      const m = RE.listItem.exec(line);
      if (m) {
        const indent = m[1].length;
        const isOrdered = /\d/.test(m[2]);
        if (indent <= baseIndent || (indent < contentIndent && indent >= baseIndent)) {
          if (isOrdered !== ordered) break;
          current = { lines: [] };
          items.push(current);
          contentIndent = indent + m[2].length + m[3].length;
          current.lines.push(m[4]);
          i++;
          continue;
        }
      }
      if (!current) break;
      if (line.trim() === '') {
        // 空行：只有后续内容仍属于当前列表时才纳入
        let j = i + 1;
        while (j < lines.length && lines[j].trim() === '') j++;
        if (j >= lines.length) { i = j; break; }
        const nextLine = lines[j];
        const nextIndent = (/^ */.exec(nextLine) || [''])[0].length;
        const nm = RE.listItem.exec(nextLine);
        const nextIsSibling = !!(nm && nm[1].length <= baseIndent);
        if (nextIsSibling || nextIndent >= Math.min(contentIndent, baseIndent + 2)) {
          current.lines.push('');
          i++;
          continue;
        }
        break;
      }
      const indentStr = (/^[ \t]*/.exec(line) || [''])[0];
      const indentWidth = indentStr.replace(/\t/g, '    ').length;
      if (indentWidth >= Math.min(contentIndent, baseIndent + 2)) {
        let strip = contentIndent;
        let k = 0;
        while (k < line.length && strip > 0) {
          if (line.charAt(k) === ' ') { strip--; k++; }
          else if (line.charAt(k) === '\t') { strip = Math.max(0, strip - 4); k++; }
          else break;
        }
        current.lines.push(line.slice(k));
        i++;
        continue;
      }
      if (m && m[1].length > baseIndent) {
        const stripN = Math.min(m[1].length, contentIndent);
        current.lines.push(line.slice(stripN));
        i++;
        continue;
      }
      if (!isBlockStart(line)) {
        current.lines.push(line);
        i++;
        continue;
      }
      break;
    }

    const tag = ordered ? 'ol' : 'ul';
    const hasTask = items.some((it) => /^\[[ xX]\][ \t]+/.test(it.lines[0] || ''));
    let html = '<' + tag + (ordered && startNum !== 1 ? ' start="' + startNum + '"' : '') + (hasTask ? ' class="task-list"' : '') + '>';
    items.forEach((it) => {
      const itemLines = it.lines.slice();
      let task = null;
      const tm = /^\[([ xX])\][ \t]+(.*)$/.exec(itemLines[0] || '');
      if (tm) {
        task = tm[1].toLowerCase() === 'x';
        itemLines[0] = tm[2];
      }
      const inner = parseBlocks(itemLines, ctx);
      if (task !== null) {
        html += '<li class="task-item' + (task ? ' checked' : '') + '">'
          + '<input type="checkbox" disabled' + (task ? ' checked' : '') + ' aria-label="任务">'
          + inner + '</li>';
      } else {
        html += '<li>' + inner + '</li>';
      }
    });
    html += '</' + tag + '>';
    return { html: html, next: i };
  }

  function parseBlocks(lines, ctx) {
    const out = [];
    let i = 0;
    const n = lines.length;

    while (i < n) {
      const line = lines[i];

      if (line.trim() === '') { i++; continue; }

      // 1) 围栏代码块
      let m = RE.fence.exec(line);
      if (m) {
        const fenceChar = m[1].charAt(0);
        const fenceLen = m[1].length;
        const info = m[2] || '';
        const buf = [];
        i++;
        const closeRe = new RegExp('^ {0,3}' + (fenceChar === '`' ? '`' : '~') + '{' + fenceLen + ',}[ \\t]*$');
        while (i < n && !closeRe.test(lines[i])) { buf.push(lines[i]); i++; }
        if (i < n) i++;
        out.push(renderCodeBlock(buf.join('\n'), info, ctx));
        continue;
      }

      // 2) ATX 标题
      m = RE.heading.exec(line);
      if (m) {
        out.push(buildHeading(m[1].length, m[2] || '', ctx));
        i++;
        continue;
      }

      // 3) 分割线
      if (RE.hr.test(line)) {
        out.push('<hr>');
        i++;
        continue;
      }

      // 4) 引用 / 提示块
      if (RE.quote.test(line)) {
        const buf = [];
        while (i < n) {
          const l = lines[i];
          if (RE.quote.test(l)) {
            buf.push(l.replace(/^ {0,3}>[ \t]?/, ''));
            i++;
          } else if (l.trim() !== '' && buf.length && buf[buf.length - 1].trim() !== ''
            && !isBlockStart(l) && !looksLikeTable(lines, i)) {
            buf.push(l);
            i++;
          } else {
            break;
          }
        }
        const alert = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$/i.exec(buf[0] || '');
        if (alert) {
          const type = alert[1].toLowerCase();
          const titles = { note: '注意', tip: '提示', important: '重要', warning: '警告', caution: '谨慎' };
          out.push('<div class="callout callout-' + type + '"><div class="callout-title">' + titles[type] + '</div>'
            + parseBlocks(buf.slice(1), ctx) + '</div>');
        } else {
          out.push('<blockquote>' + parseBlocks(buf, ctx) + '</blockquote>');
        }
        continue;
      }

      // 5) GFM 表格
      if (looksLikeTable(lines, i)) {
        const headers = splitTableRow(lines[i]);
        const aligns = splitTableRow(lines[i + 1]).map(htmlToAlign);
        i += 2;
        const rows = [];
        while (i < n && lines[i].trim() !== '' && lines[i].indexOf('|') !== -1 && !isBlockStart(lines[i])) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        let html = '<div class="table-wrap"><table><thead><tr>';
        headers.forEach((h, idx) => {
          const a = aligns[idx];
          html += '<th' + (a ? ' class="align-' + a + '"' : '') + '>' + renderInline(h, ctx) + '</th>';
        });
        html += '</tr></thead><tbody>';
        rows.forEach((r) => {
          html += '<tr>';
          for (let c = 0; c < headers.length; c++) {
            const a = aligns[c];
            html += '<td' + (a ? ' class="align-' + a + '"' : '') + '>' + renderInline(r[c] || '', ctx) + '</td>';
          }
          html += '</tr>';
        });
        html += '</tbody></table></div>';
        out.push(html);
        continue;
      }

      // 6) 列表
      if (RE.listItem.test(line)) {
        const res = parseList(lines, i, ctx);
        out.push(res.html);
        i = res.next;
        continue;
      }

      // 7) 段落（含 Setext 标题）
      const buf = [];
      let setextLevel = 0;
      while (i < n) {
        const l = lines[i];
        if (l.trim() === '') break;
        if (buf.length > 0) {
          if (RE.setext.test(l)) {
            setextLevel = l.trim().charAt(0) === '=' ? 1 : 2;
            i++;
            break;
          }
          if (isBlockStart(l) || looksLikeTable(lines, i)) break;
        }
        buf.push(l);
        i++;
      }
      if (setextLevel) {
        out.push(buildHeading(setextLevel, buf.map((s) => s.trim()).join(' '), ctx));
      } else if (buf.length) {
        out.push('<p>' + renderInline(buf.join('\n').trim(), ctx) + '</p>');
      }
    }
    return out.join('\n');
  }

  function renderMarkdown(src, options) {
    const imageScope = options && typeof options.imageScope === 'string' ? options.imageScope : '';
    const text = String(src == null ? '' : src).replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
    const rawLines = text.split('\n');

    // 提取脚注定义 [^id]: 内容（跳过围栏代码块内部，避免吞掉代码示例）
    const fnDefs = new Map();
    const lines = [];
    let openFence = null;
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i];
      if (openFence) {
        lines.push(line);
        const closeRe = new RegExp('^ {0,3}' + openFence.ch + '{' + openFence.len + ',}[ \\t]*$');
        if (closeRe.test(line)) openFence = null;
        continue;
      }
      const fm = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (fm) {
        openFence = { ch: fm[1].charAt(0), len: fm[1].length };
        lines.push(line);
        continue;
      }
      const m = /^\[\^([^\]\s]+)\]:[ \t]*(.*)$/.exec(line);
      if (m) {
        let body = m[2];
        let j = i + 1;
        while (j < rawLines.length && /^( {2,}|\t)/.test(rawLines[j])) {
          body += '\n' + rawLines[j].replace(/^ {1,4}|\t/, '');
          j++;
        }
        fnDefs.set(m[1], body);
        i = j - 1;
      } else {
        lines.push(line);
      }
    }

    const ctx = {
      headings: [],
      codeBlocks: [],
      slug: 0,
      fnDefs: fnDefs,
      fnOrder: [],
      fnIndex: new Map(),
      fnRefCount: new Map(),
      imageScope: imageScope
    };
    let html = parseBlocks(lines, ctx);

    if (ctx.fnOrder.length) {
      let fnHtml = '<section class="footnotes"><hr><ol>';
      for (let k = 0; k < ctx.fnOrder.length; k++) {
        const id = ctx.fnOrder[k];
        const body = fnDefs.get(id) || '';
        const safeId = fnSafe(id);
        fnHtml += '<li id="fn-' + safeId + '">' + renderInline(body, ctx)
          + ' <a class="fn-back" href="#fnref-' + safeId + '" aria-label="返回正文">↩</a></li>';
      }
      fnHtml += '</ol></section>';
      html += fnHtml;
    }
    return { html: html, headings: ctx.headings, codeBlocks: ctx.codeBlocks };
  }

  /** 整理 Markdown 格式：标题空行、行尾空白、列表符号、连续空行（不触碰代码块内部） */
  function formatMarkdown(src) {
    const text = String(src == null ? '' : src).replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    const out = [];
    let fence = null;
    const pushBlank = () => { if (out.length && out[out.length - 1] !== '') out.push(''); };

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      if (fence) {
        out.push(raw);
        const closeRe = new RegExp('^ {0,3}' + fence.ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '{' + fence.len + ',}[ \\t]*$');
        if (closeRe.test(raw)) { fence = null; pushBlank(); }
        continue;
      }
      const fm = /^ {0,3}(`{3,}|~{3,})/.exec(raw);
      if (fm) {
        pushBlank();
        out.push(raw.replace(/[ \t]+$/, ''));
        fence = { ch: fm[1].charAt(0), len: fm[1].length };
        continue;
      }
      if (raw.trim() === '') { pushBlank(); continue; }

      // 行尾空白：单个空格删除，两个及以上保留为 Markdown 硬换行
      let line = raw.replace(/[ \t]+$/, (m) => (m.length >= 2 ? '  ' : ''));

      // 标题：统一 # 与文本间的空格，上下各保留一个空行
      const hm = /^( {0,3})(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
      if (hm) {
        pushBlank();
        out.push(hm[1] + hm[2] + (hm[3] ? ' ' + hm[3].trim() : ''));
        pushBlank();
        continue;
      }

      // 分割线：前后空行（紧跟段落的 --- 可能是 Setext 下划线，保持原样）
      if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) {
        if (!out.length || out[out.length - 1] === '') {
          pushBlank();
          out.push(line.trim());
          pushBlank();
        } else {
          out.push(line.trim());
        }
        continue;
      }

      // 无序列表符号统一为 "- "
      const um = /^(\s*)([-+*])([ \t]+)(.*)$/.exec(line);
      if (um) {
        out.push(um[1] + '- ' + um[4]);
        continue;
      }
      // 有序列表符号统一为 "N. "
      const om = /^(\s*)(\d{1,9})([.)])([ \t]+)(.*)$/.exec(line);
      if (om) {
        out.push(om[1] + om[2] + '. ' + om[5]);
        continue;
      }
      out.push(line);
    }

    while (out.length && out[0] === '') out.shift();
    while (out.length && out[out.length - 1] === '') out.pop();
    return out.length ? out.join('\n') + '\n' : '';
  }

  const MdReader = {
    version: APP_VERSION,
    compareVersions: compareVersions,
    checkForUpdates: checkForUpdates,
    render: renderMarkdown,
    format: formatMarkdown,
    highlight: highlightCode
  };
  window.MdReader = MdReader;

  /* ======================================================================
   * 4. 示例文档：性能样例（程序生成，其余示例来自 index.html 内嵌脚本块）
   * ==================================================================== */
  function buildStressSample() {
    const topics = [
      { name: '渲染管线', lead: '块级解析先识别标题、列表与代码块，再由行内解析处理强调、链接与行内代码。' },
      { name: '视觉排版', lead: '合适的行宽、行高与段间距，决定了一篇长文读起来是否轻松。' },
      { name: '交互反馈', lead: '输入与预览之间的延迟越短，写作者的思路就越不容易被打断。' },
      { name: '本地优先', lead: '文件保存在自己的电脑上，离线也能打开、阅读与编辑。' },
      { name: '可访问性', lead: '键盘可达、对比度充足、动效可关闭，是工具对更多人的基本尊重。' },
      { name: '搜索定位', lead: '在长文档里快速找到一句话，需要清晰的高亮与准确的结果计数。' }
    ];
    const parts = [
      '# 性能样例：大型文档渲染观察',
      '',
      '> 本文档由程序自动生成（共 120 节），用于观察 MdReader 在长文档下的解析、渲染、目录生成与滚动表现。'
    ];
    for (let i = 1; i <= 120; i++) {
      const t = topics[i % topics.length];
      parts.push('');
      parts.push('## 第 ' + i + ' 节 · ' + t.name);
      parts.push('');
      parts.push(t.lead + ' 在一个以阅读为核心的界面里，渲染耗时应当足够短，短到用户无法察觉；滚动、目录定位与搜索高亮也应当保持跟手。');
      parts.push('');
      parts.push('这一节用于填充篇幅：**第 ' + i + ' 节**包含三段说明文字与一个小列表，每五节附送一次示例代码块。内容本身并不重要，重要的是观察长文档下的交互一致性。');
      parts.push('');
      parts.push('- 要点一：简洁稳定的 DOM 结构，比堆叠复杂优化更可靠');
      parts.push('- 要点二：避免在滚动事件中触发高频的同步布局计算');
      parts.push('- 要点三：目录与正文共享同一份解析结果，避免重复遍历');
      parts.push('');
      parts.push('最后一段作为收束：当段落数量持续增长时，排版节奏仍然保持一致——统一的段间距、清晰的行高与稳定的最大宽度，让长文阅读不至于变成负担。');
      if (i % 5 === 0) {
        parts.push('');
        parts.push('```javascript');
        parts.push('function renderSection(index) {');
        parts.push('  return `section-${index} rendered`;');
        parts.push('}');
        parts.push('```');
      }
    }
    return parts.join('\n') + '\n';
  }

  /* ======================================================================
   * 5. 应用状态与 DOM 引用
   * ==================================================================== */
  const state = {
    docs: [],
    currentId: null,
    mode: 'read',
    dirty: false,
    focus: false,
    sidebarCollapsed: false,
    settings: null,
    headings: [],
    codeBlocks: [],
    activeHeadingId: '',
    currentRatio: 0,
    search: { open: false, query: '', matches: [], index: -1 },
    renderTimer: 0,
    draftTimer: 0,
    draftTargetId: null,
    posTimer: 0,
    windowConfig: null,
    minimized: false,
    updateState: { loading: false, checked: false, result: null },
    desktop: { active: false, status: null, isDefault: false, busy: false, guideShown: false },
    tooltip: { el: null, current: null, timer: 0 }
  };

  const els = {};

  function cacheEls() {
    els.app = $('#app');
    els.main = $('#main');
    els.progressFill = $('#progressFill');
    els.docTitle = $('#docTitle');
    els.dirtyDot = $('#dirtyDot');
    els.modeBtns = $$('.mode-btn');
    els.btnToggleSidebar = $('#btnToggleSidebar');
    els.brandHome = $('#brandHome');
    els.btnOpen = $('#btnOpen');
    els.btnSideOpen = $('#btnSideOpen');
    els.btnSearch = $('#btnSearch');
    els.btnFocus = $('#btnFocus');
    els.btnExport = $('#btnExport');
    els.exportMenu = $('#exportMenu');
    els.btnTheme = $('#btnTheme');
    els.btnSettings = $('#btnSettings');
    els.btnShortcuts = $('#btnShortcuts');
    els.sidebar = $('#sidebar');
    els.docList = $('#docList');
    els.toc = $('#toc');
    els.tocCount = $('#tocCount');
    els.editor = $('#editor');
    els.editorToolbar = $('#editorToolbar');
    els.paneResizer = $('#paneResizer');
    els.preview = $('#preview');
    els.previewScroll = $('#previewScroll');
    els.searchBar = $('#searchBar');
    els.searchInput = $('#searchInput');
    els.searchCount = $('#searchCount');
    els.searchPrev = $('#searchPrev');
    els.searchNext = $('#searchNext');
    els.searchClose = $('#searchClose');
    els.statusStats = $('#statusStats');
    els.statusCursor = $('#statusCursor');
    els.statusSave = $('#statusSave');
    els.statusRender = $('#statusRender');
    els.statusProgress = $('#statusProgress');
    els.settingsPanel = $('#settingsPanel');
    els.settingsBackdrop = $('#settingsBackdrop');
    els.settingsClose = $('#settingsClose');
    els.fontSizeRange = $('#fontSizeRange');
    els.fontSizeValue = $('#fontSizeValue');
    els.contentWidthRange = $('#contentWidthRange');
    els.contentWidthValue = $('#contentWidthValue');
    els.lineHeightRange = $('#lineHeightRange');
    els.lineHeightValue = $('#lineHeightValue');
    els.btnResetSettings = $('#btnResetSettings');
    els.shortcutsModal = $('#shortcutsModal');
    els.shortcutsClose = $('#shortcutsClose');
    els.dropOverlay = $('#dropOverlay');
    els.toastStack = $('#toastStack');
    els.fileInput = $('#fileInput');
    // 关于与版本更新
    els.btnAbout = $('#btnAbout');
    els.aboutModal = $('#aboutModal');
    els.aboutClose = $('#aboutClose');
    els.btnOpenAbout = $('#btnOpenAbout');
    els.btnCheckUpdate = $('#btnCheckUpdate');
    els.updateResult = $('#updateResult');
    els.updateRepoInput = $('#updateRepoInput');
    els.updateApiInput = $('#updateApiInput');
    els.updateTokenInput = $('#updateTokenInput');
    els.aboutVersion = $('#aboutVersion');
    els.aboutRepoLink = $('#aboutRepoLink');
    // 关闭交互
    els.btnCloseApp = $('#btnCloseApp');
    els.closeModal = $('#closeModal');
    els.closeCancel = $('#closeCancel');
    els.closeRemember = $('#closeRemember');
    els.closeChoiceTray = $('#closeChoiceTray');
    els.closeChoiceExit = $('#closeChoiceExit');
    els.winActionBtns = $$('[data-close-action-opt]');
    els.rememberChoiceToggle = $('#rememberChoiceToggle');
    els.trayDock = $('#trayDock');
    els.trayRestore = $('#trayRestore');
    els.trayExit = $('#trayExit');
    els.closedScreen = $('#closedScreen');
    els.closedReopen = $('#closedReopen');
    els.app = $('#app');
    // 桌面宿主：默认程序引导
    els.defaultAppPrompt = $('#defaultAppPrompt');
    els.defaultAppPromptSet = $('#defaultAppPromptSet');
    els.defaultAppPromptDismiss = $('#defaultAppPromptDismiss');
    els.defaultAppPromptHelp = $('#defaultAppPromptHelp');
    els.defaultAppPromptClose = $('#defaultAppPromptClose');
    els.defaultAppPromptNote = $('#defaultAppPromptNote');
    els.defaultAppHelp = $('#defaultAppHelp');
    els.aboutDefaultAppStatus = $('#aboutDefaultAppStatus');
    els.btnAboutSetDefault = $('#btnAboutSetDefault');
  }

  function currentDoc() {
    return state.docs.find((d) => d.id === state.currentId) || null;
  }

  function draftKey(id) { return DRAFT_PREFIX + id; }

  function toast(message, duration) {
    if (!els.toastStack) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    els.toastStack.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 260);
    }, duration || 1900);
  }

  /* ======================================================================
   * 6. 渲染管线：预览 / 大纲 / 统计 / 滚动状态
   * ==================================================================== */
  function analyzeText(text) {
    const cjkList = text.match(/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g);
    const cjk = cjkList ? cjkList.length : 0;
    const latinList = text.replace(/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g, ' ').match(/[A-Za-z0-9][A-Za-z0-9_'-]*/g);
    const latin = latinList ? latinList.length : 0;
    return {
      words: cjk + latin,
      lines: text ? text.split('\n').length : 0,
      minutes: (cjk + latin) === 0 ? 0 : Math.max(1, Math.round(cjk / 400 + latin / 220))
    };
  }

  function updateStats() {
    const doc = currentDoc();
    if (!doc) return;
    const info = analyzeText(doc.content);
    els.statusStats.textContent = info.words.toLocaleString('en-US') + ' 字 · '
      + info.lines.toLocaleString('en-US') + ' 行 · 约 ' + info.minutes + ' 分钟';
  }

  function renderTOC() {
    const prevScroll = els.toc.scrollTop;
    els.toc.textContent = '';
    els.tocCount.textContent = String(state.headings.length);
    if (!state.headings.length) {
      const empty = document.createElement('div');
      empty.className = 'toc-empty';
      empty.textContent = '当前文档没有标题';
      els.toc.appendChild(empty);
      return;
    }
    const frag = document.createDocumentFragment();
    state.headings.forEach((h) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toc-item' + (h.id === state.activeHeadingId ? ' active' : '');
      btn.dataset.target = h.id;
      btn.style.setProperty('--lvl', String(Math.min(h.level, 6)));
      btn.textContent = h.text || '（无标题）';
      btn.title = h.text || '';
      frag.appendChild(btn);
    });
    els.toc.appendChild(frag);
    // 重建后恢复大纲滚动位置，避免编辑时大纲视口被重置
    els.toc.scrollTop = prevScroll;
  }

  function setActiveToc(id) {
    if (!id) return;
    $$('.toc-item', els.toc).forEach((btn) => {
      const on = btn.dataset.target === id;
      btn.classList.toggle('active', on);
      if (on) {
        try { btn.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
      }
    });
  }

  /** 桌面端本地文档的图片作用域令牌（由宿主签发）；网页版 / 示例文档返回空串 */
  function desktopImageScope(doc) {
    if (!doc || !isDesktopHost() || !doc.imageScope) return '';
    return String(doc.imageScope);
  }

  function renderPreview(opts) {
    opts = opts || {};
    const doc = currentDoc();
    if (!doc) return;
    const t0 = performance.now();
    const result = MdReader.render(doc.content, { imageScope: desktopImageScope(doc) });
    state.headings = result.headings;
    state.codeBlocks = result.codeBlocks;
    els.preview.innerHTML = result.html;
    renderTOC();
    if (state.search.open && state.search.query) {
      const idx = typeof opts.searchIndex === 'number' ? opts.searchIndex : state.search.index;
      applySearchHighlights(state.search.query, { index: Math.max(0, idx), scroll: !!opts.searchScroll });
    }
    const cost = performance.now() - t0;
    els.statusRender.textContent = '渲染 ' + (cost >= 10 ? Math.round(cost) : cost.toFixed(1)) + ' ms';
    updateStats();
  }

  function scheduleRender() {
    clearTimeout(state.renderTimer);
    state.renderTimer = setTimeout(() => {
      state.renderTimer = 0;
      renderPreview();
    }, 60);
  }

  function flushPendingRender() {
    if (!state.renderTimer) return;
    clearTimeout(state.renderTimer);
    state.renderTimer = 0;
    renderPreview();
  }

  function updateScrollState() {
    const sc = els.previewScroll;
    const max = sc.scrollHeight - sc.clientHeight;
    const ratio = max > 0 ? clamp(sc.scrollTop / max, 0, 1) : 0;
    state.currentRatio = ratio;
    els.progressFill.style.width = (ratio * 100).toFixed(2) + '%';
    els.statusProgress.textContent = '阅读 ' + Math.round(ratio * 100) + '%';

    if (state.headings.length) {
      const probe = sc.getBoundingClientRect().top + 96;
      let activeId = state.headings[0].id;
      for (let i = 0; i < state.headings.length; i++) {
        const el = document.getElementById(state.headings[i].id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= probe) activeId = state.headings[i].id;
        else break;
      }
      if (activeId !== state.activeHeadingId) {
        state.activeHeadingId = activeId;
        setActiveToc(activeId);
      }
    }
    scheduleSavePos();
  }

  function scheduleSavePos() {
    if (!state.currentId) return;
    const id = state.currentId;
    clearTimeout(state.posTimer);
    state.posTimer = setTimeout(() => {
      safeSet(POS_PREFIX + id, Number(state.currentRatio || 0).toFixed(4));
    }, 200);
  }

  function saveCurrentPosition() {
    if (!state.currentId) return;
    clearTimeout(state.posTimer);
    safeSet(POS_PREFIX + state.currentId, Number(state.currentRatio || 0).toFixed(4));
  }

  function gotoHeading(id) {
    const jump = () => {
      const el = document.getElementById(id);
      if (!el) return;
      const top = el.getBoundingClientRect().top - els.previewScroll.getBoundingClientRect().top
        + els.previewScroll.scrollTop - 12;
      els.previewScroll.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      state.activeHeadingId = id;
      setActiveToc(id);
    };
    if (state.mode === 'edit') {
      setMode('split');
      // setMode 会在下一帧按编辑器滚动位置同步预览；延后两帧再跳转，避免目标位置被同步覆盖
      requestAnimationFrame(() => requestAnimationFrame(jump));
    } else {
      jump();
    }
  }

  /* ---------- 阅读 / 编辑分屏滚动同步（双向，防抖锁避免循环触发） ---------- */
  let syncLock = null;
  let syncTimer = 0;
  function acquireSync(source) {
    if (syncLock && syncLock !== source) return false;
    syncLock = source;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { syncLock = null; }, 70);
    return true;
  }

  /* ======================================================================
   * 7. 文档管理
   * ==================================================================== */
  function cleanupLegacyLocalDrafts() {
    try {
      const keys = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.indexOf(DRAFT_PREFIX + 'local-') === 0) keys.push(k);
      }
      keys.forEach((k) => safeRemove(k));
    } catch (e) { /* ignore */ }
  }

  function buildDocs() {
    state.docs = [];
    cleanupLegacyLocalDrafts();
    $$('script[type="text/markdown"][data-sample-id]').forEach((node) => {
      const id = node.dataset.sampleId;
      const name = node.dataset.sampleName || id;
      const original = node.textContent.replace(/^\r?\n/, '').replace(/\s+$/, '') + '\n';
      const draft = safeGet(draftKey(id));
      const content = draft !== null ? draft : original;
      state.docs.push({ id: id, name: name, kind: 'sample', badge: '示例', original: original, content: content });
    });
    const stressOriginal = buildStressSample();
    const stressDraft = safeGet(draftKey('stress'));
    state.docs.push({
      id: 'stress',
      name: '性能样例：大型文档',
      kind: 'sample',
      badge: '示例',
      original: stressOriginal,
      content: stressDraft !== null ? stressDraft : stressOriginal
    });
  }

  function docIsModified(doc) {
    return doc.kind === 'sample' && doc.content.replace(/\s+$/, '') !== doc.original.replace(/\s+$/, '');
  }

  function renderDocList() {
    els.docList.textContent = '';
    state.docs.forEach((doc) => {
      const row = document.createElement('li');
      row.className = 'doc-row' + (doc.id === state.currentId ? ' active' : '');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'doc-item';
      btn.dataset.docId = doc.id;
      btn.title = doc.name;

      const name = document.createElement('span');
      name.className = 'doc-name';
      name.textContent = doc.name;

      const badge = document.createElement('span');
      badge.className = 'doc-badge';
      badge.textContent = doc.badge;

      btn.appendChild(name);
      btn.appendChild(badge);
      row.appendChild(btn);

      if (docIsModified(doc)) {
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.className = 'doc-reset';
        reset.dataset.reset = doc.id;
        reset.title = '重置为示例原文';
        reset.setAttribute('aria-label', '重置为示例原文');
        reset.textContent = '↺';
        row.appendChild(reset);
      }
      els.docList.appendChild(row);
    });
  }

  function updateDirty() {
    els.dirtyDot.hidden = !state.dirty;
  }

  function activateDoc(id) {
    const doc = state.docs.find((d) => d.id === id);
    if (!doc) return;
    if (state.currentId) {
      flushDraftSave();
      saveCurrentPosition();
    }

    state.currentId = id;
    state.activeHeadingId = '';
    if (state.search.open) closeSearch({ silent: true });

    els.editor.value = doc.content;
    els.editor.scrollTop = 0;
    state.dirty = false;
    updateDirty();
    els.docTitle.textContent = doc.name;
    document.title = doc.name + ' · MdReader';
    renderDocList();

    els.previewScroll.scrollTop = 0;
    state.currentRatio = 0;
    renderPreview();
    updateCursor();
    updateScrollState();
    safeSet(LAST_DOC_KEY, id);

    if (doc.kind === 'local') els.statusSave.textContent = '本地文件 · 仅在内存中';
    else els.statusSave.textContent = docIsModified(doc) ? '已恢复本地草稿' : '就绪';

    const saved = parseFloat(safeGet(POS_PREFIX + id) || '0');
    requestAnimationFrame(() => {
      // 0 视为未记录；1（滚到底部）同样需要恢复
      if (saved > 0) {
        const max = els.previewScroll.scrollHeight - els.previewScroll.clientHeight;
        els.previewScroll.scrollTop = clamp(saved, 0, 1) * max;
      }
      updateScrollState();
    });
  }

  function resetSample(id) {
    const doc = state.docs.find((d) => d.id === id);
    if (!doc || doc.kind !== 'sample') return;
    doc.content = doc.original;
    if (state.draftTargetId === id) cancelDraftSave();
    safeRemove(draftKey(id));
    safeRemove(POS_PREFIX + id);
    if (state.currentId === id) {
      els.editor.value = doc.content;
      els.editor.scrollTop = 0;
      state.dirty = false;
      updateDirty();
      els.statusSave.textContent = '已恢复示例原文';
      els.previewScroll.scrollTop = 0;
      renderPreview();
      updateCursor();
      updateScrollState();
    }
    renderDocList();
    toast('已恢复示例原文');
  }

  const MAX_FILE_BYTES = 5 * 1024 * 1024;

  /** 读取本地文本：识别 BOM；优先按 UTF-8 严格解码，失败回退 GB18030（Windows 记事本常见） */
  async function readFileText(file) {
    if (typeof file.arrayBuffer !== 'function' || typeof TextDecoder === 'undefined') return file.text();
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length >= 2) {
      if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf);
      if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(buf);
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch (e) {
      try { return new TextDecoder('gb18030').decode(buf); } catch (e2) { return new TextDecoder('utf-8').decode(buf); }
    }
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    const accepted = files.filter((f) => /\.(md|markdown|mdown|mkd|txt)$/i.test(f.name) || (f.type && f.type.indexOf('text/') === 0));
    if (!accepted.length) {
      toast('请选择 Markdown 或文本文件（.md / .markdown / .mdown / .mkd / .txt）');
      return;
    }
    let lastId = null;
    let emptyCount = 0;
    let failedCount = 0;
    for (let i = 0; i < accepted.length; i++) {
      const file = accepted[i];
      if (file.size > MAX_FILE_BYTES) {
        failedCount++;
        toast('文件超过 5 MB，暂不支持：' + file.name);
        continue;
      }
      try {
        let text = await readFileText(file);
        text = text.replace(/^\uFEFF/, '');
        if (!text.trim()) emptyCount++;
        // 同名不同内容（不同目录 / 不同版本）保留为独立条目，避免静默覆盖
        const existing = state.docs.find((d) => d.kind === 'local' && d.name === file.name
          && d.size === file.size && d.lastModified === file.lastModified);
        if (existing) {
          existing.content = text;
          lastId = existing.id;
        } else {
          const id = 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
          state.docs.push({
            id: id, name: file.name, kind: 'local', badge: '本地', original: null,
            content: text, size: file.size, lastModified: file.lastModified
          });
          lastId = id;
        }
      } catch (err) {
        failedCount++;
        toast('读取失败：' + file.name);
      }
    }
    if (lastId) {
      activateDoc(lastId);
      toast(accepted.length > 1 ? '已打开 ' + accepted.length + ' 个文件' : '已打开 ' + state.docs.find((d) => d.id === lastId).name);
      if (emptyCount) toast('有 ' + emptyCount + ' 个文件内容为空');
    } else if (failedCount && !emptyCount) {
      toast('没有可打开的文件');
    }
  }

  /* ======================================================================
   * 8. 编辑器与格式化
   * ==================================================================== */
  function updateCursor() {
    if (!els.editor) return;
    const pos = els.editor.selectionStart || 0;
    const before = els.editor.value.slice(0, pos);
    const lines = before.split('\n');
    els.statusCursor.textContent = '行 ' + lines.length + '，列 ' + (lines[lines.length - 1].length + 1);
  }

  function formatClock() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
  }

  /** 仅内置示例文档写 localStorage 草稿；本地文件只在内存中编辑，不写入草稿 */
  function scheduleDraftSave() {
    const doc = currentDoc();
    if (!doc) return;
    if (doc.kind !== 'sample') {
      els.statusSave.textContent = '本地文件 · 修改仅在内存中';
      return;
    }
    els.statusSave.textContent = '正在保存草稿…';
    clearTimeout(state.draftTimer);
    state.draftTargetId = doc.id;
    state.draftTimer = setTimeout(() => {
      state.draftTimer = 0;
      const target = state.docs.find((d) => d.id === state.draftTargetId);
      state.draftTargetId = null;
      if (target) persistDraft(target);
    }, 400);
  }

  function persistDraft(doc) {
    if (!doc || doc.kind !== 'sample') return;
    safeSet(draftKey(doc.id), doc.content);
    if (doc.id === state.currentId) {
      els.statusSave.textContent = '已自动保存 ' + formatClock();
      state.dirty = false;
      updateDirty();
      renderDocList();
    }
  }

  /** 切换文档、页面隐藏或卸载前立即冲刷待保存草稿，避免防抖竞态丢失 */
  function flushDraftSave() {
    if (!state.draftTimer) return;
    clearTimeout(state.draftTimer);
    state.draftTimer = 0;
    const target = state.docs.find((d) => d.id === state.draftTargetId);
    state.draftTargetId = null;
    if (target) persistDraft(target);
  }

  function cancelDraftSave() {
    if (state.draftTimer) {
      clearTimeout(state.draftTimer);
      state.draftTimer = 0;
    }
    state.draftTargetId = null;
  }

  /** 替换编辑器当前选区（优先使用 execCommand 以保留浏览器原生撤销栈） */
  function editSelection(replacement, selectFrom, selectTo) {
    const ta = els.editor;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    ta.focus();
    ta.setSelectionRange(start, end);
    const before = ta.value;
    let ok = false;
    try { ok = document.execCommand('insertText', false, replacement); } catch (e) { ok = false; }
    if (!ok || (ta.value === before && replacement !== '')) {
      ta.setRangeText(replacement, start, end, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const from = start + (typeof selectFrom === 'number' ? selectFrom : replacement.length);
    const to = start + (typeof selectTo === 'number' ? selectTo : replacement.length);
    ta.setSelectionRange(from, to);
    updateCursor();
  }

  function wrapInline(prefix, suffix, placeholder) {
    const ta = els.editor;
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    const text = sel || placeholder;
    const replacement = prefix + text + suffix;
    editSelection(replacement, prefix.length, prefix.length + text.length);
  }

  /** 对选区涉及的每一行应用变换 */
  function applyLineTransform(transformFn) {
    const ta = els.editor;
    const value = ta.value;
    const selStart = ta.selectionStart;
    const selEnd = ta.selectionEnd;
    const lineStart = value.lastIndexOf('\n', selStart - 1) + 1;
    let lineEnd = value.indexOf('\n', selEnd);
    if (lineEnd === -1) lineEnd = value.length;
    if (selEnd > selStart && value.charAt(selEnd - 1) === '\n') lineEnd = selEnd - 1;

    const block = value.slice(lineStart, lineEnd);
    const lines = block.split('\n');
    const newLines = lines.map((line, idx) => transformFn(line, idx));
    const replacement = newLines.join('\n');
    if (replacement === block) return;

    const collapsed = selStart === selEnd;
    ta.focus();
    ta.setSelectionRange(lineStart, lineEnd);
    const before = ta.value;
    let ok = false;
    try { ok = document.execCommand('insertText', false, replacement); } catch (e) { ok = false; }
    if (!ok || ta.value === before) {
      ta.setRangeText(replacement, lineStart, lineEnd, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (collapsed) ta.setSelectionRange(lineStart + replacement.length, lineStart + replacement.length);
    else ta.setSelectionRange(lineStart, lineStart + replacement.length);
    updateCursor();
  }

  function headingTransform(level) {
    const hashes = '#'.repeat(level);
    return (line) => {
      // 兼容 `# 标题` 与紧贴的 `#标题`，避免在已有 # 前面再叠一层（`## #标题`）
      const m = /^(\s*)(#{1,6})[ \t]*(.*)$/.exec(line);
      if (m) {
        const text = m[3].trim();
        if (m[2] === hashes) return m[1] + text;
        return m[1] + hashes + (text ? ' ' + text : '');
      }
      const indent = (/^\s*/.exec(line) || [''])[0];
      return indent + hashes + ' ' + line.trim();
    };
  }

  function toggleQuote(line) {
    return /^\s*>\s?/.test(line) ? line.replace(/^\s*>\s?/, '') : '> ' + line;
  }

  function listTransform(kind) {
    const stripRe = /^\s*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;
    return (line, idx) => {
      const text = line.replace(stripRe, '');
      if (kind === 'ul') {
        return /^\s*[-+*][ \t]+/.test(line) && !/^\s*[-+*][ \t]+\[[ xX]\]/.test(line)
          ? line.replace(/^(\s*)[-+*][ \t]+/, '$1') : '- ' + text;
      }
      if (kind === 'ol') {
        return /^\s*\d{1,9}[.)][ \t]+/.test(line) ? line.replace(/^(\s*)\d{1,9}[.)][ \t]+/, '$1') : (idx + 1) + '. ' + text;
      }
      if (kind === 'task') {
        return /^\s*[-+*][ \t]+\[[ xX]\][ \t]+/.test(line) ? line.replace(/^(\s*)[-+*][ \t]+\[[ xX]\][ \t]+/, '$1') : '- [ ] ' + text;
      }
      return line;
    };
  }

  function insertBlock(template, selectFrom, selectTo) {
    const ta = els.editor;
    const value = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const lead = (start > 0 && value.charAt(start - 1) !== '\n') ? '\n' : '';
    const trail = (end < value.length && value.charAt(end) !== '\n') ? '\n' : '';
    const replacement = lead + template + trail;
    editSelection(replacement, lead.length + selectFrom, lead.length + selectTo);
  }

  function insertLink() {
    const ta = els.editor;
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    const text = sel || '链接文字';
    const url = 'https://';
    const replacement = '[' + text + '](' + url + ')';
    if (sel) {
      const at = replacement.indexOf(url);
      editSelection(replacement, at, at + url.length);
    } else {
      editSelection(replacement, 1, 1 + text.length);
    }
  }

  function insertCodeBlock() {
    const ta = els.editor;
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    const body = sel || '在这里输入代码';
    const template = '```\n' + body + '\n```';
    insertBlock(template, 4, 4 + body.length);
  }

  function insertTable() {
    const template = '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n| 内容 | 内容 | 内容 |';
    insertBlock(template, 2, 5);
  }

  function insertHr() {
    const ta = els.editor;
    const value = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const before = value.slice(0, start);
    const after = value.slice(end);
    // 分割线前必须是空行，否则紧跟段落的 --- 会被 Markdown 解析为 Setext 标题
    let lead;
    if (!before || before.slice(-2) === '\n\n') lead = '';
    else if (before.charAt(before.length - 1) === '\n') lead = '\n';
    else lead = '\n\n';
    // 分割线后同样与后续文本隔开
    let trail;
    if (!after || after.slice(0, 2) === '\n\n') trail = '';
    else if (after.charAt(0) === '\n') trail = '\n';
    else trail = '\n\n';
    editSelection(lead + '---' + trail, lead.length + 3, lead.length + 3);
  }

  function formatCurrentDocument() {
    const ta = els.editor;
    const before = ta.value;
    const after = formatMarkdown(before);
    if (after === before) {
      toast('文档格式已经很整洁');
      return;
    }
    ta.focus();
    ta.select();
    const beforeVal = ta.value;
    let ok = false;
    try { ok = document.execCommand('insertText', false, after); } catch (e) { ok = false; }
    if (!ok || ta.value === beforeVal) {
      ta.value = after;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    ta.setSelectionRange(0, 0);
    updateCursor();
    toast('已整理 Markdown 格式');
  }

  function handleToolbarAction(action) {
    if (!currentDoc()) return;
    switch (action) {
      case 'h1': applyLineTransform(headingTransform(1)); break;
      case 'h2': applyLineTransform(headingTransform(2)); break;
      case 'h3': applyLineTransform(headingTransform(3)); break;
      case 'bold': wrapInline('**', '**', '加粗文字'); break;
      case 'italic': wrapInline('*', '*', '斜体文字'); break;
      case 'strike': wrapInline('~~', '~~', '删除线文字'); break;
      case 'code': wrapInline('`', '`', 'code'); break;
      case 'quote': applyLineTransform(toggleQuote); break;
      case 'ul': applyLineTransform(listTransform('ul')); break;
      case 'ol': applyLineTransform(listTransform('ol')); break;
      case 'task': applyLineTransform(listTransform('task')); break;
      case 'link': insertLink(); break;
      case 'codeblock': insertCodeBlock(); break;
      case 'table': insertTable(); break;
      case 'hr': insertHr(); break;
      case 'format': formatCurrentDocument(); break;
      default: break;
    }
  }

  /* ======================================================================
   * 9. 文内搜索
   * ==================================================================== */
  function updateSearchCount() {
    const total = state.search.matches.length;
    if (!state.search.query) { els.searchCount.textContent = '0/0'; return; }
    if (!total) { els.searchCount.textContent = '无结果'; return; }
    els.searchCount.textContent = (state.search.index + 1) + '/' + total;
  }

  function applySearchHighlights(query, opts) {
    opts = opts || {};
    state.search.matches = [];
    const q = String(query || '').trim();
    if (!q) {
      state.search.index = -1;
      updateSearchCount();
      return;
    }
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let queryRe = null;
    try { queryRe = new RegExp(escaped, 'gi'); } catch (e) { queryRe = null; }
    if (!queryRe) { state.search.index = -1; updateSearchCount(); return; }
    const walker = document.createTreeWalker(els.preview, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent || parent.closest('.code-head, script, style')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);

    const marks = [];
    nodes.forEach((node) => {
      const text = node.nodeValue;
      let pos = 0;
      let found = false;
      const frag = document.createDocumentFragment();
      queryRe.lastIndex = 0;
      let m;
      while ((m = queryRe.exec(text)) !== null) {
        const idx = m.index;
        const matched = m[0];
        if (!matched.length) { queryRe.lastIndex++; continue; }
        found = true;
        if (idx > pos) frag.appendChild(document.createTextNode(text.slice(pos, idx)));
        const mark = document.createElement('mark');
        mark.className = 'search-hit';
        mark.textContent = matched;
        frag.appendChild(mark);
        marks.push(mark);
        pos = idx + matched.length;
      }
      if (found) {
        if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
        if (node.parentNode) node.parentNode.replaceChild(frag, node);
      }
    });

    state.search.matches = marks;
    if (!marks.length) {
      state.search.index = -1;
      updateSearchCount();
      return;
    }
    const targetIndex = clamp(typeof opts.index === 'number' ? opts.index : 0, 0, marks.length - 1);
    focusMatch(targetIndex, !!opts.scroll);
  }

  function focusMatch(index, scroll) {
    const marks = state.search.matches;
    if (!marks.length) return;
    const len = marks.length;
    state.search.index = ((index % len) + len) % len;
    marks.forEach((m, k) => m.classList.toggle('current', k === state.search.index));
    updateSearchCount();
    if (scroll !== false) {
      const mark = marks[state.search.index];
      const sc = els.previewScroll;
      const mRect = mark.getBoundingClientRect();
      const scRect = sc.getBoundingClientRect();
      const target = sc.scrollTop + (mRect.top - scRect.top) - sc.clientHeight * 0.35;
      sc.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
    }
  }

  function openSearch() {
    const fromEdit = state.mode === 'edit';
    if (fromEdit) setMode('split');
    state.search.open = true;
    els.searchBar.hidden = false;
    els.btnSearch.classList.add('active');
    els.searchInput.focus();
    els.searchInput.select();
    if (els.searchInput.value) {
      state.search.query = els.searchInput.value;
      const rerun = () => renderPreview({ searchScroll: true, searchIndex: 0 });
      if (fromEdit) requestAnimationFrame(() => requestAnimationFrame(rerun));
      else rerun();
    }
  }

  function closeSearch(opts) {
    opts = opts || {};
    const had = !!state.search.query;
    state.search.open = false;
    els.searchBar.hidden = true;
    els.btnSearch.classList.remove('active');
    state.search.query = '';
    state.search.matches = [];
    state.search.index = -1;
    updateSearchCount();
    if (!opts.silent && had) renderPreview();
  }

  /* ======================================================================
   * 10. 设置与主题
   * ==================================================================== */
  function getDefaultSettings() {
    let prefersDark = false;
    try { prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { /* ignore */ }
    return { theme: prefersDark ? 'dark' : 'light', themeAuto: true, font: 'sans', fontSize: 17, width: 760, lineHeight: 1.8, splitRatio: 0.46, updateRepo: DEFAULT_UPDATE_REPO, updateApiBase: DEFAULT_UPDATE_API };
  }

  function loadSettings() {
    const defaults = getDefaultSettings();
    let saved = {};
    try { saved = JSON.parse(safeGet(SETTINGS_KEY) || '{}') || {}; } catch (e) { saved = {}; }
    const s = Object.assign({}, defaults, saved);
    // 未显式选择过主题（或选择跟随系统）时，themeAuto 保持 true，后续跟随系统配色变化
    s.themeAuto = saved.themeAuto === true || saved.theme === undefined;
    if (['light', 'dark', 'sepia'].indexOf(s.theme) === -1) s.theme = defaults.theme;
    if (['sans', 'serif'].indexOf(s.font) === -1) s.font = 'sans';
    s.fontSize = clamp(Number(s.fontSize) || 17, 14, 22);
    s.width = clamp(Number(s.width) || 760, 600, 980);
    s.lineHeight = clamp(Number(s.lineHeight) || 1.8, 1.5, 2.1);
    s.splitRatio = clamp(Number(s.splitRatio) || 0.46, 0.28, 0.72);
    // 更新源配置：仓库支持 "owner/repo" 或完整 GitHub 地址；API 基础地址仅允许 https
    if (typeof s.updateRepo !== 'string' || !normalizeRepo(s.updateRepo)) s.updateRepo = defaults.updateRepo;
    if (typeof s.updateApiBase !== 'string' || !/^https:\/\/[^\s]+$/i.test(s.updateApiBase)) s.updateApiBase = defaults.updateApiBase;
    state.settings = s;
  }

  function saveSettings() {
    safeSet(SETTINGS_KEY, JSON.stringify(state.settings));
  }

  function applySettings() {
    const s = state.settings;
    const root = document.documentElement;
    root.setAttribute('data-theme', s.theme);
    root.style.setProperty('--reader-font', s.font === 'serif' ? 'var(--font-serif)' : 'var(--font-sans)');
    root.style.setProperty('--reader-font-size', s.fontSize + 'px');
    root.style.setProperty('--reader-width', s.width + 'px');
    root.style.setProperty('--reader-line-height', String(s.lineHeight));
    els.main.style.setProperty('--split-ratio', String(s.splitRatio));
    updateResizerAria();

    $$('[data-theme-opt]', els.settingsPanel).forEach((b) => {
      const on = b.dataset.themeOpt === s.theme;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    $$('[data-font-opt]', els.settingsPanel).forEach((b) => {
      const on = b.dataset.fontOpt === s.font;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    els.fontSizeRange.value = String(s.fontSize);
    els.fontSizeValue.textContent = s.fontSize + ' px';
    els.contentWidthRange.value = String(s.width);
    els.contentWidthValue.textContent = s.width + ' px';
    els.lineHeightRange.value = String(s.lineHeight);
    els.lineHeightValue.textContent = String(Number(s.lineHeight));

    els.btnTheme.innerHTML = '<span class="ico" aria-hidden="true">' + (s.theme === 'dark' ? ICONS.sun : ICONS.moon) + '</span>';
    setTooltip(els.btnTheme, s.theme === 'dark' ? '切换到浅色主题' : '切换到深色主题', '在浅色与深色之间切换；护眼及其他外观在阅读设置中调整');
  }

  function toggleTheme() {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
    state.settings.themeAuto = false;
    saveSettings();
    applySettings();
  }

  let focusBeforeSettings = null;
  function setInert(el, on) {
    if (!el) return;
    if (on) el.setAttribute('inert', '');
    else el.removeAttribute('inert');
  }

  function getFocusable(container) {
    if (!container) return [];
    return $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', container)
      .filter((el) => !el.disabled && !el.hidden && el.getAttribute('aria-hidden') !== 'true' && el.offsetParent !== null);
  }

  function trapTabKey(e, container) {
    if (e.key !== 'Tab' || !container) return false;
    const items = getFocusable(container);
    if (!items.length) { e.preventDefault(); return true; }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey) {
      if (active === first || !container.contains(active)) { e.preventDefault(); last.focus(); }
    } else if (active === last || !container.contains(active)) {
      e.preventDefault(); first.focus();
    }
    return true;
  }

  function openSettings() {
    focusBeforeSettings = document.activeElement;
    setInert(els.settingsPanel, false);
    els.settingsPanel.classList.add('open');
    els.settingsPanel.setAttribute('aria-hidden', 'false');
    els.settingsBackdrop.classList.add('open');
    els.btnSettings.classList.add('active');
    els.btnSettings.setAttribute('aria-expanded', 'true');
    closeExportMenu();
    els.settingsClose.focus();
  }

  function closeSettings() {
    const wasOpen = els.settingsPanel.classList.contains('open');
    els.settingsPanel.classList.remove('open');
    els.settingsPanel.setAttribute('aria-hidden', 'true');
    setInert(els.settingsPanel, true);
    els.settingsBackdrop.classList.remove('open');
    els.btnSettings.classList.remove('active');
    els.btnSettings.setAttribute('aria-expanded', 'false');
    if (wasOpen) {
      const back = (focusBeforeSettings && document.contains(focusBeforeSettings)) ? focusBeforeSettings : els.btnSettings;
      try { back.focus(); } catch (e) { /* ignore */ }
      focusBeforeSettings = null;
    }
  }

  /* ======================================================================
   * 11. 导出（Markdown / 独立 HTML / 打印 / 复制）
   * ==================================================================== */
  function safeFileName(name) {
    return String(name || 'document').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'document';
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fall through */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  const EXPORT_CSS = [
    ':root{color-scheme:light}',
    '*{box-sizing:border-box}',
    'body{margin:0;background:#fff;color:#1f2328;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;}',
    '.markdown-body{max-width:780px;margin:0 auto;padding:56px 32px 96px;font-size:17px;line-height:1.8;word-break:break-word;}',
    '.markdown-body h1,.markdown-body h2,.markdown-body h3,.markdown-body h4{margin:1.8em 0 .7em;line-height:1.35;font-weight:700;}',
    '.markdown-body h1{font-size:1.9em;margin-top:0;padding-bottom:.4em;border-bottom:1px solid #e6e8ec;}',
    '.markdown-body h2{font-size:1.42em;padding-bottom:.3em;border-bottom:1px solid #e6e8ec;}',
    '.markdown-body h3{font-size:1.2em}',
    '.markdown-body p{margin:.9em 0}',
    '.markdown-body a{color:#4f46e5;text-decoration:none;border-bottom:1px solid rgba(79,70,229,.35)}',
    '.markdown-body ul,.markdown-body ol{padding-left:1.6em;margin:.85em 0}',
    '.markdown-body li{margin:.3em 0}',
    '.markdown-body li>p{margin:.35em 0}',
    '.markdown-body blockquote{margin:1.2em 0;padding:.6em 1.1em;border-left:3px solid #c7cdd6;background:rgba(79,70,229,.05);border-radius:0 8px 8px 0;color:#545d68}',
    '.markdown-body hr{border:0;height:1px;background:#e6e8ec;margin:2em 0}',
    '.markdown-body .md-code{font-family:Consolas,"Liberation Mono",Menlo,monospace;font-size:.85em;padding:.16em .42em;border-radius:5px;background:#f7f8fa;border:1px solid #e2e6eb}',
    '.code-block{margin:1.3em 0;border:1px solid #e2e6eb;border-radius:10px;background:#f7f8fa;overflow:hidden}',
    '.code-head{display:flex;justify-content:space-between;padding:5px 14px;background:#eef1f5;border-bottom:1px solid #e2e6eb;font:11px Consolas,monospace;letter-spacing:.06em;text-transform:uppercase;color:#858d99}',
    '.code-copy{display:none}',
    '.code-block pre{margin:0;padding:14px 16px;overflow-x:auto;font:13.5px/1.68 Consolas,"Liberation Mono",Menlo,monospace}',
    '.code-block pre code{font:inherit;white-space:pre}',
    '.tok-kw{color:#7c3aed;font-weight:600}.tok-str{color:#0a7d3b}.tok-num{color:#b45309}.tok-com{color:#8a919b;font-style:italic}.tok-fn{color:#1d4ed8}.tok-var{color:#b91c1c}.tok-op{color:#475569}.tok-tag{color:#2563eb}.tok-attr{color:#7c3aed}.tok-punc{color:#5b6472}',
    '.table-wrap{margin:1.3em 0;border:1px solid #e6e8ec;border-radius:10px;overflow-x:auto}',
    'table{width:100%;border-collapse:collapse;font-size:.92em}',
    'th,td{padding:9px 14px;border-bottom:1px solid #e6e8ec;text-align:left;vertical-align:top}',
    'th{background:#f6f7f9;font-weight:600;color:#545d68}',
    'tbody tr:last-child td{border-bottom:0}',
    '.align-center{text-align:center}.align-right{text-align:right}.align-left{text-align:left}',
    '.callout{margin:1.25em 0;padding:.78em 1.05em;border:1px solid #e6e8ec;border-left:4px solid #2563eb;border-radius:4px 10px 10px 4px;background:#f6f7f9}',
    '.callout-title{font-weight:700;font-size:.88em;color:#2563eb;margin-bottom:.25em}',
    '.callout-tip{border-left-color:#0f8a5f}.callout-tip .callout-title{color:#0f8a5f}',
    '.callout-warning{border-left-color:#b45309}.callout-warning .callout-title{color:#b45309}',
    '.callout-caution{border-left-color:#dc2626}.callout-caution .callout-title{color:#dc2626}',
    '.callout-important{border-left-color:#7c3aed}.callout-important .callout-title{color:#7c3aed}',
    '.task-list{list-style:none;padding-left:1.25em}',
    '.task-item{position:relative}.task-item>input{position:absolute;left:-1.3em;top:.42em}',
    '.footnotes{margin-top:2.6em;padding-top:.9em;border-top:1px solid #e6e8ec;font-size:.88em;color:#545d68}',
    '.footnotes hr{display:none}',
    '.fn-ref{font-size:.78em;line-height:0;vertical-align:super}',
    '.fn-ref a{text-decoration:none;border-bottom:0}',
    '.fn-back{margin-left:.35em;text-decoration:none;border-bottom:0}',
    '.md-mark{background:rgba(255,213,79,.42);padding:.05em .22em;border-radius:4px}',
    'img{max-width:100%;height:auto;border-radius:8px}',
    '@media print{body{padding:0}.markdown-body{max-width:none;padding:0;font-size:11.5pt}}'
  ].join('\n');

  function buildExportHtml(doc) {
    const rendered = MdReader.render(doc.content);
    return '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="UTF-8">\n'
      + '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n'
      + '<title>' + escapeHtml(doc.name) + '</title>\n<style>\n' + EXPORT_CSS + '\n</style>\n</head>\n<body>\n'
      + '<article class="markdown-body">\n' + rendered.html + '\n</article>\n</body>\n</html>\n';
  }

  function handleExport(action) {
    const doc = currentDoc();
    if (!doc) return;
    if (action === 'md') {
      downloadFile(safeFileName(doc.name) + '.md', doc.content, 'text/markdown;charset=utf-8');
      toast('已导出 Markdown');
    } else if (action === 'html') {
      downloadFile(safeFileName(doc.name) + '.html', buildExportHtml(doc), 'text/html;charset=utf-8');
      toast('已导出独立 HTML');
    } else if (action === 'print') {
      flushPendingRender();
      closeExportMenu();
      window.print();
    } else if (action === 'copy') {
      copyText(doc.content).then((ok) => toast(ok ? '已复制 Markdown 全文' : '复制失败，请手动选择复制'));
    }
  }

  /* ======================================================================
   * 12. 视图模式 / 侧栏 / 聚焦 / 弹层
   * ==================================================================== */
  function updateResizerAria() {
    if (!els.paneResizer || !state.settings) return;
    els.paneResizer.setAttribute('aria-valuenow', String(Math.round(state.settings.splitRatio * 100)));
  }

  function setSplitRatio(ratio, persist) {
    state.settings.splitRatio = clamp(ratio, 0.28, 0.72);
    els.main.style.setProperty('--split-ratio', String(state.settings.splitRatio));
    updateResizerAria();
    if (persist) saveSettings();
  }

  function setMode(mode) {
    if (['read', 'split', 'edit'].indexOf(mode) === -1 || state.mode === mode) return;
    state.mode = mode;
    els.app.dataset.mode = mode;
    els.modeBtns.forEach((btn) => {
      const on = btn.dataset.mode === mode;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    if (state.renderTimer) flushPendingRender();
    if (mode === 'edit' && state.search.open) closeSearch();
    requestAnimationFrame(() => {
      if (state.mode === 'split') {
        const emax = els.editor.scrollHeight - els.editor.clientHeight;
        const pmax = els.previewScroll.scrollHeight - els.previewScroll.clientHeight;
        if (pmax > 0 && emax > 0) els.previewScroll.scrollTop = (els.editor.scrollTop / emax) * pmax;
      }
      updateScrollState();
    });
  }

  function toggleReadEdit() {
    if (state.mode === 'read') setMode('split');
    else setMode('read');
  }

  function syncSidebarState() {
    const hidden = state.sidebarCollapsed || state.focus;
    els.app.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
    els.btnToggleSidebar.setAttribute('aria-expanded', String(!hidden));
    setInert(els.sidebar, hidden);
  }

  function setSidebarCollapsed(collapsed) {
    state.sidebarCollapsed = !!collapsed;
    syncSidebarState();
  }

  function toggleSidebar() {
    if (state.focus) {
      // 专注模式下点侧栏按钮：退出专注并恢复进入前的折叠状态（与 Esc / F 退出行为一致）
      toggleFocus(false);
      return;
    }
    setSidebarCollapsed(!state.sidebarCollapsed);
  }

  function toggleFocus(force) {
    const next = typeof force === 'boolean' ? force : !state.focus;
    if (next === state.focus) return;
    state.focus = next;
    els.app.classList.toggle('focus-mode', state.focus);
    els.btnFocus.classList.toggle('active', state.focus);
    els.btnFocus.setAttribute('aria-pressed', String(state.focus));
    syncSidebarState();
    toast(state.focus ? '已进入专注模式，按 F 或 Esc 退出' : '已退出专注模式');
  }

  function toggleExportMenu(force) {
    const open = typeof force === 'boolean' ? force : els.exportMenu.hidden;
    els.exportMenu.hidden = !open;
    els.btnExport.setAttribute('aria-expanded', String(open));
    if (open) {
      const first = els.exportMenu.querySelector('.menu-item');
      if (first) first.focus();
    }
  }
  function closeExportMenu() { toggleExportMenu(false); }

  let focusBeforeShortcuts = null;
  function openShortcuts() {
    focusBeforeShortcuts = document.activeElement;
    els.shortcutsModal.hidden = false;
    els.shortcutsClose.focus();
  }
  function closeShortcuts() {
    const wasOpen = !els.shortcutsModal.hidden;
    els.shortcutsModal.hidden = true;
    if (wasOpen) {
      const back = (focusBeforeShortcuts && document.contains(focusBeforeShortcuts)) ? focusBeforeShortcuts : els.btnShortcuts;
      try { back.focus(); } catch (e) { /* ignore */ }
      focusBeforeShortcuts = null;
    }
  }

  /* ======================================================================
   * 13. 窗口关闭交互（最小化到托盘 / 直接关闭 / 记住选择）
   * 
   * 说明：MdReader DEMO 是纯浏览器页面，没有真正的系统托盘与进程。
   * 这里用「托盘浮标」模拟最小化到托盘，用「已退出遮罩 + window.close()」
   * 模拟直接关闭；配置字段与桌面端约定保持一致：
   *   close_action: 'minimize_to_tray' | 'exit_app'
   *   remember_choice: boolean
   * 配置原子写入 localStorage['mdreader.windowConfig']（单次 setItem 写整串 JSON）。
   * ==================================================================== */
  const CLOSE_ACTIONS = ['minimize_to_tray', 'exit_app'];

  function getDefaultWindowConfig() {
    return { close_action: 'minimize_to_tray', remember_choice: false };
  }

  function loadWindowConfig() {
    let saved = {};
    try { saved = JSON.parse(safeGet(WINDOW_CONFIG_KEY) || '{}') || {}; } catch (e) { saved = {}; }
    const cfg = getDefaultWindowConfig();
    if (CLOSE_ACTIONS.indexOf(saved.close_action) !== -1) cfg.close_action = saved.close_action;
    cfg.remember_choice = saved.remember_choice === true;
    state.windowConfig = cfg;
    return cfg;
  }

  function saveWindowConfig(patch) {
    const prev = Object.assign({}, state.windowConfig);
    const next = Object.assign({}, state.windowConfig, patch || {});
    if (CLOSE_ACTIONS.indexOf(next.close_action) === -1) next.close_action = 'minimize_to_tray';
    next.remember_choice = next.remember_choice === true;
    state.windowConfig = next;
    const ok = safeSet(WINDOW_CONFIG_KEY, JSON.stringify(next));
    if (!ok) {
      state.windowConfig = prev;
      toast('本地存储不可用，关闭设置仅在本次会话生效');
    }
    applyWindowConfigUi();
    return ok;
  }

  function applyWindowConfigUi() {
    const cfg = state.windowConfig || getDefaultWindowConfig();
    els.winActionBtns.forEach((b) => {
      const on = b.dataset.closeActionOpt === cfg.close_action;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    if (els.rememberChoiceToggle) els.rememberChoiceToggle.checked = cfg.remember_choice;
  }

  let focusBeforeClose = null;
  function openCloseModal() {
    focusBeforeClose = document.activeElement;
    els.closeRemember.checked = false;
    els.closeModal.hidden = false;
    els.closeChoiceTray.focus();
  }

  function closeCloseModal(restoreFocus) {
    const wasOpen = !els.closeModal.hidden;
    els.closeModal.hidden = true;
    if (wasOpen && restoreFocus !== false) {
      const back = (focusBeforeClose && document.contains(focusBeforeClose)) ? focusBeforeClose : els.btnCloseApp;
      try { back.focus(); } catch (e) { /* ignore */ }
    }
    if (restoreFocus !== false) focusBeforeClose = null;
  }

  /** 点击右上角关闭按钮：已记住选择则直接执行，否则弹出选择框 */
  function requestCloseApp() {
    const cfg = state.windowConfig || loadWindowConfig();
    if (cfg.remember_choice) { executeCloseAction(cfg.close_action); return; }
    openCloseModal();
  }

  function chooseCloseAction(action, remember) {
    if (CLOSE_ACTIONS.indexOf(action) === -1) return;
    if (remember) saveWindowConfig({ close_action: action, remember_choice: true });
    closeCloseModal(false);
    executeCloseAction(action);
  }

  function executeCloseAction(action) {
    if (action === 'exit_app') exitApp();
    else minimizeToTray();
  }

  function hideAppChrome() {
    closeSettings();
    closeExportMenu();
    closeShortcuts();
    closeCloseModal(false);
    closeAbout();
  }

  /** 最小化到托盘：隐藏主界面，显示右下角托盘浮标，点击可恢复 */
  function minimizeToTray() {
    flushDraftSave();
    hideAppChrome();
    state.minimized = true;
    els.app.hidden = true;
    els.app.setAttribute('aria-hidden', 'true');
    els.trayDock.hidden = false;
    els.trayRestore.focus();
  }

  function restoreFromTray() {
    if (!state.minimized) return;
    state.minimized = false;
    els.trayDock.hidden = true;
    els.app.hidden = false;
    els.app.removeAttribute('aria-hidden');
    els.btnCloseApp.focus();
  }

  /** 直接关闭：桌面版通知宿主真正退出；浏览器尝试 window.close()，被拒绝时展示"已退出"界面 */
  function exitApp() {
    flushDraftSave();
    if (isDesktopHost()) {
      sendHostCommand('exit-app');
      return;
    }
    let closed = false;
    try { window.close(); closed = !!window.closed; } catch (e) { closed = false; }
    if (closed) return;
    setTimeout(() => {
      if (window.closed) return;
      hideAppChrome();
      state.minimized = false;
      els.trayDock.hidden = true;
      els.app.hidden = true;
      els.app.setAttribute('aria-hidden', 'true');
      els.closedScreen.hidden = false;
      els.closedReopen.focus();
    }, 60);
  }

  /* ======================================================================
   * 14. 关于与版本更新（GitHub Release）
   * ==================================================================== */
  function normalizeRepo(input) {
    let s = String(input == null ? '' : input).trim();
    if (!s) return '';
    s = s.replace(/^https?:\/\//i, '').replace(/^github\.com\//i, '').replace(/\.git$/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
    const m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(s);
    return m ? (m[1] + '/' + m[2]) : '';
  }

  function normalizeVersion(v) {
    return String(v == null ? '' : v).trim().replace(/^v/i, '');
  }

  /**
   * 版本比较（a > b 返回 1，等于返回 0，小于返回 -1）
   * 支持语义化版本（1.2.0、v1.10.0）与日期构建号（20261220-001，同一天递增比较）
   * 同一数字前缀下，带字母后缀（1.2.0-beta）视为预发布版，小于正式版 1.2.0
   */
  function compareVersions(a, b) {
    const na = normalizeVersion(a).split(/[.\-+_]/).filter(Boolean);
    const nb = normalizeVersion(b).split(/[.\-+_]/).filter(Boolean);
    let i = 0;
    while (i < na.length && i < nb.length && /^\d+$/.test(na[i]) && /^\d+$/.test(nb[i])) {
      const d = Number(na[i]) - Number(nb[i]);
      if (d !== 0) return d > 0 ? 1 : -1;
      i++;
    }
    const aRest = na.length - i;
    const bRest = nb.length - i;
    if (aRest === 0 && bRest === 0) return 0;
    if (aRest > 0 && bRest === 0) return /^\d+$/.test(na[i]) ? 1 : -1;
    if (aRest === 0 && bRest > 0) return /^\d+$/.test(nb[i]) ? -1 : 1;
    const ra = na.slice(i).join('.');
    const rb = nb.slice(i).join('.');
    if (ra === rb) return 0;
    return ra > rb ? 1 : -1;
  }

  function getUpdateToken() {
    try { return window.sessionStorage.getItem(UPDATE_TOKEN_KEY) || ''; } catch (e) { return ''; }
  }
  function setUpdateToken(v) {
    try {
      if (v) window.sessionStorage.setItem(UPDATE_TOKEN_KEY, v);
      else window.sessionStorage.removeItem(UPDATE_TOKEN_KEY);
    } catch (e) { /* ignore */ }
  }

  function buildUpdateRequest() {
    const s = state.settings || getDefaultSettings();
    const repo = normalizeRepo(s.updateRepo) || DEFAULT_UPDATE_REPO;
    const api = String(s.updateApiBase || DEFAULT_UPDATE_API).replace(/\/+$/, '');
    return { repo, url: api + '/repos/' + repo + '/releases/latest', releasesUrl: 'https://github.com/' + repo + '/releases' };
  }

  function normalizeRelease(data) {
    const assets = Array.isArray(data && data.assets) ? data.assets : [];
    const pkg = assets.find((a) => /\.zip$/i.test(a.name || '')) || assets[0] || null;
    return {
      tag: normalizeVersion((data && (data.tag_name || data.name)) || ''),
      name: String((data && (data.name || data.tag_name)) || ''),
      publishedAt: String((data && data.published_at) || ''),
      notes: String((data && data.body) || '').slice(0, 4000),
      htmlUrl: String((data && data.html_url) || ''),
      asset: pkg ? { name: String(pkg.name || ''), size: Number(pkg.size) || 0, url: String(pkg.browser_download_url || '') } : null
    };
  }

  /** 查询 GitHub 最新 Release；网络异常、限流、无 Release 都返回结构化原因而不是抛错 */
  async function fetchLatestRelease() {
    const req = buildUpdateRequest();
    const token = getUpdateToken();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) { /* ignore */ } }, UPDATE_TIMEOUT) : 0;
    try {
      const headers = { Accept: 'application/vnd.github+json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      const res = await fetch(req.url, { headers, signal: ctrl ? ctrl.signal : undefined, cache: 'no-store' });
      if (res.status === 404) return { ok: false, code: 'no_release', repo: req.repo, releasesUrl: req.releasesUrl, message: '仓库尚未发布 Release，或仓库地址不存在' };
      if (res.status === 403 || res.status === 429) {
        const remain = res.headers.get('x-ratelimit-remaining');
        return { ok: false, code: 'rate_limit', repo: req.repo, releasesUrl: req.releasesUrl, message: 'GitHub API 访问受限（' + (remain === '0' ? '未认证请求每小时 60 次已用尽' : 'HTTP ' + res.status) + '），请稍后重试或配置个人访问令牌' };
      }
      if (!res.ok) return { ok: false, code: 'http_' + res.status, repo: req.repo, releasesUrl: req.releasesUrl, message: 'GitHub 返回 HTTP ' + res.status };
      const data = await res.json();
      return { ok: true, repo: req.repo, releasesUrl: req.releasesUrl, release: normalizeRelease(data) };
    } catch (err) {
      const aborted = !!(err && err.name === 'AbortError');
      return {
        ok: false,
        code: aborted ? 'timeout' : 'network',
        repo: req.repo,
        releasesUrl: req.releasesUrl,
        message: aborted ? ('请求超时（' + Math.round(UPDATE_TIMEOUT / 1000) + ' 秒），请检查网络后重试') : '无法连接 GitHub（离线或被网络策略拦截），可手动前往 Releases 页面下载'
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function checkForUpdates() {
    if (state.updateState.loading) return null;
    state.updateState.loading = true;
    renderUpdateResult({ code: 'loading', message: '正在连接 GitHub 检查最新版本…' });
    const r = await fetchLatestRelease();
    state.updateState.loading = false;
    state.updateState.checked = true;
    if (!r.ok) {
      state.updateState.result = null;
      renderUpdateResult(r);
      return r;
    }
    const rel = r.release;
    const cmp = compareVersions(rel.tag, APP_VERSION);
    const result = {
      code: cmp > 0 ? 'update_available' : 'up_to_date',
      current: APP_VERSION,
      latest: rel.tag,
      release: rel,
      repo: r.repo,
      releasesUrl: r.releasesUrl
    };
    state.updateState.result = result;
    renderUpdateResult(result);
    return result;
  }

  function formatBytes(n) {
    if (!n) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }

  function renderUpdateResult(r) {
    const box = els.updateResult;
    if (!box) return;
    const repoInfo = buildUpdateRequest();
    const releasesUrl = (r && r.releasesUrl) || repoInfo.releasesUrl;
    const link = (href, text, icon) => '<a class="about-link" href="' + escapeAttr(href) + '" target="_blank" rel="noopener noreferrer">' + (icon ? '<span class="ico">' + icon + '</span>' : '') + escapeHtml(text) + '</a>';
    if (!r || r.code === 'idle') {
      box.dataset.state = 'idle';
      box.innerHTML = '<p class="update-msg">' + escapeHtml((r && r.message) || '点击「检查更新」从 GitHub 获取最新 Release 信息（仅在你点击时联网）。') + '</p>';
      return;
    }
    if (r.code === 'loading') {
      box.dataset.state = 'loading';
      box.innerHTML = '<p class="update-msg"><span class="ico spin">' + ICONS.loaderCircle + '</span>' + escapeHtml(r.message) + '</p>';
      return;
    }
    if (r.code === 'up_to_date') {
      box.dataset.state = 'ok';
      box.innerHTML = '<p class="update-msg update-ok"><span class="ico">' + ICONS.circleCheck + '</span>已是最新版本（当前 v' + escapeHtml(r.current) + '，最新 Release v' + escapeHtml(r.latest || r.current) + '）</p>'
        + '<div class="update-actions">' + (r.release && r.release.htmlUrl ? link(r.release.htmlUrl, '查看 Release 页面', ICONS.externalLink) : '') + '</div>';
      return;
    }
    if (r.code === 'update_available') {
      const rel = r.release || {};
      const date = rel.publishedAt ? rel.publishedAt.slice(0, 10) : '';
      let html = '<p class="update-msg update-new"><span class="ico">' + ICONS.package + '</span>发现新版本 <b>v' + escapeHtml(rel.tag) + '</b>（当前 v' + escapeHtml(r.current) + '）' + (date ? ' · 发布于 ' + escapeHtml(date) : '') + '</p>';
      if (rel.notes) html += '<div class="update-notes">' + escapeHtml(rel.notes) + '</div>';
      html += '<div class="update-actions">';
      if (rel.asset && /^https?:\/\//i.test(rel.asset.url)) html += link(rel.asset.url, '下载 ' + rel.asset.name + (rel.asset.size ? '（' + formatBytes(rel.asset.size) + '）' : ''), ICONS.download);
      if (rel.htmlUrl) html += link(rel.htmlUrl, '查看 Release 页面', ICONS.externalLink);
      html += '</div>';
      box.dataset.state = 'new';
      box.innerHTML = html;
      return;
    }
    // 失败：限流 / 超时 / 离线 / 无 Release / 其他 HTTP 错误
    box.dataset.state = 'error';
    box.innerHTML = '<p class="update-msg update-err"><span class="ico">' + ICONS.triangleAlert + '</span>' + escapeHtml(r.message || '检查更新失败') + '</p>'
      + '<div class="update-actions">' + link(releasesUrl, '手动前往 Releases 页面', ICONS.externalLink) + '</div>';
  }

  function syncAboutForm() {
    const s = state.settings || getDefaultSettings();
    if (els.updateRepoInput) els.updateRepoInput.value = s.updateRepo || DEFAULT_UPDATE_REPO;
    if (els.updateApiInput) els.updateApiInput.value = s.updateApiBase || DEFAULT_UPDATE_API;
    if (els.updateTokenInput) els.updateTokenInput.value = getUpdateToken();
    if (els.aboutRepoLink) {
      const repo = normalizeRepo(s.updateRepo) || DEFAULT_UPDATE_REPO;
      els.aboutRepoLink.href = 'https://github.com/' + repo;
      els.aboutRepoLink.textContent = 'github.com/' + repo;
    }
    if (els.aboutVersion) {
      const build = document.querySelector('meta[name="mdreader-build"]');
      els.aboutVersion.textContent = 'v' + APP_VERSION + (build && build.content ? ' · 构建 ' + build.content : '');
    }
  }

  let focusBeforeAbout = null;
  function openAbout() {
    // 从设置抽屉进入时先关闭抽屉（焦点回到设置按钮），再记录来源焦点
    if (els.settingsPanel.classList.contains('open')) closeSettings();
    focusBeforeAbout = document.activeElement;
    syncAboutForm();
    syncDefaultAppUi();
    els.aboutModal.hidden = false;
    if (!state.updateState.checked && !state.updateState.loading) {
      renderUpdateResult({ code: 'idle', message: '点击「检查更新」从 GitHub 获取最新 Release 信息（仅在你点击时联网）。' });
    } else if (state.updateState.result) {
      renderUpdateResult(state.updateState.result);
    }
    els.aboutClose.focus();
  }

  function closeAbout() {
    const wasOpen = els.aboutModal && !els.aboutModal.hidden;
    if (els.aboutModal) els.aboutModal.hidden = true;
    if (wasOpen) {
      const back = (focusBeforeAbout && document.contains(focusBeforeAbout)) ? focusBeforeAbout : els.btnAbout;
      try { back.focus(); } catch (e) { /* ignore */ }
      focusBeforeAbout = null;
    }
  }

  /* ======================================================================
   * 14.5 桌面宿主集成（单文件 exe）：文件打开与默认程序引导
   * 说明：仅当宿主注入了 window.__MDREADER_HOST_INIT__ 时启用；
   *       浏览器 / 静态网页模式下默认程序入口显示为不可用提示，不影响现有功能。
   * ==================================================================== */
  function isDesktopHost() {
    return !!(state.desktop && state.desktop.active);
  }

  function sendHostCommand(command) {
    try {
      if (window.ipc && typeof window.ipc.postMessage === 'function') {
        window.ipc.postMessage(String(command));
        return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  /** 打开本地文件：桌面端走宿主原生对话框（能拿到绝对路径，供相对图片解析）；网页版用文件选择框 */
  function requestOpenLocalFile() {
    if (isDesktopHost() && sendHostCommand('open-files')) return;
    if (els.fileInput) els.fileInput.click();
  }

  function desktopStatusIsDefault(status) {
    if (!status) return false;
    // 仅当 .md 与 .markdown 均为 MdReader 时才视为完全默认；旧宿主状态无扩展字段时回退 isDefault
    if (status.md && status.markdown) {
      return !!(status.md.isDefault === true && status.markdown.isDefault === true);
    }
    return status.isDefault === true;
  }

  function desktopIsDefaultNow() {
    return !!(isDesktopHost() && desktopStatusIsDefault(state.desktop.status));
  }

  function syncDefaultAppUi() {
    const d = state.desktop || { active: false };
    const status = d.status || null;
    const isDefault = !!(d.active && desktopStatusIsDefault(status));

    if (els.aboutDefaultAppStatus) {
      if (!d.active) {
        els.aboutDefaultAppStatus.textContent = '当前为网页预览模式；Windows 桌面版可将 MdReader 设为 .md / .markdown 的默认程序。';
      } else if (isDefault) {
        els.aboutDefaultAppStatus.textContent = 'MdReader 已是 .md / .markdown 文件的默认程序，双击即可直接打开。';
      } else {
        const md = (status && status.md) || {};
        const mk = (status && status.markdown) || {};
        const mdDefault = md.isDefault === true;
        const mkDefault = mk.isDefault === true;
        const currentMd = md.appName && md.appName !== '未设置' ? md.appName : '';
        const currentMk = mk.appName && mk.appName !== '未设置' ? mk.appName : '';
        let detail = '';
        if (mdDefault && !mkDefault) {
          detail = '当前 .md 已由 MdReader 打开；.markdown 默认程序：' + (currentMk || '其他程序') + '。';
        } else if (!mdDefault && mkDefault) {
          detail = '当前 .markdown 已由 MdReader 打开；.md 默认程序：' + (currentMd || '其他程序') + '。';
        } else {
          detail = (currentMd ? '当前 .md 默认程序：' + currentMd + '。' : '尚未设置 .md 文件的默认程序。')
            + (currentMk ? '当前 .markdown 默认程序：' + currentMk + '。' : '尚未设置 .markdown 文件的默认程序。');
        }
        els.aboutDefaultAppStatus.textContent = detail
          + '设为默认后，双击 .md / .markdown 文件即可用 MdReader 打开。';
      }
    }
    if (els.btnAboutSetDefault) {
      els.btnAboutSetDefault.hidden = !d.active || isDefault;
      els.btnAboutSetDefault.disabled = !!(d.active && d.busy);
      els.btnAboutSetDefault.textContent = d.active && d.busy ? '正在打开系统设置…' : '设为默认程序';
    }
    if (els.defaultAppPromptSet) {
      els.defaultAppPromptSet.disabled = !!(d.active && d.busy);
      els.defaultAppPromptSet.textContent = d.active && d.busy ? '正在打开系统设置…' : '设为默认';
    }
  }

  function desktopPromptVisible() {
    return !!(els.defaultAppPrompt && !els.defaultAppPrompt.hidden);
  }

  function resetDefaultPromptDetails() {
    if (els.defaultAppPromptNote) {
      els.defaultAppPromptNote.hidden = true;
      els.defaultAppPromptNote.textContent = '';
    }
    if (els.defaultAppHelp) els.defaultAppHelp.hidden = true;
    if (els.defaultAppPromptHelp) els.defaultAppPromptHelp.setAttribute('aria-expanded', 'false');
  }

  function markDefaultGuideHandled() {
    if (state.desktop) state.desktop.guideShown = true;
    safeSet(DEFAULT_GUIDE_SEEN_KEY, '1');
  }

  function showDefaultPrompt() {
    if (!isDesktopHost() || desktopIsDefaultNow() || !els.defaultAppPrompt) return;
    if (state.desktop.guideShown) return;
    state.desktop.guideShown = true;
    resetDefaultPromptDetails();
    syncDefaultAppUi();
    els.defaultAppPrompt.hidden = false;
  }

  function hideDefaultPrompt(remember) {
    if (els.defaultAppPrompt) els.defaultAppPrompt.hidden = true;
    if (remember !== false) safeSet(DEFAULT_GUIDE_SEEN_KEY, '1');
  }

  function requestSetDefault() {
    if (!isDesktopHost() || !state.desktop || state.desktop.busy) return;
    markDefaultGuideHandled();
    state.desktop.busy = true;
    if (els.defaultAppPromptNote && desktopPromptVisible()) {
      els.defaultAppPromptNote.textContent = '正在打开 Windows「默认应用」设置：请将 MdReader 设为 .md / .markdown 的默认程序，完成后切回本窗口会自动检测。';
      els.defaultAppPromptNote.hidden = false;
    }
    syncDefaultAppUi();
    if (!sendHostCommand('set-default')) {
      state.desktop.busy = false;
      if (els.defaultAppPromptNote && desktopPromptVisible()) {
        els.defaultAppPromptNote.textContent = '当前环境无法调用 Windows 系统设置，请参考「手动设置方法」完成设置。';
        els.defaultAppPromptNote.hidden = false;
      }
      syncDefaultAppUi();
      toast('无法自动打开系统设置，请手动设置默认程序', 3600);
    }
  }

  function applyDesktopStatus(status) {
    if (!isDesktopHost() || !state.desktop) return;
    const wasDefault = state.desktop.isDefault;
    const wasBusy = state.desktop.busy;
    state.desktop.status = status || {};
    state.desktop.isDefault = desktopStatusIsDefault(status);
    state.desktop.busy = false;
    if (state.desktop.isDefault) {
      if (!wasDefault) {
        markDefaultGuideHandled();
        if (desktopPromptVisible()) hideDefaultPrompt(false);
        resetDefaultPromptDetails();
        toast('已将 MdReader 设为默认程序');
      }
    } else if (wasBusy && els.defaultAppPromptNote && desktopPromptVisible()) {
      els.defaultAppPromptNote.textContent = '暂未检测到完整的默认程序变更：请确认已在系统设置中将 .md 与 .markdown 均设为 MdReader，或查看「手动设置方法」。';
      els.defaultAppPromptNote.hidden = false;
    }
    syncDefaultAppUi();
  }

  function handleSetDefaultResult(result) {
    if (!isDesktopHost() || !state.desktop) return;
    state.desktop.busy = false;
    const ok = !!(result && result.ok);
    if (result && result.status) {
      const wasDefault = state.desktop.isDefault;
      state.desktop.status = result.status;
      state.desktop.isDefault = desktopStatusIsDefault(result.status);
      if (state.desktop.isDefault && !wasDefault) {
        markDefaultGuideHandled();
        if (desktopPromptVisible()) hideDefaultPrompt(false);
        resetDefaultPromptDetails();
        toast('已将 MdReader 设为默认程序');
      }
    }
    if (!ok) {
      const msg = (result && result.error) ? String(result.error) : '未知错误';
      if (els.defaultAppPromptNote && desktopPromptVisible()) {
        els.defaultAppPromptNote.textContent = '打开 Windows 默认应用设置失败：' + msg + '。可参考「手动设置方法」手动选择 MdReader.exe。';
        els.defaultAppPromptNote.hidden = false;
      } else {
        toast('打开系统设置失败：' + msg, 4800);
      }
    } else if (!state.desktop.isDefault && els.defaultAppPromptNote && desktopPromptVisible()) {
      els.defaultAppPromptNote.textContent = '已打开 Windows「默认应用」设置：请选择 MdReader，或按「手动设置方法」在文件属性中指定 MdReader.exe。完成后切回本窗口会自动检测。';
      els.defaultAppPromptNote.hidden = false;
    }
    syncDefaultAppUi();
  }

  function showHostErrors(errors) {
    (Array.isArray(errors) ? errors : []).forEach((err) => {
      if (!err) return;
      const p = String(err.path || '');
      const r = String(err.reason || '无法打开文件');
      toast((p ? '无法打开 ' + p + '：' : '') + r, 4800);
    });
  }

  function openDesktopFiles(files) {
    const list = Array.isArray(files) ? files : [];
    let lastId = null;
    let openedCount = 0;
    let emptyCount = 0;
    list.forEach((file) => {
      if (!file || typeof file.content !== 'string') return;
      const name = String(file.name || '未命名.md');
      const size = Number(file.size) || 0;
      if (size > MAX_FILE_BYTES) {
        toast('文件超过 5 MB，暂不支持：' + name, 3600);
        return;
      }
      if (!file.content.trim()) emptyCount++;
      const filePath = String(file.path || '');
      const imageScope = String(file.imageScope || '');
      const pathKey = filePath.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
      const existing = pathKey
        ? state.docs.find((d) => d.kind === 'local'
          && String(d.desktopPath || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase() === pathKey)
        : null;
      if (existing) {
        existing.name = name;
        existing.content = file.content;
        existing.size = size;
        existing.lastModified = 0;
        existing.imageScope = imageScope;
        lastId = existing.id;
      } else {
        const id = 'desktop-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
        state.docs.push({
          id: id, name: name, kind: 'local', badge: '本地', original: null,
          content: file.content, size: size, lastModified: 0,
          desktopPath: filePath, imageScope: imageScope
        });
        lastId = id;
      }
      openedCount++;
    });
    if (lastId) {
      activateDoc(lastId);
      const openedDoc = state.docs.find((d) => d.id === lastId);
      toast(openedCount > 1 ? '已打开 ' + openedCount + ' 个文件' : '已打开 ' + (openedDoc ? openedDoc.name : '文件'));
      if (emptyCount) toast('有 ' + emptyCount + ' 个文件内容为空');
    }
    return lastId;
  }

  function handleHostFilePayload(payload) {
    if (!isDesktopHost()) return;
    const data = payload || {};
    const opened = openDesktopFiles(data.files);
    showHostErrors(data.errors);
    if (data.launchedWithFile && opened && !state.desktop.isDefault && safeGet(DEFAULT_GUIDE_SEEN_KEY) !== '1') {
      showDefaultPrompt();
    }
  }

  function initDesktopHost() {
    const host = window.__MDREADER_HOST_INIT__;
    if (!host || host.isDesktop !== true) {
      state.desktop = { active: false, status: null, isDefault: false, busy: false, guideShown: false };
      syncDefaultAppUi();
      return;
    }
    state.desktop = {
      active: true,
      version: host.version || '',
      exePath: host.exePath || '',
      status: host.defaultStatus || {},
      isDefault: desktopStatusIsDefault(host.defaultStatus),
      busy: false,
      guideShown: false
    };
    window.MdReaderDesktop = {
      receiveHostFiles: function (payload) { handleHostFilePayload(payload); },
      hostUpdateDefaultStatus: function (status) { applyDesktopStatus(status); },
      hostSetDefaultResult: function (result) { handleSetDefaultResult(result); },
      setDragActive: function (active) { if (els.dropOverlay) els.dropOverlay.hidden = !active; },
      getHostState: function () {
        return {
          isDefault: !!state.desktop.isDefault,
          busy: !!state.desktop.busy,
          guideShown: !!state.desktop.guideShown,
          promptVisible: desktopPromptVisible(),
          guideSeen: safeGet(DEFAULT_GUIDE_SEEN_KEY) === '1',
          docCount: state.docs.length,
          currentName: currentDoc() ? currentDoc().name : ''
        };
      }
    };
    if (Array.isArray(host.files) && host.files.length) openDesktopFiles(host.files);
    showHostErrors(host.errors);
    const shouldGuide = !!(host.launchedWithFile && !state.desktop.isDefault && safeGet(DEFAULT_GUIDE_SEEN_KEY) !== '1');
    if (shouldGuide) setTimeout(showDefaultPrompt, 300);
    syncDefaultAppUi();
  }

  /* ======================================================================
   * 15. 悬浮提示（悬停 / 键盘聚焦时展示按钮名称与用途）
   * ==================================================================== */
  function setTooltip(el, title, desc) {
    if (!el) return;
    el.setAttribute('data-tooltip', title + '|' + (desc || ''));
    el.setAttribute('aria-label', title);
  }

  function initTooltips() {
    if (state.tooltip.el) return state.tooltip.el;
    const tip = document.createElement('div');
    tip.className = 'tooltip';
    tip.id = 'tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    document.body.appendChild(tip);
    state.tooltip.el = tip;

    const hide = () => {
      clearTimeout(state.tooltip.timer);
      tip.hidden = true;
      tip.classList.remove('show');
      state.tooltip.current = null;
    };
    const show = (target) => {
      if (state.tooltip.current === target && !tip.hidden) return;
      const raw = target.getAttribute('data-tooltip') || '';
      if (!raw) return;
      const parts = raw.split('|');
      tip.textContent = '';
      const strong = document.createElement('strong');
      strong.textContent = parts[0] || '';
      tip.appendChild(strong);
      if (parts[1]) {
        const span = document.createElement('span');
        span.textContent = parts[1];
        tip.appendChild(span);
      }
      state.tooltip.current = target;
      tip.hidden = false;
      tip.style.left = '0px';
      tip.style.top = '0px';
      const r = target.getBoundingClientRect();
      const tr = tip.getBoundingClientRect();
      const margin = 8;
      let left = r.left + r.width / 2 - tr.width / 2;
      left = Math.max(margin, Math.min(left, window.innerWidth - tr.width - margin));
      let top = r.bottom + 8;
      let placement = 'bottom';
      if (top + tr.height > window.innerHeight - margin) {
        top = Math.max(margin, r.top - tr.height - 8);
        placement = 'top';
      }
      tip.style.left = Math.round(left) + 'px';
      tip.style.top = Math.round(top) + 'px';
      tip.setAttribute('data-placement', placement);
      tip.classList.add('show');
    };
    const scheduleShow = (target) => {
      clearTimeout(state.tooltip.timer);
      state.tooltip.timer = setTimeout(() => show(target), 140);
    };
    document.addEventListener('pointerover', (e) => {
      if (e.pointerType === 'touch') return;
      const t = e.target && e.target.closest ? e.target.closest('[data-tooltip]') : null;
      if (t) scheduleShow(t); else hide();
    });
    document.addEventListener('pointerout', (e) => {
      const t = e.target && e.target.closest ? e.target.closest('[data-tooltip]') : null;
      if (t && !(e.relatedTarget && t.contains(e.relatedTarget))) hide();
    });
    document.addEventListener('focusin', (e) => {
      const t = e.target && e.target.closest ? e.target.closest('[data-tooltip]') : null;
      if (t && t.matches && t.matches(':focus-visible')) scheduleShow(t); else hide();
    });
    document.addEventListener('focusout', hide);
    document.addEventListener('pointerdown', hide, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
    return tip;
  }

  function handleEscape() {
    if (els.closeModal && !els.closeModal.hidden) { closeCloseModal(); return; }
    if (els.aboutModal && !els.aboutModal.hidden) { closeAbout(); return; }
    if (!els.shortcutsModal.hidden) { closeShortcuts(); return; }
    if (els.settingsPanel.classList.contains('open')) { closeSettings(); return; }
    if (!els.exportMenu.hidden) { closeExportMenu(); els.btnExport.focus(); return; }
    if (state.search.open) { closeSearch(); return; }
    if (state.focus) { toggleFocus(false); return; }
  }

  /* ======================================================================
   * 16. 事件绑定
   * ==================================================================== */
  function isTypingTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
  }

  function bindEvents() {
    // 视图模式
    els.modeBtns.forEach((btn) => btn.addEventListener('click', () => setMode(btn.dataset.mode)));

    // 顶栏
    els.btnToggleSidebar.addEventListener('click', toggleSidebar);
    els.brandHome.addEventListener('click', () => activateDoc('welcome'));
    els.btnOpen.addEventListener('click', requestOpenLocalFile);
    els.btnSideOpen.addEventListener('click', requestOpenLocalFile);
    els.btnSearch.addEventListener('click', openSearch);
    els.btnFocus.addEventListener('click', () => toggleFocus());
    els.btnTheme.addEventListener('click', toggleTheme);
    els.btnSettings.addEventListener('click', () => {
      if (els.settingsPanel.classList.contains('open')) closeSettings(); else openSettings();
    });
    els.btnShortcuts.addEventListener('click', openShortcuts);
    els.btnExport.addEventListener('click', (e) => { e.stopPropagation(); toggleExportMenu(); });
    els.exportMenu.addEventListener('click', (e) => {
      const item = e.target.closest('[data-export]');
      if (!item) return;
      closeExportMenu();
      handleExport(item.dataset.export);
    });
    els.exportMenu.addEventListener('keydown', (e) => {
      const items = $$('.menu-item', els.exportMenu);
      if (!items.length) return;
      const idx = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(idx + 1) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(idx - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeExportMenu(); els.btnExport.focus(); }
    });
    document.addEventListener('click', (e) => {
      if (!els.exportMenu.hidden && !e.target.closest('.menu-wrap')) closeExportMenu();
    });

    // 文件选择
    els.fileInput.addEventListener('change', () => {
      const files = els.fileInput.files;
      handleFiles(files).then(() => { els.fileInput.value = ''; });
    });

    // 侧栏：文档列表 / 大纲
    els.docList.addEventListener('click', (e) => {
      const resetBtn = e.target.closest('.doc-reset');
      if (resetBtn) {
        e.stopPropagation();
        resetSample(resetBtn.dataset.reset);
        return;
      }
      const item = e.target.closest('.doc-item');
      if (item) activateDoc(item.dataset.docId);
    });
    els.toc.addEventListener('click', (e) => {
      const btn = e.target.closest('.toc-item');
      if (btn) gotoHeading(btn.dataset.target);
    });

    // 编辑区
    els.editor.addEventListener('input', () => {
      const doc = currentDoc();
      if (!doc) return;
      doc.content = els.editor.value;
      state.dirty = true;
      updateDirty();
      updateStats();
      updateCursor();
      scheduleRender();
      scheduleDraftSave();
    });
    els.editor.addEventListener('keyup', updateCursor);
    els.editor.addEventListener('click', updateCursor);
    els.editor.addEventListener('select', updateCursor);
    els.editor.addEventListener('scroll', () => {
      if (state.mode !== 'split') return;
      if (!acquireSync('editor')) return;
      const emax = els.editor.scrollHeight - els.editor.clientHeight;
      const r = emax > 0 ? els.editor.scrollTop / emax : 0;
      const pmax = els.previewScroll.scrollHeight - els.previewScroll.clientHeight;
      els.previewScroll.scrollTop = r * pmax;
    });
    els.editor.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        const ta = els.editor;
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        if (start === end) {
          editSelection('  ', 2, 2);
        } else {
          // 有选区时保留选中文本，仅在其前增加两个空格缩进，避免替换丢失内容
          const selected = ta.value.slice(start, end);
          editSelection('  ' + selected, 2, 2 + selected.length);
        }
      }
    });
    els.editorToolbar.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      handleToolbarAction(btn.dataset.action);
    });

    // 预览区：代码复制
    els.preview.addEventListener('click', (e) => {
      const btn = e.target.closest('.code-copy');
      if (!btn) return;
      const code = state.codeBlocks[Number(btn.dataset.codeIndex)] || '';
      copyText(code).then((ok) => {
        toast(ok ? '已复制代码' : '复制失败，请手动选择复制');
        if (ok) {
          btn.textContent = '已复制';
          setTimeout(() => { btn.textContent = '复制'; }, 1200);
        }
      });
    });

    // 预览区滚动：进度、目录高亮、滚动同步、位置记忆
    els.previewScroll.addEventListener('scroll', () => {
      updateScrollState();
      if (state.mode === 'split' && acquireSync('preview')) {
        const pmax = els.previewScroll.scrollHeight - els.previewScroll.clientHeight;
        const r = pmax > 0 ? els.previewScroll.scrollTop / pmax : 0;
        const emax = els.editor.scrollHeight - els.editor.clientHeight;
        els.editor.scrollTop = r * emax;
      }
    }, { passive: true });

    // 分屏拖拽
    els.paneResizer.addEventListener('pointerdown', (e) => {
      if (state.mode !== 'split') return;
      e.preventDefault();
      try { els.paneResizer.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      els.paneResizer.classList.add('dragging');
      const rect = els.main.getBoundingClientRect();
      const onMove = (ev) => {
        const ratio = (ev.clientX - rect.left) / Math.max(1, rect.width);
        setSplitRatio(ratio, false);
      };
      const onUp = () => {
        els.paneResizer.classList.remove('dragging');
        els.paneResizer.removeEventListener('pointermove', onMove);
        els.paneResizer.removeEventListener('pointerup', onUp);
        els.paneResizer.removeEventListener('pointercancel', onUp);
        saveSettings();
      };
      els.paneResizer.addEventListener('pointermove', onMove);
      els.paneResizer.addEventListener('pointerup', onUp);
      els.paneResizer.addEventListener('pointercancel', onUp);
    });
    els.paneResizer.addEventListener('keydown', (e) => {
      if (state.mode !== 'split') return;
      let target = null;
      if (e.key === 'ArrowLeft') target = state.settings.splitRatio - 0.02;
      else if (e.key === 'ArrowRight') target = state.settings.splitRatio + 0.02;
      else if (e.key === 'Home') target = 0.28;
      else if (e.key === 'End') target = 0.72;
      if (target === null) return;
      e.preventDefault();
      setSplitRatio(target, true);
    });
    els.paneResizer.addEventListener('dblclick', () => {
      if (state.mode === 'split') setSplitRatio(0.46, true);
    });

    // 搜索
    els.searchInput.addEventListener('input', () => {
      state.search.query = els.searchInput.value;
      state.search.index = 0;
      renderPreview({ searchScroll: true, searchIndex: 0 });
    });
    els.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (state.search.matches.length) focusMatch(state.search.index + (e.shiftKey ? -1 : 1), true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeSearch();
      }
    });
    els.searchPrev.addEventListener('click', () => focusMatch(state.search.index - 1, true));
    els.searchNext.addEventListener('click', () => focusMatch(state.search.index + 1, true));
    els.searchClose.addEventListener('click', () => closeSearch());

    // 设置抽屉
    els.settingsClose.addEventListener('click', closeSettings);
    els.settingsBackdrop.addEventListener('click', closeSettings);
    els.settingsPanel.addEventListener('click', (e) => {
      const themeBtn = e.target.closest('[data-theme-opt]');
      if (themeBtn) {
        state.settings.theme = themeBtn.dataset.themeOpt;
        state.settings.themeAuto = false;
        saveSettings();
        applySettings();
        return;
      }
      const fontBtn = e.target.closest('[data-font-opt]');
      if (fontBtn) {
        state.settings.font = fontBtn.dataset.fontOpt;
        saveSettings();
        applySettings();
      }
    });
    els.fontSizeRange.addEventListener('input', () => {
      state.settings.fontSize = clamp(Number(els.fontSizeRange.value) || 17, 14, 22);
      saveSettings();
      applySettings();
    });
    els.contentWidthRange.addEventListener('input', () => {
      state.settings.width = clamp(Number(els.contentWidthRange.value) || 760, 600, 980);
      saveSettings();
      applySettings();
    });
    els.lineHeightRange.addEventListener('input', () => {
      state.settings.lineHeight = clamp(Number(els.lineHeightRange.value) || 1.8, 1.5, 2.1);
      saveSettings();
      applySettings();
    });
    els.btnResetSettings.addEventListener('click', () => {
      state.settings = getDefaultSettings();
      saveSettings();
      applySettings();
      toast('已恢复默认设置');
    });

    // 跟随系统浅色 / 深色（仅在用户未手动选过主题时生效）
    try {
      if (window.matchMedia) {
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        const onSchemeChange = (e) => {
          if (!state.settings || !state.settings.themeAuto) return;
          const next = e.matches ? 'dark' : 'light';
          if (state.settings.theme === next) return;
          state.settings.theme = next;
          saveSettings();
          applySettings();
        };
        if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onSchemeChange);
        else if (typeof mq.addListener === 'function') mq.addListener(onSchemeChange);
      }
    } catch (e) { /* ignore */ }

    // 快捷键弹窗
    els.shortcutsClose.addEventListener('click', closeShortcuts);
    els.shortcutsModal.addEventListener('click', (e) => {
      if (e.target.matches('[data-close-modal]')) closeShortcuts();
    });

    // 关于弹窗与版本更新
    els.btnAbout.addEventListener('click', openAbout);
    els.aboutClose.addEventListener('click', closeAbout);
    els.aboutModal.addEventListener('click', (e) => {
      if (e.target.matches('[data-close-about]')) closeAbout();
    });
    els.btnOpenAbout.addEventListener('click', openAbout);
    els.btnCheckUpdate.addEventListener('click', () => { checkForUpdates(); });
    els.updateRepoInput.addEventListener('change', () => {
      const repo = normalizeRepo(els.updateRepoInput.value);
      if (!repo) {
        els.updateRepoInput.value = state.settings.updateRepo || DEFAULT_UPDATE_REPO;
        toast('仓库格式应为 owner/repo 或 GitHub 仓库地址');
        return;
      }
      state.settings.updateRepo = repo;
      saveSettings();
      syncAboutForm();
      state.updateState.checked = false;
      state.updateState.result = null;
      renderUpdateResult({ code: 'idle' });
    });
    els.updateApiInput.addEventListener('change', () => {
      const api = els.updateApiInput.value.trim().replace(/\/+$/, '');
      if (!/^https:\/\/[^\s]+$/i.test(api)) {
        els.updateApiInput.value = state.settings.updateApiBase || DEFAULT_UPDATE_API;
        toast('API 地址需以 https:// 开头');
        return;
      }
      state.settings.updateApiBase = api;
      saveSettings();
      syncAboutForm();
      state.updateState.checked = false;
      state.updateState.result = null;
      renderUpdateResult({ code: 'idle' });
    });
    els.updateTokenInput.addEventListener('change', () => {
      const v = els.updateTokenInput.value.trim();
      setUpdateToken(v);
      toast(v ? '访问令牌已写入当前标签页会话（关闭标签页即清除）' : '已清除访问令牌');
    });

    // 窗口关闭交互
    els.btnCloseApp.addEventListener('click', requestCloseApp);
    els.closeCancel.addEventListener('click', () => closeCloseModal());
    els.closeModal.addEventListener('click', (e) => {
      if (e.target.matches('[data-close-close-modal]')) closeCloseModal();
    });
    els.closeChoiceTray.addEventListener('click', () => chooseCloseAction('minimize_to_tray', els.closeRemember.checked));
    els.closeChoiceExit.addEventListener('click', () => chooseCloseAction('exit_app', els.closeRemember.checked));
    els.winActionBtns.forEach((b) => b.addEventListener('click', () => {
      // 在设置里手动切换关闭行为：视为用户已明确选择，自动记住
      saveWindowConfig({ close_action: b.dataset.closeActionOpt, remember_choice: true });
      toast(b.dataset.closeActionOpt === 'exit_app' ? '关闭按钮将直接退出（已记住）' : '关闭按钮将最小化到托盘（已记住）');
    }));
    els.rememberChoiceToggle.addEventListener('change', () => {
      saveWindowConfig({ remember_choice: els.rememberChoiceToggle.checked });
    });
    els.trayRestore.addEventListener('click', restoreFromTray);
    els.trayExit.addEventListener('click', exitApp);
    els.closedReopen.addEventListener('click', () => window.location.reload());
    const closedCloseTabBtn = $('#closedCloseTab');
    if (closedCloseTabBtn) closedCloseTabBtn.addEventListener('click', () => { try { window.close(); } catch (e) { /* ignore */ } });

    // 桌面版：默认程序引导交互
    if (els.defaultAppPromptSet) els.defaultAppPromptSet.addEventListener('click', requestSetDefault);
    if (els.btnAboutSetDefault) els.btnAboutSetDefault.addEventListener('click', requestSetDefault);
    if (els.defaultAppPromptDismiss) els.defaultAppPromptDismiss.addEventListener('click', () => hideDefaultPrompt(true));
    if (els.defaultAppPromptClose) els.defaultAppPromptClose.addEventListener('click', () => hideDefaultPrompt(true));
    if (els.defaultAppPromptHelp) {
      els.defaultAppPromptHelp.addEventListener('click', () => {
        if (!els.defaultAppHelp) return;
        const show = els.defaultAppHelp.hidden;
        els.defaultAppHelp.hidden = !show;
        els.defaultAppPromptHelp.setAttribute('aria-expanded', String(show));
      });
    }

    // 拖拽打开文件
    let dragDepth = 0;
    const hasFiles = (e) => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') !== -1);
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      els.dropOverlay.hidden = false;
    });
    window.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) els.dropOverlay.hidden = true;
    });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      els.dropOverlay.hidden = true;
      handleFiles(e.dataTransfer.files);
    });

    // 页面隐藏 / 卸载前冲刷未落盘的草稿（仅示例文档）
    window.addEventListener('pagehide', flushDraftSave);
    window.addEventListener('beforeunload', flushDraftSave);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushDraftSave();
    });

    // 全局快捷键
    document.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = String(e.key || '').toLowerCase();
      const target = e.target;

      // 弹层打开时：限制 Tab 焦点留在弹层内，并屏蔽底层快捷键
      if (!els.closeModal.hidden) {
        if (e.key === 'Escape') { e.preventDefault(); closeCloseModal(); return; }
        if (e.key === 'Tab') { trapTabKey(e, els.closeModal.querySelector('.modal-card')); }
        return;
      }
      if (!els.aboutModal.hidden) {
        if (e.key === 'Escape') { e.preventDefault(); closeAbout(); return; }
        if (e.key === 'Tab') { trapTabKey(e, els.aboutModal.querySelector('.modal-card')); }
        return;
      }
      if (!els.shortcutsModal.hidden) {
        if (e.key === 'Escape') { e.preventDefault(); closeShortcuts(); return; }
        if (e.key === 'Tab') { trapTabKey(e, els.shortcutsModal.querySelector('.modal-card')); }
        return;
      }
      if (els.settingsPanel.classList.contains('open')) {
        if (e.key === 'Escape') { e.preventDefault(); closeSettings(); return; }
        if (e.key === 'Tab') { trapTabKey(e, els.settingsPanel); }
        return;
      }

      if (target === els.searchInput && (e.key === 'Enter' || e.key === 'Escape')) return;

      if (mod && !e.altKey && key === 'o') { e.preventDefault(); requestOpenLocalFile(); return; }
      if (mod && !e.altKey && key === 's') { e.preventDefault(); handleExport('md'); return; }
      if (mod && !e.altKey && key === 'f') { e.preventDefault(); openSearch(); return; }
      if (mod && !e.altKey && key === 'e') { e.preventDefault(); toggleReadEdit(); return; }
      if (mod && !e.altKey && (key === '\\' || e.code === 'Backslash')) { e.preventDefault(); toggleSidebar(); return; }
      if (e.altKey && !mod && ['1', '2', '3'].indexOf(e.key) !== -1) {
        e.preventDefault();
        setMode({ '1': 'read', '2': 'split', '3': 'edit' }[e.key]);
        return;
      }
      if (e.key === 'Escape') { handleEscape(); return; }

      if (isTypingTarget(target)) {
        if (target === els.editor && mod && !e.altKey) {
          if (key === 'b') { e.preventDefault(); handleToolbarAction('bold'); return; }
          if (key === 'i') { e.preventDefault(); handleToolbarAction('italic'); return; }
          if (key === 'k') { e.preventDefault(); handleToolbarAction('link'); return; }
        }
        return;
      }
      if (!mod && !e.altKey) {
        if (key === '/') { e.preventDefault(); openSearch(); return; }
        if (e.key === '?') { e.preventDefault(); openShortcuts(); return; }
        if (key === 'f') { e.preventDefault(); toggleFocus(); return; }
      }
    });
  }

  /* ======================================================================
   * 17. 初始化
   * ==================================================================== */
  function init() {
    cacheEls();
    hydrateIcons(document);
    initTooltips();
    loadSettings();
    loadWindowConfig();
    applyWindowConfigUi();
    buildDocs();
    bindEvents();
    applySettings();
    // 与 CSS @media (max-width: 900px) 保持一致：≤900px 时侧栏为浮层抽屉，初始化即折叠
    if (window.innerWidth <= 900) setSidebarCollapsed(true);
    else syncSidebarState();
    const lastId = safeGet(LAST_DOC_KEY);
    const last = state.docs.find((d) => d.id === lastId && d.kind === 'sample');
    activateDoc(last ? last.id : state.docs[0].id);
    initDesktopHost();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();