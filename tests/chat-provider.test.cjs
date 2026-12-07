'use strict';
// Formal interface tests maintained by the implementation role for Task
// chat-provider-model-selection: the fixed China-provider plumbing plus the
// real local service routes against a process-level upstream stub. Node
// built-ins only; no external network is required.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {createScreenshotServer} = require('../server.cjs');
const {CHAT_PROVIDERS, listModels, chatCompletion} = require('../backend/chat-provider.cjs');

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
    headers: {get: name => (name.toLowerCase() === 'content-type' ? 'application/json' : null)},
    json: async () => JSON.parse(payload),
    text: async () => payload,
  };
}

// ---- fixed provider registry (AC-4) --------------------------------------------

test('CHAT_PROVIDERS maps the two China providers to their fixed official bases', () => {
  assert.deepEqual(CHAT_PROVIDERS, {
    'zhipu-cn': {base: 'https://open.bigmodel.cn/api/paas/v4'},
    'minimax-cn': {base: 'https://api.minimax.cn/v1'}
  });
});

// ---- model list protocol (AC-4/AC-5/AC-6/AC-9) ---------------------------------

test('listModels GETs the fixed zhipu-cn URL with the key as Bearer and keeps order', async () => {
  const fetch = recordedFetch(jsonResponse({data: [{id: 'glm-4-plus'}, {id: 'glm-4'}, {id: 'glm-4'}, {id: ''}, {id: 7}, {id: 'glm-4-flash'}]}));
  const result = await listModels('zhipu-cn', {fetch, apiKey: 'zhipu-key'});
  assert.deepEqual(result, {providerId: 'zhipu-cn', models: [{id: 'glm-4-plus'}, {id: 'glm-4'}, {id: 'glm-4-flash'}]});
  assert.equal(fetch.calls.length, 1);
  const call = fetch.calls[0];
  assert.equal(call.url, 'https://open.bigmodel.cn/api/paas/v4/models');
  assert.equal(call.options.method, 'GET');
  assert.equal(call.options.body, undefined);
  assert.equal(call.options.headers.Authorization, 'Bearer zhipu-key');
  assert.equal(call.options.redirect, 'error');
  assert.ok(!String(call.url).includes('?'), 'no query parameters');
});

test('listModels hits the fixed minimax-cn URL and preserves id case', async () => {
  const fetch = recordedFetch(jsonResponse({data: [{id: 'MiniMax-M2'}, {id: 'minimax-m2'}]}));
  const result = await listModels('minimax-cn', {fetch, apiKey: 'mm-key'});
  assert.deepEqual(result, {providerId: 'minimax-cn', models: [{id: 'MiniMax-M2'}, {id: 'minimax-m2'}]});
  assert.equal(fetch.calls[0].url, 'https://api.minimax.cn/v1/models');
  assert.equal(fetch.calls[0].options.headers.Authorization, 'Bearer mm-key');
});

test('listModels treats an empty upstream list as success and bad structures as errors', async () => {
  const empty = await listModels('zhipu-cn', {fetch: recordedFetch(jsonResponse({data: []})), apiKey: 'k'});
  assert.deepEqual(empty, {providerId: 'zhipu-cn', models: []});
  await assert.rejects(() => listModels('zhipu-cn', {fetch: recordedFetch(jsonResponse({data: 'nope'})), apiKey: 'k'}),
    error => error.code === 'CHAT_LIST_FAILED');
  await assert.rejects(() => listModels('zhipu-cn', {fetch: recordedFetch(jsonResponse({}, {ok: false, status: 500})), apiKey: 'k'}),
    error => error.code === 'CHAT_LIST_FAILED');
  await assert.rejects(() => listModels('zhipu-cn', {fetch: recordedFetch(jsonResponse({data: [{id: 'm'}]}, {redirected: true})), apiKey: 'k'}),
    error => error.code === 'CHAT_LIST_FAILED');
});

test('unknown providers and missing keys fail before any upstream call', async () => {
  const fetch = recordedFetch(jsonResponse({data: []}));
  for (const providerId of ['openai', '', undefined, 'ZHIPU-CN']) {
    await assert.rejects(() => listModels(providerId, {fetch, apiKey: 'k'}),
      error => error.code === 'CHAT_INVALID_INPUT');
    await assert.rejects(() => chatCompletion({providerId, model: 'm', messages: [{role: 'user', content: 'hi'}]}, {fetch, apiKey: 'k'}),
      error => error.code === 'CHAT_INVALID_INPUT');
  }
  for (const apiKey of [undefined, '']) {
    await assert.rejects(() => listModels('zhipu-cn', {fetch, apiKey}), error => error.code === 'CHAT_INVALID_INPUT');
    await assert.rejects(() => chatCompletion({providerId: 'zhipu-cn', model: 'm', messages: [{role: 'user', content: 'hi'}]}, {fetch, apiKey}),
      error => error.code === 'CHAT_INVALID_INPUT');
  }
  assert.equal(fetch.calls.length, 0, 'invalid input must not produce upstream calls');
});

// ---- selected provider chat (AC-7) ----------------------------------------------

