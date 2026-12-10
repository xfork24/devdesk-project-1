'use strict';
/**
 * 独立行为测试：「关于」tab 页补全「聊天」与「游戏」说明（Task about-tab-chat-game）。
 *
 * 范围：仅覆盖本 Task 新增/变更的可观察行为，即 #about-panel 内说明条目的
 * 完整性、标题与导航的一致性、双语切换与展开状态，以及聊天/游戏面板仍可从
 * 各自导航进入。
 *
 * 做法：读取仓库中真实的 index.html，用一个最小 DOM 替身（只实现页面脚本
 * 实际用到的 DOM 表面）按页面脚本顺序执行真实的内联脚本与 public/*.js，
 * 然后对真实渲染结果做黑盒断言。不改动任何业务代码，也不引入第三方依赖。
 *
 * 映射：AC-1 / AC-2 / AC-3 / AC-4 / AC-5（见任务验收条件）。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 仓库根目录（本文件位于 tests/.devdesk/<Task UUID>/ 下）。
const ROOT = path.resolve(__dirname, '..', '..', '..');

/* ------------------------------------------------------------------ *
 * 最小 DOM 替身：只实现 index.html / public/*.js 实际使用的 DOM 表面。
 * ------------------------------------------------------------------ */

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
  'meta', 'param', 'source', 'track', 'wbr'
]);
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title']);

function createEvent(type) {
  return {
    type,
    target: null,
    defaultPrevented: false,
    stopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
    stopImmediatePropagation() { this.stopped = true; }
  };
}

class TextNode {
  constructor(data) {
    this.nodeType = 3;
    this.data = String(data);
    this.parentElement = null;
  }
  get textContent() { return this.data; }
  set textContent(value) { this.data = String(value); }
}

class Element {
  constructor(tagName, ownerDocument) {
    this.nodeType = 1;
    this.localName = String(tagName).toLowerCase();
    this.tagName = this.localName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentElement = null;
    this.childNodes = [];
    this.style = {};
    this._attributes = new Map();
    this._listeners = new Map();
    this._value = undefined;
    this.tabIndex = 0;
  }

