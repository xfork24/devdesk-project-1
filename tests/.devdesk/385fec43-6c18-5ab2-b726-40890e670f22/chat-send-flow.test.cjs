'use strict';
// TC-03 / TC-04：发送流程（fetch 替身返回 {reply}）。
// 验收：AC-3 用户消息与非空回复按序渲染；AC-4 第二轮请求携带完整历史、显示顺序正确。

const test = require('node:test');
const assert = require('node:assert/strict');
const {openPage, jsonResponse, settle, guardChatPrerequisites, assertChatPageHealthy} = require('./lib/page.cjs');

test('TC-03 发送非空消息：等待态禁用并提示，成功后用户消息与非空回复按序追加', async t => {
  guardChatPrerequisites();
  const page = openPage();
  t.after(() => page.dispose());
  assertChatPageHealthy(page);
  page.chatTab().click();

  const hold = require('./lib/page.cjs').deferred();
  page.state.chat = () => hold.promise;
  page.chatInput().value = '你好，介绍一下你自己';
  page.chatSend().click();

  await settle(() => page.chatPosts().length === 1, '点击发送后应发出一次 POST /api/chat');
  const post = page.chatPosts()[0];
  assert.equal(post.url, '/api/chat', '聊天请求应发往 /api/chat');
  const sent = JSON.parse(post.body);
  assert.ok(Array.isArray(sent.messages) && sent.messages.length === 1, '首轮请求应只携带本条新消息');
  assert.deepEqual({role: sent.messages[0].role, content: sent.messages[0].content},
    {role: 'user', content: '你好，介绍一下你自己'}, '首轮请求体应为 {messages:[{role:"user",content:输入文本}]}');
  assert.ok(String(post.headers['X-CSRF-Token'] || '').length > 0, 'POST /api/chat 应携带 X-CSRF-Token 头');
  assert.match(String(post.headers['Content-Type'] || ''), /application\/json/i, 'POST /api/chat 应使用 JSON Content-Type');
  assert.ok(['same-origin', 'include'].includes(post.credentials), '请求应携带会话凭据（credentials same-origin/include）');

  assert.equal(page.chatSend().disabled, true, '等待回复期间发送按钮应禁用');
  assert.match(page.chatStatus().textContent, /正在等待回复/, '等待期间状态行应显示「正在等待回复…」');
  assert.equal(page.chatMessages().length, 0, '回复成功前不应追加任何消息');

  hold.resolve(jsonResponse({reply: '你好！我是接入 minimax-m3.1-flash 的本地助手。'}));
  await settle(() => page.chatSend().disabled === false, '回复完成后发送按钮应恢复可用');
  const messages = page.chatMessages();
  assert.equal(messages.length, 2, '成功后应追加一条用户消息与一条助手回复');
  assert.equal(messages[0].classList.contains('chat-message'), true, '消息节点应带 chat-message 类');
  assert.equal(messages[0].classList.contains('user'), true, '第一条应为 .chat-message.user');
  assert.equal(messages[0].textContent, '你好，介绍一下你自己', '用户消息应显示所发送文本');
  assert.equal(messages[1].classList.contains('assistant'), true, '第二条应为 .chat-message.assistant');
  assert.ok(messages[1].textContent.length > 0, '助手回复应为非空文本');
  assert.equal(messages[1].textContent, '你好！我是接入 minimax-m3.1-flash 的本地助手。', '助手回复应显示接口返回的 reply');
  assert.doesNotMatch(page.chatStatus().textContent, /正在等待回复/, '完成后等待提示应消失');
  assert.deepEqual(page.takeErrors(), [], '发送成功路径不应产生未捕获错误');
});

test('TC-04 两轮对话：第二轮请求体包含第一轮历史，消息区按 user/assistant 顺序显示', async t => {
  guardChatPrerequisites();
  const page = openPage();
  t.after(() => page.dispose());
  assertChatPageHealthy(page);
  page.chatTab().click();

  let round = 0;
  page.state.chat = () => jsonResponse({reply: `第${++round}轮的回复`});
  page.chatInput().value = '第一轮提问';
  page.chatSend().click();
  await settle(() => page.chatMessages().length === 2, '第一轮完成后应显示两条消息');

  page.chatInput().value = '第二轮提问';
  page.chatSend().click();
  await settle(() => page.chatMessages().length === 4, '第二轮完成后应显示四条消息');

  const posts = page.chatPosts();
  assert.equal(posts.length, 2, '两轮发送应恰好发出两次 POST /api/chat');
  const first = JSON.parse(posts[0].body).messages;
  assert.equal(first.length, 1, '首轮请求不应携带历史');
  assert.deepEqual(first.map(m => [m.role, m.content]), [['user', '第一轮提问']]);

  const second = JSON.parse(posts[1].body).messages;
  assert.equal(second.length, 3, '第二轮请求体应为 完整历史 + 新消息 共三条');
  assert.deepEqual(second.map(m => m.role), ['user', 'assistant', 'user'], '第二轮 messages 的角色顺序应为 user→assistant→user');
  assert.deepEqual(second.map(m => m.content), ['第一轮提问', '第1轮的回复', '第二轮提问'],
    '第二轮 messages 应包含第一轮的提问与回复原文，再接新提问');

  const shown = page.chatMessages().map(m =>
    m.classList.contains('user') ? 'user' : m.classList.contains('assistant') ? 'assistant' : 'other');
  assert.deepEqual(shown, ['user', 'assistant', 'user', 'assistant'], '消息区显示顺序应为 user,assistant,user,assistant');
  assert.deepEqual(page.chatMessages().map(m => m.textContent),
    ['第一轮提问', '第1轮的回复', '第二轮提问', '第2轮的回复'], '消息区文本应与发送及回复内容一一对应');
  assert.deepEqual(page.takeErrors(), [], '两轮对话过程中不应产生未捕获错误');
});
