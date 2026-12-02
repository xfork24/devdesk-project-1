'use strict';
/**
 * 独立验收断言：本地截图服务 GET /readyz 就绪探针（Task screenshot-readyz）。
 *
 * 本文件位于 tests/.devdesk/<Task UUID>/ 目录，仅用于本流程验证，
 * 不属于项目正式测试代码，也不写入 tests/ 的其他位置。
 * 只使用 Node.js 内置模块；临时文件位于系统临时目录；仅访问 127.0.0.1 回环。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const {createScreenshotServer} = require('../../../server.cjs');

const REQUEST_TIMEOUT = 2000;
const UUID_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** 夹具：临时存储目录 + 注入式捕获替身 + 回环监听；finally 中回收连接、服务与目录。 */
async function fixture(t, options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'devdesk-readyz-'));
  const servers = [];
  const captureCalls = {count: 0};
  t.after(async () => {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    await fs.rm(directory, {recursive: true, force: true});
  });
  async function start() {
    const app = await createScreenshotServer({
      storageDirectory: directory,
      platform: 'darwin',
      captureTimeoutMs: 30,
      captureRegion: async () => {
        captureCalls.count += 1;
        throw Object.assign(new Error('CAPTURE_FAILED'), {code: 'CAPTURE_FAILED'});
      },
      ...options,
    });
    servers.push(app.server);
    await new Promise((resolve, reject) => {
      app.server.once('error', reject);
      app.server.listen(0, '127.0.0.1', resolve);
    });
    return {base: `http://127.0.0.1:${app.server.address().port}`, server: app.server};
  }
  return {directory, start, captureCalls};
}

/** 带超时的回环请求。 */
async function get(base, route, options = {}) {
  return fetch(new URL(route, base), {...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT)});
}

/** 原生 http 请求：可伪造 Host 头，可设置 sec-fetch-site 等任意头。 */
function raw(base, route, {method = 'GET', headers = {}, host} = {}) {
  return new Promise((resolve, reject) => {
    const finalHeaders = {...headers};
    if (host !== undefined) finalHeaders.Host = host;
    const request = http.request(new URL(route, base), {method, headers: finalHeaders, timeout: REQUEST_TIMEOUT}, response => {
      let data = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {data += chunk;});
      response.on('end', () => resolve({status: response.statusCode, headers: response.headers, body: data}));
    });
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', reject);
    request.end();
  });
}

/** 写方法的完整校验材料：Origin、CSRF token、会话 cookie 与 JSON 内容类型。 */
async function writeCredentials(base) {
  const page = await get(base, '/');
  const token = page.headers.get('x-csrf-token');
  const cookie = page.headers.getSetCookie()[0].split(';')[0];
  await page.text();
  assert.ok(token, '页面必须返回 X-CSRF-Token 响应头');
  assert.ok(cookie, '页面必须返回会话 cookie');
  return {'Content-Type': 'application/json', Origin: base, 'X-CSRF-Token': token, Cookie: cookie};
}

test('readyz: 正常 GET 返回 200 且响应体严格为 {"status":"ready"}', {timeout: 8000}, async t => {
  const f = await fixture(t), {base} = await f.start();
  const response = await get(base, '/readyz');
  const text = await response.text();
  assert.equal(response.status, 200, 'GET /readyz 必须返回 200，实际返回 ' + response.status);
  assert.deepStrictEqual(JSON.parse(text), {status: 'ready'}, '响应体解析后必须严格等于 {"status":"ready"}');
  assert.equal(text, '{"status":"ready"}', '响应体必须符合设计的序列化形式');
});

test('readyz: 复用既有 JSON 封装与 Cache-Control 响应约定', {timeout: 8000}, async t => {
  const f = await fixture(t), {base} = await f.start();
  const ready = await get(base, '/readyz');
  await ready.text();
  const health = await get(base, '/healthz');
  await health.text();
  const list = await get(base, '/api/screenshots');
  await list.text();
  assert.equal(ready.status, 200, '/readyz 必须返回 200，实际返回 ' + ready.status);
  assert.equal(ready.headers.get('content-type'), list.headers.get('content-type'),
    '/readyz 必须与同样走 json() 封装的 /api/screenshots 使用相同 Content-Type');
  assert.equal(ready.headers.get('cache-control'), health.headers.get('cache-control'),
    '/readyz 必须沿用 /healthz 的 Cache-Control');
  for (const name of ['cache-control', 'x-content-type-options', 'cross-origin-resource-policy']) {
    assert.equal(ready.headers.get(name), health.headers.get(name),
      '/readyz 与 /healthz 的 ' + name + ' 响应头必须一致');
  }
  assert.match(ready.headers.get('content-type'), /^application\/json/, '/readyz 必须是 JSON 响应');
  assert.match(health.headers.get('content-type'), /^application\/json/, '/healthz 必须是 JSON 响应');
});

