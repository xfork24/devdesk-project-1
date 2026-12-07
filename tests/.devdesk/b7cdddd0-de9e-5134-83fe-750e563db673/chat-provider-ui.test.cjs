'use strict';
// Independent test: chat model selection UI contract (AC-1, AC-2, AC-3, AC-4 local side).
// Reads the real index.html and public/chat.js shipped in the repository and
// asserts the provider -> key -> list -> model flow replaced the endpoint input.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const chatJs = fs.readFileSync(path.join(root, 'public', 'chat.js'), 'utf8');

test('AC-1/AC-3: page offers exactly the two China providers and no endpoint input', () => {
  // Exactly two provider choices with the frozen provider ids.
  const select = html.match(/<select\b[^>]*id="[^"]*provider[^"]*"[^>]*>([\s\S]*?)<\/select>/i);
  assert.ok(select, 'provider <select> control must exist');
  const options = [...select[1].matchAll(/<option\b([^>]*)>/gi)].map(m => m[1]);
  const values = options.map(a => (a.match(/value="([^"]*)"/) || [])[1]);
  assert.deepEqual(values.filter(Boolean).sort(), ['minimax-cn', 'zhipu-cn'],
    'only zhipu-cn and minimax-cn may be selectable');
  const joined = options.join('\n');
  assert.match(joined, /智谱|Zhipu|BigModel/i, 'zhipu option labeled');
  assert.match(joined, /MiniMax/i, 'minimax option labeled');

  // No endpoint / API address input remains in any form state.
  assert.doesNotMatch(html, /<input\b[^>]*(?:id|name)="[^"]*(?:endpoint|base[-_]?url|api[-_]?url)[^"]*"/i,
    'no endpoint/url input may remain');
  assert.doesNotMatch(html, /<input\b[^>]*type="url"/i, 'no url-typed input');
  assert.ok(!/api[- ]?地址|服务地址|Endpoint/i.test(html.replace(/<!--[\s\S]*?-->/g, '')),
    'no endpoint wording on visible page copy');
});

test('AC-2: API key input is present, secret-typed and gated until a provider is chosen', () => {
  const key = html.match(/<input\b([^>]*)>/gi)
    ?.map(m => m.match(/<input\b([^>]*)>/i)[1])
    .find(a => /(?:id|name)="[^"]*(?:api[-_]?key|provider[-_]?key|key)[^"]*"/i.test(a));
  assert.ok(key, 'API key input must exist');
  assert.match(key, /type="password"/i, 'API key input must be masked');
  // Key entry must be hidden/absent until a provider is selected (initial state).
  const keyNode = html.match(new RegExp('<input[^>]*' + key.trim().split(/\s+/)[0].replace(/[">]/g, m => '\\' + m) + '[^>]*>', 'i'));
  const initial = html.slice(0, keyNode ? keyNode.index : html.length);
  // The whole form starts without a chosen provider; the key input must not be usable initially.
  assert.ok(/\bhidden\b|disabled/i.test(keyNode ? keyNode[0] : ''), 'key input hidden or disabled initially');
  assert.ok(!/selected\s+value="(?:zhipu|minimax)-cn"/i.test(initial), 'no provider preselected');
});

test('AC-4 local leg: page sends the key only as Authorization Bearer to /api/chat/models', () => {
  assert.match(chatJs, /\/api\/chat\/models/, 'page calls the model list route');
  assert.match(chatJs, /['"`]Authorization['"`]\s*[:=][^;\n]{0,80}Bearer/i,
    'model list request carries the key via Authorization Bearer');
  assert.match(chatJs, /providerId/, 'request body selects a provider by id');
  assert.ok(!/endpoint\s*:/.test(chatJs), 'page must not send an endpoint field anymore');
  assert.match(chatJs, /type="password"|type=\\"password\\ '|\.type\s*=\s*['"]password['"]/i,
    'key field rendered masked');
});

test('AC-2: blank key never triggers a model list request', () => {
  // Locate the fetch('/api/chat/models', ...) call site and require a key guard before it.
  const call = chatJs.indexOf('/api/chat/models');
  assert.ok(call >= 0);
  const guardWindow = chatJs.slice(Math.max(0, call - 4000), call);
  assert.ok(/apiKey|providerKey|key/i.test(guardWindow), 'key value is read near the list request');
  assert.ok(/if\s*\([^)]*(key|Key)[^)]*\)|\?\./.test(guardWindow),
    'a truthiness/emptiness guard on the key precedes the request');
});
