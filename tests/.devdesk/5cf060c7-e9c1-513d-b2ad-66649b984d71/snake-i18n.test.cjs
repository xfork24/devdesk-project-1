'use strict';
// Independent behavior tests for Task snake-i18n (5cf060c7-e9c1-513d-b2ad-66649b984d71).
// Loads index.html (inline language controller + shared language chain entry)
// plus public/screenshots.js, public/chat.js and public/snake.js into one minimal
// DOM context built by ./harness.cjs (tests/page.cjs style, extended to run the
// external scripts and a deterministic Math for the snake game).
// Node built-ins only; no third-party dependencies, no network.

const test = require('node:test');
const assert = require('node:assert/strict');
const {open} = require('./harness.cjs');

// Deterministic Math.random: every placeFood call lands the food at (12,10),
// straight ahead of the initial right-moving snake, so a round always ends at
// the east wall with score = 1 (10 ticks). All other Math methods inherited.
const RANDOM_SEQ = [0.6, 0.5, 0.6, 0.5, 0.6, 0.5, 0.6, 0.5];

const TEXT_IDS = ['game-heading', 'game-start', 'game-help'];
const ALL_GAME_TEXT_IDS = ['game-heading', 'game-start', 'game-help', 'game-over'];

const ZH = {
  heading: '贪吃蛇',
  start: '开始',
  help: '使用方向键控制蛇移动，吃到食物得分；撞到墙壁或蛇身即结束。切换到其他标签页时游戏自动暂停。',
  over: '游戏结束，本局分数：1',
  gameTab: '游戏',
  title: '欢迎来到这里'
};
const EN = {
  heading: 'Snake',
  start: 'Start',
  help: 'Use the arrow keys to steer the snake; eating food scores a point; hitting a wall or the body ends the game. Switching to another tab pauses the game automatically.',
  over: 'Game over. Final score: 1',
  gameTab: 'Game',
  title: 'Welcome here'
};

const CJK = /[\u3400-\u9fff]/;

function openGame(randomSeq) {
  const p = open({scripts: ['public/screenshots.js', 'public/chat.js', 'public/snake.js'], randomSeq});
  const toggle = p.get('language-toggle');
  const clickToggle = () => toggle.click();
  return {p, clickToggle};
}

function assertLanguage(p, lang, {overVisible = false} = {}) {
  const expected = lang === 'en' ? EN : ZH;
  for (const id of TEXT_IDS) {
    const node = p.get(id);
    assert.ok(node, `#${id} 必须存在`);
    assert.equal(node.textContent, expected[id === 'game-heading' ? 'heading' : id === 'game-start' ? 'start' : 'help'],
      `#${id} 文本应为 ${lang} 语言文案`);
    if (lang === 'en') assert.doesNotMatch(node.textContent, CJK, `en 状态下 #${id} 不得残留中文`);
    if (lang === 'zh') assert.match(node.textContent, CJK, `zh 状态下 #${id} 应为中文`);
    assert.notEqual(node.textContent.trim(), '', `#${id} 不得为空白`);
    assert.doesNotMatch(node.textContent, /\{\w+\}/, `#${id} 不得出现占位符`);
  }
  assert.equal(p.get('game-tab').textContent, expected.gameTab, 'game tab 名应随语言切换');
  assert.equal(p.document.title, expected.title, '页面标题应随语言切换');
  // game-over：可见时必须是当前语言的完整文案（含得分 1）；隐藏时保持隐藏
  const over = p.get('game-over');
  assert.equal(over.hidden, !overVisible, '#game-over 可见性应与游戏结束状态一致');
  if (overVisible) {
    assert.equal(over.textContent, expected.over, '结束文案应按当前语言重写且包含得分');
    if (lang === 'en') assert.doesNotMatch(over.textContent, CJK, '#game-over 不得残留中文');
    else assert.match(over.textContent, CJK, '#game-over 应为中文文案');
    assert.doesNotMatch(over.textContent, /\{\w+\}/, '#game-over 不得出现占位符');
  }
  // game-score 恒等于数字，语言无关
  assert.match(p.get('game-score').textContent, /^\d+$/, '#game-score 应保持纯数字');
}

