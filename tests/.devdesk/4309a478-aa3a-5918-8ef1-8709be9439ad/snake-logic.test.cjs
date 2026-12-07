// Independent tests for task 4309a478-aa3a-5918-8ef1-8709be9439ad (game-logic).
// Pure logic assertions against public/snake.js only — no DOM, no third-party deps.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const MODULE_PATH = path.join(__dirname, '..', '..', '..', 'public', 'snake.js');

// 模块存在性与可加载性：public/snake.js 必须存在并可被 require（AC-3~AC-7 的前置）
test('public/snake.js exists and is requireable', () => {
  assert.doesNotThrow(() => loadSnake(), 'module loads without error');
});

// 惰性加载：模块缺失时以业务断言失败（真实 Red），而不是顶层 require 崩溃
let cachedModule;
function loadSnake() {
  assert.equal(
    require('node:fs').existsSync(MODULE_PATH), true,
    'public/snake.js must exist and be requireable (task game-logic delivers this module)');
  if (cachedModule === undefined) cachedModule = require(MODULE_PATH);
  return cachedModule;
}

const KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const VECTORS = { ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 }, ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 } };
const OPPOSITE = { ArrowUp: 'ArrowDown', ArrowDown: 'ArrowUp', ArrowLeft: 'ArrowRight', ArrowRight: 'ArrowLeft' };

function clone(s) { return JSON.parse(JSON.stringify(s)); }

function cellKey(c) { return c.x + ',' + c.y; }

function snakeCells(s) { return new Set(s.snake.map(cellKey)); }

// AC-3 初始画面（纯逻辑部分）：createGame(20,20) 合法初始态
test('createGame(20,20) returns valid initial state', () => {
  const s = loadSnake().createGame(20, 20);
  assert.equal(s.cols, 20);
  assert.equal(s.rows, 20);
  assert.equal(s.score, 0);
  assert.equal(s.over, false);
  assert.equal(s.started, false);
  assert.ok(Array.isArray(s.snake) && s.snake.length === 3, 'initial snake length is 3');
  const cells = snakeCells(s);
  assert.equal(cells.size, 3, 'snake cells are distinct');
  for (const c of s.snake) {
    assert.ok(c.x >= 0 && c.x < 20 && c.y >= 0 && c.y < 20, 'snake cells inside 20x20 grid');
  }
  // 初始蛇位于棋盘中部（中线行/列附近）且朝右（头在前）
  assert.equal(s.snake[0].y, s.snake[1].y, 'initial snake is horizontal');
  assert.equal(s.snake[0].x, s.snake[1].x + 1, 'initial snake faces right');
  assert.ok(s.food, 'a food exists');
  assert.ok(s.food.x >= 0 && s.food.x < 20 && s.food.y >= 0 && s.food.y < 20, 'food inside grid');
  assert.ok(!cells.has(cellKey(s.food)), 'food not on snake');
});

// AC-4 方向控制：queueDirection 接受四方向键并改变生效方向
test('queueDirection accepts the four arrow keys', () => {
  for (const key of KEYS) {
    const s = loadSnake().createGame(20, 20);
    s.started = true; // 运行中
    if (key === 'ArrowLeft') s.dir = 'ArrowUp'; // 避开初始朝右的直接反向（掉头拒绝由专项用例覆盖）
    const before = clone(s);
    const r = loadSnake().queueDirection(s, key);
    assert.equal(r, true, 'queueDirection(' + key + ') returns true');
    assert.notDeepEqual(s, before, 'state changed after queueing ' + key);
  }
});

// AC-4 方向控制：非方向键被拒绝
test('queueDirection rejects non-direction keys', () => {
  const s = loadSnake().createGame(20, 20);
  s.started = true;
  const before = clone(s);
  for (const key of ['a', 'w', 'Enter', 'Space', '', 'ArrowUpX']) {
    const r = loadSnake().queueDirection(s, key);
    assert.notEqual(r, true, 'queueDirection(' + JSON.stringify(key) + ') does not accept');
    assert.deepEqual(s, before, 'state unchanged for ' + JSON.stringify(key));
  }
});

