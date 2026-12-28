#!/usr/bin/env node
/**
 * MdReader 扩展验证（零依赖）
 *
 * 在 verify.js 的 31 条基线用例之外，补充覆盖：
 *   A. 开源图标（Lucide）替换与悬浮提示（T09183）
 *   B. 关于 MdReader 与版本更新（T09185）
 *   C. 关闭窗口交互：最小化到托盘 / 直接退出 / 记住选择（T09184）
 *   D. PRD 功能需求 FR-1 ~ FR-8 与非功能需求 NFR-1 ~ NFR-14 的扩展断言
 *
 * 更新检查全部通过拦截 window.fetch 离线模拟，不依赖外网与 GitHub 配额。
 *
 * 用法：node tests/verify-extended.js
 * 退出码：0 全部通过，1 存在失败（或环境不可用）。
 */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PAGE = 'file:///' + path.join(ROOT, 'docs/demo/index.html').replace(/\\/g, '/');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  const candidates = [];
  if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);
  if (process.platform === 'win32') {
    candidates.push(
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium'
    );
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge');
  }
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

/* ---------------------------------------------------------------- 启动浏览器 */
async function launch() {
  const chrome = findChrome();
  if (!chrome) throw new Error('未找到 Chrome / Edge，请通过 CHROME_PATH 指定可执行文件路径');
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-verify-ext-'));
  const proc = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--mute-audio', '--remote-debugging-port=0',
    '--user-data-dir=' + userDir, '--window-size=1440,900', 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('Chrome 启动超时：' + buf.slice(-200))), 60000);
    proc.stderr.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error('Chrome 提前退出，退出码 ' + code)); });
  });

  const base = wsUrl.replace(/^ws:\/\/([^/]+).*$/, 'http://$1');
  let target = null;
  for (let i = 0; i < 60 && !target; i++) {
    try {
      const list = await (await fetch(base + '/json/list')).json();
      target = list.find((t) => t.type === 'page');
    } catch (e) { /* 端口尚未就绪 */ }
    if (!target) await sleep(100);
  }
  if (!target) throw new Error('未找到可调试的页面目标');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('DevTools WebSocket 连接失败')), { once: true });
  });

  const pending = new Map();
  const listeners = new Map();
  let seq = 0;
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.method + '：' + JSON.stringify(msg.error)));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method && listeners.has(msg.method)) {
      listeners.get(msg.method).slice().forEach((fn) => fn(msg.params));
    }
  });

  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  const once = (method, timeoutMs) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('等待事件超时：' + method)), timeoutMs || 15000);
    const fn = (params) => {
      clearTimeout(timer);
      listeners.set(method, (listeners.get(method) || []).filter((f) => f !== fn));
      resolve(params);
    };
    listeners.set(method, (listeners.get(method) || []).concat(fn));
  });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: [
      'window.__errs = [];',
      'window.addEventListener("error", function (e) { window.__errs.push(String(e.message || e.error)); });',
      'window.addEventListener("unhandledrejection", function (e) { window.__errs.push("rejection: " + e.reason); });',
      '(function () { var orig = console.error; console.error = function () { window.__errs.push(Array.prototype.join.call(arguments, " ")); return orig.apply(console, arguments); }; })();'
    ].join('\n')
  });

  let currentUrl = null;
  async function goto(url) {
    const loaded = once('Page.loadEventFired', 60000);
    if (url === currentUrl) await send('Page.reload', { ignoreCache: true });
    else { await send('Page.navigate', { url }); currentUrl = url; }
    await loaded;
    await sleep(180);
  }

  async function ev(expression) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails.exception && r.exceptionDetails.exception.description;
      throw new Error(d || r.exceptionDetails.text);
    }
    return r.result.value;
  }

  function run(fn, ...args) {
    return ev('(' + fn.toString() + ')(' + args.map((a) => JSON.stringify(a)).join(', ') + ')');
  }

  const metrics = [];
  async function viewport(width, height) {
    metrics.push({ width, height });
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(120);
  }

  async function setFiles(selector, files) {
    const doc = await send('DOM.getDocument', { depth: 1 });
    const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
    if (!node || !node.nodeId) throw new Error('未找到文件输入：' + selector);
    await send('DOM.setFileInputFiles', { files, nodeId: node.nodeId });
  }

  async function close() {
    try { await send('Browser.close'); } catch (e) { /* ignore */ }
    try { ws.close(); } catch (e) { /* ignore */ }
    try { proc.kill(); } catch (e) { /* ignore */ }
    await sleep(150);
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }

  return { send, ev, run, goto, viewport, setFiles, mainMetrics: metrics, close };
}

