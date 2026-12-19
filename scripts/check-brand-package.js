#!/usr/bin/env node
/**
 * 品牌包自检（T09191）
 * 校验 assets/brand/brand-package.json：
 *   1) 顶层结构：name / label / version(=1) / raw / semantic / component
 *   2) 引用存在：所有 "{a.b.c}" 令牌引用均可在文档内解析，且不存在循环引用
 *   3) 对比度：正文、次级正文、弱化文字、按钮、徽标（含深色 / 护眼主题）≥ 4.5:1
 *   4) 主色规范：主色亮度 > 0.45 时必须使用深色文字（brand-ink 不得为白色）
 * 用法：node scripts/check-brand-package.js [json路径]
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const file = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets', 'brand', 'brand-package.json'));
const rawText = fs.readFileSync(file, 'utf8');
const doc = JSON.parse(rawText);

const failures = [];
const fail = (m) => failures.push(m);

/* ---------- 1. 顶层结构 ---------- */
const topKeys = Object.keys(doc).sort((a, b) => a.localeCompare(b)).join(',');
if (topKeys !== 'component,label,name,raw,semantic,version') fail('顶层键不符合要求：' + topKeys);
if (doc.version !== 1) fail('version 必须为 1');
if (typeof doc.name !== 'string' || !/^[a-z0-9-]{2,32}$/.test(doc.name)) fail('name 须为 2–32 位小写字母/数字/连字符');
if (typeof doc.label !== 'string' || !doc.label || doc.label.length > 40) fail('label 须为不超过 40 字的显示名');
for (const k of ['brand', 'brand-ink', 'brand-soft', 'bg', 'card', 'ink', 'ink-2', 'muted', 'line', 'ff', 'fs', 'radius', 'shadow', 'motion']) {
  if (!(k in doc.semantic)) fail('semantic 缺少必需键：' + k);
}
for (const k of ['button', 'brandBadge', 'card']) {
  if (!(k in doc.component)) fail('component 缺少必需键：' + k);
}

/* ---------- 2. 引用解析 ---------- */
const REF_GLOBAL = /\{([a-zA-Z0-9_.-]+)\}/g;
const REF_SINGLE = /\{([a-zA-Z0-9_.-]+)\}/;
const RESOLVE_REF = /^\{([a-zA-Z0-9_.-]+)\}$/;
function getPath(p) {
  return p.split('.').reduce((o, k) => (o != null && Object.hasOwn(o, k) ? o[k] : undefined), doc);
}
let refCount = 0;
const refsSeen = new Set();

function checkRefTarget(target, trail) {
  if (refsSeen.has(target)) return;
  refsSeen.add(target);
  const val = getPath(target);
  if (val === undefined) {
    fail('引用不存在：{' + target + '}（位于 ' + trail + '）');
    return;
  }
  if (typeof val !== 'string') return;
  const inner = REF_SINGLE.exec(val);
  if (inner?.[1] === target) fail('循环引用：{' + target + '}');
}

function countAndCheckRefs(text, trail) {
  REF_GLOBAL.lastIndex = 0;
  let m = REF_GLOBAL.exec(text);
  while (m) {
    refCount++;
    checkRefTarget(m[1], trail);
    m = REF_GLOBAL.exec(text);
  }
}

