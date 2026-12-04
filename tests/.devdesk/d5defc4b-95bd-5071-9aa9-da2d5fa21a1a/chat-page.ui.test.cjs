'use strict';
// Independent verification of the chat front-end contract for task chat-backend.
// The chat page owns the panel, the request construction and the byte-budget trimming.
//
// The page is loaded the way production loads it: index.html plus the scripts it references,
// in document order. The script source is resolved per element, so each referenced file is
// evaluated exactly once and an unknown reference is an error rather than a silent skip.
// This is what makes the tab wiring, the about-panel description and the language
// re-render observable rather than assumed.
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

// Resolves a script element's src to a file in the project. Only the known project scripts
// resolve; anything else is an error so a broken reference cannot pass silently.
function resolveScript(src) {
  const known = {
    '/public/screenshots.js': path.join(ROOT, 'public/screenshots.js'),
    '/public/chat.js': path.join(ROOT, 'public/chat.js')
  };
  const file = known[src];
  if (!file) throw new Error(`unexpected script reference: ${src}`);
  if (!fs.existsSync(file)) throw new Error(`missing script file: ${file}`);
  return file;
}

// Loads index.html plus the scripts it references, in document order.
function open(t, overrides = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), {
    url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  t.after(() => dom.window.close());
  const w = dom.window, d = w.document;
  const calls = [], errors = [], evaluated = [];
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

  // The real page injects the CSRF meta tag server-side. Supply the same token so the chat
  // client reads it from the meta element exactly as production does.
  if (!d.querySelector('meta[name="csrf-token"]')) {
    const injected = d.createElement('meta');
    injected.setAttribute('name', 'csrf-token');
    injected.setAttribute('content', 'csrf-token-value');
    d.head.appendChild(injected);
  }

  for (const script of d.querySelectorAll('script')) {
    if (script.src) {
      const file = resolveScript(script.getAttribute('src'));
      evaluated.push(file);
      w.eval(fs.readFileSync(file, 'utf8'));
    } else {
      w.eval(script.textContent);
    }
  }

  const $ = id => d.getElementById(id);
  return {
    w, d, $, calls, errors, state, evaluated,
    chatRequests: () => calls.filter(c => c.url === '/api/chat'),
    chatMessages: () => [...d.querySelectorAll('#chat-messages .chat-message')].map(n => n.textContent),
    async settle(check, label = 'state') {
      for (let i = 0; i < 200; i++) {
        if (check()) return;
        await new Promise(r => setTimeout(r, 5));
      }
      assert.fail(`chat UI did not reach the expected ${label} within 1000ms`);
    }
  };
}

// Returns the chat controls, asserting they exist. A missing control is a business
// assertion failure, not a null dereference: the feature is simply not delivered yet.
function controls(p) {
  const input = p.$('chat-input'), button = p.$('chat-send');
  assert.ok(input, 'the chat panel needs a #chat-input control');
  assert.ok(button, 'the chat panel needs a #chat-send button');
  return {input, button};
}

// Sends the text in the chat input and waits until the request has been issued.
async function send(p, text) {
  const {input, button} = controls(p);
  input.value = text;
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  const before = p.chatRequests().length;
  button.click();
  await p.settle(() => p.chatRequests().length > before, 'a chat request');
  return p.chatRequests().at(-1);
}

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

test('B3: the chat panel sits between the screenshot panel and the about panel', {timeout: 10000}, async t => {
  const p = open(t);
  const panels = [...p.d.querySelectorAll('[role="tabpanel"]')].map(node => node.id);
  const screenshotsAt = panels.indexOf('screenshots-panel');
  const chatAt = panels.indexOf('chat-panel');
  const aboutAt = panels.indexOf('about-panel');
  assert.ok(chatAt > screenshotsAt, 'the chat panel must follow the screenshot panel');
  assert.ok(aboutAt > chatAt, 'the chat panel must precede the about panel');
});

