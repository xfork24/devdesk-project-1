'use strict';
// Independent tests for Task b7edd659-97ff-5d50-820f-e60d1fd93887
// "交付聊天 Tab 的 Endpoint 与 Model 选择".
// Coverage: AC-1 (endpoint validation/normalization), AC-2 (model list protocol),
// AC-4 (chat request routing, credentials isolation, default MiniMax fallback).
// Node built-ins only; the upstream provider is replaced with a recordable stub,
// so no external network is required.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PROVIDER_PATH = path.join(__dirname, '../../../backend/chat-provider.cjs');
let provider;
try {
  provider = require(PROVIDER_PATH);
} catch (error) {
  // Missing module is a valid Red (business behavior absent), not an env fault.
  provider = null;
}

function requireProvider() {
  assert.ok(provider, 'backend/chat-provider.cjs must be loadable');
  return provider;
}

// ---- recordable fetch stub ----------------------------------------------------

function recordedFetch(response) {
  const calls = [];
  const stub = async (url, options = {}) => {
    calls.push({url: String(url), options});
    if (typeof response === 'function') return response(calls.length, {url, options});
    return response;
  };
  stub.calls = calls;
  return stub;
}

function jsonResponse(body, init = {}) {
  const payload = JSON.stringify(body);
  return {
    ok: init.ok !== false,
    status: init.status || 200,
    redirected: !!init.redirected,
    url: init.url || '',
    headers: {get: name => (name.toLowerCase() === 'content-type' ? 'application/json' : null)},
    json: async () => JSON.parse(payload),
    text: async () => payload,
  };
}

// ---- AC-1: endpoint normalization and validation ------------------------------

test('AC-1 normalizes API base URL preserving provider prefix', async () => {
  const p = requireProvider();
  assert.equal(typeof p.normalizeEndpoint, 'function', 'normalizeEndpoint export');
  const normalized = await p.normalizeEndpoint('  https://provider.example/v1/  ');
  assert.equal(normalized, 'https://provider.example/v1');
});

test('AC-1 rejects invalid endpoint inputs with correctable errors', async () => {
  const p = requireProvider();
  const invalid = [
    'not-a-url',
    'https://user:pass@provider.example/v1', // embedded credentials
    'https://provider.example/v1?x=1',       // query
    'https://provider.example/v1#frag',      // fragment
    'ftp://provider.example/v1',             // unsupported scheme for public host
  ];
  for (const endpoint of invalid) {
    await assert.rejects(
      () => Promise.resolve().then(() => p.normalizeEndpoint(endpoint)),
      error => error instanceof Error,
      `expected rejection for ${endpoint}`
    );
  }
});

// ---- AC-2: model list protocol -------------------------------------------------

test('AC-2 fetches models via GET {endpoint}/models preserving order and deduping', async () => {
  const p = requireProvider();
  assert.equal(typeof p.listModels, 'function', 'listModels export');
  const fetch = recordedFetch(jsonResponse({data: [{id: 'b-model'}, {id: 'a-model'}, {id: 'b-model'}, {id: ''}]}));
  const result = await p.listModels('https://provider.example/v1', {fetch});
  assert.ok(result && typeof result === 'object', 'listModels returns a result object');
  assert.equal(result.endpoint, 'https://provider.example/v1', 'normalized endpoint echoed');
  assert.ok(Array.isArray(result.models), 'models is an array');
  assert.deepEqual(
    result.models.map(m => m.id),
    ['b-model', 'a-model'],
    'keeps provider order, dedupes, drops empty ids'
  );
  const call = fetch.calls[0];
  assert.ok(call, 'an upstream call was made');
  assert.equal(call.url, 'https://provider.example/v1/models', 'GET path appends /models to base URL');
  assert.equal(call.options.method, 'GET', 'model list uses GET');
});

