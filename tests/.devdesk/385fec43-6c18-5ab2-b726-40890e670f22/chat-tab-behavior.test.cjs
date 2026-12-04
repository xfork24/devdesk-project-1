'use strict';
// TC-02：chat.js 装载后的标签行为（真实 index.html + screenshots.js + chat.js，DOM 替身）。
// 验收：AC-1 切换与键盘导航不破坏既有 tabs、双语「聊天/Chat」；AC-2 点击后面板可见、控件可寻址、无加载错误。

const test = require('node:test');
const assert = require('node:assert/strict');
const {openPage, settle, guardChatPrerequisites, assertChatPageHealthy} = require('./lib/page.cjs');

test('TC-02 chat.js 装载后聊天标签可切换、键盘导航沿用、双语文案链路完整', async t => {
  guardChatPrerequisites();
  const page = openPage();
  t.after(() => page.dispose());
  assertChatPageHealthy(page);

  const chatTab = page.chatTab();
  assert.equal(chatTab.hidden, false, '装载后聊天标签应可见可点（不得保持 hidden）');
  assert.equal(chatTab.textContent, '聊天', '装载后聊天标签文案应为「聊天」（语言渲染链路注册生效）');
  assert.equal(chatTab.getAttribute('aria-selected'), 'false', '装载后聊天标签默认不选中');

  chatTab.click();
  assert.equal(chatTab.getAttribute('aria-selected'), 'true', '点击后聊天标签应选中');
  assert.equal(chatTab.tabIndex, 0, '选中标签 tabIndex 应为 0');
  assert.equal(page.chatPanel().hidden, false, '点击后聊天面板应可见');
  assert.equal(page.$('welcome-panel').hidden, true, '切换到聊天后欢迎面板应隐藏');
  assert.equal(page.$('screenshots-panel').hidden, true, '切换到聊天后截图面板应隐藏');
  assert.equal(page.$('about-panel').hidden, true, '切换到聊天后关于面板应隐藏');
  assert.equal(page.document.activeElement, chatTab, '切换后焦点应落在聊天标签');

  assert.ok(page.chatStatus(), '#chat-panel 应包含 role=status 状态行');
  assert.ok(page.chatInput(), '#chat-panel 应包含文本输入区');
  assert.ok(page.chatSend(), '#chat-panel 应包含发送按钮');

  page.$('screenshots-tab').click();
  assert.equal(page.$('screenshots-panel').hidden, false, '既有截图标签切换行为不受影响');
  assert.equal(chatTab.getAttribute('aria-selected'), 'false', '切走后聊天标签应取消选中');
  assert.equal(page.chatPanel().hidden, true, '切走后聊天面板应隐藏');
  await settle(() => /暂无截图/.test(page.$('history-status').textContent),
    '截图面板既有加载流程（GET /api/screenshots 空列表→空态指引）应保持正常');

  // 键盘导航：聊天标签应沿用现有 roving tabindex 逻辑。
  chatTab.click();
  page.fire(chatTab, 'keydown', {key: 'ArrowRight'});
  assert.equal(page.$('about-tab').getAttribute('aria-selected'), 'true', '聊天标签上按 ArrowRight 应选中关于标签');
  assert.equal(chatTab.getAttribute('aria-selected'), 'false', '键盘切走后聊天标签应取消选中');
  assert.equal(page.chatPanel().hidden, true, '键盘切走后聊天面板应隐藏');
  assert.equal(page.document.activeElement, page.$('about-tab'), '键盘切换后焦点应落到目标标签');
  page.fire(chatTab, 'keydown', {key: 'ArrowLeft'});
  assert.equal(page.$('screenshots-tab').getAttribute('aria-selected'), 'true', '聊天标签上按 ArrowLeft 应选中截图标签');
  page.fire(chatTab, 'keydown', {key: 'Home'});
  assert.equal(page.$('welcome-tab').getAttribute('aria-selected'), 'true', '聊天标签上按 Home 应选中第一个标签');

  // 双语链路：聊天标签参与既有语言切换，且既有标签文案仍被重渲染。
  page.$('language-toggle').click();
  assert.equal(chatTab.textContent, 'Chat', '切换英文后聊天标签文案应为「Chat」');
  assert.equal(page.$('welcome-tab').textContent, 'Welcome', '既有欢迎标签文案仍应随语言切换更新');
  assert.equal(page.$('screenshots-tab').textContent, 'Screenshots', '既有截图标签文案仍应随语言切换更新');
  assert.equal(page.$('about-tab').textContent, 'About', '既有关于标签文案仍应随语言切换更新');
  page.$('language-toggle').click();
  assert.equal(chatTab.textContent, '聊天', '切回中文后聊天标签文案应恢复「聊天」');

  assert.deepEqual(page.takeErrors(), [], '整个交互过程中页面不应产生未捕获错误');
});
