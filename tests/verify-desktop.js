#!/usr/bin/env node
/**
 * MdReader 桌面端验证（零依赖）
 *
 * 覆盖两层：
 *   A. 前端宿主桥接（无头浏览器注入 window.__MDREADER_HOST_INIT__ / window.ipc）：
 *      默认程序引导显示条件、关闭后不重复、设为默认成功/失败、关于弹窗状态、
 *      拖入文件/错误提示、拖拽遮罩、退出 IPC 等。
 *   B. 真实单文件 exe（WebView2 + CDP 远程调试）：
 *      --version / --print-default-status、PE 为 Windows GUI 子系统且启动无 cmd/conhost 子进程、
 *      带 .md 启动渲染与引导、点击暂不设置后重启不再提示、无参数启动不提示、
 *      非法路径/非 Markdown 参数被拒绝、exit-app 退出。
 *
 * 用法：
 *   node tests/verify-desktop.js
 *   node tests/verify-desktop.js --exe release/MdReader.exe --screenshots docs/marketing/screenshots
 *   node tests/verify-desktop.js --mock-only
 *
 * 退出码：0 全部通过（或缺少 exe 时跳过 E2E 且 A 层通过），1 存在失败。
 */
'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const PAGE = 'file:///' + path.resolve(__dirname, '../docs/demo/index.html').replace(/\\/g, '/');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const out = { exe: '', screenshots: '', mockOnly: false, e2eOnly: false, keepTemp: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--exe') out.exe = argv[++i] || '';
    else if (a === '--screenshots') out.screenshots = argv[++i] || '';
    else if (a === '--mock-only') out.mockOnly = true;
    else if (a === '--e2e-only') out.e2eOnly = true;
    else if (a === '--keep-temp') out.keepTemp = true;
  }
  return out;
}
const OPT = parseArgs(process.argv.slice(2));

/* ================================================================ 断言框架 */
const results = [];
function assert(cond, msg) { if (!cond) throw new Error(msg || '断言失败'); }
async function test(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, pass: true, detail: detail == null ? '' : String(detail) });
  } catch (e) {
    results.push({ name, pass: false, detail: e.message || String(e) });
  }
}
function skip(name, reason) {
  results.push({ name, pass: true, skipped: true, detail: 'SKIP：' + reason });
}

/* ================================================================ CDP 客户端 */
class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.listeners = new Map();
  }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve(this), { once: true });
      ws.addEventListener('error', () => reject(new Error('DevTools WebSocket 连接失败：' + this.wsUrl)), { once: true });
      ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else p.resolve(msg.result);
          return;
        }
        if (msg.method && this.listeners.has(msg.method)) {
          this.listeners.get(msg.method).slice().forEach((fn) => fn(msg.params || {}));
        }
      });
    });
  }
  send(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP 调用超时：' + method)); }
      }, 60000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); }
      });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  once(method, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('等待事件超时：' + method)), timeoutMs || 60000);
      const fn = (params) => {
        clearTimeout(timer);
        this.listeners.set(method, (this.listeners.get(method) || []).filter((f) => f !== fn));
        resolve(params);
      };
      this.listeners.set(method, (this.listeners.get(method) || []).concat(fn));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      const d = (r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text;
      throw new Error(d || '页面脚本异常');
    }
    return r.result ? r.result.value : undefined;
  }
  close() {
    try { this.ws.close(); } catch (e) { /* ignore */ }
  }
}

/* ================================================================ 无头浏览器（A 层） */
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

async function launchHeadless() {
  const chrome = findChrome();
  if (!chrome) throw new Error('未找到 Chrome / Edge，请通过 CHROME_PATH 指定');
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-desktop-mock-'));
  const proc = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--mute-audio', '--remote-debugging-port=0',
    '--user-data-dir=' + userDir, '--window-size=1440,900', 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('浏览器启动超时：' + buf.slice(-200))), 60000);
    proc.stderr.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error('浏览器提前退出，退出码 ' + code)); });
  });
  const base = wsUrl.replace(/^ws:\/\/([^/]+).*$/, 'http://$1');
  let target = null;
  for (let i = 0; i < 80 && !target; i++) {
    try {
      const list = await (await fetch(base + '/json/list')).json();
      target = list.find((t) => t.type === 'page');
    } catch (e) { /* 端口尚未就绪 */ }
    if (!target) await sleep(100);
  }
  if (!target) throw new Error('未找到可调试页面');
  const cdp = await new CDP(target.webSocketDebuggerUrl).connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  let scriptId = null;
  await cdp.send('Page.navigate', { url: PAGE });
  await cdp.once('Page.loadEventFired', 15000);
  await sleep(120);

  const setInitScript = async (source) => {
    if (scriptId) {
      try { await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptId }); } catch (e) { /* ignore */ }
      scriptId = null;
    }
    const r = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source });
    scriptId = r.identifier;
  };

  /** 以指定宿主注入 + 预设 localStorage 重新加载页面（模拟一次桌面端启动） */
  const boot = async (host, storage) => {
    const lines = [
      'window.__hostCommands = [];',
      'window.__errs = [];',
      'window.addEventListener("error", function (e) { window.__errs.push(String(e.message || e.error)); });',
      'window.addEventListener("unhandledrejection", function (e) { window.__errs.push("rejection: " + e.reason); });',
      '(function () { var orig = console.error; console.error = function () { window.__errs.push(Array.prototype.join.call(arguments, " ")); return orig.apply(console, arguments); }; })();'
    ];
    if (host) {
      lines.push('window.ipc = { postMessage: function (m) { window.__hostCommands.push(String(m)); } };');
      lines.push('window.__MDREADER_HOST_INIT__ = ' + JSON.stringify(host) + ';');
    }
    await setInitScript(lines.join('\n'));
    await cdp.eval('try { localStorage.clear(); sessionStorage.clear(); } catch (e) {}');
    if (storage) {
      for (const k of Object.keys(storage)) {
        await cdp.eval('localStorage.setItem(' + JSON.stringify(k) + ',' + JSON.stringify(String(storage[k])) + ')');
      }
    }
    const loaded = cdp.once('Page.loadEventFired', 15000);
    await cdp.send('Page.reload', { ignoreCache: true });
    await loaded;
    await sleep(480);
  };

  const snap = () => cdp.eval(`(() => {
    const q = (s) => document.querySelector(s);
    const p = q('#defaultAppPrompt');
    const a = q('#aboutModal');
    return {
      promptHidden: p ? p.hidden : null,
      promptTitle: q('#defaultAppPromptTitle') ? q('#defaultAppPromptTitle').textContent : '',
      promptDesc: q('#defaultAppPromptDesc') ? q('#defaultAppPromptDesc').textContent : '',
      promptNoteHidden: q('#defaultAppPromptNote') ? q('#defaultAppPromptNote').hidden : null,
      promptNote: q('#defaultAppPromptNote') ? q('#defaultAppPromptNote').textContent : '',
      promptSetText: q('#defaultAppPromptSet') ? q('#defaultAppPromptSet').textContent : '',
      promptSetDisabled: q('#defaultAppPromptSet') ? q('#defaultAppPromptSet').disabled : null,
      helpHidden: q('#defaultAppHelp') ? q('#defaultAppHelp').hidden : null,
      helpExpanded: q('#defaultAppPromptHelp') ? q('#defaultAppPromptHelp').getAttribute('aria-expanded') : null,
      aboutHidden: a ? a.hidden : null,
      aboutStatus: q('#aboutDefaultAppStatus') ? q('#aboutDefaultAppStatus').textContent : '',
      aboutBtnHidden: q('#btnAboutSetDefault') ? q('#btnAboutSetDefault').hidden : null,
      aboutBtnText: q('#btnAboutSetDefault') ? q('#btnAboutSetDefault').textContent : '',
      docTitle: q('#docTitle') ? q('#docTitle').textContent : '',
      title: document.title,
      previewText: q('#preview') ? q('#preview').textContent : '',
      toastText: q('#toastStack') ? q('#toastStack').textContent : '',
      dropOverlayHidden: q('#dropOverlay') ? q('#dropOverlay').hidden : null,
      guideSeenKey: localStorage.getItem('mdreader.desktop.defaultGuideSeen'),
      host: window.MdReaderDesktop ? window.MdReaderDesktop.getHostState() : null,
      commands: window.__hostCommands || [],
      errs: window.__errs || [],
      hasDesktopApi: !!window.MdReaderDesktop
    };
  })()`);

  const cleanup = async () => {
    cdp.close();
    try { proc.kill(); } catch (e) { /* ignore */ }
    await sleep(150);
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  };

  return { cdp, boot, snap, cleanup };
}

