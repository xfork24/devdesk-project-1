'use strict';
// Independent verification of the chat HTTP contract for task chat-backend.
// Covers AC-4, AC-5 and B1-B2 as frozen in the task acceptance list.
//
// Every case here asserts an observable HTTP behaviour of the delivered server. A case that
// fails against the baseline is a valid Red only when the failure is a business assertion
// (wrong status, wrong body, wrong upstream call). Route-not-found, load and dependency
// faults are diagnosed separately and are not accepted as Red.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ROOT, CHAT_LIMIT, UPSTREAM_PATH, upstreamRecorder, startServer, rawRequest,
  bodyOfExactBytes, multibyteBodyOfExactBytes, serverSource
} = require('./chat-backend.helpers.cjs');

const CHAT = '/api/chat';
const VALID = {messages: [{role: 'user', content: '你好'}]};

test('B1-B2: session-checked chat endpoint returns a non-empty reply', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.reply, 'hello from upstream');
  assert.equal(upstream.calls.length, 1);
  assert.equal(upstream.calls[0].url.includes(UPSTREAM_PATH), true);
});

test('B1-B2: upstream request carries the bearer key, JSON content type and a model field', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'sk-fake-key', minimaxFetch: upstream.fetch});
  await a.request('POST', CHAT, VALID);
  assert.equal(upstream.calls.length, 1, 'the chat route must reach upstream exactly once');
  const call = upstream.calls[0];
  const auth = call.headers.Authorization || call.headers.authorization;
  assert.equal(auth, 'Bearer sk-fake-key');
  const contentType = call.headers['Content-Type'] || call.headers['content-type'];
  assert.match(String(contentType), /application\/json/);
  assert.equal(call.method, 'POST');
  const sent = JSON.parse(call.body);
  assert.equal(typeof sent.model, 'string');
  assert.ok(sent.model.length > 0);
  assert.deepEqual(sent.messages, VALID.messages);
});

test('B1-B2: missing CSRF token or session cookie is rejected with 403 FORBIDDEN', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const noToken = await a.request('POST', CHAT, VALID, {'X-CSRF-Token': 'invalid'});
  assert.equal(noToken.status, 403);
  assert.deepEqual(await noToken.json(), {error: {code: 'FORBIDDEN'}});
  const noCookie = await a.request('POST', CHAT, VALID, {Cookie: ''});
  assert.equal(noCookie.status, 403);
  assert.deepEqual(await noCookie.json(), {error: {code: 'FORBIDDEN'}});
  assert.equal(upstream.calls.length, 0, 'a rejected request must never reach upstream');
});

test('B1-B2: a cross-site Origin and a foreign Host are rejected with 403 FORBIDDEN', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const foreignOrigin = await a.request('POST', CHAT, VALID, {Origin: 'http://evil.invalid'});
  assert.equal(foreignOrigin.status, 403);
  assert.deepEqual(await foreignOrigin.json(), {error: {code: 'FORBIDDEN'}});
  // Node's native fetch overwrites the Host header, so a foreign Host uses a raw request.
  const foreignHost = await rawRequest(a.base, CHAT, {
    headers: a.headers, chunks: [Buffer.from(JSON.stringify(VALID), 'utf8')], host: 'evil.invalid'
  });
  assert.equal(foreignHost.status, 403);
  assert.deepEqual(foreignHost.json, {error: {code: 'FORBIDDEN'}});
  assert.equal(upstream.calls.length, 0);
});

test('B1-B2: non-JSON content type is rejected before any upstream call', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID, {'Content-Type': 'text/plain'});
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {error: {code: 'INVALID_INPUT'}});
  assert.equal(upstream.calls.length, 0);
});