test('B5: the chat script loads after the screenshot script and each script runs once', {timeout: 10000}, async t => {
  const p = open(t);
  const chatFile = path.join(ROOT, 'public/chat.js');
  const screenshotsFile = path.join(ROOT, 'public/screenshots.js');
  assert.ok(p.evaluated.includes(chatFile), 'chat.js must be evaluated');
  assert.ok(p.evaluated.includes(screenshotsFile), 'screenshots.js must be evaluated');
  assert.ok(p.evaluated.indexOf(screenshotsFile) < p.evaluated.indexOf(chatFile),
    'the screenshot script must be evaluated before the chat script');
  assert.equal(p.evaluated.filter(file => file === chatFile).length, 1, 'chat.js must run exactly once');
  assert.equal(p.evaluated.filter(file => file === screenshotsFile).length, 1, 'screenshots.js must run exactly once');
});

test('B5: the chat script is loaded from the page and the screenshot script is still loaded', {timeout: 10000}, async t => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const sources = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]);
  const screenshotsAt = sources.indexOf('/public/screenshots.js');
  const chatAt = sources.indexOf('/public/chat.js');
  assert.ok(chatAt >= 0, 'index.html must load /public/chat.js');
  assert.ok(screenshotsAt >= 0, 'index.html must still load /public/screenshots.js');
  assert.ok(screenshotsAt < chatAt, 'the screenshot script must be evaluated before the chat script');
  assert.equal(sources.filter(src => src === '/public/chat.js').length, 1, 'the chat script must be referenced once');
});

test('B5: the about panel describes the chat tab instead of rendering undefined', {timeout: 10000}, async t => {
  const p = open(t);
  const entry = p.d.querySelector('#about-panel details[data-tab-id="chat-tab"]');
  assert.ok(entry, 'the about panel needs a chat-tab entry');
  const description = entry.querySelector('p').textContent;
  assert.ok(description.length > 0, 'the chat-tab description must not be empty');
  assert.doesNotMatch(description, /undefined/, 'the chat-tab description must be defined');
  assert.match(description, /chat|聊天/i);
});

test('B5: switching the language updates the chat tab label and the about description', {timeout: 10000}, async t => {
  const p = open(t);
  const tab = p.$('chat-tab');
  assert.ok(tab, 'index.html must contain a #chat-tab button');
  const entry = p.d.querySelector('#about-panel details[data-tab-id="chat-tab"] p');
  assert.ok(entry, 'the about panel needs a chat-tab description paragraph');
  const chinese = entry.textContent;
  p.$('language-toggle').click();
  assert.notEqual(tab.textContent, '聊天', 'the chat tab label must follow the language');
  assert.match(tab.textContent, /chat/i);
  assert.notEqual(entry.textContent, chinese, 'the chat-tab description must follow the language');
  assert.doesNotMatch(entry.textContent, /undefined/);
  p.$('language-toggle').click();
  assert.equal(entry.textContent, chinese, 'the description must round-trip');
});

test('the chat request carries the CSRF token, JSON content type and same-origin credentials', {timeout: 15000}, async t => {
  const p = open(t);
  const request = await send(p, '你好');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers['X-CSRF-Token'], 'csrf-token-value');
  assert.equal(request.headers['Content-Type'], 'application/json');
  assert.equal(request.credentials, 'same-origin');
  const sent = JSON.parse(request.body);
  assert.ok(Array.isArray(sent.messages));
  assert.equal(sent.messages.at(-1).role, 'user');
  assert.equal(sent.messages.at(-1).content, '你好');
});

test('the chat request body is the complete messages envelope', {timeout: 15000}, async t => {
  const p = open(t);
  const request = await send(p, 'measure me');
  const body = request.body;
  assert.equal(typeof body, 'string');
  assert.deepEqual(Object.keys(JSON.parse(body)), ['messages'], 'the body carries only the messages envelope');
  assert.deepEqual(JSON.parse(body).messages.at(-1), {role: 'user', content: 'measure me'});
});