/* ================================================================ 宿主数据 */
const BASE_STATUS = {
  isDefault: false,
  md: { isDefault: false, progId: 'Trae CN.md', appName: 'Trae CN.exe', commandExe: 'F:\\Program Files\\Trae CN\\Trae CN.exe' },
  markdown: { isDefault: false, progId: '', appName: '未设置', commandExe: '' }
};
const DEFAULT_STATUS = {
  isDefault: true,
  md: { isDefault: true, progId: 'MdReader.md', appName: 'MdReader.exe', commandExe: 'C:\\Apps\\MdReader\\MdReader.exe' },
  markdown: { isDefault: true, progId: 'MdReader.md', appName: 'MdReader.exe', commandExe: 'C:\\Apps\\MdReader\\MdReader.exe' }
};
const SAMPLE_FILE = {
  name: 'desktop-demo.md',
  path: 'C:\\Users\\demo\\Documents\\desktop-demo.md',
  content: '# 桌面宿主测试\n\n这是由宿主传入的本地 Markdown 文档。\n\n- 第一项\n- 第二项\n',
  size: 76
};
function makeHost(overrides) {
  return Object.assign({
    isDesktop: true,
    version: '1.1.0',
    exePath: 'C:\\Apps\\MdReader\\MdReader.exe',
    launchedWithFile: true,
    defaultStatus: BASE_STATUS,
    files: [SAMPLE_FILE],
    errors: []
  }, overrides || {});
}

