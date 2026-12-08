'use strict';
// 独立测试（task snake-leaderboard）：DOM 行为（AC-1/2/3/4/5）
// 夹具：以既有 tests/page.cjs 同款方式纯 Node 解析 index.html，并在 vm 中执行
// public/snake.js 的 DOM 绑定（伪 timer 手动驱动 tick 至 Game Over）。
// 失败必须发生在业务断言上（节点缺失/行为不符），而非夹具崩溃。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const snakeSource = fs.readFileSync(path.join(ROOT, 'public', 'snake.js'), 'utf8');

// ---- 最小 DOM 桩（支持既有 snake.js 防御式风格 + 新增排行榜节点契约） ----
function makeNode(tag, attrs) {
  const node = {
    tag: tag, id: attrs.id || '', hidden: false,
    textContent: '', value: '', disabled: false, listeners: [], children: [], style: {},
    addEventListener(type, fn) { this.listeners.push({ type: type, fn: fn }); },
    setAttribute(k, v) { this[k] = v; },
    focus() { harnessDoc.activeElement = this; },
    appendChild(c) { this.children.push(c); return c; },
    dispatch(type, ev) {
      let ran = 0;
      for (const l of this.listeners) if (l.type === type) { l.fn(ev); ran++; }
      return ran;
    }
  };
  return node;
}

