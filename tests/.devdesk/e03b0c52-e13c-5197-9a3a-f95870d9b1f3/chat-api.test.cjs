'use strict';
// 独立验收测试：chat-backend（Task e03b0c52-e13c-5197-9a3a-f95870d9b1f3）
// 运行器：node --test（Node ≥22 原生 node_test）。零第三方依赖，不访问真实 minimax 网络。
// 覆盖 TC-1..TC-5（AC-1/AC-3/AC-4/AC-6）；AC-5（源码检索与 loadDotEnv）见同目录 chat-env.test.cjs。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..', '..', '..');
const serverPath = path.join(rootDir, 'server.cjs');

const STUB_KEY = 'sk-stub-minimax-independent-test';

async function startServer(options) {
  const {createScreenshotServer} = require(serverPath);
  const storageDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'chat-test-storage-'));
  const instance = await createScreenshotServer({...options, storageDirectory});
  await new Promise((resolve, reject) => {
    instance.server.once('error', reject);
    instance.server.listen(0, '127.0.0.1', () => resolve());
  });
  const {port} = instance.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {instance, baseUrl, close: async() => {
    await new Promise(resolve => instance.server.close(() => resolve()));
    await fs.promises.rm(storageDirectory, {recursive: true, force: true});
  }};
}

// 写路由鉴权头来自 GET / 的真实下发（X-CSRF-Token 头 + welcometabs_session cookie）。
async function getSession(baseUrl) {
  const res = await fetch(`${baseUrl}/`);
  assert.equal(res.status, 200, 'GET / 必须返回 200');
  const csrf = res.headers.get('x-csrf-token');
  const cookieMatch = (res.headers.get('set-cookie') || '').match(/welcometabs_session=([0-9a-f]+)/i);
  assert.ok(csrf, '静态页响应必须带 X-CSRF-Token 头');
  assert.ok(cookieMatch, '静态页响应必须下发 welcometabs_session cookie');
  return {csrf, cookie: `welcometabs_session=${cookieMatch[1]}`};
}