/* ================================================================ A 层：前端宿主桥接 */
async function runMockTests() {
  const b = await launchHeadless();
  const { cdp, boot, snap } = b;
  let baseDocs = null;
  try {
    await test('网页模式（无宿主注入）：不启用桌面接口、不显示引导，关于弹窗提示网页预览模式', async () => {
      await boot(null);
      await cdp.eval("document.querySelector('#btnAbout').click()");
      await sleep(120);
      const s = await snap();
      assert(s.hasDesktopApi === false, '网页模式不应存在 MdReaderDesktop');
      assert(s.promptHidden === true, '网页模式不应显示默认程序引导');
      assert(s.aboutHidden === false, '关于弹窗应打开');
      assert(/当前为网页预览模式/.test(s.aboutStatus), '关于弹窗状态文案异常：' + s.aboutStatus);
      assert(s.aboutBtnHidden === true, '网页模式不应显示“设为默认程序”按钮');
      assert(s.errs.length === 0, '页面出现 JS 错误：' + s.errs.join(' | '));
      return 'aboutStatus=' + s.aboutStatus.slice(0, 24) + '…';
    });

    await test('桌面宿主无文件启动：不提示引导，关于弹窗显示当前默认程序与设置入口', async () => {
      await boot(makeHost({ launchedWithFile: false, files: [] }));
      const s0 = await snap();
      assert(s0.hasDesktopApi === true, '桌面宿主接口未初始化');
      assert(s0.promptHidden === true, '无文件启动时不应显示引导');
      assert(s0.host && s0.host.promptVisible === false && s0.host.isDefault === false, 'hostState 异常：' + JSON.stringify(s0.host));
      baseDocs = s0.host.docCount;
      await cdp.eval("document.querySelector('#btnAbout').click()");
      await sleep(120);
      const s1 = await snap();
      assert(s1.aboutHidden === false, '关于弹窗未打开');
      assert(/当前 \.md 默认程序：Trae CN\.exe/.test(s1.aboutStatus), '关于弹窗默认程序文案异常：' + s1.aboutStatus);
      assert(s1.aboutBtnHidden === false && s1.aboutBtnText === '设为默认程序', '关于弹窗应显示“设为默认程序”按钮：' + JSON.stringify({ h: s1.aboutBtnHidden, t: s1.aboutBtnText }));
      assert(s1.errs.length === 0, '页面出现 JS 错误：' + s1.errs.join(' | '));
      return 'baseDocs=' + baseDocs + '；' + s1.aboutStatus.slice(0, 30) + '…';
    });

    await test('启动参数全部无效（仅 errors）：展示错误 toast、不新增文档、不触发引导', async () => {
      const errors = [
        { path: 'C:\\tmp\\missing.md', reason: '文件不存在或无法访问' },
        { path: 'C:\\tmp\\note.json', reason: '仅支持 .md / .markdown / .mdown / .mkd / .txt 文件' }
      ];
      await boot(makeHost({ launchedWithFile: false, files: [], errors: errors }));
      const s = await snap();
      assert(s.promptHidden === true, '没有成功打开文件时不应显示引导');
      assert(s.host && s.host.docCount === baseDocs, '空白基线文档数应为 ' + baseDocs + '，实际 ' + (s.host && s.host.docCount));
      assert(/无法打开 C:\\tmp\\missing\.md：文件不存在或无法访问/.test(s.toastText), '缺少缺失文件错误 toast：' + s.toastText);
      assert(/无法打开 C:\\tmp\\note\.json：仅支持 \.md \/ \.markdown \/ \.mdown \/ \.mkd \/ \.txt 文件/.test(s.toastText), '缺少文件类型错误 toast：' + s.toastText);
      assert(s.errs.length === 0, '页面出现 JS 错误：' + s.errs.join(' | '));
      return 'toast 数量=' + (s.toastText.match(/无法打开/g) || []).length;
    });

    await test('首次带文件启动且非默认：打开文档并展示非阻塞引导，手动设置方法可展开/收起', async () => {
      await boot(makeHost());
      const s = await snap();
      assert(s.host && s.host.currentName === 'desktop-demo.md', '当前文档应为 desktop-demo.md：' + JSON.stringify(s.host));
      assert(s.host.docCount === baseDocs + 1, '文档数应为 ' + (baseDocs + 1) + '，实际 ' + s.host.docCount);
      assert(/desktop-demo\.md/.test(s.title), '窗口标题应包含文件名：' + s.title);
      assert(/桌面宿主测试/.test(s.previewText) && /由宿主传入的本地 Markdown 文档/.test(s.previewText), '预览未渲染宿主文件内容');
      assert(s.promptHidden === false, '非默认且首次带文件启动应显示引导');
      assert(s.promptTitle === '将 MdReader 设为默认 Markdown 打开方式？', '引导标题异常：' + s.promptTitle);
      assert(s.promptSetText === '设为默认' && s.promptSetDisabled === false, '引导“设为默认”按钮状态异常');
      assert(s.guideSeenKey === null, '首次启动不应写入已读标记');
      assert(s.host.guideSeen === false && s.host.guideSeen === false && s.host.promptVisible === true, 'hostState 引导状态异常：' + JSON.stringify(s.host));
      await cdp.eval("document.querySelector('#defaultAppPromptHelp').click()");
      await sleep(80);
      const h1 = await snap();
      assert(h1.helpHidden === false && h1.helpExpanded === 'true', '手动设置方法应展开');
      assert(/Windows「设置 → 应用 → 默认应用」/.test(await cdp.eval("document.querySelector('#defaultAppHelp').textContent")), '手动设置方法缺少 Windows 设置步骤');
      await cdp.eval("document.querySelector('#defaultAppPromptHelp').click()");
      await sleep(80);
      const h2 = await snap();
      assert(h2.helpHidden === true && h2.helpExpanded === 'false', '手动设置方法应可收起');
      assert(h2.errs.length === 0, '页面出现 JS 错误：' + h2.errs.join(' | '));
      return 'docCount=' + s.host.docCount + '，previewLen=' + s.previewText.length;
    });

    await test('点击“暂不设置”：隐藏引导并写入 localStorage 标记，之后不再打扰', async () => {
      await cdp.eval("document.querySelector('#defaultAppPromptDismiss').click()");
      await sleep(100);
      const s = await snap();
      assert(s.promptHidden === true, '点击暂不设置后引导应隐藏');
      assert(s.guideSeenKey === '1', 'localStorage 已读标记应为 1，实际 ' + s.guideSeenKey);
      assert(s.host && s.host.guideSeen === true && s.host.promptVisible === false, 'hostState 应记录已读：' + JSON.stringify(s.host));
      return 'guideSeenKey=' + s.guideSeenKey;
    });

    await test('已读标记存在时再次带文件启动：文档正常打开、引导不再弹出', async () => {
      await boot(makeHost(), { 'mdreader.desktop.defaultGuideSeen': '1' });
      const s = await snap();
      assert(s.promptHidden === true, '已读后重启不应再显示引导');
      assert(s.guideSeenKey === '1', '已读标记应保持');
      assert(s.host && s.host.currentName === 'desktop-demo.md' && s.host.docCount === baseDocs + 1, '文档仍未打开：' + JSON.stringify(s.host));
      assert(s.host.guideShown === false && s.host.guideSeen === true && s.host.promptVisible === false, '未展示引导时 guideShown 应为 false、已读应为 true：' + JSON.stringify(s.host));
      return 'promptVisible=false，doc=desktop-demo.md';
    });

    await test('MdReader 已是默认程序：即使首次带文件启动也不弹引导，关于弹窗隐藏设置按钮', async () => {
      await boot(makeHost({ defaultStatus: DEFAULT_STATUS, launchedWithFile: true, files: [SAMPLE_FILE] }));
      const s = await snap();
      assert(s.promptHidden === true, '已是默认程序时不应显示引导');
      assert(s.guideSeenKey === null, '已是默认程序不应写已读标记');
      assert(s.host && s.host.isDefault === true && s.host.promptVisible === false, 'hostState 应为已默认：' + JSON.stringify(s.host));
      await cdp.eval("document.querySelector('#btnAbout').click()");
      await sleep(120);
      const a = await snap();
      assert(/MdReader 已是 \.md \/ \.markdown 文件的默认程序/.test(a.aboutStatus), '关于弹窗文案异常：' + a.aboutStatus);
      assert(a.aboutBtnHidden === true, '已默认时关于弹窗不应显示“设为默认程序”按钮');
      assert(a.errs.length === 0, '页面出现 JS 错误：' + a.errs.join(' | '));
      return a.aboutStatus;
    });

    await test('部分默认状态（仅 .md 为 MdReader）：不视为已默认，仍展示引导并提示 .markdown 当前程序', async () => {
      const PARTIAL_STATUS = {
        isDefault: false,
        md: { isDefault: true, progId: 'MdReader.md', appName: 'MdReader.exe', commandExe: 'C:\\Apps\\MdReader\\MdReader.exe' },
        markdown: { isDefault: false, progId: 'Code.md', appName: 'Code.exe', commandExe: 'C:\\Apps\\Code\\Code.exe' }
      };
      await boot(makeHost({ defaultStatus: PARTIAL_STATUS, launchedWithFile: true, files: [SAMPLE_FILE] }));
      const s = await snap();
      assert(s.promptHidden === false, '仅 .md 默认时仍应显示引导');
      assert(s.host && s.host.isDefault === false, '仅 .md 默认不应视为完全默认：' + JSON.stringify(s.host));
      await cdp.eval("document.querySelector('#btnAbout').click()");
      await sleep(120);
      const a = await snap();
      assert(/当前 \.md 已由 MdReader 打开；\.markdown 默认程序：Code\.exe/.test(a.aboutStatus), '部分默认文案异常：' + a.aboutStatus);
      assert(a.aboutBtnHidden === false, '部分默认时关于弹窗应保留“设为默认程序”按钮');
      assert(a.errs.length === 0, '页面出现 JS 错误：' + a.errs.join(' | '));
      return a.aboutStatus;
    });

    await test('点击“设为默认”：发送 set-default IPC，成功后自动隐藏引导并提示已将 MdReader 设为默认程序', async () => {
      await boot(makeHost());
      await cdp.eval("document.querySelector('#defaultAppPromptSet').click()");
      await sleep(100);
      const busy = await snap();
      assert(busy.commands.indexOf('set-default') !== -1, '未发送 set-default IPC：' + JSON.stringify(busy.commands));
      assert(busy.host && busy.host.busy === true, '等待宿主结果时应为 busy：' + JSON.stringify(busy.host));
      assert(busy.promptSetDisabled === true && busy.promptSetText === '正在打开系统设置…', '按钮应显示正在打开系统设置：' + busy.promptSetText);
      assert(busy.promptNoteHidden === false && /正在打开 Windows「默认应用」设置/.test(busy.promptNote), '应提示正在打开系统设置：' + busy.promptNote);
      assert(busy.guideSeenKey === '1', '点击设为默认后应写入已读标记');
      await cdp.eval("window.MdReaderDesktop.hostSetDefaultResult({ok:true,error:'',status:" + JSON.stringify(DEFAULT_STATUS) + "})");
      await sleep(120);
      const done = await snap();
      assert(done.promptHidden === true, '设为默认成功后引导应隐藏');
      assert(done.host && done.host.isDefault === true && done.host.busy === false, 'hostState 应变为已默认且结束 busy：' + JSON.stringify(done.host));
      assert(/已将 MdReader 设为默认程序/.test(done.toastText), '缺少设置成功 toast：' + done.toastText);
      await cdp.eval("document.querySelector('#btnAbout').click()");
      await sleep(120);
      const a = await snap();
      assert(/MdReader 已是 \.md \/ \.markdown 文件的默认程序/.test(a.aboutStatus) && a.aboutBtnHidden === true, '关于弹窗未同步为已默认：' + a.aboutStatus);
      assert(a.errs.length === 0, '页面出现 JS 错误：' + a.errs.join(' | '));
      return 'commands=' + JSON.stringify(done.commands.slice(0, 3)) + '；toast=' + done.toastText;
    });

    await test('设为默认调用失败：提示失败原因并恢复按钮，不误写已默认状态', async () => {
      await boot(makeHost());
      await cdp.eval("document.querySelector('#defaultAppPromptSet').click()");
      await sleep(80);
      await cdp.eval("window.MdReaderDesktop.hostSetDefaultResult({ok:false,error:'系统设置调用失败',status:" + JSON.stringify(BASE_STATUS) + "})");
      await sleep(120);
      const s = await snap();
      assert(s.host && s.host.isDefault === false && s.host.busy === false, '失败后状态异常：' + JSON.stringify(s.host));
      assert(s.promptHidden === false, '失败后引导应保留');
      assert(s.promptSetDisabled === false && s.promptSetText === '设为默认', '失败后按钮应恢复：' + s.promptSetText);
      assert(s.promptNoteHidden === false && /打开 Windows 默认应用设置失败：系统设置调用失败/.test(s.promptNote), '失败提示异常：' + s.promptNote);
      assert(!/已将 MdReader 设为默认程序/.test(s.toastText), '失败时不应提示设置成功');
      assert(s.errs.length === 0, '页面出现 JS 错误：' + s.errs.join(' | '));
      return s.promptNote.slice(0, 48) + '…';
    });

    await test('从关于弹窗“设为默认程序”：发送 IPC，切回窗口检测为默认后隐藏引导并刷新关于状态', async () => {
      await boot(makeHost());
      await cdp.eval("document.querySelector('#btnAbout').click()");
      await sleep(100);
      const opened = await snap();
      assert(opened.aboutHidden === false && opened.aboutBtnHidden === false, '关于弹窗应显示设置按钮');
      await cdp.eval("document.querySelector('#btnAboutSetDefault').click()");
      await sleep(100);
      const busy = await snap();
      assert(busy.commands.indexOf('set-default') !== -1, '关于弹窗入口未发送 set-default：' + JSON.stringify(busy.commands));
      assert(busy.aboutBtnText === '正在打开系统设置…' && busy.aboutBtnText === busy.promptSetText, '两个入口按钮文案应同步 busy：' + JSON.stringify({ about: busy.aboutBtnText, prompt: busy.promptSetText }));
      await cdp.eval("window.MdReaderDesktop.hostUpdateDefaultStatus(" + JSON.stringify(DEFAULT_STATUS) + ")");
      await sleep(120);
      const done = await snap();
      assert(done.promptHidden === true && done.guideSeenKey === '1', '检测到默认后应隐藏引导并标记已读');
      assert(done.host && done.host.isDefault === true, 'hostState 应为已默认');
      assert(/已将 MdReader 设为默认程序/.test(done.toastText), '缺少成功 toast：' + done.toastText);
      assert(/MdReader 已是 \.md \/ \.markdown 文件的默认程序/.test(done.aboutStatus) && done.aboutBtnHidden === true, '关于弹窗状态未刷新：' + done.aboutStatus);
      assert(done.errs.length === 0, '页面出现 JS 错误：' + done.errs.join(' | '));
      return 'aboutBtn=' + busy.aboutBtnText + '；toast=' + done.toastText;
    });

    await test('运行中拖入文件：新增/更新本地文档、展示错误 toast、同路径不重复添加', async () => {
      await boot(makeHost({ defaultStatus: DEFAULT_STATUS, files: [SAMPLE_FILE] }));
      const first = await cdp.eval(`window.MdReaderDesktop.receiveHostFiles({
        isDesktop: true, launchedWithFile: true,
        files: [{ name: 'dropped.md', path: 'C:\\\\tmp\\\\dropped.md', content: '# 拖入\\n\\n拖拽实时打开。', size: 24 }],
        errors: [{ path: 'C:\\\\tmp\\\\bad.json', reason: '仅支持 .md / .markdown / .mdown / .mkd / .txt 文件' }]
      }) || true`);
      assert(first === true, 'receiveHostFiles 调用失败');
      await sleep(120);
      const s1 = await snap();
      assert(s1.host && s1.host.currentName === 'dropped.md', '当前文档应切换为 dropped.md：' + JSON.stringify(s1.host));
      assert(s1.host.docCount === baseDocs + 2, '文档数应为 ' + (baseDocs + 2) + '，实际 ' + s1.host.docCount);
      assert(/拖拽实时打开/.test(s1.previewText), '拖入文件内容未渲染');
      assert(/已打开 dropped\.md/.test(s1.toastText), '缺少打开成功 toast：' + s1.toastText);
      assert(/无法打开 C:\\tmp\\bad\.json：仅支持 \.md \/ \.markdown \/ \.mdown \/ \.mkd \/ \.txt 文件/.test(s1.toastText), '缺少拖入错误 toast：' + s1.toastText);
      await cdp.eval(`window.MdReaderDesktop.receiveHostFiles({
        isDesktop: true, launchedWithFile: true,
        files: [{ name: 'dropped.md', path: 'C:\\\\tmp\\\\dropped.md', content: '# 拖入更新\\n\\n更新后的内容。', size: 30 }],
        errors: []
      })`);
      await sleep(120);
      const s2 = await snap();
      assert(s2.host.docCount === baseDocs + 2, '同路径文件不应重复添加，实际 ' + s2.host.docCount);
      assert(/更新后的内容/.test(s2.previewText), '同路径文件内容应更新');
      assert(s2.errs.length === 0, '页面出现 JS 错误：' + s2.errs.join(' | '));
      return 'docCount=' + s2.host.docCount + '，dedupe=OK';
    });

    await test('运行中首次拖入文件（非默认且未读）：拖入后也会出现一次引导', async () => {
      await boot(makeHost({ launchedWithFile: false, files: [] }));
      const before = await snap();
      assert(before.promptHidden === true, '空启动不应显示引导');
      await cdp.eval(`window.MdReaderDesktop.receiveHostFiles({
        isDesktop: true, launchedWithFile: true,
        files: [{ name: 'drag-first.md', path: 'C:\\\\tmp\\\\drag-first.md', content: '# 拖入首次\\n\\n触发引导。', size: 18 }],
        errors: []
      })`);
      await sleep(120);
      const s = await snap();
      assert(s.promptHidden === false, '运行中首次拖入非默认系统文件应显示引导');
      assert(s.host && s.host.currentName === 'drag-first.md', '拖入文档应打开：' + JSON.stringify(s.host));
      assert(s.errs.length === 0, '页面出现 JS 错误：' + s.errs.join(' | '));
      return 'prompt 由 receiveHostFiles 触发';
    });

    await test('原生拖入悬停遮罩：setDragActive(true/false) 正确切换 dropOverlay', async () => {
      const r = await cdp.eval(`(() => {
        const ov = document.querySelector('#dropOverlay');
        window.MdReaderDesktop.setDragActive(true);
        const on = !ov.hidden;
        window.MdReaderDesktop.setDragActive(false);
        const off = ov.hidden;
        return { on: on, off: off };
      })()`);
      assert(r.on === true && r.off === true, 'dropOverlay 切换异常：' + JSON.stringify(r));
      return JSON.stringify(r);
    });

    await test('桌面模式退出：点击退出菜单发送 exit-app IPC（而不是 window.close）', async () => {
      await cdp.eval("document.querySelector('#trayExit').click()");
      await sleep(120);
      const s = await snap();
      assert(s.commands.indexOf('exit-app') !== -1, '未发送 exit-app IPC：' + JSON.stringify(s.commands));
      assert(s.errs.length === 0, '页面出现 JS 错误：' + s.errs.join(' | '));
      return 'commands=' + JSON.stringify(s.commands);
    });
  } finally {
    await b.cleanup();
  }
}

