'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const test = require('node:test');

const pagePath = resolve(__dirname, '../../../index.html');
const expectedDescription = 'DevDesk 演示站点，包含欢迎页和截图历史。';

function readHeadDescriptions(html) {
  // Scan the explicit head used by this page, keeping quoted attributes intact.
  const tokens = /<!--[^]*?-->|<!doctype\s+html\s*>|<(\/?)([a-z][\w:-]*)(?=\s|\/?>)((?:"[^"]*"|'[^']*'|[^<>"'])*)>/gi;
  const headTextElements = new Set(['title', 'style', 'script', 'noscript', 'noframes']);
  const descriptions = [];
  let inHead = false;
  let templateDepth = 0;
  let token;
  while ((token = tokens.exec(html)) !== null) {
    const [, endTag, tag, attributes] = token;
    const name = tag?.toLowerCase();
    if (!name) continue;
    if (!inHead) {
      if (name === 'body') break;
      if (name === 'head' && !endTag) inHead = true;
      continue;
    }

    if (!endTag && headTextElements.has(name)) {
      const close = new RegExp(`</${name}\\s*>`, 'gi');
      close.lastIndex = tokens.lastIndex;
      if (!close.exec(html)) throw new Error(`无法解析首页 head，缺少 </${name}>`);
      tokens.lastIndex = close.lastIndex;
    } else if (name === 'template') {
      templateDepth += endTag ? -1 : 1;
    } else if (templateDepth === 0) {
      if (name === 'head' && endTag) return descriptions;
      if (name === 'body') break;
      if (name !== 'meta' || endTag) continue;

      const values = new Map();
      const attribute = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      for (const [, key, doubleQuoted, singleQuoted, unquoted] of attributes.matchAll(attribute)) {
        const normalizedKey = key.toLowerCase();
        if (!values.has(normalizedKey)) {
          values.set(normalizedKey, doubleQuoted ?? singleQuoted ?? unquoted ?? '');
        }
      }
      if (values.get('name')?.toLowerCase() === 'description') {
        descriptions.push(values.get('content'));
      }
    }
  }
  throw new Error('无法解析首页，找不到完整的 head 元素');
}

test('首页 head 恰好有一条内容精确匹配的描述元数据', () => {
  const descriptions = readHeadDescriptions(readFileSync(pagePath, 'utf8'));
  assert.equal(descriptions.length, 1, descriptions.length === 0
    ? '首页 head 缺少 name="description" 的 meta'
    : `首页 head 有 ${descriptions.length} 条描述 meta，应恰好有一条`);
  assert.notEqual(descriptions[0], undefined, '首页描述 meta 缺少 content 属性');
  assert.equal(descriptions[0], expectedDescription, '首页描述 meta 的 content 与验收文案不一致');
});
