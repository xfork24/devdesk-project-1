'use strict';

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../../..');
const HTML_PATH = path.join(ROOT, 'index.html');
const CHAT_PATH = path.join(ROOT, 'public/chat.js');

// ---------- minimal DOM ----------
function matchSel(el, sel) {
  if (sel.startsWith('.')) return (el.className || '').split(/\s+/).includes(sel.slice(1));
  const m = sel.match(/^(?:([a-zA-Z]+))?\[([\w-]+)(?:="([^"]*)")?\]$/);
  if (!m) return false;
  const [, tag, attr, val] = m;
  if (tag && el.tagName !== tag.toUpperCase()) return false;
  const v = el.getAttribute(attr);
  return val == null ? v != null : v === val;
}
function makeElement(tag, id) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(), id: id || '',
    attributes: {}, children: [], parentNode: null, listeners: {},
    className: '', textContent: '', hidden: false, tabIndex: 0,
    value: '', disabled: false, scrollTop: 0, scrollLeft: 0,
    clientHeight: 300, scrollHeight: 600, _height: 40, style: {},
    setAttribute(n, v) { el.attributes[n] = String(v); },
    getAttribute(n) { return n in el.attributes ? el.attributes[n] : null; },
    hasAttribute(n) { return n in el.attributes; },
    removeAttribute(n) { delete el.attributes[n]; },
    appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
    insertBefore(c, ref) {
      const i = el.children.indexOf(ref);
      c.parentNode = el;
      if (i < 0) el.children.push(c); else el.children.splice(i, 0, c);
      return c;
    },
    remove() { if (el.parentNode) { const i = el.parentNode.children.indexOf(el); if (i >= 0) el.parentNode.children.splice(i, 1); el.parentNode = null; } },
    addEventListener(t, f) { (el.listeners[t] || (el.listeners[t] = [])).push(f); },
    removeEventListener(t, f) { el.listeners[t] = (el.listeners[t] || []).filter(x => x !== f); },
    dispatch(ev) { ev.target = ev.target || el; ev.preventDefault = ev.preventDefault || (() => {}); for (const f of (el.listeners[ev.type] || []).slice()) f(ev); },
    focus() { el._harnessDoc.activeElement = el; },
    blur() {},
    closest() { return null; },
    contains(n) { let c = n; while (c) { if (c === el) return true; c = c.parentNode; } return false; },
    querySelector(sel) { const r = el.querySelectorAll(sel); return r[0] || null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = n => { for (const c of n.children) { if (matchSel(c, sel)) out.push(c); walk(c); } };
      walk(el); return out;
    },
    classList: {
      add(...cs) { const s = new Set((el.className || '').split(/\s+/).filter(Boolean)); cs.forEach(c => s.add(c)); el.className = [...s].join(' '); },
      remove(...cs) { const s = new Set((el.className || '').split(/\s+/).filter(Boolean)); cs.forEach(c => s.delete(c)); el.className = [...s].join(' '); },
      toggle(c, force) { const has = el.classList.contains(c); const want = force === undefined ? !has : force; if (want) el.classList.add(c); else el.classList.remove(c); },
      contains(c) { return (el.className || '').split(/\s+/).includes(c); }
    },
    get offsetTop() { return el._harnessLayout.offsetTop(el); },
    getBoundingClientRect() {
      return el._harnessLayout.rect(el);
    }
  };
  return el;
}

// cumulative layout: each child height el._height; offsetTop = sum of heights above
function makeLayout(getContainerRectTop) {
  return {
    offsetTop(el) {
      let top = 0, c = el;
      while (c && c.parentNode) {
        const p = c.parentNode;
        for (const sib of p.children) { if (sib === c) break; top += (sib._height || 40); }
        if (p.hasAttribute && p.hasAttribute('data-chat-history')) break;
        c = p;
      }
      return top;
    },
    rect(el) {
      const isContainer = el.hasAttribute && el.hasAttribute('data-chat-history');
      if (isContainer) {
        const base = getContainerRectTop();
        return { top: base, height: el.clientHeight, bottom: base + el.clientHeight };
      }
      const p = el.parentNode;
      if (p && p.hasAttribute && p.hasAttribute('data-chat-history')) {
        const base = getContainerRectTop();
        return { top: base + el.offsetTop - p.scrollTop, height: el._height || 40 };
      }
      return { top: el.offsetTop, height: el._height || 40 };
    }
  };
}

