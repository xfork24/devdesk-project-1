'use strict';
// 独立测试（task snake-leaderboard）：排行榜纯逻辑（AC-6 / AC-7 / AC-4 的记录归一化）
// 基线事实：public/snake.js 既有 module.exports 仅含 5 个游戏纯函数，不含 topEntries/makeEntry。
// 失败必须发生在下方业务断言（导出函数缺失/行为不符），而非加载错误。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const snake = require(path.join(__dirname, '..', '..', '..', 'public', 'snake.js'));

test('AC-6 topEntries: 超过 10 条时恰返回得分最高的 10 条，不足 10 条全部返回', () => {
  assert.equal(typeof snake.topEntries, 'function', 'snake.js 应导出纯函数 topEntries（排行榜 Top-N 裁剪逻辑）');
  const entries = [];
  for (let i = 1; i <= 11; i++) entries.push({ name: 'p' + i, score: i });
  const top = snake.topEntries(entries, 10);
  assert.equal(top.length, 10, '累计 11 条记录时展示条数应恰为 10');
  const scores = top.map(e => e.score);
  assert.deepEqual(scores.sort((a, b) => b - a), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2], '应保留得分最高的 10 条（第 11 名不展示）');
  assert.deepEqual(top.map(e => e.name), ['p11', 'p10', 'p9', 'p8', 'p7', 'p6', 'p5', 'p4', 'p3', 'p2']);
  const few = snake.topEntries([{ name: 'a', score: 1 }, { name: 'b', score: 2 }], 10);
  assert.equal(few.length, 2, '记录不足 10 条时应全部展示');
});

test('AC-7 topEntries: 输出按得分降序，相邻得分单调不增；同分并列各占名额', () => {
  assert.equal(typeof snake.topEntries, 'function', 'snake.js 应导出纯函数 topEntries');
  const entries = [
    { name: 'a', score: 3 }, { name: 'b', score: 9 }, { name: 'c', score: 1 },
    { name: 'd', score: 9 }, { name: 'e', score: 5 }
  ];
  const top = snake.topEntries(entries, 10);
  const scores = top.map(e => e.score);
  for (let i = 1; i < scores.length; i++) {
    assert.ok(scores[i - 1] >= scores[i], `相邻记录得分应单调不增：${scores[i - 1]} >= ${scores[i]}`);
  }
  assert.deepEqual(scores, [9, 9, 5, 3, 1], '按得分从高到低排列，同分并列各占一个名额');
});

test('AC-4/异常约定 makeEntry: 空白用户名返回 null 不产生记录；否则归一化为 {name, score}', () => {
  assert.equal(typeof snake.makeEntry, 'function', 'snake.js 应导出纯函数 makeEntry（提交校验/归一化）');
  assert.equal(snake.makeEntry('   ', 5), null, 'trim 后为空的用户名不得产生排行榜记录');
  assert.equal(snake.makeEntry('', 5), null, '空用户名不得产生排行榜记录');
  const entry = snake.makeEntry(' Alice ', 12);
  assert.notEqual(entry, null);
  assert.equal(entry.name, 'Alice', '用户名应 trim 归一化');
  assert.equal(entry.score, 12, '得分应与提交时的本局得分一致');
});