test('B1-B2: malformed messages payload is rejected with 400 INVALID_INPUT', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const bad = [
    {},
    {messages: 'not-an-array'},
    {messages: []},
    {messages: [{role: 'assistant', content: 'x'}]},
    {messages: [{role: 'user'}]},
    {messages: [{role: 'user', content: ''}]},
    {messages: [{role: 'user', content: 42}]},
    {messages: [{role: 'system', content: 'x'}]},
    {messages: [{role: 'user', content: 'x', extra: 'y'}]},
    {messages: [{role: 'user', content: 'x'}, {role: 'assistant'}]}
  ];
  for (const payload of bad) {
    const response = await a.request('POST', CHAT, payload);
    assert.equal(response.status, 400, `expected 400 for ${JSON.stringify(payload)}`);
    assert.deepEqual(await response.json(), {error: {code: 'INVALID_INPUT'}});
  }
  assert.equal(upstream.calls.length, 0);
});

test('B1-B2: a body that is not valid JSON is rejected with 400 INVALID_INPUT', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, '{not json');
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {error: {code: 'INVALID_INPUT'}});
  assert.equal(upstream.calls.length, 0);
});

test('B1-B2: a multi-turn conversation is forwarded to upstream in order', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const conversation = {
    messages: [
      {role: 'user', content: '第一问'},
      {role: 'assistant', content: '第一答'},
      {role: 'user', content: '第二问'}
    ]
  };
  const response = await a.request('POST', CHAT, conversation);
  assert.equal(response.status, 200);
  const sent = JSON.parse(upstream.calls[0].body);
  assert.deepEqual(sent.messages, conversation.messages);
});

test('B1-B2: exactly 131072 bytes is accepted and 131073 bytes yields an observable 413', {timeout: 20000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});

  const atLimit = bodyOfExactBytes(CHAT_LIMIT);
  assert.equal(atLimit.bytes, CHAT_LIMIT);
  const accepted = await a.request('POST', CHAT, atLimit.body);
  assert.equal(accepted.status, 200, 'a body of exactly 131072 bytes must not be rejected');
  assert.equal((await accepted.json()).reply, 'hello from upstream');
  assert.equal(upstream.calls.length, 1);

  const overLimit = bodyOfExactBytes(CHAT_LIMIT + 1);
  assert.equal(overLimit.bytes, CHAT_LIMIT + 1);
  const rejected = await a.request('POST', CHAT, overLimit.body);
  assert.equal(rejected.status, 413, 'a body of 131073 bytes must be rejected with 413');
  assert.deepEqual(await rejected.json(), {error: {code: 'PAYLOAD_TOO_LARGE'}});
  assert.equal(upstream.calls.length, 1, 'an over-limit body must never reach upstream');
});

test('B1-B2: the 413 response body is readable by the client (response before destroy)', {timeout: 20000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const overLimit = bodyOfExactBytes(CHAT_LIMIT + 1);
  const result = await rawRequest(a.base, CHAT, {
    headers: a.headers,
    chunks: [Buffer.from(overLimit.body, 'utf8')]
  });
  assert.equal(result.status, 413);
  assert.deepEqual(result.json, {error: {code: 'PAYLOAD_TOO_LARGE'}});
  assert.match(result.text, /PAYLOAD_TOO_LARGE/);
});

test('B1-B2: the server counts raw request bytes, not characters', {timeout: 20000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  // A CJK-heavy body whose character count is far below the limit but whose UTF-8 byte count
  // is above it must still be rejected: the measurement object is bytes.
  const content = '中'.repeat(Math.ceil((CHAT_LIMIT + 1) / 3));
  const body = JSON.stringify({messages: [{role: 'user', content}]});
  assert.ok(content.length < CHAT_LIMIT, 'the character count stays below the budget');
  assert.ok(Buffer.byteLength(body, 'utf8') > CHAT_LIMIT, 'the byte count exceeds the budget');
  const response = await a.request('POST', CHAT, body);
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), {error: {code: 'PAYLOAD_TOO_LARGE'}});
  assert.equal(upstream.calls.length, 0);
});