// AC-4 方向控制：step 按缓存方向推进一格
test('step advances one cell in the queued direction', () => {
  const s = loadSnake().createGame(20, 20);
  s.started = true;
  // 把食物挪到蛇必然吃不到的位置（棋盘角上，远离初始蛇）
  s.food = { x: 0, y: 0 };
  const before = clone(s);
  loadSnake().queueDirection(s, 'ArrowUp');
  const after = loadSnake().step(s, 'ArrowUp');
  const result = after && after.snake ? after : s;
  const head = result.snake[0];
  assert.equal(head.x, before.snake[0].x, 'head x unchanged moving up');
  assert.equal(head.y, before.snake[0].y - 1, 'head y decreased by 1 moving up');
  assert.equal(result.score, before.score, 'no score without food');
  assert.equal(result.over, false, 'not over after a safe step');
});

// AC-4 方向控制：不发生一步内 180° 掉头
test('queueDirection rejects a 180-degree reversal', () => {
  // 初始蛇朝右，直接按左必须被拒绝
  const s = loadSnake().createGame(20, 20);
  s.started = true;
  const before = clone(s);
  const r = loadSnake().queueDirection(s, 'ArrowLeft');
  assert.notEqual(r, true, 'direct reversal returns false (or refuses)');
  assert.deepEqual(s, before, 'state unchanged on direct reversal');
});

// AC-4 方向控制：方向缓冲至多缓存一次，不允许同一 tick 内两次转向合成掉头
test('buffered reversal within one tick is refused', () => {
  const s = loadSnake().createGame(20, 20);
  s.started = true;
  loadSnake().queueDirection(s, 'ArrowUp'); // 合法转向
  const mid = clone(s);
  loadSnake().queueDirection(s, 'ArrowDown'); // 相对刚生效方向的反向
  // 推进一步后，实际生效方向不得是“下”（否则等价掉头进自身）
  const after = loadSnake().step(s, 'ArrowUp');
  const result = after && after.snake ? after : s;
  const head = result.snake[0];
  assert.equal(head.y, mid.snake[0].y - 1, 'effective direction is still up, not down');
  assert.equal(result.over, false, 'no self-collision caused by tick-level reversal');
});

// AC-5 吃食物与得分：头进入食物格 → 分数+1、蛇长+1、新食物不在蛇身
test('eating food increments score and length, new food off snake', () => {
  const s = loadSnake().createGame(20, 20);
  s.started = true;
  // 构造蛇头下一格即食物：蛇朝右，把食物放在头右侧一格
  const head = s.snake[0];
  s.food = { x: head.x + 1, y: head.y };
  const before = clone(s);
  const after = loadSnake().step(s, 'ArrowRight');
  const result = after && after.snake ? after : s;
  assert.equal(result.score, before.score + 1, 'score incremented by 1');
  assert.equal(result.snake.length, before.snake.length + 1, 'snake length incremented by 1');
  const cells = snakeCells(result);
  assert.equal(cells.size, result.snake.length, 'snake cells remain distinct');
  assert.ok(result.food, 'a new food exists');
  assert.ok(!cells.has(cellKey(result.food)), 'new food not on snake');
  assert.equal(result.over, false, 'not over after eating');
});

// AC-6 撞墙判负：越界后 over=true 且 step 不再改变状态
test('wall collision ends the game and freezes state', () => {
  const s = loadSnake().createGame(20, 20);
  s.started = true;
  s.food = { x: 0, y: 0 }; // 远离行进路径
  const head = s.snake[0];
  // 把蛇摆到上边界，向上一步即撞墙
  for (let i = 0; i < s.snake.length; i++) s.snake[i] = { x: 10 + i, y: 0 };
  const before = clone(s);
  const after = loadSnake().step(s, 'ArrowUp');
  const result = after && after.snake ? after : s;
  assert.equal(result.over, true, 'over after hitting the wall');
  const frozen = clone(result);
  const again = loadSnake().step(result, 'ArrowUp');
  const afterAgain = again && again.snake ? again : result;
  assert.deepEqual(afterAgain, frozen, 'step is a no-op once over');
  assert.notDeepEqual(result, before);
});

