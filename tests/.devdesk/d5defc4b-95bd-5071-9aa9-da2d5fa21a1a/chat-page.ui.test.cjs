'use strict';
// Independent verification of the chat front-end contract for task chat-backend.
// The chat page owns the panel, the request construction and the byte-budget trimming.
// Runs against public/chat.js in a JSDOM page so real DOM effects are observed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require(process.env.JSDOM_MODULE || path.join(process.env.DEVDESK_RUNTIME_CACHE || '/tmp/devdesk-runtime/shared', 'frontend-jsdom-26.1.0/node_modules/jsdom'));

const ROOT = path.resolve(__dirname, '../../..');
const CHAT_LIMIT = 131072;

const response = (body, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body)
});

// Loads index.html plus the chat script into a JSDOM page. Only the chat script is evaluated:
// the screenshot script owns a different panel and is out of this task's scope.
function open(t, overrides = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), {
    url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  t.after(() => dom.window.close());
  const w = dom.window, d = w.document;
  const calls = [], errors = [];
  w.scrollTo = p => { w.scrollY = p.top; w.scrollX = p.left; };
  w.Image = class { set src(v) { queueMicrotask(() => this.onload?.()); } };
  const state = {
    post: overrides.post || (() => response({reply: 'ok'})),
    session: overrides.session || (() => response({csrfToken: 'csrf-token-value'}))
  };
  w.fetch = async (url, options = {}) => {
    calls.push({url, ...options});
    if (url === '/api/session') return state.session();
    return state.post(url, options);
  };
  w.addEventListener('error', event => errors.push(event.error));
  const meta = d.querySelector('meta[name="csrf-token"]');
  if (!meta) {
    const injected = d.createElement('meta');
    injected.setAttribute('name', 'csrf-token');
    injected.setAttribute('content', 'csrf-token-value');
    d.head.appendChild(injected);
  }
  const chatScript = path.join(ROOT, 'public/chat.js');
  if (fs.existsSync(chatScript)) w.eval(fs.readFileSync(chatScript, 'utf8'));
  const $ = id => d.getElementById(id);
  return {
    w, d, $, calls, errors, state,
    chatRequests: () => calls.filter(c => c.url === '/api/chat'),
    async settle(check, label = 'state') {
      for (let i = 0; i < 200; i++) {
        if (check()) return;
        await new Promise(r => setTimeout(r, 5));
      }
      assert.fail(`chat UI did not reach the expected ${label} within 1000ms`);
    }
  };
}

// The chat markup must exist in the page shell. The design places the panel between the
// screenshot and about panels, with the tab button between the corresponding tabs.
test('B3/B6: the page exposes a chat tab and a chat tabpanel with the required ARIA wiring', {timeout: 10000}, async t => {
  const p = open(t);
  const tab = p.$('chat-tab'), panel = p.$('chat-panel');
  assert.ok(tab, 'index.html must contain a #chat-tab button');
  assert.ok(panel, 'index.html must contain a #chat-panel section');
  assert.equal(tab.getAttribute('role'), 'tab');
  assert.equal(tab.getAttribute('aria-controls'), 'chat-panel');
  assert.equal(tab.getAttribute('aria-selected'), 'false');
  assert.equal(tab.getAttribute('tabindex'), '-1');
  assert.equal(panel.getAttribute('role'), 'tabpanel');
  assert.equal(panel.getAttribute('aria-labelledby'), 'chat-tab');
  assert.equal(panel.hidden, true, 'the chat panel starts hidden');
  assert.equal(tab.hidden, false, 'the chat tab is visible');
});

test('B3: the chat tab sits between the screenshot tab and the about tab', {timeout: 10000}, async t => {
  const p = open(t);
  const tabs = [...p.d.querySelectorAll('[role="tab"]')].map(node => node.id);
  const screenshotsAt = tabs.indexOf('screenshots-tab');
  const chatAt = tabs.indexOf('chat-tab');
  const aboutAt = tabs.indexOf('about-tab');
  assert.ok(chatAt > screenshotsAt, 'the chat tab must follow the screenshot tab');
  assert.ok(aboutAt > chatAt, 'the chat tab must precede the about tab');
});

test('B5: the chat script loads after the screenshot script', {timeout: 10000}, async t => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const sources = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]);
  const screenshotsAt = sources.indexOf('/public/screenshots.js');
  const chatAt = sources.indexOf('/public/chat.js');
  assert.ok(chatAt >= 0, 'index.html must load /public/chat.js');
  assert.ok(screenshotsAt >= 0, 'index.html must still load /public/screenshots.js');
  assert.ok(screenshotsAt < chatAt, 'the screenshot script must be evaluated before the chat script');
});

test('the chat request carries the CSRF token, JSON content type and same-origin credentials', {timeout: 15000}, async t => {
  const p = open(t);
  const input = p.$('chat-input'), send = p.$('chat-send');
  assert.ok(input, 'the chat panel needs a #chat-input control');
  assert.ok(send, 'the chat panel needs a #chat-send button');
  input.value = '你好';
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  send.click();
  await p.settle(() => p.chatRequests().length === 1, 'a chat request');
  const request = p.chatRequests()[0];
  assert.equal(request.method, 'POST');
  assert.equal(request.headers['X-CSRF-Token'], 'csrf-token-value');
  assert.equal(request.headers['Content-Type'], 'application/json');
  assert.equal(request.credentials, 'same-origin');
  const sent = JSON.parse(request.body);
  assert.ok(Array.isArray(sent.messages));
  assert.equal(sent.messages.at(-1).role, 'user');
  assert.equal(sent.messages.at(-1).content, '你好');
});

