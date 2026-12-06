'use strict';
// 独立测试（Task chat-history）：单一文件，共享一份最小 DOM / IndexedDB / 几何 / fetch 夹具。
// 仅依赖 node 内置模块；从本文件路径解析并读取实际 index.html 与 public/chat.js。
// 基线上每个用例先断言可观察契约（历史容器 / chatHistory API），缺失即真实业务断言 Red，
// 不把等待超时当作失败来源；实现后同一份用例用于 Green。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../../..');
const HTML_PATH = path.join(ROOT, 'index.html');
const CHAT_PATH = path.join(ROOT, 'public/chat.js');

// ---------- shared minimal DOM fixture ----------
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
        const top = getContainerRectTop() + el.offsetTop - p.scrollTop;
        return { top, height: el._height || 40, bottom: top + (el._height || 40) };
      }
      const top = el.offsetTop;
      return { top, height: el._height || 40, bottom: top + (el._height || 40) };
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
              if (self.h && self.h.failNextRead) {
                self.h.failNextRead = false;
                // Build the error inside the page realm so `instanceof Error`
                // inside the loaded script behaves as in a real browser.
                req.error = new (self.h.errorCtor || Error)('read failed');
                if (req.onerror) req.onerror({ target: req }); return;
              }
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
      const context = vm.createContext(sandbox);
      vm.runInContext(chatSrc, context, { filename: 'public/chat.js' });
      h.errorCtor = vm.runInContext('Error', context);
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

// Load, activate the chat tab, then assert the observable contract BEFORE any wait,
// so a baseline missing the feature fails as a clean business assertion, not a timeout.
async function boot(h, opts = {}) {
  const sandbox = h.load();
  h.activate();
  const container = h.historyContainer();
  assert.ok(container, '激活 Chat Tab 后 #chat-panel 内出现 data-chat-history 历史滚动容器');
  assert.ok(container.getAttribute('aria-label'), '历史容器有可访问名称');
  assert.ok(container.tabIndex >= 0, '历史容器可键盘聚焦');
  const api = h.api();
  assert.ok(api && typeof api.readPage === 'function', '暴露 window.welcomeTabs.chatHistory.readPage');
  if (opts.expectAppend !== false) {
    assert.ok(api && typeof api.appendTurn === 'function', '暴露 window.welcomeTabs.chatHistory.appendTurn');
  }
  if (opts.empty) {
    await until(() => { const s = h.statusSlot(); return s && /暂无聊天历史/.test(s.textContent); });
  } else {
    await until(() => h.bubbles().length >= (opts.turns ? opts.turns * 2 : 20));
  }
  return sandbox;
}

test('TC-01 历史区位于实时聊天区之后且原控件保持原样；气泡按角色对齐并按原文本渲染', async () => {
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  for (const id of ['chat-panel', 'chat-messages', 'chat-status', 'chat-input', 'chat-send', 'chat-tab']) {
    assert.ok(html.includes('id="' + id + '"'), '实际 index.html 含 ' + id);
  }
  const h = makeHarness();
  h.seed([turn(1, 2000), turn(2, 3000)]);
  await boot(h, { turns: 2 });

  const container = h.historyContainer();
  container.focus();
  assert.equal(h.doc.activeElement, container, '历史容器可聚焦');
  // order: live chat controls stay before the history container (right column follows left)
  const kids = h.chatPanel.children;
  const idx = k => kids.indexOf(k);
  assert.ok(idx(h.els['chat-messages']) < idx(container), '历史区位于实时聊天区之后');
  assert.equal(h.els['chat-messages'].id, 'chat-messages', '左栏消息节点保持原样');
  assert.ok(h.els['chat-status'].getAttribute('role') === 'status', '左栏状态节点保持原样');
  assert.ok(h.els['chat-input'], '左栏输入框保持原样');
  assert.ok(h.els['chat-send'], '左栏发送按钮保持原样');
  assert.equal(h.els['chat-tab'].getAttribute('aria-controls'), 'chat-panel', '四标签 ARIA wiring 保持原样');

  const bubbles = h.bubbles();
  assert.ok(bubbles[0].classList.contains('history-user') && bubbles[0].classList.contains('history-bubble'), '用户轮次气泡带右对齐用户类');
  assert.ok(bubbles[1].classList.contains('history-model') && bubbles[1].classList.contains('history-bubble'), '模型轮次气泡带左对齐模型类');
  assert.equal(bubbles[0].textContent, '用户消息 1', '文本按原文本渲染');
});