/* ================================================================ B 层：真实 exe（CDP） */
function findExe() {
  if (OPT.exe) {
    const p = path.resolve(OPT.exe);
    if (!fs.existsSync(p)) throw new Error('指定的 --exe 不存在：' + p);
    return p;
  }
  if (process.env.MDREADER_EXE && fs.existsSync(process.env.MDREADER_EXE)) return path.resolve(process.env.MDREADER_EXE);
  const candidates = [
    'release/MdReader.exe',
    'desktop/target/release/MdReader.exe',
    'desktop/target/debug/MdReader.exe'
  ].map((p) => path.resolve(__dirname, '..', p));
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function readPeSubsystem(exePath) {
  const buf = fs.readFileSync(exePath);
  if (buf.length < 0x100 || buf[0] !== 0x4D || buf[1] !== 0x5A) throw new Error('不是有效的 Windows PE 文件（缺少 MZ 头）');
  const pe = buf.readInt32LE(0x3C);
  if (pe <= 0 || pe + 0x60 > buf.length) throw new Error('PE 头偏移异常：' + pe);
  // PE 签名 4 字节 + COFF 文件头 20 字节 + OptionalHeader.Subsystem 偏移 0x44
  return buf.readUInt16LE(pe + 24 + 0x44);
}

const usedDebugPorts = new Set();
function pickFreePort() {
  // 由操作系统分配空闲端口，并记录已用端口，避免同一测试进程中重复使用刚释放的端口
  // （WebView2 子进程尚未完全退出时复用同端口会导致新实例无法绑定调试端口）。
  function once() {
    return new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.unref();
      srv.on('error', reject);
      srv.listen({ port: 0, host: '127.0.0.1', exclusive: true }, () => {
        const port = srv.address().port;
        srv.close(() => resolve(port));
      });
    });
  }
  return (async () => {
    for (let i = 0; i < 20; i++) {
      const port = await once();
      if (!usedDebugPorts.has(port)) {
        usedDebugPorts.add(port);
        return port;
      }
    }
    throw new Error('无法分配未使用的调试端口');
  })();
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }); } catch (e) { /* ignore */ }
  }
  try { child.kill(); } catch (e) { /* ignore */ }
}