function parseNodes() {
  const nodes = new Map();
  for (const m of html.matchAll(/<([a-z][\w:-]*)\b([^>]*)>/gi)) {
    const attrs = Object.fromEntries([...m[2].matchAll(/([\w-]+)="([^"]*)"/g)].map(a => [a[1], a[2]]));
    const node = makeNode(m[1], attrs);
    node.hidden = /\bhidden\b/.test(m[2]);
    if (attrs.id) nodes.set(attrs.id, node);
  }
  return nodes;
}

const harnessDoc = { hidden: false, activeElement: null };

function loadGame() {
  const nodes = parseNodes();
  const docListeners = [];
  const document = {
    body: { style: {} }, documentElement: {}, hidden: false, activeElement: null,
    getElementById: id => nodes.get(id) || null,
    addEventListener(type, fn) { docListeners.push({ type: type, fn: fn }); }
  };
  let tickCb = null;
  const window = {
    welcomeTabs: { language: 'zh', renderLanguage() { /* 既有链条占位 */ } },
    setInterval(fn) { tickCb = fn; return 1; },
    clearInterval() { tickCb = null; },
    scrollX: 0, scrollY: 0, scrollTo() {}
  };
  vm.runInNewContext(snakeSource, { document: document, window: window, setInterval: window.setInterval, clearInterval: window.clearInterval }, { timeout: 1000 });

  function dispatch(target, type, ev) {
    ev = ev || {};
    ev.target = target;
    ev.preventDefault = ev.preventDefault || function () {};
    target.dispatch(type, ev);
    for (const l of docListeners) if (l.type === type) l.fn(ev);
  }
  // 开始一局并把游戏推进到 Game Over（撞墙），返回时 over 文案已可见
  function playOneRound() {
    const panel = nodes.get('game-panel');
    panel.hidden = false;
    dispatch(nodes.get('game-start'), 'click');
    let steps = 0;
    while (steps < 200) {
      steps++;
      if (tickCb) tickCb();
      const over = nodes.get('game-over');
      if (over && over.hidden === false) break; // showOver 已触发
    }
    assert.ok(nodes.get('game-over') && nodes.get('game-over').hidden === false, '夹具自检：应能驱动一局至 Game Over');
  }
  // 读排行榜列表的可观察文本（兼容 appendChild(li) 与直接 textContent 两种渲染）
  function listItems() {
    const list = nodes.get('leaderboard-list');
    if (!list) return null;
    if (list.children && list.children.length) return list.children.map(c => String(c.textContent));
    return String(list.textContent).split('\n').map(s => s.trim()).filter(Boolean);
  }
  return { nodes: nodes, window: window, dispatch: dispatch, playOneRound: playOneRound, listItems: listItems };
}

test('AC-1: #leaderboard 存在，且游戏区与排行榜处于横向 flex 容器（窄屏 ≤640px 纵向堆叠）', () => {
  assert.ok(html.match(/id="leaderboard"/), 'index.html #game-panel 内应存在 #leaderboard 排行榜区域节点');
  const panelStart = html.indexOf('id="game-panel"');
  assert.ok(panelStart >= 0, '夹具自检：index.html 应含 #game-panel');
  const section = html.slice(panelStart, html.indexOf('</section>', panelStart));
  assert.ok(/display:\s*flex/.test(section), '游戏区与排行榜应包在横向 flex 布局容器中（排行榜位于右侧）');
  assert.ok(/max-width:\s*640px/.test(html), '应提供窄屏（≤640px）纵向堆叠的响应式规则');
});

test('AC-2: 无任何记录时排行榜为空态提示，不出现其他记录字段', () => {
  const h = loadGame();
  const list = h.nodes.get('leaderboard-list');
  assert.ok(list, 'index.html 应存在 #leaderboard-list 列表节点');
  h.window.welcomeTabs.renderLanguage(); // 设计：renderLanguage 链末尾刷新排行榜
  const items = h.listItems();
  assert.ok(items && items.length >= 1, '空态下排行榜应渲染空态提示');
  const text = items.join(' ');
  assert.ok(/暂无记录/.test(text) || /no records/i.test(text), '空态提示文案应为「暂无记录」（zh）');
  assert.ok(!/\d+\s*分|score/i.test(text.replace(/暂无记录/, '')), '空态不得出现用户名/得分以外内容');
});

test('AC-3: 连续 2 局 Game Over 后均出现用户名输入入口（清空并 focus），新一局开始后隐藏', () => {
  const h = loadGame();
  for (let round = 1; round <= 2; round++) {
    h.playOneRound();
    const box = h.nodes.get('game-over-input');
    const input = h.nodes.get('player-name');
    assert.ok(box, `第 ${round} 局：应存在 #game-over-input 输入区`);
    assert.equal(box.hidden, false, `第 ${round} 局 Game Over 后输入区应可见（每局均触发）`);
    assert.ok(input, `第 ${round} 局：应存在 #player-name 输入框`);
    assert.equal(input.value, '', `第 ${round} 局：输入框应被清空`);
    assert.equal(harnessDoc.activeElement, input, `第 ${round} 局：输入框应自动 focus`);
    assert.ok(h.nodes.get('score-submit'), `第 ${round} 局：应存在提交方式 #score-submit`);
    // 开始新一局后输入区隐藏（I4：游戏进行中输入区必隐藏）
    h.dispatch(h.nodes.get('game-start'), 'click');
    assert.equal(h.nodes.get('game-over-input').hidden, true, `第 ${round} 局：beginRound 后输入区应隐藏`);
  }
});

test('AC-4/AC-5: 提交用户名后排行榜出现该记录，仅含用户名与得分，值一致；输入区隐藏', () => {
  const h = loadGame();
  h.playOneRound();
  const overText = h.nodes.get('game-over').textContent;
  const m = overText.match(/(\d+)\s*$/) || overText.match(/(\d+)/);
  assert.ok(m, '夹具自检：game-over 文案应含本局得分');
  const score = m[1];
  const input = h.nodes.get('player-name');
  assert.ok(input, '应存在 #player-name 输入框（Game Over 后提交用户名的入口）');
  assert.ok(h.nodes.get('score-submit'), '应存在 #score-submit 提交按钮');
  input.value = ' Alice ';
  h.dispatch(h.nodes.get('score-submit'), 'click');
  const items = h.listItems();
  assert.ok(items && items.length >= 1, '提交后排行榜应渲染记录');
  const hit = items.find(t => t.indexOf('Alice') >= 0);
  assert.ok(hit, `排行榜应出现刚提交的用户名记录，实际：${JSON.stringify(items)}`);
  assert.ok(hit.indexOf(score) >= 0, `记录得分应与本局得分 ${score} 一致，实际：${hit}`);
  const residue = hit.split('Alice').join('').split(score).join('');
  assert.ok(/^[\s:：·\-|/]*$/.test(residue), `AC-5 每条记录仅含用户名与得分两个字段，多余内容：${JSON.stringify(residue)}`);
  assert.equal(h.nodes.get('game-over-input').hidden, true, '提交后输入区应隐藏');
});

test('AC-4 异常约定: 空用户名提交不产生记录，输入区直接隐藏', () => {
  const h = loadGame();
  h.playOneRound();
  const input = h.nodes.get('player-name');
  assert.ok(input, '应存在 #player-name 输入框');
  input.value = '   ';
  h.dispatch(h.nodes.get('score-submit'), 'click');
  const items = h.listItems() || [];
  const text = items.join(' ');
  assert.ok(!/\S/.test(text) || /暂无记录|no records/i.test(text), '空用户名提交不得产生排行榜记录');
  assert.equal(h.nodes.get('game-over-input').hidden, true, '空名提交后输入区应隐藏，可直接开始新一局');
});
