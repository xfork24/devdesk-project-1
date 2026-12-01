'use strict';

const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../../..');
const html = readFileSync(path.join(root, 'index.html'), 'utf8');
const voidTags = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));

function decode(text) {
  const named = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, code) => {
    if (code.startsWith('#x')) return String.fromCodePoint(parseInt(code.slice(2), 16));
    if (code.startsWith('#')) return String.fromCodePoint(Number(code.slice(1)));
    return named[code];
  });
}

// The page uses ordinary tag, class, ID and attribute selectors.
function matchesCompound(node, selector, scope) {
  if (selector === ':scope') return node === scope;
  const tag = selector.match(/^(\*|[\w-]+)/)?.[0];
  if (tag && tag !== '*' && node.localName !== tag.toLowerCase()) return false;
  let rest = tag ? selector.slice(tag.length) : selector;
  while (rest) {
    const part = rest.match(/^(?:([.#])([\w-]+)|\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([\w-]+)))?\])/);
    if (!part) throw new Error('Unsupported selector in independent DOM: ' + selector);
    const [, prefix, token, attr, doubleQuoted, singleQuoted, unquoted] = part;
    const value = doubleQuoted ?? singleQuoted ?? unquoted;
    if (prefix === '.' && !node.classList.contains(token)) return false;
    if (prefix === '#' && node.id !== token) return false;
    if (attr && (value === undefined ? !node.hasAttribute(attr) : node.getAttribute(attr) !== value)) return false;
    rest = rest.slice(part[0].length);
  }
  return true;
}

function matchesSelector(node, selector, scope) {
  const parts = selector.trim().match(/(?:\[[^\]]*\]|[^\s>\[])+|>/g) || [];
  function match(current, index) {
    if (!current || !matchesCompound(current, parts[index], scope)) return false;
    if (index === 0) return true;
    if (parts[index - 1] === '>') return match(current.parentElement, index - 2);
    for (let parent = current.parentElement; parent; parent = parent.parentElement) {
      if (match(parent, index - 1)) return true;
    }
    return false;
  }
  return parts.length > 0 && match(node, parts.length - 1);
}

class Element {
  constructor(tag, document) {
    this.localName = tag;
    this.tagName = tag.toUpperCase();
    this.ownerDocument = document;
    this.parentElement = null;
    this.attributes = new Map();
    this.parts = [];
    this.style = {overflow: ''};
    this.dataset = {};
    this.listeners = new Map();
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      toggle: (name, force = !this.classList.contains(name)) => {
        const names = new Set(this.className.split(/\s+/).filter(Boolean));
        if (force) names.add(name);
        else names.delete(name);
        this.className = [...names].join(' ');
        return force;
      },
      add: (...names) => names.forEach(name => this.classList.toggle(name, true)),
      remove: (...names) => names.forEach(name => this.classList.toggle(name, false))
    };
  }

  setAttribute(key, value) {
    this.attributes.set(key, String(value));
    if (key.startsWith('data-')) {
      this.dataset[key.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = String(value);
    }
  }
  getAttribute(key) { return this.attributes.get(key) ?? null; }
  hasAttribute(key) { return this.attributes.has(key); }
  removeAttribute(key) { this.attributes.delete(key); }
  toggleAttribute(key, value = !this.hasAttribute(key)) {
    if (value) this.setAttribute(key, '');
    else this.removeAttribute(key);
    return value;
  }
  get id() { return this.getAttribute('id') || ''; }
  set id(value) { this.setAttribute('id', value); }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.setAttribute('class', value); }
  get lang() { return this.getAttribute('lang') || ''; }
  set lang(value) { this.setAttribute('lang', value); }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value) { this.toggleAttribute('hidden', Boolean(value)); }
  get open() { return this.hasAttribute('open'); }
  set open(value) { this.toggleAttribute('open', Boolean(value)); }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(value) { this.toggleAttribute('disabled', Boolean(value)); }
  get tabIndex() {
    if (this.hasAttribute('tabindex')) return Number(this.getAttribute('tabindex'));
    return ['button', 'summary', 'input'].includes(this.localName) ? 0 : -1;
  }
  set tabIndex(value) { this.setAttribute('tabindex', value); }
  get src() { return this.getAttribute('src') || ''; }
  set src(value) { this.setAttribute('src', value); }
  get content() { return this.getAttribute('content') || ''; }
  get textContent() { return this.parts.map(part => typeof part === 'string' ? part : part.textContent).join(''); }
  set textContent(value) { this.replaceChildren(String(value ?? '')); }
  get children() { return this.parts.filter(part => part instanceof Element); }
  get firstElementChild() { return this.children[0] ?? null; }
  get isConnected() { return this.ownerDocument.root.contains(this); }
  get clientHeight() { return this.getBoundingClientRect().height; }
  getBoundingClientRect() {
    return this.rect ?? {top: 0, left: 0, width: 220, height: 180};
  }

  insertBefore(node, reference) {
    if (node === reference) return node;
    if (node instanceof Element) {
      node.remove();
      node.parentElement = this;
    }
    if (reference == null) this.parts.push(node);
    else {
      const index = this.parts.indexOf(reference);
      if (index < 0) throw new Error('Reference node is outside the parent');
      this.parts.splice(index, 0, node);
    }
    return node;
  }
  append(...parts) { for (const part of parts) this.insertBefore(part, null); }
  appendChild(node) { return this.insertBefore(node, null); }
  remove() {
    if (!this.parentElement) return;
    const parts = this.parentElement.parts;
    parts.splice(parts.indexOf(this), 1);
    this.parentElement = null;
  }
  replaceChildren(...parts) {
    for (const child of this.children) child.remove();
    this.parts = [];
    this.append(...parts);
  }
  contains(node) {
    for (let current = node; current; current = current.parentElement) {
      if (current === this) return true;
    }
    return false;
  }
  *descendants() {
    for (const child of this.children) {
      yield child;
      yield* child.descendants();
    }
  }
  matches(selector) { return selector.split(',').some(part => matchesSelector(this, part, this)); }
  closest(selector) {
    for (let current = this; current; current = current.parentElement) {
      if (current.matches(selector)) return current;
    }
    return null;
  }
  querySelectorAll(selector) {
    return [...this.descendants()].filter(node => selector.split(',').some(part => matchesSelector(node, part, this)));
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  focus() {
    if (this.isConnected && !this.closest('[hidden]') && !this.disabled) this.ownerDocument.activeElement = this;
  }
}

function parsePage(document) {
  const stack = [document.root];
  const tokens = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>|<(\/?)([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'"<>])*)>|[^<]+|</gi;
  for (const [raw, rawTag, rawAttrs, rawText, closing, tag, attrs] of html.matchAll(tokens)) {
    const parent = stack.at(-1);
    const name = (rawTag || tag)?.toLowerCase();
    if (raw.startsWith('<!')) continue;
    if (!name) {
      parent.append(decode(raw));
      continue;
    }
    if (closing) {
      const index = stack.findLastIndex(node => node.localName === name);
      if (index > 0) stack.length = index;
      continue;
    }
    const node = document.createElement(name);
    for (const [, attr, doubleQuoted, singleQuoted, unquoted] of (rawAttrs ?? attrs)
      .matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      node.setAttribute(attr.toLowerCase(), decode(doubleQuoted ?? singleQuoted ?? unquoted ?? ''));
    }
    parent.append(node);
    if (rawTag) node.textContent = rawText;
    else if (!voidTags.has(name)) stack.push(node);
  }
}

function openPage() {
  const document = {
    createElement(tag) { return new Element(tag.toLowerCase(), this); },
    createTextNode(text) { return String(text); },
    getElementById(id) { return [...this.root.descendants()].find(node => node.id === id) ?? null; },
    querySelectorAll(selector) { return this.root.querySelectorAll(selector); },
    querySelector(selector) { return this.root.querySelector(selector); },
    addEventListener(type, listener) { this.root.addEventListener(type, listener); }
  };
  document.root = document.createElement('#document');
  parsePage(document);
  document.documentElement = document.querySelector('html');
  document.body = document.querySelector('body');
  document.activeElement = document.body;
  const requests = [];
  const pendingImages = [];
  const history = [];
  const scrollCalls = [];
  const window = {
    document,
    scrollX: 13,
    scrollY: 97,
    scrollTo({left, top}) {
      this.scrollX = left;
      this.scrollY = top;
      scrollCalls.push([left, top]);
    },
    addEventListener(type, listener) { document.addEventListener(type, listener); },
    getComputedStyle(node) { return node.style; }
  };
  class Image {
    constructor() { pendingImages.push(this); }
  }
  async function fetch(url, options) {
    const method = options?.method ?? 'GET';
    requests.push({url: String(url), method});
    if (method !== 'GET' || url !== '/api/screenshots') throw new Error('Unexpected fetch ' + method + ' ' + url);
    const reply = history.shift() ?? {items: []};
    if (reply instanceof Error) throw reply;
    return {ok: true, status: 200, async json() { return structuredClone(reply); }};
  }

  const context = vm.createContext({
    document, window, Image, fetch, AbortController, setTimeout, clearTimeout,
    getComputedStyle: window.getComputedStyle
  });
  function start() {
    for (const script of document.querySelectorAll('script')) {
      const src = script.getAttribute('src');
      const filename = src ? path.resolve(root, '.' + src) : path.join(root, 'index.html');
      vm.runInContext(src ? readFileSync(filename, 'utf8') : script.textContent, context, {filename, timeout: 1000});
    }
  }

  function dispatch(node, type, key) {
    let stopped = false;
    const event = {
      type, key, target: node, currentTarget: null, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { stopped = true; }
    };
    for (let current = node; current && !stopped; current = current.parentElement) {
      event.currentTarget = current;
      for (const listener of current.listeners.get(type) ?? []) listener.call(current, event);
    }
    return event.defaultPrevented;
  }

  // Emulate the native summary activation used for state assertions. The maintained HTTP
  // browser entry owns real keyboard synthesis, layout and focus-visible checks.
  function activate(node) {
    if (node.disabled || node.closest('[hidden]')) return;
    const summary = node.closest('summary');
    const details = summary?.parentElement;
    if (!dispatch(node, 'click') && details?.localName === 'details' && details.firstElementChild === summary) {
      details.open = !details.open;
    }
  }

  return {
    start, document, window, history, requests, pendingImages, scrollCalls,
    get: id => document.getElementById(id),
    activate,
    click(node) { node.focus(); activate(node); },
    key(node, key) {
      const prevented = dispatch(node, 'keydown', key);
      if (!prevented && document.activeElement === node && ['Enter', ' '].includes(key)
        && ['summary', 'button'].includes(node.localName)) activate(node);
      return prevented;
    },
    settle: () => new Promise(resolve => setImmediate(resolve))
  };
}

module.exports = {openPage};
