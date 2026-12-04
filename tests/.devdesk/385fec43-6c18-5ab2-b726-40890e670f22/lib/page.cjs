'use strict';
// Independent acceptance helper for the chat-frontend Task (385fec43-6c18-5ab2-b726-40890e670f22).
// Zero-dependency minimal DOM + page harness modeled on test/page.cjs (no jsdom, no network):
// loads index.html, runs its inline scripts plus /public/*.js in a vm sandbox, and stubs fetch.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {randomUUID} = require('node:crypto');

// lib/ → task dir → .devdesk → tests → repository root
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const CSRF = 'independent-csrf-token';
// Planted in stub error responses so tests can prove raw upstream payloads never reach the DOM.
const SECRET_DECOY = 'sk-minimax-decoy-not-a-real-key';
const VOID_TAGS = new Set(['meta', 'img', 'br', 'hr', 'input', 'link', 'source']);

// One process-wide sink: an implementation bug must fail a test, not crash the run.
const unhandledRejections = [];
const listenerErrors = [];
process.on('unhandledRejection', error => unhandledRejections.push(error));

function classSet(value) { return new Set(String(value || '').split(/\s+/).filter(Boolean)); }

function matchesCompound(el, part) {
  const tokens = part.match(/\*|[a-zA-Z][\w:-]*|[.#][\w-]+|\[[^\]]+\]/g) || [];
  if (tokens.join('') !== part) return false;
  for (const token of tokens) {
    if (token === '*') continue;
    if (/^[a-zA-Z]/.test(token)) { if (el.tag !== token.toLowerCase()) return false; }
    else if (token[0] === '.') { if (!el._classes.has(token.slice(1))) return false; }
    else if (token[0] === '#') { if (el.id !== token.slice(1)) return false; }
    else {
      const m = /^\[(?:([^\]=]+)(?:="([^"]*)")?)\]$/.exec(token);
      if (!m) return false;
      if (m[2] === undefined) { if (!el.hasAttribute(m[1])) return false; }
      else if (el.getAttribute(m[1]) !== m[2]) return false;
    }
  }
  return true;
}

// Supports the subset the page and chat scripts use: descendant combinators of
// tag / #id / .class / [attr] / [attr="value"] compound parts.
function matchesSelector(el, selector) {
  if (!el || el.tag === '#document') return false;
  const parts = selector.trim().split(/\s+/);
  if (!matchesCompound(el, parts[parts.length - 1])) return false;
  let current = el.parent;
  for (let index = parts.length - 2; index >= 0; index--) {
    while (current && !matchesCompound(current, parts[index])) current = current.parent;
    if (!current || current.tag === '#document') return false;
    current = current.parent;
  }
  return true;
}

function querySelectorAll(root, selector) {
  const found = [];
  (function walk(node) {
    for (const child of node.children) {
      if (matchesSelector(child, selector)) found.push(child);
      walk(child);
    }
  })(root);
  return found;
}

function findById(root, id) {
  if (root.tag !== '#document' && root.attrs.id === id) return root;
  for (const child of root.children) {
    const found = findById(child, id);
    if (found) return found;
  }
  return null;
}

function parseAttrs(raw) {
  const attrs = {};
  const consumed = [];
  for (const m of raw.matchAll(/([\w-]+)(?:\s*=\s*("([^"]*)"|'([^']*)'))?/g)) {
    if (m[2] !== undefined) {
      attrs[m[1]] = m[3] !== undefined ? m[3] : m[4];
      consumed.push([m.index, m.index + m[0].length]);
    } else if (!consumed.some(([a, b]) => m.index > a && m.index < b) && !(m[1] in attrs)) {
      attrs[m[1]] = '';
    }
  }
  return attrs;
}

function makeElement(tag, attrs = {}) {
  const listeners = new Map();
  const el = {
    tag: tag.toLowerCase(), attrs: {...attrs}, parent: null, children: [], texts: [],
    style: {}, tabIndex: 0, _value: undefined, _disabled: null, _hidden: 'hidden' in attrs,
    _classes: classSet(attrs.class),
    getAttribute(key) { return key in this.attrs ? this.attrs[key] : null; },
    setAttribute(key, value) {
      this.attrs[key] = String(value);
      if (key === 'class') this._classes = classSet(value);
      if (key === 'hidden') this._hidden = true;
    },
    hasAttribute(key) { return key in this.attrs; },
    removeAttribute(key) { delete this.attrs[key]; if (key === 'hidden') this._hidden = false; },
    appendChild(node) {
      if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
      node.parent = this; this.children.push(node); return node;
    },
    append(...nodes) { for (const node of nodes) this.appendChild(node); },
    insertBefore(node, reference) {
      this.appendChild(node);
      const at = reference ? this.children.indexOf(reference) : -1;
      if (at >= 0) { this.children.splice(this.children.indexOf(node), 1); this.children.splice(at, 0, node); }
      return node;
    },
    remove() {
      if (!this.parent) return;
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.parent = null;
    },
    contains(node) {
      for (let current = node; current; current = current.parent) if (current === this) return true;
      return false;
    },
    isConnected() {
      for (let current = this; current; current = current.parent) if (current.tag === '#document') return true;
      return false;
    },
    closest(selector) {
      for (let current = this; current && current.tag !== '#document'; current = current.parent) {
        if (matchesSelector(current, selector)) return current;
      }
      return null;
    },
    querySelector(selector) { return querySelectorAll(this, selector)[0] || null; },
    querySelectorAll(selector) { return querySelectorAll(this, selector); },
    get firstElementChild() { return this.children[0] || null; },
    get lastElementChild() { return this.children[this.children.length - 1] || null; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) || []) {
        try { fn.call(this, event); } catch (error) { listenerErrors.push(error); }
      }
      return !event.defaultPrevented;
    },
    click() { if (this.disabled) return; this.dispatchEvent({type: 'click', preventDefault() {}}); },
    focus(_options = {}) { if (this.ownerDocument) this.ownerDocument.activeElement = this; },
    getBoundingClientRect() { return {left: 0, top: 0, width: 0, height: 0}; },
    get textContent() { return this.texts.join('') + this.children.map(child => child.textContent).join(''); },
    set textContent(value) {
      for (const child of this.children) child.parent = null;
      this.children = []; this.texts = [String(value)];
    },
    get className() { return this.attrs.class || ''; },
    set className(value) { this.attrs.class = String(value); this._classes = classSet(value); },
    get id() { return this.attrs.id || ''; },
    get hidden() { return this._hidden; },
    set hidden(value) { this._hidden = !!value; if (value) this.attrs.hidden = ''; else delete this.attrs.hidden; },
    get disabled() { return this._disabled !== null ? this._disabled : 'disabled' in this.attrs; },
    set disabled(value) { this._disabled = !!value; },
  };
  el.classList = {
    add(...names) { for (const name of names) el._classes.add(name); el.attrs.class = [...el._classes].join(' '); },
    remove(...names) { for (const name of names) el._classes.delete(name); el.attrs.class = [...el._classes].join(' '); },
    toggle(name, force) {
      const on = force === undefined ? !el._classes.has(name) : !!force;
      on ? el._classes.add(name) : el._classes.delete(name);
      el.attrs.class = [...el._classes].join(' ');
      return on;
    },
    contains(name) { return el._classes.has(name); },
  };
  if (el.tag === 'textarea' || el.tag === 'input') {
    Object.defineProperty(el, 'value', {
      get() {
        if (this._value !== undefined) return this._value;
        return this.tag === 'textarea' ? this.texts.join('') : (this.attrs.value || '');
      },
      set(v) { this._value = String(v); },
    });
  }
  return el;
}

function buildDom(source) {
  const root = makeElement('#document');
  let current = root;
  const tokens = /<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|<\/([a-zA-Z][\w:-]*)\s*>|([^<]+)/g;
  let match;
  while ((match = tokens.exec(source))) {
    const start = match.index; // match start, for the zero-progress guard
    const after = tokens.lastIndex; // first char after this token
    if (match[4] !== undefined) { current.texts.push(match[4]); continue; }
    if (match[3] !== undefined) {
      let node = current;
      while (node && node.tag !== match[3].toLowerCase()) node = node.parent;
      if (node && node.parent) current = node.parent;
      continue;
    }
    const tag = match[1].toLowerCase();
    const el = makeElement(tag, parseAttrs(match[2] || ''));
    el.parent = current;
    current.children.push(el);
    if (tag === 'script' || tag === 'style') {
      const end = source.toLowerCase().indexOf('</' + tag, after);
      el.texts.push(source.slice(after, end < 0 ? source.length : end));
      tokens.lastIndex = end < 0 ? source.length : end;
    } else if (!VOID_TAGS.has(tag) && !/\/\s*$/.test(match[2] || '')) {
      current = el;
    }
    if (tokens.lastIndex === start) tokens.lastIndex++; // never stall on <!doctype …> or comments
  }
  return root;
}

function makeDocument(root) {
  const document = {
    title: '',
    activeElement: null,
    get body() { return findById(root, 'body'); },
    get documentElement() { return root.children.find(child => child.tag === 'html') || null; },
    getElementById: id => findById(root, id),
    querySelector: selector => querySelectorAll(root, selector)[0] || null,
    querySelectorAll: selector => querySelectorAll(root, selector),
    createElement(tag) { const el = makeElement(tag, {}); el.ownerDocument = document; return el; },
  };
  (function assign(node) {
    node.ownerDocument = document;
    for (const child of node.children) assign(child);
  })(root);
  return document;
}

function loadScripts(context, source) {
  const errors = [];
  for (const script of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const src = /(?:^|\s)src\s*=\s*"([^"]+)"/.exec(script[1] || '');
    try {
      if (src) {
        const file = path.join(ROOT, src[1].replace(/^\//, ''));
        vm.runInContext(fs.readFileSync(file, 'utf8'), context, {filename: src[1], timeout: 2000});
      } else {
        vm.runInContext(script[2], context, {filename: 'index.html#inline', timeout: 2000});
      }
    } catch (error) { errors.push(error); }
  }
  return errors;
}

const jsonResponse = (body, status = 200) => ({
  ok: status < 400, status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const deferred = () => { let resolve; const promise = new Promise(r => resolve = r); return {promise, resolve}; };

// Loads the real index.html (optionally with the server-injected csrf meta) and runs
// its scripts: inline scripts first, then every <script src> in document order.
function openPage({runScripts = true, injectCsrfMeta = true} = {}) {
  let source = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  if (injectCsrfMeta) source = source.replace('</head>', `<meta name="csrf-token" content="${CSRF}">`);
  const root = buildDom(source);
  const document = makeDocument(root);
  const calls = [];
  const timers = new Set();
  const state = {
    // POST /api/chat behavior; tests replace this per scenario (deferred holds, error codes…).
    chat: () => jsonResponse({reply: '独立的聊天回复'}),
    session: () => jsonResponse({csrfToken: CSRF}),
  };
  async function fetchStub(url, options = {}) {
    const entry = {
      url: String(url), method: options.method || 'GET',
      headers: {...(options.headers || {})}, body: options.body, credentials: options.credentials,
    };
    calls.push(entry);
    if (entry.url === '/api/chat' && entry.method === 'POST') return await state.chat(entry);
    if (entry.url === '/api/session') return await state.session(entry);
    if (entry.url === '/api/screenshots') return jsonResponse({items: []});
    return jsonResponse({error: {code: 'NOT_FOUND'}}, 404);
  }
  const timers_clearTimeout = clearTimeout;
  const timers_setTimeout = (fn, ms, ...rest) => {
    const timer = setTimeout((...args) => { timers.delete(timer); return fn(...args); }, ms, ...rest);
    timers.add(timer);
    return timer;
  };
  const window = {
    scrollX: 0, scrollY: 0,
    scrollTo(position = {}) { if (position) { this.scrollX = position.left ?? this.scrollX; this.scrollY = position.top ?? this.scrollY; } },
    addEventListener() {},
    crypto: {randomUUID},
    Image: class { set src(value) { queueMicrotask(() => { if (this.onload) this.onload(); }); } },
    document,
  };
  window.window = window;
  const context = vm.createContext({
    window, document, console, fetch: fetchStub, Image: window.Image,
    setTimeout: timers_setTimeout, clearTimeout: timers_clearTimeout,
    setInterval: timers_setTimeout, clearInterval: timers_clearTimeout,
    AbortController, crypto: window.crypto, navigator: {language: 'zh-CN'},
    module: {exports: {}}, exports: {}, // platform-provisioned loadable stubs may be CommonJS
  });
  const harness = {
    window, document, calls, state,
    errors: [],
    $: id => document.getElementById(id),
    fire(el, type, props = {}) {
      const event = {type, ...props, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }};
      el.dispatchEvent(event);
      return event;
    },
    chatPanel() { return document.getElementById('chat-panel'); },
    chatTab() { return document.getElementById('chat-tab'); },
    chatStatus() { return this.chatPanel()?.querySelector('[role="status"]') || null; },
    chatInput() {
      const panel = this.chatPanel();
      if (!panel) return null;
      return panel.querySelector('textarea') ||
        panel.querySelectorAll('input').find(i => { const t = i.getAttribute('type'); return t === null || t === 'text'; }) || null;
    },
    chatSend() { return this.chatPanel()?.querySelector('button') || null; },
    chatMessages() { return querySelectorAll(root, '.chat-message'); },
    chatPosts() { return calls.filter(c => c.url === '/api/chat' && c.method === 'POST'); },
    serializeText() {
      const chunks = [];
      (function walk(node) {
        chunks.push(node.texts.join(''), Object.values(node.attrs).join(' '));
        for (const child of node.children) walk(child);
      })(root);
      return chunks.join('\n');
    },
    takeErrors() { return [...this.errors.splice(0), ...listenerErrors.splice(0), ...unhandledRejections.splice(0)]; },
    dispose() { for (const timer of timers) timers_clearTimeout(timer); timers.clear(); },
  };
  if (runScripts) harness.errors.push(...loadScripts(context, source));
  return harness;
}

// Business-delivery guards so a missing feature fails as a clear assertion, never as a crash.
function guardChatPrerequisites() {
  assert.ok(fs.existsSync(path.join(ROOT, 'public', 'chat.js')), '业务交付缺失：public/chat.js 尚未创建');
}
function assertChatPageHealthy(page) {
  assert.deepEqual(page.takeErrors(), [], '页面脚本装载与初始化不应抛错（含 chat.js）');
  assert.ok(page.chatTab(), '业务交付缺失：index.html 未包含 #chat-tab');
  assert.ok(page.chatPanel(), '业务交付缺失：index.html 未包含 #chat-panel');
}

async function settle(check, label = '预期状态') {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail(`在 1500ms 内未达到预期状态：${label}`);
}

async function turn(times = 6) {
  for (let i = 0; i < times; i++) await new Promise(resolve => setTimeout(resolve, 0));
}

module.exports = {openPage, jsonResponse, deferred, settle, turn, guardChatPrerequisites, assertChatPageHealthy, ROOT, CSRF, SECRET_DECOY};