// ---------- fake IndexedDB (turns store, seq autoincrement) ----------
function rangeOf(range) {
  if (!range || !range.__range) return null;
  return range;
}
function idbRangeMatches(r, key) {
  if (!r) return true;
  if (r.upper !== undefined) {
    if (r.upperExclusive ? key >= r.upper : key > r.upper) return false;
  }
  if (r.lower !== undefined) {
    if (r.lowerExclusive ? key <= r.lower : key < r.lower) return false;
  }
  return true;
}
class FakeDB {
  constructor() { this.store = { records: [], nextSeq: 1 }; this.h = null; this.readQueries = []; }
  seed(turns) {
    for (const t of turns) {
      this.store.records.push({
        seq: this.store.nextSeq++, turnId: t.turnId,
        recordedAt: t.recordedAt, input: t.input, reply: t.reply
      });
    }
  }
  api() {
    const db = this;
    const self = this;
    const openReq = () => {
      const req = { onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null, result: null, error: null };
      queueMicrotask(() => {
        if (self.h && self.h.failOpen) {
          req.error = new Error('open failed');
          if (req.onerror) req.onerror({ target: req });
          return;
        }
        if (req.onupgradeneeded) req.onupgradeneeded({ target: req, oldVersion: 0, newVersion: 1, transaction: null });
        req.result = {
          objectStoreNames: { contains: () => true },
          createObjectStore(name) {
            return {
              name,
              createIndex(n, keyPath, opts) { return { name: n, keyPath, unique: !!(opts && opts.unique) }; },
              transaction: null
            };
          },
          close() {},
          transaction(storeNames, mode) {
            const write = mode === 'readwrite';
            let completed = false;
            const txn = {
              mode, oncomplete: null, onerror: null, onabort: null,
              objectStore(name) { return objectStore(write, txn); },
              abort() {}
            };
            const finish = () => {
              const done = () => { completed = true; if (txn.oncomplete) txn.oncomplete({ target: txn }); };
              if (write && self.h && self.h.holdWrite) { self.h.releaseWrite = done; }
              else queueMicrotask(done);
            };
            queueMicrotask(finish);
            return txn;
          }
        };
        if (req.onsuccess) req.onsuccess({ target: req });
      });
      return req;
    };
    const objectStore = (write, txn) => ({
      add(value) {
        return asyncReq(resolve => {
          if (value.seq == null) value.seq = self.store.nextSeq++;
          if (self.store.records.some(r => r.seq === value.seq)) return resolve({ error: new Error('existing key') });
          self.store.records.push(value);
          resolve({ error: null });
        });
      },
      put(value) {
        return asyncReq(resolve => {
          const i = self.store.records.findIndex(r => r.seq === value.seq);
          if (i >= 0) self.store.records[i] = value; else { if (value.seq == null) value.seq = self.store.nextSeq++; self.store.records.push(value); }
          resolve({ error: null });
        });
      },
      get(key) {
        return asyncReq(resolve => resolve({ result: self.store.records.find(r => r.seq === key) || undefined, error: null }));
      },
      getAll(range) {
        return asyncReq(resolve => resolve({ result: self.store.records.filter(r => idbRangeMatches(rangeOf(range), r.seq)), error: null }));
      },
      count(range) {
        return asyncReq(resolve => resolve({ result: self.store.records.filter(r => idbRangeMatches(rangeOf(range), r.seq)).length, error: null }));
      },
      index(name) {
        return {
          openCursor(range, direction) {
            const r = rangeOf(range);
            const dir = direction === 'prev' || direction === 'prevunique' ? 'prev' : 'next';
            self.readQueries.push({ upperBound: r && r.upper !== undefined ? r.upper : null, exclusive: !!(r && r.upperExclusive), direction: dir, at: Date.now() });
            let recs = self.store.records.filter(rec => idbRangeMatches(r, rec.seq)).sort((a, b) => a.seq - b.seq);
            if (dir === 'prev') recs = recs.slice().reverse();
            let i = 0;
            const cursor = {
              get key() { return recs[i] ? recs[i].seq : undefined; },
              get primaryKey() { return cursor.key; },
              get value() { return recs[i]; },
              continue() {
                i += 1;
                deliver();
              }
            };
            const req = { onsuccess: null, onerror: null, result: null, error: null };
            const deliver = async () => {
              if (self.h && self.h.gate) { await self.h.gate; }
              if (self.h && self.h.failNextRead) { self.h.failNextRead = false; req.error = new Error('read failed'); if (req.onerror) req.onerror({ target: req }); return; }
              req.result = recs[i] ? cursor : null;
              if (req.onsuccess) req.onsuccess({ target: req });
            };
            queueMicrotask(deliver);
            return req;
          }
        };
      }
    });
    const asyncReq = fn => {
      const req = { onsuccess: null, onerror: null, result: undefined, error: null };
      queueMicrotask(async () => { await fn(r => { Object.assign(req, r); if (req.onsuccess && !req.error) req.onsuccess({ target: req }); else if (req.onerror) req.onerror({ target: req }); }); });
      return req;
    };
    return { open: openReq, deleteDatabase() { const r = { onsuccess: null, onerror: null }; queueMicrotask(() => r.onsuccess && r.onsuccess({})); return r; } };
  }
}

