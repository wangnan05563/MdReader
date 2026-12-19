#!/usr/bin/env node
/**
 * MdReader 品牌图标与社交预览图生成（零依赖）
 *
 * 用本机 Chrome / Edge 无头模式渲染 SVG / HTML 模板并截图输出：
 *   assets/logo/mdreader-{16,32,48,64,128,256,512}.png（透明圆角背景）
 *   assets/logo/mdreader.ico（内嵌 16/32/48/64/128/256 六档 PNG）
 *   assets/social/github-social-preview.png（1280×640）
 *
 * 用法：
 *   node scripts/build-icons.mjs
 *   CHROME_PATH="/path/to/chrome" node scripts/build-icons.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOGO_DIR = path.join(ROOT, 'assets', 'logo');
const LOGO_SVG = path.join(LOGO_DIR, 'mdreader-logo.svg');
const SOCIAL_DIR = path.join(ROOT, 'assets', 'social');
const SOCIAL_HTML = path.join(SOCIAL_DIR, 'social-preview.html');
const SOCIAL_OUT = path.join(SOCIAL_DIR, 'github-social-preview.png');
const PNG_SIZES = [16, 32, 48, 64, 128, 256, 512];
const ICO_SIZES = [16, 32, 48, 64, 128, 256];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEVTOOLS_WS = /DevTools listening on (ws:\/\/\S+)/;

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

async function launch() {
  const chrome = findChrome();
  if (!chrome) throw new Error('未找到 Chrome / Edge，请通过 CHROME_PATH 指定可执行文件路径');
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdreader-icons-'));
  const proc = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--mute-audio', '--remote-debugging-port=0',
    '--user-data-dir=' + userDir, '--window-size=1280,640', 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('Chrome 启动超时：' + buf.slice(-200))), 20000);
    proc.stderr.on('data', (d) => {
      buf += d.toString();
      const m = DEVTOOLS_WS.exec(buf);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error('Chrome 提前退出，退出码 ' + code)); });
  });

  /* ws://host:port/devtools/browser/xxx → http://host:port（本机回环调试端口） */
  const wsRest = wsUrl.startsWith('ws://') ? wsUrl.slice(5) : wsUrl;
  const hostPort = wsRest.split('/')[0];
  const base = 'http://' + hostPort;
  let target = null;
  let lastPollError = null;
  for (let i = 0; i < 60 && !target; i++) {
    try {
      const list = await (await fetch(base + '/json/list')).json();
      target = list.find((t) => t.type === 'page');
    } catch (e) {
      lastPollError = e; /* 端口尚未就绪，下一轮重试 */
    }
    if (!target) await sleep(100);
  }
  if (!target) throw new Error('未找到可调试的页面目标' + (lastPollError ? '：' + lastPollError.message : ''));

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('DevTools WebSocket 连接失败')), { once: true });
  });
  const pending = new Map();
  const listeners = new Map();
  let seq = 0;
  function addListener(method, fn) {
    const arr = listeners.get(method) || [];
    arr.push(fn);
    listeners.set(method, arr);
  }
  function removeListener(method, fn) {
    listeners.set(method, (listeners.get(method) || []).filter((f) => f !== fn));
  }
  function once(method, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('等待事件超时：' + method)), timeoutMs || 15000);
      const onEvent = (params) => {
        clearTimeout(timer);
        removeListener(method, onEvent);
        resolve(params);
      };
      addListener(method, onEvent);
    });
  }
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
      else p.resolve(msg.result);
      return;
    }
    if (!msg.method) return;
    const handlers = (listeners.get(msg.method) || []).slice();
    for (const fn of handlers) fn(msg.params);
  });
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });

  await send('Page.enable');
  async function goto(url) {
    const loaded = once('Page.loadEventFired', 15000);
    await send('Page.navigate', { url });
    await loaded;
    await sleep(120);
  }
  async function viewport(width, height) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  }
  async function shot(file, width, height, opts) {
    await viewport(width, height);
    await sleep(opts?.wait ? opts.wait : 120);
    const r = await send('Page.captureScreenshot', {
      format: 'png',
      omitBackground: !!opts?.transparent,
      captureBeyondViewport: false,
      clip: { x: 0, y: 0, width, height, scale: 1 }
    });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    return fs.statSync(file).size;
  }
  async function close() {
    const errors = [];
    try { ws.close(); } catch (e) { errors.push(e); }
    try { proc.kill(); } catch (e) { errors.push(e); }
    await sleep(150);
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (e) { errors.push(e); }
    if (errors.length && process.env.MDREADER_DEBUG) {
      console.warn('图标生成清理告警：' + errors.map((e) => e.message).join('; '));
    }
  }
  return { send, goto, viewport, shot, close };
}

