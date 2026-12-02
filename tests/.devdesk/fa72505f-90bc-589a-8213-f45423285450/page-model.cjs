'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {randomUUID} = require('node:crypto');

const root = path.resolve(__dirname, '../../..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const voidTags = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));

function attributes(source) {
  return Object.fromEntries([...source.matchAll(/([^\s="'<>/`]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)]
    .map(([, name, double, single, bare]) => [name.toLowerCase(), double ?? single ?? bare ?? '']));
}

function parsePage() {
  const scripts = [];
  const document = {
    activeElement: null,
    createElement: tag => new Element(tag, document),
    getElementById: id => tree.querySelectorAll('[id]').find(node => node.id === id) ?? null,
    querySelectorAll: selector => tree.querySelectorAll(selector),
    querySelector: selector => tree.querySelector(selector)
  };
  const tree = document.createElement('#document');
  let current = tree;
  const tokens = /<!--[^]*?-->|<script\b([^>]*)>([^]*?)<\/script\s*>|<style\b[^>]*>[^]*?<\/style\s*>|<![^>]*>|<(\/?)([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+|<)/gi;
  for (const [token, scriptAttrs, code, closing, rawTag, attrs, content] of html.matchAll(tokens)) {
    if (code !== undefined) {
      scripts.push({code, src: attributes(scriptAttrs).src});
    } else if (content !== undefined) {
      current.append(content);
    } else if (rawTag) {
      const tag = rawTag.toLowerCase();
      if (closing) {
        let ancestor = current;
        while (ancestor && ancestor.localName !== tag) ancestor = ancestor.parentElement;
        if (!ancestor) throw new Error('Page model found an unmatched closing tag: ' + token);
        current = ancestor.parentElement;
      } else {
        const node = new Element(tag, document, attributes(attrs));
        current.append(node);
        if (!voidTags.has(tag)) current = node;
      }
    }
  }
  document.documentElement = document.querySelector('html');
  document.body = document.querySelector('body');
  document.activeElement = document.body;
  return {document, scripts};
}

function matches(node, selector) {
  const parts = selector.match(/^[a-z][\w-]*|[.#][\w-]+|\[[^\]]+\]|:not\([^()]+\)/gi);
  if (!parts || parts.join('') !== selector) throw new Error('Unsupported selector in page model: ' + selector);
  return parts.every(part => {
    if (part.startsWith(':not(')) return !matches(node, part.slice(5, -1));
    if (part.startsWith('#')) return node.id === part.slice(1);
    if (part.startsWith('.')) return node.classList.contains(part.slice(1));
    if (part.startsWith('[')) {
      const [name, value] = part.slice(1, -1).split('=');
      return value === undefined ? node.hasAttribute(name) : node.getAttribute(name) === value.replace(/^['"]|['"]$/g, '');
    }
    return node.localName === part.toLowerCase();
  });
}

class Element {
  constructor(tag, ownerDocument, attrs = {}) {
    this.localName = tag;
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = ownerDocument;
    this.parentElement = null;
    this.contents = [];
    this.style = {overflow: ''};
    this.listeners = new Map();
    this.attrs = attrs;
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      toggle: (name, force = !this.classList.contains(name)) => {
        const names = new Set(this.className.split(/\s+/).filter(Boolean));
        if (force) names.add(name);
        else names.delete(name);
        this.className = [...names].join(' ');
        return force;
      }
    };
    this.dataset = new Proxy({}, {
      get: (_, key) => this.getAttribute('data-' + key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase())) ?? undefined
    });
  }

  getAttribute(name) { return this.attrs[name] ?? null; }
  hasAttribute(name) { return Object.hasOwn(this.attrs, name); }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  removeAttribute(name) { delete this.attrs[name]; }
  toggleAttribute(name, force = !this.hasAttribute(name)) {
    if (force) this.setAttribute(name, '');
    else this.removeAttribute(name);
    return force;
  }

  get id() { return this.getAttribute('id') ?? ''; }
  get className() { return this.getAttribute('class') ?? ''; }
  set className(value) { this.setAttribute('class', value); }
  get src() { return this.getAttribute('src') ?? ''; }
  set src(value) { this.setAttribute('src', value); }
  get content() { return this.getAttribute('content') ?? ''; }
  get lang() { return this.getAttribute('lang') ?? ''; }
  set lang(value) { this.setAttribute('lang', value); }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(value) { this.toggleAttribute('hidden', Boolean(value)); }
  get open() { return this.hasAttribute('open'); }
  set open(value) { this.toggleAttribute('open', Boolean(value)); }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(value) { this.toggleAttribute('disabled', Boolean(value)); }
  get tabIndex() {
    return Number(this.getAttribute('tabindex') ?? (['button', 'summary', 'a'].includes(this.localName) ? 0 : -1));
  }
  set tabIndex(value) { this.setAttribute('tabindex', value); }

  get children() { return this.contents.filter(child => typeof child !== 'string'); }
  get firstElementChild() { return this.children[0] ?? null; }
  get isConnected() { return this.closest('html') !== null; }
  get textContent() { return this.contents.map(child => typeof child === 'string' ? child : child.textContent).join(''); }
  set textContent(value) {
    for (const child of this.children) child.parentElement = null;
    this.contents = [String(value)];
  }

  append(...children) { for (const child of children) this.insertBefore(child, null); }
  insertBefore(child, reference) {
    if (child === reference) return child;
    if (typeof child !== 'string') {
      child.remove();
      child.parentElement = this;
    }
    const index = reference === null ? this.contents.length : this.contents.indexOf(reference);
    this.contents.splice(index, 0, child);
    return child;
  }
  remove() {
    if (!this.parentElement) return;
    const siblings = this.parentElement.contents;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentElement = null;
  }
  contains(node) {
    for (let parent = node; parent; parent = parent.parentElement) if (parent === this) return true;
    return false;
  }

  querySelectorAll(selector) {
    const selectors = selector.split(',').map(group => group.trim().split(/\s+/));
    const result = [];
    const visit = node => {
      for (const child of node.children) {
        if (selectors.some(parts => matchesChain(child, parts, parts.length - 1))) result.push(child);
        visit(child);
      }
    };
    visit(this);
    return result;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  closest(selector) {
    for (let node = this; node; node = node.parentElement) if (matches(node, selector)) return node;
    return null;
  }

  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(callback);
  }
  dispatch(type, key) {
    const event = {type, key, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }};
    for (let node = this; node; node = node.parentElement) {
      event.currentTarget = node;
      for (const listener of node.listeners.get(type) ?? []) listener.call(node, event);
    }
    return event;
  }
  click() { if (!this.disabled) return this.dispatch('click'); }
  focus() { if (this.isConnected && !this.closest('[hidden]') && !this.disabled) this.ownerDocument.activeElement = this; }
  getBoundingClientRect() { return {top: 0, left: 0, width: 160, height: 90}; }
}

function matchesChain(node, parts, index) {
  if (!matches(node, parts[index])) return false;
  if (index === 0) return true;
  if (parts[index - 1] === '>') return Boolean(node.parentElement && matchesChain(node.parentElement, parts, index - 2));
  for (let ancestor = node.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (matchesChain(ancestor, parts, index - 1)) return true;
  }
  return false;
}

const captureId = '11111111-1111-4111-8111-111111111111';
const screenshot = {
  id: captureId,
  createdAt: '2026-11-21T01:00:00.000Z',
  width: 800,
  height: 600,
  url: '/api/screenshots/' + captureId + '/image'
};

const response = body => ({ok: true, status: 200, json: async () => body});

function start(page, options = {}) {
  const {document, scripts} = page;
  const calls = [];
  const pendingImages = [];
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({url, method});
    if (url === '/api/screenshots' && method === 'GET') {
      if (options.offline) throw new TypeError('backend offline');
      return response({items: [screenshot]});
    }
    if (url === '/api/session' && method === 'GET') return response({csrfToken: 'independent-test-session'});
    if (url === '/api/screenshots' && method === 'POST') return options.capture();
    throw new Error('Unexpected request: ' + method + ' ' + url);
  };
  class Image {
    constructor() { pendingImages.push(this); }
  }
  const window = {
    crypto: {randomUUID}, scrollX: 0, scrollY: 0,
    scrollTo({left, top}) { this.scrollX = left; this.scrollY = top; }
  };
  const globals = {document, window, Image, fetch, AbortController, setTimeout, clearTimeout};
  Object.assign(window, globals);
  const context = vm.createContext(globals);
  for (const {code, src} of scripts) {
    const filename = src ? path.resolve(root, '.' + new URL(src, 'http://localhost/').pathname) : path.join(root, 'index.html');
    vm.runInContext(src ? fs.readFileSync(filename, 'utf8') : code, context, {filename, timeout: 1000});
  }
  return {document, get: id => document.getElementById(id), calls, window, pendingImages};
}

module.exports = {parsePage, start, response, screenshot};