test('chatCompletion posts {model,stream:false,messages} to the fixed chat URL with the key only in Authorization', async () => {
  const fetch = recordedFetch(jsonResponse({choices: [{message: {content: '你好'}}]}));
  const result = await chatCompletion(
    {providerId: 'zhipu-cn', model: 'glm-4-plus', messages: [{role: 'user', content: 'hi'}]},
    {fetch, apiKey: 'chat-key'}
  );
  assert.deepEqual(result, {reply: '你好'});
  const call = fetch.calls[0];
  assert.equal(call.url, 'https://open.bigmodel.cn/api/paas/v4/chat/completions');
  assert.equal(call.options.method, 'POST');
  assert.deepEqual(JSON.parse(call.options.body), {model: 'glm-4-plus', stream: false, messages: [{role: 'user', content: 'hi'}]});
  assert.equal(call.options.headers.Authorization, 'Bearer chat-key');
  assert.ok(!call.options.body.includes('chat-key'), 'the key never enters the upstream body');
});

test('invalid chat configurations fail with zero upstream calls', async () => {
  const fetch = recordedFetch(jsonResponse({choices: [{message: {content: 'ok'}}]}));
  await assert.rejects(() => chatCompletion({providerId: 'zhipu-cn', model: '', messages: [{role: 'user', content: 'hi'}]}, {fetch, apiKey: 'k'}),
    error => error.code === 'CHAT_INVALID_INPUT');
  await assert.rejects(() => chatCompletion({providerId: 'zhipu-cn', model: 'm', messages: []}, {fetch, apiKey: 'k'}),
    error => error.code === 'CHAT_INVALID_INPUT');
  await assert.rejects(() => chatCompletion({providerId: 'zhipu-cn', model: 'm', messages: [{role: 'user'}]}, {fetch, apiKey: 'k'}),
    error => error.code === 'CHAT_INVALID_INPUT');
  assert.equal(fetch.calls.length, 0);
});

test('upstream 401/403 map to the auth-specific code on both hops', async () => {
  await assert.rejects(() => listModels('minimax-cn', {fetch: recordedFetch(jsonResponse({}, {ok: false, status: 401})), apiKey: 'bad'}),
    error => error.code === 'CHAT_AUTH_FAILED');
  await assert.rejects(() => chatCompletion({providerId: 'minimax-cn', model: 'm', messages: [{role: 'user', content: 'hi'}]},
    {fetch: recordedFetch(jsonResponse({}, {ok: false, status: 403})), apiKey: 'bad'}),
    error => error.code === 'CHAT_AUTH_FAILED');
});

// ---- real local service against a process-level upstream stub -------------------

async function startAppServer(options) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'welcometabs-chat-provider-'));
  const {server, csrfToken} = await createScreenshotServer({storageDirectory: directory, ...options});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {server, csrfToken, directory, port: server.address().port};
}

async function sessionFor(port) {
  const page = await fetch(`http://127.0.0.1:${port}/`);
  return page.headers.getSetCookie()[0].split(';')[0];
}