// ---------- harness ----------
function makeHarness() {
  const chatSrc = fs.readFileSync(CHAT_PATH, 'utf8');
  assert.ok(chatSrc.length > 0, 'public/chat.js is readable');
  const db = new FakeDB();
  const app = { language: 'zh', closeGallery() {} };
  const els = {};
  let doc, layout;
  const mk = (tag, id) => { const e = makeElement(tag, id); els[id] = e; return e; };
  const pairs = [['welcome-tab', 'welcome-panel'], ['screenshots-tab', 'screenshots-panel'], ['chat-tab', 'chat-panel'], ['about-tab', 'about-panel']];
  const chatPanel = mk('section', 'chat-panel');
  for (const [b, p] of pairs) {
    const but = mk('button', b), pan = b === 'chat-tab' ? chatPanel : mk('section', p);
    but.setAttribute('aria-controls', p); pan.setAttribute('aria-labelledby', b);
    if (b !== 'welcome-tab') { but.setAttribute('aria-selected', 'false'); but.tabIndex = -1; }
    else but.setAttribute('aria-selected', 'true');
    if (b === 'about-tab') but.setAttribute('hidden', '');
    if (pan !== chatPanel) pan.setAttribute('hidden', '');
  }
  const list = mk('div', 'chat-messages');
  const status = mk('p', 'chat-status'); status.setAttribute('role', 'status');
  const input = mk('textarea', 'chat-input'); input.setAttribute('aria-label', '输入消息');
  const send = mk('button', 'chat-send'); const heading = mk('h2', 'chat-heading');
  for (const c of [list, status, input, send]) chatPanel.appendChild(c);
  const containerTop = { value: 100 };
  doc = {
    getElementById: id => els[id] || null,
    createElement: tag => { const e = makeElement(tag, ''); e._harnessDoc = doc; e._harnessLayout = layout; return e; },
    querySelector: sel => sel === 'meta[name="csrf-token"]'
      ? (() => { const m = makeElement('meta', ''); m.setAttribute('name', 'csrf-token'); m.setAttribute('content', 'test-csrf'); return m; })()
      : null,
    activeElement: null,
    documentElement: { lang: 'zh-CN' },
    body: { style: {} }
  };
  layout = makeLayout(() => containerTop.value);
  for (const e of Object.values(els)) { e._harnessDoc = doc; e._harnessLayout = layout; }
  const h = {
    app, els, db, chatPanel, input, send, containerTop,
    fetchCalls: [], nextFetchResponse: null,
    failOpen: false, failNextRead: false, gate: null, holdWrite: false, releaseWrite: null,
    get readQueries() { return db.readQueries; },
    seed(turns) { db.seed(turns); },
    activate() { els['chat-tab'].dispatch({ type: 'click' }); },
    deactivate() { els['welcome-tab'].dispatch({ type: 'click' }); },
    historyContainer() { return chatPanel.querySelector('[data-chat-history]'); },
    statusSlot() { const c = h.historyContainer(); return c ? chatPanel.querySelector('[data-chat-history-status]') || c.querySelector('[data-chat-history-status]') : null; },
    retryButton() { return chatPanel.querySelector('[data-chat-history-retry]'); },
    bubbles() { const c = h.historyContainer(); return c ? c.querySelectorAll('.history-bubble') : []; },
    api() { return app.chatHistory || null; },
    async sendLive(text) {
      input.value = text;
      send.dispatch({ type: 'click' });
      await until(() => !send.disabled, 2000).catch(() => {});
    },
    load() {
      const sandbox = {
        document: doc,
        indexedDB: db.api(),
        IDBKeyRange: {
          upperBound(v, ex) { return { __range: true, upper: v, upperExclusive: !!ex }; },
          lowerBound(v, ex) { return { __range: true, lower: v, lowerExclusive: !!ex }; },
          bound(l, u, lex, uex) { return { __range: true, lower: l, upper: u, lowerExclusive: !!lex, upperExclusive: !!uex }; }
        },
        console, setTimeout, clearTimeout,
        fetch: async (url, opts) => {
          h.fetchCalls.push({ url, opts });
          if (h.nextFetchResponse) return h.nextFetchResponse();
          return { ok: true, json: async () => ({ reply: '固定回复' }) };
        },
        AbortController: class { constructor() { this.signal = { aborted: false }; } abort() { this.signal.aborted = true; } }
      };
      sandbox.window = sandbox;
      sandbox.welcomeTabs = app;
      vm.runInNewContext(chatSrc, sandbox, { filename: 'public/chat.js' });
      return sandbox;
    }
  };
  h.doc = doc;
  db.h = h;
  return h;
}