test('B1: an over-long history is trimmed and the current user message is always kept', {timeout: 20000}, async t => {
  const p = open(t);
  const large = 'x'.repeat(8000);
  for (let round = 0; round < 40; round++) {
    const before = p.chatRequests().length;
    const {input, button} = controls(p);
    input.value = large;
    input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
    button.click();
    await p.settle(() => p.chatRequests().length > before, `chat request ${round + 1}`);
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
  // The envelope overhead is the serialized size of {"messages":[{"role":"user","content":""}]}.
  const overhead = Buffer.byteLength(JSON.stringify({messages: [{role: 'user', content: ''}]}), 'utf8');
  const request = await send(p, 'a'.repeat(CHAT_LIMIT - overhead));
  assert.equal(Buffer.byteLength(request.body, 'utf8'), CHAT_LIMIT);
});

test('B1: a single oversized message is refused without a request and the text is preserved', {timeout: 20000}, async t => {
  const p = open(t);
  const text = 'a'.repeat(CHAT_LIMIT + 10);
  const {input, button} = controls(p);
  input.value = text;
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  button.click();
  await p.settle(() => p.$('chat-status') && p.$('chat-status').textContent.length > 0, 'a status message');
  assert.equal(p.chatRequests().length, 0, 'an over-long single message must not be sent');
  assert.equal(input.value.length, CHAT_LIMIT + 10, 'the original text must stay in the input for editing');
  assert.match(p.$('chat-status').textContent, /过长|too long/i);
});

test('B1: the byte budget counts UTF-8 bytes rather than characters', {timeout: 20000}, async t => {
  const p = open(t);
  const overhead = Buffer.byteLength(JSON.stringify({messages: [{role: 'user', content: ''}]}), 'utf8');
  // A CJK character is 3 UTF-8 bytes, so a string that is short in characters can exceed the budget.
  const text = '中'.repeat(Math.ceil(CHAT_LIMIT / 3));
  const {input, button} = controls(p);
  input.value = text;
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  const before = p.chatRequests().length;
  button.click();
  await p.settle(() => p.chatRequests().length > before || p.$('chat-status').textContent.length > 0, 'a settled outcome');
  if (p.chatRequests().length > before) {
    assert.ok(Buffer.byteLength(p.chatRequests().at(-1).body, 'utf8') <= CHAT_LIMIT);
  } else {
    assert.match(p.$('chat-status').textContent, /过长|too long/i);
  }
});

test('B1: a multibyte history is trimmed by bytes, keeping the conversation a valid dialogue', {timeout: 20000}, async t => {
  const p = open(t);
  const text = '中'.repeat(8000);
  for (let round = 0; round < 20; round++) {
    const before = p.chatRequests().length;
    const {input, button} = controls(p);
    input.value = text;
    input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
    button.click();
    await p.settle(() => p.chatRequests().length > before, `chat request ${round + 1}`);
  }
  const sent = JSON.parse(p.chatRequests().at(-1).body);
  assert.equal(sent.messages.at(-1).content, text, 'the current user message must survive trimming');
  assert.ok(Buffer.byteLength(p.chatRequests().at(-1).body, 'utf8') <= CHAT_LIMIT);
  // A trimmed history must remain a well-formed dialogue: user and assistant alternate.
  for (const message of sent.messages) {
    assert.ok(['user', 'assistant'].includes(message.role), 'only user and assistant roles survive');
    assert.equal(typeof message.content, 'string');
  }
  assert.equal(sent.messages[0].role, 'user', 'the trimmed history starts with a user turn');
});

test('a server error keeps the sent messages and shows a localized status', {timeout: 15000}, async t => {
  const p = open(t, {post: () => response({error: {code: 'UPSTREAM_AUTH_FAILED'}}, 502)});
  const {input, button} = controls(p);
  input.value = 'trigger error';
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  button.click();
  await p.settle(() => p.$('chat-status').textContent.length > 0, 'an error status');
  assert.match(p.$('chat-status').textContent, /[\u3400-\u9fff]/);
  assert.doesNotMatch(p.$('chat-panel').textContent, /undefined/);
  assert.equal(p.$('chat-input').value, 'trigger error', 'the input must stay editable so the user can retry');
});

test('a missing key is reported without leaking the key and allows a retry', {timeout: 15000}, async t => {
  const p = open(t, {post: () => response({error: {code: 'NO_API_KEY'}}, 500)});
  const {input, button} = controls(p);
  input.value = 'needs a key';
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  button.click();
  await p.settle(() => p.$('chat-status').textContent.length > 0, 'a status message');
  assert.match(p.$('chat-status').textContent, /[\u3400-\u9fff]/);
  assert.doesNotMatch(p.$('chat-panel').textContent, /undefined/);
  assert.equal(button.disabled, false, 'the send control is usable again after the failure');
});

test('the client error codes are localized in both languages', {timeout: 15000}, async t => {
  const codes = ['PAYLOAD_TOO_LARGE', 'NO_API_KEY', 'UPSTREAM_AUTH_FAILED', 'UPSTREAM_TIMEOUT',
    'UPSTREAM_INVALID', 'UPSTREAM_FAILED', 'CHAT_CONTEXT_LIMIT', 'NETWORK'];
  for (const code of codes) {
    const p = open(t, {post: () => response({error: {code}}, 500)});
    const {input, button} = controls(p);
    input.value = 'code probe';
    input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
    button.click();
    await p.settle(() => p.$('chat-status').textContent.length > 0, `a status for ${code}`);
    const chinese = p.$('chat-status').textContent;
    assert.match(chinese, /[\u3400-\u9fff]/, `${code} must have a Chinese message`);
    assert.doesNotMatch(chinese, /undefined/, `${code} must not render undefined`);
    p.$('language-toggle').click();
    const english = p.$('chat-status').textContent;
    assert.ok(english.length > 0, `${code} must have an English message`);
    assert.doesNotMatch(english, /[\u3400-\u9fff]/, `${code} must switch to English`);
    assert.doesNotMatch(english, /undefined/, `${code} must not render undefined`);
  }
});

test('an empty message is not sent and the send control stays disabled', {timeout: 15000}, async t => {
  const p = open(t);
  const {input, button} = controls(p);
  input.value = '   ';
  input.dispatchEvent(new p.w.Event('input', {bubbles: true}));
  assert.equal(button.disabled, true);
  assert.equal(p.chatRequests().length, 0);
});

test('the chat panel keeps its messages when the user switches tabs', {timeout: 15000}, async t => {
  const p = open(t);
  await send(p, 'keep me');
  await p.settle(() => /keep me/.test(p.$('chat-messages')?.textContent || ''), 'the sent message on screen');
  // Switch away and back through the real tab buttons.
  p.$('welcome-tab').click();
  assert.equal(p.$('chat-panel').hidden, true);
  p.$('chat-tab').click();
  assert.equal(p.$('chat-panel').hidden, false);
  assert.match(p.$('chat-messages').textContent, /keep me/, 'the conversation survives a tab switch');
});

test('the chat panel is reachable by keyboard navigation in the tab ring', {timeout: 15000}, async t => {
  const p = open(t);
  const press = (node, key) => node.dispatchEvent(new p.w.KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));
  p.$('screenshots-tab').focus();
  press(p.$('screenshots-tab'), 'ArrowRight');
  assert.equal(p.d.activeElement, p.$('chat-tab'), 'ArrowRight from the screenshot tab reaches the chat tab');
  assert.equal(p.$('chat-panel').hidden, false, 'the chat panel becomes visible');
  assert.equal(p.$('chat-tab').getAttribute('aria-selected'), 'true');
  assert.equal(p.$('chat-tab').tabIndex, 0);
});

test('the chat page does not break the existing screenshot panel', {timeout: 15000}, async t => {
  const p = open(t);
  p.$('screenshots-tab').click();
  await p.settle(() => !p.$('reload-screenshots').disabled, 'the screenshot history read to settle');
  assert.equal(p.$('screenshots-panel').hidden, false);
  const chatPanel = p.$('chat-panel');
  assert.ok(chatPanel, 'index.html must contain a #chat-panel section');
  assert.equal(chatPanel.hidden, true, 'only one panel is visible at a time');
  assert.deepEqual(p.errors, [], 'loading both scripts must not raise a page error');
});
