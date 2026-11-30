'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const pagePath = path.resolve(__dirname, '../../../index.html');
const expectedDescription = 'DevDesk 演示站点，包含欢迎页和截图历史。';

function readAttributes(source) {
  const attributes = new Map();
  const attribute = /\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu;
  for (const [, name, doubleQuoted, singleQuoted, unquoted] of source.matchAll(attribute)) {
    const key = name.toLowerCase();
    if (!attributes.has(key)) {
      attributes.set(key, doubleQuoted ?? singleQuoted ?? unquoted ?? '');
    }
  }
  return attributes;
}

function readHeadDescriptions(html) {
  // Tokenize the existing static page, keeping quoted attribute values intact.
  const token = /<!--[\s\S]*?(?:-->|$)|<(![a-z][\w-]*|\/?[a-z][\w:-]*)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^"'<>])*)>/giu;
  const descriptions = [];
  let inHead = false;

  for (let match = token.exec(html); match; match = token.exec(html)) {
    const tag = match[1]?.toLowerCase();
    if (tag === 'body') break;
    if (tag === 'head') {
      if (inHead) throw new Error('首页结构无效：出现重复的 <head> 起始标签');
      inHead = true;
    }
    if (tag === '/head' && inHead) return descriptions;

    if (tag === 'script' || tag === 'style' || tag === 'title') {
      const endTag = new RegExp(`</${tag}\\s*>`, 'giu');
      endTag.lastIndex = token.lastIndex;
      if (!endTag.exec(html)) throw new Error(`首页结构无效：缺少 </${tag}> 结束标签`);
      token.lastIndex = endTag.lastIndex;
    }
    if (inHead && tag === 'meta') {
      const attributes = readAttributes(match[2]);
      if (attributes.get('name')?.toLowerCase() === 'description') {
        descriptions.push(attributes.get('content'));
      }
    }
  }

  throw new Error('首页结构无效：无法识别完整的 <head>');
}

test('首页 head 包含唯一一条描述，且内容精确匹配', () => {
  const html = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(pagePath));
  const descriptions = readHeadDescriptions(html);

  assert.equal(descriptions.length, 1, 'AC-01: head 中必须恰有一个 description meta 元素');
  assert.equal(descriptions[0], expectedDescription, 'AC-02: description 的 content 必须精确匹配指定文本');
});