test('B1-B2: a multibyte UTF-8 body split across chunks decodes intact', {timeout: 20000}, async t => {
  const upstream = upstreamRecorder({
    payload: {choices: [{message: {content: 'ok'}}]}
  });
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const content = '中英日混排消息';
  const body = JSON.stringify({messages: [{role: 'user', content}]});
  const buffer = Buffer.from(body, 'utf8');
  // Split inside a multibyte sequence so a per-chunk decode would corrupt it.
  // The content is CJK (3 bytes per character); the split offset is chosen so the first
  // chunk ends mid-character rather than on a character boundary.
  const firstCharacter = buffer.indexOf(Buffer.from('中', 'utf8'));
  const splitAt = firstCharacter + 1;
  assert.notEqual(splitAt % 3, 0, 'the split must land inside a multibyte character');
  const chunks = [buffer.subarray(0, splitAt), buffer.subarray(splitAt)];
  const result = await rawRequest(a.base, CHAT, {headers: a.headers, chunks});
  assert.equal(result.status, 200);
  assert.equal(upstream.calls.length, 1);
  const sent = JSON.parse(upstream.calls[0].body);
  assert.equal(sent.messages[0].content, content, 'the multibyte content must survive the chunk split');
});

test('B1-B2: a multibyte body of exactly 131072 bytes is still accepted', {timeout: 20000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const atLimit = multibyteBodyOfExactBytes(CHAT_LIMIT);
  assert.equal(atLimit.bytes, CHAT_LIMIT);
  const response = await a.request('POST', CHAT, atLimit.body);
  assert.equal(response.status, 200);
  assert.equal(upstream.calls.length, 1);
});

test('B1-B2: upstream network failure maps to 502 NETWORK', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder({networkError: true});
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), {error: {code: 'NETWORK'}});
});

test('B1-B2: NETWORK is registered in the shared server status code table', {timeout: 10000}, async t => {
  // The task requires the chat error codes to live in the server.cjs shared statusCodes table,
  // so the generic error branch maps them instead of a chat-only special case.
  const source = serverSource();
  const table = source.match(/statusCodes\s*=\s*\{([^}]*)\}/);
  assert.ok(table, 'server.cjs must declare a shared statusCodes table');
  const entries = Object.fromEntries(
    [...table[1].matchAll(/([A-Z_]+)\s*:\s*(\d+)/g)].map(match => [match[1], Number(match[2])])
  );
  assert.equal(entries.NETWORK, 502, 'NETWORK must be registered as 502 in the shared table');
  assert.equal(entries.PAYLOAD_TOO_LARGE, 413);
  assert.equal(entries.NO_API_KEY, 500);
  assert.equal(entries.UPSTREAM_TIMEOUT, 504);
  assert.equal(entries.UPSTREAM_INVALID, 500);
  assert.equal(entries.UPSTREAM_FAILED, 502);
  assert.equal(entries.UPSTREAM_AUTH_FAILED, 502);
  // The pre-existing screenshot codes must survive the extension.
  assert.equal(entries.INVALID_INPUT, 400);
  assert.equal(entries.FORBIDDEN, 403);
  assert.equal(entries.BUSY, 409);
  assert.equal(entries.STORAGE_FAILED, 500);
});

test('AC-4: upstream 401 and 403 map to 502 UPSTREAM_AUTH_FAILED', {timeout: 15000}, async t => {
  for (const status of [401, 403]) {
    const upstream = upstreamRecorder({status, payload: {error: {message: 'denied'}}});
    const a = await startServer(t, {apiKey: 'bad-key', minimaxFetch: upstream.fetch});
    const response = await a.request('POST', CHAT, VALID);
    assert.equal(response.status, 502, `upstream ${status} must map to 502`);
    assert.deepEqual(await response.json(), {error: {code: 'UPSTREAM_AUTH_FAILED'}});
  }
});

test('AC-4: upstream 5xx maps to 502 UPSTREAM_FAILED', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder({status: 500, payload: {error: {message: 'boom'}}});
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), {error: {code: 'UPSTREAM_FAILED'}});
});