test('readyz: 非白名单 Host 的拒绝与同条件 /healthz 一致', {timeout: 8000}, async t => {
  const f = await fixture(t), {base} = await f.start();
  const ready = await raw(base, '/readyz', {host: 'evil.invalid'});
  const health = await raw(base, '/healthz', {host: 'evil.invalid'});
  assert.notEqual(ready.status, 200, '非法 Host 的就绪请求不得成功');
  assert.equal(ready.status, health.status, '非法 Host 下 /readyz 与 /healthz 的状态码必须相同');
  assert.equal(ready.body, health.body, '非法 Host 下 /readyz 与 /healthz 的响应体必须相同');
  assert.equal(ready.status, 403, '非法 Host 必须按既有守卫返回 403');
  assert.deepStrictEqual(JSON.parse(ready.body), {error: {code: 'FORBIDDEN'}}, '非法 Host 必须返回既有 FORBIDDEN 错误体');
});

test('readyz: 跨站请求的拒绝与同条件 /healthz 一致', {timeout: 8000}, async t => {
  const f = await fixture(t), {base} = await f.start();
  const headers = {'sec-fetch-site': 'cross-site'};
  const ready = await raw(base, '/readyz', {headers});
  const health = await raw(base, '/healthz', {headers});
  assert.notEqual(ready.status, 200, '跨站的就绪请求不得成功');
  assert.equal(ready.status, health.status, '跨站条件下 /readyz 与 /healthz 的状态码必须相同');
  assert.equal(ready.body, health.body, '跨站条件下 /readyz 与 /healthz 的响应体必须相同');
  assert.equal(ready.status, 403, '跨站请求必须按既有守卫返回 403');
  assert.deepStrictEqual(JSON.parse(ready.body), {error: {code: 'FORBIDDEN'}}, '跨站请求必须返回既有 FORBIDDEN 错误体');
});

test('readyz: 就绪探针不触发截图、存储或外部调用', {timeout: 8000}, async t => {
  const f = await fixture(t), {base} = await f.start();
  const response = await get(base, '/readyz');
  const text = await response.text();
  assert.equal(response.status, 200, 'GET /readyz 必须返回 200');
  assert.deepStrictEqual(JSON.parse(text), {status: 'ready'}, '就绪响应体必须为 {"status":"ready"}');
  assert.equal(f.captureCalls.count, 0, '就绪探针不得调用捕获后端');
  const stored = (await fs.readdir(f.directory)).filter(name => UUID_NAME.test(name));
  assert.deepStrictEqual(stored, [], '就绪探针不得写入任何截图记录');
});

test('healthz: 状态与响应保持基线不变', {timeout: 8000}, async t => {
  const f = await fixture(t), {base} = await f.start();
  const response = await get(base, '/healthz');
  const text = await response.text();
  assert.equal(response.status, 200, 'GET /healthz 必须返回 200');
  assert.equal(text, '{"status":"ok"}', '/healthz 的响应体必须保持基线不变');
});

test('readyz: 未知路径与错误方法保持基线行为', {timeout: 8000}, async t => {
  const f = await fixture(t), {base} = await f.start();
  const unknown = await get(base, '/not-a-route');
  const unknownText = await unknown.text();
  assert.equal(unknown.status, 404, '未注册路径必须返回 404');
  assert.deepStrictEqual(JSON.parse(unknownText), {error: {code: 'NOT_FOUND'}}, '未注册路径必须返回既有 NOT_FOUND 错误体');

  const withoutCredentials = await get(base, '/readyz', {method: 'POST'});
  const referenceWithoutCredentials = await get(base, '/not-a-route', {method: 'POST'});
  const withoutText = await withoutCredentials.text();
  const referenceWithoutText = await referenceWithoutCredentials.text();
  assert.equal(withoutCredentials.status, referenceWithoutCredentials.status,
    '缺少写入校验材料时 POST /readyz 必须与同条件未知路径状态码相同');
  assert.equal(withoutText, referenceWithoutText,
    '缺少写入校验材料时 POST /readyz 必须与同条件未知路径响应体相同');

  const headers = await writeCredentials(base);
  const withCredentials = await get(base, '/readyz', {method: 'POST', headers});
  const referenceWithCredentials = await get(base, '/not-a-route', {method: 'POST', headers});
  const withText = await withCredentials.text();
  const referenceWithText = await referenceWithCredentials.text();
  assert.equal(withCredentials.status, referenceWithCredentials.status,
    '写入校验材料齐备时 POST /readyz 必须与同条件未知路径状态码相同');
  assert.equal(withText, referenceWithText,
    '写入校验材料齐备时 POST /readyz 必须与同条件未知路径响应体相同');
  assert.notDeepStrictEqual(JSON.parse(withText), {status: 'ready'},
    '非 GET 的 /readyz 不得返回就绪应答体');
});

test('readyz: 重复与并发请求结果一致', {timeout: 8000}, async t => {
  const f = await fixture(t), {base} = await f.start();
  for (let n = 0; n < 3; n += 1) {
    const response = await get(base, '/readyz');
    const text = await response.text();
    assert.equal(response.status, 200, '第 ' + (n + 1) + ' 次重复请求必须返回 200');
    assert.equal(text, '{"status":"ready"}', '第 ' + (n + 1) + ' 次重复请求的响应体必须一致');
  }
  const concurrent = await Promise.all([1, 2, 3, 4, 5].map(() => get(base, '/readyz')));
  const bodies = await Promise.all(concurrent.map(response => response.text()));
  for (const response of concurrent) assert.equal(response.status, 200, '并发请求必须全部返回 200');
  for (const body of bodies) assert.equal(body, '{"status":"ready"}', '并发请求的响应体必须一致');
});