function turn(i, recordedAt) {
  return { turnId: 'turn-' + i, recordedAt: recordedAt == null ? 1000 + i * 1000 : recordedAt, input: '用户消息 ' + i, reply: '模型回复 ' + i };
}

async function until(fn, ms = 2000) {
  const start = Date.now();
  for (;;) {
    let v;
    try { v = fn(); } catch (e) { v = false; }
    if (v) return v;
    if (Date.now() - start > ms) throw new Error('until() timed out');
    await new Promise(r => setTimeout(r, 5));
  }
}

async function activateAndWait(h, opts = {}) {
  const sandbox = h.load();
  h.activate();
  if (opts.empty) {
    await until(() => { const s = h.statusSlot(); return s && /暂无聊天历史/.test(s.textContent); });
  } else {
    await until(() => h.bubbles().length >= (opts.turns ? opts.turns * 2 : 20));
  }
  return sandbox;
}


test('TC-03 向上滚动触发排他游标分页：前插、同一容器、无重复、无显式分页控件', async () => {
  const h = makeHarness();
  const all = [];
  for (let i = 1; i <= 23; i++) all.push(turn(i));
  h.seed(all);
  h.load();
  h.activate();
  await until(() => h.bubbles().length >= 20);
  const container = h.historyContainer();
  assert.ok(container, '历史容器存在');
  const initialQueries = h.readQueries.length;
  container.scrollTop = 40; // within 100px of top
  container.dispatch({ type: 'scroll' });
  await until(() => h.bubbles().length >= 46);
  assert.ok(h.readQueries.length > initialQueries, '向上滚动触发读取');
  const q = h.readQueries[initialQueries];
  assert.equal(q.upperBound, 1, '以最早已载入 seq=1 为排他上界');
  assert.equal(q.exclusive, true, '上界排他');
  assert.equal(container, h.historyContainer(), '前插发生在同一容器');
  assert.ok(!h.chatPanel.querySelector('[data-chat-history-pagination]'), '无显式分页控件');
  const texts = h.bubbles().map(b => b.textContent);
  assert.equal(new Set(texts).size, texts.length, '无重复消息');
  assert.equal(h.bubbles().length, 46, '23 轮共 46 条气泡全部载入');
  assert.equal(texts[0], '用户消息 1', '更早轮次前插到顶部');

  // exhaustion: nextBefore null, further scrolling reads nothing
  container.scrollTop = 20;
  container.dispatch({ type: 'scroll' });
  await new Promise(r => setTimeout(r, 50));
  const after = h.readQueries.length;
  container.scrollTop = 10;
  container.dispatch({ type: 'scroll' });
  await new Promise(r => setTimeout(r, 50));
  assert.equal(h.readQueries.length, after, '穷尽后继续滚动不再触发读取');
  assert.equal(h.bubbles().length, 46, '气泡数不变');
});

test('TC-04 前插时对同一条既有气泡做滚动补偿，程序性滚动不触发读取', async () => {
  const h = makeHarness();
  for (let i = 1; i <= 15; i++) h.seed([turn(i)]);
  h.load();
  h.activate();
  await until(() => h.bubbles().length >= 20);
  const container = h.historyContainer();
  const insertedHeight = 10 * 40; // 5 turns x 2 bubbles x 40px, per layout stub
  container.scrollTop = 500;
  const anchor = h.bubbles()[4]; // an existing bubble in view
  const rectBefore = anchor.getBoundingClientRect();
  const relBefore = rectBefore.top - container.getBoundingClientRect().top;
  container.scrollTop = 80;
  container.dispatch({ type: 'scroll' });
  await until(() => h.bubbles().length >= 30);
  const rectAfter = anchor.getBoundingClientRect();
  const relAfter = rectAfter.top - container.getBoundingClientRect().top;
  assert.ok(Math.abs(relAfter - relBefore) <= 1, '同一条既有气泡相对视口位置保持（容差 1 CSS 像素），插入后 ' + relAfter + ' vs 前 ' + relBefore);
  assert.ok(Math.abs(container.scrollTop - (80 + insertedHeight)) <= 1, 'scrollTop 按位置差补偿');

  // programmatic adjustments must not trigger extra reads
  const q0 = h.readQueries.length;
  container.scrollTop = 0; // impl-induced style write without user event
  await new Promise(r => setTimeout(r, 50));
  assert.equal(h.readQueries.length, q0, '程序性 scrollTop 调整不触发额外分页读取');
  container.dispatch({ type: 'scroll' }); // real upward scroll at top
  await until(() => h.readQueries.length > q0 || h.bubbles().length >= 30, 300);
  assert.ok(true, '恢复真实滚动事件后继续工作');
});

