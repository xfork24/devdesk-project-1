'use strict';
// Formal interface tests maintained by the implementation role for Task
// chat-endpoint-model: provider plumbing plus the real local service routes
// against an explicitly allowed loopback mock upstream. Node built-ins only;
// no external network is required.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {createScreenshotServer} = require('../server.cjs');
const {normalizeEndpoint, listModels, chatCompletion} = require('../backend/chat-provider.cjs');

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

// ---- endpoint normalization (AC-1) --------------------------------------------

test('normalizeEndpoint trims and strips trailing slashes while keeping the provider prefix', async () => {
  assert.equal(await normalizeEndpoint('  https://provider.example/v1/  '), 'https://provider.example/v1');
  assert.equal(await normalizeEndpoint('https://provider.example'), 'https://provider.example');
  assert.equal(await normalizeEndpoint('http://127.0.0.1:4100/v1'), 'http://127.0.0.1:4100/v1');
});

test('normalizeEndpoint rejects unusable targets with correctable errors', () => {
  const invalid = [
    'not-a-url',
    'https://user:pass@provider.example/v1',
    'https://provider.example/v1?x=1',
    'https://provider.example/v1#frag',
    'ftp://provider.example/v1',
    'http://provider.example/v1',           // public host over plain HTTP
    'https://provider.example/v1/chat/completions', // complete operation route
    'https://provider.example/models',
    '',
  ];
  for (const endpoint of invalid) {
    assert.throws(() => normalizeEndpoint(endpoint), Error, `expected rejection for ${endpoint}`);
  }
});

// ---- model list protocol (AC-2) ------------------------------------------------

test('listModels GETs {endpoint}/models, keeps order, dedupes and echoes the normalized endpoint', async () => {
  const fetch = recordedFetch(jsonResponse({data: [{id: 'b-model'}, {id: 'a-model'}, {id: 'b-model'}, {id: ''}]}));
  const result = await listModels('https://provider.example/v1/', {fetch});
  assert.deepEqual(result, {endpoint: 'https://provider.example/v1', models: [{id: 'b-model'}, {id: 'a-model'}]});
  assert.equal(fetch.calls[0].url, 'https://provider.example/v1/models');
  assert.equal(fetch.calls[0].options.method, 'GET');
});

test('listModels treats an empty upstream list as success and invalid structures as errors', async () => {
  const empty = await listModels('https://provider.example/v1', {fetch: recordedFetch(jsonResponse({data: []}))});
  assert.deepEqual(empty.models, []);
  await assert.rejects(() => listModels('https://provider.example/v1', {fetch: recordedFetch(jsonResponse({data: 'nope'}))}), Error);
  await assert.rejects(() => listModels('https://provider.example/v1', {fetch: recordedFetch(jsonResponse({}, {ok: false, status: 500}))}), Error);
  await assert.rejects(() => listModels('https://provider.example/v1', {fetch: recordedFetch(jsonResponse({data: [{id: 'm'}]}, {redirected: true}))}), Error);
});

// ---- custom provider chat (AC-4) -----------------------------------------------

test('chatCompletion posts {model,stream:false,messages} and uses the exact-URL credential', async () => {
  const fetch = recordedFetch(jsonResponse({choices: [{message: {content: 'hello there'}}]}));
  const result = await chatCompletion(
    {endpoint: 'https://provider.example/v1', model: 'custom-model', messages: [{role: 'user', content: 'hi'}]},
    {fetch, apiKeys: {'https://provider.example/v1': 'exact-key'}}
  );
  assert.deepEqual(result, {reply: 'hello there'});
  const call = fetch.calls[0];
  assert.equal(call.url, 'https://provider.example/v1/chat/completions');
  assert.equal(call.options.method, 'POST');
  assert.deepEqual(JSON.parse(call.options.body), {model: 'custom-model', stream: false, messages: [{role: 'user', content: 'hi'}]});
  assert.match(String(call.options.headers.Authorization), /exact-key/);
});

test('chatCompletion never inherits the default MiniMax credential and validates before calling', async () => {
  const fetch = recordedFetch(jsonResponse({choices: [{message: {content: 'ok'}}]}));
  await chatCompletion(
    {endpoint: 'https://provider.example/v1', model: 'custom-model', messages: [{role: 'user', content: 'hi'}]},
    {fetch, apiKeys: {}, defaultApiKey: 'minimax-secret'}
  );
  assert.equal(fetch.calls.length, 1);
  assert.equal(String(((fetch.calls[0].options || {}).headers || {}).Authorization || '').includes('minimax-secret'), false);
  await assert.rejects(
    () => chatCompletion({endpoint: 'https://provider.example/v1', model: '', messages: [{role: 'user', content: 'hi'}]}, {fetch}),
    Error
  );
  assert.equal(fetch.calls.length, 1, 'invalid configuration must not add upstream calls');
});

// ---- real local service against a loopback mock upstream (AC-2/AC-4) -----------

async function startMockUpstream() {
  const calls = [];
  const upstream = http.createServer((req, res) => {
    const payload = [];
    req.on('data', chunk => payload.push(chunk));
    req.on('end', () => {
      calls.push({url: req.url, method: req.method, authorization: req.headers.authorization || '', body: payload.join('')});
      if (req.url.endsWith('/models')) {
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({data: [{id: 'loop-a'}, {id: 'loop-a'}, {id: 'loop-b'}]}));
      } else {
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({choices: [{message: {content: 'mock reply'}}]}));
      }
    });
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${upstream.address().port}/v1`;
  return {upstream, calls, base};
}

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

async function postJson(port, cookie, csrfToken, route, body) {
  return fetch(`http://127.0.0.1:${port}${route}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: `http://127.0.0.1:${port}`,
      'X-CSRF-Token': csrfToken,
      Cookie: cookie,
    },
    body: JSON.stringify(body),
  });
}

