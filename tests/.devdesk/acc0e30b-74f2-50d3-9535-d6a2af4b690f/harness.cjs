'use strict';
// Minimal DOM + async IndexedDB test doubles used only by the independent
// chat-history-display assertions. Loads the real /work/public/chat.js inside
// a node:vm sandbox driven through the chat tab click and the send event.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');

class El {
  constructor(tag, id) {
    this.tagName = tag;
    this.id = id || '';
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.listeners = {};
    this.hidden = false;
    this.textContent = '';
    this.className = '';
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.tabIndex = 0;
  }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  insertBefore(c, ref) {
    const i = this.children.indexOf(ref);
    if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
    c.parentNode = this; return c;
  }
  querySelector(sel) {
    if (sel === '[role="status"]') {
      return this.children.find(c => c.getAttribute('role') === 'status') || null;
    }
    return null;
  }
  querySelectorAll(sel) {
    if (sel === '.history-bubble') return this.children.filter(c => c.className.includes('history-bubble'));
    return [];
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatch(type, event) {
    const base = { preventDefault() {}, target: this, ...(event || {}) };
    for (const fn of this.listeners[type] || []) fn(base);
  }
  focus() {}
  getBoundingClientRect() { return { top: 0, bottom: 0 }; }
}

// In-memory async IndexedDB double covering the operations chat.js performs:
// open/upgrade, readonly prev/next cursors on the by_seq index, getAll, add.
function makeIndexedDB(seedRecords) {
  const records = [...seedRecords].sort((a, b) => a.seq - b.seq);
  const db = {
    objectStoreNames: { contains: () => true },
    _records: records,
    _autoSeq: records.reduce((m, r) => Math.max(m, Number(r.seq) || 0), 0),
    createObjectStore() { return store(db); },
    transaction(_name, _mode) {
      const tx = { oncomplete: null, onerror: null, onabort: null, objectStore: () => store(db) };
      if (_mode === 'readwrite') setTimeout(() => { if (tx.oncomplete) tx.oncomplete({}); }, 0);
      return tx;
    }
  };
  const stats = { cursorOpens: 0 };
  function store(database) {
    return {
      createIndex() {},
      getAll() {
        const req = { result: null, onsuccess: null, onerror: null };
        queueMicrotask(() => { req.result = [...database._records]; if (req.onsuccess) req.onsuccess({ target: req }); });
        return req;
      },
      add(rec) {
        if (rec.seq == null) rec.seq = ++database._autoSeq;
        database._records.push(rec);
        return rec;
      },
      index() {
        return {
          openCursor(range, dir) {
            stats.cursorOpens += 1;
            const req = { result: null, onsuccess: null, onerror: null };
            const snapshot = database._records
              .filter(r => !range || (range.upper == null || r.seq < range.upper) && (range.lower == null || r.seq > range.lower))
              .sort((a, b) => dir === 'prev' ? b.seq - a.seq : a.seq - b.seq);
            let i = 0;
            const step = () => {
              if (i < snapshot.length) {
                req.result = { value: snapshot[i], continue: () => { i += 1; queueMicrotask(step); } };
              } else {
                req.result = null;
              }
              if (req.onsuccess) req.onsuccess({ target: req });
            };
            queueMicrotask(step);
            return req;
          }
        };
      }
    };
  }
  const api = {
    open(_name, _version) {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        if (req.onupgradeneeded) req.onupgradeneeded({ target: { result: db } });
        req.result = db;
        if (req.onsuccess) req.onsuccess({ target: req });
      });
      return req;
    },
    _db: db,
    _stats: stats
  };
  return api;
}

