'use strict';
// Independent assertions for Task chat-history-display (AC-2 ~ AC-4).
// Baseline expectation: these fail because the old baseline still renders
// 「暂无聊天历史」/「无更多历史记录」 (and their English variants) in the
// #chat-history-status slot. Import, dependency or environment faults are not
// business failures and must be reported separately.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  loadChatPage, openChatTab, waitFor, seedTurns, assertNoDeletedText
} = require('./harness.cjs');

test('AC-2: empty history shows no empty-state text in zh and en after load settles', async () => {
  const page = loadChatPage({ seed: [] });
  await openChatTab(page);
  const slot = page.historyStatus();
  assert.ok(slot, 'history status slot must exist');
  assert.equal(slot.textContent, '', 'zh: status slot must be empty on an empty history store');
  assertNoDeletedText(page.historyContainer());

  page.app.language = 'en';
  page.app.renderLanguage();
  assert.equal(slot.textContent, '', 'en: status slot must be empty on an empty history store');
  assertNoDeletedText(page.historyContainer());
});

test('AC-3: existing history plus a new sent round render with no empty-state text', async () => {
  const seed = seedTurns(2);
  const page = loadChatPage({ seed });
  await openChatTab(page);

  const history = page.historyContainer();
  const bubbles = history.querySelectorAll('.history-bubble').map(b => b.textContent);
  for (const turn of seed) {
    assert.ok(bubbles.includes(turn.input) && bubbles.includes(turn.reply),
      'existing history bubbles must stay visible: ' + turn.input);
  }
  const slot = page.historyStatus();
  assert.ok(slot, 'history status slot must exist');
  assert.equal(slot.textContent, '', 'zh: no status text may remain once history is loaded');

  // Continue on the same page without reload: send a new round.
  const reply = '新的模型回复';
  page.sandbox.fetch = async () => ({ ok: true, json: async () => ({ reply }) });
  page.ids['chat-input'].value = '新的用户消息';
  page.ids['chat-send'].dispatch('click');
  await waitFor(() => page.ids['chat-messages'].children.some(c => c.textContent === reply),
    2000, 'new assistant bubble');

  const chatTexts = page.ids['chat-messages'].children.map(c => c.textContent);
  assert.ok(chatTexts.includes('新的用户消息') && chatTexts.includes(reply),
    'new sent round must appear in the live chat list');

  const afterSend = history.querySelectorAll('.history-bubble').map(b => b.textContent);
  assert.ok(afterSend.includes('新的用户消息') && afterSend.includes(reply),
    'archived new round must join the open history view');
  assert.equal(slot.textContent, '', 'zh: no empty/exhausted text after sending');
  assertNoDeletedText(history);

  page.app.language = 'en';
  page.app.renderLanguage();
  assert.equal(slot.textContent, '', 'en: no empty/exhausted text after sending');
  assertNoDeletedText(history);
});

test('AC-4: history read to the end shows no exhausted text and stops re-reading on scroll', async () => {
  const total = 23;
  const page = loadChatPage({ seed: seedTurns(total) });
  await openChatTab(page);

  const history = page.historyContainer();
  const bubbles = history.querySelectorAll('.history-bubble');
  assert.equal(bubbles.length, total * 2, 'all seeded turns must be loaded once the store is read out');
  assert.ok(bubbles.some(b => b.textContent === '历史输入1'), 'oldest turn must be readable');

  const slot = page.historyStatus();
  assert.ok(slot, 'history status slot must exist');
  assert.equal(slot.textContent, '', 'zh: no exhausted notice when history is fully loaded');
  assertNoDeletedText(history);

  page.app.language = 'en';
  page.app.renderLanguage();
  assert.equal(slot.textContent, '', 'en: no exhausted notice when history is fully loaded');

  // Continued scrolling at the end of the store must not trigger further reads.
  const readsBefore = page.stats.cursorOpens;
  for (let i = 0; i < 5; i += 1) {
    history.dispatch('scroll');
    await new Promise(r => setTimeout(r, 10));
  }
  await new Promise(r => setTimeout(r, 20));
  assert.equal(page.stats.cursorOpens, readsBefore, 'scrolling after exhaustion must not re-read older pages');
  assert.equal(slot.textContent, '', 'status stays empty after extra scrolling');
});