/* ---------------------------------------------------------------- 断言与运行器 */
function assert(cond, msg) {
  if (!cond) throw new Error(msg || '断言失败');
}
function eq(actual, expected, label) {
  if (actual !== expected) throw new Error((label || '值') + ' 不符：期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}
async function waitUntil(fn, timeoutMs, label) {
  const deadline = Date.now() + (timeoutMs || 4000);
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error('等待超时：' + (label || '条件未满足'));
    await sleep(70);
  }
}

const results = [];
async function test(name, fn) {
  try {
    const info = await fn();
    results.push({ ok: true, name });
    const extra = info === undefined ? '' : ' | ' + (typeof info === 'string' ? info : JSON.stringify(info));
    console.log('PASS | ' + name + extra);
  } catch (e) {
    results.push({ ok: false, name });
    console.log('FAIL | ' + name + ' | ' + (e && e.message ? e.message : e));
  }
}

/* ---------------------------------------------------------------- 主流程 */
(async () => {
  const b = await launch();
  let tmpFiles = [];
  try {
    await b.viewport(1440, 900);
    await b.goto(PAGE);

    const fresh = async () => {
      // 连续两次「清空 + 重载」：第一次重载用于冲刷上一用例遗留的延迟任务（如 400ms 草稿保存定时器），
      // 第二次确保页面从完全干净的 localStorage 初始化，避免用例间相互污染。
      await b.ev('try { localStorage.clear(); sessionStorage.clear(); } catch (e) {}');
      await b.goto(PAGE);
      await b.ev('try { localStorage.clear(); sessionStorage.clear(); } catch (e) {}');
      await b.goto(PAGE);
    };
    const errors = () => b.ev('window.__errs.slice()');
    /** 注入 fetch 替身：handler 为页面内函数源码，接收 (url, opts)，返回 Response 形状对象或 Promise */
    const stubFetch = (handlerSource) => b.ev('(function(){ window.__origFetch = window.__origFetch || window.fetch; window.__fetchCalls = []; window.fetch = function(url, opts){ window.__fetchCalls.push(String(url)); return (' + handlerSource + ')(String(url), opts || {}); }; })()');
    const restoreFetch = () => b.ev('(function(){ if (window.__origFetch) { window.fetch = window.__origFetch; window.__origFetch = null; } })()');
    const openAbout = () => b.ev('document.getElementById("btnAbout").click()');
    const closeAbout = () => b.ev('document.getElementById("aboutClose").click()');
    const updateState = () => b.ev('document.getElementById("updateResult").dataset.state');
    const updateText = () => b.ev('document.getElementById("updateResult").innerText.replace(/\\s+/g, " ").trim()');
    const clickCheck = () => b.ev('document.getElementById("btnCheckUpdate").click()');
    const waitUpdateState = (want, timeout) => waitUntil(async () => {
      const s = await updateState();
      return (Array.isArray(want) ? want.indexOf(s) !== -1 : s === want) ? s : null;
    }, timeout || 4000, '更新状态变为 ' + want);

    await fresh();

    /* ============================================================
     * A. 图标系统与悬浮提示（T09183）
     * ============================================================ */
    await test('A1 全部图标已内联水合（无残留 data-icon，工具栏 16 键为纯图标按钮）', async () => {
      const r = await b.run(() => {
        const left = document.querySelectorAll('[data-icon]').length;
        const svgs = document.querySelectorAll('.ico svg').length;
        const tools = Array.from(document.querySelectorAll('#editorToolbar .tool-btn'));
        const actions = tools.map((x) => x.dataset.action);
        const pureIcon = tools.every((x) => x.innerText.trim() === '' && x.querySelectorAll('.ico svg').length === 1);
        return { left, svgs, count: tools.length, actions: actions.join(','), pureIcon };
      });
      eq(r.left, 0, '残留 data-icon 数');
      assert(r.svgs >= 45, '内联图标数量不足：' + r.svgs);
      eq(r.count, 16, '工具栏按钮数');
      eq(r.actions, 'h1,h2,h3,bold,italic,strike,code,quote,ul,ol,task,link,codeblock,table,hr,format', '工具栏 data-action');
      assert(r.pureIcon, '工具栏按钮应为纯图标（svg + 空白文本）');
      const ext = await b.ev('performance.getEntriesByType("resource").filter(function (e) { return /^https?:/i.test(e.name); }).length');
      eq(ext, 0, '外部资源请求数');
      return r;
    });

    await test('A2 图标按钮均带名称与悬浮提示（data-tooltip 含「名称|用途」）', async () => {
      const r = await b.run(() => {
        const scope = '.app-bar button:not(.menu-item), #editorToolbar button, #searchBar button, .settings-panel .icon-btn, .settings-panel .btn, .modal .icon-btn, #trayDock .icon-btn, .close-option';
        const list = Array.from(document.querySelectorAll(scope));
        const bad = [];
        list.forEach((el) => {
          const tip = el.getAttribute('data-tooltip') || '';
          const text = (el.innerText || '').trim();
          const hasName = text || el.getAttribute('aria-label');
          if (!tip || tip.indexOf('|') === -1) bad.push('no-tooltip:' + (el.id || el.className || el.tagName));
          if (!hasName) bad.push('no-name:' + (el.id || el.className || el.tagName));
        });
        const iconBtns = Array.from(document.querySelectorAll('.icon-btn'));
        const iconBad = iconBtns.filter((el) => (el.getAttribute('data-tooltip') || '').indexOf('|') === -1).map((el) => el.id);
        return { total: list.length, bad, iconBad, nativeTitles: Array.from(document.querySelectorAll('.app-bar button[title]')).length };
      });
      eq(r.bad.length, 0, '缺少提示/名称的控件：' + r.bad.join(', '));
      eq(r.iconBad.length, 0, '缺少 tooltip 的 icon-btn：' + r.iconBad.join(', '));
      eq(r.nativeTitles, 0, '顶栏残留原生 title 数（应由 tooltip 接管）');
      assert(r.total >= 35, '受检控件数偏少：' + r.total);
      return { checked: r.total };
    });

    await test('A3 悬浮提示交互：悬停工具栏「加粗」显示名称与用途，pointerdown 后隐藏', async () => {
      const r = await b.run(async () => {
        const btn = document.querySelector('[data-action="bold"]');
        btn.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
        await new Promise((res) => setTimeout(res, 320));
        const tip = document.getElementById('tooltip');
        const shown = !tip.hidden && tip.classList.contains('show');
        const text = tip.innerText.replace(/\s+/g, ' ').trim();
        const title = tip.querySelector('strong') ? tip.querySelector('strong').textContent : '';
        const desc = tip.querySelector('span') ? tip.querySelector('span').textContent : '';
        return { shown, text, title, desc, role: tip.getAttribute('role') };
      });
      assert(r.shown, '提示未显示');
      eq(r.title, '加粗', '提示名称');
      assert(r.desc.indexOf('Ctrl + B') !== -1, '提示用途应含快捷键，实际：' + r.desc);
      eq(r.role, 'tooltip', 'role');
      const hidden = await b.run(async () => {
        document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        await new Promise((res) => setTimeout(res, 60));
        return document.getElementById('tooltip').hidden;
      });
      assert(hidden, 'pointerdown 后提示未隐藏');
      return r.title;
    });

    await test('A4 三套主题下图标继承文字颜色且尺寸一致（18px / 工具栏 17px）', async () => {
      const r = await b.run(async () => {
        document.querySelector('.mode-switch [data-mode="split"]').click();
        await new Promise((res) => setTimeout(res, 150));
        const out = {};
        ['light', 'dark', 'sepia'].forEach((t) => {
          document.documentElement.setAttribute('data-theme', t);
          const svg = document.querySelector('#btnOpen .ico svg');
          const cs = getComputedStyle(svg);
          const color = getComputedStyle(document.getElementById('btnOpen')).color;
          out[t] = { stroke: cs.stroke, color, w: Math.round(svg.getBoundingClientRect().width) };
        });
        const toolW = Math.round(document.querySelector('[data-action="h1"] svg').getBoundingClientRect().width);
        document.documentElement.setAttribute('data-theme', 'light');
        document.querySelector('.mode-switch [data-mode="read"]').click();
        await new Promise((res) => setTimeout(res, 100));
        return { out, toolW };
      });
      Object.keys(r.out).forEach((t) => {
        eq(r.out[t].stroke, r.out[t].color, t + ' 主题 stroke 应等于 currentColor');
        eq(r.out[t].w, 18, t + ' 主题顶栏图标宽度');
      });
      eq(r.toolW, 17, '工具栏图标宽度');
      return { toolW: r.toolW };
    });

    /* ============================================================
     * B. 关于与版本更新（T09185）
     * ============================================================ */
    await test('B1 关于弹窗：版本 v1.1.0、仓库链接、Lucide 致谢、Esc 关闭并归还焦点', async () => {
      const r = await b.run(async () => {
        const btn = document.getElementById('btnAbout');
        btn.focus();
        btn.click();
        await new Promise((res) => setTimeout(res, 120));
        const modal = document.getElementById('aboutModal');
        const open = !modal.hidden;
        const ver = document.getElementById('aboutVersion').textContent;
        const link = document.getElementById('aboutRepoLink').getAttribute('href');
        const txt = modal.innerText;
        const focused = document.activeElement && document.activeElement.id;
        const trap = modal.getAttribute('role') === 'dialog' || modal.querySelector('[role="dialog"]') !== null;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await new Promise((res) => setTimeout(res, 100));
        return { open, ver, link, lucide: txt.indexOf('Lucide') !== -1 && txt.indexOf('ISC') !== -1, focused, trap, closed: modal.hidden, backFocus: document.activeElement && document.activeElement.id };
      });
      assert(r.open, '关于弹窗未打开');
      assert(r.ver.indexOf('v1.1.0') !== -1, '版本应为 v1.1.0：' + r.ver);
      eq(r.link, 'https://github.com/wangnan05563/MdReader', '仓库链接');
      assert(r.lucide, '应包含 Lucide ISC 致谢');
      eq(r.focused, 'aboutClose', '打开后焦点');
      assert(r.trap, '弹窗应声明 dialog 角色');
      assert(r.closed, 'Esc 未关闭关于弹窗');
      eq(r.backFocus, 'btnAbout', '关闭后焦点归还');
      return r.ver;
    });

    await test('B2 版本比较：语义化 / 日期构建号 / 预发布 / 相等', async () => {
      const r = await b.run(() => {
        const c = window.MdReader.compareVersions;
        const cases = [
          ['1.10.0', '1.9.0', 1], ['1.9.0', '1.10.0', -1], ['v1.1.0', '1.1.0', 0], ['1.1.0', 'v1.1.0', 0],
          ['20261220-002', '20261220-001', 1], ['20261220-001', '20261220-002', -1], ['20261220-001', '20261219-999', 1],
          ['20261219-010', '20261220-001', -1], ['1.2.0-beta', '1.2.0', -1], ['1.2.0', '1.2.0-beta.1', 1],
          ['1.1.0', '1.1.0.1', -1], ['2.0', '1.9.9', 1], ['1.1', '1.1.0', -1], ['20261220-001', '20261220-001', 0], ['1.1.0', '20261220-001', -1]
        ];
        const fails = [];
        cases.forEach((c3) => { const got = c(c3[0], c3[1]); if (got !== c3[2]) fails.push(c3[0] + ' vs ' + c3[1] + ' => ' + got); });
        return { total: cases.length, fails, version: window.MdReader.version };
      });
      eq(r.fails.length, 0, '比较失败：' + r.fails.join('; '));
      eq(r.version, '1.1.0', 'MdReader.version');
      return { cases: r.total };
    });

    await test('B3 打开「关于」不发起任何网络请求', async () => {
      await stubFetch('function(){ return Promise.reject(new Error("should not fetch")); }');
      try {
        await openAbout();
        await sleep(250);
        await closeAbout();
        const calls = await b.ev('window.__fetchCalls.length');
        eq(calls, 0, '打开/关闭关于时的 fetch 次数');
        const errs = await errors();
        eq(errs.length, 0, '脚本错误：' + errs.join(' | '));
        return { calls };
      } finally { await restoreFetch(); }
    });

    await test('B4 已是最新版本：mock Release v1.1.0 → ok 状态且请求地址正确', async () => {
      await stubFetch('function(){ return Promise.resolve({ ok: true, status: 200, headers: { get: function(){ return null; } }, json: function(){ return Promise.resolve({ tag_name: "v1.1.0", name: "v1.1.0", published_at: "2026-12-18T08:00:00Z", body: "maintenance", html_url: "https://github.com/wangnan05563/MdReader/releases/tag/v1.1.0", assets: [] }); } }); }');
      try {
        await openAbout();
        await clickCheck();
        const st = await waitUpdateState('ok');
        const text = await updateText();
        const calls = await b.ev('window.__fetchCalls.slice()');
        assert(text.indexOf('已是最新版本') !== -1, '应提示已是最新版本：' + text);
        eq(calls.length, 1, 'fetch 次数');
        eq(calls[0], 'https://api.github.com/repos/wangnan05563/MdReader/releases/latest', '请求地址');
        await closeAbout();
        return st;
      } finally { await restoreFetch(); }
    });

    await test('B5 发现新版本：展示版本号、转义后的发布说明（不生成 img）、下载与 Release 链接', async () => {
      await stubFetch('function(){ return Promise.resolve({ ok: true, status: 200, headers: { get: function(){ return null; } }, json: function(){ return Promise.resolve({ tag_name: "v1.2.0", name: "MdReader 1.2.0", published_at: "2026-12-25T02:00:00Z", body: "## 更新\\n- 修复问题 <img src=x onerror=alert(1)>\\n- 体验优化", html_url: "https://github.com/wangnan05563/MdReader/releases/tag/v1.2.0", assets: [{ name: "mdreader-1.2.0.zip", size: 204800, browser_download_url: "https://github.com/wangnan05563/MdReader/releases/download/v1.2.0/mdreader-1.2.0.zip" }, { name: "notes.txt", size: 10, browser_download_url: "https://example.com/notes.txt" }] }); } }); }');
      try {
        await b.ev('(function(){ var m = document.getElementById("aboutModal"); if (m.hidden) document.getElementById("btnAbout").click(); })()');
        await clickCheck();
        const st = await waitUpdateState('new');
        const r = await b.run(() => {
          const box = document.getElementById('updateResult');
          const links = Array.from(box.querySelectorAll('a')).map((a) => ({ href: a.getAttribute('href'), text: a.innerText.trim(), rel: a.getAttribute('rel'), target: a.getAttribute('target') }));
          const notes = box.querySelector('.update-notes');
          return { text: box.innerText.replace(/\s+/g, ' ').trim(), links, imgs: box.querySelectorAll('img').length, notesText: notes ? notes.textContent : '', hasStrong: !!box.querySelector('.update-new b') };
        });
        assert(r.text.indexOf('v1.2.0') !== -1 && r.text.indexOf('v1.1.0') !== -1, '应同时显示新旧版本：' + r.text);
        assert(r.notesText.indexOf('<img src=x onerror=alert(1)>') !== -1, '发布说明应以纯文本展示原始 HTML');
        eq(r.imgs, 0, '发布说明中不应生成 img 元素');
        const dl = r.links.find((l) => l.text.indexOf('mdreader-1.2.0.zip') !== -1);
        assert(dl, '缺少 zip 下载链接：' + JSON.stringify(r.links));
        eq(dl.href, 'https://github.com/wangnan05563/MdReader/releases/download/v1.2.0/mdreader-1.2.0.zip', '下载地址');
        assert(dl.text.indexOf('200.0 KB') !== -1, '下载链接应带大小：' + dl.text);
        assert(dl.rel === 'noopener noreferrer' && dl.target === '_blank', '外链安全属性');
        assert(r.links.some((l) => l.href === 'https://github.com/wangnan05563/MdReader/releases/tag/v1.2.0'), '缺少 Release 页面链接');
        await closeAbout();
        return st;
      } finally { await restoreFetch(); }
    });

    await test('B6 无 Release（404）→ 错误态提示 + 手动 Releases 链接', async () => {
      await stubFetch('function(){ return Promise.resolve({ ok: false, status: 404, headers: { get: function(){ return null; } } }); }');
      try {
        await openAbout();
        await clickCheck();
        const st = await waitUpdateState('error');
        const r = await b.run(() => {
          const box = document.getElementById('updateResult');
          return { text: box.innerText.replace(/\s+/g, ' ').trim(), links: Array.from(box.querySelectorAll('a')).map((a) => a.getAttribute('href')) };
        });
        assert(r.text.indexOf('尚未发布 Release') !== -1, '文案：' + r.text);
        assert(r.links.indexOf('https://github.com/wangnan05563/MdReader/releases') !== -1, '手动链接：' + JSON.stringify(r.links));
        await closeAbout();
        return st;
      } finally { await restoreFetch(); }
    });

    await test('B7 API 限流（403 且剩余 0）→ 提示 60 次已用尽', async () => {
      await stubFetch('function(){ return Promise.resolve({ ok: false, status: 403, headers: { get: function(k){ return String(k).toLowerCase() === "x-ratelimit-remaining" ? "0" : null; } } }); }');
      try {
        await openAbout();
        await clickCheck();
        await waitUpdateState('error');
        const text = await updateText();
        assert(text.indexOf('60 次已用尽') !== -1, '文案：' + text);
        await closeAbout();
        return 'rate_limit';
      } finally { await restoreFetch(); }
    });

    await test('B8 网络异常（fetch reject）→ 提示无法连接 GitHub + 手动链接', async () => {
      await stubFetch('function(){ return Promise.reject(new TypeError("Failed to fetch")); }');
      try {
        await openAbout();
        await clickCheck();
        await waitUpdateState('error');
        const r = await b.run(() => {
          const box = document.getElementById('updateResult');
          return { text: box.innerText.replace(/\s+/g, ' ').trim(), hrefs: Array.from(box.querySelectorAll('a')).map((a) => a.getAttribute('href')) };
        });
        assert(r.text.indexOf('无法连接 GitHub') !== -1, '文案：' + r.text);
        assert(r.hrefs.some((h) => /\/releases$/.test(h || '')), '手动链接缺失');
        await closeAbout();
        return 'network';
      } finally { await restoreFetch(); }
    });

    await test('B9 请求超时（9 秒无响应）→ 提示请求超时', async () => {
      await stubFetch('function(url, opts){ return new Promise(function(res, rej){ if (opts && opts.signal) { opts.signal.addEventListener("abort", function(){ var e = new Error("aborted"); e.name = "AbortError"; rej(e); }); } }); }');
      try {
        await openAbout();
        const t0 = Date.now();
        await clickCheck();
        const loading = await updateState();
        eq(loading, 'loading', '请求中状态');
        await waitUpdateState('error', 12000);
        const elapsed = Date.now() - t0;
        const text = await updateText();
        assert(text.indexOf('请求超时') !== -1, '文案：' + text);
        assert(elapsed >= 8500 && elapsed <= 11500, '超时时长应约 9 秒，实际 ' + elapsed + 'ms');
        await closeAbout();
        return { elapsedMs: elapsed };
      } finally { await restoreFetch(); }
    });

    await test('B10 更新源配置：仓库地址归一化/非法回退、API 仅允许 https、链接同步', async () => {
      const r = await b.run(async () => {
        const setAndFire = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
        const read = () => JSON.parse(localStorage.getItem('mdreader.settings') || '{}');
        document.getElementById('btnAbout').click();
        await new Promise((res) => setTimeout(res, 80));
        setAndFire('updateRepoInput', 'https://github.com/foo/bar.git');
        const good = { repo: read().updateRepo, link: document.getElementById('aboutRepoLink').getAttribute('href'), input: document.getElementById('updateRepoInput').value };
        setAndFire('updateRepoInput', 'not a repo');
        const badRepo = { repo: read().updateRepo, input: document.getElementById('updateRepoInput').value };
        setAndFire('updateApiInput', 'http://api.example.com');
        const badApi = { api: read().updateApiBase, input: document.getElementById('updateApiInput').value };
        setAndFire('updateApiInput', 'https://ghe.example.com/api/v3/');
        const goodApi = { api: read().updateApiBase, input: document.getElementById('updateApiInput').value };
        // 还原默认
        setAndFire('updateRepoInput', 'wangnan05563/MdReader');
        setAndFire('updateApiInput', 'https://api.github.com');
        const restored = { repo: read().updateRepo, api: read().updateApiBase };
        document.getElementById('aboutClose').click();
        return { good, badRepo, badApi, goodApi, restored };
      });
      eq(r.good.repo, 'foo/bar', '归一化仓库');
      eq(r.good.link, 'https://github.com/foo/bar', '关于页仓库链接');
      eq(r.good.input, 'foo/bar', '输入框回填');
      eq(r.badRepo.repo, 'foo/bar', '非法仓库应保持原有效值');
      eq(r.badRepo.input, 'foo/bar', '非法仓库输入应回退');
      eq(r.badApi.api, 'https://api.github.com', '非 https API 应保持原值');
      eq(r.badApi.input, 'https://api.github.com', '非 https API 输入应回退');
      eq(r.goodApi.api, 'https://ghe.example.com/api/v3', 'API 去尾斜杠');
      eq(r.restored.repo, 'wangnan05563/MdReader', '还原默认仓库');
      eq(r.restored.api, 'https://api.github.com', '还原默认 API');
      return 'ok';
    });

    await test('B11 访问令牌仅写入 sessionStorage，不进入 localStorage；清空即移除', async () => {
      const r = await b.run(async () => {
        const secret = 'ghp_TEST_TOKEN_1234567890';
        document.getElementById('btnAbout').click();
        await new Promise((res) => setTimeout(res, 80));
        const el = document.getElementById('updateTokenInput');
        el.value = secret;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        let dump = '';
        for (let i = 0; i < localStorage.length; i++) dump += (localStorage.getItem(localStorage.key(i)) || '') + '\n';
        const inSession = sessionStorage.getItem('mdreader.updateToken');
        const leaked = dump.indexOf(secret) !== -1;
        const type = el.getAttribute('type');
        el.value = '';
        el.dispatchEvent(new Event('change', { bubbles: true }));
        const cleared = sessionStorage.getItem('mdreader.updateToken');
        document.getElementById('aboutClose').click();
        return { inSession: inSession === secret, leaked, type, cleared, hasTokenKey: localStorage.getItem('mdreader.updateToken') };
      });
      assert(r.inSession, '令牌应写入 sessionStorage');
      assert(!r.leaked, '令牌不应出现在 localStorage');
      eq(r.hasTokenKey, null, 'localStorage 不应有令牌键');
      eq(r.type, 'password', '令牌输入框类型');
      eq(r.cleared, null, '清空后应移除 sessionStorage 令牌');
      return 'ok';
    });

    /* ============================================================
     * C. 关闭窗口交互（T09184）
     * ============================================================ */
    await fresh();

    await test('C1 首次点击关闭弹出选择弹窗（两项 + 记住复选框默认不勾选），Esc 关闭不落盘', async () => {
      const r = await b.run(async () => {
        const opener = document.getElementById('btnCloseApp');
        opener.focus();
        opener.click();
        await new Promise((res) => setTimeout(res, 120));
        const modal = document.getElementById('closeModal');
        const open = !modal.hidden;
        const txt = modal.innerText;
        const remember = document.getElementById('closeRemember').checked;
        const focused = document.activeElement && document.activeElement.id;
        const role = modal.querySelector('.modal-card').getAttribute('role');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await new Promise((res) => setTimeout(res, 100));
        return { open, txt, remember, focused, role, closed: modal.hidden, cfg: localStorage.getItem('mdreader.windowConfig'), backFocus: document.activeElement && document.activeElement.id };
      });
      assert(r.open, '关闭弹窗未出现');
      assert(r.txt.indexOf('最小化到托盘') !== -1 && r.txt.indexOf('直接关闭') !== -1, '缺少选项文案');
      assert(r.txt.indexOf('记住此选择') !== -1, '缺少记住复选框文案');
      assert(!r.remember, '记住复选框应默认不勾选');
      eq(r.focused, 'closeChoiceTray', '默认焦点');
      eq(r.role, 'alertdialog', '弹窗角色');
      assert(r.closed, 'Esc 未关闭');
      eq(r.cfg, null, '未记住时不应写配置');
      eq(r.backFocus, 'btnCloseApp', '关闭后焦点归还');
      return 'ok';
    });

    await test('C2 选择「最小化到托盘」不记住：隐藏主界面、显示托盘浮标、不写记住；「恢复」后还原', async () => {
      const r = await b.run(async () => {
        document.getElementById('btnCloseApp').click();
        await new Promise((res) => setTimeout(res, 100));
        document.getElementById('closeChoiceTray').click();
        await new Promise((res) => setTimeout(res, 180));
        const step1 = {
          appHidden: document.getElementById('app').hidden,
          appDisplay: getComputedStyle(document.getElementById('app')).display,
          trayShown: !document.getElementById('trayDock').hidden,
          trayText: document.getElementById('trayDock').innerText.replace(/\s+/g, ' ').trim(),
          trayRect: (function () { const rc = document.getElementById('trayDock').getBoundingClientRect(); return { right: Math.round(window.innerWidth - rc.right), bottom: Math.round(window.innerHeight - rc.bottom), w: Math.round(rc.width) }; })(),
          cfg: localStorage.getItem('mdreader.windowConfig'),
          focused: document.activeElement && document.activeElement.id
        };
        document.getElementById('trayRestore').click();
        await new Promise((res) => setTimeout(res, 160));
        const step2 = {
          appHidden: document.getElementById('app').hidden,
          trayHidden: document.getElementById('trayDock').hidden,
          focused: document.activeElement && document.activeElement.id
        };
        return { step1, step2 };
      });
      assert(r.step1.appHidden && r.step1.appDisplay === 'none', '主界面应隐藏');
      assert(r.step1.trayShown, '托盘浮标应显示');
      assert(r.step1.trayText.indexOf('正在后台运行') !== -1, '托盘文案：' + r.step1.trayText);
      assert(r.step1.trayRect.right <= 40 && r.step1.trayRect.bottom <= 40 && r.step1.trayRect.w > 200, '托盘应位于右下角：' + JSON.stringify(r.step1.trayRect));
      eq(r.step1.cfg, null, '未勾选记住不应写配置');
      eq(r.step1.focused, 'trayRestore', '托盘默认焦点');
      assert(!r.step2.appHidden && r.step2.trayHidden, '恢复后应还原主界面并隐藏托盘');
      eq(r.step2.focused, 'btnCloseApp', '恢复后焦点');
      return 'ok';
    });

    await test('C3 选择「直接关闭」并勾选记住：写入配置、显示已退出界面；刷新后记住生效', async () => {
      const r = await b.run(async () => {
        document.getElementById('btnCloseApp').click();
        await new Promise((res) => setTimeout(res, 100));
        document.getElementById('closeRemember').click();
        document.getElementById('closeChoiceExit').click();
        await new Promise((res) => setTimeout(res, 380));
        const cs = document.getElementById('closedScreen');
        const step1 = {
          appHidden: document.getElementById('app').hidden,
          closedShown: !cs.hidden,
          closedDisplay: getComputedStyle(cs).display,
          text: cs.innerText.replace(/\s+/g, ' ').trim(),
          focused: document.activeElement && document.activeElement.id,
          cfg: JSON.parse(localStorage.getItem('mdreader.windowConfig') || 'null'),
          modalHidden: document.getElementById('closeModal').hidden
        };
        return step1;
      });
      assert(r.closedShown && r.closedDisplay !== 'none', '已退出界面应显示');
      assert(r.appHidden, '主界面应隐藏');
      assert(r.text.indexOf('MdReader 已退出') !== -1, '文案：' + r.text);
      eq(r.focused, 'closedReopen', '焦点应落在重新打开按钮');
      assert(r.modalHidden, '选择弹窗应关闭');
      eq(r.cfg.close_action, 'exit_app', 'close_action');
      eq(r.cfg.remember_choice, true, 'remember_choice');

      await b.goto(PAGE);
      const persisted = await b.run(() => ({
        cfg: JSON.parse(localStorage.getItem('mdreader.windowConfig') || 'null'),
        remember: document.getElementById('rememberChoiceToggle').checked,
        exitActive: document.querySelector('[data-close-action-opt="exit_app"]').classList.contains('active'),
        exitPressed: document.querySelector('[data-close-action-opt="exit_app"]').getAttribute('aria-pressed')
      }));
      assert(persisted.cfg.remember_choice === true && persisted.cfg.close_action === 'exit_app', '刷新后配置应保持');
      assert(persisted.remember, '设置抽屉「记住我的选择」应勾选');
      assert(persisted.exitActive && persisted.exitPressed === 'true', '设置抽屉「直接退出」应为选中态');
    });

    await test('C4 记住后再次点击关闭：不再弹窗，直接进入已退出界面', async () => {
      const r = await b.run(async () => {
        document.getElementById('btnCloseApp').click();
        await new Promise((res) => setTimeout(res, 350));
        return { modalHidden: document.getElementById('closeModal').hidden, closed: !document.getElementById('closedScreen').hidden };
      });
      assert(r.modalHidden, '不应再弹选择框');
      assert(r.closed, '应直接进入已退出界面');
    });

    await test('C5 设置抽屉切换为「最小化到托盘」自动记住；点击关闭直接进托盘；点托盘电源进入已退出界面', async () => {
      await fresh();
      const r = await b.run(async () => {
        document.getElementById('btnSettings').click();
        await new Promise((res) => setTimeout(res, 150));
        document.querySelector('[data-close-action-opt="minimize_to_tray"]').click();
        await new Promise((res) => setTimeout(res, 80));
        const cfg1 = JSON.parse(localStorage.getItem('mdreader.windowConfig') || 'null');
        const remember = document.getElementById('rememberChoiceToggle').checked;
        document.getElementById('settingsClose').click();
        await new Promise((res) => setTimeout(res, 150));
        document.getElementById('btnCloseApp').click();
        await new Promise((res) => setTimeout(res, 200));
        const trayShown = !document.getElementById('trayDock').hidden;
        const modalHidden = document.getElementById('closeModal').hidden;
        document.getElementById('trayExit').click();
        await new Promise((res) => setTimeout(res, 380));
        const closed = !document.getElementById('closedScreen').hidden;
        const trayHidden = document.getElementById('trayDock').hidden;
        return { cfg1, remember, trayShown, modalHidden, closed, trayHidden, cfg2: JSON.parse(localStorage.getItem('mdreader.windowConfig') || 'null') };
      });
      assert(r.cfg1 && r.cfg1.close_action === 'minimize_to_tray' && r.cfg1.remember_choice === true, '设置切换应自动记住：' + JSON.stringify(r.cfg1));
      assert(r.remember, '记住复选框应同步勾选');
      assert(r.trayShown && r.modalHidden, '应直接进入托盘而不弹窗');
      assert(r.closed && r.trayHidden, '托盘电源应进入已退出界面并隐藏托盘');
      eq(r.cfg2.close_action, 'minimize_to_tray', '托盘退出不应改写记住的关闭动作');
    });

    await test('C6 在设置中取消「记住我的选择」后，再次点击关闭恢复询问弹窗', async () => {
      await fresh();
      const r = await b.run(async () => {
        document.getElementById('btnSettings').click();
        await new Promise((res) => setTimeout(res, 120));
        const cb = document.getElementById('rememberChoiceToggle');
        cb.click(); // true
        await new Promise((res) => setTimeout(res, 60));
        const afterOn = JSON.parse(localStorage.getItem('mdreader.windowConfig') || 'null');
        cb.click(); // false
        await new Promise((res) => setTimeout(res, 60));
        const afterOff = JSON.parse(localStorage.getItem('mdreader.windowConfig') || 'null');
        document.getElementById('btnCloseApp').click(); // 设置在打开状态时点顶栏关闭按钮
        await new Promise((res) => setTimeout(res, 150));
        return { afterOn, afterOff, modalOpen: !document.getElementById('closeModal').hidden, settingsOpen: document.getElementById('settingsPanel').classList.contains('open') };
      });
      assert(r.afterOn && r.afterOn.remember_choice === true, '勾选应写入 remember_choice=true');
      assert(r.afterOff && r.afterOff.remember_choice === false, '取消勾选应写入 remember_choice=false');
      assert(r.modalOpen, '未记住时应弹出选择框');
      assert(r.settingsOpen, '关闭弹窗出现时设置抽屉仍保持打开（待用户选择）');
    });

    /* ============================================================
     * D. PRD 功能需求 FR-1 ~ FR-8 扩展
     * ============================================================ */
    await fresh();

    await test('D1 FR-1.1 多文件打开与类型校验（真实文件输入）', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-files-'));
      const f1 = path.join(dir, '本地一.md');
      const f2 = path.join(dir, 'notes.txt');
      const f3 = path.join(dir, 'bad.exe');
      const f4 = path.join(dir, 'empty.md');
      fs.writeFileSync(f1, '# 本地一\n\n来自本地的正文 A', 'utf8');
      fs.writeFileSync(f2, '纯文本内容 B', 'utf8');
      fs.writeFileSync(f3, 'MZ binary', 'utf8');
      fs.writeFileSync(f4, '   \n', 'utf8');
      tmpFiles = [dir];
      await b.setFiles('#fileInput', [f1, f2]);
      await waitUntil(() => b.ev('document.querySelectorAll("#docList .doc-row").length >= 6'), 4000, '文档条目增加');
      const r1 = await b.run(() => ({
        rows: Array.from(document.querySelectorAll('#docList .doc-row')).map((r) => ({ name: r.querySelector('.doc-name').textContent, badge: r.querySelector('.doc-badge').textContent, active: r.classList.contains('active') })),
        title: document.getElementById('docTitle').textContent,
        toasts: document.getElementById('toastStack').innerText,
        preview: document.getElementById('preview').innerText
      }));
      const locals = r1.rows.filter((x) => x.badge === '本地');
      eq(locals.length, 2, '本地文档条目数');
      eq(locals.map((x) => x.name).join(','), '本地一.md,notes.txt', '本地文档名称');
      eq(r1.title, 'notes.txt', '应激活最后打开的文件');
      assert(r1.toasts.indexOf('已打开 2 个文件') !== -1, '多文件提示：' + r1.toasts);
      assert(r1.preview.indexOf('纯文本内容 B') !== -1, '预览应渲染本地文本');

      await b.setFiles('#fileInput', [f3]);
      await sleep(220);
      const tBad = await b.ev('document.getElementById("toastStack").innerText');
      assert(tBad.indexOf('请选择 Markdown 或文本文件') !== -1, '不支持类型提示：' + tBad);

      await b.setFiles('#fileInput', [f4]);
      await sleep(300);
      const tEmpty = await b.ev('document.getElementById("toastStack").innerText');
      assert(tEmpty.indexOf('内容为空') !== -1, '空文件提示：' + tEmpty);

      const draftKeys = await b.run(() => Object.keys(localStorage).filter((k) => k.indexOf('mdreader.draft.') === 0 && k.indexOf('local-') !== -1));
      eq(draftKeys.length, 0, '本地文件不应写入草稿键');
      const status = await b.ev('document.getElementById("statusSave").textContent');
      assert(status.indexOf('本地文件') !== -1, '本地文件状态提示：' + status);
      return { docs: r1.rows.length };
    });

    await test('D2 FR-1.5 示例草稿自动保存、重置按钮恢复原文并清除草稿', async () => {
      await fresh();
      const r = await b.run(async () => {
        const original = document.getElementById('editor').value;
        const ta = document.getElementById('editor');
        ta.value = original + '\n\n追加一段草稿内容';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        const dirtyBefore = !document.getElementById('dirtyDot').hidden;
        await new Promise((res) => setTimeout(res, 620));
        const draftAfter = localStorage.getItem('mdreader.draft.welcome');
        const resetBtn = document.querySelector('.doc-reset');
        const dirtyAfter = document.getElementById('dirtyDot').hidden;
        let toastText = '';
        if (resetBtn) { resetBtn.click(); await new Promise((res) => setTimeout(res, 150)); toastText = document.getElementById('toastStack').innerText; }
        return {
          dirtyBefore, dirtyAfter,
          draftSaved: !!draftAfter && draftAfter.indexOf('追加一段草稿内容') !== -1,
          hasReset: !!resetBtn,
          restored: document.getElementById('editor').value === original,
          draftCleared: localStorage.getItem('mdreader.draft.welcome') === null,
          resetGone: !document.querySelector('.doc-reset'),
          toastText
        };
      });
      assert(r.dirtyBefore, '输入后应显示未保存圆点');
      assert(r.dirtyAfter, '保存后圆点应隐藏');
      assert(r.draftSaved, '草稿应写入 localStorage');
      assert(r.hasReset, '修改后应出现重置按钮');
      assert(r.restored, '重置后应恢复原文');
      assert(r.draftCleared, '重置后应清除草稿');
      assert(r.resetGone, '重置后重置按钮应消失');
      assert(r.toastText.indexOf('已恢复示例原文') !== -1, '重置提示：' + r.toastText);
      return 'ok';
    });

    await test('D3 FR-2.1 Setext 标题与闭合 ATX 标题、锚点 id', async () => {
      const r = await b.run(() => {
        const out = MdReader.render('主标题一\n===\n\n## 二级标题 ##\n\n### 三级 ###');
        const div = document.createElement('div');
        div.innerHTML = out.html;
        return { h1: div.querySelector('h1').textContent, h2: div.querySelector('h2').textContent, h3: div.querySelector('h3').textContent, ids: Array.from(div.querySelectorAll('h1,h2,h3')).map((h) => h.id).join(','), headings: out.headings.length };
      });
      eq(r.h1, '主标题一', 'Setext h1');
      eq(r.h2, '二级标题', '闭合 ATX h2');
      eq(r.h3, '三级', '闭合 ATX h3');
      eq(r.ids, 'h-1,h-2,h-3', '锚点 id 序列');
      eq(r.headings, 3, '标题计数');
    });

    await test('D4 FR-2.2 软换行中文不补空格、西文补空格；硬换行生成 br', async () => {
      const r = await b.run(() => {
        const wrap = (s) => { const d = document.createElement('div'); d.innerHTML = MdReader.render(s).html; return d; };
        const cjk = wrap('你好\n世界').textContent;
        const latin = wrap('hello\nworld').textContent;
        const hard = wrap('第一行  \n第二行').querySelectorAll('br').length;
        const hard2 = wrap('第一行\\\n第二行').querySelectorAll('br').length;
        return { cjk, latin, hard, hard2 };
      });
      eq(r.cjk, '你好世界', '中文软换行');
      eq(r.latin, 'hello world', '西文软换行');
      eq(r.hard, 1, '两空格硬换行');
      eq(r.hard2, 1, '反斜杠硬换行');
    });

    await test('D5 FR-2.3 高亮 ==文本== 与粗斜体嵌套', async () => {
      const r = await b.run(() => {
        const d = document.createElement('div');
        d.innerHTML = MdReader.render('==重点== 和 ***粗斜体*** 与 **粗 *斜* 粗**').html;
        return { mark: d.querySelectorAll('mark').length, markText: d.querySelector('mark') ? d.querySelector('mark').textContent : '', em: d.querySelectorAll('em').length, strong: d.querySelectorAll('strong').length };
      });
      eq(r.mark, 1, 'mark 数');
      eq(r.markText, '重点', '高亮文本');
      assert(r.em >= 2 && r.strong >= 2, '粗斜体嵌套 em/strong 数量：' + JSON.stringify(r));
    });

    await test('D6 FR-2.4/2.5 代码块：语言标签、高亮 token、复制按钮', async () => {
      const r = await b.run(() => {
        const d = document.createElement('div');
        d.innerHTML = MdReader.render('```js\nconst answer = 42; // 注释\nfunction hi() { return "x"; }\n```\n\n```\nplain\n```').html;
        const blocks = Array.from(d.querySelectorAll('.code-block'));
        return {
          blocks: blocks.length,
          lang0: blocks[0].querySelector('.code-lang').textContent,
          lang1: blocks[1].querySelector('.code-lang').textContent,
          copyBtn: blocks[0].querySelector('.code-copy') && blocks[0].querySelector('.code-copy').getAttribute('data-code-index'),
          tokens: ['tok-kw', 'tok-str', 'tok-num', 'tok-com', 'tok-fn'].map((c) => blocks[0].querySelectorAll('.' + c).length),
          plainEscaped: blocks[1].querySelector('code').textContent.trim()
        };
      });
      eq(r.blocks, 2, '代码块数');
      eq(r.lang0, 'js', '语言标签归一');
      eq(r.lang1, 'text', '无语言标签');
      eq(r.copyBtn, '0', '复制按钮索引');
      assert(r.tokens.every((n) => n > 0), '高亮 token：' + JSON.stringify(r.tokens));
      eq(r.plainEscaped, 'plain', '无语言代码原样');
    });

    await test('D7 FR-2.6 引用与 GFM 提示块五种类型（中文标题）', async () => {
      const r = await b.run(() => {
        const types = { NOTE: ['callout-note', '注意'], TIP: ['callout-tip', '提示'], IMPORTANT: ['callout-important', '重要'], WARNING: ['callout-warning', '警告'], CAUTION: ['callout-caution', '谨慎'] };
        const out = {};
        Object.keys(types).forEach((k) => {
          const d = document.createElement('div');
          d.innerHTML = MdReader.render('> [!' + k + ']\n> 正文内容').html;
          const c = d.querySelector('.callout');
          out[k] = { ok: !!c && c.classList.contains(types[k][0]) && c.innerText.indexOf(types[k][1]) !== -1, text: c ? c.innerText.replace(/\s+/g, ' ').trim() : '' };
        });
        const q = document.createElement('div');
        q.innerHTML = MdReader.render('> 普通引用').html;
        return { out, plainBlockquote: !!q.querySelector('blockquote') };
      });
      Object.keys(r.out).forEach((k) => assert(r.out[k].ok, k + ' 提示块不符：' + r.out[k].text));
      assert(r.plainBlockquote, '普通引用应为 blockquote');
    });

    await test('D8 FR-2.7 有序列表起始号 / 嵌套 / 任务列表 disabled checkbox', async () => {
      const r = await b.run(() => {
        const wrap = (s) => { const d = document.createElement('div'); d.innerHTML = MdReader.render(s).html; return d; };
        const ol = wrap('3. 三\n4. 四').querySelector('ol');
        const nested = wrap('- 外层\n  - 内层').querySelector('li ul');
        const tasks = wrap('- [x] 已完成\n- [ ] 未完成');
        const inputs = Array.from(tasks.querySelectorAll('input[type="checkbox"]'));
        return { start: ol.getAttribute('start'), nested: !!nested, checked: inputs[0] && inputs[0].checked, disabled: inputs.every((i) => i.disabled), count: inputs.length };
      });
      eq(r.start, '3', 'ol start');
      assert(r.nested, '嵌套列表应位于父 li 内');
      eq(r.count, 2, '任务复选框数');
      assert(r.checked && r.disabled, '任务列表 checked/disabled');
    });

    await test('D9 FR-2.8 表格对齐类与列数补齐', async () => {
      const r = await b.run(() => {
        const wrap = (s) => { const d = document.createElement('div'); d.innerHTML = MdReader.render(s).html; return d; };
        const t = wrap('| 左 | 中 | 右 |\n| :--- | :---: | ---: |\n| a | b | c |').querySelector('table');
        const ths = Array.from(t.querySelectorAll('th')).map((th) => th.className);
        const tds = Array.from(t.querySelectorAll('tbody td')).map((td) => td.className);
        const short = wrap('| a | b | c |\n| --- | --- | --- |\n| 1 |').querySelector('tbody tr');
        return { ths, tds, shortCells: short.querySelectorAll('td').length };
      });
      eq(r.ths.join(' '), 'align-left align-center align-right', '表头对齐类');
      eq(r.tds.join(' '), 'align-left align-center align-right', '单元格对齐类');
      eq(r.shortCells, 3, '列数补齐');
    });

    await test('D10 FR-2.9 外链安全属性、图片懒加载与 no-referrer', async () => {
      const r = await b.run(() => {
        const d = document.createElement('div');
        d.innerHTML = MdReader.render('[外链](https://example.com/a) <https://example.org> ![图](https://example.com/x.png)').html;
        const a = d.querySelector('a');
        const img = d.querySelector('img');
        return { target: a.getAttribute('target'), rel: a.getAttribute('rel'), autolinks: d.querySelectorAll('a').length, loading: img.getAttribute('loading'), decoding: img.getAttribute('decoding'), referrer: img.getAttribute('referrerpolicy') };
      });
      eq(r.target, '_blank', '外链 target');
      eq(r.rel, 'noopener noreferrer', '外链 rel');
      assert(r.autolinks >= 2, '裸链接自动识别');
      eq(r.loading, 'lazy', '图片 loading');
      eq(r.decoding, 'async', '图片 decoding');
      eq(r.referrer, 'no-referrer', '图片 referrerpolicy');
    });

    await test('D10b FR-2.9 链接包裹图片（徽章）、占位符隔离与本地图片端点改写', async () => {
      const r = await b.run(() => {
        const wrap = (s, opts) => { const d = document.createElement('div'); d.innerHTML = MdReader.render(s, opts).html; return d; };
        const badge = wrap('[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Build](https://example.com/b.svg "状态")](https://example.com)');
        const anchors = Array.from(badge.querySelectorAll('a'));
        const imgs = Array.from(badge.querySelectorAll('img'));
        const mixed = wrap('[**加粗** ![图](https://example.com/x.png) 尾巴](https://example.com)');
        const mixedLink = mixed.querySelector('a');
        const nestedEm = wrap('**粗体** 与 *斜体* 和 ![图](https://example.com/y.png)');
        const local = wrap('![本地](img/a%20b.png) ![带参数](assets/图.png?v=1#p) ![远程](https://example.com/z.png) ![数据](data:image/png;base64,AA==) ![井号](img/a%23b.png) ![问号](img/c%3Fd.png) ![反斜杠](img\\sub\\a%20b.png)', { imageScope: 'scope-test-1' });
        const localImgs = Array.from(local.querySelectorAll('img')).map((i) => i.getAttribute('src'));
        return {
          anchors: anchors.length, imgs: imgs.length,
          badgeHref: anchors[0] ? anchors[0].getAttribute('href') : '',
          badgeSrc: imgs[0] ? imgs[0].getAttribute('src') : '',
          badgeTitle: imgs[1] ? imgs[1].getAttribute('title') : '',
          mixed: { strong: mixedLink && mixedLink.querySelectorAll('strong').length, img: mixedLink && mixedLink.querySelectorAll('img').length, text: mixedLink ? mixedLink.textContent : '' },
          nestedEm: { strong: nestedEm.querySelectorAll('strong').length, em: nestedEm.querySelectorAll('em').length, img: nestedEm.querySelectorAll('img').length },
          localImgs
        };
      });
      eq(r.anchors, 2, '徽章链接数');
      eq(r.imgs, 2, '徽章图片数');
      eq(r.badgeHref, 'LICENSE', '徽章外链');
      eq(r.badgeSrc, 'https://img.shields.io/badge/license-MIT-blue.svg', '徽章图片地址');
      eq(r.badgeTitle, '状态', '徽章 title');
      assert(r.mixed.strong === 1 && r.mixed.img === 1 && /尾巴/.test(r.mixed.text), '链接内混合内容渲染异常：' + JSON.stringify(r.mixed));
      assert(r.nestedEm.strong === 1 && r.nestedEm.em === 1 && r.nestedEm.img === 1, '强调与图片占位符串位：' + JSON.stringify(r.nestedEm));
      eq(r.localImgs[0], '/__local-image?scope=scope-test-1&rel=img%2Fa%20b.png', '本地相对路径改写');
      eq(r.localImgs[1], '/__local-image?scope=scope-test-1&rel=assets%2F%E5%9B%BE.png', '本地中文路径改写（剥离 ?/#）');
      eq(r.localImgs[2], 'https://example.com/z.png', '远程图片不改写');
      eq(r.localImgs[3], 'data:image/png;base64,AA==', 'data:image 不改写');
      eq(r.localImgs[4], '/__local-image?scope=scope-test-1&rel=img%2Fa%23b.png', '图片路径先截断后解码：%23 应保留为文件名中的 #');
      eq(r.localImgs[5], '/__local-image?scope=scope-test-1&rel=img%2Fc%3Fd.png', '图片路径先截断后解码：%3F 应保留为文件名中的 ?');
      eq(r.localImgs[6], '/__local-image?scope=scope-test-1&rel=img%2Fsub%2Fa%20b.png', '本地图片 Windows 反斜杠相对路径应转换为 /');
    });

    await test('D11 FR-2.10 脚注：上标引用与文末返回链接', async () => {
      const r = await b.run(() => {
        const d = document.createElement('div');
        d.innerHTML = MdReader.render('正文引用[^a]\n\n[^a]: 脚注内容').html;
        const ref = d.querySelector('.fn-ref a');
        const fn = d.querySelector('.footnotes');
        const back = d.querySelector('.fn-back');
        return { refHref: ref && ref.getAttribute('href'), fnText: fn ? fn.innerText : '', backHref: back && back.getAttribute('href'), backText: back ? back.textContent.trim() : '' };
      });
      assert(/^#/.test(r.refHref || ''), '脚注引用应指向锚点：' + r.refHref);
      assert(r.fnText.indexOf('脚注内容') !== -1, '脚注内容应渲染');
      assert(r.backHref && r.backText.length > 0, '脚注应含返回链接');
    });

    await test('D12 FR-3.1 无标题文档大纲空状态', async () => {
      await fresh();
      const r = await b.run(async () => {
        const ta = document.getElementById('editor');
        ta.value = '只有一段普通文字，没有任何标题。';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((res) => setTimeout(res, 260));
        const empty = document.querySelector('#toc .toc-empty');
        return { empty: empty ? empty.textContent : '', count: document.getElementById('tocCount').textContent, items: document.querySelectorAll('#toc .toc-item').length };
      });
      eq(r.empty, '当前文档没有标题', '大纲空状态文案');
      eq(r.count, '0', '大纲计数');
      eq(r.items, 0, '大纲项数');
    });

    await test('D13 FR-3.2 阅读进度条与百分比随滚动更新（100%）', async () => {
      await fresh();
      const r = await b.run(async () => {
        const sc = document.getElementById('previewScroll');
        sc.scrollTop = sc.scrollHeight;
        sc.dispatchEvent(new Event('scroll'));
        await new Promise((res) => setTimeout(res, 200));
        return { prog: document.getElementById('statusProgress').textContent, fill: document.getElementById('progressFill').style.width, sh: sc.scrollHeight, ch: sc.clientHeight, st: Math.round(sc.scrollTop), mode: document.getElementById('app').dataset.mode, ov: getComputedStyle(sc).overflowY };
      });
      assert(r.prog.indexOf('100%') !== -1, '进度文案：' + r.prog + ' 诊断：' + JSON.stringify(r));
      assert(r.fill === '100%' || r.fill === '100.00%', '进度条宽度：' + r.fill);
    });

    await test('D14 FR-3.3 字数目测：中文按字、西文按词、行数与约读分钟', async () => {
      await fresh();
      const r = await b.run(async () => {
        const ta = document.getElementById('editor');
        ta.value = '你好世界\nabc def';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((res) => setTimeout(res, 80));
        return document.getElementById('statusStats').textContent;
      });
      eq(r, '6 字 · 2 行 · 约 1 分钟', '统计文案');
    });

    await test('D15 FR-3.4 文内搜索高亮；切到编辑模式后清理 mark 并收起搜索条', async () => {
      await fresh();
      const r = await b.run(async () => {
        document.querySelector('.mode-switch [data-mode="split"]').click();
        await new Promise((res) => setTimeout(res, 150));
        document.getElementById('btnSearch').click();
        await new Promise((res) => setTimeout(res, 80));
        const input = document.getElementById('searchInput');
        const diag1 = { barHidden: document.getElementById('searchBar').hidden, active: document.activeElement && document.activeElement.id };
        input.value = 'Markdown';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((res) => setTimeout(res, 180));
        const before = { marks: document.querySelectorAll('#preview mark').length, count: document.getElementById('searchCount').textContent, bar: !document.getElementById('searchBar').hidden, active: document.activeElement && document.activeElement.id, diag1, q: input.value, mode: document.getElementById('app').dataset.mode, htmlHasHit: document.getElementById('preview').innerHTML.indexOf('search-hit') !== -1, hasWord: document.getElementById('preview').textContent.indexOf('Markdown') !== -1, errs: window.__errs.slice() };
        document.querySelector('[data-mode="edit"]').click();
        await new Promise((res) => setTimeout(res, 180));
        const after = { marks: document.querySelectorAll('#preview mark').length, barHidden: document.getElementById('searchBar').hidden };
        return { before, after };
      });
      assert(r.before.marks > 0, '搜索应高亮命中，诊断：' + JSON.stringify(r.before).slice(0, 600));
      assert(/\d+\/\d+/.test(r.before.count), '搜索计数格式：' + r.before.count);
      assert(r.before.bar, '搜索条应显示');
      eq(r.before.active, 'searchInput', '打开搜索后焦点应在输入框');
      eq(r.after.marks, 0, '切到编辑模式后不应残留 mark');
      assert(r.after.barHidden, '切到编辑模式后搜索条应收起');
    });

    await test('D16 FR-3.5 键盘 F 切换专注模式、Esc 退出并同步 aria-pressed', async () => {
      await fresh();
      const r = await b.run(async () => {
        const press = (key) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: key, bubbles: true, cancelable: true }));
        press('f');
        await new Promise((res) => setTimeout(res, 120));
        const on = { cls: document.getElementById('app').classList.contains('focus-mode'), pressed: document.getElementById('btnFocus').getAttribute('aria-pressed') };
        press('Escape');
        await new Promise((res) => setTimeout(res, 120));
        const off = { cls: document.getElementById('app').classList.contains('focus-mode'), pressed: document.getElementById('btnFocus').getAttribute('aria-pressed') };
        return { on, off };
      });
      assert(r.on.cls && r.on.pressed === 'true', '按 F 应进入专注模式');
      assert(!r.off.cls && r.off.pressed === 'false', 'Esc 应退出专注模式');
    });

    await test('D17 FR-3.6 状态栏渲染耗时格式', async () => {
      await fresh();
      const t = await b.ev('document.getElementById("statusRender").textContent');
      assert(/^渲染 \d+(\.\d)? ms$/.test(t), '渲染耗时格式：' + t);
      return t;
    });

    await test('D18 FR-4.1 三模式切换：data-mode 与面板可见性', async () => {
      await fresh();
      const r = await b.run(async () => {
        const vis = (id) => { const el = document.getElementById(id); const cs = getComputedStyle(el); return cs.display !== 'none' && cs.visibility !== 'hidden'; };
        const out = {};
        for (const m of ['read', 'split', 'edit']) {
          const btn = document.querySelector('.mode-switch [data-mode="' + m + '"]');
          btn.click();
          await new Promise((res) => setTimeout(res, 120));
          out[m] = { mode: document.getElementById('app').dataset.mode, editor: vis('editorPane'), preview: vis('previewPane'), pressed: btn.getAttribute('aria-pressed'), others: Array.from(document.querySelectorAll('.mode-switch .mode-btn')).filter((x) => x !== btn).map((x) => x.getAttribute('aria-pressed')).join(',') };
        }
        return out;
      });
      eq(r.read.mode, 'read', 'read data-mode'); assert(!r.read.editor && r.read.preview, '阅读模式仅预览');
      eq(r.edit.mode, 'edit', 'edit data-mode'); assert(r.edit.editor && !r.edit.preview, '编辑模式仅编辑器');
      eq(r.split.mode, 'split', 'split data-mode'); assert(r.split.editor && r.split.preview, '分屏模式两栏可见');
      assert(r.edit.pressed === 'true' && r.edit.others === 'false,false', '编辑按钮 aria-pressed 同步：' + JSON.stringify(r.edit));
      assert(r.read.pressed === 'true' && r.split.pressed === 'true', '各模式按钮 aria-pressed 同步：' + JSON.stringify({ read: r.read, split: r.split }));
    });

    await test('D19 FR-4.2 输入 → 预览刷新 ≤ 150ms（60ms 防抖）且大纲同步', async () => {
      await fresh();
      const r = await b.run(async () => {
        document.querySelector('[data-mode="split"]').click();
        await new Promise((res) => setTimeout(res, 150));
        const ta = document.getElementById('editor');
        ta.value = '# 新标题测试\n\n新段落内容';
        const t0 = performance.now();
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        let elapsed = -1;
        for (let i = 0; i < 60; i++) {
          await new Promise((res) => requestAnimationFrame(res));
          const h1 = document.querySelector('#preview h1');
          if (h1 && h1.textContent === '新标题测试') { elapsed = performance.now() - t0; break; }
        }
        const toc = Array.from(document.querySelectorAll('#toc .toc-item')).map((b) => b.textContent);
        return { elapsed, toc, tocCount: document.getElementById('tocCount').textContent };
      });
      assert(r.elapsed > 0 && r.elapsed <= 150, '输入到预览耗时：' + r.elapsed + 'ms');
      eq(r.tocCount, '1', '大纲数量');
      eq(r.toc.join(','), '新标题测试', '大纲同步');
      return Math.round(r.elapsed * 10) / 10 + 'ms';
    });

    await test('D20 FR-4.4 分隔条键盘调整（→ 48 / End 72 / Home 28）、双击恢复 46 并持久化', async () => {
      await fresh();
      const r = await b.run(async () => {
        document.querySelector('[data-mode="split"]').click();
        await new Promise((res) => setTimeout(res, 150));
        const rz = document.getElementById('paneResizer');
        const key = (k) => rz.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
        const val = () => rz.getAttribute('aria-valuenow');
        const v0 = val();
        rz.focus();
        key('ArrowRight'); const v1 = val();
        key('End'); const v2 = val();
        key('Home'); const v3 = val();
        rz.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        const v4 = val();
        await new Promise((res) => setTimeout(res, 120));
        const stored = JSON.parse(localStorage.getItem('mdreader.settings') || '{}').splitRatio;
        return { v0, v1, v2, v3, v4, stored };
      });
      eq(r.v0, '46', '初始比例'); eq(r.v1, '48', '→ 后'); eq(r.v2, '72', 'End'); eq(r.v3, '28', 'Home'); eq(r.v4, '46', '双击恢复');
      eq(r.stored, 0.46, '持久化 splitRatio');
    });

    await test('D21 FR-4.5 编辑态：未保存圆点出现、400ms 后自动保存并更新时间', async () => {
      await fresh();
      const r = await b.run(async () => {
        const ta = document.getElementById('editor');
        ta.value += '\n编辑一行';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        const dotNow = !document.getElementById('dirtyDot').hidden;
        await new Promise((res) => setTimeout(res, 620));
        return { dotNow, dotLater: document.getElementById('dirtyDot').hidden, status: document.getElementById('statusSave').textContent, dotTitle: document.getElementById('dirtyDot').getAttribute('title') };
      });
      assert(r.dotNow, '输入后应显示未保存圆点');
      assert(r.dotLater, '保存后圆点应消失');
      assert(/^已自动保存 \d{2}:\d{2}(:\d{2})?$/.test(r.status), '保存状态文案：' + r.status);
    });

    await test('D22 FR-4.6 Tab 插入两空格；有选区时保留选中文本并前置缩进', async () => {
      await fresh();
      const r = await b.run(async () => {
        const ta = document.getElementById('editor');
        const tab = () => { const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }); ta.dispatchEvent(ev); return ev.defaultPrevented; };
        ta.value = 'abc'; ta.focus(); ta.setSelectionRange(1, 1);
        const p1 = tab(); const v1 = ta.value; const s1 = ta.selectionStart;
        ta.value = 'abc'; ta.setSelectionRange(1, 3);
        const p2 = tab(); const v2 = ta.value; const s2 = ta.selectionStart; const e2 = ta.selectionEnd;
        return { p1, v1, s1, p2, v2, s2, e2 };
      });
      assert(r.p1 && r.p2, 'Tab 应被拦截（preventDefault）');
      eq(r.v1, 'a  bc', '折叠光标插入'); eq(r.s1, 3, '折叠光标位置');
      eq(r.v2, 'a  bc', '选区前置缩进且不丢文本'); eq(r.s2, 3, '选区起点'); eq(r.e2, 5, '选区终点');
    });

    await test('D23 FR-5.1 加粗：有选区包裹且选区仍停留内部文字', async () => {
      await fresh();
      const r = await b.run(async () => {
        const ta = document.getElementById('editor');
        ta.value = 'hello world'; ta.focus(); ta.setSelectionRange(0, 5);
        document.querySelector('[data-action="bold"]').click();
        await new Promise((res) => setTimeout(res, 80));
        return { value: ta.value, s: ta.selectionStart, e: ta.selectionEnd };
      });
      eq(r.value, '**hello** world', '加粗结果');
      assert(r.s === 2 && r.e === 7, '选区应停留在 hello 内：' + r.s + '-' + r.e);
    });

    await test('D24 FR-5.2 引用与有序列表逐行应用', async () => {
      await fresh();
      const r = await b.run(async () => {
        const ta = document.getElementById('editor');
        const act = (a) => document.querySelector('[data-action="' + a + '"]').click();
        ta.value = 'a\nb\nc'; ta.focus(); ta.setSelectionRange(0, ta.value.length);
        act('ol'); const ol = ta.value; const olSel = [ta.selectionStart, ta.selectionEnd];
        ta.value = 'a\nb'; ta.focus(); ta.setSelectionRange(0, 3);
        act('quote'); const quote = ta.value;
        return { ol, olSel, quote };
      });
      eq(r.ol, '1. a\n2. b\n3. c', '有序列表逐行编号');
      eq(r.quote, '> a\n> b', '引用逐行应用');
    });

    await test('D25 FR-5.3 插入块：表格 / 分割线 / 代码块 / 链接', async () => {
      await fresh();
      const r = await b.run(async () => {
        const ta = document.getElementById('editor');
        const act = (a) => document.querySelector('[data-action="' + a + '"]').click();
        ta.value = ''; ta.focus(); ta.setSelectionRange(0, 0); act('table'); const table = ta.value;
        ta.value = '段落'; ta.focus(); ta.setSelectionRange(2, 2); act('hr'); const hr = ta.value;
        ta.value = ''; ta.focus(); ta.setSelectionRange(0, 0); act('codeblock'); const code = ta.value;
        ta.value = '链接'; ta.focus(); ta.setSelectionRange(0, 2); act('link'); const link = ta.value;
        return { table, hr, code, link };
      });
      assert(r.table.indexOf('| 列 1 | 列 2 | 列 3 |') === 0 && r.table.indexOf('| --- | --- | --- |') !== -1 && (r.table.match(/\| 内容 \| 内容 \| 内容 \|/g) || []).length === 2, '表格模板：' + JSON.stringify(r.table));
      assert(r.hr.indexOf('段落') !== -1 && /(^|\n)---(\n|$)/.test(r.hr), '分割线应另起一行：' + JSON.stringify(r.hr));
      assert(r.code.indexOf('```') !== -1, '代码块围栏：' + JSON.stringify(r.code));
      assert(r.link.indexOf('[链接](') !== -1 || r.link.indexOf('[](https://)') !== -1, '链接语法：' + JSON.stringify(r.link));
    });

    await test('D26 FR-5.4 整理格式：标题空格归一、行尾空白、列表符号、压缩空行、代码块不动、幂等；整洁时提示', async () => {
      await fresh();
      const r = await b.run(() => {
        const src = '##   多空格标题\n正文行尾单空格 \n\n\n\n- 项目一\n* 项目二\n\n```\n##  代码里的标题   \n\n\n```\n';
        const once = MdReader.format(src);
        const twice = MdReader.format(once);
        return {
          once,
          idempotent: once === twice,
          codeInside: once.indexOf('##  代码里的标题   \n\n\n') !== -1,
          hashNoSpace: MdReader.format('##标题\n'),
          hardBreak: MdReader.format('第一行  \n第二行\n')
        };
      });
      assert(r.once.indexOf('## 多空格标题\n') === 0, '标题多余空格应归一：' + JSON.stringify(r.once));
      assert(r.once.indexOf('正文行尾单空格\n') !== -1 && r.once.indexOf('正文行尾单空格 \n') === -1, '行尾单个空格应清除：' + JSON.stringify(r.once));
      assert(r.once.split('```')[0].indexOf('\n\n\n') === -1, '代码块之外的连续空行应压缩：' + JSON.stringify(r.once));
      assert(r.once.indexOf('- 项目一') !== -1 && r.once.indexOf('- 项目二') !== -1, '列表符号应统一：' + JSON.stringify(r.once));
      assert(r.codeInside, '代码块内部字节不应改动');
      assert(r.idempotent, 'format 应幂等');
      eq(r.hashNoSpace, '##标题\n', '缺少空格的 #标题 应保守保留（不改变 CommonMark 语义）');
      assert(r.hardBreak.indexOf('第一行  \n第二行') === 0, '两个及以上行尾空格应保留为硬换行：' + JSON.stringify(r.hardBreak));

      const tidy = await b.run(async () => {
        const ta = document.getElementById('editor');
        ta.value = '# 标题\n\n正文段落\n';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('[data-action="format"]').click();
        await new Promise((res) => setTimeout(res, 150));
        return { toast: document.getElementById('toastStack').innerText, value: ta.value };
      });
      assert(tidy.toast.indexOf('文档格式已经很整洁') !== -1, '整洁文档应提示已整洁：' + tidy.toast);
      eq(tidy.value, '# 标题\n\n正文段落\n', '整洁文档不应被改动');
      return 'ok';
    });

    await test('D27 FR-6.1 首屏主题脚本白名单：非法主题回退；无闪烁脚本先于样式', async () => {
      await b.ev('localStorage.setItem("mdreader.settings", JSON.stringify({ theme: "hacker", themeAuto: false }))');
      await b.goto(PAGE);
      const r = await b.run(() => {
        const html = document.documentElement;
        const raw = document.head.innerHTML;
        return { theme: html.getAttribute('data-theme'), invalidStored: JSON.parse(localStorage.getItem('mdreader.settings')).theme, scriptBeforeCss: raw.indexOf('localStorage.getItem(\'mdreader.settings\')') !== -1 && raw.indexOf('mdreader.settings') < raw.indexOf('styles.css'), metaColor: document.querySelector('meta[name="theme-color"]') ? document.querySelector('meta[name="theme-color"]').content : null, metaVersion: document.querySelector('meta[name="mdreader-version"]') ? document.querySelector('meta[name="mdreader-version"]').content : null };
      });
      assert(['light', 'dark'].indexOf(r.theme) !== -1, '非法主题应回退为浅色/深色：' + r.theme);
      assert(r.scriptBeforeCss, '首屏主题脚本应位于样式表之前');
      eq(r.metaColor, '#4f46e5', 'theme-color');
      eq(r.metaVersion, '1.1.0', 'mdreader-version');
    });

    await test('D28 FR-6.2 顶栏主题按钮切换深浅色并同步提示文案，themeAuto 置 false', async () => {
      await fresh();
      const r = await b.run(async () => {
        const btn = document.getElementById('btnTheme');
        const before = { theme: document.documentElement.getAttribute('data-theme'), tip: btn.getAttribute('data-tooltip') };
        btn.click();
        await new Promise((res) => setTimeout(res, 100));
        const after = { theme: document.documentElement.getAttribute('data-theme'), tip: btn.getAttribute('data-tooltip'), svg: btn.querySelectorAll('.ico svg').length };
        const stored = JSON.parse(localStorage.getItem('mdreader.settings') || '{}');
        btn.click();
        await new Promise((res) => setTimeout(res, 100));
        return { before, after, stored, back: document.documentElement.getAttribute('data-theme') };
      });
      assert(r.before.theme !== r.after.theme, '点击应切换主题');
      assert(r.before.tip.indexOf('切换到') === 0 && r.after.tip.indexOf('切换到') === 0 && r.before.tip !== r.after.tip, '提示应随主题动态更新：' + JSON.stringify([r.before.tip, r.after.tip]));
      eq(r.after.svg, 1, '按钮内应保持 1 个图标');
      eq(r.stored.themeAuto, false, '手动切换后 themeAuto=false');
      eq(r.back, r.before.theme, '再次点击应切回');
    });

    await test('D29 FR-6.3 设置抽屉：inert/焦点/Tab 约束、字号实时生效、恢复默认', async () => {
      await fresh();
      const r = await b.run(async () => {
        const panel = document.getElementById('settingsPanel');
        const closedInert = panel.inert === true && panel.getAttribute('aria-hidden') === 'true';
        const opener = document.getElementById('btnSettings');
        opener.focus();
        opener.click();
        await new Promise((res) => setTimeout(res, 180));
        const opened = { open: panel.classList.contains('open'), inert: panel.inert, ariaHidden: panel.getAttribute('aria-hidden'), focused: document.activeElement && document.activeElement.id, expanded: document.getElementById('btnSettings').getAttribute('aria-expanded') };
        const range = document.getElementById('fontSizeRange');
        range.value = '20'; range.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((res) => setTimeout(res, 80));
        const applied = { css: document.documentElement.style.getPropertyValue('--reader-font-size'), computed: getComputedStyle(document.querySelector('.markdown-body')).fontSize, label: document.getElementById('fontSizeValue').textContent };
        const focusables = Array.from(panel.querySelectorAll('button, input, [tabindex]:not([tabindex="-1"])')).filter((el) => !el.disabled && el.offsetParent !== null);
        const last = focusables[focusables.length - 1];
        last.focus();
        const evTab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
        last.dispatchEvent(evTab);
        const trapped = { prevented: evTab.defaultPrevented, focusedAfter: document.activeElement && focusables.indexOf(document.activeElement) };
        document.getElementById('btnResetSettings').click();
        await new Promise((res) => setTimeout(res, 100));
        const reset = { css: document.documentElement.style.getPropertyValue('--reader-font-size'), toast: document.getElementById('toastStack').innerText };
        document.getElementById('settingsClose').click();
        await new Promise((res) => setTimeout(res, 120));
        return { closedInert, opened, applied, trapped, reset, closedAgain: panel.inert === true, focusBack: document.activeElement && document.activeElement.id };
      });
      assert(r.closedInert, '关闭态应 inert 且 aria-hidden=true');
      assert(r.opened.open && r.opened.inert === false && r.opened.ariaHidden === 'false', '打开态属性');
      eq(r.opened.focused, 'settingsClose', '打开后焦点');
      eq(r.opened.expanded, 'true', 'btnSettings aria-expanded');
      eq(r.applied.css, '20px', 'CSS 变量');
      eq(r.applied.computed, '20px', '正文计算字号');
      eq(r.applied.label, '20 px', '字号标签');
      assert(r.trapped.prevented && r.trapped.focusedAfter === 0, 'Tab 应从最后一项回到第一项：' + JSON.stringify(r.trapped));
      eq(r.reset.css, '17px', '恢复默认字号');
      assert(r.reset.toast.indexOf('已恢复默认设置') !== -1, '恢复默认提示');
      assert(r.closedAgain, '关闭后应恢复 inert');
      eq(r.focusBack, 'btnSettings', '关闭后焦点归还设置按钮');
    });

    await test('D30 FR-7.1 导出 Markdown：文件名与内容、Toast 提示', async () => {
      await fresh();
      const r = await b.run(async () => {
        window.__dl = [];
        const origCreate = URL.createObjectURL;
        const origClick = HTMLAnchorElement.prototype.click;
        URL.createObjectURL = function (blob) { window.__blob = blob; return 'blob:mdreader-test'; };
        HTMLAnchorElement.prototype.click = function () { window.__dl.push({ download: this.download, href: this.href }); };
        document.getElementById('btnExport').click();
        await new Promise((res) => setTimeout(res, 80));
        document.querySelector('[data-export="md"]').click();
        await new Promise((res) => setTimeout(res, 120));
        const text = window.__blob ? await window.__blob.text() : '';
        const out = { dl: window.__dl.slice(), text, mime: window.__blob ? window.__blob.type : '', toast: document.getElementById('toastStack').innerText };
        URL.createObjectURL = origCreate; HTMLAnchorElement.prototype.click = origClick;
        return out;
      });
      eq(r.dl.length, 1, '下载次数');
      eq(r.dl[0].download, '欢迎使用 MdReader.md', '下载文件名');
      assert(r.dl[0].href === 'blob:mdreader-test', '下载地址');
      assert(r.text.indexOf('# 欢迎使用 MdReader') === 0, 'Markdown 内容应与编辑器一致');
      assert(r.mime.indexOf('text/markdown') === 0, 'MIME：' + r.mime);
      assert(r.toast.indexOf('已导出 Markdown') !== -1, '导出提示：' + r.toast);
    });

    await test('D31 FR-7.2 / NFR-6 导出独立 HTML：内嵌样式、无脚本、用户 HTML 被转义', async () => {
      await fresh();
      const r = await b.run(async () => {
        const ta = document.getElementById('editor');
        ta.value = '# 导出测试\n\n<script>window.__pwned = 1<\/script>\n\n![x](https://example.com/a.png)\n\n> [!TIP]\n> 提示块\n\n正文^[1]\n\n[^1]: 注';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        window.__dl = [];
        const origCreate = URL.createObjectURL;
        const origClick = HTMLAnchorElement.prototype.click;
        URL.createObjectURL = function (blob) { window.__blob = blob; return 'blob:mdreader-html'; };
        HTMLAnchorElement.prototype.click = function () { window.__dl.push({ download: this.download, href: this.href }); };
        document.getElementById('btnExport').click();
        await new Promise((res) => setTimeout(res, 80));
        document.querySelector('[data-export="html"]').click();
        await new Promise((res) => setTimeout(res, 150));
        const text = window.__blob ? await window.__blob.text() : '';
        const out = { dl: window.__dl.slice(), text, toast: document.getElementById('toastStack').innerText };
        URL.createObjectURL = origCreate; HTMLAnchorElement.prototype.click = origClick;
        return out;
      });
      eq(r.dl.length, 1, '下载次数');
      assert(/\.html$/.test(r.dl[0].download), '文件名后缀：' + r.dl[0].download);
      assert(r.text.indexOf('<!DOCTYPE html>') === 0, '应含 DOCTYPE');
      assert(r.text.indexOf('.callout-tip') !== -1 && r.text.indexOf('.fn-ref') !== -1, '应内嵌阅读样式（Callout / 脚注）');
      assert(r.text.indexOf('<h1') !== -1 && r.text.indexOf('导出测试') !== -1, '应含正文');
      assert(!/<script/i.test(r.text), '导出 HTML 不应包含 script 标签');
      assert(r.text.indexOf('&lt;script&gt;') !== -1, '用户 script 应被转义');
      assert(r.text.indexOf('<img src=x') === -1, '不应出现未转义 HTML');
      assert(r.toast.indexOf('已导出独立 HTML') !== -1, '导出提示：' + r.toast);
    });

    await test('D32 FR-7.3 复制 Markdown 全文到剪贴板并 Toast 提示', async () => {
      await fresh();
      const r = await b.run(async () => {
        let captured = null;
        let mode = 'clipboard';
        try {
          Object.defineProperty(navigator, 'clipboard', { value: { writeText: function (t) { captured = t; return Promise.resolve(); } }, configurable: true });
        } catch (e) { mode = 'fallback'; }
        document.getElementById('btnExport').click();
        await new Promise((res) => setTimeout(res, 80));
        document.querySelector('[data-export="copy"]').click();
        await new Promise((res) => setTimeout(res, 180));
        return { captured, mode, expect: document.getElementById('editor').value, toast: document.getElementById('toastStack').innerText };
      });
      if (r.mode === 'clipboard') eq(r.captured, r.expect, '剪贴板文本');
      assert(r.toast.indexOf('已复制 Markdown 全文') !== -1, '复制提示：' + r.toast);
      return r.mode;
    });

    await test('D33 FR-7.4 打印：先冲刷待渲染内容，调用 window.print 并收起导出菜单', async () => {
      await fresh();
      const r = await b.run(async () => {
        window.__printed = 0;
        const orig = window.print;
        window.print = function () { window.__printed++; };
        const ta = document.getElementById('editor');
        ta.value = '# 打印前刚输入的内容'; ta.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('btnExport').click();
        await new Promise((res) => setTimeout(res, 60));
        document.querySelector('[data-export="print"]').click();
        await new Promise((res) => setTimeout(res, 150));
        const out = { printed: window.__printed, menuHidden: document.getElementById('exportMenu').hidden, previewHasNew: document.getElementById('preview').textContent.indexOf('打印前刚输入的内容') !== -1 };
        window.print = orig;
        return out;
      });
      eq(r.printed, 1, 'print 调用次数');
      assert(r.menuHidden, '导出菜单应收起');
      assert(r.previewHasNew, '打印前应冲刷待渲染内容');
    });

    await test('D34 FR-8.1 快捷键面板：? 打开并聚焦关闭按钮，Esc 关闭归还焦点，底层快捷键不穿透', async () => {
      await fresh();
      const r = await b.run(async () => {
        const opener = document.getElementById('btnShortcuts');
        opener.focus();
        const open = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }));
        open();
        await new Promise((res) => setTimeout(res, 120));
        const modal = document.getElementById('shortcutsModal');
        const step1 = { open: !modal.hidden, focused: document.activeElement && document.activeElement.id, pressedFocus: document.getElementById('btnFocus').getAttribute('aria-pressed') };
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true, cancelable: true }));
        await new Promise((res) => setTimeout(res, 80));
        const focusNotToggled = !document.getElementById('app').classList.contains('focus-mode');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await new Promise((res) => setTimeout(res, 120));
        return { step1, focusNotToggled, closed: modal.hidden, backFocus: document.activeElement && document.activeElement.id, rows: modal.querySelectorAll('.shortcut-row').length };
      });
      assert(r.step1.open, '? 应打开快捷键面板');
      eq(r.step1.focused, 'shortcutsClose', '打开后焦点');
      assert(r.focusNotToggled, '弹层打开时底层单键快捷键不应生效');
      assert(r.closed, 'Esc 应关闭');
      eq(r.backFocus, 'btnShortcuts', '关闭后焦点归还');
      assert(r.rows >= 8, '快捷键条目数：' + r.rows);
    });

    await test('D35 FR-8.2 Toast：操作反馈为非阻塞浮层（pointer-events: none）并自动消失', async () => {
      await fresh();
      const r = await b.run(async () => {
        document.getElementById('btnFocus').click();
        await new Promise((res) => setTimeout(res, 60));
        const stack = document.getElementById('toastStack');
        const pe = getComputedStyle(stack).pointerEvents;
        const countNow = stack.querySelectorAll('.toast').length;
        const text = stack.innerText;
        await new Promise((res) => setTimeout(res, 2600));
        return { pe, countNow, text, countLater: stack.querySelectorAll('.toast').length };
      });
      eq(r.pe, 'none', 'toast 容器不应拦截点击');
      assert(r.countNow >= 1, '应出现 toast');
      eq(r.countLater, 0, 'toast 应自动消失');
    });

    await test('D36 NFR-1 静态检查：三文件无第三方依赖、无外部资源引用', async () => {
      const html = fs.readFileSync(path.join(ROOT, 'docs/demo/index.html'), 'utf8');
      const css = fs.readFileSync(path.join(ROOT, 'docs/demo/styles.css'), 'utf8');
      const js = fs.readFileSync(path.join(ROOT, 'docs/demo/app.js'), 'utf8');
      const extHref = (html.match(/(?:src|href)\s*=\s*["']https?:\/\/[^"']+["']/gi) || []);
      const nonAllow = extHref.filter((s) => !/aboutRepoLink/.test(s) && s.indexOf('aboutRepoLink') === -1);
      // 唯一允许的静态外链是 aboutRepoLink 的 href（a 标签点击才打开）
      const hrefLines = html.split('\n').filter((l) => /(?:src|href)\s*=\s*["']https?:\/\//i.test(l));
      const badHrefLines = hrefLines.filter((l) => l.indexOf('id="aboutRepoLink"') === -1);
      const cssExt = (css.match(/url\(\s*["']?https?:/gi) || []).length;
      const cssImport = (css.match(/@import/gi) || []).length;
      const externalScript = (html.match(/<script[^>]+\bsrc\s*=\s*["'](?:https?:)?\/\//i) || []).length;
      const localScript = (html.match(/<script[^>]+\bsrc\s*=\s*["']app\.js["']/i) || []).length;
      const linkCss = (html.match(/<link[^>]+rel=["']stylesheet["'][^>]*>/gi) || []);
      const jsImports = (js.match(/^\s*import\s+/gm) || []).length;
      const urlCalls = (js.match(/fetch\(/g) || []).length;
      assert(badHrefLines.length === 0, '发现未允许的外部引用：' + badHrefLines.join(' | '));
      eq(cssExt, 0, 'CSS 外部 url');
      eq(cssImport, 0, 'CSS @import');
      eq(externalScript, 0, '外部 script');
      eq(localScript, 1, '本地 app.js 引用');
      assert(linkCss.length === 1 && linkCss[0].indexOf('styles.css') !== -1, '仅允许本地 styles.css');
      eq(jsImports, 0, 'ES import');
      eq(urlCalls, 1, 'app.js 中 fetch( 仅应出现在更新检查一处');
      return { extHrefAllowed: hrefLines.length, fetchCalls: urlCalls };
    });

    await test('D37 NFR-2 性能：约 4.2 万字符长文档解析+渲染 ≤ 50ms（3 次均值）', async () => {
      await fresh();
      const r = await b.run(async () => {
        const rows = Array.from(document.querySelectorAll('#docList .doc-item'));
        const target = rows.find((x) => x.textContent.indexOf('性能样例') !== -1);
        if (target) target.click();
        await new Promise((res) => setTimeout(res, 500));
        const src = document.getElementById('editor').value;
        const times = [];
        for (let i = 0; i < 3; i++) { const t0 = performance.now(); MdReader.render(src); times.push(performance.now() - t0); }
        return { chars: src.length, times, avg: times.reduce((a, c) => a + c, 0) / times.length };
      });
      assert(r.chars > 30000, '长文档字符数：' + r.chars);
      assert(r.avg <= 50, '平均渲染耗时 ' + r.avg.toFixed(1) + 'ms 超过 50ms');
      return { chars: r.chars, avgMs: Math.round(r.avg * 10) / 10 };
    });

    await test('D38 NFR-10 可访问性：语义标签、按钮可访问名、aria 状态齐全', async () => {
      await fresh();
      const r = await b.run(() => {
        const tags = ['header', 'aside', 'main', 'article', 'nav', 'footer'].filter((t) => document.querySelector(t));
        const buttons = Array.from(document.querySelectorAll('button'));
        const nameless = buttons.filter((x) => !(x.innerText || '').trim() && !x.getAttribute('aria-label') && !x.title).length;
        const htmlLang = document.documentElement.getAttribute('lang');
        const modalRoles = Array.from(document.querySelectorAll('.modal')).map((m) => !!m.querySelector('[role="dialog"], [role="alertdialog"]'));
        const separator = document.getElementById('paneResizer').getAttribute('role');
        const expandable = document.getElementById('btnToggleSidebar').getAttribute('aria-expanded');
        const decorative = Array.from(document.querySelectorAll('.ico svg, .brand-mark svg, .brand-mark svg path')).every((s) => s.getAttribute('aria-hidden') === 'true' || (s.closest('[aria-hidden="true"]') !== null));
        return { tags, nameless, buttons: buttons.length, htmlLang, modalRoles, separator, expandable, decorative, focusVisible: null };
      });
      eq(r.tags.join(','), 'header,aside,main,article,nav,footer', '语义标签');
      eq(r.nameless, 0, '无可访问名的按钮数');
      eq(r.htmlLang, 'zh-CN', 'lang');
      assert(r.modalRoles.length >= 3 && r.modalRoles.every(Boolean), '弹窗角色：' + JSON.stringify(r.modalRoles));
      eq(r.separator, 'separator', '分隔条 role');
      eq(r.expandable, 'true', 'btnToggleSidebar aria-expanded');
      assert(r.decorative, '装饰性图标应对辅助技术隐藏（aria-hidden）');
      // file:// 下 styleSheets 受同源策略限制无法读取 cssRules，改为静态扫描 styles.css
      const cssText = fs.readFileSync(path.join(ROOT, 'docs/demo/styles.css'), 'utf8');
      assert(/:focus-visible/.test(cssText), '样式应包含 :focus-visible 规则');
      assert(/\.sr-only|aria-live/.test(fs.readFileSync(path.join(ROOT, 'docs/demo/index.html'), 'utf8')), '应提供无障碍播报区域');
      return { buttons: r.buttons };
    });

    await test('D39 NFR-12 localStorage 不可用时静默降级，主题切换等操作不抛错', async () => {
      await fresh();
      const r = await b.run(async () => {
        const orig = Storage.prototype.setItem;
        Storage.prototype.setItem = function () { throw new Error('QuotaExceededError'); };
        const before = document.documentElement.getAttribute('data-theme');
        try {
          document.getElementById('btnTheme').click();
          await new Promise((res) => setTimeout(res, 120));
        } finally { Storage.prototype.setItem = orig; }
        return { before, after: document.documentElement.getAttribute('data-theme'), errs: window.__errs.slice() };
      });
      assert(r.before !== r.after, '存储失败时主题切换仍应生效');
      eq(r.errs.length, 0, '不应产生脚本错误：' + r.errs.join(' | '));
    });

    await test('D40 NFR-13 顶栏几何：320–1440px 各断点可见控件无重叠且不超出视口', async () => {
      await fresh();
      const widths = [1440, 1100, 900, 640, 360, 320];
      const report = [];
      for (const w of widths) {
        await b.viewport(w, 760);
        await sleep(140);
        const res = await b.run(() => {
          const bar = document.querySelector('.app-bar');
          const barR = bar.getBoundingClientRect();
          const els = Array.from(bar.querySelectorAll('button, .mode-switch'));
          const items = els.map((el) => {
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            const visible = cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
            return { id: el.id || el.className, left: r.left, right: r.right, top: r.top, bottom: r.bottom, visible };
          }).filter((x) => x.visible);
          const overlaps = [];
          for (let i = 0; i < items.length; i++) {
            for (let j = i + 1; j < items.length; j++) {
              const a = items[i], b2 = items[j];
              // 忽略父子嵌套（如 .mode-switch 与其内部的 .mode-btn）
              if (a.id === b2.id) continue;
              if (a.id === 'mode-switch' && /mode-btn/.test(b2.id)) continue;
              if (b2.id === 'mode-switch' && /mode-btn/.test(a.id)) continue;
              if (a.left < b2.right - 1 && b2.left < a.right - 1 && a.top < b2.bottom - 1 && b2.top < a.bottom - 1) overlaps.push(a.id + ' x ' + b2.id);
            }
          }
          // 同一控件组内部（mode-btn 彼此）也要互不重叠
          const modeBtns = items.filter((x) => /mode-btn/.test(x.id));
          for (let i = 0; i < modeBtns.length; i++) {
            for (let j = i + 1; j < modeBtns.length; j++) {
              const a = modeBtns[i], b2 = modeBtns[j];
              if (a.left < b2.right - 1 && b2.left < a.right - 1) overlaps.push(a.id + ' x ' + b2.id);
            }
          }
          const outside = items.filter((x) => x.left < -1 || x.right > window.innerWidth + 1).map((x) => x.id + ':' + Math.round(x.left) + '-' + Math.round(x.right));
          return { overlaps, outside, count: items.length, barRight: Math.round(barR.right), vw: window.innerWidth };
        });
        report.push({ w, overlaps: res.overlaps, outside: res.outside, controls: res.count });
      }
      await b.viewport(1440, 900);
      const bad = report.filter((r) => r.overlaps.length || r.outside.length);
      assert(bad.length === 0, '存在重叠/溢出：' + JSON.stringify(bad));
      return report.map((r) => r.w + 'px:' + r.controls).join(' ');
    });

    await test('D41 NFR-14 文案语言与编码：zh-CN、UTF-8、无英文残留按钮', async () => {
      await fresh();
      const r = await b.run(() => {
        const buttons = Array.from(document.querySelectorAll('.app-bar button, .settings-panel button, .modal button')).filter((x) => (x.innerText || '').trim());
        const englishOnly = buttons.map((x) => x.innerText.trim()).filter((t) => /^[A-Za-z ]+$/.test(t) && t !== 'MdReader');
        return { lang: document.documentElement.lang, charset: document.characterSet, englishOnly };
      });
      eq(r.lang, 'zh-CN', 'html lang');
      eq(r.charset, 'UTF-8', '字符集');
      eq(r.englishOnly.length, 0, '疑似英文按钮文案：' + r.englishOnly.join(','));
    });

    /* ---------- 收尾：全程无脚本错误 ---------- */
    await test('Z1 全流程结束页面无未捕获脚本错误', async () => {
      await fresh();
      const errs = await errors();
      eq(errs.length, 0, '脚本错误：' + errs.join(' | '));
    });

    const pass = results.filter((r) => r.ok).length;
    const fail = results.length - pass;
    console.log('---');
    console.log('用例 ' + results.length + '，通过 ' + pass + '，失败 ' + fail);
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    console.error('运行器异常：' + (e && e.stack ? e.stack : e));
    process.exitCode = 1;
  } finally {
    await b.close();
    tmpFiles.forEach((d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* ignore */ } });
  }
})();