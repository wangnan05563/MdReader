#!/usr/bin/env node
/**
 * MdReader 回归验证（零依赖）
 *
 * 用本机 Chrome / Edge 无头模式打开 docs/demo/index.html，通过 DevTools 协议执行断言。
 * 仅依赖 Node 18+ 内置的 fetch / WebSocket，不需要安装任何 npm 包。
 *
 * 用法：
 *   node tests/verify.js
 *   CHROME_PATH="/path/to/chrome" node tests/verify.js
 *
 * 退出码：0 全部通过，1 存在失败（或环境不可用）。
 */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PAGE = 'file:///' + path.resolve(__dirname, '../docs/demo/index.html').replace(/\\/g, '/');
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
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-verify-'));
  const proc = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--mute-audio', '--remote-debugging-port=0',
    '--user-data-dir=' + userDir, '--window-size=1440,900', 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('Chrome 启动超时：' + buf.slice(-200))), 20000);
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
    const loaded = once('Page.loadEventFired', 15000);
    if (url === currentUrl) await send('Page.reload', { ignoreCache: true });
    else { await send('Page.navigate', { url }); currentUrl = url; }
    await loaded;
    await sleep(150);
  }

  async function ev(expression) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails.exception && r.exceptionDetails.exception.description;
      throw new Error(d || r.exceptionDetails.text);
    }
    return r.result.value;
  }

  /** 在页面里执行函数（参数自动 JSON 序列化），适合写多表达式断言 */
  function run(fn, ...args) {
    return ev('(' + fn.toString() + ')(' + args.map((a) => JSON.stringify(a)).join(', ') + ')');
  }

  async function viewport(width, height) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  }

  async function close() {
    try { ws.close(); } catch (e) { /* ignore */ }
    try { proc.kill(); } catch (e) { /* ignore */ }
    await sleep(150);
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }

  return { send, ev, run, goto, viewport, close };
}

/* ---------------------------------------------------------------- 断言框架 */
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