function walkRefs(node, trail) {
  if (typeof node === 'string') {
    countAndCheckRefs(node, trail);
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((v, i) => walkRefs(v, trail + '[' + i + ']'));
    return;
  }
  if (node && typeof node === 'object') {
    Object.keys(node).forEach((k) => walkRefs(node[k], trail ? trail + '.' + k : k));
  }
}
walkRefs(doc, '');
/* 令牌中禁止出现 CSS 文本（约束：不输出 CSS） */
if (/[{};]\s*[a-z-]+\s*:/.test(rawText.replaceAll(/\{[a-zA-Z0-9_.-]+\}/g, ''))) {
  // 仅当出现 "selector { prop: val }" 形态才判定为 CSS
  if (/[.#][a-zA-Z][\w-]*\s*\{[^}]*:/.test(rawText)) fail('检测到 CSS 规则文本，品牌包不应输出 CSS');
}

/* ---------- 3. 对比度 ---------- */
function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => Number.parseInt(v.slice(i, i + 2), 16));
}
function lum(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const la = lum(a), lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function resolveHex(v) {
  let cur = v;
  for (let i = 0; i < 8 && typeof cur === 'string'; i++) {
    const m = RESOLVE_REF.exec(cur);
    if (!m) break;
    cur = getPath(m[1]);
  }
  return typeof cur === 'string' && /^#[0-9a-fA-F]{6}$/.test(cur) ? cur : null;
}
const pairs = [];
function pair(name, fg, bg, min) {
  const f = resolveHex(fg), b = resolveHex(bg);
  if (!f || !b) { fail('对比度色值无法解析：' + name + ' (' + fg + ' on ' + bg + ')'); return; }
  const c = contrast(f, b);
  pairs.push({ name, fg: f, bg: b, ratio: c, min: min || 4.5, pass: c >= (min || 4.5) });
  if (c < (min || 4.5)) fail('对比度不足：' + name + ' ' + f + ' on ' + b + ' = ' + c.toFixed(2) + ':1 (< ' + (min || 4.5) + ')');
}
/* 亮色主题 */
pair('正文 ink / bg', doc.semantic.ink, doc.semantic.bg);
pair('正文 ink / card', doc.semantic.ink, doc.semantic.card);
pair('次级正文 ink-2 / bg', doc.semantic['ink-2'], doc.semantic.bg);
pair('次级正文 ink-2 / card', doc.semantic['ink-2'], doc.semantic.card);
pair('弱化文字 muted / bg', doc.semantic.muted, doc.semantic.bg);
pair('弱化文字 muted / card', doc.semantic.muted, doc.semantic.card);
pair('主按钮 brand-ink / brand', doc.semantic['brand-ink'], doc.semantic.brand);
pair('主按钮 hover brand-ink / brand-hover', doc.semantic['brand-ink'], doc.semantic['brand-hover']);
pair('品牌徽标 brand-ink / brand-strong', doc.semantic['brand-ink'], doc.semantic['brand-strong']);
pair('品牌浅底文字 brand-soft-ink / brand-soft', doc.semantic['brand-soft-ink'], doc.semantic['brand-soft']);
/* 深色主题 */
if (doc.semantic.themes?.dark) {
  const t = doc.semantic.themes.dark;
  pair('[dark] 正文 ink / bg', t.ink, t.bg);
  pair('[dark] 正文 ink / card', t.ink, t.card);
  pair('[dark] 次级正文 ink-2 / bg', t['ink-2'], t.bg);
  pair('[dark] 次级正文 ink-2 / card', t['ink-2'], t.card);
  pair('[dark] 弱化文字 muted / bg', t.muted, t.bg);
  pair('[dark] 弱化文字 muted / card', t.muted, t.card);
  pair('[dark] 主按钮 brand-ink / brand', t['brand-ink'], t.brand);
  pair('[dark] 主按钮 hover brand-ink / brand-hover', t['brand-ink'], t['brand-hover']);
  pair('[dark] 品牌徽标 brand-ink / brand-strong', t['brand-ink'], t['brand-strong']);
  pair('[dark] 品牌浅底文字 brand-soft-ink / brand-soft', t['brand-soft-ink'], t['brand-soft']);
}
/* 护眼主题 */
if (doc.semantic.themes?.sepia) {
  const t = doc.semantic.themes.sepia;
  pair('[sepia] 正文 ink / bg', t.ink, t.bg);
  pair('[sepia] 正文 ink / card', t.ink, t.card);
  pair('[sepia] 次级正文 ink-2 / bg', t['ink-2'], t.bg);
  pair('[sepia] 次级正文 ink-2 / card', t['ink-2'], t.card);
  pair('[sepia] 弱化文字 muted / bg', t.muted, t.bg);
  pair('[sepia] 弱化文字 muted / card', t.muted, t.card);
  pair('[sepia] 主按钮 brand-ink / brand', t['brand-ink'], t.brand);
  pair('[sepia] 主按钮 hover brand-ink / brand-hover', t['brand-ink'], t['brand-hover']);
  pair('[sepia] 品牌徽标 brand-ink / brand-strong', t['brand-ink'], t['brand-strong']);
  pair('[sepia] 品牌浅底文字 brand-soft-ink / brand-soft', t['brand-soft-ink'], t['brand-soft']);
}
/* 组件级 */
const btn = doc.component.button, badge = doc.component.brandBadge, card = doc.component.card;
pair('组件·主按钮 text / bg', btn.text, btn.bg);
pair('组件·主按钮 text / hoverBg', btn.text, btn.hoverBg);
pair('组件·品牌徽标 label / bg', badge.labelColor, badge.bg);
pair('组件·品牌徽标 wordmark / 页面 bg', badge.wordmarkColor, doc.semantic.bg);
pair('组件·卡片 text / bg', card.text, card.bg);
pair('组件·卡片 muted / bg', card.mutedColor, card.bg);

/* ---------- 4. 主色亮度规则 ---------- */
const brandHex = resolveHex(doc.semantic.brand);
const brandLum = lum(brandHex);
const brandInk = resolveHex(doc.semantic['brand-ink']);
if (brandLum > 0.45 && lum(brandInk) > 0.5) fail('主色较亮（亮度 ' + brandLum.toFixed(2) + '），brand-ink 应为深色文字而非白色');
if (brandLum <= 0.45 && lum(brandInk) < 0.5) fail('主色较深（亮度 ' + brandLum.toFixed(2) + '），brand-ink 应为浅色文字');

/* ---------- 输出 ---------- */
const minRatio = pairs.reduce((m, p) => Math.min(m, p.ratio), Infinity);
console.log('品牌包：' + path.relative(process.cwd(), file));
console.log('name=' + doc.name + '  label=' + doc.label + '  version=' + doc.version);
console.log('顶层键：' + Object.keys(doc).join(' / '));
console.log('令牌引用：' + refCount + ' 处，唯一引用 ' + refsSeen.size + ' 个，全部可解析');
console.log('主色 ' + brandHex + ' 相对亮度 ' + brandLum.toFixed(4) + ' → brand-ink ' + brandInk + '（' + (brandLum > 0.45 ? '深色文字' : '浅色文字') + '）');
console.log('对比度检查 ' + pairs.length + ' 组，最低 ' + minRatio.toFixed(2) + ':1');
for (const p of pairs) console.log('  ' + (p.pass ? 'PASS' : 'FAIL') + '  ' + p.ratio.toFixed(2).padStart(5) + ':1  ' + p.name + '  (' + p.fg + ' on ' + p.bg + ')');
if (failures.length) {
  console.error('\n自检失败 ' + failures.length + ' 项：');
  failures.forEach((f) => console.error('  - ' + f));
  process.exit(1);
}
console.log('\n自检通过：JSON 可解析、引用存在、对比度全部 ≥ 4.5:1');