test('local service routes models and provider chat to an explicitly allowed loopback upstream', async () => {
  const mock = await startMockUpstream();
  const legacyFetch = recordedFetch(jsonResponse({choices: [{message: {content: 'default reply'}}]}));
  let app;
  try {
    app = await startAppServer({
      chatApiKey: 'default-key',
      chatApiKeys: {[mock.base]: 'loop-key'},
      chatAllowedEndpoints: mock.base,
      chatFetch: legacyFetch,
    });
    const {port, csrfToken} = app;
    const cookie = await sessionFor(port);
    // Model list: the upstream mock receives GET {base}/models, dedupe applies.
    const models = await postJson(port, cookie, csrfToken, '/api/chat/models', {endpoint: mock.base});
    assert.equal(models.status, 200);
    assert.deepEqual(await models.json(), {endpoint: mock.base, models: [{id: 'loop-a'}, {id: 'loop-b'}]});
    assert.deepEqual(mock.calls, [{url: '/v1/models', method: 'GET', authorization: 'Bearer loop-key', body: ''}]); // list and chat share the same credential resolution
    // Provider chat: POST {base}/chat/completions with the exact-URL key only.
    const chat = await postJson(port, cookie, csrfToken, '/api/chat', {
      messages: [{role: 'user', content: 'hi'}],
      provider: {endpoint: mock.base, model: 'loop-model'},
    });
    assert.equal(chat.status, 200);
    assert.deepEqual(await chat.json(), {reply: 'mock reply'});
    assert.equal(mock.calls.length, 2);
    assert.equal(mock.calls[1].url, '/v1/chat/completions');
    assert.equal(mock.calls[1].method, 'POST');
    assert.equal(mock.calls[1].authorization, 'Bearer loop-key', 'exact normalized base URL credential is used');
    const sent = JSON.parse(mock.calls[1].body);
    assert.deepEqual({model: sent.model, stream: sent.stream, messages: sent.messages},
      {model: 'loop-model', stream: false, messages: [{role: 'user', content: 'hi'}]});
    // Legacy {messages} still forwards to the default MiniMax configuration.
    assert.equal(legacyFetch.calls.length, 0);
    const legacy = await postJson(port, cookie, csrfToken, '/api/chat', {messages: [{role: 'user', content: 'hello'}]});
    assert.equal(legacy.status, 200);
    assert.deepEqual(await legacy.json(), {reply: 'default reply'});
    assert.equal(legacyFetch.calls.length, 1);
    assert.equal(legacyFetch.calls[0].url, 'https://api.minimaxi.com/v1/chat/completions');
    assert.equal(legacyFetch.calls[0].options.headers.Authorization, 'Bearer default-key');
    assert.equal(JSON.parse(legacyFetch.calls[0].options.body).model, 'minimax-m3.1-flash');
    // Request validation: extra fields and missing provider fields are rejected.
    for (const body of [
      {messages: [{role: 'user', content: 'hi'}], provider: {endpoint: mock.base, model: 'm', extra: 1}},
      {messages: [{role: 'user', content: 'hi'}], provider: {endpoint: mock.base}},
      {provider: {endpoint: mock.base, model: 'm'}},
      {messages: [{role: 'user', content: 'hi'}], provider: 'loop'},
    ]) {
      const response = await postJson(port, cookie, csrfToken, '/api/chat', body);
      assert.equal(response.status, 400, `expected 400 for ${JSON.stringify(body)}`);
      assert.equal((await response.json()).error.code, 'CHAT_INVALID_INPUT');
    }
  } finally {
    app.server.close();
    app.server.closeAllConnections();
    mock.upstream.close();
    mock.upstream.closeAllConnections();
    await fs.rm(app.directory, {recursive: true, force: true});
  }
});

test('loopback and invalid endpoints are rejected before any upstream call', async () => {
  const mock = await startMockUpstream();
  let app;
  try {
    // No allowlist configured: the loopback target must be denied outright.
    app = await startAppServer({chatApiKey: 'default-key', chatFetch: recordedFetch(jsonResponse({}))});
    const {port, csrfToken} = app;
    const cookie = await sessionFor(port);
    for (const route of ['/api/chat/models', '/api/chat']) {
      const body = route === '/api/chat/models'
        ? {endpoint: mock.base}
        : {messages: [{role: 'user', content: 'hi'}], provider: {endpoint: mock.base, model: 'm'}};
      const response = await postJson(port, cookie, csrfToken, route, body);
      assert.equal(response.status, 403, `${route} must deny un-allowlisted loopback targets`);
      assert.equal((await response.json()).error.code, 'CHAT_ENDPOINT_FORBIDDEN');
    }
    assert.equal(mock.calls.length, 0, 'no upstream call may be attempted');
    // Structurally invalid endpoints return correctable errors, no upstream call.
    for (const route of ['/api/chat/models', '/api/chat']) {
      const body = route === '/api/chat/models'
        ? {endpoint: 'not-a-url'}
        : {messages: [{role: 'user', content: 'hi'}], provider: {endpoint: 'https://provider.example/v1/models', model: 'm'}};
      const response = await postJson(port, cookie, csrfToken, route, body);
      assert.equal(response.status, 400, `${route} must reject invalid endpoints`);
      assert.equal((await response.json()).error.code, 'CHAT_INVALID_ENDPOINT');
    }
    assert.equal(mock.calls.length, 0);
  } finally {
    app.server.close();
    app.server.closeAllConnections();
    mock.upstream.close();
    mock.upstream.closeAllConnections();
    await fs.rm(app.directory, {recursive: true, force: true});
  }
});