test('AC-2 empty model list succeeds with empty array; invalid structure is an error', async () => {
  const p = requireProvider();
  const emptyFetch = recordedFetch(jsonResponse({data: []}));
  const empty = await p.listModels('https://provider.example/v1', {fetch: emptyFetch});
  assert.ok(empty && Array.isArray(empty.models) && empty.models.length === 0, 'data:[] is a success with []');
  const badFetch = recordedFetch(jsonResponse({data: 'nope'}));
  await assert.rejects(
    () => p.listModels('https://provider.example/v1', {fetch: badFetch}),
    error => error instanceof Error,
    'non-array data must fail'
  );
});

test('AC-2 upstream failure and redirects surface as list errors', async () => {
  const p = requireProvider();
  const failingFetch = recordedFetch(jsonResponse({error: {code: 'X'}}, {ok: false, status: 500}));
  await assert.rejects(
    () => p.listModels('https://provider.example/v1', {fetch: failingFetch}),
    error => error instanceof Error,
    'non-ok upstream response must fail'
  );
  const redirectFetch = recordedFetch(jsonResponse({data: [{id: 'm'}]}, {redirected: true}));
  await assert.rejects(
    () => p.listModels('https://provider.example/v1', {fetch: redirectFetch}),
    error => error instanceof Error,
    'redirects must be rejected'
  );
});

// ---- AC-4: chat request with custom provider -----------------------------------

test('AC-4 custom provider posts {model,messages} to {endpoint}/chat/completions with exact-URL credential', async () => {
  const p = requireProvider();
  assert.equal(typeof p.chatCompletion, 'function', 'chatCompletion export');
  const fetch = recordedFetch(jsonResponse({choices: [{message: {content: 'hello there'}}]}));
  const result = await p.chatCompletion(
    {endpoint: 'https://provider.example/v1', model: 'custom-model', messages: [{role: 'user', content: 'hi'}]},
    {fetch, apiKeys: {'https://provider.example/v1': 'test-key-123'}}
  );
  assert.ok(result && typeof result.reply === 'string' && result.reply.length > 0, 'reply text extracted');
  const call = fetch.calls[0];
  assert.ok(call, 'an upstream call was made');
  assert.equal(call.url, 'https://provider.example/v1/chat/completions', 'chat path appends /chat/completions');
  assert.equal(call.options.method, 'POST', 'chat uses POST');
  const sent = JSON.parse(call.options.body);
  assert.deepEqual(
    {model: sent.model, stream: sent.stream, messages: sent.messages},
    {model: 'custom-model', stream: false, messages: [{role: 'user', content: 'hi'}]}
  );
  assert.match(String(call.options.headers.Authorization || ''), /test-key-123/, 'exact-URL Bearer key used');
});

test('AC-4 custom provider never inherits the default MiniMax credential', async () => {
  const p = requireProvider();
  const fetch = recordedFetch(jsonResponse({choices: [{message: {content: 'ok'}}]}));
  await p.chatCompletion(
    {endpoint: 'https://provider.example/v1', model: 'custom-model', messages: [{role: 'user', content: 'hi'}]},
    {fetch, apiKeys: {}, defaultApiKey: 'minimax-secret'}
  );
  assert.ok(fetch.calls.length > 0, 'an upstream call was made');
  const auth = String(((fetch.calls[0].options || {}).headers || {}).Authorization || '');
  assert.ok(!auth.includes('minimax-secret'), 'default key must not leak to custom provider');
});

test('AC-4 custom provider rejects invalid model or endpoint configuration', async () => {
  const p = requireProvider();
  const fetch = recordedFetch(jsonResponse({choices: [{message: {content: 'ok'}}]}));
  await assert.rejects(
    () => p.chatCompletion({endpoint: 'https://provider.example/v1', model: '', messages: [{role: 'user', content: 'hi'}]}, {fetch}),
    error => error instanceof Error,
    'empty model id must fail validation before any upstream call'
  );
  assert.equal(fetch.calls.length, 0, 'no upstream request on invalid config');
});
