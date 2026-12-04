'use strict';
// TC-01：index.html 静态结构（不执行脚本，不依赖 chat.js 存在）。
// 验收：AC-1 标签顺序与 ARIA 配对；AC-2 面板控件静态可寻址。

const test = require('node:test');
const assert = require('node:assert/strict');
const {openPage} = require('./lib/page.cjs');

test('TC-01 标签栏为 欢迎→截图→聊天→关于，聊天标签与面板 ARIA 配对完整且既有标签不变', () => {
  const page = openPage({runScripts: false, injectCsrfMeta: false});
  const d = page.document;

  const tablist = d.querySelector('[role="tablist"]');
  assert.ok(tablist, 'index.html 应保留 role=tablist 标签栏');
  const tabs = tablist.children.filter(node => node.getAttribute('role') === 'tab');
  assert.deepEqual(tabs.map(tab => tab.id),
    ['welcome-tab', 'screenshots-tab', 'chat-tab', 'about-tab'],
    '标签按钮顺序应为 欢迎→截图→聊天→关于：聊天标签位于截图与关于之间');

  const chatTab = d.getElementById('chat-tab');
  assert.ok(chatTab, '应存在 #chat-tab 聊天标签按钮');
  assert.equal(chatTab.getAttribute('role'), 'tab', '#chat-tab 应为 role=tab');
  assert.equal(chatTab.textContent, '聊天', '聊天标签初始文案应为「聊天」');
  assert.equal(chatTab.getAttribute('aria-controls'), 'chat-panel', '#chat-tab 应通过 aria-controls 指向 #chat-panel');
  assert.equal(chatTab.getAttribute('aria-selected'), 'false', '聊天标签默认不应处于选中态');
  assert.equal(chatTab.getAttribute('tabindex'), '-1', '非选中标签的 tabindex 应为 -1（沿用 roving tabindex）');

  const chatPanel = d.getElementById('chat-panel');
  assert.ok(chatPanel, '应存在 #chat-panel 聊天面板');
  assert.equal(chatPanel.getAttribute('role'), 'tabpanel', '#chat-panel 应为 role=tabpanel');
  assert.equal(chatPanel.getAttribute('aria-labelledby'), 'chat-tab', '#chat-panel 应以 #chat-tab 为 aria-labelledby（双向配对）');
  assert.equal(chatPanel.hasAttribute('hidden'), true, '聊天面板初始应处于 hidden 状态');

  assert.ok(chatPanel.querySelector('[role="status"]'), '#chat-panel 应包含 role=status 状态行');
  const input = chatPanel.querySelector('textarea') ||
    chatPanel.querySelectorAll('input').find(i => { const t = i.getAttribute('type'); return t === null || t === 'text'; });
  assert.ok(input, '#chat-panel 应包含文本输入区（textarea 或文本 input）');
  assert.ok(chatPanel.querySelector('button'), '#chat-panel 应包含发送按钮');

  const preserved = {
    'welcome-tab': ['welcome-panel', 'true'],
    'screenshots-tab': ['screenshots-panel', 'false'],
    'about-tab': ['about-panel', 'false'],
  };
  for (const [id, [controls, selected]] of Object.entries(preserved)) {
    const button = d.getElementById(id);
    assert.ok(button, `既有标签 #${id} 应保留`);
    assert.equal(button.getAttribute('aria-controls'), controls, `#${id} 的 aria-controls 不应改变`);
    assert.equal(button.getAttribute('aria-selected'), selected, `#${id} 的初始 aria-selected 不应改变`);
    const panel = d.getElementById(controls);
    assert.ok(panel, `既有面板 #${controls} 应保留`);
    assert.equal(panel.getAttribute('aria-labelledby'), id, `#${controls} 的 aria-labelledby 配对不应改变`);
  }

  assert.ok(d.querySelector('script[src="/public/screenshots.js"]'), '既有 /public/screenshots.js 引用应保留');
  assert.ok(d.querySelector('script[src="/public/chat.js"]'), 'index.html 应新增 /public/chat.js 脚本引用');
});