/** 把单张 PNG 列表打成 ICO（Vista+ 支持内嵌 PNG 帧） */
function buildIco(outFile, frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = 6 + frames.length * 16;
  const dir = frames.map((f) => {
    const b = Buffer.alloc(16);
    b.writeUInt8(f.size >= 256 ? 0 : f.size, 0);
    b.writeUInt8(f.size >= 256 ? 0 : f.size, 1);
    b.writeUInt8(0, 2);
    b.writeUInt8(0, 3);
    b.writeUInt16LE(1, 4);
    b.writeUInt16LE(32, 6);
    b.writeUInt32LE(f.data.length, 8);
    b.writeUInt32LE(offset, 12);
    offset += f.data.length;
    return b;
  });
  fs.writeFileSync(outFile, Buffer.concat([header, ...dir, ...frames.map((f) => f.data)]));
}

try {
  if (!fs.existsSync(LOGO_SVG)) {
    throw new Error('缺少源文件：' + LOGO_SVG);
  }
  const svg = fs.readFileSync(LOGO_SVG, 'utf8')
      .replaceAll(/<\?xml[^>]*\?>/g, '')
      .replaceAll(/<!--[\s\S]*?-->/g, '')
      .trim();
    const iconPage = (size) => 'data:text/html;charset=utf-8,' + encodeURIComponent(
      '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' +
      'html,body{margin:0;padding:0;background:transparent;overflow:hidden}' +
      'svg{display:block;width:' + size + 'px;height:' + size + 'px}</style></head><body>' + svg + '</body></html>'
    );

    const b = await launch();
    try {
      for (const size of PNG_SIZES) {
        await b.goto(iconPage(size));
        const out = path.join(LOGO_DIR, 'mdreader-' + size + '.png');
        const bytes = await b.shot(out, size, size, { transparent: true });
        console.log('PNG  ' + path.relative(ROOT, out) + '  ' + size + '×' + size + '  ' + bytes + ' B');
      }
      const frames = ICO_SIZES.map((size) => ({ size, data: fs.readFileSync(path.join(LOGO_DIR, 'mdreader-' + size + '.png')) }));
      const ico = path.join(LOGO_DIR, 'mdreader.ico');
      buildIco(ico, frames);
      console.log('ICO  ' + path.relative(ROOT, ico) + '  frames=' + ICO_SIZES.join('/') + '  ' + fs.statSync(ico).size + ' B');

      if (fs.existsSync(SOCIAL_HTML)) {
        await b.goto('file:///' + SOCIAL_HTML.replaceAll('\\', '/'));
        const bytes = await b.shot(SOCIAL_OUT, 1280, 640, { wait: 500 });
        console.log('PNG  ' + path.relative(ROOT, SOCIAL_OUT) + '  1280×640  ' + bytes + ' B');
      } else {
        console.log('跳过社交预览：缺少 ' + path.relative(ROOT, SOCIAL_HTML));
      }

      const usageHtml = path.join(ROOT, 'docs', 'brand', 'logo-usage.html');
      const usageOut = path.join(ROOT, 'docs', 'brand', 'logo-usage.png');
      if (fs.existsSync(usageHtml)) {
        await b.goto('file:///' + usageHtml.replaceAll('\\', '/'));
        const bytes = await b.shot(usageOut, 1280, 800, { wait: 500 });
        console.log('PNG  ' + path.relative(ROOT, usageOut) + '  1280×800  ' + bytes + ' B');
      }
    } finally {
      await b.close();
    }
  } catch (e) {
    console.error(e.message || e);
    process.exitCode = 1;
  }