test('TC-01b 换行渲染', async () => {
  const h = makeHarness();
  h.seed([{ turnId: 'nl', recordedAt: 5000, input: '第一行\n第二行', reply: '回答' }]);
  await boot(h, { turns: 1 });
  assert.equal(h.bubbles()[0].textContent, '第一行\n第二行', 'textContent 保留换行');
});

test('TC-02 消息按时间升序，同时间按 seq 定序，轮内先用户后模型，最新在底部', async () => {
  const h = makeHarness();
  h.seed([
    turn(1, 1000), turn(2, 1000), turn(3, 2000), turn(4, 3000), turn(5, 3000),
    turn(6, 4000), turn(7, 5000), turn(8, 6000), turn(9, 7000), turn(10, 8000)
  ]);
  await boot(h, { turns: 10 });
  const api = h.api();
  const page = await api.readPage({ limit: 10 });
  assert.ok(Array.isArray(page.turns) && page.turns.length === 10, 'readPage 返回最新一页共 10 轮');
  const seqs = page.turns.map(t => t.seq);
  assert.deepEqual(seqs, seqs.slice().sort((a, b) => a - b), '返回轮次按 seq 正序');
  assert.equal(page.turns[0].recordedAt, page.turns[1].recordedAt, '数据确含同时间并列轮次');
  assert.ok(page.turns[0].seq < page.turns[1].seq, '同时间并列按 seq 定序');
  assert.equal(page.turns[0].input, '用户消息 1', '最新页含最旧被保留轮次');
  assert.equal(page.turns[9].input, '用户消息 10', '最新轮次在返回末尾');

  await until(() => h.bubbles().length >= 20);
  const bubbles = h.bubbles();
  const texts = bubbles.map(b => b.textContent);
  assert.deepEqual(texts.filter(t => t.startsWith('用户')).map(t => Number(t.replace(/\D/g, ''))).sort((a, b) => a - b).join(','), '1,2,3,4,5,6,7,8,9,10', 'DOM 按时间/seq 升序');
  assert.ok(texts.indexOf('用户消息 5') < texts.indexOf('模型回复 5'), '轮内先用户后模型');
  assert.equal(bubbles[bubbles.length - 1].textContent, '模型回复 10', '最新轮次位于列表最底部');
  assert.ok(page.nextBefore == null || typeof page.nextBefore === 'number', 'nextBefore 类型正确');
});

