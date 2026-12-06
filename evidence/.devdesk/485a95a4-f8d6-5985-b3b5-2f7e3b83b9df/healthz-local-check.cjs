'use strict';
// Developer-owned local smoke check for Task 485a95a4 (server.cjs /healthz).
// Not the frozen independent test (owned by the validation role); kept under
// evidence/.devdesk/<task-uuid>/ per task instructions, stays off the code PR.
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createScreenshotServer } = require('/work/server.cjs');

const BODY = '{"status":"ok","service":"welcometabs"}';

function makeFsStub() {
  return {
    async mkdir() {},
    async lstat() { return { isDirectory: () => true }; },
    async chmod() {},
    async readdir() { return []; },
    async rm() {},
    async open() { return { async sync() {}, async close() {} }; },
  };
}

async function startServer() {
  const app = await createScreenshotServer({
    fs: makeFsStub(),
    storageDirectory: path.join(os.tmpdir(), 'healthz-cl-dev-check'),
  });
  const server = app.server;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('listen timeout')), 5000);
    server.listen(0, '127.0.0.1', () => { clearTimeout(timer); resolve(); });
  });
  return { server, port: server.address().port };
}

function request({ method, port, rawCollector }) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${method} timeout`)), 5000);
    let closeResolve;
    const closed = new Promise((r) => { closeResolve = r; });
    const req = http.request(
      { host: '127.0.0.1', port, method, path: '/healthz', headers: { host: `127.0.0.1:${port}`, connection: 'close' } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => { clearTimeout(timer); resolve({ res, body: Buffer.concat(chunks), closed }); });
      }
    );
    req.on('close', () => closeResolve());
    if (rawCollector) req.on('socket', (s) => s.on('data', (c) => rawCollector.push(c)));
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
    req.end();
  });
}

async function main() {
  const { server, port } = await startServer();
  try {
    const get = await request({ method: 'GET', port });
    const head = await request({ method: 'HEAD', port });

    // AC-1: GET Content-Length equals actual UTF-8 body bytes
    const gcl = get.res.headers['content-length'];
    assert.ok(gcl !== undefined, 'GET must carry Content-Length');
    assert.match(gcl, /^\d+$/, 'GET Content-Length must be decimal');
    assert.equal(Number(gcl), Buffer.byteLength(BODY, 'utf8'));
    assert.equal(Number(gcl), get.body.length, 'declared equals received bytes');
    console.log(`GET content-length=${gcl} receivedBytes=${get.body.length} OK`);

    // AC-2: HEAD Content-Length equals GET body length
    const hcl = head.res.headers['content-length'];
    assert.ok(hcl !== undefined, 'HEAD must carry Content-Length');
    assert.match(hcl, /^\d+$/, 'HEAD Content-Length must be decimal');
    assert.equal(Number(hcl), Number(gcl), 'HEAD and GET lengths equal');
    assert.equal(Number(hcl), Buffer.byteLength(BODY, 'utf8'));
    console.log(`HEAD content-length=${hcl} OK`);

    // AC-3: HEAD zero body, no chunked, nothing after header terminator
    assert.equal(head.body.length, 0, 'HEAD body must be 0 bytes');
    assert.equal(head.res.headers['transfer-encoding'], undefined, 'no Transfer-Encoding');
    const raw = [];
    const headRaw = await request({ method: 'HEAD', port, rawCollector: raw });
    assert.equal(headRaw.body.length, 0);
    await headRaw.closed;
    const wire = Buffer.concat(raw);
    const idx = wire.indexOf('\r\n\r\n');
    assert.ok(idx !== -1, 'header terminator present');
    assert.equal(wire.length, idx + 4, 'no bytes after header terminator');
    console.log(`HEAD raw wire ${wire.length} bytes, nothing after terminator OK`);

    // AC-4: existing status/headers/body unchanged
    for (const [label, res] of [['GET', get.res], ['HEAD', head.res]]) {
      assert.equal(res.statusCode, 200, `${label} status`);
      assert.equal(res.headers['content-type'], 'application/json', `${label} content-type`);
      assert.equal(res.headers['cache-control'], 'no-store', `${label} cache-control`);
      assert.equal(res.headers['x-welcometabs-health'], 'ready', `${label} health`);
      assert.equal(res.headers['x-welcometabs-health-version'], '1', `${label} version`);
      assert.equal(res.headers['x-content-type-options'], 'nosniff', `${label} nosniff`);
      assert.equal(res.headers['cross-origin-resource-policy'], 'same-origin', `${label} corp`);
    }
    assert.equal(get.body.toString('utf8'), BODY, 'GET body bytes unchanged');
    console.log('existing semantics (status/headers/GET body) unchanged OK');

    // Other methods still fall through: POST /healthz must not hit the branch
    const post = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('POST timeout')), 5000);
      const req = http.request(
        { host: '127.0.0.1', port, method: 'POST', path: '/healthz', headers: { host: `127.0.0.1:${port}`, connection: 'close', origin: `http://127.0.0.1:${port}`, 'x-csrf-token': 'nope', cookie: 'welcometabs_session=nope', 'content-type': 'application/json' } },
        (res) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => { clearTimeout(timer); resolve({ res, body: Buffer.concat(c) }); }); }
      );
      req.on('error', (e) => { clearTimeout(timer); reject(e); });
      req.end('{}');
    });
    assert.notEqual(post.res.statusCode, 200, 'POST /healthz must not use the health branch');
    console.log(`POST /healthz falls through (status ${post.res.statusCode}) OK`);

    console.log('LOCAL CHECK: ALL PASSED');
  } finally {
    server.close();
  }
}

main().then(
  () => process.exit(0),
  (e) => { console.error('LOCAL CHECK FAILED:', e && e.message); process.exit(1); }
);
