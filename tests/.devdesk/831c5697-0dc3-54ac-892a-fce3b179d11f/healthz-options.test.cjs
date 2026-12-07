'use strict';
// Independent assertions for the /healthz OPTIONS capability declaration task.
// Starts the real service from /work/server.cjs on 127.0.0.1:0 with an
// isolated storage directory under os.tmpdir(). Bounded timeouts; every
// resource (requests, raw sockets, server, temp directory) is cleaned up.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createScreenshotServer} = require('../../../server.cjs');

const REQUEST_TIMEOUT_MS = 5000;
const SHARED_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin',
};

async function withServer(fn) {
  const storageDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'healthz-options-'));
  let ctx;
  try {
    ctx = await createScreenshotServer({storageDirectory});
    await new Promise((resolve, reject) => {
      ctx.server.once('error', reject);
      ctx.server.listen(0, '127.0.0.1', resolve);
    });
    const port = ctx.server.address().port;
    return await fn({port, ctx});
  } finally {
    if (ctx) {
      ctx.server.closeAllConnections?.();
      await new Promise(resolve => ctx.server.close(resolve));
    }
    await fs.rm(storageDirectory, {recursive: true, force: true});
  }
}

function request(port, {method, path: reqPath, host, extraHeaders = {}, body = null}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('request timed out')), REQUEST_TIMEOUT_MS);
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: reqPath,
      headers: {host: host ?? `127.0.0.1:${port}`, ...extraHeaders},
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        clearTimeout(timer);
        resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)});
      });
    });
    req.on('error', error => { clearTimeout(timer); reject(error); });
    if (body !== null) req.write(body);
    req.end();
  });
}

// Single raw request over node:net with Connection: close, returning the
// exact bytes received after the end of the response headers.
function rawRequestAfterHeaders(port, requestText) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({host: '127.0.0.1', port}, () => {
      socket.write(requestText);
    });
    socket.setEncoding('utf8');
    let raw = '';
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('raw request timed out'));
    }, REQUEST_TIMEOUT_MS);
    socket.on('data', chunk => { raw += chunk; });
    socket.on('close', () => {
      clearTimeout(timer);
      const marker = '\r\n\r\n';
      const index = raw.indexOf(marker);
      if (index === -1) reject(new Error('no header terminator observed'));
      else resolve({headersText: raw.slice(0, index), afterHeaders: Buffer.from(raw.slice(index + marker.length), 'utf8')});
    });
    socket.on('error', error => { clearTimeout(timer); reject(error); });
  });
}

function splitAllow(value) {
  assert.ok(typeof value === 'string', 'Allow header must be present');
  return value.split(',').map(m => m.trim()).filter(m => m.length > 0);
}

async function assertSharedHeaders(headers) {
  for (const [name, value] of Object.entries(SHARED_HEADERS)) {
    assert.equal(headers[name], value, `shared header ${name}`);
  }
}

test('AC-1: OPTIONS /healthz returns 204 with Allow set and zero-byte body', async () => {
  await withServer(async ({port}) => {
    const res = await request(port, {method: 'OPTIONS', path: '/healthz'});
    assert.equal(res.status, 204);
    const allow = splitAllow(res.headers.allow);
    assert.deepEqual(allow.slice().sort(), ['GET', 'HEAD', 'OPTIONS']);
    assert.deepEqual(allow.slice().sort(), [...new Set(allow)].sort(), 'no duplicate methods');
    await assertSharedHeaders(res.headers);
    assert.equal(res.body.length, 0, 'response body must be zero bytes');
  });
});

test('AC-1: raw wire check proves zero bytes after OPTIONS /healthz headers', async () => {
  await withServer(async ({port}) => {
    const {headersText, afterHeaders} = await rawRequestAfterHeaders(port,
      `OPTIONS /healthz HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`);
    assert.match(headersText, /HTTP\/1\.1 204/);
    assert.equal(afterHeaders.length, 0, 'no bytes after the header terminator');
    assert.doesNotMatch(headersText, /[Tt]ransfer-[Ee]ncoding:\s*chunked/, '204 must not carry a chunked body');
  });
});

test('AC-2: GET /healthz keeps status, exact JSON bytes, Content-Length and all application headers', async () => {
  await withServer(async ({port}) => {
    const res = await request(port, {method: 'GET', path: '/healthz'});
    assert.equal(res.status, 200);
    const body = '{"status":"ok","service":"welcometabs"}';
    assert.equal(res.body.toString('utf8'), body);
    assert.equal(Number(res.headers['content-length']), Buffer.byteLength(body, 'utf8'));
    assert.equal(res.headers['content-type'], 'application/json');
    assert.equal(res.headers['x-welcometabs-health'], 'ready');
    assert.equal(res.headers['x-welcometabs-health-version'], '1');
    await assertSharedHeaders(res.headers);
  });
});

test('AC-3: HEAD /healthz matches GET application headers and sends no body on the wire', async () => {
  await withServer(async ({port}) => {
    const get = await request(port, {method: 'GET', path: '/healthz'});
    const head = await request(port, {method: 'HEAD', path: '/healthz'});
    assert.equal(head.status, 200);
    for (const name of ['content-type', 'content-length', 'x-welcometabs-health', 'x-welcometabs-health-version', 'cache-control', 'x-content-type-options', 'cross-origin-resource-policy']) {
      assert.equal(head.headers[name], get.headers[name], `header ${name} matches GET`);
    }
    assert.equal(head.body.length, 0, 'HTTP client observes no body');
    const {afterHeaders, headersText} = await rawRequestAfterHeaders(port,
      `HEAD /healthz HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`);
    assert.equal(afterHeaders.length, 0, 'no bytes after HEAD headers on the wire');
    assert.doesNotMatch(headersText, /[Tt]ransfer-[Ee]ncoding:\s*chunked/, 'no chunked body for HEAD');
    assert.equal(Number(head.headers['content-length']), Number(get.headers['content-length']));
  });
});

test('AC-4: OPTIONS on another path keeps the existing 404 dispatch without Allow', async () => {
  await withServer(async ({port}) => {
    const res = await request(port, {method: 'OPTIONS', path: '/'});
    assert.equal(res.status, 404);
    assert.deepEqual(JSON.parse(res.body.toString('utf8')), {error: {code: 'NOT_FOUND'}});
    assert.equal(res.headers.allow, undefined, 'no Allow header for other paths');
  });
});

test('AC-5: invalid Host on OPTIONS /healthz is rejected like GET with 403 FORBIDDEN', async () => {
  await withServer(async ({port}) => {
    const get = await request(port, {method: 'GET', path: '/healthz', host: 'evil.example:1'});
    const options = await request(port, {method: 'OPTIONS', path: '/healthz', host: 'evil.example:1'});
    assert.equal(get.status, 403);
    assert.equal(options.status, get.status);
    assert.deepEqual(JSON.parse(options.body.toString('utf8')), {error: {code: 'FORBIDDEN'}});
    assert.equal(options.headers.allow, undefined, 'no capability leak on rejection');
    await assertSharedHeaders(options.headers);
  });
});

test('AC-5: cross-site Sec-Fetch-Site on OPTIONS /healthz is rejected with 403 FORBIDDEN', async () => {
  await withServer(async ({port}) => {
    const options = await request(port, {
      method: 'OPTIONS',
      path: '/healthz',
      extraHeaders: {'sec-fetch-site': 'cross-site'},
    });
    assert.equal(options.status, 403);
    assert.deepEqual(JSON.parse(options.body.toString('utf8')), {error: {code: 'FORBIDDEN'}});
    assert.equal(options.headers.allow, undefined);
  });
});