  /* --- 属性 --- */
  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attributes.has(key) ? this._attributes.get(key) : null;
  }
  setAttribute(name, value) {
    this._attributes.set(String(name).toLowerCase(), String(value));
  }
  hasAttribute(name) { return this._attributes.has(String(name).toLowerCase()); }
  removeAttribute(name) { this._attributes.delete(String(name).toLowerCase()); }
  get id() { return this.getAttribute('id') || ''; }
  set id(value) { this.setAttribute('id', value); }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.setAttribute('class', value); }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value) { if (value) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(value) { if (value) this.setAttribute('disabled', ''); else this.removeAttribute('disabled'); }
  get open() { return this.hasAttribute('open'); }
  set open(value) { if (value) this.setAttribute('open', ''); else this.removeAttribute('open'); }
  get value() {
    if (this.localName === 'option') return this.getAttribute('value') ?? this.textContent;
    if (this.localName === 'select') {
      const options = this.querySelectorAll('option');
      const selected = options.find(option => option.hasAttribute('selected')) || options[0];
      return selected ? selected.value : '';
    }
    return this._value !== undefined ? this._value : (this.getAttribute('value') || '');
  }
  set value(value) { this._value = String(value); }
  get options() { return this.localName === 'select' ? this.querySelectorAll('option') : []; }
  get classList() {
    const element = this;
    const read = () => (element.getAttribute('class') || '').split(/\s+/).filter(Boolean);
    const write = list => element.setAttribute('class', list.join(' '));
    return {
      contains: name => read().includes(name),
      add(name) { const list = read(); if (!list.includes(name)) { list.push(name); write(list); } },
      remove(name) { write(read().filter(item => item !== name)); },
      toggle(name, force) {
        const list = read();
        const has = list.includes(name);
        const want = force === undefined ? !has : Boolean(force);
        if (want && !has) { list.push(name); write(list); }
        else if (!want && has) write(list.filter(item => item !== name));
        return want;
      }
    };
  }

  /* --- 树结构 --- */
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get firstElementChild() { return this.children[0] || null; }
  get textContent() {
    let text = '';
    for (const child of this.childNodes) text += child.textContent;
    return text;
  }
  set textContent(value) {
    const text = new TextNode(value);
    text.parentElement = this;
    this.childNodes = [text];
  }
  appendChild(node) {
    if (node.parentElement) node.parentElement.removeChild(node);
    node.parentElement = this;
    this.childNodes.push(node);
    return node;
  }
  insertBefore(node, reference) {
    const index = reference ? this.childNodes.indexOf(reference) : -1;
    if (index < 0) return this.appendChild(node);
    if (node.parentElement) node.parentElement.removeChild(node);
    node.parentElement = this;
    this.childNodes.splice(index, 0, node);
    return node;
  }
  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) this.childNodes.splice(index, 1);
    node.parentElement = null;
    return node;
  }
  remove() { if (this.parentElement) this.parentElement.removeChild(this); }
  contains(node) {
    let current = node;
    while (current) {
      if (current === this) return true;
      current = current.parentElement;
    }
    return false;
  }
  get isConnected() {
    let current = this;
    while (current.parentElement) current = current.parentElement;
    return current === this.ownerDocument.root;
  }

  /* --- 选择器 --- */
  matches(selector) {
    return parseSelectorList(selector).some(spec => matchesSpec(this, spec));
  }
  closest(selector) {
    let current = this;
    while (current && current.nodeType === 1) {
      if (current.matches(selector)) return current;
      current = current.parentElement;
    }
    return null;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  querySelectorAll(selector) {
    const specs = parseSelectorList(selector);
    return collectElements(this).filter(element => specs.some(spec => matchesSpec(element, spec)));
  }

  /* --- 事件与焦点 --- */
  addEventListener(type, handler) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(handler);
  }
  removeEventListener(type, handler) {
    const list = this._listeners.get(type);
    if (!list) return;
    const index = list.indexOf(handler);
    if (index >= 0) list.splice(index, 1);
  }
  dispatchEvent(event) {
    event.target = this;
    const path = [];
    let current = this;
    while (current) {
      path.push(current);
      current = current.parentElement;
    }
    for (const node of path) {
      const listeners = node._listeners && node._listeners.get(event.type);
      if (listeners) for (const handler of [...listeners]) handler.call(node, event);
      if (event.stopped) return !event.defaultPrevented;
    }
    const document = this.ownerDocument;
    const documentListeners = document && document._listeners.get(event.type);
    if (documentListeners) for (const handler of [...documentListeners]) handler.call(document, event);
    return !event.defaultPrevented;
  }
  click() { this.dispatchEvent(createEvent('click')); }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  blur() {
    const document = this.ownerDocument;
    if (document && document.activeElement === this) document.activeElement = document.body;
  }
  getBoundingClientRect() {
    return {x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0};
  }
}

class Document {
  constructor() {
    this.nodeType = 9;
    this.root = new Element('#document', this);
    this.activeElement = null;
    this.title = '';
    this.hidden = false;
    this.cookie = '';
    this._listeners = new Map();
  }
  get documentElement() { return this.root.children.find(node => node.localName === 'html') || null; }
  get head() { return this.root.children.find(node => node.localName === 'head') || null; }
  get body() { return this.root.children.find(node => node.localName === 'body') || null; }
  createElement(tagName) { return new Element(tagName, this); }
  getElementById(id) {
    return collectElements(this.root).find(element => element.getAttribute('id') === id) || null;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector) {
    const specs = parseSelectorList(selector);
    return collectElements(this.root).filter(element => specs.some(spec => matchesSpec(element, spec)));
  }
  addEventListener(type, handler) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(handler);
  }
  removeEventListener(type, handler) {
    const list = this._listeners.get(type);
    if (!list) return;
    const index = list.indexOf(handler);
    if (index >= 0) list.splice(index, 1);
  }
  dispatchEvent(event) {
    event.target = event.target || this;
    const listeners = this._listeners.get(event.type);
    if (listeners) for (const handler of [...listeners]) handler.call(this, event);
    return !event.defaultPrevented;
  }
}