function postChat(baseUrl, auth, body, overrides={}) {
  return fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'origin': baseUrl,
      'x-csrf-token': overrides.csrf === undefined ? auth.csrf : overrides.csrf,
      'cookie': overrides.cookie === undefined ? auth.cookie : overrides.cookie,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

// chatFetch 替身：兼容 (url, init) 与单对象两种调用形态，记录每次上游请求体。
function makeUpstreamStub(responses) {
  const calls = [];
  const stub = (...args) => {
    let url, init;
    if (typeof args[0] === 'string' || args[0] instanceof URL) {
      url = args[0];init = args[1] || {};
    } else {
      init = args[0] || {};url = init.url;
    }
    let body = init.body;
    if (typeof body === 'string') {
      try {body = JSON.parse(body);} catch {/* 保留原始字符串 */}
    }
    calls.push({url: url === undefined ? null : String(url), body});
    const response = responses[Math.min(calls.length - 1, responses.length - 1)];
    const text = JSON.stringify(response.payload);
    return Promise.resolve({
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      json: async() => response.payload,
      text: async() => text,
    });
  };
  stub.calls = calls;
  stub.callCount = () => calls.length;
  return stub;
}

function makeThrowingUpstreamStub(message) {
  const calls = [];
  const stub = () => {calls.push(null);throw new Error(message || '上游不应被调用');};
  stub.calls = calls;
  stub.callCount = () => calls.length;
  return stub;
}

function withEnvKey(key) {
  const saved = process.env.MINIMAX_API_KEY;
  if (key === undefined) delete process.env.MINIMAX_API_KEY;
  else process.env.MINIMAX_API_KEY = key;
  return () => {
    if (saved === undefined) delete process.env.MINIMAX_API_KEY;
    else process.env.MINIMAX_API_KEY = saved;
  };
}

test('TC-1: 静态白名单新增 /public/chat.js，既有静态路由保持不变（AC-1）', async() => {
  const {baseUrl, close} = await startServer({});
  try {
    const home = await fetch(`${baseUrl}/`);
    assert.equal(home.status, 200, 'GET / 必须保持 200');
    assert.match(home.headers.get('content-type') || '', /text\/html/i, 'GET / 必须保持 text/html');
    assert.ok(home.headers.get('x-csrf-token'), 'GET / 必须继续提供 X-CSRF-Token');
    assert.match(home.headers.get('set-cookie') || '', /welcometabs_session=/, 'GET / 必须继续下发会话 cookie');

    const shots = await fetch(`${baseUrl}/public/screenshots.js`);
    assert.equal(shots.status, 200, '既有 /public/screenshots.js 必须保持 200');
    assert.match(shots.headers.get('content-type') || '', /text\/javascript/i);

    const missing = await fetch(`${baseUrl}/public/not-here.js`);
    assert.equal(missing.status, 404, '白名单必须保持封闭：未列入路由仍为 404');
    assert.deepEqual(await missing.json(), {error: {code: 'NOT_FOUND'}});

    // 核心断言：白名单必须扩展 /public/chat.js；通用 404 NOT_FOUND 即为 Red。
    const chatFileExists = fs.existsSync(path.join(rootDir, 'public', 'chat.js'));
    const chat = await fetch(`${baseUrl}/public/chat.js`);
    assert.notEqual(chat.status, 404, '/public/chat.js 不得返回通用 404 NOT_FOUND：静态白名单尚未扩展');
    if (chatFileExists) {
      assert.equal(chat.status, 200, 'public/chat.js 已存在时白名单路由必须返回 200');
      assert.match(chat.headers.get('content-type') || '', /text\/javascript/i);
    } else if (chat.status >= 400) {
      const body = await chat.json();
      assert.notEqual(body?.error?.code, 'NOT_FOUND', '白名单路由对缺失文件的错误不得是 NOT_FOUND（应为存储类错误）');
    }
  } finally {await close();}
});

test('TC-2: /api/chat 转发模型请求、返回非空 reply 并保持多轮上下文（AC-3/AC-4）', async() => {
  const restoreKey = withEnvKey(STUB_KEY);
  const upstream = makeUpstreamStub([
    {status: 200, payload: {choices: [{message: {role: 'assistant', content: '第一轮回应'}}]}},
    {status: 200, payload: {choices: [{message: {role: 'assistant', content: '第二轮回应'}}]}},
  ]);
  const {baseUrl, close} = await startServer({chatFetch: upstream});
  try {
    const auth = await getSession(baseUrl);

    const first = await postChat(baseUrl, auth, {messages: [{role: 'user', content: '初次问好'}]});
    assert.equal(first.status, 200, `第一轮应返回 200，实际 ${first.status}`);
    const firstBody = await first.json();
    assert.equal(typeof firstBody.reply, 'string', 'reply 必须是字符串');
    assert.ok(firstBody.reply.length > 0, 'reply 必须为非空字符串');
    assert.equal(firstBody.reply, '第一轮回应', 'reply 必须取自上游 choices[0].message.content');

    assert.equal(upstream.callCount(), 1, '一次客户端请求必须恰好触发一次上游调用');
    const firstUpstream = upstream.calls[0].body;
    assert.ok(firstUpstream && typeof firstUpstream === 'object', '上游请求体必须可解析');
    assert.equal(firstUpstream.model, 'minimax-m3.1-flash', 'model 必须固定为 minimax-m3.1-flash');
    assert.equal(firstUpstream.stream, false, '必须以非流式（stream:false）调用上游');
    assert.ok(Array.isArray(firstUpstream.messages), '上游请求必须携带 messages 数组');
    assert.ok(
      firstUpstream.messages.some(m => m && m.role === 'user' && m.content === '初次问好'),
      '上游 messages 必须包含本轮 user 消息（允许服务端附加 system 前缀）',
    );

    const second = await postChat(baseUrl, auth, {
      messages: [
        {role: 'user', content: '初次问好'},
        {role: 'assistant', content: '第一轮回应'},
        {role: 'user', content: '再追问一句'},
      ],
    });
    assert.equal(second.status, 200, `第二轮应返回 200，实际 ${second.status}`);
    assert.equal((await second.json()).reply, '第二轮回应');

    assert.equal(upstream.callCount(), 2, '两次客户端请求共恰好两次上游调用');
    const secondUpstream = upstream.calls[1].body;
    assert.ok(Array.isArray(secondUpstream.messages), '第二轮上游请求必须携带 messages 数组');
    assert.ok(
      secondUpstream.messages.some(m => m && m.role === 'user' && m.content === '初次问好'),
      '第二轮必须携带第一轮 user 消息（AC-4 上下文保持）',
    );
    assert.ok(
      secondUpstream.messages.some(m => m && m.role === 'assistant' && m.content === '第一轮回应'),
      '第二轮必须携带第一轮 assistant 回复（AC-4 上下文保持）',
    );
    assert.ok(
      secondUpstream.messages.some(m => m && m.role === 'user' && m.content === '再追问一句'),
      '第二轮必须携带最新 user 消息',
    );
  } finally {
    await close();
    restoreKey();
  }
});

test('TC-3: 上游畸形/空回复与 401 均映射为 CHAT_FAILED 且不泄露 Key（AC-3/AC-6）', async() => {
  const restoreKey = withEnvKey(STUB_KEY);
  const malformedPayloads = [
    {label: '空对象', payload: {}},
    {label: 'choices 为空数组', payload: {choices: []}},
    {label: 'content 为空字符串', payload: {choices: [{message: {role: 'assistant', content: ''}}]}},
  ];
  try {
    for (const {label, payload} of malformedPayloads) {
      const upstream = makeUpstreamStub([{status: 200, payload}]);
      const {baseUrl, close} = await startServer({chatFetch: upstream});
      try {
        const auth = await getSession(baseUrl);
        const res = await postChat(baseUrl, auth, {messages: [{role: 'user', content: '你好'}]});
        assert.equal(res.status, 502, `${label}：畸形上游响应必须返回 502`);
        assert.deepEqual(await res.json(), {error: {code: 'CHAT_FAILED'}}, `${label}：空内容不得被当作成功 reply`);
      } finally {await close();}
    }

    const upstream = makeUpstreamStub([{status: 401, payload: {error: {message: `rejected ${STUB_KEY}`}}}]);
    const {baseUrl, close} = await startServer({chatFetch: upstream});
    try {
      const auth = await getSession(baseUrl);
      const res = await postChat(baseUrl, auth, {messages: [{role: 'user', content: '你好'}]});
      assert.equal(res.status, 502, '上游 401（无效 Key）必须返回 502 CHAT_FAILED');
      const text = await res.text();
      assert.equal(JSON.parse(text).error.code, 'CHAT_FAILED');
      assert.ok(!text.includes(STUB_KEY), '响应体不得包含 MINIMAX_API_KEY 键值（无 Key 泄露）');
    } finally {await close();}
  } finally {restoreKey();}
});

test('TC-4: 非法请求体返回 CHAT_INVALID_INPUT 且不触达上游；CSRF 防护沿用（AC-3）', async() => {
  const restoreKey = withEnvKey(STUB_KEY);
  const upstream = makeThrowingUpstreamStub('非法输入不得触达上游');
  const {baseUrl, close} = await startServer({chatFetch: upstream});
  try {
    const auth = await getSession(baseUrl);
    const invalidBodies = [
      {label: 'messages 为空数组', body: {messages: []}},
      {label: 'content 为空字符串', body: {messages: [{role: 'user', content: ''}]}},
      {label: 'role 为 system', body: {messages: [{role: 'system', content: '越权指令'}]}},
      {label: '单条内容超过 20000 字符', body: {messages: [{role: 'user', content: 'x'.repeat(20001)}]}},
      {label: 'messages 混入非对象元素', body: {messages: [{role: 'user', content: '你好'}, 42]}},
      {label: '顶层多余字段', body: {messages: [{role: 'user', content: '你好'}], extra: 1}},
      {label: '缺少 messages 字段', body: {}},
    ];
    for (const {label, body} of invalidBodies) {
      const res = await postChat(baseUrl, auth, body);
      assert.equal(res.status, 400, `${label}：应返回 400`);
      assert.deepEqual(await res.json(), {error: {code: 'CHAT_INVALID_INPUT'}}, `${label}：错误码必须为 CHAT_INVALID_INPUT`);
    }

    const rawRes = await postChat(baseUrl, auth, '这不是 JSON 文本');
    assert.equal(rawRes.status, 400, '非 JSON 请求体应返回 400');
    assert.deepEqual(await rawRes.json(), {error: {code: 'CHAT_INVALID_INPUT'}});
    assert.equal(upstream.callCount(), 0, '全部非法请求不得触达上游');

    const csrfRes = await postChat(baseUrl, auth, {messages: [{role: 'user', content: '你好'}]}, {csrf: 'wrong-token'});
    assert.equal(csrfRes.status, 403, '错误 X-CSRF-Token 必须返回 403');
    assert.deepEqual(await csrfRes.json(), {error: {code: 'FORBIDDEN'}});
  } finally {
    await close();
    restoreKey();
  }
});

test('TC-5: 缺失 Key 返回 MISSING_API_KEY 且服务存活；配置 Key 后恢复（AC-6）', async() => {
  const restoreKey = withEnvKey(undefined); // 删除 MINIMAX_API_KEY，同时覆盖启动时读取与每请求读取两种实现
  const upstream = makeThrowingUpstreamStub('缺失 Key 不得触达上游');
  let close;
  try {
    const missing = await startServer({chatFetch: upstream});
    close = missing.close;
    const auth = await getSession(missing.baseUrl);
    const res = await postChat(missing.baseUrl, auth, {messages: [{role: 'user', content: '你好'}]});
    assert.equal(res.status, 400, '缺失 MINIMAX_API_KEY 时 /api/chat 必须返回 400');
    assert.deepEqual(await res.json(), {error: {code: 'MISSING_API_KEY'}});
    assert.equal(upstream.callCount(), 0, '缺失 Key 不得触达上游');
    const health = await fetch(`${missing.baseUrl}/healthz`);
    assert.equal(health.status, 200, '进程不得退出，服务必须继续响应 /healthz');

    await close();
    close = undefined;
    const restoreAgain = withEnvKey(STUB_KEY);
    try {
      const okUpstream = makeUpstreamStub([{status: 200, payload: {choices: [{message: {role: 'assistant', content: '有键之后的回复'}}]}}]);
      const restored = await startServer({chatFetch: okUpstream});
      close = restored.close;
      const auth2 = await getSession(restored.baseUrl);
      const ok = await postChat(restored.baseUrl, auth2, {messages: [{role: 'user', content: '你好'}]});
      assert.equal(ok.status, 200, '配置 Key 后同一请求必须成功（缺失 Key 是条件性故障）');
      assert.equal((await ok.json()).reply, '有键之后的回复');
    } finally {restoreAgain();}
  } finally {
    if (close) await close();
    restoreKey();
  }
});