async function postJson(port, cookie, csrfToken, route, body, extraHeaders = {}) {
  return fetch(`http://127.0.0.1:${port}${route}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: `http://127.0.0.1:${port}`,
      'X-CSRF-Token': csrfToken,
      Cookie: cookie,
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
}

// Installs a process-level upstream stub: only non-loopback URLs are captured
// and answered, so the test's own requests to the local server always use the
// real fetch and the fixture never hijacks its own traffic.
function stubUpstream(responder) {
  const realFetch = globalThis.fetch;
  const calls = [];
  const isLocal = target => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:[/?#]|$)/.test(target);
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (isLocal(target)) return realFetch(url, init);
    calls.push({url: target, init});
    return responder({url: target, init});
  };
  return {calls, restore: () => { globalThis.fetch = realFetch; }};
}

async function stopApp(app) {
  app.server.close();
  app.server.closeAllConnections();
  await fs.rm(app.directory, {recursive: true, force: true});
}

test('local service routes /api/chat/models and the provider chat branch to the fixed upstream URLs', async () => {
  const stub = stubUpstream(({url}) => String(url).endsWith('/models')
    ? jsonResponse({data: [{id: 'glm-4'}, {id: 'glm-4'}, {id: 'glm-4-flash'}]})
    : jsonResponse({choices: [{message: {content: 'selected reply'}}]}));
  let app;
  try {
    app = await startAppServer({});
    const {port, csrfToken} = app;
    const cookie = await sessionFor(port);
    const models = await postJson(port, cookie, csrfToken, '/api/chat/models',
      {providerId: 'zhipu-cn'}, {Authorization: 'Bearer zhipu-local-key'});
    assert.equal(models.status, 200);
    assert.deepEqual(await models.json(), {providerId: 'zhipu-cn', models: [{id: 'glm-4'}, {id: 'glm-4-flash'}]});
    assert.equal(stub.calls[0].url, 'https://open.bigmodel.cn/api/paas/v4/models');
    assert.equal(stub.calls[0].init.method, 'GET');
    assert.equal(stub.calls[0].init.headers.Authorization, 'Bearer zhipu-local-key');
    const chat = await postJson(port, cookie, csrfToken, '/api/chat', {
      messages: [{role: 'user', content: 'hi'}],
      provider: {id: 'minimax-cn', model: 'MiniMax-M2'},
    }, {Authorization: 'Bearer mm-local-key'});
    assert.equal(chat.status, 200);
    assert.deepEqual(await chat.json(), {reply: 'selected reply'});
    assert.equal(stub.calls[1].url, 'https://api.minimax.cn/v1/chat/completions');
    assert.equal(stub.calls[1].init.headers.Authorization, 'Bearer mm-local-key');
    assert.deepEqual(JSON.parse(stub.calls[1].init.body),
      {model: 'MiniMax-M2', stream: false, messages: [{role: 'user', content: 'hi'}]});
  } finally {
    stub.restore();
    await stopApp(app);
  }
});

test('invalid provider requests are rejected with 4xx before any upstream call', async () => {
  const stub = stubUpstream(() => jsonResponse({data: [{id: 'x'}]}));
  let app;
  try {
    app = await startAppServer({});
    const {port, csrfToken} = app;
    const cookie = await sessionFor(port);
    const cases = [
      ['/api/chat/models', {providerId: 'openai'}, {}],
      ['/api/chat/models', {providerId: 'zhipu-cn'}, {}],
      ['/api/chat/models', {providerId: 'zhipu-cn'}, {Authorization: 'Bearer '}],
      ['/api/chat/models', {providerId: 'zhipu-cn'}, {Authorization: 'Basic abc'}],
      ['/api/chat/models', {endpoint: 'https://evil.example/v1'}, {Authorization: 'Bearer k'}],
      ['/api/chat', {messages: [{role: 'user', content: 'hi'}], provider: {id: 'zhipu-cn', model: 'm', endpoint: 'https://x'}}, {Authorization: 'Bearer k'}],
      ['/api/chat', {messages: [{role: 'user', content: 'hi'}], provider: {id: 'openai', model: 'm'}}, {Authorization: 'Bearer k'}],
      ['/api/chat', {messages: [{role: 'user', content: 'hi'}], provider: {id: 'zhipu-cn'}}, {Authorization: 'Bearer k'}],
      ['/api/chat', {messages: [{role: 'user', content: 'hi'}], provider: {id: 'zhipu-cn', model: ''}}, {Authorization: 'Bearer k'}],
    ];
    for (const [route, body, extra] of cases) {
      const response = await postJson(port, cookie, csrfToken, route, body, extra);
      assert.ok(response.status >= 400 && response.status < 500, `${route} ${JSON.stringify(body)} must be rejected`);
      assert.equal((await response.json()).error.code, 'CHAT_INVALID_INPUT');
    }
    assert.equal(stub.calls.length, 0, 'no upstream call may be attempted');
  } finally {
    stub.restore();
    await stopApp(app);
  }
});

test('upstream auth failures surface the dedicated error code with no candidates', async () => {
  const stub = stubUpstream(() => jsonResponse({}, {ok: false, status: 401}));
  let app;
  try {
    app = await startAppServer({});
    const {port, csrfToken} = app;
    const cookie = await sessionFor(port);
    const response = await postJson(port, cookie, csrfToken, '/api/chat/models',
      {providerId: 'zhipu-cn'}, {Authorization: 'Bearer wrong'});
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {error: {code: 'CHAT_AUTH_FAILED'}});
    assert.equal(stub.calls.length, 1);
  } finally {
    stub.restore();
    await stopApp(app);
  }
});

test('the default {messages} branch keeps the MiniMax configuration and its injections', async () => {
  const legacyFetch = recordedFetch(jsonResponse({choices: [{message: {content: 'default reply'}}]}));
  let app;
  try {
    app = await startAppServer({chatApiKey: 'default-key', chatFetch: legacyFetch});
    const {port, csrfToken} = app;
    const cookie = await sessionFor(port);
    const legacy = await postJson(port, cookie, csrfToken, '/api/chat', {messages: [{role: 'user', content: 'hello'}]});
    assert.equal(legacy.status, 200);
    assert.deepEqual(await legacy.json(), {reply: 'default reply'});
    assert.equal(legacyFetch.calls.length, 1);
    assert.equal(legacyFetch.calls[0].url, 'https://api.minimaxi.com/v1/chat/completions');
    assert.equal(legacyFetch.calls[0].options.headers.Authorization, 'Bearer default-key');
    assert.equal(JSON.parse(legacyFetch.calls[0].options.body).model, 'minimax-m3.1-flash');
    // A missing default key fails before any outbound call.
    const noKey = await startAppServer({});
    try {
      const freshCookie = await sessionFor(noKey.port);
      const response = await postJson(noKey.port, freshCookie, noKey.csrfToken, '/api/chat', {messages: [{role: 'user', content: 'hello'}]});
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error.code, 'MISSING_API_KEY');
    } finally {
      await stopApp(noKey);
    }
  } finally {
    await stopApp(app);
  }
});