function collectElements(node, out = []) {
  for (const child of node.childNodes) {
    if (child.nodeType === 1) {
      out.push(child);
      collectElements(child, out);
    }
  }
  return out;
}

function parseSelectorList(selector) {
  return String(selector)
    .split(',')
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => {
      const spec = {tag: null, id: null, classes: [], attributes: []};
      const pattern = /(^[A-Za-z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([^\]]+)\]/g;
      let match;
      while ((match = pattern.exec(part))) {
        if (match[1]) spec.tag = match[1].toLowerCase();
        else if (match[2]) spec.id = match[2];
        else if (match[3]) spec.classes.push(match[3]);
        else {
          const body = match[4];
          const equals = body.indexOf('=');
          if (equals === -1) spec.attributes.push({name: body.trim(), value: null});
          else {
            let value = body.slice(equals + 1).trim();
            if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
              value = value.slice(1, -1);
            }
            spec.attributes.push({name: body.slice(0, equals).trim(), value});
          }
        }
      }
      return spec;
    });
}

function matchesSpec(element, spec) {
  if (spec.tag && element.localName !== spec.tag) return false;
  if (spec.id && element.getAttribute('id') !== spec.id) return false;
  for (const name of spec.classes) if (!element.classList.contains(name)) return false;
  for (const attribute of spec.attributes) {
    if (!element.hasAttribute(attribute.name)) return false;
    if (attribute.value !== null && element.getAttribute(attribute.name) !== attribute.value) return false;
  }
  return true;
}

/* ---------------------------- HTML 解析 ---------------------------- */

function findTagEnd(html, start) {
  let quote = null;
  for (let index = start + 1; index < html.length; index++) {
    const character = html[index];
    if (quote) {
      if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '>') return index;
  }
  return html.length;
}

function parseAttributes(text) {
  const attributes = [];
  const pattern = /([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g;
  let match;
  while ((match = pattern.exec(text))) {
    const value = match[2] !== undefined ? match[2]
      : match[3] !== undefined ? match[3]
        : match[4] !== undefined ? match[4] : '';
    attributes.push([match[1], value]);
  }
  return attributes;
}

function findClosingTag(html, name, from) {
  const needle = '</' + name;
  let index = html.indexOf(needle, from);
  while (index !== -1) {
    const next = html[index + needle.length];
    if (next === undefined || next === '>' || next === ' ' || next === '\t' || next === '\n') return index;
    index = html.indexOf(needle, index + 1);
  }
  return -1;
}

function parseHtml(html, document) {
  const root = document.root;
  let current = root;
  let index = 0;
  const pushText = text => {
    if (!text) return;
    const node = new TextNode(text);
    node.parentElement = current;
    current.childNodes.push(node);
  };
  while (index < html.length) {
    const open = html.indexOf('<', index);
    if (open === -1) { pushText(html.slice(index)); break; }
    if (open > index) pushText(html.slice(index, open));
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open);
      index = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith('<!', open)) {
      const end = html.indexOf('>', open);
      index = end === -1 ? html.length : end + 1;
      continue;
    }
    if (html.startsWith('</', open)) {
      const end = html.indexOf('>', open);
      const name = html.slice(open + 2, end === -1 ? html.length : end).trim().toLowerCase();
      let node = current;
      while (node && node !== root && node.localName !== name) node = node.parentElement;
      if (node && node !== root) current = node.parentElement;
      index = end === -1 ? html.length : end + 1;
      continue;
    }
    const end = findTagEnd(html, open);
    const tagText = html.slice(open + 1, end);
    const nameMatch = /^([A-Za-z][\w:-]*)/.exec(tagText);
    if (!nameMatch) { index = end + 1; continue; }
    const name = nameMatch[1].toLowerCase();
    const element = new Element(name, document);
    for (const [attribute, value] of parseAttributes(tagText.slice(nameMatch[1].length))) {
      element.setAttribute(attribute, value);
    }
    current.appendChild(element);
    index = end + 1;
    if (RAW_TEXT_TAGS.has(name)) {
      const close = findClosingTag(html, name, index);
      const raw = close === -1 ? html.slice(index) : html.slice(index, close);
      if (raw) {
        const text = new TextNode(raw);
        text.parentElement = element;
        element.childNodes.push(text);
      }
      if (close === -1) { index = html.length; continue; }
      const closeEnd = html.indexOf('>', close);
      index = closeEnd === -1 ? html.length : closeEnd + 1;
      continue;
    }
    if (VOID_TAGS.has(name)) continue;
    if (tagText.trimEnd().endsWith('/')) { current.removeChild(element); continue; }
    current = element;
  }
}