// ---- AC-2 基线盘点：游戏类 tab 页集合 = {贪吃蛇}，基数为 1 ----
test('AC-2 游戏类 tab 仅一个（#game-tab/#game-panel 唯一），文本断言组覆盖该唯一游戏页', () => {
  const html = require('./harness.cjs').html;
  const gameTabs = [...html.matchAll(/id="([^"]*)"/g)].map(m => m[1]).filter(id => /game-tab|game-panel/.test(id));
  assert.deepEqual(gameTabs.sort(), ['game-panel', 'game-tab'], '游戏类 tab 元素集合必须恰为 {game-tab, game-panel}');
  const p = openGame(RANDOM_SEQ).p;
  assert.ok(p.get('game-tab') && p.get('game-panel'), '唯一游戏 tab 必须可装载');
});

// ---- AC-1 贪吃蛇页文本随 zh↔en 切换，切回默认恢复，无残留/键名/占位/空白 ----
test('AC-1 贪吃蛇页四个文本节点随 zh→en→zh 切换且切回后恢复默认语言', () => {
  const {p, clickToggle} = openGame(RANDOM_SEQ);
  assertLanguage(p, 'zh');            // 初始默认语言（首帧渲染）
  clickToggle();
  assertLanguage(p, 'en');            // en：页内文本切换生效（旧基线：保持中文 → 有效 Red）
  clickToggle();
  assertLanguage(p, 'zh');            // 切回默认语言后恢复
});

// ---- AC-3 tab 名（页签标题）切换回归，game tab 名仍由既有语言链渲染 ----
test('AC-3 切换后各 tab 按钮文本与页面标题仍随语言更新（含 game tab）', () => {
  const {p, clickToggle} = openGame(RANDOM_SEQ);
  assert.equal(p.get('game-tab').textContent, ZH.gameTab);
  assert.equal(p.document.title, ZH.title);
  assert.equal(p.get('language-toggle').textContent, 'English');
  clickToggle();
  assert.equal(p.get('game-tab').textContent, EN.gameTab, 'game tab 名在 en 下应为 Game');
  assert.equal(p.document.title, EN.title);
  assert.equal(p.get('language-toggle').textContent, '中文');
  assert.equal(p.get('chat-tab').textContent, 'Chat');
  clickToggle();
  assert.equal(p.get('game-tab').textContent, ZH.gameTab);
  assert.equal(p.get('chat-tab').textContent, '聊天');
});

// ---- AC-4 游戏进行中/结束态切换语言：文本即时更新，得分与游戏状态不变 ----
test('AC-4 结束态（score=1）切换语言：页内文本按当前语言重写，得分数值逐字段不变', () => {
  const {p, clickToggle} = openGame(RANDOM_SEQ);
  // 构造进行中并打到结束：面板可见 → 点击开始 → 手动驱动步进（150ms/步的 tick）
  p.get('game-panel').hidden = false;
  p.get('game-start').click({target: p.get('game-start')});
  assert.equal(p.timers.length, 1, '开始游戏应启动 150ms 步进循环');
  let ticks = 0;
  while (typeof p.timers[0] === 'function' && ticks < 40) { p.timers[0](); ticks++; }
  assert.equal(p.get('game-over').hidden, false, '到达东墙后游戏应结束并显示结束文案');
  assert.equal(p.get('game-score').textContent, '1', '吃到一个食物后得分应为 1');
  assert.equal(p.get('game-over').textContent, ZH.over);
  // 结束态切换语言：结束文案按当前语言重写，得分不变，无语言混杂
  clickToggle();
  assertLanguage(p, 'en', {overVisible: true});
  assert.equal(p.get('game-score').textContent, '1', '切换语言不得改变得分（I2）');
  clickToggle();
  assertLanguage(p, 'zh', {overVisible: true});
  assert.equal(p.get('game-score').textContent, '1', '切回后得分仍不变（I2）');
});

// ---- AC-5 zh/en 连续来回切换 ≥3 轮，每轮全部游戏页文本一致 ----
test('AC-5 连续 zh↔en 往返 3 轮，每轮四个文本节点与 tab 名全部匹配当前语言', () => {
  const {p, clickToggle} = openGame(RANDOM_SEQ);
  for (let round = 1; round <= 3; round++) {
    clickToggle();
    assertLanguage(p, 'en');
    clickToggle();
    assertLanguage(p, 'zh');
  }
});