// Build the page environment and execute the real chat.js inside a vm sandbox.
// opts: {seed: [{seq, turnId, input, reply}], fetch: async fn}
function loadChatPage(opts = {}) {
  const app = { language: 'zh', closeGallery() {}, renderLanguage: null };
  const ids = {};
  const el = (id, attrs) => { const n = new El('div', id); for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v); ids[id] = n; return n; };
  el('welcome-tab', { 'aria-controls': 'welcome-panel' });
  el('welcome-panel', { 'aria-labelledby': 'welcome-tab' });
  el('screenshots-tab', { 'aria-controls': 'screenshots-panel' });
  el('screenshots-panel', { 'aria-labelledby': 'screenshots-tab' });
  const chatTab = el('chat-tab', { 'aria-controls': 'chat-panel' });
  const chatPanel = el('chat-panel', { 'aria-labelledby': 'chat-tab', hidden: '' });
  el('about-tab', { 'aria-controls': 'about-panel' });
  el('about-panel', { 'aria-labelledby': 'about-tab' });
  const chatStatus = new El('p', 'chat-status');
  chatStatus.setAttribute('role', 'status');
  chatStatus.setAttribute('aria-live', 'polite');
  chatPanel.appendChild(chatStatus);
  el('chat-messages', {});
  el('chat-input', {});
  el('chat-send', {});
  el('chat-heading', {});
  const meta = new El('meta', 'csrf-meta');
  meta.setAttribute('name', 'csrf-token');
  meta.setAttribute('content', 'test-csrf-token');

  const document = {
    getElementById: id => findById(id) || null,
    createElement: tag => new El(tag),
    querySelector: sel => sel === 'meta[name="csrf-token"]' ? meta : null
  };
  function findById(id, root) {
    const pool = [...Object.values(ids), chatPanel];
    for (const start of pool) {
      const found = search(start, id);
      if (found) return found;
    }
    return null;
  }
  function search(node, id) {
    if (node.id === id) return node;
    for (const child of node.children) {
      const found = search(child, id);
      if (found) return found;
    }
    return null;
  }
  const idb = makeIndexedDB(opts.seed || []);
  const sandbox = {
    window: { welcomeTabs: app },
    document,
    indexedDB: idb,
    IDBKeyRange: {
      upperBound: x => ({ upper: x }),
      lowerBound: x => ({ lower: x })
    },
    fetch: opts.fetch || (async () => ({ ok: true, json: async () => ({ reply: '模型回复' }) })),
    setTimeout, clearTimeout, queueMicrotask, AbortController, console
  };
  const source = fs.readFileSync(path.resolve(__dirname, '../../../public/chat.js'), 'utf8');
  vm.runInNewContext(source, sandbox, { filename: 'public/chat.js' });
  return {
    app, ids, chatTab, chatPanel, sandbox,
    idbRecords: idb._db._records,
    stats: idb._stats,
    historyStatus: () => findById('chat-history-status'),
    historyContainer: () => findById('chat-history')
  };
}

async function waitFor(fn, timeoutMs = 2000, what = 'condition') {
  const start = Date.now();
  for (;;) {
    if (fn()) return;
    if (Date.now() - start > timeoutMs) {
      throw new Error('timed out waiting for ' + what);
    }
    await new Promise(r => setTimeout(r, 5));
  }
}

// Open the chat tab exactly like a user click and wait for history load to settle.
async function openChatTab(page) {
  page.chatTab.dispatch('click');
  await waitFor(() => {
    const c = page.historyContainer();
    return c && c.getAttribute('aria-busy') === 'false';
  }, 2000, 'history load (aria-busy=false)');
}

function seedTurns(n) {
  const turns = [];
  for (let i = 1; i <= n; i += 1) {
    turns.push({ seq: i, turnId: 'seed-' + i, recordedAt: i, input: '历史输入' + i, reply: '历史回复' + i });
  }
  return turns;
}

const DELETED_TEXTS = ['暂无聊天历史', '无更多历史记录', 'No chat history yet', 'No more history'];

function assertNoDeletedText(node) {
  const whole = node.textContent + node.children.map(c => c.textContent).join('\n');
  for (const text of DELETED_TEXTS) {
    assert.ok(!whole.includes(text), 'deleted status text must not appear: ' + text);
  }
}

module.exports = { loadChatPage, openChatTab, waitFor, seedTurns, assertNoDeletedText, DELETED_TEXTS };