test('AC-4: upstream 400 and 429 map to 502 UPSTREAM_FAILED', {timeout: 15000}, async t => {
  for (const status of [400, 429]) {
    const upstream = upstreamRecorder({status, payload: {error: {message: 'rejected'}}});
    const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
    const response = await a.request('POST', CHAT, VALID);
    assert.equal(response.status, 502, `upstream ${status} must map to 502`);
    assert.deepEqual(await response.json(), {error: {code: 'UPSTREAM_FAILED'}});
  }
});

test('AC-4: an upstream timeout maps to 504 UPSTREAM_TIMEOUT', {timeout: 20000}, async t => {
  const upstream = upstreamRecorder({timeout: true});
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 504);
  assert.deepEqual(await response.json(), {error: {code: 'UPSTREAM_TIMEOUT'}});
});

test('AC-4: a malformed upstream payload maps to 500 UPSTREAM_INVALID', {timeout: 15000}, async t => {
  for (const payload of [{}, {choices: []}, {choices: [{message: {}}]}, {choices: [{message: {content: ''}}]}, {choices: [{message: {content: 7}}]}]) {
    const upstream = upstreamRecorder({payload});
    const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
    const response = await a.request('POST', CHAT, VALID);
    assert.equal(response.status, 500, `payload ${JSON.stringify(payload)} must map to 500`);
    assert.deepEqual(await response.json(), {error: {code: 'UPSTREAM_INVALID'}});
  }
});

test('AC-4: no response ever contains the API key', {timeout: 15000}, async t => {
  const secret = 'sk-super-secret-value';
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: secret, minimaxFetch: upstream.fetch});
  const ok = await a.request('POST', CHAT, VALID);
  assert.equal(ok.status, 200);
  assert.equal((await ok.text()).includes(secret), false);
  const forbidden = await a.request('POST', CHAT, VALID, {'X-CSRF-Token': 'invalid'});
  assert.equal((await forbidden.text()).includes(secret), false);
  const missingKey = await startServer(t, {minimaxFetch: upstream.fetch});
  const noKey = await missingKey.request('POST', CHAT, VALID);
  assert.equal((await noKey.text()).includes(secret), false);
});

test('AC-5: a missing key yields 500 NO_API_KEY and zero upstream calls', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {error: {code: 'NO_API_KEY'}});
  assert.equal(upstream.calls.length, 0);
});

test('AC-5: the existing screenshot entry point stays usable while the chat route is present', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const list = await a.request('GET', '/api/screenshots');
  assert.equal(list.status, 200);
  assert.deepEqual(await list.json(), {items: []});
  const health = await a.request('GET', '/healthz');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), {status: 'ok'});
});

test('AC-5: the screenshot 4096 byte read boundary is unchanged by the chat route', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  // The screenshot write path keeps its own small body limit; a large body there is still 400.
  const response = await a.request('POST', '/api/screenshots', {requestId: 'x'.repeat(5000)});
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {error: {code: 'INVALID_INPUT'}});
});

test('B6: the static allowlist serves /public/chat.js', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  const script = await fetch(a.base + '/public/chat.js', {signal: AbortSignal.timeout(5000)});
  assert.equal(script.status, 200, '/public/chat.js must be served from the static allowlist');
  assert.match(String(script.headers.get('content-type')), /javascript/);
  assert.ok((await script.text()).length > 0);
});

test('B6: the static allowlist still refuses backend source files', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  for (const route of ['/backend/store.cjs', '/server.cjs', '/.env']) {
    const response = await fetch(a.base + route, {signal: AbortSignal.timeout(5000)});
    assert.equal(response.status, 404, `${route} must not be served`);
  }
});

test('the page exposes the CSRF token that the chat client must reuse', {timeout: 15000}, async t => {
  const upstream = upstreamRecorder();
  const a = await startServer(t, {apiKey: 'test-key', minimaxFetch: upstream.fetch});
  assert.match(a.html, /<meta name="csrf-token" content="[0-9a-f]+">/);
  assert.ok(a.html.includes(a.token), 'the meta tag must carry the token the header reports');
});