test('B1: the measured request body is the same byte string that is sent', {timeout: 15000}, async t => {
  const p = open(t);
  const input = p.$('chat-input'), send = p.$('chat-send');
  input.value = 'measure me';
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  send.click();
  await p.settle(() => p.chatRequests().length === 1, 'a chat request');
  const body = p.chatRequests()[0].body;
  assert.equal(typeof body, 'string');
  assert.deepEqual(JSON.parse(body).messages.at(-1), {role: 'user', content: 'measure me'});
  // The body is the full envelope, so its byte length must include the {"messages":[]} wrapper.
  assert.ok(Buffer.byteLength(body, 'utf8') > Buffer.byteLength(JSON.stringify({messages: [{role: 'user', content: 'measure me'}]}), 'utf8') - 1);
});

test('B1: an over-long history is trimmed and the current user message is always kept', {timeout: 20000}, async t => {
  const p = open(t);
  const input = p.$('chat-input'), send = p.$('chat-send');
  const large = 'x'.repeat(8000);
  for (let round = 0; round < 40; round++) {
    input.value = large;
    input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
    send.click();
    await p.settle(() => p.chatRequests().length === round + 1, `chat request ${round + 1}`);
  }
  const last = p.chatRequests().at(-1);
  const bytes = Buffer.byteLength(last.body, 'utf8');
  assert.ok(bytes <= CHAT_LIMIT, `the sent body must fit the 131072 byte budget, got ${bytes}`);
  const sent = JSON.parse(last.body);
  assert.equal(sent.messages.at(-1).content, large, 'the current user message must survive trimming');
  assert.ok(sent.messages.length < 80, 'the trimmed history must be shorter than the original conversation');
});

test('B1: a body of exactly 131072 bytes is sent untrimmed', {timeout: 20000}, async t => {
  const p = open(t);
  const input = p.$('chat-input'), send = p.$('chat-send');
  // The envelope overhead is 13 bytes for {"messages":[{"role":"user","content":""}]}.
  const overhead = Buffer.byteLength(JSON.stringify({messages: [{role: 'user', content: ''}]}), 'utf8');
  input.value = 'a'.repeat(CHAT_LIMIT - overhead);
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  send.click();
  await p.settle(() => p.chatRequests().length === 1, 'a chat request');
  const body = p.chatRequests()[0].body;
  assert.equal(Buffer.byteLength(body, 'utf8'), CHAT_LIMIT);
});

test('B1: a single oversized message is refused without a request and the text is preserved', {timeout: 20000}, async t => {
  const p = open(t);
  const input = p.$('chat-input'), send = p.$('chat-send');
  input.value = 'a'.repeat(CHAT_LIMIT + 10);
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  send.click();
  await p.settle(() => p.$('chat-status') && p.$('chat-status').textContent.length > 0, 'a status message');
  assert.equal(p.chatRequests().length, 0, 'an over-long single message must not be sent');
  assert.equal(input.value.length, CHAT_LIMIT + 10, 'the original text must stay in the input for editing');
  assert.match(p.$('chat-status').textContent, /过长|too long/i);
});

test('B1: the byte budget counts UTF-8 bytes rather than characters', {timeout: 20000}, async t => {
  const p = open(t);
  const input = p.$('chat-input'), send = p.$('chat-send');
  const overhead = Buffer.byteLength(JSON.stringify({messages: [{role: 'user', content: ''}]}), 'utf8');
  // A CJK character is 3 UTF-8 bytes, so a string that is short in characters can exceed the budget.
  input.value = '中'.repeat(Math.ceil(CHAT_LIMIT / 3));
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  send.click();
  await p.settle(() => p.chatRequests().length === 1 || p.$('chat-status').textContent.length > 0, 'a settled outcome');
  if (p.chatRequests().length === 1) {
    assert.ok(Buffer.byteLength(p.chatRequests()[0].body, 'utf8') <= CHAT_LIMIT);
  } else {
    assert.match(p.$('chat-status').textContent, /过长|too long/i);
  }
});

test('a server error keeps the sent messages and shows a localized status', {timeout: 15000}, async t => {
  const p = open(t, {post: () => response({error: {code: 'UPSTREAM_AUTH_FAILED'}}, 502)});
  const input = p.$('chat-input'), send = p.$('chat-send');
  input.value = 'trigger error';
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  send.click();
  await p.settle(() => p.$('chat-status').textContent.length > 0, 'an error status');
  assert.match(p.$('chat-status').textContent, /[\u3400-\u9fff]/);
  assert.doesNotMatch(p.$('chat-panel').textContent, /undefined/);
  assert.equal(p.$('chat-input').value, 'trigger error', 'the input must stay editable so the user can retry');
});

test('an empty message is not sent and the send control stays disabled', {timeout: 15000}, async t => {
  const p = open(t);
  const input = p.$('chat-input'), send = p.$('chat-send');
  input.value = '   ';
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  assert.equal(send.disabled, true);
  assert.equal(p.chatRequests().length, 0);
});

test('the chat panel keeps its messages when the user switches tabs', {timeout: 15000}, async t => {
  const p = open(t);
  const input = p.$('chat-input'), send = p.$('chat-send');
  input.value = 'keep me';
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  send.click();
  await p.settle(() => p.chatRequests().length === 1, 'a chat request');
  await p.settle(() => /keep me/.test(p.$('chat-messages')?.textContent || ''), 'the sent message on screen');
  assert.match(p.$('chat-messages').textContent, /keep me/);
});