// AC-6 撞自身判负：头进入身体格后 over=true
test('self collision ends the game', () => {
  const s = loadSnake().createGame(20, 20);
  s.started = true;
  s.food = { x: 0, y: 0 };
  // 构造 U 形蛇：头在 (10,5)，身体在 (10,6),(11,6)；向下两步后右转再上转会撞身，
  // 但更直接：让蛇身含 (10,4)，头 (10,5) 向上一步进入身体格
  s.snake = [{ x: 10, y: 5 }, { x: 10, y: 4 }, { x: 11, y: 4 }];
  const before = clone(s);
  const after = loadSnake().step(s, 'ArrowUp');
  const result = after && after.snake ? after : s;
  assert.equal(result.over, true, 'over after head enters own body cell');
  assert.notDeepEqual(result, before);
});

// AC-6 重开：restart 复位为等价初始态
test('restart fully resets the game', () => {
  const s = loadSnake().createGame(20, 20);
  s.started = true;
  s.score = 4;
  s.over = true;
  s.snake = [{ x: 5, y: 5 }, { x: 4, y: 5 }, { x: 3, y: 5 }];
  loadSnake().restart(s);
  assert.equal(s.score, 0, 'score reset to 0');
  assert.equal(s.over, false, 'over reset to false');
  assert.equal(s.started, false, 'started reset to false');
  assert.equal(s.snake.length, 3, 'snake reset to 3 cells');
  const cells = snakeCells(s);
  assert.equal(cells.size, 3, 'reset snake cells distinct');
  assert.ok(!cells.has(cellKey(s.food)), 'reset food not on snake');
  // 复位后可立即开新一局：转向、推进、吃到食物得分
  s.started = true;
  const head = s.snake[0];
  s.food = { x: head.x + 1, y: head.y };
  const after = loadSnake().step(s, 'ArrowRight');
  const result = after && after.snake ? after : s;
  assert.equal(result.score, 1, 'new round scores normally after restart');
});

// AC-7 简易版边界：导出面收敛、无存储/网络/难度参数
test('module surface stays minimal (AC-7)', () => {
  const expected = ['createGame', 'step', 'queueDirection', 'placeFood', 'restart'];
  const mod = loadSnake();
  for (const name of expected) {
    assert.equal(typeof mod[name], 'function', 'exports ' + name);
  }
  const source = require('node:fs').readFileSync(
    path.join(__dirname, '..', '..', '..', 'public', 'snake.js'), 'utf8');
  assert.ok(!/localStorage/.test(source), 'no localStorage usage');
  assert.ok(!/XMLHttpRequest|fetch\s*\(|WebSocket/.test(source), 'no network usage');
  assert.ok(!/difficulty/i.test(source), 'no difficulty parameter');
  // createGame 参数固定 20x20 语义：grid 尺寸由调用者传入且模块不引入难度选择
  const s = loadSnake().createGame(20, 20);
  assert.equal(s.cols, 20);
  assert.equal(s.rows, 20);
});

// AC-5 placeFood：食物生成在随机空格，永不落在蛇身
test('placeFood never places food on the snake', () => {
  const s = loadSnake().createGame(20, 20);
  s.started = true;
  // 拉长蛇身以增加约束强度
  const long = [];
  for (let i = 0; i < 50; i++) long.push({ x: i % 20, y: Math.floor(i / 20) });
  s.snake = long;
  for (let i = 0; i < 20; i++) {
    loadSnake().placeFood(s);
    assert.ok(s.food.x >= 0 && s.food.x < 20 && s.food.y >= 0 && s.food.y < 20, 'food inside grid');
    assert.ok(!snakeCells(s).has(cellKey(s.food)), 'food not on snake (round ' + i + ')');
  }
});