/* ---------------------------------------------------------------- 主流程 */
(async () => {
  const b = await launch();
  const { send, ev, run, goto, viewport, close } = b;

  const fresh = async () => {
    await ev('try { localStorage.clear(); } catch (e) {}');
    await goto(PAGE);
  };
  const parse = (md) => run((s) => MdReader.render(s).html, md);

  try {
    /* ---------- A. 首屏与安全 ---------- */
    await viewport(1440, 900);
    await fresh();

    await test('首屏无脚本错误', async () => {
      const errs = await ev('window.__errs');
      assert(Array.isArray(errs) && errs.length === 0, JSON.stringify(errs));
    });
    await test('应用自身零外部请求', async () => {
      const ext = await ev("performance.getEntriesByType('resource').map(function (r) { return r.name; }).filter(function (n) { return !/^(file:|data:|blob:)/.test(n); })");
      assert(ext.length === 0, JSON.stringify(ext));
    });

    await test('原始 HTML 一律转义', async () => {
      const html = await parse('<script>alert(1)</script>');
      assert(!/<script/i.test(html), html);
    });
    await test('javascript: 链接被拒绝', async () => {
      const html = await parse('[x](javascript:alert(1))');
      assert(!/href=/.test(html), html);
    });
    await test('控制字符混淆 URL 被拒绝', async () => {
      const html = await parse('[x](java\tscript:alert(1))');
      assert(!/href=/.test(html), html);
    });
    await test('单反斜杠 URL 被拒绝', async () => {
      const html = await parse('[x](\\evil.com)');
      assert(!/href=/.test(html), html);
    });
    await test('双反斜杠 URL 被拒绝（不再生成 0evil.com）', async () => {
      const html = await parse('[x](\\\\evil.com)');
      assert(!/href=/.test(html), html);
    });
    await test('转义括号 URL 不被破坏', async () => {
      const html = await parse('[a](https://e.com/foo\\(bar\\))');
      assert(/href="https:\/\/e\.com\/foo\(bar\)"/.test(html), html);
    });
    await test('data:image 图片允许加载', async () => {
      const html = await parse('![a](data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E)');
      assert(/<img[^>]+data:image/.test(html), html);
    });
    await test('远程图片带 no-referrer', async () => {
      const html = await parse('![a](https://x/y.png)');
      assert(/referrerpolicy="no-referrer"/.test(html), html);
    });
    await test('脚注多次引用不产生重复 id', async () => {
      const html = await parse('a[^1] b[^1]\n\n[^1]: note');
      const ids = html.match(/id="fnref-[^"]+"/g) || [];
      assert(ids.length === 1, ids.join(',') || '未生成 fnref id');
      assert(/href="#fn-/.test(html), '缺少返回脚注链接');
    });
    await test('含 & 的脚注 id 可正常解析', async () => {
      const html = await parse('a[^a&b]\n\n[^a&b]: note');
      assert(/class="fn-ref"/.test(html) && /id="fn-/.test(html), html);
    });
    await test('脚注 DOM id 不碰撞（a-b / a.b）', async () => {
      const html = await parse('x[^a-b] y[^a.b]\n\n[^a-b]: one\n[^a.b]: two');
      const hrefs = Array.from(new Set((html.match(/href="#fn-[^"]+"/g) || [])));
      assert(hrefs.length === 2, hrefs.join(','));
    });
    await test('粗斜体嵌套', async () => {
      const html = await parse('***x*** **粗 *斜***');
      assert(/<strong><em>x<\/em><\/strong>/.test(html) && /<strong>粗 <em>斜<\/em><\/strong>/.test(html), html);
    });
    await test('表格：转义竖线与行内代码中的竖线', async () => {
      const a = await parse('| a |\n| --- |\n| `x\\|y` |');
      const c = await parse('| a | b |\n| --- | --- |\n| `x|y` | z |');
      assert(/<code[^>]*>x\|y<\/code>/.test(a) && /<code[^>]*>x\|y<\/code>/.test(c), a + ' || ' + c);
    });
    await test('内置示例 4 篇', async () => {
      const n = await run(() => document.querySelectorAll('.doc-item').length);
      assert(n === 4, '实际 ' + n + ' 篇');
    });

    /* ---------- B. 长文档侧栏 ---------- */
    await test('长文档（121 项大纲）下侧栏文档列表仍可见可点', async () => {
      await run(() => document.querySelector('.doc-item[data-doc-id="stress"]').click());
      await sleep(300);
      const geo = await run(() => {
        const list = document.querySelector('#docList').getBoundingClientRect();
        const btn = document.querySelector('.doc-item[data-doc-id="welcome"]').getBoundingClientRect();
        const hit = document.elementFromPoint(btn.left + btn.width / 2, btn.top + btn.height / 2);
        return {
          toc: document.querySelector('#tocCount').textContent,
          listH: Math.round(list.height),
          hit: hit ? String(hit.className || hit.tagName) : null
        };
      });
      assert(geo.toc === '121', '大纲数 ' + geo.toc);
      assert(geo.listH > 60, '文档列表高度 ' + geo.listH);
      assert(!/side-head/.test(geo.hit || ''), '命中元素 ' + geo.hit);
      return JSON.stringify(geo);
    });
    await test('点击长文档下的欢迎页可切换文档', async () => {
      await run(() => document.querySelector('.doc-item[data-doc-id="welcome"]').click());
      await sleep(250);
      const title = await run(() => document.querySelector('#docTitle').textContent);
      assert(/欢迎/.test(title), title);
    });

    /* ---------- C. 搜索 ---------- */
    await test('搜索高亮 / 关闭清除 / 关键词保留', async () => {
      await run(() => document.querySelector('#btnSearch').click());
      await run(() => {
        const i = document.querySelector('#searchInput');
        i.value = 'Markdown';
        i.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await sleep(250);
      const hits = await run(() => document.querySelectorAll('mark.search-hit').length);
      assert(hits > 0, '未命中');
      await run(() => document.querySelector('#searchClose').click());
      await sleep(200);
      const closed = await run(() => ({
        marks: document.querySelectorAll('mark.search-hit').length,
        value: document.querySelector('#searchInput').value
      }));
      assert(closed.marks === 0, '关闭后仍有高亮');
      assert(closed.value === 'Markdown', '关键词被清空：' + JSON.stringify(closed.value));
      await run(() => document.querySelector('#btnSearch').click());
      await sleep(250);
      const reopened = await run(() => document.querySelectorAll('mark.search-hit').length);
      assert(reopened > 0, '重新打开后未恢复高亮');
      await run(() => document.querySelector('#searchClose').click());
      await sleep(150);
      return 'hits=' + hits + ' reopened=' + reopened;
    });

    /* ---------- D. 草稿与工具栏 ---------- */
    await test('示例文档草稿自动保存', async () => {
      await run(() => document.querySelector('.mode-btn[data-mode="split"]').click());
      await run(() => {
        const ta = document.querySelector('#editor');
        ta.focus();
        ta.setRangeText('# 探针标题\n\n', 0, 0, 'end');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await sleep(700);
      const draft = await run(() => localStorage.getItem('mdreader.draft.welcome'));
      assert(draft && draft.indexOf('# 探针标题') === 0, (draft || '').slice(0, 20));
    });
    await test('工具栏 H2：无空格标题不叠 #', async () => {
      const val = await run(() => {
        const ta = document.querySelector('#editor');
        ta.value = '#无空格标题';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        ta.focus();
        ta.setSelectionRange(0, 0);
        document.querySelector('[data-action="h2"]').click();
        return ta.value;
      });
      assert(val === '## 无空格标题', JSON.stringify(val));
    });
    await test('工具栏 H2：已有标题可切换层级', async () => {
      const val = await run(() => {
        const ta = document.querySelector('#editor');
        ta.value = '### 三级标题';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        ta.focus();
        ta.setSelectionRange(0, 0);
        document.querySelector('[data-action="h2"]').click();
        return ta.value;
      });
      assert(val === '## 三级标题', JSON.stringify(val));
    });

    /* ---------- E. 进度恢复 ---------- */
    await test('阅读进度 100% 刷新后可恢复', async () => {
      await ev('try { localStorage.clear(); } catch (e) {}');
      await ev("localStorage.setItem('mdreader.lastDoc', 'longform')");
      await ev("localStorage.setItem('mdreader.pos.longform', '1')");
      await goto(PAGE);
      await sleep(350);
      const st = await run(() => {
        const sc = document.querySelector('#previewScroll');
        return {
          doc: document.querySelector('#docTitle').textContent,
          top: Math.round(sc.scrollTop),
          max: Math.round(sc.scrollHeight - sc.clientHeight)
        };
      });
      assert(/本地优先/.test(st.doc), '未恢复到长文示例：' + st.doc);
      assert(st.max > 0, '文档不可滚动：' + JSON.stringify(st));
      assert(st.top >= st.max - 40, JSON.stringify(st));
      return JSON.stringify(st);
    });

    /* ---------- F. 专注模式与侧栏 ---------- */
    await test('专注模式点侧栏按钮后恢复原折叠状态', async () => {
      await fresh();
      const st = await run(() => {
        document.querySelector('#btnToggleSidebar').click();   // 折叠侧栏
        document.querySelector('#btnFocus').click();           // 进入专注
        document.querySelector('#btnToggleSidebar').click();   // 专注中点侧栏按钮
        const app = document.querySelector('#app');
        return {
          focus: app.classList.contains('focus-mode'),
          collapsed: app.classList.contains('sidebar-collapsed')
        };
      });
      assert(st.focus === false, '仍在专注模式');
      assert(st.collapsed === true, '原折叠状态未恢复：' + JSON.stringify(st));
      return JSON.stringify(st);
    });

    /* ---------- G. 大纲滚动位置 ---------- */
    await test('编辑重渲染后大纲滚动位置保持', async () => {
      await fresh();
      await run(() => document.querySelector('.doc-item[data-doc-id="stress"]').click());
      await sleep(300);
      await run(() => document.querySelector('.mode-btn[data-mode="split"]').click());
      await sleep(200);
      await run(() => { document.querySelector('#toc').scrollTop = 800; });
      await sleep(120);
      const before = await run(() => Math.round(document.querySelector('#toc').scrollTop));
      await run(() => {
        const ta = document.querySelector('#editor');
        ta.setRangeText('x', 0, 0, 'end');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await sleep(300);
      const after = await run(() => Math.round(document.querySelector('#toc').scrollTop));
      assert(before > 400, '大纲不可滚动：' + before);
      assert(Math.abs(after - before) <= 40, before + ' → ' + after);
      return before + ' → ' + after;
    });

    /* ---------- H. 设置纠正 ---------- */
    await test('非法设置与越界数值被纠正', async () => {
      await ev("localStorage.setItem('mdreader.settings', JSON.stringify({ theme: 'evil', font: 'x', fontSize: 999, width: 10, lineHeight: 9, splitRatio: 5 }))");
      await goto(PAGE);
      await sleep(250);
      const st = await run(() => {
        const cs = getComputedStyle(document.documentElement);
        return {
          theme: document.documentElement.getAttribute('data-theme'),
          fs: cs.getPropertyValue('--reader-font-size').trim(),
          w: cs.getPropertyValue('--reader-width').trim(),
          lh: cs.getPropertyValue('--reader-line-height').trim(),
          ratio: getComputedStyle(document.querySelector('#main')).getPropertyValue('--split-ratio').trim()
        };
      });
      assert(['light', 'dark', 'sepia'].indexOf(st.theme) !== -1, '主题 ' + st.theme);
      assert(st.fs === '22px', '字号 ' + st.fs);
      assert(st.w === '600px', '宽度 ' + st.w);
      assert(st.lh === '2.1', '行高 ' + st.lh);
      assert(st.ratio === '0.72', '分屏比例 ' + st.ratio);
      return JSON.stringify(st);
    });

    /* ---------- I. 对比度 ---------- */
    await test('三套主题弱提示文字对比度 ≥ 4.5:1', async () => {
      const ratios = await run(() => {
        function lum(hex) {
          const c = hex.replace('#', '');
          const v = [0, 2, 4].map(function (i) { return parseInt(c.substr(i, 2), 16) / 255; })
            .map(function (x) { return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
          return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
        }
        function ratio(a, b) {
          const l1 = lum(a), l2 = lum(b);
          const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
          return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
        }
        const out = {};
        ['light', 'dark', 'sepia'].forEach(function (t) {
          document.documentElement.setAttribute('data-theme', t);
          const cs = getComputedStyle(document.documentElement);
          out[t] = ratio(cs.getPropertyValue('--text-muted').trim(), cs.getPropertyValue('--bg').trim());
        });
        return out;
      });
      Object.keys(ratios).forEach((t) => assert(ratios[t] >= 4.5, t + ' 对比度 ' + ratios[t]));
      return JSON.stringify(ratios);
    });

    /* ---------- J. 响应式断点 ---------- */
    await test('900px 时侧栏自动折叠且为浮层', async () => {
      await viewport(900, 800);
      await fresh();
      const st = await run(() => ({
        collapsed: document.querySelector('#app').classList.contains('sidebar-collapsed'),
        pos: getComputedStyle(document.querySelector('#sidebar')).position
      }));
      assert(st.collapsed === true, '未折叠：' + JSON.stringify(st));
      assert(st.pos === 'absolute', '侧栏不是浮层：' + st.pos);
      return JSON.stringify(st);
    });
    await test('899px 时侧栏自动折叠', async () => {
      await viewport(899, 800);
      await fresh();
      const collapsed = await run(() => document.querySelector('#app').classList.contains('sidebar-collapsed'));
      assert(collapsed === true, '未折叠');
    });
    await test('1440px 时侧栏默认展开', async () => {
      await viewport(1440, 900);
      await fresh();
      const st = await run(() => ({
        collapsed: document.querySelector('#app').classList.contains('sidebar-collapsed'),
        pos: getComputedStyle(document.querySelector('#sidebar')).position
      }));
      assert(st.collapsed === false, JSON.stringify(st));
      return JSON.stringify(st);
    });

    /* ---------- K. 跟随系统配色 ---------- */
    await test('未选主题时跟随 prefers-color-scheme，手动选择后不再跟随', async () => {
      await fresh();
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
      await sleep(200);
      const dark = await run(() => document.documentElement.getAttribute('data-theme'));
      assert(dark === 'dark', '未跟随系统深色：' + dark);
      await run(() => document.querySelector('#btnTheme').click());   // 手动切到浅色
      await sleep(120);
      const manual = await run(() => ({
        theme: document.documentElement.getAttribute('data-theme'),
        auto: JSON.parse(localStorage.getItem('mdreader.settings') || '{}').themeAuto
      }));
      assert(manual.theme === 'light' && manual.auto === false, JSON.stringify(manual));
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
      await sleep(120);
      const back = await run(() => document.documentElement.getAttribute('data-theme'));
      assert(back === 'light', '退出跟随异常：' + back);
      return JSON.stringify({ dark, manual, back });
    });
  } finally {
    await close();
  }

  /* ---------------------------------------------------------------- 输出 */
  let fail = 0;
  for (const r of results) {
    if (!r.pass) fail++;
    console.log((r.pass ? 'PASS' : 'FAIL') + ' | ' + r.name + (r.detail ? ' | ' + r.detail : ''));
  }
  console.log('---');
  console.log('用例 ' + results.length + '，通过 ' + (results.length - fail) + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('验证执行失败：', e && e.message ? e.message : e);
  process.exit(1);
});