async function launchExe(exePath, args, profileDir) {
  const port = await pickFreePort();
  const child = spawn(exePath, args, {
    env: Object.assign({}, process.env, {
      MDREADER_WEBVIEW_ARGS: '--remote-debugging-port=' + port,
      MDREADER_DATA_DIR: profileDir
    }),
    stdio: 'ignore',
    windowsHide: false
  });
  let exited = false;
  let exitCode = null;
  const exitPromise = new Promise((resolve) => {
    child.on('exit', (code, signal) => { exited = true; exitCode = code == null ? signal : code; resolve(exitCode); });
  });
  const deadline = Date.now() + 90000;
  let target = null;
  while (Date.now() < deadline && !target) {
    if (exited) throw new Error('MdReader.exe 提前退出，退出码 ' + exitCode);
    try {
      const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      target = list.find((t) => t.type === 'page' && /mdreader/i.test(t.url || '')) || list.find((t) => t.type === 'page');
    } catch (e) { /* WebView2 尚未就绪 */ }
    if (!target) await sleep(150);
  }
  if (!target) {
    killProcessTree(child);
    throw new Error('等待 MdReader 页面调试目标超时（90s，port=' + port + '，exe=' + exePath + '）');
  }
  const cdp = await new CDP(target.webSocketDebuggerUrl).connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  // 等待应用初始化完成（MdReaderDesktop 暴露 + 引导定时器 300ms 触发）
  const appDeadline = Date.now() + 60000;
  let ready = false;
  while (Date.now() < appDeadline && !ready) {
    try {
      ready = await cdp.eval("document.readyState === 'complete' && !!(window.MdReaderDesktop)");
    } catch (e) { /* 页面尚在导航 */ }
    if (!ready) await sleep(120);
  }
  if (!ready) throw new Error('页面未在 60s 内完成桌面宿主初始化');
  await sleep(620);

  const evaluate = (expr) => cdp.eval(expr);
  const screenshot = async (name) => {
    if (!OPT.screenshots) return null;
    const dir = path.resolve(OPT.screenshots);
    fs.mkdirSync(dir, { recursive: true });
    const cap = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const file = path.join(dir, name);
    fs.writeFileSync(file, Buffer.from(cap.data, 'base64'));
    return file;
  };
  const exitViaIpc = async () => {
    if (exited) return { code: exitCode, via: 'already' };
    if (cdp.ws && cdp.ws.readyState === 1) {
      try { await cdp.eval("window.ipc && window.ipc.postMessage('exit-app')"); } catch (e) { /* ignore */ }
    }
    const ok = await Promise.race([exitPromise.then(() => true), sleep(30000).then(() => false)]);
    if (!ok) {
      killProcessTree(child);
      await Promise.race([exitPromise, sleep(3000)]);
      return { code: exitCode, via: 'killed' };
    }
    return { code: exitCode, via: 'ipc' };
  };
  const close = async () => {
    cdp.close();
    if (!exited) {
      killProcessTree(child);
      await Promise.race([exitPromise, sleep(3000)]);
    }
  };
  return { child, cdp, port, targetUrl: target.url, evaluate, screenshot, exitViaIpc, close, isExited: () => exited };
}

