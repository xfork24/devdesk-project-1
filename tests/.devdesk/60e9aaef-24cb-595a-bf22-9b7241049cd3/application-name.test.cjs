'use strict';

/**
 * 独立验收测试：欢迎页 index.html 在 head 内声明应用名称 application-name=DevDesk。
 *
 * 冻结约定（Task 60e9aaef-24cb-595a-bf22-9b7241049cd3）：
 * - 只读：以 path.resolve(__dirname, '../../../index.html') 从本目录上溯三级定位工作区根的 index.html；
 * - 仅使用 Node 内置模块 node:test、node:assert/strict、node:fs、node:path；
 * - 不导入任何产品模块、不 mock、不定义替代实现；
 * - 全程不执行任何 JavaScript、不使用 JSDOM 或浏览器、不启动服务；
 * - 判定口径：从 index.html 原始文本截取 head 区间（首个 <head 起至首个 </head> 止），
 *   解析该区间内的 meta 标签并按 name 为 application-name 过滤，
 *   断言命中恰为 1 条且该 meta 的 content 精确等于 DevDesk。
 *
 * 失败分类：index.html 缺失或不可读属于环境故障（不计为业务 Red）；
 * 命中数、取值、位置等断言失败属于业务 Red。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PAGE_PATH = path.resolve(__dirname, '../../../index.html');
const EXPECTED_NAME = 'application-name';
const EXPECTED_CONTENT = 'DevDesk';

function readPage() {
  assert.ok(fs.existsSync(PAGE_PATH),
    `环境故障：工作区缺少 index.html（${PAGE_PATH}），不计为业务 Red`);
  return fs.readFileSync(PAGE_PATH, 'utf8');
}

/** head 区间：首个 <head 起至首个 </head> 止。 */
function headRange(html) {
  const start = html.search(/<head\b/i);
  const end = html.search(/<\/head\s*>/i);
  assert.notEqual(start, -1, 'index.html 缺少 <head> 起始标签');
  assert.notEqual(end, -1, 'index.html 缺少 </head> 结束标签');
  assert.ok(end > start, 'index.html 的 </head> 出现在 <head> 之前');
  return {start, end};
}

/** HTML 注释区间（注释内的标记不算声明）。 */
function commentRanges(text) {
  const ranges = [];
  const pattern = /<!--[\s\S]*?-->/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

/** 解析标签属性为 Map（属性名小写，属性值原样保留）。 */
function attributesOf(rawAttributes) {
  const attributes = new Map();
  const pattern = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = pattern.exec(rawAttributes)) !== null) {
    const key = match[1].toLowerCase();
    if (attributes.has(key)) continue;
    let value = '';
    if (match[2] !== undefined) value = match[2];
    else if (match[3] !== undefined) value = match[3];
    else if (match[4] !== undefined) value = match[4];
    attributes.set(key, value);
  }
  return attributes;
}

/** 区间 [start, end) 内的 meta 标签（跳过注释中的标记），index 为整篇文档的绝对位置。 */
function metaTagsIn(text, start, end) {
  const region = text.slice(start, end);
  const comments = commentRanges(region);
  const tags = [];
  const pattern = /<meta\b([^>]*)>/gi;
  let match;
  while ((match = pattern.exec(region)) !== null) {
    const commented = comments.some(range => match.index >= range[0] && match.index < range[1]);
    if (commented) continue;
    tags.push({
      raw: match[0],
      attributes: attributesOf(match[1]),
      index: start + match.index
    });
  }
  return tags;
}

/** 区间内 name 精确为 application-name 的声明。 */
function declaredApplicationNameMetas(text, start, end) {
  return metaTagsIn(text, start, end)
    .filter(tag => tag.attributes.get('name') === EXPECTED_NAME);
}

/** 页面脚本源码（只做文本提取，不执行）。 */
function scriptSources(html) {
  const sources = [];
  const pattern = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = pattern.exec(html)) !== null) sources.push(match[1]);
  return sources;
}

function snippet(text) {
  const trimmed = text.trim();
  return trimmed.length > 600 ? `${trimmed.slice(0, 600)}…` : trimmed;
}

test('AC-1 head 区间内恰好一条 name 为 application-name 的 meta 声明', () => {
  const html = readPage();
  const head = headRange(html);
  const metas = declaredApplicationNameMetas(html, head.start, head.end);
  assert.equal(metas.length, 1,
    `head 区间内 name=application-name 的 meta 必须恰好 1 条，实际 ${metas.length} 条。head 区间原文：${snippet(html.slice(head.start, head.end))}`);
  assert.equal(metas[0].attributes.get('name'), EXPECTED_NAME,
    '该 meta 的 name 属性必须精确等于 application-name');
});

test('AC-1 该 meta 的 content 精确等于 DevDesk', () => {
  const html = readPage();
  const head = headRange(html);
  const metas = declaredApplicationNameMetas(html, head.start, head.end);
  assert.equal(metas.length, 1,
    'head 区间内必须存在且仅存在一条 name=application-name 的 meta，才能校验其 content');
  const content = metas[0].attributes.get('content');
  assert.equal(content, EXPECTED_CONTENT,
    `application-name meta 的 content 必须精确等于 "DevDesk"（区分大小写、无首尾空白），实际 ${JSON.stringify(content)}`);
});

test('AC-2 仅解析原始 HTML 文本即可取得 DevDesk，无需执行 JavaScript', () => {
  const html = readPage();
  const head = headRange(html);
  const metas = declaredApplicationNameMetas(html, head.start, head.end);
  assert.equal(metas.length, 1,
    '原始 HTML 文本中必须存在且仅存在一条 name=application-name 的 meta，才能验证无需执行脚本即可取得名称');

  const headText = html.slice(head.start, head.end);
  assert.ok(headText.includes(EXPECTED_NAME),
    '原始 head 文本中必须直接出现 application-name 字面量（纯文本扫描即可取得）');
  assert.ok(metas[0].raw.includes(EXPECTED_CONTENT),
    'application-name meta 标记自身必须直接包含品牌名称 DevDesk 字面量（纯文本扫描即可取得）');

  const firstScript = html.search(/<script\b/i);
  assert.ok(firstScript === -1 || metas[0].index < firstScript,
    'application-name meta 必须位于页面第一个 <script> 之前，解析原始 HTML 即可取得名称');

  for (const source of scriptSources(html)) {
    const injects = /<meta\b/i.test(source) && /application-name/i.test(source);
    assert.ok(!injects,
      '页面脚本源码不得在运行期注入 application-name meta 标记，名称必须由静态标记声明');
  }
});

test('AC-1 整份文档只声明一次 application-name，且声明必须位于 head 区间内', () => {
  const html = readPage();
  const head = headRange(html);
  const all = declaredApplicationNameMetas(html, 0, html.length);
  assert.equal(all.length, 1,
    `整份 index.html 中声明的 name=application-name meta 必须恰好 1 条，实际 ${all.length} 条：${JSON.stringify(all.map(tag => tag.raw))}`);
  assert.ok(all[0].index >= head.start && all[0].index < head.end,
    'application-name meta 必须位于 <head> 与 </head> 之间；落在 body 内或 </head> 之后不算声明');
});