/* --------------------------- 页面加载 --------------------------- */

/**
 * 读取真实的 index.html 并按页面脚本顺序执行真实脚本，返回可断言的页面句柄。
 */
function loadPage() {
  const document = new Document();
  parseHtml(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), document);

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    AbortController,
    URL,
    crypto: {randomUUID: () => '00000000-0000-4000-8000-000000000000'},
    // 独立测试不联网：请求一律失败，脚本自身的错误处理负责收尾。
    fetch: () => Promise.reject(new Error('network disabled in independent test')),
    // IndexedDB 仅为占位：历史记录读取保持挂起，不产生未处理的 Promise 拒绝。
    indexedDB: {open: () => ({})},
    Image: class {
      constructor() { this.src = ''; }
    }
  };
  sandbox.window = sandbox;
  sandbox.document = document;
  vm.createContext(sandbox);

  for (const script of document.querySelectorAll('script')) {
    const source = script.getAttribute('src');
    const code = source
      ? fs.readFileSync(path.join(ROOT, source.replace(/^\//, '')), 'utf8')
      : script.textContent;
    vm.runInContext(code, sandbox, {filename: source || 'index.html#inline', timeout: 5000});
  }
  return {document, sandbox};
}

/* ---------------------------- 断言辅助 ---------------------------- */

function aboutEntries(document) {
  const panel = document.getElementById('about-panel');
  return panel ? panel.querySelectorAll('details[data-tab-id]') : [];
}

function aboutEntry(document, tabId) {
  return aboutEntries(document).find(entry => entry.getAttribute('data-tab-id') === tabId) || null;
}

function navigationTabIds(document) {
  const tablist = document.querySelector('[role="tablist"]');
  return tablist ? tablist.querySelectorAll('button[role="tab"]').map(button => button.getAttribute('id')) : [];
}

function entryTitle(entry) {
  const summary = entry.querySelector('summary');
  return summary ? summary.textContent.trim() : '';
}

function entryDescription(entry) {
  const paragraph = entry.querySelector('p');
  return paragraph ? paragraph.textContent.trim() : '';
}

/** 描述是否可见：自身及祖先都不能是 hidden，未展开的 details 内容不可见。 */
function isVisible(node) {
  let current = node;
  while (current && current.nodeType === 1) {
    if (current.hidden) return false;
    if (current.localName === 'details' && !current.open) return false;
    current = current.parentElement;
  }
  return true;
}

const CHINESE_TEXT = /[\u4e00-\u9fff]/;

/* ------------------------------ 用例 ------------------------------ */

test('AC-1 「关于」页展开聊天条目后标题与聊天导航一致、描述可见且非空', () => {
  const page = loadPage();
  page.document.getElementById('about-tab').click();
  const entry = aboutEntry(page.document, 'chat-tab');
  assert.ok(entry, '「关于」页缺少 data-tab-id="chat-tab" 的说明条目');

  entry.open = true;
  const navigation = page.document.getElementById('chat-tab');
  assert.equal(entryTitle(entry), navigation.textContent.trim(), '聊天说明标题与聊天导航不一致');
  assert.ok(entryTitle(entry).length > 0, '聊天说明标题为空');

  const description = entryDescription(entry);
  assert.ok(description.length > 0, '聊天说明描述为空');
  assert.notEqual(description, 'undefined', '聊天说明描述未被渲染');
  assert.ok(isVisible(entry.querySelector('p')), '展开后聊天说明描述不可见');
  assert.ok(CHINESE_TEXT.test(description), '中文界面下聊天说明描述不是中文文案');
});

test('AC-2 「关于」页展开游戏条目后标题与游戏导航一致、描述可见且非空', () => {
  const page = loadPage();
  page.document.getElementById('about-tab').click();
  const entry = aboutEntry(page.document, 'game-tab');
  assert.ok(entry, '「关于」页缺少 data-tab-id="game-tab" 的说明条目');

  entry.open = true;
  const navigation = page.document.getElementById('game-tab');
  assert.equal(entryTitle(entry), navigation.textContent.trim(), '游戏说明标题与游戏导航不一致');
  assert.ok(entryTitle(entry).length > 0, '游戏说明标题为空');

  const description = entryDescription(entry);
  assert.ok(description.length > 0, '游戏说明描述为空');
  assert.notEqual(description, 'undefined', '游戏说明描述未被渲染');
  assert.ok(isVisible(entry.querySelector('p')), '展开后游戏说明描述不可见');
  assert.ok(CHINESE_TEXT.test(description), '中文界面下游戏说明描述不是中文文案');
});

test('AC-3 说明条目按导航顺序覆盖除「关于」外的全部 Tab 且不重复', () => {
  const page = loadPage();
  const navigationIds = navigationTabIds(page.document);
  const expected = navigationIds.filter(id => id !== 'about-tab');
  const actual = aboutEntries(page.document).map(entry => entry.getAttribute('data-tab-id'));

  assert.deepEqual(actual, expected, '「关于」页说明条目与导航 Tab 集合或顺序不一致');
  assert.equal(new Set(actual).size, actual.length, '「关于」页存在重复说明条目');
  assert.ok(actual.includes('chat-tab') && actual.includes('game-tab'), '说明条目缺少聊天或游戏');
});

test('AC-4 四条说明复用既有 details/summary/p 层级', () => {
  const page = loadPage();
  const entries = aboutEntries(page.document);
  assert.equal(entries.length, 4, '说明条目数量不是四项');

  // 以既有条目的层级为基准，避免把复用要求写死成某一组标签名。
  const baseline = aboutEntry(page.document, 'welcome-tab');
  assert.ok(baseline, '既有欢迎说明条目缺失');
  const baselineShape = baseline.children.map(child => child.localName);
  assert.ok(baselineShape.length > 0, '既有欢迎说明条目没有子节点');

  for (const entry of entries) {
    const tabId = entry.getAttribute('data-tab-id');
    const children = entry.children.map(child => child.localName);
    assert.deepEqual(children, baselineShape,
      `${tabId} 说明条目没有复用既有说明条目的层级`);
    assert.equal(entry.querySelectorAll('summary').length, 1, `${tabId} 说明条目存在多个 summary`);
    assert.ok(entry.querySelectorAll('p').length >= 1, `${tabId} 说明条目缺少描述段落`);
  }
});

test('AC-4 中英文双向切换后四项标题立即与对应导航一致且描述随语言更新', () => {
  const page = loadPage();
  const toggle = page.document.getElementById('language-toggle');
  const tabIds = ['welcome-tab', 'screenshots-tab', 'chat-tab', 'game-tab'];
  const newTabIds = ['chat-tab', 'game-tab'];

  const assertTitlesMatchNavigation = language => {
    for (const tabId of tabIds) {
      const entry = aboutEntry(page.document, tabId);
      assert.ok(entry, `${language} 下缺少 ${tabId} 说明条目`);
      const navigation = page.document.getElementById(tabId);
      assert.equal(entryTitle(entry), navigation.textContent.trim(),
        `${language} 下 ${tabId} 说明标题与导航标题不一致`);
    }
  };
  const descriptions = () => Object.fromEntries(newTabIds.map(tabId =>
    [tabId, entryDescription(aboutEntry(page.document, tabId))]));

  // 前置：语言切换链路本身可用，既有条目会随语言重渲染。
  assert.equal(page.sandbox.welcomeTabs.language, 'zh', '初始语言不是中文');
  const welcome = aboutEntry(page.document, 'welcome-tab');
  assert.ok(welcome, '既有欢迎说明条目缺失');
  const welcomeChinese = entryTitle(welcome);
  assert.ok(welcomeChinese.length > 0, '既有欢迎说明标题为空');

  assertTitlesMatchNavigation('zh');
  const chinese = descriptions();

  toggle.click();
  assert.equal(page.sandbox.welcomeTabs.language, 'en', '语言切换未生效');
  assert.notEqual(entryTitle(welcome), welcomeChinese, '语言切换后既有说明标题未更新');
  assertTitlesMatchNavigation('en');
  const english = descriptions();
  for (const tabId of newTabIds) {
    assert.ok(english[tabId].length > 0, `英文下 ${tabId} 说明描述为空`);
    assert.ok(/[A-Za-z]/.test(english[tabId]), `英文下 ${tabId} 说明描述不是英文文案`);
    assert.notEqual(english[tabId], chinese[tabId], `切换到英文后 ${tabId} 说明描述没有更新`);
  }

  toggle.click();
  assert.equal(page.sandbox.welcomeTabs.language, 'zh', '语言切换未回到中文');
  assert.equal(entryTitle(welcome), welcomeChinese, '切回中文后既有说明标题未恢复');
  assertTitlesMatchNavigation('zh');
  for (const tabId of newTabIds) {
    assert.equal(descriptions()[tabId], chinese[tabId], `切回中文后 ${tabId} 说明描述与初始中文文案不一致`);
  }
});

test('AC-4 展开状态在语言切换与 Tab 切换后保留，刷新后全部收起', () => {
  const page = loadPage();
  const chat = aboutEntry(page.document, 'chat-tab');
  const game = aboutEntry(page.document, 'game-tab');
  assert.ok(chat && game, '「关于」页缺少聊天或游戏说明条目');

  chat.open = true;
  game.open = true;

  page.document.getElementById('language-toggle').click();
  assert.equal(aboutEntry(page.document, 'chat-tab').open, true, '语言切换后聊天条目被收起');
  assert.equal(aboutEntry(page.document, 'game-tab').open, true, '语言切换后游戏条目被收起');

  page.document.getElementById('game-tab').click();
  assert.equal(aboutEntry(page.document, 'chat-tab').open, true, '切换 Tab 后聊天条目被收起');
  assert.equal(aboutEntry(page.document, 'game-tab').open, true, '切换 Tab 后游戏条目被收起');

  const reloaded = loadPage();
  for (const entry of aboutEntries(reloaded.document)) {
    assert.equal(entry.open, false,
      `刷新后 ${entry.getAttribute('data-tab-id')} 说明条目仍处于展开状态`);
  }
});

test('AC-5 聊天与游戏仍可由各自导航进入并显示对应面板', () => {
  const page = loadPage();
  const chatTab = page.document.getElementById('chat-tab');
  const gameTab = page.document.getElementById('game-tab');

  chatTab.click();
  assert.equal(page.document.getElementById('chat-panel').hidden, false, '点击聊天导航未显示聊天面板');
  assert.equal(chatTab.getAttribute('aria-selected'), 'true', '聊天导航未进入选中状态');

  gameTab.click();
  assert.equal(page.document.getElementById('game-panel').hidden, false, '点击游戏导航未显示游戏面板');
  assert.equal(gameTab.getAttribute('aria-selected'), 'true', '游戏导航未进入选中状态');
  assert.equal(page.document.getElementById('chat-panel').hidden, true, '切换到游戏后聊天面板仍然显示');
});
