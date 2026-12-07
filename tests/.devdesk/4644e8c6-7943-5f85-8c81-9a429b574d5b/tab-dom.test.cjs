'use strict';
// Independent test — Task tab-integration (AC-1): DOM contract in index.html.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('game-tab button exists, directly after chat-tab, with tab semantics', () => {
  const chatIdx = html.indexOf('id="chat-tab"');
  const gameIdx = html.indexOf('id="game-tab"');
  assert.ok(chatIdx !== -1, 'baseline chat-tab missing');
  assert.ok(gameIdx !== -1, 'game-tab button missing from index.html');
  assert.ok(gameIdx > chatIdx, 'game-tab must come after chat-tab');
  // Directly adjacent: only whitespace/comments between the two buttons' opening tags
  const between = html.slice(chatIdx, gameIdx);
  assert.ok(!/id="[\w-]+"/.test(between.replace('id="chat-tab"', '')), 'another element id appears between chat-tab and game-tab');
  const tag = html.slice(html.lastIndexOf('<button', gameIdx), html.indexOf('</button>', gameIdx));
  assert.match(tag, /role="tab"/, 'game-tab must have role=tab');
  assert.match(tag, /aria-controls="game-panel"/, 'game-tab must control game-panel');
});

test('game-panel exists with tabpanel semantics and game nodes', () => {
  const panelIdx = html.indexOf('id="game-panel"');
  assert.ok(panelIdx !== -1, 'game-panel section missing');
  const chatPanelIdx = html.indexOf('id="chat-panel"');
  assert.ok(chatPanelIdx !== -1 && panelIdx > chatPanelIdx, 'game-panel must come after chat-panel');
  const panelEnd = html.indexOf('</section>', panelIdx);
  const panel = html.slice(html.lastIndexOf('<section', panelIdx), panelEnd);
  assert.match(panel, /role="tabpanel"/, 'game-panel must have role=tabpanel');
  assert.match(panel, /aria-labelledby="game-tab"/, 'game-panel must be labelled by game-tab');
  for (const id of ['game-score', 'game-canvas', 'game-start', 'game-over', 'game-help']) {
    assert.ok(panel.includes(`id="${id}"`), `game-panel must contain #${id}`);
  }
  assert.match(panel, /<canvas[^>]*id="game-canvas"/, 'board must be a canvas element');
});

test('index.html loads /public/snake.js as an external script', () => {
  assert.match(html, /<script[^>]*src="\/public\/snake\.js"/, 'snake.js script reference missing');
});

test('chat.js tab model registers game right after chat with labels', () => {
  const js = fs.readFileSync(path.join(root, 'public', 'chat.js'), 'utf8');
  const chatEntry = js.indexOf(`'chat-tab', 'chat-panel', 'chat'`);
  const gameEntry = js.indexOf(`'game-tab', 'game-panel', 'game'`);
  assert.ok(chatEntry !== -1, 'chat tab model entry missing (baseline)');
  assert.ok(gameEntry !== -1, 'game entry missing from chat.js tab model');
  assert.ok(gameEntry > chatEntry, 'game entry must follow chat entry in tab model');
  assert.match(js, /['"]游戏['"]/ , 'zh label for game missing');
  assert.match(js, /['"]Game['"]/, 'en label for game missing');
});
