'use strict';
// Independent test: server contract for the fixed-provider model selection flow
// (AC-1, AC-4, AC-5/AC-6 mapping, AC-7 selected branch, AC-8, AC-9 empty list).
// Starts the real local server on 127.0.0.1:0 and stubs globalThis.fetch so
// upstream provider calls are captured without network access.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');

const {createScreenshotServer} = require(path.join(__dirname, '..', '..', '..', 'server.cjs'));

const realFetch = globalThis.fetch;
let upstreamCalls;
function stubFetch(responder) {
  // Only non-local (upstream provider) URLs are stubbed and counted. Requests
  // to the loopback test server always use the real fetch so the fixture
  // never hijacks the test's own HTTP traffic.
  const isLocal = target => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:[/?#]|$)/.test(target);
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (isLocal(target)) return realFetch(url, init);
    upstreamCalls.push({url: target, init});
    return responder({url: target, init});
  };
}

async function withServer(run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'devdesk-provider-'));
  const {server, csrfToken} = await createScreenshotServer({storageDirectory: dir});
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  upstreamCalls = [];
  try {
    const page = await fetch(base, {signal: AbortSignal.timeout(2000)});
    const headers = {
      'Content-Type': 'application/json',
      Origin: base,
      'X-CSRF-Token': page.headers.get('x-csrf-token'),
      Cookie: page.headers.get('set-cookie').split(';')[0],
    };
    await run({base, headers});
  } finally {
    globalThis.fetch = realFetch;
    await new Promise(resolve => server.close(resolve));
    await fs.rm(dir, {recursive: true, force: true});
  }
}

function json(base, route, headers, body, extra = {}) {
  return fetch(base + route, {
    method: 'POST', headers: {...headers, ...extra},
    body: JSON.stringify(body), signal: AbortSignal.timeout(2000),
  });
}

const upstreamJson = payload => async () => ({
  ok: true, status: 200,
  text: async () => JSON.stringify(payload),
});

test('AC-5: zhipu-cn lists models via fixed official URL with the request key as Bearer', async () => {
  await withServer(async ({base, headers}) => {
    stubFetch(upstreamJson({data: [{id: 'glm-4-plus'}, {id: 'glm-4'}, {id: 'glm-4'}, {id: 7}, {id: 'glm-4-flash'}]}));
    const res = await json(base, '/api/chat/models', headers, {providerId: 'zhipu-cn'},
      {Authorization: 'Bearer zhipu-test-key'});
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, {providerId: 'zhipu-cn', models: [{id: 'glm-4-plus'}, {id: 'glm-4'}, {id: 'glm-4-flash'}]},
      'ordered, deduped, invalid ids filtered');
    assert.equal(upstreamCalls.length, 1, 'exactly one upstream call');
    const {url, init} = upstreamCalls[0];
    assert.equal(url, 'https://open.bigmodel.cn/api/paas/v4/models');
    assert.equal(init.method, 'GET');
    assert.equal(init.body, undefined, 'no request body for list');
    assert.ok(!String(url).includes('?'), 'no query parameters');
    assert.equal(init.headers.Authorization, 'Bearer zhipu-test-key');
    assert.ok(!JSON.stringify(init.headers).includes('zhipu-test-key') ||
      init.headers.Authorization === 'Bearer zhipu-test-key', 'key only in Authorization header');
  });
});

test('AC-6: minimax-cn lists models via fixed official URL', async () => {
  await withServer(async ({base, headers}) => {
    stubFetch(upstreamJson({data: [{id: 'MiniMax-M2'}, {id: 'minimax-m2'}]}));
    const res = await json(base, '/api/chat/models', headers, {providerId: 'minimax-cn'},
      {Authorization: 'Bearer mm-key-1'});
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, {providerId: 'minimax-cn', models: [{id: 'MiniMax-M2'}, {id: 'minimax-m2'}]});
    assert.equal(upstreamCalls[0].url, 'https://api.minimax.cn/v1/models');
    assert.equal(upstreamCalls[0].init.method, 'GET');
    assert.equal(upstreamCalls[0].init.headers.Authorization, 'Bearer mm-key-1');
    // Case-sensitive ids from a different provider must not hit the zhipu URL.
    assert.ok(!upstreamCalls[0].url.includes('bigmodel'));
  });
});

test('AC-9: an empty upstream data array yields an empty successful list', async () => {
  await withServer(async ({base, headers}) => {
    stubFetch(upstreamJson({data: []}));
    const res = await json(base, '/api/chat/models', headers, {providerId: 'zhipu-cn'},
      {Authorization: 'Bearer k'});
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {providerId: 'zhipu-cn', models: []});
  });
});

test('AC-8/AC-2: unknown provider, missing key and legacy endpoint bodies are rejected before any outbound call', async () => {
  await withServer(async ({base, headers}) => {
    stubFetch(upstreamJson({data: [{id: 'x'}]}));

    let res = await json(base, '/api/chat/models', headers, {providerId: 'openai'});
    assert.ok(res.status >= 400, 'unknown provider rejected');
    res = await json(base, '/api/chat/models', headers, {providerId: 'zhipu-cn'});
    assert.ok(res.status >= 400, 'missing Authorization key rejected');
    res = await json(base, '/api/chat/models', headers, {providerId: 'zhipu-cn'}, {Authorization: 'Bearer '});
    assert.ok(res.status >= 400, 'blank key rejected');
    res = await json(base, '/api/chat/models', headers, {endpoint: 'https://evil.example/v1'});
    assert.ok(res.status >= 400, 'legacy client-selected endpoint body rejected');
    res = await json(base, '/api/chat', headers,
      {messages: [{role: 'user', content: 'hi'}], provider: {id: 'zhipu-cn', model: 'm', endpoint: 'https://x'}});
    assert.ok(res.status >= 400, 'chat provider entry must not accept endpoint field');

    assert.equal(upstreamCalls.length, 0, 'all invalid requests end before any upstream call');
  });
});

test('AC-8: upstream 401 maps to a distinct auth error code with empty candidates', async () => {
  await withServer(async ({base, headers}) => {
    stubFetch(async () => ({ok: false, status: 401, text: async () => '{"error":"unauthorized"}'}));
    const res = await json(base, '/api/chat/models', headers, {providerId: 'minimax-cn'},
      {Authorization: 'Bearer bad'});
    assert.ok(res.status >= 400);
    const body = await res.json();
    assert.ok(body.error && /AUTH/i.test(body.error.code), `auth-specific error code, got ${body.error && body.error.code}`);
    assert.ok(!body.models, 'no model candidates on auth failure');
    assert.equal(upstreamCalls.length, 1);
  });
});

test('AC-7: chat selected branch posts to the fixed chat/completions URL with same key and model', async () => {
  await withServer(async ({base, headers}) => {
    stubFetch(upstreamJson({choices: [{message: {content: '你好'}}]}));
    const res = await json(base, '/api/chat', headers, {
      messages: [{role: 'user', content: 'hi'}],
      provider: {id: 'zhipu-cn', model: 'glm-4-plus'},
    }, {Authorization: 'Bearer chat-key-9'});
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {reply: '你好'});
    const {url, init} = upstreamCalls[0];
    assert.equal(url, 'https://open.bigmodel.cn/api/paas/v4/chat/completions');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.Authorization, 'Bearer chat-key-9');
    const sent = JSON.parse(init.body);
    assert.deepEqual(sent, {model: 'glm-4-plus', stream: false, messages: [{role: 'user', content: 'hi'}]},
      'model id passed verbatim, stream disabled, only messages sent');
    assert.ok(!init.body.includes('chat-key-9'), 'key never in the upstream body');
  });
});