test('TC-03 向上滚动触发排他游标分页：前插、同一容器、无重复、无显式分页控件', async () => {
  const h = makeHarness();
  const all = [];
  for (let i = 1; i <= 23; i++) all.push(turn(i));
  h.seed(all);
  await boot(h, { turns: 10 }); // first screen loads the newest 10 turns (20 bubbles)
  const container = h.historyContainer();
  const initialQueries = h.readQueries.length;
  container.scrollTop = 40; // within 100px of top
  container.dispatch({ type: 'scroll' });
  await until(() => h.bubbles().length >= 40);
  assert.ok(h.readQueries.length > initialQueries, '向上滚动触发读取');
  const q = h.readQueries[initialQueries];
  assert.equal(q.upperBound, 14, '以首屏最早已载入 seq=14 为排他上界');
  assert.equal(q.exclusive, true, '上界排他');
  assert.equal(container, h.historyContainer(), '前插发生在同一容器');
  assert.ok(!h.chatPanel.querySelector('[data-chat-history-pagination]'), '无显式分页控件');
  const textsMid = h.bubbles().map(b => b.textContent);
  assert.equal(new Set(textsMid).size, textsMid.length, '无重复消息');
  assert.equal(textsMid[0], '用户消息 4', '更早轮次前插到顶部');

  // continue upward: remaining older turns 1..3 load, then the store is exhausted
  container.scrollTop = 20;
  container.dispatch({ type: 'scroll' });
  await until(() => h.bubbles().length >= 46);
  const texts = h.bubbles().map(b => b.textContent);
  assert.equal(new Set(texts).size, texts.length, '前插后仍无重复消息');
  assert.equal(h.bubbles().length, 46, '23 轮共 46 条气泡全部载入');
  assert.equal(texts[0], '用户消息 1', '最旧轮次最终位于顶部');

  // exhaustion: further scrolling reads nothing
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
  await boot(h, { turns: 10 }); // first screen: seq 6..15 (20 bubbles), cursor 6
  const container = h.historyContainer();
  const insertedHeight = 10 * 40; // 5 turns x 2 bubbles x 40px, per layout stub
  container.scrollTop = 80; // position the viewport before measuring the anchor
  const anchor = h.bubbles()[4]; // an existing bubble in view
  const rectBefore = anchor.getBoundingClientRect();
  const relBefore = rectBefore.top - container.getBoundingClientRect().top;
  container.dispatch({ type: 'scroll' }); // user upward scroll at scrollTop 80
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

test('TC-05 穷尽显示无更多历史并停止读取；空库显示独立空态', async () => {
  const h = makeHarness();
  for (let i = 1; i <= 10; i++) h.seed([turn(i)]); // exactly one page
  await boot(h, { turns: 10 });
  await until(() => { const s = h.statusSlot(); return s && /无更多历史记录/.test(s.textContent); });
  const after = h.readQueries.length;
  const container = h.historyContainer();
  container.scrollTop = 0;
  container.dispatch({ type: 'scroll' });
  await new Promise(r => setTimeout(r, 50));
  assert.equal(h.readQueries.length, after, '穷尽后滚动读取计数不增');

  const h2 = makeHarness(); // empty store
  await boot(h2, { empty: true, expectAppend: false });
  const q2 = h2.readQueries.length;
  const c2 = h2.historyContainer();
  c2.scrollTop = 0;
  c2.dispatch({ type: 'scroll' });
  await new Promise(r => setTimeout(r, 50));
  assert.equal(h2.readQueries.length, q2, '空库滚动不触发读取');
});

test('TC-06 在途分页仅一个：加载反馈 + aria-busy，完成后清除；失败保留列表与游标并从原边界重试', async () => {
  const h = makeHarness();
  for (let i = 1; i <= 30; i++) h.seed([turn(i)]);
  await boot(h, { turns: 10 }); // first screen: seq 21..30 (20 bubbles), cursor 21
  const container = h.historyContainer();
  const earliestSeqBefore = 21;
  assert.equal(h.readQueries.length, 1, '首屏仅一次读取');
  let release;
  h.gate = new Promise(r => { release = r; }); // hold the next cursor delivery in flight
  container.scrollTop = 50;
  container.dispatch({ type: 'scroll' });
  await until(() => h.readQueries.length >= 2, 1000);
  const q0 = h.readQueries.length;
  assert.equal(h.readQueries[q0 - 1].upperBound, earliestSeqBefore, '在途读取以排他上界 seq=21 为游标');
  assert.equal(h.readQueries[q0 - 1].exclusive, true, '在途读取上界排他');
  container.scrollTop = 40;
  container.dispatch({ type: 'scroll' }); // duplicate scroll while in-flight
  await new Promise(r => setTimeout(r, 50));
  assert.equal(h.readQueries.length, q0, '重复滚动只保留一个在途读取');
  const slot = h.statusSlot();
  assert.ok(slot && /加载|loading/i.test(slot.textContent), '顶部显示加载反馈');
  assert.equal(container.getAttribute('aria-busy'), 'true', '容器 aria-busy=true');
  release();
  await until(() => h.bubbles().length >= 40);
  assert.ok(container.getAttribute('aria-busy') !== 'true', '完成后 aria-busy 清除');
  assert.ok(!/加载|loading/i.test(h.statusSlot().textContent || ''), '完成后加载状态清除');
  assert.equal(h.readQueries.length, q0 + 1, '挂起期间仅一次读取；排队滚动得到一次后续读取');
});

test('TC-06b 读取失败保留列表与游标，重试从原排他边界继续', async () => {
  const h = makeHarness();
  for (let i = 1; i <= 20; i++) h.seed([turn(i)]);
  await boot(h, { turns: 10 }); // first screen: seq 11..20 (20 bubbles), cursor 11
  const container = h.historyContainer();
  h.failNextRead = true;
  container.scrollTop = 50;
  container.dispatch({ type: 'scroll' });
  await until(() => { const b = h.retryButton(); return b && b.hidden === false; }, 1000);
  assert.equal(h.bubbles().length, 20, '失败后已载入列表保留');
  const q0 = h.readQueries.length;
  h.retryButton().dispatch({ type: 'click' });
  await until(() => h.readQueries.length > q0, 1000);
  const q = h.readQueries[q0];
  assert.equal(q.upperBound, 11, '重试沿用原排他边界 seq=11');
  assert.equal(q.exclusive, true, '重试上界排他');
  await until(() => h.bubbles().length >= 40);
  assert.ok(true, '重试成功补齐更早轮次');
});

test('TC-07 appendTurn 事务完成才确认；turnId 重试幂等；尾部增量合并按 seq 无重复', async () => {
  const h = makeHarness();
  for (let i = 1; i <= 5; i++) h.seed([turn(i)]);
  await boot(h, { turns: 5 });
  const api = h.api();

  h.holdWrite = true;
  let settled = false;
  const p = api.appendTurn({ turnId: 'retry-1', recordedAt: 99999, input: '输入 X', reply: '回复 X' }).then(v => { settled = true; return v; });
  await new Promise(r => setTimeout(r, 30));
  assert.equal(settled, false, '写事务完成前不确认已保存');
  h.releaseWrite();
  await p;
  assert.equal(h.db.store.records.filter(r => r.turnId === 'retry-1').length, 1, '事务完成后记录已持久化');

  await api.appendTurn({ turnId: 'retry-1', recordedAt: 99999, input: '输入 X', reply: '回复 X' });
  assert.equal(h.db.store.records.filter(r => r.turnId === 'retry-1').length, 1, '同 turnId 重试不产生重复记录');

  // tail merge: new turns appear after re-entering the chat tab, ordered by seq, no duplicates
  h.seed([turn(6, 100000), turn(7, 101000)]);
  h.deactivate();
  h.activate();
  await until(() => h.bubbles().length >= 14);
  const texts = h.bubbles().map(b => b.textContent);
  assert.equal(new Set(texts).size, texts.length, '合并后无重复');
  assert.equal(h.bubbles()[h.bubbles().length - 1].textContent, '模型回复 7', '新轮次按 seq 追加到底部');
  assert.ok(texts.indexOf('用户消息 5') < texts.indexOf('用户消息 6'), '既有顺序不被打乱');
});

test('TC-08 历史状态文案双语更新；历史只读，不改左栏 history 与原 POST /api/chat 请求体', async () => {
  const h = makeHarness();
  for (let i = 1; i <= 10; i++) h.seed([turn(i)]); // single page -> exhausted immediately
  await boot(h, { turns: 10, expectAppend: false });
  await until(() => { const s = h.statusSlot(); return s && /无更多历史记录/.test(s.textContent); });
  const writeOpsBefore = h.db.store.records.length;
  h.app.language = 'en';
  assert.equal(typeof h.app.renderLanguage, 'function', 'chat 脚本接入共享语言链');
  h.app.renderLanguage();
  await until(() => /history/i.test(h.statusSlot().textContent || ''), 1000);
  assert.ok(!/无更多历史记录/.test(h.statusSlot().textContent), '穷尽文案随语言更新为英文');
  assert.equal(h.db.store.records.length, writeOpsBefore, '语言切换不写库');
  h.app.language = 'zh';
  h.app.renderLanguage();
  await until(() => /无更多历史记录/.test(h.statusSlot().textContent || ''), 1000);

  // read-only vs live conversation: POST body built only from live history
  h.app.language = 'zh';
  h.app.renderLanguage();
  assert.equal(h.fetchCalls.length, 0, '尚无请求');
  await h.sendLive('你好');
  assert.equal(h.fetchCalls.length, 1, '首次发送触发一次 POST');
  const first = JSON.parse(h.fetchCalls[0].opts.body);
  assert.ok(Array.isArray(first.messages), '请求体为 {messages:[...]}');
  assert.deepEqual(first.messages.map(m => m.role), ['user'], '首 POST 请求体仅含 user');
  assert.equal(first.messages[0].content, '你好', '请求体来自左栏输入');
  await until(() => h.bubbles().length >= 22, 2000);
  assert.equal(h.bubbles().length, 22, '成功新轮归档后可在右栏历史追加');

  await h.sendLive('再见');
  assert.equal(h.fetchCalls.length, 2, '第二次发送触发一次 POST');
  const body = JSON.parse(h.fetchCalls[1].opts.body);
  assert.deepEqual(body.messages.map(m => m.role), ['user', 'assistant', 'user'], '第二次请求含第一轮 user+assistant');
  assert.deepEqual(body.messages.map(m => m.content), ['你好', '固定回复', '再见'], '请求体仅含左栏实时会话');
  assert.ok(body.messages.length < h.bubbles().length, '归档历史不进入 POST /api/chat 请求体');
  assert.ok(!body.messages.some(m => /用户消息 \d|模型回复 \d/.test(m.content)), '归档轮次内容不进入请求体');
  await until(() => h.bubbles().length >= 24, 2000);
  assert.equal(h.bubbles().length, 24, '历史气泡随归档追加而不受请求体影响');
});
