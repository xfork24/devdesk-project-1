'use strict';
// Independent acceptance assertions for Task 485a95a4-f8d6-5985-b3b5-2f7e3b83b9df
// (/healthz GET and HEAD Content-Length). Frozen inputs: PRD 4dec4e90, design 9463acb8.
// Only Node built-ins + the module under test. Runs against whichever source
// version the platform places at /work (old baseline => Red on length asserts).

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createScreenshotServer } = require('../../../server.cjs');

const BODY = '{"status":"ok","service":"welcometabs"}';

// Minimal storage fs stub: enough for createStore() init only. All HTTP is real.
function makeFsStub() {
  return {
    async mkdir() {},
    async lstat() { return { isDirectory: () => true }; },
    async chmod() {},
    async readdir() { return []; },
    async rm() {},
    async open() {
      return { async sync() {}, async close() {} };
    },
  };
}

async function startServer() {
  const app = await createScreenshotServer({
    fs: makeFsStub(),
    storageDirectory: path.join(os.tmpdir(), 'healthz-cl-independent'),
  });
  const server = app.server;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server listen timeout')), 5000);
    server.listen(0, '127.0.0.1', () => { clearTimeout(timer); resolve(); });
  });
  const { port } = server.address();
  assert.ok(Number.isInteger(port) && port > 0, 'server must listen on an ephemeral port');
  return { server, port };
}

function request({ method, port, rawCollector }) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${method} /healthz timeout`)), 5000);
    let closeResolve;
    const closed = new Promise((r) => { closeResolve = r; });
    const req = http.request(
      { host: '127.0.0.1', port, method, path: '/healthz', headers: { host: `127.0.0.1:${port}`, connection: 'close' } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          clearTimeout(timer);
          resolve({ res, body: Buffer.concat(chunks), closed });
        });
      }
    );
    req.on('close', () => closeResolve());
    if (rawCollector) req.on('socket', (socket) => {
      socket.on('data', (c) => rawCollector.push(c));
    });
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
    req.end();
  });
}

test('GET /healthz returns Content-Length equal to actual body bytes', async () => {
  const { server, port } = await startServer();
  try {
    const { res, body } = await request({ method: 'GET', port });
    const cl = res.headers['content-length'];
    assert.ok(cl !== undefined, 'AC-1/AC-2: GET response must carry Content-Length');
    assert.match(cl, /^\d+$/, 'Content-Length must be a decimal integer');
    const declared = Number(cl);
    const actual = body.length; // raw received UTF-8 bytes
    assert.equal(declared, Buffer.byteLength(BODY, 'utf8'),
      'declared Content-Length must equal the UTF-8 byte length of the JSON body');
    assert.equal(declared, actual, 'declared Content-Length must equal the bytes actually received');
  } finally {
    server.close();
  }
});

test('HEAD /healthz declares the same Content-Length as the GET body', async () => {
  const { server, port } = await startServer();
  try {
    const get = await request({ method: 'GET', port });
    const head = await request({ method: 'HEAD', port });
    const cl = head.res.headers['content-length'];
    assert.ok(cl !== undefined, 'AC-2: HEAD response must carry Content-Length');
    assert.match(cl, /^\d+$/, 'HEAD Content-Length must be a decimal integer');
    assert.equal(Number(cl), Buffer.byteLength(BODY, 'utf8'),
      'HEAD Content-Length must equal the GET body UTF-8 byte length');
    assert.equal(Number(cl), Number(get.res.headers['content-length']),
      'HEAD and GET Content-Length must share the same value');
    assert.equal(Number(cl), get.body.length, 'declared length must equal actually received GET bytes');
  } finally {
    server.close();
  }
});

test('HEAD /healthz ends normally with zero body bytes and no chunked framing', async () => {
  const { server, port } = await startServer();
  try {
    const raw = [];
    const { res, body, closed } = await request({ method: 'HEAD', port, rawCollector: raw });
    assert.equal(body.length, 0, 'AC-3: HEAD body must be zero bytes');
    assert.equal(res.headers['transfer-encoding'], undefined,
      'AC-3: HEAD response must not use Transfer-Encoding: chunked');
    await closed;
    const wire = Buffer.concat(raw);
    const idx = wire.indexOf('\r\n\r\n');
    assert.ok(idx !== -1, 'AC-3: response must contain an HTTP header terminator');
    assert.equal(wire.length, idx + 4,
      'AC-3: no raw bytes may follow the header terminator on the HEAD connection');
  } finally {
    server.close();
  }
});

test('GET and HEAD keep existing status, headers and GET body unchanged', async () => {
  const { server, port } = await startServer();
  try {
    const get = await request({ method: 'GET', port });
    const head = await request({ method: 'HEAD', port });
    for (const [label, res] of [['GET', get.res], ['HEAD', head.res]]) {
      assert.equal(res.statusCode, 200, `AC-4: ${label} status unchanged`);
      assert.equal(res.headers['content-type'], 'application/json', `AC-4: ${label} Content-Type unchanged`);
      assert.equal(res.headers['cache-control'], 'no-store', `AC-4: ${label} Cache-Control unchanged`);
      assert.equal(res.headers['x-welcometabs-health'], 'ready', `AC-4: ${label} health header unchanged`);
      assert.equal(res.headers['x-welcometabs-health-version'], '1', `AC-4: ${label} health version unchanged`);
      assert.equal(res.headers['x-content-type-options'], 'nosniff', `AC-4: ${label} nosniff unchanged`);
      assert.equal(res.headers['cross-origin-resource-policy'], 'same-origin', `AC-4: ${label} CORP unchanged`);
    }
    assert.equal(get.body.toString('utf8'), BODY, 'AC-4: GET body bytes unchanged');
  } finally {
    server.close();
  }
});