async function runE2ETests() {
  if (process.platform !== 'win32') {
    skip('真实 exe E2E', '仅 Windows 支持');
    return;
  }
  const exe = findExe();
  if (!exe) {
    skip('真实 exe E2E', '未找到 MdReader.exe（可先执行 npm run build:exe，或通过 --exe 指定）');
    return;
  }
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-desktop-e2e-'));
  const docDir = path.join(tmpRoot, 'doc');
  const imgDir = path.join(docDir, 'assets');
  fs.mkdirSync(imgDir, { recursive: true });
  // 1x1 透明 PNG，用于校验本地相对路径图片加载
  fs.writeFileSync(path.join(imgDir, 'pic.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  fs.writeFileSync(path.join(tmpRoot, 'outside.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  const sampleName = '桌面实测样例.md';
  const marker = 'MdReader 桌面宿主实测标记 2026';
  const samplePath = path.join(docDir, sampleName);
  fs.writeFileSync(samplePath, '# ' + marker + '\n\n' + [
    '这是一份用于验证单文件 exe 的真实 Markdown 文档。',
    '',
    '## 功能检查',
    '',
    '- 命令行 / 拖拽传入文件后自动加载并渲染',
    '- 首次以文件方式打开且 MdReader 非默认程序时展示非阻塞引导',
    '- 点击“暂不设置”后再次启动不再重复提示',
    '',
    '## 本地图片',
    '',
    '![本地图片](assets/pic.png)',
    '',
    '> 所有内容仅在本机处理。'
  ].join('\n') + '\n', 'utf8');
  const txtPath = path.join(tmpRoot, 'note.txt');
  fs.writeFileSync(txtPath, '# 纯文本样例\n\n支持 .md / .markdown / .mdown / .mkd / .txt。\n', 'utf8');
  const jsonPath = path.join(tmpRoot, 'note.json');
  fs.writeFileSync(jsonPath, '{"not":"markdown"}', 'utf8');

  const cleanups = [];
  try {
    const exeLabel = path.relative(path.resolve(__dirname, '..'), exe).replace(/\\/g, '/') + '（' + (fs.statSync(exe).size / 1024).toFixed(1) + ' KB）';

    await test('CLI：--version 输出 MdReader 版本，--print-default-status 输出合法状态 JSON', async () => {
      const v = spawnSync(exe, ['--version'], { encoding: 'utf8', timeout: 30000 });
      assert(v.status === 0 && /^MdReader \d+\.\d+\.\d+/.test((v.stdout || '').trim()), '--version 输出异常：status=' + v.status + ' stdout=' + JSON.stringify(v.stdout) + ' stderr=' + JSON.stringify(v.stderr));
      const p = spawnSync(exe, ['--print-default-status'], { encoding: 'utf8', timeout: 30000 });
      assert(p.status === 0, '--print-default-status 退出码 ' + p.status);
      let obj = null;
      try { obj = JSON.parse((p.stdout || '').trim()); } catch (e) { throw new Error('--print-default-status 非 JSON：' + (p.stdout || '').slice(0, 120)); }
      assert(obj.defaultStatus && obj.defaultStatus.md && obj.defaultStatus.markdown, '状态 JSON 缺少 md/markdown 字段');
      assert(typeof obj.exePath === 'string' && path.resolve(obj.exePath).toLowerCase() === exe.toLowerCase(), 'exePath 不匹配：' + obj.exePath + ' vs ' + exe);
      assert(typeof obj.defaultStatus.isDefault === 'boolean', 'defaultStatus.isDefault 应为布尔值');
      return exeLabel + '；' + (v.stdout || '').trim() + '；当前 .md 默认=' + (obj.defaultStatus.md.appName || '未设置') + '（isDefault=' + obj.defaultStatus.isDefault + '）';
    });

    await test('真实 exe 为 Windows GUI 子系统（PE Subsystem=2），启动后无 cmd/conhost 控制台子进程', async () => {
      const subsystem = readPeSubsystem(exe);
      assert(subsystem === 2, 'PE Subsystem 应为 2（Windows GUI），实际 ' + subsystem + '（控制台子系统启动会弹出黑窗）');
      const cmdProfile = path.join(tmpRoot, 'profile-cmd');
      fs.mkdirSync(cmdProfile, { recursive: true });
      cleanups.push(cmdProfile);
      const app = await launchExe(exe, [], cmdProfile);
      try {
        let names = [];
        const wmicExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wbem', 'WMIC.exe');
        if (fs.existsSync(wmicExe)) {
          // 优先使用原生 WMIC（毫秒级）；系统负载高时避免 powershell.exe 启动超时造成误报
          const wr = spawnSync(wmicExe, ['process', 'where', 'ParentProcessId=' + app.child.pid, 'get', 'Name', '/format:csv'], { encoding: 'utf8', timeout: 30000 });
          if (wr.status === 0) {
            names = (wr.stdout || '').split(/\r?\n/)
              .filter((line) => line.indexOf(',') >= 0)
              .map((line) => line.slice(line.lastIndexOf(',') + 1).trim())
              .filter((n) => n && !/^Name$/i.test(n));
          }
        }
        if (!names.length) {
          const ps = 'Get-CimInstance Win32_Process -Filter "ParentProcessId=' + app.child.pid + '" | ForEach-Object { $_.Name }';
          const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', timeout: 90000 });
          assert(r.status === 0, '列举子进程失败：' + (r.stderr || '').slice(0, 160));
          names = (r.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        }
        const consoleChildren = names.filter((n) => /^(cmd|conhost|powershell|pwsh|WindowsTerminal|OpenConsole)\.exe$/i.test(n));
        assert(consoleChildren.length === 0, '启动后出现控制台子进程：' + consoleChildren.join(','));
        const quit = await app.exitViaIpc();
        assert(quit.via === 'ipc' && quit.code === 0, 'IPC 退出异常：' + JSON.stringify(quit));
        return 'PE Subsystem=' + subsystem + '；子进程=' + (names.join(',') || '无') + '；exit=' + quit.code;
      } finally {
        await app.close();
      }
    });

    const statusRes = spawnSync(exe, ['--print-default-status'], { encoding: 'utf8', timeout: 30000 });
    const statusObj = JSON.parse((statusRes.stdout || '{}').trim());
    const isDefaultNow = !!(statusObj.defaultStatus && statusObj.defaultStatus.isDefault === true);
    const curAppName = (statusObj.defaultStatus && statusObj.defaultStatus.md && statusObj.defaultStatus.md.appName) || '未设置';
    const profileDir = path.join(tmpRoot, 'profile-main');
    fs.mkdirSync(profileDir, { recursive: true });
    cleanups.push(profileDir);

    const readState = (app) => app.evaluate(`(() => {
      const q = (s) => document.querySelector(s);
      const st = window.MdReaderDesktop ? window.MdReaderDesktop.getHostState() : null;
      return {
        url: location.href,
        title: document.title,
        docTitle: q('#docTitle') ? q('#docTitle').textContent : '',
        previewText: q('#preview') ? q('#preview').textContent : '',
        promptHidden: q('#defaultAppPrompt') ? q('#defaultAppPrompt').hidden : null,
        promptTitle: q('#defaultAppPromptTitle') ? q('#defaultAppPromptTitle').textContent : '',
        helpHidden: q('#defaultAppHelp') ? q('#defaultAppHelp').hidden : null,
        helpExpanded: q('#defaultAppPromptHelp') ? q('#defaultAppPromptHelp').getAttribute('aria-expanded') : null,
        aboutHidden: q('#aboutModal') ? q('#aboutModal').hidden : null,
        aboutStatus: q('#aboutDefaultAppStatus') ? q('#aboutDefaultAppStatus').textContent : '',
        aboutBtnHidden: q('#btnAboutSetDefault') ? q('#btnAboutSetDefault').hidden : null,
        guideSeenKey: localStorage.getItem('mdreader.desktop.defaultGuideSeen'),
        host: st,
        errs: window.__errs || [],
        hasIpc: !!(window.ipc && typeof window.ipc.postMessage === 'function'),
        bridge: window.__MDREADER_HOST_INIT__ ? {
          isDesktop: window.__MDREADER_HOST_INIT__.isDesktop,
          version: window.__MDREADER_HOST_INIT__.version,
          launchedWithFile: window.__MDREADER_HOST_INIT__.launchedWithFile,
          fileCount: (window.__MDREADER_HOST_INIT__.files || []).length,
          errorCount: (window.__MDREADER_HOST_INIT__.errors || []).length
        } : null
      };
    })()`);

    let app1 = null;
    try {
      app1 = await launchExe(exe, [samplePath], profileDir);
      await test('真实 exe 首次带 .md 启动：内嵌页面加载、文档渲染并展示默认程序引导', async () => {
        const s = await readState(app1);
        assert(/^http:\/\/mdreader\.localhost\/index\.html/i.test(s.url), '页面 URL 异常：' + s.url);
        assert(s.bridge && s.bridge.isDesktop === true && s.bridge.launchedWithFile === true && s.bridge.fileCount === 1, '宿主注入数据异常：' + JSON.stringify(s.bridge));
        assert(s.bridge.version === '1.1.0', '宿主版本应为 1.1.0：' + s.bridge.version);
        assert(s.hasIpc === true, 'window.ipc.postMessage 未注入');
        assert(/桌面实测样例\.md/.test(s.title) && s.docTitle === sampleName, '标题异常：' + JSON.stringify({ title: s.title, docTitle: s.docTitle }));
        assert(s.previewText.indexOf(marker) !== -1 && /功能检查/.test(s.previewText), '文档预览未渲染标记内容');
        assert(s.host && s.host.currentName === sampleName, '当前文档异常：' + JSON.stringify(s.host));
        assert(s.host.isDefault === isDefaultNow, 'hostState.isDefault 应与系统检测一致：' + JSON.stringify(s.host));
        if (!isDefaultNow) {
          assert(s.promptHidden === false, '非默认程序首次带文件启动应显示引导');
          assert(s.promptTitle === '将 MdReader 设为默认 Markdown 打开方式？', '引导标题异常：' + s.promptTitle);
          assert(s.host.promptVisible === true && s.host.guideSeen === false, 'hostState 引导状态异常：' + JSON.stringify(s.host));
        } else {
          assert(s.promptHidden === true, '已是默认程序时不应显示引导');
        }
        assert(s.errs.length === 0, '页面出现 JS 错误：' + s.errs.join(' | '));
        const shot = await app1.screenshot('08-desktop-default-guide.png');
        return 'title=' + s.title + '；引导可见=' + (!s.promptHidden) + (shot ? '；截图=' + path.basename(shot) : '');
      });

      await test('真实 exe 本地文档：相对路径图片经 /__local-image 加载成功，越界路径被拒绝', async () => {
        const deadline = Date.now() + 8000;
        let info = null;
        while (Date.now() < deadline) {
          info = await app1.evaluate(`(() => {
            const img = document.querySelector('#preview img[alt="本地图片"]');
            return img ? { src: img.getAttribute('src'), cur: img.currentSrc, complete: img.complete, nw: img.naturalWidth, nh: img.naturalHeight } : null;
          })()`);
          if (info && info.complete && info.nw > 0) break;
          await sleep(150);
        }
        assert(info && info.src.indexOf('/__local-image?scope=') === 0, '本地图片 src 未改为 scope 模式：' + JSON.stringify(info));
        assert(info.complete && info.nw === 1 && info.nh === 1, '本地图片未加载成功：' + JSON.stringify(info));
        const statuses = await app1.evaluate(`(async () => {
          const src = ${JSON.stringify(info.src)};
          const u = new URL(src, location.href);
          const scope = u.searchParams.get('scope') || '';
          const rel = u.searchParams.get('rel') || '';
          if (!scope || !rel) return ['bad-src', 0, 0, 0, 0];
          return Promise.all([
            fetch('/__local-image?scope=' + encodeURIComponent(scope) + '&rel=' + encodeURIComponent('../outside.png')).then((r) => r.status),
            fetch('/__local-image?scope=' + encodeURIComponent(scope) + '&rel=' + encodeURIComponent(${JSON.stringify(sampleName)})).then((r) => r.status),
            fetch('/__local-image?scope=forged-scope&rel=' + encodeURIComponent('assets/pic.png')).then((r) => r.status),
            fetch('/__local-image?base=' + encodeURIComponent(${JSON.stringify(docDir)}) + '&rel=' + encodeURIComponent('assets/pic.png')).then((r) => r.status),
            fetch(src).then((r) => r.status)
          ]);
        })()`);
        assert(statuses[0] === 404 && statuses[1] === 404, '越界或非图片路径应返回 404：' + JSON.stringify(statuses));
        assert(statuses[2] === 404, '伪造 scope 应返回 404：' + JSON.stringify(statuses));
        assert(statuses[3] === 404, '旧 base 参数请求应返回 404：' + JSON.stringify(statuses));
        assert(statuses[4] === 200, '有效 scope 图片请求应返回 200：' + JSON.stringify(statuses));
        return JSON.stringify({ src: info.src, natural: info.nw + 'x' + info.nh, statuses });
      });

      await test('真实 exe 引导交互：手动设置方法展开/收起；暂不设置写入已读；关于弹窗显示默认程序状态', async () => {
        if (!isDefaultNow) {
          await app1.evaluate("document.querySelector('#defaultAppPromptHelp').click()");
          await sleep(120);
          let s = await readState(app1);
          assert(s.helpHidden === false && s.helpExpanded === 'true', '手动设置方法未展开');
          await app1.evaluate("document.querySelector('#defaultAppPromptHelp').click()");
          await sleep(120);
          s = await readState(app1);
          assert(s.helpHidden === true && s.helpExpanded === 'false', '手动设置方法未收起');
          await app1.evaluate("document.querySelector('#defaultAppPromptDismiss').click()");
          await sleep(180);
          s = await readState(app1);
          assert(s.promptHidden === true, '点击暂不设置后引导应隐藏');
          assert(s.guideSeenKey === '1' && s.host.guideSeen === true && s.host.promptVisible === false, '已读标记未写入：' + JSON.stringify({ key: s.guideSeenKey, host: s.host }));
          await app1.screenshot('09-desktop-guide-dismissed.png');
        }
        await app1.evaluate("document.querySelector('#btnAbout').click()");
        await sleep(260);
        const a = await readState(app1);
        assert(a.aboutHidden === false, '关于弹窗未打开');
        if (isDefaultNow) {
          assert(/MdReader 已是 \.md \/ \.markdown 文件的默认程序/.test(a.aboutStatus), '关于弹窗默认状态文案异常：' + a.aboutStatus);
          assert(a.aboutBtnHidden === true, '已默认时不应显示设为默认按钮');
        } else {
          assert(a.aboutStatus.indexOf(curAppName) !== -1 || /尚未设置 \.md 文件的默认程序/.test(a.aboutStatus), '关于弹窗未显示当前默认程序（' + curAppName + '）：' + a.aboutStatus);
          assert(a.aboutBtnHidden === false, '关于弹窗应显示“设为默认程序”按钮');
        }
        assert(a.errs.length === 0, '页面出现 JS 错误：' + a.errs.join(' | '));
        // 等启动 toast 自动消失并清掉焦点，截图更干净
        await app1.evaluate("if (document.activeElement && document.activeElement.blur) document.activeElement.blur()");
        await sleep(1500);
        await app1.screenshot('10-desktop-about-default.png');
        await app1.evaluate("document.querySelector('#aboutClose').click()");
        await sleep(160);
        return 'aboutStatus=' + a.aboutStatus;
      });

      await test('真实 exe 通过 IPC exit-app 退出：进程正常结束', async () => {
        const r = await app1.exitViaIpc();
        assert(r.via === 'ipc', '未通过 IPC 在 6s 内退出，方式=' + r.via);
        assert(r.code === 0, '退出码应为 0，实际 ' + r.code);
        return 'exitCode=' + r.code + '，via=' + r.via;
      });
    } finally {
      if (app1) await app1.close();
    }

    await test('真实 exe 同 profile 再次带文件启动：不再重复提示引导，文档仍正常打开', async () => {
      const app = await launchExe(exe, [samplePath], profileDir);
      try {
        const s = await readState(app);
        assert(s.promptHidden === true, '已读后重启不应再显示引导');
        assert(s.host && s.host.currentName === sampleName, '重启后文档未打开：' + JSON.stringify(s.host));
        assert(s.previewText.indexOf(marker) !== -1, '重启后预览未渲染');
        if (!isDefaultNow) assert(s.guideSeenKey === '1', '已读标记应保留：' + s.guideSeenKey);
        assert(s.errs.length === 0, '页面出现 JS 错误：' + s.errs.join(' | '));
        const r = await app.exitViaIpc();
        assert(r.via === 'ipc' && r.code === 0, 'IPC 退出异常：' + JSON.stringify(r));
        return 'promptVisible=false，doc=' + s.host.currentName + '，exit=' + r.code;
      } finally {
        await app.close();
      }
    });

    await test('真实 exe 无参数启动：不展示引导、仅保留默认示例文档', async () => {
      const app = await launchExe(exe, [], profileDir);
      try {
        const s = await readState(app);
        assert(s.promptHidden === true, '无参数启动不应展示引导');
        assert(s.bridge && s.bridge.launchedWithFile === false && s.bridge.fileCount === 0, '宿主启动数据异常：' + JSON.stringify(s.bridge));
        assert(s.host && s.host.currentName !== sampleName, '无参数启动不应打开上次的文件：' + JSON.stringify(s.host));
        assert(s.host.docCount === 4, '无参数启动应只保留默认文档（4 篇），实际 ' + s.host.docCount);
        assert(s.errs.length === 0, '页面出现 JS 错误：' + s.errs.join(' | '));
        const r = await app.exitViaIpc();
        assert(r.via === 'ipc' && r.code === 0, 'IPC 退出异常：' + JSON.stringify(r));
        return 'docCount=' + s.host.docCount + '，current=' + s.host.currentName;
      } finally {
        await app.close();
      }
    });

    await test('真实 exe 打开 .txt 文档：支持扩展名与前端提示保持一致', async () => {
      const txtProfile = path.join(tmpRoot, 'profile-txt');
      fs.mkdirSync(txtProfile, { recursive: true });
      const app = await launchExe(exe, [txtPath], txtProfile);
      try {
        const s = await readState(app);
        assert(s.host && s.host.currentName === 'note.txt', '.txt 文档未打开：' + JSON.stringify(s.host));
        assert(/纯文本样例/.test(s.previewText), '.txt 内容未渲染：' + s.previewText.slice(0, 80));
        assert(s.bridge && s.bridge.errorCount === 0, '.txt 不应产生错误：' + JSON.stringify(s.bridge));
        assert(s.errs.length === 0, '页面出现 JS 错误：' + s.errs.join(' | '));
        const r = await app.exitViaIpc();
        assert(r.via === 'ipc' && r.code === 0, 'IPC 退出异常：' + JSON.stringify(r));
        return 'current=' + s.host.currentName;
      } finally {
        await app.close();
      }
    });

    await test('真实 exe 非法参数（缺失文件、非 md、路径穿越 ..、未知参数）：全部拒绝并 toast 提示', async () => {
      const badProfile = path.join(tmpRoot, 'profile-bad');
      fs.mkdirSync(badProfile, { recursive: true });
      const missing = path.join(tmpRoot, 'not-exist.md');
      const traversal = tmpRoot + '\\sub\\..\\' + sampleName;
      const app = await launchExe(exe, [missing, jsonPath, traversal, '--evil-flag'], badProfile);
      try {
        const s = await readState(app);
        assert(s.bridge && s.bridge.launchedWithFile === false && s.bridge.fileCount === 0 && s.bridge.errorCount === 4, '无效参数注入数据异常：' + JSON.stringify(s.bridge));
        assert(s.promptHidden === true, '没有有效文件时不应展示引导');
        assert(s.host.docCount === 4, '无效参数不应新增文档：' + s.host.docCount);
        const toast = await app.evaluate("document.querySelector('#toastStack') ? document.querySelector('#toastStack').textContent : ''");
        assert(/文件不存在或无法访问/.test(toast), '缺少缺失文件错误提示：' + toast);
        assert(/仅支持 \.md \/ \.markdown \/ \.mdown \/ \.mkd \/ \.txt 文件/.test(toast), '缺少非 Markdown 错误提示：' + toast);
        assert(/不能包含上级目录跳转/.test(toast), '缺少路径穿越错误提示：' + toast);
        assert(/未知参数/.test(toast), '缺少未知参数错误提示：' + toast);
        assert(s.errs.length === 0, '页面出现 JS 错误：' + s.errs.join(' | '));
        const r = await app.exitViaIpc();
        assert(r.via === 'ipc', '非法参数窗口未能通过 IPC 退出');
        return '拒绝 4 项；errors=' + s.bridge.errorCount;
      } finally {
        await app.close();
      }
    });
  } finally {
    if (!OPT.keepTemp) {
      for (const p of cleanups) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
      try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    } else {
      console.log('临时目录保留：' + tmpRoot);
    }
  }
}

/* ================================================================ 主流程 */
(async () => {
  try {
    if (!OPT.e2eOnly) await runMockTests();
    if (!OPT.mockOnly) await runE2ETests();
  } catch (e) {
    results.push({ name: '验证执行异常', pass: false, detail: (e && e.stack) || String(e) });
  }
  let fail = 0;
  for (const r of results) {
    if (!r.pass) fail++;
    console.log((r.pass ? 'PASS' : 'FAIL') + ' | ' + r.name + (r.detail ? ' | ' + r.detail : ''));
  }
  console.log('---');
  const passed = results.length - fail;
  console.log('用例 ' + results.length + '，通过 ' + passed + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();