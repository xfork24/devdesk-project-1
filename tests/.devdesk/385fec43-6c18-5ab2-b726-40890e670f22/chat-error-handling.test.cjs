'use strict';
// TC-05 / TC-06：失败处理与发送不变量。
// 验收：AC-6 错误码→双语提示、输入保留、响应原文不进 DOM、可恢复；
//       空输入不产生记录或请求；等待期重复发送被禁用。

const test = require('node:test');
const assert = require('node:assert/strict');
const {openPage, jsonResponse, deferred, settle, turn, guardChatPrerequisites, assertChatPageHealthy, SECRET_DECOY} = require('./lib/page.cjs');

test('TC-05 请求失败：按 code 显示双语提示、输入保留、原文不进 DOM，修复后可继续对话', async t => {
  guardChatPrerequisites();
  const page = openPage();
  t.after(() => page.dispose());
  assertChatPageHealthy(page);
  page.chatTab().click();

  page.state.chat = () => jsonResponse({error: {code: 'MISSING_API_KEY', detail: SECRET_DECOY}}, 400);
  page.chatInput().value = '帮我写一句口号';
  page.chatSend().click();
  await settle(() => page.chatStatus().textContent.length > 0 && !/正在等待回复/.test(page.chatStatus().textContent),
    '失败后状态行应显示错误提示（而非等待文案）');
  const zhStatus = page.chatStatus().textContent;
  assert.match(zhStatus, /MINIMAX_API_KEY/, 'MISSING_API_KEY 的中文提示应说明需配置 MINIMAX_API_KEY');
  assert.match(zhStatus, /\.env/, 'MISSING_API_KEY 的中文提示应说明需在项目根 .env 配置');
  assert.match(zhStatus, /重启/, '提示应说明修改 .env 后需重启后台');
  assert.equal(page.chatMessages().length, 0, '失败不应追加任何消息（含半截回复）');
  assert.equal(page.chatInput().value, '帮我写一句口号', '失败后输入内容应保留在输入框便于重发');
  assert.equal(page.chatSend().disabled, false, '失败后发送按钮应恢复可用');
  assert.doesNotMatch(page.serializeText(), new RegExp(SECRET_DECOY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    '上游响应中的附加字段（含疑似密钥片段）不得渲染进 DOM');

  page.state.chat = () => jsonResponse({error: {code: 'CHAT_FAILED'}}, 502);
  page.chatSend().click();
  await settle(() => page.chatStatus().textContent.length > 0 && !/正在等待回复/.test(page.chatStatus().textContent),
    'CHAT_FAILED 后状态行应更新为失败提示');
  const failedStatus = page.chatStatus().textContent;
  assert.match(failedStatus, /[\u3400-\u9fff]/, 'CHAT_FAILED 应映射为可理解的中文提示');
  assert.doesNotMatch(failedStatus, /undefined/, '提示文案不得出现 undefined');

  page.$('language-toggle').click();
  const enStatus = page.chatStatus().textContent;
  assert.ok(enStatus.length > 0, '切换英文后错误提示应重渲染为英文文案');
  assert.doesNotMatch(enStatus, /[\u3400-\u9fff]/, '英文提示不应残留中文');
  page.$('language-toggle').click();
  assert.match(page.chatStatus().textContent, /[\u3400-\u9fff]/, '切回中文后提示应恢复中文');

  page.state.chat = () => jsonResponse({reply: '恢复后的回复'});
  page.chatSend().click();
  await settle(() => page.chatMessages().length === 2, '失败场景结束后应能继续发送并收到回复');
  assert.equal(page.chatMessages()[0].textContent, '帮我写一句口号', '恢复发送应保留原输入文本作为用户消息');
  assert.equal(page.chatMessages()[1].textContent, '恢复后的回复', '恢复发送应显示新回复');
  assert.deepEqual(page.takeErrors(), [], '失败与恢复过程均不应产生未捕获错误');
});

test('TC-06 不变量：空输入不产生记录或请求；等待期间重复发送被禁止', async t => {
  guardChatPrerequisites();
  const page = openPage();
  t.after(() => page.dispose());
  assertChatPageHealthy(page);
  page.chatTab().click();

  page.chatSend().click(); // 空输入直接点击发送
  await turn();
  assert.equal(page.chatPosts().length, 0, '空输入点击发送不应发出网络请求');
  assert.equal(page.chatMessages().length, 0, '空输入不应产生任何消息记录');
  assert.doesNotMatch(page.chatStatus().textContent, /失败|等待/, '空输入不应触发失败或等待提示');

  const hold = deferred();
  page.state.chat = () => hold.promise;
  page.chatInput().value = '等待期的问题';
  page.chatSend().click();
  await settle(() => page.chatPosts().length === 1, '输入后点击发送应发出一次请求');
  assert.equal(page.chatSend().disabled, true, '等待回复期间发送按钮应处于禁用态');
  page.chatSend().click(); // 等待期间重复点击
  await turn();
  assert.equal(page.chatPosts().length, 1, '等待期间重复发送不得产生第二次请求');

  hold.resolve(jsonResponse({reply: '单次回复'}));
  await settle(() => page.chatMessages().length === 2, '等待结束后应正常显示消息');
  assert.deepEqual(page.chatMessages().map(m => m.textContent), ['等待期的问题', '单次回复'],
    '解除等待后应恰好显示一次问答');
  assert.deepEqual(page.takeErrors(), [], '不变量验证过程不应产生未捕获错误');
});
